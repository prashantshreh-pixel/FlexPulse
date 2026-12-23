from datetime import datetime, timezone
from django.contrib.auth.models import User
from rest_framework import generics, permissions, status, viewsets
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView
from .ai_coach import AICoachError, analyze_workout_video, continue_coach_chat
from .models import Exercise, Routine, WorkoutLog, SetLog, UserProfile, VideoFormAnalysis
from .serializers import (
    ExerciseSerializer,
    RoutineSerializer,
    RegisterSerializer,
    WorkoutLogSerializer,
    SetLogSerializer,
    UserDetailSerializer,
    VideoFormAnalysisSerializer,
    VideoChatInputSerializer,
    _sanitize_text,
)


class IsOwnerPermission(permissions.BasePermission):
    """Ensure users can only access and mutate their own workout records."""

    def has_object_permission(self, request, view, obj):
        return obj.user_id == request.user.id


class ThrottledTokenObtainPairView(TokenObtainPairView):
    permission_classes = (AllowAny,)
    throttle_scope = 'auth_login'


class ThrottledTokenRefreshView(TokenRefreshView):
    permission_classes = (AllowAny,)
    throttle_scope = 'auth_login'


class RegisterView(generics.CreateAPIView):
    queryset = User.objects.all()
    permission_classes = (AllowAny,)
    throttle_scope = 'auth_register'
    serializer_class = RegisterSerializer


class ExerciseListView(generics.ListAPIView):
    queryset = Exercise.objects.all()
    serializer_class = ExerciseSerializer
    permission_classes = [IsAuthenticated]


class RoutineListView(generics.ListAPIView):
    queryset = Routine.objects.filter(is_template=True).prefetch_related('exercises__exercise')
    serializer_class = RoutineSerializer
    permission_classes = [IsAuthenticated]


class WorkoutLogViewSet(viewsets.ModelViewSet):
    serializer_class = WorkoutLogSerializer
    permission_classes = [IsAuthenticated, IsOwnerPermission]
    http_method_names = ['get', 'post', 'delete', 'head', 'options']

    def get_queryset(self):
        return WorkoutLog.objects.filter(user=self.request.user).prefetch_related('sets__exercise')


class PersonalRecordListView(generics.ListAPIView):
    serializer_class = SetLogSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return SetLog.objects.filter(workout__user=self.request.user, is_pr=True).select_related('exercise')


class UserProfileView(generics.RetrieveUpdateAPIView):
    serializer_class = UserDetailSerializer
    permission_classes = [IsAuthenticated]

    def get_object(self):
        UserProfile.objects.get_or_create(user=self.request.user)
        return self.request.user


class FormAnalysisListView(generics.ListAPIView):
    serializer_class = VideoFormAnalysisSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return VideoFormAnalysis.objects.filter(user=self.request.user)[:25]


class FormAnalysisDetailView(generics.RetrieveDestroyAPIView):
    serializer_class = VideoFormAnalysisSerializer
    permission_classes = [IsAuthenticated, IsOwnerPermission]

    def get_queryset(self):
        return VideoFormAnalysis.objects.filter(user=self.request.user)


class AnalyzeWorkoutVideoView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]
    throttle_scope = 'ai_video'

    def post(self, request):
        video_file = request.FILES.get('video')
        if video_file is None:
            return Response(
                {'detail': 'Please attach a workout video file under the "video" field.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        weight_used = _sanitize_text(request.data.get('weight_used', ''), 60)
        user_notes = _sanitize_text(request.data.get('notes', ''), 500)
        video_filename = _sanitize_text(getattr(video_file, 'name', 'workout.mp4'), 200)

        profile, _ = UserProfile.objects.get_or_create(user=request.user)
        top_prs = [
            f'{pr.exercise.name}: {pr.weight_lbs} lbs x {pr.reps}'
            for pr in SetLog.objects.filter(workout__user=request.user, is_pr=True)
            .select_related('exercise')
            .order_by('-logged_at')[:8]
        ]
        user_context = {
            'preferred_unit': profile.preferred_unit,
            'height_cm': str(profile.height) if profile.height is not None else '',
            'body_weight': str(profile.weight) if profile.weight is not None else '',
            'top_prs': top_prs,
        }
        library_names = list(Exercise.objects.values_list('name', flat=True)[:80])

        try:
            report, interaction_id, _model_used = analyze_workout_video(
                video_file,
                library_exercise_names=library_names,
                user_context=user_context,
                weight_used=weight_used,
                user_notes=user_notes,
            )
        except AICoachError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        verdict = report.get('verdict', 'NEEDS_ADJUSTMENT')
        if verdict not in ('CORRECT', 'NEEDS_ADJUSTMENT', 'HIGH_RISK'):
            verdict = 'NEEDS_ADJUSTMENT'

        try:
            form_score = int(report.get('formScore', 0))
        except (TypeError, ValueError):
            form_score = 0
        form_score = max(0, min(100, form_score))

        record = VideoFormAnalysis.objects.create(
            user=request.user,
            video_filename=video_filename,
            user_notes=user_notes,
            weight_used=weight_used,
            exercise_name=_sanitize_text(report.get('exerciseName', 'Workout Clip'), 150) or 'Workout Clip',
            primary_muscle_group=_sanitize_text(report.get('primaryMuscleGroup', 'Full Body'), 60) or 'Full Body',
            verdict=verdict,
            form_score=form_score,
            report_json=report,
            chat_history=[],
            interaction_id=interaction_id[:255],
        )

        serializer = VideoFormAnalysisSerializer(record)
        return Response(serializer.data, status=status.HTTP_201_CREATED)


class FormAnalysisChatView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = 'ai_chat'

    def post(self, request, pk: int):
        try:
            record = VideoFormAnalysis.objects.get(pk=pk, user=request.user)
        except VideoFormAnalysis.DoesNotExist:
            return Response({'detail': 'Analysis not found.'}, status=status.HTTP_404_NOT_FOUND)

        input_serializer = VideoChatInputSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        user_message = input_serializer.validated_data['message']

        history = list(record.chat_history) if isinstance(record.chat_history, list) else []
        try:
            reply, new_interaction_id = continue_coach_chat(
                user_message=user_message,
                report_json=record.report_json or {},
                chat_history=history,
                previous_interaction_id=record.interaction_id or '',
            )
        except AICoachError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        now_iso = datetime.now(timezone.utc).isoformat()
        history.append({'role': 'user', 'content': user_message, 'createdAt': now_iso})
        history.append({'role': 'assistant', 'content': reply, 'createdAt': now_iso})
        record.chat_history = history[-40:]
        if new_interaction_id:
            record.interaction_id = new_interaction_id[:255]
        record.save(update_fields=['chat_history', 'interaction_id', 'updated_at'])

        return Response(
            {
                'reply': reply,
                'chatHistory': record.chat_history,
            },
            status=status.HTTP_200_OK,
        )
