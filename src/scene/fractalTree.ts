import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TREE_ASSET } from '../config/assets.js';
import type { TreeStyle } from '../config/maps.js';

export interface FractalTreePrototype {
  trunkGeo: THREE.BufferGeometry;
  boughsGeo: THREE.BufferGeometry;
  impostorGeo: THREE.BufferGeometry;
  fromGlb: boolean;
  emissiveCanopy?: boolean;
}

function toNonIndexedPart(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  return g;
}

class FractalGeoBuilder {
  public readonly trunkParts: THREE.BufferGeometry[] = [];
  public readonly crystalParts: THREE.BufferGeometry[] = [];
  public readonly pos: number[] = [];
  public readonly norm: number[] = [];
  public readonly uvs: number[] = [];
  public readonly indices: number[] = [];
  private seed: number;

  constructor(seedVal: number) {
    this.seed = seedVal;
  }

  rand(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  addCyl(origin: THREE.Vector3, dir: THREE.Vector3, len: number, rBottom: number, rTop: number, radialSegs = 6) {
    const cyl = new THREE.CylinderGeometry(rTop, rBottom, len, radialSegs, 1);
    cyl.translate(0, len * 0.5, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    cyl.applyQuaternion(q);
    cyl.translate(origin.x, origin.y, origin.z);
    this.trunkParts.push(toNonIndexedPart(cyl));
  }

  addCrookedLimb(
    start: THREE.Vector3,
    dir: THREE.Vector3,
    len: number,
    r0: number,
    r1: number,
    segs = 3,
    crook = 0.22
  ): THREE.Vector3 {
    let p = start.clone();
    let d = dir.clone().normalize();
    const sLen = len / segs;
    for (let s = 0; s < segs; s++) {
      const f0 = s / segs;
      const f1 = (s + 1) / segs;
      const rb = THREE.MathUtils.lerp(r0, r1, f0);
      const rt = THREE.MathUtils.lerp(r0, r1, f1);
      this.addCyl(p, d, sLen * 1.04, rb, rt, s === 0 ? 7 : 5);
      p = p.clone().addScaledVector(d, sLen);
      d = d
        .clone()
        .add(new THREE.Vector3((this.rand() - 0.5) * crook, (this.rand() - 0.35) * crook * 0.45, (this.rand() - 0.5) * crook))
        .normalize();
    }
    return p;
  }

  addRockBoulder(origin: THREE.Vector3, rx: number, ry: number, rz: number) {
    const rock = new THREE.DodecahedronGeometry(1.0, 1);
    const pAttr = rock.attributes.position;
    for (let i = 0; i < pAttr.count; i++) {
      const vx = pAttr.getX(i);
      const vy = pAttr.getY(i);
      const vz = pAttr.getZ(i);
      const jitter = 0.78 + 0.38 * Math.sin(vx * 4.3 + vz * 3.7 + this.seed * 0.13);
      pAttr.setXYZ(i, vx * rx * jitter, vy * ry * (vy > 0 ? jitter : 0.65), vz * rz * jitter);
    }
    rock.computeVertexNormals();
    rock.translate(origin.x, origin.y, origin.z);
    this.trunkParts.push(toNonIndexedPart(rock));
  }

  addHexCrystal(origin: THREE.Vector3, dir: THREE.Vector3, shaftLen: number, tipLen: number, radius: number) {
    const nDir = dir.clone().normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), nDir);

    const shaft = new THREE.CylinderGeometry(radius * 0.82, radius, shaftLen, 6, 1);
    shaft.translate(0, shaftLen * 0.5, 0);
    shaft.applyQuaternion(q);
    shaft.translate(origin.x, origin.y, origin.z);
    this.crystalParts.push(toNonIndexedPart(shaft));

    const tip = new THREE.ConeGeometry(radius * 0.82, tipLen, 6, 1);
    tip.translate(0, shaftLen + tipLen * 0.5, 0);
    tip.applyQuaternion(q);
    tip.translate(origin.x, origin.y, origin.z);
    this.crystalParts.push(toNonIndexedPart(tip));
  }

  pushQuad(
    ox: number,
    oy: number,
    oz: number,
    yaw: number,
    pitch: number,
    roll: number,
    width: number,
    length: number,
    droopFactor = 0.14
  ) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const upN = new THREE.Vector3(0, 1, 0).applyQuaternion(q);

    const base = this.pos.length / 3;
    const hw = width * 0.5;
    const corners = [
      new THREE.Vector3(ox - right.x * hw, oy - right.y * hw, oz - right.z * hw),
      new THREE.Vector3(ox + right.x * hw, oy + right.y * hw, oz + right.z * hw),
      new THREE.Vector3(
        ox + fwd.x * length - right.x * hw * 0.72,
        oy + fwd.y * length - length * droopFactor - right.y * hw * 0.72,
        oz + fwd.z * length - right.z * hw * 0.72
      ),
      new THREE.Vector3(
        ox + fwd.x * length + right.x * hw * 0.72,
        oy + fwd.y * length - length * droopFactor + right.y * hw * 0.72,
        oz + fwd.z * length + right.z * hw * 0.72
      ),
    ];
    const texCoords = [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ];

    for (let k = 0; k < 4; k++) {
      this.pos.push(corners[k].x, corners[k].y, corners[k].z);
      this.norm.push(upN.x, upN.y, upN.z);
      this.uvs.push(texCoords[k][0], texCoords[k][1]);
    }
    this.indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }

  addLeafCluster(cx: number, cy: number, cz: number, w: number, h: number, tiltFlat = false) {
    const yaw0 = this.rand() * Math.PI * 2;
    const count = tiltFlat ? 3 : 4;
    for (let i = 0; i < count; i++) {
      const yaw = yaw0 + (i / count) * Math.PI + (this.rand() - 0.5) * 0.42;
      const pitch = tiltFlat ? 0.12 + (this.rand() - 0.5) * 0.28 : 0.28 + (this.rand() - 0.5) * 0.58;
      const roll = tiltFlat ? (this.rand() - 0.5) * 0.48 : (i % 2 === 0 ? 0.48 : -0.48) + (this.rand() - 0.5) * 0.36;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
      const nrm = new THREE.Vector3(0, 0, 1).applyQuaternion(q);

      const hw = w * (0.42 + this.rand() * 0.18);
      const hh = h * (0.42 + this.rand() * 0.18);
      const base = this.pos.length / 3;
      const pts = [
        new THREE.Vector3(cx - right.x * hw - up.x * hh, cy - right.y * hw - up.y * hh, cz - right.z * hw - up.z * hh),
        new THREE.Vector3(cx + right.x * hw - up.x * hh, cy + right.y * hw - up.y * hh, cz + right.z * hw - up.z * hh),
        new THREE.Vector3(cx - right.x * hw + up.x * hh, cy - right.y * hw + up.y * hh, cz - right.z * hw + up.z * hh),
        new THREE.Vector3(cx + right.x * hw + up.x * hh, cy + right.y * hw + up.y * hh, cz + right.z * hw + up.z * hh),
      ];
      const uvs = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ];
      for (let k = 0; k < 4; k++) {
        this.pos.push(pts[k].x, pts[k].y, pts[k].z);
        this.norm.push(nrm.x, nrm.y, nrm.z);
        this.uvs.push(uvs[k][0], uvs[k][1]);
      }
      this.indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }

  finish(
    height: number,
    impostorWidth: number,
    customImpostor?: THREE.BufferGeometry,
    emissiveCanopy = false
  ): FractalTreePrototype {
    let boughsGeo: THREE.BufferGeometry;
    if (this.crystalParts.length > 0) {
      boughsGeo = mergeGeometries(this.crystalParts, false) || this.crystalParts[0];
    } else {
      boughsGeo = new THREE.BufferGeometry();
      boughsGeo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
      boughsGeo.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
      boughsGeo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
      boughsGeo.setIndex(this.indices);
      boughsGeo.computeBoundingSphere();
    }

    const trunkGeo = mergeGeometries(this.trunkParts, false) || this.trunkParts[0];
    return {
      trunkGeo,
      boughsGeo,
      impostorGeo: customImpostor || buildCrossImpostor(height, impostorWidth),
      fromGlb: false,
      emissiveCanopy,
    };
  }
}

export function buildProceduralFractalPine(
  height = 13.5,
  baseRadius = 3.4,
  whorls = 10,
  seedVal = 17,
  opts: { startFrac?: number; lean?: number; twin?: boolean; rBase?: number } = {}
): FractalTreePrototype {
  const b = new FractalGeoBuilder(seedVal);
  const startFrac = opts.startFrac ?? 0.16;
  const lean = opts.lean ?? 0.05;
  const rBase = opts.rBase ?? 0.24;

  const populateStem = (origin: THREE.Vector3, leanX: number, leanZ: number, stemH: number, stemWhorls: number, rad: number) => {
    const segs = 4;
    let curPos = origin.clone();
    let curDir = new THREE.Vector3(leanX, 1, leanZ).normalize();
    const segLen = (stemH * 0.96) / segs;
    const pts: THREE.Vector3[] = [origin.clone()];

    for (let s = 0; s < segs; s++) {
      const r0 = THREE.MathUtils.lerp(rBase, 0.045, s / segs);
      const r1 = THREE.MathUtils.lerp(rBase, 0.045, (s + 1) / segs);
      b.addCyl(curPos, curDir, segLen, r0, r1, 5);
      curPos = curPos.clone().addScaledVector(curDir, segLen);
      pts.push(curPos.clone());
      curDir = curDir
        .clone()
        .add(new THREE.Vector3((b.rand() - 0.5) * 0.08 + leanX * 0.3, 0, (b.rand() - 0.5) * 0.08 + leanZ * 0.3))
        .normalize();
    }

    for (let w = 0; w < stemWhorls; w++) {
      const f = w / Math.max(1, stemWhorls - 1);
      const heightFrac = THREE.MathUtils.lerp(startFrac, 0.94, f);
      const segF = heightFrac * segs;
      const si = Math.min(segs - 1, Math.floor(segF));
      const stemPt = pts[si].clone().lerp(pts[si + 1], segF - si);

      const tierLen = rad * (1.0 - f * 0.76) * (0.82 + b.rand() * 0.42);
      const branches = Math.max(3, Math.round(6 - f * 2.5));
      const baseAngle = b.rand() * Math.PI * 2;

      for (let k = 0; k < branches; k++) {
        const yaw = baseAngle + (k / branches) * Math.PI * 2 + (b.rand() - 0.5) * 0.45;
        const pitch = 0.18 + (1 - f) * 0.2;
        if (f < 0.7 && k % 2 === 0) {
          b.addCyl(
            stemPt,
            new THREE.Vector3(Math.sin(yaw), -0.18, Math.cos(yaw)),
            tierLen * 0.62,
            0.055 * (1 - f * 0.5),
            0.015,
            4
          );
        }
        b.pushQuad(stemPt.x, stemPt.y, stemPt.z, yaw, pitch, (b.rand() - 0.5) * 0.28, tierLen * 0.96, tierLen);
        b.pushQuad(stemPt.x, stemPt.y + 0.07, stemPt.z, yaw, pitch - 0.09, Math.PI * 0.44, tierLen * 0.76, tierLen * 0.9);
      }
    }

    const top = pts[pts.length - 1];
    b.pushQuad(top.x, top.y - 0.8, top.z, 0, -1.25, 0, 1.35, 1.95);
    b.pushQuad(top.x, top.y - 0.8, top.z, Math.PI * 0.5, -1.25, 0, 1.35, 1.95);
  };

  if (opts.twin) {
    b.addCyl(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0), 2.4, 0.34, 0.26, 6);
    populateStem(new THREE.Vector3(-0.15, 2.2, 0), -0.18, 0.05, height * 0.82, whorls - 2, baseRadius * 0.78);
    populateStem(new THREE.Vector3(0.15, 2.2, 0), 0.16, -0.06, height * 0.72, whorls - 3, baseRadius * 0.72);
  } else {
    populateStem(new THREE.Vector3(0, 0, 0), lean, (b.rand() - 0.5) * 0.08, height, whorls, baseRadius);
  }

  return b.finish(height, baseRadius * 1.68);
}

/**
 * 6 Distinct Grand Canyon & Desert Trees (tall single acacia, twin-stem mesquite, low dome juniper,
 * wind-swept asymmetrical cliff tree, high canopy sentry, multi-stem arid scrub thicket).
 */
function buildDesertVariant(variant: number, seedVal: number): FractalTreePrototype {
  const b = new FractalGeoBuilder(seedVal);

  if (variant === 5) {
    // Low Multi-Stem Arid Chaparral / Scrub Thicket
    const stems = 5;
    for (let s = 0; s < stems; s++) {
      const yaw = (s / stems) * Math.PI * 2 + b.rand() * 0.5;
      const tip = b.addCrookedLimb(
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(Math.sin(yaw) * 0.65, 0.75, Math.cos(yaw) * 0.65),
        3.4 + b.rand() * 1.8,
        0.13,
        0.04,
        2,
        0.35
      );
      b.addLeafCluster(tip.x, tip.y, tip.z, 2.8, 1.8, true);
    }
    return b.finish(5.0, 4.6);
  }

  if (variant === 2) {
    // Compact Bushy Desert Ironwood / Juniper Dome
    const h = 6.8;
    const base = b.addCrookedLimb(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.08, 1, -0.05), h * 0.34, 0.28, 0.16, 2, 0.22);
    for (let i = 0; i < 5; i++) {
      const yaw = (i / 5) * Math.PI * 2 + b.rand() * 0.4;
      const tip = b.addCrookedLimb(base, new THREE.Vector3(Math.sin(yaw) * 0.85, 0.55, Math.cos(yaw) * 0.85), 2.8, 0.12, 0.04, 2, 0.26);
      b.addLeafCluster(tip.x, tip.y + 0.2, tip.z, 3.2, 2.4, false);
    }
    b.addLeafCluster(base.x, base.y + 1.8, base.z, 3.6, 2.5, false);
    return b.finish(h, 5.2);
  }

  const height = variant === 4 ? 12.2 : variant === 0 ? 10.2 : 8.8;
  const spread = variant === 0 ? 4.8 : variant === 3 ? 4.4 : 3.9;
  const twin = variant === 1;
  const windBias = variant === 3 ? new THREE.Vector3(0.45, 0, 0.12) : new THREE.Vector3(0, 0, 0);

  const trunks = twin ? 2 : 1;
  for (let t = 0; t < trunks; t++) {
    const startDir = twin
      ? new THREE.Vector3(t === 0 ? -0.28 : 0.26, 1, (b.rand() - 0.5) * 0.2)
      : new THREE.Vector3((b.rand() - 0.5) * 0.18 + windBias.x * 0.4, 1, (b.rand() - 0.5) * 0.18);
    const trunkFrac = variant === 4 ? 0.56 : 0.42;
    const forkPt = b.addCrookedLimb(
      new THREE.Vector3(0, 0, 0),
      startDir,
      height * trunkFrac,
      twin ? 0.22 : 0.27,
      0.13,
      3,
      0.28
    );

    const forks = variant === 3 ? 3 : 4;
    const baseYaw = b.rand() * Math.PI * 2;
    for (let f = 0; f < forks; f++) {
      const yaw = baseYaw + (f / forks) * Math.PI * 2 + (b.rand() - 0.5) * 0.4;
      const limbDir = new THREE.Vector3(Math.sin(yaw) * 0.78 + windBias.x, 0.62, Math.cos(yaw) * 0.78 + windBias.z);
      const midPt = b.addCrookedLimb(forkPt, limbDir, spread * (0.48 + b.rand() * 0.25), 0.12, 0.055, 2, 0.25);

      for (let s = 0; s < 2 + (f % 2); s++) {
        const syaw = yaw + (s - 0.7) * 0.65;
        const tip = b.addCrookedLimb(midPt, new THREE.Vector3(Math.sin(syaw) * 0.88 + windBias.x * 0.5, 0.4, Math.cos(syaw) * 0.88), spread * 0.4, 0.055, 0.02, 2, 0.2);
        b.addLeafCluster(tip.x, tip.y + 0.15, tip.z, spread * 0.62, spread * 0.34, true);
      }
      b.addLeafCluster(midPt.x, midPt.y + 0.45, midPt.z, spread * 0.52, spread * 0.28, true);
    }
  }
  return b.finish(height, spread * 2.2);
}

/**
 * 6 Distinct Deciduous Woodland Variants for Plains & Dense Rainforest.
 */
function buildDeciduousVariant(variant: number, isRainforest: boolean, seedVal: number): FractalTreePrototype {
  const b = new FractalGeoBuilder(seedVal);

  // Dimensions tuned per archetype so adjacent trees never share the same height/width/trunk silhouette
  const specs = isRainforest
    ? [
        { h: 24.5, r: 6.4, trunkFrac: 0.54, limbs: 6, twin: false, tall: false, rBase: 0.62 }, // Emergent Kapok Giant
        { h: 17.8, r: 5.2, trunkFrac: 0.42, limbs: 5, twin: false, tall: false, rBase: 0.48 }, // Dense Mid-Canopy
        { h: 14.5, r: 5.6, trunkFrac: 0.26, limbs: 5, twin: true, tall: false, rBase: 0.46 },  // Twin-Forked Strangler Fig
        { h: 21.5, r: 3.8, trunkFrac: 0.62, limbs: 4, twin: false, tall: true, rBase: 0.38 },  // Tall Slender Cecropia Spire
        { h: 10.2, r: 3.9, trunkFrac: 0.24, limbs: 4, twin: false, tall: false, rBase: 0.3 },  // Lush Understory Broadleaf
        { h: 19.2, r: 5.8, trunkFrac: 0.46, limbs: 5, twin: true, tall: false, rBase: 0.52 },  // Leaning Twin Canopy
      ]
    : [
        { h: 14.8, r: 5.8, trunkFrac: 0.35, limbs: 6, twin: false, tall: false, rBase: 0.48 }, // Classic Wide Veteran Oak
        { h: 17.0, r: 3.5, trunkFrac: 0.34, limbs: 4, twin: false, tall: true, rBase: 0.36 },  // Tall Columnar Poplar/Ash
        { h: 12.6, r: 4.8, trunkFrac: 0.22, limbs: 4, twin: true, tall: false, rBase: 0.38 },  // V-Forked River Birch/Elm
        { h: 11.4, r: 4.2, trunkFrac: 0.40, limbs: 5, twin: false, tall: false, rBase: 0.34 }, // Asymmetric Woodland Maple
        { h: 7.6, r: 3.1, trunkFrac: 0.30, limbs: 4, twin: false, tall: false, rBase: 0.24 },  // Young Round Meadow Sapling
        { h: 10.5, r: 5.2, trunkFrac: 0.28, limbs: 5, twin: false, tall: false, rBase: 0.42 }, // Low Spreading Pasture Oak
      ];

  const sp = specs[variant % specs.length];
  b.addCyl(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0), 1.3, sp.rBase, sp.rBase * 0.68, 7);

  const growCrown = (startPt: THREE.Vector3, initDir: THREE.Vector3, stemH: number, crownR: number, limbsN: number) => {
    const crownBase = b.addCrookedLimb(startPt, initDir, stemH, sp.rBase * 0.68, sp.rBase * 0.34, 3, 0.14);
    const leaderH = sp.tall ? sp.h * 0.48 : sp.h * 0.38;
    const topPt = b.addCrookedLimb(crownBase, new THREE.Vector3((b.rand() - 0.5) * 0.12, 1, (b.rand() - 0.5) * 0.12), leaderH, sp.rBase * 0.32, 0.05, 2, 0.16);
    b.addLeafCluster(topPt.x, topPt.y, topPt.z, crownR * 1.1, crownR * (sp.tall ? 1.35 : 0.95), false);

    const baseYaw = b.rand() * Math.PI * 2;
    for (let i = 0; i < limbsN; i++) {
      const yaw = baseYaw + (i / limbsN) * Math.PI * 2 + (b.rand() - 0.5) * 0.42;
      const tierFrac = 0.65 + (i % 3) * 0.16;
      const origin = startPt.clone().lerp(crownBase, tierFrac);
      const outWeight = sp.tall ? 0.38 : 0.72;
      const dir = new THREE.Vector3(Math.sin(yaw) * outWeight, sp.tall ? 0.85 : 0.65, Math.cos(yaw) * outWeight);
      const limbLen = crownR * (0.76 + b.rand() * 0.38);
      const tip = b.addCrookedLimb(origin, dir, limbLen, sp.rBase * 0.28, 0.04, 2, 0.2);

      const mid = origin.clone().lerp(tip, 0.58);
      b.addLeafCluster(mid.x, mid.y + 0.35, mid.z, crownR * 0.88, crownR * 0.8, false);
      b.addLeafCluster(tip.x, tip.y + 0.2, tip.z, crownR * 1.0, crownR * 0.9, false);

      if (isRainforest && i % 2 === 0) {
        const sub = origin.clone().addScaledVector(new THREE.Vector3(Math.sin(yaw + 0.45), 0.14, Math.cos(yaw + 0.45)), crownR * 0.68);
        b.addLeafCluster(sub.x, sub.y, sub.z, crownR * 0.9, crownR * 0.75, false);
      }
    }
  };

  if (sp.twin) {
    growCrown(new THREE.Vector3(-0.1, 1.1, 0), new THREE.Vector3(-0.28, 1, 0.12), sp.h * sp.trunkFrac, sp.r * 0.78, sp.limbs);
    growCrown(new THREE.Vector3(0.1, 1.1, 0), new THREE.Vector3(0.25, 1, -0.14), sp.h * (sp.trunkFrac + 0.08), sp.r * 0.72, Math.max(3, sp.limbs - 1));
  } else {
    const lean = variant === 5 ? new THREE.Vector3(0.16, 1, -0.06) : new THREE.Vector3((b.rand() - 0.5) * 0.1, 1, (b.rand() - 0.5) * 0.1);
    growCrown(new THREE.Vector3(0, 1.1, 0), lean, sp.h * sp.trunkFrac, sp.r, sp.limbs);
  }

  return b.finish(sp.h, sp.r * 2.25);
}

/**
 * 6 Distinct Savanna Trees (wide umbrella, V-forked twin, two-tiered staggered,
 * compact thorn scrub, wind-bent lone acacia, thick-trunked Baobab-style savanna giant).
 */
function buildSavannaVariant(variant: number, seedVal: number): FractalTreePrototype {
  const b = new FractalGeoBuilder(seedVal);

  if (variant === 5) {
    // Stout Bottle-Trunk Savanna Baobab Giant
    const h = 14.5;
    b.addCyl(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.03, 1, -0.02), h * 0.62, 1.05, 0.72, 8);
    const crownBase = new THREE.Vector3(0.25, h * 0.6, -0.15);
    for (let i = 0; i < 6; i++) {
      const yaw = (i / 6) * Math.PI * 2 + b.rand() * 0.4;
      const tip = b.addCrookedLimb(crownBase, new THREE.Vector3(Math.sin(yaw) * 0.78, 0.62, Math.cos(yaw) * 0.78), 3.6 + b.rand() * 1.4, 0.3, 0.08, 2, 0.25);
      b.addLeafCluster(tip.x, tip.y + 0.2, tip.z, 3.8, 2.1, false);
    }
    b.addLeafCluster(crownBase.x, crownBase.y + 2.5, crownBase.z, 4.4, 2.4, false);
    return b.finish(h, 8.6);
  }

  if (variant === 3) {
    // Low Compact Savanna Thorn Scrub Acacia
    const h = 6.8;
    const base = b.addCrookedLimb(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0), 2.1, 0.22, 0.14, 2, 0.16);
    for (let i = 0; i < 4; i++) {
      const yaw = (i / 4) * Math.PI * 2 + b.rand() * 0.5;
      const tip = b.addCrookedLimb(base, new THREE.Vector3(Math.sin(yaw) * 0.85, 0.55, Math.cos(yaw) * 0.85), 2.6, 0.1, 0.03, 2, 0.2);
      b.addLeafCluster(tip.x, tip.y + 0.15, tip.z, 3.4, 1.5, true);
    }
    return b.finish(h, 6.2);
  }

  const height = variant === 2 ? 14.4 : variant === 0 ? 12.2 : 10.6;
  const spread = variant === 0 ? 6.2 : variant === 1 ? 5.6 : 4.8;
  const windLean = variant === 4 ? 0.32 : 0.06;

  const splitPt = b.addCrookedLimb(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(windLean, 1, (b.rand() - 0.5) * 0.12),
    height * (variant === 1 ? 0.24 : 0.36),
    0.32,
    0.2,
    2,
    0.18
  );

  const mainV = variant === 1 ? 2 : 3;
  const baseYaw = b.rand() * Math.PI * 2;
  for (let v = 0; v < mainV; v++) {
    const yaw = baseYaw + (v / mainV) * Math.PI * 2 + (b.rand() - 0.5) * 0.35;
    const isLowerShelf = variant === 2 && v === 0;
    const limbPitch = isLowerShelf ? 0.45 : 0.72;
    const limbDir = new THREE.Vector3(Math.sin(yaw) * 0.75 + windLean * 0.5, limbPitch, Math.cos(yaw) * 0.75);
    const elbow = b.addCrookedLimb(splitPt, limbDir, spread * (isLowerShelf ? 0.48 : 0.64), 0.16, 0.075, 2, 0.22);

    const subForks = 3;
    for (let s = 0; s < subForks; s++) {
      const syaw = yaw + (s - 1) * 0.58 + (b.rand() - 0.5) * 0.24;
      const tip = b.addCrookedLimb(elbow, new THREE.Vector3(Math.sin(syaw) * 0.88 + windLean * 0.3, 0.42, Math.cos(syaw) * 0.88), spread * 0.52, 0.068, 0.024, 2, 0.18);
      b.addLeafCluster(tip.x, tip.y + 0.12, tip.z, spread * 0.7, spread * 0.26, true);
    }
    b.addLeafCluster(elbow.x * 1.12, elbow.y + height * 0.18, elbow.z * 1.12, spread * 0.62, spread * 0.24, true);
  }
  return b.finish(height, spread * 2.45);
}

/**
 * 6 Distinct Cave Crystal & Ruin Formations for Underground Ruins.
 */
function buildCaveCrystalCluster(variant: number, seedVal: number): FractalTreePrototype {
  const b = new FractalGeoBuilder(seedVal);
  const scales = [1.18, 1.38, 0.82, 1.1, 1.25, 0.95];
  const scale = scales[variant % scales.length];

  b.addRockBoulder(new THREE.Vector3(0, 0.5 * scale, 0), 1.65 * scale, 0.95 * scale, 1.55 * scale);
  if (variant === 3 || variant === 0) {
    b.addRockBoulder(new THREE.Vector3(0.95 * scale, 0.4 * scale, -0.55 * scale), 1.15 * scale, 0.75 * scale, 1.15 * scale);
  }
  if (variant === 4) {
    // Ancient broken stone ruin column embedded beside crystal outcrop
    b.addCyl(new THREE.Vector3(-0.9 * scale, 0, 0.4 * scale), new THREE.Vector3(0.08, 1, -0.04), 6.5 * scale, 0.68 * scale, 0.52 * scale, 7);
  }

  const shardCount = variant === 1 ? 4 : variant === 2 ? 9 : 6;
  const originA = new THREE.Vector3(0, 0.55 * scale, 0);
  const originB = new THREE.Vector3(0.9 * scale, 0.45 * scale, -0.5 * scale);

  for (let i = 0; i < shardCount; i++) {
    const useB = variant === 3 && i >= 3;
    const orig = useB ? originB : originA;
    const isMain = i === 0 || (useB && i === 3);
    const yaw = (i / Math.max(1, shardCount - 1)) * Math.PI * 2 + b.rand() * 0.55;
    const tilt =
      variant === 1
        ? isMain
          ? 0.08
          : 0.22 + b.rand() * 0.24
        : variant === 5
          ? 0.48 + b.rand() * 0.42
          : isMain
            ? 0.14 + b.rand() * 0.14
            : 0.34 + b.rand() * 0.54;
    const dir = new THREE.Vector3(Math.sin(yaw) * Math.sin(tilt), Math.cos(tilt), Math.cos(yaw) * Math.sin(tilt));
    const len = (variant === 1 && isMain ? 6.8 : variant === 2 ? 1.8 + b.rand() * 1.9 : isMain ? 5.0 : 2.1 + b.rand() * 2.5) * scale;
    const r = (isMain ? 0.5 : 0.24 + b.rand() * 0.2) * scale;
    b.addHexCrystal(orig, dir, len * 0.78, len * 0.28, r);
  }

  const lodB = new FractalGeoBuilder(seedVal + 99);
  lodB.addHexCrystal(originA, new THREE.Vector3(0.1, 1, 0), 4.2 * scale, 1.2 * scale, 0.5 * scale);
  lodB.addHexCrystal(originA, new THREE.Vector3(-0.52, 0.82, 0.2), 2.8 * scale, 0.9 * scale, 0.35 * scale);
  lodB.addHexCrystal(originA, new THREE.Vector3(0.48, 0.8, -0.35), 2.4 * scale, 0.8 * scale, 0.32 * scale);
  const crystalLod = mergeGeometries(lodB.crystalParts, false) || lodB.crystalParts[0];

  return b.finish(6.4 * scale, 3.2 * scale, crystalLod, true);
}

export function buildBiomeTreeArchetypes(style: TreeStyle): FractalTreePrototype[] {
  if (style === 'palm') {
    return [0, 1, 2, 3, 4, 5].map((v) => buildDesertVariant(v, 101 + v * 97));
  }
  if (style === 'jungle') {
    return [0, 1, 2, 3, 4, 5].map((v) => buildDeciduousVariant(v, true, 401 + v * 89));
  }
  if (style === 'oak') {
    return [0, 1, 2, 3, 4, 5].map((v) => buildDeciduousVariant(v, false, 501 + v * 83));
  }
  if (style === 'acacia') {
    return [0, 1, 2, 3, 4, 5].map((v) => buildSavannaVariant(v, 601 + v * 79));
  }
  if (style === 'ruinPillar') {
    return [0, 1, 2, 3, 4, 5].map((v) => buildCaveCrystalCluster(v, 701 + v * 73));
  }
  return [
    buildProceduralFractalPine(17.5, 3.2, 12, 11, { startFrac: 0.14, lean: 0.02, rBase: 0.26 }),
    buildProceduralFractalPine(13.8, 4.6, 9, 37, { startFrac: 0.12, lean: 0.04, rBase: 0.28 }),
    buildProceduralFractalPine(14.5, 3.3, 10, 73, { startFrac: 0.18, lean: 0.16, rBase: 0.23 }),
    buildProceduralFractalPine(12.6, 3.0, 9, 131, { twin: true, startFrac: 0.14, rBase: 0.24 }),
    buildProceduralFractalPine(8.6, 2.3, 7, 193, { startFrac: 0.15, lean: 0.05, rBase: 0.16 }),
    buildProceduralFractalPine(15.8, 3.5, 6, 251, { startFrac: 0.52, lean: 0.09, rBase: 0.26 }),
  ];
}

export function buildCrossImpostor(height: number, width: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let p = 0; p < 3; p++) {
    const ang = (p / 3) * Math.PI;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const hw = width * 0.5;
    const base = pos.length / 3;

    pos.push(
      -c * hw, 0, -s * hw,
      c * hw, 0, s * hw,
      -c * hw * 0.24, height, -s * hw * 0.24,
      c * hw * 0.24, height, s * hw * 0.24
    );
    for (let k = 0; k < 4; k++) norm.push(-s, 0.5, c);
    uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  return geo;
}

export async function tryLoadCustomTreePrototype(): Promise<FractalTreePrototype | null> {
  if (TREE_ASSET.preferProceduralFractal) return null;
  try {
    const res = await fetch(TREE_ASSET.modelUrl);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength < 12) return null;
    const magic = new DataView(buf).getUint32(0, true);
    if (magic !== 0x46546c67) return null;

    const loader = new GLTFLoader();
    const gltf = await loader.parseAsync(buf, '');
    gltf.scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(gltf.scene);
    const h = Math.max(0.1, box.max.y - box.min.y);
    const scale = TREE_ASSET.targetHeight / h;

    const parts: THREE.BufferGeometry[] = [];
    gltf.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const g = mesh.geometry.clone().toNonIndexed();
        g.applyMatrix4(mesh.matrixWorld);
        g.translate(0, -box.min.y, 0);
        g.scale(scale, scale, scale);
        parts.push(g);
      }
    });
    if (parts.length === 0) return null;
    const merged = mergeGeometries(parts, false) || parts[0];
    return {
      trunkGeo: new THREE.BufferGeometry(),
      boughsGeo: merged,
      impostorGeo: buildCrossImpostor(TREE_ASSET.targetHeight, 4.8),
      fromGlb: true,
    };
  } catch {
    return null;
  }
}
