import React, { useState, useEffect, useCallback, useRef } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import {
  ViewTab,
  WorkoutSession,
  Exercise,
  PersonalRecord,
  SetLogItem,
  WorkoutProgram,
  WorkoutDay,
  WeightUnit,
  CompletedWorkout,
  MusicTrack,
  toStorageLbs,
} from './types';
import { INITIAL_PRS, INITIAL_WORKOUT } from './data/initialData';
import { apiBootstrapData, apiSaveWorkout, isNativeApp } from './utils/api';
import {
  authenticateWithBiometrics,
  getBiometricStatus,
  saveBiometricSession,
  syncNativeSystemTheme,
} from './utils/nativeBridge';
import {
  deleteDownloadedTrack,
  downloadTrackForOffline,
  getDownloadedTrackBlobUrl,
  loadDownloadedTracks,
  loadFavoriteTracks,
  saveFavoriteTracks,
} from './utils/musicService';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { PrModal } from './components/PrModal';
import { AuthScreen } from './components/AuthScreen';

import { Dashboard } from './components/Dashboard';
import { LiveWorkout } from './components/LiveWorkout';
import { ExerciseLibrary } from './components/ExerciseLibrary';
import { Routines } from './components/Routines';
import { FormCoach } from './components/FormCoach';
import { MusicPlayer } from './components/MusicPlayer';
import { Profile } from './components/Profile';
import { TermsAndConditions } from './components/TermsAndConditions';
import { PrivacyPolicy } from './components/PrivacyPolicy';
import {
  Menu,
  LayoutDashboard,
  Dumbbell,
  BookOpen,
  ClipboardList,
  Sparkles,
  Music,
  Disc3,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Fingerprint,
  X,
  User,
  ShieldAlert,
  LogOut,
  FileText,
  ShieldCheck,
} from 'lucide-react';

function getInitialLegalRoute(): 'terms' | 'privacy' | null {
  const path = window.location.pathname.toLowerCase().replace(/\/+$/, '');
  const pageParam = new URLSearchParams(window.location.search).get('page')?.toLowerCase();
  if (path === '/terms' || pageParam === 'terms') return 'terms';
  if (path === '/privacy' || pageParam === 'privacy') return 'privacy';
  return null;
}

export default function App() {
  const initialLegal = getInitialLegalRoute();
  const [activeTab, setActiveTab] = useState<ViewTab>(initialLegal || 'live_workout');
  const [publicLegalPage, setPublicLegalPage] = useState<'terms' | 'privacy' | null>(initialLegal);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState<boolean>(false);
  const [weightUnit, setWeightUnit] = useState<WeightUnit>(() => {
    return (localStorage.getItem('flexpulse_unit') as WeightUnit) || 'lbs';
  });

  const [token, setToken] = useState<string | null>(() => localStorage.getItem('flexpulse_token'));
  const [username, setUsername] = useState<string | null>(() => localStorage.getItem('flexpulse_username'));
  const [isAdmin, setIsAdmin] = useState<boolean>(false);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return localStorage.getItem('flexpulse_dark_mode') === 'true';
  });

  const [activeRoutineId, setActiveRoutineId] = useState<string | null>(null);
  const [activeRoutineNextDayIndex, setActiveRoutineNextDayIndex] = useState<number>(0);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const [session, setSession] = useState<WorkoutSession>(() => {
    const currentUsername = localStorage.getItem('flexpulse_username');
    try {
      const saved = localStorage.getItem(currentUsername ? `flexpulse_session_${currentUsername}` : 'flexpulse_session');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed.id === 'string' && Array.isArray(parsed.exerciseGroups)) {
          return parsed;
        }
      }
    } catch {
      // Stale or corrupted storage: start fresh
    }
    return { ...INITIAL_WORKOUT, id: `session-${Date.now()}` };
  });

  const [exercises, setExercises] = useState<Exercise[]>(() => {
    try {
      const cached = localStorage.getItem('flexpulse_cached_exercises');
      return cached ? JSON.parse(cached) : [];
    } catch {
      return [];
    }
  });
  const [programs, setPrograms] = useState<WorkoutProgram[]>(() => {
    try {
      const cached = localStorage.getItem('flexpulse_cached_programs');
      return cached ? JSON.parse(cached) : [];
    } catch {
      return [];
    }
  });
  const [workoutHistory, setWorkoutHistory] = useState<CompletedWorkout[]>([]);
  const [isLoadingData, setIsLoadingData] = useState<boolean>(() => {
    return Boolean(localStorage.getItem('flexpulse_token')) && !localStorage.getItem('flexpulse_cached_exercises');
  });

  const [prs, setPrs] = useState<PersonalRecord[]>(INITIAL_PRS);
  const [timerTriggerKey, setTimerTriggerKey] = useState<number>(0);
  const [restTimerDuration, setRestTimerDuration] = useState<number>(() => {
    const saved = parseInt(localStorage.getItem('flexpulse_rest_timer_seconds') || '', 10);
    return Number.isFinite(saved) && saved >= 10 && saved <= 3600 ? saved : 120;
  });

  const handleUpdateRestTimer = useCallback((seconds: number) => {
    const clamped = Math.min(Math.max(Math.round(seconds), 10), 3600);
    setRestTimerDuration(clamped);
    localStorage.setItem('flexpulse_rest_timer_seconds', String(clamped));
  }, []);

  // PR modal
  const [prModalOpen, setPrModalOpen] = useState(false);
  const [currentPrDetails, setCurrentPrDetails] = useState<{
    exerciseName: string; weightLbs: number; reps: number; muscleGroup?: string;
  } | null>(null);

  // Workout complete state
  const [workoutComplete, setWorkoutComplete] = useState(false);

  // Biometric App Lock Gate (unlocks via Fingerprint / Face before opening when enabled)
  const [biometricChecking, setBiometricChecking] = useState<boolean>(() =>
    Boolean(localStorage.getItem('flexpulse_token')) && isNativeApp()
  );
  const [isBiometricLocked, setIsBiometricLocked] = useState<boolean>(false);
  const [biometricLockError, setBiometricLockError] = useState<string>('');
  const biometricPromptedRef = useRef<boolean>(false);

  const triggerBiometricUnlock = useCallback(async () => {
    setBiometricLockError('');
    const result = await authenticateWithBiometrics({
      title: 'Unlock FlexPulse',
      subtitle: 'Verify with Fingerprint or Face to open FlexPulse',
      returnSession: false,
    });
    if (result.authenticated) {
      setIsBiometricLocked(false);
      setBiometricLockError('');
    } else if (result.error) {
      setBiometricLockError(result.error);
    }
  }, []);

  useEffect(() => {
    if (!token || !isNativeApp()) {
      setBiometricChecking(false);
      setIsBiometricLocked(false);
      return;
    }
    if (biometricPromptedRef.current) {
      setBiometricChecking(false);
      return;
    }
    biometricPromptedRef.current = true;
    let active = true;
    getBiometricStatus()
      .then(status => {
        if (!active) return;
        if (status.available && status.enabled) {
          setIsBiometricLocked(true);
          setBiometricChecking(false);
          triggerBiometricUnlock();
        } else {
          setIsBiometricLocked(false);
          setBiometricChecking(false);
        }
      })
      .catch(() => {
        if (!active) return;
        setIsBiometricLocked(false);
        setBiometricChecking(false);
      });
    return () => {
      active = false;
    };
  }, [token, triggerBiometricUnlock]);

  // Persistent Built-In Music Player state (online search, favorites, offline downloads, local MP3s)
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeBlobUrlRef = useRef<string | null>(null);
  const fallbackAttemptedIdRef = useRef<string | null>(null);
  const [musicQueue, setMusicQueue] = useState<MusicTrack[]>([]);
  const [currentTrackIndex, setCurrentTrackIndex] = useState<number>(-1);
  const [isMusicPlaying, setIsMusicPlaying] = useState<boolean>(false);
  const [isMusicBuffering, setIsMusicBuffering] = useState<boolean>(false);
  const [musicCurrentTime, setMusicCurrentTime] = useState<number>(0);
  const [musicDuration, setMusicDuration] = useState<number>(0);
  const [loopMusicTrack, setLoopMusicTrack] = useState<boolean>(false);
  const [favoriteTracks, setFavoriteTracks] = useState<MusicTrack[]>(() => loadFavoriteTracks());
  const [downloadedTracks, setDownloadedTracks] = useState<MusicTrack[]>([]);
  const [localMusicTracks, setLocalMusicTracks] = useState<MusicTrack[]>([]);
  const [downloadingIds, setDownloadingIds] = useState<Record<string, boolean>>({});
  const [isFloatingPlayerExpanded, setIsFloatingPlayerExpanded] = useState<boolean>(false);

  const currentTrack: MusicTrack | null =
    currentTrackIndex >= 0 && currentTrackIndex < musicQueue.length
      ? musicQueue[currentTrackIndex]
      : null;

  useEffect(() => {
    loadDownloadedTracks().then(setDownloadedTracks).catch(() => {});
  }, []);

  const handlePlayTrackFromList = useCallback(
    (track: MusicTrack, list: MusicTrack[]) => {
      const queue = list.length > 0 ? list : [track];
      const idx = queue.findIndex(item => item.id === track.id);
      const nextIdx = idx >= 0 ? idx : 0;

      if (currentTrack?.id === track.id) {
        const el = audioRef.current;
        if (el) {
          if (isMusicPlaying) {
            el.pause();
            setIsMusicPlaying(false);
          } else {
            el.play().then(() => setIsMusicPlaying(true)).catch(() => {});
          }
        }
        return;
      }

      setMusicQueue(queue);
      setCurrentTrackIndex(nextIdx);
      setIsMusicPlaying(true);
    },
    [currentTrack?.id, isMusicPlaying]
  );

  const handleToggleMusicPlay = useCallback(() => {
    const el = audioRef.current;
    if (!el || !currentTrack) return;
    if (isMusicPlaying) {
      el.pause();
      setIsMusicPlaying(false);
    } else {
      el.play().then(() => setIsMusicPlaying(true)).catch(() => {});
    }
  }, [currentTrack, isMusicPlaying]);

  const handleNextMusicTrack = useCallback(() => {
    if (musicQueue.length === 0) return;
    setCurrentTrackIndex(prev => (prev + 1) % musicQueue.length);
    setIsMusicPlaying(true);
  }, [musicQueue.length]);

  const handlePrevMusicTrack = useCallback(() => {
    if (musicQueue.length === 0) return;
    setCurrentTrackIndex(prev => (prev <= 0 ? musicQueue.length - 1 : prev - 1));
    setIsMusicPlaying(true);
  }, [musicQueue.length]);

  const handleSeekMusic = useCallback((seconds: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = seconds;
    setMusicCurrentTime(seconds);
  }, []);

  const handleToggleFavorite = useCallback((track: MusicTrack) => {
    setFavoriteTracks(prev => {
      const exists = prev.some(item => item.id === track.id);
      const next = exists ? prev.filter(item => item.id !== track.id) : [track, ...prev];
      saveFavoriteTracks(next);
      return next;
    });
  }, []);

  const handleDownloadTrack = useCallback(
    async (track: MusicTrack) => {
      if (track.source === 'local' || downloadingIds[track.id]) return;
      setDownloadingIds(prev => ({ ...prev, [track.id]: true }));
      try {
        const saved = await downloadTrackForOffline(track);
        setDownloadedTracks(prev => [saved, ...prev.filter(item => item.id !== saved.id)]);
      } catch (err) {
        console.error('Offline track download failed:', err);
      } finally {
        setDownloadingIds(prev => {
          const next = { ...prev };
          delete next[track.id];
          return next;
        });
      }
    },
    [downloadingIds]
  );

  const handleDeleteDownload = useCallback(async (trackId: string) => {
    try {
      await deleteDownloadedTrack(trackId);
      setDownloadedTracks(prev => prev.filter(item => item.id !== trackId));
    } catch (err) {
      console.error('Failed to delete offline track:', err);
    }
  }, []);

  const handleAddLocalFiles = useCallback((files: FileList) => {
    const now = Date.now();
    const added: MusicTrack[] = Array.from(files).map((file, idx) => ({
      id: `local-${now}-${idx}`,
      sourceId: `local-${now}-${idx}`,
      title: file.name.replace(/\.[^.]+$/, ''),
      artist: 'Device Audio',
      genre: 'Local MP3',
      duration: 0,
      artworkUrl: '',
      streamUrl: URL.createObjectURL(file),
      source: 'local',
      isDownloaded: true,
    }));
    if (added.length === 0) return;
    setLocalMusicTracks(prev => {
      const next = [...added, ...prev];
      setMusicQueue(next);
      setCurrentTrackIndex(0);
      setIsMusicPlaying(true);
      return next;
    });
  }, []);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;

    if (!currentTrack) {
      el.pause();
      el.removeAttribute('src');
      setIsMusicBuffering(false);
      setMusicCurrentTime(0);
      setMusicDuration(0);
      return;
    }

    let cancelled = false;
    fallbackAttemptedIdRef.current = null;
    setIsMusicBuffering(true);
    setMusicCurrentTime(0);
    setMusicDuration(currentTrack.duration || 0);

    const loadSource = async () => {
      let src = currentTrack.streamUrl;

      if (activeBlobUrlRef.current) {
        URL.revokeObjectURL(activeBlobUrlRef.current);
        activeBlobUrlRef.current = null;
      }

      if (currentTrack.source !== 'local') {
        const offlineBlobUrl = await getDownloadedTrackBlobUrl(currentTrack.id);
        if (cancelled) {
          if (offlineBlobUrl) URL.revokeObjectURL(offlineBlobUrl);
          return;
        }
        if (offlineBlobUrl) {
          activeBlobUrlRef.current = offlineBlobUrl;
          src = offlineBlobUrl;
        }
      }

      if (cancelled) return;
      el.src = src;
      el.load();
      el.play()
        .then(() => {
          if (!cancelled) {
            setIsMusicPlaying(true);
            setIsMusicBuffering(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setIsMusicBuffering(false);
          }
        });
    };

    loadSource();

    return () => {
      cancelled = true;
    };
  }, [currentTrack?.id]);

  const handleLogout = useCallback(() => {
    const currentUsername = localStorage.getItem('flexpulse_username');
    setToken(null);
    setUsername(null);
    setIsAdmin(false);
    setPrs([]);
    setWorkoutHistory([]);
    localStorage.removeItem('flexpulse_token');
    localStorage.removeItem('flexpulse_username');
    setSession({ ...INITIAL_WORKOUT, id: `session-${Date.now()}` });
    if (currentUsername) {
      localStorage.removeItem(`flexpulse_session_${currentUsername}`);
    }
    localStorage.removeItem('flexpulse_session');
    setActiveRoutineId(null);
    setActiveRoutineNextDayIndex(0);
    setWorkoutComplete(false);
  }, []);

  // Sync URL with legal tabs
  useEffect(() => {
    const onPopState = () => {
      const route = getInitialLegalRoute();
      if (token) {
        if (route) setActiveTab(route);
      } else {
        setPublicLegalPage(route);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [token]);

  // Sync active routine state when user changes
  useEffect(() => {
    if (username) {
      setActiveRoutineId(localStorage.getItem(`flexpulse_active_routine_${username}`));
      const val = localStorage.getItem(`flexpulse_active_routine_day_${username}`);
      setActiveRoutineNextDayIndex(val ? parseInt(val, 10) || 0 : 0);
    } else {
      setActiveRoutineId(null);
      setActiveRoutineNextDayIndex(0);
    }
  }, [username]);

  // Sync session state when user changes
  useEffect(() => {
    if (username) {
      try {
        const saved = localStorage.getItem(`flexpulse_session_${username}`);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed && typeof parsed.id === 'string' && Array.isArray(parsed.exerciseGroups)) {
            setSession(parsed);
            return;
          }
        }
      } catch {
        // Ignore parse failures
      }
    }
    setSession({ ...INITIAL_WORKOUT, id: `session-${Date.now()}` });
  }, [username]);

  // Apply dark mode theme and full-screen native Android system bar colors
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem('flexpulse_dark_mode', String(darkMode));
    syncNativeSystemTheme(darkMode).catch(() => {});
  }, [darkMode]);

  // Handle Android hardware back button navigation cleanly
  useEffect(() => {
    if (!isNativeApp()) return;

    const listenerPromise = CapacitorApp.addListener('backButton', () => {
      if (isBiometricLocked) {
        CapacitorApp.exitApp();
        return;
      }
      if (isFloatingPlayerExpanded) {
        setIsFloatingPlayerExpanded(false);
        return;
      }
      if (isMobileMenuOpen) {
        setIsMobileMenuOpen(false);
        return;
      }
      if (prModalOpen) {
        setPrModalOpen(false);
        return;
      }
      if (!token && publicLegalPage) {
        setPublicLegalPage(null);
        return;
      }
      if (token && activeTab !== 'live_workout') {
        setActiveTab('live_workout');
        return;
      }
      CapacitorApp.exitApp();
    });

    return () => {
      listenerPromise.then(handle => handle.remove()).catch(() => {});
    };
  }, [isBiometricLocked, isFloatingPlayerExpanded, isMobileMenuOpen, prModalOpen, token, publicLegalPage, activeTab]);

  // Fetch authenticated user profile, exercises, routines, PRs, and workouts
  useEffect(() => {
    if (!token) {
      setIsLoadingData(false);
      return;
    }

    let cancelled = false;

    async function fetchData() {
      setIsLoadingData(true);
      try {
        const currentUser = localStorage.getItem('flexpulse_username') || 'Athlete';
        const result = await apiBootstrapData(token as string, currentUser);
        if (cancelled) return;

        if (result.unauthorized) {
          handleLogout();
          return;
        }

        setIsAdmin(result.isAdmin);
        if (result.username) {
          setUsername(result.username);
          localStorage.setItem('flexpulse_username', result.username);
        }
        setPrs(result.prs);
        setWorkoutHistory(result.workouts);
        setExercises(result.exercises);
        setPrograms(result.programs);
      } catch (err) {
        console.error('Failed to bootstrap FlexPulse data:', err);
      } finally {
        if (!cancelled) setIsLoadingData(false);
      }
    }

    fetchData();
    return () => {
      cancelled = true;
    };
  }, [token, handleLogout]);

  // Persist session
  useEffect(() => {
    if (username) {
      localStorage.setItem(`flexpulse_session_${username}`, JSON.stringify(session));
    }
  }, [session, username]);

  // Persist unit preference
  useEffect(() => {
    localStorage.setItem('flexpulse_unit', weightUnit);
  }, [weightUnit]);

  // Session timer (only when active and has exercises)
  useEffect(() => {
    if (session.status !== 'IN_PROGRESS' || session.exerciseGroups.length === 0) return;
    const interval = setInterval(() => {
      setSession(prev => ({ ...prev, durationSeconds: prev.durationSeconds + 1 }));
    }, 1000);
    return () => clearInterval(interval);
  }, [session.status, session.exerciseGroups.length]);

  const getPreviousMaxForExercise = (exerciseName: string): number => {
    const matching = prs.filter(p => p.exerciseName.toLowerCase() === exerciseName.toLowerCase());
    if (matching.length === 0) return 0;
    return Math.max(...matching.map(p => p.weightLbs));
  };

  const handleToggleUnit = () =>
    setWeightUnit(prev => (prev === 'lbs' ? 'kg' : 'lbs'));

  const handleActivateRoutine = (routineId: string | null) => {
    setActiveRoutineId(routineId);
    setActiveRoutineNextDayIndex(0);
    setWorkoutComplete(false);
    if (username) {
      localStorage.removeItem(`flexpulse_session_${username}`);
      localStorage.removeItem('flexpulse_session');
      setSession({ ...INITIAL_WORKOUT, id: `session-${Date.now()}` });

      if (routineId) {
        localStorage.setItem(`flexpulse_active_routine_${username}`, String(routineId));
        localStorage.setItem(`flexpulse_active_routine_day_${username}`, '0');
        setActiveTab('live_workout');
      } else {
        localStorage.removeItem(`flexpulse_active_routine_${username}`);
        localStorage.removeItem(`flexpulse_active_routine_day_${username}`);
      }
    }
  };

  const handleSaveCustomProgram = (program: WorkoutProgram) => {
    setPrograms(prev => {
      const updated = [...prev, program];
      const customOnly = updated.filter(p => p.isCustom);
      localStorage.setItem('flexpulse_custom_programs', JSON.stringify(customOnly));
      return updated;
    });
  };

  const handleStartDay = (day: WorkoutDay, programName: string) => {
    const newGroups = day.exercises.map(item => {
      const ex = exercises.find(e => e.id === item.exerciseId);
      const exName = ex?.name || 'Exercise';
      return {
        exerciseId: item.exerciseId,
        exerciseName: exName,
        muscleGroup: ex?.muscleGroup || 'Chest',
        equipment: ex?.equipment || 'Barbell',
        previousMaxLbs: getPreviousMaxForExercise(exName),
        targetSets: item.sets,
        targetReps: item.reps,
        sets: [],
      };
    });
    setSession({
      id: `session-${Date.now()}`,
      title: `${programName} - ${day.name}`,
      startedAt: new Date().toISOString(),
      durationSeconds: 0,
      totalVolumeLbs: 0,
      status: 'IN_PROGRESS',
      exerciseGroups: newGroups,
    });
    setWorkoutComplete(false);
    setActiveTab('live_workout');
  };

  const handleAddExerciseToSession = (exercise: Exercise) => {
    if (session.exerciseGroups.some(g => g.exerciseId === exercise.id)) return;
    setSession(prev => ({
      ...prev,
      exerciseGroups: [
        ...prev.exerciseGroups,
        {
          exerciseId: exercise.id,
          exerciseName: exercise.name,
          muscleGroup: exercise.muscleGroup,
          equipment: exercise.equipment,
          previousMaxLbs: getPreviousMaxForExercise(exercise.name),
          sets: [],
        },
      ],
    }));
  };

  const handleLogSet = (exerciseId: string, weightInDisplayUnit: number, reps: number, rpe?: number) => {
    const exercise = exercises.find(e => e.id === exerciseId);
    const exerciseName = exercise?.name || 'Exercise';
    const weightLbs = toStorageLbs(weightInDisplayUnit, weightUnit);
    const group = session.exerciseGroups.find(g => g.exerciseId === exerciseId);
    const isPR = weightLbs > (group?.previousMaxLbs || 0) && reps >= 1;

    const newSetLog: SetLogItem = {
      id: `set-${Date.now()}`,
      setNumber: (group?.sets.length || 0) + 1,
      weightLbs,
      reps,
      rpe: rpe || 8,
      isPR,
      loggedAt: new Date().toISOString(),
    };

    setSession(prev => ({
      ...prev,
      totalVolumeLbs: prev.totalVolumeLbs + weightLbs * reps,
      exerciseGroups: prev.exerciseGroups.map(g =>
        g.exerciseId === exerciseId
          ? { ...g, previousMaxLbs: Math.max(g.previousMaxLbs, weightLbs), sets: [...g.sets, newSetLog] }
          : g
      ),
    }));

    setTimerTriggerKey(prev => prev + 1);

    if (isPR) {
      const newPr: PersonalRecord = {
        id: `pr-${Date.now()}`,
        exerciseName,
        muscleGroup: exercise?.muscleGroup || 'Chest',
        weightLbs,
        reps,
        estimated1RM: Math.round(weightLbs * (1 + reps / 30)),
        achievedAt: new Date().toISOString(),
      };
      setPrs(prev => [newPr, ...prev]);
      setCurrentPrDetails({ exerciseName, weightLbs, reps, muscleGroup: exercise?.muscleGroup });
      setPrModalOpen(true);
    }
  };

  const handleFinishWorkout = async () => {
    if (token) {
      try {
        setIsSaving(true);
        const res = await apiSaveWorkout(
          token,
          username || 'Athlete',
          session,
          exercises
        );
        if (res.unauthorized) {
          handleLogout();
          return;
        }
        setWorkoutHistory(prev => [res.workout, ...prev]);
      } catch (err) {
        console.error('Failed to save workout:', err);
      } finally {
        setIsSaving(false);
      }
    }

    const totalSets = session.exerciseGroups.reduce((a, g) => a + g.sets.length, 0);
    if (totalSets > 0) {
      const storageKey = `flexpulse_streak_${username || 'Athlete'}`;
      const currentStreakVal = parseInt(localStorage.getItem(storageKey) || '0', 10) || 0;
      localStorage.setItem(storageKey, String(currentStreakVal + 1));
    }

    const activeProgram = programs.find(p => p.id !== undefined && String(p.id) === String(activeRoutineId));
    if (activeProgram && activeProgram.days.length > 0) {
      const nextDayIdx = (activeRoutineNextDayIndex + 1) % activeProgram.days.length;
      setActiveRoutineNextDayIndex(nextDayIdx);
      if (username) {
        localStorage.setItem(`flexpulse_active_routine_day_${username}`, String(nextDayIdx));
      }
    }

    setSession(prev => ({ ...prev, status: 'COMPLETED' }));
    setWorkoutComplete(true);
  };

  const handleResetWorkout = () => {
    setSession({ ...INITIAL_WORKOUT, id: `session-${Date.now()}` });
    setWorkoutComplete(false);
  };

  if (!token) {
    if (publicLegalPage === 'terms') {
      return (
        <div className="min-h-screen bg-[#f8f7f4] dark:bg-[#151518] p-6 md:p-10 dot-bg">
          <TermsAndConditions
            onBack={() => {
              setPublicLegalPage(null);
              window.history.pushState({}, '', '/');
            }}
            onSwitchToPrivacy={() => {
              setPublicLegalPage('privacy');
              window.history.pushState({}, '', '/privacy');
            }}
          />
        </div>
      );
    }
    if (publicLegalPage === 'privacy') {
      return (
        <div className="min-h-screen bg-[#f8f7f4] dark:bg-[#151518] p-6 md:p-10 dot-bg">
          <PrivacyPolicy
            onBack={() => {
              setPublicLegalPage(null);
              window.history.pushState({}, '', '/');
            }}
            onSwitchToTerms={() => {
              setPublicLegalPage('terms');
              window.history.pushState({}, '', '/terms');
            }}
          />
        </div>
      );
    }

    return (
      <AuthScreen
        onAuthSuccess={(newToken, newUsername, enableBiometric) => {
          biometricPromptedRef.current = true;
          setBiometricChecking(false);
          setIsBiometricLocked(false);
          setToken(newToken);
          setUsername(newUsername);
          setPublicLegalPage(null);
          setActiveTab('live_workout');
          localStorage.setItem('flexpulse_token', newToken);
          localStorage.setItem('flexpulse_username', newUsername);
          if (enableBiometric) {
            saveBiometricSession(newToken, newUsername, true).catch(() => {});
          }
        }}
        onOpenLegal={page => {
          setPublicLegalPage(page);
          window.history.pushState({}, '', `/${page}`);
        }}
      />
    );
  }

  if (biometricChecking || isBiometricLocked) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#f8f7f4] dark:bg-[#121212] p-6 safe-top safe-bottom dot-bg">
        <div className="w-full max-w-sm bg-white dark:bg-[#151518] border-4 border-[#1a1a1a] dark:border-zinc-700 shadow-[8px_8px_0_#1a1a1a] dark:shadow-[8px_8px_0_#000] p-7 text-center">
          <div className="flex items-center justify-center gap-2 mb-5">
            <Dumbbell className="w-6 h-6 text-[#ff4d00]" />
            <span className="font-oswald text-2xl font-bold uppercase tracking-tight text-[#1a1a1a] dark:text-white">
              FlexPulse
            </span>
          </div>

          <div className="w-16 h-16 mx-auto mb-4 bg-[#ff4d00] text-white border-2 border-[#1a1a1a] shadow-[3px_3px_0_#1a1a1a] flex items-center justify-center">
            <Fingerprint className="w-9 h-9" />
          </div>

          <h2 className="font-oswald text-2xl uppercase font-bold text-[#1a1a1a] dark:text-white">
            {biometricChecking ? 'Checking Security...' : 'Biometric Lock'}
          </h2>
          <p className="font-mono text-xs text-[#1a1a1a]/70 dark:text-white/75 mt-1.5">
            {biometricChecking
              ? 'Preparing Fingerprint / Face unlock'
              : `Verify with Fingerprint or Face to open FlexPulse${username ? ` (${username})` : ''}`}
          </p>

          {biometricLockError && (
            <div className="mt-4 bg-[#ff4d00]/10 border-2 border-[#ff4d00] px-3 py-2 font-mono text-xs text-[#ff4d00] font-bold">
              {biometricLockError}
            </div>
          )}

          {!biometricChecking && (
            <div className="mt-6 space-y-3">
              <button
                type="button"
                onClick={triggerBiometricUnlock}
                className="w-full py-3.5 bg-[#ff4d00] hover:bg-[#e64400] text-white font-oswald uppercase text-base font-bold tracking-wider border-2 border-[#1a1a1a] shadow-[4px_4px_0_#1a1a1a] active:translate-y-0.5 flex items-center justify-center gap-2 cursor-pointer"
              >
                <Fingerprint className="w-5 h-5" />
                Unlock with Fingerprint / Face
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsBiometricLocked(false);
                  setBiometricChecking(false);
                  handleLogout();
                }}
                className="w-full py-2.5 bg-[#f8f7f4] dark:bg-[#202024] text-[#1a1a1a] dark:text-white font-mono text-xs uppercase font-bold border-2 border-[#1a1a1a] dark:border-zinc-700 cursor-pointer"
              >
                Use Password / Switch Account
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (isLoadingData) {
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center bg-[#f8f7f4]">
        <div className="flex flex-col items-center gap-6 text-center max-w-sm p-8 bg-[#f8f7f4] border-4 border-[#1a1a1a] shadow-[8px_8px_0_#1a1a1a]">
          <div className="relative w-20 h-20 rounded-full bg-[#1a1a1a] flex items-center justify-center animate-spin border-4 border-dashed border-[#ff4d00] shadow-[2px_2px_0_#1a1a1a]">
            <div className="absolute w-5 h-5 rounded-full bg-[#f8f7f4] border-2 border-[#1a1a1a]"></div>
            <span className="text-[10px] font-bold text-white uppercase font-mono tracking-widest absolute" style={{ transform: 'translateY(-14px)' }}>45</span>
            <span className="text-[10px] font-bold text-white uppercase font-mono tracking-widest absolute" style={{ transform: 'translateY(14px)' }}>LBS</span>
          </div>
          <div>
            <p className="font-oswald text-2xl uppercase font-semibold text-[#1a1a1a] tracking-wider">Loading FlexPulse...</p>
            <p className="font-mono text-[0.65rem] text-[#1a1a1a]/60 uppercase mt-1">Connecting to server</p>
          </div>
        </div>
      </div>
    );
  }

  const activeProgram = programs.find(p => p.id !== undefined && String(p.id) === String(activeRoutineId)) || null;
  const activeDay = activeProgram && activeProgram.days[activeRoutineNextDayIndex] ? activeProgram.days[activeRoutineNextDayIndex] : null;

  return (
    <div className="h-full bg-[#F8F7F4] dark:bg-[#151518] text-[#111113] dark:text-white flex flex-col md:flex-row overflow-hidden font-sans">
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        username={username || 'Athlete'}
        onLogout={handleLogout}
        isAdmin={isAdmin}
        exercisesCount={exercises.length}
        programsCount={programs.length}
      />

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Mobile Top Header */}
        <div className="flex md:hidden items-center justify-between px-4 sm:px-6 py-3.5 safe-top bg-[#f8f7f4] dark:bg-[#151518] border-b-2 border-[#1a1a1a] dark:border-zinc-800 select-none shrink-0">
          <div className="flex items-center gap-2">
            <Dumbbell className="w-5 h-5 text-[#ff4d00]" />
            <span className="font-oswald uppercase text-xl font-bold tracking-tight text-[#1a1a1a] dark:text-white">FlexPulse</span>
          </div>
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(true)}
            aria-label="Open menu"
            className="p-1.5 border-2 border-[#1a1a1a] dark:border-zinc-700 bg-white dark:bg-[#111113] text-[#1a1a1a] dark:text-white shadow-[2px_2px_0_#1a1a1a] dark:shadow-[2px_2px_0_#000] active:translate-y-0.5 active:shadow-[1px_1px_0_#1a1a1a] cursor-pointer"
          >
            <Menu className="w-5 h-5" />
          </button>
        </div>

        <Header
          restTimerDuration={restTimerDuration}
          onChangeRestTimerDuration={handleUpdateRestTimer}
          timerAutoStartKey={timerTriggerKey}
          activeSessionTitle={session.title}
          weightUnit={weightUnit}
          onToggleUnit={handleToggleUnit}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode(!darkMode)}
        />

        <main id="main-content" className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6 md:p-10 safe-bottom dot-bg flex flex-col">
          <div className="flex-1">
            {activeTab === 'dashboard' && (
              <Dashboard
                session={session}
                prs={prs}
                workoutHistory={workoutHistory}
                username={username || 'Athlete'}
                setActiveTab={setActiveTab}
                weightUnit={weightUnit}
              />
            )}
            {activeTab === 'live_workout' && (
              <LiveWorkout
                session={session}
                exercises={exercises}
                weightUnit={weightUnit}
                workoutComplete={workoutComplete}
                onLogSet={handleLogSet}
                onAddExerciseToSession={handleAddExerciseToSession}
                onFinishWorkout={handleFinishWorkout}
                onGoToRoutines={() => setActiveTab('routines')}
                onResetWorkout={handleResetWorkout}
                activeProgram={activeProgram}
                activeDay={activeDay}
                activeDayIndex={activeRoutineNextDayIndex}
                onStartDay={handleStartDay}
              />
            )}
            {activeTab === 'exercises' && (
              <ExerciseLibrary
                exercises={exercises}
                weightUnit={weightUnit}
                onAddExercise={handleAddExerciseToSession}
              />
            )}
            {activeTab === 'routines' && (
              <Routines
                programs={programs}
                exercises={exercises}
                onStartDay={handleStartDay}
                onSaveCustomProgram={handleSaveCustomProgram}
                activeRoutineId={activeRoutineId}
                onActivateRoutine={handleActivateRoutine}
              />
            )}
            {activeTab === 'ai_coach' && (
              <FormCoach
                token={token}
                username={username || 'Athlete'}
                exercises={exercises}
                prs={prs}
                weightUnit={weightUnit}
                onAddExerciseToSession={handleAddExerciseToSession}
                onUnauthorized={handleLogout}
              />
            )}
            {activeTab === 'music' && (
              <MusicPlayer
                currentTrack={currentTrack}
                isPlaying={isMusicPlaying}
                isBuffering={isMusicBuffering}
                currentTime={musicCurrentTime}
                duration={musicDuration}
                loopTrack={loopMusicTrack}
                favorites={favoriteTracks}
                downloads={downloadedTracks}
                localTracks={localMusicTracks}
                downloadingIds={downloadingIds}
                onPlayTrackFromList={handlePlayTrackFromList}
                onTogglePlay={handleToggleMusicPlay}
                onNextTrack={handleNextMusicTrack}
                onPrevTrack={handlePrevMusicTrack}
                onSeek={handleSeekMusic}
                onToggleLoop={() => setLoopMusicTrack(v => !v)}
                onToggleFavorite={handleToggleFavorite}
                onDownloadTrack={handleDownloadTrack}
                onDeleteDownload={handleDeleteDownload}
                onAddLocalFiles={handleAddLocalFiles}
              />
            )}
            {activeTab === 'profile' && (
              <Profile
                token={token}
                username={username}
                programs={programs}
                activeRoutineId={activeRoutineId}
                onActivateRoutine={handleActivateRoutine}
                prs={prs}
                onUnauthorized={handleLogout}
                onAuthUpdated={(newToken, newUsername) => {
                  if (newToken) {
                    setToken(newToken);
                    localStorage.setItem('flexpulse_token', newToken);
                  }
                  if (newUsername) {
                    setUsername(newUsername);
                    localStorage.setItem('flexpulse_username', newUsername);
                  }
                }}
              />
            )}
            {activeTab === 'terms' && (
              <TermsAndConditions
                onBack={() => setActiveTab('dashboard')}
                onSwitchToPrivacy={() => setActiveTab('privacy')}
              />
            )}
            {activeTab === 'privacy' && (
              <PrivacyPolicy
                onBack={() => setActiveTab('dashboard')}
                onSwitchToTerms={() => setActiveTab('terms')}
              />
            )}
          </div>

          {/* Site Footer */}
          <footer className="max-w-6xl w-full mx-auto mt-12 pt-4 border-t border-[#1a1a1a]/15 dark:border-white/15 flex flex-wrap items-center justify-between gap-4 font-mono text-[0.65rem] uppercase text-[#1a1a1a]/60 dark:text-white/60">
            <span>FlexPulse | flexpulse.app</span>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setActiveTab('terms')}
                className="hover:text-[#ff4d00] hover:underline cursor-pointer"
              >
                Terms &amp; Conditions
              </button>
              <span>|</span>
              <button
                type="button"
                onClick={() => setActiveTab('privacy')}
                className="hover:text-[#ff4d00] hover:underline cursor-pointer"
              >
                Privacy Policy
              </button>
            </div>
          </footer>
        </main>
      </div>

      {/* Floating Music Icon + Quick Controls whenever outside the Music tab */}
      {activeTab !== 'music' && (
        <div className="fixed bottom-5 right-4 z-40 flex flex-col items-end gap-2">
          {isFloatingPlayerExpanded && currentTrack && (
            <div className="w-64 bg-white dark:bg-[#151518] border-2 border-[#1a1a1a] dark:border-zinc-700 shadow-[4px_4px_0_#1a1a1a] dark:shadow-[4px_4px_0_#000] p-3">
              <div className="flex items-start justify-between gap-2 mb-2.5">
                <div className="min-w-0 flex-1">
                  <div className="font-oswald uppercase font-bold text-sm truncate text-[#1a1a1a] dark:text-white">
                    {currentTrack.title}
                  </div>
                  <div className="font-mono text-[10px] uppercase truncate text-[#1a1a1a]/65 dark:text-white/70">
                    {currentTrack.artist}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsFloatingPlayerExpanded(false)}
                  aria-label="Close quick music controls"
                  className="p-1 text-[#1a1a1a]/60 dark:text-white/60 hover:text-[#ff4d00] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handlePrevMusicTrack}
                    aria-label="Previous track"
                    className="p-1.5 bg-[#f8f7f4] dark:bg-[#202024] border border-[#1a1a1a] dark:border-zinc-700 text-[#1a1a1a] dark:text-white cursor-pointer"
                  >
                    <SkipBack className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleMusicPlay}
                    aria-label={isMusicPlaying ? 'Pause track' : 'Play track'}
                    className="p-1.5 bg-[#ff4d00] text-white border border-[#1a1a1a] cursor-pointer"
                  >
                    {isMusicPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={handleNextMusicTrack}
                    aria-label="Next track"
                    className="p-1.5 bg-[#f8f7f4] dark:bg-[#202024] border border-[#1a1a1a] dark:border-zinc-700 text-[#1a1a1a] dark:text-white cursor-pointer"
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsFloatingPlayerExpanded(false);
                    setActiveTab('music');
                  }}
                  className="px-2.5 py-1.5 bg-[#1a1a1a] dark:bg-white text-white dark:text-[#1a1a1a] font-mono text-[10px] font-bold uppercase tracking-wider border border-[#1a1a1a] cursor-pointer"
                >
                  Open Music
                </button>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              if (currentTrack) {
                setIsFloatingPlayerExpanded(v => !v);
              } else {
                setActiveTab('music');
              }
            }}
            aria-label={currentTrack ? 'Toggle floating music controls' : 'Open Workout Music'}
            title={currentTrack ? `Now playing: ${currentTrack.title}` : 'Search & Play Music'}
            className={`relative w-14 h-14 rounded-full border-2 border-[#1a1a1a] dark:border-zinc-600 shadow-[3px_3px_0_#1a1a1a] dark:shadow-[3px_3px_0_#000] active:translate-y-0.5 flex items-center justify-center transition-colors cursor-pointer ${
              isMusicPlaying
                ? 'bg-[#ff4d00] text-white'
                : 'bg-[#1a1a1a] dark:bg-[#ff4d00] text-white hover:bg-[#ff4d00]'
            }`}
          >
            {isMusicPlaying ? (
              <Disc3 className="w-6 h-6 animate-spin" />
            ) : (
              <Music className="w-6 h-6" />
            )}
            {currentTrack && (
              <span
                className={`absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-[#1a1a1a] ${
                  isMusicPlaying ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                }`}
              />
            )}
          </button>
        </div>
      )}

      {/* Persistent hidden audio element so tracks continue smoothly across tabs */}
      <audio
        ref={audioRef}
        loop={loopMusicTrack}
        onWaiting={() => setIsMusicBuffering(true)}
        onCanPlay={() => setIsMusicBuffering(false)}
        onPlaying={() => {
          setIsMusicPlaying(true);
          setIsMusicBuffering(false);
        }}
        onPause={() => setIsMusicPlaying(false)}
        onTimeUpdate={e => setMusicCurrentTime((e.target as HTMLAudioElement).currentTime)}
        onLoadedMetadata={e =>
          setMusicDuration((e.target as HTMLAudioElement).duration || currentTrack?.duration || 0)
        }
        onError={() => {
          const el = audioRef.current;
          if (
            el &&
            currentTrack?.fallbackStreamUrl &&
            fallbackAttemptedIdRef.current !== currentTrack.id
          ) {
            fallbackAttemptedIdRef.current = currentTrack.id;
            el.src = currentTrack.fallbackStreamUrl;
            el.load();
            el.play().catch(() => {});
            return;
          }
          setIsMusicBuffering(false);
          setIsMusicPlaying(false);
        }}
        onEnded={() => {
          if (!loopMusicTrack) {
            if (musicQueue.length > 1) {
              handleNextMusicTrack();
            } else {
              setIsMusicPlaying(false);
            }
          }
        }}
      />

      {isSaving && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/70">
          <div className="flex flex-col items-center gap-6 text-center max-w-sm p-8 bg-[#f8f7f4] border-4 border-[#1a1a1a] shadow-[8px_8px_0_#1a1a1a]">
            <div className="relative w-20 h-20 rounded-full bg-[#1a1a1a] flex items-center justify-center animate-spin border-4 border-dashed border-[#ff4d00] shadow-[2px_2px_0_#1a1a1a]">
              <div className="absolute w-5 h-5 rounded-full bg-[#f8f7f4] border-2 border-[#1a1a1a]"></div>
              <span className="text-[10px] font-bold text-white uppercase font-mono tracking-widest absolute" style={{ transform: 'translateY(-14px)' }}>45</span>
              <span className="text-[10px] font-bold text-white uppercase font-mono tracking-widest absolute" style={{ transform: 'translateY(14px)' }}>LBS</span>
            </div>
            <div>
              <p className="font-oswald text-2xl uppercase font-semibold text-[#1a1a1a] tracking-wider">Racking the Weights...</p>
              <p className="font-mono text-[0.65rem] text-[#1a1a1a]/60 uppercase mt-1">Saving workout to FlexPulse</p>
            </div>
          </div>
        </div>
      )}

      <PrModal
        isOpen={prModalOpen}
        onClose={() => setPrModalOpen(false)}
        prDetails={currentPrDetails}
        weightUnit={weightUnit}
      />

      {/* Mobile Drawer Menu Overlay */}
      {isMobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60 backdrop-blur-sm">
          <div className="absolute inset-0 z-0" onClick={() => setIsMobileMenuOpen(false)} />

          <div className="relative z-10 w-full bg-[#f8f7f4] dark:bg-[#151518] border-t-4 border-[#1a1a1a] dark:border-zinc-800 p-6 safe-bottom flex flex-col gap-4 max-h-[85vh] overflow-y-auto shadow-[0_-8px_0_#1a1a1a] dark:shadow-[0_-8px_0_#000]">
            <div className="font-mono text-[0.65rem] uppercase tracking-widest text-[#1a1a1a]/60 dark:text-white/60 mb-2 border-b border-[#1a1a1a]/10 dark:border-white/10 pb-2">
              Menu Navigation
            </div>

            <nav className="flex flex-col border border-[#1a1a1a] dark:border-zinc-800 bg-white dark:bg-[#111113] divide-y divide-[#1a1a1a] dark:divide-zinc-800">
              {[
                { id: 'dashboard',    label: 'Dashboard', icon: LayoutDashboard },
                { id: 'live_workout', label: 'Today',     icon: Dumbbell, activeIndicator: true },
                { id: 'exercises',    label: 'Exercises', icon: BookOpen },
                { id: 'routines',     label: 'Routines',  icon: ClipboardList },
                { id: 'ai_coach',     label: 'AI Coach',  icon: Sparkles },
                { id: 'music',        label: 'Music',     icon: Music },
                { id: 'profile',      label: 'Profile',   icon: User },
                { id: 'terms',        label: 'Terms & Conditions', icon: FileText },
                { id: 'privacy',      label: 'Privacy Policy',     icon: ShieldCheck },
              ].map(item => {
                const Icon = item.icon;
                return (
                  <button
                    type="button"
                    key={item.id}
                    onClick={() => { setActiveTab(item.id as ViewTab); setIsMobileMenuOpen(false); }}
                    className="w-full flex items-center justify-between px-4 py-4 text-left font-oswald uppercase text-[1.1rem] text-[#1a1a1a] dark:text-white hover:bg-[#1a1a1a]/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3">
                      <Icon className="w-5 h-5 text-[#1a1a1a]/50 dark:text-white/50" />
                      <span>{item.label}</span>
                      {item.activeIndicator && <span className="w-2 h-2 bg-[#ff4d00] inline-block" />}
                    </div>
                    <span className="text-[#1a1a1a]/30 dark:text-white/30 font-bold">&gt;</span>
                  </button>
                );
              })}

              {isAdmin && (
                <a
                  href="/admin/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full flex items-center justify-between px-4 py-4 text-left font-oswald uppercase text-[1.1rem] text-[#1a1a1a] dark:text-white hover:bg-[#1a1a1a]/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <ShieldAlert className="w-5 h-5 text-[#1a1a1a]/50 dark:text-white/50" />
                    <span>Admin Console</span>
                  </div>
                  <span className="text-[#1a1a1a]/30 dark:text-white/30 font-bold">&gt;</span>
                </a>
              )}

              <button
                type="button"
                onClick={() => { handleLogout(); setIsMobileMenuOpen(false); }}
                className="w-full flex items-center justify-between px-4 py-4 text-left font-oswald uppercase text-[1.1rem] text-[#ff4d00] hover:bg-[#1a1a1a]/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <LogOut className="w-5 h-5 text-[#ff4d00]" />
                  <span>Logout Account</span>
                </div>
                <span className="text-[#ff4d00]/30 font-bold">&gt;</span>
              </button>
            </nav>

            <button
              type="button"
              onClick={() => { setDarkMode(!darkMode); setIsMobileMenuOpen(false); }}
              className="mt-2 w-full py-3.5 border-2 border-[#1a1a1a] dark:border-zinc-700 bg-white dark:bg-[#111113] hover:bg-[#ff4d00] hover:text-white dark:hover:bg-[#ff4d00] dark:hover:text-white text-[#1a1a1a] dark:text-white font-oswald uppercase text-sm font-bold shadow-[3px_3px_0_#1a1a1a] dark:shadow-[3px_3px_0_#000] active:translate-y-0.5 active:shadow-[1px_1px_0_#1a1a1a] transition-all cursor-pointer text-center"
            >
              Turn {darkMode ? 'Light' : 'Dark'} Mode On
            </button>

            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(false)}
              className="w-full py-3 text-center font-mono text-xs uppercase font-bold text-[#1a1a1a]/50 dark:text-white/50 hover:text-[#1a1a1a] dark:hover:text-white cursor-pointer"
            >
              Close Menu
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
