import {
  CoachChatMessage,
  FormAnalysisRecord,
  FormVerdict,
  VideoFormReport,
} from '../types';
import { sanitizeText } from './security';

const CUSTOM_GEMINI_KEY_STORAGE = 'flexpulse_direct_gemini_api_key';
const LOCAL_ANALYSES_PREFIX = 'flexpulse_ai_analyses_v1_';
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_SAVED_LOCAL_ANALYSES = 25;

const GEMINI_BASE = 'https://generativelanguage.googleapis.com';

const BUILD_TIME_GEMINI_KEY =
  typeof import.meta !== 'undefined' && (import.meta as unknown as { env?: Record<string, string> }).env
    ? ((import.meta as unknown as { env: Record<string, string> }).env.VITE_GEMINI_API_KEY || '').trim()
    : '';

const BUILD_TIME_GEMINI_MODEL =
  typeof import.meta !== 'undefined' && (import.meta as unknown as { env?: Record<string, string> }).env
    ? ((import.meta as unknown as { env: Record<string, string> }).env.VITE_GEMINI_MODEL || '').trim()
    : '';

const DEFAULT_FALLBACK_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-4-neon',
  'gemini-3.1-flash-lite',
];

const EXTENSION_TO_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.m4v': 'video/mp4',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg',
  '.3gp': 'video/3gpp',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
};

const ALLOWED_VIDEO_MIMES = new Set<string>([
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-m4v',
  'video/mpeg',
  'video/3gpp',
  'video/x-matroska',
  'video/avi',
  'video/x-msvideo',
]);

const COACH_SYSTEM_INSTRUCTION =
  'You are FlexPulse AI Form Coach, an elite Certified Strength and Conditioning Specialist (CSCS) ' +
  'and biomechanics coach. Analyze uploaded gym workout videos with honesty, precision, and practical ' +
  'actionable cues.\n' +
  'Rules:\n' +
  '1. Carefully inspect the actual video frames and motion across the entire clip.\n' +
  '2. Identify the exact exercise being performed (and match it to the provided FlexPulse library list when applicable), ' +
  'the primary muscle group, specific primary muscles, and secondary stabilizing muscles.\n' +
  '3. Judge honestly whether the form is CORRECT, NEEDS_ADJUSTMENT, or HIGH_RISK. Never flatter unsafe form.\n' +
  '4. Provide concrete positioning feedback (stance/base, spine/core, joint alignment, bar/weight path, range of motion, tempo/control).\n' +
  '5. Pinpoint mistakes with accurate MM:SS timestamps and integer timestampSeconds matching when they appear in the clip.\n' +
  '6. Explain the better way to lift step by step (setup, execution cues, breathing, ideal tempo, and the single highest-priority fix first).\n' +
  '7. Provide a dedicated heavy-weight lifting guide: core bracing (Valsalva/intra-abdominal pressure), ' +
  'biomechanical leverage and efficiency cues that make heavy weights feel more controlled and stable, ' +
  'a warm-up ramp protocol, safety/spotter/rack pin setup, weak-point accessory exercises, and progressive overload guidance.\n' +
  '8. If the uploaded video does NOT clearly show a gym exercise or workout movement, set isGymWorkoutVideo to false, ' +
  'explain clearly in overallSummary what was visible, and still fill all schema fields safely.\n' +
  '9. Use plain ASCII hyphens (-) instead of em dashes or en dashes.';

const CHAT_SYSTEM_INSTRUCTION =
  'You are FlexPulse AI Form Coach continuing a coaching conversation about a lifter\'s uploaded gym video. ' +
  'Give concise, practical, safe, biomechanics-backed strength coaching answers tailored to the exercise, ' +
  'positioning findings, and the lifter\'s question. Include specific cues, leverage tips, breathing/bracing, ' +
  'and safe progression advice for lifting heavy weights when relevant. Avoid diagnosing medical injuries; ' +
  'recommend seeing a clinician if the user reports sharp joint or nerve pain. ' +
  'Use plain ASCII hyphens (-) instead of em dashes or en dashes.';

export const VIDEO_FORM_REPORT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    isGymWorkoutVideo: { type: 'boolean' },
    exerciseName: { type: 'string' },
    matchedLibraryExercise: { type: 'string' },
    equipmentDetected: { type: 'string' },
    primaryMuscleGroup: {
      type: 'string',
      enum: ['Chest', 'Back', 'Legs', 'Shoulders', 'Arms', 'Core', 'Full Body', 'Other'],
    },
    primaryMuscles: { type: 'array', items: { type: 'string' } },
    secondaryMuscles: { type: 'array', items: { type: 'string' } },
    estimatedReps: { type: 'integer' },
    cameraAngleFeedback: { type: 'string' },
    isFormCorrect: { type: 'boolean' },
    verdict: { type: 'string', enum: ['CORRECT', 'NEEDS_ADJUSTMENT', 'HIGH_RISK'] },
    formScore: { type: 'integer' },
    overallSummary: { type: 'string' },
    whatYouDidWell: { type: 'array', items: { type: 'string' } },
    positioningBreakdown: {
      type: 'object',
      properties: {
        stanceAndBase: { type: 'string' },
        spineAndCore: { type: 'string' },
        jointAlignment: { type: 'string' },
        barOrWeightPath: { type: 'string' },
        rangeOfMotion: { type: 'string' },
        tempoAndControl: { type: 'string' },
      },
      required: [
        'stanceAndBase',
        'spineAndCore',
        'jointAlignment',
        'barOrWeightPath',
        'rangeOfMotion',
        'tempoAndControl',
      ],
    },
    timestampedIssues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          timestamp: { type: 'string' },
          timestampSeconds: { type: 'integer' },
          severity: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'] },
          bodyPart: { type: 'string' },
          issue: { type: 'string' },
          correction: { type: 'string' },
        },
        required: ['timestamp', 'timestampSeconds', 'severity', 'bodyPart', 'issue', 'correction'],
      },
    },
    betterWayToLift: {
      type: 'object',
      properties: {
        setupSteps: { type: 'array', items: { type: 'string' } },
        executionCues: { type: 'array', items: { type: 'string' } },
        breathingPattern: { type: 'string' },
        idealTempo: { type: 'string' },
        keyFixFirst: { type: 'string' },
      },
      required: ['setupSteps', 'executionCues', 'breathingPattern', 'idealTempo', 'keyFixFirst'],
    },
    heavyWeightGuide: {
      type: 'object',
      properties: {
        bracingTechnique: { type: 'string' },
        leverageAndEfficiencyTips: { type: 'array', items: { type: 'string' } },
        warmupRampProtocol: { type: 'array', items: { type: 'string' } },
        safetyAndSpotterSetup: { type: 'array', items: { type: 'string' } },
        weakPointAccessories: { type: 'array', items: { type: 'string' } },
        progressionStrategy: { type: 'string' },
      },
      required: [
        'bracingTechnique',
        'leverageAndEfficiencyTips',
        'warmupRampProtocol',
        'safetyAndSpotterSetup',
        'weakPointAccessories',
        'progressionStrategy',
      ],
    },
    safetyDisclaimer: { type: 'string' },
  },
  required: [
    'isGymWorkoutVideo',
    'exerciseName',
    'matchedLibraryExercise',
    'equipmentDetected',
    'primaryMuscleGroup',
    'primaryMuscles',
    'secondaryMuscles',
    'estimatedReps',
    'cameraAngleFeedback',
    'isFormCorrect',
    'verdict',
    'formScore',
    'overallSummary',
    'whatYouDidWell',
    'positioningBreakdown',
    'timestampedIssues',
    'betterWayToLift',
    'heavyWeightGuide',
    'safetyDisclaimer',
  ],
};

interface StoredDirectAnalysis extends FormAnalysisRecord {
  interactionId?: string;
}

export function getCustomGeminiApiKey(): string {
  try {
    return (localStorage.getItem(CUSTOM_GEMINI_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function saveCustomGeminiApiKey(key: string): void {
  const cleaned = key.trim();
  try {
    if (cleaned) {
      localStorage.setItem(CUSTOM_GEMINI_KEY_STORAGE, cleaned);
    } else {
      localStorage.removeItem(CUSTOM_GEMINI_KEY_STORAGE);
    }
  } catch {
    // Ignore storage failures
  }
}

export function getDirectGeminiApiKey(): string {
  return getCustomGeminiApiKey() || BUILD_TIME_GEMINI_KEY;
}

export function hasBuiltInDirectGeminiKey(): boolean {
  return Boolean(BUILD_TIME_GEMINI_KEY);
}

function getModelCandidates(): string[] {
  const ordered = [BUILD_TIME_GEMINI_MODEL, ...DEFAULT_FALLBACK_MODELS];
  const deduped: string[] = [];
  for (const model of ordered) {
    if (model && !deduped.includes(model)) {
      deduped.push(model);
    }
  }
  return deduped;
}

function redactSecretText(raw: string, activeKey?: string): string {
  let out = raw || '';
  if (activeKey && activeKey.length >= 8) {
    out = out.split(activeKey).join('[REDACTED]');
  }
  out = out.replace(/AIza[0-9A-Za-z_-]{25,}/g, '[REDACTED]');
  out = out.replace(/AQ\.[0-9A-Za-z_-]{20,}/g, '[REDACTED]');
  out = out.replace(/ya29\.[0-9A-Za-z_-]+/g, '[REDACTED]');
  out = out.replace(/([?&](?:key|api_key|apiKey|access_token)=)[^&\s"'<>()]+/gi, '$1[REDACTED]');
  out = out.replace(/\u2014|\u2013/g, '-').replace(/\s+/g, ' ').trim();
  return out.slice(0, 320);
}

function normalizeDashes<T>(value: T): T {
  if (typeof value === 'string') {
    return value.replace(/\u2014|\u2013/g, '-') as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map(item => normalizeDashes(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const next: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      next[k] = normalizeDashes(v);
    }
    return next as T;
  }
  return value;
}

function getStorageKey(username: string): string {
  const cleanUser = (username || 'athlete').toLowerCase().replace(/[^a-z0-9_.-]/g, '') || 'athlete';
  return `${LOCAL_ANALYSES_PREFIX}${cleanUser}`;
}

export function loadLocalFormAnalyses(username: string): StoredDirectAnalysis[] {
  try {
    const raw = localStorage.getItem(getStorageKey(username));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredDirectAnalysis[]) : [];
  } catch {
    return [];
  }
}

function saveLocalFormAnalyses(username: string, list: StoredDirectAnalysis[]): void {
  try {
    localStorage.setItem(getStorageKey(username), JSON.stringify(list.slice(0, MAX_SAVED_LOCAL_ANALYSES)));
  } catch {
    // Trim oldest entries if storage quota is tight
    try {
      localStorage.setItem(getStorageKey(username), JSON.stringify(list.slice(0, 8)));
    } catch {
      // Ignore quota failure
    }
  }
}

export function deleteLocalFormAnalysis(username: string, analysisId: number): void {
  const current = loadLocalFormAnalyses(username);
  saveLocalFormAnalyses(
    username,
    current.filter(item => item.id !== analysisId)
  );
}

function resolveMimeType(file: File): string {
  const cleanType = (file.type || '').split(';')[0].trim().toLowerCase();
  if (ALLOWED_VIDEO_MIMES.has(cleanType)) {
    return cleanType;
  }
  const lowerName = (file.name || '').toLowerCase();
  for (const [ext, mime] of Object.entries(EXTENSION_TO_MIME)) {
    if (lowerName.endsWith(ext)) {
      return mime;
    }
  }
  if (cleanType.startsWith('video/')) {
    return cleanType;
  }
  return '';
}

function extractInteractionText(data: Record<string, unknown>): string {
  const steps = Array.isArray(data.steps) ? (data.steps as Array<Record<string, unknown>>) : [];
  const textParts: string[] = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step.type !== 'model_output') continue;
    const content = Array.isArray(step.content) ? (step.content as Array<Record<string, unknown>>) : [];
    for (const part of content) {
      if (part.type === 'text' && typeof part.text === 'string') {
        textParts.push(part.text);
      }
    }
    if (textParts.length > 0) break;
  }
  return textParts.join('').trim();
}

function extractJsonObject(rawText: string): Record<string, unknown> {
  let cleaned = (rawText || '').trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  }
  return JSON.parse(cleaned) as Record<string, unknown>;
}

function isRetryableStatus(status: number, bodyText: string): boolean {
  if ([429, 500, 502, 503, 504].includes(status)) return true;
  const lower = bodyText.toLowerCase();
  return (
    lower.includes('high demand') ||
    lower.includes('service_unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('resource_exhausted')
  );
}

async function fetchTimed(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function uploadVideoToGeminiFiles(
  apiKey: string,
  file: File,
  mimeType: string,
  onProgress?: (stage: string) => void
): Promise<{ name: string; uri: string; mimeType: string }> {
  onProgress?.('Uploading video securely to Gemini...');

  const startRes = await fetchTimed(
    `${GEMINI_BASE}/upload/v1beta/files`,
    {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(file.size),
        'X-Goog-Upload-Header-Content-Type': mimeType,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        file: {
          display_name: sanitizeText(file.name || 'workout.mp4', 120) || 'workout.mp4',
        },
      }),
    },
    30000
  );

  if (!startRes.ok) {
    const errText = await startRes.text().catch(() => '');
    throw new Error(
      `Gemini upload initialization failed (${startRes.status}): ${redactSecretText(errText, apiKey)}`
    );
  }

  const uploadUrl = startRes.headers.get('x-goog-upload-url');
  if (!uploadUrl) {
    throw new Error('Gemini upload server did not return a resumable upload URL.');
  }

  const uploadRes = await fetchTimed(
    uploadUrl,
    {
      method: 'POST',
      headers: {
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize',
      },
      body: file,
    },
    180000
  );

  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(`Video upload failed (${uploadRes.status}): ${redactSecretText(errText, apiKey)}`);
  }

  const uploadJson = (await uploadRes.json()) as { file?: Record<string, unknown> };
  const fileMeta = uploadJson.file || (uploadJson as unknown as Record<string, unknown>);
  const fileName = String(fileMeta.name || '');
  let fileUri = String(fileMeta.uri || '');
  let fileState = String(fileMeta.state || '');
  let resolvedMime = String(fileMeta.mimeType || mimeType);

  if (!fileName || !fileUri) {
    throw new Error('Gemini Files API returned incomplete file metadata.');
  }

  // Poll until ACTIVE
  onProgress?.('Processing video frames & motion...');
  const deadline = Date.now() + 90000;
  let pollDelay = 2000;

  while (fileState.toUpperCase() !== 'ACTIVE') {
    if (fileState.toUpperCase() === 'FAILED') {
      throw new Error('Video processing failed. Try recording or exporting as a standard MP4 clip under 60 seconds.');
    }
    if (Date.now() > deadline) {
      throw new Error('Video processing timed out. Try trimming the clip to 1 working set (10-45 seconds).');
    }

    await new Promise(resolve => window.setTimeout(resolve, pollDelay));
    pollDelay = Math.min(Math.round(pollDelay * 1.35), 6000);

    const statusRes = await fetchTimed(
      `${GEMINI_BASE}/v1beta/${fileName}`,
      {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
      },
      20000
    );

    if (!statusRes.ok) {
      continue;
    }
    const statusJson = (await statusRes.json()) as Record<string, unknown>;
    fileState = String(statusJson.state || '');
    if (typeof statusJson.uri === 'string' && statusJson.uri) {
      fileUri = statusJson.uri;
    }
    if (typeof statusJson.mimeType === 'string' && statusJson.mimeType) {
      resolvedMime = statusJson.mimeType;
    }
  }

  return { name: fileName, uri: fileUri, mimeType: resolvedMime };
}

async function deleteGeminiFileQuietly(apiKey: string, fileName: string): Promise<void> {
  if (!fileName) return;
  try {
    await fetchTimed(
      `${GEMINI_BASE}/v1beta/${fileName}`,
      {
        method: 'DELETE',
        headers: { 'x-goog-api-key': apiKey },
      },
      15000
    );
  } catch {
    // Best-effort cleanup
  }
}

export interface DirectAnalyzeContext {
  username: string;
  preferredUnit: string;
  libraryExerciseNames: string[];
  topPrs?: string[];
  weightUsed?: string;
  notes?: string;
  onProgress?: (stage: string) => void;
}

export async function directAnalyzeWorkoutVideo(
  file: File,
  context: DirectAnalyzeContext
): Promise<FormAnalysisRecord> {
  const apiKey = getDirectGeminiApiKey();
  if (!apiKey) {
    throw new Error('No Gemini API key configured. Tap "AI Key" above to paste your Gemini API key.');
  }

  if (!file || file.size <= 0) {
    throw new Error('Selected video file is empty.');
  }
  if (file.size > MAX_VIDEO_BYTES) {
    throw new Error('Video exceeds the 50 MB limit. Please trim the clip to 1 working set (10-60 seconds).');
  }

  const mimeType = resolveMimeType(file);
  if (!mimeType) {
    throw new Error('Unsupported video format. Please choose an MP4, MOV, WEBM, M4V, or MKV clip.');
  }

  let uploadedName = '';
  try {
    const uploaded = await uploadVideoToGeminiFiles(apiKey, file, mimeType, context.onProgress);
    uploadedName = uploaded.name;

    context.onProgress?.('Analyzing posture, muscles & heavy-lifting mechanics...');

    const promptLines: string[] = [
      'Analyze this gym workout video clip and return the complete coaching report in the requested JSON schema.',
      `User preferred weight unit: ${context.preferredUnit || 'lbs'}`,
    ];
    if (context.weightUsed && context.weightUsed.trim()) {
      promptLines.push(`Weight lifted reported by user: ${sanitizeText(context.weightUsed, 60)}`);
    }
    if (context.notes && context.notes.trim()) {
      promptLines.push(`User goal or question for this clip: ${sanitizeText(context.notes, 500)}`);
    }
    if (context.topPrs && context.topPrs.length > 0) {
      promptLines.push(`User recent PRs in FlexPulse: ${context.topPrs.slice(0, 6).join(', ')}`);
    }
    if (context.libraryExerciseNames.length > 0) {
      promptLines.push(
        'FlexPulse Exercise Library names (set matchedLibraryExercise to the exact name if it matches, else empty string): ' +
          context.libraryExerciseNames.slice(0, 80).join(', ')
      );
    }

    let responseData: Record<string, unknown> | null = null;
    let lastErrorText = '';

    for (const modelName of getModelCandidates()) {
      const res = await fetchTimed(
        `${GEMINI_BASE}/v1/interactions`,
        {
          method: 'POST',
          headers: {
            'x-goog-api-key': apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: modelName,
            system_instruction: COACH_SYSTEM_INSTRUCTION,
            input: [
              {
                type: 'video',
                uri: uploaded.uri,
                mime_type: uploaded.mimeType,
              },
              {
                type: 'text',
                text: promptLines.join('\n'),
              },
            ],
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: VIDEO_FORM_REPORT_JSON_SCHEMA,
            },
          }),
        },
        150000
      );

      if (res.ok) {
        responseData = (await res.json()) as Record<string, unknown>;
        break;
      }

      const errBody = await res.text().catch(() => '');
      lastErrorText = redactSecretText(errBody, apiKey);
      if (isRetryableStatus(res.status, errBody)) {
        continue;
      }
      throw new Error(`AI analysis failed (${res.status}): ${lastErrorText}`);
    }

    if (!responseData) {
      throw new Error(`AI coaching models are temporarily busy. Please try again shortly. (${lastErrorText})`);
    }

    const rawOutput = extractInteractionText(responseData);
    if (!rawOutput) {
      throw new Error('AI Coach returned an empty analysis. Please retry.');
    }

    const parsedRaw = normalizeDashes(extractJsonObject(rawOutput));
    const report = parsedRaw as unknown as VideoFormReport;
    if (!report.matchedLibraryExercise) {
      report.matchedLibraryExercise = null;
    }

    const verdict: FormVerdict =
      report.verdict === 'CORRECT' || report.verdict === 'HIGH_RISK' || report.verdict === 'NEEDS_ADJUSTMENT'
        ? report.verdict
        : 'NEEDS_ADJUSTMENT';
    const formScore = Math.max(0, Math.min(100, Math.round(Number(report.formScore || 0))));
    report.verdict = verdict;
    report.formScore = formScore;

    const record: StoredDirectAnalysis = {
      id: Date.now(),
      videoFilename: sanitizeText(file.name || 'workout.mp4', 200),
      userNotes: sanitizeText(context.notes || '', 500),
      weightUsed: sanitizeText(context.weightUsed || '', 60),
      exerciseName: sanitizeText(report.exerciseName || 'Workout Clip', 150) || 'Workout Clip',
      primaryMuscleGroup: sanitizeText(String(report.primaryMuscleGroup || 'Full Body'), 60) || 'Full Body',
      verdict,
      formScore,
      report,
      chatHistory: [],
      canChat: true,
      createdAt: new Date().toISOString(),
      interactionId: typeof responseData.id === 'string' ? responseData.id : '',
    };

    const existing = loadLocalFormAnalyses(context.username);
    saveLocalFormAnalyses(context.username, [record, ...existing]);
    return record;
  } finally {
    if (uploadedName) {
      await deleteGeminiFileQuietly(apiKey, uploadedName);
    }
  }
}

export async function directSendFormCoachChat(
  username: string,
  analysisId: number,
  message: string
): Promise<{ reply: string; chatHistory: CoachChatMessage[] }> {
  const apiKey = getDirectGeminiApiKey();
  if (!apiKey) {
    throw new Error('No Gemini API key configured. Tap "AI Key" above to set your Gemini API key.');
  }

  const list = loadLocalFormAnalyses(username);
  const idx = list.findIndex(item => item.id === analysisId);
  if (idx === -1) {
    throw new Error('Saved analysis not found on this device.');
  }

  const target = list[idx];
  const cleanMessage = sanitizeText(message, 1000);
  if (!cleanMessage) {
    throw new Error('Message cannot be empty.');
  }

  const recentTurns = (target.chatHistory || []).slice(-8);
  const transcript = recentTurns
    .map(t => `${t.role === 'user' ? 'Lifter' : 'Coach'}: ${t.content}`)
    .join('\n');
  const compactReport = JSON.stringify(target.report || {}).slice(0, 6000);

  const fallbackPrompt =
    `Previously generated video form analysis report (JSON):\n${compactReport}\n\n` +
    (transcript ? `Recent conversation:\n${transcript}\n\n` : '') +
    `Lifter question: ${cleanMessage}\n\n` +
    'Reply concisely as FlexPulse AI Form Coach with actionable lifting cues.';

  let replyText = '';
  let nextInteractionId = target.interactionId || '';
  let lastErrorText = '';

  for (const modelName of getModelCandidates()) {
    if (target.interactionId) {
      try {
        const chainedRes = await fetchTimed(
          `${GEMINI_BASE}/v1/interactions`,
          {
            method: 'POST',
            headers: {
              'x-goog-api-key': apiKey,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: modelName,
              system_instruction: CHAT_SYSTEM_INSTRUCTION,
              previous_interaction_id: target.interactionId,
              input: cleanMessage,
            }),
          },
          60000
        );

        if (chainedRes.ok) {
          const data = (await chainedRes.json()) as Record<string, unknown>;
          const text = normalizeDashes(extractInteractionText(data));
          if (text) {
            replyText = text;
            if (typeof data.id === 'string' && data.id) nextInteractionId = data.id;
            break;
          }
        } else {
          const errBody = await chainedRes.text().catch(() => '');
          if (isRetryableStatus(chainedRes.status, errBody)) {
            lastErrorText = redactSecretText(errBody, apiKey);
            continue;
          }
        }
      } catch {
        // Fall through to full context prompt
      }
    }

    const res = await fetchTimed(
      `${GEMINI_BASE}/v1/interactions`,
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: modelName,
          system_instruction: CHAT_SYSTEM_INSTRUCTION,
          input: fallbackPrompt,
        }),
      },
      60000
    );

    if (res.ok) {
      const data = (await res.json()) as Record<string, unknown>;
      const text = normalizeDashes(extractInteractionText(data));
      if (text) {
        replyText = text;
        if (typeof data.id === 'string' && data.id) nextInteractionId = data.id;
        break;
      }
    }

    const errBody = await res.text().catch(() => '');
    lastErrorText = redactSecretText(errBody, apiKey);
    if (isRetryableStatus(res.status, errBody)) {
      continue;
    }
    throw new Error(`AI Coach chat failed (${res.status}): ${lastErrorText}`);
  }

  if (!replyText) {
    throw new Error(`AI Coach is temporarily busy. Please retry shortly. (${lastErrorText})`);
  }

  const nowIso = new Date().toISOString();
  const nextMessages: CoachChatMessage[] = [
    ...(target.chatHistory || []),
    { role: 'user', content: cleanMessage, createdAt: nowIso },
    { role: 'assistant', content: replyText, createdAt: nowIso },
  ];
  const updatedHistory: CoachChatMessage[] = nextMessages.slice(-40);

  list[idx] = {
    ...target,
    chatHistory: updatedHistory,
    interactionId: nextInteractionId,
  };
  saveLocalFormAnalyses(username, list);

  return { reply: replyText, chatHistory: updatedHistory };
}
