export type MuscleGroup = 'Chest' | 'Back' | 'Legs' | 'Shoulders' | 'Arms' | 'Core';
export type EquipmentType = 'Barbell' | 'Dumbbell' | 'Cable' | 'Machine' | 'Bodyweight';
export type ProgramSplit = 'PPL' | 'Arnold Split' | 'Bro Split' | 'Stronglifts 5x5' | 'Upper/Lower' | 'Full Body' | 'Custom';
export type DifficultyLevel = 'Beginner' | 'Intermediate' | 'Advanced';
export type FitnessGoal = 'Hypertrophy' | 'Strength' | 'Power' | 'General Fitness';

export interface Exercise {
  id: string;
  name: string;
  muscleGroup: MuscleGroup;
  equipment: EquipmentType;
  category: 'Compound' | 'Isolation';
  instructions: string;
  isCustom?: boolean;
}

export interface SetLogItem {
  id: string;
  setNumber: number;
  weightLbs: number;
  reps: number;
  rpe?: number;
  isPR?: boolean;
  loggedAt: string;
}

export interface ExerciseSetGroup {
  exerciseId: string;
  exerciseName: string;
  muscleGroup: MuscleGroup;
  equipment: EquipmentType;
  previousMaxLbs: number;
  targetSets?: number;
  targetReps?: string;
  sets: SetLogItem[];
}

export interface WorkoutSession {
  id: string;
  title: string;
  startedAt: string;
  completedAt?: string;
  durationSeconds: number;
  totalVolumeLbs: number;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'DISCARDED';
  exerciseGroups: ExerciseSetGroup[];
  notes?: string;
}

export interface CompletedWorkout {
  id: string;
  title: string;
  startedAt: string;
  completedAt?: string;
  durationSeconds: number;
  totalVolumeLbs: number;
  status: string;
  setsCount: number;
}

// Legacy single-day template (kept for compatibility)
export interface RoutineTemplate {
  id: string;
  name: string;
  description: string;
  isTemplate: boolean;
  exercises: {
    exerciseId: string;
    targetSets: number;
    targetReps: number;
  }[];
}

// Full-program system
export interface ProgramExercise {
  exerciseId: string;
  sets: number;
  reps: string;
  restSeconds: number;
  notes?: string;
}

export interface WorkoutDay {
  id: string;
  label?: string;
  name: string; // e.g. "Push Day - Chest & Shoulders"
  musclesFocus?: MuscleGroup[];
  exercises: ProgramExercise[];
}

export interface WorkoutProgram {
  id: string;
  name: string;
  shortName?: string;
  split?: ProgramSplit;
  description: string;
  frequency?: string;
  difficulty?: DifficultyLevel;
  goal?: FitnessGoal;
  isCustom?: boolean;
  days: WorkoutDay[];
}

export interface PersonalRecord {
  id: string;
  exerciseName: string;
  muscleGroup: MuscleGroup;
  weightLbs: number;
  reps: number;
  estimated1RM: number;
  achievedAt: string;
}

export type ViewTab = 'dashboard' | 'live_workout' | 'exercises' | 'routines' | 'ai_coach' | 'music' | 'profile' | 'terms' | 'privacy';
export type WeightUnit = 'lbs' | 'kg';

export type FormVerdict = 'CORRECT' | 'NEEDS_ADJUSTMENT' | 'HIGH_RISK';
export type IssueSeverity = 'LOW' | 'MEDIUM' | 'HIGH';

export interface FormTimestampIssue {
  timestamp: string;
  timestampSeconds: number;
  severity: IssueSeverity;
  bodyPart: string;
  issue: string;
  correction: string;
}

export interface PositioningBreakdown {
  stanceAndBase: string;
  spineAndCore: string;
  jointAlignment: string;
  barOrWeightPath: string;
  rangeOfMotion: string;
  tempoAndControl: string;
}

export interface BetterWayToLift {
  setupSteps: string[];
  executionCues: string[];
  breathingPattern: string;
  idealTempo: string;
  keyFixFirst: string;
}

export interface HeavyWeightGuide {
  bracingTechnique: string;
  leverageAndEfficiencyTips: string[];
  warmupRampProtocol: string[];
  safetyAndSpotterSetup: string[];
  weakPointAccessories: string[];
  progressionStrategy: string;
}

export interface VideoFormReport {
  isGymWorkoutVideo: boolean;
  exerciseName: string;
  matchedLibraryExercise: string | null;
  equipmentDetected: string;
  primaryMuscleGroup: MuscleGroup | 'Full Body' | 'Other';
  primaryMuscles: string[];
  secondaryMuscles: string[];
  estimatedReps: number;
  cameraAngleFeedback: string;
  isFormCorrect: boolean;
  verdict: FormVerdict;
  formScore: number;
  overallSummary: string;
  whatYouDidWell: string[];
  positioningBreakdown: PositioningBreakdown;
  timestampedIssues: FormTimestampIssue[];
  betterWayToLift: BetterWayToLift;
  heavyWeightGuide: HeavyWeightGuide;
  safetyDisclaimer: string;
}

export interface CoachChatMessage {
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface FormAnalysisRecord {
  id: number;
  videoFilename: string;
  userNotes: string;
  weightUsed: string;
  exerciseName: string;
  primaryMuscleGroup: string;
  verdict: FormVerdict;
  formScore: number;
  report: VideoFormReport;
  chatHistory: CoachChatMessage[];
  canChat: boolean;
  createdAt: string;
}

export interface MusicTrack {
  id: string;
  sourceId?: string;
  title: string;
  artist: string;
  genre?: string;
  duration: number;
  artworkUrl?: string;
  streamUrl: string;
  fallbackStreamUrl?: string;
  source: 'audius' | 'local';
  isDownloaded?: boolean;
}

// Weight conversion helpers
export const toDisplayWeight = (lbs: number, unit: WeightUnit): number =>
  unit === 'kg' ? Math.round((lbs / 2.205) * 4) / 4 : lbs;

export const toStorageLbs = (value: number, unit: WeightUnit): number =>
  unit === 'kg' ? Math.round(value * 2.205 * 2) / 2 : value;

export const unitLabel = (unit: WeightUnit): string => unit;
