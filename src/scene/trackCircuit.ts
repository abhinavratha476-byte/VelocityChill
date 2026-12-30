import * as THREE from 'three';
import type { ProceduralTexturePack } from '../shaders/proceduralTextures.js';
import type { MapConfig } from '../config/maps.js';

export const TRACK_CONSTANTS = {
  SAMPLES: 720,
  ROAD_HALF_WIDTH: 7.4,
  SHOULDER_WIDTH: 2.6,
  GUARDRAIL_OFFSET: 9.0,
  FOREST_CLEARANCE: 11.2,
};

/**
 * Closed-loop mountain pass circuit built from CatmullRomCurve3,
 * pre-sampled for fast O(1)/local terrain carving, projection, and banking.
 */
export class TrackCircuit {
  public readonly curve: THREE.CatmullRomCurve3;
  public readonly samples: THREE.Vector3[];
  public readonly tangents: THREE.Vector3[];
  public readonly rights: THREE.Vector3[];
  public readonly curvatures: Float32Array;
  public readonly totalLength: number;

  constructor() {
    // 20 sculpted mountain pass waypoints forming sweeping S-bends, hairpins, and elevation waves
    const pts: THREE.Vector3[] = [];
    const wpCount = 20;
    for (let i = 0; i < wpCount; i++) {
      const a = (i / wpCount) * Math.PI * 2;
      const rx = 420 + 95 * Math.sin(2 * a + 0.85) + 42 * Math.cos(3 * a + 0.35);
      const rz = 325 + 78 * Math.sin(3 * a - 0.5) + 34 * Math.cos(2 * a + 1.85);
      const x = rx * Math.cos(a) * 1.12;
      const z = rz * Math.sin(a);
      const y = 8.5 * Math.sin(2 * a + 0.4) + 4.2 * Math.sin(3 * a + 1.55) + 1.8 * Math.cos(5 * a);
      pts.push(new THREE.Vector3(x, y, z));
    }

    this.curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.5);
    this.totalLength = this.curve.getLength();

    const N = TRACK_CONSTANTS.SAMPLES;
    this.samples = new Array<THREE.Vector3>(N);
    this.tangents = new Array<THREE.Vector3>(N);
    this.rights = new Array<THREE.Vector3>(N);
    this.curvatures = new Float32Array(N);

    for (let i = 0; i < N; i++) {
      const u = i / N;
      this.samples[i] = this.curve.getPointAt(u);
      const fwd = this.curve.getTangentAt(u);
      fwd.y = 0;
      fwd.normalize();
      this.tangents[i] = fwd;
      this.rights[i] = new THREE.Vector3(-fwd.z, 0, fwd.x).normalize();
    }

    for (let i = 0; i < N; i++) {
      const t0 = this.tangents[(i - 2 + N) % N];
      const t1 = this.tangents[(i + 2) % N];
      const ds = this.samples[(i + 2) % N].distanceTo(this.samples[(i - 2 + N) % N]) || 1;
      let dTheta = Math.atan2(t1.x, t1.z) - Math.atan2(t0.x, t0.z);
      while (dTheta > Math.PI) dTheta -= Math.PI * 2;
      while (dTheta < -Math.PI) dTheta += Math.PI * 2;
      this.curvatures[i] = dTheta / ds;
    }
  }

  private wrap(t: number): { i0: number; i1: number; alpha: number } {
    const w = t - Math.floor(t);
    const f = w * TRACK_CONSTANTS.SAMPLES;
    const i0 = Math.floor(f) % TRACK_CONSTANTS.SAMPLES;
    const i1 = (i0 + 1) % TRACK_CONSTANTS.SAMPLES;
    return { i0, i1, alpha: f - Math.floor(f) };
  }

  pointAt(t: number, out = new THREE.Vector3()): THREE.Vector3 {
    const { i0, i1, alpha } = this.wrap(t);
    return out.lerpVectors(this.samples[i0], this.samples[i1], alpha);
  }

  tangentAt(t: number, out = new THREE.Vector3()): THREE.Vector3 {
    const { i0, i1, alpha } = this.wrap(t);
    return out.lerpVectors(this.tangents[i0], this.tangents[i1], alpha).normalize();
  }

  rightAt(t: number, out = new THREE.Vector3()): THREE.Vector3 {
    const { i0, i1, alpha } = this.wrap(t);
    return out.lerpVectors(this.rights[i0], this.rights[i1], alpha).normalize();
  }

  curvatureAt(t: number): number {
    const { i0, i1, alpha } = this.wrap(t);
    return THREE.MathUtils.lerp(this.curvatures[i0], this.curvatures[i1], alpha);
  }

  bankAngleAt(t: number): number {
    return THREE.MathUtils.clamp(this.curvatureAt(t) * 8.5, -0.068, 0.068);
  }

  pointAtLateral(t: number, lateral: number, out = new THREE.Vector3()): THREE.Vector3 {
    const c = this.pointAt(t, out);
    const r = this.rightAt(t);
    const bank = this.bankAngleAt(t);
    c.x += r.x * lateral;
    c.z += r.z * lateral;
    c.y += lateral * Math.sin(bank);
    return c;
  }

  project(wx: number, wz: number): { t: number; lateral: number; centerY: number } {
    let bestIdx = 0;
    let bestDistSq = Infinity;
    const N = TRACK_CONSTANTS.SAMPLES;
    for (let i = 0; i < N; i++) {
      const p = this.samples[i];
      const dx = wx - p.x;
      const dz = wz - p.z;
      const d = dx * dx + dz * dz;
      if (d < bestDistSq) {
        bestDistSq = d;
        bestIdx = i;
      }
    }

    const iPrev = (bestIdx - 1 + N) % N;
    const iNext = (bestIdx + 1) % N;
    const segA = projectOnSeg2D(wx, wz, this.samples[iPrev].x, this.samples[iPrev].z, this.samples[bestIdx].x, this.samples[bestIdx].z);
    const segB = projectOnSeg2D(wx, wz, this.samples[bestIdx].x, this.samples[bestIdx].z, this.samples[iNext].x, this.samples[iNext].z);

    const t = segA.distSq < segB.distSq
      ? ((bestIdx - 1 + segA.u + N) % N) / N
      : ((bestIdx + segB.u) % N) / N;

    const center = this.pointAt(t);
    const right = this.rightAt(t);
    const lateral = (wx - center.x) * right.x + (wz - center.z) * right.z;
    return { t, lateral, centerY: center.y };
  }
}

function projectOnSeg2D(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz || 1;
  const u = THREE.MathUtils.clamp(((px - ax) * abx + (pz - az) * abz) / lenSq, 0, 1);
  const dx = px - (ax + abx * u);
  const dz = pz - (az + abz * u);
  return { u, distSq: dx * dx + dz * dz };
}

export interface TrackVisuals {
  group: THREE.Group;
  roadMat: THREE.MeshStandardMaterial;
  shoulderMat: THREE.MeshStandardMaterial;
  shoulderMeshes: THREE.Mesh[];
  railGroup: THREE.Group;
  applyMap: (map: MapConfig) => void;
  dispose: (scene: THREE.Scene) => void;
}

/**
 * Extrudes the road ribbon, seasonal shoulder snowbanks/curbs, Armco guardrails + posts,
 * and emissive roadside reflector markers.
 */
export function buildTrackVisuals(
  circuit: TrackCircuit,
  textures: ProceduralTexturePack,
  initialMap: MapConfig,
  scene: THREE.Scene
): TrackVisuals {
  const group = new THREE.Group();
  group.name = 'TrackCircuitGroup';

  const N = TRACK_CONSTANTS.SAMPLES;
  const hw = TRACK_CONSTANTS.ROAD_HALF_WIDTH;
  const sw = TRACK_CONSTANTS.SHOULDER_WIDTH;

  // 1. Road Ribbon
  const roadVerts: number[] = [];
  const roadUvs: number[] = [];
  const roadIdx: number[] = [];
  let accumDist = 0;

  for (let s = 0; s <= N; s++) {
    const idx = s % N;
    const t = idx / N;
    if (s > 0) accumDist += circuit.samples[idx].distanceTo(circuit.samples[(idx - 1 + N) % N]);

    const c = circuit.pointAt(t);
    const r = circuit.rightAt(t);
    const sinB = Math.sin(circuit.bankAngleAt(t));
    const vCoord = accumDist / 11.0;

    const offsets = [-(hw + sw), -hw, 0, hw, hw + sw];
    const heights = [-0.26, 0.02, 0.07, 0.02, -0.26];
    const us = [0, 0.08, 0.5, 0.92, 1];

    for (let k = 0; k < 5; k++) {
      const lat = offsets[k];
      roadVerts.push(c.x + r.x * lat, c.y + heights[k] + lat * sinB, c.z + r.z * lat);
      roadUvs.push(us[k], vCoord);
    }

    if (s < N) {
      const row0 = s * 5;
      const row1 = (s + 1) * 5;
      for (let k = 0; k < 4; k++) {
        roadIdx.push(row0 + k, row0 + k + 1, row1 + k);
        roadIdx.push(row0 + k + 1, row1 + k + 1, row1 + k);
      }
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadVerts, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUvs, 2));
  roadGeo.setIndex(roadIdx);
  roadGeo.computeVertexNormals();

  const roadMat = new THREE.MeshStandardMaterial({
    map: textures.roadAlbedo,
    normalMap: textures.roadNormal,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughnessMap: textures.roadRoughness,
    bumpMap: textures.roadBump,
    bumpScale: 0.03,
    roughness: 0.88,
    metalness: 0.1,
    envMapIntensity: 1.35,
  });

  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  // 2. Extruded Seasonal Snowbanks / Gravel Curbs along both edges
  const shoulderMat = new THREE.MeshStandardMaterial({
    map: textures.snowAlbedo,
    normalMap: textures.snowNormal,
    roughness: 0.82,
    metalness: 0.02,
    envMapIntensity: 0.9,
  });

  const shoulderMeshes: THREE.Mesh[] = [];
  const bankProfile = [
    [0.0, -0.15],
    [0.65, 0.36],
    [1.65, 0.55],
    [2.9, -0.45],
  ];
  const bpn = bankProfile.length;

  for (const side of [-1, 1]) {
    const verts: number[] = [];
    const uvs: number[] = [];
    const idxs: number[] = [];
    let d = 0;

    for (let s = 0; s <= N; s++) {
      const idx = s % N;
      const t = idx / N;
      if (s > 0) d += circuit.samples[idx].distanceTo(circuit.samples[(idx - 1 + N) % N]);

      const c = circuit.pointAt(t);
      const r = circuit.rightAt(t);
      const sinB = Math.sin(circuit.bankAngleAt(t));
      const baseLat = side * (hw + 1.0);

      for (let p = 0; p < bpn; p++) {
        const lat = baseLat + side * bankProfile[p][0];
        verts.push(c.x + r.x * lat, c.y + lat * sinB + bankProfile[p][1], c.z + r.z * lat);
        uvs.push(p / (bpn - 1), d * 0.18);
      }

      if (s < N) {
        const r0 = s * bpn;
        const r1 = (s + 1) * bpn;
        for (let p = 0; p < bpn - 1; p++) {
          if (side > 0) {
            idxs.push(r0 + p, r1 + p, r0 + p + 1);
            idxs.push(r0 + p + 1, r1 + p, r1 + p + 1);
          } else {
            idxs.push(r0 + p, r0 + p + 1, r1 + p);
            idxs.push(r0 + p + 1, r1 + p + 1, r1 + p);
          }
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idxs);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, shoulderMat);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    shoulderMeshes.push(mesh);
    group.add(mesh);
  }

  // 3. Armco Steel Guardrails + Instanced Posts
  const railGroup = new THREE.Group();
  const railMat = new THREE.MeshStandardMaterial({
    map: textures.railAlbedo,
    normalMap: textures.railNormal,
    color: '#808b96',
    metalness: 0.78,
    roughness: 0.4,
    envMapIntensity: 1.25,
    side: THREE.DoubleSide,
  });

  const wProfile = [
    [0.08, 0.34],
    [0.0, 0.44],
    [0.09, 0.56],
    [0.0, 0.68],
    [0.09, 0.80],
    [0.14, 0.82],
  ];
  const wpn = wProfile.length;

  for (const side of [-1, 1]) {
    const verts: number[] = [];
    const uvs: number[] = [];
    const idxs: number[] = [];
    let d = 0;

    for (let s = 0; s <= N; s++) {
      const idx = s % N;
      const t = idx / N;
      if (s > 0) d += circuit.samples[idx].distanceTo(circuit.samples[(idx - 1 + N) % N]);

      const c = circuit.pointAt(t);
      const r = circuit.rightAt(t);
      const sinB = Math.sin(circuit.bankAngleAt(t));
      const baseLat = side * TRACK_CONSTANTS.GUARDRAIL_OFFSET;
      const baseY = c.y + baseLat * sinB;

      for (let p = 0; p < wpn; p++) {
        const lat = baseLat + side * wProfile[p][0];
        verts.push(c.x + r.x * lat, baseY + wProfile[p][1], c.z + r.z * lat);
        uvs.push(d * 0.25, p / (wpn - 1));
      }

      if (s < N) {
        const r0 = s * wpn;
        const r1 = (s + 1) * wpn;
        for (let p = 0; p < wpn - 1; p++) {
          if (side > 0) {
            idxs.push(r0 + p, r1 + p, r0 + p + 1);
            idxs.push(r0 + p + 1, r1 + p, r1 + p + 1);
          } else {
            idxs.push(r0 + p, r0 + p + 1, r1 + p);
            idxs.push(r0 + p + 1, r1 + p + 1, r1 + p);
          }
        }
      }
    }

    const railGeo = new THREE.BufferGeometry();
    railGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    railGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    railGeo.setIndex(idxs);
    railGeo.computeVertexNormals();
    const railMesh = new THREE.Mesh(railGeo, railMat);
    railMesh.castShadow = true;
    railMesh.receiveShadow = true;
    railGroup.add(railMesh);
  }

  const postGeo = new THREE.BoxGeometry(0.11, 0.96, 0.14);
  const postInst = new THREE.InstancedMesh(postGeo, railMat, N);
  postInst.castShadow = true;
  postInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  let pIdx = 0;
  for (let s = 0; s < N; s += 2) {
    const t = s / N;
    const c = circuit.pointAt(t);
    const fwd = circuit.tangentAt(t);
    const r = circuit.rightAt(t);
    const sinB = Math.sin(circuit.bankAngleAt(t));
    const yaw = Math.atan2(fwd.x, fwd.z);
    for (const side of [-1, 1]) {
      const lat = side * (TRACK_CONSTANTS.GUARDRAIL_OFFSET + 0.15);
      dummy.position.set(c.x + r.x * lat, c.y + lat * sinB + 0.36, c.z + r.z * lat);
      dummy.rotation.set(0, yaw, 0);
      dummy.updateMatrix();
      postInst.setMatrixAt(pIdx++, dummy.matrix);
    }
  }
  postInst.count = pIdx;
  postInst.instanceMatrix.needsUpdate = true;
  railGroup.add(postInst);
  group.add(railGroup);

  // 4. Emissive Roadside Reflector Posts (glow softly through Bloom + fog)
  const refGeo = new THREE.BoxGeometry(0.08, 0.18, 0.32);
  const refMat = new THREE.MeshStandardMaterial({
    color: '#ff4b36',
    emissive: '#ff4b36',
    emissiveIntensity: 3.6,
    roughness: 0.25,
  });
  const refPositions: { pos: THREE.Vector3; yaw: number }[] = [];
  for (let s = 0; s < N; s += 9) {
    const t = s / N;
    const c = circuit.pointAt(t);
    const fwd = circuit.tangentAt(t);
    const r = circuit.rightAt(t);
    const sinB = Math.sin(circuit.bankAngleAt(t));
    const yaw = Math.atan2(fwd.x, fwd.z);
    const curv = circuit.curvatureAt(t);
    const sides = Math.abs(curv) > 0.002 ? [curv > 0 ? 1 : -1] : [-1, 1];
    for (const side of sides) {
      const lat = side * (TRACK_CONSTANTS.GUARDRAIL_OFFSET + 0.04);
      refPositions.push({
        pos: new THREE.Vector3(c.x + r.x * lat, c.y + lat * sinB + 0.72, c.z + r.z * lat),
        yaw,
      });
    }
  }
  const refInst = new THREE.InstancedMesh(refGeo, refMat, refPositions.length);
  refPositions.forEach((m, i) => {
    dummy.position.copy(m.pos);
    dummy.rotation.set(0, m.yaw, 0);
    dummy.updateMatrix();
    refInst.setMatrixAt(i, dummy.matrix);
  });
  refInst.instanceMatrix.needsUpdate = true;
  group.add(refInst);

  scene.add(group);

  const applyMap = (map: MapConfig) => {
    // Wetness tunes road roughness (lower = wetter sky reflections)
    roadMat.roughness = THREE.MathUtils.lerp(1.0, 0.56, map.roadWetness);
    roadMat.envMapIntensity = THREE.MathUtils.lerp(0.85, 1.65, map.roadWetness);
    refMat.color.set(map.reflectorColor);
    refMat.emissive.set(map.reflectorColor);
    refMat.emissiveIntensity = map.id === 'ruins' ? 5.6 : 3.6;

    if (map.shoulderStyle === 'snowbank') {
      shoulderMat.map = textures.snowAlbedo;
      shoulderMat.normalMap = textures.snowNormal;
      shoulderMat.color.set(map.shoulderColor);
      shoulderMeshes.forEach((m) => (m.visible = true));
      railGroup.visible = true;
    } else if (map.shoulderStyle === 'forestCurb') {
      shoulderMat.map = map.weatherType === 'dust' ? textures.rockAlbedo : textures.forestAlbedo;
      shoulderMat.normalMap = map.weatherType === 'dust' ? textures.rockNormal : textures.forestNormal;
      shoulderMat.color.set(map.shoulderColor);
      shoulderMeshes.forEach((m) => (m.visible = true));
      railGroup.visible = false;
    } else {
      shoulderMeshes.forEach((m) => (m.visible = false));
      railGroup.visible = true;
    }
    shoulderMat.needsUpdate = true;
  };

  const dispose = (targetScene: THREE.Scene) => {
    targetScene.remove(group);
    group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((m) => m?.dispose());
      }
    });
  };

  applyMap(initialMap);

  return { group, roadMat, shoulderMat, shoulderMeshes, railGroup, applyMap, dispose };
}
