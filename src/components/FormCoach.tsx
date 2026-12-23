import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  Dumbbell,
  Flame,
  History,
  KeyRound,
  Loader2,
  MessageSquare,
  Play,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  Upload,
  Video,
  X,
  Zap,
} from 'lucide-react';
import {
  Exercise,
  FormAnalysisRecord,
  FormVerdict,
  IssueSeverity,
  PersonalRecord,
  WeightUnit,
} from '../types';
import {
  apiAnalyzeWorkoutVideo,
  apiDeleteFormAnalysis,
  apiListFormAnalyses,
  apiSendFormCoachChat,
  shouldUseDirectAiMode,
} from '../utils/api';
import {
  getCustomGeminiApiKey,
  getDirectGeminiApiKey,
  hasBuiltInDirectGeminiKey,
  saveCustomGeminiApiKey,
} from '../utils/directGeminiCoach';
import { sanitizeInput } from '../utils/security';
import { ExerciseDetailModal } from './ExerciseDetailModal';

interface FormCoachProps {
  token: string;
  username: string;
  exercises: Exercise[];
  prs: PersonalRecord[];
  weightUnit: WeightUnit;
  onAddExerciseToSession: (exercise: Exercise) => void;
  onUnauthorized: () => void;
}

const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const ALLOWED_VIDEO_EXTENSIONS = ['.mp4', '.mov', '.webm', '.m4v', '.mkv', '.mpeg', '.mpg', '.3gp', '.avi'];

const ANALYSIS_STAGES = [
  'Uploading workout video securely...',
  'Scanning posture, joint angles, and bar path...',
  'Evaluating rep control and target muscles...',
  'Building your heavy-lifting technique guide...',
];

const QUICK_CHAT_PROMPTS = [
  'How can I safely add 10-20 lbs on this lift?',
  'Give me a 2-minute warm-up drill to fix my main mistake.',
  'What breathing and bracing cues help most on heavy sets?',
  'What easier leverage adjustments will make heavy weight feel lighter?',
];

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

function getVerdictStyles(verdict: FormVerdict): {
  label: string;
  badgeBg: string;
  accentColor: string;
  Icon: React.ElementType;
} {
  if (verdict === 'CORRECT') {
    return {
      label: 'Correct Form',
      badgeBg: 'bg-emerald-600 text-white',
      accentColor: '#059669',
      Icon: CheckCircle2,
    };
  }
  if (verdict === 'HIGH_RISK') {
    return {
      label: 'High Injury Risk',
      badgeBg: 'bg-red-600 text-white',
      accentColor: '#dc2626',
      Icon: ShieldAlert,
    };
  }
  return {
    label: 'Needs Adjustment',
    badgeBg: 'bg-amber-500 text-[#1a1a1a]',
    accentColor: '#d97706',
    Icon: AlertTriangle,
  };
}

function getSeverityBadge(severity: IssueSeverity): string {
  if (severity === 'HIGH') return 'bg-red-600 text-white';
  if (severity === 'MEDIUM') return 'bg-amber-500 text-[#1a1a1a]';
  return 'bg-[#1a1a1a] text-white';
}

export const FormCoach: React.FC<FormCoachProps> = ({
  token,
  username,
  exercises,
  prs,
  weightUnit,
  onAddExerciseToSession,
  onUnauthorized,
}) => {
  const [subTab, setSubTab] = useState<'analyze' | 'history'>('analyze');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string>('');
  const [videoDurationSec, setVideoDurationSec] = useState<number>(0);
  const [weightUsed, setWeightUsed] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [stageIndex, setStageIndex] = useState<number>(0);
  const [liveProgressStage, setLiveProgressStage] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');

  const [showKeyPanel, setShowKeyPanel] = useState<boolean>(false);
  const [customKeyDraft, setCustomKeyDraft] = useState<string>(() => getCustomGeminiApiKey());
  const [keyStatusMsg, setKeyStatusMsg] = useState<string>('');

  const [activeAnalysis, setActiveAnalysis] = useState<FormAnalysisRecord | null>(null);
  const [activeVideoAnalysisId, setActiveVideoAnalysisId] = useState<number | null>(null);
  const [history, setHistory] = useState<FormAnalysisRecord[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const [chatInput, setChatInput] = useState<string>('');
  const [isSendingChat, setIsSendingChat] = useState<boolean>(false);
  const [chatError, setChatError] = useState<string>('');

  const [detailExercise, setDetailExercise] = useState<Exercise | null>(null);
  const [addedFeedback, setAddedFeedback] = useState<boolean>(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const reportTopRef = useRef<HTMLDivElement | null>(null);

  const directMode = shouldUseDirectAiMode(token);
  const activeDirectKey = getDirectGeminiApiKey();
  const missingDirectKey = directMode && !activeDirectKey;

  // Load saved AI form analysis history (from device localStorage in direct mode, or Django backend)
  useEffect(() => {
    let active = true;
    setIsLoadingHistory(true);
    apiListFormAnalyses(token, username)
      .then(res => {
        if (!active) return;
        if (res.unauthorized) {
          onUnauthorized();
          return;
        }
        if (res.ok) {
          setHistory(res.data);
        }
      })
      .finally(() => {
        if (active) setIsLoadingHistory(false);
      });

    return () => {
      active = false;
    };
  }, [token, username, onUnauthorized]);

  // Cycle informative progress steps during video analysis
  useEffect(() => {
    if (!isAnalyzing) {
      setStageIndex(0);
      return;
    }
    const timer = window.setInterval(() => {
      setStageIndex(prev => (prev + 1) % ANALYSIS_STAGES.length);
    }, 3500);
    return () => window.clearInterval(timer);
  }, [isAnalyzing]);

  // Clean up object URL when video changes or unmounts
  useEffect(() => {
    return () => {
      if (videoPreviewUrl) {
        URL.revokeObjectURL(videoPreviewUrl);
      }
    };
  }, [videoPreviewUrl]);

  const matchedExercise = useMemo(() => {
    const targetName = activeAnalysis?.report?.matchedLibraryExercise || activeAnalysis?.exerciseName || '';
    if (!targetName) return null;
    const lower = targetName.toLowerCase().trim();
    return (
      exercises.find(ex => ex.name.toLowerCase() === lower) ||
      exercises.find(ex => ex.name.toLowerCase().includes(lower) || lower.includes(ex.name.toLowerCase())) ||
      null
    );
  }, [activeAnalysis, exercises]);

  const handleSelectVideoFile = (file: File | null) => {
    setErrorMsg('');
    if (!file) return;

    const lowerName = file.name.toLowerCase();
    const hasValidExt = ALLOWED_VIDEO_EXTENSIONS.some(ext => lowerName.endsWith(ext));
    const hasValidMime = file.type.startsWith('video/');

    if (!hasValidMime && !hasValidExt) {
      setErrorMsg('Please select a valid workout video file (MP4, MOV, WEBM, M4V, or MKV).');
      return;
    }
    if (file.size <= 0) {
      setErrorMsg('The selected video file appears to be empty.');
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      setErrorMsg(
        `Video is ${formatFileSize(file.size)}. Maximum supported upload size is 50 MB (trim to 1 working set, 10-60 seconds).`
      );
      return;
    }

    if (videoPreviewUrl) {
      URL.revokeObjectURL(videoPreviewUrl);
    }
    const objectUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setVideoPreviewUrl(objectUrl);
    setVideoDurationSec(0);
    setActiveVideoAnalysisId(null);
    setAddedFeedback(false);
  };

  const handleClearVideo = () => {
    if (videoPreviewUrl) {
      URL.revokeObjectURL(videoPreviewUrl);
    }
    setSelectedFile(null);
    setVideoPreviewUrl('');
    setVideoDurationSec(0);
    setActiveVideoAnalysisId(null);
    setErrorMsg('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || isAnalyzing) return;

    setErrorMsg('');
    setChatError('');
    setLiveProgressStage('');
    setIsAnalyzing(true);
    setAddedFeedback(false);

    const topPrs = prs
      .slice(0, 8)
      .map(p => `${p.exerciseName}: ${p.weightLbs} lbs x ${p.reps}`);

    const res = await apiAnalyzeWorkoutVideo(token, {
      file: selectedFile,
      weightUsed,
      notes,
      username,
      preferredUnit: weightUnit,
      libraryExerciseNames: exercises.map(ex => ex.name),
      topPrs,
      onProgress: stage => setLiveProgressStage(stage),
    });

    setIsAnalyzing(false);
    setLiveProgressStage('');

    if (res.unauthorized) {
      onUnauthorized();
      return;
    }

    if (!res.ok || !res.data) {
      setErrorMsg(res.error || 'Could not analyze this workout clip. Please retry.');
      return;
    }

    setActiveAnalysis(res.data);
    setActiveVideoAnalysisId(res.data.id);
    setHistory(prev => [res.data as FormAnalysisRecord, ...prev.filter(item => item.id !== res.data?.id)]);
    window.setTimeout(() => {
      reportTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 100);
  };

  const handleSeekVideo = (seconds: number) => {
    const el = videoRef.current;
    if (!el || !videoPreviewUrl) return;
    const safeSec = Math.max(0, Math.min(seconds, el.duration || seconds));
    el.currentTime = safeSec;
    el.play().catch(() => {});
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleSendChat = async (promptOverride?: string) => {
    if (!activeAnalysis || isSendingChat) return;
    const message = (promptOverride ?? chatInput).trim();
    if (!message) return;

    setChatError('');
    setIsSendingChat(true);
    if (!promptOverride) setChatInput('');

    const res = await apiSendFormCoachChat(token, activeAnalysis.id, message, username);
    setIsSendingChat(false);

    if (res.unauthorized) {
      onUnauthorized();
      return;
    }

    if (!res.ok || !res.chatHistory) {
      setChatError(res.error || 'Failed to send message to AI Coach.');
      if (!promptOverride) setChatInput(message);
      return;
    }

    const updatedRecord: FormAnalysisRecord = {
      ...activeAnalysis,
      chatHistory: res.chatHistory,
    };
    setActiveAnalysis(updatedRecord);
    setHistory(prev => prev.map(item => (item.id === updatedRecord.id ? updatedRecord : item)));
  };

  const handleDeleteHistoryItem = async (id: number) => {
    if (deletingId === id) return;
    setDeletingId(id);
    const res = await apiDeleteFormAnalysis(token, id, username);
    setDeletingId(null);

    if (res.unauthorized) {
      onUnauthorized();
      return;
    }
    if (res.ok) {
      setHistory(prev => prev.filter(item => item.id !== id));
      if (activeAnalysis?.id === id) {
        setActiveAnalysis(null);
      }
    }
  };

  const handleAddMatchedExercise = () => {
    if (!matchedExercise) return;
    onAddExerciseToSession(matchedExercise);
    setAddedFeedback(true);
    window.setTimeout(() => setAddedFeedback(false), 2500);
  };

  const report = activeAnalysis?.report || null;
  const verdictMeta = report
    ? report.isGymWorkoutVideo
      ? getVerdictStyles(report.verdict)
      : {
          label: 'Not a Gym Clip',
          badgeBg: 'bg-amber-500 text-[#1a1a1a]',
          accentColor: '#d97706',
          Icon: AlertTriangle,
        }
    : null;

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-10">
      {/* Header Banner */}
      <div className="border-2 border-[#1a1a1a] bg-white p-5 sm:p-6 shadow-[4px_4px_0_#1a1a1a] flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <p className="font-mono text-[0.65rem] uppercase font-bold text-[#ff4d00] tracking-widest">
            AI Biomechanics &amp; Strength Agent
          </p>
          <h2 className="font-oswald text-3xl sm:text-4xl font-bold uppercase text-[#1a1a1a] flex items-center gap-2.5 mt-0.5">
            <Sparkles className="w-7 h-7 text-[#ff4d00] shrink-0" />
            AI Form Coach
          </h2>
          <p className="font-mono text-xs text-[#1a1a1a]/65 mt-1 max-w-2xl">
            Upload a local gym clip to detect your exercise &amp; target muscles, verify form and positioning, get step-by-step lift fixes, and learn smart heavy-weight techniques.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 w-full md:w-auto">
          <button
            type="button"
            onClick={() => setSubTab('analyze')}
            className={`flex-1 md:flex-none px-4 py-2.5 border-2 border-[#1a1a1a] font-oswald uppercase text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition ${
              subTab === 'analyze'
                ? 'bg-[#ff4d00] text-white shadow-[3px_3px_0_#1a1a1a]'
                : 'bg-[#f8f7f4] text-[#1a1a1a] hover:bg-[#1a1a1a]/5'
            }`}
          >
            <Video className="w-4 h-4" />
            Analyze Clip
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`flex-1 md:flex-none px-4 py-2.5 border-2 border-[#1a1a1a] font-oswald uppercase text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition ${
              subTab === 'history'
                ? 'bg-[#ff4d00] text-white shadow-[3px_3px_0_#1a1a1a]'
                : 'bg-[#f8f7f4] text-[#1a1a1a] hover:bg-[#1a1a1a]/5'
            }`}
          >
            <History className="w-4 h-4" />
            Saved ({history.length})
          </button>
          {directMode && (
            <button
              type="button"
              onClick={() => {
                setKeyStatusMsg('');
                setShowKeyPanel(v => !v);
              }}
              className={`px-3 py-2.5 border-2 border-[#1a1a1a] font-mono text-[0.68rem] uppercase font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                missingDirectKey
                  ? 'bg-amber-500 text-[#1a1a1a]'
                  : 'bg-[#f8f7f4] text-[#1a1a1a] hover:border-[#ff4d00]'
              }`}
              title="Configure Direct Gemini API Key"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>AI Key</span>
            </button>
          )}
        </div>
      </div>

      {/* Direct Mode Key Settings Panel */}
      {directMode && (showKeyPanel || missingDirectKey) && (
        <div className="border-2 border-[#1a1a1a] bg-white p-4 sm:p-5 shadow-[4px_4px_0_#1a1a1a] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#ff4d00]" />
              <h3 className="font-oswald uppercase text-lg font-bold text-[#1a1a1a]">
                Direct On-Device Gemini AI Key
              </h3>
            </div>
            {!missingDirectKey && (
              <button
                type="button"
                onClick={() => setShowKeyPanel(false)}
                className="text-[#1a1a1a]/60 hover:text-[#ff4d00] cursor-pointer"
                aria-label="Close AI key settings"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <p className="font-mono text-xs text-[#1a1a1a]/75 leading-relaxed">
            {missingDirectKey
              ? 'Enter your Google Gemini API key below to analyze workout videos directly from this device without needing a backend server.'
              : getCustomGeminiApiKey()
                ? 'Using your custom saved Gemini API key on this device. Leave blank and save to revert to the built-in APK key.'
                : hasBuiltInDirectGeminiKey()
                  ? 'Built-in APK Gemini key is active and ready. You can optionally enter a different key below if you ever rotate it.'
                  : 'Direct Gemini API mode is ready.'}
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={customKeyDraft}
              onChange={e => setCustomKeyDraft(e.target.value)}
              placeholder="Paste Gemini API key..."
              className="flex-1 border-2 border-[#1a1a1a] px-3 py-2 font-mono text-xs bg-[#f8f7f4] focus:outline-none focus:border-[#ff4d00]"
            />
            <button
              type="button"
              onClick={() => {
                saveCustomGeminiApiKey(customKeyDraft);
                setKeyStatusMsg(
                  customKeyDraft.trim()
                    ? 'Custom Gemini API key saved on this device.'
                    : hasBuiltInDirectGeminiKey()
                      ? 'Reverted to built-in APK Gemini key.'
                      : 'Custom Gemini API key cleared.'
                );
              }}
              className="px-4 py-2 bg-[#ff4d00] text-white border-2 border-[#1a1a1a] font-oswald uppercase text-sm font-bold shadow-[2px_2px_0_#1a1a1a] cursor-pointer"
            >
              Save Key
            </button>
          </div>
          {keyStatusMsg && (
            <p className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">
              {keyStatusMsg}
            </p>
          )}
        </div>
      )}

      {/* HISTORY VIEW */}
      {subTab === 'history' && (
        <div className="border-2 border-[#1a1a1a] bg-white p-5 sm:p-6 shadow-[4px_4px_0_#1a1a1a] space-y-4">
          <div className="flex items-center justify-between border-b-2 border-[#1a1a1a] pb-3">
            <h3 className="font-oswald text-2xl uppercase font-bold text-[#1a1a1a]">
              Saved Form Reviews
            </h3>
            <span className="font-mono text-[0.65rem] uppercase font-bold text-[#1a1a1a]/60">
              {history.length} total
            </span>
          </div>

          {isLoadingHistory ? (
            <div className="py-12 flex flex-col items-center gap-3">
              <Loader2 className="w-7 h-7 text-[#ff4d00] animate-spin" />
              <p className="font-mono text-xs uppercase text-[#1a1a1a]/60">Loading past analyses...</p>
            </div>
          ) : history.length === 0 ? (
            <div className="py-12 text-center space-y-3">
              <Video className="w-10 h-10 mx-auto text-[#1a1a1a]/30" />
              <p className="font-mono text-xs uppercase text-[#1a1a1a]/60">
                No analyzed gym videos yet. Upload your first workout clip to get AI form coaching.
              </p>
              <button
                type="button"
                onClick={() => setSubTab('analyze')}
                className="px-5 py-2.5 bg-[#ff4d00] text-white border-2 border-[#1a1a1a] font-oswald uppercase text-sm font-bold shadow-[3px_3px_0_#1a1a1a] cursor-pointer"
              >
                Upload a Workout Video
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {history.map(item => {
                const meta = getVerdictStyles(item.verdict);
                const isSelected = activeAnalysis?.id === item.id;
                return (
                  <div
                    key={item.id}
                    className={`border-2 p-4 transition flex flex-col justify-between gap-3 ${
                      isSelected
                        ? 'border-[#ff4d00] bg-[#f8f7f4] shadow-[3px_3px_0_#ff4d00]'
                        : 'border-[#1a1a1a] bg-white hover:shadow-[3px_3px_0_#1a1a1a]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                          <span className={`font-mono text-[0.58rem] uppercase font-bold px-2 py-0.5 ${meta.badgeBg}`}>
                            {meta.label}
                          </span>
                          <span className="font-mono text-[0.58rem] uppercase font-bold px-2 py-0.5 border border-[#1a1a1a] text-[#1a1a1a]">
                            {item.primaryMuscleGroup}
                          </span>
                        </div>
                        <h4 className="font-oswald text-xl uppercase font-bold text-[#1a1a1a] truncate">
                          {item.exerciseName}
                        </h4>
                        <p className="font-mono text-[0.65rem] text-[#1a1a1a]/60 mt-0.5">
                          {formatDate(item.createdAt)}
                          {item.weightUsed ? ` | Load: ${item.weightUsed}` : ''}
                          {item.chatHistory.length > 0 ? ` | ${item.chatHistory.length} chat msgs` : ''}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className="font-oswald text-3xl font-bold leading-none"
                          style={{ color: meta.accentColor }}
                        >
                          {item.formScore}
                        </div>
                        <div className="font-mono text-[0.55rem] uppercase text-[#1a1a1a]/50">/ 100</div>
                      </div>
                    </div>

                    <p className="font-mono text-xs text-[#1a1a1a]/75 line-clamp-2 leading-relaxed">
                      {item.report?.overallSummary}
                    </p>

                    <div className="flex items-center gap-2 pt-2 border-t border-[#1a1a1a]/15">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveAnalysis(item);
                          setSubTab('analyze');
                          window.setTimeout(() => {
                            reportTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }, 80);
                        }}
                        className="flex-1 py-2 bg-[#1a1a1a] hover:bg-[#ff4d00] text-white font-mono text-[0.68rem] uppercase font-bold cursor-pointer transition"
                      >
                        Open Full Report
                      </button>
                      <button
                        type="button"
                        disabled={deletingId === item.id}
                        onClick={() => handleDeleteHistoryItem(item.id)}
                        aria-label="Delete saved analysis"
                        className="p-2 border-2 border-[#1a1a1a] bg-[#f8f7f4] hover:bg-red-600 hover:text-white text-[#1a1a1a] cursor-pointer transition"
                      >
                        {deletingId === item.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Trash2 className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* UPLOAD & ANALYZE WORKSPACE */}
      {subTab === 'analyze' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Upload Form Card */}
          <form
            onSubmit={handleAnalyze}
            className="lg:col-span-8 border-2 border-[#1a1a1a] bg-white p-5 sm:p-6 shadow-[4px_4px_0_#1a1a1a] space-y-5"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-oswald text-2xl uppercase font-bold text-[#1a1a1a] flex items-center gap-2">
                <Upload className="w-5 h-5 text-[#ff4d00]" />
                1. Upload Your Gym Clip
              </h3>
              {selectedFile && (
                <button
                  type="button"
                  onClick={handleClearVideo}
                  disabled={isAnalyzing}
                  className="font-mono text-[0.65rem] uppercase font-bold text-[#ff4d00] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  Clear Video
                </button>
              )}
            </div>

            {!videoPreviewUrl ? (
              <div
                onDragOver={e => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={e => {
                  e.preventDefault();
                  setIsDragging(false);
                  const dropped = e.dataTransfer.files?.[0] || null;
                  handleSelectVideoFile(dropped);
                }}
                className={`border-2 border-dashed p-8 sm:p-10 text-center transition cursor-pointer ${
                  isDragging
                    ? 'border-[#ff4d00] bg-[#ff4d00]/10'
                    : 'border-[#1a1a1a] bg-[#f8f7f4] hover:border-[#ff4d00]'
                }`}
                onClick={() => fileInputRef.current?.click()}
              >
                <div className="w-14 h-14 mx-auto mb-3 bg-[#ff4d00] text-white border-2 border-[#1a1a1a] shadow-[3px_3px_0_#1a1a1a] flex items-center justify-center">
                  <Video className="w-7 h-7" />
                </div>
                <p className="font-oswald text-xl uppercase font-bold text-[#1a1a1a]">
                  Drop Your Workout Video Here or Tap to Browse
                </p>
                <p className="font-mono text-xs text-[#1a1a1a]/65 mt-1.5">
                  MP4, MOV, WEBM, M4V, or MKV | Up to 50 MB | Best: 1 working set (10-45 seconds)
                </p>
                <span className="inline-flex items-center gap-2 mt-4 px-4 py-2 bg-[#1a1a1a] text-white font-mono text-xs uppercase font-bold">
                  <Upload className="w-3.5 h-3.5" />
                  Choose Local Video
                </span>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="border-2 border-[#1a1a1a] bg-black overflow-hidden">
                  <video
                    ref={videoRef}
                    src={videoPreviewUrl}
                    controls
                    playsInline
                    onLoadedMetadata={e => {
                      const dur = (e.currentTarget as HTMLVideoElement).duration;
                      if (Number.isFinite(dur)) setVideoDurationSec(dur);
                    }}
                    className="w-full max-h-[380px] mx-auto object-contain"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[#f8f7f4] border border-[#1a1a1a]/30 font-mono text-[0.68rem]">
                  <span className="font-bold text-[#1a1a1a] truncate max-w-[260px] sm:max-w-md">
                    {selectedFile?.name}
                  </span>
                  <div className="flex items-center gap-3 text-[#1a1a1a]/70">
                    <span>{formatFileSize(selectedFile?.size || 0)}</span>
                    {videoDurationSec > 0 && (
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-[#ff4d00]" />
                        {formatDuration(videoDurationSec)}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={isAnalyzing}
                      onClick={() => fileInputRef.current?.click()}
                      className="text-[#ff4d00] font-bold uppercase hover:underline cursor-pointer"
                    >
                      Replace
                    </button>
                  </div>
                </div>
                {videoDurationSec > 65 && (
                  <div className="p-2.5 bg-amber-500/15 border border-amber-600 font-mono text-[0.68rem] text-[#1a1a1a]">
                    Tip: This clip is {formatDuration(videoDurationSec)} long. Trimming to a single 15-45s set usually gives sharper rep-by-rep form feedback and faster results.
                  </div>
                )}
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/quicktime,video/webm,video/*"
              className="hidden"
              onChange={e => {
                const file = e.target.files?.[0] || null;
                handleSelectVideoFile(file);
              }}
            />

            {/* Optional Context Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block font-mono text-[0.65rem] uppercase font-bold text-[#1a1a1a]/70">
                  Weight Lifted (Optional)
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={weightUsed}
                  disabled={isAnalyzing}
                  onChange={e => setWeightUsed(sanitizeInput(e.target.value, 60))}
                  placeholder={weightUnit === 'kg' ? 'e.g. 100 kg x 5 reps' : 'e.g. 225 lbs x 5 reps'}
                  className="w-full border-2 border-[#1a1a1a] px-3 py-2 font-mono text-xs bg-[#f8f7f4] focus:outline-none focus:border-[#ff4d00]"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-mono text-[0.65rem] uppercase font-bold text-[#1a1a1a]/70">
                  Focus / Discomfort / Goal (Optional)
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={notes}
                  disabled={isAnalyzing}
                  onChange={e => setNotes(sanitizeInput(e.target.value, 300))}
                  placeholder="e.g. Lower back feels tight, want to lift heavier"
                  className="w-full border-2 border-[#1a1a1a] px-3 py-2 font-mono text-xs bg-[#f8f7f4] focus:outline-none focus:border-[#ff4d00]"
                />
              </div>
            </div>

            {errorMsg && (
              <div className="p-3 bg-red-600/10 border-2 border-red-600 font-mono text-xs text-red-700 dark:text-red-400 font-bold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={!selectedFile || isAnalyzing || missingDirectKey}
              className={`w-full py-3.5 border-2 border-[#1a1a1a] font-oswald uppercase text-lg font-bold tracking-wide flex items-center justify-center gap-2.5 transition ${
                !selectedFile || isAnalyzing || missingDirectKey
                  ? 'bg-[#1a1a1a]/20 text-[#1a1a1a]/50 cursor-not-allowed'
                  : 'bg-[#ff4d00] hover:bg-[#e04400] text-white shadow-[4px_4px_0_#1a1a1a] active:translate-y-0.5 cursor-pointer'
              }`}
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>{liveProgressStage || ANALYSIS_STAGES[stageIndex]}</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-5 h-5" />
                  <span>Analyze Workout Form &amp; Heavy-Lift Strategy</span>
                </>
              )}
            </button>
          </form>

          {/* Filming Guide & Privacy Sidebar */}
          <div className="lg:col-span-4 space-y-4">
            <div className="border-2 border-[#1a1a1a] bg-white p-5 shadow-[4px_4px_0_#1a1a1a] space-y-3">
              <h3 className="font-oswald text-lg uppercase font-bold text-[#1a1a1a] flex items-center gap-2">
                <Target className="w-4 h-4 text-[#ff4d00]" />
                Best Results Checklist
              </h3>
              <ul className="space-y-2.5 font-mono text-xs text-[#1a1a1a]/80">
                <li className="flex gap-2 items-start">
                  <span className="font-bold text-[#ff4d00]">01</span>
                  <span>Film from a 45-degree side/front angle so your feet, hips, spine, and bar path stay fully visible.</span>
                </li>
                <li className="flex gap-2 items-start">
                  <span className="font-bold text-[#ff4d00]">02</span>
                  <span>Upload 1 working set (10 to 45 seconds) so the AI spots fatigue and form breakdown across reps.</span>
                </li>
                <li className="flex gap-2 items-start">
                  <span className="font-bold text-[#ff4d00]">03</span>
                  <span>Add your weight lifted above for tailored warm-up ramps and heavy-lifting progression cues.</span>
                </li>
              </ul>
            </div>

            <div className="border-2 border-[#1a1a1a] bg-[#f8f7f4] p-5 shadow-[4px_4px_0_#1a1a1a] space-y-2.5">
              <h3 className="font-oswald text-lg uppercase font-bold text-[#1a1a1a] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                What the AI Checks
              </h3>
              <div className="grid grid-cols-1 gap-1.5 font-mono text-[0.68rem] text-[#1a1a1a]/80">
                <div>- Exact exercise &amp; target muscle groups</div>
                <div>- Form score, verdict &amp; timestamped fixes</div>
                <div>- Stance, spine, joint alignment &amp; bar path</div>
                <div>- Step-by-step better way to perform the lift</div>
                <div>- Bracing, leverage &amp; heavy-weight techniques</div>
                <div>- Interactive follow-up coaching Q&amp;A</div>
              </div>
              <p className="font-mono text-[0.62rem] text-[#1a1a1a]/55 pt-2 border-t border-[#1a1a1a]/15 leading-relaxed">
                Privacy: Videos are deleted from server and AI storage right after analysis. Only your text report is saved.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* STRUCTURED AI COACHING REPORT */}
      {subTab === 'analyze' && activeAnalysis && report && verdictMeta && (
        <div ref={reportTopRef} className="space-y-5 fade-in-up">
          {/* Non-gym clip banner */}
          {!report.isGymWorkoutVideo && (
            <div className="border-2 border-amber-600 bg-white p-4 shadow-[4px_4px_0_#d97706] flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-oswald uppercase text-lg font-bold text-[#1a1a1a]">
                  Workout Movement Not Clearly Detected
                </p>
                <p className="font-mono text-xs text-[#1a1a1a]/80 leading-relaxed">
                  {report.overallSummary}
                </p>
              </div>
            </div>
          )}

          {/* Hero Summary & Exercise Identification Card */}
          <div className="border-2 border-[#1a1a1a] bg-white p-5 sm:p-6 shadow-[4px_4px_0_#1a1a1a] space-y-5">
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-5">
              <div className="space-y-2.5 flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 font-mono text-[0.65rem] uppercase font-bold px-2.5 py-1 border border-[#1a1a1a] ${verdictMeta.badgeBg}`}
                  >
                    <verdictMeta.Icon className="w-3.5 h-3.5" />
                    {verdictMeta.label}
                  </span>
                  <span className="font-mono text-[0.65rem] uppercase font-bold px-2.5 py-1 bg-[#ff4d00] text-white border border-[#1a1a1a]">
                    {report.primaryMuscleGroup}
                  </span>
                  <span className="font-mono text-[0.65rem] uppercase font-bold px-2.5 py-1 bg-[#f8f7f4] text-[#1a1a1a] border border-[#1a1a1a]">
                    {report.equipmentDetected}
                  </span>
                  {report.estimatedReps > 0 && (
                    <span className="font-mono text-[0.65rem] uppercase font-bold px-2.5 py-1 bg-[#f8f7f4] text-[#1a1a1a] border border-[#1a1a1a]">
                      {report.estimatedReps} Reps Spotted
                    </span>
                  )}
                </div>

                <h3 className="font-oswald text-3xl sm:text-4xl uppercase font-bold text-[#1a1a1a] leading-tight">
                  {report.exerciseName}
                </h3>

                <p className="font-mono text-xs sm:text-sm text-[#1a1a1a]/85 leading-relaxed">
                  {report.overallSummary}
                </p>

                {matchedExercise && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setDetailExercise(matchedExercise)}
                      className="px-3 py-1.5 bg-[#f8f7f4] hover:bg-[#1a1a1a] hover:text-white text-[#1a1a1a] border-2 border-[#1a1a1a] font-mono text-[0.65rem] uppercase font-bold flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      Library Form Guide ({matchedExercise.name})
                    </button>
                    <button
                      type="button"
                      onClick={handleAddMatchedExercise}
                      className="px-3 py-1.5 bg-[#1a1a1a] hover:bg-[#ff4d00] text-white border-2 border-[#1a1a1a] font-mono text-[0.65rem] uppercase font-bold flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {addedFeedback ? 'Added to Today!' : "Add to Today's Workout"}
                    </button>
                  </div>
                )}
              </div>

              {/* Form Score Box */}
              <div className="shrink-0 border-2 border-[#1a1a1a] bg-[#f8f7f4] p-4 min-w-[140px] text-center shadow-[3px_3px_0_#1a1a1a]">
                <div className="font-mono text-[0.6rem] uppercase font-bold text-[#1a1a1a]/60">
                  Form Score
                </div>
                <div
                  className="font-oswald text-5xl font-bold leading-none my-1"
                  style={{ color: verdictMeta.accentColor }}
                >
                  {report.formScore}
                </div>
                <div className="font-mono text-[0.6rem] uppercase text-[#1a1a1a]/60">
                  out of 100
                </div>
                <div className="w-full h-2 bg-[#1a1a1a]/15 mt-2.5 overflow-hidden border border-[#1a1a1a]">
                  <div
                    className="h-full transition-all duration-500"
                    style={{
                      width: `${Math.max(0, Math.min(100, report.formScore))}%`,
                      backgroundColor: verdictMeta.accentColor,
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Muscles Targeted & Positive Highlights */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t-2 border-[#1a1a1a]">
              <div className="space-y-2.5">
                <h4 className="font-mono text-[0.65rem] uppercase font-bold text-[#1a1a1a]/60 tracking-widest flex items-center gap-1.5">
                  <Dumbbell className="w-3.5 h-3.5 text-[#ff4d00]" />
                  Muscles Targeted
                </h4>
                <div className="space-y-2">
                  <div>
                    <span className="font-mono text-[0.6rem] uppercase font-bold text-[#1a1a1a]/55 block mb-1">
                      Primary Movers
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {(report.primaryMuscles || []).map((m, idx) => (
                        <span
                          key={idx}
                          className="font-mono text-[0.68rem] font-bold px-2.5 py-1 bg-[#ff4d00] text-white border border-[#1a1a1a]"
                        >
                          {m}
                        </span>
                      ))}
                    </div>
                  </div>
                  {(report.secondaryMuscles || []).length > 0 && (
                    <div>
                      <span className="font-mono text-[0.6rem] uppercase font-bold text-[#1a1a1a]/55 block mb-1">
                        Secondary &amp; Stabilizers
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {report.secondaryMuscles.map((m, idx) => (
                          <span
                            key={idx}
                            className="font-mono text-[0.65rem] px-2.5 py-1 bg-[#f8f7f4] text-[#1a1a1a] border border-[#1a1a1a]/50"
                          >
                            {m}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-2.5">
                <h4 className="font-mono text-[0.65rem] uppercase font-bold text-[#1a1a1a]/60 tracking-widest flex items-center gap-1.5">
                  <Award className="w-3.5 h-3.5 text-emerald-600" />
                  What You Did Well
                </h4>
                <div className="space-y-1.5">
                  {(report.whatYouDidWell || []).map((item, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2 p-2 bg-[#f8f7f4] border border-[#1a1a1a]/25 font-mono text-xs text-[#1a1a1a]"
                    >
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </div>
                  ))}
                </div>
                {report.cameraAngleFeedback && (
                  <p className="font-mono text-[0.65rem] text-[#1a1a1a]/60 pt-1">
                    Camera angle note: {report.cameraAngleFeedback}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Timestamped Form Issues */}
          <div className="border-2 border-[#1a1a1a] bg-white p-5 sm:p-6 shadow-[4px_4px_0_#1a1a1a] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#1a1a1a] pb-3">
              <h3 className="font-oswald text-2xl uppercase font-bold text-[#1a1a1a] flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-[#ff4d00]" />
                Timestamped Form Corrections
              </h3>
              <span className="font-mono text-[0.65rem] uppercase font-bold text-[#1a1a1a]/60">
                {report.timestampedIssues.length === 0
                  ? 'No major errors spotted'
                  : `${report.timestampedIssues.length} moment${report.timestampedIssues.length === 1 ? '' : 's'} flagged`}
              </span>
            </div>

            {report.timestampedIssues.length === 0 ? (
              <div className="p-4 bg-[#f8f7f4] border border-emerald-600 flex items-center gap-3 font-mono text-xs text-[#1a1a1a]">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <span>Clean execution across the clip! Focus on progressive overload and maintaining this exact control as weight increases.</span>
              </div>
            ) : (
              <div className="space-y-3">
                {report.timestampedIssues.map((issue, idx) => (
                  <div
                    key={idx}
                    className="border-2 border-[#1a1a1a] bg-[#f8f7f4] p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {videoPreviewUrl && activeVideoAnalysisId === activeAnalysis.id ? (
                          <button
                            type="button"
                            onClick={() => handleSeekVideo(issue.timestampSeconds)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#1a1a1a] hover:bg-[#ff4d00] text-white font-mono text-xs font-bold cursor-pointer transition"
                            title="Jump video to this moment"
                          >
                            <Play className="w-3 h-3 fill-current" />
                            {issue.timestamp}
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#1a1a1a] text-white font-mono text-xs font-bold">
                            <Clock className="w-3 h-3" />
                            {issue.timestamp}
                          </span>
                        )}
                        <span className={`font-mono text-[0.6rem] uppercase font-bold px-2 py-0.5 ${getSeverityBadge(issue.severity)}`}>
                          {issue.severity} Priority
                        </span>
                        <span className="font-mono text-[0.65rem] uppercase font-bold text-[#1a1a1a]/70">
                          {issue.bodyPart}
                        </span>
                      </div>
                    </div>

                    <p className="font-mono text-xs text-[#1a1a1a] leading-relaxed">
                      <span className="font-bold uppercase text-[#1a1a1a]/65 mr-1.5">Observed:</span>
                      {issue.issue}
                    </p>
                    <div className="p-2.5 bg-white border-l-4 border-[#ff4d00] font-mono text-xs text-[#1a1a1a] leading-relaxed">
                      <span className="font-bold uppercase text-[#ff4d00] mr-1.5">How to Fix:</span>
                      {issue.correction}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Positioning & Mechanics Breakdown */}
          <div className="border-2 border-[#1a1a1a] bg-white p-5 sm:p-6 shadow-[4px_4px_0_#1a1a1a] space-y-4">
            <h3 className="font-oswald text-2xl uppercase font-bold text-[#1a1a1a] border-b-2 border-[#1a1a1a] pb-3 flex items-center gap-2">
              <Target className="w-5 h-5 text-[#ff4d00]" />
              Positioning &amp; Alignment Check
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {[
                { label: 'Stance & Base', value: report.positioningBreakdown.stanceAndBase },
                { label: 'Spine & Core', value: report.positioningBreakdown.spineAndCore },
                { label: 'Joint Alignment', value: report.positioningBreakdown.jointAlignment },
                { label: 'Bar / Weight Path', value: report.positioningBreakdown.barOrWeightPath },
                { label: 'Range of Motion', value: report.positioningBreakdown.rangeOfMotion },
                { label: 'Tempo & Control', value: report.positioningBreakdown.tempoAndControl },
              ].map(item => (
                <div key={item.label} className="p-3.5 bg-[#f8f7f4] border-2 border-[#1a1a1a]/30 space-y-1.5">
                  <div className="font-oswald uppercase text-sm font-bold text-[#ff4d00]">
                    {item.label}
                  </div>
                  <p className="font-mono text-xs text-[#1a1a1a]/85 leading-relaxed">
                    {item.value}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Better Way to Lift + Heavy Weight Lifting Guide */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Better Way to Lift */}
            <div className="border-2 border-[#1a1a1a] bg-white p-5 sm:p-6 shadow-[4px_4px_0_#1a1a1a] space-y-4">
              <h3 className="font-oswald text-2xl uppercase font-bold text-[#1a1a1a] border-b-2 border-[#1a1a1a] pb-3 flex items-center gap-2">
                <Zap className="w-5 h-5 text-[#ff4d00]" />
                Better Way to Lift
              </h3>

              <div className="p-3.5 bg-[#ff4d00] text-white border-2 border-[#1a1a1a] shadow-[3px_3px_0_#1a1a1a] space-y-1">
                <div className="font-mono text-[0.6rem] uppercase font-bold tracking-widest opacity-90">
                  Fix This First on Your Next Set
                </div>
                <p className="font-oswald text-lg uppercase font-semibold leading-snug">
                  {report.betterWayToLift.keyFixFirst}
                </p>
              </div>

              <div className="space-y-2">
                <h4 className="font-mono text-[0.65rem] uppercase font-bold text-[#1a1a1a]/60 tracking-widest">
                  Step-by-Step Setup
                </h4>
                <div className="space-y-1.5">
                  {(report.betterWayToLift.setupSteps || []).map((step, i) => (
                    <div key={i} className="flex gap-2.5 p-2.5 bg-[#f8f7f4] border border-[#1a1a1a]/30">
                      <span className="font-mono text-xs font-black text-[#ff4d00] shrink-0">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <p className="font-mono text-xs text-[#1a1a1a] leading-relaxed">{step}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <h4 className="font-mono text-[0.65rem] uppercase font-bold text-[#1a1a1a]/60 tracking-widest">
                  Execution Cues
                </h4>
                <div className="space-y-1.5">
                  {(report.betterWayToLift.executionCues || []).map((cue, i) => (
                    <div key={i} className="flex gap-2 items-start font-mono text-xs text-[#1a1a1a]/85">
                      <CheckCircle2 className="w-4 h-4 text-[#ff4d00] shrink-0 mt-0.5" />
                      <span>{cue}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-[#1a1a1a]/15">
                <div className="p-3 bg-[#f8f7f4] border border-[#1a1a1a]/30 space-y-1">
                  <div className="font-mono text-[0.6rem] uppercase font-bold text-[#ff4d00]">
                    Breathing Pattern
                  </div>
                  <p className="font-mono text-[0.7rem] text-[#1a1a1a]/85 leading-relaxed">
                    {report.betterWayToLift.breathingPattern}
                  </p>
                </div>
                <div className="p-3 bg-[#f8f7f4] border border-[#1a1a1a]/30 space-y-1">
                  <div className="font-mono text-[0.6rem] uppercase font-bold text-[#ff4d00]">
                    Ideal Tempo
                  </div>
                  <p className="font-mono text-[0.7rem] text-[#1a1a1a]/85 leading-relaxed">
                    {report.betterWayToLift.idealTempo}
                  </p>
                </div>
              </div>
            </div>

            {/* Heavy Weight Lifting Guide */}
            <div className="border-2 border-[#1a1a1a] bg-white p-5 sm:p-6 shadow-[4px_4px_0_#1a1a1a] space-y-4">
              <h3 className="font-oswald text-2xl uppercase font-bold text-[#1a1a1a] border-b-2 border-[#1a1a1a] pb-3 flex items-center gap-2">
                <Flame className="w-5 h-5 text-[#ff4d00]" />
                Heavy Weight Lifting Guide
              </h3>

              <div className="p-3.5 bg-[#f8f7f4] border-2 border-[#1a1a1a] space-y-1">
                <div className="font-mono text-[0.62rem] uppercase font-bold text-[#ff4d00]">
                  Core Bracing &amp; Stability
                </div>
                <p className="font-mono text-xs text-[#1a1a1a]/90 leading-relaxed">
                  {report.heavyWeightGuide.bracingTechnique}
                </p>
              </div>

              <div className="space-y-2">
                <h4 className="font-mono text-[0.65rem] uppercase font-bold text-[#1a1a1a]/60 tracking-widest">
                  Smart Leverage Techniques (Lift Heavy Easier)
                </h4>
                <div className="space-y-1.5">
                  {(report.heavyWeightGuide.leverageAndEfficiencyTips || []).map((tip, i) => (
                    <div key={i} className="flex gap-2 items-start p-2.5 bg-[#f8f7f4] border border-[#1a1a1a]/25 font-mono text-xs text-[#1a1a1a]">
                      <Zap className="w-3.5 h-3.5 text-[#ff4d00] shrink-0 mt-0.5" />
                      <span>{tip}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <h4 className="font-mono text-[0.62rem] uppercase font-bold text-[#1a1a1a]/60">
                    Heavy Warm-Up Ramp
                  </h4>
                  <ul className="space-y-1 font-mono text-[0.7rem] text-[#1a1a1a]/85">
                    {(report.heavyWeightGuide.warmupRampProtocol || []).map((step, i) => (
                      <li key={i} className="flex gap-1.5">
                        <span className="text-[#ff4d00] font-bold">{i + 1}.</span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-1.5">
                  <h4 className="font-mono text-[0.62rem] uppercase font-bold text-[#1a1a1a]/60">
                    Safety &amp; Spotter Setup
                  </h4>
                  <ul className="space-y-1 font-mono text-[0.7rem] text-[#1a1a1a]/85">
                    {(report.heavyWeightGuide.safetyAndSpotterSetup || []).map((step, i) => (
                      <li key={i} className="flex gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{step}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {(report.heavyWeightGuide.weakPointAccessories || []).length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-[#1a1a1a]/15">
                  <h4 className="font-mono text-[0.62rem] uppercase font-bold text-[#1a1a1a]/60">
                    Weak-Point Accessory Exercises
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {report.heavyWeightGuide.weakPointAccessories.map((acc, i) => (
                      <span
                        key={i}
                        className="font-mono text-[0.68rem] font-bold px-2.5 py-1 bg-[#1a1a1a] text-white"
                      >
                        {acc}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="p-3 bg-[#f8f7f4] border-l-4 border-emerald-600 font-mono text-xs text-[#1a1a1a]/90 leading-relaxed">
                <span className="font-bold uppercase text-emerald-700 dark:text-emerald-400 mr-1.5">
                  Progression Rule:
                </span>
                {report.heavyWeightGuide.progressionStrategy}
              </div>
            </div>
          </div>

          {/* Interactive AI Follow-Up Coach Chat */}
          <div className="border-2 border-[#1a1a1a] bg-white p-5 sm:p-6 shadow-[4px_4px_0_#1a1a1a] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#1a1a1a] pb-3">
              <h3 className="font-oswald text-2xl uppercase font-bold text-[#1a1a1a] flex items-center gap-2">
                <MessageSquare className="w-5 h-5 text-[#ff4d00]" />
                Ask Your AI Coach About This Lift
              </h3>
              <span className="font-mono text-[0.62rem] uppercase text-[#1a1a1a]/55">
                Context-aware Q&amp;A
              </span>
            </div>

            {/* Quick Starter Prompts */}
            <div className="flex flex-wrap gap-1.5">
              {QUICK_CHAT_PROMPTS.map((q, idx) => (
                <button
                  key={idx}
                  type="button"
                  disabled={isSendingChat || missingDirectKey}
                  onClick={() => handleSendChat(q)}
                  className="px-2.5 py-1.5 bg-[#f8f7f4] hover:bg-[#ff4d00] hover:text-white text-[#1a1a1a] border border-[#1a1a1a] font-mono text-[0.65rem] cursor-pointer transition text-left"
                >
                  {q}
                </button>
              ))}
            </div>

            {/* Chat Messages */}
            {activeAnalysis.chatHistory.length > 0 && (
              <div className="space-y-3 max-h-[360px] overflow-y-auto pr-1">
                {activeAnalysis.chatHistory.map((msg, idx) => (
                  <div
                    key={idx}
                    className={`p-3.5 border-2 font-mono text-xs leading-relaxed whitespace-pre-wrap ${
                      msg.role === 'user'
                        ? 'bg-[#1a1a1a] text-white border-[#1a1a1a] ml-6 sm:ml-14'
                        : 'bg-[#f8f7f4] text-[#1a1a1a] border-[#1a1a1a] mr-6 sm:mr-14'
                    }`}
                  >
                    <div
                      className={`text-[0.58rem] uppercase font-bold mb-1 ${
                        msg.role === 'user' ? 'text-[#ff4d00]' : 'text-[#ff4d00]'
                      }`}
                    >
                      {msg.role === 'user' ? 'You' : 'FlexPulse AI Coach'}
                    </div>
                    {msg.content}
                  </div>
                ))}
              </div>
            )}

            {chatError && (
              <div className="p-2.5 bg-red-600/10 border border-red-600 font-mono text-xs text-red-700 dark:text-red-400">
                {chatError}
              </div>
            )}

            <form
              onSubmit={e => {
                e.preventDefault();
                handleSendChat();
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                maxLength={1000}
                value={chatInput}
                disabled={isSendingChat || missingDirectKey}
                onChange={e => setChatInput(sanitizeInput(e.target.value, 1000))}
                placeholder="Ask a follow-up (e.g. 'Should I use a belt or lifting shoes for this?')..."
                className="flex-1 border-2 border-[#1a1a1a] px-3 py-2.5 font-mono text-xs bg-[#f8f7f4] focus:outline-none focus:border-[#ff4d00]"
              />
              <button
                type="submit"
                disabled={!chatInput.trim() || isSendingChat || missingDirectKey}
                className="px-4 py-2.5 bg-[#ff4d00] hover:bg-[#e04400] disabled:opacity-40 text-white border-2 border-[#1a1a1a] shadow-[3px_3px_0_#1a1a1a] font-oswald uppercase text-sm font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                {isSendingChat ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span>Ask</span>
              </button>
            </form>
          </div>

          {/* Safety Disclaimer */}
          <div className="p-3 border border-[#1a1a1a]/25 bg-[#f8f7f4] font-mono text-[0.65rem] text-[#1a1a1a]/65 leading-relaxed">
            Safety Note: {report.safetyDisclaimer}
          </div>
        </div>
      )}

      {/* Matched Exercise Library Detail Modal */}
      <ExerciseDetailModal
        exercise={detailExercise}
        isOpen={detailExercise !== null}
        onClose={() => setDetailExercise(null)}
        onAdd={onAddExerciseToSession}
        readOnly={false}
      />
    </div>
  );
};
