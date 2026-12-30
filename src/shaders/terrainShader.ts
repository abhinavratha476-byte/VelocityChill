import * as THREE from 'three';
import type { ProceduralTexturePack } from './proceduralTextures.js';
import type { MapConfig } from '../config/maps.js';

export interface TerrainUniforms {
  uSnowMap: { value: THREE.Texture };
  uSnowNormal: { value: THREE.Texture };
  uSnowRough: { value: THREE.Texture };
  uSnowHeight: { value: THREE.Texture };
  uForestMap: { value: THREE.Texture };
  uForestNormal: { value: THREE.Texture };
  uRockMap: { value: THREE.Texture };
  uRockNormal: { value: THREE.Texture };
  uSnowCoverage: { value: number };
  uGroundTint: { value: THREE.Color };
  uRockTint: { value: THREE.Color };
  uStrataStrength: { value: number };
  uStrataTintA: { value: THREE.Color };
  uStrataTintB: { value: THREE.Color };
  uUseVertexBiome: { value: number };
}

/**
 * Custom GLSL triplanar + height-displacement + slope/season/strata terrain material.
 * Built atop MeshStandardMaterial via onBeforeCompile so full PBR, IBL, shadows,
 * and exponential fog remain intact across all 9 scenic biomes.
 */
export function createTriplanarTerrainMaterial(
  textures: ProceduralTexturePack,
  initialMap: MapConfig
): { material: THREE.MeshStandardMaterial; uniforms: TerrainUniforms } {
  const uniforms: TerrainUniforms = {
    uSnowMap: { value: textures.snowAlbedo },
    uSnowNormal: { value: textures.snowNormal },
    uSnowRough: { value: textures.snowRoughness },
    uSnowHeight: { value: textures.snowHeight },
    uForestMap: { value: textures.forestAlbedo },
    uForestNormal: { value: textures.forestNormal },
    uRockMap: { value: textures.rockAlbedo },
    uRockNormal: { value: textures.rockNormal },
    uSnowCoverage: { value: initialMap.snowCoverage },
    uGroundTint: { value: new THREE.Color(initialMap.groundColor) },
    uRockTint: { value: new THREE.Color(initialMap.rockColor) },
    uStrataStrength: { value: initialMap.strataStrength },
    uStrataTintA: { value: new THREE.Color(initialMap.strataTintA) },
    uStrataTintB: { value: new THREE.Color(initialMap.strataTintB) },
    uUseVertexBiome: { value: initialMap.id === 'allinone' ? 1.0 : 0.0 },
  };

  const material = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.78,
    metalness: 0.03,
    envMapIntensity: 0.85,
    displacementMap: textures.snowHeight,
    displacementScale: 0.45,
    displacementBias: -0.15,
  });

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec3 aBiomeGround;
        attribute vec3 aBiomeRock;
        attribute vec2 aBiomeMeta;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;
        varying vec3 vBiomeGround;
        varying vec3 vBiomeRock;
        varying vec2 vBiomeMeta;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 vcWp = modelMatrix * vec4(transformed, 1.0);
        vWorldPos = vcWp.xyz;
        vWorldNorm = normalize(mat3(modelMatrix) * objectNormal);
        vBiomeGround = aBiomeGround;
        vBiomeRock = aBiomeRock;
        vBiomeMeta = aBiomeMeta;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uSnowMap;
        uniform sampler2D uSnowNormal;
        uniform sampler2D uSnowRough;
        uniform sampler2D uSnowHeight;
        uniform sampler2D uForestMap;
        uniform sampler2D uForestNormal;
        uniform sampler2D uRockMap;
        uniform sampler2D uRockNormal;
        uniform float uSnowCoverage;
        uniform vec3 uGroundTint;
        uniform vec3 uRockTint;
        uniform float uStrataStrength;
        uniform vec3 uStrataTintA;
        uniform vec3 uStrataTintB;
        uniform float uUseVertexBiome;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;
        varying vec3 vBiomeGround;
        varying vec3 vBiomeRock;
        varying vec2 vBiomeMeta;

        vec4 triplanarSample(sampler2D tex, vec3 p, vec3 w, float scale) {
          return texture2D(tex, p.zy * scale) * w.x
               + texture2D(tex, p.xz * scale) * w.y
               + texture2D(tex, p.xy * scale) * w.z;
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 wn = normalize(vWorldNorm);
        vec3 triW = pow(abs(wn), vec3(5.0));
        triW /= max(triW.x + triW.y + triW.z, 0.0001);

        vec3 gTint = uUseVertexBiome > 0.5 ? vBiomeGround : uGroundTint;
        vec3 rTint = uUseVertexBiome > 0.5 ? vBiomeRock : uRockTint;
        float snowCov = uUseVertexBiome > 0.5 ? vBiomeMeta.x : uSnowCoverage;
        float strataStr = uUseVertexBiome > 0.5 ? vBiomeMeta.y : uStrataStrength;

        // View-aligned parallax offset for micro-drift depth
        vec3 viewDirW = normalize(cameraPosition - vWorldPos);
        float hSample = triplanarSample(uSnowHeight, vWorldPos, triW, 0.075).r;
        vec3 pOff = vWorldPos + viewDirW * ((hSample - 0.5) * 0.25);

        float slopeMask = smoothstep(0.55, 0.82, wn.y + (hSample - 0.5) * 0.14);
        float macro = texture2D(uSnowHeight, vWorldPos.xz * 0.011).r;
        float snowPatch = smoothstep(0.95 - snowCov * 1.15, 1.1 - snowCov * 0.85, macro * 0.55 + 0.45);

        vec3 flatCol = vec3(0.0);
        if (slopeMask > 0.02) {
          vec3 forestBase = snowPatch < 0.98
            ? triplanarSample(uForestMap, pOff, triW, 0.085).rgb * (gTint * 3.1 + vec3(0.18))
            : vec3(0.0);
          vec3 snowCol = snowPatch > 0.02 ? triplanarSample(uSnowMap, pOff, triW, 0.075).rgb * gTint * 1.05 : vec3(0.0);
          flatCol = mix(forestBase, snowCol, snowPatch) * (0.86 + macro * 0.24);
        }

        vec3 rockCol = flatCol;
        if (slopeMask < 0.98) {
          vec3 baseRock = triplanarSample(uRockMap, pOff, triW, 0.055).rgb;
          if (strataStr > 0.02) {
            float band = sin(vWorldPos.y * 0.55 + macro * 4.5) * 0.5 + 0.5;
            float fineBand = sin(vWorldPos.y * 2.1 + hSample * 2.5) * 0.5 + 0.5;
            vec3 strataTint = mix(uStrataTintA, uStrataTintB, band * 0.72 + fineBand * 0.28);
            rockCol = baseRock * mix(rTint * 2.2, strataTint * 2.15, strataStr);
          } else {
            rockCol = baseRock * (rTint * 2.2);
          }
        }

        diffuseColor.rgb = mix(rockCol, flatCol, slopeMask);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        vec3 rW = pow(abs(normalize(vWorldNorm)), vec3(5.0));
        rW /= max(rW.x + rW.y + rW.z, 0.0001);
        float snowCovR = uUseVertexBiome > 0.5 ? vBiomeMeta.x : uSnowCoverage;
        float sRough = snowCovR > 0.05 ? triplanarSample(uSnowRough, vWorldPos, rW, 0.075).r : 0.88;
        float flatMask = smoothstep(0.55, 0.82, normalize(vWorldNorm).y);
        roughnessFactor *= mix(0.92, mix(0.88, sRough, snowCovR), flatMask);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        vec3 nW = pow(abs(normalize(vWorldNorm)), vec3(5.0));
        nW /= max(nW.x + nW.y + nW.z, 0.0001);
        float snowCovN = uUseVertexBiome > 0.5 ? vBiomeMeta.x : uSnowCoverage;
        float nSlope = smoothstep(0.55, 0.82, normalize(vWorldNorm).y);
        vec3 flatN = snowCovN > 0.65
          ? triplanarSample(uSnowNormal, vWorldPos, nW, 0.075).xyz * 2.0 - 1.0
          : triplanarSample(uForestNormal, vWorldPos, nW, 0.085).xyz * 2.0 - 1.0;
        vec3 rn = nSlope < 0.96 ? triplanarSample(uRockNormal, vWorldPos, nW, 0.055).xyz * 2.0 - 1.0 : flatN;
        vec3 detailN = normalize(mix(rn, flatN, nSlope));
        normal = normalize(normal + vec3(detailN.x, 0.0, detailN.y) * 0.24);`
      );
  };

  return { material, uniforms };
}
