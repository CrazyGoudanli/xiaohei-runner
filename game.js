import * as THREE from "./vendor/three.module.js";
import { GLTFLoader } from "./vendor/GLTFLoader.js";
import * as SkeletonUtils from "./vendor/SkeletonUtils.js";

import { ENV_MODELS } from "./src/env_manifest.js";
import { createAtmosphereSystem, BIOME_THEMES } from "./src/atmosphere.js";
import { createHighwayWorld } from "./src/world_builder.js";
import { createVfxSystem } from "./src/vfx.js";
import { MusicSequencer } from "./src/music.js";
import { SfxEngine } from "./src/sfx.js";
import { ui } from "./src/ui.js";
import {
  Director,
  LANES,
  COYOTE_TIME_WINDOW,
  computeTimeDrainRate,
} from "./src/director.js";
import { CameraRig } from "./src/camera_rig.js";
import { GestureController } from "./src/gesture_controller.js";
import { createGestureHud } from "./src/gesture_hud_dom.js";
import { GestureSfx } from "./src/gesture_sfx.js";

// ============================================================================
// Core Tuning Constants
// ============================================================================
const INITIAL_TIME = 45.0;
const MAX_TIME = 60.0;
const BASE_SPEED = 11.0;
const MAX_RUN_SPEED = 18.5;
const MOTO_SPEED = 22.5;
const CAR_SPEED = 25.5;
const GRAVITY = -28.0;
const JUMP_VELOCITY = 11.2;
const SLIDE_DURATION = 0.76;
const BIOME_LENGTH_M = 450;

const CORE_MODEL_MANIFEST = {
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
  high_barrier: "./models/high_barrier.glb",
  cone: "./models/cone.glb",
  palm_tree: "./models/palm_tree.glb",
  autumn_tree: "./models/autumn_tree.glb",
  green_tree: "./models/green_tree.glb",
  rock: "./models/rock.glb",
  streetlight: "./models/streetlight.glb",
  road_sign: "./models/road_sign.glb",
  shop_building: "./models/shop_building.glb",
};

const FULL_MODEL_MANIFEST = { ...CORE_MODEL_MANIFEST };
for (const [key, meta] of Object.entries(ENV_MODELS)) {
  if (meta && meta.url) {
    FULL_MODEL_MANIFEST[key] = meta.url;
  }
}

// ============================================================================
// WebGL2 Renderer, Scene, Lights & Next-Gen Atmosphere / Post-Processing
// ============================================================================
const canvas = document.getElementById("game-canvas");
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.96;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(BIOME_THEMES[0].fogColor.getHex(), BIOME_THEMES[0].fogDensity);

const camera = new THREE.PerspectiveCamera(
  52,
  window.innerWidth / window.innerHeight,
  0.2,
  340
);

const hemiLight = new THREE.HemisphereLight(
  BIOME_THEMES[0].hemiSkyColor.getHex(),
  BIOME_THEMES[0].hemiGroundColor.getHex(),
  BIOME_THEMES[0].hemiIntensity
);
hemiLight.position.set(0, 35, 0);
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(
  BIOME_THEMES[0].sunColor.getHex(),
  BIOME_THEMES[0].sunIntensity
);
dirLight.position.set(14, 24, 12);
dirLight.castShadow = true;
dirLight.shadow.mapSize.set(2048, 2048);
dirLight.shadow.camera.near = 2;
dirLight.shadow.camera.far = 85;
dirLight.shadow.camera.left = -18;
dirLight.shadow.camera.right = 18;
dirLight.shadow.camera.top = 22;
dirLight.shadow.camera.bottom = -36;
dirLight.shadow.bias = -0.0006;
scene.add(dirLight);
scene.add(dirLight.target);

// Warm Rim / Key Fill Light for Title Showroom & Hero Character Pop
const heroKeyLight = new THREE.DirectionalLight(0xffd2a6, 0.85);
heroKeyLight.position.set(-6, 5, 9);
scene.add(heroKeyLight);

const atmosphere = createAtmosphereSystem(renderer, scene, camera, {
  bloomThreshold: 1.12,
  bloomStrength: 0.34,
  bloomRadius: 0.38,
  environmentIntensity: 0.92,
});
const cameraRig = new CameraRig(camera, { dirLight, autoBindMouse: true, lanes: LANES });
const vfx = createVfxSystem(scene, { camera });
const sfx = new SfxEngine();
const music = new MusicSequencer(() => sfx.getContext());
const gestureHud = createGestureHud();
const gestureSfx = new GestureSfx(
  () => sfx.init(),
  () => sfx.isMuted()
);
const touchHintEl = document.getElementById("touch-hint");

function syncTouchHintCopy(motionEnabled) {
  if (!touchHintEl) return;
  touchHintEl.innerHTML = motionEnabled
    ? '<span class="hint-slash">//</span> 体感已开启：上挥跳跃 · 下挥滑铲 · 左右挥手变道（键鼠/触屏同步可用）'
    : '<span class="hint-slash">//</span> 左右滑屏变道 · 上滑跳跃 · 下滑滑铲翻滚';
}

const gesture = new GestureController({
  hud: gestureHud,
  gestureSfx,
  onStatusChange: (st) => {
    syncTouchHintCopy(Boolean(st && st.enabled));
  },
  onAction: (dir) => {
    if (state.phase === "loading") return;

    if (state.phase === "title" || state.phase === "gameover") {
      if (dir === "up") {
        startGame({ viaGesture: true });
      }
      return;
    }

    if (state.phase === "paused") {
      if (dir === "up") {
        ui.setPaused(false);
      }
      return;
    }

    if (state.phase !== "playing") return;

    if (dir === "left") {
      switchLane(-1);
    } else if (dir === "right") {
      switchLane(1);
    } else if (dir === "up") {
      jump();
    } else if (dir === "down") {
      rollOrFastDrop();
    }
  },
});

// ============================================================================
// GLB Model Registry & Normalized Spawner
// ============================================================================
const rawGltfs = {};
const boundsCache = new Map();
let loadedCount = 0;
const totalModels = Object.keys(FULL_MODEL_MANIFEST).length;

function prepareMaterials(root, castShadow = true, receiveShadow = true) {
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = castShadow;
      o.receiveShadow = receiveShadow;
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
        if ("envMapIntensity" in m && m.envMapIntensity === 1) {
          m.envMapIntensity = 1.25;
        }
        m.needsUpdate = true;
      }
    }
  });
}

function spawnNormalizedModel(key, targetSize, mode = "height", castShadow = true) {
  const gltf = rawGltfs[key];
  if (!gltf) {
    throw new Error(`Missing loaded GLB: ${key}`);
  }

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
  else if (mode === "width") refDim = info.size.x;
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
  wrapper.userData.bounds = info;
  return wrapper;
}

// ============================================================================
// World & Interactive Wave Director Containers
// ============================================================================
let world = null;
const entitiesGroup = new THREE.Group();
scene.add(entitiesGroup);

const director = new Director({
  entitiesGroup,
  spawnModel: spawnNormalizedModel,
  baseSpeed: BASE_SPEED,
});

// ============================================================================
// Player Character Rig (Xiaohei + Mountable Cruiser Motorcycle & Roadster)
// ============================================================================
const playerGroup = new THREE.Group();
scene.add(playerGroup);

let xiaoheiWrap = null;
let xiaoheiMixer = null;
const xiaoheiActions = {};
let activeBaseAction = null;
let activeOneShot = null;

let mountMotoWrap = null;
let mountCarWrap = null;
let mountMotoWheels = [];
let mountCarWheels = [];
let showcaseMotoWrap = null;

// Ground contact shadow disc under Xiaohei
const blobShadow = new THREE.Mesh(
  new THREE.CircleGeometry(0.58, 28),
  new THREE.MeshBasicMaterial({
    color: 0x05070d,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
  })
);
blobShadow.rotation.x = -Math.PI / 2;
blobShadow.position.y = 0.018;
scene.add(blobShadow);

// Vehicle ground neon plasma ring during invincible nitro overdrive
const vehicleAura = new THREE.Mesh(
  new THREE.RingGeometry(0.96, 1.28, 36),
  new THREE.MeshBasicMaterial({
    color: 0x00f0ff,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
);
vehicleAura.rotation.x = -Math.PI / 2;
vehicleAura.position.y = 0.032;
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
  xiaoheiWrap = spawnNormalizedModel("xiaohei", 1.18, "height", true);
  xiaoheiWrap.rotation.y = Math.PI;
  playerGroup.add(xiaoheiWrap);

  xiaoheiMixer = new THREE.AnimationMixer(xiaoheiWrap.userData.inner);
  for (const clip of xiaoheiWrap.userData.animations) {
    xiaoheiActions[clip.name] = xiaoheiMixer.clipAction(clip);
  }

  mountMotoWrap = spawnNormalizedModel("motorcycle", 1.74, "length", true);
  mountMotoWrap.rotation.y = Math.PI;
  mountMotoWrap.visible = false;
  mountMotoWheels = collectWheels(mountMotoWrap);
  playerGroup.add(mountMotoWrap);

  mountCarWrap = spawnNormalizedModel("car_convertible", 2.48, "length", true);
  mountCarWrap.rotation.y = Math.PI;
  mountCarWrap.visible = false;
  mountCarWheels = collectWheels(mountCarWrap);
  playerGroup.add(mountCarWrap);

  // Title Screen parked Cruiser Motorcycle beside Xiaohei on Ocean Drive!
  showcaseMotoWrap = spawnNormalizedModel("motorcycle", 1.68, "length", true);
  showcaseMotoWrap.position.set(1.16, 0, -0.15);
  showcaseMotoWrap.rotation.y = -0.56;
  showcaseMotoWrap.traverse((n) => {
    if (n.isMesh && n.name && n.name.includes("headlight") && n.material) {
      n.material = n.material.clone();
      n.material.emissiveIntensity = 1.6;
    }
  });
  scene.add(showcaseMotoWrap);

  playBaseAnim("Idle", 0.05);
}

function playBaseAnim(name, fade = 0.14) {
  const next = xiaoheiActions[name];
  if (!next || activeBaseAction === next) return;
  next.reset();
  next.setLoop(THREE.LoopRepeat, Infinity);
  next.clampWhenFinished = false;
  next.setEffectiveWeight(activeOneShot ? 0.12 : 1.0);
  next.play();
  if (activeBaseAction) {
    activeBaseAction.crossFadeTo(next, fade, false);
  }
  activeBaseAction = next;
}

function triggerReactionAnim(name, duration = 0.72, clampEnd = false) {
  const act = xiaoheiActions[name];
  if (!act) return;
  if (activeOneShot && activeOneShot !== act) {
    activeOneShot.stop();
  }
  if (activeBaseAction) {
    activeBaseAction.setEffectiveWeight(0.1);
  }
  activeOneShot = act;
  act.reset();
  act.setLoop(THREE.LoopOnce, 1);
  act.clampWhenFinished = clampEnd;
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

const state = {
  phase: "loading", // 'loading' | 'title' | 'playing' | 'paused' | 'gameover'
  lane: 1,
  x: 0,
  y: 0,
  vy: 0,
  isGrounded: true,
  coyoteTimer: 0,
  slideTimer: 0,
  rollTimer: 0, // alias kept in sync for backward-compat tests
  isSliding: false,
  speed: BASE_SPEED,
  baseSpeed: BASE_SPEED,
  maxRunSpeed: MAX_RUN_SPEED,
  distance: 0,
  timeRemaining: INITIAL_TIME,
  drainRate: 1.0,
  difficultyLevel: 1,
  biomeIndex: 0,
  combo: 0,
  comboTimer: 0,

  vehicleType: "none",
  vehicleTimer: 0,
  vehicleMaxTime: 0,

  invulnTimer: 0,
  stumbleSlowTimer: 0,
  reactionName: "",
  reactionTimer: 0,
  lastUrgentSec: -1,

  foodsEaten: 0,
  vehiclesUsed: 0,
  obstaclesHit: 0,
  obstaclesSmashed: 0,
  nearMisses: 0,
  lastEvent: "",
};

// ============================================================================
// Player Actions (Buffered & Direct)
// ============================================================================
function executeSwitchLane(delta) {
  const target = Math.max(0, Math.min(2, state.lane + delta));
  if (target !== state.lane) {
    state.lane = target;
    director.inputBuffer.lastLaneSwitchAge = 0;
    sfx.playLaneSwitch(delta);
    return true;
  }
  return false;
}

function switchLane(delta) {
  if (state.phase !== "playing" || !delta) return;
  if (!executeSwitchLane(delta)) {
    director.inputBuffer.queueLane(delta);
  }
}

function executeJump() {
  if (state.isGrounded || state.coyoteTimer > 0) {
    state.isGrounded = false;
    state.coyoteTimer = 0;
    state.vy = JUMP_VELOCITY;
    state.slideTimer = 0;
    state.rollTimer = 0;
    state.isSliding = false;
    sfx.playJump(state.x / 2.4);
    if (state.vehicleType === "none") {
      triggerReactionAnim("Jump", 0.58);
    }
    return true;
  }
  return false;
}

function jump() {
  if (state.phase !== "playing") return;
  if (!executeJump()) {
    director.inputBuffer.queueJump();
  }
}

function executeSlide() {
  state.slideTimer = SLIDE_DURATION;
  state.rollTimer = SLIDE_DURATION;
  state.isSliding = true;
  sfx.playSlide(state.x / 2.4);
  if (state.vehicleType === "none") {
    triggerReactionAnim("Slide", SLIDE_DURATION, true);
  }
  return true;
}

function rollOrFastDrop() {
  if (state.phase !== "playing") return;
  if (!state.isGrounded) {
    // Mid-air Fast-Cancel Slam straight into parkour Slide!
    state.vy = Math.min(state.vy, -21.0);
    director.inputBuffer.queueSlide();
    sfx.playSlide(state.x / 2.4);
  } else {
    executeSlide();
  }
}

// ============================================================================
// Vehicle Overdrive & Lifecycle Transitions
// ============================================================================
function activateVehicle(vehKind, bonusTime, duration, label) {
  state.timeRemaining = Math.min(MAX_TIME, state.timeRemaining + bonusTime);
  state.vehicleType = vehKind;
  state.vehicleTimer = duration;
  state.vehicleMaxTime = duration;
  state.vehiclesUsed++;
  state.stumbleSlowTimer = 0;
  state.slideTimer = 0;
  state.rollTimer = 0;
  state.isSliding = false;

  const isCar = vehKind === "car";
  mountMotoWrap.visible = !isCar;
  mountCarWrap.visible = isCar;
  vehicleAura.visible = true;
  vehicleAura.material.color.setHex(isCar ? 0xffb800 : 0x00f0ff);

  if (activeOneShot) {
    activeOneShot.stop();
    activeOneShot = null;
  }
  state.reactionName = "";
  state.reactionTimer = 0;

  if (isCar) {
    xiaoheiWrap.position.set(0, 0.16, 0.05);
    xiaoheiWrap.scale.setScalar(0.86);
  } else {
    xiaoheiWrap.position.set(0, 0.3, -0.06);
    xiaoheiWrap.scale.setScalar(0.95);
  }
  playBaseAnim("RideMoto", 0.1);

  ui.showTimeDelta(bonusTime);
  ui.showToast(label, "vehicle");
  ui.setSpeedLines(true);
  vfx.emitVehicleMount(playerGroup.position, isCar);
  cameraRig.triggerCameraPunch(0.85);
  sfx.playVehiclePickup(vehKind, state.x / 2.4);
  music.setMode("turbo");
}

function endVehicleDash() {
  if (state.vehicleType === "none") return;
  state.vehicleType = "none";
  state.vehicleTimer = 0;
  state.invulnTimer = 1.3;

  mountMotoWrap.visible = false;
  mountCarWrap.visible = false;
  vehicleAura.visible = false;
  xiaoheiWrap.position.set(0, 0, 0);
  xiaoheiWrap.scale.setScalar(1.0);

  ui.hideVehicleHud();
  ui.setSpeedLines(false);
  sfx.stopEngine();
  music.setMode(state.timeRemaining <= 10 ? "urgent" : "normal");
  playBaseAnim("Run", 0.14);
}

function startGame({ viaGesture = false } = {}) {
  if (state.phase === "loading") return;

  sfx.init();
  sfx.playIgnitionStart();
  music.start("normal");

  if (showcaseMotoWrap) showcaseMotoWrap.visible = false;
  vfx.reset();
  if (world) world.reset(0);

  state.phase = "playing";
  gestureHud.setScreenPhase("playing");
  state.lane = 1;
  state.x = 0;
  state.y = 0;
  state.vy = 0;
  state.isGrounded = true;
  state.coyoteTimer = 0;
  state.slideTimer = 0;
  state.rollTimer = 0;
  state.isSliding = false;
  state.speed = BASE_SPEED;
  state.distance = 0;
  state.timeRemaining = INITIAL_TIME;
  state.drainRate = 1.0;
  state.difficultyLevel = 1;
  state.biomeIndex = 0;
  state.combo = 0;
  state.comboTimer = 0;
  state.vehicleType = "none";
  state.vehicleTimer = 0;
  state.vehicleMaxTime = 0;
  state.invulnTimer = 0;
  state.stumbleSlowTimer = 0;
  state.reactionName = "";
  state.reactionTimer = 0;
  state.lastUrgentSec = -1;
  state.foodsEaten = 0;
  state.vehiclesUsed = 0;
  state.obstaclesHit = 0;
  state.obstaclesSmashed = 0;
  state.nearMisses = 0;
  state.lastEvent = "出发！";

  if (activeOneShot) {
    activeOneShot.stop();
    activeOneShot = null;
  }
  mountMotoWrap.visible = false;
  mountCarWrap.visible = false;
  vehicleAura.visible = false;
  xiaoheiWrap.visible = true;
  xiaoheiWrap.position.set(0, 0, 0);
  xiaoheiWrap.rotation.set(0, Math.PI, 0);
  xiaoheiWrap.scale.setScalar(1.0);
  playerGroup.position.set(0, 0, 0);
  playerGroup.rotation.set(0, 0, 0);
  heroKeyLight.intensity = 0.25;

  director.reset(-32, 8, state);
  cameraRig.setMode("playing");
  playBaseAnim("Run", 0.12);

  syncTouchHintCopy(gesture.getState().enabled);
  ui.startGameplay({ bestDistance });
  syncHud();
  ui.showToast(
    viaGesture
      ? "⚡ 隔空上挥点火成功！四向挥手操控小黑狂飙！"
      : "⚡ 小黑海滨公路点火狂飙！吃美食续时间！",
    viaGesture ? "vehicle" : "biome"
  );
}

function triggerGameOver() {
  state.phase = "gameover";
  gestureHud.setScreenPhase("gameover");
  endVehicleDash();
  sfx.stopEngine();
  music.stop();
  playBaseAnim("Idle", 0.24);
  cameraRig.setMode("gameover");

  const finalMeters = Math.floor(state.distance);
  const isNewRecord = finalMeters > Math.floor(bestDistance);
  if (isNewRecord) {
    bestDistance = finalMeters;
    localStorage.setItem(BEST_KEY, String(finalMeters));
  }
  sfx.playGameOver(isNewRecord);

  const curBiome = BIOME_THEMES[state.biomeIndex % BIOME_THEMES.length];
  ui.showGameOver({
    distance: finalMeters,
    bestDistance: Math.floor(bestDistance),
    isNewRecord,
    biomeName: curBiome.name,
    foodsEaten: state.foodsEaten,
    vehiclesUsed: state.vehiclesUsed,
    obstaclesSmashed: state.obstaclesSmashed,
    nearMisses: state.nearMisses,
    obstaclesHit: state.obstaclesHit,
  });
}

function handleToggleMute() {
  const muted = sfx.toggleMute();
  music.setMuted(muted);
  ui.setMuted(muted);
}

function handlePauseChange(isPaused) {
  if (isPaused && state.phase === "playing") {
    state.phase = "paused";
    gestureHud.setScreenPhase("paused");
    sfx.stopEngine();
  } else if (!isPaused && state.phase === "paused") {
    state.phase = "playing";
    gestureHud.setScreenPhase("playing");
  }
}

ui.bind({
  onStart: startGame,
  onRestart: startGame,
  onMute: handleToggleMute,
  onPause: handlePauseChange,
});

// ============================================================================
// Keyboard & Mobile Swipe Input Bindings
// ============================================================================
window.addEventListener("keydown", (e) => {
  if (e.repeat) return;
  const k = e.key.toLowerCase();

  if (k === "c" && !e.metaKey && !e.ctrlKey && !e.altKey && state.phase !== "loading") {
    e.preventDefault();
    void gesture.toggle();
    return;
  }

  if (k === "m" && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    handleToggleMute();
    return;
  }

  if ((state.phase === "title" || state.phase === "gameover") && (k === " " || k === "enter")) {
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
let touchConsumed = false;

canvas.addEventListener(
  "touchstart",
  (e) => {
    if (!e.touches.length) return;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
    touchConsumed = false;
  },
  { passive: true }
);

canvas.addEventListener(
  "touchmove",
  (e) => {
    if (touchConsumed || state.phase !== "playing" || !e.touches.length) return;
    const dx = e.touches[0].clientX - touchStartX;
    const dy = e.touches[0].clientY - touchStartY;
    if (Math.hypot(dx, dy) < 24) return;
    touchConsumed = true;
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

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  atmosphere.setSize(window.innerWidth, window.innerHeight);
});

// ============================================================================
// Frame Simulation Update
// ============================================================================
let titleClock = 0;

const timerDrainLabelEl = document.getElementById("timer-drain-label");

function syncHud() {
  const curBiome = BIOME_THEMES[state.biomeIndex % BIOME_THEMES.length];
  const isCar = state.vehicleType === "car";
  if (timerDrainLabelEl) {
    const r = state.drainRate || 1.0;
    timerDrainLabelEl.textContent =
      r >= 1.15 ? `旅途余时 · 消耗 ${r.toFixed(1)}×` : `旅途余时 ${r.toFixed(1)}×`;
    timerDrainLabelEl.style.color =
      r >= 1.85 ? "#ff4d79" : r >= 1.3 ? "#ffb800" : "";
  }
  ui.updateHud({
    biomeCode: curBiome.code,
    biomeName: curBiome.name,
    distance: state.distance,
    bestDistance: Math.max(bestDistance, state.distance),
    speedKmh: Math.round(state.speed * 5.8),
    timeRemaining: state.timeRemaining,
    initialTime: INITIAL_TIME,
    combo: state.combo,
    vehicleType: state.vehicleType,
    vehicleTimer: state.vehicleTimer,
    vehicleMaxTime: state.vehicleMaxTime,
    vehicleTitle: isCar
      ? "敞篷超跑 · 无敌极速冲刺"
      : "豪迈铁骑 · 无敌极速冲刺",
  });
}

function syncAtmosphereLights(dt, distance, speedRatio, trauma) {
  atmosphere.update(dt, distance, speedRatio, trauma);
  const ls = atmosphere.getLightingState();
  dirLight.color.copy(ls.sunColor);
  dirLight.intensity = ls.sunIntensity;
  hemiLight.color.copy(ls.hemiSkyColor);
  hemiLight.groundColor.copy(ls.hemiGroundColor);
  hemiLight.intensity = ls.hemiIntensity;
}

function updateSimulation(rawDt) {
  titleClock += rawDt;

  if (state.phase === "loading" || state.phase === "paused") {
    return;
  }

  // 1. Live Interactive 3D Cover Screen (Xiaohei + Cruiser Motorcycle on Vice Sunset Boulevard)
  if (state.phase === "title") {
    if (xiaoheiMixer) xiaoheiMixer.update(rawDt);
    if (showcaseMotoWrap) showcaseMotoWrap.visible = true;
    heroKeyLight.intensity = 0.95;

    playerGroup.position.set(-0.55, 0, 0.35);
    playerGroup.rotation.set(0, 0.24, 0);
    if (xiaoheiWrap) xiaoheiWrap.rotation.y = 0;
    blobShadow.position.set(-0.55, 0.018, 0.35);
    blobShadow.scale.setScalar(1.0);

    cameraRig.setMode("title");
    cameraRig.update(rawDt, state);
    syncAtmosphereLights(rawDt, 0, 0, 0);
    if (world) world.update(rawDt, 0, 0);
    vfx.update(rawDt, { x: -0.55, y: 0, z: 0.35, speed: 0, vehicleType: "none", combo: 0, phase: "title", camera });
    return;
  }

  if (state.phase === "gameover") {
    if (xiaoheiMixer) xiaoheiMixer.update(rawDt);
    cameraRig.update(rawDt, state);
    syncAtmosphereLights(rawDt, state.distance, 0, cameraRig.trauma);
    vfx.update(rawDt, { x: state.x, y: state.y, z: 0, speed: 0, vehicleType: "none", combo: 0, phase: "gameover", camera });
    return;
  }

  // Apply 40ms Micro Hit-Stop time scaling during heavy vehicle obstacle smashes!
  const dt = cameraRig.stepHitStop(rawDt);

  if (xiaoheiWrap && Math.abs(xiaoheiWrap.rotation.y - Math.PI) > 0.01) {
    xiaoheiWrap.rotation.y = Math.PI;
  }

  // 2. Speed Curve & Countdown Reactor Progression (comfortable reaction pacing)
  const targetBaseSpeed = Math.min(MAX_RUN_SPEED, BASE_SPEED + state.distance * 0.0028);
  let targetSpeed = targetBaseSpeed;
  if (state.vehicleType === "motorcycle") targetSpeed = MOTO_SPEED;
  else if (state.vehicleType === "car") targetSpeed = CAR_SPEED;
  else if (state.stumbleSlowTimer > 0) targetSpeed = targetBaseSpeed * 0.55;

  state.speed += (targetSpeed - state.speed) * Math.min(1, dt * 8.0);
  const dz = state.speed * dt;
  state.distance += dz;

  // Escalating time drain rate & difficulty tiers as distance increases!
  state.drainRate = computeTimeDrainRate(state.distance);
  const nextDiffLevel = 1 + Math.floor(state.distance / 250);
  if (nextDiffLevel > state.difficultyLevel) {
    state.difficultyLevel = nextDiffLevel;
    ui.showToast(
      `🔥 难度升级 Lv.${state.difficultyLevel} · 时间消耗 ${state.drainRate.toFixed(1)}× · 怪物群激增！`,
      "hit"
    );
  }

  state.timeRemaining = Math.max(0, state.timeRemaining - dt * state.drainRate);
  if (state.timeRemaining <= 10.0 && state.timeRemaining > 0) {
    if (state.vehicleType === "none") music.setMode("urgent");
    const secInt = Math.ceil(state.timeRemaining);
    if (secInt !== state.lastUrgentSec) {
      state.lastUrgentSec = secInt;
      sfx.playUrgentHeartbeat();
    }
  } else if (state.vehicleType === "none") {
    music.setMode("normal");
  }

  if (state.timeRemaining <= 0) {
    syncHud();
    triggerGameOver();
    return;
  }

  // 3. Multi-Stage Travel Biome Progression (every 450m)
  const nextBiome = Math.floor(state.distance / BIOME_LENGTH_M);
  if (nextBiome !== state.biomeIndex) {
    state.biomeIndex = nextBiome;
    const b = BIOME_THEMES[state.biomeIndex % BIOME_THEMES.length];
    sfx.playBiomeUnlock();
    ui.showToast(`🌴 驶入新赛段：${b.code} ${b.name}`, "biome");
  }

  // 4. Vehicle Overdrive, Combo, Slide & Reaction Timers
  if (state.vehicleType !== "none") {
    state.vehicleTimer -= dt;
    vehicleAura.rotation.z += dt * 5.0;
    const activeWheels = state.vehicleType === "car" ? mountCarWheels : mountMotoWheels;
    for (const w of activeWheels) {
      w.rotation.x -= (state.speed * dt) / 0.3;
    }
    if (state.vehicleTimer <= 0) {
      endVehicleDash();
    }
  }

  sfx.updateEngine(dt, state.speed, state.vehicleType, state.x);

  if (state.comboTimer > 0) {
    state.comboTimer -= dt;
    if (state.comboTimer <= 0) {
      state.combo = 0;
    }
  }

  if (state.stumbleSlowTimer > 0) state.stumbleSlowTimer -= dt;
  if (state.invulnTimer > 0) state.invulnTimer -= dt;

  if (state.slideTimer > 0) {
    state.slideTimer = Math.max(0, state.slideTimer - dt);
    state.rollTimer = state.slideTimer;
    state.isSliding = state.slideTimer > 0;
  } else {
    state.isSliding = false;
    state.rollTimer = 0;
  }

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

  if (state.invulnTimer > 0 && state.vehicleType === "none") {
    xiaoheiWrap.visible = Math.floor(state.invulnTimer * 16) % 2 === 0;
  } else {
    xiaoheiWrap.visible = true;
  }

  // 5. Lateral Spring, Jump Gravity, Coyote Time & Input Buffer Flush
  const targetX = LANES[state.lane];
  const dx = targetX - state.x;
  state.x += dx * Math.min(1, dt * 16.5);

  if (!state.isGrounded) {
    if (state.coyoteTimer > 0) state.coyoteTimer = Math.max(0, state.coyoteTimer - dt);
    state.vy += GRAVITY * dt;
    state.y += state.vy * dt;
    if (state.y <= 0) {
      state.y = 0;
      state.vy = 0;
      state.isGrounded = true;
    }
  } else {
    state.coyoteTimer = COYOTE_TIME_WINDOW;
  }

  director.inputBuffer.flush(
    state,
    {
      switchLane: executeSwitchLane,
      jump: executeJump,
      slide: executeSlide,
    },
    dt
  );

  // Expressive Character Pose Modifiers (Cheer Leap, Stumble Wobble, Turn Banking)
  let extraY = 0;
  let extraYaw = 0;
  let extraRoll = 0;
  let extraPitch = 0;
  if (state.reactionName === "Cheer" && state.vehicleType === "none") {
    const p = Math.sin((state.reactionTimer / 0.72) * Math.PI);
    extraY = 0.22 * p;
    extraYaw = 0.28 * Math.sin(state.reactionTimer * 14) * p;
  } else if (state.reactionName === "Stumble" && state.vehicleType === "none") {
    const p = Math.sin((state.reactionTimer / 0.8) * Math.PI);
    extraPitch = -0.24 * p;
    extraRoll = 0.24 * Math.sin(state.reactionTimer * 22) * p;
  }

  const bankAngle = -dx * (state.vehicleType !== "none" ? 0.25 : 0.16) + extraRoll;
  playerGroup.position.set(state.x, state.y + extraY, 0);
  playerGroup.rotation.set(extraPitch, extraYaw, bankAngle);

  blobShadow.position.set(state.x, 0.018, 0);
  const shadowScale = Math.max(0.45, 1.0 - (state.y + extraY) * 0.18);
  blobShadow.scale.setScalar(state.vehicleType !== "none" ? 1.65 : shadowScale);

  if (xiaoheiMixer) {
    if (activeBaseAction === xiaoheiActions.Run) {
      activeBaseAction.timeScale = 0.88 + (state.speed - BASE_SPEED) * 0.034;
    } else if (activeBaseAction) {
      activeBaseAction.timeScale = 1.0;
    }
    xiaoheiMixer.update(dt);
  }

  // 6. Scroll Wet-Specular Highway, Art-Deco Promenade & Overhead Gantries
  if (world) {
    world.update(dt, dz, state.biomeIndex);
  }

  // 7. Advance Wave Director, Collisions & Near-Misses
  director.update(
    dt,
    {
      x: state.x,
      y: state.y,
      z: 0,
      lane: state.lane,
      targetX,
      speed: state.speed,
      distance: state.distance,
      isGrounded: state.isGrounded,
      isSliding: state.isSliding,
      slideTimer: state.slideTimer,
      vehicleType: state.vehicleType,
      invulnTimer: state.invulnTimer,
      stumbleSlowTimer: state.stumbleSlowTimer,
    },
    {
      onFood: (ev) => {
        state.foodsEaten++;
        state.combo++;
        state.comboTimer = 3.4;
        const comboBonus = Math.min(2.2, (state.combo - 1) * 0.35);
        const totalAdd = ev.bonusTime + comboBonus;
        state.timeRemaining = Math.min(MAX_TIME, state.timeRemaining + totalAdd);
        state.lastEvent = ev.label;

        if (state.vehicleType === "none" && !state.isSliding) {
          triggerReactionAnim("Cheer", 0.72);
        }
        sfx.playFood(ev.subType, state.combo, ev.x / 2.4);
        ui.showTimeDelta(totalAdd);
        ui.showToast(ev.label, "food");
        vfx.emitFoodPickup({ x: ev.x, y: ev.y + 0.35, z: ev.z }, ev.subType, state.combo);
      },

      onVehicle: (ev) => {
        state.lastEvent = ev.label;
        activateVehicle(ev.subType, ev.bonusTime, ev.dashDuration, ev.label);
      },

      onSmash: (ev) => {
        state.obstaclesSmashed++;
        state.distance += ev.bonusDistance;
        state.lastEvent = ev.label;
        sfx.playSmash(ev.x / 2.4);
        cameraRig.triggerSmashImpact(1.0);
        vfx.emitObstacleSmash({ x: ev.x, y: 0.75, z: ev.z });
        ui.showToast(ev.label, "vehicle");
      },

      onNearMiss: (ev) => {
        state.nearMisses++;
        state.timeRemaining = Math.min(MAX_TIME, state.timeRemaining + ev.bonusTime);
        state.lastEvent = ev.label;
        sfx.playNearMiss(state.x / 2.4);
        ui.showTimeDelta(ev.bonusTime);
        ui.showToast(ev.label, "nearmiss");
        vfx.emitNearMiss({ x: ev.x, y: ev.y, z: ev.z });
      },

      onHit: (ev) => {
        state.obstaclesHit++;
        state.combo = 0;
        state.comboTimer = 0;
        state.slideTimer = 0;
        state.rollTimer = 0;
        state.isSliding = false;
        state.timeRemaining = Math.max(0, state.timeRemaining - ev.penaltyTime);
        state.invulnTimer = 1.2;
        state.stumbleSlowTimer = 0.68;
        state.lastEvent = ev.label;

        triggerReactionAnim("Stumble", 0.82);
        sfx.playHit(ev.subType, state.x / 2.4);
        cameraRig.triggerDamageShake(0.82);
        vfx.emitStumbleImpact({ x: state.x, y: 0.5, z: 0 });
        ui.showTimeDelta(-ev.penaltyTime);
        ui.showToast(`${ev.label} · 小黑险些摔倒！`, "hit");
        ui.triggerDamageFlash(260);
      },
    }
  );

  // 8. Update Spring Chase Camera, Next-Gen VFX Ribbon Trails & Post-Processing Uniforms
  cameraRig.update(rawDt, state);

  const speedRatio = Math.max(
    0,
    Math.min(1, (state.speed - BASE_SPEED) / (CAR_SPEED - BASE_SPEED))
  );
  syncAtmosphereLights(dt, state.distance, speedRatio, cameraRig.trauma);

  vfx.update(dt, {
    x: state.x,
    y: state.y + extraY,
    z: 0,
    bankAngle,
    pitch: extraPitch,
    yaw: extraYaw,
    speed: state.speed,
    vehicleType: state.vehicleType,
    combo: state.combo,
    phase: state.phase,
    camera,
  });

  syncHud();
}

// ============================================================================
// Asset Loader & Main Render Loop
// ============================================================================
async function boot() {
  const loader = new GLTFLoader();
  const entries = Object.entries(FULL_MODEL_MANIFEST);

  await Promise.all(
    entries.map(
      ([key, url]) =>
        new Promise((resolve, reject) => {
          loader.load(
            url,
            (gltf) => {
              rawGltfs[key] = gltf;
              loadedCount++;
              ui.setLoadingProgress(
                loadedCount,
                totalModels,
                `正在装载次世代海滨街区与角色资产 (${loadedCount}/${totalModels})…`
              );
              resolve();
            },
            undefined,
            (err) => reject(new Error(`加载失败 ${url}: ${err?.message || err}`))
          );
        })
    )
  );

  setupPlayerAndMounts();
  world = createHighwayWorld(scene, spawnNormalizedModel, ENV_MODELS);
  if (world && world.roadMesh && world.roadMesh.material) {
    world.roadMesh.material.envMapIntensity = 0.06;
    world.roadMesh.material.metalness = 0.0;
    world.roadMesh.material.needsUpdate = true;
  }
  syncAtmosphereLights(0.016, 0, 0, 0);

  state.phase = "title";
  gestureHud.setScreenPhase("title");
  cameraRig.setMode("title", { force: true });
  ui.showScreen("start");
  ui.updateHud({ bestDistance });
}

boot().catch((err) => {
  console.error(err);
  ui.setLoadingProgress(loadedCount, totalModels, `资源加载异常：${err.message}`);
});

let lastFrameMs = performance.now();
let manualStepping = false;

function frameLoop(nowMs) {
  requestAnimationFrame(frameLoop);
  let dt = 0.016;
  if (!manualStepping) {
    dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;
    updateSimulation(dt);
  }
  atmosphere.render(dt);
}
requestAnimationFrame(frameLoop);

// ============================================================================
// Automated Verification & Headless Inspection Hooks
// ============================================================================
window.advanceTime = (ms) => {
  manualStepping = true;
  const steps = Math.max(1, Math.round(ms / (1000 / 60)));
  const dt = ms / 1000 / steps;
  for (let i = 0; i < steps; i++) {
    updateSimulation(dt);
  }
  atmosphere.render(dt);
};

window.render_game_to_text = () =>
  JSON.stringify({
    phase: state.phase,
    loadedModels: `${loadedCount}/${totalModels}`,
    lane: state.lane,
    x: Number(state.x.toFixed(2)),
    y: Number(state.y.toFixed(2)),
    isSliding: state.isSliding,
    speed: Number(state.speed.toFixed(2)),
    distanceMeters: Math.floor(state.distance),
    timeRemaining: Number(state.timeRemaining.toFixed(2)),
    drainRate: Number((state.drainRate || 1).toFixed(2)),
    difficultyLevel: state.difficultyLevel,
    activeMonsters: director.entities.filter(
      (e) => e.category === "hazard" && (e.subType === "dog" || e.subType === "cat")
    ).length,
    totalHazards: director.entities.filter((e) => e.category === "hazard").length,
    biome: BIOME_THEMES[state.biomeIndex % BIOME_THEMES.length].name,
    vehicleType: state.vehicleType,
    vehicleTimer: Number(state.vehicleTimer.toFixed(2)),
    reactionName: state.reactionName,
    foodsEaten: state.foodsEaten,
    vehiclesUsed: state.vehiclesUsed,
    obstaclesHit: state.obstaclesHit,
    obstaclesSmashed: state.obstaclesSmashed,
    nearMisses: state.nearMisses,
    motionMode: gesture.getState(),
    nearbyEntities: director.entities
      .filter((e) => e.z > -38 && e.z < 5)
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
  director,
  cameraRig,
  atmosphere,
  vfx,
  gesture,
  gestureHud,
  startGame,
  switchLane,
  jump,
  slide: rollOrFastDrop,
  rollOrFastDrop,
  clearWorldEntities: () => director.clearWorldEntities(),
  createFoodEntity: (...args) => director.createFoodEntity(...args),
  createVehiclePickup: (...args) => director.createVehiclePickup(...args),
  createHazardEntity: (...args) => director.createHazardEntity(...args),
  spawnParabolicFoodArc: (...args) => director.spawnParabolicFoodArc(...args),
  endVehicleDash,
  triggerGameOver,
};
