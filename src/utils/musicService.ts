import { MusicTrack } from '../types';

const AUDIUS_API_BASE = 'https://api.audius.co/v1';
const FAVORITES_KEY = 'flexpulse_music_favorites_v1';
const IDB_NAME = 'flexpulse_offline_music_db';
const IDB_VERSION = 1;
const IDB_STORE = 'downloads';

interface StoredDownloadRecord {
  id: string;
  track: MusicTrack;
  blob: Blob;
  downloadedAt: string;
}

function mapAudiusTrack(raw: Record<string, unknown>): MusicTrack | null {
  const id = String(raw.id || '').trim();
  const title = String(raw.title || '').trim();
  if (!id || !title) return null;

  const userObj = (raw.user || {}) as Record<string, unknown>;
  const artist = String(userObj.name || userObj.handle || 'Unknown Artist');
  const artworkObj = (raw.artwork || {}) as Record<string, unknown>;
  const artworkUrl = String(artworkObj['480x480'] || artworkObj['150x150'] || '');
  const streamObj = (raw.stream || {}) as Record<string, unknown>;
  const directStream = typeof streamObj.url === 'string' && streamObj.url.startsWith('https://')
    ? streamObj.url
    : `${AUDIUS_API_BASE}/tracks/${encodeURIComponent(id)}/stream`;

  return {
    id: `audius-${id}`,
    sourceId: id,
    title,
    artist,
    genre: String(raw.genre || 'Workout'),
    duration: Number(raw.duration || 0),
    artworkUrl,
    streamUrl: directStream,
    fallbackStreamUrl: `${AUDIUS_API_BASE}/tracks/${encodeURIComponent(id)}/stream`,
    source: 'audius',
  };
}

export async function searchOnlineMusic(query: string, limit = 20): Promise<MusicTrack[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    return fetchTrendingMusic(undefined, limit);
  }
  const url = `${AUDIUS_API_BASE}/tracks/search?query=${encodeURIComponent(trimmed)}&limit=${limit}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error('Unable to reach music catalog right now.');
  }
  const json = (await res.json()) as { data?: Record<string, unknown>[] };
  const list = Array.isArray(json.data) ? json.data : [];
  return list
    .filter(item => item && item.is_streamable !== false && !item.is_stream_gated)
    .map(mapAudiusTrack)
    .filter((t): t is MusicTrack => t !== null);
}

export async function fetchTrendingMusic(genre?: string, limit = 16): Promise<MusicTrack[]> {
  const genreParam = genre && genre !== 'All' ? `&genre=${encodeURIComponent(genre)}` : '';
  const url = `${AUDIUS_API_BASE}/tracks/trending?limit=${limit}${genreParam}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error('Unable to load trending workout tracks.');
  }
  const json = (await res.json()) as { data?: Record<string, unknown>[] };
  const list = Array.isArray(json.data) ? json.data : [];
  return list
    .filter(item => item && item.is_streamable !== false && !item.is_stream_gated)
    .map(mapAudiusTrack)
    .filter((t): t is MusicTrack => t !== null);
}

// Favorites persistence
export function loadFavoriteTracks(): MusicTrack[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as MusicTrack[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveFavoriteTracks(tracks: MusicTrack[]): void {
  localStorage.setItem(FAVORITES_KEY, JSON.stringify(tracks));
}

// IndexedDB offline audio downloads
function openMusicDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open offline music DB'));
  });
}

export async function loadDownloadedTracks(): Promise<MusicTrack[]> {
  try {
    const db = await openMusicDb();
    return await new Promise<MusicTrack[]>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result || []) as StoredDownloadRecord[];
        rows.sort((a, b) => (b.downloadedAt || '').localeCompare(a.downloadedAt || ''));
        resolve(
          rows.map(row => ({
            ...row.track,
            isDownloaded: true,
          }))
        );
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function getDownloadedTrackBlobUrl(trackId: string): Promise<string | null> {
  try {
    const db = await openMusicDb();
    const record = await new Promise<StoredDownloadRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(trackId);
      req.onsuccess = () => resolve(req.result as StoredDownloadRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!record || !record.blob) return null;
    return URL.createObjectURL(record.blob);
  } catch {
    return null;
  }
}

export async function downloadTrackForOffline(track: MusicTrack): Promise<MusicTrack> {
  const candidates = [track.fallbackStreamUrl, track.streamUrl].filter(
    (u): u is string => Boolean(u)
  );
  let audioBlob: Blob | null = null;

  for (const url of candidates) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const blob = await res.blob();
        if (blob.size > 1024) {
          audioBlob = blob;
          break;
        }
      }
    } catch {
      // Try next mirror URL
    }
  }

  if (!audioBlob) {
    throw new Error('Download failed. Check internet connection and try again.');
  }

  const db = await openMusicDb();
  const savedTrack: MusicTrack = { ...track, isDownloaded: true };
  const record: StoredDownloadRecord = {
    id: track.id,
    track: savedTrack,
    blob: audioBlob,
    downloadedAt: new Date().toISOString(),
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return savedTrack;
}

export async function deleteDownloadedTrack(trackId: string): Promise<void> {
  const db = await openMusicDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(trackId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
