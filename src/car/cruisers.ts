import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { TRAFFIC_PACK_URLS } from '../config/assets.js';
import type { TrackCircuit } from '../scene/trackCircuit.js';
import type { MapConfig } from '../config/maps.js';

interface VehicleClusterDef {
  name: string;
  xMin: number;
  xMax: number;
  zMin: number; // world Z after Sketchfab_model R_x(-90deg), so z_world = -y_raw
  zMax: number;
  rotationY: number;
}

/**
 * Spatial vehicle clusters inside source_engine_vehicles.glb (world XZ after root -90 X rotation).
 */
const SOURCE_VEHICLE_CLUSTERS: VehicleClusterDef[] = [
  { name: 'Coupe_A', xMin: -12.3, xMax: -10.2, zMin: -4.9, zMax: -0.9, rotationY: Math.PI },
  { name: 'SUV_B', xMin: -12.3, xMax: -10.2, zMin: -0.8, zMax: 2.8, rotationY: Math.PI },
  { name: 'Sedan_C', xMin: -10.2, xMax: -8.4, zMin: -4.9, zMax: -1.3, rotationY: Math.PI },
  { name: 'Utility_D', xMin: -10.2, xMax: -8.4, zMin: -1.0, zMax: 2.6, rotationY: Math.PI },
  { name: 'Compact_E', xMin: -8.3, xMax: -6.5, zMin: -4.9, zMax: -1.8, rotationY: Math.PI },
  { name: 'Sport_F', xMin: -6.3, xMax: -4.4, zMin: -4.9, zMax: -2.0, rotationY: Math.PI },
  { name: 'Wagon_G', xMin: -4.4, xMax: -2.7, zMin: -4.9, zMax: -1.6, rotationY: Math.PI },
];

interface TrafficCar {
  root: THREE.Group;
  taillightMat: THREE.MeshStandardMaterial;
  coneMat: THREE.ShaderMaterial;
  t: number;
  lane: number; // +1 right lane, -1 left lane
  lateral: number;
  baseSpeed: number;
  currentSpeed: number;
  phase: number;
}

/**
 * Extracts real individual vehicles from source_engine_vehicles.glb and drives
 * them along the circuit with proper lane discipline, headway braking, brake lights,
 * volumetric headlights, and player avoidance.
 */
export class TrafficSystem {
  public readonly positions: THREE.Vector3[] = [];
  private readonly cars: TrafficCar[] = [];
  private readonly circuit: TrackCircuit;

  private constructor(cars: TrafficCar[], circuit: TrackCircuit) {
    this.cars = cars;
    this.circuit = circuit;
    for (const c of cars) this.positions.push(c.root.position);
  }

  static async spawn(circuit: TrackCircuit, scene: THREE.Scene): Promise<TrafficSystem> {
    const prototypes = await loadVehiclePackPrototypes();
    if (prototypes.length === 0) {
      return new TrafficSystem([], circuit);
    }

    const specs = [
      { t: 0.012, lane: 1, speed: 34 },
      { t: 0.048, lane: -1, speed: 39 },
      { t: 0.115, lane: 1, speed: 32 },
      { t: 0.195, lane: -1, speed: 41 },
      { t: 0.285, lane: 1, speed: 36 },
      { t: 0.39, lane: -1, speed: 38 },
      { t: 0.50, lane: 1, speed: 33 },
      { t: 0.62, lane: -1, speed: 40 },
      { t: 0.75, lane: 1, speed: 35 },
      { t: 0.885, lane: -1, speed: 37 },
    ];

    const cars: TrafficCar[] = [];
    for (let i = 0; i < specs.length; i++) {
      const sp = specs[i];
      const proto = prototypes[i % prototypes.length];
      const built = buildTrafficCarInstance(proto);
      built.root.name = `Traffic_${i}_${proto.name}`;
      scene.add(built.root);
      cars.push({
        root: built.root,
        taillightMat: built.taillightMat,
        coneMat: built.coneMat,
        t: sp.t,
        lane: sp.lane,
        lateral: sp.lane * 2.9,
        baseSpeed: sp.speed,
        currentSpeed: sp.speed,
        phase: i * 1.4,
      });
    }

    return new TrafficSystem(cars, circuit);
  }

  private volumetricsOn = true;
  private headlightStrength = 0.6;

  applyMap(map: MapConfig) {
    this.headlightStrength = map.headlightStrength;
    for (const c of this.cars) {
      c.coneMat.uniforms.uStrength.value = this.volumetricsOn ? 0.2 * map.headlightStrength : 0.0;
    }
  }

  setVolumetricsEnabled(enabled: boolean) {
    this.volumetricsOn = enabled;
    for (const c of this.cars) {
      c.coneMat.uniforms.uStrength.value = enabled ? 0.2 * this.headlightStrength : 0.0;
    }
  }

  update(dt: number, elapsed: number, playerPos: THREE.Vector3) {
    const len = this.circuit.totalLength;

    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];

      // Check headway to any traffic car ahead in the same lane (wrapped t distance)
      let targetSpeed = c.baseSpeed + Math.sin(elapsed * 0.25 + c.phase) * 3.0;
      let braking = false;

      for (let j = 0; j < this.cars.length; j++) {
        if (i === j) continue;
        const other = this.cars[j];
        if (Math.abs(other.lateral - c.lateral) > 2.2) continue;
        let dtForward = other.t - c.t;
        if (dtForward < 0) dtForward += 1;
        const distMeters = dtForward * len;
        if (distMeters > 0.5 && distMeters < 26) {
          targetSpeed = Math.min(targetSpeed, Math.max(14, other.currentSpeed - 4));
          braking = true;
        }
      }

      // Keep traffic cars strictly inside their assigned lane (only slow smoothly for ahead vehicles in same lane)
      let desiredLat = c.lane * 2.9 + Math.sin(elapsed * 0.22 + c.phase) * 0.14;
      const distPlayerSq = c.root.position.distanceToSquared(playerPos);
      if (distPlayerSq < 210) {
        const pProj = this.circuit.project(playerPos.x, playerPos.z);
        let fwdToPlayer = pProj.t - c.t;
        if (fwdToPlayer < 0) fwdToPlayer += 1;
        if (fwdToPlayer > 0 && fwdToPlayer * len < 14 && Math.abs(pProj.lateral - c.lateral) < 2.1) {
          targetSpeed = Math.min(targetSpeed, 18);
          braking = true;
        }
      }

      const accelRate = braking ? 18.0 : 8.5;
      c.currentSpeed = THREE.MathUtils.lerp(c.currentSpeed, targetSpeed, Math.min(1, dt * accelRate));
      c.lateral = THREE.MathUtils.lerp(c.lateral, desiredLat, Math.min(1, dt * 1.8));
      c.t = (c.t + (c.currentSpeed * dt) / len) % 1;

      const p = this.circuit.pointAtLateral(c.t, c.lateral);
      const fwd = this.circuit.tangentAt(c.t);
      const bank = this.circuit.bankAngleAt(c.t);

      c.root.position.copy(p);
      const yaw = Math.atan2(fwd.x, fwd.z);
      c.root.rotation.set(-fwd.y * 0.35, yaw, -bank * 0.65, 'YXZ');

      // Brake lights brighten cleanly when slowing
      c.taillightMat.emissiveIntensity = braking ? 9.0 : 3.6;
    }
  }
}

interface ExtractedProto {
  name: string;
  group: THREE.Group;
  length: number;
  width: number;
  height: number;
}

async function loadVehiclePackPrototypes(): Promise<ExtractedProto[]> {
  let buf: ArrayBuffer | null = null;
  for (const url of TRAFFIC_PACK_URLS) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const b = await res.arrayBuffer();
        if (b.byteLength >= 12 && new DataView(b).getUint32(0, true) === 0x46546c67) {
          buf = b;
          break;
        }
      }
    } catch {
      // try next URL
    }
  }
  if (!buf) return [];

  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(buf, '');
  gltf.scene.updateMatrixWorld(true);

  const sourceMeshes: { mesh: THREE.Mesh; worldMat: THREE.Matrix4 }[] = [];
  gltf.scene.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      sourceMeshes.push({ mesh: obj as THREE.Mesh, worldMat: obj.matrixWorld.clone() });
    }
  });

  const protos: ExtractedProto[] = [];

  for (const cl of SOURCE_VEHICLE_CLUSTERS) {
    const vehicleGroup = new THREE.Group();
    let triTotal = 0;

    for (const { mesh, worldMat } of sourceMeshes) {
      const splitGeo = extractTrianglesInBox(mesh.geometry, worldMat, cl.xMin, cl.xMax, cl.zMin, cl.zMax);
      if (!splitGeo) continue;
      triTotal += splitGeo.attributes.position.count / 3;
      const part = new THREE.Mesh(splitGeo, mesh.material);
      part.castShadow = true;
      part.receiveShadow = true;
      vehicleGroup.add(part);
    }

    if (triTotal < 180) continue;

    // Normalize extracted vehicle: scale to ~4.4m, center X/Z, rest flush at y=0, orient +Z
    const box = new THREE.Box3().setFromObject(vehicleGroup);
    const sz = box.getSize(new THREE.Vector3());
    const maxLen = Math.max(sz.x, sz.z, 0.1);
    const scale = 4.4 / maxLen;

    const holder = new THREE.Group();
    vehicleGroup.scale.setScalar(scale);
    vehicleGroup.rotation.y = cl.rotationY;
    vehicleGroup.updateMatrixWorld(true);

    const sBox = new THREE.Box3().setFromObject(vehicleGroup);
    const c = sBox.getCenter(new THREE.Vector3());
    vehicleGroup.position.x -= c.x;
    vehicleGroup.position.z -= c.z;
    vehicleGroup.position.y -= sBox.min.y;
    holder.add(vehicleGroup);

    const finalBox = new THREE.Box3().setFromObject(holder);
    const finalSize = finalBox.getSize(new THREE.Vector3());
    protos.push({
      name: cl.name,
      group: holder,
      length: finalSize.z,
      width: finalSize.x,
      height: finalSize.y,
    });
  }

  return protos;
}

/**
 * Extracts all triangles from a geometry (transformed by worldMat) whose centroids fall inside [xMin..xMax, zMin..zMax].
 */
function extractTrianglesInBox(
  geo: THREE.BufferGeometry,
  worldMat: THREE.Matrix4,
  xMin: number,
  xMax: number,
  zMin: number,
  zMax: number
): THREE.BufferGeometry | null {
  const posAttr = geo.attributes.position;
  if (!posAttr) return null;
  const normAttr = geo.attributes.normal;
  const uvAttr = geo.attributes.uv;
  const index = geo.index;

  const normalMat = new THREE.Matrix3().getNormalMatrix(worldMat);
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const n0 = new THREE.Vector3();
  const n1 = new THREE.Vector3();
  const n2 = new THREE.Vector3();

  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outUv: number[] = [];

  const triCount = index ? index.count / 3 : posAttr.count / 3;
  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

    v0.fromBufferAttribute(posAttr, i0).applyMatrix4(worldMat);
    v1.fromBufferAttribute(posAttr, i1).applyMatrix4(worldMat);
    v2.fromBufferAttribute(posAttr, i2).applyMatrix4(worldMat);

    const cx = (v0.x + v1.x + v2.x) / 3;
    const cz = (v0.z + v1.z + v2.z) / 3;
    if (cx < xMin || cx > xMax || cz < zMin || cz > zMax) continue;

    outPos.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);

    if (normAttr) {
      n0.fromBufferAttribute(normAttr, i0).applyMatrix3(normalMat).normalize();
      n1.fromBufferAttribute(normAttr, i1).applyMatrix3(normalMat).normalize();
      n2.fromBufferAttribute(normAttr, i2).applyMatrix3(normalMat).normalize();
      outNorm.push(n0.x, n0.y, n0.z, n1.x, n1.y, n1.z, n2.x, n2.y, n2.z);
    }

    if (uvAttr) {
      outUv.push(
        uvAttr.getX(i0), uvAttr.getY(i0),
        uvAttr.getX(i1), uvAttr.getY(i1),
        uvAttr.getX(i2), uvAttr.getY(i2)
      );
    }
  }

  if (outPos.length === 0) return null;
  const res = new THREE.BufferGeometry();
  res.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  if (outNorm.length > 0) res.setAttribute('normal', new THREE.Float32BufferAttribute(outNorm, 3));
  else res.computeVertexNormals();
  if (outUv.length > 0) res.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2));
  return res;
}

function buildTrafficCarInstance(proto: ExtractedProto) {
  const root = proto.group.clone(true);

  const hlMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: '#e6f2ff',
    emissiveIntensity: 3.4,
  });
  const tlMat = new THREE.MeshStandardMaterial({
    color: '#ff2b20',
    emissive: '#ff241c',
    emissiveIntensity: 3.8,
  });

  const frontZ = proto.length * 0.48;
  const rearZ = -proto.length * 0.48;
  const xW = Math.max(0.45, proto.width * 0.34);
  const lightY = Math.max(0.42, proto.height * 0.38);

  const lensGeo = new THREE.SphereGeometry(0.055, 8, 6);
  lensGeo.scale(1.4, 0.7, 0.6);

  const coneMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color('#dceeff') },
      uStrength: { value: 0.14 },
      uLensHeight: { value: lightY },
    },
    vertexShader: `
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
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uStrength;
      uniform float uLensHeight;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      varying float vLocalY;
      void main() {
        float edge = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))) * 0.72 + 0.14, 2.4);
        float fade = pow(vUv.y, 1.5) * smoothstep(0.0, 0.22, vUv.y) * smoothstep(0.99, 0.78, vUv.y);
        float groundClear = smoothstep(0.06, 0.36, vLocalY + uLensHeight);
        float a = edge * fade * groundClear * uStrength;
        gl_FragColor = vec4(uColor * a, a);
      }
    `,
  });

  const coneGeo = new THREE.ConeGeometry(1.05, 11.5, 14, 1, true);
  coneGeo.rotateX(-Math.PI * 0.5);
  coneGeo.translate(0, 0, 5.75);

  for (const side of [-1, 1]) {
    const hl = new THREE.Mesh(lensGeo, hlMat);
    hl.position.set(side * xW, lightY, frontZ);
    root.add(hl);

    const tl = new THREE.Mesh(lensGeo, tlMat);
    tl.position.set(side * xW, lightY + 0.08, rearZ);
    root.add(tl);

    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.position.set(side * xW, lightY, frontZ + 0.06);
    cone.rotation.x = -0.02;
    root.add(cone);
  }

  return { root, taillightMat: tlMat, coneMat };
}
