import React, { useEffect, useState } from 'react';
import {
  Music,
  Search,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Heart,
  Download,
  Check,
  Trash2,
  Disc3,
  Repeat,
  Upload,
  Loader2,
  WifiOff,
} from 'lucide-react';
import { MusicTrack } from '../types';
import {
  fetchTrendingMusic,
  searchOnlineMusic,
} from '../utils/musicService';
import { sanitizeInput } from '../utils/security';

interface MusicPlayerProps {
  currentTrack: MusicTrack | null;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  loopTrack: boolean;
  favorites: MusicTrack[];
  downloads: MusicTrack[];
  localTracks: MusicTrack[];
  downloadingIds: Record<string, boolean>;
  onPlayTrackFromList: (track: MusicTrack, list: MusicTrack[]) => void;
  onTogglePlay: () => void;
  onNextTrack: () => void;
  onPrevTrack: () => void;
  onSeek: (seconds: number) => void;
  onToggleLoop: () => void;
  onToggleFavorite: (track: MusicTrack) => void;
  onDownloadTrack: (track: MusicTrack) => void;
  onDeleteDownload: (trackId: string) => void;
  onAddLocalFiles: (files: FileList) => void;
}

const GENRE_PILLS = [
  { label: 'Trending', genre: 'All', query: '' },
  { label: 'Phonk', genre: 'All', query: 'phonk workout' },
  { label: 'Hip-Hop', genre: 'Hip-Hop/Rap', query: '' },
  { label: 'Electronic', genre: 'Electronic', query: '' },
  { label: 'Gym Bass', genre: 'All', query: 'gym workout bass' },
  { label: 'Rock', genre: 'Rock', query: '' },
  { label: 'Lo-Fi', genre: 'All', query: 'lofi focus' },
];

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export const MusicPlayer: React.FC<MusicPlayerProps> = ({
  currentTrack,
  isPlaying,
  isBuffering,
  currentTime,
  duration,
  loopTrack,
  favorites,
  downloads,
  localTracks,
  downloadingIds,
  onPlayTrackFromList,
  onTogglePlay,
  onNextTrack,
  onPrevTrack,
  onSeek,
  onToggleLoop,
  onToggleFavorite,
  onDownloadTrack,
  onDeleteDownload,
  onAddLocalFiles,
}) => {
  const [musicTab, setMusicTab] = useState<'discover' | 'favorites' | 'downloads' | 'local'>('discover');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activePill, setActivePill] = useState<string>('Trending');
  const [discoverTracks, setDiscoverTracks] = useState<MusicTrack[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorText, setErrorText] = useState<string>('');

  const favoriteSet = new Set(favorites.map(t => t.id));
  const downloadSet = new Set(downloads.map(t => t.id));

  const loadDiscover = async (query: string, genre?: string) => {
    setIsLoading(true);
    setErrorText('');
    try {
      const results = query.trim()
        ? await searchOnlineMusic(query, 24)
        : await fetchTrendingMusic(genre, 20);
      setDiscoverTracks(results);
      if (results.length === 0) {
        setErrorText('No tracks found for that search. Try another artist, genre, or keyword.');
      }
    } catch {
      setErrorText('Offline or music server unreachable. Play your Downloads or Local MP3s anytime.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadDiscover('', 'All');
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setMusicTab('discover');
    setActivePill('');
    loadDiscover(searchQuery);
  };

  const handleSelectPill = (pill: typeof GENRE_PILLS[number]) => {
    setMusicTab('discover');
    setActivePill(pill.label);
    setSearchQuery(pill.query);
    loadDiscover(pill.query, pill.genre);
  };

  const visibleTracks =
    musicTab === 'discover'
      ? discoverTracks
      : musicTab === 'favorites'
        ? favorites
        : musicTab === 'downloads'
          ? downloads
          : localTracks;

  const currentTrackIsFav = currentTrack ? favoriteSet.has(currentTrack.id) : false;
  const currentTrackIsDown = currentTrack ? downloadSet.has(currentTrack.id) : false;
  const currentTrackDownloading = currentTrack ? Boolean(downloadingIds[currentTrack.id]) : false;

  return (
    <div className="space-y-5 max-w-5xl mx-auto pb-8">
      {/* Header + Search */}
      <div className="border-2 border-[#1a1a1a] bg-white p-4 sm:p-6 shadow-[4px_4px_0_#1a1a1a] space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="font-mono text-[0.62rem] uppercase font-bold text-[#ff4d00]">
              In-App Audio Streamer
            </p>
            <h2 className="font-oswald text-3xl uppercase font-bold text-[#1a1a1a] flex items-center gap-2 mt-0.5">
              <Music className="w-6 h-6 text-[#ff4d00]" />
              FlexPulse Music
            </h2>
          </div>
          <label className="px-3 py-2 border-2 border-[#1a1a1a] bg-[#f8f7f4] font-mono text-[0.62rem] uppercase font-bold flex items-center gap-1.5 cursor-pointer hover:bg-[#ff4d00] hover:text-white transition shrink-0">
            <Upload className="w-3.5 h-3.5" />
            <span>MP3</span>
            <input
              type="file"
              accept="audio/*"
              multiple
              className="hidden"
              onChange={e => {
                if (e.target.files && e.target.files.length > 0) {
                  onAddLocalFiles(e.target.files);
                  setMusicTab('local');
                  e.target.value = '';
                }
              }}
            />
          </label>
        </div>

        {/* Search Input */}
        <form onSubmit={handleSearchSubmit} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#1a1a1a]/50 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              maxLength={80}
              value={searchQuery}
              onChange={e => setSearchQuery(sanitizeInput(e.target.value, 80))}
              placeholder="Search songs, artists, phonk, hip-hop..."
              className="w-full border-2 border-[#1a1a1a] pl-9 pr-3 py-2.5 font-mono text-xs sm:text-sm bg-[#f8f7f4] focus:outline-none focus:border-[#ff4d00]"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2.5 bg-[#ff4d00] text-white border-2 border-[#1a1a1a] font-oswald uppercase text-sm font-bold shadow-[3px_3px_0_#1a1a1a] active:translate-y-0.5 active:shadow-none cursor-pointer shrink-0"
          >
            Search
          </button>
        </form>

        {/* Tabs */}
        <div className="grid grid-cols-4 gap-1.5">
          {[
            { id: 'discover' as const, label: 'Search' },
            { id: 'favorites' as const, label: `Favs (${favorites.length})` },
            { id: 'downloads' as const, label: `Saved (${downloads.length})` },
            { id: 'local' as const, label: `MP3 (${localTracks.length})` },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMusicTab(tab.id)}
              className={`py-2 font-mono text-[0.62rem] uppercase font-bold border-2 transition cursor-pointer ${
                musicTab === tab.id
                  ? 'bg-[#ff4d00] text-white border-[#1a1a1a]'
                  : 'bg-[#f8f7f4] text-[#1a1a1a] border-[#1a1a1a]/40 hover:border-[#1a1a1a]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Genre Quick Pills on Discover */}
        {musicTab === 'discover' && (
          <div className="flex flex-wrap gap-1.5">
            {GENRE_PILLS.map(pill => (
              <button
                key={pill.label}
                type="button"
                onClick={() => handleSelectPill(pill)}
                className={`px-2.5 py-1 font-mono text-[0.6rem] uppercase font-bold border cursor-pointer transition ${
                  activePill === pill.label
                    ? 'bg-[#1a1a1a] text-white border-[#1a1a1a]'
                    : 'bg-white text-[#1a1a1a]/70 border-[#1a1a1a]/30 hover:border-[#1a1a1a]'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Now Playing Deck */}
      {currentTrack && (
        <div className="border-2 border-[#1a1a1a] bg-white p-4 sm:p-5 shadow-[4px_4px_0_#ff4d00] space-y-3">
          <div className="flex items-center gap-3">
            <div className="w-14 h-14 shrink-0 border-2 border-[#1a1a1a] bg-[#f8f7f4] overflow-hidden flex items-center justify-center">
              {currentTrack.artworkUrl ? (
                <img
                  src={currentTrack.artworkUrl}
                  alt={currentTrack.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Disc3 className={`w-7 h-7 text-[#ff4d00] ${isPlaying ? 'animate-spin' : ''}`} />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[0.55rem] uppercase font-bold px-1.5 py-0.5 bg-[#ff4d00] text-white">
                  {currentTrack.source === 'local' || currentTrackIsDown ? 'OFFLINE' : 'STREAM'}
                </span>
                {isBuffering && (
                  <span className="font-mono text-[0.55rem] uppercase font-bold text-[#ff4d00]">
                    Loading...
                  </span>
                )}
              </div>
              <p className="font-oswald text-lg uppercase font-bold text-[#1a1a1a] truncate mt-0.5">
                {currentTrack.title}
              </p>
              <p className="font-mono text-[0.65rem] text-[#1a1a1a]/60 truncate">
                {currentTrack.artist}
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onToggleFavorite(currentTrack)}
                aria-label="Toggle favorite"
                className={`p-2 border-2 border-[#1a1a1a] cursor-pointer ${
                  currentTrackIsFav ? 'bg-[#ff4d00] text-white' : 'bg-[#f8f7f4] text-[#1a1a1a]'
                }`}
              >
                <Heart className={`w-4 h-4 ${currentTrackIsFav ? 'fill-current' : ''}`} />
              </button>
              {currentTrack.source === 'audius' && (
                <button
                  type="button"
                  disabled={currentTrackDownloading}
                  onClick={() =>
                    currentTrackIsDown
                      ? onDeleteDownload(currentTrack.id)
                      : onDownloadTrack(currentTrack)
                  }
                  aria-label={currentTrackIsDown ? 'Saved offline' : 'Download for offline'}
                  className={`p-2 border-2 border-[#1a1a1a] cursor-pointer ${
                    currentTrackIsDown ? 'bg-emerald-600 text-white' : 'bg-[#f8f7f4] text-[#1a1a1a]'
                  }`}
                >
                  {currentTrackDownloading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : currentTrackIsDown ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Seek Bar */}
          <div className="space-y-1">
            <input
              type="range"
              min={0}
              max={duration || currentTrack.duration || 100}
              value={Math.min(currentTime, duration || currentTrack.duration || 100)}
              onChange={e => onSeek(parseFloat(e.target.value) || 0)}
              className="w-full accent-[#ff4d00] cursor-pointer"
            />
            <div className="flex justify-between font-mono text-[0.6rem] text-[#1a1a1a]/60">
              <span>{formatClock(currentTime)}</span>
              <span>{formatClock(duration || currentTrack.duration)}</span>
            </div>
          </div>

          {/* Transport Controls */}
          <div className="grid grid-cols-4 gap-2">
            <button
              type="button"
              onClick={onPrevTrack}
              aria-label="Previous track"
              className="py-2.5 bg-[#f8f7f4] border-2 border-[#1a1a1a] flex items-center justify-center cursor-pointer"
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="col-span-2 py-2.5 bg-[#ff4d00] text-white border-2 border-[#1a1a1a] shadow-[2px_2px_0_#1a1a1a] flex items-center justify-center gap-2 font-oswald uppercase text-sm font-bold cursor-pointer"
            >
              {isBuffering ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-4 h-4" />
              ) : (
                <Play className="w-4 h-4 fill-current" />
              )}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={onNextTrack}
                aria-label="Next track"
                className="py-2.5 bg-[#f8f7f4] border-2 border-[#1a1a1a] flex items-center justify-center cursor-pointer"
              >
                <SkipForward className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onToggleLoop}
                aria-label="Repeat track"
                className={`py-2.5 border-2 border-[#1a1a1a] flex items-center justify-center cursor-pointer ${
                  loopTrack ? 'bg-[#ff4d00] text-white' : 'bg-[#f8f7f4] text-[#1a1a1a]'
                }`}
              >
                <Repeat className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Track Results List */}
      <div className="border-2 border-[#1a1a1a] bg-white p-4 sm:p-5 shadow-[4px_4px_0_#1a1a1a] space-y-3">
        <div className="flex items-center justify-between border-b-2 border-[#1a1a1a] pb-2.5">
          <h3 className="font-oswald text-lg uppercase font-bold text-[#1a1a1a]">
            {musicTab === 'discover'
              ? searchQuery.trim()
                ? `Results for "${searchQuery.trim()}"`
                : `${activePill || 'Trending'} Tracks`
              : musicTab === 'favorites'
                ? 'Favorite Tracks'
                : musicTab === 'downloads'
                  ? 'Downloaded Offline Music'
                  : 'Device MP3 Files'}
          </h3>
          <span className="font-mono text-[0.6rem] uppercase font-bold text-[#1a1a1a]/60">
            {visibleTracks.length} songs
          </span>
        </div>

        {musicTab === 'discover' && isLoading && (
          <div className="py-10 flex flex-col items-center justify-center gap-3">
            <Loader2 className="w-7 h-7 text-[#ff4d00] animate-spin" />
            <p className="font-mono text-xs uppercase text-[#1a1a1a]/60">Fetching music...</p>
          </div>
        )}

        {musicTab === 'discover' && !isLoading && errorText && (
          <div className="p-4 bg-[#f8f7f4] border-2 border-[#1a1a1a] text-center space-y-2">
            <WifiOff className="w-6 h-6 mx-auto text-[#ff4d00]" />
            <p className="font-mono text-xs text-[#1a1a1a]/70">{errorText}</p>
          </div>
        )}

        {!isLoading && visibleTracks.length === 0 && !(musicTab === 'discover' && errorText) && (
          <div className="py-10 text-center font-mono text-xs uppercase text-[#1a1a1a]/50">
            {musicTab === 'favorites'
              ? 'No favorite songs yet. Tap the heart icon on any track.'
              : musicTab === 'downloads'
                ? 'No downloaded songs yet. Tap the download icon on any track to play offline.'
                : musicTab === 'local'
                  ? 'No local MP3 files added yet. Tap the MP3 button above.'
                  : 'Search for a song or tap a genre above.'}
          </div>
        )}

        <div className="space-y-2">
          {visibleTracks.map(track => {
            const isCurrent = currentTrack?.id === track.id;
            const isFav = favoriteSet.has(track.id);
            const isDown = downloadSet.has(track.id) || track.source === 'local';
            const isBusy = Boolean(downloadingIds[track.id]);

            return (
              <div
                key={track.id}
                className={`p-2.5 border-2 flex items-center gap-2.5 transition ${
                  isCurrent
                    ? 'border-[#ff4d00] bg-[#f8f7f4] shadow-[2px_2px_0_#ff4d00]'
                    : 'border-[#1a1a1a]/30 bg-white hover:border-[#1a1a1a]'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    isCurrent ? onTogglePlay() : onPlayTrackFromList(track, visibleTracks)
                  }
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="relative w-11 h-11 shrink-0 border border-[#1a1a1a] bg-[#f8f7f4] overflow-hidden flex items-center justify-center">
                    {track.artworkUrl ? (
                      <img
                        src={track.artworkUrl}
                        alt={track.title}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Music className="w-5 h-5 text-[#ff4d00]" />
                    )}
                    <div className="absolute inset-0 bg-black/35 flex items-center justify-center text-white">
                      {isCurrent && isPlaying ? (
                        <Pause className="w-4 h-4" />
                      ) : (
                        <Play className="w-4 h-4 fill-current" />
                      )}
                    </div>
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="font-oswald text-sm uppercase font-bold text-[#1a1a1a] truncate leading-tight">
                      {track.title}
                    </p>
                    <p className="font-mono text-[0.6rem] text-[#1a1a1a]/60 truncate mt-0.5">
                      {track.artist} {track.duration > 0 ? `| ${formatClock(track.duration)}` : ''}
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(track)}
                    aria-label={isFav ? 'Remove favorite' : 'Add favorite'}
                    className={`p-2 border border-[#1a1a1a] cursor-pointer transition ${
                      isFav ? 'bg-[#ff4d00] text-white' : 'bg-[#f8f7f4] text-[#1a1a1a]'
                    }`}
                  >
                    <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                  </button>

                  {track.source === 'audius' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        isDown ? onDeleteDownload(track.id) : onDownloadTrack(track)
                      }
                      aria-label={isDown ? 'Delete offline download' : 'Download offline'}
                      className={`p-2 border border-[#1a1a1a] cursor-pointer transition ${
                        isDown
                          ? musicTab === 'downloads'
                            ? 'bg-red-600 text-white'
                            : 'bg-emerald-600 text-white'
                          : 'bg-[#f8f7f4] text-[#1a1a1a]'
                      }`}
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : isDown ? (
                        musicTab === 'downloads' ? (
                          <Trash2 className="w-3.5 h-3.5" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
