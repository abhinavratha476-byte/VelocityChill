import { CAR_ASSETS } from '../config/assets.js';
import { MAP_LIST, type MapId } from '../config/maps.js';
import {
  APP_VERSION,
  GRAPHICS_PRESETS,
  type FoliageDensityLevel,
  type GraphicsSettings,
  type ResolutionScaleOption,
  type TouchControlsMode,
} from '../config/graphics.js';
import {
  DEMO_SONGS,
  QUICK_PLAY_QUERIES,
  extractLyricsFromTrack,
  extractYouTubeVideoId,
  fetchOpentuneLyricsApi,
  fetchYouTubeMetaApi,
  getLrclibByMetadata,
  searchLrclib,
  searchSongsUnified,
  searchYouTubeAudioApi,
} from '../audio/lrclibClient.js';
import { parseLrc } from '../audio/lrcParser.js';
import type { ActiveTrackState, MusicAndAudioEngine } from '../audio/musicPlayer.js';
import {
  clearAllOfflineTracks,
  deleteOfflineTrack,
  deletePlaylist,
  formatBytes,
  getAllOfflineTracks,
  getAllPlaylists,
  saveOfflineTrack,
  savePlaylist,
  type OfflineTrackRecord,
} from '../audio/offlineStore.js';
import {
  fetchUserYouTubePlaylists,
  fetchYouTubePlaylistTracks,
  getStoredGoogleClientId,
  getYtSession,
  setStoredGoogleClientId,
  signInWithGoogleYouTube,
  signOutYtAccount,
  type YtUserPlaylist,
} from '../audio/ytAuth.js';
import type { DriveTelemetry } from '../car/carPhysics.js';
import type { MenuCameraView } from '../car/cameraRig.js';
import type { FrameGenMode, FramePerfStats } from '../scene/atmosphere.js';

export interface UiCallbacks {
  onSelectMap: (id: MapId) => Promise<void> | void;
  onSelectCar: (id: string) => Promise<void>;
  onStartDrive: () => void;
  onApplyGraphics: (settings: GraphicsSettings) => void;
  onCycleFrameGen: () => FrameGenMode;
  onCycleCamera: () => string;
  onMenuViewChange: (view: MenuCameraView) => void;
  onTouchControlsChange: (mode: TouchControlsMode) => void;
}

const LYRIC_FONTS = [
  { id: 'coolvetica', label: 'Coolvetica (Default)', cls: 'font-coolvetica' },
  { id: 'bebas', label: 'Bebas Neue', cls: 'font-bebas' },
  { id: 'outfit', label: 'Outfit Modern', cls: 'font-outfit' },
  { id: 'playfair', label: 'Playfair Serif', cls: 'font-playfair' },
  { id: 'mono', label: 'JetBrains Mono', cls: 'font-mono' },
  { id: 'forza', label: 'Horizon Italic', cls: 'font-forza' },
] as const;

const FONT_STORAGE_KEY = 'velocity_chill_lyric_font';

export class MenuAndHudUI {
  public menuOpen = true;
  public hudHidden = false;
  private onLanding = true;
  private activeStep = 0;
  private selectedMap: MapId = 'winter';
  private selectedCar = CAR_ASSETS[0]?.id ?? '';
  private lastLyricText = '';
  private seekingMenu = false;
  private seekingHud = false;
  private ytUserStealth = false;
  private ytPlaylists: YtUserPlaylist[] = [];
  private activeSettingsTab: 'graphics' | 'sound' | 'yt' | 'about' | 'updates' = 'graphics';
  private readonly hudCache: Record<string, string> = {};

  private readonly landingEl = document.getElementById('landing-screen')!;
  private readonly overlay = document.getElementById('menu-overlay')!;
  private readonly hud = document.getElementById('hud')!;
  private readonly lyricEl = document.getElementById('lyric-line')!;
  private readonly speedEl = document.getElementById('speed-val')!;
  private readonly gearEl = document.getElementById('gear-val')!;
  private readonly rpmEl = document.getElementById('rpm-val')!;
  private readonly tachArcEl = document.getElementById('tach-rpm-arc')!;
  private readonly tachNeedleEl = document.getElementById('tach-needle')!;
  private readonly boostFillEl = document.getElementById('boost-fill')!;

  private readonly mpTitleEl = document.getElementById('mp-title')!;
  private readonly mpSubEl = document.getElementById('mp-sub')!;
  private readonly mpPlayBtn = document.getElementById('mp-play-btn')!;
  private readonly mpSeekEl = document.getElementById('mp-seek') as HTMLInputElement;
  private readonly hudCamBtn = document.getElementById('hud-cam-btn')!;

  private readonly bannerEl = document.getElementById('selected-song-banner')!;
  private readonly menuPlayerStatusEl = document.getElementById('menu-player-status')!;
  private readonly menuPlayBtn = document.getElementById('menu-play-btn')!;
  private readonly menuSeekBar = document.getElementById('menu-seek-bar') as HTMLInputElement;
  private readonly menuVolBar = document.getElementById('menu-vol-bar') as HTMLInputElement;
  private readonly mpVolBar = document.getElementById('mp-vol') as HTMLInputElement;
  private readonly resumeBtn = document.getElementById('menu-resume-btn')!;
  private readonly mapNoteEl = document.getElementById('map-loading-note')!;
  private readonly carNoteEl = document.getElementById('car-loading-note')!;
  private readonly qualityBtn = document.getElementById('menu-quality-btn')!;

  private readonly ytDockEl = document.getElementById('yt-dock')!;
  private readonly ytStealthBtn = document.getElementById('yt-stealth-btn')!;
  private readonly ytAccountStatusEl = document.getElementById('yt-account-status')!;
  private readonly ytLoginBtn = document.getElementById('yt-login-btn')!;
  private readonly offlineCountBadgeEl = document.getElementById('offline-count-badge')!;
  private readonly playlistsListEl = document.getElementById('playlists-list')!;

  private readonly menuFontSelect = document.getElementById('menu-font-select') as HTMLSelectElement;
  private readonly hudFontSelect = document.getElementById('hud-font-select') as HTMLSelectElement;
  private readonly fontPreviewEl = document.getElementById('font-live-preview')!;
  private readonly menuFgBtn = document.getElementById('menu-fg-btn')!;
  private readonly hudFgBtn = document.getElementById('hud-fg-btn')!;
  private readonly fpsPillEl = document.getElementById('hud-fps-pill')!;

  private readonly settingsModalEl = document.getElementById('settings-modal')!;
  private readonly settingsBodyEl = document.getElementById('settings-body')!;
  private readonly exitModalEl = document.getElementById('exit-modal')!;

  private readonly songLoadingPopupEl = document.getElementById('song-loading-popup')!;
  private readonly slpTitleEl = document.getElementById('slp-title')!;
  private readonly slpPhaseEl = document.getElementById('slp-phase')!;
  private readonly slpPctEl = document.getElementById('slp-pct')!;
  private readonly slpBarFillEl = document.getElementById('slp-bar-fill')!;

  private readonly audio: MusicAndAudioEngine;
  private graphics: GraphicsSettings;
  private readonly callbacks: UiCallbacks;
  private goStepFn: (step: number) => void = () => {};
  private syncGraphicsUiFn: () => void = () => {};

  constructor(audio: MusicAndAudioEngine, initialGraphics: GraphicsSettings, callbacks: UiCallbacks) {
    this.audio = audio;
    this.graphics = { ...initialGraphics };
    this.callbacks = callbacks;

    this.initLandingScreen();
    this.initTabsAndNav();
    this.initFontSelector();
    this.initSongStep();
    this.initMapCards();
    this.initCarCards();
    this.initGraphicsStep();
    this.initSettingsModal();
    this.initHudControls();

    this.syncAudioVolumesFromSettings();
    void this.refreshOfflineAndPlaylists();
    this.syncYtAuthHeader();
    this.callbacks.onMenuViewChange('landing');
  }

  private syncAudioVolumesFromSettings() {
    this.audio.setMasterVolume(this.graphics.masterVolume);
    this.audio.setVolume(this.graphics.musicVolume);
    this.audio.setSfxVolume(this.graphics.sfxVolume);
    this.audio.setDefaultLyricOffset(this.graphics.defaultLyricOffset);
    this.menuVolBar.value = String(this.graphics.musicVolume);
    this.mpVolBar.value = String(this.graphics.musicVolume);
  }

  private initLandingScreen() {
    document.getElementById('landing-play-btn')!.addEventListener('click', () => {
      this.audio.ensureAudioContext();
      this.showSetupMenu(0);
    });
    document.getElementById('landing-garage-btn')!.addEventListener('click', () => {
      this.audio.ensureAudioContext();
      this.showSetupMenu(2);
    });
    document.getElementById('landing-music-btn')!.addEventListener('click', () => {
      this.audio.ensureAudioContext();
      this.showSetupMenu(0);
    });
    document.getElementById('landing-about-btn')!.addEventListener('click', () => {
      this.openSettingsModal('about');
    });
    document.getElementById('landing-settings-btn')!.addEventListener('click', () => {
      this.openSettingsModal('graphics');
    });
    document.getElementById('landing-exit-btn')!.addEventListener('click', () => {
      this.exitModalEl.classList.remove('hidden');
    });
    document.getElementById('exit-cancel-btn')!.addEventListener('click', () => {
      this.exitModalEl.classList.add('hidden');
    });
    document.getElementById('exit-confirm-btn')!.addEventListener('click', () => {
      this.exitModalEl.classList.add('hidden');
      window.close();
    });
  }

  showLandingScreen() {
    this.onLanding = true;
    this.menuOpen = true;
    this.landingEl.classList.remove('hidden');
    this.overlay.classList.add('hidden');
    this.hud.classList.add('hidden');
    this.callbacks.onMenuViewChange('landing');
  }

  showSetupMenu(step = 0) {
    this.onLanding = false;
    this.menuOpen = true;
    this.landingEl.classList.add('hidden');
    this.overlay.classList.remove('hidden');
    this.hud.classList.add('hidden');
    this.goStepFn(step);
  }

  private initFontSelector() {
    for (const f of LYRIC_FONTS) {
      const opt1 = document.createElement('option');
      opt1.value = f.id;
      opt1.textContent = f.label;
      this.menuFontSelect.appendChild(opt1);

      const opt2 = document.createElement('option');
      opt2.value = f.id;
      opt2.textContent = f.label.replace(' (Default)', '');
      this.hudFontSelect.appendChild(opt2);
    }

    const applyFont = (fontId: string) => {
      const preset = LYRIC_FONTS.find((f) => f.id === fontId) ?? LYRIC_FONTS[0];
      for (const f of LYRIC_FONTS) {
        this.lyricEl.classList.remove(f.cls);
        this.fontPreviewEl.classList.remove(f.cls);
      }
      this.lyricEl.classList.add(preset.cls);
      this.fontPreviewEl.classList.add(preset.cls);
      this.menuFontSelect.value = preset.id;
      this.hudFontSelect.value = preset.id;
      try {
        localStorage.setItem(FONT_STORAGE_KEY, preset.id);
      } catch {
        // ignore storage quota
      }
    };

    let saved = 'coolvetica';
    try {
      saved = localStorage.getItem(FONT_STORAGE_KEY) || 'coolvetica';
    } catch {
      saved = 'coolvetica';
    }
    applyFont(saved);

    this.menuFontSelect.addEventListener('change', () => {
      applyFont(this.menuFontSelect.value);
      this.menuFontSelect.blur();
    });
    this.hudFontSelect.addEventListener('change', () => {
      applyFont(this.hudFontSelect.value);
      this.hudFontSelect.blur();
    });
  }

  private initTabsAndNav() {
    const tabs = document.querySelectorAll<HTMLButtonElement>('.step-tab');
    const panels = document.querySelectorAll<HTMLElement>('.step-panel');
    const prevBtn = document.getElementById('prev-step-btn')!;
    const nextBtn = document.getElementById('next-step-btn')!;
    const driveBtn = document.getElementById('drive-btn')!;

    const goStep = (step: number) => {
      this.activeStep = Math.max(0, Math.min(3, step));
      tabs.forEach((t, i) => t.classList.toggle('active', i === this.activeStep));
      panels.forEach((p, i) => p.classList.toggle('active', i === this.activeStep));
      this.overlay.classList.toggle('turntable-mode', this.activeStep === 2);
      prevBtn.classList.toggle('hidden', this.activeStep === 0);
      nextBtn.classList.toggle('hidden', this.activeStep === 3);
      driveBtn.classList.toggle('hidden', this.activeStep < 2);
      nextBtn.textContent =
        this.activeStep === 0
          ? 'NEXT: CHOOSE MAP \u2192'
          : this.activeStep === 1
            ? 'NEXT: CHOOSE CAR \u2192'
            : 'GRAPHICS \u2192';
      if (!this.onLanding) {
        this.callbacks.onMenuViewChange(this.activeStep === 2 ? 'showroom' : 'setup');
      }
    };
    this.goStepFn = goStep;

    tabs.forEach((t) => t.addEventListener('click', () => goStep(Number(t.dataset.step || 0))));
    prevBtn.addEventListener('click', () => goStep(this.activeStep - 1));
    nextBtn.addEventListener('click', () => goStep(this.activeStep + 1));
    driveBtn.addEventListener('click', () => this.closeMenuAndDrive());
    this.resumeBtn.addEventListener('click', () => this.closeMenuAndDrive());
    document.getElementById('menu-home-btn')!.addEventListener('click', () => this.showLandingScreen());
    document.getElementById('menu-settings-btn')!.addEventListener('click', () => this.openSettingsModal('graphics'));

    this.qualityBtn.addEventListener('click', () => this.goStepFn(3));

    const syncFgButtons = (mode: FrameGenMode) => {
      const on = mode !== 'off';
      this.graphics = { ...this.graphics, frameGenMode: mode };
      this.menuFgBtn.textContent = `FRAME GEN: ${mode.toUpperCase()}`;
      this.menuFgBtn.classList.toggle('fg-on', on);
      this.hudFgBtn.textContent = `FG: ${mode.toUpperCase()}`;
      this.hudFgBtn.classList.toggle('fg-on', on);
      this.syncGraphicsUiFn();
    };
    this.menuFgBtn.addEventListener('click', () => syncFgButtons(this.callbacks.onCycleFrameGen()));
    this.hudFgBtn.addEventListener('click', () => syncFgButtons(this.callbacks.onCycleFrameGen()));

    this.ytStealthBtn.addEventListener('click', () => {
      this.ytUserStealth = !this.ytUserStealth;
      this.ytStealthBtn.textContent = this.ytUserStealth ? 'SHOW VIDEO' : 'AUDIO ONLY';
    });
  }

  private syncYtAuthHeader() {
    const sess = getYtSession();
    if (sess) {
      this.ytAccountStatusEl.textContent = sess.email;
      this.ytLoginBtn.textContent = 'SYNC YT';
    } else {
      this.ytAccountStatusEl.textContent = 'Guest Mode';
      this.ytLoginBtn.textContent = 'YT SIGN IN';
    }
  }

  private async refreshOfflineAndPlaylists() {
    const [tracks, pls] = await Promise.all([getAllOfflineTracks(), getAllPlaylists()]);
    this.offlineCountBadgeEl.textContent = `${tracks.length} offline`;
    this.playlistsListEl.innerHTML = '';

    // 1. Virtual Offline Downloads playlist
    const offlineRow = document.createElement('button');
    offlineRow.type = 'button';
    offlineRow.className = 'track-item';
    offlineRow.innerHTML = `<div><div class="t-title">Offline Downloads</div><div class="t-sub">${tracks.length} saved tracks</div></div><span class="badge">OFFLINE</span>`;
    offlineRow.addEventListener('click', () => {
      if (tracks.length === 0) return;
      this.audio.loadOfflineTrack(tracks[0]);
    });
    this.playlistsListEl.appendChild(offlineRow);

    // 2. User Saved Playlists
    for (const pl of pls) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'track-item';
      btn.innerHTML = `<div><div class="t-title">${escapeHtml(pl.name)}</div><div class="t-sub">${pl.trackIds.length} tracks</div></div><span class="badge">LOCAL</span>`;
      btn.addEventListener('click', () => {
        const first = tracks.find((t) => pl.trackIds.includes(t.id));
        if (first) this.audio.loadOfflineTrack(first);
      });
      this.playlistsListEl.appendChild(btn);
    }

    // 3. Synced YouTube Account Playlists
    const sess = getYtSession();
    for (const ypl of this.ytPlaylists) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'track-item';
      btn.innerHTML = `<div><div class="t-title">${escapeHtml(ypl.title)}</div><div class="t-sub">${ypl.itemCount} YT tracks</div></div><span class="badge">YT MUSIC</span>`;
      btn.addEventListener('click', async () => {
        if (!sess) return;
        const items = await fetchYouTubePlaylistTracks(sess.accessToken, ypl.id);
        if (items[0]) {
          const cands = items.slice(0, 6).map((it, idx) => ({
            videoId: it.videoId,
            title: it.title,
            channel: it.artist,
            durationSec: 210,
            thumbnail: '',
            score: 100 - idx,
          }));
          this.audio.loadYouTubeQueue(cands, items[0].title, items[0].artist, [], 210);
        }
      });
      this.playlistsListEl.appendChild(btn);
    }
  }

  private initSongStep() {
    const quickHitsEl = document.getElementById('quick-hits')!;
    const demoList = document.getElementById('demo-list')!;
    const searchInput = document.getElementById('lrc-search-input') as HTMLInputElement;
    const searchBtn = document.getElementById('lrc-search-btn')!;
    const statusEl = document.getElementById('lrc-status')!;
    const resultsEl = document.getElementById('lrc-results')!;
    const streamInput = document.getElementById('stream-url-input') as HTMLInputElement;
    const streamBtn = document.getElementById('stream-load-btn')!;
    const dropZone = document.getElementById('drop-zone')!;
    const fileInput = document.getElementById('local-file-input') as HTMLInputElement;

    const setStatus = (msg: string, isError = false) => {
      statusEl.textContent = msg;
      statusEl.classList.toggle('error', isError);
    };

    this.ytLoginBtn.addEventListener('click', async () => {
      const existing = getYtSession();
      if (existing) {
        try {
          this.ytPlaylists = await fetchUserYouTubePlaylists(existing.accessToken);
          await this.refreshOfflineAndPlaylists();
          setStatus(`Synced ${this.ytPlaylists.length} YouTube playlists for ${existing.email}.`);
        } catch (err) {
          setStatus(`YT Sync error: ${(err as Error).message}`, true);
        }
        return;
      }
      if (!getStoredGoogleClientId()) {
        this.openSettingsModal('yt');
        return;
      }
      try {
        const sess = await signInWithGoogleYouTube();
        this.syncYtAuthHeader();
        this.ytPlaylists = await fetchUserYouTubePlaylists(sess.accessToken);
        await this.refreshOfflineAndPlaylists();
        setStatus(`Signed in as ${sess.email} (${this.ytPlaylists.length} playlists synced).`);
      } catch (err) {
        setStatus((err as Error).message, true);
      }
    });

    document.getElementById('save-offline-btn')!.addEventListener('click', async () => {
      const rec = await this.audio.buildOfflineRecordFromCurrent();
      await saveOfflineTrack(rec);
      await this.refreshOfflineAndPlaylists();
      setStatus(`Saved "${rec.title}" offline (${formatBytes(rec.sizeBytes)}).`);
    });

    document.getElementById('new-playlist-btn')!.addEventListener('click', async () => {
      const tracks = await getAllOfflineTracks();
      if (tracks.length === 0) {
        const rec = await this.audio.buildOfflineRecordFromCurrent();
        await saveOfflineTrack(rec);
        tracks.push(rec);
      }
      const pls = await getAllPlaylists();
      const name = `Chill Mix #${pls.length + 1}`;
      await savePlaylist({
        id: `pl-${Date.now().toString(36)}`,
        name,
        description: 'Custom Offline Playlist',
        trackIds: tracks.slice(0, 12).map((t) => t.id),
        createdAt: Date.now(),
      });
      await this.refreshOfflineAndPlaylists();
      setStatus(`Created playlist "${name}" (${Math.min(12, tracks.length)} tracks).`);
    });

    this.menuPlayBtn.addEventListener('click', () => {
      this.audio.togglePlay();
    });
    this.menuSeekBar.addEventListener('pointerdown', () => (this.seekingMenu = true));
    this.menuSeekBar.addEventListener('change', () => {
      this.audio.seek(parseFloat(this.menuSeekBar.value));
      this.seekingMenu = false;
      this.menuSeekBar.blur();
    });
    this.menuVolBar.addEventListener('input', () => {
      const v = parseFloat(this.menuVolBar.value);
      this.audio.setVolume(v);
      this.mpVolBar.value = String(v);
      this.graphics.musicVolume = v;
    });
    this.menuVolBar.addEventListener('change', () => this.menuVolBar.blur());

    DEMO_SONGS.forEach((song, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `track-item ${idx === 0 ? 'selected' : ''}`;
      btn.innerHTML = `<div><div class="t-title">${escapeHtml(song.title)}</div><div class="t-sub">${escapeHtml(song.artist)}</div></div><span class="badge">DEMO</span>`;
      btn.addEventListener('click', () => {
        demoList.querySelectorAll('.track-item').forEach((el) => el.classList.remove('selected'));
        btn.classList.add('selected');
        this.audio.ensureAudioContext();
        this.audio.loadDemo(song, true);
        setStatus(`Playing built-in synth: ${song.title}`);
      });
      demoList.appendChild(btn);
    });

    let quickPlayNonce = 0;

    const playDirectYouTubeUrl = (ytId: string, rawInput: string) => {
      const myNonce = ++quickPlayNonce;
      const candidates = [
        { videoId: ytId, title: `YouTube (${ytId})`, channel: 'YouTube Music', durationSec: 210, thumbnail: '', score: 100 },
      ];
      this.audio.beginExternalLoading(`YouTube (${ytId})`, 'Resolving track info...', 18);
      this.audio.loadYouTubeQueue(candidates, `Loading track...`, 'YouTube Music', [], 210);
      setStatus(`Resolving track info & synced lyrics (${ytId})...`);
      const hint = rawInput.replace(/https?:\/\/\S+/g, '').trim();
      void fetchYouTubeMetaApi(ytId).then(async (meta) => {
        if (myNonce !== quickPlayNonce) return;
        const resolvedTitle = meta?.title || hint || `YouTube (${ytId})`;
        const resolvedArtist = meta?.artist || 'YouTube Music';
        const resolvedDur = meta?.durationSec || 210;
        this.audio.updateTrackMetadata(resolvedTitle, resolvedArtist, resolvedDur);
        setStatus(`Streaming "${resolvedTitle}" — syncing lyrics...`);
        const lrcRes = await fetchOpentuneLyricsApi(ytId, resolvedTitle, resolvedArtist, resolvedDur);
        if (myNonce !== quickPlayNonce) return;
        if (lrcRes.lines.length > 0) {
          this.audio.setLyrics(lrcRes.lines);
          setStatus(`Playing "${resolvedTitle}" (${lrcRes.lines.length} ${lrcRes.source} lines).`);
        } else {
          setStatus(`Playing "${resolvedTitle}".`);
        }
      });
    };

    const runSearch = async (overrideQuery?: string) => {
      const q = (overrideQuery ?? searchInput.value).trim();
      if (!q) return;
      if (overrideQuery) searchInput.value = overrideQuery;
      this.audio.ensureAudioContext();

      const directYtId = extractYouTubeVideoId(q);
      if (directYtId) {
        playDirectYouTubeUrl(directYtId, q);
        return;
      }

      setStatus(`Searching "${q}" across OpenTune & LRCLIB...`);
      resultsEl.innerHTML = '';
      try {
        const songs = await searchSongsUnified(q);
        if (songs.length === 0) {
          setStatus('No matching songs found. Try another title/artist.', true);
          return;
        }
        setStatus(`Found ${songs.length} songs — play or save offline:`);
        for (const song of songs) {
          const wrap = document.createElement('div');
          wrap.className = 'track-row-wrap';

          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'track-item';
          const durStr = formatTime(song.durationSec);
          const lrcBadge = song.hasSyncedLrc
            ? 'SYNCED LRC'
            : song.lyrics.length > 0
              ? 'TEXT'
              : 'AUDIO';
          item.innerHTML = `<div><div class="t-title">${escapeHtml(song.title)}</div><div class="t-sub">${escapeHtml(song.artist)} &bull; ${durStr}</div></div><span class="badge">${lrcBadge}</span>`;
          item.addEventListener('click', () => {
            resultsEl.querySelectorAll('.track-item').forEach((el) => el.classList.remove('selected'));
            item.classList.add('selected');

            const streamUrl = streamInput.value.trim();
            if (streamUrl && !extractYouTubeVideoId(streamUrl)) {
              this.audio.loadStreamUrl(streamUrl, song.title, song.artist, song.lyrics, song.durationSec);
              setStatus(`Streaming "${song.title}" with ${song.lyrics.length} synced lines.`);
              return;
            }

            if (song.youtubeCandidates.length > 0) {
              this.audio.beginExternalLoading(song.title, 'Resolving audio stream...', 28);
              this.audio.loadYouTubeQueue(song.youtubeCandidates, song.title, song.artist, song.lyrics, song.durationSec);
              setStatus(
                song.lyrics.length > 0
                  ? `Playing "${song.title}" (${song.lyrics.length} synced lines).`
                  : `Playing "${song.title}"...`
              );
              return;
            }

            this.audio.beginExternalLoading(song.title, 'Matching audio stream...', 20);
            setStatus(`Matching audio for "${song.title}"...`);
            const specificQuery =
              song.artist && song.artist !== 'YouTube Audio' ? `${song.artist} ${song.title}` : song.title;
            void searchYouTubeAudioApi(specificQuery, song.durationSec).then((cands) => {
              this.audio.loadYouTubeQueue(cands, song.title, song.artist, song.lyrics, song.durationSec);
            });
          });

          const dlBtn = document.createElement('button');
          dlBtn.type = 'button';
          dlBtn.className = 'dl-btn';
          dlBtn.title = 'Save song & synced lyrics offline';
          dlBtn.textContent = '\u2193';
          dlBtn.addEventListener('click', async () => {
            const vid = song.youtubeCandidates[0]?.videoId;
            dlBtn.textContent = '...';
            let audioBlob: Blob | undefined;
            if (vid) {
              try {
                const streamRes = await fetch(`/api/music/stream?v=${encodeURIComponent(vid)}`);
                if (streamRes.ok) audioBlob = await streamRes.blob();
              } catch {
                // fallback to metadata + lyrics offline save
              }
            }
            const rec: OfflineTrackRecord = {
              id: `yt-${song.id}-${Date.now().toString(36)}`,
              title: song.title,
              artist: song.artist,
              durationSec: song.durationSec,
              sourceKind: audioBlob ? 'local' : 'youtube',
              videoId: vid,
              audioBlob,
              lyrics: song.lyrics,
              savedAt: Date.now(),
              sizeBytes: audioBlob ? audioBlob.size : JSON.stringify(song.lyrics).length + 256,
            };
            await saveOfflineTrack(rec);
            await this.refreshOfflineAndPlaylists();
            dlBtn.textContent = '\u2713';
            setStatus(`Saved "${song.title}" offline (${formatBytes(rec.sizeBytes)}).`);
          });

          wrap.appendChild(item);
          wrap.appendChild(dlBtn);
          resultsEl.appendChild(wrap);
        }
      } catch (err) {
        setStatus(`Music search error: ${(err as Error).message}`, true);
      }
    };

    for (const hit of QUICK_PLAY_QUERIES) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'quick-chip';
      chip.textContent = `${hit.label}`;
      chip.title = `Play ${hit.artist} - ${hit.label}`;
      chip.addEventListener('click', () => {
        const myNonce = ++quickPlayNonce;
        this.audio.ensureAudioContext();
        searchInput.value = hit.query;
        this.audio.beginExternalLoading(`${hit.label} — ${hit.artist}`, 'Searching OpenTune catalog...', 16);
        setStatus(`Finding "${hit.label}" via OpenTune...`);
        void (async () => {
          try {
            const songs = await searchSongsUnified(hit.query);
            if (myNonce !== quickPlayNonce) return;
            const normLbl = hit.label.toLowerCase();
            const best =
              songs.find((s) => s.youtubeCandidates.length > 0 && s.title.toLowerCase().includes(normLbl)) ||
              songs.find((s) => s.youtubeCandidates.length > 0) ||
              songs[0];
            if (best && best.youtubeCandidates.length > 0) {
              this.audio.beginExternalLoading(`${best.title} — ${best.artist}`, 'Loading audio stream...', 42);
              this.audio.loadYouTubeQueue(best.youtubeCandidates, best.title, best.artist, best.lyrics, best.durationSec);
              setStatus(
                best.lyrics.length > 0
                  ? `Playing "${best.title}" (${best.lyrics.length} synced lines).`
                  : `Playing "${best.title}" — fetching synced lyrics...`
              );
              return;
            }
          } catch {
            // fallback below
          }
          if (myNonce !== quickPlayNonce) return;
          const fallbackCands = hit.verifiedVideoIds.map((vid, idx) => ({
            videoId: vid,
            title: hit.label,
            channel: hit.artist,
            durationSec: hit.durationSec,
            thumbnail: '',
            score: 100 - idx,
          }));
          this.audio.loadYouTubeQueue(fallbackCands, hit.label, hit.artist, [], hit.durationSec);
        })();
      });
      quickHitsEl.appendChild(chip);
    }

    searchBtn.addEventListener('click', () => void runSearch());
    searchInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') void runSearch();
    });
    streamInput.addEventListener('keydown', (e) => e.stopPropagation());

    streamBtn.addEventListener('click', () => {
      const url = streamInput.value.trim();
      if (!url) return;
      this.audio.ensureAudioContext();
      const ytId = extractYouTubeVideoId(url);
      if (ytId) {
        playDirectYouTubeUrl(ytId, url);
        return;
      }
      this.audio.loadStreamUrl(url, 'Custom Audio Stream', 'Direct URL', [], 240);
      setStatus('Loading direct audio stream URL...');
    });

    const handleFiles = async (files: FileList | null) => {
      if (!files || files.length === 0) return;
      this.audio.ensureAudioContext();
      let audioFile: File | null = null;
      let lrcFile: File | null = null;
      for (const f of Array.from(files)) {
        if (f.name.toLowerCase().endsWith('.lrc')) lrcFile = f;
        else if (f.type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac)$/i.test(f.name)) audioFile = f;
      }

      if (lrcFile && !audioFile) {
        this.audio.setLyrics(parseLrc(await lrcFile.text()));
        setStatus(`Loaded manual lyrics from ${lrcFile.name}.`);
        return;
      }

      if (audioFile) {
        const base = audioFile.name.replace(/\.[^/.]+$/, '');
        const parts = base.split(' - ');
        const artist = parts.length > 1 ? parts[0].trim() : 'Local File';
        const title = parts.length > 1 ? parts.slice(1).join(' - ').trim() : base;
        let lyrics = lrcFile ? parseLrc(await lrcFile.text()) : [];

        this.audio.loadLocalFile(audioFile, title, artist, lyrics);

        if (lyrics.length === 0) {
          setStatus(`Playing ${audioFile.name} — searching LRCLIB for lyrics...`);
          try {
            const match =
              parts.length > 1
                ? await getLrclibByMetadata(title, artist)
                : (await searchLrclib(title))[0] ?? null;
            if (match) {
              lyrics = extractLyricsFromTrack(match);
              this.audio.setLyrics(lyrics);
              setStatus(`Auto-synced ${lyrics.length} lines from LRCLIB for "${match.trackName}".`);
            } else {
              setStatus(`Playing ${audioFile.name} (no LRCLIB match; drop a .lrc file anytime).`);
            }
          } catch {
            setStatus(`Playing ${audioFile.name}.`);
          }
        }
      }
    };

    dropZone.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => void handleFiles(fileInput.files));
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('dragover');
    });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('dragover');
      void handleFiles(e.dataTransfer?.files ?? null);
    });
  }

  private initMapCards() {
    const container = document.getElementById('map-cards')!;
    MAP_LIST.forEach((m) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `choice-card ${m.id === this.selectedMap ? 'selected' : ''}`;
      card.innerHTML = `
        <div class="card-swatch" style="background: linear-gradient(135deg, ${m.skyZenith}, ${m.skyHorizon}, ${m.fogColor});"></div>
        <div class="card-eyebrow">${escapeHtml(m.season)}</div>
        <div class="card-title">${escapeHtml(m.name)}</div>
        <div class="card-desc">${escapeHtml(m.description)}</div>
      `;
      card.addEventListener('click', async () => {
        this.selectedMap = m.id;
        container.querySelectorAll('.choice-card').forEach((c) => c.classList.remove('selected'));
        card.classList.add('selected');
        this.mapNoteEl.textContent = `Eroding terrain & scattering ${m.name} biome foliage...`;
        await this.callbacks.onSelectMap(m.id);
        this.mapNoteEl.textContent = `${m.name} active (${m.season}).`;
      });
      container.appendChild(card);
    });
  }

  private initCarCards() {
    const container = document.getElementById('car-cards')!;
    const badgeClass = document.getElementById('showroom-car-class')!;
    const badgeName = document.getElementById('showroom-car-name')!;
    const badgeStats = document.getElementById('showroom-car-stats')!;
    const accelBar = document.getElementById('stat-accel-bar')!;
    const accelVal = document.getElementById('stat-accel-val')!;
    const speedBar = document.getElementById('stat-speed-bar')!;
    const speedVal = document.getElementById('stat-speed-val')!;
    const handlingBar = document.getElementById('stat-handling-bar')!;
    const handlingVal = document.getElementById('stat-handling-val')!;
    const nitroBar = document.getElementById('stat-nitro-bar')!;
    const nitroVal = document.getElementById('stat-nitro-val')!;

    const updateBadge = (car: (typeof CAR_ASSETS)[number]) => {
      badgeClass.textContent = `${car.classLabel} \u2022 FREE`;
      badgeName.textContent = car.name;
      badgeStats.textContent = `${car.handling.topSpeedKmh} KM/H \u2022 ${car.hasBuiltInDriver ? 'Built-in Driver' : 'Driver Attached'}`;

      const h = car.handling;
      const pwrToWt = h.maxPowerKw / Math.max(600, h.massKg);
      const accelPct = Math.min(100, Math.max(36, Math.round((pwrToWt / 0.88) * 100)));
      const zeroToHundred = Math.max(2.15, Math.min(5.2, 4.4 - pwrToWt * 2.25));
      accelBar.style.width = `${accelPct}%`;
      accelVal.textContent = `${zeroToHundred.toFixed(2)} s`;

      const spdPct = Math.min(100, Math.max(40, Math.round((h.topSpeedKmh / 370) * 100)));
      speedBar.style.width = `${spdPct}%`;
      speedVal.textContent = `${h.topSpeedKmh} km/h`;

      const hndPct = Math.min(100, Math.max(40, Math.round((h.tireGripMu / 1.5) * 100)));
      handlingBar.style.width = `${hndPct}%`;
      handlingVal.textContent = `${h.tireGripMu.toFixed(2)} G`;

      const boostDelta = Math.max(15, h.boostSpeedKmh - h.topSpeedKmh);
      const nitroPct = Math.min(100, Math.max(38, Math.round((boostDelta / 45) * 100)));
      nitroBar.style.width = `${nitroPct}%`;
      nitroVal.textContent = `+${boostDelta} km/h`;
    };
    if (CAR_ASSETS[0]) updateBadge(CAR_ASSETS[0]);

    const cardEls: { car: (typeof CAR_ASSETS)[number]; el: HTMLButtonElement; clsKey: string }[] = [];
    const selectCarByObj = async (car: (typeof CAR_ASSETS)[number], cardEl: HTMLButtonElement) => {
      this.selectedCar = car.id;
      cardEls.forEach((c) => c.el.classList.toggle('selected', c.car.id === car.id));
      cardEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
      updateBadge(car);
      this.carNoteEl.textContent = `Loading ${car.name}...`;
      await this.callbacks.onSelectCar(car.id);
      this.carNoteEl.textContent = 'Drag 3D view to orbit \u2022 Scroll to zoom';
    };

    CAR_ASSETS.forEach((car) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `choice-card ${car.id === this.selectedCar ? 'selected' : ''}`;
      card.innerHTML = `
        <div class="card-swatch" style="background: linear-gradient(135deg, #161d28, ${car.accentColor});"></div>
        <div class="card-eyebrow">${escapeHtml(car.classLabel)}</div>
        <div class="card-title">${escapeHtml(car.name)}</div>
        <div class="card-desc">${car.handling.topSpeedKmh} KM/H</div>
      `;
      const clsUpper = car.classLabel.toUpperCase();
      const clsKey = clsUpper.includes('FORMULA')
        ? 'F1'
        : clsUpper.includes('HYPER')
          ? 'HYPER'
          : clsUpper.includes('SUPER')
            ? 'SUPER'
            : 'GT';
      card.addEventListener('click', () => void selectCarByObj(car, card));
      container.appendChild(card);
      cardEls.push({ car, el: card, clsKey });
    });

    const filterBtns = document.querySelectorAll<HTMLButtonElement>('#showroom-class-filters .asc-class-btn');
    let activeCls = 'ALL';
    filterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        activeCls = btn.dataset.cls || 'ALL';
        filterBtns.forEach((b) => b.classList.toggle('selected', b === btn));
        cardEls.forEach((c) => {
          const match = activeCls === 'ALL' || c.clsKey === activeCls;
          c.el.style.display = match ? '' : 'none';
        });
      });
    });

    const stepCar = (dir: number) => {
      const visible = cardEls.filter((c) => c.el.style.display !== 'none');
      if (visible.length === 0) return;
      const curIdx = Math.max(0, visible.findIndex((c) => c.car.id === this.selectedCar));
      const next = visible[(curIdx + dir + visible.length) % visible.length];
      void selectCarByObj(next.car, next.el);
    };
    document.getElementById('car-prev-arrow')?.addEventListener('click', () => stepCar(-1));
    document.getElementById('car-next-arrow')?.addEventListener('click', () => stepCar(1));

    container.addEventListener(
      'wheel',
      (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          e.preventDefault();
          container.scrollLeft += e.deltaY * 1.1;
        }
      },
      { passive: false }
    );
  }

  private initGraphicsStep() {
    const panel = document.getElementById('graphics-panel')!;
    panel.innerHTML = `
      <div class="gfx-presets-row" id="gfx-presets-row"></div>
      <div class="gfx-grid">
        <div class="gfx-card">
          <h3>Resolution &amp; Scaling</h3>
          <div class="gfx-field">
            <span class="field-label">Internal Resolution Scale</span>
            <div class="gfx-chips-row" id="gfx-res-row"></div>
          </div>
          <div class="gfx-field">
            <span class="field-label">Pixel Ratio Sharpness Cap</span>
            <div class="gfx-chips-row" id="gfx-dpr-row"></div>
          </div>
          <div class="gfx-field">
            <span class="field-label">Shadow Map Resolution</span>
            <div class="gfx-chips-row" id="gfx-shadowres-row"></div>
          </div>
          <div class="gfx-field">
            <span class="field-label">Instanced Foliage Density</span>
            <div class="gfx-chips-row" id="gfx-foliage-row"></div>
          </div>
          <div class="gfx-field">
            <span class="field-label">Frame Generation</span>
            <div class="gfx-chips-row" id="gfx-fg-row"></div>
          </div>
        </div>
        <div class="gfx-card">
          <h3>Visual Pipeline Features</h3>
          <div id="gfx-toggles-list"></div>
        </div>
      </div>
    `;

    const presetsMeta: { id: keyof typeof GRAPHICS_PRESETS; title: string; sub: string }[] = [
      { id: 'low', title: 'Low (Low-End)', sub: '65% res • Fog, sky & grading kept crisp' },
      { id: 'balanced', title: 'Balanced', sub: '1024 shadows • Auto-FPS scaler • Bloom' },
      { id: 'high', title: 'High', sub: '2048 shadows • 100% res • Full foliage' },
      { id: 'ultra', title: 'Ultra Realistic', sub: '4096 shadows • High IBL • Max specular' },
    ];

    const presetsRow = document.getElementById('gfx-presets-row')!;
    const resRow = document.getElementById('gfx-res-row')!;
    const dprRow = document.getElementById('gfx-dpr-row')!;
    const shadowResRow = document.getElementById('gfx-shadowres-row')!;
    const foliageRow = document.getElementById('gfx-foliage-row')!;
    const fgRow = document.getElementById('gfx-fg-row')!;
    const togglesList = document.getElementById('gfx-toggles-list')!;

    const commit = (next: GraphicsSettings) => {
      this.graphics = next;
      this.callbacks.onApplyGraphics(this.graphics);
      syncUi();
    };

    const makeChips = <T extends string | number>(
      host: HTMLElement,
      options: { value: T; label: string }[],
      onPick: (val: T) => void
    ) => {
      const buttons: { value: T; el: HTMLButtonElement }[] = [];
      for (const opt of options) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'gfx-chip';
        b.textContent = opt.label;
        b.addEventListener('click', () => onPick(opt.value));
        host.appendChild(b);
        buttons.push({ value: opt.value, el: b });
      }
      return buttons;
    };

    const presetButtons = presetsMeta.map((p) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gfx-preset-btn';
      btn.innerHTML = `<div class="gfx-preset-title">${p.title}</div><div class="gfx-preset-sub">${p.sub}</div>`;
      btn.addEventListener('click', () => {
        commit({
          ...this.graphics,
          ...GRAPHICS_PRESETS[p.id],
          frameGenMode: this.graphics.frameGenMode,
        });
      });
      presetsRow.appendChild(btn);
      return { id: p.id, el: btn };
    });

    const resButtons = makeChips<ResolutionScaleOption>(
      resRow,
      [
        { value: 0.5, label: '50%' },
        { value: 0.65, label: '65%' },
        { value: 0.75, label: '75%' },
        { value: 0.85, label: '85%' },
        { value: 1.0, label: '100%' },
      ],
      (val) => commit({ ...this.graphics, preset: 'custom', resolutionScale: val })
    );

    const dprButtons = makeChips<number>(
      dprRow,
      [
        { value: 0.75, label: '0.75x' },
        { value: 1.0, label: '1.0x' },
        { value: 1.5, label: '1.5x' },
        { value: 2.0, label: '2.0x' },
      ],
      (val) => commit({ ...this.graphics, preset: 'custom', maxDpr: val })
    );

    const shadowResButtons = makeChips<1024 | 2048 | 4096>(
      shadowResRow,
      [
        { value: 1024, label: '1024' },
        { value: 2048, label: '2048' },
        { value: 4096, label: '4096 Ultra' },
      ],
      (val) => commit({ ...this.graphics, preset: 'custom', shadows: true, shadowSize: val })
    );

    const foliageButtons = makeChips<FoliageDensityLevel>(
      foliageRow,
      [
        { value: 'low', label: 'Low' },
        { value: 'med', label: 'Med' },
        { value: 'high', label: 'High' },
        { value: 'ultra', label: 'Ultra' },
      ],
      (val) => commit({ ...this.graphics, preset: 'custom', foliageDensity: val })
    );

    const fgButtons = makeChips<FrameGenMode>(
      fgRow,
      [
        { value: 'auto', label: 'Auto' },
        { value: '2x', label: '2X' },
        { value: 'off', label: 'Off' },
      ],
      (val) => commit({ ...this.graphics, frameGenMode: val })
    );

    type BoolKey = 'autoFpsScale' | 'shadows' | 'volumetrics' | 'bloom' | 'weatherParticles' | 'iblReflections';
    const toggleDefs: { key: BoolKey; label: string; hint: string }[] = [
      { key: 'autoFpsScale', label: 'Auto-FPS Dynamic Scaler', hint: 'Gently scales resolution (75%–100%) to hold 60 FPS' },
      { key: 'shadows', label: 'Dynamic PCF Soft Shadows', hint: 'Real-time terrain, car & tree shadows' },
      { key: 'volumetrics', label: 'Volumetric Lights & God Rays', hint: 'Headlight fog cones & sun/moon shafts' },
      { key: 'bloom', label: 'Emissive Bloom', hint: 'Soft glow on brake lights, crystals & reflectors' },
      { key: 'weatherParticles', label: 'Weather Particles', hint: 'Falling snow, rain streaks, sand dust & embers' },
      { key: 'iblReflections', label: 'Sky IBL Reflections', hint: 'PMREM reflections on car paint & wet asphalt' },
    ];

    const toggleRows = toggleDefs.map((def) => {
      const row = document.createElement('div');
      row.className = 'gfx-toggle-row';
      row.innerHTML = `<div class="gfx-toggle-meta"><div class="gfx-toggle-label">${def.label}</div><div class="gfx-toggle-hint">${def.hint}</div></div>`;
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'gfx-switch';
      sw.setAttribute('role', 'switch');
      sw.innerHTML = '<span class="gfx-switch-knob"></span><span class="gfx-switch-txt">ON</span>';
      sw.addEventListener('click', () => {
        commit({
          ...this.graphics,
          preset: 'custom',
          [def.key]: !this.graphics[def.key],
        });
      });
      row.appendChild(sw);
      togglesList.appendChild(row);
      return { key: def.key, el: sw };
    });

    const syncUi = () => {
      presetButtons.forEach((b) => b.el.classList.toggle('selected', b.id === this.graphics.preset));
      resButtons.forEach((b) => b.el.classList.toggle('selected', b.value === this.graphics.resolutionScale));
      dprButtons.forEach((b) => b.el.classList.toggle('selected', b.value === this.graphics.maxDpr));
      shadowResButtons.forEach((b) => b.el.classList.toggle('selected', b.value === this.graphics.shadowSize));
      foliageButtons.forEach((b) => b.el.classList.toggle('selected', b.value === this.graphics.foliageDensity));
      fgButtons.forEach((b) => b.el.classList.toggle('selected', b.value === this.graphics.frameGenMode));
      toggleRows.forEach((t) => {
        const on = this.graphics[t.key];
        t.el.classList.toggle('on', on);
        t.el.setAttribute('aria-checked', String(on));
        const txt = t.el.querySelector('.gfx-switch-txt');
        if (txt) txt.textContent = on ? 'ON' : 'OFF';
      });
      const label = this.graphics.preset === 'ultra' ? 'ULTRA REALISTIC' : this.graphics.preset.toUpperCase();
      this.qualityBtn.textContent = `PRESET: ${label}`;
      const fgOn = this.graphics.frameGenMode !== 'off';
      this.menuFgBtn.textContent = `FRAME GEN: ${this.graphics.frameGenMode.toUpperCase()}`;
      this.menuFgBtn.classList.toggle('fg-on', fgOn);
      this.hudFgBtn.textContent = `FG: ${this.graphics.frameGenMode.toUpperCase()}`;
      this.hudFgBtn.classList.toggle('fg-on', fgOn);
    };

    this.syncGraphicsUiFn = syncUi;
    syncUi();
  }

  private initSettingsModal() {
    document.getElementById('settings-close-btn')!.addEventListener('click', () => {
      this.settingsModalEl.classList.add('hidden');
    });
    const tabBtns = this.settingsModalEl.querySelectorAll<HTMLButtonElement>('.settings-tab');
    tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = (btn.dataset.stab || 'graphics') as typeof this.activeSettingsTab;
        this.openSettingsModal(tab);
      });
    });
  }

  openSettingsModal(tab: 'graphics' | 'sound' | 'yt' | 'about' | 'updates') {
    this.activeSettingsTab = tab;
    this.settingsModalEl.classList.remove('hidden');
    this.settingsModalEl.querySelectorAll<HTMLButtonElement>('.settings-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.stab === tab);
    });
    void this.renderSettingsTab(tab);
  }

  private async renderSettingsTab(tab: 'graphics' | 'sound' | 'yt' | 'about' | 'updates') {
    const body = this.settingsBodyEl;
    body.innerHTML = '';

    if (tab === 'graphics') {
      const info = document.createElement('div');
      info.className = 'about-credits-card';
      info.innerHTML = `
        <h3>Graphics Settings</h3>
        <p style="margin:0 0 10px;">Current Preset: <strong>${this.graphics.preset.toUpperCase()}</strong> &bull; Scale: <strong>${Math.round(this.graphics.resolutionScale * 100)}%</strong> &bull; Auto-FPS Scaler: <strong>${this.graphics.autoFpsScale ? 'ON' : 'OFF'}</strong></p>
        <div class="gfx-chips-row" id="modal-preset-chips"></div>
      `;
      body.appendChild(info);
      const chipHost = info.querySelector('#modal-preset-chips')!;
      (['low', 'balanced', 'high', 'ultra'] as const).forEach((p) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `gfx-chip ${this.graphics.preset === p ? 'selected' : ''}`;
        b.textContent = p === 'ultra' ? 'Ultra Realistic' : p.toUpperCase();
        b.addEventListener('click', () => {
          this.graphics = { ...this.graphics, ...GRAPHICS_PRESETS[p], frameGenMode: this.graphics.frameGenMode };
          this.callbacks.onApplyGraphics(this.graphics);
          this.syncGraphicsUiFn();
          void this.renderSettingsTab('graphics');
        });
        chipHost.appendChild(b);
      });
      const openFullBtn = document.createElement('button');
      openFullBtn.type = 'button';
      openFullBtn.className = 'fh-action-btn';
      openFullBtn.textContent = 'OPEN FULL GRAPHICS TUNING TAB';
      openFullBtn.addEventListener('click', () => {
        this.settingsModalEl.classList.add('hidden');
        this.showSetupMenu(3);
      });
      body.appendChild(openFullBtn);
      return;
    }

    if (tab === 'sound') {
      const soundShell = document.createElement('div');
      soundShell.className = 'asphalt-sound-shell';
      const slidersCol = document.createElement('div');
      slidersCol.className = 'asphalt-sound-sliders';
      const ringWrap = document.createElement('div');
      ringWrap.className = 'asphalt-vol-ring-card';

      const pct = Math.round(this.graphics.masterVolume * 100);
      const circ = 2 * Math.PI * 42;
      ringWrap.innerHTML = `
        <svg viewBox="0 0 100 100" class="asphalt-ring-svg">
          <circle cx="50" cy="50" r="42" class="asphalt-ring-bg" />
          <circle id="asphalt-vol-arc" cx="50" cy="50" r="42" class="asphalt-ring-fill"
            stroke-dasharray="${((pct / 100) * circ).toFixed(1)} ${circ.toFixed(1)}"
            transform="rotate(-90 50 50)" />
        </svg>
        <div class="asphalt-ring-text">
          <span>VOLUME:</span>
          <strong id="asphalt-vol-pct">${pct}%</strong>
        </div>
      `;

      const updateRing = (v: number) => {
        const p = Math.round(v * 100);
        const arc = ringWrap.querySelector('#asphalt-vol-arc');
        const txt = ringWrap.querySelector('#asphalt-vol-pct');
        if (arc) arc.setAttribute('stroke-dasharray', `${((p / 100) * circ).toFixed(1)} ${circ.toFixed(1)}`);
        if (txt) txt.textContent = `${p}%`;
      };

      const makeSlider = (label: string, val: number, onChange: (v: number) => void) => {
        const row = document.createElement('div');
        row.className = 'settings-slider-row asphalt-amber-slider';
        const lbl = document.createElement('span');
        lbl.textContent = `${label} (${Math.round(val * 100)}%)`;
        const inp = document.createElement('input');
        inp.type = 'range';
        inp.min = '0';
        inp.max = '1';
        inp.step = '0.02';
        inp.value = String(val);
        inp.addEventListener('input', () => {
          const v = parseFloat(inp.value);
          lbl.textContent = `${label} (${Math.round(v * 100)}%)`;
          onChange(v);
        });
        row.append(lbl, inp);
        slidersCol.appendChild(row);
      };

      makeSlider('MASTER', this.graphics.masterVolume, (v) => {
        this.graphics.masterVolume = v;
        this.audio.setMasterVolume(v);
        updateRing(v);
        this.callbacks.onApplyGraphics(this.graphics);
      });
      makeSlider('MUSIC', this.graphics.musicVolume, (v) => {
        this.graphics.musicVolume = v;
        this.audio.setVolume(v);
        this.menuVolBar.value = String(v);
        this.mpVolBar.value = String(v);
        this.callbacks.onApplyGraphics(this.graphics);
      });
      makeSlider('SFX & ENGINE', this.graphics.sfxVolume, (v) => {
        this.graphics.sfxVolume = v;
        this.audio.setSfxVolume(v);
        this.callbacks.onApplyGraphics(this.graphics);
      });

      soundShell.append(slidersCol, ringWrap);
      body.appendChild(soundShell);

      const tcRow = document.createElement('div');
      tcRow.className = 'settings-slider-row';
      tcRow.innerHTML = '<span>On-Screen Touch Controls (Tablet &amp; Phone)</span><div class="gfx-chips-row" id="tc-chips"></div>';
      body.appendChild(tcRow);
      const tcHost = tcRow.querySelector('#tc-chips')!;
      (['auto', 'on', 'off'] as const).forEach((m) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `gfx-chip ${this.graphics.touchControls === m ? 'selected' : ''}`;
        b.textContent = m.toUpperCase();
        b.addEventListener('click', () => {
          this.graphics.touchControls = m;
          this.callbacks.onApplyGraphics(this.graphics);
          this.callbacks.onTouchControlsChange(m);
          void this.renderSettingsTab('sound');
        });
        tcHost.appendChild(b);
      });
      return;
    }

    if (tab === 'yt') {
      const sess = getYtSession();
      const ytCard = document.createElement('div');
      ytCard.className = 'gfx-card';
      ytCard.innerHTML = `
        <h3>YouTube / Gmail Account</h3>
        <div class="status-note">${sess ? `Signed in as <strong>${escapeHtml(sess.email)}</strong>` : 'Not signed in — enter a Google OAuth Web Client ID to sync your YouTube Music playlists.'}</div>
        <div class="search-row">
          <input id="oauth-cid-input" type="text" placeholder="Google OAuth 2.0 Client ID (optional)" value="${escapeHtml(getStoredGoogleClientId())}" />
          <button id="oauth-action-btn" class="fh-action-btn" type="button">${sess ? 'SIGN OUT' : 'SIGN IN'}</button>
        </div>
      `;
      body.appendChild(ytCard);

      const cidInput = ytCard.querySelector('#oauth-cid-input') as HTMLInputElement;
      const authBtn = ytCard.querySelector('#oauth-action-btn')!;
      authBtn.addEventListener('click', async () => {
        if (getYtSession()) {
          signOutYtAccount();
          this.ytPlaylists = [];
          this.syncYtAuthHeader();
          await this.refreshOfflineAndPlaylists();
          void this.renderSettingsTab('yt');
          return;
        }
        try {
          setStoredGoogleClientId(cidInput.value);
          const s = await signInWithGoogleYouTube(cidInput.value);
          this.syncYtAuthHeader();
          this.ytPlaylists = await fetchUserYouTubePlaylists(s.accessToken);
          await this.refreshOfflineAndPlaylists();
          void this.renderSettingsTab('yt');
        } catch (err) {
          alert((err as Error).message);
        }
      });

      // Default lyric sync offset
      const offRow = document.createElement('div');
      offRow.className = 'settings-slider-row';
      offRow.innerHTML = `<span>Default Lyric Offset (${this.graphics.defaultLyricOffset >= 0 ? '+' : ''}${this.graphics.defaultLyricOffset.toFixed(1)}s)</span>`;
      const offInp = document.createElement('input');
      offInp.type = 'range';
      offInp.min = '-2';
      offInp.max = '2';
      offInp.step = '0.1';
      offInp.value = String(this.graphics.defaultLyricOffset);
      offInp.addEventListener('input', () => {
        const v = parseFloat(offInp.value);
        this.graphics.defaultLyricOffset = v;
        this.audio.setDefaultLyricOffset(v);
        this.callbacks.onApplyGraphics(this.graphics);
        offRow.querySelector('span')!.textContent = `Default Lyric Offset (${v >= 0 ? '+' : ''}${v.toFixed(1)}s)`;
      });
      offRow.appendChild(offInp);
      body.appendChild(offRow);

      // Offline Downloads Storage Manager
      const tracks = await getAllOfflineTracks();
      const totalBytes = tracks.reduce((sum, t) => sum + t.sizeBytes, 0);
      const offCard = document.createElement('div');
      offCard.className = 'gfx-card';
      offCard.innerHTML = `
        <div class="pl-header">
          <h3>Offline Songs (${tracks.length} &bull; ${formatBytes(totalBytes)})</h3>
          <button id="clear-offline-btn" class="ot-mini-btn" type="button">CLEAR ALL</button>
        </div>
        <div id="mgr-offline-list" class="results-list"></div>
      `;
      body.appendChild(offCard);
      offCard.querySelector('#clear-offline-btn')!.addEventListener('click', async () => {
        await clearAllOfflineTracks();
        await this.refreshOfflineAndPlaylists();
        void this.renderSettingsTab('yt');
      });
      const listEl = offCard.querySelector('#mgr-offline-list')!;
      for (const tr of tracks) {
        const wrap = document.createElement('div');
        wrap.className = 'track-row-wrap';
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'track-item';
        row.innerHTML = `<div><div class="t-title">${escapeHtml(tr.title)}</div><div class="t-sub">${escapeHtml(tr.artist)} &bull; ${formatBytes(tr.sizeBytes)}</div></div><span class="badge">PLAY</span>`;
        row.addEventListener('click', () => this.audio.loadOfflineTrack(tr));
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'dl-btn';
        del.textContent = '\u2715';
        del.addEventListener('click', async () => {
          await deleteOfflineTrack(tr.id);
          await this.refreshOfflineAndPlaylists();
          void this.renderSettingsTab('yt');
        });
        wrap.append(row, del);
        listEl.appendChild(wrap);
      }

      const pls = await getAllPlaylists();
      if (pls.length > 0) {
        const plCard = document.createElement('div');
        plCard.className = 'gfx-card';
        plCard.innerHTML = '<h3>Saved Playlists</h3><div id="mgr-pl-list" class="results-list"></div>';
        body.appendChild(plCard);
        const plHost = plCard.querySelector('#mgr-pl-list')!;
        for (const pl of pls) {
          const wrap = document.createElement('div');
          wrap.className = 'track-row-wrap';
          const row = document.createElement('div');
          row.className = 'track-item';
          row.innerHTML = `<div><div class="t-title">${escapeHtml(pl.name)}</div><div class="t-sub">${pl.trackIds.length} tracks</div></div>`;
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'dl-btn';
          del.textContent = '\u2715';
          del.addEventListener('click', async () => {
            await deletePlaylist(pl.id);
            await this.refreshOfflineAndPlaylists();
            void this.renderSettingsTab('yt');
          });
          wrap.append(row, del);
          plHost.appendChild(wrap);
        }
      }
      return;
    }

    if (tab === 'about') {
      const card = document.createElement('div');
      card.className = 'about-credits-card';
      card.innerHTML = `
        <h3>Velocity Chill &bull; v${APP_VERSION}</h3>
        <p style="margin:0 0 10px;">
          A chill, cinematic, atmospheric 3D scenic driving game built with Three.js, TypeScript, procedural terrain erosion,
          triplanar shaders, instanced biome foliage, real .glb vehicles, and synced LRCLIB + OpenTune music playback.
        </p>
        <p style="margin:0 0 6px;"><strong>Studio:</strong> KuroByte Studios</p>
        <p style="margin:0 0 6px;"><strong>Made by:</strong> Abhinav Ratha</p>
        <p style="margin:0;"><strong>Idea Help / Tester:</strong> Adarsh Kumar</p>
      `;
      body.appendChild(card);
      return;
    }

    if (tab === 'updates') {
      const card = document.createElement('div');
      card.className = 'gfx-card';
      card.innerHTML = `
        <h3>Game Update Checker (Current: v${APP_VERSION})</h3>
        <div class="status-note">Connected repository: <strong>abhinavratha476-byte/VelocityChill</strong> (Private)</div>
        <div class="search-row">
          <input id="update-url-input" type="url" value="${escapeHtml(this.graphics.updateCheckUrl)}" />
          <button id="check-update-btn" class="fh-action-btn" type="button">CHECK NOW</button>
        </div>
        <div class="search-row">
          <input id="update-token-input" type="password" placeholder="Optional GitHub Read Token (needed only for private repo API check)" />
          <a class="fh-pill-btn" style="text-decoration:none;display:inline-flex;align-items:center;" href="https://github.com/abhinavratha476-byte/VelocityChill/releases" target="_blank" rel="noopener">OPEN RELEASES</a>
        </div>
        <div id="update-status" class="status-note">Checks GitHub Releases (or tags) against v${APP_VERSION}.</div>
      `;
      body.appendChild(card);
      const urlInp = card.querySelector('#update-url-input') as HTMLInputElement;
      const tokInp = card.querySelector('#update-token-input') as HTMLInputElement;
      const stEl = card.querySelector('#update-status')!;
      card.querySelector('#check-update-btn')!.addEventListener('click', async () => {
        const url = urlInp.value.trim();
        const tok = tokInp.value.trim();
        this.graphics.updateCheckUrl = url;
        this.callbacks.onApplyGraphics(this.graphics);
        stEl.textContent = 'Checking GitHub for updates...';
        try {
          const hdrs: Record<string, string> = { Accept: 'application/vnd.github+json' };
          if (tok) hdrs.Authorization = `Bearer ${tok}`;
          let res = await fetch(url, { headers: hdrs });
          if (res.status === 404 && url.endsWith('/releases/latest')) {
            // Fallback to repository tags when no formal release has been published yet
            const tagsUrl = url.replace(/\/releases\/latest$/, '/tags');
            res = await fetch(tagsUrl, { headers: hdrs });
          }
          if (res.status === 404 || res.status === 401) {
            stEl.textContent = 'Repository is private or no release tag is published yet — open Releases or enter a read-only GitHub token.';
            return;
          }
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const rawJson = (await res.json()) as
            | { tag_name?: string; version?: string; name?: string }
            | Array<{ name?: string }>;
          const rawVer = Array.isArray(rawJson)
            ? rawJson[0]?.name || ''
            : rawJson.tag_name || rawJson.version || rawJson.name || '';
          const latest = rawVer.replace(/^v/i, '').trim();
          if (!latest) throw new Error('No release version or tag found yet.');
          if (latest === APP_VERSION) {
            stEl.textContent = `You are on the latest version (v${APP_VERSION}).`;
          } else {
            stEl.textContent = `New version available: v${latest} (current: v${APP_VERSION}).`;
          }
        } catch (err) {
          stEl.textContent = `Update check failed: ${(err as Error).message}`;
        }
      });
    }
  }

  private initHudControls() {
    this.mpPlayBtn.addEventListener('click', () => {
      this.audio.togglePlay();
      this.mpPlayBtn.blur();
    });
    this.mpSeekEl.addEventListener('pointerdown', () => (this.seekingHud = true));
    this.mpSeekEl.addEventListener('change', () => {
      this.audio.seek(parseFloat(this.mpSeekEl.value));
      this.seekingHud = false;
      this.mpSeekEl.blur();
    });
    document.getElementById('mp-nudge-back')!.addEventListener('click', () => this.audio.nudgeOffset(-0.5));
    document.getElementById('mp-nudge-fwd')!.addEventListener('click', () => this.audio.nudgeOffset(0.5));
    this.mpVolBar.addEventListener('input', () => {
      const v = parseFloat(this.mpVolBar.value);
      this.audio.setVolume(v);
      this.menuVolBar.value = String(v);
      this.graphics.musicVolume = v;
    });
    this.mpVolBar.addEventListener('change', () => this.mpVolBar.blur());

    this.hudCamBtn.addEventListener('click', () => {
      this.hudCamBtn.textContent = this.callbacks.onCycleCamera();
    });
    document.getElementById('hud-menu-btn')!.addEventListener('click', () => this.openMenu());
    document.getElementById('hud-hide-btn')!.addEventListener('click', () => this.toggleHudVisibility());
  }

  openMenu() {
    this.onLanding = false;
    this.menuOpen = true;
    this.resumeBtn.classList.remove('hidden');
    this.landingEl.classList.add('hidden');
    this.overlay.classList.remove('hidden');
    this.hud.classList.add('hidden');
    this.callbacks.onMenuViewChange(this.activeStep === 2 ? 'showroom' : 'setup');
  }

  closeMenuAndDrive() {
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.audio.ensureAudioContext();
    this.onLanding = false;
    this.menuOpen = false;
    this.landingEl.classList.add('hidden');
    this.overlay.classList.add('hidden');
    if (!this.hudHidden) this.hud.classList.remove('hidden');
    this.callbacks.onStartDrive();
  }

  toggleMenu() {
    if (this.onLanding) return;
    if (this.menuOpen) this.closeMenuAndDrive();
    else this.openMenu();
  }

  toggleHudVisibility() {
    this.hudHidden = !this.hudHidden;
    if (!this.menuOpen) {
      this.hud.classList.toggle('hidden', this.hudHidden);
    }
  }

  setCameraLabel(label: string) {
    this.hudCamBtn.textContent = label;
  }

  private setCachedText(key: string, el: HTMLElement, text: string) {
    if (this.hudCache[key] !== text) {
      this.hudCache[key] = text;
      el.textContent = text;
    }
  }

  updateHud(telemetry: DriveTelemetry, track: ActiveTrackState, perf: FramePerfStats) {
    const fgTag =
      perf.mode === 'off'
        ? 'NATIVE'
        : perf.synthesizedActive
          ? `FG ${perf.mode.toUpperCase()} ON`
          : `FG ${perf.mode.toUpperCase()}`;
    this.setCachedText('fps', this.fpsPillEl, `${perf.fps} FPS \u2022 ${fgTag}`);
    this.fpsPillEl.classList.toggle('fg-active', perf.synthesizedActive);

    this.setCachedText('spd', this.speedEl, String(telemetry.speedKmh));
    this.setCachedText('gear', this.gearEl, String(telemetry.gear));
    this.setCachedText('rpm', this.rpmEl, `${telemetry.rpm} RPM`);

    const maxArc = 369;
    const arcLen = Math.max(0, telemetry.rpmNorm * maxArc).toFixed(1);
    if (this.hudCache.arc !== arcLen) {
      this.hudCache.arc = arcLen;
      this.tachArcEl.setAttribute('stroke-dasharray', `${arcLen} 553`);
    }
    const needleDeg = (-120 + telemetry.rpmNorm * 240).toFixed(1);
    if (this.hudCache.needle !== needleDeg) {
      this.hudCache.needle = needleDeg;
      this.tachNeedleEl.setAttribute('transform', `rotate(${needleDeg} 110 110)`);
    }
    const boostStr = telemetry.boostCharge.toFixed(2);
    if (this.hudCache.boost !== boostStr) {
      this.hudCache.boost = boostStr;
      this.boostFillEl.style.transform = `scaleX(${boostStr})`;
    }

    const playGlyph = track.playing ? '&#9646;&#9646;' : '&#9654;';
    if (this.hudCache.play !== playGlyph) {
      this.hudCache.play = playGlyph;
      this.mpPlayBtn.innerHTML = playGlyph;
      this.menuPlayBtn.innerHTML = playGlyph;
    }
    this.setCachedText('banner', this.bannerEl, `${track.title} \u2014 ${track.artist}`);
    if (this.menuOpen) {
      this.setCachedText(
        'mstat',
        this.menuPlayerStatusEl,
        `${track.statusMessage} \u2022 ${formatTime(track.currentTimeSec)} / ${formatTime(track.durationSec)}`
      );
      this.menuPlayerStatusEl.style.color = track.hasError ? '#ff6b7d' : '';
    }

    this.ytDockEl.classList.toggle('hidden', !track.youtubeVisible);
    const hideYoutubeVisual =
      this.ytUserStealth || this.onLanding || !this.menuOpen || this.activeStep !== 0;
    this.ytDockEl.classList.toggle('audio-stealth', hideYoutubeVisual);

    const dur = Math.max(1, track.durationSec);
    if (!this.seekingMenu && this.menuOpen) {
      this.menuSeekBar.max = String(dur);
      this.menuSeekBar.value = String(Math.min(dur, track.currentTimeSec));
    }
    if (!this.seekingHud && !this.menuOpen) {
      this.mpSeekEl.max = String(dur);
      this.mpSeekEl.value = String(Math.min(dur, track.currentTimeSec));
    }

    this.setCachedText('mptitle', this.mpTitleEl, track.title);
    const offSign = track.offsetSec >= 0 ? '+' : '';
    const modeLabel =
      track.mode === 'youtube'
        ? 'YouTube'
        : track.mode === 'companion'
          ? 'Companion'
          : track.mode === 'demo'
            ? 'Demo'
            : track.mode === 'local'
              ? 'Local'
              : 'URL';
    this.setCachedText(
      'mpsub',
      this.mpSubEl,
      `${modeLabel} \u2022 ${formatTime(track.currentTimeSec)} \u2022 Offset ${offSign}${track.offsetSec.toFixed(1)}s`
    );

    if (track.activeLine !== this.lastLyricText) {
      this.lastLyricText = track.activeLine;
      if (!track.activeLine) {
        this.lyricEl.classList.remove('visible');
      } else {
        this.lyricEl.classList.remove('visible');
        requestAnimationFrame(() => {
          this.lyricEl.textContent = track.activeLine;
          this.lyricEl.classList.add('visible');
        });
      }
    }

    const showLoadStr = track.loading ? '1' : '0';
    if (this.hudCache.slpVis !== showLoadStr) {
      this.hudCache.slpVis = showLoadStr;
      this.songLoadingPopupEl.classList.toggle('hidden', !track.loading);
    }
    if (track.loading) {
      this.setCachedText('slpT', this.slpTitleEl, track.loadingTitle);
      this.setCachedText('slpP', this.slpPhaseEl, track.loadPhase);
      this.setCachedText('slpPct', this.slpPctEl, `${track.loadProgress}%`);
      const scaleVal = (Math.max(0, Math.min(100, track.loadProgress)) / 100).toFixed(3);
      if (this.hudCache.slpBar !== scaleVal) {
        this.hudCache.slpBar = scaleVal;
        this.slpBarFillEl.style.transform = `scaleX(${scaleVal})`;
      }
    }
  }
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem}`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
}
