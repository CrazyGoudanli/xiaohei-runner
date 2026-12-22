import * as THREE from "./vendor/three.module.js";
import { GLTFLoader } from "./vendor/GLTFLoader.js";
import * as SkeletonUtils from "./vendor/SkeletonUtils.js";
import { SoundEngine } from "./audio.js";

// ============================================================================
// Constants & Travel Biomes
// ============================================================================
const LANES = [-2.35, 0.0, 2.35];
const INITIAL_TIME = 45.0;
const MAX_TIME = 60.0;
const BASE_SPEED = 15.5;
const MAX_RUN_SPEED = 26.5;
const MOTO_SPEED = 35.0;
const CAR_SPEED = 39.5;
const GRAVITY = -31.0;
const JUMP_VELOCITY = 11.4;

const BIOMES = [
  {
    code: "G66",
    name: "椰风阳光海岸",
    skyTop: 0x1e88e5,
    skyHorizon: 0x8be9fd,
    fogColor: 0x8ad8f0,
    groundColor: 0xe7cfa1, // warm coastal sand shoulder
    waterColor: 0x0fb9b1,
    sunColor: 0xfff5d6,
    sunIntensity: 2.5,
    ambIntensity: 1.15,
    trees: ["palm_tree", "green_tree"],
    props: ["streetlight", "road_sign", "rock"],
  },
  {
    code: "G318",
    name: "落日红岩峡谷",
    skyTop: 0x8c2d19,
    skyHorizon: 0xffb347,
    fogColor: 0xf29f58,
    groundColor: 0xc97a4b, // red-rock canyon shoulder
    waterColor: 0xb85d38,
    sunColor: 0xffbe6b,
    sunIntensity: 2.7,
    ambIntensity: 1.05,
    trees: ["autumn_tree", "rock"],
    props: ["road_sign", "rock", "streetlight"],
  },
  {
    code: "N88",
    name: "霓虹小镇夜市",
    skyTop: 0x11152e,
    skyHorizon: 0x4b2b63,
    fogColor: 0x2c2046,
    groundColor: 0x262b38, // urban twilight shoulder
    waterColor: 0x191d2b,
    sunColor: 0xc9b8ff,
    sunIntensity: 1.65,
    ambIntensity: 1.25,
    trees: ["green_tree", "palm_tree"],
    props: ["shop_building", "streetlight", "road_sign"],
  },
];

const MODEL_MANIFEST = {
  xiaohei: "./models/xiaohei.glb",
  cola: "./models/cola.glb",
  burger: "./models/burger.glb",
  chicken_wing: "./models/chicken_wing.glb",
  turkey: "./models/turkey.glb",
  motorcycle: "./models/motorcycle.glb",
  car_convertible: "./models/car_convertible.glb",
  car_sports: "./models/car_sports.glb",
  dog_husky: "./models/dog_husky.glb",
  dog_wolf: "./models/dog_wolf.glb",
  bad_cat: "./models/bad_cat.glb",
  calico_cat: "./models/calico_cat.glb",
  pothole_pit: "./models/pothole_pit.glb",
  barrier: "./models/barrier.glb",
  cone: "./models/cone.glb",
  palm_tree: "./models/palm_tree.glb",
  autumn_tree: "./models/autumn_tree.glb",
  green_tree: "./models/green_tree.glb",
  rock: "./models/rock.glb",
  streetlight: "./models/streetlight.glb",
  road_sign: "./models/road_sign.glb",
  shop_building: "./models/shop_building.glb",
};

// ============================================================================
// DOM Elements
// ============================================================================
const canvas = document.getElementById("game-canvas");
const hudEl = document.getElementById("hud");
const loadingScreen = document.getElementById("loading-screen");
const loadingText = document.getElementById("loading-text");
const loadingFill = document.getElementById("loading-fill");
const startScreen = document.getElementById("start-screen");
const gameoverScreen = document.getElementById("gameover-screen");
const startBtn = document.getElementById("start-btn");
const restartBtn = document.getElementById("restart-btn");
const muteBtn = document.getElementById("mute-btn");

const biomeCodeEl = document.getElementById("biome-code");
const biomeNameEl = document.getElementById("biome-name");
const distanceValEl = document.getElementById("distance-val");
const speedValEl = document.getElementById("speed-val");
const timerPlateEl = document.getElementById("timer-plate");
const timerValEl = document.getElementById("timer-val");
const timerFillEl = document.getElementById("timer-fill");
const timeDeltasEl = document.getElementById("time-deltas");
const bestValEl = document.getElementById("best-val");
const comboChipEl = document.getElementById("combo-chip");
const toastLayerEl = document.getElementById("toast-layer");
const vehicleHudEl = document.getElementById("vehicle-hud");
const vehicleTitleEl = document.getElementById("vehicle-title");
const vehicleTimeEl = document.getElementById("vehicle-time");
const vehicleBarFillEl = document.getElementById("vehicle-bar-fill");
const speedLinesEl = document.getElementById("speed-lines");
const damageFlashEl = document.getElementById("damage-flash");
const touchHintEl = document.getElementById("touch-hint");

const finalDistanceEl = document.getElementById("final-distance");
const newRecordTagEl = document.getElementById("new-record-tag");
const statBiomeEl = document.getElementById("stat-biome");
const statFoodEl = document.getElementById("stat-food");
const statVehicleEl = document.getElementById("stat-vehicle");
const statHitsEl = document.getElementById("stat-hits");

// ============================================================================
// Renderer, Scene, Camera & Lighting
// ============================================================================
const sound = new SoundEngine();
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(BIOMES[0].fogColor, 0.0115);

const camera = new THREE.PerspectiveCamera(
  54,
  window.innerWidth / window.innerHeight,
  0.2,
  190
);

// Sky Dome with vertical gradient shader
const skyGeo = new THREE.SphereGeometry(145, 24, 16);
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: {
    topColor: { value: new THREE.Color(BIOMES[0].skyTop) },
    bottomColor: { value: new THREE.Color(BIOMES[0].skyHorizon) },
  },
  vertexShader: `
    varying vec3 vWorldPos;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: `
    uniform vec3 topColor;
    uniform vec3 bottomColor;
    varying vec3 vWorldPos;
    void main() {
      float h = clamp(normalize(vWorldPos).y * 1.4 + 0.08, 0.0, 1.0);
      gl_FragColor = vec4(mix(bottomColor, topColor, pow(h, 0.72)), 1.0);
    }
  `,
});
const skyDome = new THREE.Mesh(skyGeo, skyMat);
scene.add(skyDome);

const hemiLight = new THREE.HemisphereLight(0xffffff, 0x5c5346, BIOMES[0].ambIntensity);
hemiLight.position.set(0, 30, 0);
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(BIOMES[0].sunColor, BIOMES[0].sunIntensity);
dirLight.position.set(14, 24, 12);
dirLight.castShadow = true;
dirLight.shadow.mapSize.set(1024, 1024);
dirLight.shadow.camera.near = 2;
dirLight.shadow.camera.far = 70;
dirLight.shadow.camera.left = -14;
dirLight.shadow.camera.right = 14;
dirLight.shadow.camera.top = 18;
dirLight.shadow.camera.bottom = -28;
dirLight.shadow.bias = -0.0008;
scene.add(dirLight);
scene.add(dirLight.target);

// ============================================================================
// Highway Road & Scrolling Striping Infrastructure
// ============================================================================
const ROAD_LEN = 220;
const roadGroup = new THREE.Group();
scene.add(roadGroup);

// Procedural crisp asphalt + yellow edge lines + dashed white lane dividers texture
function createHighwayTexture() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const g = c.getContext("2d");

  // Asphalt base
  g.fillStyle = "#2b303a";
  g.fillRect(0, 0, 512, 512);

  // Subtle asphalt grain
  for (let i = 0; i < 4500; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 36 + Math.floor(Math.random() * 24);
    g.fillStyle = `rgb(${v},${v + 3},${v + 8})`;
    g.fillRect(x, y, 2, 2);
  }

  // Curb shoulders
  g.fillStyle = "#484f5c";
  g.fillRect(0, 0, 26, 512);
  g.fillRect(486, 0, 26, 512);

  // Double highway amber-yellow outer lines
  g.fillStyle = "#ffb800";
  g.fillRect(32, 0, 9, 512);
  g.fillRect(471, 0, 9, 512);

  // Dashed white 3-lane dividers (at 1/3 and 2/3 of active road width)
  g.fillStyle = "#f5f7fa";
  const dividerX = [178, 326];
  for (const dx of dividerX) {
    for (let y = 18; y < 512; y += 128) {
      g.fillRect(dx, y, 8, 72);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 24);
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

const highwayTex = createHighwayTexture();
const roadMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(8.8, ROAD_LEN),
  new THREE.MeshStandardMaterial({
    map: highwayTex,
    roughness: 0.86,
    metalness: 0.06,
  })
);
roadMesh.rotation.x = -Math.PI / 2;
roadMesh.position.set(0, 0, -ROAD_LEN * 0.42);
roadMesh.receiveShadow = true;
roadGroup.add(roadMesh);

// Guardrail curbs
const curbMat = new THREE.MeshStandardMaterial({ color: 0xd9dee8, roughness: 0.6 });
for (const side of [-1, 1]) {
  const curb = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, ROAD_LEN), curbMat);
  curb.position.set(side * 4.52, 0.08, -ROAD_LEN * 0.42);
  curb.receiveShadow = true;
  roadGroup.add(curb);
}

// Left & right terrain shoulders + scenic outer water/canyon strip
const groundMat = new THREE.MeshStandardMaterial({
  color: BIOMES[0].groundColor,
  roughness: 0.94,
});
const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(240, ROAD_LEN), groundMat);
groundMesh.rotation.x = -Math.PI / 2;
groundMesh.position.set(0, -0.03, -ROAD_LEN * 0.42);
groundMesh.receiveShadow = true;
roadGroup.add(groundMesh);

const waterMat = new THREE.MeshStandardMaterial({
  color: BIOMES[0].waterColor,
  roughness: 0.32,
  metalness: 0.15,
});
const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(110, ROAD_LEN), waterMat);
waterMesh.rotation.x = -Math.PI / 2;
waterMesh.position.set(-72, -0.01, -ROAD_LEN * 0.42);
roadGroup.add(waterMesh);

// ============================================================================
// Asset Registry & Model Factory (100% Real Loaded GLBs)
// ============================================================================
const rawGltfs = {};
let loadedCount = 0;
const totalModels = Object.keys(MODEL_MANIFEST).length;

function prepareMaterials(root, castShadow = true, receiveShadow = true) {
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = castShadow;
      o.receiveShadow = receiveShadow;
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          m.needsUpdate = true;
        }
      }
    }
  });
}

// Clone a loaded GLB and normalize its bounding box so min.y = 0, X/Z centered, and max dimension / height matches target
const boundsCache = new Map();

function spawnNormalizedModel(key, targetSize, mode = "height", castShadow = true) {
  const gltf = rawGltfs[key];
  if (!gltf) throw new Error(`Missing loaded GLB: ${key}`);

  const isSkinned = key === "xiaohei" || key.startsWith("dog_");
  const inner = isSkinned ? SkeletonUtils.clone(gltf.scene) : gltf.scene.clone(true);
  prepareMaterials(inner, castShadow, true);

  let info = boundsCache.get(key);
  if (!info) {
    const probe = isSkinned ? SkeletonUtils.clone(gltf.scene) : gltf.scene.clone(true);
    probe.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(probe);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    info = { minY: box.min.y, size, center };
    boundsCache.set(key, info);
  }

  let refDim = info.size.y;
  if (mode === "length") refDim = Math.max(info.size.x, info.size.z);
  else if (mode === "max") refDim = Math.max(info.size.x, info.size.y, info.size.z);

  const scale = targetSize / Math.max(refDim, 0.0001);
  inner.scale.multiplyScalar(scale);
  inner.position.set(
    -info.center.x * scale,
    -info.minY * scale,
    -info.center.z * scale
  );

  const wrapper = new THREE.Group();
  wrapper.add(inner);
  wrapper.userData.inner = inner;
  wrapper.userData.animations = gltf.animations || [];
  wrapper.userData.normScale = scale;
  return wrapper;
}

// ============================================================================
// Player Rig: Xiaohei + Mountable 3D Motorcycle & Convertible Sports Car
// ============================================================================
const playerGroup = new THREE.Group();
scene.add(playerGroup);

let xiaoheiWrap = null;
let xiaoheiMixer = null;
const xiaoheiActions = {};
let activeBaseAction = null;
let activeOneShot = null;

// Mountable 3D Vehicles attached to playerGroup (toggled during invincible dash!)
let mountMotoWrap = null;
let mountCarWrap = null;
let mountMotoWheels = [];
let mountCarWheels = [];
let showcaseMotoWrap = null;

// Soft blob shadow ring directly beneath Xiaohei so jump height is super easy to judge!
const shadowGeo = new THREE.CircleGeometry(0.56, 24);
const shadowMat = new THREE.MeshBasicMaterial({
  color: 0x080a0f,
  transparent: true,
  opacity: 0.44,
  depthWrite: false,
});
const blobShadow = new THREE.Mesh(shadowGeo, shadowMat);
blobShadow.rotation.x = -Math.PI / 2;
blobShadow.position.y = 0.015;
scene.add(blobShadow);

// Invincible aura shield ring under vehicle during dash
const auraGeo = new THREE.RingGeometry(0.95, 1.25, 32);
const auraMat = new THREE.MeshBasicMaterial({
  color: 0x18d4ff,
  side: THREE.DoubleSide,
  transparent: true,
  opacity: 0.75,
  depthWrite: false,
});
const vehicleAura = new THREE.Mesh(auraGeo, auraMat);
vehicleAura.rotation.x = -Math.PI / 2;
vehicleAura.position.y = 0.03;
vehicleAura.visible = false;
playerGroup.add(vehicleAura);

function collectWheels(root) {
  const wheels = [];
  root.traverse((n) => {
    if (n.name && n.name.toLowerCase().includes("wheel")) {
      wheels.push(n);
    }
  });
  return wheels;
}

function setupPlayerAndMounts() {
  // 1. Xiaohei 3D Character (faces +Z natively -> rotate Math.PI to sprint along -Z!)
  xiaoheiWrap = spawnNormalizedModel("xiaohei", 1.18, "height", true);
  xiaoheiWrap.rotation.y = Math.PI;
  playerGroup.add(xiaoheiWrap);

  xiaoheiMixer = new THREE.AnimationMixer(xiaoheiWrap.userData.inner);
  for (const clip of xiaoheiWrap.userData.animations) {
    const act = xiaoheiMixer.clipAction(clip);
    xiaoheiActions[clip.name] = act;
  }

  // 2. Mounted Cruiser Motorcycle (motorcycle.glb)
  mountMotoWrap = spawnNormalizedModel("motorcycle", 1.72, "length", true);
  mountMotoWrap.rotation.y = Math.PI;
  mountMotoWrap.visible = false;
  mountMotoWheels = collectWheels(mountMotoWrap);
  playerGroup.add(mountMotoWrap);

  // 3. Mounted Open-Top Roadster Car (car_convertible.glb)
  mountCarWrap = spawnNormalizedModel("car_convertible", 2.45, "length", true);
  mountCarWrap.rotation.y = Math.PI;
  mountCarWrap.visible = false;
  mountCarWheels = collectWheels(mountCarWrap);
  playerGroup.add(mountCarWrap);

  // 4. Title-Screen Parked Cruiser Motorcycle beside Xiaohei!
  showcaseMotoWrap = spawnNormalizedModel("motorcycle", 1.65, "length", true);
  showcaseMotoWrap.position.set(1.18, 0, -0.25);
  showcaseMotoWrap.rotation.y = -0.58;
  scene.add(showcaseMotoWrap);

  playBaseAnim("Idle", 0.05);
}

function playBaseAnim(name, fade = 0.16) {
  const next = xiaoheiActions[name];
  if (!next || activeBaseAction === next) return;
  next.reset();
  next.setLoop(THREE.LoopRepeat, Infinity);
  next.clampWhenFinished = false;
  next.play();
  if (activeBaseAction) {
    activeBaseAction.crossFadeTo(next, fade, false);
  }
  activeBaseAction = next;
}

function triggerReactionAnim(name, duration = 0.72) {
  const act = xiaoheiActions[name];
  if (!act) return;
  if (activeOneShot && activeOneShot !== act) {
    activeOneShot.stop();
  }
  if (activeBaseAction) {
    activeBaseAction.setEffectiveWeight(0.12);
  }
  activeOneShot = act;
  act.reset();
  act.setLoop(THREE.LoopOnce, 1);
  act.clampWhenFinished = false;
  act.setEffectiveWeight(1.0);
  act.fadeIn(0.06);
  act.play();
  state.reactionName = name;
  state.reactionTimer = duration;
}

// ============================================================================
// Game State
// ============================================================================
const BEST_KEY = "xiaohei_runner_best_m_v1";
let bestDistance = Number(localStorage.getItem(BEST_KEY) || 0) || 0;
bestValEl.textContent = `${Math.floor(bestDistance)} m`;

const state = {
  phase: "loading", // 'loading' | 'title' | 'playing' | 'gameover'
  lane: 1, // 0 (left), 1 (center), 2 (right)
  x: 0,
  y: 0,
  vy: 0,
  isGrounded: true,
  rollTimer: 0,
  speed: BASE_SPEED,
  distance: 0,
  timeRemaining: INITIAL_TIME,
  biomeIndex: 0,
  combo: 0,
  comboTimer: 0,

  // Vehicle dash ('none' | 'motorcycle' | 'car')
  vehicleType: "none",
  vehicleTimer: 0,
  vehicleMaxTime: 0,

  // Reactions & Invulnerability
  invulnTimer: 0,
  stumbleSlowTimer: 0,
  reactionName: "",
  reactionTimer: 0,
  shakeTimer: 0,
  shakeIntensity: 0,
  lastUrgentSec: -1,

  // Telemetry & Postcard stats
  foodsEaten: 0,
  vehiclesUsed: 0,
  obstaclesHit: 0,
  obstaclesSmashed: 0,
  lastEvent: "",
};

// ============================================================================
// World Spawners: Interactive Pickups, Hazards, Scenic Props & 3D Particles
// ============================================================================
const entities = []; // active lane items (food, vehicle pickups, obstacles)
const flyingDebris = []; // obstacles smashed flying during vehicle dash!
const sceneryProps = []; // roadside trees, streetlights, signs, shops, rocks
const particles = []; // 3D celebratory stars, exhaust flames, dust puffs

const entitiesGroup = new THREE.Group();
const sceneryGroup = new THREE.Group();
const particlesGroup = new THREE.Group();
scene.add(entitiesGroup, sceneryGroup, particlesGroup);

let nextWaveZ = -26;
let waveCounter = 0;

// Shared pickup halo geometries (visual ground ring under real 3D GLB models for instant readability)
const foodHaloGeo = new THREE.RingGeometry(0.36, 0.48, 20);
const foodHaloMat = new THREE.MeshBasicMaterial({
  color: 0xffd166,
  side: THREE.DoubleSide,
  transparent: true,
  opacity: 0.65,
  depthWrite: false,
});

const vehiclePadGeo = new THREE.CylinderGeometry(0.95, 1.05, 0.08, 24);
const vehiclePadMat = new THREE.MeshStandardMaterial({
  color: 0x18d4ff,
  emissive: 0x0b7fab,
  emissiveIntensity: 0.9,
  roughness: 0.25,
});

const pitVoidGeo = new THREE.CircleGeometry(0.76, 20);
const pitVoidMat = new THREE.MeshBasicMaterial({ color: 0x07080c });
const pitRimGeo = new THREE.RingGeometry(0.74, 0.95, 20);
const pitRimMat = new THREE.MeshBasicMaterial({
  color: 0xff5a36,
  side: THREE.DoubleSide,
  transparent: true,
  opacity: 0.72,
});

function createFoodEntity(foodKind, lane, z, yOffset = 0.48) {
  const specs = {
    cola: { model: "cola", size: 0.62, mode: "height", bonus: 4.0, label: "🥤 冰爽可乐 +4.0s" },
    wing: {
      model: Math.random() < 0.55 ? "turkey" : "chicken_wing",
      size: 0.62,
      mode: "max",
      bonus: 5.0,
      label: "🍗 豪迈烤鸡翅 +5.0s",
    },
    burger: { model: "burger", size: 0.66, mode: "max", bonus: 6.5, label: "🍔 双层大汉堡 +6.5s" },
  };
  const cfg = specs[foodKind] || specs.burger;
  const group = new THREE.Group();
  const model = spawnNormalizedModel(cfg.model, cfg.size, cfg.mode, true);
  model.position.y = yOffset;
  if (foodKind === "cola") model.rotation.z = 0.18;
  group.add(model);

  const halo = new THREE.Mesh(foodHaloGeo, foodHaloMat);
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.025;
  group.add(halo);

  group.position.set(LANES[lane], 0, z);
  entitiesGroup.add(group);

  entities.push({
    category: "food",
    subType: foodKind,
    lane,
    x: LANES[lane],
    y: yOffset,
    z,
    radius: 0.72,
    height: 0.9,
    bonusTime: cfg.bonus,
    label: cfg.label,
    group,
    visual: model,
    phase: Math.random() * Math.PI * 2,
    active: true,
  });
}

function createVehiclePickup(vehKind, lane, z) {
  const isCar = vehKind === "car";
  const modelKey = isCar ? "car_sports" : "motorcycle";
  const group = new THREE.Group();

  const pad = new THREE.Mesh(vehiclePadGeo, vehiclePadMat);
  pad.position.y = 0.04;
  group.add(pad);

  const model = spawnNormalizedModel(modelKey, isCar ? 1.85 : 1.55, "length", true);
  model.position.y = 0.12;
  model.rotation.y = 0.55;
  group.add(model);

  group.position.set(LANES[lane], 0, z);
  entitiesGroup.add(group);

  entities.push({
    category: "vehicle",
    subType: vehKind,
    lane,
    x: LANES[lane],
    y: 0,
    z,
    radius: 0.98,
    height: 1.3,
    bonusTime: isCar ? 8.0 : 6.0,
    dashDuration: isCar ? 8.0 : 7.0,
    label: isCar ? "🏎️ 敞篷跑车 +8.0s · 无敌狂飙！" : "🏍️ 豪迈摩托 +6.0s · 无敌冲锋！",
    group,
    visual: model,
    phase: Math.random() * Math.PI * 2,
    active: true,
  });
}

function createHazardEntity(hazardKind, lane, z) {
  const group = new THREE.Group();
  let mixer = null;
  let height = 0.95;
  let radius = 0.74;
  let vz = 0;
  let prowlCenter = LANES[lane];
  let prowlAmp = 0;
  let label = "";
  let visual = null;

  if (hazardKind === "dog") {
    const dogKey = Math.random() < 0.5 ? "dog_husky" : "dog_wolf";
    visual = spawnNormalizedModel(dogKey, 0.98, "height", true);
    // Dog natively faces +Z (straight towards oncoming Xiaohei!)
    group.add(visual);
    mixer = new THREE.AnimationMixer(visual.userData.inner);
    const clips = visual.userData.animations;
    const gallop =
      clips.find((c) => c.name.includes("Gallop") && !c.name.includes("Jump")) ||
      clips.find((c) => c.name.includes("Attack")) ||
      clips[0];
    if (gallop) {
      const act = mixer.clipAction(gallop);
      act.timeScale = 1.25;
      act.play();
    }
    vz = 4.6; // Charges aggressively towards Xiaohei!
    height = 0.92;
    radius = 0.72;
    label = "🐕 拦路恶犬！-6.0s";
  } else if (hazardKind === "cat") {
    const catKey = Math.random() < 0.55 ? "bad_cat" : "calico_cat";
    visual = spawnNormalizedModel(catKey, 0.74, "height", true);
    group.add(visual);
    // Bad cat prowls mischievously across adjacent lane boundary!
    const dir = lane === 0 ? 1 : lane === 2 ? -1 : Math.random() < 0.5 ? 1 : -1;
    prowlCenter = LANES[lane] + dir * 0.58;
    prowlAmp = 0.68;
    height = 0.72;
    radius = 0.66;
    label = "🐈 坏猫咪挠人！-6.0s";
  } else if (hazardKind === "pothole") {
    // Sunken road pothole pit + dark void + warning cones
    visual = spawnNormalizedModel("pothole_pit", 1.85, "length", false);
    visual.position.y = -0.055;
    group.add(visual);

    const voidDisc = new THREE.Mesh(pitVoidGeo, pitVoidMat);
    voidDisc.rotation.x = -Math.PI / 2;
    voidDisc.position.y = 0.072;
    group.add(voidDisc);

    const rim = new THREE.Mesh(pitRimGeo, pitRimMat);
    rim.rotation.x = -Math.PI / 2;
    rim.position.y = 0.075;
    group.add(rim);

    // Flanking real 3D Kenney construction cones
    for (const sx of [-0.82, 0.82]) {
      const cone = spawnNormalizedModel("cone", 0.44, "height", true);
      cone.position.set(sx, 0, 0.55);
      group.add(cone);
    }
    height = 0.38; // Easy to leap cleanly over!
    radius = 0.78;
    label = "🕳️ 踩中路面大坑！-6.0s";
  } else {
    // Road construction barrier (jumpable!)
    visual = spawnNormalizedModel("barrier", 0.88, "height", true);
    // Scale wider across lane
    visual.scale.x *= 1.35;
    group.add(visual);
    height = 0.84;
    radius = 0.75;
    label = "🚧 撞上施工路障！-6.0s";
  }

  group.position.set(LANES[lane], 0, z);
  entitiesGroup.add(group);

  entities.push({
    category: "hazard",
    subType: hazardKind,
    lane,
    x: LANES[lane],
    y: 0,
    z,
    vz,
    prowlCenter,
    prowlAmp,
    phase: Math.random() * Math.PI * 2,
    radius,
    height,
    penaltyTime: 6.0,
    label,
    group,
    visual,
    mixer,
    active: true,
  });
}

// Spawn fair, Subway-Surfers-style rhythmic waves (always leaving >=1 clear path + rewarding jump arcs!)
function spawnNextWave() {
  waveCounter++;
  const z = nextWaveZ;
  const lanesOrder = [0, 1, 2].sort(() => Math.random() - 0.5);
  const safeLane = lanesOrder[0];
  const hazardLanes =
    Math.random() < 0.58 ? [lanesOrder[1], lanesOrder[2]] : [lanesOrder[1]];

  const hazardPool = ["dog", "cat", "pothole", "pothole", "dog", "cat", "barrier"];
  for (const hl of hazardLanes) {
    const hKind = hazardPool[Math.floor(Math.random() * hazardPool.length)];
    createHazardEntity(hKind, hl, z);

    // 45% chance to place a tempting Subway-Surfers parabolic food arc RIGHT OVER a pothole or barrier!
    if ((hKind === "pothole" || hKind === "barrier") && Math.random() < 0.48) {
      const arcFood = ["cola", "wing", "burger"][Math.floor(Math.random() * 3)];
      createFoodEntity(arcFood, hl, z + 2.4, 1.15);
      createFoodEntity(arcFood, hl, z, 1.65);
      createFoodEntity(arcFood, hl, z - 2.4, 1.15);
    }
  }

  // Every 5th wave (when not already riding, or occasionally to extend), spawn a Motorcycle or Sports Car!
  if (waveCounter % 5 === 3) {
    const vehKind = Math.random() < 0.58 ? "motorcycle" : "car";
    createVehiclePickup(vehKind, safeLane, z - 1.5);
  } else {
    // Spawn an appetizing food trail of 2-3 items along the safe lane!
    const foodKinds = ["cola", "wing", "burger"];
    const pick = foodKinds[waveCounter % foodKinds.length];
    const count = 2 + (waveCounter % 2);
    for (let i = 0; i < count; i++) {
      createFoodEntity(pick, safeLane, z + 2.2 - i * 2.6, 0.48);
    }
  }

  // Spacing scales slightly with speed so reaction time always stays crisp & fair
  const spacing = 14.5 + Math.min(8.0, (state.speed - BASE_SPEED) * 0.45);
  nextWaveZ -= spacing;
}

// Roadside Scenic Travel Environment Props Pool
function initScenery() {
  for (const p of sceneryProps) {
    sceneryGroup.remove(p.group);
  }
  sceneryProps.length = 0;

  for (let z = 8; z > -165; z -= 11) {
    spawnSceneryPair(z, state.biomeIndex);
  }
}

function spawnSceneryPair(z, biomeIdx) {
  const biome = BIOMES[biomeIdx % BIOMES.length];
  for (const side of [-1, 1]) {
    // Alternate streetlight/road_sign near curb + trees/shops/rocks further out
    const nearKey =
      Math.abs(Math.round(z)) % 22 === 0 ? "streetlight" : Math.random() < 0.35 ? "road_sign" : null;
    if (nearKey) {
      const nearObj = spawnNormalizedModel(
        nearKey,
        nearKey === "streetlight" ? 4.4 : 1.7,
        "height",
        false
      );
      nearObj.position.set(side * 5.25, 0, z);
      nearObj.rotation.y = side < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      sceneryGroup.add(nearObj);
      sceneryProps.push({ group: nearObj, z });
    }

    const farChoices = [...biome.trees, ...biome.props];
    const farKey = farChoices[Math.floor(Math.random() * farChoices.length)];
    const targetH =
      farKey === "shop_building"
        ? 5.4
        : farKey.includes("tree")
        ? 4.8 + Math.random() * 1.8
        : farKey === "streetlight"
        ? 4.4
        : 1.9 + Math.random() * 1.2;

    const farObj = spawnNormalizedModel(farKey, targetH, "height", false);
    const xDist = farKey === "shop_building" ? 9.8 : 7.4 + Math.random() * 6.5;
    farObj.position.set(side * xDist, 0, z + (Math.random() - 0.5) * 4.0);
    farObj.rotation.y =
      farKey === "shop_building"
        ? side < 0
          ? Math.PI * 0.5
          : -Math.PI * 0.5
        : Math.random() * Math.PI * 2;
    sceneryGroup.add(farObj);
    sceneryProps.push({ group: farObj, z: farObj.position.z });
  }
}

// 3D Particle Bursts (Reward Sparkles, Turbo Exhaust, Stumble Dust)
const sparkGeo = new THREE.OctahedronGeometry(0.12, 0);

function emitBurst(x, y, z, colorHex, count = 16, speedScale = 1.0) {
  const mat = new THREE.MeshBasicMaterial({ color: colorHex });
  for (let i = 0; i < count; i++) {
    const m = new THREE.Mesh(sparkGeo, mat);
    m.position.set(x, y, z);
    const ang = Math.random() * Math.PI * 2;
    const spd = (2.2 + Math.random() * 4.2) * speedScale;
    particlesGroup.add(m);
    particles.push({
      mesh: m,
      vx: Math.cos(ang) * spd,
      vy: (2.0 + Math.random() * 4.5) * speedScale,
      vz: Math.sin(ang) * spd,
      life: 0.55 + Math.random() * 0.25,
      maxLife: 0.75,
    });
  }
}

// ============================================================================
// UI Feedback Helpers
// ============================================================================
let lastToastEl = null;
function showToast(text, kind = "good") {
  state.lastEvent = text;
  if (lastToastEl && lastToastEl.parentNode) {
    lastToastEl.remove();
  }
  const el = document.createElement("div");
  el.className = `action-toast ${kind}`;
  el.textContent = text;
  toastLayerEl.appendChild(el);
  lastToastEl = el;
  setTimeout(() => {
    if (el.parentNode) el.remove();
  }, 1180);
}

function showTimeDelta(seconds) {
  timeDeltasEl.innerHTML = "";
  const el = document.createElement("div");
  const sign = seconds >= 0 ? "+" : "";
  el.className = `delta-pop ${seconds >= 0 ? "plus" : "minus"}`;
  el.textContent = `${sign}${seconds.toFixed(1)}s`;
  timeDeltasEl.appendChild(el);
  setTimeout(() => {
    if (el.parentNode) el.remove();
  }, 980);
}

function applyBiomeVisuals(biomeIdx) {
  const b = BIOMES[biomeIdx % BIOMES.length];
  biomeCodeEl.textContent = b.code;
  biomeNameEl.textContent = b.name;
  skyMat.uniforms.topColor.value.setHex(b.skyTop);
  skyMat.uniforms.bottomColor.value.setHex(b.skyHorizon);
  scene.fog.color.setHex(b.fogColor);
  groundMat.color.setHex(b.groundColor);
  waterMat.color.setHex(b.waterColor);
  dirLight.color.setHex(b.sunColor);
  dirLight.intensity = b.sunIntensity;
  hemiLight.intensity = b.ambIntensity;
}

// ============================================================================
// Core Player Controls & Mechanics
// ============================================================================
function switchLane(delta) {
  if (state.phase !== "playing") return;
  const target = Math.max(0, Math.min(2, state.lane + delta));
  if (target !== state.lane) {
    state.lane = target;
    sound.playLaneSwitch(delta);
  }
}

function jump() {
  if (state.phase !== "playing") return;
  if (state.isGrounded) {
    state.isGrounded = false;
    state.vy = JUMP_VELOCITY;
    state.rollTimer = 0;
    sound.playJump();
    if (state.vehicleType === "none") {
      triggerReactionAnim("Jump", 0.58);
    }
  }
}

function rollOrFastDrop() {
  if (state.phase !== "playing") return;
  sound.playRoll();
  if (!state.isGrounded) {
    // Signature Subway-Surfers mid-air fast cancel!
    state.vy = Math.min(state.vy, -19.5);
    state.rollTimer = 0.36;
  } else {
    state.rollTimer = 0.52;
  }
}

function activateVehicle(vehKind, bonusTime, duration, label) {
  state.timeRemaining = Math.min(MAX_TIME, state.timeRemaining + bonusTime);
  state.vehicleType = vehKind;
  state.vehicleTimer = duration;
  state.vehicleMaxTime = duration;
  state.vehiclesUsed++;
  state.stumbleSlowTimer = 0;

  const isCar = vehKind === "car";
  mountMotoWrap.visible = !isCar;
  mountCarWrap.visible = isCar;
  vehicleAura.visible = true;

  // Position Xiaohei cleanly on the saddle / open-top cockpit!
  if (isCar) {
    xiaoheiWrap.position.set(0, 0.16, 0.05);
    xiaoheiWrap.scale.setScalar(0.86);
  } else {
    xiaoheiWrap.position.set(0, 0.30, -0.06);
    xiaoheiWrap.scale.setScalar(0.95);
  }
  playBaseAnim("RideMoto", 0.12);

  vehicleHudEl.classList.remove("hidden");
  touchHintEl.classList.add("hidden");
  speedLinesEl.classList.remove("hidden");
  vehicleTitleEl.textContent = isCar
    ? "🏎️ 敞篷超跑 · 无敌极速冲刺"
    : "🏍️ 豪迈铁骑 · 无敌极速冲刺";

  showTimeDelta(bonusTime);
  showToast(label, "ride");
  emitBurst(playerGroup.position.x, 0.9, playerGroup.position.z, 0x18d4ff, 24, 1.3);
  sound.playVehiclePickup(isCar);
}

function endVehicleDash() {
  if (state.vehicleType === "none") return;
  state.vehicleType = "none";
  state.vehicleTimer = 0;
  state.invulnTimer = 1.25; // Safe post-dismount grace window!

  mountMotoWrap.visible = false;
  mountCarWrap.visible = false;
  vehicleAura.visible = false;
  xiaoheiWrap.position.set(0, 0, 0);
  xiaoheiWrap.scale.setScalar(1.0);

  vehicleHudEl.classList.add("hidden");
  speedLinesEl.classList.add("hidden");
  sound.setVehicleEngine(false);
  playBaseAnim("Run", 0.15);
  emitBurst(playerGroup.position.x, 0.8, playerGroup.position.z, 0xffb800, 14, 1.0);
}

function clearWorldEntities() {
  for (const e of entities) {
    entitiesGroup.remove(e.group);
  }
  entities.length = 0;
  for (const f of flyingDebris) {
    entitiesGroup.remove(f.group);
  }
  flyingDebris.length = 0;
  for (const p of particles) {
    particlesGroup.remove(p.mesh);
  }
  particles.length = 0;
}

function startGame() {
  if (state.phase === "loading") return;
  sound.init();
  sound.startBgm();

  clearWorldEntities();
  if (showcaseMotoWrap) showcaseMotoWrap.visible = false;

  state.phase = "playing";
  state.lane = 1;
  state.x = 0;
  state.y = 0;
  state.vy = 0;
  state.isGrounded = true;
  state.rollTimer = 0;
  state.speed = BASE_SPEED;
  state.distance = 0;
  state.timeRemaining = INITIAL_TIME;
  state.biomeIndex = 0;
  state.combo = 0;
  state.comboTimer = 0;
  state.vehicleType = "none";
  state.vehicleTimer = 0;
  state.invulnTimer = 0;
  state.stumbleSlowTimer = 0;
  state.reactionName = "";
  state.reactionTimer = 0;
  state.shakeTimer = 0;
  state.lastUrgentSec = -1;
  state.foodsEaten = 0;
  state.vehiclesUsed = 0;
  state.obstaclesHit = 0;
  state.obstaclesSmashed = 0;
  state.lastEvent = "出发！";

  mountMotoWrap.visible = false;
  mountCarWrap.visible = false;
  vehicleAura.visible = false;
  xiaoheiWrap.visible = true;
  xiaoheiWrap.position.set(0, 0, 0);
  xiaoheiWrap.rotation.set(0, Math.PI, 0);
  xiaoheiWrap.scale.setScalar(1.0);
  playerGroup.position.set(0, 0, 0);
  playerGroup.rotation.set(0, 0, 0);

  applyBiomeVisuals(0);
  initScenery();

  nextWaveZ = -24;
  waveCounter = 0;
  for (let i = 0; i < 9; i++) {
    spawnNextWave();
  }

  playBaseAnim("Run", 0.12);

  startScreen.classList.add("hidden");
  gameoverScreen.classList.add("hidden");
  hudEl.classList.remove("hidden");
  vehicleHudEl.classList.add("hidden");
  speedLinesEl.classList.add("hidden");
  comboChipEl.classList.add("hidden");
  timerPlateEl.classList.remove("urgent");

  touchHintEl.classList.remove("hidden");
  setTimeout(() => touchHintEl.classList.add("hidden"), 4200);
  showToast("🛣️ 小黑公路狂飙出发！吃美食续时间！", "good");
}

function triggerGameOver() {
  state.phase = "gameover";
  endVehicleDash();
  sound.stopBgm();
  sound.playGameOver();
  playBaseAnim("Idle", 0.25);

  const finalMeters = Math.floor(state.distance);
  const isNewRecord = finalMeters > Math.floor(bestDistance);
  if (isNewRecord) {
    bestDistance = finalMeters;
    localStorage.setItem(BEST_KEY, String(finalMeters));
    bestValEl.textContent = `${finalMeters} m`;
    newRecordTagEl.classList.remove("hidden");
  } else {
    newRecordTagEl.classList.add("hidden");
  }

  finalDistanceEl.textContent = finalMeters.toLocaleString("zh-CN");
  statBiomeEl.textContent = BIOMES[state.biomeIndex % BIOMES.length].name;
  statFoodEl.textContent = `${state.foodsEaten} 份`;
  statVehicleEl.textContent = `${state.vehiclesUsed} 次`;
  statHitsEl.textContent = `${state.obstaclesHit} 次`;

  touchHintEl.classList.add("hidden");
  gameoverScreen.classList.remove("hidden");
}

// ============================================================================
// Input Listeners (Desktop Keyboard + Mobile Touch Gestures)
// ============================================================================
window.addEventListener("keydown", (e) => {
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (state.phase === "title" && (k === " " || k === "enter")) {
    e.preventDefault();
    startGame();
    return;
  }
  if (state.phase === "gameover" && (k === " " || k === "enter")) {
    e.preventDefault();
    startGame();
    return;
  }
  if (state.phase !== "playing") return;

  if (k === "arrowleft" || k === "a") {
    e.preventDefault();
    switchLane(-1);
  } else if (k === "arrowright" || k === "d") {
    e.preventDefault();
    switchLane(1);
  } else if (k === "arrowup" || k === "w" || k === " ") {
    e.preventDefault();
    jump();
  } else if (k === "arrowdown" || k === "s") {
    e.preventDefault();
    rollOrFastDrop();
  }
});

let touchStartX = 0;
let touchStartY = 0;
let touchHandled = false;

canvas.addEventListener(
  "touchstart",
  (e) => {
    if (!e.touches.length) return;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
    touchHandled = false;
  },
  { passive: true }
);

canvas.addEventListener(
  "touchmove",
  (e) => {
    if (touchHandled || state.phase !== "playing" || !e.touches.length) return;
    const dx = e.touches[0].clientX - touchStartX;
    const dy = e.touches[0].clientY - touchStartY;
    if (Math.hypot(dx, dy) < 26) return;
    touchHandled = true;
    if (Math.abs(dx) > Math.abs(dy)) {
      switchLane(dx > 0 ? 1 : -1);
    } else if (dy < 0) {
      jump();
    } else {
      rollOrFastDrop();
    }
  },
  { passive: true }
);

startBtn.addEventListener("click", startGame);
restartBtn.addEventListener("click", startGame);
muteBtn.addEventListener("click", () => {
  const muted = sound.toggleMute();
  muteBtn.textContent = muted ? "🔇" : "🔊";
});

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ============================================================================
// Main Simulation Step (60 FPS + Deterministic Hook)
// ============================================================================
let titleClock = 0;

function updateSimulation(dt) {
  titleClock += dt;

  if (state.phase === "title") {
    // Heroic live 3D highway preview on Start Screen — Xiaohei facing camera with confident grin!
    if (xiaoheiMixer) xiaoheiMixer.update(dt);
    playerGroup.position.set(-0.55, 0, 0.35);
    playerGroup.rotation.set(0, 0.24, 0);
    if (xiaoheiWrap) xiaoheiWrap.rotation.y = 0;
    blobShadow.position.set(-0.55, 0.015, 0.35);

    camera.fov = 44;
    camera.updateProjectionMatrix();
    camera.position.set(
      Math.sin(titleClock * 0.45) * 0.28 + 0.18,
      1.18,
      3.25
    );
    camera.lookAt(0.18, 0.62, 0.0);
    dirLight.target.position.set(0, 0, 0);
    return;
  }

  if (state.phase !== "playing") {
    if (xiaoheiMixer) xiaoheiMixer.update(dt);
    return;
  }

  // Restore Xiaohei forward orientation during gameplay
  if (xiaoheiWrap && Math.abs(xiaoheiWrap.rotation.y - Math.PI) > 0.01) {
    xiaoheiWrap.rotation.y = Math.PI;
  }

  // 1. Speed & Countdown Timer Progression
  const targetBaseSpeed = Math.min(MAX_RUN_SPEED, BASE_SPEED + state.distance * 0.0055);
  let targetSpeed = targetBaseSpeed;
  if (state.vehicleType === "motorcycle") targetSpeed = MOTO_SPEED;
  else if (state.vehicleType === "car") targetSpeed = CAR_SPEED;
  else if (state.stumbleSlowTimer > 0) targetSpeed = targetBaseSpeed * 0.56;

  state.speed += (targetSpeed - state.speed) * Math.min(1, dt * 7.5);
  const dz = state.speed * dt;
  state.distance += dz;

  state.timeRemaining = Math.max(0, state.timeRemaining - dt);
  if (state.timeRemaining <= 10.0 && state.timeRemaining > 0) {
    timerPlateEl.classList.add("urgent");
    const secInt = Math.ceil(state.timeRemaining);
    if (secInt !== state.lastUrgentSec) {
      state.lastUrgentSec = secInt;
      sound.playUrgentTick();
    }
  } else {
    timerPlateEl.classList.remove("urgent");
  }

  if (state.timeRemaining <= 0) {
    updateHud();
    triggerGameOver();
    return;
  }

  // 2. Travel Biome Transition every 450m
  const nextBiome = Math.floor(state.distance / 450);
  if (nextBiome !== state.biomeIndex) {
    state.biomeIndex = nextBiome;
    applyBiomeVisuals(state.biomeIndex);
    const b = BIOMES[state.biomeIndex % BIOMES.length];
    showToast(`📍 驶入新旅途：${b.name}！`, "ride");
  }

  // 3. Vehicle Dash Timer, Combo Timer, Reaction & Invuln Timers
  if (state.vehicleType !== "none") {
    state.vehicleTimer -= dt;
    vehicleAura.rotation.z += dt * 4.5;
    // Spin real 3D motorcycle/car wheels + emit turbo exhaust particles!
    const activeWheels =
      state.vehicleType === "car" ? mountCarWheels : mountMotoWheels;
    for (const w of activeWheels) {
      w.rotation.x -= (state.speed * dt) / 0.3;
    }
    if (Math.random() < 0.65) {
      emitBurst(
        playerGroup.position.x + (Math.random() - 0.5) * 0.25,
        0.25,
        playerGroup.position.z + 1.0,
        state.vehicleType === "car" ? 0x18d4ff : 0xffb800,
        1,
        0.45
      );
    }
    if (state.vehicleTimer <= 0) {
      endVehicleDash();
    }
  }

  if (state.comboTimer > 0) {
    state.comboTimer -= dt;
    if (state.comboTimer <= 0) {
      state.combo = 0;
      comboChipEl.classList.add("hidden");
    }
  }

  if (state.stumbleSlowTimer > 0) state.stumbleSlowTimer -= dt;
  if (state.invulnTimer > 0) state.invulnTimer -= dt;
  if (state.reactionTimer > 0) {
    state.reactionTimer -= dt;
    if (state.reactionTimer <= 0) {
      state.reactionName = "";
      if (activeBaseAction) activeBaseAction.setEffectiveWeight(1.0);
      if (activeOneShot) {
        activeOneShot.fadeOut(0.12);
        activeOneShot = null;
      }
    }
  }

  // Blink mesh subtly during post-hit invulnerability
  if (state.invulnTimer > 0 && state.vehicleType === "none") {
    xiaoheiWrap.visible = Math.floor(state.invulnTimer * 16) % 2 === 0;
  } else {
    xiaoheiWrap.visible = true;
  }

  // 4. Lateral Lane Spring, Banking, Jump & Duck-Roll Physics
  const targetX = LANES[state.lane];
  const dx = targetX - state.x;
  state.x += dx * Math.min(1, dt * 15.5);

  if (!state.isGrounded) {
    state.vy += GRAVITY * dt;
    state.y += state.vy * dt;
    if (state.y <= 0) {
      state.y = 0;
      state.vy = 0;
      state.isGrounded = true;
    }
  }

  if (state.rollTimer > 0) {
    state.rollTimer -= dt;
  }

  // Expressive banking into lane switches, celebratory hop during Cheer, wobble during Stumble!
  let extraY = 0;
  let extraYaw = 0;
  let extraRoll = 0;
  let extraPitch = 0;
  if (state.reactionName === "Cheer" && state.vehicleType === "none") {
    const p = Math.sin((state.reactionTimer / 0.72) * Math.PI);
    extraY = 0.24 * p;
    extraYaw = 0.35 * Math.sin(state.reactionTimer * 14) * p;
  } else if (state.reactionName === "Stumble" && state.vehicleType === "none") {
    const p = Math.sin((state.reactionTimer / 0.8) * Math.PI);
    extraPitch = -0.32 * p;
    extraRoll = 0.28 * Math.sin(state.reactionTimer * 22) * p;
  }

  const bankAngle = -dx * (state.vehicleType !== "none" ? 0.24 : 0.16) + extraRoll;
  const rollPitch = (state.rollTimer > 0 && state.vehicleType === "none" ? -0.58 : 0) + extraPitch;
  const rollSquash = state.rollTimer > 0 && state.vehicleType === "none" ? 0.72 : 1.0;
  playerGroup.position.set(state.x, state.y + extraY, 0);
  playerGroup.rotation.set(rollPitch, extraYaw, bankAngle);
  if (state.vehicleType === "none") {
    xiaoheiWrap.scale.set(1.0, rollSquash, 1.0);
  }

  blobShadow.position.set(state.x, 0.015, 0);
  const shadowScale = Math.max(0.45, 1.0 - state.y * 0.18);
  blobShadow.scale.setScalar(state.vehicleType !== "none" ? 1.55 : shadowScale);

  // Update Xiaohei Skeletal AnimationMixer speed-matched to run velocity
  if (xiaoheiMixer) {
    if (activeBaseAction === xiaoheiActions.Run) {
      activeBaseAction.timeScale = 0.95 + (state.speed - BASE_SPEED) * 0.035;
    } else if (activeBaseAction) {
      activeBaseAction.timeScale = 1.0;
    }
    xiaoheiMixer.update(dt);
  }

  // 5. Scroll Road Texture & Roadside Scenery
  highwayTex.offset.y -= dz * 0.108;

  for (let i = sceneryProps.length - 1; i >= 0; i--) {
    const sp = sceneryProps[i];
    sp.z += dz;
    sp.group.position.z = sp.z;
    if (sp.z > 14) {
      sceneryGroup.remove(sp.group);
      sceneryProps.splice(i, 1);
    }
  }
  let minSceneryZ = 0;
  for (const sp of sceneryProps) {
    if (sp.z < minSceneryZ) minSceneryZ = sp.z;
  }
  while (minSceneryZ > -165) {
    minSceneryZ -= 11;
    spawnSceneryPair(minSceneryZ, state.biomeIndex);
  }

  // 6. Advance Wave Spawner & Update Interactive Entities + Collisions
  nextWaveZ += dz;
  while (nextWaveZ > -135) {
    spawnNextWave();
  }

  const playerHitHeight = state.rollTimer > 0 ? 0.56 : 1.08;

  for (let i = entities.length - 1; i >= 0; i--) {
    const e = entities[i];
    e.z += (state.speed + (e.vz || 0)) * dt;
    e.phase += dt * 3.4;

    if (e.category === "food") {
      e.visual.rotation.y += dt * 2.4;
      e.visual.position.y = e.y + Math.sin(e.phase) * 0.09;
    } else if (e.category === "vehicle") {
      e.visual.rotation.y += dt * 1.6;
      e.visual.position.y = 0.12 + Math.sin(e.phase) * 0.06;
    } else if (e.category === "hazard") {
      if (e.mixer) e.mixer.update(dt);
      if (e.subType === "cat" && e.prowlAmp > 0) {
        const prevX = e.x;
        e.x = e.prowlCenter + Math.sin(e.phase * 0.85) * e.prowlAmp;
        e.group.position.x = e.x;
        e.visual.position.y = Math.abs(Math.sin(e.phase * 2.2)) * 0.09;
        // Face walking direction (+X -> rot 0, -X -> rot PI)
        e.visual.rotation.y = e.x >= prevX ? 0 : Math.PI;
      }
    }

    e.group.position.z = e.z;

    // Collision Check against Xiaohei (at z = 0)
    if (e.active && Math.abs(e.z) < 0.92 && Math.abs(e.x - state.x) < e.radius) {
      if (e.category === "food") {
        // Vertical reach check for arc foods
        if (Math.abs(state.y + 0.55 - e.y) < 0.95) {
          e.active = false;
          state.foodsEaten++;
          state.combo++;
          state.comboTimer = 3.2;
          const comboBonus = Math.min(2.0, (state.combo - 1) * 0.35);
          const totalAdd = e.bonusTime + comboBonus;
          state.timeRemaining = Math.min(MAX_TIME, state.timeRemaining + totalAdd);

          if (state.combo >= 2) {
            comboChipEl.textContent = `🔥 连吃 x${state.combo}`;
            comboChipEl.classList.remove("hidden");
          }

          // Trigger Xiaohei's joyful Cheer action!
          if (state.vehicleType === "none") {
            triggerReactionAnim("Cheer", 0.72);
          }
          sound.playFood(e.subType, state.combo);
          showTimeDelta(totalAdd);
          showToast(e.label, "good");
          emitBurst(e.x, e.y + 0.3, e.z, 0xffd166, 16, 1.0);

          entitiesGroup.remove(e.group);
          entities.splice(i, 1);
          continue;
        }
      } else if (e.category === "vehicle") {
        if (state.y < 1.25) {
          e.active = false;
          activateVehicle(e.subType, e.bonusTime, e.dashDuration, e.label);
          entitiesGroup.remove(e.group);
          entities.splice(i, 1);
          continue;
        }
      } else if (e.category === "hazard") {
        // Can jump cleanly over hazards if state.y >= e.height * 0.78!
        const jumpedOver = state.y > e.height * 0.78;
        if (!jumpedOver && playerHitHeight > 0.2) {
          e.active = false;
          if (state.vehicleType !== "none") {
            // INVINCIBLE VEHICLE SMASH! Send obstacle flying & award bonus meters!
            state.obstaclesSmashed++;
            state.distance += 15;
            sound.playSmash();
            state.shakeTimer = 0.18;
            state.shakeIntensity = 0.16;
            emitBurst(e.x, 0.7, e.z, 0x18d4ff, 18, 1.35);
            showToast("💥 无敌撞飞路障！里程 +15m", "ride");

            entities.splice(i, 1);
            flyingDebris.push({
              group: e.group,
              vx: (e.x - state.x) * 6.5 + (Math.random() < 0.5 ? -5.5 : 5.5),
              vy: 9.5 + Math.random() * 3.5,
              vz: -state.speed * 1.35,
              rx: 6 + Math.random() * 6,
              ry: 6 + Math.random() * 6,
              life: 1.1,
            });
            continue;
          } else if (state.invulnTimer <= 0) {
            // Hit Dog / Cat / Pothole -> Deduct time & trigger nearly-falling Stumble animation!
            state.obstaclesHit++;
            state.combo = 0;
            comboChipEl.classList.add("hidden");
            state.timeRemaining = Math.max(0, state.timeRemaining - e.penaltyTime);
            state.invulnTimer = 1.15;
            state.stumbleSlowTimer = 0.65;
            state.shakeTimer = 0.36;
            state.shakeIntensity = 0.28;

            triggerReactionAnim("Stumble", 0.8);
            sound.playHit(e.subType);
            showTimeDelta(-e.penaltyTime);
            showToast(`${e.label} · 小黑险些摔倒！`, "bad");
            emitBurst(state.x, 0.5, 0, 0xe63928, 18, 1.1);

            damageFlashEl.classList.add("active");
            setTimeout(() => damageFlashEl.classList.remove("active"), 240);
          }
        }
      }
    }

    if (e.z > 10) {
      entitiesGroup.remove(e.group);
      entities.splice(i, 1);
    }
  }

  // 7. Update Smashed Flying Obstacles & 3D Particles
  for (let i = flyingDebris.length - 1; i >= 0; i--) {
    const f = flyingDebris[i];
    f.life -= dt;
    f.vy -= 22 * dt;
    f.group.position.x += f.vx * dt;
    f.group.position.y += f.vy * dt;
    f.group.position.z += f.vz * dt;
    f.group.rotation.x += f.rx * dt;
    f.group.rotation.y += f.ry * dt;
    if (f.life <= 0) {
      entitiesGroup.remove(f.group);
      flyingDebris.splice(i, 1);
    }
  }

  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    p.vy -= 12 * dt;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y += p.vy * dt;
    p.mesh.position.z += p.vz * dt;
    const s = Math.max(0.01, p.life / p.maxLife);
    p.mesh.scale.setScalar(s);
    if (p.life <= 0) {
      particlesGroup.remove(p.mesh);
      particles.splice(i, 1);
    }
  }

  // 8. Subway-Surfers Dynamic Chase Camera + FOV Punch + Trauma Shake
  const targetFov =
    state.vehicleType === "car"
      ? 67
      : state.vehicleType === "motorcycle"
      ? 63
      : 54 + Math.min(5, (state.speed - BASE_SPEED) * 0.35);
  camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 6);
  camera.updateProjectionMatrix();

  let shakeX = 0;
  let shakeY = 0;
  if (state.shakeTimer > 0) {
    state.shakeTimer -= dt;
    shakeX = (Math.random() - 0.5) * state.shakeIntensity;
    shakeY = (Math.random() - 0.5) * state.shakeIntensity;
  }

  const camTargetX = state.x * 0.52 + shakeX;
  const camTargetY = 3.35 + state.y * 0.32 + shakeY;
  const camTargetZ = state.vehicleType !== "none" ? 5.95 : 5.3;
  camera.position.x += (camTargetX - camera.position.x) * Math.min(1, dt * 10);
  camera.position.y += (camTargetY - camera.position.y) * Math.min(1, dt * 10);
  camera.position.z += (camTargetZ - camera.position.z) * Math.min(1, dt * 8);
  camera.lookAt(state.x * 0.24, 1.15 + state.y * 0.18, -8.5);

  dirLight.position.set(state.x + 14, 24, 12);
  dirLight.target.position.set(state.x, 0, -10);

  updateHud();
}

function updateHud() {
  distanceValEl.textContent = Math.floor(state.distance).toLocaleString("zh-CN");
  const kmh = Math.round(state.speed * 4.6);
  speedValEl.textContent = `${kmh} km/h`;

  timerValEl.textContent = `${state.timeRemaining.toFixed(1)}s`;
  const pct = Math.max(0, Math.min(100, (state.timeRemaining / INITIAL_TIME) * 100));
  timerFillEl.style.width = `${pct}%`;
  if (state.timeRemaining <= 10) {
    timerFillEl.style.backgroundColor = "#e63928";
  } else if (state.timeRemaining <= 22) {
    timerFillEl.style.backgroundColor = "#ffb800";
  } else {
    timerFillEl.style.backgroundColor = "#17c389";
  }

  if (state.vehicleType !== "none") {
    vehicleTimeEl.textContent = `${Math.max(0, state.vehicleTimer).toFixed(1)}s`;
    const vpct = Math.max(0, Math.min(100, (state.vehicleTimer / state.vehicleMaxTime) * 100));
    vehicleBarFillEl.style.width = `${vpct}%`;
  }
}

// ============================================================================
// Bootstrapping & Asset Loader
// ============================================================================
async function loadAllModels() {
  const loader = new GLTFLoader();
  const entries = Object.entries(MODEL_MANIFEST);

  await Promise.all(
    entries.map(
      ([key, url]) =>
        new Promise((resolve, reject) => {
          loader.load(
            url,
            (gltf) => {
              rawGltfs[key] = gltf;
              loadedCount++;
              const pct = Math.round((loadedCount / totalModels) * 100);
              loadingFill.style.width = `${pct}%`;
              loadingText.textContent = `正在装载小黑与开源 3D 场景模型 (${loadedCount}/${totalModels})…`;
              resolve();
            },
            undefined,
            (err) => reject(new Error(`Failed to load ${url}: ${err?.message || err}`))
          );
        })
    )
  );

  setupPlayerAndMounts();
  applyBiomeVisuals(0);
  initScenery();

  state.phase = "title";
  loadingScreen.classList.add("hidden");
  startScreen.classList.remove("hidden");
}

loadAllModels().catch((err) => {
  console.error(err);
  loadingText.textContent = `模型加载失败：${err.message}（请通过本地 HTTP 服务或 GitHub Pages 打开）`;
});

// ============================================================================
// Animation Loop & Automated Verification Hooks
// ============================================================================
let lastFrameMs = performance.now();
let manualStepping = false;

function animate(nowMs) {
  requestAnimationFrame(animate);
  if (!manualStepping) {
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;
    updateSimulation(dt);
  }
  renderer.render(scene, camera);
}
requestAnimationFrame(animate);

// Deterministic test & inspection API
window.advanceTime = (ms) => {
  manualStepping = true;
  const steps = Math.max(1, Math.round(ms / (1000 / 60)));
  const dt = ms / 1000 / steps;
  for (let i = 0; i < steps; i++) {
    updateSimulation(dt);
  }
  renderer.render(scene, camera);
};

window.render_game_to_text = () =>
  JSON.stringify({
    phase: state.phase,
    loadedModels: `${loadedCount}/${totalModels}`,
    lane: state.lane,
    x: Number(state.x.toFixed(2)),
    y: Number(state.y.toFixed(2)),
    speed: Number(state.speed.toFixed(2)),
    distanceMeters: Math.floor(state.distance),
    timeRemaining: Number(state.timeRemaining.toFixed(2)),
    biome: BIOMES[state.biomeIndex % BIOMES.length].name,
    vehicleType: state.vehicleType,
    vehicleTimer: Number(state.vehicleTimer.toFixed(2)),
    reactionName: state.reactionName,
    foodsEaten: state.foodsEaten,
    vehiclesUsed: state.vehiclesUsed,
    obstaclesHit: state.obstaclesHit,
    obstaclesSmashed: state.obstaclesSmashed,
    nearbyEntities: entities
      .filter((e) => e.z > -35 && e.z < 5)
      .slice(0, 8)
      .map((e) => ({
        category: e.category,
        subType: e.subType,
        lane: e.lane,
        z: Number(e.z.toFixed(1)),
      })),
  });

window.__GAME__ = {
  state,
  startGame,
  switchLane,
  jump,
  rollOrFastDrop,
  clearWorldEntities,
  createFoodEntity,
  createVehiclePickup,
  createHazardEntity,
  endVehicleDash,
};
