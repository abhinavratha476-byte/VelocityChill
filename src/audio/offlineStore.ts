import type { LyricLine } from './lrcParser.js';

export interface OfflineTrackRecord {
  id: string;
  title: string;
  artist: string;
  durationSec: number;
  sourceKind: 'local' | 'youtube' | 'stream';
  videoId?: string;
  streamUrl?: string;
  audioBlob?: Blob;
  lyrics: LyricLine[];
  savedAt: number;
  sizeBytes: number;
}

export interface SavedPlaylistRecord {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
  createdAt: number;
  isYtSynced?: boolean;
}

const DB_NAME = 'velocity_chill_offline_v1';
const DB_VERSION = 1;
const STORE_TRACKS = 'tracks';
const STORE_PLAYLISTS = 'playlists';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_TRACKS)) {
        db.createObjectStore(STORE_TRACKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PLAYLISTS)) {
        db.createObjectStore(STORE_PLAYLISTS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveOfflineTrack(track: OfflineTrackRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_TRACKS, 'readwrite');
  await reqToPromise(tx.objectStore(STORE_TRACKS).put(track));
}

export async function getAllOfflineTracks(): Promise<OfflineTrackRecord[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_TRACKS, 'readonly');
    const list = await reqToPromise(tx.objectStore(STORE_TRACKS).getAll());
    return (list as OfflineTrackRecord[]).sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export async function getOfflineTrackById(id: string): Promise<OfflineTrackRecord | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_TRACKS, 'readonly');
    const res = await reqToPromise(tx.objectStore(STORE_TRACKS).get(id));
    return (res as OfflineTrackRecord | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function deleteOfflineTrack(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([STORE_TRACKS, STORE_PLAYLISTS], 'readwrite');
  await reqToPromise(tx.objectStore(STORE_TRACKS).delete(id));
  const pls = (await reqToPromise(tx.objectStore(STORE_PLAYLISTS).getAll())) as SavedPlaylistRecord[];
  for (const pl of pls) {
    if (pl.trackIds.includes(id)) {
      pl.trackIds = pl.trackIds.filter((tid) => tid !== id);
      await reqToPromise(tx.objectStore(STORE_PLAYLISTS).put(pl));
    }
  }
}

export async function clearAllOfflineTracks(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_TRACKS, 'readwrite');
  await reqToPromise(tx.objectStore(STORE_TRACKS).clear());
}

export async function savePlaylist(pl: SavedPlaylistRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_PLAYLISTS, 'readwrite');
  await reqToPromise(tx.objectStore(STORE_PLAYLISTS).put(pl));
}

export async function getAllPlaylists(): Promise<SavedPlaylistRecord[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PLAYLISTS, 'readonly');
    const list = await reqToPromise(tx.objectStore(STORE_PLAYLISTS).getAll());
    return (list as SavedPlaylistRecord[]).sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function deletePlaylist(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_PLAYLISTS, 'readwrite');
  await reqToPromise(tx.objectStore(STORE_PLAYLISTS).delete(id));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
