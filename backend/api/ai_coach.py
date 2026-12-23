"""
FlexPulse AI Form Coach service powered by Google Gemini Interactions API.
Handles video upload, structured biomechanical form analysis, heavy-lifting coaching,
and stateful follow-up Q&A with automatic model fallback and strict cleanup.
"""

from __future__ import annotations

import json
import os
import re
import tempfile
import time
from typing import Any, Literal

from django.conf import settings
from google import genai
from google.genai import errors as genai_errors
from google.genai import types as genai_types
from pydantic import BaseModel, Field


ALLOWED_VIDEO_MIME_TYPES = {
    'video/mp4',
    'video/quicktime',
    'video/webm',
    'video/x-m4v',
    'video/mpeg',
    'video/3gpp',
    'video/x-matroska',
    'video/avi',
    'video/x-msvideo',
}

EXTENSION_TO_MIME = {
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.m4v': 'video/mp4',
    '.mpeg': 'video/mpeg',
    '.mpg': 'video/mpeg',
    '.3gp': 'video/3gpp',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
}

DEFAULT_FALLBACK_MODELS = [
    'gemini-4-hydrogen',
    'gemini-3.5-flash-lite',
    'gemini-4-neon',
    'gemini-3.1-flash-lite',
]

COACH_SYSTEM_INSTRUCTION = (
    "You are FlexPulse AI Form Coach, an elite Certified Strength and Conditioning Specialist (CSCS) "
    "and biomechanics coach. Analyze uploaded gym workout videos with honesty, precision, and practical "
    "actionable cues.\n"
    "Rules:\n"
    "1. Carefully inspect the actual video frames and motion across the entire clip.\n"
    "2. Identify the exact exercise being performed (and match it to the provided FlexPulse library list when applicable), "
    "the primary muscle group, specific primary muscles, and secondary stabilizing muscles.\n"
    "3. Judge honestly whether the form is CORRECT, NEEDS_ADJUSTMENT, or HIGH_RISK. Never flatter unsafe form.\n"
    "4. Provide concrete positioning feedback (stance/base, spine/core, joint alignment, bar/weight path, range of motion, tempo/control).\n"
    "5. Pinpoint mistakes with accurate MM:SS timestamps and integer timestampSeconds matching when they appear in the clip.\n"
    "6. Explain the better way to lift step by step (setup, execution cues, breathing, ideal tempo, and the single highest-priority fix first).\n"
    "7. Provide a dedicated heavy-weight lifting guide: core bracing (Valsalva/intra-abdominal pressure), "
    "biomechanical leverage and efficiency cues that make heavy weights feel more controlled and stable, "
    "a warm-up ramp protocol, safety/spotter/rack pin setup, weak-point accessory exercises, and progressive overload guidance.\n"
    "8. If the uploaded video does NOT clearly show a gym exercise or workout movement, set isGymWorkoutVideo to false, "
    "explain clearly in overallSummary what was visible, and still fill all schema fields safely.\n"
    "9. Use plain ASCII hyphens (-) instead of em dashes or en dashes."
)

CHAT_SYSTEM_INSTRUCTION = (
    "You are FlexPulse AI Form Coach continuing a coaching conversation about a lifter's uploaded gym video. "
    "Give concise, practical, safe, biomechanics-backed strength coaching answers tailored to the exercise, "
    "positioning findings, and the lifter's question. Include specific cues, leverage tips, breathing/bracing, "
    "and safe progression advice for lifting heavy weights when relevant. Avoid diagnosing medical injuries; "
    "recommend seeing a clinician if the user reports sharp joint or nerve pain. "
    "Use plain ASCII hyphens (-) instead of em dashes or en dashes."
)


class FormTimestampIssueSchema(BaseModel):
    timestamp: str = Field(description='Timestamp in MM:SS format where the form issue occurs, e.g. 00:05.')
    timestampSeconds: int = Field(ge=0, description='Integer second offset in the video for seeking.')
    severity: Literal['LOW', 'MEDIUM', 'HIGH'] = Field(description='Severity level of the form issue.')
    bodyPart: str = Field(description='Body area involved, e.g. Lower Back, Knees, Elbows, Shoulders, Bar Path.')
    issue: str = Field(description='Specific mistake observed at this moment in the video.')
    correction: str = Field(description='Exact physical cue to correct this mistake immediately.')


class PositioningBreakdownSchema(BaseModel):
    stanceAndBase: str = Field(description='Assessment of foot placement, grip width, bench/seat contact, and base stability.')
    spineAndCore: str = Field(description='Assessment of spinal neutrality, ribcage stack, head/neck position, and bracing.')
    jointAlignment: str = Field(description='Assessment of knee tracking, elbow flare, wrist stacking, and shoulder position.')
    barOrWeightPath: str = Field(description='Assessment of bar path, dumbbell arc, or machine line of pull.')
    rangeOfMotion: str = Field(description='Assessment of depth, stretch, lockout, and full effective range of motion.')
    tempoAndControl: str = Field(description='Assessment of eccentric control, bouncing/momentum, pause, and concentric drive.')


class BetterWayToLiftSchema(BaseModel):
    setupSteps: list[str] = Field(description='3 to 5 clear setup steps before initiating rep 1.')
    executionCues: list[str] = Field(description='3 to 5 crisp internal/external cues to think about during each rep.')
    breathingPattern: str = Field(description='When to inhale, brace, and exhale during each rep.')
    idealTempo: str = Field(description='Recommended tempo notation and explanation, e.g. 3-1-1-0.')
    keyFixFirst: str = Field(description='Single most impactful adjustment to focus on in the very next set.')


class HeavyWeightGuideSchema(BaseModel):
    bracingTechnique: str = Field(description='How to brace torso, lats, glutes, and breathing to stabilize heavy loads safely.')
    leverageAndEfficiencyTips: list[str] = Field(description='3 to 5 biomechanical leverage and technique cues that make lifting heavier weight feel smoother and stronger.')
    warmupRampProtocol: list[str] = Field(description='3 to 4 progressive warm-up set steps leading up to heavy working weight.')
    safetyAndSpotterSetup: list[str] = Field(description='2 to 4 safety pin, spotter, or bail-out guidelines for heavy attempts.')
    weakPointAccessories: list[str] = Field(description='2 to 4 targeted accessory exercises that strengthen weak links observed in this clip.')
    progressionStrategy: str = Field(description='Practical progressive overload rule for adding weight safely without breaking form.')


class VideoFormReportSchema(BaseModel):
    isGymWorkoutVideo: bool = Field(description='True if a gym exercise or workout movement is visible in the video.')
    exerciseName: str = Field(description='Clear name of the exercise performed in the video.')
    matchedLibraryExercise: str = Field(
        default='',
        description='Exact exercise name from the provided FlexPulse library list if matched, otherwise empty string.',
    )
    equipmentDetected: str = Field(description='Equipment seen, e.g. Barbell, Dumbbell, Cable, Machine, Bodyweight.')
    primaryMuscleGroup: Literal['Chest', 'Back', 'Legs', 'Shoulders', 'Arms', 'Core', 'Full Body', 'Other'] = Field(
        description='Primary muscle group category.'
    )
    primaryMuscles: list[str] = Field(description='Specific primary target muscles worked.')
    secondaryMuscles: list[str] = Field(description='Secondary and stabilizing muscles worked.')
    estimatedReps: int = Field(ge=0, description='Number of repetitions observed in the clip.')
    cameraAngleFeedback: str = Field(description='Brief note on camera angle visibility and how to film even better next time.')
    isFormCorrect: bool = Field(description='True only if overall form is safe and solid; false if important corrections are needed.')
    verdict: Literal['CORRECT', 'NEEDS_ADJUSTMENT', 'HIGH_RISK'] = Field(description='Overall form verdict.')
    formScore: int = Field(ge=0, le=100, description='Overall form score from 0 to 100.')
    overallSummary: str = Field(description='2 to 3 sentence executive summary of the lift quality and primary takeaway.')
    whatYouDidWell: list[str] = Field(description='2 to 4 genuine positive aspects observed in the clip.')
    positioningBreakdown: PositioningBreakdownSchema
    timestampedIssues: list[FormTimestampIssueSchema] = Field(
        description='Chronological list of specific form issues observed with timestamps. Empty list if form is clean.'
    )
    betterWayToLift: BetterWayToLiftSchema
    heavyWeightGuide: HeavyWeightGuideSchema
    safetyDisclaimer: str = Field(
        description='Short reminder that AI form review supports training awareness and does not replace a certified coach or clinician.'
    )


class AICoachError(Exception):
    """Domain error with an HTTP status code safe to surface to clients."""

    def __init__(self, message: str, status_code: int = 500):
        super().__init__(message)
        self.status_code = status_code


def sanitize_ai_error(err: Any) -> str:
    """Redact API keys, tokens, and internal URLs from any exception string."""
    if isinstance(err, genai_errors.APIError):
        parts = []
        if getattr(err, 'code', None):
            parts.append(str(err.code))
        if getattr(err, 'status', None):
            parts.append(f'({err.status})')
        if getattr(err, 'message', None):
            parts.append(f': {err.message}')
        raw = ' '.join(parts) if parts else str(err)
    else:
        raw = str(err)

    api_key = getattr(settings, 'GEMINI_API_KEY', '') or os.environ.get('GEMINI_API_KEY', '')
    if api_key and len(api_key) >= 8:
        raw = raw.replace(api_key, '[REDACTED]')

    raw = re.sub(r'AIza[0-9A-Za-z_\-]{25,}', '[REDACTED]', raw)
    raw = re.sub(r'AQ\.[0-9A-Za-z_\-]{20,}', '[REDACTED]', raw)
    raw = re.sub(r'ya29\.[0-9A-Za-z_\-]+', '[REDACTED]', raw)
    raw = re.sub(r'([?&](?:key|api_key|apiKey|access_token)=)[^&\s"\'<>()]+', r'\1[REDACTED]', raw)
    raw = raw.replace('\u2014', '-').replace('\u2013', '-')
    raw = re.sub(r'\s+', ' ', raw).strip()
    return raw[:360]


def _normalize_dashes(obj: Any) -> Any:
    if isinstance(obj, str):
        return obj.replace('\u2014', '-').replace('\u2013', '-')
    if isinstance(obj, list):
        return [_normalize_dashes(item) for item in obj]
    if isinstance(obj, dict):
        return {k: _normalize_dashes(v) for k, v in obj.items()}
    return obj


def _get_api_key() -> str:
    key = (getattr(settings, 'GEMINI_API_KEY', '') or os.environ.get('GEMINI_API_KEY', '')).strip()
    if not key:
        raise AICoachError(
            'AI Form Coach is not configured on this server yet (missing GEMINI_API_KEY).',
            status_code=503,
        )
    return key


def _get_model_candidates() -> list[str]:
    primary = (getattr(settings, 'GEMINI_MODEL', '') or os.environ.get('GEMINI_MODEL', 'gemini-4-hydrogen')).strip()
    ordered = [primary, *DEFAULT_FALLBACK_MODELS]
    deduped: list[str] = []
    for model_name in ordered:
        if model_name and model_name not in deduped:
            deduped.append(model_name)
    return deduped


def _build_client(timeout_ms: int = 120_000, retry_attempts: int = 2) -> genai.Client:
    return genai.Client(
        api_key=_get_api_key(),
        http_options=genai_types.HttpOptions(
            timeout=timeout_ms,
            retry_options=genai_types.HttpRetryOptions(attempts=retry_attempts),
        ),
    )


def resolve_video_mime_and_ext(filename: str, content_type: str | None) -> tuple[str, str]:
    ext = os.path.splitext((filename or '').lower())[1]
    clean_ct = (content_type or '').split(';')[0].strip().lower()

    if clean_ct in ALLOWED_VIDEO_MIME_TYPES:
        resolved_ext = ext if ext in EXTENSION_TO_MIME else '.mp4'
        return clean_ct, resolved_ext

    if ext in EXTENSION_TO_MIME:
        return EXTENSION_TO_MIME[ext], ext

    raise AICoachError(
        'Unsupported video format. Please upload an MP4, MOV, WEBM, M4V, or MKV workout clip.',
        status_code=400,
    )


def _wait_for_file_active(client: genai.Client, file_name: str, max_wait_seconds: int = 90) -> Any:
    deadline = time.monotonic() + max_wait_seconds
    poll_interval = 2.0

    while time.monotonic() < deadline:
        file_obj = client.files.get(name=file_name)
        state = getattr(file_obj, 'state', None)
        state_name = state.name if hasattr(state, 'name') else str(state or '')

        if state == genai_types.FileState.ACTIVE or state_name.upper() == 'ACTIVE':
            return file_obj
        if state == genai_types.FileState.FAILED or state_name.upper() == 'FAILED':
            raise AICoachError(
                'Video processing failed on the AI server. Try exporting as a standard MP4 (H.264) clip under 60 seconds.',
                status_code=422,
            )

        time.sleep(poll_interval)
        poll_interval = min(poll_interval * 1.35, 6.0)

    raise AICoachError(
        'Video processing timed out. Try trimming your clip to a single working set (10 to 45 seconds).',
        status_code=504,
    )


def _is_retryable_model_error(err: Exception) -> bool:
    code = getattr(err, 'code', None)
    if code in (429, 500, 502, 503, 504):
        return True
    msg = str(err).lower()
    return any(
        token in msg
        for token in ('503', 'unavailable', 'high demand', 'overloaded', 'resource_exhausted', '429', 'timeout', 'timed out')
    )


def _extract_json_payload(raw_text: str) -> dict[str, Any]:
    cleaned = (raw_text or '').strip()
    if cleaned.startswith('```'):
        cleaned = re.sub(r'^```(?:json)?\s*', '', cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r'\s*```$', '', cleaned)
    return json.loads(cleaned)


def analyze_workout_video(
    uploaded_file: Any,
    *,
    library_exercise_names: list[str],
    user_context: dict[str, Any],
    weight_used: str = '',
    user_notes: str = '',
) -> tuple[dict[str, Any], str, str]:
    """
    Upload a workout video to Gemini Files API, run structured form analysis,
    clean up temporary local and remote files, and return (report_dict, interaction_id, model_used).
    """
    max_bytes = getattr(settings, 'AI_VIDEO_MAX_BYTES', 50 * 1024 * 1024)
    file_size = getattr(uploaded_file, 'size', 0) or 0
    if file_size <= 0:
        raise AICoachError('Uploaded video file is empty.', status_code=400)
    if file_size > max_bytes:
        max_mb = round(max_bytes / (1024 * 1024))
        raise AICoachError(
            f'Video exceeds the {max_mb} MB upload limit. Please trim the clip to a single set (10-60 seconds).',
            status_code=400,
        )

    mime_type, ext = resolve_video_mime_and_ext(
        getattr(uploaded_file, 'name', 'workout.mp4'),
        getattr(uploaded_file, 'content_type', ''),
    )

    client = _build_client(timeout_ms=150_000, retry_attempts=1)
    tmp_path: str | None = None
    remote_file: Any = None

    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=ext) as tmp:
            tmp_path = tmp.name
            for chunk in uploaded_file.chunks():
                tmp.write(chunk)

        try:
            remote_file = client.files.upload(
                file=tmp_path,
                config=genai_types.UploadFileConfig(
                    display_name=os.path.basename(getattr(uploaded_file, 'name', f'workout{ext}'))[:120],
                    mime_type=mime_type,
                ),
            )
            remote_file = _wait_for_file_active(client, remote_file.name)
        except AICoachError:
            raise
        except Exception as exc:
            raise AICoachError(
                f'Failed to upload video for analysis: {sanitize_ai_error(exc)}',
                status_code=502,
            ) from exc

        context_lines = [
            'Analyze this gym workout video clip and return the complete coaching report in the requested JSON schema.',
        ]
        if weight_used:
            context_lines.append(f'Weight lifted reported by user: {weight_used}')
        if user_notes:
            context_lines.append(f'User goal or question for this clip: {user_notes}')
        if user_context.get('preferred_unit'):
            context_lines.append(f"User preferred weight unit: {user_context['preferred_unit']}")
        if user_context.get('height_cm'):
            context_lines.append(f"User height: {user_context['height_cm']} cm")
        if user_context.get('body_weight'):
            context_lines.append(f"User body weight: {user_context['body_weight']} {user_context.get('preferred_unit', 'lbs')}")
        if user_context.get('top_prs'):
            pr_summary = ', '.join(user_context['top_prs'][:6])
            context_lines.append(f'User recent PRs in FlexPulse: {pr_summary}')
        if library_exercise_names:
            context_lines.append(
                'FlexPulse Exercise Library names (set matchedLibraryExercise to the exact name if it matches, else empty string): '
                + ', '.join(library_exercise_names[:80])
            )

        prompt_text = '\n'.join(context_lines)
        schema = VideoFormReportSchema.model_json_schema()

        last_error: Exception | None = None
        interaction: Any = None
        model_used = ''

        for model_name in _get_model_candidates():
            try:
                interaction = client.interactions.create(
                    model=model_name,
                    system_instruction=COACH_SYSTEM_INSTRUCTION,
                    input=[
                        {
                            'type': 'video',
                            'uri': remote_file.uri,
                            'mime_type': remote_file.mime_type or mime_type,
                        },
                        {
                            'type': 'text',
                            'text': prompt_text,
                        },
                    ],
                    response_format={
                        'type': 'text',
                        'mime_type': 'application/json',
                        'schema': schema,
                    },
                )
                model_used = model_name
                break
            except Exception as exc:
                last_error = exc
                if _is_retryable_model_error(exc):
                    continue
                raise AICoachError(
                    f'AI analysis failed: {sanitize_ai_error(exc)}',
                    status_code=502,
                ) from exc

        if interaction is None:
            raise AICoachError(
                f'AI coaching models are temporarily busy. Please retry in a moment. ({sanitize_ai_error(last_error)})',
                status_code=503,
            )

        raw_output = getattr(interaction, 'output_text', '') or ''
        try:
            parsed_model = VideoFormReportSchema.model_validate(_extract_json_payload(raw_output))
        except Exception as exc:
            raise AICoachError(
                f'AI returned an unexpected response format. Please retry. ({sanitize_ai_error(exc)})',
                status_code=502,
            ) from exc

        report_dict = _normalize_dashes(parsed_model.model_dump())
        if not report_dict.get('matchedLibraryExercise'):
            report_dict['matchedLibraryExercise'] = None

        interaction_id = str(getattr(interaction, 'id', '') or '')
        return report_dict, interaction_id, model_used

    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
        if remote_file is not None and getattr(remote_file, 'name', None):
            try:
                client.files.delete(name=remote_file.name)
            except Exception:
                pass


def continue_coach_chat(
    *,
    user_message: str,
    report_json: dict[str, Any],
    chat_history: list[dict[str, Any]],
    previous_interaction_id: str = '',
) -> tuple[str, str]:
    """
    Answer a follow-up coaching question using the saved interaction or report context.
    Returns (assistant_reply, new_interaction_id).
    """
    client = _build_client(timeout_ms=60_000, retry_attempts=1)

    compact_context = json.dumps(report_json, ensure_ascii=True)[:6000]
    recent_turns = chat_history[-8:] if isinstance(chat_history, list) else []
    transcript_lines = []
    for turn in recent_turns:
        role = 'Lifter' if turn.get('role') == 'user' else 'Coach'
        transcript_lines.append(f"{role}: {turn.get('content', '')}")
    transcript_block = '\n'.join(transcript_lines)

    fallback_prompt = (
        f'Previously generated video form analysis report (JSON):\n{compact_context}\n\n'
        + (f'Recent conversation:\n{transcript_block}\n\n' if transcript_block else '')
        + f'Lifter question: {user_message}\n\n'
        'Reply concisely as FlexPulse AI Form Coach with actionable lifting cues.'
    )

    last_error: Exception | None = None
    for model_name in _get_model_candidates():
        try:
            # First try chaining with previous_interaction_id if available
            if previous_interaction_id:
                try:
                    interaction = client.interactions.create(
                        model=model_name,
                        system_instruction=CHAT_SYSTEM_INSTRUCTION,
                        previous_interaction_id=previous_interaction_id,
                        input=user_message,
                    )
                    reply = _normalize_dashes((getattr(interaction, 'output_text', '') or '').strip())
                    if reply:
                        return reply, str(getattr(interaction, 'id', '') or previous_interaction_id)
                except Exception as chain_err:
                    # If previous interaction expired or mismatched model, fall through to context prompt
                    if _is_retryable_model_error(chain_err):
                        last_error = chain_err
                        continue

            interaction = client.interactions.create(
                model=model_name,
                system_instruction=CHAT_SYSTEM_INSTRUCTION,
                input=fallback_prompt,
            )
            reply = _normalize_dashes((getattr(interaction, 'output_text', '') or '').strip())
            if not reply:
                raise AICoachError('AI Coach returned an empty reply. Please try again.', status_code=502)
            return reply, str(getattr(interaction, 'id', '') or '')
        except AICoachError:
            raise
        except Exception as exc:
            last_error = exc
            if _is_retryable_model_error(exc):
                continue
            raise AICoachError(
                f'AI Coach chat failed: {sanitize_ai_error(exc)}',
                status_code=502,
            ) from exc

    raise AICoachError(
        f'AI Coach is temporarily busy. Please try again shortly. ({sanitize_ai_error(last_error)})',
        status_code=503,
    )
