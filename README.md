# Velocity Chill

A chill, atmospheric 3D scenic driving game built with **Vite + TypeScript + Three.js**, structured to wrap cleanly in **Tauri** as a standalone Windows desktop `.exe`.

## Run Locally

```bash
cd web
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

For strict TypeScript typechecking + production bundling:

```bash
npm run build
```

## Custom `.glb` Models

1. **Player Cars (`public/models/cars/`):**
   Drop any `.glb` or `.gltf` car file into `web/public/models/cars/`. A Vite build/dev virtual module (`virtual:car-models`) automatically discovers every model in that folder and registers it in [`src/config/assets.ts`](src/config/assets.ts) and the **Choose Car** menu (with per-car `scale`, `rotationY`, `yOffset`, and camera overrides available in `CAR_OVERRIDES`).
2. **Traffic Vehicles (`public/models/source_engine_vehicles.glb`):**
   Individual vehicles are spatially extracted from the traffic pack and driven along the circuit with lane-following, headway braking, and brake/headlight emitters.
3. **Custom Tree (`public/models/tree.glb`):**
   Optional; automatically falls back to the built-in recursive **Fractal Pine** generator with `alphaTest: 0.5` pine-needle cards.

## Music & Synced Lyrics (LRCLIB)

- **Built-in Demo Tracks:** Ambient Nordic synth chords + arpeggiator synced to `.lrc` lyrics.
- **Local `.mp3 / .wav` Upload:** Drag & drop (or browse) audio files; automatically queries **LRCLIB** by filename or accepts a manual `.lrc` file.
- **Direct Audio Stream URL:** Paste an `.mp3` / `.ogg` stream URL and optionally pair with LRCLIB lyrics.
- **Spotify / YouTube Music Companion Mode:** Search any track on LRCLIB and use the in-game Play/Pause, seek bar, and `-0.5s / +0.5s` lyric offset nudge buttons.

## Packaging as a Standalone Windows `.exe` (Electron)

```bash
cd web
npm install
npm run electron:build
```

Built Windows executables are written to `web/release/`:
- `web/release/Velocity Chill 1.0.0.exe` — Single standalone portable `.exe`
- `web/release/win-unpacked/Velocity Chill.exe` — Unpacked fast-launch desktop folder

For quick desktop testing from source without rebuilding the portable wrapper:
```bash
npm run electron:preview
```

> Press `F11` inside the desktop app to toggle borderless fullscreen (`Esc` exits fullscreen).

## Controls

- `W / A / S / D` or Arrow Keys — Drive, brake, reverse (`S`), and steer
- `Shift` — Smooth boost (uses Boost bar)
- `Space` — Handbrake / counter-steer drift
- `C` — Cycle cameras (Smooth Chase, Low Cinematic, Hood / Cockpit, Far Scenic)
- `M` — Open / close Forza Horizon Menu (`Song -> Map -> Car`)
- `H` — Toggle HUD
- `R` — Reset onto track
