import * as THREE from "../vendor/three.module.js";

// ============================================================================
// Core Constants & Gameplay Tuning Matrix
// ============================================================================

/** Three-lane lateral X coordinates (Left, Center, Right) in meters */
export const LANES = [-2.4, 0, 2.4];

/** Pre-landing / pre-transition input buffer window (140ms) for silky chain jumps & lane shifts */
export const INPUT_BUFFER_WINDOW = 0.14;

/** Brief ground-leave coyote grace window (80ms) */
export const COYOTE_TIME_WINDOW = 0.08;

/** Longitudinal danger window (|z| < 0.75m) for Near-Miss ("⚡ 极限擦肩") detection */
export const NEAR_MISS_Z_WINDOW = 0.75;

/** Time bonus awarded on a successful Near-Miss ("⚡ 极限擦肩 +1.2s") */
export const NEAR_MISS_BONUS_TIME = 1.2;

/** Distance threshold (< 10m) at which oncoming fierce dogs accelerate into a ferocious lunge */
export const DOG_LUNGE_DISTANCE = 10.0;

export const FOOD_SPECS = Object.freeze({
  cola: {
    subType: "cola",
    models: ["cola"],
    size: 0.62,
    normMode: "height",
    bonusTime: 4.0,
    label: "🥤 冰爽可乐 +4.0s",
    haloColor: 0x38e8ff,
  },
  wing: {
    subType: "wing",
    models: ["chicken_wing", "turkey"],
    size: 0.62,
    normMode: "max",
    bonusTime: 5.0,
    label: "🍗 豪迈烤鸡翅 +5.0s",
    haloColor: 0xffae34,
  },
  burger: {
    subType: "burger",
    models: ["burger"],
    size: 0.66,
    normMode: "max",
    bonusTime: 6.5,
    label: "🍔 双层大汉堡 +6.5s",
    haloColor: 0xffd166,
  },
});

export const VEHICLE_SPECS = Object.freeze({
  motorcycle: {
    subType: "motorcycle",
    model: "motorcycle",
    size: 1.58,
    normMode: "length",
    bonusTime: 6.0,
    dashDuration: 7.5,
    label: "🏍️ 巡航重机 +6.0s · 无敌极速冲刺！",
    themeColor: 0x18f0b8,
    beamColor: 0x18d4ff,
  },
  car: {
    subType: "car",
    model: "car_sports",
    size: 1.88,
    normMode: "length",
    bonusTime: 8.0,
    dashDuration: 8.5,
    label: "🏎️ 敞篷超跑 +8.0s · 无敌极速冲刺！",
    themeColor: 0xffb800,
    beamColor: 0x38e8ff,
  },
});

export const HAZARD_SPECS = Object.freeze({
  dog: {
    subType: "dog",
    models: ["dog_husky", "dog_wolf"],
    radius: 0.72,
    minY: 0.0,
    height: 0.92,
    jumpClearanceY: 0.70,
    canJumpOver: true,
    canSlideUnder: false,
    baseVz: 2.0,
    lungeVz: 3.8,
    penaltyTime: 6.0,
    label: "🐕 拦路恶犬！-6.0s",
  },
  cat: {
    subType: "cat",
    models: ["bad_cat", "calico_cat"],
    radius: 0.66,
    minY: 0.0,
    height: 0.72,
    jumpClearanceY: 0.56,
    canJumpOver: true,
    canSlideUnder: false,
    baseVz: 0.0,
    penaltyTime: 6.0,
    label: "🐈 坏猫咪横穿！-6.0s",
  },
  pothole: {
    subType: "pothole",
    models: ["pothole_pit"],
    radius: 0.78,
    minY: -0.25,
    height: 0.38,
    jumpClearanceY: 0.28,
    canJumpOver: true,
    canSlideUnder: false,
    baseVz: 0.0,
    penaltyTime: 6.0,
    label: "🕳️ 塌陷深渊大坑！-6.0s",
  },
  barrier: {
    subType: "barrier",
    models: ["barrier"],
    radius: 0.76,
    minY: 0.0,
    height: 0.86,
    jumpClearanceY: 0.67,
    canJumpOver: true,
    canSlideUnder: false,
    baseVz: 0.0,
    penaltyTime: 6.0,
    label: "🚧 撞上施工路障！-6.0s",
  },
  high_barrier: {
    subType: "high_barrier",
    models: [],
    radius: 0.78,
    minY: 0.92, // Open bottom underpass: must press S / ↓ to Slide underneath!
    height: 2.25,
    slideClearanceTopY: 0.92,
    canJumpOver: false,
    canSlideUnder: true,
    baseVz: 0.0,
    penaltyTime: 6.0,
    label: "⚠️ 撞上限高横梁！请按 S/↓ 滑铲钻过 -6.0s",
  },
});

// ============================================================================
// Input Buffering Controller (0.14s Pre-Landing Jump / Lane / Slide Buffer)
// ============================================================================

export function computeDifficultyProgress(distance = 0) {
  const d = Math.max(0, Number(distance) || 0);
  return Math.max(0, Math.min(1, d / 1200));
}

export function computeTimeDrainRate(distance = 0) {
  const d = Math.max(0, Number(distance) || 0);
  return Number((1.0 + Math.min(2.0, Math.pow(d / 420, 1.06) * 0.52)).toFixed(3));
}

export function computeHitPenalty(basePenalty = 6.0, distance = 0) {
  const diff = computeDifficultyProgress(distance);
  return Number((basePenalty * (1.0 + diff * 0.75)).toFixed(1));
}

export class InputBuffer {
  /**
   * @param {object} [options]
   * @param {number} [options.bufferWindow=0.14] Pre-input retention window in seconds
   * @param {number} [options.coyoteWindow=0.08] Ground-exit grace window in seconds
   */
  constructor(options = {}) {
    this.bufferWindow = options.bufferWindow ?? INPUT_BUFFER_WINDOW;
    this.coyoteWindow = options.coyoteWindow ?? COYOTE_TIME_WINDOW;
    this.coyoteTimer = 0;
    this.lastLaneSwitchAge = 99;
    /** @type {Map<string, { type: string, payload: any, remaining: number }>} */
    this.queue = new Map();
  }

  clear() {
    this.queue.clear();
    this.coyoteTimer = 0;
    this.lastLaneSwitchAge = 99;
  }

  /**
   * Enqueue a player intent ('jump' | 'slide' | 'lane') that remains active for `ttl` seconds.
   */
  enqueue(type, payload = null, ttl = this.bufferWindow) {
    const normalized = type === "roll" ? "slide" : type;
    this.queue.set(normalized, {
      type: normalized,
      payload,
      remaining: Math.max(0.001, ttl),
    });
  }

  queueJump(ttl = this.bufferWindow) {
    // Pressing Jump cancels a stale buffered Slide so chain-jumping feels crisp
    this.queue.delete("slide");
    this.enqueue("jump", null, ttl);
  }

  queueSlide(ttl = this.bufferWindow) {
    // Pressing Slide/Fast-Drop cancels a stale buffered Jump
    this.queue.delete("jump");
    this.enqueue("slide", null, ttl);
  }

  queueLane(delta, ttl = this.bufferWindow) {
    const dir = delta < 0 ? -1 : 1;
    this.enqueue("lane", dir, ttl);
  }

  has(type) {
    const normalized = type === "roll" ? "slide" : type;
    const item = this.queue.get(normalized);
    return Boolean(item && item.remaining > 0);
  }

  peek(type) {
    const normalized = type === "roll" ? "slide" : type;
    const item = this.queue.get(normalized);
    return item && item.remaining > 0 ? item : null;
  }

  consume(type) {
    const normalized = type === "roll" ? "slide" : type;
    const item = this.peek(normalized);
    if (!item) return null;
    this.queue.delete(normalized);
    if (normalized === "jump") {
      this.coyoteTimer = 0;
    } else if (normalized === "lane") {
      this.lastLaneSwitchAge = 0;
    }
    return item;
  }

  update(dt, isGrounded = false) {
    const step = Math.max(0, dt);
    this.lastLaneSwitchAge += step;
    if (isGrounded) {
      this.coyoteTimer = this.coyoteWindow;
    } else if (this.coyoteTimer > 0) {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - step);
    }

    for (const [key, entry] of this.queue.entries()) {
      entry.remaining -= step;
      if (entry.remaining <= 0) {
        this.queue.delete(key);
      }
    }
  }

  canExecuteJump(isGrounded) {
    return Boolean(isGrounded || this.coyoteTimer > 0);
  }

  /**
   * Tick timers and seamlessly flush any buffered inputs whose execution preconditions are now met.
   * For example: pressing Jump 0.14s before touchdown triggers an instant zero-lag jump on landing!
   *
   * @param {object} playerState - `{ isGrounded, lane, canSwitchLane }`
   * @param {object} handlers - `{ switchLane?: (dir:number)=>boolean|void, jump?: ()=>boolean|void, slide?: ()=>boolean|void }`
   * @param {number} [dt=0]
   * @returns {string[]} List of actions executed on this frame
   */
  flush(playerState, handlers = {}, dt = 0) {
    const isGrounded = Boolean(playerState?.isGrounded);
    if (dt > 0) {
      this.update(dt, isGrounded);
    } else if (isGrounded) {
      this.coyoteTimer = this.coyoteWindow;
    }

    const executed = [];

    // 1. Buffered Lane Switch (executes immediately unless caller explicitly locks lane switching)
    const laneEntry = this.peek("lane");
    if (laneEntry && playerState?.canSwitchLane !== false && typeof handlers.switchLane === "function") {
      const targetLane =
        typeof playerState?.lane === "number"
          ? Math.max(0, Math.min(LANES.length - 1, playerState.lane + laneEntry.payload))
          : null;
      this.consume("lane");
      if (targetLane === null || targetLane !== playerState.lane) {
        handlers.switchLane(laneEntry.payload);
        executed.push("lane");
      }
    }

    // 2. Buffered Slide / Mid-Air Fast-Drop Cancel
    const slideEntry = this.peek("slide");
    const slideFn = handlers.slide || handlers.rollOrFastDrop;
    if (slideEntry && typeof slideFn === "function") {
      this.consume("slide");
      slideFn();
      executed.push("slide");
    }

    // 3. Buffered Jump (fires on the exact frame player touches ground or within coyote window!)
    const jumpEntry = this.peek("jump");
    if (jumpEntry && this.canExecuteJump(Boolean(playerState?.isGrounded)) && typeof handlers.jump === "function") {
      this.consume("jump");
      handlers.jump();
      executed.push("jump");
    }

    return executed;
  }
}

// ============================================================================
// Pure Math, Trajectory, Solvability & Collision / Near-Miss Evaluators
// ============================================================================

/**
 * Generate a Subway-Surfers parabolic rainbow arc of food coordinates spanning over an obstacle.
 * Matched to Xiaohei's jump kinematics (GRAVITY = -31, JUMP_VELOCITY = 11.4 -> apex ~2.09m).
 */
export function computeParabolicArc(centerZ, options = {}) {
  const count = Math.max(3, options.count ?? 5);
  const halfSpan = options.halfSpan ?? 4.2;
  const baseY = options.baseY ?? 0.92;
  const peakY = options.peakY ?? 1.76;
  const points = [];

  for (let i = 0; i < count; i++) {
    const u = count === 1 ? 0.5 : i / (count - 1); // 0 (front/+Z) -> 1 (back/-Z)
    const z = centerZ + halfSpan * (1 - 2 * u);
    const parabola = 4 * u * (1 - u); // 0 -> 1 -> 0
    const y = baseY + (peakY - baseY) * parabola;
    points.push({ z, y, u });
  }
  return points;
}

/**
 * Normalize flexible player state object into canonical kinematics & hitbox bounds.
 */
export function resolvePlayerHitState(playerState = {}) {
  const x = playerState.x ?? playerState.playerX ?? LANES[playerState.lane ?? 1] ?? 0;
  const y = Math.max(0, playerState.y ?? playerState.playerY ?? 0);
  const z = playerState.z ?? playerState.playerZ ?? 0;
  const vehicleType = playerState.vehicleType && playerState.vehicleType !== "none" ? playerState.vehicleType : "none";
  const isRidingVehicle = vehicleType !== "none";
  const isSliding =
    !isRidingVehicle &&
    Boolean(
      playerState.isSliding ||
        (playerState.slideTimer ?? 0) > 0 ||
        (playerState.rollTimer ?? 0) > 0
    );
  const isHurt = Boolean(
    playerState.isHurt ||
      (playerState.stumbleSlowTimer ?? 0) > 0 ||
      (playerState.invulnTimer ?? 0) > 0 ||
      playerState.reactionName === "Stumble"
  );

  // Standing height ~1.12m; sliding tucks Xiaohei low to 0.54m (< 0.92m high_barrier underpass!)
  const bodyHeight = isRidingVehicle ? 1.32 : isSliding ? 0.54 : 1.12;
  const bottomY = y;
  const topY = y + bodyHeight;

  return {
    x,
    y,
    z,
    lane: playerState.lane ?? 1,
    speed: playerState.speed ?? 15.5,
    isGrounded: playerState.isGrounded ?? y <= 0.001,
    isSliding,
    isRidingVehicle,
    vehicleType,
    isHurt,
    invulnTimer: playerState.invulnTimer ?? 0,
    recentLaneSwitch: (playerState.lastLaneSwitchAge ?? 99) < 0.34,
    targetX: LANES[playerState.lane ?? 1] ?? x,
    bottomY,
    topY,
    bodyHeight,
  };
}

/**
 * Pure 3D stereo collision evaluator for all 5 hazard archetypes (dog, cat, pothole, barrier, high_barrier).
 */
export function evaluateHazardCollision(rawPlayerState, hazard) {
  const p = resolvePlayerHitState(rawPlayerState);
  const dz = Math.abs(hazard.z - p.z);
  const zExtent = hazard.zHalfExtent ?? 0.86;
  const dx = Math.abs(hazard.x - p.x);
  const hitRadius = p.isRidingVehicle ? hazard.radius + 0.22 : hazard.radius;

  const inZ = dz < zExtent;
  const inX = dx < hitRadius;

  if (!inZ || !inX) {
    return {
      collided: false,
      jumpedOver: false,
      slidUnder: false,
      smash: false,
      dx,
      dz,
    };
  }

  // Invincible cruiser motorcycle / convertible supercar smashes ANYTHING in its lane!
  if (p.isRidingVehicle) {
    return {
      collided: true,
      jumpedOver: false,
      slidUnder: false,
      smash: true,
      dx,
      dz,
    };
  }

  // Overhead Height-Limit Beam (`high_barrier`): open underneath [0, 0.92m], blocked above [0.92m, 2.25m]
  if (hazard.subType === "high_barrier" || hazard.canSlideUnder) {
    const beamBottom = hazard.slideClearanceTopY ?? hazard.minY ?? 0.92;
    const beamTop = hazard.height ?? 2.25;
    const slidUnder = p.topY <= beamBottom;
    const vaultedAbove = p.bottomY >= beamTop;
    const collided = !slidUnder && !vaultedAbove;
    return {
      collided,
      jumpedOver: vaultedAbove,
      slidUnder,
      smash: false,
      dx,
      dz,
    };
  }

  // Ground & Mid-height Hazards (`dog`, `cat`, `pothole`, `barrier`): jumpable if bottomY > clearance!
  const dynamicHop = hazard.currentHopY ?? 0;
  const clearanceY =
    (hazard.jumpClearanceY ?? hazard.height * 0.78) + dynamicHop * 0.35;
  const jumpedOver = p.bottomY > clearanceY;

  return {
    collided: !jumpedOver,
    jumpedOver,
    slidUnder: false,
    smash: false,
    dx,
    dz,
  };
}

/**
 * Pure Near-Miss ("⚡ 极限擦肩 +1.2s") evaluator.
 * Triggers when Xiaohei is on foot, unhurt, within |z| < 0.75m of a active hazard,
 * and escapes unscathed via:
 *   1. `slide_under`: skimming scalp-first beneath a `high_barrier` crossbeam
 *   2. `vault_over`: leaping closely over a charging dog, cat, barrier, or pothole
 *   3. `lateral_dodge`: last-moment lane dodge or razor-close shoulder brush
 */
export function evaluateNearMiss(rawPlayerState, hazard) {
  if (!hazard || hazard.category !== "hazard" || !hazard.active || hazard.nearMissAwarded || hazard.didCollide) {
    return { qualified: false, reason: null, clearance: Infinity };
  }

  const p = resolvePlayerHitState(rawPlayerState);
  if (p.isRidingVehicle || p.isHurt) {
    return { qualified: false, reason: null, clearance: Infinity };
  }

  const dz = Math.abs(hazard.z - p.z);
  if (dz >= NEAR_MISS_Z_WINDOW) {
    return { qualified: false, reason: null, clearance: Infinity };
  }

  // Ensure not currently colliding!
  const col = evaluateHazardCollision(p, hazard);
  if (col.collided) {
    return { qualified: false, reason: null, clearance: 0 };
  }

  const dx = Math.abs(hazard.x - p.x);

  // 1. Scalp-skimming Slide directly underneath `high_barrier`
  if ((hazard.subType === "high_barrier" || hazard.canSlideUnder) && col.slidUnder && dx < hazard.radius + 0.24) {
    const beamBottom = hazard.slideClearanceTopY ?? hazard.minY ?? 0.92;
    return {
      qualified: true,
      reason: "slide_under",
      clearance: Math.max(0, beamBottom - p.topY),
    };
  }

  // 2. Razor Vault directly over `dog`, `cat`, `barrier`, or `pothole`
  if (col.jumpedOver && dx < hazard.radius + 0.24) {
    const clearanceY = hazard.jumpClearanceY ?? hazard.height * 0.78;
    const verticalGap = p.bottomY - clearanceY;
    if (verticalGap >= 0 && verticalGap <= 1.55) {
      return {
        qualified: true,
        reason: "vault_over",
        clearance: verticalGap,
      };
    }
  }

  // 3. Last-Moment Lateral Dodge / Shoulder Brush alongside hazard
  const lateralGap = dx - hazard.radius;
  const isMidLaneSpring = Math.abs(p.targetX - p.x) > 0.14 || p.recentLaneSwitch;
  const maxBrushGap = isMidLaneSpring ? 1.18 : 0.76;

  if (lateralGap >= 0 && lateralGap <= maxBrushGap) {
    return {
      qualified: true,
      reason: "lateral_dodge",
      clearance: lateralGap,
    };
  }

  return { qualified: false, reason: null, clearance: lateralGap };
}

/**
 * Mathematical wave solvability verifier: guarantees 100% of waves have >= 1 feasible path
 * and zero conflicting simultaneous requirements (e.g. jump + slide stacked on same lane slice).
 *
 * @param {Array<{ lane: number, z: number, subType: string, patrolToLane?: number }>} hazardsPlan
 */
export function validateWaveSolvability(hazardsPlan = []) {
  if (!hazardsPlan.length) {
    return { solvable: true, freeLanes: [0, 1, 2], actionableLanes: [0, 1, 2], reason: "empty" };
  }

  // Group hazards into longitudinal slices within 5.5m of each other
  const sorted = [...hazardsPlan].sort((a, b) => b.z - a.z);
  const slices = [];
  for (const h of sorted) {
    let bucket = slices.find((s) => Math.abs(s.centerZ - h.z) < 5.5);
    if (!bucket) {
      bucket = { centerZ: h.z, items: [] };
      slices.push(bucket);
    }
    bucket.items.push(h);
  }

  let minActionable = 3;
  let lastFreeLanes = [0, 1, 2];

  for (const slice of slices) {
    // Track required action(s) per lane in this longitudinal slice
    const laneActions = [new Set(), new Set(), new Set()];
    for (const h of slice.items) {
      const action = h.subType === "high_barrier" ? "slide" : "jump";
      if (h.lane >= 0 && h.lane < 3) {
        laneActions[h.lane].add(action);
      }
      if (typeof h.patrolToLane === "number" && h.patrolToLane >= 0 && h.patrolToLane < 3) {
        laneActions[h.patrolToLane].add(action);
      }
    }

    const freeLanes = [];
    const actionableLanes = [];
    for (let l = 0; l < 3; l++) {
      const reqs = laneActions[l];
      if (reqs.size === 0) {
        freeLanes.push(l);
        actionableLanes.push(l);
      } else if (!(reqs.has("jump") && reqs.has("slide"))) {
        // Single coherent maneuver (either cleanly jumpable or cleanly slideable)
        actionableLanes.push(l);
      }
    }

    if (actionableLanes.length === 0) {
      return {
        solvable: false,
        freeLanes,
        actionableLanes,
        reason: `Unsolvable slice at z=${slice.centerZ.toFixed(1)}`,
      };
    }
    minActionable = Math.min(minActionable, actionableLanes.length);
    lastFreeLanes = freeLanes;
  }

  return {
    solvable: minActionable >= 1,
    freeLanes: lastFreeLanes,
    actionableLanesCount: minActionable,
    reason: "ok",
  };
}

// ============================================================================
// Shared Three.js Visual Builders (Zero External Asset Wait, High Readability)
// ============================================================================

const sharedFoodHaloGeo = new THREE.RingGeometry(0.36, 0.50, 22);
const sharedVehiclePadGeo = new THREE.CylinderGeometry(0.96, 1.10, 0.08, 28);
const sharedHoloOuterRingGeo = new THREE.RingGeometry(1.06, 1.24, 6);
const sharedHoloInnerRingGeo = new THREE.RingGeometry(0.62, 0.76, 24);
const sharedHoloBeamGeo = new THREE.CylinderGeometry(0.50, 0.88, 5.8, 20, 1, true);
const sharedHoloPulseGeo = new THREE.RingGeometry(0.58, 0.74, 24);

const sharedPitVoidGeo = new THREE.CircleGeometry(0.78, 22);
const sharedPitVoidMat = new THREE.MeshBasicMaterial({ color: 0x05060a });
const sharedPitRimGeo = new THREE.RingGeometry(0.75, 0.96, 22);
const sharedPitRimMat = new THREE.MeshBasicMaterial({
  color: 0xff5a36,
  side: THREE.DoubleSide,
  transparent: true,
  opacity: 0.76,
});
const sharedCrackMat = new THREE.MeshBasicMaterial({
  color: 0x0a0c12,
  side: THREE.DoubleSide,
});

let cachedHazardStripeTex = null;

function getHazardStripeTexture() {
  if (cachedHazardStripeTex) return cachedHazardStripeTex;
  if (typeof document === "undefined") return null;

  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#ffb800";
  ctx.fillRect(0, 0, 256, 64);

  ctx.fillStyle = "#181b22";
  const stripeW = 28;
  for (let x = -64; x < 320; x += stripeW * 2) {
    ctx.beginPath();
    ctx.moveTo(x, 64);
    ctx.lineTo(x + stripeW, 64);
    ctx.lineTo(x + stripeW + 38, 0);
    ctx.lineTo(x + 38, 0);
    ctx.closePath();
    ctx.fill();
  }

  // Crisp metallic border trim
  ctx.fillStyle = "#2b303c";
  ctx.fillRect(0, 0, 256, 5);
  ctx.fillRect(0, 59, 256, 5);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(2, 1);
  cachedHazardStripeTex = tex;
  return tex;
}

/**
 * Construct the 3D Overhead Height-Limit Warning Beam (`high_barrier` 高架限高警示横梁).
 * Bottom [0 .. 0.98m] is wide open between left/right support columns -> Slide underneath!
 * Top [0.98m .. 2.22m] blocks upright running & jumping!
 */
export function buildHighBarrierMesh() {
  const root = new THREE.Group();

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x353b48,
    roughness: 0.45,
    metalness: 0.65,
  });
  const footMat = new THREE.MeshStandardMaterial({
    color: 0xffb800,
    roughness: 0.5,
    metalness: 0.2,
  });
  const stripeTex = getHazardStripeTexture();
  const beamMat = new THREE.MeshStandardMaterial({
    color: stripeTex ? 0xffffff : 0xffb800,
    map: stripeTex || null,
    roughness: 0.42,
    metalness: 0.18,
  });
  const darkPanelMat = new THREE.MeshStandardMaterial({
    color: 0x161922,
    roughness: 0.55,
    metalness: 0.35,
  });
  const chevronMat = new THREE.MeshBasicMaterial({
    color: 0x00f0ff,
    side: THREE.DoubleSide,
  });
  const beaconMat = new THREE.MeshBasicMaterial({
    color: 0xff3b2f,
  });

  // 1. Left & right industrial gantry steel posts (planted at x = ±1.02m so center lane underpass is clear)
  const postGeo = new THREE.BoxGeometry(0.15, 2.24, 0.18);
  const footGeo = new THREE.BoxGeometry(0.28, 0.14, 0.36);
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(postGeo, steelMat);
    post.position.set(side * 1.02, 1.12, 0);
    post.castShadow = true;
    post.receiveShadow = true;
    root.add(post);

    const foot = new THREE.Mesh(footGeo, footMat);
    foot.position.set(side * 1.02, 0.07, 0);
    foot.castShadow = true;
    root.add(foot);
  }

  // 2. Main upper blocking crossbeam & suspended hazard clearance bumper (bottom at y = 0.98m)
  const mainBeam = new THREE.Mesh(new THREE.BoxGeometry(2.24, 0.56, 0.26), beamMat);
  mainBeam.position.set(0, 1.34, 0);
  mainBeam.castShadow = true;
  mainBeam.receiveShadow = true;
  root.add(mainBeam);

  const upperGirder = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.38, 0.20), darkPanelMat);
  upperGirder.position.set(0, 1.94, 0);
  upperGirder.castShadow = true;
  root.add(upperGirder);

  // Suspended lower clearance bar at y = 1.00m (visualizes exact head-duck threshold!)
  const bumperBar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.055, 1.96, 12),
    footMat
  );
  bumperBar.rotation.z = Math.PI / 2;
  bumperBar.position.set(0, 1.0, 0.08);
  root.add(bumperBar);

  // If headless (no CanvasTexture), add explicit 3D black hazard chevron slats
  if (!stripeTex) {
    const slatGeo = new THREE.BoxGeometry(0.18, 0.54, 0.28);
    for (let sx = -0.75; sx <= 0.75; sx += 0.5) {
      const slat = new THREE.Mesh(slatGeo, darkPanelMat);
      slat.position.set(sx, 1.34, 0);
      root.add(slat);
    }
  }

  // 3. Downward-pointing cyan "SLIDE ↓" chevron indicator on front face (+Z facing oncoming player)
  const signPlate = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.32, 0.05), darkPanelMat);
  signPlate.position.set(0, 1.94, 0.12);
  root.add(signPlate);

  const arrowWingGeo = new THREE.BoxGeometry(0.22, 0.055, 0.02);
  const leftWing = new THREE.Mesh(arrowWingGeo, chevronMat);
  leftWing.position.set(-0.075, 1.94, 0.155);
  leftWing.rotation.z = -0.55;
  const rightWing = new THREE.Mesh(arrowWingGeo, chevronMat);
  rightWing.position.set(0.075, 1.94, 0.155);
  rightWing.rotation.z = 0.55;
  root.add(leftWing, rightWing);

  // 4. Twin red clearance warning beacons on top corners
  const beacons = [];
  const beaconGeo = new THREE.SphereGeometry(0.09, 10, 8);
  for (const side of [-1, 1]) {
    const lamp = new THREE.Mesh(beaconGeo, beaconMat.clone());
    lamp.position.set(side * 0.96, 2.26, 0.04);
    root.add(lamp);
    beacons.push(lamp);
  }

  root.userData.beacons = beacons;
  return root;
}

/**
 * Construct glowing rotating holographic base + vertical beacon light pillar for Vehicle Pickups.
 */
export function buildVehicleHoloStage(isCar = false) {
  const spec = isCar ? VEHICLE_SPECS.car : VEHICLE_SPECS.motorcycle;
  const stage = new THREE.Group();

  const padMat = new THREE.MeshStandardMaterial({
    color: spec.themeColor,
    emissive: spec.themeColor,
    emissiveIntensity: 0.72,
    roughness: 0.22,
    metalness: 0.35,
  });
  const pad = new THREE.Mesh(sharedVehiclePadGeo, padMat);
  pad.position.y = 0.04;
  stage.add(pad);

  // Rotating holographic outer & inner rune rings
  const outerRingMat = new THREE.MeshBasicMaterial({
    color: spec.themeColor,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const outerRing = new THREE.Mesh(sharedHoloOuterRingGeo, outerRingMat);
  outerRing.rotation.x = -Math.PI / 2;
  outerRing.position.y = 0.055;
  stage.add(outerRing);

  const innerRing = new THREE.Mesh(sharedHoloInnerRingGeo, outerRingMat);
  innerRing.rotation.x = -Math.PI / 2;
  innerRing.position.y = 0.09;
  stage.add(innerRing);

  // Vertical glowing holographic light beam pillar
  const beamMat = new THREE.MeshBasicMaterial({
    color: spec.beamColor,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.20,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const beam = new THREE.Mesh(sharedHoloBeamGeo, beamMat);
  beam.position.y = 2.95;
  stage.add(beam);

  // Rising horizontal energy pulse halo traveling up the light column
  const pulseMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.65,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const pulseRing = new THREE.Mesh(sharedHoloPulseGeo, pulseMat);
  pulseRing.rotation.x = -Math.PI / 2;
  pulseRing.position.y = 0.4;
  stage.add(pulseRing);

  stage.userData.holo = {
    outerRing,
    innerRing,
    beam,
    beamMat,
    pulseRing,
    pulseMat,
  };
  return stage;
}

/**
 * Construct sunken pothole abyssal core + warning rim + radiating asphalt crack lines ("裂纹深渊").
 */
export function buildPotholeAbyssDecor() {
  const decor = new THREE.Group();

  const voidDisc = new THREE.Mesh(sharedPitVoidGeo, sharedPitVoidMat);
  voidDisc.rotation.x = -Math.PI / 2;
  voidDisc.position.y = 0.072;
  decor.add(voidDisc);

  const rim = new THREE.Mesh(sharedPitRimGeo, sharedPitRimMat);
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = 0.076;
  decor.add(rim);

  // Radiating jagged fracture cracks around the sunken abyss
  const crackAngles = [0.25, 0.95, 1.72, 2.55, 3.45, 4.25, 5.15, 5.85];
  const crackGeo = new THREE.PlaneGeometry(0.055, 0.56);
  for (let i = 0; i < crackAngles.length; i++) {
    const ang = crackAngles[i];
    const crack = new THREE.Mesh(crackGeo, sharedCrackMat);
    crack.rotation.x = -Math.PI / 2;
    crack.rotation.z = -ang + (i % 2 === 0 ? 0.16 : -0.16);
    const dist = 0.98 + (i % 3) * 0.10;
    crack.position.set(Math.sin(ang) * dist, 0.022, Math.cos(ang) * dist);
    decor.add(crack);
  }

  return decor;
}

function createFallbackMesh(key, targetSize = 0.8) {
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(targetSize * 0.7, targetSize, targetSize * 0.7),
    new THREE.MeshStandardMaterial({ color: 0xffb800 })
  );
  mesh.position.y = targetSize * 0.5;
  group.add(mesh);
  group.userData.inner = mesh;
  group.userData.animations = [];
  return group;
}

// ============================================================================
// Level Wave Director & Collision / Near-Miss System
// ============================================================================

export class Director {
  /**
   * @param {THREE.Group|object} [configOrGroup] Either an options object `{ entitiesGroup, spawnModel, ... }` or `entitiesGroup`
   * @param {Function} [spawnModelFn] `(key, targetSize, mode, castShadow) => THREE.Group`
   * @param {object} [extraOptions]
   */
  constructor(configOrGroup = {}, spawnModelFn = null, extraOptions = {}) {
    const isGroup = Boolean(configOrGroup && configOrGroup.isObject3D);
    const opts = isGroup ? extraOptions : configOrGroup || {};

    this.entitiesGroup = isGroup ? configOrGroup : opts.entitiesGroup || new THREE.Group();
    this.spawnModel =
      spawnModelFn ||
      opts.spawnModel ||
      ((key, targetSize) => createFallbackMesh(key, targetSize));
    this.rng = opts.rng || Math.random;
    this.baseSpeed = opts.baseSpeed ?? 15.5;
    this.spawnHorizonZ = opts.spawnHorizonZ ?? -140;
    this.cleanupZ = opts.cleanupZ ?? 11;
    this.autoSpawnWaves = opts.autoSpawnWaves ?? true;

    this.lanes = LANES;
    this.inputBuffer = new InputBuffer({
      bufferWindow: opts.bufferWindow ?? INPUT_BUFFER_WINDOW,
      coyoteWindow: opts.coyoteWindow ?? COYOTE_TIME_WINDOW,
    });

    /** @type {Array<object>} Active interactive lane entities (food, vehicle, hazard) */
    this.entities = [];
    /** @type {Array<object>} Smashed obstacles flying through the air during invincible vehicle dash */
    this.flyingDebris = [];
    /** @type {Array<object>} Events emitted during the most recent `update()` step */
    this.lastEvents = [];

    this.nextWaveZ = opts.initialWaveZ ?? -24;
    this.waveCounter = 0;
    this.nearMissCount = 0;
    this.currentDistance = 0;
    this._entityUid = 1;
  }

  _rand() {
    return this.rng();
  }

  _pick(arr) {
    return arr[Math.floor(this._rand() * arr.length) % arr.length];
  }

  _shuffledLanes() {
    const arr = [0, 1, 2];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this._rand() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  clearWorldEntities() {
    for (const e of this.entities) {
      if (e.group && e.group.parent) {
        e.group.parent.remove(e.group);
      }
    }
    this.entities.length = 0;

    for (const f of this.flyingDebris) {
      if (f.group && f.group.parent) {
        f.group.parent.remove(f.group);
      }
    }
    this.flyingDebris.length = 0;
    this.lastEvents = [];
  }

  clear() {
    this.clearWorldEntities();
  }

  reset(initialWaveZ = -24, prewarmWaves = 9, playerContext = {}) {
    this.clearWorldEntities();
    this.inputBuffer.clear();
    this.nextWaveZ = initialWaveZ;
    this.waveCounter = 0;
    this.nearMissCount = 0;
    this.currentDistance = Math.max(0, playerContext.distance ?? 0);
    for (let i = 0; i < prewarmWaves; i++) {
      this.spawnNextWave(playerContext);
    }
  }

  _pickMonsterWeighted(diff) {
    // As distance increases, living monsters (fierce dogs & agile street cats) dominate the road!
    const monsterProb = 0.44 + diff * 0.40; // 44% at 0m -> 84% at 1200m+
    if (this._rand() < monsterProb) {
      return this._rand() < 0.58 ? "dog" : "cat";
    }
    return this._pick(["pothole", "barrier", "high_barrier"]);
  }

  // --------------------------------------------------------------------------
  // Entity Factories (100% compatible with existing game.js & test hooks)
  // --------------------------------------------------------------------------

  createFoodEntity(foodKind = "burger", lane = 1, z = -20, yOffset = 0.48) {
    const clampedLane = Math.max(0, Math.min(2, lane));
    const cfg = FOOD_SPECS[foodKind] || FOOD_SPECS.burger;
    const modelKey =
      cfg.models.length > 1
        ? this._rand() < 0.55
          ? cfg.models[1]
          : cfg.models[0]
        : cfg.models[0];

    const group = new THREE.Group();
    const model = this.spawnModel(modelKey, cfg.size, cfg.normMode, true);
    model.position.y = yOffset;
    if (cfg.subType === "cola") model.rotation.z = 0.18;
    group.add(model);

    const haloMat = new THREE.MeshBasicMaterial({
      color: cfg.haloColor,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(sharedFoodHaloGeo, haloMat);
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = 0.025;
    group.add(halo);

    const x = LANES[clampedLane];
    group.position.set(x, 0, z);
    this.entitiesGroup.add(group);

    const entity = {
      id: this._entityUid++,
      category: "food",
      subType: cfg.subType,
      lane: clampedLane,
      x,
      y: yOffset,
      z,
      prevZ: z,
      radius: 0.75,
      height: 0.92,
      bonusTime: cfg.bonusTime,
      label: cfg.label,
      group,
      visual: model,
      halo,
      phase: this._rand() * Math.PI * 2,
      active: true,
    };
    this.entities.push(entity);
    return entity;
  }

  /**
   * Spawn a Subway-Surfers parabolic food rainbow bridge right over a low barrier or pothole.
   */
  spawnParabolicFoodArc(foodKind, lane, centerZ, options = {}) {
    const pts = computeParabolicArc(centerZ, options);
    const created = [];
    for (const pt of pts) {
      created.push(this.createFoodEntity(foodKind, lane, pt.z, pt.y));
    }
    return created;
  }

  /**
   * Spawn a dual-lane carnival supply belt ("双排狂欢补给带") for thrilling vehicle feasts.
   */
  spawnDualFeastBelt(startZ, lanePair = [0, 1], count = 4, spacing = 2.45) {
    const kinds = ["cola", "wing", "burger"];
    const created = [];
    for (let i = 0; i < count; i++) {
      const z = startZ - i * spacing;
      const foodA = kinds[i % kinds.length];
      const foodB = kinds[(i + 1) % kinds.length];
      created.push(this.createFoodEntity(foodA, lanePair[0], z, 0.50));
      created.push(this.createFoodEntity(foodB, lanePair[1], z, 0.50));
    }
    return created;
  }

  createVehiclePickup(vehKind = "motorcycle", lane = 1, z = -25) {
    const clampedLane = Math.max(0, Math.min(2, lane));
    const isCar = vehKind === "car";
    const cfg = isCar ? VEHICLE_SPECS.car : VEHICLE_SPECS.motorcycle;

    const group = new THREE.Group();
    const holoStage = buildVehicleHoloStage(isCar);
    group.add(holoStage);

    const model = this.spawnModel(cfg.model, cfg.size, cfg.normMode, true);
    model.position.y = 0.14;
    model.rotation.y = 0.55;
    group.add(model);

    const x = LANES[clampedLane];
    group.position.set(x, 0, z);
    this.entitiesGroup.add(group);

    const entity = {
      id: this._entityUid++,
      category: "vehicle",
      subType: cfg.subType,
      lane: clampedLane,
      x,
      y: 0,
      z,
      prevZ: z,
      radius: 1.0,
      height: 1.35,
      bonusTime: cfg.bonusTime,
      dashDuration: cfg.dashDuration,
      label: cfg.label,
      group,
      visual: model,
      holo: holoStage.userData.holo,
      phase: this._rand() * Math.PI * 2,
      active: true,
    };
    this.entities.push(entity);
    return entity;
  }

  createHazardEntity(hazardKind = "barrier", lane = 1, z = -25, options = {}) {
    const clampedLane = Math.max(0, Math.min(2, lane));
    const spec = HAZARD_SPECS[hazardKind] || HAZARD_SPECS.barrier;
    const kind = spec.subType;

    const group = new THREE.Group();
    let visual = null;
    let mixer = null;
    let mixerAction = null;
    let patrolFromLane = clampedLane;
    let patrolToLane = clampedLane;

    if (kind === "dog") {
      const dogKey = this._pick(spec.models);
      visual = this.spawnModel(dogKey, 0.98, "height", true);
      group.add(visual);

      const clips = visual.userData?.animations || [];
      if (clips.length > 0 && visual.userData?.inner) {
        mixer = new THREE.AnimationMixer(visual.userData.inner);
        const gallop =
          clips.find((c) => c.name.includes("Gallop") && !c.name.includes("Jump")) ||
          clips.find((c) => c.name.includes("Attack")) ||
          clips[0];
        if (gallop) {
          mixerAction = mixer.clipAction(gallop);
          mixerAction.timeScale = 1.25;
          mixerAction.play();
        }
      }
    } else if (kind === "cat") {
      const catKey = this._pick(spec.models);
      visual = this.spawnModel(catKey, 0.74, "height", true);
      group.add(visual);

      // Determine adjacent patrol target lane for agile cross-lane jumping
      if (typeof options.patrolToLane === "number") {
        patrolToLane = Math.max(0, Math.min(2, options.patrolToLane));
      } else if (clampedLane === 0) {
        patrolToLane = 1;
      } else if (clampedLane === 2) {
        patrolToLane = 1;
      } else {
        patrolToLane = this._rand() < 0.5 ? 0 : 2;
      }
    } else if (kind === "pothole") {
      visual = this.spawnModel("pothole_pit", 1.88, "length", false);
      visual.position.y = -0.055;
      group.add(visual);

      group.add(buildPotholeAbyssDecor());

      // Flanking construction warning cones
      for (const sx of [-0.84, 0.84]) {
        const cone = this.spawnModel("cone", 0.44, "height", true);
        cone.position.set(sx, 0, 0.56);
        group.add(cone);
      }
    } else if (kind === "high_barrier") {
      // Overhead Height-Limit Warning Beam: prefer self-contained high_barrier.glb with glowing beacons, fallback to procedural mesh
      try {
        visual = this.spawnModel("high_barrier", 2.20, "height", true);
      } catch (_) {
        visual = buildHighBarrierMesh();
      }
      group.add(visual);
    } else {
      // Low construction barrier: jumpable!
      visual = this.spawnModel("barrier", 0.88, "height", true);
      visual.scale.x *= 1.36;
      group.add(visual);
    }

    const x = LANES[clampedLane];
    group.position.set(x, 0, z);
    this.entitiesGroup.add(group);

    const entity = {
      id: this._entityUid++,
      category: "hazard",
      subType: kind,
      lane: clampedLane,
      x,
      y: 0,
      z,
      prevZ: z,
      vz: spec.baseVz,
      baseVz: spec.baseVz,
      lungeVz: spec.lungeVz || spec.baseVz,
      isLunging: false,
      lungeTimer: 0,
      patrolFromLane,
      patrolToLane,
      currentHopY: 0,
      phase: this._rand() * Math.PI * 2,
      radius: spec.radius,
      minY: spec.minY,
      height: spec.height,
      jumpClearanceY: spec.jumpClearanceY,
      slideClearanceTopY: spec.slideClearanceTopY,
      canJumpOver: spec.canJumpOver,
      canSlideUnder: spec.canSlideUnder,
      zHalfExtent: kind === "high_barrier" ? 0.68 : 0.86,
      penaltyTime: spec.penaltyTime,
      label: spec.label,
      group,
      visual,
      mixer,
      mixerAction,
      nearMissCandidate: null,
      nearMissAwarded: false,
      nearMissProtected: false,
      didCollide: false,
      active: true,
    };
    this.entities.push(entity);
    return entity;
  }

  // --------------------------------------------------------------------------
  // Subway-Surfers Rhythmic Wave Choreography (100% Solvable)
  // --------------------------------------------------------------------------

  spawnNextWave(playerContext = {}) {
    this.waveCounter++;
    const w = this.waveCounter;
    const z = this.nextWaveZ;
    const speed = playerContext.speed ?? this.baseSpeed;
    // Estimate world distance at this wave's Z depth so pre-spawned downrange waves scale smoothly too
    const baseDist = Math.max(0, playerContext.distance ?? this.currentDistance ?? 0);
    const waveDist = baseDist + Math.max(0, -z * 0.65);
    const diff = computeDifficultyProgress(waveDist);

    const isRiding =
      Boolean(playerContext.vehicleType && playerContext.vehicleType !== "none") ||
      Boolean(playerContext.isRidingVehicle);

    const lanes = this._shuffledLanes();
    const safeLane = lanes[0];
    const laneB = lanes[1];
    const laneC = lanes[2];

    let extraSpan = 0;

    // 1. Vehicle Ignition Showcase every 6th wave (when not already riding)
    if (!isRiding && w % 6 === 3) {
      const vehKind = this._rand() < 0.56 ? "motorcycle" : "car";
      this.createVehiclePickup(vehKind, safeLane, z - 0.8);

      const h1 = diff > 0.25 ? "dog" : this._pick(["high_barrier", "barrier", "pothole"]);
      const h2 = this._pickMonsterWeighted(diff);
      this.createHazardEntity(h1, laneB, z);
      if (w > 2 || diff > 0.2) {
        this.createHazardEntity(h2 === "cat" ? "dog" : h2, laneC, z);
      }

      const pair = safeLane === 2 ? [1, 2] : [safeLane, safeLane + 1];
      this.spawnDualFeastBelt(z - 8.5, pair, 4, 2.5);
      extraSpan = 10.5;
    }
    // 2. Active Vehicle Carnival Mode: Dual-lane feast ribbon + monster packs to smash!
    else if (isRiding) {
      const pair = this._rand() < 0.5 ? [0, 1] : [1, 2];
      this.spawnDualFeastBelt(z + 2.0, pair, 4, 2.4);
      this.createHazardEntity(this._pick(["dog", "high_barrier", "barrier"]), pair[0], z - 2.2);
      this.createHazardEntity(this._pick(["dog", "cat", "pothole"]), lanes[2], z - 1.0, {
        patrolToLane: pair[1],
      });
      if (diff > 0.35) {
        this.createHazardEntity("dog", pair[1], z - 6.2);
      }
      extraSpan = 4.5;
    }
    // 3. Archetype A: Overhead Gantry Slide Gauntlet ("限高滑铲门" + Monster Flankers)
    else if (w % 4 === 2) {
      this.createHazardEntity("high_barrier", laneB, z);
      const slideTreat = w % 3 === 0 ? "burger" : "wing";
      this.createFoodEntity(slideTreat, laneB, z + 2.4, 0.44);
      this.createFoodEntity("burger", laneB, z, 0.44);
      this.createFoodEntity(slideTreat, laneB, z - 2.4, 0.44);

      // As distance grows, flank the slide gate with fierce dogs instead of passive barriers!
      const secondKind = diff > 0.28 && this._rand() < 0.72 ? "dog" : this._rand() < 0.55 ? "pothole" : "barrier";
      const thirdLaneSwarm = diff > 0.48 && this._rand() < diff * 0.78;
      const planned = [
        { lane: laneB, z, subType: "high_barrier" },
        { lane: laneC, z, subType: secondKind },
      ];
      if (thirdLaneSwarm) {
        // 3-lane high-difficulty gauntlet: safeLane gets a jumpable dog or pothole (100% solvable via jump or slide!)
        planned.push({ lane: safeLane, z: z - 0.6, subType: "dog" });
      }

      if (validateWaveSolvability(planned).solvable) {
        this.createHazardEntity(secondKind, laneC, z);
        if ((secondKind === "pothole" || secondKind === "barrier" || secondKind === "dog") && this._rand() < 0.55) {
          this.spawnParabolicFoodArc("cola", laneC, z);
        }
        if (thirdLaneSwarm) {
          this.createHazardEntity("dog", safeLane, z - 0.6);
          this.spawnParabolicFoodArc("wing", safeLane, z - 0.6);
        } else {
          this.createFoodEntity("cola", safeLane, z, 0.48);
        }
      } else {
        this.createFoodEntity("cola", safeLane, z, 0.48);
      }
    }
    // 4. Archetype B: Jump-into-Slide Combo Wave ("彩虹飞跃接滑铲连招")
    else if (w >= 4 && w % 5 === 0) {
      const lowHazard = diff > 0.45 && this._rand() < 0.6 ? "dog" : this._rand() < 0.55 ? "pothole" : "barrier";
      const followGap = Math.max(9.4, speed * 0.54);
      const planned = [
        { lane: laneB, z, subType: lowHazard },
        { lane: laneC, z, subType: "dog" },
        { lane: laneB, z: z - followGap, subType: "high_barrier" },
      ];
      if (diff > 0.55) {
        planned.push({ lane: safeLane, z: z - followGap, subType: "dog" });
      }
      if (validateWaveSolvability(planned).solvable) {
        this.createHazardEntity(lowHazard, laneB, z);
        this.spawnParabolicFoodArc("wing", laneB, z, { count: 5, halfSpan: 3.4 });
        this.createHazardEntity("dog", laneC, z - 1.0);

        this.createHazardEntity("high_barrier", laneB, z - followGap);
        this.createFoodEntity("burger", laneB, z - followGap, 0.44);
        if (diff > 0.55) {
          this.createHazardEntity("dog", safeLane, z - followGap);
        }
        this.createFoodEntity("cola", safeLane, z - followGap * 0.45, 0.48);
        extraSpan = followGap;
      }
    }
    // 5. Archetype C: Escalating Monster Pack Ambush (1 monster early -> Multi-Dog & Cat Swarms late!)
    else {
      const twoLaneProb = Math.min(0.95, 0.35 + diff * 0.85);
      const threeLaneSwarmProb = diff > 0.40 ? (diff - 0.40) * 0.95 : 0; // Up to ~57% 3-lane monster waves late game!

      const useCrossCat = this._rand() < 0.42 + diff * 0.22 && Math.abs(laneB - laneC) === 1;
      if (useCrossCat) {
        const planned = [{ lane: laneB, z, subType: "cat", patrolToLane: laneC }];
        // At higher distance, add a charging dog on safeLane (jumpable!) or staggered behind!
        const addThirdDog = this._rand() < threeLaneSwarmProb;
        if (addThirdDog) {
          planned.push({ lane: safeLane, z: z - 0.8, subType: "dog" });
        }
        if (validateWaveSolvability(planned).solvable) {
          this.createHazardEntity("cat", laneB, z, { patrolToLane: laneC });
          if (addThirdDog) {
            this.createHazardEntity("dog", safeLane, z - 0.8);
            this.spawnParabolicFoodArc(this._pick(["cola", "wing", "burger"]), safeLane, z - 0.8);
          }
        }
      } else {
        const h1 = this._pickMonsterWeighted(diff);
        const h2 = this._pickMonsterWeighted(diff) === "cat" ? "dog" : this._pickMonsterWeighted(diff);
        const includeSecond = (w >= 2 || diff > 0.15) && this._rand() < twoLaneProb;
        const includeThird = includeSecond && this._rand() < threeLaneSwarmProb;

        const planned = [{ lane: laneB, z, subType: h1 }];
        if (includeSecond) {
          planned.push({
            lane: laneC,
            z: z - 0.4,
            subType: h2,
            ...(h2 === "cat" ? { patrolToLane: laneB } : {}),
          });
        }
        if (includeThird) {
          // 3rd lane gets a jumpable dog or pothole so player must leap over or slide under!
          planned.push({ lane: safeLane, z: z - 0.7, subType: this._rand() < 0.72 ? "dog" : "pothole" });
        }

        if (validateWaveSolvability(planned).solvable) {
          this.createHazardEntity(h1, laneB, z, h1 === "cat" ? { patrolToLane: laneB === 1 ? 0 : 1 } : {});
          if ((h1 === "pothole" || h1 === "barrier" || h1 === "dog") && this._rand() < 0.58) {
            this.spawnParabolicFoodArc(this._pick(["cola", "wing", "burger"]), laneB, z);
          }
          if (includeSecond) {
            this.createHazardEntity(h2, laneC, z - 0.4, h2 === "cat" ? { patrolToLane: laneB } : {});
          }
          if (includeThird) {
            const h3 = planned[2].subType;
            this.createHazardEntity(h3, safeLane, z - 0.7);
            this.spawnParabolicFoodArc("burger", safeLane, z - 0.7);
          }
        }
      }

      // Ground food trail along safeLane when safeLane isn't already hosting a jump-arc
      const foodPick = ["cola", "wing", "burger"][w % 3];
      for (let i = 0; i < 3; i++) {
        this.createFoodEntity(foodPick, safeLane, z + 2.6 - i * 2.4, 0.48);
      }
    }

    // 6. Escalating Mid-Gap Monster Reinforcements ("追击兽群"): spawns extra dogs/cats between waves as distance grows!
    const packReinforceProb = diff > 0.18 ? Math.min(0.84, (diff - 0.18) * 1.05) : 0;
    if (!isRiding && extraSpan === 0 && this._rand() < packReinforceProb) {
      const packZ = z - (6.8 - diff * 1.1);
      const packLanes = this._shuffledLanes();
      const m1 = this._rand() < 0.62 ? "dog" : "cat";
      const patrolTarget = packLanes[1];
      this.createHazardEntity(
        m1,
        packLanes[0],
        packZ,
        m1 === "cat" && Math.abs(packLanes[0] - patrolTarget) === 1
          ? { patrolToLane: patrolTarget }
          : {}
      );
      // At very deep distances (> 750m), occasionally send a twin-dog pack!
      if (diff > 0.62 && m1 === "dog" && this._rand() < 0.55) {
        this.createHazardEntity("dog", packLanes[1], packZ - 0.5);
      }
      extraSpan += 2.2;
    }

    // Wave spacing tightens smoothly from 19.0m (0m) down to 11.4m (1200m+) so monster density surges!
    const baseGap = (19.0 - diff * 7.6) + Math.min(4.5, Math.max(0, speed - this.baseSpeed) * 0.26);
    this.nextWaveZ -= baseGap + extraSpan;
  }

  // --------------------------------------------------------------------------
  // Frame Simulation: Animations, Dog Lunge, Cat Patrol, Collisions & Near-Miss
  // --------------------------------------------------------------------------

  /**
   * Advance all entities, evaluate collisions & Near-Miss rewards, and update smashed flying debris.
   *
   * @param {number} dt Frame delta time in seconds
   * @param {object} playerState Current player state
   * @param {object} [callbacks] Optional hooks: `{ onFood, onVehicle, onSmash, onHit, onNearMiss, onDogLunge }`
   * @returns {Array<object>} Ordered list of gameplay events triggered during this step
   */
  update(dt, playerState = {}, callbacks = {}) {
    const events = [];
    if (dt <= 0) {
      this.lastEvents = events;
      return events;
    }

    if (typeof playerState.distance === "number") {
      this.currentDistance = Math.max(0, playerState.distance);
    }

    const p = resolvePlayerHitState({
      ...playerState,
      lastLaneSwitchAge:
        playerState.lastLaneSwitchAge ?? this.inputBuffer.lastLaneSwitchAge,
    });

    const dz = p.speed * dt;
    this.nextWaveZ += dz;
    if (this.autoSpawnWaves) {
      while (this.nextWaveZ > this.spawnHorizonZ) {
        this.spawnNextWave({ ...p, distance: this.currentDistance });
      }
    }

    let hitOccurredThisFrame = false;

    for (let i = this.entities.length - 1; i >= 0; i--) {
      const e = this.entities[i];
      e.prevZ = e.z;
      e.phase += dt * 2.55;

      // 1. Update Category-Specific Motion & Visuals
      if (e.category === "food") {
        e.z += dz;
        e.visual.rotation.y += dt * 2.5;
        e.visual.position.y = e.y + Math.sin(e.phase) * 0.09;
      } else if (e.category === "vehicle") {
        e.z += dz;
        e.visual.rotation.y += dt * 1.65;
        e.visual.position.y = 0.14 + Math.sin(e.phase) * 0.06;
        if (e.holo) {
          e.holo.outerRing.rotation.z += dt * 2.2;
          e.holo.innerRing.rotation.z -= dt * 3.1;
          e.holo.beam.rotation.y += dt * 1.1;
          e.holo.beamMat.opacity = 0.16 + 0.07 * Math.sin(e.phase * 1.4);
          const pulseT = (e.phase * 0.28) % 1;
          e.holo.pulseRing.position.y = 0.15 + pulseT * 4.2;
          e.holo.pulseMat.opacity = (1 - pulseT) * 0.72;
          const pulseScale = 1 + pulseT * 0.28;
          e.holo.pulseRing.scale.set(pulseScale, pulseScale, 1);
        }
      } else if (e.category === "hazard") {
        // Fierce Dog: accelerates into a ferocious pounce when distance to Xiaohei < 10m!
        if (e.subType === "dog") {
          const distAhead = p.z - e.z; // positive when dog is ahead (-Z) of Xiaohei (z=0)
          if (!e.isLunging && distAhead > 0 && distAhead < DOG_LUNGE_DISTANCE) {
            e.isLunging = true;
            e.lungeTimer = 0.32;
            if (e.mixerAction) e.mixerAction.timeScale = 1.85;
            const lungeEv = { type: "dog_lunge", entity: e, distance: distAhead };
            events.push(lungeEv);
            if (typeof callbacks.onDogLunge === "function") callbacks.onDogLunge(lungeEv);
          }
          if (e.isLunging) {
            e.vz += (e.lungeVz - e.vz) * Math.min(1, dt * 14);
            if (e.lungeTimer > 0) {
              e.lungeTimer = Math.max(0, e.lungeTimer - dt);
              const hopU = 1 - e.lungeTimer / 0.32;
              e.currentHopY = Math.sin(hopU * Math.PI) * 0.20;
              e.visual.position.y = e.currentHopY;
            } else {
              e.currentHopY = 0;
              e.visual.position.y = 0;
            }
          }
        }

        e.z += (p.speed + (e.vz || 0)) * dt;
        if (e.mixer) e.mixer.update(dt);

        // Bad Cat: agile parabolic jumping patrol across adjacent lanes!
        if (e.subType === "cat" && e.patrolFromLane !== e.patrolToLane) {
          const xA = LANES[e.patrolFromLane];
          const xB = LANES[e.patrolToLane];
          const cycle = (e.phase * 0.38) % 2; // 0..1 (A->B), 1..2 (B->A)
          const forwardLeg = cycle < 1;
          const legProgress = forwardLeg ? cycle : cycle - 1;
          // 72% airborne leap, 28% poised crouch before springing back
          const jumpFrac = Math.min(1, legProgress / 0.72);
          const smoothU = jumpFrac * jumpFrac * (3 - 2 * jumpFrac);

          const prevX = e.x;
          e.x = forwardLeg
            ? xA + (xB - xA) * smoothU
            : xB + (xA - xB) * smoothU;
          e.currentHopY = jumpFrac < 1 ? 4 * 0.36 * jumpFrac * (1 - jumpFrac) : 0;

          e.group.position.x = e.x;
          e.visual.position.y = e.currentHopY;
          const moveDir = e.x - prevX;
          if (Math.abs(moveDir) > 0.0005) {
            e.visual.rotation.y = moveDir > 0 ? Math.PI * 0.38 : -Math.PI * 0.38;
          } else {
            e.visual.rotation.y = 0;
          }
        }

        // High Barrier: alternating red LED clearance beacon flash
        if (e.subType === "high_barrier" && e.visual?.userData?.beacons) {
          const flash = Math.sin(e.phase * 3.2) > 0;
          const [b0, b1] = e.visual.userData.beacons;
          if (b0?.material) b0.material.color.setHex(flash ? 0xff3b2f : 0x6b1410);
          if (b1?.material) b1.material.color.setHex(!flash ? 0xff3b2f : 0x6b1410);
        }
      }

      e.group.position.z = e.z;

      // 2. Collision & Pickup Evaluation
      if (e.active) {
        if (e.category === "food") {
          if (Math.abs(e.z - p.z) < 0.94 && Math.abs(e.x - p.x) < e.radius) {
            // Generous vertical reach so rainbow parabolic jump arcs feel magnetic & rewarding
            if (Math.abs(p.y + 0.56 - e.y) < 0.98) {
              e.active = false;
              const ev = {
                type: "food",
                subType: e.subType,
                bonusTime: e.bonusTime,
                label: e.label,
                x: e.x,
                y: e.y,
                z: e.z,
                entity: e,
              };
              events.push(ev);
              if (typeof callbacks.onFood === "function") callbacks.onFood(ev);

              if (e.group.parent) e.group.parent.remove(e.group);
              this.entities.splice(i, 1);
              continue;
            }
          }
        } else if (e.category === "vehicle") {
          if (Math.abs(e.z - p.z) < 0.96 && Math.abs(e.x - p.x) < e.radius && p.y < 1.3) {
            e.active = false;
            const ev = {
              type: "vehicle",
              subType: e.subType,
              bonusTime: e.bonusTime,
              dashDuration: e.dashDuration,
              label: e.label,
              x: e.x,
              y: e.y,
              z: e.z,
              entity: e,
            };
            events.push(ev);
            if (typeof callbacks.onVehicle === "function") callbacks.onVehicle(ev);

            if (e.group.parent) e.group.parent.remove(e.group);
            this.entities.splice(i, 1);
            continue;
          }
        } else if (e.category === "hazard") {
          const col = evaluateHazardCollision(p, e);
          if (col.collided && !e.nearMissProtected) {
            if (col.smash) {
              // Invincible Vehicle Smash: launch obstacle spinning into the sky!
              e.active = false;
              e.didCollide = true;
              const ev = {
                type: "smash",
                subType: e.subType,
                bonusDistance: 15,
                label: "💥 无敌撞飞路障！里程 +15m",
                x: e.x,
                y: 0.7,
                z: e.z,
                entity: e,
              };
              events.push(ev);
              if (typeof callbacks.onSmash === "function") callbacks.onSmash(ev);

              this.entities.splice(i, 1);
              this.flyingDebris.push({
                group: e.group,
                vx: (e.x - p.x) * 6.8 + (this._rand() < 0.5 ? -5.8 : 5.8),
                vy: 10.2 + this._rand() * 3.8,
                vz: -p.speed * 1.38,
                rx: 6.5 + this._rand() * 6.0,
                ry: 6.5 + this._rand() * 6.0,
                life: 1.15,
              });
              continue;
            } else if (p.invulnTimer <= 0) {
              e.active = false;
              e.didCollide = true;
              hitOccurredThisFrame = true;
              const scaledPenalty = computeHitPenalty(e.penaltyTime, this.currentDistance);
              const scaledLabel = e.label.replace(/-\d+(\.\d+)?s/, `-${scaledPenalty.toFixed(1)}s`);
              const ev = {
                type: "hit",
                subType: e.subType,
                penaltyTime: scaledPenalty,
                label: scaledLabel,
                x: p.x,
                y: Math.max(0.5, p.y + 0.4),
                z: p.z,
                entity: e,
              };
              events.push(ev);
              if (typeof callbacks.onHit === "function") callbacks.onHit(ev);
            } else {
              // Invulnerable brush still disqualifies Near-Miss on this obstacle
              e.didCollide = true;
            }
          }

          // 3. ⚡ Near-Miss ("极限擦肩 +1.2s") Evaluation
          if (
            e.active &&
            !e.didCollide &&
            !e.nearMissAwarded &&
            !p.isRidingVehicle &&
            !p.isHurt &&
            !hitOccurredThisFrame
          ) {
            // Check at current Z or midpoint if high-speed frame swept across |z| < 0.75m
            let nm = evaluateNearMiss(p, e);
            if (!nm.qualified && e.prevZ < p.z && e.z > p.z) {
              const savedZ = e.z;
              e.z = p.z;
              nm = evaluateNearMiss(p, e);
              e.z = savedZ;
            }

            if (nm.qualified) {
              e.nearMissCandidate = nm;
            }

            // Confirm & award as soon as hazard reaches/clears Xiaohei's center plane unscathed!
            if (e.nearMissCandidate && e.z >= p.z - 0.08) {
              e.nearMissAwarded = true;
              e.nearMissProtected = true;
              this.nearMissCount++;
              const nmEv = {
                type: "near_miss",
                subType: e.subType,
                reason: e.nearMissCandidate.reason,
                clearance: e.nearMissCandidate.clearance,
                bonusTime: NEAR_MISS_BONUS_TIME,
                label: "⚡ 极限擦肩 +1.2s",
                x: p.x,
                y: p.y + 0.85,
                z: p.z,
                entity: e,
              };
              events.push(nmEv);
              if (typeof callbacks.onNearMiss === "function") callbacks.onNearMiss(nmEv);
            }
          }
        }
      }

      if (e.z > this.cleanupZ) {
        if (e.group.parent) e.group.parent.remove(e.group);
        this.entities.splice(i, 1);
      }
    }

    // 4. Update Ballistic Flying Debris from Invincible Vehicle Smashes
    for (let i = this.flyingDebris.length - 1; i >= 0; i--) {
      const f = this.flyingDebris[i];
      f.life -= dt;
      f.vy -= 22.5 * dt;
      f.group.position.x += f.vx * dt;
      f.group.position.y += f.vy * dt;
      f.group.position.z += f.vz * dt;
      f.group.rotation.x += f.rx * dt;
      f.group.rotation.y += f.ry * dt;
      if (f.life <= 0) {
        if (f.group.parent) f.group.parent.remove(f.group);
        this.flyingDebris.splice(i, 1);
      }
    }

    this.lastEvents = events;
    return events;
  }
}

export { Director as WaveDirector, Director as LevelDirector };
export default Director;
