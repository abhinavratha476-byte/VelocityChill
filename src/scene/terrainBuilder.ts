import * as THREE from 'three';
import { TRACK_CONSTANTS, TrackCircuit } from './trackCircuit.js';
import type { ProceduralTexturePack } from '../shaders/proceduralTextures.js';
import { sampleBlendedMapAtT, type MapConfig } from '../config/maps.js';
import { createTriplanarTerrainMaterial, type TerrainUniforms } from '../shaders/terrainShader.js';

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function vnoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function fbm(x: number, y: number, octaves = 5): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += vnoise(x * freq, y * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return sum / norm;
}

function ridgedFbm(x: number, y: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1.0 - Math.abs(vnoise(x * freq, y * freq) * 2.0 - 1.0);
    sum += n * n * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return sum / norm;
}

/**
 * High-segment mountain terrain baked once at startup with hydraulic & thermal erosion,
 * smooth road-corridor blending, and triplanar + displacement shading.
 */
export class ErodedTerrain {
  public readonly gridRes = 240;
  public readonly worldSize = 1550;
  public readonly halfSize = 775;
  public readonly heights: Float32Array;
  public readonly mesh: THREE.Mesh;
  private readonly ceilingMesh: THREE.Mesh | null = null;
  private readonly roadMask: Float32Array;
  private readonly vertexT: Float32Array;
  private readonly isAllInOne: boolean;
  private readonly uniforms: TerrainUniforms;

  constructor(
    circuit: TrackCircuit,
    textures: ProceduralTexturePack,
    initialMap: MapConfig,
    scene: THREE.Scene
  ) {
    const n = this.gridRes + 1;
    this.heights = new Float32Array(n * n);
    this.roadMask = new Float32Array(n * n);
    this.vertexT = new Float32Array(n * n);
    this.isAllInOne = initialMap.id === 'allinone';

    this.generateBase(circuit, n, initialMap);
    this.hydraulicErosion(n, 20000);
    this.thermalErosion(n, 4);
    this.blendCorridor(circuit, n, initialMap);

    const { material, uniforms } = createTriplanarTerrainMaterial(textures, initialMap);
    this.uniforms = uniforms;
    this.mesh = this.buildMesh(n, material, initialMap);
    scene.add(this.mesh);

    if (initialMap.hasCeiling) {
      this.ceilingMesh = this.buildCavernCeiling(circuit, textures, initialMap);
      scene.add(this.ceilingMesh);
    }
  }

  private gridToWorld(gx: number, gz: number) {
    return {
      wx: (gx / this.gridRes - 0.5) * this.worldSize,
      wz: (gz / this.gridRes - 0.5) * this.worldSize,
    };
  }

  private generateBase(circuit: TrackCircuit, n: number, map: MapConfig) {
    for (let z = 0; z < n; z++) {
      for (let x = 0; x < n; x++) {
        const { wx, wz } = this.gridToWorld(x, z);
        const idx = z * n + x;
        const proj = circuit.project(wx, wz);
        this.vertexT[idx] = proj.t;

        const tp = this.isAllInOne ? sampleBlendedMapAtT(proj.t).terrainProfile : map.terrainProfile;
        const base = fbm(wx * 0.0028 + 14.3, wz * 0.0028 + 7.9, 5) * 68.0 - 22.0;
        const ridge = ridgedFbm(wx * 0.0042 + 41.2, wz * 0.0042 + 19.4, 4) * 40.0;
        const detail = fbm(wx * 0.022, wz * 0.022, 3) * 3.4;

        let duneH = 0;
        if (tp.duneFactor > 0) {
          const wave = Math.sin(wx * 0.017 + wz * 0.009 + fbm(wx * 0.004, wz * 0.004, 3) * 4.5);
          duneH = (1.0 - Math.abs(wave)) * 18.0 * tp.duneFactor;
        }

        const dist = Math.abs(proj.lateral);
        this.roadMask[idx] = THREE.MathUtils.smoothstep(dist, TRACK_CONSTANTS.GUARDRAIL_OFFSET + 6.0, 56.0);
        const bowl = THREE.MathUtils.smoothstep(dist, 24.0, 220.0) * (26.0 + tp.gorgeDepth * 26.0);

        let rawH = base * 0.55 * tp.reliefScale + ridge * 0.55 * tp.ridgeScale + detail + bowl + duneH;
        if (tp.plateauStep > 0) {
          const stepSize = 11.5;
          const terraced = Math.floor(rawH / stepSize) * stepSize + (rawH % stepSize) * 0.35;
          rawH = THREE.MathUtils.lerp(rawH, terraced, tp.plateauStep * 0.68);
        }
        this.heights[idx] = rawH;
      }
    }
  }

  private hydraulicErosion(n: number, drops: number) {
    const H = this.heights;
    const M = this.roadMask;
    let seed = 90210;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let d = 0; d < drops; d++) {
      let px = 2 + rand() * (n - 4);
      let pz = 2 + rand() * (n - 4);
      let dirX = 0;
      let dirZ = 0;
      let speed = 1;
      let water = 1;
      let sediment = 0;

      for (let step = 0; step < 26; step++) {
        const ix = Math.floor(px);
        const iz = Math.floor(pz);
        if (ix < 1 || iz < 1 || ix >= n - 2 || iz >= n - 2) break;
        const u = px - ix;
        const v = pz - iz;
        const i00 = iz * n + ix;
        if (M[i00] < 0.15) break;

        const h00 = H[i00];
        const h10 = H[i00 + 1];
        const h01 = H[i00 + n];
        const h11 = H[i00 + n + 1];
        const gx = (h10 - h00) * (1 - v) + (h11 - h01) * v;
        const gz = (h01 - h00) * (1 - u) + (h11 - h10) * u;
        const hOld = h00 * (1 - u) * (1 - v) + h10 * u * (1 - v) + h01 * (1 - u) * v + h11 * u * v;

        dirX = dirX * 0.12 - gx * 0.88;
        dirZ = dirZ * 0.12 - gz * 0.88;
        const len = Math.hypot(dirX, dirZ);
        if (len < 1e-5) break;
        dirX /= len;
        dirZ /= len;

        px += dirX;
        pz += dirZ;
        if (px < 1 || pz < 1 || px >= n - 2 || pz >= n - 2) break;

        const nx = Math.floor(px);
        const nz = Math.floor(pz);
        const nu = px - nx;
        const nv = pz - nz;
        const ni = nz * n + nx;
        const hNew = H[ni] * (1 - nu) * (1 - nv) + H[ni + 1] * nu * (1 - nv) + H[ni + n] * (1 - nu) * nv + H[ni + n + 1] * nu * nv;

        const deltaH = hNew - hOld;
        const cap = Math.max(-deltaH, 0.01) * speed * water * 3.2;

        if (sediment > cap || deltaH > 0) {
          const amt = deltaH > 0 ? Math.min(deltaH, sediment) : (sediment - cap) * 0.28;
          sediment -= amt;
          const w = amt * M[i00];
          H[i00] += w * (1 - u) * (1 - v);
          H[i00 + 1] += w * u * (1 - v);
          H[i00 + n] += w * (1 - u) * v;
          H[i00 + n + 1] += w * u * v;
        } else {
          const amt = Math.min((cap - sediment) * 0.28, -deltaH) * M[i00];
          sediment += amt;
          H[i00] -= amt * (1 - u) * (1 - v);
          H[i00 + 1] -= amt * u * (1 - v);
          H[i00 + n] -= amt * (1 - u) * v;
          H[i00 + n + 1] -= amt * u * v;
        }
        speed = Math.sqrt(Math.max(0.05, speed * speed + deltaH * 4.0));
        water *= 0.975;
      }
    }
  }

  private thermalErosion(n: number, iterations: number) {
    const H = this.heights;
    const M = this.roadMask;
    const talus = (this.worldSize / this.gridRes) * 0.78;
    const scratch = new Float32Array(H.length);

    for (let it = 0; it < iterations; it++) {
      scratch.set(H);
      for (let z = 1; z < n - 1; z++) {
        for (let x = 1; x < n - 1; x++) {
          const idx = z * n + x;
          if (M[idx] < 0.2) continue;
          const h = H[idx];
          const nbr = [idx - 1, idx + 1, idx - n, idx + n];
          let maxDiff = 0;
          let maxIdx = -1;
          for (let k = 0; k < 4; k++) {
            const diff = h - H[nbr[k]];
            if (diff > maxDiff) {
              maxDiff = diff;
              maxIdx = nbr[k];
            }
          }
          if (maxDiff > talus && maxIdx >= 0) {
            const move = (maxDiff - talus) * 0.25 * M[idx];
            scratch[idx] -= move;
            scratch[maxIdx] += move;
          }
        }
      }
      H.set(scratch);
    }
  }

  private blendCorridor(circuit: TrackCircuit, n: number, map: MapConfig) {
    const defaultGorge = map.terrainProfile.gorgeDepth > 0.5;
    for (let z = 0; z < n; z++) {
      for (let x = 0; x < n; x++) {
        const { wx, wz } = this.gridToWorld(x, z);
        const idx = z * n + x;
        const proj = circuit.project(wx, wz);
        const steepGorge = this.isAllInOne
          ? sampleBlendedMapAtT(proj.t).terrainProfile.gorgeDepth > 0.5
          : defaultGorge;
        const bank = circuit.bankAngleAt(proj.t);
        const roadEdgeY = proj.centerY + proj.lateral * Math.sin(bank);
        const dist = Math.abs(proj.lateral);

        // Keep terrain well below the extruded road + shoulder ribbon across 6.5m grid cells
        const clearEdge = TRACK_CONSTANTS.ROAD_HALF_WIDTH + TRACK_CONSTANTS.SHOULDER_WIDTH + 2.8;
        const berm = Math.exp(-Math.pow((dist - (clearEdge + 3.2)) / 3.8, 2)) * 1.45;
        const gorgeWall = steepGorge ? THREE.MathUtils.smoothstep(dist, clearEdge + 2.0, clearEdge + 24.0) * 22.0 : 0.0;
        const bedTarget = dist < clearEdge
          ? roadEdgeY - 1.15
          : roadEdgeY - 0.18 + berm + gorgeWall;

        const outerBlendDist = steepGorge ? 62.0 : 48.0;
        const blend = THREE.MathUtils.smoothstep(dist, clearEdge + 1.5, outerBlendDist);
        this.heights[idx] = THREE.MathUtils.lerp(bedTarget, this.heights[idx], blend);
      }
    }
  }

  sampleHeight(wx: number, wz: number): number {
    const n = this.gridRes + 1;
    const gx = THREE.MathUtils.clamp(((wx + this.halfSize) / this.worldSize) * this.gridRes, 0, this.gridRes - 0.001);
    const gz = THREE.MathUtils.clamp(((wz + this.halfSize) / this.worldSize) * this.gridRes, 0, this.gridRes - 0.001);
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const u = gx - ix;
    const v = gz - iz;
    const i = iz * n + ix;
    const H = this.heights;
    return H[i] * (1 - u) * (1 - v) + H[i + 1] * u * (1 - v) + H[i + n] * (1 - u) * v + H[i + n + 1] * u * v;
  }

  private buildMesh(n: number, material: THREE.MeshStandardMaterial, map: MapConfig): THREE.Mesh {
    const geo = new THREE.PlaneGeometry(this.worldSize, this.worldSize, this.gridRes, this.gridRes);
    geo.rotateX(-Math.PI * 0.5);
    const pos = geo.attributes.position;
    const count = n * n;
    const bGround = new Float32Array(count * 3);
    const bRock = new Float32Array(count * 3);
    const bMeta = new Float32Array(count * 2);
    const gCol = new THREE.Color(map.groundColor);
    const rCol = new THREE.Color(map.rockColor);

    for (let i = 0; i < count; i++) {
      pos.setY(i, this.heights[i]);
      if (this.isAllInOne) {
        const bm = sampleBlendedMapAtT(this.vertexT[i]);
        gCol.set(bm.groundColor);
        rCol.set(bm.rockColor);
        bGround[i * 3] = gCol.r;
        bGround[i * 3 + 1] = gCol.g;
        bGround[i * 3 + 2] = gCol.b;
        bRock[i * 3] = rCol.r;
        bRock[i * 3 + 1] = rCol.g;
        bRock[i * 3 + 2] = rCol.b;
        bMeta[i * 2] = bm.snowCoverage;
        bMeta[i * 2 + 1] = bm.strataStrength;
      } else {
        bGround[i * 3] = gCol.r;
        bGround[i * 3 + 1] = gCol.g;
        bGround[i * 3 + 2] = gCol.b;
        bRock[i * 3] = rCol.r;
        bRock[i * 3 + 1] = rCol.g;
        bRock[i * 3 + 2] = rCol.b;
        bMeta[i * 2] = map.snowCoverage;
        bMeta[i * 2 + 1] = map.strataStrength;
      }
    }
    pos.needsUpdate = true;
    geo.setAttribute('aBiomeGround', new THREE.BufferAttribute(bGround, 3));
    geo.setAttribute('aBiomeRock', new THREE.BufferAttribute(bRock, 3));
    geo.setAttribute('aBiomeMeta', new THREE.BufferAttribute(bMeta, 2));
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, material);
    mesh.name = 'ErodedTerrain';
    mesh.receiveShadow = true;
    return mesh;
  }

  private buildCavernCeiling(circuit: TrackCircuit, textures: ProceduralTexturePack, map: MapConfig): THREE.Mesh {
    const segs = 360;
    const archSteps = 9;
    const halfSpan = 26.0;
    const startSeg = this.isAllInOne ? Math.floor(segs * 0.878) : 0;
    const endSeg = this.isAllInOne ? Math.ceil(segs * 0.992) : segs;
    const segCount = endSeg - startSeg;

    const verts: number[] = [];
    const uvs: number[] = [];
    const idxs: number[] = [];

    for (let s = 0; s <= segCount; s++) {
      const segIdx = startSeg + s;
      const t = (segIdx % segs) / segs;
      const c = circuit.pointAt(t);
      const r = circuit.rightAt(t);
      const portalFlare = this.isAllInOne
        ? Math.min(1, s / 6, (segCount - s) / 6)
        : 1;
      const openLift = (1 - portalFlare) * 9.5;
      for (let a = 0; a < archSteps; a++) {
        const u = a / (archSteps - 1);
        const ang = u * Math.PI;
        const lat = -Math.cos(ang) * halfSpan;
        const rough = fbm(c.x * 0.05 + a * 0.7, c.z * 0.05 + segIdx * 0.25, 3);
        const archH = Math.sin(ang) * (19.5 + rough * 6.5) - 2.5 + openLift;
        verts.push(c.x + r.x * lat, c.y + archH, c.z + r.z * lat);
        uvs.push(u * 4.0, segIdx * 0.25);
      }
      if (s < segCount) {
        const r0 = s * archSteps;
        const r1 = (s + 1) * archSteps;
        for (let a = 0; a < archSteps - 1; a++) {
          idxs.push(r0 + a, r0 + a + 1, r1 + a);
          idxs.push(r0 + a + 1, r1 + a + 1, r1 + a);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idxs);
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      map: textures.rockAlbedo,
      normalMap: textures.rockNormal,
      color: new THREE.Color(map.rockColor).offsetHSL(0, 0, 0.08),
      emissive: '#0f241c',
      emissiveIntensity: 0.52,
      roughness: 0.9,
      metalness: 0.08,
      flatShading: true,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'CavernCeiling';
    mesh.receiveShadow = true;
    return mesh;
  }

  applyMap(map: MapConfig) {
    this.uniforms.uSnowCoverage.value = map.snowCoverage;
    this.uniforms.uGroundTint.value.set(map.groundColor);
    this.uniforms.uRockTint.value.set(map.rockColor);
    this.uniforms.uStrataStrength.value = map.strataStrength;
    this.uniforms.uStrataTintA.value.set(map.strataTintA);
    this.uniforms.uStrataTintB.value.set(map.strataTintB);
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    if (Array.isArray(this.mesh.material)) this.mesh.material.forEach((m) => m.dispose());
    else this.mesh.material.dispose();

    if (this.ceilingMesh) {
      scene.remove(this.ceilingMesh);
      this.ceilingMesh.geometry.dispose();
      if (Array.isArray(this.ceilingMesh.material)) this.ceilingMesh.material.forEach((m) => m.dispose());
      else this.ceilingMesh.material.dispose();
    }
  }
}
