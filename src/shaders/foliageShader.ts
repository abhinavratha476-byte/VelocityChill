import * as THREE from 'three';

export interface FoliageUniforms {
  uWindTime: { value: number };
  uSnowWeight: { value: number };
  uFoliageTint: { value: THREE.Color };
  uWindStrength: { value: number };
}

/**
 * Alpha-masked instanced foliage material with GLSL vertex wind sway
 * (world-position phase offset + gusts) and dynamic seasonal snow capping.
 */
export function createFoliageWindMaterial(
  alphaTexture: THREE.Texture,
  isLowLod: boolean,
  sharedUniforms: FoliageUniforms
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    map: alphaTexture,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.86,
    metalness: 0.0,
    envMapIntensity: 0.78,
  });

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sharedUniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWindTime;
        uniform float uWindStrength;
        varying vec3 vFoliageWorldPos;
        varying vec2 vFoliageUv;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vFoliageUv = uv;
        #ifdef USE_INSTANCING
          vec3 instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #else
          vec3 instPos = vec3(0.0);
        #endif
        float hWeight = clamp(position.y / 14.0, 0.0, 1.0);
        float gust = 0.6 + 0.4 * sin(instPos.x * 0.045 + instPos.z * 0.035 + uWindTime * 0.85);
        float sway = sin(uWindTime * 1.65 + instPos.x * 0.19 + instPos.z * 0.13) * 0.26
                   + sin(uWindTime * 3.2 + position.x * 0.9) * ${isLowLod ? '0.0' : '0.06'};
        transformed.x += sway * gust * hWeight * (0.35 + uv.y * 0.65) * uWindStrength;
        transformed.z += sway * 0.48 * gust * hWeight * uWindStrength;
        vFoliageWorldPos = instPos + transformed;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uSnowWeight;
        uniform vec3 uFoliageTint;
        varying vec3 vFoliageWorldPos;
        varying vec2 vFoliageUv;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float clump = fract(sin(dot(floor(vFoliageWorldPos.xz * 2.5), vec2(12.9898, 78.233))) * 43758.5453);
        float snowMask = smoothstep(0.38, 0.88, vFoliageUv.y * 0.78 + clump * 0.35) * uSnowWeight;
        vec3 baseLeaf = diffuseColor.rgb * mix(vec3(1.0), uFoliageTint * 3.4, 0.45);
        vec3 snowCap = vec3(0.84, 0.89, 0.94);
        diffuseColor.rgb = mix(baseLeaf, snowCap, clamp(snowMask, 0.0, 0.92));`
      );
  };

  return mat;
}
