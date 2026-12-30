import { findActiveLyricIndex, parseLrc, type LyricLine } from './lrcParser.js';
import {
  DEMO_SONGS,
  fetchOpentuneLyricsApi,
  searchYouTubeAudioApi,
  type DemoSongPreset,
  type YtSearchCandidate,
} from './lrclibClient.js';
import type { OfflineTrackRecord } from './offlineStore.js';

export type PlaybackMode = 'demo' | 'youtube' | 'url' | 'local' | 'companion';

export interface ActiveTrackState {
  title: string;
  artist: string;
  mode: PlaybackMode;
  playing: boolean;
  offsetSec: number;
  currentTimeSec: number;
  durationSec: number;
  lyrics: LyricLine[];
  activeIndex: number;
  activeLine: string;
  statusMessage: string;
  hasError: boolean;
  youtubeVisible: boolean;
  loading: boolean;
  loadProgress: number;
  loadPhase: string;
  loadingTitle: string;
}

/**
 * Multi-mode audio + synced lyric engine:
 * 1. Full Song Streaming via Official YouTube IFrame Player API + auto-matched LRCLIB lyrics & failover queue
 * 2. Built-in Nordic Lo-Fi Ambient Synth + synced demo LRC
 * 3. Local .mp3 / .wav / .ogg file playback via URL.createObjectURL + seek/volume
 * 4. Direct Audio Stream URL (without forced CORS header)
 * 5. Spotify / YouTube Music Companion Mode (precision timer + nudge)
 * Plus procedural 6-speed RPM engine & wind soundscape.
 */
export class MusicAndAudioEngine {
  private readonly audioEl: HTMLAudioElement;
  private localObjectUrl: string | null = null;
  private mode: PlaybackMode = 'demo';
  private title = DEMO_SONGS[0].title;
  private artist = DEMO_SONGS[0].artist;
  private lyrics: LyricLine[] = parseLrc(DEMO_SONGS[0].lrc);
  private durationSec = DEMO_SONGS[0].durationSec;
  private playing = false;
  private companionElapsed = 0;
  private offsetSec = 0;
  private defaultOffsetSec = 0;
  private masterVolume = 0.9;
  private volume = 0.78;
  private sfxVolume = 0.85;
  private lastLocalBlob: Blob | null = null;
  private lastStreamUrl = '';
  private statusMessage = 'Demo ambient synth ready — or search any song above!';
  private hasError = false;

  // OpenTune YouTube Music direct streaming state
  private directYtQueue: YtSearchCandidate[] = [];
  private directYtIdx = 0;
  private sameSongRecoveryDone = false;
  private playbackGeneration = 0;
  private ytActiveVideoId: string | null = null;

  // Song loading popup progress state
  private loadingActive = false;
  private loadingTargetPct = 0;
  private loadingDisplayPct = 0;
  private loadingPhase = '';
  private loadingTitle = '';
  private loadingHideAt = 0;

  // Web Audio nodes
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicPadGain: GainNode | null = null;
  private padOscs: OscillatorNode[] = [];
  private arpStep = 0;
  private arpTimer = 0;
  private activeChordHz: number[] = [...DEMO_SONGS[0].chordHz];

  private engOsc1: OscillatorNode | null = null;
  private engOsc2: OscillatorNode | null = null;
  private engFilter: BiquadFilterNode | null = null;
  private engGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private sfxMuted = false;

  constructor() {
    this.audioEl = new Audio();
    this.audioEl.preload = 'auto';
    this.audioEl.loop = true;
    this.audioEl.volume = this.volume;

    this.audioEl.addEventListener('loadstart', () => {
      if (this.mode !== 'url' && this.mode !== 'local') return;
      this.loadingActive = true;
      this.loadingHideAt = 0;
      this.loadingTitle = this.title || 'Loading track...';
      if (this.loadingTargetPct < 32) {
        this.loadingTargetPct = 32;
        this.loadingDisplayPct = Math.max(this.loadingDisplayPct, 18);
      }
      this.loadingPhase = this.mode === 'local' ? 'Reading local audio file...' : 'Fetching 320 kbps audio stream...';
    });

    this.audioEl.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0) {
        this.durationSec = this.audioEl.duration;
      }
      this.hasError = false;
      if (this.loadingActive) {
        this.loadingTargetPct = Math.max(this.loadingTargetPct, 62);
        this.loadingPhase = 'Buffering audio...';
      }
    });

    this.audioEl.addEventListener('progress', () => {
      if (!this.loadingActive || (this.mode !== 'url' && this.mode !== 'local')) return;
      const d = Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0 ? this.audioEl.duration : this.durationSec;
      if (d > 0 && this.audioEl.buffered.length > 0) {
        const end = this.audioEl.buffered.end(this.audioEl.buffered.length - 1);
        const ahead = Math.max(0, end - this.audioEl.currentTime);
        // Scale buffer progress cleanly up to 96% before playback starts
        const bufFrac = Math.min(1, Math.max(end / Math.min(d, 25), ahead / 8));
        this.loadingTargetPct = Math.max(this.loadingTargetPct, Math.round(58 + bufFrac * 38));
        this.loadingPhase = `Buffering audio (${Math.round(this.loadingTargetPct)}%)...`;
      }
    });

    this.audioEl.addEventListener('waiting', () => {
      if (this.mode === 'url' && this.playing && this.audioEl.readyState < 3) {
        this.loadingActive = true;
        this.loadingHideAt = 0;
        this.loadingTitle = this.title;
        this.loadingTargetPct = Math.max(this.loadingTargetPct, 68);
        this.loadingDisplayPct = Math.min(this.loadingDisplayPct, 82);
        this.loadingPhase = 'Buffering stream...';
      }
    });

    const markReady = () => {
      this.hasError = false;
      if (this.loadingActive) {
        this.loadingTargetPct = 100;
        this.loadingDisplayPct = 100;
        this.loadingPhase = 'Ready!';
        this.loadingHideAt = performance.now() + 650;
      }
      if (this.mode === 'url') {
        this.statusMessage = this.ytActiveVideoId
          ? `Playing YT Music: ${this.title}${this.lyrics.length > 0 ? ` (${this.lyrics.length} synced lines)` : ''}`
          : `Streaming URL: ${this.title}`;
      } else if (this.mode === 'local') {
        this.statusMessage = `Playing local file: ${this.title}`;
      }
    };
    this.audioEl.addEventListener('canplay', markReady);
    this.audioEl.addEventListener('playing', markReady);

    this.audioEl.addEventListener('error', () => {
      if (this.mode !== 'url' && this.mode !== 'local') return;
      // Walk strictly same-song OpenTune Innertube candidates; never jump to an unrelated track or broken embed iframe.
      if (this.mode === 'url' && this.directYtQueue.length > 0) {
        if (this.directYtIdx + 1 < this.directYtQueue.length) {
          this.directYtIdx++;
          const next = this.directYtQueue[this.directYtIdx];
          this.ytActiveVideoId = next.videoId;
          this.lastStreamUrl = this.buildStreamUrl(next.videoId);
          this.audioEl.src = this.lastStreamUrl;
          this.audioEl.load();
          void this.audioEl.play().catch(() => {});
          return;
        }
        const genAtFailure = this.playbackGeneration;
        const failedVid = this.ytActiveVideoId;
        this.directYtQueue = [];
        if (!this.sameSongRecoveryDone && this.title && !this.title.startsWith('YouTube (')) {
          this.sameSongRecoveryDone = true;
          this.statusMessage = `Re-matching stream for "${this.title}"...`;
          const norm = (s: string) => s.toLowerCase().replace(/\(.*?\)|\[.*?\]|[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
          const wantTitle = norm(this.title);
          void searchYouTubeAudioApi(`${this.artist} ${this.title}`, this.durationSec)
            .then((cands) => {
              if (this.playbackGeneration !== genAtFailure || this.mode !== 'url') return;
              const matches = cands.filter((c) => {
                if (c.videoId === failedVid) return false;
                const ct = norm(c.title);
                return Boolean(wantTitle && ct && (ct === wantTitle || ct.includes(wantTitle) || wantTitle.includes(ct)));
              });
              if (matches.length > 0) {
                this.directYtQueue = matches.slice(0, 2);
                this.directYtIdx = 0;
                this.ytActiveVideoId = matches[0].videoId;
                this.lastStreamUrl = this.buildStreamUrl(matches[0].videoId);
                this.audioEl.src = this.lastStreamUrl;
                this.audioEl.load();
                void this.audioEl.play().catch(() => {});
                return;
              }
              this.loadCompanionTrack(this.title, this.artist, this.lyrics, this.durationSec);
              this.statusMessage = 'Audio stream blocked/offline — Companion lyric timer running.';
            })
            .catch(() => {
              if (this.playbackGeneration !== genAtFailure) return;
              this.loadCompanionTrack(this.title, this.artist, this.lyrics, this.durationSec);
              this.statusMessage = 'Audio stream unavailable — Companion lyric timer running.';
            });
          return;
        }
        this.loadingActive = false;
        this.loadingHideAt = 0;
        this.loadCompanionTrack(this.title, this.artist, this.lyrics, this.durationSec);
        this.statusMessage = 'Audio stream unavailable — Companion lyric timer running.';
        return;
      }
      this.loadingActive = false;
      this.loadingHideAt = 0;
      this.hasError = true;
      this.playing = false;
      const errCode = this.audioEl.error?.code;
      if (this.mode === 'url') {
        this.statusMessage =
          errCode === 4
            ? 'Direct stream blocked or unsupported format. Try searching the song instead!'
            : 'Failed to load stream URL. Check link or search song by name.';
      } else {
        this.statusMessage = 'Could not decode local audio file.';
      }
    });
  }

  ensureAudioContext() {
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.72;
      this.masterGain.connect(this.ctx.destination);

      this.engFilter = this.ctx.createBiquadFilter();
      this.engFilter.type = 'lowpass';
      this.engFilter.frequency.value = 240;

      this.engGain = this.ctx.createGain();
      this.engGain.gain.value = 0.0;

      this.engOsc1 = this.ctx.createOscillator();
      this.engOsc1.type = 'sawtooth';
      this.engOsc1.frequency.value = 62;

      this.engOsc2 = this.ctx.createOscillator();
      this.engOsc2.type = 'triangle';
      this.engOsc2.frequency.value = 124;

      this.engOsc1.connect(this.engFilter);
      this.engOsc2.connect(this.engFilter);
      this.engFilter.connect(this.engGain);
      this.engGain.connect(this.masterGain);
      this.engOsc1.start();
      this.engOsc2.start();

      const bufLen = this.ctx.sampleRate * 3;
      const buf = this.ctx.createBuffer(1, bufLen, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < bufLen; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.95 * b2 + w * 0.048;
        d[i] = (b0 + b1 + b2 + w * 0.04) * 0.56;
      }
      const windSrc = this.ctx.createBufferSource();
      windSrc.buffer = buf;
      windSrc.loop = true;

      this.windFilter = this.ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 380;
      this.windFilter.Q.value = 0.7;

      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0.0;

      windSrc.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(this.masterGain);
      windSrc.start();

      this.musicPadGain = this.ctx.createGain();
      this.musicPadGain.gain.value = 0.0;
      const padFilter = this.ctx.createBiquadFilter();
      padFilter.type = 'lowpass';
      padFilter.frequency.value = 720;
      this.musicPadGain.connect(padFilter);
      padFilter.connect(this.masterGain);

      for (const f of this.activeChordHz) {
        const o = this.ctx.createOscillator();
        o.type = 'triangle';
        o.frequency.value = f;
        o.connect(this.musicPadGain);
        o.start();
        this.padOscs.push(o);
      }
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.syncPadVolume();
  }

  /**
   * OpenTune-style direct YouTube Music audio playback via /api/music/stream (Innertube IOS/AndroidMusic/AndroidVR
   * unciphered audio/mp4 stream) with automatic LyricsPlus + LRCLIB + YT Captions sync.
   */
  loadYouTubeQueue(
    candidates: YtSearchCandidate[],
    title: string,
    artist: string,
    lyrics: LyricLine[],
    durationSec = 200
  ) {
    this.playbackGeneration++;
    this.ensureAudioContext();
    this.stopMedia(false);

    if (candidates.length === 0) {
      this.loadCompanionTrack(title, artist, lyrics, durationSec);
      this.statusMessage = `No streamable audio matched "${title}" — Companion Timer running.`;
      return;
    }

    const first = candidates[0];
    this.mode = 'url';
    this.title = title;
    this.artist = artist;
    this.lyrics = lyrics;
    this.durationSec = durationSec || first.durationSec || 200;
    this.offsetSec = this.defaultOffsetSec;
    this.hasError = false;
    this.lastLocalBlob = null;
    this.directYtQueue = candidates;
    this.directYtIdx = 0;
    this.sameSongRecoveryDone = false;
    this.ytActiveVideoId = first.videoId;
    this.lastStreamUrl = this.buildStreamUrl(first.videoId);
    this.playing = true;
    this.statusMessage = `Streaming YT Music: ${title}...`;
    this.beginExternalLoading(title, 'Connecting audio stream...', Math.max(this.loadingTargetPct, 35));
    this.syncPadVolume();

    this.audioEl.removeAttribute('crossorigin');
    this.audioEl.src = this.lastStreamUrl;
    this.audioEl.load();
    void this.audioEl.play().catch((err: Error) => {
      if (err.name === 'NotAllowedError') {
        this.playing = false;
        this.statusMessage = 'Click Play to start YouTube Music audio.';
      }
    });

    if (this.lyrics.length === 0) {
      const targetVid = first.videoId;
      const genAtStart = this.playbackGeneration;
      void fetchOpentuneLyricsApi(targetVid, title, artist, this.durationSec).then((res) => {
        if (this.playbackGeneration === genAtStart && this.ytActiveVideoId === targetVid && res.lines.length > 0 && this.lyrics.length === 0) {
          this.lyrics = res.lines;
          this.statusMessage = `Playing YT Music: ${this.title} (${res.lines.length} ${res.source} lines)`;
        }
      });
    }
  }

  beginExternalLoading(title: string, phase: string, pct = 15) {
    this.loadingActive = true;
    this.loadingHideAt = 0;
    this.loadingTitle = title || 'Loading song...';
    this.loadingPhase = phase;
    this.loadingTargetPct = Math.max(0, Math.min(95, pct));
    if (this.loadingDisplayPct > this.loadingTargetPct || this.loadingDisplayPct >= 99) {
      this.loadingDisplayPct = Math.min(this.loadingTargetPct, 10);
    }
  }

  finishExternalLoading() {
    this.loadingActive = false;
    this.loadingHideAt = 0;
  }

  updateTrackMetadata(title: string, artist: string, durationSec?: number) {
    if (title) {
      this.title = title;
      if (this.loadingActive) this.loadingTitle = title;
    }
    if (artist) this.artist = artist;
    if (durationSec && durationSec > 10) this.durationSec = durationSec;
  }

  private buildStreamUrl(videoId: string): string {
    const validTitle = this.title && !this.title.startsWith('YouTube (') && this.title !== 'Loading track...' ? this.title : '';
    const validArtist = this.artist && this.artist !== 'YouTube Music' ? this.artist : '';
    const q = validTitle ? `${validArtist ? validArtist + ' ' : ''}${validTitle}`.trim() : '';
    return `/api/music/stream?v=${encodeURIComponent(videoId)}${validTitle ? `&title=${encodeURIComponent(validTitle)}` : ''}${validArtist ? `&artist=${encodeURIComponent(validArtist)}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}&dur=${Math.round(this.durationSec)}`;
  }

  loadDemo(preset: DemoSongPreset, autoPlay = true) {
    this.stopMedia(false);
    this.mode = 'demo';
    this.title = preset.title;
    this.artist = preset.artist;
    this.durationSec = preset.durationSec;
    this.lyrics = parseLrc(preset.lrc);
    this.companionElapsed = 0;
    this.offsetSec = 0;
    this.playing = autoPlay;
    this.hasError = false;
    this.loadingActive = false;
    this.loadingHideAt = 0;
    this.statusMessage = `Demo Synth: ${preset.title}`;
    this.activeChordHz = [...preset.chordHz];

    if (this.ctx && this.padOscs.length === preset.chordHz.length) {
      const now = this.ctx.currentTime;
      preset.chordHz.forEach((hz, i) => this.padOscs[i].frequency.setTargetAtTime(hz, now, 0.2));
    }
    this.syncPadVolume();
  }

  loadStreamUrl(url: string, title: string, artist: string, lyrics: LyricLine[], durationSec = 180) {
    this.ensureAudioContext();
    this.stopMedia(false);
    this.mode = 'url';
    this.title = title;
    this.artist = artist;
    this.lyrics = lyrics;
    this.durationSec = durationSec;
    this.offsetSec = this.defaultOffsetSec;
    this.hasError = false;
    this.directYtQueue = [];
    this.ytActiveVideoId = null;
    this.lastLocalBlob = null;
    this.lastStreamUrl = url;
    this.statusMessage = 'Connecting stream...';
    this.beginExternalLoading(title, 'Connecting audio stream...', 28);

    this.audioEl.removeAttribute('crossorigin');
    this.audioEl.src = url;
    this.audioEl.load();
    this.playing = true;
    void this.audioEl.play().catch((err: Error) => {
      if (err.name === 'NotAllowedError') {
        this.playing = false;
        this.statusMessage = 'Click Play to start audio stream.';
      }
    });
    this.syncPadVolume();
  }

  loadLocalFile(file: File, title: string, artist: string, lyrics: LyricLine[]) {
    this.ensureAudioContext();
    this.stopMedia(false);
    this.mode = 'local';
    this.title = title;
    this.artist = artist;
    this.lyrics = lyrics;
    this.offsetSec = this.defaultOffsetSec;
    this.hasError = false;
    this.lastLocalBlob = file;
    this.lastStreamUrl = '';
    this.statusMessage = `Playing local file: ${file.name}`;
    this.beginExternalLoading(title || file.name, 'Decoding local audio...', 45);

    this.localObjectUrl = URL.createObjectURL(file);
    this.audioEl.removeAttribute('crossorigin');
    this.audioEl.src = this.localObjectUrl;
    this.audioEl.load();
    this.playing = true;
    void this.audioEl.play().catch(() => {
      this.playing = false;
      this.statusMessage = 'Click Play to start local audio.';
    });
    this.syncPadVolume();
  }

  loadOfflineTrack(rec: OfflineTrackRecord) {
    this.ensureAudioContext();
    if (rec.audioBlob) {
      this.stopMedia(false);
      this.mode = 'local';
      this.title = rec.title;
      this.artist = rec.artist;
      this.lyrics = rec.lyrics;
      this.durationSec = rec.durationSec || 180;
      this.offsetSec = this.defaultOffsetSec;
      this.hasError = false;
      this.lastLocalBlob = rec.audioBlob;
    this.lastStreamUrl = '';
    this.statusMessage = `Offline: ${rec.title}`;
    this.beginExternalLoading(rec.title, 'Loading offline track...', 55);
      this.localObjectUrl = URL.createObjectURL(rec.audioBlob);
      this.audioEl.removeAttribute('crossorigin');
      this.audioEl.src = this.localObjectUrl;
      this.audioEl.load();
      this.playing = true;
      void this.audioEl.play().catch(() => {
        this.playing = false;
      });
      this.syncPadVolume();
      return;
    }
    if (rec.videoId) {
      this.loadYouTubeQueue(
        [{ videoId: rec.videoId, title: rec.title, channel: rec.artist, durationSec: rec.durationSec, thumbnail: '', score: 100 }],
        rec.title,
        rec.artist,
        rec.lyrics,
        rec.durationSec
      );
      return;
    }
    if (rec.streamUrl) {
      this.loadStreamUrl(rec.streamUrl, rec.title, rec.artist, rec.lyrics, rec.durationSec);
      return;
    }
    this.loadCompanionTrack(rec.title, rec.artist, rec.lyrics, rec.durationSec);
  }

  async buildOfflineRecordFromCurrent(): Promise<OfflineTrackRecord> {
    let blob: Blob | undefined = this.lastLocalBlob ?? undefined;
    if (!blob && this.mode === 'url' && this.lastStreamUrl) {
      try {
        const res = await fetch(this.lastStreamUrl);
        if (res.ok) blob = await res.blob();
      } catch {
        // CORS stream cannot be cached as blob; metadata + lyrics still saved offline
      }
    }
    const safeId = `${this.title}__${this.artist}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 64);
    return {
      id: `${safeId}-${Date.now().toString(36)}`,
      title: this.title,
      artist: this.artist,
      durationSec: this.durationSec,
      sourceKind: blob ? 'local' : this.ytActiveVideoId ? 'youtube' : 'stream',
      videoId: this.ytActiveVideoId ?? undefined,
      streamUrl: this.lastStreamUrl || undefined,
      audioBlob: blob,
      lyrics: this.lyrics,
      savedAt: Date.now(),
      sizeBytes: blob ? blob.size : JSON.stringify(this.lyrics).length + 256,
    };
  }

  loadCompanionTrack(title: string, artist: string, lyrics: LyricLine[], durationSec = 210) {
    this.ensureAudioContext();
    this.stopMedia(false);
    this.mode = 'companion';
    this.title = title;
    this.artist = artist;
    this.lyrics = lyrics;
    this.durationSec = durationSec;
    this.companionElapsed = 0;
    this.offsetSec = 0;
    this.hasError = false;
    this.loadingActive = false;
    this.loadingHideAt = 0;
    this.playing = true;
    this.statusMessage = 'Companion Timer active — play Spotify / YT Music externally';
    this.syncPadVolume();
  }

  setLyrics(lyrics: LyricLine[]) {
    this.lyrics = lyrics;
  }

  togglePlay(): boolean {
    this.ensureAudioContext();
    this.playing = !this.playing;
    if (this.mode === 'url' || this.mode === 'local') {
      if (this.playing) {
        void this.audioEl.play().catch(() => {
          this.playing = false;
        });
      } else {
        this.audioEl.pause();
      }
    }
    this.syncPadVolume();
    return this.playing;
  }

  seek(sec: number) {
    const clamped = Math.max(0, Math.min(this.durationSec, sec));
    if (this.mode === 'url' || this.mode === 'local') {
      if (Number.isFinite(this.audioEl.duration)) {
        this.audioEl.currentTime = Math.min(clamped, this.audioEl.duration);
      }
    } else {
      this.companionElapsed = clamped;
    }
  }

  nudgeOffset(deltaSec: number): number {
    this.offsetSec = Math.round((this.offsetSec + deltaSec) * 10) / 10;
    return this.offsetSec;
  }

  setVolume(val: number) {
    this.volume = Math.max(0, Math.min(1, val));
    const effective = this.volume * this.masterVolume;
    this.audioEl.volume = effective;
    this.syncPadVolume();
  }

  setMasterVolume(val: number) {
    this.masterVolume = Math.max(0, Math.min(1, val));
    this.setVolume(this.volume);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(0.72 * this.masterVolume, this.ctx.currentTime, 0.05);
    }
  }

  setSfxVolume(val: number) {
    this.sfxVolume = Math.max(0, Math.min(1, val));
  }

  setDefaultLyricOffset(sec: number) {
    this.defaultOffsetSec = Math.round(sec * 10) / 10;
    this.offsetSec = this.defaultOffsetSec;
  }

  getVolume(): number {
    return this.volume;
  }

  toggleEngineSfx(): boolean {
    this.sfxMuted = !this.sfxMuted;
    return !this.sfxMuted;
  }

  private stopMedia(_keepYoutubeAlive: boolean) {
    this.audioEl.pause();
    this.audioEl.removeAttribute('src');
    if (this.localObjectUrl) {
      URL.revokeObjectURL(this.localObjectUrl);
      this.localObjectUrl = null;
    }
  }

  private syncPadVolume() {
    if (this.musicPadGain && this.ctx) {
      const target = this.mode === 'demo' && this.playing ? 0.16 * this.volume : 0.0;
      this.musicPadGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.12);
    }
  }

  private triggerArpNote(hz: number) {
    if (!this.ctx || !this.masterGain || this.mode !== 'demo' || !this.playing) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz * 2, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.09 * this.volume, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.35);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 1.4);
  }

  update(dt: number, rpmNorm: number, speedRatio: number, rubbing: boolean, drivingActive: boolean): ActiveTrackState {
    if (this.playing && (this.mode === 'demo' || this.mode === 'companion')) {
      this.companionElapsed += dt;
      if (this.mode === 'demo' && this.companionElapsed > this.durationSec) {
        this.companionElapsed = 0;
      }
    }

    if (this.mode === 'demo' && this.playing && this.ctx && this.ctx.state === 'running') {
      this.arpTimer += dt;
      if (this.arpTimer >= 0.72) {
        this.arpTimer = 0;
        const note = this.activeChordHz[this.arpStep % this.activeChordHz.length];
        this.triggerArpNote(note);
        this.arpStep++;
      }
    }

    let rawTime = this.companionElapsed;
    if (this.mode === 'url' || this.mode === 'local') rawTime = this.audioEl.currentTime;

    const syncedTime = Math.max(0, rawTime + this.offsetSec);
    const activeIndex = findActiveLyricIndex(this.lyrics, syncedTime);
    const activeLine = activeIndex >= 0 ? this.lyrics[activeIndex].text : '';

    if (
      this.ctx &&
      this.engOsc1 &&
      this.engOsc2 &&
      this.engFilter &&
      this.engGain &&
      this.windFilter &&
      this.windGain
    ) {
      const now = this.ctx.currentTime;
      const activeMult = !this.sfxMuted && drivingActive ? this.sfxVolume : 0.0;
      const pitch = 56 + rpmNorm * 195;
      this.engOsc1.frequency.setTargetAtTime(pitch, now, 0.04);
      this.engOsc2.frequency.setTargetAtTime(pitch * 1.99, now, 0.04);
      this.engFilter.frequency.setTargetAtTime(210 + rpmNorm * 1450, now, 0.05);
      this.engGain.gain.setTargetAtTime((0.02 + rpmNorm * 0.045) * activeMult, now, 0.06);

      this.windFilter.frequency.setTargetAtTime(
        300 + speedRatio * 1550 + (rubbing ? 580 : 0),
        now,
        0.05
      );
      this.windGain.gain.setTargetAtTime(
        (0.008 + speedRatio * 0.08 + (rubbing ? 0.05 : 0)) * activeMult,
        now,
        0.05
      );
    }

    if (this.loadingActive) {
      if (this.loadingHideAt > 0 && performance.now() >= this.loadingHideAt) {
        this.loadingActive = false;
        this.loadingHideAt = 0;
      } else if (this.loadingHideAt === 0) {
        // Gentle creep while network resolves so bar feels responsive up to 92%
        const creepCap = Math.max(this.loadingTargetPct, 88);
        if (this.loadingDisplayPct < this.loadingTargetPct) {
          this.loadingDisplayPct = Math.min(this.loadingTargetPct, this.loadingDisplayPct + dt * 95);
        } else if (this.loadingDisplayPct < creepCap) {
          this.loadingDisplayPct = Math.min(creepCap, this.loadingDisplayPct + dt * 10);
        }
      }
    }

    return {
      title: this.title,
      artist: this.artist,
      mode: this.mode,
      playing: this.playing,
      offsetSec: this.offsetSec,
      currentTimeSec: syncedTime,
      durationSec: this.durationSec,
      lyrics: this.lyrics,
      activeIndex,
      activeLine,
      statusMessage: this.statusMessage,
      hasError: this.hasError,
      youtubeVisible: this.mode === 'youtube',
      loading: this.loadingActive,
      loadProgress: Math.round(Math.max(0, Math.min(100, this.loadingDisplayPct))),
      loadPhase: this.loadingPhase,
      loadingTitle: this.loadingTitle || this.title,
    };
  }
}
