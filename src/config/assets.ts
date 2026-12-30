import discoveredCarFiles from 'virtual:car-models';

export interface CarHandling {
  topSpeedKmh: number;
  boostSpeedKmh: number;
  massKg: number;
  peakTorqueNm: number;
  maxPowerKw: number;
  idleRpm: number;
  redlineRpm: number;
  finalDrive: number;
  gearRatios: [number, number, number, number, number, number];
  dragAreaCdA: number;
  downforceClA: number;
  tireGripMu: number;
  grip: number;
  driftFactor: number;
  suspStiffness: number;
}

export interface CarAssetConfig {
  id: string;
  relPath: string;
  fileName: string;
  name: string;
  subtitle: string;
  classLabel: string;
  modelUrl: string;
  targetLength: number;
  scale: number;
  rotationX: number;
  rotationY: number;
  yOffset: number;
  accentColor: string;
  headlightY: number;
  headlightZ: number;
  taillightY: number;
  taillightZ: number;
  hoodCamPos: [number, number, number];
  hoodCamLook: [number, number, number];
  chaseCamPos: [number, number, number];
  hasBuiltInDriver: boolean;
  handling: CarHandling;
}

interface CarOverride extends Partial<Omit<CarAssetConfig, 'id' | 'relPath' | 'fileName' | 'modelUrl'>> {}

const F1_HANDLING: CarHandling = {
  topSpeedKmh: 322,
  boostSpeedKmh: 358,
  massKg: 805,
  peakTorqueNm: 545,
  maxPowerKw: 695,
  idleRpm: 3200,
  redlineRpm: 12000,
  finalDrive: 3.45,
  gearRatios: [3.25, 2.38, 1.82, 1.44, 1.16, 0.94],
  dragAreaCdA: 0.92,
  downforceClA: 2.42,
  tireGripMu: 1.44,
  grip: 9.6,
  driftFactor: 0.14,
  suspStiffness: 1.35,
};

const GT3_HANDLING: CarHandling = {
  topSpeedKmh: 294,
  boostSpeedKmh: 328,
  massKg: 1310,
  peakTorqueNm: 645,
  maxPowerKw: 458,
  idleRpm: 1100,
  redlineRpm: 8000,
  finalDrive: 3.42,
  gearRatios: [3.08, 2.14, 1.6, 1.24, 0.98, 0.81],
  dragAreaCdA: 0.77,
  downforceClA: 1.1,
  tireGripMu: 1.24,
  grip: 8.7,
  driftFactor: 0.24,
  suspStiffness: 1.18,
};

const PROTOTYPE_HANDLING: CarHandling = {
  topSpeedKmh: 332,
  boostSpeedKmh: 365,
  massKg: 940,
  peakTorqueNm: 680,
  maxPowerKw: 540,
  idleRpm: 1400,
  redlineRpm: 8800,
  finalDrive: 3.32,
  gearRatios: [3.12, 2.22, 1.66, 1.28, 1.0, 0.82],
  dragAreaCdA: 0.66,
  downforceClA: 1.85,
  tireGripMu: 1.36,
  grip: 9.1,
  driftFactor: 0.18,
  suspStiffness: 1.28,
};

/**
 * Per-car overrides keyed by relative path, folder name, or filename.
 * Every .glb / .gltf inside public/models/cars/ (including extracted Sketchfab zips) is auto-registered.
 */
export const CAR_OVERRIDES: Record<string, CarOverride> = {
  '2026_mercedes_w17.glb': {
    name: '2026 Mercedes W17',
    subtitle: 'Ground-Effect Formula 1',
    classLabel: 'FORMULA 1',
    targetLength: 4.6,
    accentColor: '#00d2be',
    headlightY: 0.34,
    headlightZ: 2.08,
    taillightY: 0.42,
    taillightZ: -2.2,
    hoodCamPos: [0, 1.04, -0.2],
    hoodCamLook: [0, 0.52, 8.8],
    chaseCamPos: [0, 1.65, -4.85],
    hasBuiltInDriver: true,
    handling: F1_HANDLING,
  },
  '2026-redbull-rb22': {
    name: '2026 Red Bull RB22',
    subtitle: 'Oracle Works F1 Spec',
    classLabel: 'FORMULA 1',
    targetLength: 4.6,
    accentColor: '#2563eb',
    headlightY: 0.34,
    headlightZ: 2.08,
    taillightY: 0.42,
    taillightZ: -2.2,
    hoodCamPos: [0, 1.04, -0.2],
    hoodCamLook: [0, 0.52, 8.8],
    chaseCamPos: [0, 1.65, -4.85],
    hasBuiltInDriver: true,
    handling: { ...F1_HANDLING, topSpeedKmh: 324, boostSpeedKmh: 360 },
  },
  '2026_audi_r26.glb': {
    name: '2026 Audi R26',
    subtitle: 'Works F1 Concept',
    classLabel: 'FORMULA 1',
    targetLength: 4.6,
    accentColor: '#ff3b30',
    headlightY: 0.34,
    headlightZ: 2.08,
    taillightY: 0.42,
    taillightZ: -2.2,
    hoodCamPos: [0, 1.04, -0.2],
    hoodCamLook: [0, 0.52, 8.8],
    chaseCamPos: [0, 1.65, -4.85],
    hasBuiltInDriver: true,
    handling: { ...F1_HANDLING, topSpeedKmh: 318, boostSpeedKmh: 355 },
  },
  '2000_lamborghini_diablo_gt.glb': {
    name: 'Lamborghini Diablo GT',
    subtitle: '6.0L V12 Alpine Legend',
    classLabel: 'SUPERCAR',
    targetLength: 4.5,
    accentColor: '#ff9500',
    handling: {
      topSpeedKmh: 306, boostSpeedKmh: 338, massKg: 1490, peakTorqueNm: 630, maxPowerKw: 435,
      idleRpm: 1050, redlineRpm: 8200, finalDrive: 3.38, gearRatios: [2.95, 2.06, 1.52, 1.18, 0.94, 0.76],
      dragAreaCdA: 0.71, downforceClA: 0.55, tireGripMu: 1.14, grip: 8.2, driftFactor: 0.28, suspStiffness: 1.05,
    },
  },
  '2007_koenigsegg_ccxr.glb': {
    name: 'Koenigsegg CCXR',
    subtitle: 'Twin-Supercharged V8',
    classLabel: 'HYPERCAR',
    targetLength: 4.4,
    accentColor: '#f97316',
    handling: {
      topSpeedKmh: 352, boostSpeedKmh: 382, massKg: 1280, peakTorqueNm: 1060, maxPowerKw: 745,
      idleRpm: 1050, redlineRpm: 7600, finalDrive: 3.22, gearRatios: [2.88, 1.98, 1.46, 1.12, 0.89, 0.72],
      dragAreaCdA: 0.68, downforceClA: 0.65, tireGripMu: 1.18, grip: 8.4, driftFactor: 0.30, suspStiffness: 1.1,
    },
  },
  'nio_ep9_project_car_3.glb': {
    name: 'NIO EP9',
    subtitle: 'Quad-Motor Electric Hypercar',
    classLabel: 'HYPERCAR',
    targetLength: 4.75,
    accentColor: '#22d3ee',
    handling: {
      topSpeedKmh: 314, boostSpeedKmh: 342, massKg: 1735, peakTorqueNm: 1180, maxPowerKw: 1000,
      idleRpm: 1200, redlineRpm: 9000, finalDrive: 3.55, gearRatios: [2.6, 1.9, 1.45, 1.15, 0.94, 0.78],
      dragAreaCdA: 0.65, downforceClA: 1.65, tireGripMu: 1.32, grip: 8.9, driftFactor: 0.22, suspStiffness: 1.2,
    },
  },
  '2023_lamborghini_huracan_gt3_evo2.glb': {
    name: 'Huracan GT3 Evo2',
    subtitle: '5.2L V10 Endurance',
    classLabel: 'GT3',
    targetLength: 4.55,
    accentColor: '#84cc16',
    handling: { ...GT3_HANDLING, topSpeedKmh: 298, boostSpeedKmh: 332 },
  },
  'ford_mustang_gt3.glb': {
    name: 'Ford Mustang GT3',
    subtitle: 'Endurance Track Spec',
    classLabel: 'GT3',
    targetLength: 4.5,
    accentColor: '#38bdf8',
    handling: GT3_HANDLING,
  },
  '2021-bmw-m4-gt3': {
    name: 'BMW M4 GT3',
    subtitle: 'Inline-6 Factory GT3',
    classLabel: 'GT3',
    targetLength: 4.6,
    accentColor: '#60a5fa',
    handling: GT3_HANDLING,
  },
  '2020_audi_r8_lms_evo.glb': {
    name: 'Audi R8 LMS Evo',
    subtitle: 'Mid-Engine V10 GT3',
    classLabel: 'GT3',
    targetLength: 4.55,
    accentColor: '#ef4444',
    handling: GT3_HANDLING,
  },
  '2020-porsche-718-cayman-gt4': {
    name: 'Porsche 718 Cayman GT4',
    subtitle: 'Flat-6 Alpine Carver',
    classLabel: 'SPORTS',
    targetLength: 4.45,
    accentColor: '#eab308',
    handling: {
      topSpeedKmh: 288, boostSpeedKmh: 318, massKg: 1365, peakTorqueNm: 480, maxPowerKw: 340,
      idleRpm: 1000, redlineRpm: 8000, finalDrive: 3.55, gearRatios: [3.15, 2.2, 1.62, 1.26, 1.0, 0.84],
      dragAreaCdA: 0.72, downforceClA: 0.45, tireGripMu: 1.18, grip: 8.8, driftFactor: 0.24, suspStiffness: 1.1,
    },
  },
  '2021-bmw-m3-g80': {
    name: 'BMW M3 Competition (G80)',
    subtitle: 'Twin-Turbo Sport Sedan',
    classLabel: 'SPORT SEDAN',
    targetLength: 4.65,
    accentColor: '#10b981',
    handling: {
      topSpeedKmh: 290, boostSpeedKmh: 320, massKg: 1730, peakTorqueNm: 650, maxPowerKw: 380,
      idleRpm: 950, redlineRpm: 7400, finalDrive: 3.15, gearRatios: [3.05, 2.12, 1.56, 1.2, 0.96, 0.78],
      dragAreaCdA: 0.76, downforceClA: 0.35, tireGripMu: 1.12, grip: 8.3, driftFactor: 0.32, suspStiffness: 1.0,
    },
  },
  '2025_bmw_m3_cs_touring.glb': {
    name: 'BMW M3 CS Touring',
    subtitle: 'High-Speed Alpine Wagon',
    classLabel: 'SPORT WAGON',
    targetLength: 4.7,
    accentColor: '#14b8a6',
    handling: {
      topSpeedKmh: 295, boostSpeedKmh: 324, massKg: 1850, peakTorqueNm: 650, maxPowerKw: 405,
      idleRpm: 950, redlineRpm: 7400, finalDrive: 3.15, gearRatios: [3.05, 2.12, 1.56, 1.2, 0.96, 0.78],
      dragAreaCdA: 0.80, downforceClA: 0.38, tireGripMu: 1.14, grip: 8.4, driftFactor: 0.3, suspStiffness: 1.02,
    },
  },
  '2005_bmw_m3-gtr_2_team_bmw_motorsport.glb': {
    name: '2005 BMW M3 GTR',
    subtitle: 'V8 Endurance Legend',
    classLabel: 'GT RACE',
    targetLength: 4.55,
    accentColor: '#3b82f6',
    handling: { ...GT3_HANDLING, topSpeedKmh: 292, boostSpeedKmh: 324 },
  },
  '2004_cadillac_cts-v_race_car.glb': {
    name: 'Cadillac CTS-V Race Car',
    subtitle: 'SCCA GT V8',
    classLabel: 'GT RACE',
    targetLength: 4.75,
    accentColor: '#94a3b8',
    handling: GT3_HANDLING,
  },
  '2022_shotgun_67_mustang_fastback_weaver_customs.glb': {
    name: "'67 Mustang Shotgun",
    subtitle: 'Weaver Customs Fastback',
    classLabel: 'CUSTOM MUSCLE',
    targetLength: 4.6,
    accentColor: '#f5b841',
    handling: {
      topSpeedKmh: 282, boostSpeedKmh: 315, massKg: 1610, peakTorqueNm: 740, maxPowerKw: 470,
      idleRpm: 920, redlineRpm: 7200, finalDrive: 3.25, gearRatios: [2.88, 1.98, 1.46, 1.12, 0.89, 0.73],
      dragAreaCdA: 0.84, downforceClA: 0.35, tireGripMu: 1.04, grip: 7.4, driftFactor: 0.38, suspStiffness: 0.92,
    },
  },
  '1962-ferrari-250-gto': {
    name: '1962 Ferrari 250 GTO',
    subtitle: '3.0L Colombo V12 Classic',
    classLabel: 'CLASSIC GT',
    targetLength: 4.35,
    accentColor: '#dc2626',
    handling: {
      topSpeedKmh: 274, boostSpeedKmh: 302, massKg: 980, peakTorqueNm: 380, maxPowerKw: 260,
      idleRpm: 1100, redlineRpm: 7800, finalDrive: 3.55, gearRatios: [2.95, 2.08, 1.56, 1.22, 0.98, 0.84],
      dragAreaCdA: 0.72, downforceClA: 0.25, tireGripMu: 1.02, grip: 7.8, driftFactor: 0.34, suspStiffness: 0.9,
    },
  },
  '1991-jaguar-xjr-14': {
    name: '1991 Jaguar XJR-14',
    subtitle: 'Group C Prototype',
    classLabel: 'PROTOTYPE',
    targetLength: 4.75,
    accentColor: '#a855f7',
    handling: PROTOTYPE_HANDLING,
  },
  '1997-panoz-esperante-gtr-1': {
    name: 'Panoz Esperante GTR-1',
    subtitle: 'Front-V8 GT1 Prototype',
    classLabel: 'GT1',
    targetLength: 4.7,
    accentColor: '#f43f5e',
    handling: { ...PROTOTYPE_HANDLING, topSpeedKmh: 318, boostSpeedKmh: 350 },
  },
  '1999-audi-r8c': {
    name: '1999 Audi R8C',
    subtitle: 'Le Mans Twin-Turbo Coupe',
    classLabel: 'PROTOTYPE',
    targetLength: 4.7,
    accentColor: '#e2e8f0',
    handling: PROTOTYPE_HANDLING,
  },
};

function formatCarName(relPath: string): string {
  const parts = relPath.split('/');
  const stem = parts.length > 1 ? parts[0] : parts[0].replace(/\.(glb|gltf)$/i, '');
  return stem.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

const PREFERRED_ORDER = [
  '2026_mercedes_w17.glb',
  '2026-redbull-rb22',
  '2000_lamborghini_diablo_gt.glb',
  '2007_koenigsegg_ccxr.glb',
  'ford_mustang_gt3.glb',
  '2023_lamborghini_huracan_gt3_evo2.glb',
  '2021-bmw-m4-gt3',
  '2021-bmw-m3-g80',
  '2025_bmw_m3_cs_touring.glb',
  '2005_bmw_m3-gtr_2_team_bmw_motorsport.glb',
  '2020-porsche-718-cayman-gt4',
  '2020_audi_r8_lms_evo.glb',
  '2022_shotgun_67_mustang_fastback_weaver_customs.glb',
  'nio_ep9_project_car_3.glb',
  '2004_cadillac_cts-v_race_car.glb',
  '1962-ferrari-250-gto',
  '1991-jaguar-xjr-14',
  '1997-panoz-esperante-gtr-1',
  '1999-audi-r8c',
  '2026_audi_r26.glb',
];

function matchOverrideKey(relPath: string): string {
  const folder = relPath.includes('/') ? relPath.split('/')[0] : '';
  const fileName = relPath.split('/').pop() || relPath;
  if (CAR_OVERRIDES[relPath]) return relPath;
  if (folder && CAR_OVERRIDES[folder]) return folder;
  return fileName;
}

const sortedFiles = [...discoveredCarFiles].sort((a, b) => {
  const ka = matchOverrideKey(a);
  const kb = matchOverrideKey(b);
  const ia = PREFERRED_ORDER.indexOf(ka);
  const ib = PREFERRED_ORDER.indexOf(kb);
  if (ia !== -1 && ib !== -1) return ia - ib;
  if (ia !== -1) return -1;
  if (ib !== -1) return 1;
  return a.localeCompare(b);
});

export const CAR_ASSETS: CarAssetConfig[] = sortedFiles.map((relPath) => {
  const key = matchOverrideKey(relPath);
  const fileName = relPath.split('/').pop() || relPath;
  const folder = relPath.includes('/') ? relPath.split('/')[0] : '';
  const ov = CAR_OVERRIDES[key] || {};
  const idBase = (folder || fileName.replace(/\.(glb|gltf)$/i, '')).replace(/[^a-zA-Z0-9_-]/g, '_');
  const encodedPath = relPath.split('/').map(encodeURIComponent).join('/');

  return {
    id: idBase,
    relPath,
    fileName,
    name: ov.name ?? formatCarName(relPath),
    subtitle: ov.subtitle ?? 'Custom Imported Chassis',
    classLabel: ov.classLabel ?? 'CUSTOM',
    modelUrl: `/models/cars/${encodedPath}`,
    targetLength: ov.targetLength ?? 4.5,
    scale: ov.scale ?? 1.0,
    rotationX: ov.rotationX ?? 0,
    rotationY: ov.rotationY ?? 0,
    yOffset: ov.yOffset ?? 0,
    accentColor: ov.accentColor ?? '#ff2c55',
    headlightY: ov.headlightY ?? 0.52,
    headlightZ: ov.headlightZ ?? 2.05,
    taillightY: ov.taillightY ?? 0.62,
    taillightZ: ov.taillightZ ?? -2.14,
    hoodCamPos: ov.hoodCamPos ?? [0, 1.44, 0.62],
    hoodCamLook: ov.hoodCamLook ?? [0, 0.98, 12.0],
    chaseCamPos: ov.chaseCamPos ?? [0, 1.72, -4.95],
    hasBuiltInDriver: ov.hasBuiltInDriver ?? ov.classLabel === 'FORMULA 1',
    handling: ov.handling ?? GT3_HANDLING,
  };
});

export const TRAFFIC_PACK_URLS = [
  '/models/source_engine_vehicles.glb',
  '/models/souce_engine_vehicles.glb',
];

export const TREE_ASSET = {
  modelUrl: '/models/tree.glb',
  preferProceduralFractal: true,
  targetHeight: 13.5,
};
