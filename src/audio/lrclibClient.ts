import { parseLrc, type LyricLine } from './lrcParser.js';

export interface LrclibTrack {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string;
  duration: number;
  syncedLyrics: string | null;
  plainLyrics: string | null;
}

export interface YtSearchCandidate {
  videoId: string;
  title: string;
  channel: string;
  durationSec: number;
  thumbnail: string;
  score: number;
}

export interface UnifiedSongResult {
  id: string;
  title: string;
  artist: string;
  durationSec: number;
  lrclibTrack: LrclibTrack | null;
  lyrics: LyricLine[];
  hasSyncedLrc: boolean;
  youtubeCandidates: YtSearchCandidate[];
}

export interface DemoSongPreset {
  id: string;
  title: string;
  artist: string;
  durationSec: number;
  chordHz: number[];
  lrc: string;
}

export interface QuickPlayPreset {
  label: string;
  artist: string;
  query: string;
  durationSec: number;
  verifiedVideoIds: string[];
}

export const QUICK_PLAY_QUERIES: QuickPlayPreset[] = [
  { label: 'Blinding Lights', artist: 'The Weeknd', query: 'The Weeknd Blinding Lights', durationSec: 200, verifiedVideoIds: ['fHI8X4OXluQ', 'XwxLwG2_Sxk'] },
  { label: 'Nightcall', artist: 'Kavinsky', query: 'Kavinsky Nightcall', durationSec: 258, verifiedVideoIds: ['MV_3Dpw-BRY', '46qo_V1zcOM'] },
  { label: 'Midnight City', artist: 'M83', query: 'M83 Midnight City', durationSec: 243, verifiedVideoIds: ['dX3k_QDnzHE', 'DJQQrjVmQG0', 'PuzvORd7wiM'] },
  { label: 'Resonance', artist: 'HOME', query: 'HOME Resonance', durationSec: 212, verifiedVideoIds: ['8GW6sLrK40k', 'M2USzBFARsI'] },
  { label: 'Starboy', artist: 'The Weeknd', query: 'The Weeknd Starboy', durationSec: 230, verifiedVideoIds: ['Rif-RTvmmss', 'f1r0XZLNlGQ'] },
  { label: 'After Dark', artist: 'Mr.Kitty', query: 'Mr Kitty After Dark', durationSec: 257, verifiedVideoIds: ['sVx1mJDeUjY', 'Ra52JOPdvis'] },
];

export const DEMO_SONGS: DemoSongPreset[] = [
  {
    id: 'demo-winter-drift',
    title: 'Silver Pines (Midnight Cruise)',
    artist: 'Velocity Chill Sessions',
    durationSec: 120,
    chordHz: [146.83, 220.0, 293.66, 369.99],
    lrc: `
[00:01.00]Cold mist rising off the asphalt line
[00:05.50]Dense mountain pines passing quiet in time
[00:10.50]No clocks ticking on this mountain run
[00:15.50]Silver chassis catching pale winter sun
[00:21.00]Float through the apex, breathe in the snow
[00:26.50]Nowhere we have to be, nowhere to go
[00:32.00]Guardrails humming like a low bass string
[00:37.50]Ice on the visor while the turbos sing
[00:43.00]Tail lights glowing in the slate-blue haze
[00:48.50]Drifting effortless through quiet days
[00:54.50]Every corner opens wide and slow
[01:00.00]Just snow, and pine, and velocity glow
[01:06.00]Hold the line beneath an overcast sky
[01:12.00]Watch the frozen valley whisper by
    `.trim(),
  },
  {
    id: 'demo-twilight-echo',
    title: 'Amber Horizon (Twilight Pass)',
    artist: 'Nordic Ambient Collective',
    durationSec: 120,
    chordHz: [130.81, 196.0, 246.94, 329.63],
    lrc: `
[00:01.20]Headlights carving amber through the evening chill
[00:06.20]Indigo shadows spilling down the hill
[00:11.40]Shift up smooth as the valley turns deep
[00:16.80]Mountain road winding while the cities sleep
[00:22.40]Wet tarmac mirrors every distant star
[00:27.80]Just the rhythm of the wind and the hum of the car
[00:33.50]Let the apex carry you past the trees
[00:39.00]Weightless motion in the twilight breeze
[00:45.00]No finish line waiting at the end of the bend
[00:50.80]Only open tarmac and a road without end
    `.trim(),
  },
];

export function extractYouTubeVideoId(input: string): string | null {
  const s = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host.endsWith('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const m = /\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{11})/.exec(u.pathname);
      if (m) return m[1];
    }
  } catch {
    // not a valid URL
  }
  return null;
}

export async function searchLrclib(query: string): Promise<LrclibTrack[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const url = `https://lrclib.net/api/search?q=${encodeURIComponent(trimmed)}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`LRCLIB search failed (${res.status})`);
  const data = (await res.json()) as LrclibTrack[];
  return data.slice(0, 14);
}

export async function getLrclibByMetadata(trackName: string, artistName: string): Promise<LrclibTrack | null> {
  const url = `https://lrclib.net/api/get?track_name=${encodeURIComponent(trackName)}&artist_name=${encodeURIComponent(artistName)}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return null;
  return (await res.json()) as LrclibTrack;
}

export async function searchYouTubeAudioApi(query: string, targetDurSec = 0): Promise<YtSearchCandidate[]> {
  try {
    const res = await fetch(
      `/api/music/search?q=${encodeURIComponent(query)}&targetDur=${Math.round(targetDurSec)}`
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: YtSearchCandidate[] };
    return Array.isArray(data.results) ? data.results : [];
  } catch {
    return [];
  }
}

export async function fetchYouTubeMetaApi(
  videoId: string
): Promise<{ videoId: string; title: string; artist: string; durationSec: number } | null> {
  try {
    const res = await fetch(`/api/music/meta?v=${encodeURIComponent(videoId)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { videoId?: string; title?: string; artist?: string; durationSec?: number };
    if (!data.videoId) return null;
    return {
      videoId: data.videoId,
      title: data.title || '',
      artist: data.artist || '',
      durationSec: data.durationSec || 200,
    };
  } catch {
    return null;
  }
}

export async function fetchOpentuneLyricsApi(
  videoId: string,
  title: string,
  artist: string,
  durationSec = 0
): Promise<{ lines: LyricLine[]; source: string }> {
  try {
    const res = await fetch(
      `/api/music/lyrics?v=${encodeURIComponent(videoId)}&title=${encodeURIComponent(title)}&artist=${encodeURIComponent(artist)}&dur=${Math.round(durationSec)}`
    );
    if (!res.ok) return { lines: [], source: 'None' };
    const data = (await res.json()) as { lines?: LyricLine[]; source?: string };
    return {
      lines: Array.isArray(data.lines) ? data.lines : [],
      source: data.source || 'None',
    };
  } catch {
    return { lines: [], source: 'None' };
  }
}

export function extractLyricsFromTrack(track: LrclibTrack): LyricLine[] {
  if (track.syncedLyrics) return parseLrc(track.syncedLyrics);
  if (track.plainLyrics) {
    const rawLines = track.plainLyrics.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const dur = Math.max(track.duration || 180, rawLines.length * 4);
    const step = dur / Math.max(1, rawLines.length);
    return rawLines.map((text, idx) => ({ timeSec: idx * step + 1.5, text }));
  }
  return [];
}

/**
 * Searches OpenTune YouTube Music + LRCLIB simultaneously so every song returns its real YT Music stream + synced lyrics.
 */
export async function searchSongsUnified(query: string): Promise<UnifiedSongResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const [ytResult, lrcResult] = await Promise.allSettled([
    searchYouTubeAudioApi(trimmed, 0),
    searchLrclib(trimmed),
  ]);

  const ytTracks = ytResult.status === 'fulfilled' ? ytResult.value : [];
  const lrcTracks = lrcResult.status === 'fulfilled' ? lrcResult.value : [];
  const sortedLrc = [...lrcTracks].sort((a, b) => {
    const aLines = a.syncedLyrics ? parseLrc(a.syncedLyrics).length : 0;
    const bLines = b.syncedLyrics ? parseLrc(b.syncedLyrics).length : 0;
    const aRich = aLines >= 4 ? 1 : 0;
    const bRich = bLines >= 4 ? 1 : 0;
    if (aRich !== bRich) return bRich - aRich;
    return bLines - aLines;
  });

  const mixRe = /\b(slowed|sped\s*up|reverb|nightcore|8d|remix|karaoke|instrumental|cover)\b/i;
  const norm = (s: string) => s.toLowerCase().replace(/\(.*?\)|\[.*?\]|[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
  const findMatchingLrc = (title: string, artist: string): LrclibTrack | null => {
    const nt = norm(title);
    const na = norm(artist);
    if (!nt) return null;
    const exactBoth = sortedLrc.find((l) => {
      const lt = norm(l.trackName);
      const la = norm(l.artistName);
      const titleHit = Boolean(lt && (lt === nt || lt.includes(nt) || nt.includes(lt)));
      if (!titleHit) return false;
      const artistHit = !na || !la || la.includes(na) || na.includes(la);
      const lines = l.syncedLyrics ? parseLrc(l.syncedLyrics).length : 0;
      return artistHit && lines >= 4;
    });
    if (exactBoth) return exactBoth;
    return (
      sortedLrc.find((l) => {
        const lt = norm(l.trackName);
        const la = norm(l.artistName);
        const titleHit = Boolean(lt && (lt === nt || lt.includes(nt) || nt.includes(lt)));
        if (!titleHit) return false;
        return !na || !la || la.includes(na) || na.includes(la);
      }) ||
      sortedLrc.find((l) => {
        const lt = norm(l.trackName);
        return Boolean(lt && (lt === nt || lt.includes(nt) || nt.includes(lt)));
      }) ||
      null
    );
  };

  const unified: UnifiedSongResult[] = [];
  const seenVids = new Set<string>();

  for (const yt of ytTracks) {
    if (seenVids.has(yt.videoId)) continue;
    seenVids.add(yt.videoId);
    const lrcMatch = findMatchingLrc(yt.title, yt.channel);
    const lyrics = lrcMatch ? extractLyricsFromTrack(lrcMatch) : [];
    const ytTitleNorm = norm(yt.title);
    const ytArtistNorm = norm(yt.channel);
    const ytHasMix = mixRe.test(yt.title);
    // Keep strictly same-song alternates in candidate list so failover never plays an unrelated song or remix.
    const sameSongAlts = ytTracks.filter((c) => {
      if (c.videoId === yt.videoId) return false;
      if (!ytHasMix && mixRe.test(c.title)) return false;
      const ct = norm(c.title);
      const ca = norm(c.channel);
      const sameTitle = Boolean(ytTitleNorm && ct && (ct === ytTitleNorm || ct.includes(ytTitleNorm) || ytTitleNorm.includes(ct)));
      if (!sameTitle) return false;
      const sameArtist = Boolean(ytArtistNorm && ca && (ca.includes(ytArtistNorm) || ytArtistNorm.includes(ca)));
      const closeDur = yt.durationSec > 25 && c.durationSec > 25 && Math.abs(c.durationSec - yt.durationSec) <= 15;
      return sameArtist || closeDur;
    });
    unified.push({
      id: `yt-${yt.videoId}`,
      title: yt.title,
      artist: yt.channel || 'YouTube Music',
      durationSec: yt.durationSec || lrcMatch?.duration || 200,
      lrclibTrack: lrcMatch,
      lyrics,
      hasSyncedLrc: Boolean(lrcMatch?.syncedLyrics),
      youtubeCandidates: [yt, ...sameSongAlts.slice(0, 2)],
    });
    if (unified.length >= 12) break;
  }

  // Fallback to LRCLIB entries if YouTube search was empty
  if (unified.length === 0) {
    const seen = new Set<string>();
    for (const tr of sortedLrc) {
      const key = `${tr.trackName.toLowerCase().trim()}__${tr.artistName.toLowerCase().trim()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const lyrics = extractLyricsFromTrack(tr);
      unified.push({
        id: `lrc-${tr.id}`,
        title: tr.trackName,
        artist: tr.artistName,
        durationSec: tr.duration || 200,
        lrclibTrack: tr,
        lyrics,
        hasSyncedLrc: Boolean(tr.syncedLyrics),
        youtubeCandidates: [],
      });
      if (unified.length >= 10) break;
    }
  }

  return unified;
}
