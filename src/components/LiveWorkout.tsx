import React, { useState } from 'react';
import {
  Exercise,
  WorkoutSession,
  MuscleGroup,
  WeightUnit,
  toDisplayWeight,
  WorkoutProgram,
  WorkoutDay,
} from '../types';
import {
  Plus,
  Check,
  CalendarDays,
  Dumbbell,
  ChevronRight,
  X,
  Play,
  Trophy,
  Moon,
  Droplets,
  Utensils,
  Activity,
} from 'lucide-react';
import { clampNumber, sanitizeInput } from '../utils/security';
import { getExerciseImageUrl } from '../utils/exerciseImages';

interface LiveWorkoutProps {
  session: WorkoutSession;
  exercises: Exercise[];
  weightUnit: WeightUnit;
  workoutComplete: boolean;
  onLogSet: (exerciseId: string, weightInDisplayUnit: number, reps: number, rpe?: number) => void;
  onAddExerciseToSession: (exercise: Exercise) => void;
  onFinishWorkout: () => void;
  onGoToRoutines: () => void;
  onResetWorkout: () => void;
  activeProgram: WorkoutProgram | null;
  activeDay: WorkoutDay | null;
  activeDayIndex: number;
  onStartDay: (day: WorkoutDay, programName: string) => void;
}

const DAYS   = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function getTodayLabel() {
  const d = new Date();
  return `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

const REST_IMAGES = [
  'https://images.unsplash.com/photo-1571019614242-c5c5dee9f50b?w=700&h=400&fit=crop',
  'https://images.unsplash.com/photo-1544367567-0f2fcb009e0b?w=700&h=400&fit=crop',
  'https://images.unsplash.com/photo-1517836357463-d25dfeac3438?w=700&h=400&fit=crop',
];
const REST_QUOTES = [
  'Recovery is not the absence of training - it IS training.',
  'Your muscles grow during rest, not during the workout.',
  'Strength is built in recovery just as much as under the bar.',
  'Rest days are part of the program, not a break from it.',
];
const pickedImage = REST_IMAGES[Math.floor(Math.random() * REST_IMAGES.length)];
const pickedQuote = REST_QUOTES[Math.floor(Math.random() * REST_QUOTES.length)];

// RPE Info Tooltip
const RPE_TOOLTIP: React.FC<{ onClose: () => void; alignRight?: boolean }> = ({ onClose, alignRight = false }) => (
  <div
    className={`absolute top-full ${
      alignRight ? 'right-0' : 'left-0'
    } mt-1 z-30 w-56 max-w-[calc(100vw-32px)] bg-[#1a1a1a] text-[#f8f7f4] p-3 shadow-[4px_4px_0_#ff4d00] border border-[#ff4d00]`}
  >
    <div className="flex justify-between items-center mb-2">
      <span className="font-mono text-[0.6rem] font-black uppercase text-[#ff4d00]">RPE Scale</span>
      <button type="button" onClick={onClose} className="cursor-pointer text-[#f8f7f4]/60 hover:text-[#f8f7f4]">
        <X className="w-3 h-3" />
      </button>
    </div>
    {[
      { val: 10, label: 'Max effort - no reps left', star: false },
      { val: 9,  label: '1 rep left in the tank',    star: false },
      { val: 8,  label: '2 reps left (Sweet spot)',  star: true  },
      { val: 7,  label: '3 reps left',               star: false },
      { val: 6,  label: '4+ reps - warm-up range',   star: false },
    ].map(r => (
      <div key={r.val} className={`flex gap-2 py-1 border-b border-white/10 last:border-0 ${r.star ? 'text-[#ff4d00] font-bold' : ''}`}>
        <span className="font-mono text-xs w-4 shrink-0">{r.val}</span>
        <span className="font-mono text-[0.6rem] leading-tight">{r.label}</span>
      </div>
    ))}
  </div>
);

export const LiveWorkout: React.FC<LiveWorkoutProps> = ({
  session, exercises, weightUnit, workoutComplete,
  onLogSet, onAddExerciseToSession, onFinishWorkout, onGoToRoutines, onResetWorkout,
  activeProgram, activeDay, activeDayIndex, onStartDay,
}) => {
  const [searchQuery, setSearchQuery]   = useState('');
  const [selectedMuscle, setSelectedMuscle] = useState<string>('All');
  const [isAddDrawerOpen, setIsAddDrawerOpen] = useState(false);
  const [rpeInfoExerciseId, setRpeInfoExerciseId] = useState<string | null>(null);
  const [showCompleteToast, setShowCompleteToast] = useState(true);

  const [inputStates, setInputStates] = useState<{
    [exerciseId: string]: { weight: string; reps: string; rpe: string };
  }>({});
  const [repErrorExerciseId, setRepErrorExerciseId] = useState<string | null>(null);

  const muscleOptions: (MuscleGroup | 'All')[] = ['All', 'Chest', 'Back', 'Legs', 'Shoulders', 'Arms', 'Core'];

  const filteredExercises = exercises.filter(ex => {
    const q = searchQuery.trim().toLowerCase();
    const matchSearch = ex.name.toLowerCase().includes(q) || ex.muscleGroup.toLowerCase().includes(q);
    const matchMuscle = selectedMuscle === 'All' || ex.muscleGroup === selectedMuscle;
    return matchSearch && matchMuscle;
  });

  const handleInputChange = (exerciseId: string, field: 'weight' | 'reps' | 'rpe', rawValue: string) => {
    const cleaned =
      field === 'weight'
        ? rawValue.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1').slice(0, 7)
        : rawValue.replace(/[^0-9]/g, '').slice(0, 4);

    if (field === 'reps' && repErrorExerciseId === exerciseId) {
      setRepErrorExerciseId(null);
    }

    setInputStates(prev => ({
      ...prev,
      [exerciseId]: {
        ...(prev[exerciseId] || { weight: '', reps: '', rpe: '' }),
        [field]: cleaned,
      },
    }));
  };

  const handleLogSet = (e: React.FormEvent, exerciseId: string) => {
    e.preventDefault();
    const state = inputStates[exerciseId] || { weight: '', reps: '', rpe: '' };
    const parsedWeight = state.weight.trim() === '' ? 0 : parseFloat(state.weight);
    const parsedReps = parseInt(state.reps.trim(), 10);
    const parsedRpe = state.rpe.trim() === '' ? 8 : parseFloat(state.rpe);

    if (Number.isNaN(parsedReps) || parsedReps < 1) {
      setRepErrorExerciseId(exerciseId);
      return;
    }

    const safeWeight = clampNumber(Number.isNaN(parsedWeight) ? 0 : parsedWeight, 0, 2500);
    const safeReps = Math.round(clampNumber(parsedReps, 1, 500));
    const safeRpe = clampNumber(Number.isNaN(parsedRpe) ? 8 : parsedRpe, 1, 10);
    onLogSet(exerciseId, safeWeight, safeReps, safeRpe);

    setInputStates(prev => ({
      ...prev,
      [exerciseId]: { weight: '', reps: '', rpe: '' },
    }));
    setRepErrorExerciseId(null);
  };

  const formatDuration = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const displayWeight = (lbs: number) => toDisplayWeight(lbs, weightUnit);

  // WORKOUT COMPLETE STATE
  if (workoutComplete) {
    const recoveryItems = [
      { icon: Droplets, text: 'Drink at least 3L of water to rehydrate' },
      { icon: Utensils, text: 'Eat 1.6-2.2g of protein per kg of bodyweight' },
      { icon: Moon, text: 'Aim for 8+ hours of sleep for muscle synthesis' },
      { icon: Activity, text: 'Light stretching or walking - stay mobile' },
    ];

    return (
      <div className="max-w-3xl mx-auto space-y-6 fade-in-up">
        {showCompleteToast && (
          <div className="slide-in-right fixed bottom-6 right-6 z-50 w-80 bg-[#1a1a1a] text-[#f8f7f4] border-2 border-[#ff4d00] p-5 shadow-[4px_4px_0_#ff4d00]">
            <div className="flex justify-between items-start mb-2">
              <span className="font-mono text-[0.55rem] font-black uppercase text-[#ff4d00]">Workout Complete</span>
              <button type="button" onClick={() => setShowCompleteToast(false)} className="cursor-pointer text-[#f8f7f4]/60 hover:text-[#f8f7f4]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="font-oswald text-2xl uppercase font-semibold flex items-center gap-2">
              <Trophy className="w-5 h-5 text-[#ff4d00]" />
              Session Saved
            </p>
            <p className="font-mono text-[0.65rem] text-[#f8f7f4]/70 mt-2 leading-relaxed">
              You logged{' '}
              <strong className="text-[#ff4d00]">{session.exerciseGroups.reduce((a, g) => a + g.sets.length, 0)} sets</strong>{' '}
              and moved{' '}
              <strong className="text-[#ff4d00]">{toDisplayWeight(session.totalVolumeLbs, weightUnit).toLocaleString()} {weightUnit}</strong>.
            </p>
          </div>
        )}

        <div className="border-2 border-[#1a1a1a] bg-white shadow-[4px_4px_0_#1a1a1a] overflow-hidden">
          <img
            src={pickedImage}
            alt="Rest and recover"
            className="w-full h-56 object-cover border-b-2 border-[#1a1a1a]"
            onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
          />
          <div className="p-8 space-y-4">
            <p className="font-mono text-xs uppercase font-bold text-[#ff4d00] tracking-widest">Workout Complete</p>
            <h2 className="font-oswald text-4xl uppercase font-semibold text-[#1a1a1a] flex items-center gap-3">
              <Moon className="w-7 h-7 text-[#ff4d00]" />
              Time to Recover
            </h2>
            <p className="font-mono text-sm text-[#1a1a1a]/60 italic leading-relaxed max-w-lg">
              &quot;{pickedQuote}&quot;
            </p>

            <div className="grid grid-cols-3 gap-4 pt-4 border-t-2 border-[#1a1a1a]">
              {[
                ['Duration', formatDuration(session.durationSeconds)],
                ['Total Volume', `${toDisplayWeight(session.totalVolumeLbs, weightUnit).toLocaleString()} ${weightUnit}`],
                ['Sets Logged', String(session.exerciseGroups.reduce((a, g) => a + g.sets.length, 0))],
              ].map(([label, val]) => (
                <div key={label} className="text-center">
                  <span className="font-mono text-[0.6rem] uppercase text-[#1a1a1a]/50 font-bold block">{label}</span>
                  <span className="font-mono text-lg font-bold text-[#1a1a1a] block">{val}</span>
                </div>
              ))}
            </div>

            <div className="space-y-2 pt-2">
              <h3 className="font-mono text-xs uppercase font-bold text-[#1a1a1a]/60">Tomorrow&apos;s Recovery Checklist</h3>
              {recoveryItems.map(item => {
                const Icon = item.icon;
                return (
                  <p key={item.text} className="font-mono text-[0.65rem] text-[#1a1a1a]/70 leading-relaxed flex items-center gap-2">
                    <Icon className="w-3.5 h-3.5 text-[#ff4d00] shrink-0" />
                    <span>{item.text}</span>
                  </p>
                );
              })}
            </div>

            <button
              type="button"
              onClick={onResetWorkout}
              className="mt-2 flex items-center gap-2 bg-[#1a1a1a] text-[#f8f7f4] border-2 border-[#1a1a1a] px-6 py-3 font-oswald uppercase text-sm font-semibold hover:bg-[#ff4d00] hover:border-[#ff4d00] transition cursor-pointer"
            >
              Start New Workout
            </button>
          </div>
        </div>
      </div>
    );
  }

  // EMPTY STATE
  if (session.exerciseGroups.length === 0) {
    if (activeProgram && activeDay) {
      return (
        <div className="max-w-2xl mx-auto space-y-8">
          <div className="flex items-center gap-3">
            <CalendarDays className="w-5 h-5 text-[#ff4d00]" />
            <span className="font-mono text-sm font-bold text-[#1a1a1a]/60 uppercase tracking-widest">
              {getTodayLabel()}
            </span>
          </div>

          <div className="border-2 border-[#1a1a1a] bg-white p-8 shadow-[4px_4px_0_#1a1a1a] space-y-6">
            <div className="flex justify-between items-start border-b border-[#1a1a1a]/10 pb-4">
              <div>
                <p className="font-mono text-[0.55rem] uppercase font-bold text-[#ff4d00]">Active Program: {activeProgram.name}</p>
                <h2 className="font-oswald text-3xl uppercase font-semibold text-[#1a1a1a] mt-1">
                  Next Up: {activeDay.name}
                </h2>
              </div>
              <span className="font-mono text-[0.6rem] bg-[#1a1a1a] text-white px-2.5 py-1 uppercase font-bold">
                Day {activeDayIndex + 1}/{activeProgram.days.length}
              </span>
            </div>

            <div className="space-y-3">
              {activeDay.exercises.map((dex, index) => {
                const ex = exercises.find(e => e.id === dex.exerciseId);
                const exName = ex?.name || 'Exercise';
                return (
                  <div key={index} className="flex justify-between items-center gap-3 p-3 bg-[#f8f7f4] border border-[#1a1a1a]/10">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-12 h-12 shrink-0 border border-[#1a1a1a]/20 flex items-center justify-center overflow-hidden p-1" style={{ backgroundColor: '#ffffff' }}>
                        <img
                          src={getExerciseImageUrl(exName)}
                          alt={exName}
                          loading="lazy"
                          className="w-full h-full object-contain"
                          onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                        />
                      </div>
                      <div className="min-w-0">
                        <span className="font-mono text-[0.7rem] uppercase font-bold text-[#1a1a1a] block truncate">{exName}</span>
                        <span className="font-mono text-[0.55rem] text-[#1a1a1a]/50 uppercase block">{ex?.muscleGroup} | {ex?.equipment}</span>
                      </div>
                    </div>
                    <span className="font-mono text-xs font-bold text-[#1a1a1a]/80 bg-white border border-[#1a1a1a]/20 px-2 py-0.5 shadow-sm shrink-0">
                      {dex.sets}x{dex.reps}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <button
                type="button"
                onClick={() => onStartDay(activeDay, activeProgram.name)}
                className="flex-1 flex items-center justify-center gap-2 bg-[#ff4d00] text-white border-2 border-[#ff4d00] px-6 py-3 font-oswald uppercase text-sm font-semibold hover:bg-[#e03d00] transition cursor-pointer shadow-[4px_4px_0_#1a1a1a] active:translate-y-0.5 active:shadow-[0_0_0_#1a1a1a]"
              >
                <Play className="w-4 h-4 fill-white" />
                Start Workout Now
              </button>
              <button
                type="button"
                onClick={onGoToRoutines}
                className="flex items-center justify-center gap-2 bg-white text-[#1a1a1a] border-2 border-[#1a1a1a] px-6 py-3 font-oswald uppercase text-sm font-semibold hover:bg-[#1a1a1a]/5 transition cursor-pointer shadow-[4px_4px_0_#1a1a1a] active:translate-y-0.5 active:shadow-[0_0_0_#1a1a1a]"
              >
                Change Routine
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="max-w-2xl mx-auto space-y-8">
        <div className="flex items-center gap-3">
          <CalendarDays className="w-5 h-5 text-[#ff4d00]" />
          <span className="font-mono text-sm font-bold text-[#1a1a1a]/60 uppercase tracking-widest">
            {getTodayLabel()}
          </span>
        </div>

        <div className="border-2 border-[#1a1a1a] bg-white p-10 shadow-[4px_4px_0_#1a1a1a] text-center space-y-6">
          <div className="w-20 h-20 bg-[#f8f7f4] border-2 border-[#1a1a1a] mx-auto grid place-items-center shadow-[2px_2px_0_#1a1a1a]">
            <Dumbbell className="w-10 h-10 text-[#1a1a1a]/30" />
          </div>
          <div>
            <h2 className="font-oswald text-3xl uppercase font-semibold text-[#1a1a1a]">
              No Workout Planned
            </h2>
            <p className="font-mono text-xs text-[#1a1a1a]/60 mt-2 leading-relaxed max-w-xs mx-auto">
              Pick a program from Routines and start a training day, or add individual exercises below.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <button
              type="button"
              onClick={onGoToRoutines}
              className="flex items-center justify-center gap-2 bg-[#1a1a1a] text-[#f8f7f4] border-2 border-[#1a1a1a] px-6 py-3 font-oswald uppercase text-sm font-semibold hover:bg-[#ff4d00] hover:border-[#ff4d00] transition cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
              Browse Routines
            </button>
            <button
              type="button"
              onClick={() => setIsAddDrawerOpen(true)}
              className="flex items-center justify-center gap-2 bg-white text-[#1a1a1a] border-2 border-[#1a1a1a] px-6 py-3 font-oswald uppercase text-sm font-semibold hover:bg-[#1a1a1a]/5 transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add Exercise
            </button>
          </div>
        </div>

        {isAddDrawerOpen && (
          <div className="border-2 border-[#1a1a1a] bg-white p-5 shadow-[4px_4px_0_#1a1a1a] space-y-4">
            <div className="flex gap-2 flex-wrap">
              <input
                type="text"
                maxLength={80}
                value={searchQuery}
                onChange={e => setSearchQuery(sanitizeInput(e.target.value, 80))}
                placeholder="Search exercises..."
                className="border-2 border-[#1a1a1a] p-2 font-mono text-sm flex-1 min-w-[160px] bg-white"
              />
              <div className="flex gap-1 flex-wrap">
                {muscleOptions.map(m => (
                  <button
                    type="button"
                    key={m}
                    onClick={() => setSelectedMuscle(m)}
                    className={`font-mono text-[0.6rem] px-2 py-1 uppercase font-bold transition cursor-pointer border ${
                      selectedMuscle === m ? 'border-[#1a1a1a] bg-[#1a1a1a] text-white' : 'border-[#1a1a1a]/30 text-[#1a1a1a] hover:border-[#1a1a1a]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto">
              {filteredExercises.map(ex => (
                <div
                  key={ex.id}
                  onClick={() => { onAddExerciseToSession(ex); setIsAddDrawerOpen(false); }}
                  className="p-3 bg-[#f8f7f4] border border-[#1a1a1a] hover:bg-[#ff4d00] hover:text-white cursor-pointer transition flex items-center justify-between group"
                >
                  <div>
                    <h4 className="font-oswald uppercase text-sm font-semibold">{ex.name}</h4>
                    <span className="font-mono text-[0.6rem] opacity-70">{ex.muscleGroup} | {ex.equipment}</span>
                  </div>
                  <Plus className="w-4 h-4 opacity-60 group-hover:opacity-100" />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  // ACTIVE WORKOUT
  return (
    <div className="space-y-8 max-w-6xl mx-auto">
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-6 pb-6 border-b-2 border-[#1a1a1a]">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <CalendarDays className="w-4 h-4 text-[#ff4d00]" />
            <span className="font-mono text-xs font-bold text-[#1a1a1a]/60 uppercase tracking-widest">
              {getTodayLabel()}
            </span>
          </div>
          <h2 className="font-oswald text-3xl sm:text-4xl md:text-5xl uppercase font-semibold text-[#1a1a1a] leading-tight break-words">
            {session.title}
          </h2>
          <div className="font-mono text-xs text-[#1a1a1a]/60 mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold">
            <span>{formatDuration(session.durationSeconds)} elapsed</span>
            <span>|</span>
            <span>{toDisplayWeight(session.totalVolumeLbs, weightUnit).toLocaleString()} {weightUnit} volume</span>
            <span>|</span>
            <span>{session.exerciseGroups.reduce((a, g) => a + g.sets.length, 0)} sets logged</span>
          </div>
        </div>
        <div className="flex items-center gap-3 w-full md:w-auto shrink-0">
          <button type="button" onClick={() => setIsAddDrawerOpen(v => !v)} className="action-btn flex-1 md:flex-initial justify-center">
            <Plus className="w-4 h-4" />
            <span>Add Exercise</span>
          </button>
          <button type="button" onClick={onFinishWorkout} className="action-btn primary flex-1 md:flex-initial justify-center">
            <Check className="w-4 h-4" />
            <span>Complete</span>
          </button>
        </div>
      </div>

      {/* Filter bar */}
      <div className="border-2 border-[#1a1a1a] p-4 bg-white flex flex-col md:flex-row gap-3 md:gap-4 items-stretch md:items-center justify-between shadow-[2px_2px_0_#1a1a1a]">
        <input
          type="text"
          maxLength={80}
          value={searchQuery}
          onChange={e => setSearchQuery(sanitizeInput(e.target.value, 80))}
          placeholder="Filter exercises..."
          className="font-mono text-sm border-none focus:outline-none flex-1 w-full bg-transparent"
        />
        <div className="flex gap-1.5 flex-wrap w-full md:w-auto">
          {muscleOptions.map(m => (
            <button
              type="button"
              key={m}
              onClick={() => setSelectedMuscle(m)}
              className={`font-mono text-[0.65rem] px-2.5 py-1 uppercase font-semibold transition cursor-pointer border whitespace-nowrap ${
                selectedMuscle === m ? 'border-[#1a1a1a] bg-[#1a1a1a] text-white' : 'border-[#1a1a1a]/20 bg-transparent text-[#1a1a1a] hover:border-[#1a1a1a]'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {/* Add drawer */}
      {isAddDrawerOpen && (
        <div className="p-4 bg-white border-2 border-[#1a1a1a] shadow-[4px_4px_0_#1a1a1a] space-y-3">
          <div className="flex justify-between items-center pb-2 border-b border-[#1a1a1a]/20">
            <span className="font-mono text-xs uppercase font-bold text-[#1a1a1a]/70">
              Library ({filteredExercises.length} results)
            </span>
            <button type="button" onClick={() => setIsAddDrawerOpen(false)} className="font-mono text-xs text-[#ff4d00] font-bold hover:underline cursor-pointer">[CLOSE]</button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 max-h-60 overflow-y-auto">
            {filteredExercises.map(ex => (
              <div
                key={ex.id}
                onClick={() => { onAddExerciseToSession(ex); setIsAddDrawerOpen(false); }}
                className="p-3 bg-[#f8f7f4] border border-[#1a1a1a] hover:bg-[#ff4d00] hover:text-white cursor-pointer transition flex items-center justify-between group"
              >
                <div>
                  <h4 className="font-oswald uppercase text-sm font-semibold">{ex.name}</h4>
                  <span className="font-mono text-[0.6rem] opacity-70">{ex.muscleGroup} | {ex.equipment}</span>
                </div>
                <Plus className="w-4 h-4 opacity-70 group-hover:opacity-100" />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Exercise logging cards */}
      <div className="grid grid-cols-1 gap-8">
        {session.exerciseGroups.map(group => {
          const inputs = inputStates[group.exerciseId] || {
            weight: '',
            reps: '',
            rpe: '',
          };
          const hasRepError = repErrorExerciseId === group.exerciseId;
          const targetSets = group.targetSets;
          const done       = group.sets.length;
          const progress   = targetSets ? Math.min(done / targetSets, 1) : null;

          return (
            <div key={group.exerciseId} className="border-2 border-[#1a1a1a] bg-white p-4 sm:p-6 shadow-[4px_4px_0_#1a1a1a]">
              <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-3 pb-3 mb-4 border-b-2 border-[#1a1a1a]">
                <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                  <div className="w-14 h-14 sm:w-16 sm:h-16 shrink-0 border-2 border-[#1a1a1a] flex items-center justify-center overflow-hidden p-1" style={{ backgroundColor: '#ffffff' }}>
                    <img
                      src={getExerciseImageUrl(group.exerciseName)}
                      alt={group.exerciseName}
                      loading="lazy"
                      className="w-full h-full object-contain"
                      onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-oswald text-xl sm:text-2xl uppercase font-semibold text-[#1a1a1a] leading-tight break-words">
                      {group.exerciseName}
                    </h3>
                    <div className="flex items-center gap-2 sm:gap-3 mt-1 flex-wrap">
                      <span className="font-mono text-[0.6rem] text-[#1a1a1a]/60 uppercase">
                        {group.muscleGroup} | {group.equipment}
                      </span>
                      {group.targetSets && group.targetReps && (
                        <span className="font-mono text-[0.6rem] bg-[#ff4d00] text-white px-1.5 py-0.5 font-bold uppercase">
                          Target: {group.targetSets}x{group.targetReps}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex sm:block items-center justify-between sm:text-right border-t sm:border-t-0 border-[#1a1a1a]/10 pt-2 sm:pt-0">
                  <span className="font-mono text-[0.65rem] text-[#1a1a1a]/60 font-semibold uppercase block">
                    {group.previousMaxLbs > 0 ? `MAX: ${displayWeight(group.previousMaxLbs)} ${weightUnit}` : 'MAX: --'}
                  </span>
                  {progress !== null && (
                    <div className="sm:mt-2 w-28 sm:w-24">
                      <div className="h-1.5 bg-[#1a1a1a]/10 border border-[#1a1a1a]/20">
                        <div className="h-full bg-[#ff4d00] transition-all" style={{ width: `${progress * 100}%` }} />
                      </div>
                      <span className="font-mono text-[0.55rem] text-[#1a1a1a]/50 uppercase block text-right">{done}/{targetSets} sets</span>
                    </div>
                  )}
                </div>
              </div>

              {/* MOBILE SET LOGGER (Zero horizontal scroll) */}
              <div className="block md:hidden space-y-3">
                {group.sets.length > 0 && (
                  <div className="space-y-2">
                    {group.sets.map(setLog => (
                      <div
                        key={setLog.id}
                        className={`px-3 py-2.5 border flex items-center justify-between gap-2 ${
                          setLog.isPR
                            ? 'bg-[#fffbeb] text-[#92400e] border-[#f59e0b]'
                            : 'bg-[#f0fdf4] text-[#166534] border-[#166534]/30'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="font-mono text-xs font-bold px-1.5 py-0.5 bg-[#1a1a1a] text-white">
                            0{setLog.setNumber}
                          </span>
                          <span className="font-mono text-sm font-bold truncate">
                            {displayWeight(setLog.weightLbs)} {weightUnit} x {setLog.reps}
                          </span>
                          <span className="font-mono text-[0.6rem] uppercase opacity-75">
                            RPE {setLog.rpe || 8}
                          </span>
                        </div>
                        <span className="font-mono text-[0.62rem] font-bold uppercase inline-flex items-center gap-1 shrink-0">
                          {setLog.isPR ? (
                            <>
                              <Trophy className="w-3.5 h-3.5 text-[#ff4d00]" />
                              PR
                            </>
                          ) : (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              Done
                            </>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={e => handleLogSet(e, group.exerciseId)}
                  className="bg-[#f8f7f4] border-2 border-[#1a1a1a] p-3 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold uppercase bg-[#ff4d00] text-white px-2 py-0.5">
                        Set 0{group.sets.length + 1}
                      </span>
                      <span className="font-mono text-[0.62rem] uppercase text-[#1a1a1a]/60 font-bold">
                        Prev: {group.previousMaxLbs > 0 ? `${displayWeight(group.previousMaxLbs)} ${weightUnit}` : '--'}
                      </span>
                    </div>

                    <div className="relative">
                      <button
                        type="button"
                        onClick={() =>
                          setRpeInfoExerciseId(prev =>
                            prev === group.exerciseId ? null : group.exerciseId
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-0.5 border border-[#1a1a1a] bg-white font-mono text-[0.58rem] uppercase font-bold cursor-pointer"
                      >
                        RPE Scale
                        <span className="font-black text-[#ff4d00]">i</span>
                      </button>
                      {rpeInfoExerciseId === group.exerciseId && (
                        <RPE_TOOLTIP alignRight onClose={() => setRpeInfoExerciseId(null)} />
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="font-mono text-[0.62rem] uppercase font-bold text-[#1a1a1a] dark:text-[#f8f7f4] text-center block mb-1 tracking-wide">
                        Weight ({weightUnit})
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0"
                        aria-label={`Weight in ${weightUnit}`}
                        value={inputs.weight}
                        onChange={e => handleInputChange(group.exerciseId, 'weight', e.target.value)}
                        className="border-2 border-[#1a1a1a] px-2 py-2 w-full font-mono text-base font-bold text-center bg-white"
                      />
                    </div>
                    <div>
                      <label className="font-mono text-[0.62rem] uppercase font-bold text-[#1a1a1a] dark:text-[#f8f7f4] text-center block mb-1 tracking-wide">
                        Reps
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        placeholder="0"
                        aria-label="Repetitions"
                        value={inputs.reps}
                        onChange={e => handleInputChange(group.exerciseId, 'reps', e.target.value)}
                        className={`border-2 px-2 py-2 w-full font-mono text-base font-bold text-center bg-white ${
                          hasRepError ? 'border-[#ff4d00] ring-2 ring-[#ff4d00]/40' : 'border-[#1a1a1a]'
                        }`}
                      />
                    </div>
                    <div>
                      <label className="font-mono text-[0.62rem] uppercase font-bold text-[#1a1a1a] dark:text-[#f8f7f4] text-center block mb-1 tracking-wide">
                        RPE (1-10)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        placeholder="8"
                        aria-label="RPE intensity 1 to 10"
                        value={inputs.rpe}
                        onChange={e => handleInputChange(group.exerciseId, 'rpe', e.target.value)}
                        className="border-2 border-[#1a1a1a] px-2 py-2 w-full font-mono text-base font-bold text-center bg-white"
                      />
                    </div>
                  </div>

                  <p className="font-mono text-[0.55rem] uppercase text-center text-[#1a1a1a]/60 tracking-wider">
                    Enter Weight ({weightUnit}) x Reps x RPE to log Set 0{group.sets.length + 1}
                  </p>

                  <button
                    type="submit"
                    className="w-full py-2.5 bg-[#ff4d00] text-white border-2 border-[#1a1a1a] shadow-[3px_3px_0_#1a1a1a] active:translate-y-0.5 active:shadow-none font-oswald uppercase text-sm tracking-wider font-bold cursor-pointer hover:bg-[#e04400] transition"
                  >
                    Log Set 0{group.sets.length + 1}
                  </button>
                </form>
              </div>

              {/* DESKTOP TABLE VIEW */}
              <div className="hidden md:block">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b-2 border-[#1a1a1a]">
                      <th className="font-mono text-[0.6rem] uppercase p-3">Set</th>
                      <th className="font-mono text-[0.6rem] uppercase p-3">Previous</th>
                      <th className="font-mono text-[0.6rem] uppercase p-3">Weight ({weightUnit})</th>
                      <th className="font-mono text-[0.6rem] uppercase p-3">Reps</th>
                      <th className="font-mono text-[0.6rem] uppercase p-3 relative">
                        <span className="flex items-center gap-1">
                          RPE
                          <button
                            type="button"
                            onClick={() =>
                              setRpeInfoExerciseId(prev =>
                                prev === group.exerciseId ? null : group.exerciseId
                              )
                            }
                            className="inline-flex items-center justify-center w-4 h-4 border border-[#1a1a1a] bg-[#1a1a1a]/10 hover:bg-[#ff4d00] hover:text-white transition text-[0.5rem] font-black cursor-pointer"
                            aria-label="RPE scale guide"
                          >
                            i
                          </button>
                        </span>
                        {rpeInfoExerciseId === group.exerciseId && (
                          <RPE_TOOLTIP onClose={() => setRpeInfoExerciseId(null)} />
                        )}
                      </th>
                      <th className="font-mono text-[0.6rem] uppercase p-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.sets.map(setLog => (
                      <tr
                        key={setLog.id}
                        className={setLog.isPR
                          ? 'bg-[#fffbeb] text-[#92400e] font-bold border-b border-[#1a1a1a]/10'
                          : 'bg-[#f0fdf4] text-[#166534] border-b border-[#1a1a1a]/10'}
                      >
                        <td className="font-mono text-sm p-3 font-semibold">0{setLog.setNumber}</td>
                        <td className="font-mono text-sm p-3">{displayWeight(setLog.weightLbs)}x{setLog.reps}</td>
                        <td className="font-mono text-sm p-3 font-bold">{displayWeight(setLog.weightLbs)}</td>
                        <td className="font-mono text-sm p-3 font-bold">{setLog.reps}</td>
                        <td className="font-mono text-sm p-3">{setLog.rpe || 8}</td>
                        <td className="font-mono text-xs p-3 text-right font-bold uppercase">
                          <span className="inline-flex items-center justify-end gap-1">
                            {setLog.isPR ? (
                              <>
                                <Trophy className="w-3.5 h-3.5 text-[#ff4d00]" />
                                NEW PR
                              </>
                            ) : (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                LOGGED
                              </>
                            )}
                          </span>
                        </td>
                      </tr>
                    ))}

                    <tr>
                      <td className="font-mono text-sm p-3 font-semibold text-[#1a1a1a]">0{group.sets.length + 1}</td>
                      <td className="font-mono text-xs p-3 text-[#1a1a1a]/60">
                        {group.previousMaxLbs > 0 ? `${displayWeight(group.previousMaxLbs)} ${weightUnit}` : '--'}
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="0"
                          value={inputs.weight}
                          onChange={e => handleInputChange(group.exerciseId, 'weight', e.target.value)}
                          className="border-2 border-[#1a1a1a] p-1.5 w-20 font-mono text-sm bg-white"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          placeholder="0"
                          value={inputs.reps}
                          onChange={e => handleInputChange(group.exerciseId, 'reps', e.target.value)}
                          className={`border-2 p-1.5 w-16 font-mono text-sm bg-white ${
                            hasRepError ? 'border-[#ff4d00] ring-2 ring-[#ff4d00]/40' : 'border-[#1a1a1a]'
                          }`}
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          placeholder="8"
                          value={inputs.rpe}
                          onChange={e => handleInputChange(group.exerciseId, 'rpe', e.target.value)}
                          className="border-2 border-[#1a1a1a] p-1.5 w-16 font-mono text-sm bg-white"
                        />
                      </td>
                      <td className="p-2 text-right">
                        <form onSubmit={e => handleLogSet(e, group.exerciseId)} className="inline-block">
                          <button
                            type="submit"
                            className="bg-[#1a1a1a] text-[#f8f7f4] border-2 border-[#1a1a1a] px-4 py-1.5 font-oswald uppercase text-sm tracking-wider font-semibold cursor-pointer hover:bg-[#ff4d00] transition"
                          >
                            Log Set
                          </button>
                        </form>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
