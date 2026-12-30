import * as THREE from 'three';
import { TRACK_CONSTANTS, TrackCircuit } from './trackCircuit.js';
import type { ErodedTerrain } from './terrainBuilder.js';
import type { ProceduralTexturePack } from '../shaders/proceduralTextures.js';
import { sampleBlendedMapAtT, type MapConfig, type TreeStyle } from '../config/maps.js';
import type { FoliageDensityLevel } from '../config/graphics.js';
import { createFoliageWindMaterial, type FoliageUniforms } from '../shaders/foliageShader.js';
import { buildBiomeTreeArchetypes } from './fractalTree.js';

interface CountedInstMesh {
  mesh: THREE.InstancedMesh;
  maxCount: number;
}

interface ForestChunk {
  bounds: THREE.Box3;
  hiMeshes: CountedInstMesh[];
  lodInst: CountedInstMesh;
  shrubInst: CountedInstMesh | null;
}

const DENSITY_FACTORS: Record<FoliageDensityLevel, number> = {
  low: 0.34,
  med: 0.62,
  high: 0.85,
  ultra: 1.0,
};

/**
 * Biome-adaptive InstancedMesh forest & roadside undergrowth (~2,450 trees + ~2,600 shrubs at Ultra)
 * using golden-ratio spatial ordering so Foliage Density toggles scale cleanly without rebuilds.
 */
export class InstancedForest {
  public readonly totalTrees: number;
  private readonly group: THREE.Group;
  private readonly chunks: ForestChunk[] = [];
  private readonly uniforms: FoliageUniforms;
  private readonly materialsToDispose: THREE.Material[] = [];
  private readonly geosToDispose: THREE.BufferGeometry[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly projScreen = new THREE.Matrix4();
  private lodDistance = 108;
  private maxDrawDist = 440;
  private densityFactor = 0.62;

  private constructor(
    group: THREE.Group,
    chunks: ForestChunk[],
    totalTrees: number,
    uniforms: FoliageUniforms,
    materialsToDispose: THREE.Material[],
    geosToDispose: THREE.BufferGeometry[]
  ) {
    this.group = group;
    this.chunks = chunks;
    this.totalTrees = totalTrees;
    this.uniforms = uniforms;
    this.materialsToDispose = materialsToDispose;
    this.geosToDispose = geosToDispose;
  }

  static async create(
    circuit: TrackCircuit,
    terrain: ErodedTerrain,
    textures: ProceduralTexturePack,
    initialMap: MapConfig,
    scene: THREE.Scene
  ): Promise<InstancedForest> {
    const uniforms: FoliageUniforms = {
      uWindTime: { value: 0 },
      uSnowWeight: { value: initialMap.foliageSnow },
      uFoliageTint: { value: new THREE.Color(initialMap.foliageTint) },
      uWindStrength: { value: 1.0 },
    };

    const isAllInOne = initialMap.id === 'allinone';
    const isRuins = initialMap.treeStyle === 'ruinPillar';

    const pineMat = createFoliageWindMaterial(textures.boughAlphaAlbedo, false, uniforms);
    const pineLodMat = createFoliageWindMaterial(textures.boughAlphaAlbedo, true, uniforms);
    const leafMat = createFoliageWindMaterial(textures.broadleafAlphaAlbedo, false, uniforms);
    const leafLodMat = createFoliageWindMaterial(textures.broadleafAlphaAlbedo, true, uniforms);
    pineMat.alphaTest = 0.42;
    pineLodMat.alphaTest = 0.42;
    leafMat.alphaTest = 0.42;
    leafLodMat.alphaTest = 0.42;

    const crystalMat = new THREE.MeshStandardMaterial({
      color: '#117045',
      emissive: '#12d876',
      emissiveIntensity: 0.62,
      roughness: 0.12,
      metalness: 0.35,
      flatShading: true,
    });
    const crystalLodMat = new THREE.MeshStandardMaterial({
      color: '#117045',
      emissive: '#12d876',
      emissiveIntensity: 0.55,
      roughness: 0.16,
      metalness: 0.28,
      flatShading: true,
    });

    const shrubMat: THREE.MeshStandardMaterial = isRuins
      ? new THREE.MeshStandardMaterial({
          color: '#66efb8',
          emissive: '#38e89a',
          emissiveIntensity: 0.95,
          roughness: 0.25,
        })
      : createFoliageWindMaterial(textures.shrubAlphaAlbedo, true, uniforms);

    if (!isRuins) {
      shrubMat.alphaTest = 0.42;
    }

    const trunkMat = new THREE.MeshStandardMaterial({
      map: isRuins ? textures.rockAlbedo : textures.barkAlbedo,
      normalMap: isRuins ? textures.rockNormal : textures.barkNormal,
      color: isRuins ? '#4d565e' : '#ffffff',
      roughness: isRuins ? 0.9 : 0.94,
      metalness: isRuins ? 0.1 : 0.0,
      flatShading: isRuins,
    });

    const rockTrunkMat = new THREE.MeshStandardMaterial({
      map: textures.rockAlbedo,
      normalMap: textures.rockNormal,
      color: '#4d565e',
      roughness: 0.9,
      metalness: 0.1,
      flatShading: true,
    });

    interface ArchetypeEntry {
      proto: ReturnType<typeof buildBiomeTreeArchetypes>[number];
      style: TreeStyle;
    }
    const allArchetypes: ArchetypeEntry[] = [];
    const styleIndexMap = new Map<TreeStyle, number[]>();

    if (isAllInOne) {
      const styles: TreeStyle[] = ['pine', 'oak', 'acacia', 'palm', 'jungle', 'ruinPillar'];
      for (const st of styles) {
        const list = buildBiomeTreeArchetypes(st).slice(0, 4);
        const indices: number[] = [];
        for (const p of list) {
          indices.push(allArchetypes.length);
          allArchetypes.push({ proto: p, style: st });
        }
        styleIndexMap.set(st, indices);
      }
    } else {
      const list = buildBiomeTreeArchetypes(initialMap.treeStyle);
      const indices: number[] = [];
      for (const p of list) {
        indices.push(allArchetypes.length);
        allArchetypes.push({ proto: p, style: initialMap.treeStyle });
      }
      styleIndexMap.set(initialMap.treeStyle, indices);
    }

    const numVariants = allArchetypes.length;
    const shrubGeo = isRuins
      ? buildCaveGlowNubGeometry()
      : buildShrubGeometry(initialMap.treeStyle === 'jungle' || isAllInOne ? 2.5 : 1.9);
    const materialsToDispose: THREE.Material[] = [
      pineMat,
      pineLodMat,
      leafMat,
      leafLodMat,
      crystalMat,
      crystalLodMat,
      shrubMat,
      trunkMat,
      rockTrunkMat,
    ];
    const geosToDispose: THREE.BufferGeometry[] = [shrubGeo];
    for (const a of allArchetypes) {
      geosToDispose.push(a.proto.boughsGeo, a.proto.trunkGeo, a.proto.impostorGeo);
    }

    const rawByChunk = new Map<string, THREE.Matrix4[][]>();
    const shrubByChunk = new Map<string, THREE.Matrix4[]>();
    const chunkSize = 175;

    let seed = 424242;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const dummy = new THREE.Object3D();
    const isSparseBiome = initialMap.id === 'desert' || initialMap.id === 'canyon';
    const isRainforest = initialMap.id === 'rainforest';

    // Spatial hash to guarantee packed rainforest trees never overlap/collide at trunk level
    const spacingGrid = new Map<string, number[]>();
    const minTrunkSep = isRainforest ? 4.4 : 0;
    const minTrunkSepSq = minTrunkSep * minTrunkSep;
    const cellSize = 5.0;
    const canPlaceTree = (wx: number, wz: number): boolean => {
      if (minTrunkSep <= 0) return true;
      const cx = Math.floor(wx / cellSize);
      const cz = Math.floor(wz / cellSize);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const pts = spacingGrid.get(`${cx + dx},${cz + dz}`);
          if (!pts) continue;
          for (let i = 0; i < pts.length; i += 2) {
            const ddx = wx - pts[i];
            const ddz = wz - pts[i + 1];
            if (ddx * ddx + ddz * ddz < minTrunkSepSq) return false;
          }
        }
      }
      const key = `${cx},${cz}`;
      let list = spacingGrid.get(key);
      if (!list) {
        list = [];
        spacingGrid.set(key, list);
      }
      list.push(wx, wz);
      return true;
    };

    const ensureChunkBucket = (key: string) => {
      let bucket = rawByChunk.get(key);
      if (!bucket) {
        bucket = Array.from({ length: numVariants }, () => []);
        rawByChunk.set(key, bucket);
      }
      return bucket;
    };

    const pickVariantForT = (tVal: number): { variant: number; style: TreeStyle } => {
      if (!isAllInOne) {
        return { variant: Math.floor(rand() * numVariants), style: initialMap.treeStyle };
      }
      const bm = sampleBlendedMapAtT(tVal);
      const pool = styleIndexMap.get(bm.treeStyle) || [0];
      return { variant: pool[Math.floor(rand() * pool.length)], style: bm.treeStyle };
    };

    // 1. Dense roadside forest wall + bushes clustered along track (golden-ratio ordered for uniform scaling!)
    const wallCount = isSparseBiome ? 760 : isRainforest ? 4400 : isAllInOne ? 2400 : initialMap.id === 'ruins' ? 1150 : 1550;
    for (let s = 0; s < wallCount; s++) {
      const t = ((s * 0.6180339887) + (rand() - 0.5) * 0.004 + 1) % 1;
      const side = s % 2 === 0 ? 1 : -1;
      const spreadMax = initialMap.id === 'ruins' ? 26.0 : isRainforest ? 54.0 : 48.0;
      const latPow = isRainforest ? 1.55 : 1.35;
      const lat = TRACK_CONSTANTS.FOREST_CLEARANCE + Math.pow(rand(), latPow) * spreadMax;
      const p = circuit.pointAtLateral(t, side * lat);
      if (!canPlaceTree(p.x, p.z)) continue;
      const y = terrain.sampleHeight(p.x, p.z);

      const { variant, style } = pickVariantForT(t);
      if (isAllInOne && (style === 'palm' || style === 'ruinPillar') && rand() < 0.35) continue;
      const sy = (isRainforest ? 0.72 : 0.66) + rand() * 0.94;
      const sxz = sy * (0.76 + rand() * 0.48);
      dummy.position.set(p.x, y - 0.35, p.z);
      dummy.rotation.set((rand() - 0.5) * 0.13, rand() * Math.PI * 2, (rand() - 0.5) * 0.13);
      dummy.scale.set(sxz, sy, sxz * (0.88 + rand() * 0.24));
      dummy.updateMatrix();

      const key = `${Math.floor(p.x / chunkSize)},${Math.floor(p.z / chunkSize)}`;
      ensureChunkBucket(key)[variant].push(dummy.matrix.clone());

      // Bushes & undergrowth (extra dense rainforest ferns/shrubs along road edges & tree bases)
      const bushCount = isRainforest
        ? lat < 28.0
          ? 5
          : 2
        : lat < 24.0
          ? 2
          : rand() < 0.55
            ? 1
            : 0;
      for (let b = 0; b < bushCount; b++) {
        const useOuter = b === 0 && lat < 20.0;
        const sbPos = useOuter
          ? p
          : circuit.pointAtLateral(
              t,
              side * (TRACK_CONSTANTS.GUARDRAIL_OFFSET + 0.8 + rand() * (isRainforest ? 14.5 : 7.2))
            );
        const bx = sbPos.x + (useOuter ? (rand() - 0.5) * 3.2 : (rand() - 0.5) * 1.4);
        const bz = sbPos.z + (useOuter ? (rand() - 0.5) * 3.2 : (rand() - 0.5) * 1.4);
        const by = terrain.sampleHeight(bx, bz);
        dummy.position.set(bx, by - 0.14, bz);
        dummy.rotation.set(0, rand() * Math.PI * 2, 0);
        const ssc = isRuins ? 0.55 + rand() * 0.85 : isRainforest ? 0.72 + rand() * 1.05 : 0.6 + rand() * 0.9;
        dummy.scale.set(ssc, ssc * (isRuins ? 0.9 : 0.78), ssc);
        dummy.updateMatrix();
        const skey = `${Math.floor(bx / chunkSize)},${Math.floor(bz / chunkSize)}`;
        if (!shrubByChunk.has(skey)) shrubByChunk.set(skey, []);
        shrubByChunk.get(skey)!.push(dummy.matrix.clone());
      }
    }

    // 2. Outer biome scatter strictly outside road clearance
    const outerTarget = isSparseBiome ? 420 : initialMap.id === 'ruins' ? 420 : isRainforest ? 2200 : isAllInOne ? 1200 : 950;
    let placed = 0;
    let attempts = 0;
    while (placed < outerTarget && attempts < 26000) {
      attempts++;
      const wx = (rand() - 0.5) * 1340;
      const wz = (rand() - 0.5) * 1340;
      const proj = circuit.project(wx, wz);
      if (Math.abs(proj.lateral) < TRACK_CONSTANTS.FOREST_CLEARANCE + 2.5) continue;
      if (!canPlaceTree(wx, wz)) continue;

      const y = terrain.sampleHeight(wx, wz);
      const { variant } = pickVariantForT(proj.t);
      const sy = 0.68 + rand() * 0.96;
      const sxz = sy * (0.76 + rand() * 0.48);
      dummy.position.set(wx, y - 0.35, wz);
      dummy.rotation.set((rand() - 0.5) * 0.12, rand() * Math.PI * 2, (rand() - 0.5) * 0.12);
      dummy.scale.set(sxz, sy, sxz * (0.88 + rand() * 0.24));
      dummy.updateMatrix();

      const key = `${Math.floor(wx / chunkSize)},${Math.floor(wz / chunkSize)}`;
      ensureChunkBucket(key)[variant].push(dummy.matrix.clone());
      placed++;
    }

    const forestGroup = new THREE.Group();
    forestGroup.name = 'InstancedForest';
    const chunks: ForestChunk[] = [];
    let totalTrees = 0;

    for (const [key, variantLists] of rawByChunk.entries()) {
      const bounds = new THREE.Box3();
      const allMats: THREE.Matrix4[] = [];
      const hiMeshes: CountedInstMesh[] = [];
      let domVariant = 0;
      let domCount = -1;

      for (let v = 0; v < numVariants; v++) {
        const mats = variantLists[v];
        if (mats.length === 0) continue;
        totalTrees += mats.length;
        if (mats.length > domCount) {
          domCount = mats.length;
          domVariant = v;
        }

        const entry = allArchetypes[v];
        const vIsRuins = entry.style === 'ruinPillar';
        const vIsLeaf =
          entry.style === 'oak' ||
          entry.style === 'jungle' ||
          entry.style === 'acacia' ||
          entry.style === 'palm';
        const vBoughMat = vIsRuins ? crystalMat : vIsLeaf ? leafMat : pineMat;
        const vTrunkMat = vIsRuins ? rockTrunkMat : trunkMat;

        const boughInst = new THREE.InstancedMesh(entry.proto.boughsGeo, vBoughMat, mats.length);
        boughInst.castShadow = false;
        boughInst.receiveShadow = true;

        const pTmp = new THREE.Vector3();
        const col = new THREE.Color();
        const barkCol = new THREE.Color();
        for (let i = 0; i < mats.length; i++) {
          boughInst.setMatrixAt(i, mats[i]);
          pTmp.setFromMatrixPosition(mats[i]);
          bounds.expandByPoint(pTmp);

          // Rich per-tree botanical hue & luminance variation
          const hShift = ((i * 73 + v * 41) % 100) / 100;
          if (vIsRuins) {
            col.setRGB(0.65 + hShift * 0.35, 0.9 + hShift * 0.3, 0.78 + (1 - hShift) * 0.48);
          } else {
            const warmGolden = hShift > 0.66 ? 1.18 : hShift < 0.33 ? 0.78 : 0.96;
            const greenBoost = hShift > 0.66 ? 1.06 : hShift < 0.33 ? 0.88 : 1.14;
            const coolShadow = hShift < 0.33 ? 0.84 : 0.72 + hShift * 0.2;
            col.setRGB(warmGolden, greenBoost, coolShadow);
          }
          boughInst.setColorAt(i, col);
          allMats.push(mats[i]);
        }
        boughInst.instanceMatrix.needsUpdate = true;
        if (boughInst.instanceColor) boughInst.instanceColor.needsUpdate = true;
        forestGroup.add(boughInst);
        hiMeshes.push({ mesh: boughInst, maxCount: mats.length });

        if (!entry.proto.fromGlb) {
          const trunkInst = new THREE.InstancedMesh(entry.proto.trunkGeo, vTrunkMat, mats.length);
          trunkInst.castShadow = true;
          trunkInst.receiveShadow = true;
          for (let i = 0; i < mats.length; i++) {
            trunkInst.setMatrixAt(i, mats[i]);
            const bTone = 0.74 + ((i * 37 + v * 19) % 10) * 0.052;
            barkCol.setRGB(bTone * 1.04, bTone, bTone * 0.95);
            trunkInst.setColorAt(i, barkCol);
          }
          trunkInst.instanceMatrix.needsUpdate = true;
          if (trunkInst.instanceColor) trunkInst.instanceColor.needsUpdate = true;
          forestGroup.add(trunkInst);
          hiMeshes.push({ mesh: trunkInst, maxCount: mats.length });
        }
      }

      const domEntry = allArchetypes[domVariant];
      const domIsRuins = domEntry.style === 'ruinPillar';
      const domIsLeaf =
        domEntry.style === 'oak' ||
        domEntry.style === 'jungle' ||
        domEntry.style === 'acacia' ||
        domEntry.style === 'palm';
      const chunkLodMat = domIsRuins ? crystalLodMat : domIsLeaf ? leafLodMat : pineLodMat;
      const lodInst = new THREE.InstancedMesh(domEntry.proto.impostorGeo, chunkLodMat, allMats.length);
      for (let i = 0; i < allMats.length; i++) lodInst.setMatrixAt(i, allMats[i]);
      lodInst.instanceMatrix.needsUpdate = true;
      lodInst.visible = false;
      forestGroup.add(lodInst);

      let shrubInst: CountedInstMesh | null = null;
      const shrubMats = shrubByChunk.get(key);
      if (shrubMats && shrubMats.length > 0) {
        const sMesh = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubMats.length);
        for (let i = 0; i < shrubMats.length; i++) sMesh.setMatrixAt(i, shrubMats[i]);
        sMesh.instanceMatrix.needsUpdate = true;
        forestGroup.add(sMesh);
        shrubInst = { mesh: sMesh, maxCount: shrubMats.length };
      }

      bounds.expandByScalar(24);
      chunks.push({
        bounds,
        hiMeshes,
        lodInst: { mesh: lodInst, maxCount: allMats.length },
        shrubInst,
      });
    }

    scene.add(forestGroup);
    return new InstancedForest(forestGroup, chunks, totalTrees, uniforms, materialsToDispose, geosToDispose);
  }

  applyDensity(level: FoliageDensityLevel) {
    this.densityFactor = DENSITY_FACTORS[level];
    if (level === 'low') {
      this.lodDistance = 68;
      this.maxDrawDist = 280;
    } else if (level === 'med') {
      this.lodDistance = 96;
      this.maxDrawDist = 370;
    } else if (level === 'high') {
      this.lodDistance = 128;
      this.maxDrawDist = 470;
    } else {
      this.lodDistance = 165;
      this.maxDrawDist = 590;
    }

    for (const ch of this.chunks) {
      for (const hm of ch.hiMeshes) {
        hm.mesh.count = Math.max(1, Math.floor(hm.maxCount * this.densityFactor));
        if (hm.mesh.material === this.materialsToDispose[0]) {
          hm.mesh.castShadow = level === 'ultra';
        }
      }
      ch.lodInst.mesh.count = Math.max(1, Math.floor(ch.lodInst.maxCount * this.densityFactor));
      if (ch.shrubInst) {
        ch.shrubInst.mesh.count = Math.max(1, Math.floor(ch.shrubInst.maxCount * this.densityFactor));
      }
    }
  }

  applyMap(map: MapConfig) {
    this.uniforms.uSnowWeight.value = map.foliageSnow;
    this.uniforms.uFoliageTint.value.set(map.foliageTint);
    this.uniforms.uWindStrength.value = map.weatherType === 'rain' ? 1.35 : 0.95;
  }

  update(camera: THREE.Camera, elapsed: number) {
    this.uniforms.uWindTime.value = elapsed;
    camera.updateMatrixWorld();
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);

    const camPos = camera.position;
    const lodSq = this.lodDistance * this.lodDistance;
    const maxSq = this.maxDrawDist * this.maxDrawDist;

    for (let i = 0; i < this.chunks.length; i++) {
      const ch = this.chunks[i];
      const distSq = ch.bounds.distanceToPoint(camPos) ** 2;
      const vis = distSq < maxSq && this.frustum.intersectsBox(ch.bounds);

      if (!vis) {
        for (let m = 0; m < ch.hiMeshes.length; m++) ch.hiMeshes[m].mesh.visible = false;
        ch.lodInst.mesh.visible = false;
        if (ch.shrubInst) ch.shrubInst.mesh.visible = false;
        continue;
      }

      const useHi = distSq < lodSq;
      for (let m = 0; m < ch.hiMeshes.length; m++) ch.hiMeshes[m].mesh.visible = useHi;
      ch.lodInst.mesh.visible = !useHi;
      if (ch.shrubInst) ch.shrubInst.mesh.visible = distSq < lodSq * 1.45;
    }
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.group);
    for (const ch of this.chunks) {
      for (const hm of ch.hiMeshes) hm.mesh.dispose();
      ch.lodInst.mesh.dispose();
      ch.shrubInst?.mesh.dispose();
    }
    for (const g of this.geosToDispose) g.dispose();
    for (const m of this.materialsToDispose) m.dispose();
  }
}

function buildShrubGeometry(scale: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let p = 0; p < 5; p++) {
    const ang = (p / 5) * Math.PI;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.36, ang, 0, 'YXZ'));
    const r = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const u = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const base = pos.length / 3;
    const hw = scale * 0.68;
    const h = scale * 0.95;

    pos.push(
      -r.x * hw, 0, -r.z * hw,
      r.x * hw, 0, r.z * hw,
      -r.x * hw + u.x * h, u.y * h, -r.z * hw + u.z * h,
      r.x * hw + u.x * h, u.y * h, r.z * hw + u.z * h
    );
    for (let k = 0; k < 4; k++) norm.push(0, 1, 0);
    uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Faceted small floor glow-stones & luminous cave mushrooms for Underground Ruins.
 */
function buildCaveGlowNubGeometry(): THREE.BufferGeometry {
  const cap = new THREE.SphereGeometry(0.32, 7, 4, 0, Math.PI * 2, 0, Math.PI * 0.58);
  cap.translate(0, 0.28, 0);
  const geo = cap.index ? cap.toNonIndexed() : cap;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}
