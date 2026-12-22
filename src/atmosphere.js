import * as THREE from "../vendor/three.module.js";
import { EffectComposer } from "../vendor/postprocessing/EffectComposer.js";
import { RenderPass } from "../vendor/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "../vendor/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "../vendor/postprocessing/ShaderPass.js";
import { OutputPass } from "../vendor/postprocessing/OutputPass.js";

/**
 * Three-stage GTA 6 / Vice City next-gen atmosphere themes:
 *   0 — Vice Sunset Boulevard (迈阿密海滨黄金晚霞)
 *   1 — Leonida Canyon Dusk   (66号红岩烈日峡谷)
 *   2 — Vice Neon Midnight    (霓虹不夜城午夜大道)
 */
export const BIOME_THEMES = [
  {
    id: 0,
    code: "G66",
    name: "迈阿密海滨黄金晚霞",
    fogColor: new THREE.Color(0xe87868),
    fogDensity: 0.0068,
    sunColor: new THREE.Color(0xffb469),
    sunIntensity: 2.75,
    sunDir: new THREE.Vector3(-0.30, 0.066, -0.9516).normalize(),
    hemiSkyColor: new THREE.Color(0xff72b0),
    hemiGroundColor: new THREE.Color(0x543a38),
    hemiIntensity: 1.18,
    groundColor: new THREE.Color(0xe6c396),
    envIntensity: 1.15,
    bloomStrength: 0.52,
  },
  {
    id: 1,
    code: "G318",
    name: "66号红岩烈日峡谷",
    fogColor: new THREE.Color(0xd95f34),
    fogDensity: 0.0074,
    sunColor: new THREE.Color(0xff9436),
    sunIntensity: 2.95,
    sunDir: new THREE.Vector3(-0.25, 0.062, -0.9662).normalize(),
    hemiSkyColor: new THREE.Color(0xff6b3d),
    hemiGroundColor: new THREE.Color(0x5c2416),
    hemiIntensity: 1.1,
    groundColor: new THREE.Color(0xc4693d),
    envIntensity: 1.15,
    bloomStrength: 0.53,
  },
  {
    id: 2,
    code: "N88",
    name: "霓虹不夜城午夜大道",
    fogColor: new THREE.Color(0x181030),
    fogDensity: 0.0080,
    sunColor: new THREE.Color(0xb4a4ff),
    sunIntensity: 1.5,
    sunDir: new THREE.Vector3(-0.28, 0.21, -0.9367).normalize(),
    hemiSkyColor: new THREE.Color(0x7c4dff),
    hemiGroundColor: new THREE.Color(0x14172a),
    hemiIntensity: 1.24,
    groundColor: new THREE.Color(0x212437),
    envIntensity: 1.2,
    bloomStrength: 0.58,
  },
];

// ============================================================================
// Shared GLSL Noise & Atmospheric Sky Radiance Library
// ============================================================================
const COMMON_ATMO_GLSL = /* glsl */ `
  float atmoHash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  vec2 atmoHash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float atmoNoise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = atmoHash21(i);
    float b = atmoHash21(i + vec2(1.0, 0.0));
    float c = atmoHash21(i + vec2(0.0, 1.0));
    float d = atmoHash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float atmoFbm4(vec2 p) {
    float sum = 0.0;
    float amp = 0.52;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      sum += amp * atmoNoise2D(p);
      p = rot * p * 2.06 + vec2(13.7, 7.3);
      amp *= 0.5;
    }
    return sum;
  }

  // Convert sRGB hex-authored constants into linear working RGB
  vec3 srgb2lin(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(2.2));
  }

  // Henyey-Greenstein Mie scattering phase function
  float miePhaseHG(float cosTheta, float g) {
    float g2 = g * g;
    float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
    return (1.0 - g2) / (4.0 * 3.14159265 * pow(denom, 1.5));
  }

  // Core multi-biome sky gradient + Rayleigh/Mie scattering (without high-freq stars/clouds)
  vec3 evalBaseAtmosphere(vec3 dir, vec3 sunDir, vec3 weights) {
    float h = clamp(dir.y, -0.25, 1.0);
    float hPos = max(h, 0.0);
    float cosSun = clamp(dot(dir, sunDir), -1.0, 1.0);
    float sunAzimuth = clamp(dot(normalize(vec2(dir.x, dir.z) + vec2(1e-5)), normalize(vec2(sunDir.x, sunDir.z) + vec2(1e-5))), 0.0, 1.0);

    // --- Biome 0: Vice Sunset Boulevard (Sapphire Zenith -> #ff4f9a Rose -> #ff9e2c Gold) ---
    // Calibrated so chase-cam upper viewport (dir.y ~ 0.24..0.36) crowns in deep royal sapphire!
    vec3 v0Zenith  = srgb2lin(vec3(0.045, 0.135, 0.440)); // Deep sapphire royal blue
    vec3 v0Upper   = srgb2lin(vec3(0.340, 0.155, 0.560)); // Rich twilight violet bridge
    vec3 v0Rose    = srgb2lin(vec3(1.000, 0.310, 0.604)); // #ff4f9a signature Vice pink-magenta
    vec3 v0Gold    = srgb2lin(vec3(1.000, 0.620, 0.173)); // #ff9e2c blazing horizon orange-gold
    vec3 v0Peach   = srgb2lin(vec3(1.000, 0.780, 0.400)); // Warm incandescent horizon rim

    vec3 sky0 = mix(v0Peach, v0Gold, smoothstep(0.0, 0.045, hPos));
    sky0 = mix(sky0, v0Rose, smoothstep(0.038, 0.145, hPos));
    sky0 = mix(sky0, v0Upper, smoothstep(0.135, 0.245, hPos));
    sky0 = mix(sky0, v0Zenith, smoothstep(0.225, 0.380, hPos));
    // Azimuthal golden solar glow hugging the sunset horizon
    float horizonBand0 = exp(-hPos * 12.5) * pow(sunAzimuth, 2.6);
    sky0 += srgb2lin(vec3(1.0, 0.56, 0.20)) * horizonBand0 * 0.55;

    // --- Biome 1: Leonida Canyon Dusk (Fiery crimson zenith -> molten amber skyline) ---
    vec3 v1Zenith  = srgb2lin(vec3(0.300, 0.038, 0.062)); // Deep fiery burgundy-crimson
    vec3 v1Crimson = srgb2lin(vec3(0.840, 0.155, 0.095)); // Blazing canyon scarlet
    vec3 v1Amber   = srgb2lin(vec3(1.000, 0.490, 0.130)); // Molten copper-orange
    vec3 v1Molten  = srgb2lin(vec3(1.000, 0.760, 0.310)); // Golden desert horizon

    vec3 sky1 = mix(v1Molten, v1Amber, smoothstep(0.0, 0.055, hPos));
    sky1 = mix(sky1, v1Crimson, smoothstep(0.048, 0.185, hPos));
    sky1 = mix(sky1, v1Zenith, smoothstep(0.170, 0.360, hPos));
    float horizonBand1 = exp(-hPos * 10.5) * pow(sunAzimuth, 2.2);
    sky1 += srgb2lin(vec3(1.0, 0.58, 0.18)) * horizonBand1 * 0.62;

    // --- Biome 2: Vice Neon Midnight (Deep blue-violet cosmos + neon magenta/cyan city horizon) ---
    vec3 v2Zenith  = srgb2lin(vec3(0.018, 0.024, 0.082)); // Velvet midnight cosmos
    vec3 v2Mid     = srgb2lin(vec3(0.068, 0.044, 0.185)); // Deep synthwave indigo-violet
    vec3 v2Horizon = srgb2lin(vec3(0.145, 0.062, 0.275)); // Urban midnight base
    vec3 sky2 = mix(v2Horizon, v2Mid, smoothstep(0.0, 0.14, hPos));
    sky2 = mix(sky2, v2Zenith, smoothstep(0.11, 0.32, hPos));

    // Dual-hue Vice City neon light-pollution spill hugging the city horizon
    float neonMask = exp(-hPos * 15.5);
    float azWave = 0.5 + 0.5 * sin(atan(dir.x, -dir.z) * 2.2 + 0.55);
    vec3 neonPink = srgb2lin(vec3(1.00, 0.14, 0.56));
    vec3 neonCyan = srgb2lin(vec3(0.00, 0.88, 1.00));
    sky2 += mix(neonPink, neonCyan, azWave) * neonMask * 0.82;

    // Blend across the 3 stages
    vec3 sky = sky0 * weights.x + sky1 * weights.y + sky2 * weights.z;

    // Below-horizon atmospheric haze skirt so low angles never clip dark
    if (h < 0.0) {
      vec3 groundMist =
        srgb2lin(vec3(0.55, 0.30, 0.32)) * weights.x +
        srgb2lin(vec3(0.52, 0.22, 0.12)) * weights.y +
        srgb2lin(vec3(0.06, 0.05, 0.13)) * weights.z;
      sky = mix(sky, groundMist, smoothstep(0.0, -0.18, h));
    }

        // Physical Rayleigh + Mie forward solar aureole
    float dayWeight = weights.x + weights.y;
    float mie = miePhaseHG(cosSun, 0.78);
    vec3 mieTint =
      srgb2lin(vec3(1.0, 0.48, 0.32)) * weights.x +
      srgb2lin(vec3(1.0, 0.46, 0.14)) * weights.y +
      srgb2lin(vec3(0.50, 0.35, 1.00)) * weights.z;
    float mieStrength = 0.14 * dayWeight + 0.03 * weights.z;
    sky += mieTint * min(mie, 4.2) * mieStrength * smoothstep(-0.08, 0.04, h);

    return max(sky, vec3(0.0));
  }
`;

// ============================================================================
// 1. Procedural Multi-Theme HDRI Environment Dome Shader (for PMREMGenerator)
// ============================================================================
function createEnvBakeScene() {
  const envScene = new THREE.Scene();
  const envGeo = new THREE.SphereGeometry(42, 48, 24);
  const envMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      uBiomeWeights: { value: new THREE.Vector3(1, 0, 0) },
      uSunDir: { value: BIOME_THEMES[0].sunDir.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBiomeWeights;
      uniform vec3 uSunDir;
      varying vec3 vDir;

      ${COMMON_ATMO_GLSL}

      void main() {
        vec3 dir = normalize(vDir + vec3(0.0, 1e-6, 0.0));
        vec3 sunDir = normalize(uSunDir);
        vec3 w = uBiomeWeights;

        // Upper hemisphere HDR sky radiance (boosted so metallic PBR materials gleam)
        vec3 col = evalBaseAtmosphere(dir, sunDir, w) * 1.45;

        // Smooth Gaussian Solar / Lunar Specular Key Lobe (zero cubemap texel block artifacts!)
        float cosSun = clamp(dot(dir, sunDir), -1.0, 1.0);
        float sunCoreLobe = pow(max(cosSun, 0.0), 64.0);
        float sunWideLobe = pow(max(cosSun, 0.0), 12.0);
        vec3 keyLightColor =
          vec3(5.6, 3.4, 1.7) * w.x +
          vec3(6.0, 3.0, 1.1) * w.y +
          vec3(2.2, 2.0, 3.8) * w.z;
        col += keyLightColor * sunCoreLobe + keyLightColor * 0.24 * sunWideLobe;

        // Continuous Automotive Studio / Vice City Horizon Neon Reflection Ribbons
        float az = atan(dir.x, -dir.z);
        float ribbonBand = smoothstep(0.015, 0.08, dir.y) * smoothstep(0.28, 0.11, dir.y);
        float sweep = 0.5 + 0.5 * sin(az * 2.0 - 0.4);
        vec3 stripCol0 = mix(srgb2lin(vec3(1.0, 0.31, 0.60)), srgb2lin(vec3(1.0, 0.68, 0.24)), sweep) * 1.65;
        vec3 stripCol1 = mix(srgb2lin(vec3(0.95, 0.26, 0.12)), srgb2lin(vec3(1.0, 0.64, 0.22)), sweep) * 1.55;
        vec3 stripCol2 = mix(srgb2lin(vec3(1.0, 0.12, 0.56)), srgb2lin(vec3(0.0, 0.90, 1.0)), sweep) * 3.4;
        col += ribbonBand * (0.45 + 0.55 * sweep) * (stripCol0 * w.x + stripCol1 * w.y + stripCol2 * w.z);

        // Lower hemisphere realistic Ocean + Warm Sand / Canyon / Wet Neon Asphalt bounce
        if (dir.y < 0.0) {
          float downT = smoothstep(0.0, -0.55, dir.y);
          float isCoastalSide = smoothstep(0.15, -0.35, dir.x);

          vec3 waterBounce =
            srgb2lin(vec3(0.10, 0.52, 0.58)) * w.x +
            srgb2lin(vec3(0.52, 0.24, 0.13)) * w.y +
            srgb2lin(vec3(0.05, 0.14, 0.28)) * w.z;
          vec3 roadGroundBounce =
            srgb2lin(vec3(0.42, 0.32, 0.26)) * w.x +
            srgb2lin(vec3(0.46, 0.23, 0.14)) * w.y +
            srgb2lin(vec3(0.10, 0.07, 0.18)) * w.z;

          vec3 bounce = mix(roadGroundBounce, waterBounce, isCoastalSide) * 1.15;
          // Reflected solar / neon path on wet ground & ocean below
          vec3 reflDir = vec3(dir.x, -dir.y, dir.z);
          float groundSunGlint = pow(max(dot(reflDir, sunDir), 0.0), 18.0);
          bounce += keyLightColor * 0.14 * groundSunGlint;

          col = mix(col, bounce, downT);
        }

        gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
      }
    `,
  });
  const envMesh = new THREE.Mesh(envGeo, envMat);
  envScene.add(envMesh);
  return { envScene, envMesh, envMat, envGeo };
}

// ============================================================================
// 2. GTA 6 / Vice City Atmospheric SkyDome Mesh & Shader
// ============================================================================
function createSkyDomeMesh() {
  const skyGeo = new THREE.SphereGeometry(156, 48, 32);
  const skyMat = new THREE.ShaderMaterial({
    name: "ViceAtmosphereSkyDome",
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uBiomeWeights: { value: new THREE.Vector3(1, 0, 0) },
      uSunDir: { value: BIOME_THEMES[0].sunDir.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalDir;
      void main() {
        vLocalDir = position;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uBiomeWeights;
      uniform vec3 uSunDir;
      varying vec3 vLocalDir;

      ${COMMON_ATMO_GLSL}

      // Crisp, jittered spherical-grid procedural twinkling stars (zero camera-shake swim!)
      vec3 evalMidnightStars(vec3 dir, float time) {
        if (dir.y <= 0.03) return vec3(0.0);
        // Stereographic dome projection anchored strictly to sky direction
        vec2 skyUV = dir.xz / (dir.y + 0.38);
        vec3 starsTotal = vec3(0.0);

        for (int layer = 0; layer < 2; layer++) {
          float scale = layer == 0 ? 52.0 : 96.0;
          vec2 p = skyUV * scale + float(layer) * 31.7;
          vec2 cell = floor(p);
          vec2 f = fract(p) - 0.5;
          vec2 rnd = atmoHash22(cell);

          float presence = step(layer == 0 ? 0.84 : 0.90, rnd.x);
          vec2 starOffset = (rnd - 0.5) * 0.62;
          float d = length(f - starOffset);

          float twinkle = 0.62 + 0.38 * sin(time * (1.8 + rnd.y * 4.2) + rnd.x * 62.83);
          float core = smoothstep(0.11, 0.008, d) * presence * twinkle;

          vec3 starTint = mix(
            srgb2lin(vec3(0.72, 0.85, 1.0)),
            srgb2lin(vec3(1.0, 0.82, 0.94)),
            rnd.y
          );
          starsTotal += starTint * core * (layer == 0 ? 1.55 : 1.05);
        }

        return starsTotal * smoothstep(0.03, 0.24, dir.y);
      }

      void main() {
        vec3 dir = normalize(vLocalDir + vec3(0.0, 1e-6, 0.0));
        vec3 sunDir = normalize(uSunDir);
        vec3 w = uBiomeWeights;

        // 1. Multi-stage atmospheric gradient + Rayleigh/Mie scattering
        vec3 col = evalBaseAtmosphere(dir, sunDir, w);

        // 2. Midnight Starfield & Crisp Synthwave Crescent Moon (Biome 2)
        if (w.z > 0.002) {
          col += evalMidnightStars(dir, uTime) * w.z * 1.25;

          float cosMoon = clamp(dot(dir, sunDir), -1.0, 1.0);
          float moonAngle = acos(cosMoon);
          float moonOuter = smoothstep(0.030, 0.0265, moonAngle);
          // Offset shadow sphere carves an iconic Vice midnight crescent moon!
          vec3 shadowDir = normalize(sunDir + vec3(0.014, 0.010, 0.0));
          float shadowAngle = acos(clamp(dot(dir, shadowDir), -1.0, 1.0));
          float crescent = moonOuter * smoothstep(0.022, 0.027, shadowAngle);
          float moonGlow = exp(-moonAngle * 24.0) * 0.22;
          vec3 moonCol = srgb2lin(vec3(0.86, 0.84, 1.0)) * 1.65;
          col += (moonCol * crescent + srgb2lin(vec3(0.56, 0.26, 0.98)) * moonGlow) * w.z;
        }

        // 3. Giant Glowing Vice Sunset / Canyon Dusk Solar Disc (Biomes 0 & 1)
        float daySunWeight = w.x + w.y;
        float cosSun = clamp(dot(dir, sunDir), -1.0, 1.0);
        if (daySunWeight > 0.002 && dir.y > -0.02) {
          // Huge cinematic sunset disc (~9.2 deg diameter) kissing the forward sea-sky horizon!
          float sunAngle = acos(clamp(cosSun, -1.0, 1.0));
          float sunRadius = 0.082 * w.x + 0.074 * w.y + 0.03 * w.z;
          float discEdge = smoothstep(sunRadius, sunRadius * 0.90, sunAngle);

          // Classic GTA Vice City retro-modern atmospheric horizon mirage slices across lower half of sun
          float relY = clamp((dir.y - (sunDir.y - sunRadius)) / max(sunRadius * 2.0, 1e-4), 0.0, 1.0);
          float mirageSlice = 1.0;
          if (relY < 0.56) {
            float wave = sin(dir.y * 280.0 - uTime * 1.3);
            float cutThreshold = mix(0.42, -0.82, clamp(relY / 0.56, 0.0, 1.0));
            mirageSlice = smoothstep(cutThreshold - 0.14, cutThreshold + 0.14, wave);
          }

          // Rich rose-crimson bottom -> molten golden-amber top (kept at ~1.55 HDR so colors stay vivid + dreamy bloom!)
          vec3 sunCoreCol = mix(
            srgb2lin(vec3(1.00, 0.24, 0.48)) * 1.35,
            srgb2lin(vec3(1.00, 0.84, 0.42)) * 1.72,
            pow(relY, 0.85)
          );
          vec3 canyonCoreCol = mix(
            srgb2lin(vec3(0.98, 0.22, 0.08)) * 1.35,
            srgb2lin(vec3(1.00, 0.80, 0.34)) * 1.78,
            pow(relY, 0.85)
          );
          vec3 finalSunDisc = (sunCoreCol * w.x + canyonCoreCol * w.y) / max(daySunWeight, 1e-4);

          float horizonClip = smoothstep(-0.003, 0.004, dir.y);
          col = mix(
            col,
            col * 0.22 + finalSunDisc,
            discEdge * mix(1.0, mirageSlice, 0.88 * w.x + 0.55 * w.y) * horizonClip * clamp(daySunWeight, 0.0, 1.0)
          );

          // Soft atmospheric Mie solar corona ring
          float corona = exp(-max(sunAngle - sunRadius * 0.75, 0.0) * 16.0);
          vec3 coronaTint =
            srgb2lin(vec3(1.0, 0.42, 0.45)) * w.x +
            srgb2lin(vec3(1.0, 0.42, 0.14)) * w.y;
          col += coronaTint * corona * 0.36 * horizonClip;
        }

        // 4. Volumetric Drifting Sunset / Canyon / Neon-Underlit Cloud Bands
        if (dir.y > 0.004) {
          // Project onto curved atmospheric shell for deep perspective cloud bands
          float shellY = dir.y + 0.11;
          vec2 cloudUV = dir.xz / shellY;

          // Stretch slightly into wind-swept Vice / Canyon horizon bands
          vec2 wind1 = vec2(uTime * 0.018, uTime * 0.011);
          vec2 wind2 = vec2(-uTime * 0.012, uTime * 0.019);

          float n1 = atmoFbm4(cloudUV * vec2(0.85, 1.35) + wind1);
          float n2 = atmoFbm4(cloudUV * vec2(1.95, 2.75) + wind2 + n1 * 0.45);
          float rawCloud = n1 * 0.64 + n2 * 0.36;

          // Canyon Dusk has richer fiery cloud streaks; Midnight has subtler wispy neon clouds
          float coverage = 0.47 * w.x + 0.43 * w.y + 0.55 * w.z;
          float density = smoothstep(coverage, coverage + 0.28, rawCloud);
          float horizonFade = smoothstep(0.004, 0.075, dir.y) * smoothstep(0.96, 0.26, dir.y);
          float cloudAlpha = density * horizonFade * (0.86 * w.x + 0.90 * w.y + 0.52 * w.z);

          if (cloudAlpha > 0.001) {
            // Directional derivative toward sun for glowing silver/gold cloud rims!
            vec2 toSunUV = normalize(sunDir.xz + vec2(1e-5)) * 0.09;
            float nSun = atmoFbm4((cloudUV + toSunUV) * vec2(0.85, 1.35) + wind1);
            float rimLight = clamp((rawCloud - nSun) * 2.8 + 0.38, 0.0, 1.0);
            float sunProximity = pow(max(cosSun, 0.0), 4.0);

            // Cloud dark core vs illuminated underside/rim per biome
            vec3 coreCol =
              srgb2lin(vec3(0.20, 0.10, 0.34)) * w.x +
              srgb2lin(vec3(0.28, 0.07, 0.08)) * w.y +
              srgb2lin(vec3(0.04, 0.03, 0.10)) * w.z;

            vec3 litCol =
              srgb2lin(vec3(1.00, 0.34, 0.58)) * w.x +
              srgb2lin(vec3(0.98, 0.36, 0.14)) * w.y +
              srgb2lin(vec3(0.55, 0.14, 0.52)) * w.z;

            vec3 goldRimCol =
              srgb2lin(vec3(1.00, 0.74, 0.30)) * 1.65 * w.x +
              srgb2lin(vec3(1.00, 0.78, 0.28)) * 1.75 * w.y +
              srgb2lin(vec3(0.10, 0.82, 1.00)) * 0.95 * w.z;

            vec3 cloudCol = mix(coreCol, litCol, smoothstep(0.15, 0.78, rimLight));
            cloudCol += goldRimCol * pow(rimLight, 2.2) * (0.35 + 0.85 * sunProximity);

            col = mix(col, cloudCol, clamp(cloudAlpha, 0.0, 0.92));
          }
        }

        // 5. Distant Horizon Silhouette Mist Polish (Canyon Red-Rock Mesas / Midnight Skyline Glow)
        if (w.y > 0.01 && dir.x > -0.18) {
          float az = atan(dir.x, -dir.z);
          float mesaProfile = 0.014 + 0.022 * atmoFbm4(vec2(az * 4.2, 1.7));
          float mesaMask = smoothstep(mesaProfile + 0.004, mesaProfile - 0.002, dir.y) * smoothstep(-0.02, 0.002, dir.y);
          mesaMask *= smoothstep(-0.18, 0.08, dir.x);
          vec3 mesaCol = srgb2lin(vec3(0.32, 0.09, 0.07));
          col = mix(col, mesaCol, mesaMask * w.y * 0.75);
        }

        gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.name = "ViceSkyDome";
  skyDome.renderOrder = -100;
  skyDome.frustumCulled = false;
  return { skyDome, skyGeo, skyMat };
}

// ============================================================================
// 3. GLSL Dynamic Ocean Waves Shader (Fresnel, Shore Foam & Sun Glitter Path)
// ============================================================================
function createOceanSurfaceMesh() {
  // Spans x in [-189, -14] beside the coastal palm shoulder, z in [+24, -216]
  const width = 175;
  const length = 240;
  const oceanGeo = new THREE.PlaneGeometry(width, length, 136, 160);
  oceanGeo.rotateX(-Math.PI / 2);

  const oceanMat = new THREE.ShaderMaterial({
    name: "ViceDynamicOcean",
    transparent: true,
    depthWrite: true,
    side: THREE.FrontSide,
    uniforms: {
      uTime: { value: 0 },
      uTravelZ: { value: 0 },
      uShoreX: { value: -14.0 },
      uBiomeWeights: { value: new THREE.Vector3(1, 0, 0) },
      uSunDir: { value: BIOME_THEMES[0].sunDir.clone() },
      uFogColor: { value: BIOME_THEMES[0].fogColor.clone() },
      uFogDensity: { value: BIOME_THEMES[0].fogDensity },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uTravelZ;
      uniform float uShoreX;

      varying vec3 vWorldPos;
      varying float vShoreDist;
      varying float vWaveCrest;

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float shoreDist = max(0.0, uShoreX - wp.x);
        float shoreRamp = smoothstep(0.0, 5.5, shoreDist);

        // World-anchored Z coordinate for realistic forward driving parallax
        float wz = wp.z - uTravelZ * 0.42;
        float wx = wp.x;

        // Multi-directional Gerstner-inspired coastal swells rolling toward shore (+X)
        float w1 = sin(wx * 0.34 + wz * 0.16 + uTime * 1.85);
        float w2 = sin(wx * 0.62 - wz * 0.38 + uTime * 2.45) * 0.62;
        float w3 = cos(wx * 0.19 + wz * 0.52 - uTime * 1.40) * 0.48;
        float w4 = sin(wx * 1.15 + wz * 0.85 + uTime * 3.20) * 0.25;

        float rawWave = (w1 + w2 + w3 + w4) / 2.35;

        // Guaranteed above groundMesh (y = -0.03): base ramps 0.012 -> 0.24, amp <= 0.165
        float baseElevation = mix(0.012, 0.24, shoreRamp);
        float displacement = rawWave * 0.165 * shoreRamp;

        wp.y += baseElevation + displacement;
        // Subtle horizontal Gerstner crest pinch
        wp.x += cos(wx * 0.34 + wz * 0.16 + uTime * 1.85) * 0.08 * shoreRamp;

        vWorldPos = wp.xyz;
        vShoreDist = shoreDist;
        vWaveCrest = clamp(rawWave * 0.5 + 0.5, 0.0, 1.0);

        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uTravelZ;
      uniform float uShoreX;
      uniform vec3 uBiomeWeights;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec3 vWorldPos;
      varying float vShoreDist;
      varying float vWaveCrest;

      ${COMMON_ATMO_GLSL}

      // Multi-octave analytical wave height & gradient for liquid per-pixel normals
      vec2 evalWaveGradient(vec2 p, float t, float detailScale) {
        vec2 grad = vec2(0.0);

        // Octave 1: Primary coastal swell
        vec2 d1 = vec2(0.36, 0.17);
        grad += d1 * cos(dot(p, d1) + t * 1.85) * 0.42;

        // Octave 2: Cross trade-wind chop
        vec2 d2 = vec2(0.68, -0.41);
        grad += d2 * cos(dot(p, d2) + t * 2.45) * 0.26;

        // Octave 3: Oblique counter-ripple
        vec2 d3 = vec2(-0.32, 0.84);
        grad += d3 * cos(dot(p, d3) - t * 2.10) * 0.18;

        // Octave 4 & 5: High-frequency capillary facets (drives solar diamond glitter!)
        vec2 d4 = vec2(1.85, 1.35) * detailScale;
        grad += d4 * cos(dot(p, d4) + t * 3.80) * 0.065;

        vec2 d5 = vec2(2.65, -2.15) * detailScale;
        grad += d5 * cos(dot(p, d5) - t * 4.35) * 0.048;

        // Organic noise perturbation so waves never look mechanically periodic
        float eps = 0.22;
        vec2 np = p * 0.55 + vec2(t * 0.32, -t * 0.24);
        float n0 = atmoNoise2D(np);
        float nx = atmoNoise2D(np + vec2(eps, 0.0));
        float nz = atmoNoise2D(np + vec2(0.0, eps));
        grad += vec2(nx - n0, nz - n0) * 0.85;

        return grad;
      }

      void main() {
        vec3 w = uBiomeWeights;
        vec3 sunDir = normalize(uSunDir);

        vec3 toCam = cameraPosition - vWorldPos;
        float viewDist = length(toCam);
        vec3 V = toCam / max(viewDist, 1e-4);

        // Gently attenuate micro-ripples in the far distance to prevent Nyquist shimmer
        float distAtten = 1.0 / (1.0 + viewDist * 0.014);
        vec2 waveCoord = vec2(vWorldPos.x, vWorldPos.z - uTravelZ * 0.36);

        vec2 gradBroad = evalWaveGradient(waveCoord, uTime, 0.45);
        vec2 gradMicro = evalWaveGradient(waveCoord * 1.35, uTime * 1.12, 1.15);

        float shoreCalm = smoothstep(0.0, 2.5, vShoreDist);
        vec3 N_broad = normalize(vec3(-gradBroad.x * 0.52 * shoreCalm, 1.0, -gradBroad.y * 0.52 * shoreCalm));
        vec3 N = normalize(vec3(
          -(gradBroad.x * 0.55 + gradMicro.x * 0.42 * distAtten) * (0.35 + 0.65 * shoreCalm),
          1.0,
          -(gradBroad.y * 0.55 + gradMicro.y * 0.42 * distAtten) * (0.35 + 0.65 * shoreCalm)
        ));

        // 1. Deep vs Shallow Subsurface Water Albedo per Biome
        float shallowMask = exp(-vShoreDist * 0.12);
        vec3 deepCol =
          srgb2lin(vec3(0.015, 0.165, 0.340)) * w.x + // Deep Miami sapphire-teal
          srgb2lin(vec3(0.150, 0.052, 0.038)) * w.y + // Deep canyon bronze
          srgb2lin(vec3(0.012, 0.018, 0.062)) * w.z;  // Obsidian midnight harbor

        vec3 shallowCol =
          srgb2lin(vec3(0.035, 0.660, 0.660)) * w.x + // Tropical Vice turquoise
          srgb2lin(vec3(0.540, 0.235, 0.110)) * w.y + // Warm canyon copper
          srgb2lin(vec3(0.038, 0.145, 0.275)) * w.z;  // Neon-lit shallow bay

        vec3 waterBase = mix(deepCol, shallowCol, shallowMask);

        // Backlit turquoise-gold subsurface wave-crest glow
        float sss = pow(max(dot(V, -sunDir + N * 0.45), 0.0), 3.0) * vWaveCrest;
        vec3 sssTint =
          srgb2lin(vec3(0.08, 0.86, 0.74)) * w.x +
          srgb2lin(vec3(0.92, 0.42, 0.15)) * w.y +
          srgb2lin(vec3(0.12, 0.45, 0.68)) * w.z;
        waterBase += sssTint * sss * 0.38;

        // 2. Schlick Fresnel Atmospheric Sky Reflection (balanced to preserve rich oceanic sapphire depth!)
        float NdotV = max(dot(N, V), 0.0);
        float fresnel = 0.03 + 0.97 * pow(1.0 - NdotV, 4.8);
        vec3 R = reflect(-V, N);
        R.y = abs(R.y) * 0.95 + 0.045; // Sample rich rose/violet sky bands in wave reflections
        R = normalize(R);
        vec3 skyRefl = evalBaseAtmosphere(R, sunDir, w);

        vec3 col = mix(waterBase, skyRefl, clamp(fresnel * 0.74, 0.0, 0.78));

        // 3. SOUL FEATURE: Sunset Golden Specular Glitter Path (海面落日碎金波光大道)
        // Steeper micro-facet wave slopes scatter crisp 24K golden sun-diamonds from horizon right into foreground swells!
        vec3 N_glitter = normalize(vec3(
          -(gradBroad.x * 0.95 + gradMicro.x * 0.92 * (0.35 + 0.65 * distAtten)) * (0.4 + 0.6 * shoreCalm),
          1.0,
          -(gradBroad.y * 0.95 + gradMicro.y * 0.92 * (0.35 + 0.65 * distAtten)) * (0.4 + 0.6 * shoreCalm)
        ));
        vec3 R_broad = reflect(-V, N_broad);
        vec3 R_micro = reflect(-V, N_glitter);

        vec2 rHoriz = normalize(R_micro.xz + vec2(1e-5));
        vec2 sHoriz = normalize(sunDir.xz + vec2(1e-5));
        float azAlign = max(dot(rHoriz, sHoriz), 0.0);

        float sunAlignBroad = max(dot(normalize(R_broad), sunDir), 0.0);
        float sunAlignMicro = max(dot(normalize(R_micro), sunDir), 0.0);

        // Tier A: Warm molten golden highway stretching from the setting sun down the coast
        float pathSheen = pow(azAlign, 14.0) * (0.35 + 0.65 * vWaveCrest) * 0.72 + pow(sunAlignBroad, 18.0) * 0.58;
        // Tier B: High-HDR dancing diamond micro-facets on individual wave slopes (triggers dreamy UnrealBloomPass!)
        float sparkleNoise = atmoNoise2D(waveCoord * 2.8 + vec2(uTime * 2.2, -uTime * 1.8));
        float sparkleNoise2 = atmoNoise2D(waveCoord * 5.1 + vec2(-uTime * 2.7, uTime * 2.1));
        float facetMask = smoothstep(0.52, 0.88, sparkleNoise * 0.55 + sparkleNoise2 * 0.45);
        float diamondGlitter =
          pow(sunAlignMicro, 95.0) * 4.2 +
          pow(azAlign, 22.0) * facetMask * pow(vWaveCrest, 1.3) * 2.85;

        vec3 glitterTint =
          srgb2lin(vec3(1.00, 0.66, 0.20)) * 1.72 * w.x + // Vice Sunset 24K molten gold
          srgb2lin(vec3(1.00, 0.54, 0.15)) * 1.75 * w.y + // Canyon fiery copper-gold
          srgb2lin(vec3(0.72, 0.78, 1.00)) * 0.55 * w.z;  // Midnight silver-violet moonpath

        col += glitterTint * (pathSheen + diamondGlitter * (0.45 + 0.55 * distAtten));

        // Midnight Vice City Neon Skyline Shimmer Pillars on Dark Water (Biome 2)
        if (w.z > 0.005) {
          float neonWave1 = pow(0.5 + 0.5 * sin(R.x * 16.0 + N.x * 9.0), 6.0);
          float neonWave2 = pow(0.5 + 0.5 * cos(R.x * 11.0 - N.z * 8.0 + 1.4), 6.0);
          vec3 neonWaterGlow =
            srgb2lin(vec3(1.0, 0.14, 0.56)) * neonWave1 * 1.15 +
            srgb2lin(vec3(0.0, 0.90, 1.00)) * neonWave2 * 1.05;
          col += neonWaterGlow * fresnel * w.z * 0.75;
        }

        // 4. Shoreline Breaking Surf & Lacy White Sea-Foam Bands (岸边浪花白沫带)
        float foamNoise = atmoFbm4(waveCoord * 0.75 + vec2(uTime * 0.35, -uTime * 0.22));
        float surfZone = exp(-vShoreDist * 0.26);
        float surfPhase = sin(vShoreDist * 2.35 - uTime * 2.55 + foamNoise * 4.2);
        float surfLines = smoothstep(0.32, 0.88, surfPhase) * surfZone;
        float beachLipFoam = smoothstep(1.65, 0.18, vShoreDist + foamNoise * 0.85);
        // Subtle open-ocean whitecaps on sharp wave crests
        float crestFoam = smoothstep(0.76, 0.96, vWaveCrest + (foamNoise - 0.5) * 0.32) * shoreCalm * 0.42;

        float totalFoam = clamp(max(beachLipFoam * 0.92, surfLines * 0.82) + crestFoam, 0.0, 1.0);
        // Punch lacy holes into foam for realistic bubble texture
        float bubbleDetail = smoothstep(0.24, 0.68, foamNoise + totalFoam * 0.45);
        totalFoam *= bubbleDetail;

        vec3 foamColor =
          srgb2lin(vec3(1.00, 0.92, 0.88)) * w.x + // Warm sunset-lit sea foam
          srgb2lin(vec3(1.00, 0.82, 0.64)) * w.y + // Amber dusk river foam
          srgb2lin(vec3(0.62, 0.84, 1.00)) * w.z;  // Cyan-tinted midnight surf

        col = mix(col, foamColor * 1.08, totalFoam);

        // 5. Gentle Horizon Aerial Perspective (keeps deep ocean contrast crisp up to the distant sea-sky line!)
        float oceanFogD = uFogDensity * 0.56;
        float fogFactor = 1.0 - exp(-oceanFogD * oceanFogD * viewDist * viewDist);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 0.78));

        // Feathered wet-sand shoreline alpha edge (zero hard polygon seam!)
        float edgeAlpha = smoothstep(0.0, 0.72, vShoreDist + foamNoise * 0.42);

        gl_FragColor = vec4(max(col, vec3(0.0)), edgeAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.name = "ViceDynamicOceanMesh";
  // Right edge sits at x = -101.5 + 175/2 = -14.0 (right along the coastal palm beach)
  oceanMesh.position.set(-101.5, 0.0, -96.0);
  oceanMesh.frustumCulled = false;
  return { oceanMesh, oceanGeo, oceanMat };
}

// ============================================================================
// 4. Custom Cinematic Speed Vignette & Radial Chromatic Aberration ShaderPass
// ============================================================================
const ViceCinemaFXShader = {
  name: "ViceCinemaFXShader",
  uniforms: {
    tDiffuse: { value: null },
    uChromatic: { value: 0.0006 },
    uVignette: { value: 0.22 },
    uSpeedPulse: { value: 0.0 },
    uTrauma: { value: 0.0 },
    uTintColor: { value: new THREE.Color(0x1a0926) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uChromatic;
    uniform float uVignette;
    uniform float uSpeedPulse;
    uniform float uTrauma;
    uniform vec3 uTintColor;

    varying vec2 vUv;

    void main() {
      vec2 centered = vUv - 0.5;
      float r = length(centered);
      vec2 radialDir = r > 1e-5 ? centered / r : vec2(0.0);

      // Zero aberration at screen center (keeps Xiaohei & lane obstacles tack-sharp!),
      // smoothly ramping out toward screen edges during turbo dash & collision trauma.
      float edgeMask = pow(clamp(r * 1.42, 0.0, 1.25), 2.1);
      float shift = uChromatic * edgeMask;

      vec2 uvR = clamp(vUv + radialDir * shift, vec2(0.001), vec2(0.999));
      vec2 uvG = vUv;
      vec2 uvB = clamp(vUv - radialDir * shift, vec2(0.001), vec2(0.999));

      // Preserve full un-clamped linear HDR (> 1.0) for downstream OutputPass tone-mapping!
      float colR = texture2D(tDiffuse, uvR).r;
      vec4 centerSample = texture2D(tDiffuse, uvG);
      float colB = texture2D(tDiffuse, uvB).b;
      vec3 hdrCol = max(vec3(colR, centerSample.g, colB), vec3(0.0));

      // Subtle high-speed tunnel & cinematic anamorphic lens vignette
      vec2 anamorphic = centered * vec2(1.06, 1.24);
      float vigDist = dot(anamorphic, anamorphic);
      float vigAmount = clamp(vigDist * uVignette, 0.0, 0.62);

      // Gently tint deep corner vignette with Vice plum/indigo mood (+ subtle warm trauma rim)
      vec3 cornerTint = mix(uTintColor, vec3(0.32, 0.03, 0.04), clamp(uTrauma * 0.65, 0.0, 0.65));
      hdrCol = mix(hdrCol, hdrCol * 0.30 + cornerTint * 0.08, vigAmount);

      // Very subtle speed adrenaline micro-saturation boost during turbo vehicle dash
      if (uSpeedPulse > 0.01) {
        float luma = dot(hdrCol, vec3(0.2126, 0.7152, 0.0722));
        hdrCol = mix(vec3(luma), hdrCol, 1.0 + uSpeedPulse * 0.12);
      }

      gl_FragColor = vec4(max(hdrCol, vec3(0.0)), centerSample.a);
    }
  `,
};

// ============================================================================
// Helper: Resolve Flexible `biomeBlend` Inputs into Smooth Barycentric Weights
// ============================================================================
function resolveBiomeWeights(biomeBlend, distance, outVec3) {
  if (biomeBlend && typeof biomeBlend === "object") {
    // Support { from, to, t } or { index, blend } object convention
    const fromIdx =
      (((biomeBlend.from ?? biomeBlend.index ?? 0) % 3) + 3) % 3;
    const toIdx =
      (((biomeBlend.to ?? fromIdx + 1) % 3) + 3) % 3;
    const rawT = Math.max(0, Math.min(1, Number(biomeBlend.t ?? biomeBlend.blend ?? 0)));
    const t = rawT * rawT * (3 - 2 * rawT);
    const arr = [0, 0, 0];
    arr[fromIdx] += 1 - t;
    arr[toIdx] += t;
    return outVec3.set(arr[0], arr[1], arr[2]);
  }

  let phase = 0;
  if (Number.isFinite(biomeBlend)) {
    phase = ((biomeBlend % 3) + 3) % 3;
  } else {
    // Automatic smooth progression every 450m (gliding smoothly across the last 85m of each stage)
    const d = Math.max(0, Number(distance) || 0);
    const segLen = 450;
    const transitionLen = 85;
    const segIdx = Math.floor(d / segLen);
    const inSeg = d - segIdx * segLen;
    const frac =
      inSeg <= segLen - transitionLen
        ? 0
        : (inSeg - (segLen - transitionLen)) / transitionLen;
    phase = (((segIdx + frac) % 3) + 3) % 3;
  }

  const idxA = Math.floor(phase) % 3;
  const idxB = (idxA + 1) % 3;
  const rawFrac = phase - Math.floor(phase);
  const t = rawFrac * rawFrac * (3 - 2 * rawFrac);

  const weights = [0, 0, 0];
  weights[idxA] = 1 - t;
  weights[idxB] = t;
  return outVec3.set(weights[0], weights[1], weights[2]);
}

// ============================================================================
// Public Factory: createAtmosphereSystem(renderer, scene, camera, options)
// ============================================================================
export function createAtmosphereSystem(renderer, scene, camera, options = {}) {
  const {
    autoAdd = true,
    replaceLegacySkyWater = true,
    syncFog = true,
    environmentIntensity = 1.15,
    bloomThreshold = 0.82,
    bloomStrength = 0.52,
    bloomRadius = 0.45,
  } = options;

  // Ensure physically-grounded ACES Filmic HDR pipeline on the host renderer
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  if (!renderer.toneMapping || renderer.toneMapping === THREE.NoToneMapping) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
  }

  // Optionally hide legacy v1 placeholder flat water / dual-color sky sphere if still in scene
  if (replaceLegacySkyWater && scene) {
    scene.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mat = obj.material;
      if (
        mat.isShaderMaterial &&
        mat.side === THREE.BackSide &&
        mat.uniforms &&
        mat.uniforms.topColor &&
        mat.uniforms.bottomColor
      ) {
        obj.visible = false;
      } else if (
        mat.isMeshStandardMaterial &&
        Math.abs(obj.position.x + 72) < 1.5 &&
        Math.abs(obj.position.y + 0.01) < 0.03
      ) {
        obj.visible = false;
      }
    });
  }

  // 1. Procedural Multi-Theme HDRI PMREM Environment Generator
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileCubemapShader();
  const { envScene, envMat, envGeo } = createEnvBakeScene();

  // Pre-bake the 3 pure biome HDRIs so steady-state gameplay uses 0 ms/frame!
  const pureEnvRTs = [0, 1, 2].map((idx) => {
    envMat.uniforms.uBiomeWeights.value.set(
      idx === 0 ? 1 : 0,
      idx === 1 ? 1 : 0,
      idx === 2 ? 1 : 0
    );
    envMat.uniforms.uSunDir.value.copy(BIOME_THEMES[idx].sunDir);
    return pmremGenerator.fromScene(envScene, 0.015, 0.1, 100);
  });

  let transitionEnvRT = null;
  const lastBakedWeights = new THREE.Vector3(1, 0, 0);

  if (scene) {
    scene.environment = pureEnvRTs[0].texture;
    scene.environmentIntensity = environmentIntensity;
  }

  // 2. SkyDome & Dynamic OceanMesh
  const { skyDome, skyGeo, skyMat } = createSkyDomeMesh();
  const { oceanMesh, oceanGeo, oceanMat } = createOceanSurfaceMesh();

  if (autoAdd && scene) {
    scene.add(skyDome);
    scene.add(oceanMesh);
  }

  // 3. Next-Gen HDR Post-Processing EffectComposer Pipeline
  const sizeVec = new THREE.Vector2();
  renderer.getSize(sizeVec);
  const cssW = Math.max(1, sizeVec.x);
  const cssH = Math.max(1, sizeVec.y);
  const pixelRatio = renderer.getPixelRatio();

  const msaaSamples = renderer.capabilities && renderer.capabilities.isWebGL2 ? 4 : 0;
  const hdrTarget = new THREE.WebGLRenderTarget(
    Math.max(1, Math.floor(cssW * pixelRatio)),
    Math.max(1, Math.floor(cssH * pixelRatio)),
    {
      type: THREE.HalfFloatType,
      samples: msaaSamples,
    }
  );
  hdrTarget.texture.name = "ViceAtmosphere.HDRTarget";

  const composer = new EffectComposer(renderer, hdrTarget);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(cssW, cssH);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(cssW, cssH),
    bloomStrength,
    bloomRadius,
    bloomThreshold
  );
  composer.addPass(bloomPass);

  const cinemaPass = new ShaderPass(ViceCinemaFXShader);
  composer.addPass(cinemaPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  // Reusable scratch state (zero per-frame GC allocations!)
  let elapsedTime = 0;
  let smoothedSpeedBoost = 0;
  let smoothedTrauma = 0;
  const biomeWeights = new THREE.Vector3(1, 0, 0);
  const blendedSunDir = BIOME_THEMES[0].sunDir.clone();
  const blendedFogColor = BIOME_THEMES[0].fogColor.clone();
  const blendedSunColor = BIOME_THEMES[0].sunColor.clone();
  const blendedHemiSky = BIOME_THEMES[0].hemiSkyColor.clone();
  const blendedHemiGround = BIOME_THEMES[0].hemiGroundColor.clone();
  const blendedGroundColor = BIOME_THEMES[0].groundColor.clone();
  const tintSunset = new THREE.Color(0x260b24);
  const tintCanyon = new THREE.Color(0x290c06);
  const tintMidnight = new THREE.Color(0x090620);
  const blendedVignetteTint = new THREE.Color();

  function updateHDRIEnvironment(weights, sunDir) {
    if (!scene) return;
    const w0 = weights.x;
    const w1 = weights.y;
    const w2 = weights.z;

    if (w0 > 0.992) {
      scene.environment = pureEnvRTs[0].texture;
      lastBakedWeights.set(1, 0, 0);
      return;
    }
    if (w1 > 0.992) {
      scene.environment = pureEnvRTs[1].texture;
      lastBakedWeights.set(0, 1, 0);
      return;
    }
    if (w2 > 0.992) {
      scene.environment = pureEnvRTs[2].texture;
      lastBakedWeights.set(0, 0, 1);
      return;
    }

    // During active biome crossfades, re-bake smoothly at ~15 discrete steps (no frame stutter!)
    const deltaW =
      Math.abs(w0 - lastBakedWeights.x) +
      Math.abs(w1 - lastBakedWeights.y) +
      Math.abs(w2 - lastBakedWeights.z);
    if (!transitionEnvRT || deltaW > 0.08) {
      envMat.uniforms.uBiomeWeights.value.copy(weights);
      envMat.uniforms.uSunDir.value.copy(sunDir);
      const nextRT = pmremGenerator.fromScene(envScene, 0.015, 0.1, 100);
      if (transitionEnvRT) transitionEnvRT.dispose();
      transitionEnvRT = nextRT;
      scene.environment = transitionEnvRT.texture;
      lastBakedWeights.copy(weights);
    }
  }

  function applyBlendedState(weights) {
    const w0 = weights.x;
    const w1 = weights.y;
    const w2 = weights.z;
    const t0 = BIOME_THEMES[0];
    const t1 = BIOME_THEMES[1];
    const t2 = BIOME_THEMES[2];

    blendedSunDir
      .set(0, 0, 0)
      .addScaledVector(t0.sunDir, w0)
      .addScaledVector(t1.sunDir, w1)
      .addScaledVector(t2.sunDir, w2)
      .normalize();

    blendedFogColor.setRGB(
      t0.fogColor.r * w0 + t1.fogColor.r * w1 + t2.fogColor.r * w2,
      t0.fogColor.g * w0 + t1.fogColor.g * w1 + t2.fogColor.g * w2,
      t0.fogColor.b * w0 + t1.fogColor.b * w1 + t2.fogColor.b * w2
    );
    const fogDensity =
      t0.fogDensity * w0 + t1.fogDensity * w1 + t2.fogDensity * w2;

    blendedSunColor.setRGB(
      t0.sunColor.r * w0 + t1.sunColor.r * w1 + t2.sunColor.r * w2,
      t0.sunColor.g * w0 + t1.sunColor.g * w1 + t2.sunColor.g * w2,
      t0.sunColor.b * w0 + t1.sunColor.b * w1 + t2.sunColor.b * w2
    );
    blendedHemiSky.setRGB(
      t0.hemiSkyColor.r * w0 + t1.hemiSkyColor.r * w1 + t2.hemiSkyColor.r * w2,
      t0.hemiSkyColor.g * w0 + t1.hemiSkyColor.g * w1 + t2.hemiSkyColor.g * w2,
      t0.hemiSkyColor.b * w0 + t1.hemiSkyColor.b * w1 + t2.hemiSkyColor.b * w2
    );
    blendedHemiGround.setRGB(
      t0.hemiGroundColor.r * w0 + t1.hemiGroundColor.r * w1 + t2.hemiGroundColor.r * w2,
      t0.hemiGroundColor.g * w0 + t1.hemiGroundColor.g * w1 + t2.hemiGroundColor.g * w2,
      t0.hemiGroundColor.b * w0 + t1.hemiGroundColor.b * w1 + t2.hemiGroundColor.b * w2
    );
    blendedGroundColor.setRGB(
      t0.groundColor.r * w0 + t1.groundColor.r * w1 + t2.groundColor.r * w2,
      t0.groundColor.g * w0 + t1.groundColor.g * w1 + t2.groundColor.g * w2,
      t0.groundColor.b * w0 + t1.groundColor.b * w1 + t2.groundColor.b * w2
    );

    skyMat.uniforms.uBiomeWeights.value.copy(weights);
    skyMat.uniforms.uSunDir.value.copy(blendedSunDir);

    oceanMat.uniforms.uBiomeWeights.value.copy(weights);
    oceanMat.uniforms.uSunDir.value.copy(blendedSunDir);
    oceanMat.uniforms.uFogColor.value.copy(blendedFogColor);
    oceanMat.uniforms.uFogDensity.value = fogDensity;

    if (syncFog && scene && scene.fog) {
      scene.fog.color.copy(blendedFogColor);
      if ("density" in scene.fog) {
        scene.fog.density = fogDensity;
      }
    }

    if (scene) {
      scene.environmentIntensity =
        environmentIntensity *
        ((t0.envIntensity * w0 + t1.envIntensity * w1 + t2.envIntensity * w2) /
          1.15);
    }

    updateHDRIEnvironment(weights, blendedSunDir);
  }

  /**
   * Advance sky, ocean waves, multi-theme HDRI reflections & post-processing FX.
   * @param {number} dt         Frame delta time in seconds
   * @param {number} distance   Traveled distance in meters
   * @param {number} speedRatio Normalized speed (0..1, or >1 during vehicle turbo)
   * @param {number} trauma     Impact/crash shake trauma (0..1)
   * @param {number|object} [biomeBlend] Continuous biome stage (0 -> 1 -> 2 -> 3...)
   */
  function update(dt = 1 / 60, distance = 0, speedRatio = 0, trauma = 0, biomeBlend = undefined) {
    const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 1 / 60;
    const safeDist = Number.isFinite(distance) ? distance : 0;
    elapsedTime += safeDt;

    // Keep SkyDome & Ocean horizon centered with camera so camera.far never clips them
    if (camera) {
      skyDome.position.set(camera.position.x, 0, camera.position.z);
      oceanMesh.position.z = camera.position.z - 101.0;
    }

    skyMat.uniforms.uTime.value = elapsedTime;
    oceanMat.uniforms.uTime.value = elapsedTime;
    oceanMat.uniforms.uTravelZ.value = safeDist;

    // Smooth 3-stage biome interpolation
    resolveBiomeWeights(biomeBlend, safeDist, biomeWeights);
    applyBlendedState(biomeWeights);

    // Normalize speedRatio gracefully whether caller passes 0..1 or speed/BASE_SPEED (1..2.5)
    const rawSpeed = Number.isFinite(speedRatio) ? Math.max(0, speedRatio) : 0;
    const normalizedTurbo =
      rawSpeed > 1.18
        ? Math.min(1.25, (rawSpeed - 1.0) / 1.45)
        : Math.max(0, Math.min(1.2, (rawSpeed - 0.45) / 0.55));
    const rawTrauma = Number.isFinite(trauma) ? Math.max(0, Math.min(1.2, trauma)) : 0;

    const lerpRate = safeDt > 0 ? Math.min(1, safeDt * 10.0) : 1.0;
    smoothedSpeedBoost += (normalizedTurbo - smoothedSpeedBoost) * lerpRate;
    smoothedTrauma = Math.max(
      rawTrauma,
      smoothedTrauma - safeDt * 2.4
    );

    // Dynamic Bloom (base ~0.52, subtly elevated in Neon Midnight & turbo dash)
    const targetBloom =
      bloomStrength +
      biomeWeights.z * 0.08 +
      smoothedSpeedBoost * 0.06;
    bloomPass.strength = targetBloom;

    // Dynamic Radial Chromatic Aberration & Speed Tunnel Vignette
    cinemaPass.uniforms.uChromatic.value =
      0.00045 + smoothedSpeedBoost * 0.0038 + smoothedTrauma * 0.0082;
    cinemaPass.uniforms.uVignette.value =
      0.20 + smoothedSpeedBoost * 0.14 + smoothedTrauma * 0.22;
    cinemaPass.uniforms.uSpeedPulse.value = Math.min(1.0, smoothedSpeedBoost);
    cinemaPass.uniforms.uTrauma.value = Math.min(1.0, smoothedTrauma);

    blendedVignetteTint.setRGB(
      tintSunset.r * biomeWeights.x + tintCanyon.r * biomeWeights.y + tintMidnight.r * biomeWeights.z,
      tintSunset.g * biomeWeights.x + tintCanyon.g * biomeWeights.y + tintMidnight.g * biomeWeights.z,
      tintSunset.b * biomeWeights.x + tintCanyon.b * biomeWeights.y + tintMidnight.b * biomeWeights.z
    );
    cinemaPass.uniforms.uTintColor.value.copy(blendedVignetteTint);
  }

  function setSize(width, height) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const pr = renderer.getPixelRatio();
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    bloomPass.resolution.set(w * pr, h * pr);
  }

  function render(dt) {
    composer.render(dt);
  }

  function setBiome(biomeBlend) {
    resolveBiomeWeights(biomeBlend, 0, biomeWeights);
    applyBlendedState(biomeWeights);
  }

  function getLightingState() {
    const w0 = biomeWeights.x;
    const w1 = biomeWeights.y;
    const w2 = biomeWeights.z;
    const t0 = BIOME_THEMES[0];
    const t1 = BIOME_THEMES[1];
    const t2 = BIOME_THEMES[2];
    return {
      biomeWeights,
      sunDirection: blendedSunDir,
      sunColor: blendedSunColor,
      sunIntensity:
        t0.sunIntensity * w0 + t1.sunIntensity * w1 + t2.sunIntensity * w2,
      fogColor: blendedFogColor,
      fogDensity:
        t0.fogDensity * w0 + t1.fogDensity * w1 + t2.fogDensity * w2,
      hemiSkyColor: blendedHemiSky,
      hemiGroundColor: blendedHemiGround,
      hemiIntensity:
        t0.hemiIntensity * w0 + t1.hemiIntensity * w1 + t2.hemiIntensity * w2,
      groundColor: blendedGroundColor,
    };
  }

  function dispose() {
    if (skyDome.parent) skyDome.parent.remove(skyDome);
    if (oceanMesh.parent) oceanMesh.parent.remove(oceanMesh);
    skyGeo.dispose();
    skyMat.dispose();
    oceanGeo.dispose();
    oceanMat.dispose();
    envGeo.dispose();
    envMat.dispose();
    for (const rt of pureEnvRTs) rt.dispose();
    if (transitionEnvRT) transitionEnvRT.dispose();
    pmremGenerator.dispose();
    composer.dispose();
    bloomPass.dispose();
    outputPass.dispose();
    if (cinemaPass.material) cinemaPass.material.dispose();
    if (cinemaPass.fsQuad) cinemaPass.fsQuad.dispose();
  }

  // Initialize frame-0 atmosphere immediately so scene.environment & sky are ready before first render
  update(0, 0, 0, 0, 0);

  return {
    composer,
    renderPass,
    bloomPass,
    cinemaPass,
    outputPass,
    skyDome,
    oceanMesh,
    sunDirection: blendedSunDir,
    biomeWeights,
    update,
    setSize,
    render,
    setBiome,
    getLightingState,
    dispose,
  };
}

export default createAtmosphereSystem;
