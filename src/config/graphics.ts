import type { FrameGenMode } from '../scene/atmosphere.js';

export type GraphicsPreset = 'low' | 'balanced' | 'high' | 'ultra' | 'custom';
export type FoliageDensityLevel = 'low' | 'med' | 'high' | 'ultra';
export type ResolutionScaleOption = 0.5 | 0.65 | 0.75 | 0.85 | 1.0;
export type TouchControlsMode = 'auto' | 'on' | 'off';

export interface GraphicsSettings {
  preset: GraphicsPreset;
  resolutionScale: ResolutionScaleOption;
  maxDpr: number;
  autoFpsScale: boolean;
  shadows: boolean;
  shadowSize: 1024 | 2048 | 4096;
  volumetrics: boolean;
  bloom: boolean;
  weatherParticles: boolean;
  iblReflections: boolean;
  foliageDensity: FoliageDensityLevel;
  frameGenMode: FrameGenMode;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  touchControls: TouchControlsMode;
  defaultLyricOffset: number;
  updateCheckUrl: string;
}

export const APP_VERSION = '1.0.2';

export const GRAPHICS_PRESETS: Record<
  Exclude<GraphicsPreset, 'custom'>,
  Pick<
    GraphicsSettings,
    | 'preset'
    | 'resolutionScale'
    | 'maxDpr'
    | 'autoFpsScale'
    | 'shadows'
    | 'shadowSize'
    | 'volumetrics'
    | 'bloom'
    | 'weatherParticles'
    | 'iblReflections'
    | 'foliageDensity'
  >
> = {
  low: {
    preset: 'low',
    resolutionScale: 0.65,
    maxDpr: 0.75,
    autoFpsScale: true,
    shadows: false,
    shadowSize: 1024,
    volumetrics: false,
    bloom: false,
    weatherParticles: false,
    iblReflections: false,
    foliageDensity: 'low',
  },
  balanced: {
    preset: 'balanced',
    resolutionScale: 0.85,
    maxDpr: 1.0,
    autoFpsScale: true,
    shadows: true,
    shadowSize: 1024,
    volumetrics: true,
    bloom: true,
    weatherParticles: true,
    iblReflections: true,
    foliageDensity: 'med',
  },
  high: {
    preset: 'high',
    resolutionScale: 1.0,
    maxDpr: 1.5,
    autoFpsScale: false,
    shadows: true,
    shadowSize: 2048,
    volumetrics: true,
    bloom: true,
    weatherParticles: true,
    iblReflections: true,
    foliageDensity: 'high',
  },
  ultra: {
    preset: 'ultra',
    resolutionScale: 1.0,
    maxDpr: 2.0,
    autoFpsScale: false,
    shadows: true,
    shadowSize: 4096,
    volumetrics: true,
    bloom: true,
    weatherParticles: true,
    iblReflections: true,
    foliageDensity: 'ultra',
  },
};

const STORAGE_KEY = 'velocity_chill_graphics_v1';

export function loadGraphicsSettings(): GraphicsSettings {
  const def: GraphicsSettings = {
    ...GRAPHICS_PRESETS.balanced,
    frameGenMode: 'auto',
    masterVolume: 0.9,
    musicVolume: 0.78,
    sfxVolume: 0.85,
    touchControls: 'auto',
    defaultLyricOffset: 0.0,
    updateCheckUrl: 'https://api.github.com/repos/abhinavratha476-byte/VelocityChill/releases/latest',
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<GraphicsSettings>;
    const migratedUrl =
      !parsed.updateCheckUrl || parsed.updateCheckUrl.includes('/KuroByteStudios/VelocityChill')
        ? def.updateCheckUrl
        : parsed.updateCheckUrl;
    return {
      ...def,
      ...parsed,
      updateCheckUrl: migratedUrl,
    };
  } catch {
    return def;
  }
}

export function saveGraphicsSettings(settings: GraphicsSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage limits
  }
}
