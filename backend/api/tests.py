from unittest.mock import patch
from django.conf import settings
from django.contrib.auth.models import User
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework import status
from rest_framework.test import APIClient
from .ai_coach import sanitize_ai_error
from .models import Exercise, VideoFormAnalysis, WorkoutLog


class SecurityAndHeadersTests(TestCase):
    def setUp(self):
        cache.clear()

    def tearDown(self):
        cache.clear()

    def test_production_security_settings(self):
        self.assertFalse(settings.DEBUG)
        self.assertFalse(settings.CORS_ALLOW_ALL_ORIGINS)
        self.assertGreaterEqual(len(settings.SECRET_KEY), 32)
        self.assertFalse(settings.SECRET_KEY.startswith('django-' + 'insecure-'))
        self.assertIn('django.contrib.auth.hashers.PBKDF2PasswordHasher', settings.PASSWORD_HASHERS)
        self.assertTrue(settings.SESSION_COOKIE_HTTPONLY)
        self.assertTrue(settings.CSRF_COOKIE_HTTPONLY)

    def test_security_headers_present_on_root_and_favicon(self):
        response = self.client.get('/', HTTP_HOST='localhost')
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        expected_headers = [
            'Content-Security-Policy',
            'X-Content-Type-Options',
            'X-Frame-Options',
            'Permissions-Policy',
            'Referrer-Policy',
            'Cross-Origin-Opener-Policy',
        ]
        for header in expected_headers:
            self.assertIn(header, response.headers)
        self.assertEqual(response.headers['X-Content-Type-Options'], 'nosniff')
        self.assertEqual(response.headers['X-Frame-Options'], 'DENY')
        self.assertIn("media-src 'self' blob: data:", response.headers['Content-Security-Policy'])

        favicon = self.client.get('/favicon.svg', HTTP_HOST='localhost')
        self.assertEqual(favicon.status_code, status.HTTP_200_OK)

        # Verify exercise JPGs (with spaces, commas, parentheses) and aura GIF load cleanly
        for img_path in [
            '/images/exercises/Barbell%20Bench%20Press.jpg',
            '/images/exercises/Pec%20Deck%2CChest%20Fly%20Machine.jpg',
            '/images/exercises/Overhead%20Barbell%20Press%20(OHP).jpg',
            '/images/gif/aura.gif',
        ]:
            img_res = self.client.get(img_path, HTTP_HOST='localhost')
            self.assertEqual(img_res.status_code, status.HTTP_200_OK, img_path)
            self.assertEqual(img_res.headers.get('Cross-Origin-Resource-Policy'), 'cross-origin')

        # Verify Render hostname is permitted in ALLOWED_HOSTS
        render_res = self.client.get('/', HTTP_HOST='flexpulse-gu9q.onrender.com')
        self.assertEqual(render_res.status_code, status.HTTP_200_OK)


class AuthenticationAndAuthorizationTests(TestCase):
    def setUp(self):
        cache.clear()
        self.api = APIClient()
        self.exercise = Exercise.objects.create(
            name='Barbell Bench Press',
            muscle_group='Chest',
            equipment='Barbell',
            category='Compound',
            instructions='Lower bar to mid-chest and press.',
        )

    def tearDown(self):
        cache.clear()

    def test_unauthenticated_endpoints_require_auth(self):
        protected = [
            '/api/exercises/',
            '/api/routines/',
            '/api/workouts/',
            '/api/prs/',
            '/api/profile/',
            '/api/ai/analyses/',
        ]
        for endpoint in protected:
            res = self.api.get(endpoint, HTTP_HOST='localhost')
            self.assertEqual(res.status_code, status.HTTP_401_UNAUTHORIZED, endpoint)

    def test_registration_rejects_xss_and_weak_passwords(self):
        bad_username = self.api.post(
            '/api/auth/register/',
            data={'username': '<script>alert(1)</script>', 'password': 'StrongPassword!99'},
            format='json',
            HTTP_HOST='localhost',
        )
        self.assertEqual(bad_username.status_code, status.HTTP_400_BAD_REQUEST)

        weak_pass = self.api.post(
            '/api/auth/register/',
            data={'username': 'lifter_one', 'password': '123'},
            format='json',
            HTTP_HOST='localhost',
        )
        self.assertEqual(weak_pass.status_code, status.HTTP_400_BAD_REQUEST)

    def test_register_login_and_profile_sanitization(self):
        reg = self.api.post(
            '/api/auth/register/',
            data={
                'username': 'lifter_one',
                'email': 'lifter@flexpulse.app',
                'password': 'StrongPassword!99',
            },
            format='json',
            HTTP_HOST='localhost',
        )
        self.assertEqual(reg.status_code, status.HTTP_201_CREATED)

        login = self.api.post(
            '/api/auth/login/',
            data={'username': 'lifter_one', 'password': 'StrongPassword!99'},
            format='json',
            HTTP_HOST='localhost',
        )
        self.assertEqual(login.status_code, status.HTTP_200_OK)
        token = login.data['access']
        self.api.credentials(HTTP_AUTHORIZATION=f'Bearer {token}')

        profile_res = self.api.get('/api/profile/', HTTP_HOST='localhost')
        self.assertEqual(profile_res.status_code, status.HTTP_200_OK)
        self.assertFalse(profile_res.data['is_staff'])

        # Reject SVG XSS payload in profile_picture
        bad_svg = self.api.put(
            '/api/profile/',
            data={
                'username': 'lifter_one',
                'profile': {
                    'profile_picture': 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
                },
            },
            format='json',
            HTTP_HOST='localhost',
        )
        self.assertEqual(bad_svg.status_code, status.HTTP_400_BAD_REQUEST)

        # Reject javascript: URI in background_picture
        bad_js = self.api.put(
            '/api/profile/',
            data={
                'username': 'lifter_one',
                'profile': {
                    'background_picture': 'javascript:alert(1)',
                },
            },
            format='json',
            HTTP_HOST='localhost',
        )
        self.assertEqual(bad_js.status_code, status.HTTP_400_BAD_REQUEST)

        # Accept valid PNG base64 image and strip HTML tags in bio
        valid_png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
        ok_update = self.api.put(
            '/api/profile/',
            data={
                'username': 'lifter_one',
                'profile': {
                    'bio': '<b>Heavy</b> squats',
                    'profile_picture': valid_png,
                    'height': '180.00',
                    'weight': '185.00',
                },
            },
            format='json',
            HTTP_HOST='localhost',
        )
        self.assertEqual(ok_update.status_code, status.HTTP_200_OK)
        self.assertEqual(ok_update.data['profile']['bio'], 'Heavy squats')

    @override_settings(PASSWORD_HASHERS=['django.contrib.auth.hashers.MD5PasswordHasher'])
    def test_workout_logging_pr_detection_and_owner_isolation(self):
        user_a = User.objects.create_user(username='athlete_a', password='StrongPassword!99')
        user_b = User.objects.create_user(username='athlete_b', password='StrongPassword!99')

        login_a = self.api.post(
            '/api/auth/login/',
            data={'username': 'athlete_a', 'password': 'StrongPassword!99'},
            format='json',
            HTTP_HOST='localhost',
        )
        self.api.credentials(HTTP_AUTHORIZATION=f"Bearer {login_a.data['access']}")

        workout_res = self.api.post(
            '/api/workouts/',
            data={
                'title': 'Push Day <b>Test</b>',
                'duration_seconds': 2400,
                'status': 'COMPLETED',
                'sets': [
                    {
                        'exercise_id': self.exercise.id,
                        'set_number': 1,
                        'weight_lbs': '225.00',
                        'reps': 5,
                        'rpe': '8.5',
                    }
                ],
            },
            format='json',
            HTTP_HOST='localhost',
        )
        self.assertEqual(workout_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(workout_res.data['title'], 'Push Day Test')
        self.assertEqual(float(workout_res.data['total_volume_lbs']), 1125.0)
        workout_id = workout_res.data['id']

        prs_res = self.api.get('/api/prs/', HTTP_HOST='localhost')
        self.assertEqual(prs_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(prs_res.data), 1)
        self.assertTrue(prs_res.data[0]['is_pr'])

        # Authenticate as user_b and ensure user_b cannot read or delete user_a's workout
        login_b = self.api.post(
            '/api/auth/login/',
            data={'username': 'athlete_b', 'password': 'StrongPassword!99'},
            format='json',
            HTTP_HOST='localhost',
        )
        self.api.credentials(HTTP_AUTHORIZATION=f"Bearer {login_b.data['access']}")
        get_other = self.api.get(f'/api/workouts/{workout_id}/', HTTP_HOST='localhost')
        self.assertEqual(get_other.status_code, status.HTTP_404_NOT_FOUND)
        del_other = self.api.delete(f'/api/workouts/{workout_id}/', HTTP_HOST='localhost')
        self.assertEqual(del_other.status_code, status.HTTP_404_NOT_FOUND)
        self.assertTrue(WorkoutLog.objects.filter(id=workout_id, user=user_a).exists())
        self.assertFalse(WorkoutLog.objects.filter(user=user_b).exists())

    @override_settings(PASSWORD_HASHERS=['django.contrib.auth.hashers.MD5PasswordHasher'])
    def test_auth_login_rate_limiting(self):
        User.objects.create_user(username='rate_user', password='StrongPassword!99')
        statuses = []
        for _ in range(12):
            res = self.api.post(
                '/api/auth/login/',
                data={'username': 'rate_user', 'password': 'WrongPassword!1'},
                format='json',
                HTTP_HOST='localhost',
            )
            statuses.append(res.status_code)
        self.assertIn(status.HTTP_429_TOO_MANY_REQUESTS, statuses)


@override_settings(PASSWORD_HASHERS=['django.contrib.auth.hashers.MD5PasswordHasher'])
class AIFormCoachTests(TestCase):
    def setUp(self):
        cache.clear()
        self.api = APIClient()
        self.exercise = Exercise.objects.create(
            name='Barbell Back Squat',
            muscle_group='Legs',
            equipment='Barbell',
            category='Compound',
            instructions='Brace core, sit between hips, and drive up evenly.',
        )
        self.user_a = User.objects.create_user(username='coach_user_a', password='StrongPassword!99')
        self.user_b = User.objects.create_user(username='coach_user_b', password='StrongPassword!99')

    def tearDown(self):
        cache.clear()

    def _login(self, username: str):
        res = self.api.post(
            '/api/auth/login/',
            data={'username': username, 'password': 'StrongPassword!99'},
            format='json',
            HTTP_HOST='localhost',
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.api.credentials(HTTP_AUTHORIZATION=f"Bearer {res.data['access']}")

    def _sample_report(self):
        return {
            'isGymWorkoutVideo': True,
            'exerciseName': 'Barbell Back Squat',
            'matchedLibraryExercise': 'Barbell Back Squat',
            'equipmentDetected': 'Barbell',
            'primaryMuscleGroup': 'Legs',
            'primaryMuscles': ['Quadriceps', 'Gluteus Maximus'],
            'secondaryMuscles': ['Adductors', 'Erector Spinae', 'Core'],
            'estimatedReps': 5,
            'cameraAngleFeedback': 'Great 45-degree angle with full body and bar path visible.',
            'isFormCorrect': False,
            'verdict': 'NEEDS_ADJUSTMENT',
            'formScore': 76,
            'overallSummary': 'Solid depth and bar stability, with mild knee cave on the final two reps.',
            'whatYouDidWell': ['Consistent squat depth below parallel', 'Controlled eccentric lowering'],
            'positioningBreakdown': {
                'stanceAndBase': 'Shoulder-width stance with stable midfoot balance.',
                'spineAndCore': 'Neutral spine on reps 1-3, slight brace loss on rep 4.',
                'jointAlignment': 'Right knee drifts slightly inward coming out of the hole.',
                'barOrWeightPath': 'Bar stays centered over midfoot on most reps.',
                'rangeOfMotion': 'Hip crease consistently reaches below knee level.',
                'tempoAndControl': 'Smooth 2-second descent without bouncing.',
            },
            'timestampedIssues': [
                {
                    'timestamp': '00:11',
                    'timestampSeconds': 11,
                    'severity': 'MEDIUM',
                    'bodyPart': 'Knees',
                    'issue': 'Knees cave slightly inward during ascent on rep 4.',
                    'correction': 'Push knees outward in line with toes and screw feet into the floor.',
                }
            ],
            'betterWayToLift': {
                'setupSteps': ['Set feet shoulder-width', 'Pull bar tight into upper traps', 'Take a big 360-degree breath'],
                'executionCues': ['Root feet like a tripod', 'Drive knees out over mid-toes', 'Lead chest and hips up together'],
                'breathingPattern': 'Inhale deeply at the top, hold brace through the bottom, exhale past the sticking point.',
                'idealTempo': '3-1-1-0 controlled descent with crisp drive up.',
                'keyFixFirst': 'Actively push your knees outward as you drive out of the bottom.',
            },
            'heavyWeightGuide': {
                'bracingTechnique': 'Use a 360-degree Valsalva brace expanding ribs and obliques against your core wall.',
                'leverageAndEfficiencyTips': ['Create upper-back shelf tightness by pulling elbows down', 'Keep bar centered over midfoot'],
                'warmupRampProtocol': ['Empty bar x 10', '50% x 5', '70% x 3', '85% x 1-2'],
                'safetyAndSpotterSetup': ['Set rack safety pins 2 inches below your bottom squat height'],
                'weakPointAccessories': ['Paused Back Squats', 'Bulgarian Split Squats', 'Banded Glute Bridges'],
                'progressionStrategy': 'Add 5 lbs only when all working sets stay at or below RPE 8.5 with zero knee collapse.',
            },
            'safetyDisclaimer': 'AI coaching provides educational form guidance and does not replace a certified coach or clinician.',
        }

    def test_sanitize_ai_error_redacts_api_keys(self):
        leaked = 'APIError 403 key=AQ.FakeTestKey1234567890abcdefGHIJKLMNOPQRSTUV and AIzaSyD1234567890abcdefGHIJKLMNOPQRSTUV'
        cleaned = sanitize_ai_error(leaked)
        self.assertNotIn('AQ.FakeTestKey', cleaned)
        self.assertNotIn('AIzaSyD123456', cleaned)
        self.assertIn('[REDACTED]', cleaned)

    def test_unauthenticated_ai_post_requires_auth(self):
        res = self.api.post('/api/ai/analyze-video/', {}, HTTP_HOST='localhost')
        self.assertEqual(res.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_rejects_missing_or_invalid_video_file(self):
        self._login('coach_user_a')

        missing = self.api.post('/api/ai/analyze-video/', {}, format='multipart', HTTP_HOST='localhost')
        self.assertEqual(missing.status_code, status.HTTP_400_BAD_REQUEST)

        bad_file = SimpleUploadedFile('notes.txt', b'not a video', content_type='text/plain')
        invalid = self.api.post(
            '/api/ai/analyze-video/',
            {'video': bad_file},
            format='multipart',
            HTTP_HOST='localhost',
        )
        self.assertEqual(invalid.status_code, status.HTTP_400_BAD_REQUEST)

    @patch('api.views.continue_coach_chat')
    @patch('api.views.analyze_workout_video')
    def test_video_analysis_chat_and_owner_isolation(self, mock_analyze, mock_chat):
        mock_analyze.return_value = (self._sample_report(), 'v1_test_interaction_1', 'gemini-4-hydrogen')
        mock_chat.return_value = ('Drive your knees out and keep your lats pinned tight.', 'v1_test_interaction_2')

        self._login('coach_user_a')
        sample_video = SimpleUploadedFile('squat_set.mp4', b'\x00\x00\x00\x18ftypmp42', content_type='video/mp4')
        create_res = self.api.post(
            '/api/ai/analyze-video/',
            {
                'video': sample_video,
                'weight_used': '225 lbs',
                'notes': '<b>Check</b> my depth and knees',
            },
            format='multipart',
            HTTP_HOST='localhost',
        )
        self.assertEqual(create_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(create_res.data['exerciseName'], 'Barbell Back Squat')
        self.assertEqual(create_res.data['primaryMuscleGroup'], 'Legs')
        self.assertEqual(create_res.data['verdict'], 'NEEDS_ADJUSTMENT')
        self.assertEqual(create_res.data['formScore'], 76)
        self.assertEqual(create_res.data['userNotes'], 'Check my depth and knees')
        analysis_id = create_res.data['id']

        # Follow-up coach chat
        chat_res = self.api.post(
            f'/api/ai/analyses/{analysis_id}/chat/',
            {'message': 'How do I warm up to 275 lbs safely?'},
            format='json',
            HTTP_HOST='localhost',
        )
        self.assertEqual(chat_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(chat_res.data['chatHistory']), 2)
        self.assertIn('Drive your knees out', chat_res.data['reply'])

        # List own analyses
        list_res = self.api.get('/api/ai/analyses/', HTTP_HOST='localhost')
        self.assertEqual(list_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(list_res.data), 1)

        # Owner isolation: user B cannot view, chat on, or delete user A's analysis
        self._login('coach_user_b')
        self.assertEqual(self.api.get(f'/api/ai/analyses/{analysis_id}/', HTTP_HOST='localhost').status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(
            self.api.post(
                f'/api/ai/analyses/{analysis_id}/chat/',
                {'message': 'Steal report'},
                format='json',
                HTTP_HOST='localhost',
            ).status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(self.api.delete(f'/api/ai/analyses/{analysis_id}/', HTTP_HOST='localhost').status_code, status.HTTP_404_NOT_FOUND)
        self.assertTrue(VideoFormAnalysis.objects.filter(id=analysis_id, user=self.user_a).exists())
