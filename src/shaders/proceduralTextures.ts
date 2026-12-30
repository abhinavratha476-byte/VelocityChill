import * as THREE from 'three';

export interface ProceduralTexturePack {
  snowAlbedo: THREE.DataTexture;
  snowNormal: THREE.DataTexture;
  snowRoughness: THREE.DataTexture;
  snowHeight: THREE.DataTexture;
  forestAlbedo: THREE.DataTexture;
  forestNormal: THREE.DataTexture;
  rockAlbedo: THREE.DataTexture;
  rockNormal: THREE.DataTexture;
  roadAlbedo: THREE.DataTexture;
  roadNormal: THREE.DataTexture;
  roadRoughness: THREE.DataTexture;
  roadBump: THREE.DataTexture;
  railAlbedo: THREE.DataTexture;
  railNormal: THREE.DataTexture;
  barkAlbedo: THREE.DataTexture;
  barkNormal: THREE.DataTexture;
  boughAlphaAlbedo: THREE.CanvasTexture;
  broadleafAlphaAlbedo: THREE.CanvasTexture;
  shrubAlphaAlbedo: THREE.CanvasTexture;
}

function fract(x: number): number {
  return x - Math.floor(x);
}

function hash2(x: number, y: number): number {
  return fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453123);
}

function tileNoise(u: number, v: number, period: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const ix0 = ((ix % period) + period) % period;
  const iy0 = ((iy % period) + period) % period;
  const ix1 = (ix0 + 1) % period;
  const iy1 = (iy0 + 1) % period;
  const a = hash2(ix0, iy0);
  const b = hash2(ix1, iy0);
  const c = hash2(ix0, iy1);
  const d = hash2(ix1, iy1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function fbmTile(u: number, v: number, basePeriod = 8, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += tileNoise(u, v, p) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function makeDataTexture(data: Uint8Array, size: number, isSRGB: boolean): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function normalFromHeight(heightArr: Float32Array, size: number, strength: number): THREE.DataTexture {
  const norm = new Uint8Array(size * size * 4);
  const idx = (x: number, y: number) => ((y + size) % size) * size + ((x + size) % size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hL = heightArr[idx(x - 1, y)];
      const hR = heightArr[idx(x + 1, y)];
      const hD = heightArr[idx(x, y - 1)];
      const hU = heightArr[idx(x, y + 1)];
      const dx = (hL - hR) * strength;
      const dy = (hD - hU) * strength;
      const len = Math.hypot(dx, dy, 1.0);
      const o = (y * size + x) * 4;
      norm[o] = Math.round(((dx / len) * 0.5 + 0.5) * 255);
      norm[o + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      norm[o + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      norm[o + 3] = 255;
    }
  }
  return makeDataTexture(norm, size, false);
}

/**
 * Generates seamless tileable PBR textures at startup (zero external texture deps).
 */
export function createProceduralPBRTextures(maxAnisotropy = 4): ProceduralTexturePack {
  const aniso = Math.min(4, maxAnisotropy);
  const S = 256;

  // 1. Snow Pack (Albedo, Normal, Roughness, Height)
  const snowAlb = new Uint8Array(S * S * 4);
  const snowRough = new Uint8Array(S * S * 4);
  const snowHBytes = new Uint8Array(S * S * 4);
  const snowH = new Float32Array(S * S);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const drift = fbmTile(u, v, 4, 4);
      const ripple = fbmTile(u * 2 + drift * 0.15, v * 0.5, 8, 3);
      const sparkle = hash2(x * 1.7, y * 2.3);
      const h = drift * 0.65 + ripple * 0.35;
      const i = y * S + x;
      snowH[i] = h;
      const o = i * 4;
      const hb = Math.round(h * 255);
      snowHBytes[o] = snowHBytes[o + 1] = snowHBytes[o + 2] = hb;
      snowHBytes[o + 3] = 255;

      const shade = 212 + Math.round(h * 34);
      snowAlb[o] = Math.min(255, shade - 7);
      snowAlb[o + 1] = Math.min(255, shade - 1);
      snowAlb[o + 2] = Math.min(255, shade + 8);
      snowAlb[o + 3] = 255;

      const rVal = sparkle > 0.965 ? 52 : Math.round(135 + (1 - h) * 78);
      snowRough[o] = snowRough[o + 1] = snowRough[o + 2] = rVal;
      snowRough[o + 3] = 255;
    }
  }

  // 2. Moss / Pine-Needle Forest Floor (for Misty Forest & Twilight low-snow patches)
  const forestAlb = new Uint8Array(S * S * 4);
  const forestH = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const moss = fbmTile(u, v, 6, 4);
      const needles = fbmTile(u * 3, v * 3, 16, 3);
      const h = moss * 0.6 + needles * 0.4;
      const i = y * S + x;
      forestH[i] = h;
      const o = i * 4;
      forestAlb[o] = Math.round(36 + moss * 34 + needles * 14);
      forestAlb[o + 1] = Math.round(52 + moss * 46 + needles * 16);
      forestAlb[o + 2] = Math.round(34 + moss * 22);
      forestAlb[o + 3] = 255;
    }
  }

  // 3. Granite Alpine Rock
  const rockAlb = new Uint8Array(S * S * 4);
  const rockH = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const strata = fbmTile(u, v * 2.5, 6, 4);
      const crag = Math.abs(fbmTile(u, v, 8, 4) - 0.5) * 2.0;
      const h = strata * 0.55 + (1 - crag) * 0.45;
      const i = y * S + x;
      rockH[i] = h;
      const o = i * 4;
      const c = Math.round(54 + h * 58);
      rockAlb[o] = c - 4;
      rockAlb[o + 1] = c;
      rockAlb[o + 2] = c + 8;
      rockAlb[o + 3] = 255;
    }
  }

  // 4. Wet Asphalt + Twin Tire Wear + Frost/Shoulder Grain
  const R = 512;
  const roadAlb = new Uint8Array(R * R * 4);
  const roadRough = new Uint8Array(R * R * 4);
  const roadBump = new Uint8Array(R * R * 4);
  const roadH = new Float32Array(R * R);

  for (let y = 0; y < R; y++) {
    for (let x = 0; x < R; x++) {
      const u = x / R;
      const v = y / R;
      const grain = fbmTile(u * 4, v * 4, 16, 3);
      const micro = hash2(x, y);
      const edgeDist = Math.min(u, 1 - u);

      const laneOffset = Math.abs(u - 0.5);
      const trackA = Math.exp(-Math.pow((laneOffset - 0.14) / 0.046, 2));
      const trackB = Math.exp(-Math.pow((laneOffset - 0.28) / 0.046, 2));
      const tireWear = Math.min(1, trackA + trackB * 0.72);

      const frostNoise = fbmTile(u * 2, v * 2, 8, 4);
      const edgeWear = 1.0 - THREE.MathUtils.smoothstep(edgeDist + (frostNoise - 0.5) * 0.05, 0.04, 0.18);
      const edgeLine = Math.exp(-Math.pow((edgeDist - 0.105) / 0.008, 2)) * (0.45 + 0.35 * grain);
      const centerDash = Math.exp(-Math.pow((u - 0.5) / 0.006, 2)) * (fract(v * 6) < 0.42 ? 0.55 : 0.0);

      const baseTarmac = 36 + grain * 18 + micro * 8 - tireWear * 10;
      let r = baseTarmac;
      let g = baseTarmac + 2;
      let b = baseTarmac + 6;

      // Painted faded lane/edge markings
      const mark = Math.max(edgeLine * 0.55, centerDash * 0.45);
      r = THREE.MathUtils.lerp(r, 178, mark);
      g = THREE.MathUtils.lerp(g, 184, mark);
      b = THREE.MathUtils.lerp(b, 190, mark);

      // Subtle shoulder dust/frost on extreme outer edge
      r = THREE.MathUtils.lerp(r, 145 + frostNoise * 45, edgeWear * 0.65);
      g = THREE.MathUtils.lerp(g, 152 + frostNoise * 45, edgeWear * 0.65);
      b = THREE.MathUtils.lerp(b, 162 + frostNoise * 48, edgeWear * 0.65);

      const i = y * R + x;
      const h = grain * 0.55 + micro * 0.25 + edgeWear * 0.2;
      roadH[i] = h;
      const o = i * 4;
      roadAlb[o] = Math.round(r);
      roadAlb[o + 1] = Math.round(g);
      roadAlb[o + 2] = Math.round(b);
      roadAlb[o + 3] = 255;

      const rough = THREE.MathUtils.lerp(205, 58, tireWear * 0.85 + edgeWear * 0.15);
      roadRough[o] = roadRough[o + 1] = roadRough[o + 2] = Math.round(rough);
      roadRough[o + 3] = 255;

      const bh = Math.round(h * 255);
      roadBump[o] = roadBump[o + 1] = roadBump[o + 2] = bh;
      roadBump[o + 3] = 255;
    }
  }

  // 5. Galvanized Guardrail Steel
  const G = 128;
  const railAlb = new Uint8Array(G * G * 4);
  const railH = new Float32Array(G * G);
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      const u = x / G;
      const v = y / G;
      const brush = tileNoise(u * 0.5, v * 8, 16);
      const grime = fbmTile(u, v, 6, 3);
      const base = 118 + brush * 26 - grime * 22;
      const i = y * G + x;
      railH[i] = brush * 0.6 + grime * 0.4;
      const o = i * 4;
      railAlb[o] = Math.round(base);
      railAlb[o + 1] = Math.round(base + 3);
      railAlb[o + 2] = Math.round(base + 8);
      railAlb[o + 3] = 255;
    }
  }

  // 6. Pine Bark
  const barkAlb = new Uint8Array(G * G * 4);
  const barkH = new Float32Array(G * G);
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      const u = x / G;
      const v = y / G;
      const furrow = fbmTile(u * 3.5, v * 0.6, 8, 4);
      const ridge = Math.abs(furrow - 0.5) * 2.0;
      const i = y * G + x;
      barkH[i] = 1 - ridge;
      const o = i * 4;
      barkAlb[o] = Math.round(42 + (1 - ridge) * 38);
      barkAlb[o + 1] = Math.round(30 + (1 - ridge) * 26);
      barkAlb[o + 2] = Math.round(23 + (1 - ridge) * 18);
      barkAlb[o + 3] = 255;
    }
  }

  const pack: ProceduralTexturePack = {
    snowAlbedo: makeDataTexture(snowAlb, S, true),
    snowNormal: normalFromHeight(snowH, S, 4.2),
    snowRoughness: makeDataTexture(snowRough, S, false),
    snowHeight: makeDataTexture(snowHBytes, S, false),
    forestAlbedo: makeDataTexture(forestAlb, S, true),
    forestNormal: normalFromHeight(forestH, S, 4.8),
    rockAlbedo: makeDataTexture(rockAlb, S, true),
    rockNormal: normalFromHeight(rockH, S, 7.5),
    roadAlbedo: makeDataTexture(roadAlb, R, true),
    roadNormal: normalFromHeight(roadH, R, 5.2),
    roadRoughness: makeDataTexture(roadRough, R, false),
    roadBump: makeDataTexture(roadBump, R, false),
    railAlbedo: makeDataTexture(railAlb, G, true),
    railNormal: normalFromHeight(railH, G, 3.0),
    barkAlbedo: makeDataTexture(barkAlb, G, true),
    barkNormal: normalFromHeight(barkH, G, 4.5),
    boughAlphaAlbedo: createPineBoughTexture(512),
    broadleafAlphaAlbedo: createBroadleafClusterTexture(512),
    shrubAlphaAlbedo: createShrubTexture(256),
  };

  for (const tex of Object.values(pack)) {
    tex.anisotropy = aniso;
  }
  return pack;
}

function createPineBoughTexture(size: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const drawBranchlet = (x0: number, y0: number, angle: number, len: number, depth: number) => {
    const x1 = x0 + Math.cos(angle) * len;
    const y1 = y0 + Math.sin(angle) * len;

    ctx.strokeStyle = depth === 0 ? '#2b2019' : '#1b2c21';
    ctx.lineWidth = Math.max(2, (3 - depth) * 3.4);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    const steps = Math.floor(len * 0.5);
    for (let i = 0; i <= steps; i++) {
      const t = i / Math.max(1, steps);
      const bx = x0 + (x1 - x0) * t;
      const by = y0 + (y1 - y0) * t;
      const nLen = (1 - t * 0.45) * (20 + rand() * 14) * (depth === 0 ? 1.15 : 0.85);

      for (const side of [-1, 1]) {
        const na = angle + side * (0.65 + rand() * 0.45);
        const nx = bx + Math.cos(na) * nLen;
        const ny = by + Math.sin(na) * nLen;
        const g = Math.floor(38 + rand() * 28);
        ctx.strokeStyle = `rgb(${Math.floor(g * 0.55)}, ${g}, ${Math.floor(g * 0.78)})`;
        ctx.lineWidth = 2.4 + rand() * 1.4;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(nx, ny);
        ctx.stroke();
      }
    }

    if (depth < 2) {
      const subCount = depth === 0 ? 7 : 3;
      for (let i = 1; i <= subCount; i++) {
        const t = 0.14 + (i / (subCount + 1)) * 0.78;
        const sx = x0 + (x1 - x0) * t;
        const sy = y0 + (y1 - y0) * t;
        const sLen = len * (1 - t * 0.48) * 0.56;
        const spread = 0.52 + rand() * 0.2;
        drawBranchlet(sx, sy, angle - spread, sLen, depth + 1);
        drawBranchlet(sx, sy, angle + spread, sLen, depth + 1);
      }
    }
  };

  drawBranchlet(size * 0.5, size * 0.96, -Math.PI * 0.5, size * 0.84, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function createBroadleafClusterTexture(size: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let seed = 4919;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Fine branching woody twigs radiating from center-bottom
  const twigs: { x: number; y: number }[] = [];
  const drawTwig = (x0: number, y0: number, ang: number, len: number, depth: number) => {
    const x1 = x0 + Math.cos(ang) * len;
    const y1 = y0 + Math.sin(ang) * len;
    ctx.strokeStyle = depth === 0 ? '#2f2419' : '#3a2d20';
    ctx.lineWidth = Math.max(1.5, (3 - depth) * 2.2);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    const samples = 5;
    for (let s = 1; s <= samples; s++) {
      const t = s / samples;
      twigs.push({ x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t });
    }
    if (depth < 2) {
      const forks = depth === 0 ? 5 : 3;
      for (let f = 0; f < forks; f++) {
        const ft = 0.28 + (f / Math.max(1, forks - 1)) * 0.68;
        const sx = x0 + (x1 - x0) * ft;
        const sy = y0 + (y1 - y0) * ft;
        const dir = (f % 2 === 0 ? -1 : 1) * (0.45 + rand() * 0.45);
        drawTwig(sx, sy, ang + dir, len * (0.52 + rand() * 0.16), depth + 1);
      }
    }
  };
  drawTwig(size * 0.5, size * 0.9, -Math.PI * 0.5, size * 0.64, 0);

  // Dense organic overlapping oval leaflets (soft dappled daylight highlights + deep greens)
  for (let pass = 0; pass < 2; pass++) {
    const count = pass === 0 ? 340 : 280;
    for (let i = 0; i < count; i++) {
      const anchor = twigs[Math.floor(rand() * twigs.length)] || { x: size * 0.5, y: size * 0.5 };
      const rSpread = (pass === 0 ? 44 : 34) * Math.sqrt(rand());
      const theta = rand() * Math.PI * 2;
      const lx = anchor.x + Math.cos(theta) * rSpread;
      const ly = anchor.y + Math.sin(theta) * rSpread;
      if (lx < 14 || lx > size - 14 || ly < 14 || ly > size - 14) continue;

      const rx = 6.5 + rand() * 7.5;
      const ry = rx * (0.52 + rand() * 0.28);
      const rot = rand() * Math.PI * 2;
      const shade = pass === 0 ? 0.58 + rand() * 0.22 : 0.85 + rand() * 0.42;
      const rCol = Math.min(255, Math.round((48 + rand() * 34) * shade));
      const gCol = Math.min(255, Math.round((84 + rand() * 44) * shade));
      const bCol = Math.min(255, Math.round((28 + rand() * 18) * shade));

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rot);
      ctx.fillStyle = `rgb(${rCol}, ${gCol}, ${bCol})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function createShrubTexture(size: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let seed = 8801;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < 42; i++) {
    const x0 = size * (0.36 + rand() * 0.28);
    const y0 = size * 0.96;
    const ang = -Math.PI * 0.5 + (rand() - 0.5) * 1.15;
    const len = size * (0.38 + rand() * 0.42);
    const x1 = x0 + Math.cos(ang) * len;
    const y1 = y0 + Math.sin(ang) * len;
    const g = Math.floor(42 + rand() * 32);
    ctx.strokeStyle = `rgb(${Math.floor(g * 0.58)}, ${g}, ${Math.floor(g * 0.52)})`;
    ctx.lineWidth = 2.4 + rand() * 1.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(
      x0 + Math.cos(ang) * len * 0.5 + (rand() - 0.5) * 16,
      y0 + Math.sin(ang) * len * 0.5,
      x1,
      y1
    );
    ctx.stroke();

    // Small organic leaf clusters on stems
    for (let l = 0; l < 5; l++) {
      const t = 0.4 + (l / 5) * 0.6;
      const lx = x0 + (x1 - x0) * t + (rand() - 0.5) * 14;
      const ly = y0 + (y1 - y0) * t + (rand() - 0.5) * 12;
      const lg = Math.floor(54 + rand() * 44);
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rand() * Math.PI);
      ctx.fillStyle = `rgb(${Math.floor(lg * 0.58)}, ${lg}, ${Math.floor(lg * 0.42)})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, 5.5 + rand() * 4.5, 3.2 + rand() * 2.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
