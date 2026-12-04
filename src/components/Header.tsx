import React, { useState, useEffect, useRef } from 'react';
import { Play, Pause, RotateCcw, Timer, Sun, Moon, ChevronDown, X, Check } from 'lucide-react';
import { WeightUnit } from '../types';
import { clampNumber } from '../utils/security';

interface HeaderProps {
  restTimerDuration: number;
  onChangeRestTimerDuration: (seconds: number) => void;
  timerAutoStartKey: number;
  activeSessionTitle: string;
  weightUnit: WeightUnit;
  onToggleUnit: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

const TIMER_PRESETS = [
  { label: '1:00', seconds: 60 },
  { label: '1:30', seconds: 90 },
  { label: '2:00', seconds: 120 },
  { label: '3:00', seconds: 180 },
  { label: '5:00', seconds: 300 },
];

export const Header: React.FC<HeaderProps> = ({
  restTimerDuration,
  onChangeRestTimerDuration,
  timerAutoStartKey,
  activeSessionTitle,
  weightUnit,
  onToggleUnit,
  darkMode,
  onToggleDarkMode,
}) => {
  const [secondsLeft, setSecondsLeft] = useState<number>(restTimerDuration);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [isPickerOpen, setIsPickerOpen] = useState<boolean>(false);
  const [customMin, setCustomMin] = useState<string>(String(Math.floor(restTimerDuration / 60)));
  const [customSec, setCustomSec] = useState<string>(
    String(restTimerDuration % 60).padStart(2, '0')
  );
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pickerWrapRef = useRef<HTMLDivElement | null>(null);

  // Sync displayed time when restTimerDuration changes and timer is idle
  useEffect(() => {
    if (!isRunning) {
      setSecondsLeft(restTimerDuration);
    }
    setCustomMin(String(Math.floor(restTimerDuration / 60)));
    setCustomSec(String(restTimerDuration % 60).padStart(2, '0'));
  }, [restTimerDuration, isRunning]);

  // Auto-start timer when a set is logged
  useEffect(() => {
    if (timerAutoStartKey === 0) return;
    setSecondsLeft(restTimerDuration);
    setIsRunning(true);
  }, [timerAutoStartKey, restTimerDuration]);

  useEffect(() => {
    if (isRunning) {
      intervalRef.current = setInterval(() => {
        setSecondsLeft(prev => {
          if (prev <= 1) {
            setIsRunning(false);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    } else if (intervalRef.current) {
      clearInterval(intervalRef.current);
    }
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [isRunning]);

  // Close custom timer popover when clicking outside
  useEffect(() => {
    if (!isPickerOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (pickerWrapRef.current && !pickerWrapRef.current.contains(event.target as Node)) {
        setIsPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isPickerOpen]);

  const applyDuration = (nextSeconds: number) => {
    const safeSeconds = Math.round(clampNumber(nextSeconds, 10, 3600));
    onChangeRestTimerDuration(safeSeconds);
    setIsRunning(false);
    setSecondsLeft(safeSeconds);
    setCustomMin(String(Math.floor(safeSeconds / 60)));
    setCustomSec(String(safeSeconds % 60).padStart(2, '0'));
    setIsPickerOpen(false);
  };

  const handleApplyCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const mins = parseInt(customMin.trim() || '0', 10) || 0;
    const secs = parseInt(customSec.trim() || '0', 10) || 0;
    const total = mins * 60 + secs;
    applyDuration(total >= 5 ? total : 120);
  };

  const formatTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
  const progress = restTimerDuration > 0 ? Math.min(Math.max(secondsLeft / restTimerDuration, 0), 1) : 0;

  return (
    <header className="shrink-0 border-b-2 border-[#1a1a1a] bg-[#f8f7f4] px-3 sm:px-6 py-2.5 sm:py-3 flex items-center justify-between gap-2 sm:gap-6">
      {/* Session title */}
      <div className="hidden md:block min-w-0">
        <p className="font-mono text-[0.6rem] uppercase text-[#1a1a1a]/60 font-bold tracking-widest">Active Session</p>
        <p className="font-oswald text-sm uppercase font-semibold text-[#1a1a1a] truncate">{activeSessionTitle}</p>
      </div>

      <div className="flex items-center justify-between sm:justify-end gap-2 sm:gap-4 w-full md:w-auto ml-auto">
        {/* DARK MODE TOGGLE */}
        <button
          type="button"
          onClick={onToggleDarkMode}
          className="p-1.5 border-2 border-[#1a1a1a] bg-white text-[#1a1a1a] shadow-[2px_2px_0_#1a1a1a] hover:bg-[#1a1a1a]/5 active:translate-y-0.5 active:shadow-[0_0_0_#1a1a1a] transition cursor-pointer shrink-0"
          title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
        >
          {darkMode ? <Sun className="w-4 h-4 text-[#ff4d00]" /> : <Moon className="w-4 h-4" />}
        </button>

        {/* KG / LBS TOGGLE */}
        <div className="flex border-2 border-[#1a1a1a] overflow-hidden shrink-0">
          <button
            type="button"
            onClick={onToggleUnit}
            className={`px-2.5 sm:px-3 py-1.5 font-mono text-xs font-bold uppercase transition cursor-pointer ${
              weightUnit === 'lbs' ? 'bg-[#1a1a1a] text-[#f8f7f4]' : 'bg-transparent text-[#1a1a1a]/50 hover:text-[#1a1a1a]'
            }`}
          >
            LBS
          </button>
          <button
            type="button"
            onClick={onToggleUnit}
            className={`px-2.5 sm:px-3 py-1.5 font-mono text-xs font-bold uppercase transition cursor-pointer border-l-2 border-[#1a1a1a] ${
              weightUnit === 'kg' ? 'bg-[#1a1a1a] text-[#f8f7f4]' : 'bg-transparent text-[#1a1a1a]/50 hover:text-[#1a1a1a]'
            }`}
          >
            KG
          </button>
        </div>

        {/* REST TIMER + CUSTOM TIMER PICKER */}
        <div ref={pickerWrapRef} className="relative shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 border-2 border-[#1a1a1a] bg-white px-2.5 sm:px-4 py-1.5 sm:py-2 shadow-[2px_2px_0_#1a1a1a]">
            <Timer className="w-4 h-4 text-[#ff4d00] shrink-0" />
            <button
              type="button"
              onClick={() => setIsPickerOpen(open => !open)}
              title="Set custom rest timer"
              className="text-left min-w-[3.6rem] sm:min-w-[4.2rem] cursor-pointer group"
            >
              <span className="font-mono text-[0.5rem] sm:text-[0.55rem] uppercase text-[#1a1a1a]/60 group-hover:text-[#ff4d00] font-bold leading-none flex items-center gap-0.5">
                Rest Timer
                <ChevronDown className="w-2.5 h-2.5 shrink-0" />
              </span>
              <span
                className={`font-mono text-base sm:text-lg font-bold leading-tight block ${
                  secondsLeft <= 10 && isRunning ? 'text-[#ff4d00]' : 'text-[#1a1a1a]'
                }`}
              >
                {formatTime(secondsLeft)}
              </span>
            </button>

            {/* Progress ring */}
            <div className="relative w-7 h-7 sm:w-8 sm:h-8 shrink-0">
              <svg viewBox="0 0 36 36" className="w-full h-full -rotate-90">
                <circle cx="18" cy="18" r="14" fill="none" stroke={darkMode ? '#333333' : '#e5e5e5'} strokeWidth="3" />
                <circle
                  cx="18"
                  cy="18"
                  r="14"
                  fill="none"
                  stroke={secondsLeft <= 10 && isRunning ? '#ff4d00' : darkMode ? '#f8f7f4' : '#1a1a1a'}
                  strokeWidth="3"
                  strokeDasharray={`${2 * Math.PI * 14}`}
                  strokeDashoffset={`${2 * Math.PI * 14 * (1 - progress)}`}
                  strokeLinecap="round"
                  style={{ transition: 'stroke-dashoffset 1s linear' }}
                />
              </svg>
            </div>

            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => {
                  if (secondsLeft === 0) {
                    setSecondsLeft(restTimerDuration);
                    setIsRunning(true);
                  } else {
                    setIsRunning(r => !r);
                  }
                }}
                aria-label={isRunning ? 'Pause rest timer' : 'Start rest timer'}
                className="p-1.5 border border-[#1a1a1a] hover:bg-[#1a1a1a]/5 transition cursor-pointer"
              >
                {isRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSecondsLeft(restTimerDuration);
                  setIsRunning(false);
                }}
                aria-label="Reset rest timer"
                className="p-1.5 border border-[#1a1a1a] hover:bg-[#1a1a1a]/5 transition cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {isPickerOpen && (
            <div className="absolute right-0 top-full mt-2 z-50 w-72 max-w-[calc(100vw-24px)] bg-white border-2 border-[#1a1a1a] shadow-[6px_6px_0_#1a1a1a] p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-[#1a1a1a]/15 pb-2">
                <span className="font-mono text-[0.62rem] uppercase font-bold text-[#ff4d00]">
                  Custom Rest Timer
                </span>
                <button
                  type="button"
                  onClick={() => setIsPickerOpen(false)}
                  className="text-[#1a1a1a]/60 hover:text-[#1a1a1a] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div>
                <p className="font-mono text-[0.55rem] uppercase font-bold text-[#1a1a1a]/60 mb-1.5">
                  Quick Presets
                </p>
                <div className="grid grid-cols-5 gap-1.5">
                  {TIMER_PRESETS.map(preset => {
                    const active = restTimerDuration === preset.seconds;
                    return (
                      <button
                        key={preset.seconds}
                        type="button"
                        onClick={() => applyDuration(preset.seconds)}
                        className={`py-1.5 font-mono text-[0.65rem] font-bold border transition cursor-pointer ${
                          active
                            ? 'bg-[#ff4d00] text-white border-[#1a1a1a]'
                            : 'bg-[#f8f7f4] text-[#1a1a1a] border-[#1a1a1a]/40 hover:border-[#1a1a1a]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <form onSubmit={handleApplyCustom} className="space-y-2.5 pt-1 border-t border-[#1a1a1a]/15">
                <p className="font-mono text-[0.55rem] uppercase font-bold text-[#1a1a1a]/60">
                  Custom Time (Min : Sec)
                </p>
                <div className="flex items-center gap-2">
                  <div className="flex-1">
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="2"
                      value={customMin}
                      onChange={e => setCustomMin(e.target.value.replace(/[^0-9]/g, '').slice(0, 2))}
                      className="w-full border-2 border-[#1a1a1a] px-2 py-1.5 font-mono text-sm font-bold text-center bg-[#f8f7f4]"
                    />
                    <span className="block text-center font-mono text-[0.5rem] uppercase text-[#1a1a1a]/50 mt-0.5">
                      Min
                    </span>
                  </div>
                  <span className="font-mono text-base font-bold pb-3">:</span>
                  <div className="flex-1">
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="00"
                      value={customSec}
                      onChange={e => setCustomSec(e.target.value.replace(/[^0-9]/g, '').slice(0, 2))}
                      className="w-full border-2 border-[#1a1a1a] px-2 py-1.5 font-mono text-sm font-bold text-center bg-[#f8f7f4]"
                    />
                    <span className="block text-center font-mono text-[0.5rem] uppercase text-[#1a1a1a]/50 mt-0.5">
                      Sec
                    </span>
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => applyDuration(120)}
                    className="px-2.5 py-2 border-2 border-[#1a1a1a] font-mono text-[0.6rem] uppercase font-bold cursor-pointer hover:bg-[#1a1a1a]/5"
                  >
                    2:00 Default
                  </button>
                  <button
                    type="submit"
                    className="flex-1 py-2 bg-[#1a1a1a] text-[#f8f7f4] border-2 border-[#1a1a1a] hover:bg-[#ff4d00] font-oswald uppercase text-xs font-bold tracking-wider flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Set Timer
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
