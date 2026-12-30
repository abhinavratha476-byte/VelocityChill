import * as THREE from 'three';

export type MapId =
  | 'winter'
  | 'misty'
  | 'twilight'
  | 'canyon'
  | 'desert'
  | 'rainforest'
  | 'plains'
  | 'savanna'
  | 'ruins'
  | 'allinone';

export type TreeStyle = 'pine' | 'palm' | 'jungle' | 'oak' | 'acacia' | 'ruinPillar';

export interface TerrainProfile {
  reliefScale: number;
  ridgeScale: number;
  duneFactor: number;
  gorgeDepth: number;
  plateauStep: number;
}

export interface MapConfig {
  id: MapId;
  name: string;
  season: string;
  description: string;
  shoulderStyle: 'snowbank' | 'forestCurb' | 'guardrail';
  weatherType: 'snow' | 'rain' | 'mist' | 'dust' | 'embers';
  treeStyle: TreeStyle;
  terrainProfile: TerrainProfile;
  strataStrength: number;
  strataTintA: string;
  strataTintB: string;
  hasCeiling: boolean;
  roadWetness: number;
  snowCoverage: number;
  fogColor: string;
  fogDensity: number;
  skyZenith: string;
  skyHorizon: string;
  cloudLight: string;
  cloudDark: string;
  sunColor: string;
  sunIntensity: number;
  sunElevation: number;
  sunAzimuth: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  envIntensity: number;
  headlightStrength: number;
  groundColor: string;
  rockColor: string;
  shoulderColor: string;
  reflectorColor: string;
  foliageTint: string;
  foliageSnow: number;
  grading: {
    shadowTint: [number, number, number];
    highlightTint: [number, number, number];
    saturation: number;
    contrast: number;
    vignette: number;
    godRayStrength: number;
    godRayColor: [number, number, number];
  };
}

export const MAP_CONFIGS: Record<MapId, MapConfig> = {
  winter: {
    id: 'winter',
    name: 'Winter Pass',
    season: 'Alpine Snow',
    description: 'Snowy Nürburgring forest pass, icy tire tracks, and dense overcast pines.',
    shoulderStyle: 'snowbank',
    weatherType: 'snow',
    treeStyle: 'pine',
    terrainProfile: { reliefScale: 1.0, ridgeScale: 1.0, duneFactor: 0, gorgeDepth: 0, plateauStep: 0 },
    strataStrength: 0,
    strataTintA: '#4c545f',
    strataTintB: '#363c46',
    hasCeiling: false,
    roadWetness: 0.72,
    snowCoverage: 0.92,
    fogColor: '#9fabba',
    fogDensity: 0.0046,
    skyZenith: '#4b5968',
    skyHorizon: '#b9c6d1',
    cloudLight: '#d5dfe8',
    cloudDark: '#5b6775',
    sunColor: '#e2ecf7',
    sunIntensity: 2.3,
    sunElevation: 0.36,
    sunAzimuth: 0.85,
    hemiSky: '#90a3b6',
    hemiGround: '#2f3842',
    hemiIntensity: 1.35,
    envIntensity: 1.05,
    headlightStrength: 0.55,
    groundColor: '#dde6ee',
    rockColor: '#3a424b',
    shoulderColor: '#dce5ee',
    reflectorColor: '#ff4b36',
    foliageTint: '#1f362a',
    foliageSnow: 0.85,
    grading: {
      shadowTint: [0.91, 0.97, 1.09],
      highlightTint: [1.01, 1.02, 1.05],
      saturation: 0.92,
      contrast: 1.08,
      vignette: 0.32,
      godRayStrength: 0.24,
      godRayColor: [0.78, 0.86, 0.95],
    },
  },
  misty: {
    id: 'misty',
    name: 'Misty Forest',
    season: 'Autumn Rain',
    description: 'Rain-soaked dark tarmac winding through deep teal spruce mist.',
    shoulderStyle: 'forestCurb',
    weatherType: 'rain',
    treeStyle: 'pine',
    terrainProfile: { reliefScale: 0.92, ridgeScale: 0.85, duneFactor: 0, gorgeDepth: 0, plateauStep: 0 },
    strataStrength: 0,
    strataTintA: '#323d3d',
    strataTintB: '#232c2d',
    hasCeiling: false,
    roadWetness: 0.96,
    snowCoverage: 0.04,
    fogColor: '#4c6b6f',
    fogDensity: 0.0056,
    skyZenith: '#26383d',
    skyHorizon: '#638488',
    cloudLight: '#83a3a6',
    cloudDark: '#2f4347',
    sunColor: '#b7dad8',
    sunIntensity: 1.75,
    sunElevation: 0.30,
    sunAzimuth: 1.25,
    hemiSky: '#63888b',
    hemiGround: '#1a2623',
    hemiIntensity: 1.25,
    envIntensity: 1.15,
    headlightStrength: 1.0,
    groundColor: '#29392a',
    rockColor: '#2e3839',
    shoulderColor: '#485f4d',
    reflectorColor: '#ff4b36',
    foliageTint: '#172c22',
    foliageSnow: 0.0,
    grading: {
      shadowTint: [0.84, 1.01, 1.04],
      highlightTint: [0.95, 1.03, 1.01],
      saturation: 0.96,
      contrast: 1.12,
      vignette: 0.36,
      godRayStrength: 0.22,
      godRayColor: [0.58, 0.84, 0.86],
    },
  },
  twilight: {
    id: 'twilight',
    name: 'Twilight Valley',
    season: 'Dusk Cruise',
    description: 'Moody indigo alpine dusk with warm amber horizon and piercing headlights.',
    shoulderStyle: 'guardrail',
    weatherType: 'mist',
    treeStyle: 'pine',
    terrainProfile: { reliefScale: 1.05, ridgeScale: 1.1, duneFactor: 0, gorgeDepth: 0, plateauStep: 0 },
    strataStrength: 0,
    strataTintA: '#3e4458',
    strataTintB: '#282d3d',
    hasCeiling: false,
    roadWetness: 0.82,
    snowCoverage: 0.32,
    fogColor: '#3f4468',
    fogDensity: 0.0044,
    skyZenith: '#1a2140',
    skyHorizon: '#986375',
    cloudLight: '#cf8782',
    cloudDark: '#2b3254',
    sunColor: '#ffbd8a',
    sunIntensity: 2.05,
    sunElevation: 0.16,
    sunAzimuth: 0.55,
    hemiSky: '#7582b5',
    hemiGround: '#323850',
    hemiIntensity: 1.55,
    envIntensity: 1.18,
    headlightStrength: 2.2,
    groundColor: '#56647c',
    rockColor: '#3a4054',
    shoulderColor: '#596378',
    reflectorColor: '#ff5238',
    foliageTint: '#1a2a2d',
    foliageSnow: 0.36,
    grading: {
      shadowTint: [0.94, 0.96, 1.12],
      highlightTint: [1.08, 0.98, 0.93],
      saturation: 1.03,
      contrast: 1.06,
      vignette: 0.28,
      godRayStrength: 0.34,
      godRayColor: [1.0, 0.70, 0.50],
    },
  },
  canyon: {
    id: 'canyon',
    name: 'Grand Canyon',
    season: 'Red Rock Gorge',
    description: 'Steep terracotta strata cliffs, gnarled desert acacias, and golden sunset rays.',
    shoulderStyle: 'guardrail',
    weatherType: 'dust',
    treeStyle: 'palm',
    terrainProfile: { reliefScale: 1.35, ridgeScale: 1.45, duneFactor: 0, gorgeDepth: 1.35, plateauStep: 1.0 },
    strataStrength: 1.0,
    strataTintA: '#b84b2c',
    strataTintB: '#d87d4a',
    hasCeiling: false,
    roadWetness: 0.28,
    snowCoverage: 0.0,
    fogColor: '#c9855d',
    fogDensity: 0.0034,
    skyZenith: '#39557a',
    skyHorizon: '#e59a66',
    cloudLight: '#f6be8d',
    cloudDark: '#7c5347',
    sunColor: '#ffbe78',
    sunIntensity: 2.85,
    sunElevation: 0.22,
    sunAzimuth: 0.68,
    hemiSky: '#df996f',
    hemiGround: '#592c1d',
    hemiIntensity: 1.35,
    envIntensity: 1.05,
    headlightStrength: 0.75,
    groundColor: '#9c4c2f',
    rockColor: '#8d3a22',
    shoulderColor: '#a45636',
    reflectorColor: '#ffaa32',
    foliageTint: '#48522d',
    foliageSnow: 0.0,
    grading: {
      shadowTint: [1.03, 0.91, 0.88],
      highlightTint: [1.11, 0.99, 0.86],
      saturation: 1.12,
      contrast: 1.1,
      vignette: 0.26,
      godRayStrength: 0.36,
      godRayColor: [1.0, 0.76, 0.45],
    },
  },
  desert: {
    id: 'desert',
    name: 'Desert',
    season: 'Sunlit Dunes',
    description: 'Rolling wind-eroded golden sand dunes, shimmer haze, and desert acacias.',
    shoulderStyle: 'forestCurb',
    weatherType: 'dust',
    treeStyle: 'palm',
    terrainProfile: { reliefScale: 0.68, ridgeScale: 0.35, duneFactor: 1.0, gorgeDepth: 0, plateauStep: 0 },
    strataStrength: 0.15,
    strataTintA: '#d9a462',
    strataTintB: '#b97e42',
    hasCeiling: false,
    roadWetness: 0.22,
    snowCoverage: 0.0,
    fogColor: '#dfc092',
    fogDensity: 0.0038,
    skyZenith: '#4674a6',
    skyHorizon: '#edd0a4',
    cloudLight: '#fff0d4',
    cloudDark: '#b29779',
    sunColor: '#ffd99e',
    sunIntensity: 3.0,
    sunElevation: 0.44,
    sunAzimuth: 1.05,
    hemiSky: '#ecd0a5',
    hemiGround: '#7a5832',
    hemiIntensity: 1.45,
    envIntensity: 1.1,
    headlightStrength: 0.4,
    groundColor: '#d7a968',
    rockColor: '#98693c',
    shoulderColor: '#c99c5e',
    reflectorColor: '#ffbf38',
    foliageTint: '#3f622a',
    foliageSnow: 0.0,
    grading: {
      shadowTint: [1.02, 0.96, 0.86],
      highlightTint: [1.08, 1.02, 0.89],
      saturation: 1.08,
      contrast: 1.07,
      vignette: 0.22,
      godRayStrength: 0.28,
      godRayColor: [1.0, 0.86, 0.58],
    },
  },
  rainforest: {
    id: 'rainforest',
    name: 'Dense Rainforest',
    season: 'Amazon Canopy',
    description: 'Thick towering emerald canopy, misty rain-slicked tarmac, and sunbeams.',
    shoulderStyle: 'forestCurb',
    weatherType: 'rain',
    treeStyle: 'jungle',
    terrainProfile: { reliefScale: 0.85, ridgeScale: 0.72, duneFactor: 0, gorgeDepth: 0.35, plateauStep: 0 },
    strataStrength: 0,
    strataTintA: '#2a3827',
    strataTintB: '#1c291b',
    hasCeiling: false,
    roadWetness: 0.98,
    snowCoverage: 0.0,
    fogColor: '#7a9483',
    fogDensity: 0.0043,
    skyZenith: '#3e5e5a',
    skyHorizon: '#a4bfb0',
    cloudLight: '#e3ede5',
    cloudDark: '#5b7268',
    sunColor: '#f7f4d8',
    sunIntensity: 2.8,
    sunElevation: 0.44,
    sunAzimuth: 1.4,
    hemiSky: '#9ec0ab',
    hemiGround: '#202d1e',
    hemiIntensity: 1.55,
    envIntensity: 1.25,
    headlightStrength: 0.88,
    groundColor: '#2c4c26',
    rockColor: '#3a423b',
    shoulderColor: '#3d5731',
    reflectorColor: '#56ff9a',
    foliageTint: '#3e772a',
    foliageSnow: 0.0,
    grading: {
      shadowTint: [0.92, 1.01, 0.96],
      highlightTint: [1.02, 1.04, 0.97],
      saturation: 1.1,
      contrast: 1.08,
      vignette: 0.28,
      godRayStrength: 0.35,
      godRayColor: [0.88, 0.98, 0.84],
    },
  },
  plains: {
    id: 'plains',
    name: 'Plains',
    season: 'Emerald Meadows',
    description: 'Sweeping sunlit green-gold hills, broad oak groves, and breezy wildflowers.',
    shoulderStyle: 'forestCurb',
    weatherType: 'mist',
    treeStyle: 'oak',
    terrainProfile: { reliefScale: 0.55, ridgeScale: 0.28, duneFactor: 0, gorgeDepth: 0, plateauStep: 0 },
    strataStrength: 0,
    strataTintA: '#5b6b48',
    strataTintB: '#465439',
    hasCeiling: false,
    roadWetness: 0.48,
    snowCoverage: 0.0,
    fogColor: '#9ec0cf',
    fogDensity: 0.0028,
    skyZenith: '#3c77b8',
    skyHorizon: '#b9d8e6',
    cloudLight: '#ffffff',
    cloudDark: '#87a5bd',
    sunColor: '#fff4dc',
    sunIntensity: 2.75,
    sunElevation: 0.48,
    sunAzimuth: 0.95,
    hemiSky: '#a8d1ec',
    hemiGround: '#435b2c',
    hemiIntensity: 1.45,
    envIntensity: 1.12,
    headlightStrength: 0.3,
    groundColor: '#4c7b32',
    rockColor: '#4b5548',
    shoulderColor: '#5a7f3c',
    reflectorColor: '#ffaa32',
    foliageTint: '#366826',
    foliageSnow: 0.0,
    grading: {
      shadowTint: [0.95, 1.0, 1.04],
      highlightTint: [1.03, 1.04, 0.98],
      saturation: 1.1,
      contrast: 1.06,
      vignette: 0.2,
      godRayStrength: 0.22,
      godRayColor: [0.98, 0.95, 0.82],
    },
  },
  savanna: {
    id: 'savanna',
    name: 'Savanna',
    season: 'Golden Sunset',
    description: 'Warm ochre grasslands, flat-topped fractal acacias, and blazing sunset rays.',
    shoulderStyle: 'forestCurb',
    weatherType: 'dust',
    treeStyle: 'acacia',
    terrainProfile: { reliefScale: 0.62, ridgeScale: 0.42, duneFactor: 0.25, gorgeDepth: 0, plateauStep: 0.2 },
    strataStrength: 0.25,
    strataTintA: '#9f6e3a',
    strataTintB: '#7a522b',
    hasCeiling: false,
    roadWetness: 0.34,
    snowCoverage: 0.0,
    fogColor: '#d99658',
    fogDensity: 0.0036,
    skyZenith: '#3b426b',
    skyHorizon: '#ee9b56',
    cloudLight: '#ffca82',
    cloudDark: '#754d48',
    sunColor: '#ffab5c',
    sunIntensity: 2.75,
    sunElevation: 0.17,
    sunAzimuth: 0.72,
    hemiSky: '#eca166',
    hemiGround: '#5d4221',
    hemiIntensity: 1.4,
    envIntensity: 1.1,
    headlightStrength: 0.9,
    groundColor: '#a6823b',
    rockColor: '#694e34',
    shoulderColor: '#98773c',
    reflectorColor: '#ff8a28',
    foliageTint: '#556125',
    foliageSnow: 0.0,
    grading: {
      shadowTint: [1.02, 0.94, 0.86],
      highlightTint: [1.14, 0.98, 0.82],
      saturation: 1.14,
      contrast: 1.09,
      vignette: 0.26,
      godRayStrength: 0.4,
      godRayColor: [1.0, 0.72, 0.38],
    },
  },
  ruins: {
    id: 'ruins',
    name: 'Underground Ruins',
    season: 'Subterranean Cavern',
    description: 'Vaulted ancient stone cavern highway with glowing crystals, torches, and wet stone tarmac.',
    shoulderStyle: 'guardrail',
    weatherType: 'embers',
    treeStyle: 'ruinPillar',
    terrainProfile: { reliefScale: 1.28, ridgeScale: 1.35, duneFactor: 0, gorgeDepth: 1.45, plateauStep: 0.4 },
    strataStrength: 0.4,
    strataTintA: '#2a3747',
    strataTintB: '#1b2633',
    hasCeiling: true,
    roadWetness: 0.95,
    snowCoverage: 0.0,
    fogColor: '#121b1a',
    fogDensity: 0.0062,
    skyZenith: '#080e0e',
    skyHorizon: '#162925',
    cloudLight: '#234a40',
    cloudDark: '#0a1211',
    sunColor: '#8dffcb',
    sunIntensity: 1.95,
    sunElevation: 0.58,
    sunAzimuth: 0.85,
    hemiSky: '#3b6154',
    hemiGround: '#24292b',
    hemiIntensity: 2.25,
    envIntensity: 1.4,
    headlightStrength: 2.15,
    groundColor: '#272c2e',
    rockColor: '#31373a',
    shoulderColor: '#2e3438',
    reflectorColor: '#2cff9a',
    foliageTint: '#16e885',
    foliageSnow: 0.0,
    grading: {
      shadowTint: [0.84, 1.01, 1.09],
      highlightTint: [1.06, 0.98, 0.94],
      saturation: 1.08,
      contrast: 1.14,
      vignette: 0.4,
      godRayStrength: 0.42,
      godRayColor: [0.35, 0.92, 0.88],
    },
  },
  allinone: {
    id: 'allinone',
    name: 'All-in-One World',
    season: 'All 9 Biomes',
    description: 'Seamless grand tour blending snow, forest, plains, savanna, desert, canyon & crystal ruins.',
    shoulderStyle: 'guardrail',
    weatherType: 'snow',
    treeStyle: 'pine',
    terrainProfile: { reliefScale: 1.0, ridgeScale: 0.9, duneFactor: 0.2, gorgeDepth: 0.5, plateauStep: 0.3 },
    strataStrength: 0.35,
    strataTintA: '#b84b2c',
    strataTintB: '#d87d4a',
    hasCeiling: true,
    roadWetness: 0.65,
    snowCoverage: 0.5,
    fogColor: '#9db1c4',
    fogDensity: 0.0045,
    skyZenith: '#42607c',
    skyHorizon: '#b9cad8',
    cloudLight: '#e8eef2',
    cloudDark: '#63768a',
    sunColor: '#fff0d6',
    sunIntensity: 2.35,
    sunElevation: 0.36,
    sunAzimuth: 0.95,
    hemiSky: '#a8c2d6',
    hemiGround: '#323c36',
    hemiIntensity: 1.5,
    envIntensity: 1.2,
    headlightStrength: 0.9,
    groundColor: '#78916b',
    rockColor: '#48525c',
    shoulderColor: '#707d85',
    reflectorColor: '#ff5a36',
    foliageTint: '#366826',
    foliageSnow: 0.4,
    grading: {
      shadowTint: [0.95, 0.98, 1.03],
      highlightTint: [1.03, 1.01, 0.97],
      saturation: 1.08,
      contrast: 1.08,
      vignette: 0.28,
      godRayStrength: 0.32,
      godRayColor: [0.95, 0.92, 0.82],
    },
  },
};

export const ALL_IN_ONE_ZONES: Exclude<MapId, 'allinone'>[] = [
  'winter',
  'misty',
  'twilight',
  'plains',
  'savanna',
  'desert',
  'canyon',
  'rainforest',
  'ruins',
];

const _colA = new THREE.Color();
const _colB = new THREE.Color();

function lerpHex(hexA: string, hexB: string, t: number): string {
  _colA.set(hexA);
  _colB.set(hexB);
  _colA.lerp(_colB, t);
  return `#${_colA.getHexString()}`;
}

/**
 * Samples a smoothly interpolated MapConfig at normalized spline parameter t in [0, 1)
 * for the All-in-One World seamless 9-biome grand tour.
 */
export function sampleBlendedMapAtT(tNorm: number): MapConfig & { zoneIndex: number; zoneBlend: number } {
  const n = ALL_IN_ONE_ZONES.length;
  const wrapped = ((tNorm % 1) + 1) % 1;
  const scaled = wrapped * n;
  const i0 = Math.floor(scaled) % n;
  const i1 = (i0 + 1) % n;
  const frac = scaled - Math.floor(scaled);
  const w = THREE.MathUtils.smoothstep(frac, 0.7, 1.0);

  const a = MAP_CONFIGS[ALL_IN_ONE_ZONES[i0]];
  const b = MAP_CONFIGS[ALL_IN_ONE_ZONES[i1]];
  const dom = w < 0.5 ? a : b;

  return {
    ...dom,
    id: 'allinone',
    name: 'All-in-One World',
    season: `${dom.name} Zone`,
    terrainProfile: {
      reliefScale: THREE.MathUtils.lerp(a.terrainProfile.reliefScale, b.terrainProfile.reliefScale, w),
      ridgeScale: THREE.MathUtils.lerp(a.terrainProfile.ridgeScale, b.terrainProfile.ridgeScale, w),
      duneFactor: THREE.MathUtils.lerp(a.terrainProfile.duneFactor, b.terrainProfile.duneFactor, w),
      gorgeDepth: THREE.MathUtils.lerp(a.terrainProfile.gorgeDepth, b.terrainProfile.gorgeDepth, w),
      plateauStep: THREE.MathUtils.lerp(a.terrainProfile.plateauStep, b.terrainProfile.plateauStep, w),
    },
    strataStrength: THREE.MathUtils.lerp(a.strataStrength, b.strataStrength, w),
    strataTintA: lerpHex(a.strataTintA, b.strataTintA, w),
    strataTintB: lerpHex(a.strataTintB, b.strataTintB, w),
    roadWetness: THREE.MathUtils.lerp(a.roadWetness, b.roadWetness, w),
    snowCoverage: THREE.MathUtils.lerp(a.snowCoverage, b.snowCoverage, w),
    fogColor: lerpHex(a.fogColor, b.fogColor, w),
    fogDensity: THREE.MathUtils.lerp(a.fogDensity, b.fogDensity, w),
    skyZenith: lerpHex(a.skyZenith, b.skyZenith, w),
    skyHorizon: lerpHex(a.skyHorizon, b.skyHorizon, w),
    cloudLight: lerpHex(a.cloudLight, b.cloudLight, w),
    cloudDark: lerpHex(a.cloudDark, b.cloudDark, w),
    sunColor: lerpHex(a.sunColor, b.sunColor, w),
    sunIntensity: THREE.MathUtils.lerp(a.sunIntensity, b.sunIntensity, w),
    sunElevation: THREE.MathUtils.lerp(a.sunElevation, b.sunElevation, w),
    sunAzimuth: THREE.MathUtils.lerp(a.sunAzimuth, b.sunAzimuth, w),
    hemiSky: lerpHex(a.hemiSky, b.hemiSky, w),
    hemiGround: lerpHex(a.hemiGround, b.hemiGround, w),
    hemiIntensity: THREE.MathUtils.lerp(a.hemiIntensity, b.hemiIntensity, w),
    envIntensity: THREE.MathUtils.lerp(a.envIntensity, b.envIntensity, w),
    headlightStrength: THREE.MathUtils.lerp(a.headlightStrength, b.headlightStrength, w),
    groundColor: lerpHex(a.groundColor, b.groundColor, w),
    rockColor: lerpHex(a.rockColor, b.rockColor, w),
    shoulderColor: lerpHex(a.shoulderColor, b.shoulderColor, w),
    reflectorColor: lerpHex(a.reflectorColor, b.reflectorColor, w),
    foliageTint: lerpHex(a.foliageTint, b.foliageTint, w),
    foliageSnow: THREE.MathUtils.lerp(a.foliageSnow, b.foliageSnow, w),
    grading: {
      shadowTint: [
        THREE.MathUtils.lerp(a.grading.shadowTint[0], b.grading.shadowTint[0], w),
        THREE.MathUtils.lerp(a.grading.shadowTint[1], b.grading.shadowTint[1], w),
        THREE.MathUtils.lerp(a.grading.shadowTint[2], b.grading.shadowTint[2], w),
      ],
      highlightTint: [
        THREE.MathUtils.lerp(a.grading.highlightTint[0], b.grading.highlightTint[0], w),
        THREE.MathUtils.lerp(a.grading.highlightTint[1], b.grading.highlightTint[1], w),
        THREE.MathUtils.lerp(a.grading.highlightTint[2], b.grading.highlightTint[2], w),
      ],
      saturation: THREE.MathUtils.lerp(a.grading.saturation, b.grading.saturation, w),
      contrast: THREE.MathUtils.lerp(a.grading.contrast, b.grading.contrast, w),
      vignette: THREE.MathUtils.lerp(a.grading.vignette, b.grading.vignette, w),
      godRayStrength: THREE.MathUtils.lerp(a.grading.godRayStrength, b.grading.godRayStrength, w),
      godRayColor: [
        THREE.MathUtils.lerp(a.grading.godRayColor[0], b.grading.godRayColor[0], w),
        THREE.MathUtils.lerp(a.grading.godRayColor[1], b.grading.godRayColor[1], w),
        THREE.MathUtils.lerp(a.grading.godRayColor[2], b.grading.godRayColor[2], w),
      ],
    },
    zoneIndex: w < 0.5 ? i0 : i1,
    zoneBlend: w,
  };
}

export const MAP_LIST: MapConfig[] = [
  MAP_CONFIGS.allinone,
  MAP_CONFIGS.winter,
  MAP_CONFIGS.misty,
  MAP_CONFIGS.twilight,
  MAP_CONFIGS.canyon,
  MAP_CONFIGS.desert,
  MAP_CONFIGS.rainforest,
  MAP_CONFIGS.plains,
  MAP_CONFIGS.savanna,
  MAP_CONFIGS.ruins,
];
