import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import type { MapConfig } from '../config/maps.js';
import { loadGraphicsSettings, type GraphicsSettings } from '../config/graphics.js';
import {
  createFrameGenMaterial,
  createRawPresentMaterial,
  createSkyDomeMaterial,
  WinterPostShader,
} from '../shaders/skyAndGrading.js';

export type FrameGenMode = 'auto' | '2x' | 'off';

export interface FramePerfStats {
  fps: number;
  mode: FrameGenMode;
  synthesizedActive: boolean;
  lastFrameGenerated: boolean;
}

/**
 * Manages procedural overcast/twilight sky dome, PMREM IBL reflections,
 * PCFSoftShadowMap directional light, particle weather (snow/rain/mist),
 * EffectComposer post-chain, and Reprojected Optical-Flow Frame Generation.
 */
export class SceneAtmosphere {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly skyDome: THREE.Mesh;
  private readonly sunDir = new THREE.Vector3();
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly fog: THREE.FogExp2;
  private readonly composer: EffectComposer;
  private readonly postPass: ShaderPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly weatherGeo: THREE.BufferGeometry;
  private readonly weatherPos: Float32Array;
  private readonly weatherMat: THREE.PointsMaterial;
  private readonly weatherPoints: THREE.Points;
  private readonly weatherCount = 950;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private currentMap: MapConfig;
  private settings: GraphicsSettings = loadGraphicsSettings();
  private lastAllInOneZone = -1;
  private readonly showroomGroup: THREE.Group;

  // Frame Generation history & reprojection quads
  private frameGenMode: FrameGenMode = 'auto';
  private readonly historyRT: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private historyCurrIdx = 0;
  private historyValidFrames = 0;
  private readonly presentMat: THREE.ShaderMaterial;
  private readonly presentQuad: FullScreenQuad;
  private readonly frameGenMat: THREE.ShaderMaterial;
  private readonly frameGenQuad: FullScreenQuad;
  private readonly renderedVP = new THREE.Matrix4();
  private readonly renderedCarPos = new THREE.Vector3();
  private readonly liveVP = new THREE.Matrix4();
  private readonly invLiveVP = new THREE.Matrix4();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();

  private avgFrameMs = 16.6;
  private avgRenderCostMs = 6.0;
  private genTickToggle = false;
  private lastFrameGenerated = false;
  private fpsAccumTime = 0;
  private fpsFrameCount = 0;
  private fpsSynthCount = 0;
  private measuredFps = 60;
  private synthesizedRecently = false;
  private dynamicScale = 1.0;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, initialMap: MapConfig) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.currentMap = initialMap;

    this.fog = new THREE.FogExp2(initialMap.fogColor, initialMap.fogDensity);
    scene.fog = this.fog;
    scene.background = new THREE.Color(initialMap.fogColor);

    this.skyMat = createSkyDomeMaterial(initialMap);
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(960, 32, 20), this.skyMat);
    this.skyDome.name = 'SkyDome';
    scene.add(this.skyDome);

    this.hemiLight = new THREE.HemisphereLight(initialMap.hemiSky, initialMap.hemiGround, initialMap.hemiIntensity);
    scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(initialMap.sunColor, initialMap.sunIntensity);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    const sc = this.sunLight.shadow.camera;
    sc.near = 2;
    sc.far = 200;
    sc.left = -52;
    sc.right = 52;
    sc.top = 52;
    sc.bottom = -52;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.03;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    // 3-point studio lighting rig used during Car Select & Garage so dark cars read sharply
    this.showroomGroup = new THREE.Group();
    const keyLight = new THREE.PointLight('#fff4e4', 52, 24, 1.4);
    keyLight.position.set(4.5, 4.2, 4.8);
    const rimLight = new THREE.PointLight('#70dcff', 42, 24, 1.4);
    rimLight.position.set(-4.8, 3.0, -4.6);
    const fillLight = new THREE.PointLight('#e8f0ff', 28, 22, 1.4);
    fillLight.position.set(0, 5.5, 0);
    this.showroomGroup.add(keyLight, rimLight, fillLight);
    this.showroomGroup.visible = false;
    scene.add(this.showroomGroup);

    this.weatherPos = new Float32Array(this.weatherCount * 3);
    for (let i = 0; i < this.weatherCount; i++) {
      this.weatherPos[i * 3] = (Math.random() - 0.5) * 68;
      this.weatherPos[i * 3 + 1] = Math.random() * 24;
      this.weatherPos[i * 3 + 2] = (Math.random() - 0.5) * 68;
    }
    this.weatherGeo = new THREE.BufferGeometry();
    this.weatherGeo.setAttribute('position', new THREE.BufferAttribute(this.weatherPos, 3));
    this.weatherMat = new THREE.PointsMaterial({
      color: '#e8f0f8',
      map: createSoftDotTexture(),
      size: 0.24,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
    });
    this.weatherPoints = new THREE.Points(this.weatherGeo, this.weatherMat);
    this.weatherPoints.frustumCulled = false;
    scene.add(this.weatherPoints);

    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(scene, camera));

    this.postPass = new ShaderPass(WinterPostShader);
    this.composer.addPass(this.postPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.28,
      0.40,
      0.85
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // Lightweight RGBA8 Frame Generation history targets (half the VRAM bandwidth of HalfFloat)
    const pr = renderer.getPixelRatio();
    const rtW = Math.max(1, Math.floor(window.innerWidth * pr));
    const rtH = Math.max(1, Math.floor(window.innerHeight * pr));
    const rtOpts: THREE.RenderTargetOptions = {
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.historyRT = [
      new THREE.WebGLRenderTarget(rtW, rtH, rtOpts),
      new THREE.WebGLRenderTarget(rtW, rtH, rtOpts),
    ];

    this.presentMat = createRawPresentMaterial();
    this.presentQuad = new FullScreenQuad(this.presentMat);
    this.frameGenMat = createFrameGenMaterial();
    this.frameGenQuad = new FullScreenQuad(this.frameGenMat);

    this.applyMap(initialMap);
  }

  invalidateHistory() {
    this.historyValidFrames = 0;
    this.genTickToggle = false;
  }

  cycleFrameGenMode(): FrameGenMode {
    this.frameGenMode = this.frameGenMode === 'auto' ? '2x' : this.frameGenMode === '2x' ? 'off' : 'auto';
    this.settings = { ...this.settings, frameGenMode: this.frameGenMode };
    this.invalidateHistory();
    this.applySettings(this.settings);
    return this.frameGenMode;
  }

  getFrameGenMode(): FrameGenMode {
    return this.frameGenMode;
  }

  shouldSynthesizeFrame(dt: number, drivingActive: boolean): boolean {
    const dtMs = dt * 1000;
    this.avgFrameMs = THREE.MathUtils.lerp(this.avgFrameMs, dtMs, 0.08);

    if (this.frameGenMode === 'off' || !drivingActive || this.historyValidFrames < 2) {
      this.genTickToggle = false;
      return false;
    }

    if (this.frameGenMode === '2x') {
      this.genTickToggle = !this.genTickToggle;
      return this.genTickToggle;
    }

    // AUTO: synthesize 2x intermediate frames ONLY on high-refresh monitors (>= 90Hz)
    // so 60Hz laptops run zero-copy native frames with adaptive DPR (zero 22ms/2ms frame-pacing judder).
    const highRefresh = this.avgFrameMs < 11.0;
    if (highRefresh) {
      this.genTickToggle = !this.genTickToggle;
      return this.genTickToggle;
    }

    this.genTickToggle = false;
    return false;
  }

  applyMap(map: MapConfig) {
    this.currentMap = map;
    this.invalidateHistory();
    this.sunDir.set(Math.cos(map.sunAzimuth), map.sunElevation, Math.sin(map.sunAzimuth)).normalize();

    this.fog.color.set(map.fogColor);
    this.fog.density = map.fogDensity;
    (this.scene.background as THREE.Color).set(map.fogColor);

    this.skyMat.uniforms.uSunDir.value.copy(this.sunDir);
    this.skyMat.uniforms.uZenith.value.set(map.skyZenith);
    this.skyMat.uniforms.uHorizon.value.set(map.skyHorizon);
    this.skyMat.uniforms.uCloudLight.value.set(map.cloudLight);
    this.skyMat.uniforms.uCloudDark.value.set(map.cloudDark);
    this.skyMat.uniforms.uSunColor.value.set(map.sunColor);

    this.hemiLight.color.set(map.hemiSky);
    this.hemiLight.groundColor.set(map.hemiGround);
    this.hemiLight.intensity = map.hemiIntensity;

    this.sunLight.color.set(map.sunColor);
    this.sunLight.intensity = map.sunIntensity;
    this.scene.environmentIntensity = map.envIntensity;

    const g = map.grading;
    this.postPass.uniforms.uShadowTint.value.set(...g.shadowTint);
    this.postPass.uniforms.uHighlightTint.value.set(...g.highlightTint);
    this.postPass.uniforms.uSaturation.value = g.saturation;
    this.postPass.uniforms.uContrast.value = g.contrast;
    this.postPass.uniforms.uVignette.value = g.vignette;
    this.postPass.uniforms.uGodRayColor.value.set(...g.godRayColor);

    if (map.weatherType === 'snow') {
      this.weatherMat.color.set('#e8f1fa');
      this.weatherMat.size = 0.24;
      this.weatherMat.opacity = 0.62;
    } else if (map.weatherType === 'rain') {
      this.weatherMat.color.set('#b4d0d4');
      this.weatherMat.size = 0.16;
      this.weatherMat.opacity = 0.48;
    } else if (map.weatherType === 'dust') {
      this.weatherMat.color.set('#f2c68a');
      this.weatherMat.size = 0.26;
      this.weatherMat.opacity = 0.42;
    } else if (map.weatherType === 'embers') {
      this.weatherMat.color.set('#7dffbf');
      this.weatherMat.size = 0.24;
      this.weatherMat.opacity = 0.64;
    } else {
      this.weatherMat.color.set('#c4bedf');
      this.weatherMat.size = 0.34;
      this.weatherMat.opacity = 0.28;
    }

    this.lastAllInOneZone = -1;
    this.applySettings(this.settings, true);
  }

  /**
   * Lightweight per-frame biome interpolation for All-in-One World (no resize or per-frame PMREM churn).
   */
  applyBlendedAtmosphere(map: MapConfig, zoneIndex: number) {
    this.currentMap = map;
    this.sunDir.set(Math.cos(map.sunAzimuth), map.sunElevation, Math.sin(map.sunAzimuth)).normalize();

    this.fog.color.set(map.fogColor);
    this.fog.density = map.fogDensity;
    (this.scene.background as THREE.Color).set(map.fogColor);

    this.skyMat.uniforms.uSunDir.value.copy(this.sunDir);
    this.skyMat.uniforms.uZenith.value.set(map.skyZenith);
    this.skyMat.uniforms.uHorizon.value.set(map.skyHorizon);
    this.skyMat.uniforms.uCloudLight.value.set(map.cloudLight);
    this.skyMat.uniforms.uCloudDark.value.set(map.cloudDark);
    this.skyMat.uniforms.uSunColor.value.set(map.sunColor);

    this.hemiLight.color.set(map.hemiSky);
    this.hemiLight.groundColor.set(map.hemiGround);
    this.hemiLight.intensity = map.hemiIntensity;

    this.sunLight.color.set(map.sunColor);
    this.sunLight.intensity = map.sunIntensity;

    const ultra = this.settings.preset === 'ultra';
    this.scene.environmentIntensity = this.settings.iblReflections
      ? map.envIntensity * (ultra ? 1.32 : 1.0)
      : 0.0;

    const g = map.grading;
    this.postPass.uniforms.uShadowTint.value.set(...g.shadowTint);
    this.postPass.uniforms.uHighlightTint.value.set(...g.highlightTint);
    this.postPass.uniforms.uSaturation.value = g.saturation;
    this.postPass.uniforms.uContrast.value = g.contrast;
    this.postPass.uniforms.uVignette.value = g.vignette;
    this.postPass.uniforms.uGodRayColor.value.set(...g.godRayColor);
    this.postPass.uniforms.uGodRayStrength.value = this.settings.volumetrics
      ? g.godRayStrength * (ultra ? 1.25 : this.settings.preset === 'balanced' ? 0.72 : 1.0)
      : 0.0;

    if (map.weatherType === 'snow') {
      this.weatherMat.color.set('#e8f1fa');
      this.weatherMat.size = 0.24;
      this.weatherMat.opacity = 0.62;
    } else if (map.weatherType === 'rain') {
      this.weatherMat.color.set('#b4d0d4');
      this.weatherMat.size = 0.16;
      this.weatherMat.opacity = 0.48;
    } else if (map.weatherType === 'dust') {
      this.weatherMat.color.set('#f2c68a');
      this.weatherMat.size = 0.26;
      this.weatherMat.opacity = 0.42;
    } else if (map.weatherType === 'embers') {
      this.weatherMat.color.set('#7dffbf');
      this.weatherMat.size = 0.24;
      this.weatherMat.opacity = 0.64;
    } else {
      this.weatherMat.color.set('#c4bedf');
      this.weatherMat.size = 0.34;
      this.weatherMat.opacity = 0.28;
    }

    if (this.settings.iblReflections && this.lastAllInOneZone !== zoneIndex) {
      this.lastAllInOneZone = zoneIndex;
      this.rebakeIBL();
    }
  }

  private rebakeIBL() {
    if (this.envRT) {
      this.envRT.dispose();
      this.envRT = null;
    }
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 20, 14), this.skyMat));
    this.envRT = pmrem.fromScene(envScene, this.settings.preset === 'ultra' ? 0.015 : 0.025);
    this.scene.environment = this.envRT.texture;
    pmrem.dispose();
  }

  applySettings(next: GraphicsSettings, forceRebakeIbl = false) {
    this.settings = { ...next };
    this.frameGenMode = next.frameGenMode;

    // Resolution scaling * DPR cap * Auto-FPS dynamic scaler
    const scaleBoost = this.frameGenMode === '2x' ? 0.85 : 1.0;
    if (!next.autoFpsScale) this.dynamicScale = 1.0;
    const effectivePr = Math.max(
      0.45,
      Math.min(window.devicePixelRatio, next.maxDpr) * next.resolutionScale * scaleBoost * this.dynamicScale
    );
    this.renderer.setPixelRatio(effectivePr);

    // Dynamic Shadows (Low disables shadow pass completely; Ultra scales up to 4096 PCFSoft)
    this.renderer.shadowMap.enabled = next.shadows;
    this.sunLight.castShadow = next.shadows;
    if (next.shadows && this.sunLight.shadow.mapSize.x !== next.shadowSize) {
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
      this.sunLight.shadow.mapSize.set(next.shadowSize, next.shadowSize);
    } else if (!next.shadows && this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
    }

    // Volumetrics & Bloom & Speed Blur (preserve grading + fog + lighting even on Low!)
    const ultra = next.preset === 'ultra';
    this.postPass.uniforms.uGodRayStrength.value = next.volumetrics
      ? this.currentMap.grading.godRayStrength * (ultra ? 1.25 : next.preset === 'balanced' ? 0.72 : 1.0)
      : 0.0;
    this.postPass.uniforms.uBlurSamples.value =
      next.preset === 'low' ? 0.0 : next.preset === 'balanced' ? 3.0 : 4.0;

    this.bloomPass.enabled = next.bloom;
    this.bloomPass.strength = ultra ? 0.34 : next.preset === 'high' ? 0.28 : 0.21;

    // Weather particles
    this.weatherPoints.visible = next.weatherParticles;

    // IBL Reflections
    if (!next.iblReflections) {
      this.scene.environment = null;
      this.scene.environmentIntensity = 0.0;
      if (this.envRT) {
        this.envRT.dispose();
        this.envRT = null;
      }
    } else {
      if (forceRebakeIbl || !this.envRT) {
        this.rebakeIBL();
      } else {
        this.scene.environment = this.envRT.texture;
      }
      this.scene.environmentIntensity = this.currentMap.envIntensity * (ultra ? 1.32 : 1.0);
    }

    this.resize(window.innerWidth, window.innerHeight);
  }

  resize(w: number, h: number) {
    const pr = this.renderer.getPixelRatio();
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
    const rtW = Math.max(1, Math.floor(w * pr));
    const rtH = Math.max(1, Math.floor(h * pr));
    this.historyRT[0].setSize(rtW, rtH);
    this.historyRT[1].setSize(rtW, rtH);
    this.frameGenMat.uniforms.uTexel.value.set(1 / rtW, 1 / rtH);
    this.invalidateHistory();
  }

  setShowroomLighting(enabled: boolean) {
    this.showroomGroup.visible = enabled;
  }

  update(playerPos: THREE.Vector3, speedRatio: number, elapsed: number, dt: number) {
    this.showroomGroup.position.copy(playerPos);
    this.skyMat.uniforms.uTime.value = elapsed;
    this.skyDome.position.copy(this.camera.position);

    this.sunLight.position.copy(playerPos).addScaledVector(this.sunDir, 85);
    this.sunLight.target.position.copy(playerPos);
    this.sunLight.target.updateMatrixWorld();

    const cx = this.camera.position.x;
    const cy = this.camera.position.y;
    const cz = this.camera.position.z;
    const fallRate =
      this.currentMap.weatherType === 'rain'
        ? 16.0
        : this.currentMap.weatherType === 'snow'
          ? 2.6
          : this.currentMap.weatherType === 'embers'
            ? -0.65
            : this.currentMap.weatherType === 'dust'
              ? 0.28
              : 0.6;
    const driftAmp =
      this.currentMap.weatherType === 'rain'
        ? 0.5
        : this.currentMap.weatherType === 'dust'
          ? 2.2
          : 1.5;

    for (let i = 0; i < this.weatherCount; i++) {
      const ix = i * 3;
      this.weatherPos[ix] += Math.sin(elapsed * 0.9 + i) * driftAmp * dt;
      this.weatherPos[ix + 1] -= (fallRate + (i % 5) * 0.35) * dt;
      if (this.weatherPos[ix] - cx > 34) this.weatherPos[ix] -= 68;
      if (this.weatherPos[ix] - cx < -34) this.weatherPos[ix] += 68;
      if (this.weatherPos[ix + 2] - cz > 34) this.weatherPos[ix + 2] -= 68;
      if (this.weatherPos[ix + 2] - cz < -34) this.weatherPos[ix + 2] += 68;
      if (this.weatherPos[ix + 1] < cy - 5) this.weatherPos[ix + 1] = cy + 17;
      if (this.weatherPos[ix + 1] > cy + 19) this.weatherPos[ix + 1] = cy - 4;
    }
    this.weatherGeo.attributes.position.needsUpdate = true;

    const sunWorld = this.camera.position.clone().addScaledVector(this.sunDir, 400);
    const sunNDC = sunWorld.project(this.camera);
    this.postPass.uniforms.uSunScreen.value.set(sunNDC.x * 0.5 + 0.5, sunNDC.y * 0.5 + 0.5);
    this.postPass.uniforms.uSunVisible.value = sunNDC.z < 1.0 ? 1.0 : 0.0;
    this.postPass.uniforms.uBlurStrength.value = THREE.MathUtils.clamp(speedRatio * 0.02, 0.0, 0.022);
  }

  renderFrame(
    synthesize: boolean,
    playerPos: THREE.Vector3,
    speedRatio: number,
    camMode: number,
    dt: number
  ): FramePerfStats {
    this.fpsAccumTime += dt;
    this.fpsFrameCount++;
    if (synthesize) this.fpsSynthCount++;
    if (this.fpsAccumTime >= 0.45) {
      this.measuredFps = Math.round(this.fpsFrameCount / this.fpsAccumTime);
      this.synthesizedRecently = this.fpsSynthCount > 0;
      this.fpsAccumTime = 0;
      this.fpsFrameCount = 0;
      this.fpsSynthCount = 0;

      if (this.settings.autoFpsScale) {
        const prevDyn = this.dynamicScale;
        if (this.measuredFps < 48) {
          this.dynamicScale = Math.max(0.75, Math.round((this.dynamicScale - 0.06) * 100) / 100);
        } else if (this.measuredFps > 57 && this.dynamicScale < 1.0) {
          this.dynamicScale = Math.min(1.0, Math.round((this.dynamicScale + 0.04) * 100) / 100);
        }
        if (Math.abs(this.dynamicScale - prevDyn) >= 0.03) {
          const scaleBoost = this.frameGenMode === '2x' ? 0.85 : 1.0;
          const pr = Math.max(
            0.45,
            Math.min(window.devicePixelRatio, this.settings.maxDpr) *
              this.settings.resolutionScale *
              scaleBoost *
              this.dynamicScale
          );
          this.renderer.setPixelRatio(pr);
          this.resize(window.innerWidth, window.innerHeight);
        }
      }
    }

    if (synthesize && this.historyValidFrames >= 2) {
      this.renderGeneratedFrame(playerPos, speedRatio, camMode);
      this.lastFrameGenerated = true;
    } else {
      this.renderRealFrame(playerPos);
      this.lastFrameGenerated = false;
    }

    return {
      fps: this.measuredFps,
      mode: this.frameGenMode,
      synthesizedActive: this.synthesizedRecently || this.frameGenMode === '2x',
      lastFrameGenerated: this.lastFrameGenerated,
    };
  }

  private renderRealFrame(playerPos: THREE.Vector3) {
    const t0 = performance.now();
    const useHistoryBuffers =
      this.frameGenMode === '2x' || (this.frameGenMode === 'auto' && this.avgFrameMs < 11.0);

    // Zero-overhead native path when Frame Gen isn't synthesizing (avoids double fullscreen copy passes)
    if (!useHistoryBuffers) {
      this.composer.renderToScreen = true;
      this.composer.render();
      this.historyValidFrames = 0;
      this.avgRenderCostMs = THREE.MathUtils.lerp(this.avgRenderCostMs, performance.now() - t0, 0.15);
      return;
    }

    this.composer.renderToScreen = false;
    this.composer.render();

    this.historyCurrIdx = 1 - this.historyCurrIdx;
    const dstRT = this.historyRT[this.historyCurrIdx];

    this.presentMat.uniforms.tDiffuse.value = this.composer.readBuffer.texture;
    this.renderer.setRenderTarget(dstRT);
    this.presentQuad.render(this.renderer);

    this.renderer.setRenderTarget(null);
    this.presentMat.uniforms.tDiffuse.value = dstRT.texture;
    this.presentQuad.render(this.renderer);

    this.camera.updateMatrixWorld();
    this.renderedVP.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.renderedCarPos.copy(playerPos);
    this.historyValidFrames++;

    this.avgRenderCostMs = THREE.MathUtils.lerp(this.avgRenderCostMs, performance.now() - t0, 0.15);
  }

  private renderGeneratedFrame(playerPos: THREE.Vector3, speedRatio: number, camMode: number) {
    this.camera.updateMatrixWorld();
    this.liveVP.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.invLiveVP.copy(this.liveVP).invert();

    const currRT = this.historyRT[this.historyCurrIdx];
    const prevRT = this.historyRT[1 - this.historyCurrIdx];

    this.tmpVecA.copy(playerPos).add(new THREE.Vector3(0, 0.65, 0)).project(this.camera);
    const liveCarX = this.tmpVecA.x * 0.5 + 0.5;
    const liveCarY = this.tmpVecA.y * 0.5 + 0.5;

    this.tmpVecB.copy(this.renderedCarPos).add(new THREE.Vector3(0, 0.65, 0)).applyMatrix4(this.renderedVP);
    const prevCarX = this.tmpVecB.x * 0.5 + 0.5;
    const prevCarY = this.tmpVecB.y * 0.5 + 0.5;

    const isCockpit = camMode === 2;
    this.frameGenMat.uniforms.tCurr.value = currRT.texture;
    this.frameGenMat.uniforms.tPrev.value = prevRT.texture;
    this.frameGenMat.uniforms.uInvLiveVP.value.copy(this.invLiveVP);
    this.frameGenMat.uniforms.uRenderedVP.value.copy(this.renderedVP);
    this.frameGenMat.uniforms.uCamPos.value.copy(this.camera.position);
    this.frameGenMat.uniforms.uCarCenterUv.value.set(liveCarX, liveCarY);
    this.frameGenMat.uniforms.uCarShift.value.set(
      isCockpit ? 0 : THREE.MathUtils.clamp(prevCarX - liveCarX, -0.06, 0.06),
      isCockpit ? 0 : THREE.MathUtils.clamp(prevCarY - liveCarY, -0.06, 0.06)
    );
    this.frameGenMat.uniforms.uCarMaskStrength.value = camMode === 3 ? 0.45 : isCockpit ? 0.92 : 0.82;
    this.frameGenMat.uniforms.uCockpitMode.value = isCockpit ? 1.0 : 0.0;
    this.frameGenMat.uniforms.uSpeedRatio.value = speedRatio;

    this.renderer.setRenderTarget(null);
    this.frameGenQuad.render(this.renderer);
  }
}

function createSoftDotTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.6)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
