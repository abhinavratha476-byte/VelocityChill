import * as THREE from 'three';
import { CAR_ASSETS } from './config/assets.js';
import { MAP_CONFIGS, sampleBlendedMapAtT, type MapId } from './config/maps.js';
import {
  loadGraphicsSettings,
  saveGraphicsSettings,
  type GraphicsSettings,
  type TouchControlsMode,
} from './config/graphics.js';
import { createProceduralPBRTextures } from './shaders/proceduralTextures.js';
import { TrackCircuit, buildTrackVisuals } from './scene/trackCircuit.js';
import { ErodedTerrain } from './scene/terrainBuilder.js';
import { InstancedForest } from './scene/instancedForest.js';
import { SceneAtmosphere } from './scene/atmosphere.js';
import { loadCarRig, type LoadedCarRig } from './car/carLoader.js';
import { CarPhysicsController } from './car/carPhysics.js';
import { CameraRig, CAMERA_LABELS } from './car/cameraRig.js';
import { TrafficSystem } from './car/cruisers.js';
import { MusicAndAudioEngine } from './audio/musicPlayer.js';
import { DEMO_SONGS } from './audio/lrclibClient.js';
import { MenuAndHudUI } from './ui/menuAndHud.js';

async function bootstrap() {
  const bootStartMs = performance.now();
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.08, 1200);

  let currentMap = MAP_CONFIGS.winter;
  let graphicsSettings: GraphicsSettings = loadGraphicsSettings();
  let mapSwitchSeq = 0;

  const textures = createProceduralPBRTextures(renderer.capabilities.getMaxAnisotropy());
  const circuit = new TrackCircuit();
  const atmosphere = new SceneAtmosphere(renderer, scene, camera, currentMap);
  let terrain = new ErodedTerrain(circuit, textures, currentMap, scene);
  const trackVisuals = buildTrackVisuals(circuit, textures, currentMap, scene);
  let forest = await InstancedForest.create(circuit, terrain, textures, currentMap, scene);

  const applyGraphicsToScene = (next: GraphicsSettings) => {
    graphicsSettings = { ...next };
    saveGraphicsSettings(graphicsSettings);
    atmosphere.applySettings(graphicsSettings);
    forest.applyDensity(graphicsSettings.foliageDensity);
    physics.setVolumetricsEnabled(graphicsSettings.volumetrics);
    traffic.setVolumetricsEnabled(graphicsSettings.volumetrics);
    const baseEnv = THREE.MathUtils.lerp(0.85, 1.65, currentMap.roadWetness);
    trackVisuals.roadMat.envMapIntensity =
      graphicsSettings.preset === 'ultra' ? baseEnv * 1.4 : baseEnv;
    trackVisuals.roadMat.roughness = THREE.MathUtils.lerp(
      1.0,
      graphicsSettings.preset === 'ultra' ? 0.44 : 0.56,
      currentMap.roadWetness
    );
  };

  if (CAR_ASSETS.length === 0) {
    throw new Error('No .glb / .gltf car models found in public/models/cars/.');
  }

  // Load initial car immediately for fast 60 FPS startup; lazy-cache additional GLB cars on select
  const carCache = new Map<string, LoadedCarRig>();
  const firstCfg = CAR_ASSETS[0];
  let activeRig = await loadCarRig(firstCfg, true);
  carCache.set(firstCfg.id, activeRig);
  scene.add(activeRig.root);

  const physics = new CarPhysicsController(activeRig, circuit, scene);
  const cameraRig = new CameraRig();
  const traffic = await TrafficSystem.spawn(circuit, scene);
  const audio = new MusicAndAudioEngine();
  audio.loadDemo(DEMO_SONGS[0], false);

  physics.applyMap(currentMap);
  traffic.applyMap(currentMap);
  applyGraphicsToScene(graphicsSettings);

  // Hold KuroByte Studios splash for ~3.4s minimum (or until assets finish), then dissolve smoothly
  const splashEl = document.getElementById('startup-splash');
  if (splashEl) {
    const remainingMs = Math.max(0, 3400 - (performance.now() - bootStartMs));
    window.setTimeout(() => {
      splashEl.classList.add('fade-out');
      window.setTimeout(() => splashEl.remove(), 1200);
    }, remainingMs);
  }

  const ui = new MenuAndHudUI(
    audio,
    graphicsSettings,
    {
      onSelectMap: async (mapId: MapId) => {
        const seq = ++mapSwitchSeq;
        const nextMap = MAP_CONFIGS[mapId];
        currentMap = nextMap;

        atmosphere.applyMap(nextMap);
        trackVisuals.applyMap(nextMap);
        physics.applyMap(nextMap);
        traffic.applyMap(nextMap);

        terrain.dispose(scene);
        forest.dispose(scene);

        terrain = new ErodedTerrain(circuit, textures, nextMap, scene);
        const nextForest = await InstancedForest.create(circuit, terrain, textures, nextMap, scene);
        if (seq !== mapSwitchSeq) {
          nextForest.dispose(scene);
          return;
        }
        forest = nextForest;
        applyGraphicsToScene(graphicsSettings);
        atmosphere.invalidateHistory();
      },
      onSelectCar: async (carId: string) => {
        const cfg = CAR_ASSETS.find((c) => c.id === carId);
        if (!cfg) return;
        let nextRig = carCache.get(carId);
        if (!nextRig) {
          nextRig = await loadCarRig(cfg, true);
          carCache.set(carId, nextRig);
          scene.add(nextRig.root);
        }
        activeRig.root.visible = false;
        activeRig = nextRig;
        activeRig.root.visible = true;
        physics.setRig(activeRig);
        cameraRig.snap();
        atmosphere.invalidateHistory();
      },
      onStartDrive: () => {
        cameraRig.snap();
        atmosphere.invalidateHistory();
      },
      onApplyGraphics: (next: GraphicsSettings) => {
        applyGraphicsToScene(next);
      },
      onCycleFrameGen: () => {
        const nextMode = atmosphere.cycleFrameGenMode();
        graphicsSettings = { ...graphicsSettings, frameGenMode: nextMode };
        saveGraphicsSettings(graphicsSettings);
        return nextMode;
      },
      onCycleCamera: () => {
        atmosphere.invalidateHistory();
        return cameraRig.cycleMode();
      },
      onMenuViewChange: (view) => {
        cameraRig.setMenuView(view);
        atmosphere.setShowroomLighting(view === 'showroom');
      },
      onTouchControlsChange: (mode: TouchControlsMode) => {
        syncTouchVisibility(mode);
      },
    }
  );
  ui.setCameraLabel(CAMERA_LABELS[cameraRig.mode]);

  // Drag-to-orbit & Scroll-to-zoom on 3D Canvas during Choose Car / Garage Showroom
  let dragPointerId: number | null = null;
  let lastDragX = 0;
  let lastDragY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body) active.blur();
    if (ui.menuOpen && cameraRig.menuView === 'showroom') {
      dragPointerId = e.pointerId;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
      cameraRig.userDragging = true;
      canvas.setPointerCapture(e.pointerId);
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (dragPointerId !== e.pointerId) return;
    const dx = e.clientX - lastDragX;
    const dy = e.clientY - lastDragY;
    lastDragX = e.clientX;
    lastDragY = e.clientY;
    cameraRig.applyOrbitDrag(dx, dy);
  });
  const endOrbitDrag = (e: PointerEvent) => {
    if (dragPointerId === e.pointerId) {
      dragPointerId = null;
      cameraRig.userDragging = false;
    }
  };
  canvas.addEventListener('pointerup', endOrbitDrag);
  canvas.addEventListener('pointercancel', endOrbitDrag);
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (ui.menuOpen && cameraRig.menuView === 'showroom') {
        cameraRig.applyOrbitZoom(e.deltaY);
      }
    },
    { passive: true }
  );

  // Global first-gesture audio unlock (required by browsers / Tauri WebView2)
  const unlockOnce = () => {
    audio.ensureAudioContext();
    window.removeEventListener('pointerdown', unlockOnce);
    window.removeEventListener('keydown', unlockOnce);
  };
  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('keydown', unlockOnce, { passive: true });

  // Multi-touch on-screen controls (auto-enabled on touch devices, or manual toggle in Settings)
  const touchEl = document.getElementById('touch-controls')!;
  const isTouchHardware = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  let touchAllowed = false;
  function syncTouchVisibility(mode: TouchControlsMode) {
    touchAllowed = mode === 'on' || (mode === 'auto' && isTouchHardware);
  }
  syncTouchVisibility(graphicsSettings.touchControls);

  const bindTouch = (id: string, key: 'left' | 'right' | 'gas' | 'brake' | 'drift') => {
    const el = document.getElementById(id)!;
    const activeIds = new Set<number>();
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      audio.ensureAudioContext();
      activeIds.add(e.pointerId);
      el.setPointerCapture(e.pointerId);
      physics.touch[key] = true;
      el.classList.add('active');
    });
    const up = (e: PointerEvent) => {
      activeIds.delete(e.pointerId);
      if (activeIds.size === 0) {
        physics.touch[key] = false;
        el.classList.remove('active');
      }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  bindTouch('touch-left', 'left');
  bindTouch('touch-right', 'right');
  bindTouch('touch-gas', 'gas');
  bindTouch('touch-brake', 'brake');
  bindTouch('touch-drift', 'drift');

  // (pointerdown blur already handled in orbit listener above)

  window.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement | null;
    if (target) {
      const isTextInput =
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        (target.tagName === 'INPUT' &&
          (target as HTMLInputElement).type !== 'range' &&
          (target as HTMLInputElement).type !== 'button' &&
          (target as HTMLInputElement).type !== 'checkbox');
      if (isTextInput) return;
    }

    if (e.code === 'KeyM') {
      ui.toggleMenu();
      atmosphere.invalidateHistory();
      return;
    }
    if (e.code === 'KeyH' && !ui.menuOpen) {
      ui.toggleHudVisibility();
      return;
    }
    if (e.code === 'KeyC' && !ui.menuOpen) {
      ui.setCameraLabel(cameraRig.cycleMode());
      atmosphere.invalidateHistory();
      return;
    }
    if (e.code === 'KeyR' && !ui.menuOpen) {
      physics.resetToTrack();
      cameraRig.snap();
      atmosphere.invalidateHistory();
      return;
    }

    physics.keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => physics.keys.delete(e.code));

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    atmosphere.resize(window.innerWidth, window.innerHeight);
  });

  Object.assign(window, { renderer, scene, camera, circuit, forest, atmosphere, physics, audio, ui, traffic });

  const timer = new THREE.Timer();
  timer.connect(document);

  renderer.setAnimationLoop(() => {
    timer.update();
    const dt = Math.min(Math.max(timer.getDelta(), 0), 0.1);
    const elapsed = timer.getElapsed();

    traffic.update(dt, elapsed, activeRig.root.position);

    const drivingEnabled = !ui.menuOpen;
    const showTouchNow = touchAllowed && drivingEnabled && !ui.hudHidden;
    if (touchEl.classList.contains('hidden') === showTouchNow) {
      touchEl.classList.toggle('hidden', !showTouchNow);
      document.body.classList.toggle('touch-active', showTouchNow);
    }
    const telemetry = physics.update(dt, elapsed, traffic.positions, drivingEnabled);
    cameraRig.update(
      camera,
      activeRig,
      telemetry.speedRatio,
      physics.steerSmoothed,
      dt,
      elapsed,
      ui.menuOpen
    );

    const synthesize = atmosphere.shouldSynthesizeFrame(dt, drivingEnabled);
    if (!synthesize) {
      if (currentMap.id === 'allinone') {
        const proj = circuit.project(activeRig.root.position.x, activeRig.root.position.z);
        const bm = sampleBlendedMapAtT(proj.t);
        atmosphere.applyBlendedAtmosphere(bm, bm.zoneIndex);
        trackVisuals.applyMap(bm);
        forest.applyMap(bm);
        physics.applyMap(bm);
        traffic.applyMap(bm);
      }
      atmosphere.update(activeRig.root.position, telemetry.speedRatio, elapsed, dt);
      forest.update(camera, elapsed);
    }

    const perf = atmosphere.renderFrame(synthesize, activeRig.root.position, telemetry.speedRatio, cameraRig.mode, dt);
    const trackState = audio.update(dt, telemetry.rpmNorm, telemetry.speedRatio, telemetry.rubbing, drivingEnabled);
    ui.updateHud(telemetry, trackState, perf);
  });
}

bootstrap().catch((err) => {
  console.error('Velocity Chill failed to boot:', err);
});
