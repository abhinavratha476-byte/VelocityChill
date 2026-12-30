import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { CarAssetConfig } from '../config/assets.js';

export interface WheelSpinRig {
  pivot: THREE.Group;
  radius: number;
}

export interface LoadedCarRig {
  config: CarAssetConfig;
  root: THREE.Group;
  bodyGroup: THREE.Group;
  steeringPivot: THREE.Group | null;
  headlightMats: THREE.MeshStandardMaterial[];
  taillightMats: THREE.MeshStandardMaterial[];
  volumetricCones: THREE.Mesh[];
  volumetricConeMat: THREE.ShaderMaterial;
  headSpotLight: THREE.SpotLight | null;
  tailGlowLight: THREE.PointLight;
  wheels: WheelSpinRig[];
  frontWheels: THREE.Group[];
  boundsSize: THREE.Vector3;
}

const VOLUMETRIC_CONE_VERT = `
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewDir;
  varying float vLocalY;
  void main() {
    vUv = uv;
    vLocalY = position.y;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalV = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const VOLUMETRIC_CONE_FRAG = `
  uniform vec3 uColor;
  uniform float uStrength;
  uniform float uLensHeight;
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewDir;
  varying float vLocalY;
  void main() {
    float edgeSoft = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))) * 0.72 + 0.14, 2.4);
    float distFade = pow(vUv.y, 1.45) * smoothstep(0.0, 0.22, vUv.y) * smoothstep(0.99, 0.78, vUv.y);
    float groundClear = smoothstep(0.06, 0.38, vLocalY + uLensHeight);
    float alpha = edgeSoft * distFade * groundClear * uStrength;
    gl_FragColor = vec4(uColor * alpha, alpha);
  }
`;

const sharedLoader = new GLTFLoader();

/**
 * Loads a real .glb / .gltf car model from public/models/cars/,
 * auto-centers & auto-scales it to ~4.5m length, grounds tires flush at y=0,
 * preserves original PBR materials, and attaches emissive + volumetric lights.
 */
export async function loadCarRig(config: CarAssetConfig, includeSpotLight = true): Promise<LoadedCarRig> {
  const root = new THREE.Group();
  root.name = `Car_${config.id}`;

  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const res = await fetch(config.modelUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch car GLB ${config.modelUrl}: HTTP ${res.status}`);
  }
  const buf = await res.arrayBuffer();
  const resourceBase = config.modelUrl.slice(0, config.modelUrl.lastIndexOf('/') + 1);
  const gltf = await sharedLoader.parseAsync(buf, resourceBase);
  const model = gltf.scene;

  // Apply orientation overrides first (e.g. pitched wagons) before measuring bounds/grounding
  model.rotation.set(config.rotationX, config.rotationY, 0, 'YXZ');
  model.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(model);
  const rawSize = rawBox.getSize(new THREE.Vector3());
  const maxLen = Math.max(rawSize.x, rawSize.z, 0.001);
  const autoScale = (config.targetLength / maxLen) * config.scale;

  model.scale.multiplyScalar(autoScale);
  model.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(model);
  const boundsSize = scaledBox.getSize(new THREE.Vector3());
  const center = scaledBox.getCenter(new THREE.Vector3());
  model.position.x -= center.x;
  model.position.z -= center.z;
  model.position.y -= scaledBox.min.y;
  model.position.y += config.yOffset;

  const headlightMats: THREE.MeshStandardMaterial[] = [];
  const taillightMats: THREE.MeshStandardMaterial[] = [];
  const rawWheelNodes: THREE.Object3D[] = [];
  const steeringMeshes: THREE.Object3D[] = [];
  let detectedBuiltInDriver = false;

  model.traverse((obj) => {
    const lowerName = (obj.name || '').toLowerCase();
    if (/(driver|helmet|pilot|racingsuit|human|mannequin)/i.test(lowerName)) {
      detectedBuiltInDriver = true;
    }

    // Candidate individual wheel nodes (exclude parent groups, wheel arches, fenders, steering wheels, calipers)
    const isIgnoredPart =
      /(steering|wheel1a_3d|combined_wheels|arch|well|fender|caliper|brake|rotor|disc|skirt|spoiler)/i.test(
        lowerName
      );
    const isIndividualWheelName =
      (/^3dwheel\b/i.test(obj.name || '') || lowerName.includes('wheel')) && !isIgnoredPart;
    if (isIndividualWheelName && !obj.name.startsWith('polySurface')) {
      rawWheelNodes.push(obj);
    }

    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    mesh.geometry.computeBoundingSphere();
    const radius = mesh.geometry.boundingSphere?.radius ?? 0;
    const firstMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const isTransparent = Boolean(firstMat && (firstMat.transparent || firstMat.opacity < 0.98));
    // Only larger opaque chassis/body parts cast directional shadows (avoids rendering tiny trim/interior meshes twice)
    mesh.castShadow = !isTransparent && radius > 0.24;
    mesh.receiveShadow = true;

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m) continue;
      const std = m as THREE.MeshStandardMaterial;
      const mn = (m.name || '').toLowerCase();

      if (mn.includes('rear_light') || mn.includes('red_glass') || mn.includes('r_glass') || mn.includes('taillight')) {
        std.emissive = new THREE.Color('#ff2b20');
        std.emissiveIntensity = 4.2;
        if (!taillightMats.includes(std)) taillightMats.push(std);
      } else if (mn.includes('rev_light') || mn.includes('generics_lcd') || mn.includes('kers')) {
        std.emissiveIntensity = Math.max(std.emissiveIntensity || 1, 2.2);
      } else if (mn.includes('light_cool_white') || mn.includes('whitelight') || mn.includes('light_glass') || mn.includes('glass_light')) {
        std.emissive = new THREE.Color('#eef6ff');
        std.emissiveIntensity = 3.2;
        if (!headlightMats.includes(std)) headlightMats.push(std);
      } else if (mn.includes('paint') || mn.includes('coloured') || mn.includes('body')) {
        std.envMapIntensity = Math.max(std.envMapIntensity ?? 1.0, 1.35);
      }
    }

    // F1 Steering Wheel mesh group (Object_23..32 on W17 / R26 / RB22)
    if (
      config.fileName.includes('mercedes_w17') ||
      config.fileName.includes('audi_r26') ||
      config.relPath.includes('redbull-rb22')
    ) {
      const m = /^Object_(\d+)$/.exec(mesh.name);
      if (m) {
        const idx = parseInt(m[1], 10);
        if (idx >= 23 && idx <= 32) steeringMeshes.push(mesh);
      }
    }
  });

  bodyGroup.add(model);
  bodyGroup.updateMatrixWorld(true);

  // Re-pivot each verified individual wheel around its exact bounding-box center in bodyGroup space.
  // This prevents off-center mesh vertices or mirrored right-side GLB matrices from orbiting/bouncing.
  const wheels: WheelSpinRig[] = [];
  const frontWheels: THREE.Group[] = [];
  const acceptedSet = new Set<THREE.Object3D>();
  const wheelBox = new THREE.Box3();
  const wheelSize = new THREE.Vector3();
  const wheelCenter = new THREE.Vector3();

  for (const wObj of rawWheelNodes) {
    let ancestorAccepted = false;
    let p = wObj.parent;
    while (p) {
      if (acceptedSet.has(p)) {
        ancestorAccepted = true;
        break;
      }
      p = p.parent;
    }
    if (ancestorAccepted) continue;

    wheelBox.setFromObject(wObj);
    if (wheelBox.isEmpty()) continue;
    wheelBox.getSize(wheelSize);

    // Reject multi-wheel container nodes or oversized body groups (> 1.05m)
    if (
      wheelSize.x < 0.08 ||
      wheelSize.x > 0.78 ||
      wheelSize.y < 0.25 ||
      wheelSize.y > 1.05 ||
      wheelSize.z < 0.25 ||
      wheelSize.z > 1.05
    ) {
      continue;
    }

    acceptedSet.add(wObj);
    wheelBox.getCenter(wheelCenter);

    const steerPivot = new THREE.Group();
    steerPivot.position.copy(wheelCenter);
    steerPivot.name = `WheelSteer_${wheels.length}`;
    bodyGroup.add(steerPivot);

    const spinPivot = new THREE.Group();
    spinPivot.name = `WheelSpin_${wheels.length}`;
    steerPivot.add(spinPivot);

    bodyGroup.updateMatrixWorld(true);
    spinPivot.attach(wObj);

    const radius = Math.max(0.24, wheelSize.y * 0.5);
    wheels.push({ pivot: spinPivot, radius });

    const wLower = (wObj.name || '').toLowerCase();
    if (wLower.includes('front') || wheelCenter.z > 0.35) {
      frontWheels.push(steerPivot);
    }
  }

  let steeringPivot: THREE.Group | null = null;
  if (steeringMeshes.length > 0) {
    bodyGroup.updateMatrixWorld(true);
    const swBox = new THREE.Box3();
    for (const sm of steeringMeshes) swBox.expandByObject(sm);
    const swCenter = swBox.getCenter(new THREE.Vector3());
    steeringPivot = new THREE.Group();
    steeringPivot.position.copy(swCenter);
    bodyGroup.add(steeringPivot);
    bodyGroup.updateMatrixWorld(true);
    for (const sm of steeringMeshes) steeringPivot.attach(sm);
    addGlovedHands(steeringPivot);
  }

  // Standard (non-Formula) cars: add stylized cockpit dash + driver model if none exists in the GLB
  const isFormula = config.classLabel === 'FORMULA 1';
  if (!isFormula) {
    const seatX = -Math.min(0.36, boundsSize.x * 0.18);
    const seatY = Math.max(0.34, boundsSize.y * 0.3);
    const seatZ = 0.08;

    if (!steeringPivot) {
      steeringPivot = buildCockpitDashAndWheel(bodyGroup, seatX, seatY, seatZ, config.accentColor);
    }
    if (!config.hasBuiltInDriver && !detectedBuiltInDriver) {
      const driver = buildStylizedDriver(config.accentColor);
      driver.position.set(seatX, seatY, seatZ);
      bodyGroup.add(driver);
    }
  }

  // Always add clean emissive light lenses/bars if the GLB lacked explicit light materials
  if (headlightMats.length === 0) {
    const hlMat = new THREE.MeshStandardMaterial({
      color: '#f2f7ff',
      emissive: '#dbeeff',
      emissiveIntensity: 3.0,
      roughness: 0.15,
    });
    const lensGeo = new THREE.SphereGeometry(0.05, 10, 8);
    lensGeo.scale(1.6, 0.55, 0.85);
    const xOff = config.classLabel === 'FORMULA 1' ? 0.24 : 0.62;
    for (const side of [-1, 1]) {
      const lens = new THREE.Mesh(lensGeo, hlMat);
      lens.position.set(side * xOff, config.headlightY, config.headlightZ);
      bodyGroup.add(lens);
    }
    headlightMats.push(hlMat);
  }

  if (taillightMats.length === 0) {
    const tlMat = new THREE.MeshStandardMaterial({
      color: '#ff2b20',
      emissive: '#ff261c',
      emissiveIntensity: 3.8,
      roughness: 0.2,
    });
    const barGeo = new THREE.CapsuleGeometry(0.028, config.classLabel === 'FORMULA 1' ? 0.12 : 0.9, 4, 8);
    barGeo.rotateZ(Math.PI * 0.5);
    const tail = new THREE.Mesh(barGeo, tlMat);
    tail.position.set(0, config.taillightY, config.taillightZ);
    bodyGroup.add(tail);
    taillightMats.push(tlMat);
  }

  // Additive Fresnel volumetric headlight beams (narrower cone + ground fade prevents road intersection seams)
  const lensY = Math.max(0.42, config.headlightY);
  const volumetricConeMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color('#dbeeff') },
      uStrength: { value: 0.18 },
      uLensHeight: { value: lensY },
    },
    vertexShader: VOLUMETRIC_CONE_VERT,
    fragmentShader: VOLUMETRIC_CONE_FRAG,
  });

  const coneGeo = new THREE.ConeGeometry(1.25, 14.5, 18, 1, true);
  coneGeo.rotateX(-Math.PI * 0.5);
  coneGeo.translate(0, 0, 7.25);

  const volumetricCones: THREE.Mesh[] = [];
  const coneX = config.classLabel === 'FORMULA 1' ? 0.28 : 0.62;
  for (const side of [-1, 1]) {
    const cone = new THREE.Mesh(coneGeo, volumetricConeMat);
    cone.position.set(side * coneX, lensY, config.headlightZ + 0.08);
    cone.rotation.x = -0.02;
    cone.rotation.y = side * -0.025;
    bodyGroup.add(cone);
    volumetricCones.push(cone);
  }

  let headSpotLight: THREE.SpotLight | null = null;
  if (includeSpotLight) {
    headSpotLight = new THREE.SpotLight('#eef6ff', 120, 95, 0.62, 0.65, 1.25);
    headSpotLight.position.set(0, config.headlightY + 0.22, config.headlightZ + 0.15);
    const target = new THREE.Object3D();
    target.position.set(0, 0.1, 28);
    bodyGroup.add(target);
    headSpotLight.target = target;
    bodyGroup.add(headSpotLight);
  }

  const tailGlowLight = new THREE.PointLight('#ff2b20', 2.6, 9.5, 1.8);
  tailGlowLight.position.set(0, config.taillightY, config.taillightZ - 0.25);
  bodyGroup.add(tailGlowLight);

  return {
    config,
    root,
    bodyGroup,
    steeringPivot,
    headlightMats,
    taillightMats,
    volumetricCones,
    volumetricConeMat,
    headSpotLight,
    tailGlowLight,
    wheels,
    frontWheels,
    boundsSize,
  };
}

function buildCockpitDashAndWheel(
  bodyGroup: THREE.Group,
  seatX: number,
  seatY: number,
  seatZ: number,
  accentColor: string
): THREE.Group {
  const dashMat = new THREE.MeshStandardMaterial({ color: '#161b22', roughness: 0.72, metalness: 0.15 });
  const rimMat = new THREE.MeshStandardMaterial({ color: '#11151b', roughness: 0.45, metalness: 0.35 });
  const screenMat = new THREE.MeshStandardMaterial({
    color: '#0b1824',
    emissive: accentColor,
    emissiveIntensity: 1.4,
    roughness: 0.2,
  });

  // Compact interior dashboard shelf + digital cluster
  const dash = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.14, 0.32), dashMat);
  dash.position.set(0, seatY + 0.32, seatZ + 0.42);
  bodyGroup.add(dash);

  const cluster = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.04), screenMat);
  cluster.position.set(seatX, seatY + 0.39, seatZ + 0.32);
  cluster.rotation.x = -0.25;
  bodyGroup.add(cluster);

  // Rotating steering wheel pivot
  const pivot = new THREE.Group();
  pivot.position.set(seatX, seatY + 0.35, seatZ + 0.24);
  pivot.rotation.x = 0.28;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.018, 8, 22), rimMat);
  pivot.add(rim);
  const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.028, 0.018), dashMat);
  pivot.add(spoke);
  const centerCap = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.024, 12), screenMat);
  centerCap.rotation.x = Math.PI * 0.5;
  pivot.add(centerCap);
  bodyGroup.add(pivot);
  return pivot;
}

function buildStylizedDriver(accentColor: string): THREE.Group {
  const driver = new THREE.Group();
  driver.name = 'AttachedDriver';
  const suitMat = new THREE.MeshStandardMaterial({ color: '#1b212c', roughness: 0.78 });
  const accentMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.42, metalness: 0.25 });
  const helmetMat = new THREE.MeshStandardMaterial({ color: '#e9eef5', roughness: 0.22, metalness: 0.45 });
  const visorMat = new THREE.MeshStandardMaterial({ color: '#0b1018', roughness: 0.1, metalness: 0.85 });

  // Torso & shoulders
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.26, 4, 8), suitMat);
  torso.position.set(0, 0.22, -0.05);
  torso.rotation.x = 0.16;
  driver.add(torso);

  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.028, 6, 12), accentMat);
  collar.position.set(0, 0.39, -0.02);
  collar.rotation.x = Math.PI * 0.5;
  driver.add(collar);

  // Racing helmet & dark tinted visor
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.125, 12, 10), helmetMat);
  helmet.scale.set(0.92, 1.05, 1.08);
  helmet.position.set(0, 0.51, -0.01);
  driver.add(helmet);

  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.127, 10, 8, -0.8, 1.6, 0.9, 0.75), visorMat);
  visor.position.copy(helmet.position);
  visor.rotation.y = Math.PI * 0.5;
  driver.add(visor);

  // Arms reaching forward toward the steering wheel
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.26, 4, 8), suitMat);
    arm.position.set(side * 0.16, 0.31, 0.11);
    arm.rotation.set(1.22, side * -0.18, 0);
    driver.add(arm);

    const glove = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 6), accentMat);
    glove.position.set(side * 0.125, 0.34, 0.24);
    driver.add(glove);
  }
  return driver;
}

function addGlovedHands(steeringPivot: THREE.Group) {
  const gloveMat = new THREE.MeshStandardMaterial({ color: '#d5dee6', roughness: 0.72 });
  const sleeveMat = new THREE.MeshStandardMaterial({ color: '#181c22', roughness: 0.85 });
  for (const side of [-1, 1]) {
    const glove = new THREE.Mesh(new THREE.CapsuleGeometry(0.028, 0.055, 4, 8), gloveMat);
    glove.position.set(side * 0.115, -0.008, -0.02);
    glove.rotation.set(0.35, 0, side * 0.25);
    steeringPivot.add(glove);

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, 0.11, 8), sleeveMat);
    cuff.position.set(side * 0.13, -0.048, -0.08);
    cuff.rotation.set(1.15, 0, -side * 0.22);
    steeringPivot.add(cuff);
  }
}
