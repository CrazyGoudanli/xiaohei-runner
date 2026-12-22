import * as THREE from "../vendor/three.module.js";

// ============================================================================
// Next-Gen 3D VFX System for Xiaohei's World Tour (小黑环游记)
// - Engineered for ACESFilmicToneMapping + UnrealBloomPass HDR Glow
// - 100% Pre-Allocated Object Pools & TypedArrays (0 GC Stutter at 60-120 FPS)
// ============================================================================

const BASE_RUN_SPEED = 15.5;
const MAX_CAR_SPEED = 39.5;

// Pool Capacities
const RIBBON_COUNT = 4; // 2 Primary Taillight Ribbons + 2 Secondary Aero/Nitro Streamers
const RIBBON_NODES = 34; // 34 cross-sections = 68 vertices per ribbon

const STAR_POOL_SIZE = 260; // 3D faceted starburst crystals
const SPARK_POOL_SIZE = 380; // Velocity-aligned 3D sparks & exhaust embers
const SMOKE_POOL_SIZE = 44; // Volumetric road-dust & stumble smoke puffs
const SHOCKWAVE_POOL_SIZE = 18; // Procedural dual-band HDR shockwave & sonic-boom rings
const LIGHTNING_POOL_SIZE = 14; // Dynamic 3D jagged cyan-gold electric arcs
const LIGHTNING_NODES = 10; // 10 spine nodes = 20 vertices per lightning bolt
const WIND_STREAK_COUNT = 84; // Peripheral 200 km/h 3D aerodynamic slipstream lines

// Shared scratch math objects (allocated once, 0 per-frame allocations)
const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _vec3C = new THREE.Vector3();
const _tan = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _side = new THREE.Vector3();
const _velDir = new THREE.Vector3();
const _forwardZ = new THREE.Vector3(0, 0, 1);
const _quat = new THREE.Quaternion();
const _playerQuat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scaleVec = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _zeroMat4 = new THREE.Matrix4().makeScale(0, 0, 0);
const _color = new THREE.Color();

// ============================================================================
// Procedural Pure-Math DataTextures (DOM-independent, crisp gradients)
// ============================================================================
function createRadialPuffTexture(size = 64) {
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half;
      const ny = (y - half) / half;
      const r = Math.hypot(nx, ny);
      // Soft cloudy billow falloff with subtle organic variation
      const angle = Math.atan2(ny, nx);
      const lobe = 1.0 + 0.08 * Math.sin(angle * 5.0) + 0.05 * Math.cos(angle * 3.0);
      const nr = r / lobe;
      const falloff = Math.max(0.0, 1.0 - nr);
      const alpha = Math.pow(falloff, 1.85);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function createWindStreakTexture(width = 16, length = 64) {
  const data = new Uint8Array(width * length * 4);
  for (let y = 0; y < length; y++) {
    const v = y / (length - 1); // 0 = front tip, 1 = rear tail
    // Sharp leading tip, bright body, long silky trailing taper
    const head = Math.min(1.0, v / 0.16);
    const tail = Math.pow(1.0 - v, 1.6);
    const axial = head * tail;
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1);
      const radial = Math.pow(Math.sin(u * Math.PI), 1.5);
      const a = Math.min(1.0, axial * radial * 1.35);
      const idx = (y * width + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, width, length, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// Custom HDR Bloom-Ready ShaderMaterials
// ============================================================================
function createRibbonShaderMaterial(coreHex, glowHex, tailHex, intensity = 2.5) {
  return new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uCoreColor: { value: new THREE.Color(coreHex) },
      uGlowColor: { value: new THREE.Color(glowHex) },
      uTailColor: { value: new THREE.Color(tailHex) },
      uIntensity: { value: intensity },
      uTime: { value: 0 },
    },
    vertexShader: `
      attribute float aAlpha;
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        vUv = uv;
        vAlpha = aAlpha;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uGlowColor;
      uniform vec3 uTailColor;
      uniform float uIntensity;
      uniform float uTime;
      varying vec2 vUv;
      varying float vAlpha;

      void main() {
        float across = sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265);
        float core = pow(across, 5.2);
        float glow = pow(across, 1.18);

        float along = clamp(vUv.y, 0.0, 1.0);
        float headRamp = smoothstep(0.0, 0.03, along);
        float tailFade = pow(1.0 - along, 1.65);
        float energyWave = 0.88 + 0.12 * sin(along * 20.0 - uTime * 28.0);

        vec3 neonBody = mix(uGlowColor, uTailColor, smoothstep(0.12, 0.92, along));
        vec3 hdrCol = (neonBody * glow + uCoreColor * core * (1.0 - along * 0.5)) * (uIntensity * energyWave);

        float alpha = clamp(glow * headRamp * tailFade * vAlpha, 0.0, 1.0);
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(hdrCol, alpha);
      }
    `,
  });
}

function createExhaustPlumeMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 2.6 },
      uColorMode: { value: 0.0 }, // 0 = moto (cyan-blue -> gold-orange), 1 = supercar (blue-violet -> incandescent gold-orange)
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uIntensity;
      uniform float uColorMode;
      varying vec2 vUv;

      void main() {
        float along = clamp(vUv.y, 0.0, 1.0);
        float across = sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265);

        // Supersonic Mach shock-diamonds pulsing down the exhaust jet
        float shock = 0.72 + 0.28 * max(0.0, sin(along * 24.0 - uTime * 68.0));
        float flicker = 0.86 + 0.14 * sin(uTime * 91.0 + along * 11.0);

        // Nozzle plasma (Blue-Cyan / Blue-Violet) -> Mid Gold -> Tip Blazing Orange
        vec3 rootCyan = vec3(0.14, 0.92, 1.35);
        vec3 rootViolet = vec3(0.56, 0.28, 1.42);
        vec3 nozzleCol = mix(rootCyan, mix(rootCyan, rootViolet, 0.58), uColorMode);
        vec3 midGold = vec3(1.45, 1.02, 0.24);
        vec3 tipOrange = vec3(1.38, 0.36, 0.05);

        vec3 flameCol = mix(nozzleCol, midGold, smoothstep(0.14, 0.56, along));
        flameCol = mix(flameCol, tipOrange, smoothstep(0.52, 0.96, along));

        // White-hot plasma core near exhaust port
        float hotCore = (1.0 - smoothstep(0.0, 0.45, along)) * pow(across, 2.6);
        flameCol += vec3(0.95, 0.98, 1.15) * hotCore * 0.85;

        float tipFade = pow(1.0 - along, 1.28);
        float edgeSoft = pow(across, 0.75);
        float alpha = clamp(tipFade * edgeSoft * shock * flicker, 0.0, 1.0);
        if (alpha < 0.008) discard;

        gl_FragColor = vec4(flameCol * uIntensity * shock, alpha);
      }
    `,
  });
}

function createNozzleFlareMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uCoreColor: { value: new THREE.Color(0x9ffcff) },
      uRimColor: { value: new THREE.Color(0xff941a) },
      uIntensity: { value: 2.8 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uRimColor;
      uniform float uIntensity;
      varying vec2 vUv;
      void main() {
        float r = length((vUv - vec2(0.5)) * 2.0);
        if (r > 1.0) discard;
        float core = exp(-r * r * 6.5);
        float halo = pow(1.0 - r, 2.1);
        vec3 col = (uCoreColor * core + uRimColor * halo * 0.65) * uIntensity;
        float alpha = clamp(halo * 0.95, 0.0, 1.0);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

function createShockwaveMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uColorInner: { value: new THREE.Color(0x18f0ff) },
      uColorOuter: { value: new THREE.Color(0xffc83d) },
      uProgress: { value: 0.0 },
      uIntensity: { value: 2.6 },
      uRingWidth: { value: 0.16 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColorInner;
      uniform vec3 uColorOuter;
      uniform float uProgress;
      uniform float uIntensity;
      uniform float uRingWidth;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - vec2(0.5)) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float outerRim = exp(-pow((r - 0.89) / max(0.025, uRingWidth * 0.34), 2.0));
        float innerRadius = max(0.45, 0.72 - uProgress * 0.14);
        float innerWave = exp(-pow((r - innerRadius) / max(0.02, uRingWidth * 0.24), 2.0)) * 0.28;

        float ang = atan(p.y, p.x);
        float harmonic = 0.88 + 0.12 * sin(ang * 8.0 + uProgress * 16.0);
        float fade = pow(1.0 - clamp(uProgress, 0.0, 1.0), 1.65);

        float alpha = clamp((outerRim + innerWave) * harmonic * fade * 0.56, 0.0, 0.72);
        if (alpha < 0.008) discard;

        vec3 col = mix(uColorInner, uColorOuter, smoothstep(0.55, 0.94, r)) * (uIntensity * 0.52);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

function createLightningArcMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uColor: { value: new THREE.Color(0x18f4ff) },
      uCoreColor: { value: new THREE.Color(0xfff7d6) },
      uOpacity: { value: 1.0 },
      uIntensity: { value: 3.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform vec3 uCoreColor;
      uniform float uOpacity;
      uniform float uIntensity;
      varying vec2 vUv;

      void main() {
        float across = sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265);
        float along = sin(clamp(vUv.y, 0.0, 1.0) * 3.14159265);
        float tipTaper = pow(along, 0.45);
        float core = pow(across, 4.5);
        float aura = pow(across, 1.15);

        vec3 col = (uColor * aura + uCoreColor * core * 0.95) * uIntensity;
        float alpha = clamp(aura * tipTaper * uOpacity, 0.0, 1.0);
        if (alpha < 0.006) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

// Build crossed-blade + open-cone geometry for volumetric 3D exhaust flames
// Base is at (0,0,0) with uv.y = 0; flame tip extends to (0,0,+1) with uv.y = 1.
function createExhaustPlumeGeometry() {
  const cone = new THREE.ConeGeometry(0.16, 1.0, 14, 1, true);
  cone.translate(0, 0.5, 0);
  cone.rotateX(Math.PI * 0.5);
  return cone;
}

function createCrossFinPlumeGeometry() {
  const positions = new Float32Array([
    // Horizontal fin (z: 0 -> 1)
    -0.18, 0.0, 0.0,   0.18, 0.0, 0.0,   0.04, 0.0, 1.0,
    -0.18, 0.0, 0.0,   0.04, 0.0, 1.0,  -0.04, 0.0, 1.0,
    // Vertical fin (z: 0 -> 1)
    0.0, -0.18, 0.0,   0.0,  0.18, 0.0,  0.0,  0.04, 1.0,
    0.0, -0.18, 0.0,   0.0,  0.04, 1.0,  0.0, -0.04, 1.0,
  ]);
  const uvs = new Float32Array([
    0, 0,  1, 0,  0.62, 1,
    0, 0,  0.62, 1,  0.38, 1,
    0, 0,  1, 0,  0.62, 1,
    0, 0,  0.62, 1,  0.38, 1,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  return geo;
}

// Crossed 3D aerodynamic streak geometry aligned along Z (-0.5 .. +0.5)
function createWindBladeGeometry() {
  const positions = new Float32Array([
    // Fin A
    -0.5, 0.0, -0.5,   0.5, 0.0, -0.5,   0.5, 0.0, 0.5,
    -0.5, 0.0, -0.5,   0.5, 0.0,  0.5,  -0.5, 0.0, 0.5,
    // Fin B (orthogonal)
    0.0, -0.5, -0.5,   0.0, 0.5, -0.5,   0.0, 0.5, 0.5,
    0.0, -0.5, -0.5,   0.0, 0.5,  0.5,   0.0, -0.5, 0.5,
  ]);
  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  return geo;
}

// ============================================================================
// Main Factory: createVfxSystem(scene, options)
// ============================================================================
export function createVfxSystem(scene, options = {}) {
  if (!scene || typeof scene.add !== "function") {
    throw new Error("createVfxSystem(scene): valid THREE.Scene is required.");
  }

  const defaultCamera =
    options && options.isCamera ? options : (options && options.camera) || null;

  const vfxGroup = new THREE.Group();
  vfxGroup.name = "XiaoheiVfxSystem";
  scene.add(vfxGroup);

  const disposables = [];
  const trackDisposable = (res) => {
    if (res) disposables.push(res);
    return res;
  };

  let elapsed = 0;
  let lastPlayerX = 0;
  let lastPlayerY = 0;
  let lastPlayerZ = 0;
  let lastPlayerSpeed = BASE_RUN_SPEED;
  let hasPrevPos = false;
  let exhaustSparkAccum = 0;

  // --------------------------------------------------------------------------
  // 1. RibbonTrails (跑车/重机霓虹尾灯流光丝带 — 动态 BufferGeometry + Additive)
  // --------------------------------------------------------------------------
  // 4 Pooled Ribbons:
  // [0, 1]: Left & Right Primary Taillight Crimson-Scarlet Long-Exposure Ribbons
  // [2, 3]: Left & Right Secondary Nitro Cyan-Blue Diffuser / Combo Streamers
  const ribbons = [];

  for (let rIdx = 0; rIdx < RIBBON_COUNT; rIdx++) {
    const isPrimaryRed = rIdx < 2;
    const vertCount = RIBBON_NODES * 2;
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const alphas = new Float32Array(vertCount);
    const indices = new Uint16Array((RIBBON_NODES - 1) * 6);

    for (let i = 0; i < RIBBON_NODES; i++) {
      const v = i / (RIBBON_NODES - 1);
      uvs[i * 4 + 0] = 0.0;
      uvs[i * 4 + 1] = v;
      uvs[i * 4 + 2] = 1.0;
      uvs[i * 4 + 3] = v;
    }

    let ptr = 0;
    for (let i = 0; i < RIBBON_NODES - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices[ptr++] = a;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = d;
      indices[ptr++] = c;
    }

    const geo = trackDisposable(new THREE.BufferGeometry());
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const alphaAttr = new THREE.BufferAttribute(alphas, 1);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);

    geo.setAttribute("position", posAttr);
    geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute("aAlpha", alphaAttr);
    geo.setIndex(new THREE.BufferAttribute(indices, 1));

    const mat = trackDisposable(
      isPrimaryRed
        ? createRibbonShaderMaterial(0xfff0e6, 0xff1438, 0xd6006e, 2.75)
        : createRibbonShaderMaterial(0xe8ffff, 0x00e5ff, 0x2962ff, 2.35)
    );

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 12;
    mesh.visible = false;
    vfxGroup.add(mesh);

    ribbons.push({
      mesh,
      geo,
      mat,
      posAttr,
      alphaAttr,
      spineX: new Float32Array(RIBBON_NODES),
      spineY: new Float32Array(RIBBON_NODES),
      spineZ: new Float32Array(RIBBON_NODES),
      spineAlpha: new Float32Array(RIBBON_NODES),
      halfWidth: isPrimaryRed ? 0.075 : 0.048,
      sampleAccum: 0.0,
      initialized: false,
      sideSign: rIdx % 2 === 0 ? -1 : 1,
      isPrimaryRed,
    });
  }

  function primeRibbonAt(ribbon, x, y, z) {
    for (let i = 0; i < RIBBON_NODES; i++) {
      ribbon.spineX[i] = x;
      ribbon.spineY[i] = y;
      ribbon.spineZ[i] = z + i * 0.012;
      ribbon.spineAlpha[i] = 0.0;
    }
    ribbon.sampleAccum = 0.0;
    ribbon.initialized = true;
  }

  function stepRibbon(ribbon, dt, emitActive, headX, headY, headZ, targetHalfWidth, emitAlpha, flowSpeed, camX, camY, camZ) {
    if (!ribbon.initialized) {
      if (!emitActive) {
        ribbon.mesh.visible = false;
        return;
      }
      primeRibbonAt(ribbon, headX, headY, headZ);
    }

    ribbon.halfWidth += (targetHalfWidth - ribbon.halfWidth) * Math.min(1.0, dt * 14.0);

    // 1. Frame-rate independent continuous advection & decay on all historical spine nodes
    const dz = flowSpeed * dt;
    const decayRate = emitActive ? 0.55 : 6.2;
    const decay = Math.exp(-decayRate * dt);

    for (let i = 1; i < RIBBON_NODES; i++) {
      ribbon.spineY[i] += dt * 0.04;
      ribbon.spineZ[i] += dz;
      ribbon.spineAlpha[i] *= decay;
    }

    // 2. Fixed-cadence (~90 Hz = 0.011s) waypoint commit so 60Hz and 120Hz ProMotion
    //    displays render the exact same 3.8m S-curve trail length & curvature
    const SAMPLE_STEP = 0.011;
    ribbon.sampleAccum += dt;
    if (ribbon.sampleAccum >= SAMPLE_STEP) {
      ribbon.sampleAccum = Math.min(SAMPLE_STEP, ribbon.sampleAccum - SAMPLE_STEP);
      for (let i = RIBBON_NODES - 1; i >= 2; i--) {
        ribbon.spineX[i] = ribbon.spineX[i - 1];
        ribbon.spineY[i] = ribbon.spineY[i - 1];
        ribbon.spineZ[i] = ribbon.spineZ[i - 1];
        ribbon.spineAlpha[i] = ribbon.spineAlpha[i - 1];
      }
      if (emitActive) {
        ribbon.spineX[1] = headX;
        ribbon.spineY[1] = headY;
        ribbon.spineZ[1] = headZ;
        ribbon.spineAlpha[1] = emitAlpha;
      } else {
        ribbon.spineX[1] = ribbon.spineX[0];
        ribbon.spineY[1] = ribbon.spineY[0];
        ribbon.spineZ[1] = ribbon.spineZ[0];
        ribbon.spineAlpha[1] = 0.0;
      }
    }

    // 3. Live head [0] always locks onto exact taillight world anchor every single frame (zero gap)
    if (emitActive) {
      ribbon.spineX[0] = headX;
      ribbon.spineY[0] = headY;
      ribbon.spineZ[0] = headZ;
      ribbon.spineAlpha[0] = emitAlpha;
    } else {
      ribbon.spineY[0] += dt * 0.04;
      ribbon.spineZ[0] += dz;
      ribbon.spineAlpha[0] = 0.0;
    }

    // Check if any node still carries visible energy
    let maxAlpha = 0.0;
    for (let i = 0; i < RIBBON_NODES; i++) {
      if (ribbon.spineAlpha[i] > maxAlpha) maxAlpha = ribbon.spineAlpha[i];
    }
    if (maxAlpha < 0.005) {
      ribbon.mesh.visible = false;
      ribbon.initialized = false;
      return;
    }

    ribbon.mesh.visible = true;
    const posArr = ribbon.posAttr.array;
    const alphaArr = ribbon.alphaAttr.array;

    for (let i = 0; i < RIBBON_NODES; i++) {
      const px = ribbon.spineX[i];
      const py = ribbon.spineY[i];
      const pz = ribbon.spineZ[i];

      const iPrev = i > 0 ? i - 1 : 0;
      const iNext = i < RIBBON_NODES - 1 ? i + 1 : RIBBON_NODES - 1;
      _tan.set(
        ribbon.spineX[iNext] - ribbon.spineX[iPrev],
        ribbon.spineY[iNext] - ribbon.spineY[iPrev],
        ribbon.spineZ[iNext] - ribbon.spineZ[iPrev]
      );
      if (_tan.lengthSq() < 1e-6) {
        _tan.set(0, 0, 1);
      } else {
        _tan.normalize();
      }

      _toCam.set(camX - px, camY - py, camZ - pz);
      if (_toCam.lengthSq() < 1e-6) {
        _toCam.set(0, 1, 0);
      } else {
        _toCam.normalize();
      }

      _side.crossVectors(_tan, _toCam);
      if (_side.lengthSq() < 1e-6) {
        _side.set(1, 0, 0);
      } else {
        _side.normalize();
      }

      // Taper ribbon width sleekly toward tail & keep cleanly in front of camera near plane
      const t = i / (RIBBON_NODES - 1);
      const widthTaper = ribbon.halfWidth * (1.0 - t * 0.62);
      const camClearanceFade = camZ - pz < 1.15 ? Math.max(0.0, (camZ - pz - 0.35) / 0.8) : 1.0;

      const ox = _side.x * widthTaper;
      const oy = _side.y * widthTaper;
      const oz = _side.z * widthTaper;

      const vBase = i * 6;
      posArr[vBase + 0] = px - ox;
      posArr[vBase + 1] = py - oy;
      posArr[vBase + 2] = pz - oz;
      posArr[vBase + 3] = px + ox;
      posArr[vBase + 4] = py + oy;
      posArr[vBase + 5] = pz + oz;

      const a = ribbon.spineAlpha[i] * camClearanceFade;
      alphaArr[i * 2 + 0] = a;
      alphaArr[i * 2 + 1] = a;
    }

    ribbon.posAttr.needsUpdate = true;
    ribbon.alphaAttr.needsUpdate = true;
  }

  // --------------------------------------------------------------------------
  // 2. ExhaustFlames (双排气管氮气爆燃蓝紫/金橙锥形尾焰)
  // --------------------------------------------------------------------------
  const exhaustConeGeo = trackDisposable(createExhaustPlumeGeometry());
  const exhaustFinGeo = trackDisposable(createCrossFinPlumeGeometry());
  const flareQuadGeo = trackDisposable(new THREE.PlaneGeometry(0.38, 0.38));

  const exhaustPlumeMat = trackDisposable(createExhaustPlumeMaterial());
  const exhaustCoreMat = trackDisposable(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(0.55, 2.4, 3.2),
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
  );
  const nozzleFlareMat = trackDisposable(createNozzleFlareMaterial());

  const exhaustNozzles = [];
  for (let sideSign of [-1, 1]) {
    const rig = new THREE.Group();
    rig.visible = false;

    const outerCone = new THREE.Mesh(exhaustConeGeo, exhaustPlumeMat);
    outerCone.frustumCulled = false;
    outerCone.renderOrder = 13;
    rig.add(outerCone);

    const crossFins = new THREE.Mesh(exhaustFinGeo, exhaustPlumeMat);
    crossFins.frustumCulled = false;
    crossFins.renderOrder = 13;
    rig.add(crossFins);

    const innerCore = new THREE.Mesh(exhaustConeGeo, exhaustCoreMat);
    innerCore.scale.set(0.52, 0.52, 0.48);
    innerCore.frustumCulled = false;
    innerCore.renderOrder = 14;
    rig.add(innerCore);

    const nozzleFlare = new THREE.Mesh(flareQuadGeo, nozzleFlareMat);
    nozzleFlare.position.z = 0.02;
    nozzleFlare.frustumCulled = false;
    nozzleFlare.renderOrder = 14;
    rig.add(nozzleFlare);

    vfxGroup.add(rig);
    exhaustNozzles.push({
      rig,
      outerCone,
      crossFins,
      innerCore,
      nozzleFlare,
      sideSign,
      phaseOffset: sideSign < 0 ? 0.0 : 1.93,
    });
  }

  // --------------------------------------------------------------------------
  // 3A. StarPool — Instanced 3D Faceted Starburst Crystals (0 GC)
  // --------------------------------------------------------------------------
  const starGeo = trackDisposable(new THREE.OctahedronGeometry(0.115, 0));
  const starMat = trackDisposable(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
  );
  const starMesh = new THREE.InstancedMesh(starGeo, starMat, STAR_POOL_SIZE);
  starMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  starMesh.frustumCulled = false;
  starMesh.renderOrder = 13;

  // Prime instanceColor before frame 1 so Three.js compiles USE_INSTANCING_COLOR
  _color.setRGB(0, 0, 0);
  for (let i = 0; i < STAR_POOL_SIZE; i++) {
    starMesh.setMatrixAt(i, _zeroMat4);
    starMesh.setColorAt(i, _color);
  }
  starMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  vfxGroup.add(starMesh);

  const stars = {
    active: new Uint8Array(STAR_POOL_SIZE),
    px: new Float32Array(STAR_POOL_SIZE),
    py: new Float32Array(STAR_POOL_SIZE),
    pz: new Float32Array(STAR_POOL_SIZE),
    vx: new Float32Array(STAR_POOL_SIZE),
    vy: new Float32Array(STAR_POOL_SIZE),
    vz: new Float32Array(STAR_POOL_SIZE),
    rx: new Float32Array(STAR_POOL_SIZE),
    ry: new Float32Array(STAR_POOL_SIZE),
    rz: new Float32Array(STAR_POOL_SIZE),
    vrx: new Float32Array(STAR_POOL_SIZE),
    vry: new Float32Array(STAR_POOL_SIZE),
    vrz: new Float32Array(STAR_POOL_SIZE),
    r: new Float32Array(STAR_POOL_SIZE),
    g: new Float32Array(STAR_POOL_SIZE),
    b: new Float32Array(STAR_POOL_SIZE),
    scale: new Float32Array(STAR_POOL_SIZE),
    gravity: new Float32Array(STAR_POOL_SIZE),
    drag: new Float32Array(STAR_POOL_SIZE),
    age: new Float32Array(STAR_POOL_SIZE),
    maxLife: new Float32Array(STAR_POOL_SIZE),
    cursor: 0,
    liveCount: 0,
  };

  function spawnStar(x, y, z, vx, vy, vz, r, g, b, scale, life, gravity = -12.5, drag = 1.6) {
    let idx = -1;
    for (let step = 0; step < STAR_POOL_SIZE; step++) {
      const candidate = (stars.cursor + step) % STAR_POOL_SIZE;
      if (!stars.active[candidate]) {
        idx = candidate;
        stars.cursor = (candidate + 1) % STAR_POOL_SIZE;
        break;
      }
    }
    if (idx === -1) {
      idx = stars.cursor;
      stars.cursor = (stars.cursor + 1) % STAR_POOL_SIZE;
    } else {
      stars.liveCount++;
    }

    stars.active[idx] = 1;
    stars.px[idx] = x;
    stars.py[idx] = y;
    stars.pz[idx] = z;
    stars.vx[idx] = vx;
    stars.vy[idx] = vy;
    stars.vz[idx] = vz;
    stars.rx[idx] = Math.random() * Math.PI * 2;
    stars.ry[idx] = Math.random() * Math.PI * 2;
    stars.rz[idx] = Math.random() * Math.PI * 2;
    stars.vrx[idx] = (Math.random() - 0.5) * 14.0;
    stars.vry[idx] = (Math.random() - 0.5) * 14.0;
    stars.vrz[idx] = (Math.random() - 0.5) * 14.0;
    stars.r[idx] = r;
    stars.g[idx] = g;
    stars.b[idx] = b;
    stars.scale[idx] = scale;
    stars.gravity[idx] = gravity;
    stars.drag[idx] = drag;
    stars.age[idx] = 0.0;
    stars.maxLife[idx] = Math.max(0.05, life);
  }

  // --------------------------------------------------------------------------
  // 3B. SparkPool — Velocity-Aligned 3D Sparks & Exhaust Embers (0 GC)
  // --------------------------------------------------------------------------
  const sparkGeo = trackDisposable(new THREE.OctahedronGeometry(1.0, 0));
  const sparkMat = trackDisposable(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
  );
  const sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, SPARK_POOL_SIZE);
  sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  sparkMesh.frustumCulled = false;
  sparkMesh.renderOrder = 14;

  for (let i = 0; i < SPARK_POOL_SIZE; i++) {
    sparkMesh.setMatrixAt(i, _zeroMat4);
    sparkMesh.setColorAt(i, _color);
  }
  sparkMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  vfxGroup.add(sparkMesh);

  const sparks = {
    active: new Uint8Array(SPARK_POOL_SIZE),
    bounce: new Uint8Array(SPARK_POOL_SIZE),
    px: new Float32Array(SPARK_POOL_SIZE),
    py: new Float32Array(SPARK_POOL_SIZE),
    pz: new Float32Array(SPARK_POOL_SIZE),
    vx: new Float32Array(SPARK_POOL_SIZE),
    vy: new Float32Array(SPARK_POOL_SIZE),
    vz: new Float32Array(SPARK_POOL_SIZE),
    r0: new Float32Array(SPARK_POOL_SIZE),
    g0: new Float32Array(SPARK_POOL_SIZE),
    b0: new Float32Array(SPARK_POOL_SIZE),
    r1: new Float32Array(SPARK_POOL_SIZE),
    g1: new Float32Array(SPARK_POOL_SIZE),
    b1: new Float32Array(SPARK_POOL_SIZE),
    width: new Float32Array(SPARK_POOL_SIZE),
    lenScale: new Float32Array(SPARK_POOL_SIZE),
    gravity: new Float32Array(SPARK_POOL_SIZE),
    drag: new Float32Array(SPARK_POOL_SIZE),
    age: new Float32Array(SPARK_POOL_SIZE),
    maxLife: new Float32Array(SPARK_POOL_SIZE),
    cursor: 0,
    liveCount: 0,
  };

  function spawnSpark(
    x,
    y,
    z,
    vx,
    vy,
    vz,
    r0,
    g0,
    b0,
    r1,
    g1,
    b1,
    width,
    lenScale,
    life,
    gravity = -19.0,
    drag = 1.8,
    canBounce = 1
  ) {
    let idx = -1;
    for (let step = 0; step < SPARK_POOL_SIZE; step++) {
      const candidate = (sparks.cursor + step) % SPARK_POOL_SIZE;
      if (!sparks.active[candidate]) {
        idx = candidate;
        sparks.cursor = (candidate + 1) % SPARK_POOL_SIZE;
        break;
      }
    }
    if (idx === -1) {
      idx = sparks.cursor;
      sparks.cursor = (sparks.cursor + 1) % SPARK_POOL_SIZE;
    } else {
      sparks.liveCount++;
    }

    sparks.active[idx] = 1;
    sparks.bounce[idx] = canBounce ? 1 : 0;
    sparks.px[idx] = x;
    sparks.py[idx] = y;
    sparks.pz[idx] = z;
    sparks.vx[idx] = vx;
    sparks.vy[idx] = vy;
    sparks.vz[idx] = vz;
    sparks.r0[idx] = r0;
    sparks.g0[idx] = g0;
    sparks.b0[idx] = b0;
    sparks.r1[idx] = r1;
    sparks.g1[idx] = g1;
    sparks.b1[idx] = b1;
    sparks.width[idx] = width;
    sparks.lenScale[idx] = lenScale;
    sparks.gravity[idx] = gravity;
    sparks.drag[idx] = drag;
    sparks.age[idx] = 0.0;
    sparks.maxLife[idx] = Math.max(0.04, life);
  }

  // --------------------------------------------------------------------------
  // 3C. ShockwavePool — Dual-Band HDR Shockwave & Sonic Boom Rings (0 GC)
  // --------------------------------------------------------------------------
  const shockQuadGeo = trackDisposable(new THREE.PlaneGeometry(2.0, 2.0));
  const shockwaves = [];
  for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
    const mat = trackDisposable(createShockwaveMaterial());
    const mesh = new THREE.Mesh(shockQuadGeo, mat);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 11;
    vfxGroup.add(mesh);
    shockwaves.push({
      mesh,
      mat,
      active: false,
      vx: 0,
      vy: 0,
      vz: 0,
      startRadius: 0.3,
      endRadius: 3.0,
      age: 0,
      maxLife: 0.45,
    });
  }
  let shockCursor = 0;

  function spawnShockwave({
    x,
    y,
    z,
    vx = 0,
    vy = 0,
    vz = 0,
    rotX = -Math.PI * 0.5,
    rotY = 0,
    rotZ = 0,
    startRadius = 0.35,
    endRadius = 3.2,
    life = 0.45,
    innerHex = 0x18f0ff,
    outerHex = 0xffc83d,
    intensity = 2.6,
    ringWidth = 0.16,
  }) {
    let slot = null;
    for (let step = 0; step < SHOCKWAVE_POOL_SIZE; step++) {
      const idx = (shockCursor + step) % SHOCKWAVE_POOL_SIZE;
      if (!shockwaves[idx].active) {
        slot = shockwaves[idx];
        shockCursor = (idx + 1) % SHOCKWAVE_POOL_SIZE;
        break;
      }
    }
    if (!slot) {
      slot = shockwaves[shockCursor];
      shockCursor = (shockCursor + 1) % SHOCKWAVE_POOL_SIZE;
    }

    slot.active = true;
    slot.vx = vx;
    slot.vy = Math.min(0.45, vy);
    slot.vz = vz;
    slot.startRadius = Math.min(0.45, startRadius);
    slot.endRadius = Math.min(2.35, endRadius);
    slot.age = 0;
    slot.maxLife = Math.max(0.06, Math.min(0.38, life));

    slot.mat.uniforms.uColorInner.value.setHex(innerHex);
    slot.mat.uniforms.uColorOuter.value.setHex(outerHex);
    slot.mat.uniforms.uIntensity.value = intensity;
    slot.mat.uniforms.uRingWidth.value = ringWidth;
    slot.mat.uniforms.uProgress.value = 0.0;

    // Keep shockwave rings strictly ground-parallel so they never erect a vertical glare disc blocking the road view!
    slot.mesh.position.set(x, Math.min(0.24, y), z);
    slot.mesh.rotation.set(-Math.PI * 0.5, 0, 0);
    slot.mesh.scale.setScalar(slot.startRadius);
    slot.mesh.visible = true;
  }

  // --------------------------------------------------------------------------
  // 3D. SmokePool — Billowing Road Dust & Stumble Smoke Clouds (0 GC)
  // --------------------------------------------------------------------------
  const puffTexture = trackDisposable(createRadialPuffTexture(64));
  const puffGeo = trackDisposable(new THREE.PlaneGeometry(1.0, 1.0));
  const smokes = [];

  for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
    const mat = trackDisposable(
      new THREE.MeshBasicMaterial({
        map: puffTexture,
        color: 0xd9cfc3,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const mesh = new THREE.Mesh(puffGeo, mat);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;
    vfxGroup.add(mesh);

    smokes.push({
      mesh,
      mat,
      active: false,
      px: 0,
      py: 0,
      pz: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      rotZ: 0,
      vRotZ: 0,
      startScale: 0.4,
      endScale: 1.5,
      maxOpacity: 0.52,
      age: 0,
      maxLife: 0.65,
    });
  }
  let smokeCursor = 0;

  function spawnSmokePuff(x, y, z, vx, vy, vz, colorHex, startScale, endScale, maxOpacity, life) {
    let slot = null;
    for (let step = 0; step < SMOKE_POOL_SIZE; step++) {
      const idx = (smokeCursor + step) % SMOKE_POOL_SIZE;
      if (!smokes[idx].active) {
        slot = smokes[idx];
        smokeCursor = (idx + 1) % SMOKE_POOL_SIZE;
        break;
      }
    }
    if (!slot) {
      slot = smokes[smokeCursor];
      smokeCursor = (smokeCursor + 1) % SMOKE_POOL_SIZE;
    }

    slot.active = true;
    slot.px = x;
    slot.py = y;
    slot.pz = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.rotZ = Math.random() * Math.PI * 2;
    slot.vRotZ = (Math.random() - 0.5) * 3.4;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.maxOpacity = maxOpacity;
    slot.age = 0.0;
    slot.maxLife = Math.max(0.1, life);

    slot.mat.color.setHex(colorHex);
    slot.mat.opacity = maxOpacity;
    slot.mesh.position.set(x, y, z);
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.visible = true;
  }

  // --------------------------------------------------------------------------
  // 3E. LightningArcPool — 3D Jagged Cyan-Gold Electric Arcs for Near-Miss (0 GC)
  // --------------------------------------------------------------------------
  const lightningArcs = [];
  for (let i = 0; i < LIGHTNING_POOL_SIZE; i++) {
    const vertCount = LIGHTNING_NODES * 2;
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices = new Uint16Array((LIGHTNING_NODES - 1) * 6);

    for (let n = 0; n < LIGHTNING_NODES; n++) {
      const v = n / (LIGHTNING_NODES - 1);
      uvs[n * 4 + 0] = 0.0;
      uvs[n * 4 + 1] = v;
      uvs[n * 4 + 2] = 1.0;
      uvs[n * 4 + 3] = v;
    }
    let ptr = 0;
    for (let n = 0; n < LIGHTNING_NODES - 1; n++) {
      const a = n * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices[ptr++] = a;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = d;
      indices[ptr++] = c;
    }

    const geo = trackDisposable(new THREE.BufferGeometry());
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("position", posAttr);
    geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));

    const mat = trackDisposable(createLightningArcMaterial());
    const mesh = new THREE.Mesh(geo, mat);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 15;
    vfxGroup.add(mesh);

    lightningArcs.push({
      mesh,
      geo,
      mat,
      posAttr,
      spineX: new Float32Array(LIGHTNING_NODES),
      spineY: new Float32Array(LIGHTNING_NODES),
      spineZ: new Float32Array(LIGHTNING_NODES),
      active: false,
      x0: 0,
      y0: 0,
      z0: 0,
      x1: 0,
      y1: 1,
      z1: 0,
      vzDrift: 0,
      halfWidth: 0.055,
      jitterAmp: 0.16,
      reseedTimer: 0,
      age: 0,
      maxLife: 0.28,
    });
  }
  let lightningCursor = 0;

  function rebuildLightningGeometry(arc, camX, camY, camZ) {
    for (let n = 0; n < LIGHTNING_NODES; n++) {
      const t = n / (LIGHTNING_NODES - 1);
      const envelope = Math.sin(t * Math.PI);
      const jx = n === 0 || n === LIGHTNING_NODES - 1 ? 0 : (Math.random() - 0.5) * 2.0 * arc.jitterAmp * envelope;
      const jy = n === 0 || n === LIGHTNING_NODES - 1 ? 0 : (Math.random() - 0.5) * 1.4 * arc.jitterAmp * envelope;
      const jz = n === 0 || n === LIGHTNING_NODES - 1 ? 0 : (Math.random() - 0.5) * 2.0 * arc.jitterAmp * envelope;

      arc.spineX[n] = arc.x0 + (arc.x1 - arc.x0) * t + jx;
      arc.spineY[n] = Math.max(0.04, arc.y0 + (arc.y1 - arc.y0) * t + jy);
      arc.spineZ[n] = arc.z0 + (arc.z1 - arc.z0) * t + jz;
    }

    const posArr = arc.posAttr.array;
    for (let n = 0; n < LIGHTNING_NODES; n++) {
      const px = arc.spineX[n];
      const py = arc.spineY[n];
      const pz = arc.spineZ[n];
      const nPrev = n > 0 ? n - 1 : 0;
      const nNext = n < LIGHTNING_NODES - 1 ? n + 1 : LIGHTNING_NODES - 1;

      _tan.set(
        arc.spineX[nNext] - arc.spineX[nPrev],
        arc.spineY[nNext] - arc.spineY[nPrev],
        arc.spineZ[nNext] - arc.spineZ[nPrev]
      );
      if (_tan.lengthSq() < 1e-6) _tan.set(0, 1, 0);
      else _tan.normalize();

      _toCam.set(camX - px, camY - py, camZ - pz);
      if (_toCam.lengthSq() < 1e-6) _toCam.set(0, 0, 1);
      else _toCam.normalize();

      _side.crossVectors(_tan, _toCam);
      if (_side.lengthSq() < 1e-6) _side.set(1, 0, 0);
      else _side.normalize();

      const taper = arc.halfWidth * (0.45 + 0.55 * Math.sin((n / (LIGHTNING_NODES - 1)) * Math.PI));
      const vIdx = n * 6;
      posArr[vIdx + 0] = px - _side.x * taper;
      posArr[vIdx + 1] = py - _side.y * taper;
      posArr[vIdx + 2] = pz - _side.z * taper;
      posArr[vIdx + 3] = px + _side.x * taper;
      posArr[vIdx + 4] = py + _side.y * taper;
      posArr[vIdx + 5] = pz + _side.z * taper;
    }
    arc.posAttr.needsUpdate = true;
  }

  function spawnLightningArc(x0, y0, z0, x1, y1, z1, colorHex, halfWidth = 0.06, jitterAmp = 0.17, life = 0.28, vzDrift = 2.5) {
    let arc = null;
    for (let step = 0; step < LIGHTNING_POOL_SIZE; step++) {
      const idx = (lightningCursor + step) % LIGHTNING_POOL_SIZE;
      if (!lightningArcs[idx].active) {
        arc = lightningArcs[idx];
        lightningCursor = (idx + 1) % LIGHTNING_POOL_SIZE;
        break;
      }
    }
    if (!arc) {
      arc = lightningArcs[lightningCursor];
      lightningCursor = (lightningCursor + 1) % LIGHTNING_POOL_SIZE;
    }

    arc.active = true;
    arc.x0 = x0;
    arc.y0 = y0;
    arc.z0 = z0;
    arc.x1 = x1;
    arc.y1 = y1;
    arc.z1 = z1;
    arc.vzDrift = vzDrift;
    arc.halfWidth = halfWidth;
    arc.jitterAmp = jitterAmp;
    arc.reseedTimer = 0.0;
    arc.age = 0.0;
    arc.maxLife = Math.max(0.08, life);

    arc.mat.uniforms.uColor.value.setHex(colorHex);
    arc.mat.uniforms.uOpacity.value = 1.0;
    arc.mat.uniforms.uIntensity.value = 3.2;

    rebuildLightningGeometry(arc, lastPlayerX * 0.52, 3.35 + lastPlayerY * 0.32, 5.5);
    arc.mesh.visible = true;
  }

  // --------------------------------------------------------------------------
  // 4. WindStreaks — 200 km/h 3D Peripheral Aerodynamic Speed Lines (0 GC)
  // --------------------------------------------------------------------------
  const windTex = trackDisposable(createWindStreakTexture(16, 64));
  const windGeo = trackDisposable(createWindBladeGeometry());
  const windMat = trackDisposable(
    new THREE.MeshBasicMaterial({
      map: windTex,
      color: 0xffffff,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
  );
  const windMesh = new THREE.InstancedMesh(windGeo, windMat, WIND_STREAK_COUNT);
  windMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  windMesh.frustumCulled = false;
  windMesh.renderOrder = 11;

  for (let i = 0; i < WIND_STREAK_COUNT; i++) {
    windMesh.setMatrixAt(i, _zeroMat4);
    windMesh.setColorAt(i, _color);
  }
  windMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  vfxGroup.add(windMesh);

  const wind = {
    angle: new Float32Array(WIND_STREAK_COUNT),
    radiusX: new Float32Array(WIND_STREAK_COUNT),
    radiusY: new Float32Array(WIND_STREAK_COUNT),
    z: new Float32Array(WIND_STREAK_COUNT),
    baseLen: new Float32Array(WIND_STREAK_COUNT),
    speedMult: new Float32Array(WIND_STREAK_COUNT),
    tintKind: new Uint8Array(WIND_STREAK_COUNT),
  };

  function randomizeWindSlot(i, zSpread = true) {
    // Distribute around peripheral viewport tunnel (left/right edges + upper sky arch)
    // avoiding central lane view
    const angle = Math.random() * Math.PI * 2;
    wind.angle[i] = angle;
    wind.radiusX[i] = 4.6 + Math.random() * 4.6;
    wind.radiusY[i] = 2.45 + Math.random() * 2.8;
    wind.z[i] = zSpread ? -30.0 + Math.random() * 36.0 : -26.0 - Math.random() * 14.0;
    wind.baseLen[i] = 1.6 + Math.random() * 2.0;
    wind.speedMult[i] = 1.55 + Math.random() * 0.75;
    wind.tintKind[i] = i % 5; // 0-2 ice-cyan/white, 3 gold, 4 neon-crimson accent in car mode
  }

  for (let i = 0; i < WIND_STREAK_COUNT; i++) {
    randomizeWindSlot(i, true);
  }

  // --------------------------------------------------------------------------
  // Coordinate & State Extraction Helpers
  // --------------------------------------------------------------------------
  function resolvePos(pos, defaultY = 0.6) {
    if (!pos) {
      return _vec3A.set(lastPlayerX, lastPlayerY + defaultY, lastPlayerZ);
    }
    if (Array.isArray(pos)) {
      return _vec3A.set(
        Number.isFinite(pos[0]) ? pos[0] : lastPlayerX,
        Number.isFinite(pos[1]) ? pos[1] : defaultY,
        Number.isFinite(pos[2]) ? pos[2] : lastPlayerZ
      );
    }
    const src = pos.isObject3D && pos.position ? pos.position : pos;
    return _vec3A.set(
      Number.isFinite(src.x) ? src.x : lastPlayerX,
      Number.isFinite(src.y) ? src.y : defaultY,
      Number.isFinite(src.z) ? src.z : lastPlayerZ
    );
  }

  function extractState(stateInfo, dt) {
    const raw = stateInfo || {};
    const st = raw.state || raw;
    const pg = raw.playerGroup || raw.player || null;
    const posObj = raw.playerPos || raw.position || raw.pos || (pg && pg.position) || null;

    const px = Number.isFinite(posObj?.x) ? posObj.x : Number.isFinite(st.x) ? st.x : lastPlayerX;
    const py = Number.isFinite(posObj?.y) ? posObj.y : Number.isFinite(st.y) ? st.y : lastPlayerY;
    const pz = Number.isFinite(posObj?.z) ? posObj.z : Number.isFinite(st.z) ? st.z : 0.0;

    const rotObj = raw.playerRot || raw.rotation || (pg && pg.rotation) || null;
    const pitch = Number.isFinite(raw.pitch) ? raw.pitch : Number.isFinite(rotObj?.x) ? rotObj.x : 0.0;
    const yaw = Number.isFinite(raw.yaw) ? raw.yaw : Number.isFinite(rotObj?.y) ? rotObj.y : 0.0;

    let roll = 0.0;
    if (Number.isFinite(raw.bankAngle)) {
      roll = raw.bankAngle;
    } else if (Number.isFinite(raw.roll)) {
      roll = raw.roll;
    } else if (Number.isFinite(rotObj?.z)) {
      roll = rotObj.z;
    } else if (hasPrevPos && dt > 0.0005) {
      const lateralVel = (px - lastPlayerX) / dt;
      roll = Math.max(-0.32, Math.min(0.32, -lateralVel * 0.022));
    }

    const vt = raw.vehicleType ?? st.vehicleType ?? raw.vehicle ?? st.vehicle ?? "none";
    let vehicleType = "none";
    if (vt === "car" || vt === "car_convertible" || vt === "car_sports" || raw.isCar === true) {
      vehicleType = "car";
    } else if (vt === "motorcycle" || vt === "moto" || vt === "bike" || (raw.isRiding && !raw.isCar)) {
      vehicleType = "motorcycle";
    }

    const speed = Number.isFinite(raw.speed)
      ? raw.speed
      : Number.isFinite(st.speed)
      ? st.speed
      : BASE_RUN_SPEED;
    const combo = Number.isFinite(raw.combo) ? raw.combo : Number.isFinite(st.combo) ? st.combo : 0;
    const phase = raw.phase ?? st.phase ?? "playing";
    const isPlaying = phase === "playing";

    const cam = raw.camera || defaultCamera || null;
    const camX = cam && Number.isFinite(cam.position?.x) ? cam.position.x : px * 0.52;
    const camY = cam && Number.isFinite(cam.position?.y) ? cam.position.y : 3.35 + py * 0.32;
    const camZ =
      cam && Number.isFinite(cam.position?.z)
        ? cam.position.z
        : vehicleType !== "none"
        ? 5.95
        : 5.3;

    return {
      px,
      py,
      pz,
      pitch,
      yaw,
      roll,
      vehicleType,
      speed,
      combo,
      isPlaying,
      camX,
      camY,
      camZ,
    };
  }

  function localToPlayerWorld(lx, ly, lz, px, py, pz, quat, out) {
    out.set(lx, ly, lz).applyQuaternion(quat);
    out.x += px;
    out.y += py;
    out.z += pz;
    return out;
  }

  // --------------------------------------------------------------------------
  // 5. Public Burst Emitters (100% Pooled, 0 GC)
  // --------------------------------------------------------------------------

  /**
   * 拾取可乐/鸡翅/汉堡：璀璨鎏金与翠绿星芒粒子 + 向上升腾的双层发光光环波纹
   */
  function emitFoodPickup(pos, foodKind = "burger", combo = 1) {
    const p = resolvePos(pos, 0.58);
    const x = p.x;
    const y = Math.max(0.18, p.y);
    const z = p.z;
    const safeCombo = Math.max(1, Number(combo) || 1);
    const count = Math.min(44, 22 + safeCombo * 3);

    // Ascending dual luminous Shockwave Halo Rings
    spawnShockwave({
      x,
      y: Math.max(0.12, y - 0.16),
      z,
      vy: 2.35,
      vz: lastPlayerSpeed * 0.12,
      rotX: -Math.PI * 0.5,
      startRadius: 0.28,
      endRadius: 2.15 + Math.min(0.95, safeCombo * 0.14),
      life: 0.52,
      innerHex: 0x18f5a8, // Emerald Jade
      outerHex: 0xffd15c, // Burnished Gold
      intensity: 2.65,
      ringWidth: 0.17,
    });

    spawnShockwave({
      x,
      y: y + 0.08,
      z,
      vy: 3.45,
      vz: lastPlayerSpeed * 0.1,
      rotX: -Math.PI * 0.5,
      startRadius: 0.18,
      endRadius: 1.48 + Math.min(0.7, safeCombo * 0.1),
      life: 0.42,
      innerHex: 0xffe484,
      outerHex: 0x14e89a,
      intensity: 2.35,
      ringWidth: 0.14,
    });

    // Radiant Gold + Emerald 3D Starburst Crystals
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const radialSpd = 2.4 + Math.random() * 4.6;
      const vx = Math.cos(ang) * radialSpd;
      const vy = 3.2 + Math.random() * 5.6;
      const vz = Math.sin(ang) * radialSpd + lastPlayerSpeed * 0.08;

      const isEmerald = i % 3 === 0 || (foodKind === "cola" && i % 2 === 0);
      let r, g, b;
      if (isEmerald) {
        // Gleaming Emerald Jade
        r = 0.26;
        g = 2.65;
        b = 1.52;
      } else if (foodKind === "wing" && i % 4 === 1) {
        // Roasted Amber-Gold
        r = 2.95;
        g = 1.62;
        b = 0.32;
      } else {
        // Imperial Burnished Gold
        r = 2.85;
        g = 2.18;
        b = 0.48;
      }

      const scale = 0.78 + Math.random() * 0.65;
      spawnStar(x, y, z, vx, vy, vz, r, g, b, scale, 0.48 + Math.random() * 0.26, -11.5, 1.8);
    }

    // Soaring golden-emerald velocity streaks
    const streakCount = Math.min(20, 10 + safeCombo * 2);
    for (let i = 0; i < streakCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rSpd = 1.8 + Math.random() * 4.2;
      const isGold = i % 2 === 0;
      spawnSpark(
        x,
        y,
        z,
        Math.cos(ang) * rSpd,
        4.2 + Math.random() * 5.8,
        Math.sin(ang) * rSpd,
        isGold ? 3.1 : 0.35,
        isGold ? 2.45 : 2.85,
        isGold ? 0.75 : 1.75,
        2.5,
        1.7,
        0.25,
        0.042,
        0.30,
        0.34 + Math.random() * 0.18,
        -13.5,
        2.1,
        0
      );
    }
  }

  /**
   * 跨上铁骑/超跑瞬间：地面青金色音爆扩散光环（Sonic Boom Ring）+ 冲天电光火花 + 环身电弧
   */
  function emitVehicleMount(pos, isCar = false) {
    const carMode = isCar === true || isCar === "car" || isCar === "car_convertible";
    const p = resolvePos(pos, 0.12);
    const x = p.x;
    const y = Math.max(0.06, p.y);
    const z = p.z;

    // 1. Massive Ground Sonic Boom Ring
    spawnShockwave({
      x,
      y: 0.06,
      z,
      vy: 0.05,
      rotX: -Math.PI * 0.5,
      startRadius: 0.45,
      endRadius: carMode ? 7.2 : 5.6,
      life: carMode ? 0.56 : 0.48,
      innerHex: 0x18f4ff, // Electric Cyan
      outerHex: 0xffc42e, // Royal Sonic Gold
      intensity: 3.3,
      ringWidth: 0.19,
    });

    // 2. Elevated Secondary Sonic Halo + Angled Mach Cone Ring
    spawnShockwave({
      x,
      y: 0.48,
      z,
      vy: 1.85,
      rotX: -Math.PI * 0.5,
      startRadius: 0.32,
      endRadius: carMode ? 4.6 : 3.7,
      life: 0.42,
      innerHex: 0xfff0a6,
      outerHex: 0x00e5ff,
      intensity: 2.95,
      ringWidth: 0.15,
    });

    spawnShockwave({
      x,
      y: 0.72,
      z: z + 0.15,
      vz: 3.2,
      rotX: -0.22,
      startRadius: 0.30,
      endRadius: carMode ? 3.5 : 2.8,
      life: 0.36,
      innerHex: 0x18f4ff,
      outerHex: 0xffb800,
      intensity: 2.85,
      ringWidth: 0.16,
    });

    // 3. Skyward Electric Sparks Fountain (冲天电光火花)
    const sparkCount = carMode ? 62 : 46;
    for (let i = 0; i < sparkCount; i++) {
      const ang = (i / sparkCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const isSkyPillar = i % 3 !== 0;
      const rSpd = isSkyPillar ? 1.4 + Math.random() * 3.8 : 5.2 + Math.random() * 6.5;
      const vy = isSkyPillar ? 7.8 + Math.random() * 9.5 : 2.8 + Math.random() * 4.5;
      const isCyan = i % 2 === 0;

      spawnSpark(
        x + Math.cos(ang) * 0.42,
        y + 0.15,
        z + Math.sin(ang) * 0.55,
        Math.cos(ang) * rSpd,
        vy,
        Math.sin(ang) * rSpd + 1.5,
        isCyan ? 0.45 : 3.4,
        isCyan ? 2.95 : 2.55,
        isCyan ? 3.6 : 0.75,
        isCyan ? 0.15 : 2.8,
        isCyan ? 1.65 : 1.35,
        isCyan ? 3.2 : 0.2,
        0.048,
        0.42,
        0.38 + Math.random() * 0.26,
        -18.5,
        1.6,
        1
      );
    }

    // Celebratory 3D star crystals
    const starCount = carMode ? 24 : 18;
    for (let i = 0; i < starCount; i++) {
      const ang = (i / starCount) * Math.PI * 2;
      const spd = 3.5 + Math.random() * 4.5;
      const isCyan = i % 2 === 0;
      spawnStar(
        x,
        y + 0.45,
        z,
        Math.cos(ang) * spd,
        4.5 + Math.random() * 5.2,
        Math.sin(ang) * spd,
        isCyan ? 0.35 : 3.0,
        isCyan ? 2.75 : 2.25,
        isCyan ? 3.4 : 0.5,
        0.95 + Math.random() * 0.55,
        0.48 + Math.random() * 0.22,
        -14.0,
        1.7
      );
    }

    // Crackling skyward electric lightning arcs framing the newly mounted vehicle
    const halfSpan = carMode ? 0.62 : 0.42;
    for (const sx of [-1, 1]) {
      spawnLightningArc(
        x + sx * halfSpan,
        0.12,
        z - 0.35,
        x + sx * (halfSpan * 1.35),
        1.85,
        z + 0.45,
        sx < 0 ? 0x18f4ff : 0xffd15c,
        0.068,
        0.21,
        0.32,
        2.2
      );
    }
  }

  /**
   * 无敌载具撞飞恶犬/路障瞬间：金属撞击火星四溅 + 冲击波圈
   */
  function emitObstacleSmash(pos) {
    const p = resolvePos(pos, 0.68);
    const x = p.x;
    const y = Math.max(0.28, p.y);
    const z = p.z;

    // Camera-angled Kinetic Impact Shockwave Ring
    spawnShockwave({
      x,
      y,
      z,
      vz: 3.5,
      rotX: -0.26,
      rotY: (Math.random() - 0.5) * 0.32,
      startRadius: 0.32,
      endRadius: 4.35,
      life: 0.36,
      innerHex: 0xfff3c4, // White-hot steel flash
      outerHex: 0xff7b1c, // Molten orange-gold impact rim
      intensity: 3.25,
      ringWidth: 0.18,
    });

    // Ground secondary pressure ring
    spawnShockwave({
      x,
      y: 0.07,
      z,
      rotX: -Math.PI * 0.5,
      startRadius: 0.4,
      endRadius: 3.6,
      life: 0.32,
      innerHex: 0x18e8ff,
      outerHex: 0xff9d2e,
      intensity: 2.5,
      ringWidth: 0.15,
    });

    // High-velocity Metallic Impact Sparks (bouncing off asphalt!)
    for (let i = 0; i < 46; i++) {
      const ang = Math.random() * Math.PI * 2;
      const elev = -0.15 + Math.random() * 1.15;
      const spd = 6.0 + Math.random() * 11.5;
      const vx = Math.cos(ang) * spd;
      const vy = Math.sin(elev) * spd + 3.2;
      const vz = Math.sin(ang) * spd * 0.85 + 2.5;

      const isCyanArc = i % 5 === 0;
      spawnSpark(
        x,
        y,
        z,
        vx,
        vy,
        vz,
        isCyanArc ? 0.55 : 3.6,
        isCyanArc ? 2.9 : 2.85,
        isCyanArc ? 3.5 : 1.45,
        isCyanArc ? 0.18 : 3.0,
        isCyanArc ? 1.5 : 0.78,
        isCyanArc ? 2.8 : 0.08,
        0.046,
        0.44,
        0.34 + Math.random() * 0.26,
        -24.0,
        1.45,
        1
      );
    }

    // Tumbling molten-gold & cyan metallic shards
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2 + Math.random() * 0.3;
      const spd = 4.2 + Math.random() * 6.4;
      const isSteelCyan = i % 3 === 0;
      spawnStar(
        x,
        y,
        z,
        Math.cos(ang) * spd,
        3.5 + Math.random() * 5.8,
        Math.sin(ang) * spd,
        isSteelCyan ? 0.45 : 3.1,
        isSteelCyan ? 2.6 : 1.45,
        isSteelCyan ? 3.3 : 0.25,
        0.85 + Math.random() * 0.65,
        0.38 + Math.random() * 0.22,
        -19.0,
        1.5
      );
    }
  }

  /**
   * 踩坑或撞到恶犬/坏猫：警示绯红冲击碎片 + 路面扬尘烟雾团
   */
  function emitStumbleImpact(pos) {
    const p = resolvePos(pos, 0.46);
    const x = p.x;
    const y = Math.max(0.15, p.y);
    const z = p.z;

    // Warning Crimson Ground Tremor Ring
    spawnShockwave({
      x,
      y: 0.07,
      z,
      vz: lastPlayerSpeed * 0.22,
      rotX: -Math.PI * 0.5,
      startRadius: 0.3,
      endRadius: 3.1,
      life: 0.42,
      innerHex: 0xff2a3c,
      outerHex: 0xff7b29,
      intensity: 2.75,
      ringWidth: 0.18,
    });

    // Warning Crimson Impact Shards (警示绯红冲击碎片)
    for (let i = 0; i < 28; i++) {
      const ang = (i / 28) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
      const spd = 2.8 + Math.random() * 5.6;
      const isAmber = i % 4 === 0;
      spawnStar(
        x,
        y,
        z,
        Math.cos(ang) * spd,
        2.8 + Math.random() * 5.0,
        Math.sin(ang) * spd + 2.2,
        isAmber ? 2.9 : 3.15,
        isAmber ? 0.95 : 0.22,
        isAmber ? 0.18 : 0.32,
        0.85 + Math.random() * 0.65,
        0.44 + Math.random() * 0.26,
        -16.5,
        1.85
      );
    }

    // Crimson scatter sparks
    for (let i = 0; i < 22; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 3.6 + Math.random() * 6.8;
      spawnSpark(
        x,
        y,
        z,
        Math.cos(ang) * spd,
        2.5 + Math.random() * 4.6,
        Math.sin(ang) * spd + 2.0,
        3.3,
        0.45,
        0.38,
        2.2,
        0.12,
        0.18,
        0.044,
        0.34,
        0.32 + Math.random() * 0.18,
        -20.0,
        1.9,
        1
      );
    }

    // Billowing Road Dust & Smoke Clouds (路面扬尘烟雾团)
    const dustPalette = [0xd8cec0, 0xbab3a9, 0xe3d6c3, 0x9ea5b3];
    for (let i = 0; i < 13; i++) {
      const ang = (i / 13) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const rDist = 0.18 + Math.random() * 0.45;
      const rSpd = 1.1 + Math.random() * 2.5;
      spawnSmokePuff(
        x + Math.cos(ang) * rDist,
        0.18 + Math.random() * 0.36,
        z + Math.sin(ang) * rDist,
        Math.cos(ang) * rSpd,
        0.85 + Math.random() * 1.65,
        Math.sin(ang) * rSpd + lastPlayerSpeed * 0.34,
        dustPalette[i % dustPalette.length],
        0.42 + Math.random() * 0.25,
        1.35 + Math.random() * 0.65,
        0.50 + Math.random() * 0.16,
        0.52 + Math.random() * 0.28
      );
    }
  }

  /**
   * 与障碍极限擦肩而过：角色身侧闪过青金色电弧残影
   */
  function emitNearMiss(pos, explicitSide = 0) {
    const p = resolvePos(pos, 0.68);
    const dxFromPlayer = p.x - lastPlayerX;
    const primarySide =
      explicitSide !== 0
        ? Math.sign(explicitSide)
        : Math.abs(dxFromPlayer) > 0.12
        ? Math.sign(dxFromPlayer)
        : 0;

    const sides = primarySide !== 0 ? [primarySide] : [-1, 1];

    for (const side of sides) {
      const flankX = lastPlayerX + side * 0.44;
      const baseY = Math.max(0.08, lastPlayerY);
      const baseZ = lastPlayerZ;

      // 3 Crackling 3D Cyan-Gold Jagged Lightning Arcs wrapping Xiaohei's flank
      spawnLightningArc(
        flankX,
        baseY + 0.12,
        baseZ - 0.38,
        flankX + side * 0.14,
        baseY + 1.28,
        baseZ + 0.48,
        0x18f4ff, // Electric Cyan
        0.068,
        0.18,
        0.28,
        1.85
      );

      spawnLightningArc(
        flankX - side * 0.06,
        baseY + 0.25,
        baseZ + 0.42,
        flankX + side * 0.18,
        baseY + 1.15,
        baseZ - 0.32,
        0xffd15c, // Imperial Gold
        0.056,
        0.16,
        0.25,
        2.15
      );

      spawnLightningArc(
        flankX + side * 0.08,
        baseY + 0.58,
        baseZ - 0.55,
        flankX + side * 0.12,
        baseY + 0.76,
        baseZ + 0.85,
        0x64f7ff,
        0.052,
        0.14,
        0.24,
        2.5
      );

      // Vertical flank slipstream crescent ring
      spawnShockwave({
        x: flankX + side * 0.06,
        y: baseY + 0.68,
        z: baseZ + 0.05,
        vz: 2.4,
        rotX: 0.0,
        rotY: side * Math.PI * 0.42,
        startRadius: 0.22,
        endRadius: 1.55,
        life: 0.28,
        innerHex: 0x18f4ff,
        outerHex: 0xffd15c,
        intensity: 2.9,
        ringWidth: 0.19,
      });

      // Snappy backward-whipping cyan-gold static sparks
      for (let i = 0; i < 16; i++) {
        const isCyan = i % 2 === 0;
        spawnSpark(
          flankX + (Math.random() - 0.5) * 0.18,
          baseY + 0.2 + Math.random() * 0.95,
          baseZ + (Math.random() - 0.5) * 0.5,
          side * (0.8 + Math.random() * 2.8),
          (Math.random() - 0.35) * 3.8,
          4.8 + Math.random() * 8.5,
          isCyan ? 0.38 : 3.2,
          isCyan ? 2.95 : 2.38,
          isCyan ? 3.6 : 0.6,
          0.2,
          1.8,
          2.8,
          0.038,
          0.38,
          0.22 + Math.random() * 0.15,
          -6.0,
          2.2,
          0
        );
      }
    }
  }

  // --------------------------------------------------------------------------
  // Frame Update: update(dt, stateInfo)
  // --------------------------------------------------------------------------
  function update(dt, stateInfo) {
    const safeDt = Number.isFinite(dt) ? Math.min(0.08, Math.max(0.0, dt)) : 1 / 60;
    if (safeDt <= 0) return;

    elapsed += safeDt;
    const s = extractState(stateInfo, safeDt);

    lastPlayerX = s.px;
    lastPlayerY = s.py;
    lastPlayerZ = s.pz;
    lastPlayerSpeed = s.speed;
    hasPrevPos = true;

    _euler.set(s.pitch, s.yaw, s.roll, "XYZ");
    _playerQuat.setFromEuler(_euler);

    // ------------------------------------------------------------------------
    // A. Update Neon Taillight RibbonTrails (跑车/重机/高连击狂奔)
    // ------------------------------------------------------------------------
    const isCar = s.isPlaying && s.vehicleType === "car";
    const isMoto = s.isPlaying && s.vehicleType === "motorcycle";
    const isComboSprint =
      s.isPlaying && s.vehicleType === "none" && (s.combo >= 2 || s.speed >= 22.5);

    // Tuned flow speed keeps a full 0.32s lane-switch S-curve cleanly inside camera frustum
    const ribbonFlowSpeed = isCar ? 12.2 : isMoto ? 11.2 : 9.6;

    for (let rIdx = 0; rIdx < RIBBON_COUNT; rIdx++) {
      const rib = ribbons[rIdx];
      rib.mat.uniforms.uTime.value = elapsed;

      let active = false;
      let lx = 0;
      let ly = 0.42;
      let lz = 0.9;
      let targetHalfW = 0.065;
      let emitAlpha = 0.95;

      if (isCar) {
        active = true;
        if (rib.isPrimaryRed) {
          // Outer Supercar LED Taillight Bar Anchors (Blazing NFS Scarlet-Red)
          lx = rib.sideSign * 0.35;
          ly = 0.45;
          lz = 1.20;
          targetHalfW = 0.082;
          emitAlpha = 0.98;
          rib.mat.uniforms.uIntensity.value = 2.95;
        } else {
          // Inner Aero Diffuser Nitro Streamers (Electric Cyan-Blue)
          lx = rib.sideSign * 0.25;
          ly = 0.22;
          lz = 1.22;
          targetHalfW = 0.052;
          emitAlpha = 0.88;
          rib.mat.uniforms.uIntensity.value = 2.45;
        }
      } else if (isMoto) {
        active = true;
        if (rib.isPrimaryRed) {
          // Cruiser Motorcycle Rear Taillight Bar Anchors (Scarlet-Red)
          lx = rib.sideSign * 0.145;
          ly = 0.50;
          lz = 0.78;
          targetHalfW = 0.062;
          emitAlpha = 0.95;
          rib.mat.uniforms.uIntensity.value = 2.75;
        } else {
          // Twin Exhaust Cyan-Blue Nitro Streamers
          lx = rib.sideSign * 0.185;
          ly = 0.25;
          lz = 0.82;
          targetHalfW = 0.046;
          emitAlpha = 0.84;
          rib.mat.uniforms.uIntensity.value = 2.35;
        }
      } else if (isComboSprint) {
        // High-combo sprint: sleek cyan-blue & scarlet aura ribbons trailing Xiaohei
        const comboStrength = Math.min(
          1.0,
          Math.max((s.combo - 1) * 0.28, (s.speed - 21.5) * 0.2)
        );
        active = !rib.isPrimaryRed || s.combo >= 4;
        lx = rib.sideSign * (rib.isPrimaryRed ? 0.25 : 0.2);
        ly = rib.isPrimaryRed ? 0.54 : 0.36;
        lz = 0.22;
        targetHalfW = (rib.isPrimaryRed ? 0.042 : 0.048) * (0.75 + 0.25 * comboStrength);
        emitAlpha = (rib.isPrimaryRed ? 0.62 : 0.78) * comboStrength;
        rib.mat.uniforms.uIntensity.value = 2.15;
      }

      localToPlayerWorld(lx, ly, lz, s.px, s.py, s.pz, _playerQuat, _vec3B);
      stepRibbon(
        rib,
        safeDt,
        active,
        _vec3B.x,
        _vec3B.y,
        _vec3B.z,
        targetHalfW,
        emitAlpha,
        ribbonFlowSpeed,
        s.camX,
        s.camY,
        s.camZ
      );
    }

    // ------------------------------------------------------------------------
    // B. Update Twin Nitro ExhaustFlames & Continuous Exhaust Ember Sparks
    // ------------------------------------------------------------------------
    const exhaustActive = isCar || isMoto;
    if (exhaustActive) {
      exhaustPlumeMat.uniforms.uTime.value = elapsed;
      exhaustPlumeMat.uniforms.uColorMode.value = isCar ? 1.0 : 0.0;
      exhaustPlumeMat.uniforms.uIntensity.value = isCar ? 3.05 : 2.7;

      const pipeX = isCar ? 0.29 : 0.185;
      const pipeY = isCar ? 0.21 : 0.245;
      const pipeZ = isCar ? 1.22 : 0.81;
      const baseLength = isCar ? 0.92 : 0.72;
      const baseRadius = isCar ? 1.08 : 0.88;

      for (const nozzle of exhaustNozzles) {
        nozzle.rig.visible = true;
        localToPlayerWorld(
          nozzle.sideSign * pipeX,
          pipeY,
          pipeZ,
          s.px,
          s.py,
          s.pz,
          _playerQuat,
          _vec3B
        );
        nozzle.rig.position.copy(_vec3B);
        nozzle.rig.quaternion.copy(_playerQuat);
        nozzle.rig.rotateX(-0.05); // Slight upward supercar diffuser angle

        // High-frequency nitro combustion flutter (50-85 Hz multi-harmonic + jitter)
        const ph = elapsed * 58.0 + nozzle.phaseOffset;
        const flutterLen =
          baseLength *
          (0.82 + 0.22 * Math.sin(ph) + 0.14 * Math.cos(ph * 1.73) + (Math.random() - 0.5) * 0.24);
        const flutterRad =
          baseRadius * (0.88 + 0.14 * Math.cos(ph * 1.37) + (Math.random() - 0.5) * 0.14);

        nozzle.outerCone.scale.set(flutterRad, flutterRad, flutterLen);
        nozzle.crossFins.scale.set(flutterRad * 1.08, flutterRad * 1.08, flutterLen * 1.12);
        nozzle.crossFins.rotation.z = Math.sin(ph * 0.65) * 0.35;
        nozzle.innerCore.scale.set(flutterRad * 0.52, flutterRad * 0.52, flutterLen * 0.54);
        const flareScale = flutterRad * (0.9 + 0.22 * Math.sin(ph * 2.1));
        nozzle.nozzleFlare.scale.setScalar(flareScale);
      }

      // Continuous high-frequency nitro exhaust sparks (cyan-blue -> gold-orange, bouncing on asphalt)
      const sparkRate = isCar ? 76.0 : 54.0;
      exhaustSparkAccum += safeDt * sparkRate;
      const toEmit = Math.min(8, Math.floor(exhaustSparkAccum));
      exhaustSparkAccum -= toEmit;

      for (let i = 0; i < toEmit; i++) {
        const sideSign = i % 2 === 0 ? -1 : 1;
        localToPlayerWorld(
          sideSign * pipeX + (Math.random() - 0.5) * 0.05,
          pipeY + (Math.random() - 0.5) * 0.04,
          pipeZ + 0.06,
          s.px,
          s.py,
          s.pz,
          _playerQuat,
          _vec3B
        );
        const isBlueHot = Math.random() < 0.45;
        spawnSpark(
          _vec3B.x,
          _vec3B.y,
          _vec3B.z,
          sideSign * (0.25 + Math.random() * 0.85) + (Math.random() - 0.5) * 1.4,
          0.35 + Math.random() * 1.9,
          10.5 + Math.random() * 8.5,
          isBlueHot ? 0.35 : 3.3,
          isBlueHot ? 2.65 : 2.15,
          isBlueHot ? 3.5 : 0.45,
          3.1,
          0.75,
          0.08,
          0.032,
          0.30,
          0.18 + Math.random() * 0.16,
          -14.5,
          1.5,
          1
        );
      }
    } else {
      exhaustSparkAccum = 0;
      for (const nozzle of exhaustNozzles) {
        nozzle.rig.visible = false;
      }
    }

    // ------------------------------------------------------------------------
    // C. Update Pooled 3D Starburst Crystals
    // ------------------------------------------------------------------------
    if (stars.liveCount > 0) {
      let remaining = 0;
      for (let i = 0; i < STAR_POOL_SIZE; i++) {
        if (!stars.active[i]) continue;

        stars.age[i] += safeDt;
        const t = stars.age[i] / stars.maxLife[i];
        if (t >= 1.0) {
          stars.active[i] = 0;
          starMesh.setMatrixAt(i, _zeroMat4);
          continue;
        }
        remaining++;

        const damp = Math.max(0.0, 1.0 - stars.drag[i] * safeDt);
        stars.vx[i] *= damp;
        stars.vz[i] *= damp;
        stars.vy[i] += stars.gravity[i] * safeDt;

        stars.px[i] += stars.vx[i] * safeDt;
        stars.py[i] += stars.vy[i] * safeDt;
        stars.pz[i] += stars.vz[i] * safeDt;

        if (stars.py[i] < 0.04) {
          stars.py[i] = 0.04;
          stars.vy[i] = Math.abs(stars.vy[i]) * 0.38;
        }

        stars.rx[i] += stars.vrx[i] * safeDt;
        stars.ry[i] += stars.vry[i] * safeDt;
        stars.rz[i] += stars.vrz[i] * safeDt;

        const popIn = Math.min(1.0, t / 0.12);
        const fadeOut = Math.pow(1.0 - t, 1.25);
        const sc = stars.scale[i] * popIn * fadeOut;

        _euler.set(stars.rx[i], stars.ry[i], stars.rz[i]);
        _quat.setFromEuler(_euler);
        _vec3C.set(stars.px[i], stars.py[i], stars.pz[i]);
        _scaleVec.set(sc, sc, sc);
        _mat4.compose(_vec3C, _quat, _scaleVec);
        starMesh.setMatrixAt(i, _mat4);

        const twinkle = 0.85 + 0.15 * Math.sin(stars.age[i] * 36.0 + i);
        const lum = fadeOut * twinkle;
        _color.setRGB(stars.r[i] * lum, stars.g[i] * lum, stars.b[i] * lum);
        starMesh.setColorAt(i, _color);
      }
      stars.liveCount = remaining;
      starMesh.instanceMatrix.needsUpdate = true;
      starMesh.instanceColor.needsUpdate = true;
    }

    // ------------------------------------------------------------------------
    // D. Update Pooled Velocity-Aligned 3D Sparks
    // ------------------------------------------------------------------------
    if (sparks.liveCount > 0) {
      let remaining = 0;
      for (let i = 0; i < SPARK_POOL_SIZE; i++) {
        if (!sparks.active[i]) continue;

        sparks.age[i] += safeDt;
        const t = sparks.age[i] / sparks.maxLife[i];
        if (t >= 1.0) {
          sparks.active[i] = 0;
          sparkMesh.setMatrixAt(i, _zeroMat4);
          continue;
        }
        remaining++;

        const damp = Math.max(0.0, 1.0 - sparks.drag[i] * safeDt);
        sparks.vx[i] *= damp;
        sparks.vz[i] *= damp;
        sparks.vy[i] += sparks.gravity[i] * safeDt;

        sparks.px[i] += sparks.vx[i] * safeDt;
        sparks.py[i] += sparks.vy[i] * safeDt;
        sparks.pz[i] += sparks.vz[i] * safeDt;

        if (sparks.bounce[i] && sparks.py[i] < 0.035 && sparks.vy[i] < 0) {
          sparks.py[i] = 0.035;
          sparks.vy[i] = -sparks.vy[i] * 0.46;
          sparks.vx[i] *= 0.82;
        }

        const vx = sparks.vx[i];
        const vy = sparks.vy[i];
        const vz = sparks.vz[i];
        const spd = Math.hypot(vx, vy, vz);

        if (spd > 0.001) {
          _velDir.set(vx / spd, vy / spd, vz / spd);
          if (_velDir.z < -0.9999) {
            _quat.set(0, 1, 0, 0);
          } else {
            _quat.setFromUnitVectors(_forwardZ, _velDir);
          }
        } else {
          _quat.identity();
        }

        const fade = Math.pow(1.0 - t, 1.15);
        const w = sparks.width[i] * (0.45 + 0.55 * fade);
        const len = Math.max(w * 1.6, sparks.lenScale[i] * (0.35 + spd * 0.052) * fade);

        _vec3C.set(sparks.px[i], sparks.py[i], sparks.pz[i]);
        _scaleVec.set(w, w, len);
        _mat4.compose(_vec3C, _quat, _scaleVec);
        sparkMesh.setMatrixAt(i, _mat4);

        const cr = (sparks.r0[i] + (sparks.r1[i] - sparks.r0[i]) * t) * fade;
        const cg = (sparks.g0[i] + (sparks.g1[i] - sparks.g0[i]) * t) * fade;
        const cb = (sparks.b0[i] + (sparks.b1[i] - sparks.b0[i]) * t) * fade;
        _color.setRGB(cr, cg, cb);
        sparkMesh.setColorAt(i, _color);
      }
      sparks.liveCount = remaining;
      sparkMesh.instanceMatrix.needsUpdate = true;
      sparkMesh.instanceColor.needsUpdate = true;
    }

    // ------------------------------------------------------------------------
    // E. Update Shockwave Rings, Smoke Puffs & Electric Lightning Arcs
    // ------------------------------------------------------------------------
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      const sw = shockwaves[i];
      if (!sw.active) continue;
      sw.age += safeDt;
      const t = sw.age / sw.maxLife;
      if (t >= 1.0) {
        sw.active = false;
        sw.mesh.visible = false;
        continue;
      }
      // Fast explosive ease-out expansion
      const eased = 1.0 - Math.pow(1.0 - t, 2.4);
      const radius = sw.startRadius + (sw.endRadius - sw.startRadius) * eased;
      sw.mesh.position.x += sw.vx * safeDt;
      sw.mesh.position.y += sw.vy * safeDt;
      sw.mesh.position.z += sw.vz * safeDt;
      sw.mesh.scale.setScalar(radius);
      sw.mat.uniforms.uProgress.value = t;
    }

    for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
      const sm = smokes[i];
      if (!sm.active) continue;
      sm.age += safeDt;
      const t = sm.age / sm.maxLife;
      if (t >= 1.0) {
        sm.active = false;
        sm.mesh.visible = false;
        continue;
      }
      const damp = Math.max(0.0, 1.0 - 2.2 * safeDt);
      sm.vx *= damp;
      sm.vy *= Math.max(0.0, 1.0 - 1.4 * safeDt);
      sm.px += sm.vx * safeDt;
      sm.py += sm.vy * safeDt;
      sm.pz += sm.vz * safeDt;
      sm.rotZ += sm.vRotZ * safeDt;

      const eased = 1.0 - Math.pow(1.0 - t, 2.0);
      const sc = sm.startScale + (sm.endScale - sm.startScale) * eased;
      const fadeIn = Math.min(1.0, t / 0.14);
      const fadeOut = Math.pow(1.0 - t, 1.5);

      sm.mesh.position.set(sm.px, sm.py, sm.pz);
      // Billboard toward chase camera
      sm.mesh.rotation.set(-0.18, 0, sm.rotZ);
      sm.mesh.scale.setScalar(sc);
      sm.mat.opacity = sm.maxOpacity * fadeIn * fadeOut;
    }

    for (let i = 0; i < LIGHTNING_POOL_SIZE; i++) {
      const arc = lightningArcs[i];
      if (!arc.active) continue;
      arc.age += safeDt;
      const t = arc.age / arc.maxLife;
      if (t >= 1.0) {
        arc.active = false;
        arc.mesh.visible = false;
        continue;
      }
      arc.z0 += arc.vzDrift * safeDt;
      arc.z1 += arc.vzDrift * safeDt;
      arc.reseedTimer += safeDt;
      if (arc.reseedTimer >= 0.026) {
        arc.reseedTimer = 0.0;
        rebuildLightningGeometry(arc, s.camX, s.camY, s.camZ);
      }
      const flicker = 0.72 + 0.28 * Math.random();
      arc.mat.uniforms.uOpacity.value = Math.pow(1.0 - t, 1.1) * flicker;
    }

    // ------------------------------------------------------------------------
    // F. Update 3D Peripheral WindStreaks (200 km/h High-Speed Slipstream)
    // ------------------------------------------------------------------------
    const normSpeed = Math.max(
      0.0,
      Math.min(1.0, (s.speed - BASE_RUN_SPEED) / (MAX_CAR_SPEED - BASE_RUN_SPEED))
    );
    const vehicleBoost = isCar ? 1.0 : isMoto ? 0.82 : 0.0;
    const comboBoost = Math.min(0.45, s.combo * 0.08);
    const windPower = s.isPlaying
      ? Math.min(1.0, Math.max(0.16 + normSpeed * 0.68 + comboBoost * 0.35, vehicleBoost))
      : 0.0;

    const activeStreaks = Math.floor(WIND_STREAK_COUNT * windPower);
    const centerTunnelX = s.px * 0.68 + s.camX * 0.32;
    const centerTunnelY = 1.9 + s.py * 0.22;

    // Slight pitch matching chase camera downward gaze (-Z to +Z slipstream)
    _euler.set(-0.14, 0, 0);
    _quat.setFromEuler(_euler);

    for (let i = 0; i < WIND_STREAK_COUNT; i++) {
      if (i >= activeStreaks) {
        windMesh.setMatrixAt(i, _zeroMat4);
        continue;
      }

      const streakSpeed = s.speed * wind.speedMult[i] * (0.95 + windPower * 0.85);
      wind.z[i] += streakSpeed * safeDt;
      if (wind.z[i] > s.camZ + 3.2) {
        randomizeWindSlot(i, false);
      }

      const ang = wind.angle[i];
      let wx = centerTunnelX + Math.cos(ang) * wind.radiusX[i];
      let wy = Math.max(0.18, centerTunnelY + Math.sin(ang) * wind.radiusY[i]);

      // Keep central 3-lane gameplay corridor completely unobstructed
      const dxLane = wx - s.px;
      if (Math.abs(dxLane) < 2.6 && wy < 2.45) {
        wx = s.px + (dxLane >= 0 ? 2.65 : -2.65);
      }

      const wz = wind.z[i];
      const len = wind.baseLen[i] * (0.7 + windPower * 2.15);
      const thickness = 0.022 + windPower * 0.032;

      _vec3C.set(wx, wy, wz);
      _scaleVec.set(thickness, thickness, len);
      _mat4.compose(_vec3C, _quat, _scaleVec);
      windMesh.setMatrixAt(i, _mat4);

      // Distance envelope so streaks fade smoothly at far horizon & near camera
      const farFade = Math.min(1.0, Math.max(0.0, (wz + 32.0) / 8.0));
      const nearFade = Math.min(1.0, Math.max(0.0, (s.camZ + 2.8 - wz) / 3.2));
      const lum = (0.18 + windPower * 0.82) * farFade * nearFade;

      const kind = wind.tintKind[i];
      if (isCar && kind === 4) {
        // Supercar neon crimson-magenta supersonic streak accent
        _color.setRGB(2.4 * lum, 0.32 * lum, 0.65 * lum);
      } else if ((isCar || isMoto || s.combo >= 3) && kind === 3) {
        // Golden nitro slipstream accent
        _color.setRGB(2.2 * lum, 1.75 * lum, 0.55 * lum);
      } else if (isCar || isMoto) {
        // High-energy electric ice-cyan streak
        _color.setRGB(0.55 * lum, 1.95 * lum, 2.55 * lum);
      } else {
        // Clean aerodynamic white-cyan wind line
        _color.setRGB(0.95 * lum, 1.25 * lum, 1.55 * lum);
      }
      windMesh.setColorAt(i, _color);
    }

    windMesh.instanceMatrix.needsUpdate = true;
    windMesh.instanceColor.needsUpdate = true;
  }

  // --------------------------------------------------------------------------
  // Reset & Clean Teardown (Zero Memory Leaks)
  // --------------------------------------------------------------------------
  function reset() {
    hasPrevPos = false;
    exhaustSparkAccum = 0;

    for (const rib of ribbons) {
      rib.initialized = false;
      rib.mesh.visible = false;
      rib.spineAlpha.fill(0);
    }

    for (const nozzle of exhaustNozzles) {
      nozzle.rig.visible = false;
    }

    stars.active.fill(0);
    stars.liveCount = 0;
    for (let i = 0; i < STAR_POOL_SIZE; i++) {
      starMesh.setMatrixAt(i, _zeroMat4);
    }
    starMesh.instanceMatrix.needsUpdate = true;

    sparks.active.fill(0);
    sparks.liveCount = 0;
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      sparkMesh.setMatrixAt(i, _zeroMat4);
    }
    sparkMesh.instanceMatrix.needsUpdate = true;

    for (const sw of shockwaves) {
      sw.active = false;
      sw.mesh.visible = false;
    }

    for (const sm of smokes) {
      sm.active = false;
      sm.mesh.visible = false;
    }

    for (const arc of lightningArcs) {
      arc.active = false;
      arc.mesh.visible = false;
    }

    for (let i = 0; i < WIND_STREAK_COUNT; i++) {
      randomizeWindSlot(i, true);
      windMesh.setMatrixAt(i, _zeroMat4);
    }
    windMesh.instanceMatrix.needsUpdate = true;
  }

  function dispose() {
    reset();
    if (vfxGroup.parent) {
      vfxGroup.parent.remove(vfxGroup);
    }
    const seen = new Set();
    for (const res of disposables) {
      if (res && !seen.has(res) && typeof res.dispose === "function") {
        seen.add(res);
        res.dispose();
      }
    }
    disposables.length = 0;
  }

  function getStats() {
    let activeRibbons = 0;
    for (const r of ribbons) if (r.mesh.visible) activeRibbons++;
    let activeShockwaves = 0;
    for (const sw of shockwaves) if (sw.active) activeShockwaves++;
    let activeSmokes = 0;
    for (const sm of smokes) if (sm.active) activeSmokes++;
    let activeArcs = 0;
    for (const arc of lightningArcs) if (arc.active) activeArcs++;
    return {
      ribbons: activeRibbons,
      exhaustVisible: exhaustNozzles[0].rig.visible,
      stars: stars.liveCount,
      sparks: sparks.liveCount,
      shockwaves: activeShockwaves,
      smokes: activeSmokes,
      lightningArcs: activeArcs,
    };
  }

  return {
    group: vfxGroup,
    update,
    emitFoodPickup,
    emitVehicleMount,
    emitObstacleSmash,
    emitStumbleImpact,
    emitNearMiss,
    reset,
    dispose,
    getStats,
  };
}

export default createVfxSystem;
