import * as THREE from "../vendor/three.module.js";
import { mergeGeometries } from "../vendor/BufferGeometryUtils.js";

// ============================================================================
// GTA 6 Ocean Drive / Leonida Keys Coastal Expressway 3D World Builder
// High-Density PBR Wet Asphalt, Promenade Hotels, Beach Coast & Vice Skyline
// ============================================================================

const ROAD_WIDTH = 10.4; // Matches LANES [-2.35, 0, +2.35] with breakdown shoulders & red-white curbs
const ROAD_LEN = 300.0;
const ROAD_CENTER_Z = -122.0; // Spans z = +28 (behind camera) to z = -272 (deep horizon)
const ROAD_TILE_METERS = 12.5; // 1024x1024 tile covers 10.4m x 12.5m (~1:1 texel aspect)

const POOL_MIN_Z = -232.0;
const POOL_MAX_Z = 20.0;
const POOL_SPAN_Z = POOL_MAX_Z - POOL_MIN_Z; // 252m seamless recycling loop

const GANTRY_SPACING = 90.0;
const GANTRY_COUNT = 3;
const GANTRY_SPAN_Z = GANTRY_SPACING * GANTRY_COUNT; // 270m loop

// Deterministic fast PRNG for reproducible procedural textures & city layouts
function createRng(seed = 66088) {
  let s = seed >>> 0;
  return function rand() {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(ix, iy, seed = 1337) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(0.00001, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

// Seamlessly tileable periodic 2D Value Noise + FBM for wet asphalt puddles
function periodicNoise2D(u, v, periodX, periodY, seed) {
  const x = u * periodX;
  const y = v * yPeriodSafe(periodY);
  const ix0 = Math.floor(x);
  const iy0 = Math.floor(y);
  const fx = x - ix0;
  const fy = y - iy0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const wx0 = ((ix0 % periodX) + periodX) % periodX;
  const wy0 = ((iy0 % periodY) + periodY) % periodY;
  const wx1 = (wx0 + 1) % periodX;
  const wy1 = (wy0 + 1) % periodY;

  const n00 = hash2D(wx0, wy0, seed);
  const n10 = hash2D(wx1, wy0, seed);
  const n01 = hash2D(wx0, wy1, seed);
  const n11 = hash2D(wx1, wy1, seed);

  return lerp(lerp(n00, n10, sx), lerp(n01, n11, sx), sy);
}

function yPeriodSafe(p) {
  return p > 0 ? p : 1;
}

function buildPeriodicFbmGrid(gridSize, basePeriodX, basePeriodY, octaves, seed) {
  const grid = new Float32Array(gridSize * gridSize);
  for (let y = 0; y < gridSize; y++) {
    const v = y / gridSize;
    for (let x = 0; x < gridSize; x++) {
      const u = x / gridSize;
      let sum = 0;
      let amp = 0.54;
      let norm = 0;
      let px = basePeriodX;
      let py = basePeriodY;
      for (let o = 0; o < octaves; o++) {
        sum += periodicNoise2D(u, v, px, py, seed + o * 97) * amp;
        norm += amp;
        amp *= 0.5;
        px *= 2;
        py *= 2;
      }
      grid[y * gridSize + x] = sum / norm;
    }
  }
  return grid;
}

function samplePeriodicGrid(grid, gridSize, u, v) {
  const x = u * gridSize;
  const y = v * gridSize;
  const x0 = Math.floor(x) & (gridSize - 1);
  const y0 = Math.floor(y) & (gridSize - 1);
  const x1 = (x0 + 1) & (gridSize - 1);
  const y1 = (y0 + 1) & (gridSize - 1);
  const fx = x - Math.floor(x);
  const fy = y - Math.floor(y);
  return lerp(
    lerp(grid[y0 * gridSize + x0], grid[y0 * gridSize + x1], fx),
    lerp(grid[y1 * gridSize + x0], grid[y1 * gridSize + x1], fx),
    fy
  );
}

function makeTransformedGeo(geo, x, y, z, rx = 0, ry = 0, rz = 0) {
  const g = geo.clone();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(m);
  return g;
}

// ============================================================================
// 1. Next-Gen 1024x1024 PBR Wet Coastal Expressway Texture Suite
//    Generates pixel-locked Albedo + Roughness + Tangent Normal + 3D Curb Maps
// ============================================================================
function createWetHighwayPBRTextures(repeatsZ) {
  const SIZE = 1024;
  const albedoCanvas = document.createElement("canvas");
  const roughCanvas = document.createElement("canvas");
  const normalCanvas = document.createElement("canvas");
  albedoCanvas.width = roughCanvas.width = normalCanvas.width = SIZE;
  albedoCanvas.height = roughCanvas.height = normalCanvas.height = SIZE;

  const gAlbedo = albedoCanvas.getContext("2d");
  const gRough = roughCanvas.getContext("2d");
  const gNormal = normalCanvas.getContext("2d");

  const imgAlbedo = gAlbedo.createImageData(SIZE, SIZE);
  const imgRough = gRough.createImageData(SIZE, SIZE);
  const imgNormal = gNormal.createImageData(SIZE, SIZE);

  const dA = imgAlbedo.data;
  const dR = imgRough.data;
  const dN = imgNormal.data;
  const heightField = new Float32Array(SIZE * SIZE);

  const GRID = 256;
  const puddleGrid = buildPeriodicFbmGrid(GRID, 4, 4, 4, 401);
  const macroGrid = buildPeriodicFbmGrid(GRID, 6, 8, 3, 919);

  const tireWearX = new Float32Array(SIZE);
  const puddleBiasX = new Float32Array(SIZE);
  const sandDustX = new Float32Array(SIZE);

  const laneCentersPx = [280.6, 512.0, 743.4];
  for (let x = 0; x < SIZE; x++) {
    let wear = 0;
    for (let li = 0; li < 3; li++) {
      const lc = laneCentersPx[li];
      const dLeft = (x - (lc - 43)) / 27;
      const dRight = (x - (lc + 43)) / 27;
      const dMid = (x - lc) / 22;
      wear += Math.exp(-dLeft * dLeft) * 0.85 + Math.exp(-dRight * dRight) * 0.85;
      wear += Math.exp(-dMid * dMid) * 0.25;
    }
    tireWearX[x] = Math.min(1, wear);

    const leftGutter = Math.exp(-Math.pow((x - 102) / 44, 2)) * 0.42;
    const rightGutter = Math.exp(-Math.pow((x - 922) / 44, 2)) * 0.42;
    puddleBiasX[x] = leftGutter + rightGutter + tireWearX[x] * 0.16;

    sandDustX[x] = smoothstep(145, 56, x) * 0.40;
  }

  for (let y = 0; y < SIZE; y++) {
    const v = y / SIZE;
    const curbPos = y % 128;
    const curbIsRed = Math.floor(y / 128) % 2 === 0;
    const curbMortar = curbPos < 4 || curbPos > 124;

    const dashPhase = y % 256;
    const inWhiteDash = dashPhase >= 24 && dashPhase <= 156;

    for (let x = 0; x < SIZE; x++) {
      const idx = y * SIZE + x;
      const p4 = idx * 4;
      const u = x / SIZE;

      const grain1 = hash2D(x, y, 71);
      const grain2 = hash2D(x >> 1, y >> 1, 173);
      const grain = grain1 * 0.62 + grain2 * 0.38;

      const fbmPuddle = samplePeriodicGrid(puddleGrid, GRID, u, v);
      const fbmMacro = samplePeriodicGrid(macroGrid, GRID, u, v);

      // 1. Red & White Coastal Curb Apron (0..56px and 968..1024px)
      if (x < 56 || x >= SIZE - 56) {
        const edgeDist = x < 56 ? x : SIZE - 1 - x;
        const bevelShade = 0.80 + 0.20 * smoothstep(0, 14, edgeDist);
        let r, g, b, rough, h;
        if (curbMortar) {
          r = 42;
          g = 45;
          b = 52;
          rough = 0.88;
          h = 0.18;
        } else if (curbIsRed) {
          const scuff = (fbmMacro - 0.5) * 24 + (grain - 0.5) * 16;
          r = Math.min(255, Math.max(0, (226 + scuff) * bevelShade));
          g = Math.min(255, Math.max(0, (52 + scuff * 0.4) * bevelShade));
          b = Math.min(255, Math.max(0, (62 + scuff * 0.4) * bevelShade));
          rough = 0.45 + (grain - 0.5) * 0.1;
          h = 0.85 + (grain - 0.5) * 0.08;
        } else {
          const scuff = (fbmMacro - 0.5) * 22 + (grain - 0.5) * 16;
          r = Math.min(255, Math.max(0, (238 + scuff) * bevelShade));
          g = Math.min(255, Math.max(0, (241 + scuff) * bevelShade));
          b = Math.min(255, Math.max(0, (246 + scuff) * bevelShade));
          rough = 0.46 + (grain - 0.5) * 0.1;
          h = 0.85 + (grain - 0.5) * 0.08;
        }
        dA[p4] = r;
        dA[p4 + 1] = g;
        dA[p4 + 2] = b;
        dA[p4 + 3] = 255;

        const rv = Math.round(Math.max(0, Math.min(1, rough)) * 255);
        dR[p4] = dR[p4 + 1] = dR[p4 + 2] = rv;
        dR[p4 + 3] = 255;
        heightField[idx] = h;
        continue;
      }

      // 2. Asphalt Base + Weathered Tire Tracks + Sea-Spray Puddles
      const wear = tireWearX[x];
      const puddleScore = fbmPuddle + puddleBiasX[x] - 0.11;
      const deepPuddle = smoothstep(0.54, 0.65, puddleScore);
      const dampHalo = smoothstep(0.42, 0.56, puddleScore);

      const sparkle = grain1 > 0.94 ? 22 : 0;
      let baseVal = 37 + (fbmMacro - 0.5) * 11 + (grain - 0.5) * 19 + sparkle;
      baseVal *= 1.0 - wear * 0.15;
      const wetDarken = 1.0 - dampHalo * 0.22 - deepPuddle * 0.14;

      let r = baseVal * wetDarken;
      let g = (baseVal + 2.2) * wetDarken;
      let b = (baseVal + 6.8 + deepPuddle * 4.0) * wetDarken;

      const dust = sandDustX[x] * (1.0 - deepPuddle * 0.7) * fbmMacro;
      if (dust > 0.01) {
        r = lerp(r, 188, dust * 0.55);
        g = lerp(g, 162, dust * 0.55);
        b = lerp(b, 118, dust * 0.55);
      }

      // Dry asphalt roughness ~0.78, worn tire tracks ~0.55, puddles ~0.115
      let rough = 0.78 - wear * 0.21 + (grain - 0.5) * 0.09;
      rough = lerp(rough, 0.30, dampHalo);
      rough = lerp(rough, 0.115, deepPuddle);

      let h = 0.42 + (grain - 0.5) * 0.34 + (fbmMacro - 0.5) * 0.12;
      h = lerp(h, 0.46, deepPuddle * 0.96);

      // 3. Double Amber-Yellow Edge Lines + Reflective White Dashed Lane Dividers
      const isLeftDoubleYellow = (x >= 142 && x <= 149) || (x >= 155 && x <= 162);
      const isRightDoubleYellow = (x >= 862 && x <= 869) || (x >= 875 && x <= 882);
      const isWhiteDivider = inWhiteDash && ((x >= 392 && x <= 401) || (x >= 623 && x <= 632));

      if (isLeftDoubleYellow || isRightDoubleYellow) {
        const paintWear = smoothstep(0.22, 0.75, fbmMacro * 0.7 + grain2 * 0.5);
        r = lerp(195, 255, paintWear) * (1.0 - deepPuddle * 0.12);
        g = lerp(136, 186, paintWear) * (1.0 - deepPuddle * 0.12);
        b = lerp(18, 22, paintWear);
        rough = lerp(0.38, 0.12, deepPuddle);
        h = lerp(0.64 + grain1 * 0.06, 0.48, deepPuddle);
      } else if (isWhiteDivider) {
        const paintWear = smoothstep(0.18, 0.72, fbmMacro * 0.65 + grain2 * 0.55);
        const pw = lerp(192, 246, paintWear) * (1.0 - deepPuddle * 0.1);
        r = pw;
        g = pw + 2;
        b = Math.min(255, pw + 6);
        rough = lerp(0.36, 0.12, deepPuddle);
        h = lerp(0.66 + grain1 * 0.06, 0.48, deepPuddle);
      }

      dA[p4] = Math.max(0, Math.min(255, r));
      dA[p4 + 1] = Math.max(0, Math.min(255, g));
      dA[p4 + 2] = Math.max(0, Math.min(255, b));
      dA[p4 + 3] = 255;

      const rv = Math.round(Math.max(0.06, Math.min(0.96, rough)) * 255);
      dR[p4] = dR[p4 + 1] = dR[p4 + 2] = rv;
      dR[p4 + 3] = 255;
      heightField[idx] = h;
    }
  }

  const crackSeeds = [218, 464, 704, 812];
  for (let ci = 0; ci < crackSeeds.length; ci++) {
    const cx = crackSeeds[ci];
    for (let y = 0; y < SIZE; y++) {
      const ang = (y / SIZE) * Math.PI * 2;
      const offset = Math.round(
        Math.sin(ang * 2 + ci) * 6 + Math.cos(ang * 5 + ci * 2.3) * 3
      );
      const px = Math.max(60, Math.min(SIZE - 60, cx + offset));
      for (let w = -1; w <= 1; w++) {
        const idx = y * SIZE + (px + w);
        const p4 = idx * 4;
        dA[p4] = Math.round(dA[p4] * 0.68);
        dA[p4 + 1] = Math.round(dA[p4 + 1] * 0.68);
        dA[p4 + 2] = Math.round(dA[p4 + 2] * 0.70);
        dR[p4] = dR[p4 + 1] = dR[p4 + 2] = Math.min(dR[p4], 68);
        heightField[idx] *= 0.88;
      }
    }
  }

  const strength = 2.35;
  for (let y = 0; y < SIZE; y++) {
    const ym = (y - 1 + SIZE) & (SIZE - 1);
    const yp = (y + 1) & (SIZE - 1);
    for (let x = 0; x < SIZE; x++) {
      const xm = (x - 1 + SIZE) & (SIZE - 1);
      const xp = (x + 1) & (SIZE - 1);
      const dx = (heightField[y * SIZE + xp] - heightField[y * SIZE + xm]) * strength;
      const dy = (heightField[yp * SIZE + x] - heightField[ym * SIZE + x]) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const p4 = (y * SIZE + x) * 4;
      dN[p4] = Math.round((nx * 0.5 + 0.5) * 255);
      dN[p4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dN[p4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dN[p4 + 3] = 255;
    }
  }

  gAlbedo.putImageData(imgAlbedo, 0, 0);
  gRough.putImageData(imgRough, 0, 0);
  gNormal.putImageData(imgNormal, 0, 0);

  const curbCanvas = document.createElement("canvas");
  curbCanvas.width = 64;
  curbCanvas.height = 256;
  const gCurb = curbCanvas.getContext("2d");
  for (let i = 0; i < 8; i++) {
    const y0 = i * 32;
    gCurb.fillStyle = i % 2 === 0 ? "#e5383b" : "#f1f5f9";
    gCurb.fillRect(0, y0, 64, 30);
    gCurb.fillStyle = "#333942";
    gCurb.fillRect(0, y0 + 30, 64, 2);
  }

  const configureTex = (canvas, isSrgb) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, repeatsZ);
    tex.anisotropy = 8;
    return tex;
  };

  return {
    albedo: configureTex(albedoCanvas, true),
    roughness: configureTex(roughCanvas, false),
    normal: configureTex(normalCanvas, false),
    curbAlbedo: configureTex(curbCanvas, true),
  };
}

// ============================================================================
// 2. Art-Deco Promenade Pavers, Sloping Golden Beach Sand & Coastal Surf Maps
// ============================================================================
function createPromenadeTextures(repeatsZ) {
  const W = 512;
  const H = 512;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d");

  const splitX = Math.floor(W * 0.34);

  g.fillStyle = "#262b35";
  g.fillRect(0, 0, splitX, H);
  for (let i = 0; i < 1800; i++) {
    const px = Math.random() * splitX;
    const py = Math.random() * H;
    const v = 30 + Math.floor(Math.random() * 22);
    g.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
    g.fillRect(px, py, 2, 2);
  }
  g.fillStyle = "#e2e8f0";
  g.fillRect(10, 0, 5, H);
  for (let y = 0; y < H; y += 256) {
    g.fillRect(10, y + 6, splitX - 18, 6);
  }

  g.fillStyle = "#e8dfd1";
  g.fillRect(splitX, 0, W - splitX, H);
  g.fillStyle = "#2ec4b6";
  g.fillRect(splitX + 12, 0, 14, H);
  g.fillStyle = "#e76f51";
  g.fillRect(W - 26, 0, 14, H);

  const tileSize = 32;
  for (let ty = 0; ty < H; ty += tileSize) {
    for (let tx = splitX + 32; tx < W - 30; tx += tileSize) {
      const ix = Math.floor((tx - splitX) / tileSize);
      const iy = Math.floor(ty / tileSize);
      const checker = (ix + iy) % 2 === 0;
      g.fillStyle = checker ? "#ede3d2" : "#df9a84";
      g.fillRect(tx + 1, ty + 1, tileSize - 2, tileSize - 2);
      g.strokeStyle = "rgba(75, 58, 50, 0.25)";
      g.lineWidth = 1.5;
      g.strokeRect(tx + 1, ty + 1, tileSize - 2, tileSize - 2);
    }
  }
  g.fillStyle = "#cbd5e1";
  g.fillRect(splitX, 0, 10, H);

  const albedo = new THREE.CanvasTexture(c);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.repeat.set(1, repeatsZ);
  albedo.anisotropy = 8;
  return albedo;
}

function createGoldenBeachTextures(repeatsZ) {
  const SIZE = 512;
  const cAlbedo = document.createElement("canvas");
  const cRough = document.createElement("canvas");
  cAlbedo.width = cRough.width = SIZE;
  cAlbedo.height = cRough.height = SIZE;
  const gA = cAlbedo.getContext("2d");
  const gR = cRough.getContext("2d");
  const imgA = gA.createImageData(SIZE, SIZE);
  const imgR = gR.createImageData(SIZE, SIZE);
  const dA = imgA.data;
  const dR = imgR.data;

  const rippleGrid = buildPeriodicFbmGrid(128, 6, 10, 3, 557);

  for (let y = 0; y < SIZE; y++) {
    const v = y / SIZE;
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const p4 = (y * SIZE + x) * 4;
      const grain = hash2D(x, y, 313);
      const rip = samplePeriodicGrid(rippleGrid, 128, u, v);
      const windWave = Math.sin(v * Math.PI * 16 + rip * 4.5) * 0.5 + 0.5;

      // Wet shoreline zone where u < 0.52 (aligns cleanly with shoreline x = -14.0m!)
      const wetness = 1.0 - smoothstep(0.32, 0.58, u + (rip - 0.5) * 0.08);
      const foamLine =
        Math.exp(-Math.pow((u - (0.45 + (rip - 0.5) * 0.05)) / 0.024, 2)) * 0.82;

      let r = 240 + (grain - 0.5) * 20 + (windWave - 0.5) * 10;
      let g = 212 + (grain - 0.5) * 18 + (windWave - 0.5) * 9;
      let b = 158 + (grain - 0.5) * 16 + (windWave - 0.5) * 7;

      r *= 1.0 - wetness * 0.28;
      g *= 1.0 - wetness * 0.30;
      b *= 1.0 - wetness * 0.24;

      r = lerp(r, 248, foamLine);
      g = lerp(g, 253, foamLine);
      b = lerp(b, 255, foamLine);

      dA[p4] = Math.max(0, Math.min(255, r));
      dA[p4 + 1] = Math.max(0, Math.min(255, g));
      dA[p4 + 2] = Math.max(0, Math.min(255, b));
      dA[p4 + 3] = 255;

      const rough = lerp(0.88, 0.14, wetness * (1.0 - foamLine * 0.5));
      const rv = Math.round(rough * 255);
      dR[p4] = dR[p4 + 1] = dR[p4 + 2] = rv;
      dR[p4 + 3] = 255;
    }
  }

  gA.putImageData(imgA, 0, 0);
  gR.putImageData(imgR, 0, 0);

  const albedo = new THREE.CanvasTexture(cAlbedo);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.ClampToEdgeWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.repeat.set(1, repeatsZ);
  albedo.anisotropy = 8;

  const roughness = new THREE.CanvasTexture(cRough);
  roughness.colorSpace = THREE.NoColorSpace;
  roughness.wrapS = THREE.ClampToEdgeWrapping;
  roughness.wrapT = THREE.RepeatWrapping;
  roughness.repeat.set(1, repeatsZ);

  return { albedo, roughness };
}

function createOceanTextures(repeatsZ) {
  const SIZE = 256;
  const cColor = document.createElement("canvas");
  const cNormal = document.createElement("canvas");
  cColor.width = cNormal.width = SIZE;
  cColor.height = cNormal.height = SIZE;

  const gC = cColor.getContext("2d");
  const grad = gC.createLinearGradient(0, 0, SIZE, 0);
  grad.addColorStop(0.0, "#073b66");
  grad.addColorStop(0.62, "#0a7e9e");
  grad.addColorStop(0.90, "#14d2c6");
  grad.addColorStop(0.98, "#9ef9f2");
  grad.addColorStop(1.0, "#ffffff");
  gC.fillStyle = grad;
  gC.fillRect(0, 0, SIZE, SIZE);

  const gN = cNormal.getContext("2d");
  const imgN = gN.createImageData(SIZE, SIZE);
  const dN = imgN.data;
  const waveGrid = buildPeriodicFbmGrid(128, 6, 8, 3, 881);

  for (let y = 0; y < SIZE; y++) {
    const v = y / SIZE;
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const u1 = ((x + 1) & (SIZE - 1)) / SIZE;
      const v1 = ((y + 1) & (SIZE - 1)) / SIZE;
      const h0 =
        samplePeriodicGrid(waveGrid, 128, u, v) * 0.6 +
        Math.sin(u * Math.PI * 12 + v * Math.PI * 6) * 0.2;
      const hx =
        samplePeriodicGrid(waveGrid, 128, u1, v) * 0.6 +
        Math.sin(u1 * Math.PI * 12 + v * Math.PI * 6) * 0.2;
      const hy =
        samplePeriodicGrid(waveGrid, 128, u, v1) * 0.6 +
        Math.sin(u * Math.PI * 12 + v1 * Math.PI * 6) * 0.2;
      const nx = -(hx - h0) * 3.4;
      const ny = -(hy - h0) * 3.4;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      const p4 = (y * SIZE + x) * 4;
      dN[p4] = Math.round(((nx * inv) * 0.5 + 0.5) * 255);
      dN[p4 + 1] = Math.round(((ny * inv) * 0.5 + 0.5) * 255);
      dN[p4 + 2] = Math.round(((nz * inv) * 0.5 + 0.5) * 255);
      dN[p4 + 3] = 255;
    }
  }
  gN.putImageData(imgN, 0, 0);

  const albedo = new THREE.CanvasTexture(cColor);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.ClampToEdgeWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.repeat.set(1, repeatsZ);

  const normal = new THREE.CanvasTexture(cNormal);
  normal.colorSpace = THREE.NoColorSpace;
  normal.wrapS = THREE.RepeatWrapping;
  normal.wrapT = THREE.RepeatWrapping;
  normal.repeat.set(8, repeatsZ * 1.4);

  return { albedo, normal };
}

function createLightPoolTexture() {
  const S = 128;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(S / 2, S / 2, 2, S / 2, S / 2, S / 2);
  grad.addColorStop(0.0, "rgba(255, 218, 130, 0.92)");
  grad.addColorStop(0.38, "rgba(255, 184, 77, 0.45)");
  grad.addColorStop(0.75, "rgba(255, 140, 40, 0.10)");
  grad.addColorStop(1.0, "rgba(255, 120, 20, 0.0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ============================================================================
// 3. Procedural Hotel Facades, Neon Sign Lightboxes & Sleek Skyline Glass Grid
// ============================================================================
function createHotelFacadeTextures(palette) {
  const W = 512;
  const H = 512;
  const cAlbedo = document.createElement("canvas");
  const cEmissive = document.createElement("canvas");
  cAlbedo.width = cEmissive.width = W;
  cAlbedo.height = cEmissive.height = H;
  const gA = cAlbedo.getContext("2d");
  const gE = cEmissive.getContext("2d");

  const rng = createRng(palette.seed);

  gA.fillStyle = palette.wall;
  gA.fillRect(0, 0, W, H);
  gE.fillStyle = "#000000";
  gE.fillRect(0, 0, W, H);

  const cols = 6;
  const floors = 6;
  const cellW = W / cols;
  const cellH = H / floors;

  for (let f = 0; f < floors; f++) {
    const fy = f * cellH;
    gA.fillStyle = palette.trim;
    gA.fillRect(0, fy, W, 10);

    if (f === 0 || f === 3) {
      gA.fillStyle = palette.neon;
      gA.fillRect(0, fy + 3, W, 4);
      gE.fillStyle = palette.neon;
      gE.fillRect(0, fy + 2, W, 5);
    }

    for (let col = 0; col < cols; col++) {
      const cx = col * cellW;
      const wx = cx + 11;
      const wy = fy + 16;
      const ww = cellW - 22;
      const wh = cellH - 24;

      gA.fillStyle = palette.trim;
      gA.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);

      gA.fillStyle = "#1c2d42";
      gA.fillRect(wx, wy, ww, wh);
      gA.fillStyle = "rgba(135, 206, 235, 0.22)";
      gA.fillRect(wx + 2, wy + 2, ww * 0.42, wh - 4);

      const roll = rng();
      if (roll < 0.65) {
        let winColor = "#ffd180";
        if (roll < 0.16) winColor = "#ff9e80";
        else if (roll < 0.28) winColor = "#80f8ff";
        else if (roll < 0.48) winColor = "#ffe599";

        const grad = gE.createLinearGradient(wx, wy, wx, wy + wh);
        grad.addColorStop(0, winColor);
        grad.addColorStop(1, "#ffab40");
        gE.fillStyle = grad;
        gE.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);

        if (rng() < 0.45) {
          gE.fillStyle = "rgba(10, 14, 24, 0.50)";
          gE.fillRect(wx + 1, wy + 1, ww - 2, (wh - 2) * (0.25 + rng() * 0.28));
        }
      }
      gA.fillStyle = palette.trim;
      gA.fillRect(wx + ww * 0.5 - 1.5, wy, 3, wh);
      gE.fillStyle = "#080b12";
      gE.fillRect(wx + ww * 0.5 - 1.5, wy, 3, wh);
    }
  }

  gA.fillStyle = palette.trim;
  gA.fillRect(0, 0, 10, H);
  gA.fillRect(W - 10, 0, 10, H);
  gE.fillStyle = palette.neon2;
  gE.fillRect(3, 0, 4, H);
  gE.fillRect(W - 7, 0, 4, H);

  const map = new THREE.CanvasTexture(cAlbedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;

  const emissiveMap = new THREE.CanvasTexture(cEmissive);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;

  return { map, emissiveMap };
}

function createNeonSignMaterial(title, subtitle, borderHex, textHex, bgHex = "#101322") {
  const W = 256;
  const H = 512;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d");

  g.fillStyle = bgHex;
  g.fillRect(0, 0, W, H);

  g.strokeStyle = borderHex;
  g.lineWidth = 10;
  g.strokeRect(14, 14, W - 28, H - 28);
  g.strokeStyle = "#ffffff";
  g.lineWidth = 3;
  g.strokeRect(14, 14, W - 28, H - 28);

  g.textAlign = "center";
  g.textBaseline = "middle";
  const chars = Array.from(title);
  const topPad = 68;
  const bottomPad = subtitle ? 92 : 56;
  const stepY = (H - topPad - bottomPad) / Math.max(1, chars.length);
  const fontSize = Math.min(62, Math.floor(stepY * 0.86));

  g.font = `900 ${fontSize}px "Arial Black", "PingFang SC", sans-serif`;
  for (let i = 0; i < chars.length; i++) {
    const cy = topPad + stepY * (i + 0.5);
    g.shadowColor = textHex;
    g.shadowBlur = 18;
    g.fillStyle = textHex;
    g.fillText(chars[i], W / 2, cy);
    g.shadowBlur = 0;
    g.fillStyle = "#ffffff";
    g.fillText(chars[i], W / 2, cy);
  }

  if (subtitle) {
    g.fillStyle = borderHex;
    g.fillRect(28, H - 76, W - 56, 44);
    g.font = `800 24px "PingFang SC", sans-serif`;
    g.fillStyle = "#0b0e17";
    g.fillText(subtitle, W / 2, H - 53);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;

  return new THREE.MeshStandardMaterial({
    map: tex,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: tex,
    emissiveIntensity: 0.85,
    roughness: 0.28,
    metalness: 0.15,
  });
}

function createSkylineCurtainWallTextures() {
  const W = 256;
  const H = 512;
  const cA = document.createElement("canvas");
  const cE = document.createElement("canvas");
  cA.width = cE.width = W;
  cA.height = cE.height = H;
  const gA = cA.getContext("2d");
  const gE = cE.getContext("2d");
  const rng = createRng(90210);

  const glassGrad = gA.createLinearGradient(0, 0, W, H);
  glassGrad.addColorStop(0.0, "#3a6289");
  glassGrad.addColorStop(0.45, "#23405e");
  glassGrad.addColorStop(1.0, "#15263b");
  gA.fillStyle = glassGrad;
  gA.fillRect(0, 0, W, H);

  gA.fillStyle = "rgba(180, 225, 255, 0.12)";
  for (let x = 8; x < W; x += 24) {
    gA.fillRect(x, 0, 2, H);
  }
  gA.fillStyle = "rgba(12, 22, 36, 0.32)";
  for (let y = 0; y < H; y += 16) {
    gA.fillRect(0, y, W, 3);
  }

  gE.fillStyle = "#000000";
  gE.fillRect(0, 0, W, H);

  const floors = 32;
  const fh = H / floors;
  for (let f = 1; f < floors - 2; f++) {
    if (f % 9 === 0) continue;
    if (rng() > 0.58) continue;

    const y = Math.floor(f * fh) + 4;
    const bandColor = rng() < 0.72 ? "#ffd28a" : "#6ee7ff";
    gE.fillStyle = bandColor;

    const spans = 1 + Math.floor(rng() * 3);
    for (let s = 0; s < spans; s++) {
      const sx = Math.floor(rng() * (W - 48)) + 8;
      const sw = 14 + Math.floor(rng() * 34);
      gE.fillRect(sx, y, Math.min(sw, W - sx - 8), 4);
    }
  }

  gE.fillStyle = "#00f5ff";
  gE.fillRect(0, 2, W, 5);
  gE.fillStyle = "rgba(255, 64, 160, 0.65)";
  gE.fillRect(4, 0, 3, H * 0.55);

  const map = new THREE.CanvasTexture(cA);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const emissiveMap = new THREE.CanvasTexture(cE);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = 4;
  return { map, emissiveMap };
}

// ============================================================================
// 4. Highway Overhead Gantry Signboards (1024x256 Retroreflective + Neon)
// ============================================================================
function createGantrySignMaterial(spec) {
  const W = 1024;
  const H = 256;
  const cA = document.createElement("canvas");
  const cE = document.createElement("canvas");
  cA.width = cE.width = W;
  cA.height = cE.height = H;
  const gA = cA.getContext("2d");
  const gE = cE.getContext("2d");

  const drawSign = (g, isEmissive) => {
    g.fillStyle = isEmissive ? "#031a12" : spec.bg;
    g.fillRect(0, 0, W, H);

    g.strokeStyle = isEmissive ? spec.accent : "#f8fafc";
    g.lineWidth = 10;
    g.strokeRect(12, 12, W - 24, H - 24);

    const split = 696;
    g.strokeStyle = isEmissive ? spec.accent : "rgba(255,255,255,0.72)";
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(split, 20);
    g.lineTo(split, H - 20);
    g.stroke();

    g.fillStyle = spec.badgeBg;
    g.beginPath();
    g.roundRect(36, 38, 132, 68, 14);
    g.fill();
    g.strokeStyle = "#ffffff";
    g.lineWidth = 4;
    g.stroke();

    g.fillStyle = spec.badgeText;
    g.font = `900 38px "Arial Black", sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(spec.code, 102, 74);

    const mainMaxW = split - 208;
    if (isEmissive) {
      g.shadowColor = spec.accent;
      g.shadowBlur = 14;
    }
    g.fillStyle = "#ffffff";
    g.textAlign = "left";
    g.font = `900 44px "PingFang SC", "Microsoft YaHei", sans-serif`;
    g.fillText(spec.mainTitle, 188, 72, mainMaxW);

    g.fillStyle = spec.subColor;
    g.font = `800 22px "Arial Black", "PingFang SC", sans-serif`;
    g.fillText(spec.mainSub, 190, 124, mainMaxW);

    g.fillStyle = "#ffd166";
    g.textAlign = "center";
    g.font = `900 44px sans-serif`;
    g.fillText("↑        ↑        ↑", 354, 198);

    const rightCenterX = split + (W - split) / 2;
    const rightMaxW = W - split - 48;
    g.fillStyle = spec.exitBadgeBg;
    g.beginPath();
    g.roundRect(split + 26, 36, W - split - 54, 44, 10);
    g.fill();
    g.fillStyle = "#0f172a";
    g.font = `900 22px "Arial Black", "PingFang SC", sans-serif`;
    g.fillText(spec.exitTag, rightCenterX, 59, rightMaxW - 12);

    g.fillStyle = "#ffffff";
    g.font = `900 34px "PingFang SC", "Microsoft YaHei", sans-serif`;
    g.fillText(spec.exitTitle, rightCenterX, 124, rightMaxW);

    g.fillStyle = spec.accent;
    g.font = `800 25px "Arial Black", sans-serif`;
    g.fillText(spec.exitDist, rightCenterX, 190, rightMaxW);
    g.shadowBlur = 0;
  };

  drawSign(gA, false);
  drawSign(gE, true);

  const map = new THREE.CanvasTexture(cA);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const emissiveMap = new THREE.CanvasTexture(cE);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;

  return new THREE.MeshStandardMaterial({
    map,
    emissive: new THREE.Color(0xffffff),
    emissiveMap,
    emissiveIntensity: 0.40,
    roughness: 0.34,
    metalness: 0.18,
  });
}

// ============================================================================
// Main Export: createHighwayWorld(scene, spawnModelFn, envManifest)
// ============================================================================
export function createHighwayWorld(scene, spawnModelFn, envManifest = {}) {
  const rng = createRng(202666);
  const worldGroup = new THREE.Group();
  worldGroup.name = "HighwayWorldGroup";
  scene.add(worldGroup);

  // --------------------------------------------------------------------------
  // Dynamic Env Manifest Discovery & Bulletproof Model Fallback Wrapper
  // Supports curated ENV_MODELS (hotel_artdeco_resort, palm_royal_coconut,
  // streetlight_curved_single, car_miami_taxi, car_police_cruiser, beach_parasol_set...)
  // AND automatically falls back to base GLBs if any optional model is absent!
  // --------------------------------------------------------------------------
  const manifestKeys = Array.isArray(envManifest)
    ? envManifest
    : envManifest instanceof Set
    ? Array.from(envManifest)
    : envManifest && typeof envManifest === "object"
    ? Object.keys(envManifest)
    : [];

  function discoverKeys(preferredEnvKeys, regex, fallbacks) {
    const matched = manifestKeys.filter(
      (k) =>
        regex.test(k) &&
        !/xiaohei|dog_|cat|pothole|cola|burger|wing|turkey|cone|barrier/i.test(k)
    );
    return [...new Set([...preferredEnvKeys, ...matched, ...fallbacks])];
  }

  const MODEL_POOLS = {
    palms: discoverKeys(
      ["palm_royal_coconut", "palm_beach_curved"],
      /palm|coconut|tropical/i,
      ["palm_tree"]
    ),
    trees: discoverKeys(
      ["tree_emerald_canopy", "palm_royal_coconut"],
      /tree|foliage|canopy/i,
      ["palm_tree", "green_tree", "autumn_tree"]
    ),
    hotels: discoverKeys(
      [
        "hotel_artdeco_resort",
        "hotel_mint_balcony",
        "hotel_skyline_tower",
        "villa_sunset_beach",
      ],
      /hotel|apart|tower|villa|resort/i,
      ["shop_building"]
    ),
    shops: ["shop_building"],
    curvedLampSingle: discoverKeys(
      ["streetlight_curved_single"],
      /streetlight_curved_single|light_curved/i,
      []
    ),
    pedestrianLamp: ["streetlight"],
    taxiCars: discoverKeys(["car_miami_taxi"], /taxi/i, ["car_sports"]),
    policeCars: discoverKeys(["car_police_cruiser"], /police/i, ["car_sports"]),
    streetCars: discoverKeys(
      ["car_hatchback_sports", "car_suv_luxury"],
      /hatchback|suv|sedan|sports/i,
      ["car_sports"]
    ),
    parasols: discoverKeys(["beach_parasol_set"], /parasol|umbrella/i, []),
    rocks: discoverKeys([], /rock|boulder|cliff|reef|stone/i, ["rock"]),
    signs: discoverKeys([], /road_sign/i, ["road_sign"]),
  };

  const brokenKeys = new Set();

  function trySpawnExact(key, targetSize, mode = "height", castShadow = false) {
    if (!key || brokenKeys.has(key) || typeof spawnModelFn !== "function") return null;
    try {
      const obj = spawnModelFn(key, targetSize, mode, castShadow);
      if (obj) {
        obj.userData.modelKey = key;
        return obj;
      }
    } catch (_err) {
      brokenKeys.add(key);
    }
    return null;
  }

  function safeSpawnModel(candidates, targetSize, mode = "height", castShadow = false) {
    const list = Array.isArray(candidates) ? candidates : [candidates];
    for (const key of list) {
      const obj = trySpawnExact(key, targetSize, mode, castShadow);
      if (obj) return obj;
    }
    // 100% crash-proof procedural fallback if GLB is unavailable
    const fallback = new THREE.Group();
    const firstKey = String(list[0] || "");
    if (firstKey.includes("palm") || firstKey.includes("tree")) {
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.22, targetSize * 0.78, 7),
        new THREE.MeshStandardMaterial({ color: 0x7c5c43, roughness: 0.85 })
      );
      trunk.position.y = targetSize * 0.39;
      const crown = new THREE.Mesh(
        new THREE.ConeGeometry(targetSize * 0.34, targetSize * 0.36, 7),
        new THREE.MeshStandardMaterial({ color: 0x2a9d5c, roughness: 0.7 })
      );
      crown.position.y = targetSize * 0.82;
      fallback.add(trunk, crown);
    } else if (firstKey.includes("car")) {
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(targetSize * 0.46, targetSize * 0.26, targetSize),
        new THREE.MeshStandardMaterial({ color: 0xff3e8a, roughness: 0.25, metalness: 0.5 })
      );
      body.position.y = targetSize * 0.18;
      fallback.add(body);
    } else {
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(targetSize * 0.7, targetSize, targetSize * 0.7),
        new THREE.MeshStandardMaterial({ color: 0xd8c3a5, roughness: 0.75 })
      );
      box.position.y = targetSize * 0.5;
      fallback.add(box);
    }
    return fallback;
  }

  // --------------------------------------------------------------------------
  // Section 1: Next-Gen PBR Wet Asphalt Highway + 3D Guardrails + Cat's-Eyes
  // --------------------------------------------------------------------------
  const roadGroup = new THREE.Group();
  worldGroup.add(roadGroup);

  const roadRepeatsZ = ROAD_LEN / ROAD_TILE_METERS;
  const roadTextures = createWetHighwayPBRTextures(roadRepeatsZ);

  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTextures.albedo,
    roughnessMap: roadTextures.roughness,
    normalMap: roadTextures.normal,
    normalScale: new THREE.Vector2(0.52, 0.52),
    roughness: 1.0,
    metalness: 0.08,
    envMapIntensity: 1.55,
  });

  const roadMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(ROAD_WIDTH, ROAD_LEN, 1, 1),
    roadMat
  );
  roadMesh.rotation.x = -Math.PI / 2;
  roadMesh.position.set(0, 0, ROAD_CENTER_Z);
  roadMesh.receiveShadow = true;
  roadMesh.frustumCulled = false;
  roadGroup.add(roadMesh);

  // Raised 3D Red-and-White Alternating Coastal Curbs on both sides (x = ±4.98)
  const curbGeo = new THREE.BoxGeometry(0.42, 0.17, ROAD_LEN);
  const curbRedWhiteMat = new THREE.MeshStandardMaterial({
    map: roadTextures.curbAlbedo,
    roughness: 0.48,
    metalness: 0.05,
  });
  const concretePedestalMat = new THREE.MeshStandardMaterial({
    color: 0xdbe2ec,
    roughness: 0.58,
    metalness: 0.05,
  });
  for (const side of [-1, 1]) {
    const curb = new THREE.Mesh(curbGeo, curbRedWhiteMat);
    curb.position.set(side * 4.98, 0.085, ROAD_CENTER_Z);
    curb.receiveShadow = true;
    curb.frustumCulled = false;
    roadGroup.add(curb);
  }

  // Left Side (x = -5.24): Sleek Coastal Metallic Double W-Beam Guardrail
  const wBeamMat = new THREE.MeshStandardMaterial({
    color: 0xc9d4e2,
    roughness: 0.28,
    metalness: 0.78,
    envMapIntensity: 1.4,
  });
  const mergedGuardrailGeo = mergeGeometries([
    makeTransformedGeo(new THREE.BoxGeometry(0.11, 0.10, ROAD_LEN), -5.24, 0.43, ROAD_CENTER_Z),
    makeTransformedGeo(new THREE.BoxGeometry(0.11, 0.10, ROAD_LEN), -5.24, 0.57, ROAD_CENTER_Z),
  ]);
  const guardrailRailMesh = new THREE.Mesh(mergedGuardrailGeo, wBeamMat);
  guardrailRailMesh.receiveShadow = true;
  guardrailRailMesh.frustumCulled = false;
  roadGroup.add(guardrailRailMesh);

  const POST_SPACING = 3.75;
  const POST_ROWS = 70;

  const leftPostsInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.12, 0.66, 0.14),
    wBeamMat,
    POST_ROWS
  );
  leftPostsInst.frustumCulled = false;
  roadGroup.add(leftPostsInst);

  const bollardMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.3,
    metalness: 0.82,
  });
  const rightBollardsInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.085, 0.10, 0.72, 10),
    bollardMat,
    POST_ROWS
  );
  rightBollardsInst.frustumCulled = false;
  roadGroup.add(rightBollardsInst);

  const collarMat = new THREE.MeshStandardMaterial({
    color: 0x00f0ff,
    emissive: 0x00d9ff,
    emissiveIntensity: 1.6,
    roughness: 0.2,
  });
  const rightCollarsInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.092, 0.092, 0.08, 10),
    collarMat,
    POST_ROWS
  );
  rightCollarsInst.frustumCulled = false;
  roadGroup.add(rightCollarsInst);

  const JERSEY_COUNT = 22;
  const jerseyMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.65,
    metalness: 0.08,
  });
  const jerseyInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.36, 0.56, 3.1),
    jerseyMat,
    JERSEY_COUNT
  );
  jerseyInst.frustumCulled = false;
  roadGroup.add(jerseyInst);

  // Glowing Cat's-Eye Road Studs (发光猫眼道钉) — High-Performance InstancedMesh
  const STUD_SPACING = 3.125;
  const STUD_ROWS = 84;
  const studGeo = new THREE.BoxGeometry(0.14, 0.036, 0.11);

  const amberStudMat = new THREE.MeshStandardMaterial({
    color: 0xffca3a,
    emissive: 0xffa800,
    emissiveIntensity: 1.5,
    roughness: 0.2,
  });
  const cyanStudMat = new THREE.MeshStandardMaterial({
    color: 0x48cae4,
    emissive: 0x00f0ff,
    emissiveIntensity: 1.6,
    roughness: 0.2,
  });

  const amberStudsInst = new THREE.InstancedMesh(studGeo, amberStudMat, STUD_ROWS * 4);
  amberStudsInst.frustumCulled = false;
  roadGroup.add(amberStudsInst);

  const cyanStudsInst = new THREE.InstancedMesh(studGeo, cyanStudMat, STUD_ROWS * 2);
  cyanStudsInst.frustumCulled = false;
  roadGroup.add(cyanStudsInst);

  // --------------------------------------------------------------------------
  // Section 2: Right Side (+X) — Ocean Drive Promenade, Palms, Streetlights,
  //            Parked Cars & 3D Art-Deco Resort Hotels with Glowing Windows
  // --------------------------------------------------------------------------
  const urbanGroup = new THREE.Group();
  worldGroup.add(urbanGroup);

  const PROM_WIDTH = 9.3;
  const PROM_TILE_M = 10.0;
  const promAlbedo = createPromenadeTextures(ROAD_LEN / PROM_TILE_M);
  const promMat = new THREE.MeshStandardMaterial({
    map: promAlbedo,
    roughness: 0.68,
    metalness: 0.05,
  });
  const promenadeMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(PROM_WIDTH, ROAD_LEN),
    promMat
  );
  promenadeMesh.rotation.x = -Math.PI / 2;
  promenadeMesh.position.set(5.18 + PROM_WIDTH * 0.5, 0.13, ROAD_CENTER_Z);
  promenadeMesh.receiveShadow = true;
  promenadeMesh.frustumCulled = false;
  urbanGroup.add(promenadeMesh);

  const urbanGroundMat = new THREE.MeshStandardMaterial({
    color: 0x2a303d,
    roughness: 0.9,
  });
  const urbanGroundMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(102, ROAD_LEN),
    urbanGroundMat
  );
  urbanGroundMesh.rotation.x = -Math.PI / 2;
  urbanGroundMesh.position.set(65.0, 0.12, ROAD_CENTER_Z);
  urbanGroundMesh.receiveShadow = true;
  urbanGroundMesh.frustumCulled = false;
  urbanGroup.add(urbanGroundMesh);

  // Modern Curved-Arm Highway Streetlights (uses streetlight_curved_single GLB if loaded, or merged steel fallback)
  const lampPoleMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.32,
    metalness: 0.78,
  });
  const lampHeadBulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff3d1,
    emissive: 0xffbe55,
    emissiveIntensity: 0.5,
    roughness: 0.18,
  });
  const lightPoolTex = createLightPoolTexture();
  const lightPoolMat = new THREE.MeshBasicMaterial({
    map: lightPoolTex,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  function createMergedLampSteelGeo(reachDir) {
    return mergeGeometries([
      makeTransformedGeo(new THREE.CylinderGeometry(0.18, 0.22, 0.45, 8), 0, 0.225, 0),
      makeTransformedGeo(new THREE.CylinderGeometry(0.065, 0.115, 5.4, 8), 0, 2.7, 0),
      makeTransformedGeo(
        new THREE.CylinderGeometry(0.048, 0.062, 1.25, 7),
        reachDir * 0.42,
        5.65,
        0,
        0,
        0,
        -reachDir * 0.68
      ),
      makeTransformedGeo(
        new THREE.CylinderGeometry(0.038, 0.048, 1.15, 7),
        reachDir * 1.28,
        6.02,
        0,
        0,
        0,
        -reachDir * 1.32
      ),
      makeTransformedGeo(new THREE.BoxGeometry(0.62, 0.11, 0.26), reachDir * 1.88, 6.12, 0),
    ]);
  }

  const rightLampSteelGeo = createMergedLampSteelGeo(-1);
  const leftLampSteelGeo = createMergedLampSteelGeo(1);
  const lampLensGeo = new THREE.PlaneGeometry(0.52, 0.20);
  lampLensGeo.rotateX(Math.PI / 2);
  const lampGroundPoolGeo = new THREE.PlaneGeometry(6.8, 7.6);
  lampGroundPoolGeo.rotateX(-Math.PI / 2);
  const lampHaloGeo = new THREE.PlaneGeometry(1.45, 1.45);

  function buildModernCurvedStreetlight(sideSign) {
    const g = new THREE.Group();
    const reachDir = -sideSign;

    // Prefer curated env model streetlight_curved_single if loaded!
    // Per env_manifest.js: single arm extends along -Z natively -> +PI/2 on right curb (+1) overhangs -X road!
    const envCurved = trySpawnExact("streetlight_curved_single", 6.2, "height", false);
    if (envCurved) {
      envCurved.rotation.y = sideSign > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      g.add(envCurved);
    } else {
      const steel = new THREE.Mesh(
        sideSign > 0 ? rightLampSteelGeo : leftLampSteelGeo,
        lampPoleMat
      );
      g.add(steel);
    }

    const tipX = envCurved ? reachDir * 1.65 : reachDir * 1.88;
    const tipY = envCurved ? 5.95 : 6.055;

    const lens = new THREE.Mesh(lampLensGeo, lampHeadBulbMat);
    lens.position.set(tipX, tipY, 0);
    g.add(lens);

    const halo = new THREE.Mesh(lampHaloGeo, lightPoolMat);
    halo.position.set(tipX, tipY - 0.10, 0);
    g.add(halo);

    const groundPool = new THREE.Mesh(lampGroundPoolGeo, lightPoolMat);
    groundPool.position.set(tipX, 0.022, 0);
    g.add(groundPool);

    return g;
  }

  const streetlightSlots = [];
  const pedBulbGeo = new THREE.SphereGeometry(0.16, 10, 8);
  for (let i = 0; i < 14; i++) {
    const z = POOL_MAX_Z - i * 18.0;
    const rightLamp = buildModernCurvedStreetlight(1);
    rightLamp.position.set(5.36, 0, z);
    urbanGroup.add(rightLamp);
    streetlightSlots.push({ group: rightLamp, z });

    if (i % 2 === 0) {
      const pedLamp = safeSpawnModel(MODEL_POOLS.pedestrianLamp, 3.85, "height", false);
      pedLamp.position.set(8.62, 0.13, z + 9.0);
      const bulb = new THREE.Mesh(pedBulbGeo, lampHeadBulbMat);
      bulb.position.y = 3.55;
      pedLamp.add(bulb);
      urbanGroup.add(pedLamp);
      streetlightSlots.push({ group: pedLamp, z: z + 9.0 });

      const leftLamp = buildModernCurvedStreetlight(-1);
      leftLamp.position.set(-5.38, 0, z + 6.0);
      urbanGroup.add(leftLamp);
      streetlightSlots.push({ group: leftLamp, z: z + 6.0 });
    }
  }

  // Continuous Coconut Palm Boulevard along Ocean Drive (28 slots spaced every 9m)
  const palmRingMat = new THREE.MeshStandardMaterial({
    color: 0xff4da6,
    emissive: 0xff2a85,
    emissiveIntensity: 0.5,
    roughness: 0.3,
  });
  const palmRingGeo = new THREE.TorusGeometry(0.42, 0.045, 6, 16);
  palmRingGeo.rotateX(Math.PI / 2);

  const ENV_PALM_PREF = ["palm_royal_coconut", "palm_beach_curved"];
  const ENV_TREE_PREF = ["tree_emerald_canopy", "palm_royal_coconut"];

  const boulevardPalmSlots = [];
  for (let i = 0; i < 28; i++) {
    const z = POOL_MAX_Z - i * 9.0;
    const holder = new THREE.Group();

    const prefPalm = ENV_PALM_PREF[i % ENV_PALM_PREF.length];
    const h1 = 6.8 + rng() * 2.4;
    const palm1 = safeSpawnModel([prefPalm, ...MODEL_POOLS.palms], h1, "height", i % 2 === 0);
    palm1.rotation.y = rng() * Math.PI * 2;
    palm1.rotation.z = 0.05 + rng() * 0.09;
    holder.add(palm1);

    const ring = new THREE.Mesh(palmRingGeo, palmRingMat);
    ring.position.y = 0.17;
    holder.add(ring);

    const prefInner = i % 3 === 0 ? ENV_TREE_PREF[i % ENV_TREE_PREF.length] : ENV_PALM_PREF[(i + 1) % ENV_PALM_PREF.length];
    const h2 = prefInner.includes("palm") ? 6.4 + rng() * 2.2 : 5.2 + rng() * 1.4;
    const palm2 = safeSpawnModel([prefInner, ...MODEL_POOLS.trees, ...MODEL_POOLS.palms], h2, "height", false);
    palm2.position.set(6.85, 0.02, (rng() - 0.5) * 3.2);
    palm2.rotation.y = rng() * Math.PI * 2;
    holder.add(palm2);

    holder.position.set(5.68, 0.12, z);
    urbanGroup.add(holder);
    boulevardPalmSlots.push({
      group: holder,
      swayTarget: palm1,
      z,
      baseLean: palm1.rotation.z,
      phase: rng() * Math.PI * 2,
    });
  }

  // Parked Street-Side Cars along Ocean Drive (Native Miami Taxi, Police Cruiser, Luxury SUV, Hatchback & Neon Coupes)
  const CAR_ROSTER = [
    { kind: "neon_sports", color: 0xff2e93 }, // Vice Neon Pink Coupe
    { kind: "env_hatch", key: "car_hatchback_sports", fallbackColor: 0x06d6a0 },
    { kind: "taxi", key: "car_miami_taxi", fallbackColor: 0xffbe0b },
    { kind: "police", key: "car_police_cruiser", fallbackColor: 0xf1f5f9 },
    { kind: "env_suv", key: "car_suv_luxury", fallbackColor: 0xffb703 },
    { kind: "neon_sports", color: 0x00e5ff }, // Miami Electric Cyan Coupe
  ];

  const neonCarPaintMats = new Map();
  function getCarPaintMat(hex) {
    if (!neonCarPaintMats.has(hex)) {
      neonCarPaintMats.set(
        hex,
        new THREE.MeshStandardMaterial({
          color: hex,
          roughness: 0.22,
          metalness: 0.62,
          envMapIntensity: 1.5,
        })
      );
    }
    return neonCarPaintMats.get(hex);
  }

  const darkTireMat = new THREE.MeshStandardMaterial({
    color: 0x181b22,
    roughness: 0.78,
    metalness: 0.1,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff8dc,
    emissive: 0xffe49e,
    emissiveIntensity: 0.4,
    roughness: 0.15,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xff2a2a,
    emissive: 0xff1122,
    emissiveIntensity: 0.5,
    roughness: 0.2,
  });
  const taxiSignMat = new THREE.MeshStandardMaterial({
    color: 0xffe066,
    emissive: 0xffb703,
    emissiveIntensity: 1.4,
    roughness: 0.2,
  });
  const policeRedMat = new THREE.MeshStandardMaterial({
    color: 0xff1e42,
    emissive: 0xff0033,
    emissiveIntensity: 1.8,
  });
  const policeBlueMat = new THREE.MeshStandardMaterial({
    color: 0x00b4ff,
    emissive: 0x0077ff,
    emissiveIntensity: 1.8,
  });
  const policeDoorMat = new THREE.MeshStandardMaterial({
    color: 0x16243b,
    roughness: 0.35,
  });

  function tintCarBodySafely(carRoot, paintMaterial) {
    const tmpHsl = { h: 0, s: 0, l: 0 };
    carRoot.traverse((node) => {
      if (!node.isMesh || !node.material) return;
      const nName = (node.name || "").toLowerCase();
      if (nName.includes("wheel") || nName.includes("tire")) {
        node.material = darkTireMat;
        return;
      }
      const replaceMat = (m) => {
        if (!m || !m.color) return m;
        const mName = (m.name || "").toLowerCase();
        if (mName.includes("tire") || mName.includes("wheel") || mName.includes("rubber")) {
          return darkTireMat;
        }
        m.color.getHSL(tmpHsl);
        if (tmpHsl.s > 0.22 || tmpHsl.l > 0.36) {
          return paintMaterial;
        }
        return m;
      };
      if (Array.isArray(node.material)) {
        node.material = node.material.map(replaceMat);
      } else {
        node.material = replaceMat(node.material);
      }
    });
  }

  const parkedCarSlots = [];
  const CAR_SLOT_COUNT = 14;
  const mergedHeadlightGeo = mergeGeometries([
    makeTransformedGeo(new THREE.BoxGeometry(0.24, 0.12, 0.08), -0.54, 0.52, 0),
    makeTransformedGeo(new THREE.BoxGeometry(0.24, 0.12, 0.08), 0.54, 0.52, 0),
  ]);
  const mergedTaillightGeo = mergeGeometries([
    makeTransformedGeo(new THREE.BoxGeometry(0.28, 0.11, 0.08), -0.54, 0.56, 0),
    makeTransformedGeo(new THREE.BoxGeometry(0.28, 0.11, 0.08), 0.54, 0.56, 0),
  ]);

  for (let i = 0; i < CAR_SLOT_COUNT; i++) {
    const z = POOL_MAX_Z - 6.0 - i * (POOL_SPAN_Z / CAR_SLOT_COUNT);
    const spec = CAR_ROSTER[i % CAR_ROSTER.length];
    const carHolder = new THREE.Group();

    let carModel = spec.key ? trySpawnExact(spec.key, 3.65, "length", false) : null;
    const usedEnvModel = Boolean(carModel);
    if (!carModel) {
      carModel = safeSpawnModel(["car_sports"], 3.65, "length", false);
      tintCarBodySafely(
        carModel,
        getCarPaintMat(spec.color || spec.fallbackColor || 0xff2e93)
      );
    }

    const facingForward = i % 4 !== 2;
    carModel.rotation.y = facingForward ? Math.PI : 0;
    carHolder.add(carModel);

    const frontZ = facingForward ? -1.76 : 1.76;
    const hl = new THREE.Mesh(mergedHeadlightGeo, headlightMat);
    hl.position.z = frontZ;
    const tl = new THREE.Mesh(mergedTaillightGeo, taillightMat);
    tl.position.z = -frontZ;
    carHolder.add(hl, tl);

    if (spec.kind === "taxi" && !usedEnvModel) {
      const roofSign = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.18, 0.22), taxiSignMat);
      roofSign.position.set(0, 1.32, 0.05);
      carHolder.add(roofSign);
    } else if (spec.kind === "police") {
      // Add emissive flashing red/blue police lightbar pods (works great atop both env police cruiser & fallback!)
      const barY = usedEnvModel ? 1.56 : 1.32;
      const barL = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.11, 0.18), policeRedMat);
      barL.position.set(-0.22, barY, 0.05);
      const barR = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.11, 0.18), policeBlueMat);
      barR.position.set(0.22, barY, 0.05);
      carHolder.add(barL, barR);
      if (!usedEnvModel) {
        const doorStripe = new THREE.Mesh(
          new THREE.BoxGeometry(1.66, 0.42, 1.25),
          policeDoorMat
        );
        doorStripe.position.set(0, 0.55, 0);
        carHolder.add(doorStripe);
      }
    }

    carHolder.position.set(6.82, 0.13, z);
    urbanGroup.add(carHolder);
    parkedCarSlots.push({ group: carHolder, z });
  }

  // 3D Ocean Drive Resort Hotels & Commercial Buildings (16 Pooled Architectural Complexes)
  // Integrates real curated 3D GLBs (hotel_artdeco_resort, hotel_mint_balcony, hotel_skyline_tower,
  // villa_sunset_beach, shop_building, beach_parasol_set) with glowing night hotel wings & 3D neon signs!
  const HOTEL_THEMES = [
    {
      seed: 101,
      envKey: "hotel_artdeco_resort",
      envHeight: 13.8,
      wall: "#f7c6c2",
      trim: "#fff8f0",
      neon: "#ff2e93",
      neon2: "#00f0ff",
      signTitle: "FLAMINGO",
      signSub: "RESORT",
    },
    {
      seed: 202,
      envKey: "hotel_mint_balcony",
      envHeight: 11.8,
      wall: "#bcece0",
      trim: "#f8fafc",
      neon: "#00f5d4",
      neon2: "#ffd166",
      signTitle: "OCEAN",
      signSub: "HOTEL",
    },
    {
      seed: 303,
      envKey: "hotel_skyline_tower",
      envHeight: 21.5,
      wall: "#fae5c3",
      trim: "#3ec1d3",
      neon: "#ff9f1c",
      neon2: "#ff2e93",
      signTitle: "LEONIDA",
      signSub: "SUITES",
    },
    {
      seed: 404,
      envKey: "villa_sunset_beach",
      envHeight: 8.2,
      wall: "#d4c1ec",
      trim: "#ffffff",
      neon: "#c77dff",
      neon2: "#00bbf9",
      signTitle: "TROPIC",
      signSub: "CLUB",
    },
    {
      seed: 505,
      envKey: "hotel_artdeco_resort",
      envHeight: 14.4,
      wall: "#ffd6a5",
      trim: "#fff3e6",
      neon: "#ff5d8f",
      neon2: "#fee440",
      signTitle: "PALMS",
      signSub: "BEACH",
    },
    {
      seed: 606,
      envKey: "hotel_mint_balcony",
      envHeight: 12.6,
      wall: "#e2ece9",
      trim: "#38bdf8",
      neon: "#00e5ff",
      neon2: "#ff4d6d",
      signTitle: "VICEBAY",
      signSub: "TOWER",
    },
  ];

  const hotelFacadeMaterials = HOTEL_THEMES.map((theme) => {
    const { map, emissiveMap } = createHotelFacadeTextures(theme);
    return new THREE.MeshStandardMaterial({
      map,
      emissive: new THREE.Color(0xffffff),
      emissiveMap,
      emissiveIntensity: 0.16,
      roughness: 0.68,
      metalness: 0.08,
    });
  });

  const hotelNeonSignMaterials = HOTEL_THEMES.map((theme) =>
    createNeonSignMaterial(theme.signTitle, theme.signSub, theme.neon2, theme.neon)
  );

  const balconyMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    roughness: 0.45,
    metalness: 0.12,
  });
  const glassRailMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.45,
    roughness: 0.15,
    metalness: 0.3,
    transparent: true,
    opacity: 0.72,
  });
  const awningColors = [0xff4d6d, 0x06d6a0, 0xffbe0b, 0x00bbf9];
  const awningMats = awningColors.map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 })
  );

  function buildArtDecoHotelComplex(slotIndex) {
    const themeIdx = slotIndex % HOTEL_THEMES.length;
    const theme = HOTEL_THEMES[themeIdx];
    const facadeMat = hotelFacadeMaterials[themeIdx];
    const signMat = hotelNeonSignMaterials[themeIdx];
    const awningMat = awningMats[slotIndex % awningMats.length];

    const complex = new THREE.Group();
    const widthZ = 12.2 + (slotIndex % 3) * 1.1;
    const depthX = 9.2 + (slotIndex % 2) * 2.0;
    const mainH = 12.5 + ((slotIndex * 37) % 12);
    const crownH = 2.6 + (slotIndex % 3) * 0.9;

    // Try spawning curated 3D Hotel / Villa GLB at street frontage (rotated -PI/2 so +Z facade faces highway -X!)
    const envHotel = trySpawnExact(theme.envKey, theme.envHeight, "height", false);
    if (envHotel) {
      envHotel.position.set(2.4, 0, -1.2);
      envHotel.rotation.y = -Math.PI * 0.5;
      complex.add(envHotel);
    }

    // Illuminated Art-Deco Resort Tower Wing (creates continuous glowing hotel windows & skyline massing!)
    const wingOffsetX = envHotel ? depthX * 0.5 + 4.8 : depthX * 0.5 + 1.4;
    const towerAndCrownGeo = mergeGeometries([
      makeTransformedGeo(
        new THREE.BoxGeometry(depthX, mainH, widthZ),
        wingOffsetX,
        mainH * 0.5,
        0
      ),
      makeTransformedGeo(
        new THREE.BoxGeometry(depthX * 0.64, crownH, widthZ * 0.62),
        wingOffsetX - 0.5,
        mainH + crownH * 0.5,
        0
      ),
    ]);
    const towerMesh = new THREE.Mesh(towerAndCrownGeo, facadeMat);
    towerMesh.receiveShadow = true;
    complex.add(towerMesh);

    // Projecting angled 3D Neon Sign Lightbox + Vertical Neon Spire right at promenade edge!
    const signGeo = mergeGeometries([
      makeTransformedGeo(
        new THREE.BoxGeometry(0.42, Math.min(mainH, 12.0) * 0.78, 0.52),
        envHotel ? 0.65 : 1.25,
        Math.min(mainH, 12.0) * 0.55,
        -widthZ * 0.28
      ),
      makeTransformedGeo(
        new THREE.BoxGeometry(0.32, 4.8, 1.85),
        0.05,
        7.0,
        widthZ * 0.34,
        0,
        0.72,
        0
      ),
    ]);
    complex.add(new THREE.Mesh(signGeo, signMat));

    if (!envHotel) {
      const numBalconies = Math.min(4, Math.floor(mainH / 3.4));
      const slabGeos = [];
      const railGeos = [];
      for (let b = 1; b <= numBalconies; b++) {
        const by = b * 3.1 + 0.8;
        slabGeos.push(
          makeTransformedGeo(new THREE.BoxGeometry(1.35, 0.22, widthZ * 0.86), 1.15, by, 0)
        );
        railGeos.push(
          makeTransformedGeo(
            new THREE.BoxGeometry(0.10, 0.55, widthZ * 0.84),
            0.54,
            by + 0.36,
            0
          )
        );
      }
      if (slabGeos.length) {
        complex.add(new THREE.Mesh(mergeGeometries(slabGeos), balconyMat));
        complex.add(new THREE.Mesh(mergeGeometries(railGeos), glassRailMat));
      }
    }

    // Sidewalk Café Storefront & Beach Parasol Tables along Ocean Drive Promenade!
    if (slotIndex % 2 === 0 && !envHotel) {
      const shop = safeSpawnModel(MODEL_POOLS.shops, 5.2, "height", false);
      shop.position.set(-0.25, 0, (rng() - 0.5) * 1.5);
      shop.rotation.y = -Math.PI * 0.5;
      complex.add(shop);
    } else {
      const parasolSet = trySpawnExact("beach_parasol_set", 2.4, "height", false);
      if (parasolSet) {
        parasolSet.position.set(-1.35, 0, widthZ * 0.18);
        complex.add(parasolSet);
      } else {
        const awningAndCanopies = mergeGeometries([
          makeTransformedGeo(
            new THREE.BoxGeometry(2.1, 0.35, widthZ * 0.72),
            0.55,
            3.15,
            0,
            0,
            0,
            0.22
          ),
          makeTransformedGeo(new THREE.ConeGeometry(1.25, 0.55, 8), -1.1, 2.25, -widthZ * 0.22),
        ]);
        const poleGeo = makeTransformedGeo(
          new THREE.CylinderGeometry(0.04, 0.04, 2.2, 6),
          -1.1,
          1.1,
          -widthZ * 0.22
        );
        complex.add(new THREE.Mesh(awningAndCanopies, awningMat));
        complex.add(new THREE.Mesh(poleGeo, balconyMat));
      }
    }

    return complex;
  }

  const HOTEL_SLOTS_COUNT = 16;
  const HOTEL_STEP_Z = POOL_SPAN_Z / HOTEL_SLOTS_COUNT;
  const hotelSlots = [];
  for (let i = 0; i < HOTEL_SLOTS_COUNT; i++) {
    const z = POOL_MAX_Z - i * HOTEL_STEP_Z;
    const hotel = buildArtDecoHotelComplex(i);
    hotel.position.set(14.5, 0.13, z);
    urbanGroup.add(hotel);
    hotelSlots.push({ group: hotel, z });
  }

  // Second-Row Urban Mid-Rise Backdrop (InstancedMesh — 34 buildings in 1 draw call)
  const skylineTex = createSkylineCurtainWallTextures();
  const secondRowMat = new THREE.MeshStandardMaterial({
    map: skylineTex.map,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: skylineTex.emissiveMap,
    emissiveIntensity: 0.14,
    roughness: 0.65,
    metalness: 0.2,
  });
  const BACKDROP_COUNT = 34;
  const BACKDROP_STEP_Z = POOL_SPAN_Z / BACKDROP_COUNT;
  const backdropInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    secondRowMat,
    BACKDROP_COUNT
  );
  backdropInst.frustumCulled = false;
  urbanGroup.add(backdropInst);

  const backdropItems = [];
  const tmpColor = new THREE.Color();
  const backdropTints = [0xdbeafe, 0xfce7f3, 0xe0f2fe, 0xfef3c7, 0xe2e8f0];
  for (let i = 0; i < BACKDROP_COUNT; i++) {
    const h = 19.0 + rng() * 24.0;
    const w = 10.0 + rng() * 7.0;
    const d = 12.0 + rng() * 6.0;
    const x = 32.5 + (i % 2) * 13.5 + rng() * 4.0;
    const z = POOL_MAX_Z - i * BACKDROP_STEP_Z;
    backdropItems.push({ x, y: h * 0.5 + 0.12, z, sx: w, sy: h, sz: d });
    backdropInst.setColorAt(i, tmpColor.setHex(backdropTints[i % backdropTints.length]));
  }
  if (backdropInst.instanceColor) backdropInst.instanceColor.needsUpdate = true;

  // --------------------------------------------------------------------------
  // Section 3: Left Side (-X) — Sloping Golden Sandy Beach, Turquoise Surf,
  //            Coastal Reefs/Palms, 3D Vice City Downtown Skyline & Mountains
  // --------------------------------------------------------------------------
  const coastGroup = new THREE.Group();
  worldGroup.add(coastGroup);

  // Calibrated to meet BOTH atmosphere.js ViceDynamicOcean (uShoreX = -14.0, y = +0.012)
  // AND our standalone worldBuilderOcean seamlessly with zero Z-fighting!
  const beachProfile = [
    { x: -5.18, y: 0.08, u: 1.0 },
    { x: -7.2, y: 0.15, u: 0.92 }, // Soft coastal sand dune crest
    { x: -10.6, y: 0.09, u: 0.72 },
    { x: -13.9, y: 0.015, u: 0.46 }, // Exact ViceDynamicOcean shoreline handoff (x = -14.0, y = +0.012)!
    { x: -18.5, y: -0.35, u: 0.24 },
    { x: -32.0, y: -1.35, u: 0.0 }, // Shallow underwater reef sandbed
  ];

  function buildBeachRibbonGeometry(profile, lengthZ) {
    const cols = profile.length;
    const positions = [];
    const uvs = [];
    const indices = [];
    const zVals = [-lengthZ * 0.5, lengthZ * 0.5];

    for (let rz = 0; rz < 2; rz++) {
      const z = zVals[rz];
      const v = rz;
      for (let c = 0; c < cols; c++) {
        positions.push(profile[c].x, profile[c].y, z);
        uvs.push(profile[c].u, v);
      }
    }
    for (let c = 0; c < cols - 1; c++) {
      const a = c;
      const b = c + 1;
      const c2 = cols + c;
      const d = cols + c + 1;
      indices.push(a, b, c2, b, d, c2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  const BEACH_TILE_M = 15.0;
  const beachTextures = createGoldenBeachTextures(ROAD_LEN / BEACH_TILE_M);
  const beachMat = new THREE.MeshStandardMaterial({
    map: beachTextures.albedo,
    roughnessMap: beachTextures.roughness,
    roughness: 1.0,
    metalness: 0.04,
    envMapIntensity: 1.25,
  });
  const beachMesh = new THREE.Mesh(
    buildBeachRibbonGeometry(beachProfile, ROAD_LEN),
    beachMat
  );
  beachMesh.position.set(0, 0, ROAD_CENTER_Z);
  beachMesh.receiveShadow = true;
  beachMesh.frustumCulled = false;
  coastGroup.add(beachMesh);

  // Built-in fallback coastal ocean (auto-hides when atmosphere.js ViceDynamicOcean is present in scene!)
  const oceanTextures = createOceanTextures(ROAD_LEN / 18.0);
  const oceanMat = new THREE.MeshStandardMaterial({
    map: oceanTextures.albedo,
    normalMap: oceanTextures.normal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.10,
    metalness: 0.22,
    envMapIntensity: 1.85,
    transparent: true,
    opacity: 0.94,
  });
  const oceanMesh = new THREE.Mesh(new THREE.PlaneGeometry(220, ROAD_LEN), oceanMat);
  oceanMesh.name = "worldBuilderOcean";
  oceanMesh.rotation.x = -Math.PI / 2;
  oceanMesh.position.set(-124.0, 0.01, ROAD_CENTER_Z);
  oceanMesh.frustumCulled = false;
  coastGroup.add(oceanMesh);

  let manualExternalOceanFlag = null;
  function detectExternalOceanInScene() {
    if (manualExternalOceanFlag !== null) return manualExternalOceanFlag;
    for (let i = 0; i < scene.children.length; i++) {
      const ch = scene.children[i];
      if (ch === worldGroup) continue;
      if (
        (ch.material && ch.material.name === "ViceDynamicOcean") ||
        ch.name === "ViceDynamicOcean"
      ) {
        return true;
      }
    }
    return false;
  }

  function sampleBeachY(x) {
    if (x >= beachProfile[0].x) return beachProfile[0].y;
    for (let i = 0; i < beachProfile.length - 1; i++) {
      const p0 = beachProfile[i];
      const p1 = beachProfile[i + 1];
      if (x <= p0.x && x >= p1.x) {
        const t = (x - p0.x) / (p1.x - p0.x);
        return lerp(p0.y, p1.y, t);
      }
    }
    return beachProfile[beachProfile.length - 1].y;
  }

  // Coastal Palm Groves, Reef Rocks & Beach Parasols Pool (18 clusters spanning 252m)
  const COAST_SLOTS_COUNT = 18;
  const COAST_STEP_Z = POOL_SPAN_Z / COAST_SLOTS_COUNT;
  const coastClusterSlots = [];

  for (let i = 0; i < COAST_SLOTS_COUNT; i++) {
    const z = POOL_MAX_Z - i * COAST_STEP_Z;
    const cluster = new THREE.Group();

    const palmCount = 1 + (i % 3 === 0 ? 2 : 1);
    let primaryPalm = null;
    for (let p = 0; p < palmCount; p++) {
      const px = -6.8 - rng() * 4.6;
      const pz = (rng() - 0.5) * 5.2;
      const py = sampleBeachY(px) - 0.04;
      const ph = 5.6 + rng() * 3.2;
      const prefBeachPalm = ENV_PALM_PREF[(i + p) % ENV_PALM_PREF.length];
      const palm = safeSpawnModel([prefBeachPalm, ...MODEL_POOLS.palms], ph, "height", false);
      palm.position.set(px, py, pz);
      palm.rotation.y = rng() * Math.PI * 2;
      palm.rotation.z = (rng() - 0.35) * 0.22;
      cluster.add(palm);
      if (p === 0) primaryPalm = palm;
    }

    const rockX = i % 2 === 0 ? -12.2 - rng() * 3.5 : -18.5 - rng() * 11.0;
    const rockY = i % 2 === 0 ? sampleBeachY(rockX) - 0.06 : -0.15;
    const rockH = i % 2 === 0 ? 1.4 + rng() * 1.2 : 2.1 + rng() * 2.2;
    const rock = safeSpawnModel(MODEL_POOLS.rocks, rockH, "height", false);
    rock.position.set(rockX, rockY, (rng() - 0.5) * 5.5);
    rock.scale.x *= 1.35;
    rock.scale.z *= 1.25;
    rock.rotation.y = rng() * Math.PI * 2;
    cluster.add(rock);

    if (i % 2 === 1) {
      const ux = -9.8 - rng() * 2.4;
      const uy = sampleBeachY(ux);
      const envParasol = trySpawnExact("beach_parasol_set", 2.45, "height", false);
      if (envParasol) {
        envParasol.position.set(ux, uy - 0.02, 1.2);
        envParasol.rotation.y = rng() * Math.PI * 2;
        cluster.add(envParasol);
      } else {
        const uMat = awningMats[i % awningMats.length];
        const pole = new THREE.Mesh(
          new THREE.CylinderGeometry(0.045, 0.045, 2.3, 6),
          balconyMat
        );
        pole.position.set(ux, uy + 1.1, 1.2);
        pole.rotation.z = 0.12;
        const top = new THREE.Mesh(new THREE.ConeGeometry(1.45, 0.58, 8), uMat);
        top.position.set(ux - 0.14, uy + 2.25, 1.2);
        top.rotation.z = 0.12;
        cluster.add(pole, top);
      }
    } else if (i % 4 === 0) {
      const sign = safeSpawnModel(MODEL_POOLS.signs, 1.75, "height", false);
      sign.position.set(-5.85, 0.08, -2.0);
      sign.rotation.y = 0.45;
      cluster.add(sign);
    }

    cluster.position.set(0, 0, z);
    coastGroup.add(cluster);
    coastClusterSlots.push({
      group: cluster,
      swayTarget: primaryPalm,
      baseLean: primaryPalm ? primaryPalm.rotation.z : 0,
      phase: rng() * Math.PI * 2,
      z,
    });
  }

  // --------------------------------------------------------------------------
  // Vice City Downtown 3D Skyscraper Skyline (Sleek Architectural InstancedMesh)
  // --------------------------------------------------------------------------
  const vistaGroup = new THREE.Group();
  worldGroup.add(vistaGroup);

  const skylineMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x5b8ab5),
    map: skylineTex.map,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: skylineTex.emissiveMap,
    emissiveIntensity: 0.35,
    roughness: 0.32,
    metalness: 0.48,
    fog: false,
  });

  const SKYSCRAPER_COUNT = 30;
  const skylineTowersInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    skylineMat,
    SKYSCRAPER_COUNT
  );
  skylineTowersInst.frustumCulled = false;
  vistaGroup.add(skylineTowersInst);

  const skylineCrownsInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    skylineMat,
    SKYSCRAPER_COUNT
  );
  skylineCrownsInst.frustumCulled = false;
  vistaGroup.add(skylineCrownsInst);

  const beaconMat = new THREE.MeshBasicMaterial({
    color: 0x00f5ff,
    transparent: true,
    opacity: 0.45,
    fog: false,
  });
  const skylineBeaconsInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    beaconMat,
    SKYSCRAPER_COUNT
  );
  skylineBeaconsInst.frustumCulled = false;
  vistaGroup.add(skylineBeaconsInst);

  const tmpMat4 = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const tmpEuler = new THREE.Euler();

  const towerPalette = [0xb8d8eb, 0x9ecae1, 0xd0e1f9, 0xc7d2fe, 0xb2dfdb];
  const beaconColors = [0x00f5ff, 0xff2e93, 0xffbe0b, 0x72efdd];
  const beaconBaseData = [];

  for (let i = 0; i < SKYSCRAPER_COUNT; i++) {
    const t = i / (SKYSCRAPER_COUNT - 1);
    const arcAngle = lerp(0.68, 1.38, t);
    const radius = 158.0 + (rng() - 0.5) * 14.0;
    const bx = -Math.cos(arcAngle) * radius - 8.0;
    const bz = -Math.sin(arcAngle) * radius - 6.0;

    const clusterPeak1 = Math.exp(-Math.pow((t - 0.34) / 0.14, 2));
    const clusterPeak2 = Math.exp(-Math.pow((t - 0.76) / 0.13, 2));
    const peakEnvelope = 0.25 + clusterPeak1 * 0.85 + clusterPeak2 * 0.68;

    const h = (10.0 + rng() * 21.0) * peakEnvelope + 4.5;
    const w = 3.0 + rng() * 2.8;
    const d = 3.0 + rng() * 2.8;
    const yaw = (rng() - 0.5) * 0.35;

    tmpEuler.set(0, yaw, 0);
    tmpQuat.setFromEuler(tmpEuler);

    tmpPos.set(bx, h * 0.5 + 0.1, bz);
    tmpScale.set(w, h, d);
    tmpMat4.compose(tmpPos, tmpQuat, tmpScale);
    skylineTowersInst.setMatrixAt(i, tmpMat4);
    skylineTowersInst.setColorAt(i, tmpColor.setHex(towerPalette[i % towerPalette.length]));

    const crownH = 1.8 + rng() * 2.6;
    tmpPos.set(bx, h + crownH * 0.45 + 0.1, bz);
    tmpScale.set(w * 0.62, crownH, d * 0.62);
    tmpMat4.compose(tmpPos, tmpQuat, tmpScale);
    skylineCrownsInst.setMatrixAt(i, tmpMat4);
    skylineCrownsInst.setColorAt(i, tmpColor.setHex(towerPalette[(i + 2) % towerPalette.length]));

    const isSpire = i % 2 === 0;
    const spireH = isSpire ? 2.4 + rng() * 3.2 : 0.45;
    const spireW = isSpire ? 0.24 : w * 0.64;
    const by = h + crownH * 0.9 + 0.1 + spireH * 0.5;
    tmpPos.set(bx, by, bz);
    tmpScale.set(spireW, spireH, spireW);
    tmpMat4.compose(tmpPos, tmpQuat, tmpScale);
    skylineBeaconsInst.setMatrixAt(i, tmpMat4);
    skylineBeaconsInst.setColorAt(i, tmpColor.setHex(beaconColors[i % beaconColors.length]));

    beaconBaseData.push({
      x: bx,
      y: by,
      z: bz,
      sx: spireW,
      sy: spireH,
      yaw,
      phase: rng() * Math.PI * 2,
    });
  }
  skylineTowersInst.instanceMatrix.needsUpdate = true;
  skylineCrownsInst.instanceMatrix.needsUpdate = true;
  skylineBeaconsInst.instanceMatrix.needsUpdate = true;
  if (skylineTowersInst.instanceColor) skylineTowersInst.instanceColor.needsUpdate = true;
  if (skylineCrownsInst.instanceColor) skylineCrownsInst.instanceColor.needsUpdate = true;
  if (skylineBeaconsInst.instanceColor) skylineBeaconsInst.instanceColor.needsUpdate = true;

  const peninsulaMat = new THREE.MeshBasicMaterial({ color: 0x264159, fog: false });
  const peninsulaMesh = new THREE.Mesh(new THREE.BoxGeometry(118, 1.2, 22), peninsulaMat);
  peninsulaMesh.position.set(-76, 0.25, -148);
  peninsulaMesh.rotation.y = -0.52;
  vistaGroup.add(peninsulaMesh);

  function buildMountainRidgeMesh(points, zPos, baseY, colorHex, opacity) {
    const shape = new THREE.Shape();
    shape.moveTo(points[0][0], baseY);
    for (let i = 0; i < points.length; i++) {
      shape.lineTo(points[i][0], points[i][1]);
    }
    shape.lineTo(points[points.length - 1][0], baseY);
    shape.closePath();

    const geo = new THREE.ShapeGeometry(shape);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity,
      fog: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.z = zPos;
    mesh.frustumCulled = false;
    return { mesh, mat };
  }

  const farRidge = buildMountainRidgeMesh(
    [
      [-175, -0.5],
      [-148, 14.5],
      [-122, 9.5],
      [-94, 20.5],
      [-66, 11.5],
      [-38, 16.5],
      [-14, 6.2],
      [14, 8.5],
      [44, 18.0],
      [78, 13.0],
      [118, -0.5],
    ],
    -176,
    -1.5,
    0x68b5cc,
    0.72
  );
  const midRidge = buildMountainRidgeMesh(
    [
      [-165, -0.5],
      [-136, 9.8],
      [-108, 13.2],
      [-80, 6.8],
      [-48, 10.5],
      [-20, 3.8],
      [6, 2.8],
      [32, 11.0],
      [66, 8.2],
      [105, -0.5],
    ],
    -169,
    -1.5,
    0x4389a6,
    0.82
  );
  vistaGroup.add(farRidge.mesh, midRidge.mesh);

  // --------------------------------------------------------------------------
  // Section 4: Highway Overhead Gantry Signs Every 90m (Merged Truss Geometry)
  // --------------------------------------------------------------------------
  const gantryGroup = new THREE.Group();
  worldGroup.add(gantryGroup);

  const GANTRY_SPECS = [
    {
      code: "G66",
      bg: "#0a6847",
      accent: "#38f9d7",
      badgeBg: "#ffb800",
      badgeText: "#111827",
      mainTitle: "椰风海滨大道 ↑",
      mainSub: "OCEAN DRIVE · GOLDEN BEACH",
      subColor: "#a7f3d0",
      exitBadgeBg: "#ffd166",
      exitTag: "EXIT 66A",
      exitTitle: "黄金海岸 ↗",
      exitDist: "VICE BAY 1.2km",
    },
    {
      code: "G318",
      bg: "#0d5c46",
      accent: "#ffb703",
      badgeBg: "#fb8500",
      badgeText: "#ffffff",
      mainTitle: "VICE BEACH · 落日峡谷 →",
      mainSub: "LEONIDA KEYS · SUNSET CANYON",
      subColor: "#fde68a",
      exitBadgeBg: "#ffb703",
      exitTag: "SCENIC VISTA",
      exitTitle: "红岩观景台 ↗",
      exitDist: "SUNSET 800m",
    },
    {
      code: "N88",
      bg: "#131836",
      accent: "#00f5ff",
      badgeBg: "#ff2e93",
      badgeText: "#ffffff",
      mainTitle: "N88 霓虹不夜城 ↑",
      mainSub: "VICE NIGHT CITY · NEON STRIP",
      subColor: "#7ceeff",
      exitBadgeBg: "#00f5ff",
      exitTag: "EXIT 88N",
      exitTitle: "霓虹夜市 →",
      exitDist: "HOTEL STRIP ↗",
    },
  ];

  const gantrySignMaterials = GANTRY_SPECS.map(createGantrySignMaterial);
  const gantrySteelMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.34,
    metalness: 0.78,
    envMapIntensity: 1.35,
  });
  const gantrySignBackMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.5,
    metalness: 0.5,
  });

  const spanHalfX = 5.58;
  const trussBottomY = 5.65;
  const trussTopY = 6.45;
  const totalSpan = spanHalfX * 2;
  const signW = 9.35;
  const signH = 2.22;
  const signY = 6.38;

  const gantrySteelParts = [];
  for (const side of [-1, 1]) {
    const cx = side * spanHalfX;
    for (const dzCol of [-0.30, 0.30]) {
      gantrySteelParts.push(
        makeTransformedGeo(
          new THREE.CylinderGeometry(0.115, 0.135, trussTopY, 8),
          cx,
          trussTopY * 0.5,
          dzCol
        )
      );
    }
    gantrySteelParts.push(
      makeTransformedGeo(
        new THREE.CylinderGeometry(0.065, 0.065, 1.35, 6),
        cx - side * 0.42,
        trussBottomY - 0.32,
        0,
        0,
        0,
        side * 0.75
      )
    );
  }
  for (const ty of [trussBottomY, trussTopY]) {
    for (const tz of [-0.30, 0.30]) {
      gantrySteelParts.push(
        makeTransformedGeo(
          new THREE.CylinderGeometry(0.075, 0.075, totalSpan + 0.5, 8),
          0,
          ty,
          tz,
          0,
          0,
          Math.PI / 2
        )
      );
    }
  }
  const diagCount = 10;
  const stepX = totalSpan / diagCount;
  for (let i = 0; i < diagCount; i++) {
    const xMid = -spanHalfX + stepX * (i + 0.5);
    gantrySteelParts.push(
      makeTransformedGeo(
        new THREE.CylinderGeometry(0.042, 0.042, 1.25, 6),
        xMid,
        (trussBottomY + trussTopY) * 0.5,
        -0.30,
        0,
        0,
        (i % 2 === 0 ? 1 : -1) * 0.68
      )
    );
  }
  for (const lx of [-3.1, -1.0, 1.1, 3.2]) {
    gantrySteelParts.push(
      makeTransformedGeo(
        new THREE.BoxGeometry(0.08, 0.08, 0.55),
        lx,
        signY + signH * 0.5 + 0.10,
        0.62
      )
    );
  }
  const mergedGantrySteelGeo = mergeGeometries(gantrySteelParts);

  const mergedGantryPedestalsGeo = mergeGeometries([
    makeTransformedGeo(new THREE.BoxGeometry(0.58, 0.95, 0.95), -spanHalfX, 0.475, 0),
    makeTransformedGeo(new THREE.BoxGeometry(0.58, 0.95, 0.95), spanHalfX, 0.475, 0),
  ]);

  const mergedGantryHoodsGeo = mergeGeometries(
    [-3.1, -1.0, 1.1, 3.2].map((lx) =>
      makeTransformedGeo(
        new THREE.BoxGeometry(0.42, 0.09, 0.22),
        lx,
        signY + signH * 0.5 + 0.06,
        0.85
      )
    )
  );

  function buildOverheadGantry(initialBiomeIdx) {
    const g = new THREE.Group();

    const pedestals = new THREE.Mesh(mergedGantryPedestalsGeo, concretePedestalMat);
    const steelTruss = new THREE.Mesh(mergedGantrySteelGeo, gantrySteelMat);
    steelTruss.castShadow = true;
    const hoods = new THREE.Mesh(mergedGantryHoodsGeo, lampHeadBulbMat);

    const backing = new THREE.Mesh(
      new THREE.BoxGeometry(signW + 0.16, signH + 0.16, 0.16),
      gantrySignBackMat
    );
    backing.position.set(0, signY, 0.38);
    backing.castShadow = true;

    const signFace = new THREE.Mesh(
      new THREE.PlaneGeometry(signW, signH),
      gantrySignMaterials[initialBiomeIdx % gantrySignMaterials.length]
    );
    signFace.position.set(0, signY, 0.47);

    g.add(pedestals, steelTruss, hoods, backing, signFace);
    g.userData.signFace = signFace;
    return g;
  }

  const gantries = [];
  for (let i = 0; i < GANTRY_COUNT; i++) {
    const z = -46.0 - i * GANTRY_SPACING;
    const gantry = buildOverheadGantry(i % GANTRY_SPECS.length);
    gantry.position.set(0, 0, z);
    gantryGroup.add(gantry);
    gantries.push({ group: gantry, z });
  }

  // --------------------------------------------------------------------------
  // Biome Horizon & Atmosphere Palettes (Synced with atmosphere.js BIOME_THEMES!)
  // 0: Vice Sunset Boulevard / Sunny Coast | 1: Canyon Dusk | 2: Vice Neon Midnight
  // --------------------------------------------------------------------------
  const BIOME_WORLD_PALETTES = [
    {
      night: 0.28,
      sunset: 0.65,
      beachTint: 0xffe4c4,
      oceanTint: 0x16c8be,
      urbanGround: 0x353545,
      farRidge: 0xc96b7c,
      midRidge: 0x7c4463,
      skylineBase: 0x4f3b63,
      peninsula: 0x2c2440,
    },
    {
      night: 0.58,
      sunset: 0.96,
      beachTint: 0xf4a878,
      oceanTint: 0x1c7293,
      urbanGround: 0x382828,
      farRidge: 0xb85642,
      midRidge: 0x7d3230,
      skylineBase: 0x5c344f,
      peninsula: 0x3a1e28,
    },
    {
      night: 1.0,
      sunset: 0.22,
      beachTint: 0x566080,
      oceanTint: 0x102242,
      urbanGround: 0x181c28,
      farRidge: 0x241b45,
      midRidge: 0x171130,
      skylineBase: 0x121833,
      peninsula: 0x0d1022,
    },
  ];

  let clock = 0;
  let studScroll = 0;
  let postScroll = 0;
  let activeBiome = 0;
  let currentNight = BIOME_WORLD_PALETTES[0].night;
  let currentSunset = BIOME_WORLD_PALETTES[0].sunset;

  const targetBeachCol = new THREE.Color(BIOME_WORLD_PALETTES[0].beachTint);
  const targetOceanCol = new THREE.Color(BIOME_WORLD_PALETTES[0].oceanTint);
  const targetUrbanCol = new THREE.Color(BIOME_WORLD_PALETTES[0].urbanGround);
  const targetFarRidgeCol = new THREE.Color(BIOME_WORLD_PALETTES[0].farRidge);
  const targetMidRidgeCol = new THREE.Color(BIOME_WORLD_PALETTES[0].midRidge);
  const targetSkylineCol = new THREE.Color(BIOME_WORLD_PALETTES[0].skylineBase);
  const targetPeninsulaCol = new THREE.Color(BIOME_WORLD_PALETTES[0].peninsula);
  const identQuat = new THREE.Quaternion();

  function parseTimeOfDayLighting(biomeIdx, timeOfDay) {
    const pal = BIOME_WORLD_PALETTES[biomeIdx];
    let night = pal.night;
    let sunset = pal.sunset;

    if (typeof timeOfDay === "string") {
      const s = timeOfDay.toLowerCase();
      if (s.includes("night") || s.includes("neon") || s.includes("midnight")) {
        night = 1.0;
        sunset = 0.22;
      } else if (
        s.includes("sunset") ||
        s.includes("dusk") ||
        s.includes("golden") ||
        s.includes("twilight")
      ) {
        night = 0.56;
        sunset = 1.0;
      } else if (s.includes("dawn") || s.includes("sunrise")) {
        night = 0.46;
        sunset = 0.85;
      } else if (s.includes("day") || s.includes("noon") || s.includes("sun")) {
        night = 0.02;
        sunset = 0.06;
      }
    } else if (typeof timeOfDay === "number" && Number.isFinite(timeOfDay)) {
      if (timeOfDay > 1.5) {
        const h = ((timeOfDay % 24) + 24) % 24;
        const sunAlt = Math.sin(((h - 6) / 24) * Math.PI * 2);
        night = smoothstep(0.25, -0.35, sunAlt);
        sunset = Math.exp(-Math.pow(sunAlt / 0.28, 2));
      } else if (timeOfDay > 0.001) {
        const t = Math.max(0, Math.min(1, timeOfDay));
        const todNight = smoothstep(0.25, 0.82, t);
        const todSunset = Math.exp(-Math.pow((t - 0.48) / 0.22, 2));
        night = Math.max(night * 0.65, todNight);
        sunset = Math.max(sunset * 0.5, todSunset);
      }
    } else if (timeOfDay && typeof timeOfDay === "object") {
      if (typeof timeOfDay.nightFactor === "number") night = timeOfDay.nightFactor;
      else if (typeof timeOfDay.night === "number") night = timeOfDay.night;
      if (typeof timeOfDay.sunsetFactor === "number") sunset = timeOfDay.sunsetFactor;
      else if (typeof timeOfDay.duskFactor === "number") sunset = timeOfDay.duskFactor;
    }

    if (scene.fog && scene.fog.color && timeOfDay !== "day") {
      const fc = scene.fog.color;
      const fogLuma = fc.r * 0.299 + fc.g * 0.587 + fc.b * 0.114;
      // If sunny blue fog (high blue & high luma, e.g. classic day sky), keep daytime crisp!
      if (fc.b > fc.r * 1.1 && fogLuma > 0.58 && timeOfDay === undefined && biomeIdx === 0) {
        night = 0.04;
        sunset = 0.10;
      } else {
        const fogNight = smoothstep(0.42, 0.15, fogLuma);
        night = Math.max(night, fogNight);
      }
    }

    return { night, sunset };
  }

  function refreshRoadsideInstancedMeshes() {
    let amberIdx = 0;
    let cyanIdx = 0;
    tmpScale.set(1, 1, 1);

    for (let r = 0; r < STUD_ROWS; r++) {
      const z = POOL_MAX_Z - r * STUD_SPACING + studScroll;

      for (const sx of [-3.65, 3.65]) {
        tmpPos.set(sx, 0.018, z);
        tmpMat4.compose(tmpPos, identQuat, tmpScale);
        amberStudsInst.setMatrixAt(amberIdx++, tmpMat4);
      }
      const laneY = r % 2 === 0 ? 0.016 : -2.0;
      for (const lx of [-1.175, 1.175]) {
        tmpPos.set(lx, laneY, z);
        tmpMat4.compose(tmpPos, identQuat, tmpScale);
        amberStudsInst.setMatrixAt(amberIdx++, tmpMat4);
      }
      for (const cx of [-4.84, 4.84]) {
        tmpPos.set(cx, 0.175, z);
        tmpMat4.compose(tmpPos, identQuat, tmpScale);
        cyanStudsInst.setMatrixAt(cyanIdx++, tmpMat4);
      }
    }
    amberStudsInst.instanceMatrix.needsUpdate = true;
    cyanStudsInst.instanceMatrix.needsUpdate = true;

    let jerseyIdx = 0;
    for (let r = 0; r < POST_ROWS; r++) {
      const z = POOL_MAX_Z - r * POST_SPACING + postScroll;

      tmpPos.set(-5.30, 0.33, z);
      tmpMat4.compose(tmpPos, identQuat, tmpScale);
      leftPostsInst.setMatrixAt(r, tmpMat4);

      tmpPos.set(5.26, 0.38, z);
      tmpMat4.compose(tmpPos, identQuat, tmpScale);
      rightBollardsInst.setMatrixAt(r, tmpMat4);

      tmpPos.set(5.26, 0.68, z);
      tmpMat4.compose(tmpPos, identQuat, tmpScale);
      rightCollarsInst.setMatrixAt(r, tmpMat4);

      if (r % 3 === 1 && jerseyIdx < JERSEY_COUNT) {
        tmpPos.set(5.16, 0.28, z - POST_SPACING * 0.5);
        tmpMat4.compose(tmpPos, identQuat, tmpScale);
        jerseyInst.setMatrixAt(jerseyIdx++, tmpMat4);
      }
    }
    leftPostsInst.instanceMatrix.needsUpdate = true;
    rightBollardsInst.instanceMatrix.needsUpdate = true;
    rightCollarsInst.instanceMatrix.needsUpdate = true;
    jerseyInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < BACKDROP_COUNT; i++) {
      const item = backdropItems[i];
      tmpPos.set(item.x, item.y, item.z);
      tmpScale.set(item.sx, item.sy, item.sz);
      tmpMat4.compose(tmpPos, identQuat, tmpScale);
      backdropInst.setMatrixAt(i, tmpMat4);
    }
    backdropInst.instanceMatrix.needsUpdate = true;
  }

  function setBiome(biomeIndex) {
    activeBiome = ((Math.floor(biomeIndex || 0) % 3) + 3) % 3;
    const pal = BIOME_WORLD_PALETTES[activeBiome];
    targetBeachCol.setHex(pal.beachTint);
    targetOceanCol.setHex(pal.oceanTint);
    targetUrbanCol.setHex(pal.urbanGround);
    targetFarRidgeCol.setHex(pal.farRidge);
    targetMidRidgeCol.setHex(pal.midRidge);
    targetSkylineCol.setHex(pal.skylineBase);
    targetPeninsulaCol.setHex(pal.peninsula);

    for (const g of gantries) {
      if (g.z < -80) {
        g.group.userData.signFace.material = gantrySignMaterials[activeBiome];
      }
    }
  }

  setBiome(0);
  beachMat.color.copy(targetBeachCol);
  oceanMat.color.copy(targetOceanCol);
  urbanGroundMat.color.copy(targetUrbanCol);
  farRidge.mat.color.copy(targetFarRidgeCol);
  midRidge.mat.color.copy(targetMidRidgeCol);
  skylineMat.color.copy(targetSkylineCol);
  peninsulaMat.color.copy(targetPeninsulaCol);
  oceanMesh.visible = !detectExternalOceanInScene();
  refreshRoadsideInstancedMeshes();

  // --------------------------------------------------------------------------
  // High-Efficiency 60 FPS Object-Pool Scrolling & Atmosphere Update Loop
  // --------------------------------------------------------------------------
  function update(dt = 0.016, dz = 0, biomeIndex = 0, timeOfDay = undefined) {
    const safeDt = Math.max(0.0001, Math.min(0.1, Number(dt) || 0.016));
    const safeDz = Number.isFinite(dz) ? dz : 0;
    clock += safeDt;

    // Auto-yield fallback ocean plane if atmosphere.js ViceDynamicOcean is active in scene
    oceanMesh.visible = !detectExternalOceanInScene();

    const normBiome = ((Math.floor(biomeIndex || 0) % 3) + 3) % 3;
    if (normBiome !== activeBiome) {
      setBiome(normBiome);
    }

    if (safeDz !== 0) {
      const roadUvDelta = safeDz / ROAD_TILE_METERS;
      roadTextures.albedo.offset.y -= roadUvDelta;
      roadTextures.roughness.offset.y -= roadUvDelta;
      roadTextures.normal.offset.y -= roadUvDelta;
      roadTextures.curbAlbedo.offset.y -= roadUvDelta;

      promAlbedo.offset.y -= safeDz / PROM_TILE_M;

      const beachUvDelta = safeDz / BEACH_TILE_M;
      beachTextures.albedo.offset.y -= beachUvDelta;
      beachTextures.roughness.offset.y -= beachUvDelta;

      if (oceanMesh.visible) {
        oceanTextures.albedo.offset.y -= safeDz / 18.0;
      }

      studScroll = (studScroll + safeDz) % STUD_SPACING;
      if (studScroll < 0) studScroll += STUD_SPACING;
      postScroll = (postScroll + safeDz) % POST_SPACING;
      if (postScroll < 0) postScroll += POST_SPACING;

      for (let i = 0; i < BACKDROP_COUNT; i++) {
        const item = backdropItems[i];
        item.z += safeDz;
        while (item.z > POOL_MAX_Z) item.z -= POOL_SPAN_Z;
        while (item.z < POOL_MIN_Z) item.z += POOL_SPAN_Z;
      }

      refreshRoadsideInstancedMeshes();

      for (let i = 0; i < streetlightSlots.length; i++) {
        const s = streetlightSlots[i];
        s.z += safeDz;
        while (s.z > POOL_MAX_Z) s.z -= POOL_SPAN_Z;
        s.group.position.z = s.z;
      }

      for (let i = 0; i < parkedCarSlots.length; i++) {
        const c = parkedCarSlots[i];
        c.z += safeDz;
        while (c.z > POOL_MAX_Z) c.z -= POOL_SPAN_Z;
        c.group.position.z = c.z;
      }

      for (let i = 0; i < hotelSlots.length; i++) {
        const h = hotelSlots[i];
        h.z += safeDz;
        while (h.z > POOL_MAX_Z) h.z -= POOL_SPAN_Z;
        h.group.position.z = h.z;
      }

      for (let i = 0; i < gantries.length; i++) {
        const g = gantries[i];
        g.z += safeDz;
        if (g.z > 22.0) {
          g.z -= GANTRY_SPAN_Z;
          g.group.userData.signFace.material = gantrySignMaterials[activeBiome];
        }
        g.group.position.z = g.z;
      }
    }

    for (let i = 0; i < boulevardPalmSlots.length; i++) {
      const p = boulevardPalmSlots[i];
      if (safeDz !== 0) {
        p.z += safeDz;
        while (p.z > POOL_MAX_Z) p.z -= POOL_SPAN_Z;
        p.group.position.z = p.z;
      }
      if (p.swayTarget) {
        p.swayTarget.rotation.z =
          p.baseLean + Math.sin(clock * 1.65 + p.phase) * 0.032;
      }
    }

    for (let i = 0; i < coastClusterSlots.length; i++) {
      const c = coastClusterSlots[i];
      if (safeDz !== 0) {
        c.z += safeDz;
        while (c.z > POOL_MAX_Z) c.z -= POOL_SPAN_Z;
        c.group.position.z = c.z;
      }
      if (c.swayTarget) {
        c.swayTarget.rotation.z =
          c.baseLean + Math.sin(clock * 1.85 + c.phase) * 0.038;
      }
    }

    if (oceanMesh.visible) {
      oceanTextures.normal.offset.x = Math.sin(clock * 0.35) * 0.18;
      oceanTextures.normal.offset.y -= safeDz * 0.06 + safeDt * 0.08;
    }

    const { night: targetNight, sunset: targetSunset } = parseTimeOfDayLighting(
      activeBiome,
      timeOfDay
    );
    const blend = Math.min(1, safeDt * 2.6);
    currentNight = lerp(currentNight, targetNight, blend);
    currentSunset = lerp(currentSunset, targetSunset, blend);

    if (scene.fog && scene.fog.color) {
      farRidge.mat.color.lerp(targetFarRidgeCol, blend).lerp(scene.fog.color, 0.42 * blend);
      midRidge.mat.color.lerp(targetMidRidgeCol, blend).lerp(scene.fog.color, 0.22 * blend);
    } else {
      farRidge.mat.color.lerp(targetFarRidgeCol, blend);
      midRidge.mat.color.lerp(targetMidRidgeCol, blend);
    }
    beachMat.color.lerp(targetBeachCol, blend);
    oceanMat.color.lerp(targetOceanCol, blend);
    urbanGroundMat.color.lerp(targetUrbanCol, blend);
    skylineMat.color.lerp(targetSkylineCol, blend);
    peninsulaMat.color.lerp(targetPeninsulaCol, blend);

    // Calibrated so UnrealBloomPass (threshold ~0.82, strength ~0.52) creates crisp GTA 6 neon bloom without blowout!
    const glowFactor = Math.max(currentNight, currentSunset * 0.68);
    const duskGlow = smoothstep(0.14, 0.95, glowFactor);

    roadMat.envMapIntensity = lerp(1.38, 1.95, glowFactor);

    amberStudMat.emissiveIntensity = lerp(1.05, 2.4, glowFactor);
    cyanStudMat.emissiveIntensity = lerp(1.1, 2.5, glowFactor);
    collarMat.emissiveIntensity = lerp(0.85, 2.2, glowFactor);
    palmRingMat.emissiveIntensity = lerp(0.25, 1.9, duskGlow);

    lampHeadBulbMat.emissiveIntensity = lerp(0.35, 2.8, duskGlow);
    lightPoolMat.opacity = duskGlow * 0.48;

    const hotelWinGlow = lerp(0.06, 1.55, duskGlow);
    for (let i = 0; i < hotelFacadeMaterials.length; i++) {
      hotelFacadeMaterials[i].emissiveIntensity = hotelWinGlow;
    }
    const neonSignGlow = lerp(0.55, 1.38, duskGlow);
    for (let i = 0; i < hotelNeonSignMaterials.length; i++) {
      hotelNeonSignMaterials[i].emissiveIntensity = neonSignGlow;
    }
    secondRowMat.emissiveIntensity = lerp(0.04, 1.35, duskGlow);

    const gantryGlow = lerp(0.35, 1.35, duskGlow);
    for (let i = 0; i < gantrySignMaterials.length; i++) {
      gantrySignMaterials[i].emissiveIntensity = gantryGlow;
    }

    headlightMat.emissiveIntensity = lerp(0.25, 2.3, duskGlow);
    taillightMat.emissiveIntensity = lerp(0.35, 2.2, duskGlow);
    const policeFlash = Math.sin(clock * 11.0) > 0;
    policeRedMat.emissiveIntensity = duskGlow > 0.2 ? (policeFlash ? 2.8 : 0.35) : 0.55;
    policeBlueMat.emissiveIntensity = duskGlow > 0.2 ? (policeFlash ? 0.35 : 2.8) : 0.55;

    skylineMat.emissiveIntensity = duskGlow * 1.55;
    beaconMat.opacity = lerp(0.18, 0.94, duskGlow);
    for (let i = 0; i < SKYSCRAPER_COUNT; i++) {
      if (i % 3 !== 0) continue;
      const b = beaconBaseData[i];
      const pulse = 0.75 + 0.42 * Math.sin(clock * 3.4 + b.phase);
      tmpEuler.set(0, b.yaw, 0);
      tmpQuat.setFromEuler(tmpEuler);
      tmpPos.set(b.x, b.y, b.z);
      tmpScale.set(b.sx * pulse, b.sy, b.sx * pulse);
      tmpMat4.compose(tmpPos, tmpQuat, tmpScale);
      skylineBeaconsInst.setMatrixAt(i, tmpMat4);
    }
    skylineBeaconsInst.instanceMatrix.needsUpdate = true;
  }

  function reset(biomeIndex = 0) {
    studScroll = 0;
    postScroll = 0;
    for (let i = 0; i < gantries.length; i++) {
      gantries[i].z = -46.0 - i * GANTRY_SPACING;
      gantries[i].group.position.z = gantries[i].z;
      gantries[i].group.userData.signFace.material =
        gantrySignMaterials[(biomeIndex + i) % gantrySignMaterials.length];
    }
    setBiome(biomeIndex);
    refreshRoadsideInstancedMeshes();
  }

  function setExternalOcean(hasExternalOcean) {
    manualExternalOceanFlag = Boolean(hasExternalOcean);
    oceanMesh.visible = !manualExternalOceanFlag;
  }

  function dispose() {
    if (worldGroup.parent) {
      worldGroup.parent.remove(worldGroup);
    }
  }

  return {
    group: worldGroup,
    roadGroup,
    roadMesh,
    oceanMesh,
    textures: {
      albedo: roadTextures.albedo,
      roughness: roadTextures.roughness,
      normal: roadTextures.normal,
      bump: roadTextures.normal,
    },
    update,
    reset,
    setBiome,
    setExternalOcean,
    dispose,
  };
}

export default createHighwayWorld;
