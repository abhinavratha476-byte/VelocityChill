import * as THREE from 'three';
import type { MapConfig } from '../config/maps.js';

export function createSkyDomeMaterial(map: MapConfig): THREE.ShaderMaterial {
  const sunDir = new THREE.Vector3(
    Math.cos(map.sunAzimuth),
    map.sunElevation,
    Math.sin(map.sunAzimuth)
  ).normalize();

  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDir },
      uZenith: { value: new THREE.Color(map.skyZenith) },
      uHorizon: { value: new THREE.Color(map.skyHorizon) },
      uCloudLight: { value: new THREE.Color(map.cloudLight) },
      uCloudDark: { value: new THREE.Color(map.cloudDark) },
      uSunColor: { value: new THREE.Color(map.sunColor) },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir, uZenith, uHorizon, uCloudLight, uCloudDark, uSunColor;
      varying vec3 vDir;

      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 5; i++) {
          v += a * noise(p);
          p *= 2.03;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        float y = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uZenith, pow(y, 0.55));

        if (d.y > -0.02) {
          vec2 cuv = d.xz / (max(d.y, 0.05) + 0.18) * 1.45;
          cuv += vec2(uTime * 0.012, uTime * 0.004);
          float n = fbm(cuv);
          float n2 = fbm(cuv * 2.3 + vec2(4.2, -1.7));
          float cloud = smoothstep(0.30, 0.78, n * 0.72 + n2 * 0.28);
          vec3 cCol = mix(uCloudDark, uCloudLight, smoothstep(0.25, 0.85, n2));
          col = mix(col, cCol, cloud * smoothstep(-0.02, 0.22, d.y));
        }

        float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
        col += uSunColor * pow(sunDot, 12.0) * 0.30;
        col += uSunColor * pow(sunDot, 110.0) * 0.42;

        float horizMask = 1.0 - smoothstep(-0.02, 0.16, d.y);
        col = mix(col, uHorizon * 0.90, horizMask);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * Combined post-processing shader pass:
 * 1. Speed-reactive radial motion blur
 * 2. Volumetric sun/moon god-ray scattering
 * 3. Per-map Color Grading (S-curve contrast, shadow/highlight tint, saturation, vignette)
 */
export const WinterPostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uBlurStrength: { value: 0.0 },
    uBlurSamples: { value: 6.0 },
    uGodRayStrength: { value: 0.24 },
    uGodRayColor: { value: new THREE.Vector3(0.78, 0.86, 0.95) },
    uSunScreen: { value: new THREE.Vector2(0.5, 0.72) },
    uSunVisible: { value: 1.0 },
    uShadowTint: { value: new THREE.Vector3(0.91, 0.97, 1.09) },
    uHighlightTint: { value: new THREE.Vector3(1.01, 1.02, 1.05) },
    uSaturation: { value: 0.92 },
    uContrast: { value: 1.08 },
    uVignette: { value: 0.32 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uBlurStrength;
    uniform float uBlurSamples;
    uniform float uGodRayStrength;
    uniform vec3 uGodRayColor;
    uniform vec2 uSunScreen;
    uniform float uSunVisible;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    uniform float uSaturation;
    uniform float uContrast;
    uniform float uVignette;
    varying vec2 vUv;

    void main() {
      vec2 uv = vUv;
      vec2 center = vec2(0.5, 0.44);
      vec2 dir = uv - center;
      float edgeMask = smoothstep(0.14, 0.74, length(dir));

      vec3 col = texture2D(tDiffuse, uv).rgb;

      // Lightweight speed-reactive motion blur (capped at 4 taps for iGPU speed)
      if (uBlurSamples > 0.5 && uBlurStrength > 0.002) {
        vec3 accum = col;
        float total = 1.0;
        for (int i = 1; i <= 4; i++) {
          if (float(i) > uBlurSamples) break;
          float t = float(i) * 0.25;
          vec2 suv = clamp(uv - dir * (t * uBlurStrength * edgeMask), vec2(0.001), vec2(0.999));
          accum += texture2D(tDiffuse, suv).rgb;
          total += 1.0;
        }
        col = accum / total;
      }

      // Volumetric sun/moon god-ray pass (horizon-gated + dithered 8-tap shafts prevent car/taillight ghosting)
      if (uGodRayStrength > 0.005 && uSunVisible > 0.5) {
        float dither = fract(sin(dot(uv * vec2(1280.0, 720.0), vec2(12.9898, 78.233))) * 43758.5453);
        vec2 rayStep = (uSunScreen - uv) * 0.032;
        vec2 rUv = uv + rayStep * dither;
        float shaftAccum = 0.0;
        for (int s = 0; s < 8; s++) {
          rUv += rayStep;
          if (rUv.x < 0.0 || rUv.x > 1.0 || rUv.y < 0.0 || rUv.y > 1.0) break;
          vec3 sCol = texture2D(tDiffuse, rUv).rgb;
          float sLum = dot(sCol, vec3(0.2126, 0.7152, 0.0722));
          // Gate to bright sky/sun pixels above horizon (never smear car plates or taillights across asphalt)
          float skyMask = smoothstep(0.42, 0.58, rUv.y);
          float bright = smoothstep(0.74, 0.99, sLum) * skyMask;
          shaftAccum += bright * (1.0 - float(s) * 0.11);
        }
        float radial = exp(-length(uSunScreen - uv) * 2.1) * smoothstep(0.18, 0.55, uv.y);
        col += uGodRayColor * (shaftAccum * 0.095 + radial * 0.28) * uGodRayStrength;
      }

      // Per-map Color Grading (split shadow/highlight tint + saturation + gentle contrast)
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col *= mix(uShadowTint, uHighlightTint, smoothstep(0.06, 0.78, lum));
      col = mix(vec3(lum), col, uSaturation);
      col = (col - 0.5) * uContrast + 0.5;
      col = max(col, vec3(0.0));
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.05);

      // Filmic vignette
      float vig = 1.0 - smoothstep(0.45, 0.98, length(uv - 0.5) * 1.15) * uVignette;
      col *= vig;

      gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
    }
  `,
};

/**
 * Raw 1:1 sRGB texture blit material (no extra tone mapping or gamma conversion).
 */
export function createRawPresentMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: null },
    },
    toneMapped: false,
    depthTest: false,
    depthWrite: false,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      varying vec2 vUv;
      void main() {
        gl_FragColor = texture2D(tDiffuse, vUv);
      }
    `,
  });
}

/**
 * Reprojected Optical-Flow Frame Generation Shader:
 * Synthesizes intermediate frames between heavy 3D scene renders using
 * 3D horizon + ground-plane camera reprojection, cockpit/chassis foreground masking,
 * and 3x3 neighborhood-clamped temporal flow smoothing (zero HUD/car ghosting).
 */
export function createFrameGenMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      tCurr: { value: null },
      tPrev: { value: null },
      uInvLiveVP: { value: new THREE.Matrix4() },
      uRenderedVP: { value: new THREE.Matrix4() },
      uCamPos: { value: new THREE.Vector3() },
      uTexel: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
      uCarCenterUv: { value: new THREE.Vector2(0.5, 0.34) },
      uCarShift: { value: new THREE.Vector2(0, 0) },
      uCarMaskStrength: { value: 0.85 },
      uCockpitMode: { value: 0.0 },
      uSpeedRatio: { value: 0.0 },
    },
    toneMapped: false,
    depthTest: false,
    depthWrite: false,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D tCurr;
      uniform sampler2D tPrev;
      uniform mat4 uInvLiveVP;
      uniform mat4 uRenderedVP;
      uniform vec3 uCamPos;
      uniform vec2 uTexel;
      uniform vec2 uCarCenterUv;
      uniform vec2 uCarShift;
      uniform float uCarMaskStrength;
      uniform float uCockpitMode;
      uniform float uSpeedRatio;
      varying vec2 vUv;

      void main() {
        vec2 ndc = vUv * 2.0 - 1.0;
        vec4 farH = uInvLiveVP * vec4(ndc, 0.996, 1.0);
        vec3 farWorld = farH.xyz / max(abs(farH.w), 1e-5);
        vec3 rayDir = normalize(farWorld - uCamPos);

        // Side-corridor & road distance proxy so roadside pine trees and guardrails reproject cleanly
        float roadFactor = smoothstep(0.52, 0.20, vUv.y);
        float sideEdge = smoothstep(0.25, 0.88, abs(vUv.x - 0.5) * 2.0);
        float roadDist = clamp(1.55 / max(0.03, 0.53 - vUv.y), 3.0, 220.0);
        float corridorDist = mix(240.0, 26.0, sideEdge);
        float estDist = mix(corridorDist, roadDist, roadFactor);
        vec3 proxyWorld = mix(farWorld, uCamPos + rayDir * estDist, max(roadFactor, sideEdge * 0.85));

        vec4 prevClip = uRenderedVP * vec4(proxyWorld, 1.0);
        vec2 uvReproj = (prevClip.xy / max(abs(prevClip.w), 1e-5)) * 0.5 + 0.5;
        vec2 camShift = uvReproj - vUv;
        if (prevClip.w <= 0.0 || length(camShift) > 0.14) {
          camShift = vec2(0.0);
        }

        // Preserve foreground player chassis / cockpit sharpness without world-parallax tear
        float carMask = 0.0;
        if (uCockpitMode > 0.5) {
          float cockpitDist = length((vUv - vec2(0.5, 0.16)) * vec2(0.95, 1.75));
          carMask = (1.0 - smoothstep(0.28, 0.52, cockpitDist)) * uCarMaskStrength;
        } else if (uCarMaskStrength > 0.01) {
          float chaseDist = length((vUv - uCarCenterUv) * vec2(2.3, 3.6));
          carMask = (1.0 - smoothstep(0.22, 0.42, chaseDist)) * uCarMaskStrength;
        }

        vec2 sampleUv = clamp(mix(vUv + camShift, vUv + uCarShift, carMask), vec2(0.001), vec2(0.999));
        vec3 warped = texture2D(tCurr, sampleUv).rgb;

        // 3x3 color-neighborhood clamping prevents temporal ghosting on moving traffic or guardrails
        vec3 n0 = texture2D(tCurr, clamp(sampleUv + vec2(uTexel.x, 0.0), vec2(0.001), vec2(0.999))).rgb;
        vec3 n1 = texture2D(tCurr, clamp(sampleUv - vec2(uTexel.x, 0.0), vec2(0.001), vec2(0.999))).rgb;
        vec3 n2 = texture2D(tCurr, clamp(sampleUv + vec2(0.0, uTexel.y), vec2(0.001), vec2(0.999))).rgb;
        vec3 n3 = texture2D(tCurr, clamp(sampleUv - vec2(0.0, uTexel.y), vec2(0.001), vec2(0.999))).rgb;
        vec3 boxMin = min(warped, min(min(n0, n1), min(n2, n3)));
        vec3 boxMax = max(warped, max(max(n0, n1), max(n2, n3)));

        vec2 trailUv = clamp(sampleUv - camShift * 0.45, vec2(0.001), vec2(0.999));
        vec3 prevSample = clamp(texture2D(tPrev, trailUv).rgb, boxMin, boxMax);
        float motionSmooth = (1.0 - carMask) * smoothstep(0.14, 0.88, uSpeedRatio) * 0.2;
        vec3 outCol = mix(warped, prevSample, motionSmooth);

        gl_FragColor = vec4(outCol, 1.0);
      }
    `,
  });
}
