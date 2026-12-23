import { Capacitor } from '@capacitor/core';
import seedRaw from '../../seed.json';
import {
  CoachChatMessage,
  CompletedWorkout,
  Exercise,
  FormAnalysisRecord,
  PersonalRecord,
  WorkoutDay,
  WorkoutProgram,
  WorkoutSession,
} from '../types';
import {
  formatApiError,
  isValidImageSrc,
  isValidUsername,
  sanitizeText,
} from './security';
import {
  deleteLocalFormAnalysis,
  directAnalyzeWorkoutVideo,
  directSendFormCoachChat,
  loadLocalFormAnalyses,
} from './directGeminiCoach';

export type ConnectionMode = 'auto' | 'offline' | 'remote';

export interface ServerConfig {
  mode: ConnectionMode;
  serverUrl: string;
}

export interface ProfilePayload {
  username: string;
  email: string;
  password?: string;
  profile: {
    preferred_unit: string;
    default_rest_duration: number;
    bio: string;
    profile_picture: string;
    background_picture: string;
    height: string;
    weight: string;
    body_fat: string;
    chest: string;
    waist: string;
    biceps: string;
    thighs: string;
    calves: string;
  };
}

interface StoredLocalUser {
  id: number;
  username: string;
  email: string;
  salt: string;
  passwordHash: string;
  profile: ProfilePayload['profile'];
  workouts: CompletedWorkout[];
  prs: PersonalRecord[];
}

interface LocalDatabase {
  nextUserId: number;
  users: Record<string, StoredLocalUser>;
}

const SERVER_CONFIG_KEY = 'flexpulse_server_config';
const LOCAL_DB_KEY = 'flexpulse_local_db_v1';
const DEFAULT_ENV_API_URL =
  typeof import.meta !== 'undefined' && (import.meta as unknown as { env?: Record<string, string> }).env
    ? ((import.meta as unknown as { env: Record<string, string> }).env.VITE_API_BASE_URL || '').trim()
    : '';

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isLocalToken(token: string | null | undefined): boolean {
  return Boolean(token && token.startsWith('local:'));
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  const withoutApi = trimmed.endsWith('/api') ? trimmed.slice(0, -4) : trimmed;
  if (!/^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?(\/.*)?$/.test(withoutApi)) {
    return '';
  }
  return withoutApi;
}

export function getServerConfig(): ServerConfig {
  try {
    const raw = localStorage.getItem(SERVER_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ServerConfig>;
      const mode: ConnectionMode =
        parsed.mode === 'offline' || parsed.mode === 'remote' || parsed.mode === 'auto'
          ? parsed.mode
          : 'auto';
      const serverUrl = normalizeServerUrl(parsed.serverUrl || DEFAULT_ENV_API_URL);
      return { mode, serverUrl };
    }
  } catch {
    // Ignore storage read error
  }
  return {
    mode: 'auto',
    serverUrl: normalizeServerUrl(DEFAULT_ENV_API_URL),
  };
}

export function saveServerConfig(config: ServerConfig): ServerConfig {
  const normalized: ServerConfig = {
    mode: config.mode,
    serverUrl: normalizeServerUrl(config.serverUrl),
  };
  localStorage.setItem(SERVER_CONFIG_KEY, JSON.stringify(normalized));
  return normalized;
}

function getApiBaseUrl(): string | null {
  const cfg = getServerConfig();
  if (cfg.mode === 'offline') {
    return null;
  }
  if (cfg.serverUrl) {
    return `${cfg.serverUrl}/api`;
  }
  if (isNativeApp()) {
    // On native Android with no remote server configured, use built-in on-device mode
    return cfg.mode === 'remote' ? 'https://flexpulse.app/api' : null;
  }
  return '/api';
}

export function getSeedExercises(): Exercise[] {
  const list = Array.isArray(seedRaw.exercises) ? seedRaw.exercises : [];
  return list.map(ex => ({
    id: String(ex.id),
    name: String(ex.name),
    muscleGroup: ex.muscleGroup as Exercise['muscleGroup'],
    equipment: ex.equipment as Exercise['equipment'],
    category: ex.category as Exercise['category'],
    instructions: String(ex.instructions || ''),
    isCustom: false,
  }));
}

export function getSeedPrograms(): WorkoutProgram[] {
  const list = Array.isArray(seedRaw.programs) ? seedRaw.programs : [];
  return list.map(prog => ({
    id: String(prog.id),
    name: String(prog.name),
    shortName: prog.shortName ? String(prog.shortName) : String(prog.name).slice(0, 4).toUpperCase(),
    split: (prog.split as WorkoutProgram['split']) || 'Custom',
    description: String(prog.description || ''),
    frequency: prog.frequency ? String(prog.frequency) : 'Varies',
    difficulty: (prog.difficulty as WorkoutProgram['difficulty']) || 'Intermediate',
    goal: (prog.goal as WorkoutProgram['goal']) || 'General Fitness',
    isCustom: false,
    days: Array.isArray(prog.days)
      ? prog.days.map(day => ({
          id: String(day.id),
          label: day.label ? String(day.label) : undefined,
          name: String(day.name),
          musclesFocus: Array.isArray(day.musclesFocus)
            ? (day.musclesFocus as WorkoutDay['musclesFocus'])
            : [],
          exercises: Array.isArray(day.exercises)
            ? day.exercises.map(item => ({
                exerciseId: String(item.exerciseId),
                sets: Number(item.sets || 3),
                reps: String(item.reps || '10'),
                restSeconds: Number(item.restSeconds || 90),
                notes: 'notes' in item && item.notes ? String(item.notes) : undefined,
              }))
            : [],
        }))
      : [],
  }));
}

function defaultProfileFields(): ProfilePayload['profile'] {
  return {
    preferred_unit: 'lbs',
    default_rest_duration: 120,
    bio: '',
    profile_picture: '',
    background_picture: '',
    height: '',
    weight: '',
    body_fat: '',
    chest: '',
    waist: '',
    biceps: '',
    thighs: '',
    calves: '',
  };
}

function loadLocalDb(): LocalDatabase {
  try {
    const raw = localStorage.getItem(LOCAL_DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LocalDatabase;
      if (parsed && typeof parsed.users === 'object' && parsed.users !== null) {
        return {
          nextUserId: Number(parsed.nextUserId || 1),
          users: parsed.users,
        };
      }
    }
  } catch {
    // Reset corrupted local database
  }
  return { nextUserId: 1, users: {} };
}

function saveLocalDb(db: LocalDatabase): void {
  localStorage.setItem(LOCAL_DB_KEY, JSON.stringify(db));
}

function randomHex(bytesLength = 16): string {
  const bytes = new Uint8Array(bytesLength);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytesLength; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

function fallbackDigest(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const material = `${salt}:${password}:flexpulse-v2`;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const encoded = new TextEncoder().encode(material);
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fall back to deterministic hash in non-secure test contexts
  }
  return fallbackDigest(material);
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 6000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function isJsonResponse(res: Response): boolean {
  const contentType = res.headers.get('content-type') || '';
  return contentType.includes('application/json');
}

async function localRegister(
  username: string,
  email: string,
  password: string
): Promise<{ ok: boolean; error?: string }> {
  const cleanUsername = sanitizeText(username, 30);
  const cleanEmail = sanitizeText(email, 254).toLowerCase();

  if (!isValidUsername(cleanUsername)) {
    return {
      ok: false,
      error: 'Username must be 3-30 chars using letters, numbers, _, -, or . only.',
    };
  }
  if (password.length < 8) {
    return { ok: false, error: 'Password must be at least 8 characters long.' };
  }
  if (/^\d+$/.test(password)) {
    return { ok: false, error: 'Password cannot be entirely numeric.' };
  }

  const db = loadLocalDb();
  const key = cleanUsername.toLowerCase();
  if (db.users[key]) {
    return { ok: false, error: 'username: A user with that username already exists.' };
  }

  const salt = randomHex(16);
  const passwordHash = await hashPassword(password, salt);
  db.users[key] = {
    id: db.nextUserId++,
    username: cleanUsername,
    email: cleanEmail,
    salt,
    passwordHash,
    profile: defaultProfileFields(),
    workouts: [],
    prs: [],
  };
  saveLocalDb(db);
  return { ok: true };
}

async function localLogin(
  username: string,
  password: string
): Promise<{ ok: boolean; token?: string; username?: string; isOffline?: boolean; error?: string }> {
  const cleanUsername = sanitizeText(username, 30);
  const db = loadLocalDb();
  const user = db.users[cleanUsername.toLowerCase()];
  if (!user) {
    return {
      ok: false,
      error: 'No account found on this device. Tap Register below to create one.',
    };
  }
  const computed = await hashPassword(password, user.salt);
  if (computed !== user.passwordHash) {
    return { ok: false, error: 'Invalid username or password.' };
  }
  const token = `local:${user.username}:${randomHex(12)}`;
  return { ok: true, token, username: user.username, isOffline: true };
}

export async function apiRegister(
  username: string,
  email: string,
  password: string
): Promise<{ ok: boolean; isOffline?: boolean; error?: string }> {
  const apiBase = getApiBaseUrl();
  const cfg = getServerConfig();

  if (!apiBase) {
    const res = await localRegister(username, email, password);
    return { ...res, isOffline: true };
  }

  try {
    const res = await fetchWithTimeout(`${apiBase}/auth/register/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, email, password }),
    });

    if (!isJsonResponse(res) && res.status >= 404 && cfg.mode === 'auto') {
      const localRes = await localRegister(username, email, password);
      return { ...localRes, isOffline: true };
    }

    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      return { ok: true, isOffline: false };
    }
    return {
      ok: false,
      error: formatApiError(data, 'Unable to create account. Check your details.'),
    };
  } catch {
    if (cfg.mode === 'auto') {
      const localRes = await localRegister(username, email, password);
      return { ...localRes, isOffline: true };
    }
    return { ok: false, error: 'Failed to connect to server. Check Server Sync URL or switch to Offline Mode.' };
  }
}

export async function apiLogin(
  username: string,
  password: string
): Promise<{ ok: boolean; token?: string; username?: string; isOffline?: boolean; error?: string }> {
  const apiBase = getApiBaseUrl();
  const cfg = getServerConfig();

  if (!apiBase) {
    return localLogin(username, password);
  }

  try {
    const res = await fetchWithTimeout(`${apiBase}/auth/login/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });

    if (!isJsonResponse(res) && res.status >= 404 && cfg.mode === 'auto') {
      return localLogin(username, password);
    }

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok && typeof data.access === 'string') {
      return {
        ok: true,
        token: data.access,
        username,
        isOffline: false,
      };
    }
    return {
      ok: false,
      error: formatApiError(data, 'Invalid username or password.'),
    };
  } catch {
    if (cfg.mode === 'auto') {
      return localLogin(username, password);
    }
    return { ok: false, error: 'Failed to connect to server. Check Server Sync URL or switch to Offline Mode.' };
  }
}

function getCustomPrograms(): WorkoutProgram[] {
  try {
    const savedCustom = localStorage.getItem('flexpulse_custom_programs');
    return savedCustom ? (JSON.parse(savedCustom) as WorkoutProgram[]) : [];
  } catch {
    return [];
  }
}

interface PendingWorkoutItem {
  title: string;
  started_at: string;
  completed_at: string;
  duration_seconds: number;
  status: 'COMPLETED';
  sets: {
    exercise_name: string;
    exercise_id: number;
    set_number: number;
    weight_lbs: number;
    reps: number;
    rpe?: number;
  }[];
}

function getPendingKey(username: string): string {
  return `flexpulse_pending_workouts_${username.toLowerCase()}`;
}

async function flushPendingWorkouts(
  apiBase: string,
  token: string,
  username: string,
  serverExercises: Exercise[]
): Promise<void> {
  const key = getPendingKey(username);
  let pending: PendingWorkoutItem[] = [];
  try {
    const raw = localStorage.getItem(key);
    pending = raw ? (JSON.parse(raw) as PendingWorkoutItem[]) : [];
  } catch {
    pending = [];
  }
  if (pending.length === 0) return;

  const remaining: PendingWorkoutItem[] = [];
  for (const item of pending) {
    try {
      const mappedSets = item.sets.map(s => {
        const matched = serverExercises.find(
          ex => ex.name.toLowerCase() === s.exercise_name.toLowerCase()
        );
        const resolvedId = matched
          ? parseInt(matched.id.replace('ex-', ''), 10)
          : s.exercise_id;
        return {
          exercise_id: resolvedId,
          set_number: s.set_number,
          weight_lbs: s.weight_lbs,
          reps: s.reps,
          rpe: s.rpe,
        };
      });

      const res = await fetchWithTimeout(`${apiBase}/workouts/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: item.title,
          started_at: item.started_at,
          completed_at: item.completed_at,
          duration_seconds: item.duration_seconds,
          status: item.status,
          sets: mappedSets,
        }),
      });
      if (!res.ok && res.status >= 500) {
        remaining.push(item);
      }
    } catch {
      remaining.push(item);
    }
  }

  if (remaining.length > 0) {
    localStorage.setItem(key, JSON.stringify(remaining));
  } else {
    localStorage.removeItem(key);
  }
}

export interface BootstrapResult {
  unauthorized: boolean;
  isOffline: boolean;
  isAdmin: boolean;
  username: string;
  exercises: Exercise[];
  programs: WorkoutProgram[];
  prs: PersonalRecord[];
  workouts: CompletedWorkout[];
}

export async function apiBootstrapData(
  token: string,
  fallbackUsername: string
): Promise<BootstrapResult> {
  const customPrograms = getCustomPrograms();
  const apiBase = getApiBaseUrl();

  if (isLocalToken(token) || !apiBase) {
    const db = loadLocalDb();
    const tokenUser = token.startsWith('local:') ? token.split(':')[1] || fallbackUsername : fallbackUsername;
    const localUser = db.users[tokenUser.toLowerCase()];
    const seedExercises = getSeedExercises();
    const seedPrograms = [...getSeedPrograms(), ...customPrograms];
    localStorage.setItem('flexpulse_cached_exercises', JSON.stringify(seedExercises));
    localStorage.setItem('flexpulse_cached_programs', JSON.stringify(seedPrograms));

    return {
      unauthorized: isLocalToken(token) && !localUser,
      isOffline: true,
      isAdmin: false,
      username: localUser?.username || tokenUser || 'Athlete',
      exercises: seedExercises,
      programs: seedPrograms,
      prs: localUser?.prs || [],
      workouts: localUser?.workouts || [],
    };
  }

  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
    };

    const [profileRes, exRes, rtRes] = await Promise.all([
      fetchWithTimeout(`${apiBase}/profile/`, { headers }),
      fetchWithTimeout(`${apiBase}/exercises/`, { headers }),
      fetchWithTimeout(`${apiBase}/routines/`, { headers }),
    ]);

    if (
      profileRes.status === 401 ||
      profileRes.status === 403 ||
      exRes.status === 401 ||
      rtRes.status === 401
    ) {
      return {
        unauthorized: true,
        isOffline: false,
        isAdmin: false,
        username: fallbackUsername,
        exercises: [],
        programs: [],
        prs: [],
        workouts: [],
      };
    }

    if (!exRes.ok || !rtRes.ok) {
      throw new Error('Server response not ok');
    }

    const profileData = profileRes.ok ? ((await profileRes.json()) as Record<string, unknown>) : null;
    const exData = (await exRes.json()) as Record<string, unknown>[];
    const rtData = (await rtRes.json()) as Record<string, unknown>[];

    const resolvedUsername =
      profileData && typeof profileData.username === 'string' && profileData.username
        ? profileData.username
        : fallbackUsername;

    if (profileData) {
      localStorage.setItem(
        `flexpulse_cached_profile_${resolvedUsername.toLowerCase()}`,
        JSON.stringify(profileData)
      );
    }

    const mappedExercises: Exercise[] = Array.isArray(exData)
      ? exData.map(e => ({
          id: `ex-${e.id}`,
          name: String(e.name || ''),
          muscleGroup: e.muscle_group as Exercise['muscleGroup'],
          equipment: e.equipment as Exercise['equipment'],
          category: e.category as Exercise['category'],
          instructions: String(e.instructions || ''),
          isCustom: Boolean(e.is_custom),
        }))
      : getSeedExercises();

    await flushPendingWorkouts(apiBase, token, resolvedUsername, mappedExercises);

    const [prRes, workoutsRes] = await Promise.all([
      fetchWithTimeout(`${apiBase}/prs/`, { headers }),
      fetchWithTimeout(`${apiBase}/workouts/`, { headers }),
    ]);
    const prData = prRes.ok ? ((await prRes.json()) as Record<string, unknown>[]) : [];
    const workoutsData = workoutsRes.ok ? ((await workoutsRes.json()) as Record<string, unknown>[]) : [];

    const mappedPrs: PersonalRecord[] = Array.isArray(prData)
      ? prData.map(pr => {
          const w = parseFloat(String(pr.weight_lbs || 0));
          const reps = Number(pr.reps || 1);
          return {
            id: `pr-${pr.id}`,
            exerciseName: String(pr.exercise_name || ''),
            muscleGroup: (pr.muscle_group as PersonalRecord['muscleGroup']) || 'Chest',
            weightLbs: w,
            reps,
            estimated1RM: Math.round(w * (1 + reps / 30)),
            achievedAt: String(pr.logged_at || new Date().toISOString()),
          };
        })
      : [];

    const mappedWorkouts: CompletedWorkout[] = Array.isArray(workoutsData)
      ? workoutsData.map(w => ({
          id: `wk-${w.id}`,
          title: String(w.title || 'Workout'),
          startedAt: String(w.started_at || ''),
          completedAt: w.completed_at ? String(w.completed_at) : undefined,
          durationSeconds: Number(w.duration_seconds || 0),
          totalVolumeLbs: parseFloat(String(w.total_volume_lbs || 0)),
          status: String(w.status || 'COMPLETED'),
          setsCount: Array.isArray(w.sets) ? w.sets.length : 0,
        }))
      : [];

    const mappedPrograms: WorkoutProgram[] = Array.isArray(rtData)
      ? rtData.map(r => {
          const name = String(r.name || '');
          let chunkSize = 6;
          if (name.includes('Stronglifts')) chunkSize = 3;
          else if (name.includes('3')) chunkSize = 5;

          const rawExercises = Array.isArray(r.exercises)
            ? (r.exercises as Record<string, unknown>[])
            : [];
          const days: WorkoutDay[] = [];
          for (let i = 0; i < rawExercises.length; i += chunkSize) {
            const chunk = rawExercises.slice(i, i + chunkSize);
            days.push({
              id: `day-${r.id}-${i / chunkSize + 1}`,
              label: `Day ${i / chunkSize + 1}`,
              name: `Workout ${i / chunkSize + 1}`,
              musclesFocus: [],
              exercises: chunk.map(re => {
                const exObj = (re.exercise || {}) as Record<string, unknown>;
                return {
                  exerciseId: `ex-${exObj.id}`,
                  sets: Number(re.target_sets || 3),
                  reps: String(re.target_reps || '10'),
                  restSeconds: 90,
                  notes: String(re.notes || ''),
                };
              }),
            });
          }

          return {
            id: `prog-${r.id}`,
            name,
            shortName: name.substring(0, 4).toUpperCase(),
            split: 'Custom',
            description: String(r.description || ''),
            frequency: 'Varies',
            difficulty: 'Intermediate',
            goal: 'General Fitness',
            days,
          };
        })
      : getSeedPrograms();

    const mergedPrograms = [...mappedPrograms, ...customPrograms];
    localStorage.setItem('flexpulse_cached_exercises', JSON.stringify(mappedExercises));
    localStorage.setItem('flexpulse_cached_programs', JSON.stringify(mergedPrograms));
    localStorage.setItem(
      `flexpulse_cached_prs_${resolvedUsername.toLowerCase()}`,
      JSON.stringify(mappedPrs)
    );
    localStorage.setItem(
      `flexpulse_cached_workouts_${resolvedUsername.toLowerCase()}`,
      JSON.stringify(mappedWorkouts)
    );

    return {
      unauthorized: false,
      isOffline: false,
      isAdmin: Boolean(profileData?.is_staff),
      username: resolvedUsername,
      exercises: mappedExercises,
      programs: mergedPrograms,
      prs: mappedPrs,
      workouts: mappedWorkouts,
    };
  } catch {
    // Offline fallback using cached server data or seeded exercises/programs
    let cachedExercises: Exercise[] = [];
    let cachedPrograms: WorkoutProgram[] = [];
    let cachedPrs: PersonalRecord[] = [];
    let cachedWorkouts: CompletedWorkout[] = [];
    try {
      const exRaw = localStorage.getItem('flexpulse_cached_exercises');
      cachedExercises = exRaw ? (JSON.parse(exRaw) as Exercise[]) : [];
    } catch {
      cachedExercises = [];
    }
    try {
      const progRaw = localStorage.getItem('flexpulse_cached_programs');
      cachedPrograms = progRaw ? (JSON.parse(progRaw) as WorkoutProgram[]) : [];
    } catch {
      cachedPrograms = [];
    }
    try {
      const prRaw = localStorage.getItem(`flexpulse_cached_prs_${fallbackUsername.toLowerCase()}`);
      cachedPrs = prRaw ? (JSON.parse(prRaw) as PersonalRecord[]) : [];
    } catch {
      cachedPrs = [];
    }
    try {
      const wkRaw = localStorage.getItem(`flexpulse_cached_workouts_${fallbackUsername.toLowerCase()}`);
      cachedWorkouts = wkRaw ? (JSON.parse(wkRaw) as CompletedWorkout[]) : [];
    } catch {
      cachedWorkouts = [];
    }

    const exercises = cachedExercises.length > 0 ? cachedExercises : getSeedExercises();
    const programs = cachedPrograms.length > 0 ? cachedPrograms : [...getSeedPrograms(), ...customPrograms];

    return {
      unauthorized: false,
      isOffline: true,
      isAdmin: false,
      username: fallbackUsername || 'Athlete',
      exercises,
      programs,
      prs: cachedPrs,
      workouts: cachedWorkouts,
    };
  }
}

export async function apiGetProfile(
  token: string,
  fallbackUsername: string
): Promise<{ unauthorized: boolean; data: ProfilePayload | null }> {
  const apiBase = getApiBaseUrl();

  if (isLocalToken(token) || !apiBase) {
    const db = loadLocalDb();
    const tokenUser = token.startsWith('local:') ? token.split(':')[1] || fallbackUsername : fallbackUsername;
    const user = db.users[tokenUser.toLowerCase()];
    if (!user) {
      return {
        unauthorized: isLocalToken(token),
        data: {
          username: tokenUser,
          email: '',
          password: '',
          profile: defaultProfileFields(),
        },
      };
    }
    return {
      unauthorized: false,
      data: {
        username: user.username,
        email: user.email,
        password: '',
        profile: { ...user.profile },
      },
    };
  }

  try {
    const res = await fetchWithTimeout(`${apiBase}/profile/`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401 || res.status === 403) {
      return { unauthorized: true, data: null };
    }
    if (res.ok) {
      const raw = (await res.json()) as Record<string, unknown>;
      localStorage.setItem(
        `flexpulse_cached_profile_${fallbackUsername.toLowerCase()}`,
        JSON.stringify(raw)
      );
      return { unauthorized: false, data: parseRemoteProfile(raw, fallbackUsername) };
    }
  } catch {
    try {
      const cached = localStorage.getItem(`flexpulse_cached_profile_${fallbackUsername.toLowerCase()}`);
      if (cached) {
        return {
          unauthorized: false,
          data: parseRemoteProfile(JSON.parse(cached) as Record<string, unknown>, fallbackUsername),
        };
      }
    } catch {
      // Ignore cache error
    }
  }

  return {
    unauthorized: false,
    data: {
      username: fallbackUsername,
      email: '',
      password: '',
      profile: defaultProfileFields(),
    },
  };
}

function parseRemoteProfile(raw: Record<string, unknown>, fallbackUsername: string): ProfilePayload {
  const prof = (raw.profile || {}) as Record<string, unknown>;
  const pic = String(prof.profile_picture || '');
  const bg = String(prof.background_picture || '');
  return {
    username: String(raw.username || fallbackUsername),
    email: String(raw.email || ''),
    password: '',
    profile: {
      preferred_unit: String(prof.preferred_unit || 'lbs'),
      default_rest_duration: Number(prof.default_rest_duration || 120),
      bio: String(prof.bio || ''),
      profile_picture: isValidImageSrc(pic) ? pic : '',
      background_picture: isValidImageSrc(bg) ? bg : '',
      height: prof.height !== null && prof.height !== undefined ? String(prof.height) : '',
      weight: prof.weight !== null && prof.weight !== undefined ? String(prof.weight) : '',
      body_fat: prof.body_fat !== null && prof.body_fat !== undefined ? String(prof.body_fat) : '',
      chest: prof.chest !== null && prof.chest !== undefined ? String(prof.chest) : '',
      waist: prof.waist !== null && prof.waist !== undefined ? String(prof.waist) : '',
      biceps: prof.biceps !== null && prof.biceps !== undefined ? String(prof.biceps) : '',
      thighs: prof.thighs !== null && prof.thighs !== undefined ? String(prof.thighs) : '',
      calves: prof.calves !== null && prof.calves !== undefined ? String(prof.calves) : '',
    },
  };
}

export async function apiUpdateProfile(
  token: string,
  currentUsername: string,
  payload: ProfilePayload
): Promise<{
  ok: boolean;
  unauthorized?: boolean;
  newToken?: string;
  updatedUsername?: string;
  error?: string;
}> {
  const apiBase = getApiBaseUrl();
  const cleanUsername = sanitizeText(payload.username, 30);
  const cleanEmail = sanitizeText(payload.email, 254).toLowerCase();
  const cleanBio = sanitizeText(payload.profile.bio, 500);

  if (isLocalToken(token) || !apiBase) {
    const db = loadLocalDb();
    const oldKey = (
      token.startsWith('local:') ? token.split(':')[1] || currentUsername : currentUsername
    ).toLowerCase();
    const user = db.users[oldKey];
    if (!user) {
      return { ok: false, unauthorized: true, error: 'Session expired.' };
    }
    const newKey = cleanUsername.toLowerCase();
    if (newKey !== oldKey && db.users[newKey]) {
      return { ok: false, error: 'username: A user with that username already exists.' };
    }
    if (payload.password) {
      if (payload.password.length < 8) {
        return { ok: false, error: 'New password must be at least 8 characters.' };
      }
      const salt = randomHex(16);
      user.salt = salt;
      user.passwordHash = await hashPassword(payload.password, salt);
    }
    user.username = cleanUsername;
    user.email = cleanEmail;
    user.profile = {
      ...payload.profile,
      bio: cleanBio,
    };
    if (newKey !== oldKey) {
      delete db.users[oldKey];
    }
    db.users[newKey] = user;
    saveLocalDb(db);

    const nextToken =
      newKey !== oldKey ? `local:${cleanUsername}:${randomHex(12)}` : token;
    return {
      ok: true,
      newToken: nextToken,
      updatedUsername: cleanUsername,
    };
  }

  try {
    const body: Record<string, unknown> = {
      username: cleanUsername,
      email: cleanEmail,
      profile: {
        ...payload.profile,
        bio: cleanBio,
        height: payload.profile.height || null,
        weight: payload.profile.weight || null,
        body_fat: payload.profile.body_fat || null,
        chest: payload.profile.chest || null,
        waist: payload.profile.waist || null,
        biceps: payload.profile.biceps || null,
        thighs: payload.profile.thighs || null,
        calves: payload.profile.calves || null,
      },
    };
    if (payload.password) {
      body.password = payload.password;
    }

    const res = await fetchWithTimeout(`${apiBase}/profile/`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });

    if (res.status === 401 || res.status === 403) {
      return { ok: false, unauthorized: true };
    }
    if (res.ok) {
      const updatedJson = await res.json().catch(() => null);
      if (updatedJson) {
        localStorage.setItem(
          `flexpulse_cached_profile_${cleanUsername.toLowerCase()}`,
          JSON.stringify(updatedJson)
        );
      }
      return { ok: true, updatedUsername: cleanUsername };
    }
    const errData = await res.json().catch(() => ({}));
    return { ok: false, error: formatApiError(errData, 'Failed to update profile details.') };
  } catch {
    return { ok: false, error: 'Error connecting to server.' };
  }
}

export async function apiSaveWorkout(
  token: string,
  username: string,
  session: WorkoutSession,
  availableExercises: Exercise[]
): Promise<{
  unauthorized: boolean;
  workout: CompletedWorkout;
  queuedOffline?: boolean;
}> {
  const completedAt = new Date().toISOString();
  const flatSets = session.exerciseGroups.flatMap(group =>
    group.sets.map(setLog => {
      const matched = availableExercises.find(
        ex => ex.id === group.exerciseId || ex.name.toLowerCase() === group.exerciseName.toLowerCase()
      );
      const numericId = matched
        ? parseInt(matched.id.replace('ex-', ''), 10) || 1
        : parseInt(group.exerciseId.replace('ex-', ''), 10) || 1;
      return {
        exercise_id: numericId,
        exercise_name: group.exerciseName,
        muscle_group: group.muscleGroup,
        set_number: setLog.setNumber,
        weight_lbs: setLog.weightLbs,
        reps: setLog.reps,
        rpe: setLog.rpe,
      };
    })
  );

  const localWorkout: CompletedWorkout = {
    id: `wk-${Date.now()}`,
    title: session.title,
    startedAt: session.startedAt,
    completedAt,
    durationSeconds: session.durationSeconds,
    totalVolumeLbs: session.totalVolumeLbs,
    status: 'COMPLETED',
    setsCount: flatSets.length,
  };

  const apiBase = getApiBaseUrl();

  if (isLocalToken(token) || !apiBase) {
    const db = loadLocalDb();
    const tokenUser = token.startsWith('local:') ? token.split(':')[1] || username : username;
    const user = db.users[tokenUser.toLowerCase()];
    if (user) {
      user.workouts = [localWorkout, ...user.workouts];
      for (const s of flatSets) {
        const prevMax = user.prs
          .filter(p => p.exerciseName.toLowerCase() === s.exercise_name.toLowerCase())
          .reduce((m, p) => Math.max(m, p.weightLbs), 0);
        if (s.weight_lbs > prevMax && s.reps >= 1) {
          user.prs = [
            {
              id: `pr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              exerciseName: s.exercise_name,
              muscleGroup: s.muscle_group,
              weightLbs: s.weight_lbs,
              reps: s.reps,
              estimated1RM: Math.round(s.weight_lbs * (1 + s.reps / 30)),
              achievedAt: completedAt,
            },
            ...user.prs,
          ];
        }
      }
      saveLocalDb(db);
    }
    return { unauthorized: false, workout: localWorkout };
  }

  try {
    const res = await fetchWithTimeout(`${apiBase}/workouts/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        title: session.title,
        started_at: session.startedAt,
        completed_at: completedAt,
        duration_seconds: session.durationSeconds,
        status: 'COMPLETED',
        sets: flatSets.map(s => ({
          exercise_id: s.exercise_id,
          set_number: s.set_number,
          weight_lbs: s.weight_lbs,
          reps: s.reps,
          rpe: s.rpe,
        })),
      }),
    });

    if (res.status === 401 || res.status === 403) {
      return { unauthorized: true, workout: localWorkout };
    }

    if (res.ok) {
      const created = (await res.json()) as Record<string, unknown>;
      const savedWorkout: CompletedWorkout = {
        id: `wk-${created.id}`,
        title: String(created.title || session.title),
        startedAt: String(created.started_at || session.startedAt),
        completedAt: created.completed_at ? String(created.completed_at) : completedAt,
        durationSeconds: Number(created.duration_seconds || session.durationSeconds),
        totalVolumeLbs: parseFloat(String(created.total_volume_lbs || session.totalVolumeLbs)),
        status: String(created.status || 'COMPLETED'),
        setsCount: flatSets.length,
      };
      return { unauthorized: false, workout: savedWorkout };
    }
  } catch {
    // Queue workout in offline outbox so it syncs next time online
    const key = getPendingKey(username);
    let pending: PendingWorkoutItem[] = [];
    try {
      const raw = localStorage.getItem(key);
      pending = raw ? (JSON.parse(raw) as PendingWorkoutItem[]) : [];
    } catch {
      pending = [];
    }
    pending.push({
      title: session.title,
      started_at: session.startedAt,
      completed_at: completedAt,
      duration_seconds: session.durationSeconds,
      status: 'COMPLETED',
      sets: flatSets.map(s => ({
        exercise_name: s.exercise_name,
        exercise_id: s.exercise_id,
        set_number: s.set_number,
        weight_lbs: s.weight_lbs,
        reps: s.reps,
        rpe: s.rpe,
      })),
    });
    localStorage.setItem(key, JSON.stringify(pending));
    return { unauthorized: false, workout: localWorkout, queuedOffline: true };
  }

  return { unauthorized: false, workout: localWorkout };
}

export function shouldUseDirectAiMode(token: string): boolean {
  const apiBase = getApiBaseUrl();
  return isNativeApp() || isLocalToken(token) || !apiBase;
}

export async function apiListFormAnalyses(
  token: string,
  username = 'Athlete'
): Promise<{
  ok: boolean;
  unauthorized?: boolean;
  isDirect?: boolean;
  data: FormAnalysisRecord[];
  error?: string;
}> {
  const apiBase = getApiBaseUrl();
  if (shouldUseDirectAiMode(token) || !apiBase) {
    return {
      ok: true,
      isDirect: true,
      data: loadLocalFormAnalyses(username),
    };
  }

  try {
    const res = await fetchWithTimeout(
      `${apiBase}/ai/analyses/`,
      {
        headers: { Authorization: `Bearer ${token}` },
      },
      15000
    );
    if (res.status === 401 || res.status === 403) {
      return { ok: false, unauthorized: true, data: [] };
    }
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      return {
        ok: false,
        data: [],
        error: formatApiError(errData, 'Failed to load past form analyses.'),
      };
    }
    const raw = (await res.json().catch(() => [])) as FormAnalysisRecord[];
    return { ok: true, isDirect: false, data: Array.isArray(raw) ? raw : [] };
  } catch {
    return {
      ok: false,
      data: [],
      error: 'Unable to reach the FlexPulse server to load saved AI form analyses.',
    };
  }
}

export async function apiAnalyzeWorkoutVideo(
  token: string,
  payload: {
    file: File;
    weightUsed?: string;
    notes?: string;
    username?: string;
    preferredUnit?: string;
    libraryExerciseNames?: string[];
    topPrs?: string[];
    onProgress?: (stage: string) => void;
  }
): Promise<{
  ok: boolean;
  unauthorized?: boolean;
  isDirect?: boolean;
  data?: FormAnalysisRecord;
  error?: string;
}> {
  const apiBase = getApiBaseUrl();
  if (shouldUseDirectAiMode(token) || !apiBase) {
    try {
      const record = await directAnalyzeWorkoutVideo(payload.file, {
        username: payload.username || 'Athlete',
        preferredUnit: payload.preferredUnit || 'lbs',
        libraryExerciseNames: payload.libraryExerciseNames || [],
        topPrs: payload.topPrs || [],
        weightUsed: payload.weightUsed,
        notes: payload.notes,
        onProgress: payload.onProgress,
      });
      return { ok: true, isDirect: true, data: record };
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Could not analyze this workout clip directly.';
      return {
        ok: false,
        isDirect: true,
        error: isAbort
          ? 'Video upload or analysis timed out. Try trimming your clip to 10-45 seconds (under 30 MB) and retry.'
          : msg,
      };
    }
  }

  const formData = new FormData();
  formData.append('video', payload.file);
  if (payload.weightUsed && payload.weightUsed.trim()) {
    formData.append('weight_used', sanitizeText(payload.weightUsed, 60));
  }
  if (payload.notes && payload.notes.trim()) {
    formData.append('notes', sanitizeText(payload.notes, 500));
  }

  try {
    const res = await fetchWithTimeout(
      `${apiBase}/ai/analyze-video/`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      },
      180000
    );

    if (res.status === 401 || res.status === 403) {
      return { ok: false, unauthorized: true };
    }

    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: formatApiError(
          body,
          res.status === 429
            ? 'AI Form Coach rate limit reached. Please wait a little before analyzing another video.'
            : 'Video analysis failed. Please try a shorter MP4 or MOV clip.'
        ),
      };
    }

    return { ok: true, isDirect: false, data: body as FormAnalysisRecord };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return {
      ok: false,
      error: isAbort
        ? 'Video analysis timed out. Try trimming your video to 10-45 seconds (under 30 MB) and retry.'
        : 'Could not reach the FlexPulse AI server. Check your internet connection or Server Sync URL.',
    };
  }
}

export async function apiSendFormCoachChat(
  token: string,
  analysisId: number,
  message: string,
  username = 'Athlete'
): Promise<{
  ok: boolean;
  unauthorized?: boolean;
  reply?: string;
  chatHistory?: CoachChatMessage[];
  error?: string;
}> {
  const apiBase = getApiBaseUrl();
  if (shouldUseDirectAiMode(token) || !apiBase) {
    try {
      const result = await directSendFormCoachChat(username, analysisId, message);
      return {
        ok: true,
        reply: result.reply,
        chatHistory: result.chatHistory,
      };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error && err.message
            ? err.message
            : 'Could not get a reply from AI Coach right now.',
      };
    }
  }

  try {
    const res = await fetchWithTimeout(
      `${apiBase}/ai/analyses/${analysisId}/chat/`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ message: sanitizeText(message, 1000) }),
      },
      60000
    );

    if (res.status === 401 || res.status === 403) {
      return { ok: false, unauthorized: true };
    }

    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return {
        ok: false,
        error: formatApiError(body, 'Could not get a reply from AI Coach right now.'),
      };
    }

    return {
      ok: true,
      reply: typeof body.reply === 'string' ? body.reply : '',
      chatHistory: Array.isArray(body.chatHistory) ? (body.chatHistory as CoachChatMessage[]) : [],
    };
  } catch {
    return {
      ok: false,
      error: 'Connection interrupted while talking to AI Coach. Please try again.',
    };
  }
}

export async function apiDeleteFormAnalysis(
  token: string,
  analysisId: number,
  username = 'Athlete'
): Promise<{ ok: boolean; unauthorized?: boolean; error?: string }> {
  const apiBase = getApiBaseUrl();
  if (shouldUseDirectAiMode(token) || !apiBase) {
    deleteLocalFormAnalysis(username, analysisId);
    return { ok: true };
  }

  try {
    const res = await fetchWithTimeout(
      `${apiBase}/ai/analyses/${analysisId}/`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      },
      15000
    );
    if (res.status === 401 || res.status === 403) {
      return { ok: false, unauthorized: true };
    }
    if (res.ok || res.status === 204) {
      return { ok: true };
    }
    const body = await res.json().catch(() => ({}));
    return { ok: false, error: formatApiError(body, 'Failed to delete analysis.') };
  } catch {
    return { ok: false, error: 'Network error deleting analysis.' };
  }
}
