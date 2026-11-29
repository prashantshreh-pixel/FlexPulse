import React, { useState } from 'react';
import { Exercise, MuscleGroup, WeightUnit } from '../types';
import { ExerciseDetailModal } from './ExerciseDetailModal';
import { Info, Dumbbell } from 'lucide-react';
import { sanitizeInput } from '../utils/security';
import { getExerciseImageUrl } from '../utils/exerciseImages';

interface ExerciseLibraryProps {
  exercises: Exercise[];
  weightUnit?: WeightUnit;
  onAddExercise: (exercise: Exercise) => void;
}

const MUSCLE_COLORS: Record<MuscleGroup, string> = {
  Chest:     '#ef4444',
  Back:      '#3b82f6',
  Legs:      '#10b981',
  Shoulders: '#f59e0b',
  Arms:      '#f97316',
  Core:      '#0d9488',
};

const ExerciseCardThumbnail: React.FC<{ exerciseName: string; accentColor: string }> = ({
  exerciseName,
  accentColor,
}) => {
  const [failed, setFailed] = useState(false);
  const imageUrl = getExerciseImageUrl(exerciseName);

  return (
    <div
      className="w-full h-36 border-b-2 border-[#1a1a1a] flex items-center justify-center overflow-hidden p-2"
      style={{ backgroundColor: '#ffffff' }}
    >
      {!failed ? (
        <img
          src={imageUrl}
          alt={exerciseName}
          loading="lazy"
          decoding="async"
          className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-200"
          onError={() => setFailed(true)}
        />
      ) : (
        <Dumbbell className="w-10 h-10 opacity-30" style={{ color: accentColor }} />
      )}
    </div>
  );
};

export const ExerciseLibrary: React.FC<ExerciseLibraryProps> = ({ exercises, onAddExercise }) => {
  const [searchQuery, setSearchQuery]   = useState('');
  const [selectedMuscle, setSelectedMuscle] = useState<string>('All');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [detailExercise, setDetailExercise]   = useState<Exercise | null>(null);

  const muscleOptions: (MuscleGroup | 'All')[] = ['All', 'Chest', 'Back', 'Legs', 'Shoulders', 'Arms', 'Core'];
  const categoryOptions = ['All', 'Compound', 'Isolation'];

  const filtered = exercises.filter(ex => {
    const q = searchQuery.trim().toLowerCase();
    const matchSearch = ex.name.toLowerCase().includes(q) || ex.muscleGroup.toLowerCase().includes(q) || ex.equipment.toLowerCase().includes(q);
    const matchMuscle   = selectedMuscle === 'All'   || ex.muscleGroup === selectedMuscle;
    const matchCategory = selectedCategory === 'All' || ex.category   === selectedCategory;
    return matchSearch && matchMuscle && matchCategory;
  });

  const grouped = filtered.reduce((acc, ex) => {
    (acc[ex.muscleGroup] ??= []).push(ex);
    return acc;
  }, {} as Record<string, Exercise[]>);

  return (
    <div className="space-y-8 max-w-6xl mx-auto">
      {/* Header */}
      <div className="border-2 border-[#1a1a1a] bg-white p-6 shadow-[4px_4px_0_#1a1a1a] flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <p className="font-mono text-xs uppercase font-bold text-[#ff4d00]">Exercise Database</p>
          <h2 className="font-oswald text-4xl font-semibold uppercase text-[#1a1a1a] mt-1">Exercise Library</h2>
          <p className="font-mono text-xs text-[#1a1a1a]/60 mt-1">
            {exercises.length} exercises - click any card to see full details &amp; proper form before adding
          </p>
        </div>
        <div className="font-mono text-[0.6rem] text-[#1a1a1a]/50 uppercase font-bold text-right">
          {filtered.length} showing
        </div>
      </div>

      {/* Filters */}
      <div className="border-2 border-[#1a1a1a] p-4 bg-white shadow-[2px_2px_0_#1a1a1a] flex flex-col gap-3">
        <input
          type="text"
          maxLength={80}
          value={searchQuery}
          onChange={e => setSearchQuery(sanitizeInput(e.target.value, 80))}
          placeholder="Search by name, muscle group, or equipment..."
          className="border-2 border-[#1a1a1a] p-2.5 font-mono text-sm w-full bg-white"
        />
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex gap-1.5 flex-wrap">
            <span className="font-mono text-[0.6rem] uppercase font-bold text-[#1a1a1a]/50 self-center pr-1">Muscle:</span>
            {muscleOptions.map(m => (
              <button
                type="button"
                key={m}
                onClick={() => setSelectedMuscle(m)}
                className={`font-mono text-[0.65rem] px-2.5 py-1 uppercase font-semibold transition cursor-pointer border whitespace-nowrap ${
                  selectedMuscle === m ? 'bg-[#1a1a1a] text-white border-[#1a1a1a]' : 'border-[#1a1a1a] text-[#1a1a1a]/70 hover:text-[#1a1a1a]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
          <div className="flex gap-1.5">
            <span className="font-mono text-[0.6rem] uppercase font-bold text-[#1a1a1a]/50 self-center pr-1">Type:</span>
            {categoryOptions.map(c => (
              <button
                type="button"
                key={c}
                onClick={() => setSelectedCategory(c)}
                className={`font-mono text-[0.65rem] px-2.5 py-1 uppercase font-semibold transition cursor-pointer border whitespace-nowrap ${
                  selectedCategory === c ? 'bg-[#1a1a1a] text-white border-[#1a1a1a]' : 'border-[#1a1a1a] text-[#1a1a1a]/70 hover:text-[#1a1a1a]'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Exercise grid grouped by muscle */}
      {Object.entries(grouped).map(([muscleGroup, exListRaw]) => {
        const exList = exListRaw as Exercise[];
        const color = MUSCLE_COLORS[muscleGroup as MuscleGroup] || '#1a1a1a';
        return (
          <div key={muscleGroup} className="space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-3 h-3 border-2 border-[#1a1a1a]" style={{ backgroundColor: color }} />
              <h3 className="font-oswald text-xl uppercase font-semibold text-[#1a1a1a]">{muscleGroup}</h3>
              <span className="font-mono text-[0.6rem] text-[#1a1a1a]/50 uppercase">({exList.length})</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
              {exList.map(ex => (
                <div
                  key={ex.id}
                  className="group border-2 border-[#1a1a1a] bg-white hover:shadow-[4px_4px_0_#1a1a1a] transition-all cursor-pointer flex flex-col"
                  onClick={() => setDetailExercise(ex)}
                >
                  <div className="h-1 shrink-0" style={{ backgroundColor: color }} />

                  <ExerciseCardThumbnail exerciseName={ex.name} accentColor={color} />

                  <div className="p-4 space-y-3 flex-1 flex flex-col">
                    <div>
                      <h4 className="font-oswald uppercase text-base font-semibold text-[#1a1a1a] group-hover:text-[#ff4d00] transition leading-tight">
                        {ex.name}
                      </h4>
                      <div className="flex items-center gap-2 mt-1 flex-wrap">
                        <span className="font-mono text-[0.55rem] uppercase font-bold text-[#1a1a1a]/50">{ex.equipment}</span>
                        <span className="font-mono text-[0.55rem] text-[#1a1a1a]/30">|</span>
                        <span
                          className="font-mono text-[0.55rem] uppercase font-bold"
                          style={{ color: ex.category === 'Compound' ? '#ff4d00' : '#6b7280' }}
                        >
                          {ex.category}
                        </span>
                      </div>
                    </div>

                    <p className="font-mono text-[0.6rem] text-[#1a1a1a]/60 leading-relaxed line-clamp-2 flex-1">
                      {ex.instructions}
                    </p>

                    <div className="pt-1 border-t border-[#1a1a1a]/10 flex justify-center">
                      <button
                        type="button"
                        onClick={e => { e.stopPropagation(); setDetailExercise(ex); }}
                        className="w-full flex items-center justify-center gap-1.5 font-mono text-[0.6rem] uppercase font-bold bg-[#1a1a1a] text-[#f8f7f4] py-1.5 hover:bg-[#ff4d00] transition cursor-pointer"
                      >
                        <Info className="w-3.5 h-3.5" /> View Details
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}

      {filtered.length === 0 && (
        <div className="text-center py-16 font-mono text-xs text-[#1a1a1a]/40 uppercase">
          No exercises match your filters.
        </div>
      )}

      <ExerciseDetailModal
        exercise={detailExercise}
        isOpen={detailExercise !== null}
        onClose={() => setDetailExercise(null)}
        onAdd={onAddExercise}
        readOnly={true}
      />
    </div>
  );
};
