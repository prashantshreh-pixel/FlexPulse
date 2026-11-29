import React, { useState } from 'react';
import { Server, WifiOff, Globe, X, Check } from 'lucide-react';
import {
  ConnectionMode,
  ServerConfig,
  getServerConfig,
  normalizeServerUrl,
  saveServerConfig,
} from '../utils/api';
import { sanitizeInput } from '../utils/security';

interface ServerConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: (config: ServerConfig) => void;
}

export const ServerConfigModal: React.FC<ServerConfigModalProps> = ({
  isOpen,
  onClose,
  onSaved,
}) => {
  const initial = getServerConfig();
  const [mode, setMode] = useState<ConnectionMode>(initial.mode);
  const [serverUrl, setServerUrl] = useState<string>(initial.serverUrl);
  const [error, setError] = useState<string>('');

  if (!isOpen) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const trimmed = serverUrl.trim();
    if (mode === 'remote' && !trimmed) {
      setError('Enter your Django backend URL (for example https://flexpulse.app).');
      return;
    }
    if (trimmed && !normalizeServerUrl(trimmed)) {
      setError('Enter a valid http:// or https:// server URL.');
      return;
    }

    const saved = saveServerConfig({ mode, serverUrl: trimmed });
    onSaved?.(saved);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
      <div className="w-full max-w-md bg-[#f8f7f4] dark:bg-[#151518] border-4 border-[#1a1a1a] dark:border-zinc-700 shadow-[8px_8px_0_#1a1a1a] dark:shadow-[8px_8px_0_#000] p-6 text-[#1a1a1a] dark:text-white">
        <div className="flex items-center justify-between border-b-2 border-[#1a1a1a] dark:border-zinc-700 pb-3 mb-4">
          <div className="flex items-center gap-2">
            <Server className="w-5 h-5 text-[#ff4d00]" />
            <h3 className="font-oswald text-xl uppercase font-bold">Data &amp; Server Sync</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sync settings"
            className="p-1 text-[#1a1a1a]/60 dark:text-white/60 hover:text-[#ff4d00] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div className="space-y-2">
            <label className="font-mono text-[0.65rem] uppercase font-bold text-[#1a1a1a]/60 dark:text-white/60 block">
              Storage Mode
            </label>

            {[
              {
                id: 'auto' as ConnectionMode,
                title: 'Hybrid (Auto)',
                desc: 'Uses Django server when configured and reachable; falls back to on-device storage offline.',
                icon: Globe,
              },
              {
                id: 'offline' as ConnectionMode,
                title: 'On-Device Offline Only',
                desc: 'Stores accounts, workouts, PRs, and all 49 exercises locally on your phone.',
                icon: WifiOff,
              },
              {
                id: 'remote' as ConnectionMode,
                title: 'Live Django Server Only',
                desc: 'Requires a live FlexPulse backend URL for authentication and sync.',
                icon: Server,
              },
            ].map(option => {
              const Icon = option.icon;
              const selected = mode === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setMode(option.id)}
                  className={`w-full text-left p-3 border-2 transition cursor-pointer flex items-start gap-3 ${
                    selected
                      ? 'border-[#ff4d00] bg-white dark:bg-[#202024] shadow-[3px_3px_0_#1a1a1a]'
                      : 'border-[#1a1a1a]/40 dark:border-zinc-700 bg-white/70 dark:bg-[#111113]'
                  }`}
                >
                  <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${selected ? 'text-[#ff4d00]' : 'opacity-50'}`} />
                  <div className="flex-1">
                    <p className="font-oswald text-sm uppercase font-bold">{option.title}</p>
                    <p className="font-mono text-[0.6rem] text-[#1a1a1a]/65 dark:text-white/65 leading-relaxed mt-0.5">
                      {option.desc}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {mode !== 'offline' && (
            <div>
              <label className="font-mono text-[0.65rem] uppercase font-bold text-[#1a1a1a]/60 dark:text-white/60 block mb-1">
                Django Backend URL {mode === 'auto' ? '(Optional)' : '(Required)'}
              </label>
              <input
                type="url"
                maxLength={200}
                value={serverUrl}
                onChange={e => setServerUrl(sanitizeInput(e.target.value, 200))}
                placeholder="https://flexpulse.app or http://10.0.2.2:8000"
                className="w-full bg-white dark:bg-[#202024] border-2 border-[#1a1a1a] dark:border-zinc-700 px-3 py-2.5 font-mono text-xs focus:outline-none focus:border-[#ff4d00]"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {[
                  { label: 'flexpulse.app', url: 'https://flexpulse.app' },
                  { label: 'Render Cloud', url: 'https://flexpulse-gu9q.onrender.com' },
                  { label: 'Emulator Dev', url: 'http://10.0.2.2:8000' },
                ].map(preset => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setServerUrl(preset.url)}
                    className="px-2 py-1 border border-[#1a1a1a]/40 dark:border-zinc-700 bg-white dark:bg-[#111113] hover:border-[#ff4d00] font-mono text-[0.55rem] uppercase font-bold cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <p className="font-mono text-[0.58rem] text-[#1a1a1a]/55 dark:text-white/55 mt-1">
                Leave blank on Android to run standalone offline, or tap a preset above.
              </p>
            </div>
          )}

          {error && (
            <div className="font-mono text-xs bg-red-100 text-red-700 border-2 border-red-600 p-2.5 font-bold">
              {error}
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 border-2 border-[#1a1a1a] dark:border-zinc-700 font-oswald uppercase text-sm font-bold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 py-2.5 bg-[#ff4d00] text-white border-2 border-[#1a1a1a] font-oswald uppercase text-sm font-bold shadow-[3px_3px_0_#1a1a1a] flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              Save Mode
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
