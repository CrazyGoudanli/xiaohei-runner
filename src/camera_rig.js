import * as THREE from "../vendor/three.module.js";

// ============================================================================
// Cinematic Camera Constants & Tuning Parameters
// ============================================================================

export const CAMERA_DEFAULTS = Object.freeze({
  // Title showcase low-angle hero camera
  titleFov: 44.5,
  titleBasePos: { x: 0.22, y: 1.12, z: 3.24 },
  titleLookAt: { x: 0.18, y: 0.68, z: -0.10 },
  parallaxPosAmp: { x: 0.42, y: 0.18 },
  parallaxLookAmp: { x: 0.16, y: 0.10 },
  parallaxRollAmp: 0.022,

  // Launch orbit whip-pan transition ('title' -> 'playing')
  launchDuration: 0.88,
  launchFlankArc: 2.05,
  launchMinRadius: 2.15,

  // Dynamic Chase FOV range (52° -> 68°)
  minChaseFov: 52.0,
  maxRunFov: 59.0,
  motoFov: 63.5,
  maxChaseFov: 68.0, // Convertible Supercar nitro dash!

  // Chase Spring Framing
  chaseOffsetY: 3.32,
  chaseOffsetZ: 5.28,
  motoOffsetZ: 5.75,
  carOffsetZ: 6.08,
  chaseLookAheadZ: -8.8,
  chaseLookY: 1.16,
  slideCamDipY: -0.52,
  slideLookDipY: -0.30,
  slideDollyZ: -0.26,

  // Dutch Roll Banking & Impact Feedback
  maxDutchRollRad: 0.095, // ~5.4 degrees banking into high-speed turns
  hitStopDuration: 0.04, // 40ms crisp micro Hit-Stop
  hitStopTimeScale: 0.04,
  punchDollyZ: -0.68, // Forward push toward smash impact
  punchFovKick: 2.4,
  traumaDecayRate: 1.85,
  maxShakePos: 0.34,
  maxShakeRoll: 0.048,
});

const DEFAULT_LANES = [-2.4, 0, 2.4];

// ============================================================================
// Pure Math & Spring / FOV / Trauma Evaluators (High Testability)
// ============================================================================

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export function expDamp(current, target, lambda, dt) {
  if (dt <= 0) return current;
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

/**
 * Semi-implicit second-order damped spring integrator (stable across variable frame rates).
 */
export function stepSpring(value, velocity, target, stiffness, damping, dt) {
  const subSteps = dt > 0.025 ? 2 : 1;
  const h = dt / subSteps;
  let x = value;
  let v = velocity;
  for (let i = 0; i < subSteps; i++) {
    const force = (target - x) * stiffness - v * damping;
    v += force * h;
    x += v * h;
  }
  return { value: x, velocity: v };
}

export function easeOutCubic(t) {
  const u = clamp(t, 0, 1);
  return 1 - Math.pow(1 - u, 3);
}

export function easeInOutQuint(t) {
  const u = clamp(t, 0, 1);
  return u < 0.5 ? 16 * u * u * u * u * u : 1 - Math.pow(-2 * u + 2, 5) / 2;
}

/**
 * Compute dynamic competitive chase FOV across [52°, 68°] driven by speed, vehicle nitro & slide/punch.
 */
export function computeChaseFov({
  speed = 15.5,
  baseSpeed = 15.5,
  maxRunSpeed = 26.5,
  vehicleType = "none",
  isSliding = false,
  punchFov = 0,
  cfg = CAMERA_DEFAULTS,
} = {}) {
  let target = cfg.minChaseFov;
  if (vehicleType === "car") {
    target = cfg.maxChaseFov;
  } else if (vehicleType === "motorcycle") {
    target = cfg.motoFov;
  } else {
    const speedRatio = clamp(
      (speed - baseSpeed) / Math.max(0.001, maxRunSpeed - baseSpeed),
      0,
      1
    );
    target = cfg.minChaseFov + (cfg.maxRunFov - cfg.minChaseFov) * speedRatio;
    if (isSliding) {
      target += 1.35; // Subtle low-to-the-asphalt speed sensation during Slide
    }
  }
  return clamp(target + punchFov, cfg.minChaseFov, cfg.maxChaseFov + 2.0);
}

/**
 * Smooth multi-harmonic Trauma² shake evaluator (organic rotational + positional impact decay).
 */
export function sampleTraumaShake(trauma, clock, cfg = CAMERA_DEFAULTS) {
  const t = clamp(trauma, 0, 1);
  const mag = t * t; // Quadratic falloff feels weighty & clean
  if (mag <= 0.0001) {
    return { x: 0, y: 0, roll: 0 };
  }
  const nx = Math.sin(clock * 41.7) * 0.65 + Math.cos(clock * 73.3) * 0.35;
  const ny = Math.cos(clock * 37.9) * 0.62 + Math.sin(clock * 67.1) * 0.38;
  const nr = Math.sin(clock * 53.1) * 0.70 + Math.cos(clock * 89.7) * 0.30;
  return {
    x: nx * cfg.maxShakePos * mag,
    y: ny * cfg.maxShakePos * 0.82 * mag,
    roll: nr * cfg.maxShakeRoll * mag,
  };
}

// ============================================================================
// GTA / Subway-Surfers Cinematic Dynamic Camera Rig
// ============================================================================

export class CameraRig {
  /**
   * @param {THREE.PerspectiveCamera|object} cameraOrOptions Either a `THREE.PerspectiveCamera` or `{ camera, dirLight, ... }`
   * @param {object} [options]
   */
  constructor(cameraOrOptions = {}, options = {}) {
    const isCam = Boolean(cameraOrOptions && cameraOrOptions.isCamera);
    const opts = isCam ? options : cameraOrOptions || {};

    this.camera = isCam ? cameraOrOptions : opts.camera || new THREE.PerspectiveCamera(52, 16 / 9, 0.2, 190);
    this.dirLight = opts.dirLight || null;
    this.lanes = opts.lanes || DEFAULT_LANES;
    this.cfg = { ...CAMERA_DEFAULTS, ...(opts.config || {}) };
    this.autoSyncPhase = opts.autoSyncPhase !== false;

    this._mode = opts.initialMode || "title";
    this._lastSeenPhase = null;
    this.clock = 0;

    // Mouse parallax normalized coordinates [-1, 1]
    this.pointerTarget = { x: 0, y: 0 };
    this.pointerSmooth = { x: 0, y: 0 };
    this._boundMouseHandler = null;
    this._mouseDomTarget = null;

    // Second-order spring states for chase camera position & lookAt
    this.pos = new THREE.Vector3(
      this.cfg.titleBasePos.x,
      this.cfg.titleBasePos.y,
      this.cfg.titleBasePos.z
    );
    this.posVel = new THREE.Vector3();
    this.look = new THREE.Vector3(
      this.cfg.titleLookAt.x,
      this.cfg.titleLookAt.y,
      this.cfg.titleLookAt.z
    );
    this.lookVel = new THREE.Vector3();

    this.currentFov = this.cfg.titleFov;
    this.currentRoll = 0;
    this.rollVel = 0;

    // Launch orbit whip-pan state ('title' -> 'playing')
    this.isTransitioning = false;
    this.transitionTimer = 0;
    this.transitionDuration = this.cfg.launchDuration;
    this._transStartPos = new THREE.Vector3();
    this._transStartLook = new THREE.Vector3();
    this._transStartFov = this.cfg.titleFov;
    this._transStartRoll = 0;
    this._transArcSign = 1;

    // Lateral velocity estimation for Dutch Roll Tilt
    this._prevPlayerX = 0;
    this._hasPrevPlayerX = false;
    this._smoothedLateralVel = 0;

    // Hit-Stop (40ms freeze impact), Forward Camera Punch & Trauma Shake
    this.hitStopTimer = 0;
    this.hitStopScale = this.cfg.hitStopTimeScale;
    this._hitStopSteppedFrame = false;

    this.punchZ = 0;
    this.punchVelZ = 0;
    this.punchFov = 0;

    this.trauma = 0;

    if (opts.autoBindMouse !== false && typeof window !== "undefined") {
      this.attachMouseParallax(opts.domElement || window);
    }
  }

  get mode() {
    return this._mode;
  }

  set mode(nextMode) {
    this.setMode(nextMode);
  }

  get isHitStopped() {
    return this.hitStopTimer > 0;
  }

  get timeScale() {
    return this.hitStopTimer > 0 ? this.hitStopScale : 1.0;
  }

  // --------------------------------------------------------------------------
  // Mouse Parallax Input Binding (Title Showroom Hero Camera)
  // --------------------------------------------------------------------------

  setPointerNormalized(nx, ny) {
    this.pointerTarget.x = clamp(Number(nx) || 0, -1, 1);
    this.pointerTarget.y = clamp(Number(ny) || 0, -1, 1);
  }

  onPointerMove(clientX, clientY, width, height) {
    if (!width || !height) return;
    const nx = (clientX / width) * 2 - 1;
    const ny = (clientY / height) * 2 - 1;
    this.setPointerNormalized(nx, ny);
  }

  attachMouseParallax(domTarget = typeof window !== "undefined" ? window : null) {
    if (!domTarget || typeof domTarget.addEventListener !== "function") return;
    this.detachMouseParallax();
    this._mouseDomTarget = domTarget;
    this._boundMouseHandler = (e) => {
      const w = (typeof window !== "undefined" && window.innerWidth) || 1280;
      const h = (typeof window !== "undefined" && window.innerHeight) || 720;
      this.onPointerMove(e.clientX, e.clientY, w, h);
    };
    domTarget.addEventListener("pointermove", this._boundMouseHandler, { passive: true });
    domTarget.addEventListener("mousemove", this._boundMouseHandler, { passive: true });
  }

  detachMouseParallax() {
    if (this._mouseDomTarget && this._boundMouseHandler) {
      this._mouseDomTarget.removeEventListener("pointermove", this._boundMouseHandler);
      this._mouseDomTarget.removeEventListener("mousemove", this._boundMouseHandler);
    }
    this._mouseDomTarget = null;
    this._boundMouseHandler = null;
  }

  dispose() {
    this.detachMouseParallax();
  }

  // --------------------------------------------------------------------------
  // Mode Transitions & Combat / Impact Feedback Triggers
  // --------------------------------------------------------------------------

  /**
   * Switch camera mode ('title' | 'playing' | 'gameover').
   * Entering 'playing' from 'title' launches a seamless azimuthal whip-pan around Xiaohei!
   */
  setMode(nextMode, options = {}) {
    if (!nextMode || nextMode === "loading") return;
    const prevMode = this._mode;
    if (prevMode === nextMode && !options.force) return;

    this._mode = nextMode;

    if (nextMode === "playing") {
      // Capture exact live camera pose so frame-0 of launch has zero discontinuity!
      this._transStartPos.copy(this.camera.position);
      if (this._transStartPos.lengthSq() < 0.01) {
        this._transStartPos.set(
          this.cfg.titleBasePos.x,
          this.cfg.titleBasePos.y,
          this.cfg.titleBasePos.z
        );
      }
      this._transStartLook.copy(this.look);
      this._transStartFov = this.currentFov || this.camera.fov || this.cfg.titleFov;
      this._transStartRoll = this.currentRoll;
      this._transArcSign = options.arcSign ?? (this._transStartPos.x >= 0 ? 1 : -1);

      this.isTransitioning = options.instant ? false : true;
      this.transitionDuration = options.duration ?? this.cfg.launchDuration;
      this.transitionTimer = 0;

      // Seed spring trackers at the chase target so blend handoff is butter-smooth
      this.pos.set(0, this.cfg.chaseOffsetY, this.cfg.chaseOffsetZ);
      this.posVel.set(0, 0, 0);
      this.look.set(0, this.cfg.chaseLookY, this.cfg.chaseLookAheadZ);
      this.lookVel.set(0, 0, 0);
      this._hasPrevPlayerX = false;
      this._smoothedLateralVel = 0;
    } else if (nextMode === "title") {
      this.isTransitioning = false;
      this.hitStopTimer = 0;
      this.trauma = 0;
      this.punchZ = 0;
      this.punchVelZ = 0;
      this.punchFov = 0;
      this.currentRoll = 0;
    } else if (nextMode === "gameover") {
      this.isTransitioning = false;
      this.hitStopTimer = 0;
    }
  }

  /**
   * Trigger a crisp micro Hit-Stop (default 40ms) for heavy invincible obstacle smashes.
   */
  triggerHitStop(duration = this.cfg.hitStopDuration, freezeScale = this.cfg.hitStopTimeScale) {
    this.hitStopTimer = Math.max(this.hitStopTimer, duration);
    this.hitStopScale = clamp(freezeScale, 0, 1);
  }

  /**
   * Trigger a forward dolly + FOV impulse punch (Camera Punch).
   */
  triggerCameraPunch(intensity = 1.0) {
    const k = clamp(intensity, 0.2, 2.5);
    this.punchZ = Math.min(this.punchZ, this.cfg.punchDollyZ * k);
    this.punchVelZ = -6.5 * k;
    this.punchFov = Math.max(this.punchFov, this.cfg.punchFovKick * k);
  }

  /**
   * Combined Invincible Vehicle Smash impact: 40ms Hit-Stop + Forward Camera Punch + Crunch Trauma!
   */
  triggerSmashImpact(intensity = 1.0) {
    this.triggerHitStop(this.cfg.hitStopDuration, this.cfg.hitStopTimeScale);
    this.triggerCameraPunch(intensity);
    this.addTrauma(0.38 * clamp(intensity, 0.4, 1.8));
  }

  /**
   * Add damped decaying trauma shake (for stumble / dog bite / pothole impact).
   */
  addTrauma(amount = 0.72) {
    this.trauma = clamp(this.trauma + Math.max(0, amount), 0, 1);
  }

  triggerDamageShake(intensity = 0.78) {
    this.addTrauma(intensity);
  }

  /**
   * Advance Hit-Stop timer and return effective simulation delta time (`rawDt` scaled during 40ms freeze).
   * Safe to call before physics in the same frame as `update(rawDt, state)`.
   */
  stepHitStop(rawDt) {
    const dt = Math.max(0, rawDt);
    this._hitStopSteppedFrame = true;
    if (this.hitStopTimer <= 0) {
      return dt;
    }
    if (dt <= this.hitStopTimer) {
      this.hitStopTimer -= dt;
      return dt * this.hitStopScale;
    }
    const frozenPart = this.hitStopTimer;
    const remainder = dt - frozenPart;
    this.hitStopTimer = 0;
    return frozenPart * this.hitStopScale + remainder;
  }

  getEffectiveDt(rawDt) {
    if (this.hitStopTimer <= 0) return Math.max(0, rawDt);
    return Math.max(0, rawDt) * this.hitStopScale;
  }

  // --------------------------------------------------------------------------
  // Main Per-Frame Camera Update
  // --------------------------------------------------------------------------

  /**
   * Update camera transform, FOV, Dutch Roll Tilt, Launch Whip-Pan, Punch & Trauma Shake.
   *
   * @param {number} rawDt Real frame delta time in seconds
   * @param {object} [targetState] Player / game state snapshot
   */
  update(rawDt, targetState = {}) {
    const dt = Math.max(0.0001, Math.min(0.1, rawDt || 1 / 60));
    this.clock += dt;

    // Auto-sync mode if caller passes game `state` with `.phase`
    if (this.autoSyncPhase && targetState.phase && targetState.phase !== this._lastSeenPhase) {
      this._lastSeenPhase = targetState.phase;
      if (targetState.phase !== "loading" && targetState.phase !== this._mode) {
        this.setMode(targetState.phase);
      }
    }

    // Step Hit-Stop timer if caller did not already call `stepHitStop(rawDt)` this frame
    let effectiveDt = dt;
    if (this._hitStopSteppedFrame) {
      this._hitStopSteppedFrame = false;
      effectiveDt = this.hitStopTimer > 0 ? dt * this.hitStopScale : dt;
    } else {
      effectiveDt = this.stepHitStop(dt);
      this._hitStopSteppedFrame = false;
    }

    // Smooth mouse parallax follower
    this.pointerSmooth.x = expDamp(this.pointerSmooth.x, this.pointerTarget.x, 7.5, dt);
    this.pointerSmooth.y = expDamp(this.pointerSmooth.y, this.pointerTarget.y, 7.5, dt);

    // Decay Trauma Shake & recover Camera Punch spring on real wall-clock dt
    if (this.trauma > 0) {
      this.trauma = Math.max(0, this.trauma - this.cfg.traumaDecayRate * dt);
    }
    const punchStep = stepSpring(this.punchZ, this.punchVelZ, 0, 195, 22, dt);
    this.punchZ = punchStep.value;
    this.punchVelZ = punchStep.velocity;
    this.punchFov = expDamp(this.punchFov, 0, 11.5, dt);

    // 1. TITLE SHOWROOM HERO CAMERA (Low-Angle Breathing Orbit + Mouse Parallax)
    if (this._mode === "title") {
      const breathX = Math.sin(this.clock * 0.48) * 0.30 + Math.cos(this.clock * 0.23) * 0.08;
      const breathY = Math.sin(this.clock * 0.36) * 0.055;
      const breathZ = Math.cos(this.clock * 0.42) * 0.14;

      const px = this.pointerSmooth.x;
      const py = this.pointerSmooth.y;

      const camX = this.cfg.titleBasePos.x + breathX + px * this.cfg.parallaxPosAmp.x;
      const camY = Math.max(
        0.55,
        this.cfg.titleBasePos.y + breathY - py * this.cfg.parallaxPosAmp.y
      );
      const camZ = this.cfg.titleBasePos.z + breathZ - Math.abs(px) * 0.10;

      const lookX = this.cfg.titleLookAt.x + px * this.cfg.parallaxLookAmp.x;
      const lookY = this.cfg.titleLookAt.y - py * this.cfg.parallaxLookAmp.y;
      const lookZ = this.cfg.titleLookAt.z;

      this.pos.set(camX, camY, camZ);
      this.look.set(lookX, lookY, lookZ);
      this.currentFov = expDamp(this.currentFov, this.cfg.titleFov, 8.0, dt);
      this.currentRoll = expDamp(
        this.currentRoll,
        -px * this.cfg.parallaxRollAmp,
        8.0,
        dt
      );

      this._applyCameraPose(this.pos, this.look, this.currentFov, this.currentRoll);
      if (this.dirLight) {
        this.dirLight.position.set(14, 24, 12);
        this.dirLight.target.position.set(0, 0, 0);
      }
      return this._snapshot(effectiveDt);
    }

    // Extract player kinematics for 'playing' / 'gameover'
    const playerX = targetState.x ?? targetState.playerX ?? 0;
    const playerY = Math.max(0, targetState.y ?? targetState.playerY ?? 0);
    const playerZ = targetState.z ?? targetState.playerZ ?? 0;
    const laneIdx = clamp(targetState.lane ?? 1, 0, this.lanes.length - 1);
    const laneTargetX = targetState.targetX ?? this.lanes[laneIdx] ?? playerX;
    const speed = targetState.speed ?? 15.5;
    const baseSpeed = targetState.baseSpeed ?? 15.5;
    const maxRunSpeed = targetState.maxRunSpeed ?? 26.5;
    const vehicleType =
      targetState.vehicleType && targetState.vehicleType !== "none"
        ? targetState.vehicleType
        : "none";
    const isSliding =
      vehicleType === "none" &&
      Boolean(
        targetState.isSliding ||
          (targetState.slideTimer ?? 0) > 0 ||
          (targetState.rollTimer ?? 0) > 0
      );

    // 2. COMPETITIVE CHASE SPRING & DUTCH ROLL CALCULATIONS
    if (!this._hasPrevPlayerX) {
      this._prevPlayerX = playerX;
      this._hasPrevPlayerX = true;
    }
    const rawLatVel =
      typeof targetState.lateralVelocity === "number"
        ? targetState.lateralVelocity
        : (playerX - this._prevPlayerX) / dt;
    this._prevPlayerX = playerX;
    this._smoothedLateralVel = expDamp(this._smoothedLateralVel, rawLatVel, 14.0, dt);

    // Desired chase camera anchor behind Xiaohei
    const baseZ =
      vehicleType === "car"
        ? this.cfg.carOffsetZ
        : vehicleType === "motorcycle"
        ? this.cfg.motoOffsetZ
        : this.cfg.chaseOffsetZ + clamp((speed - baseSpeed) * 0.025, 0, 0.32);

    const slideDipY = isSliding ? this.cfg.slideCamDipY : 0;
    const slideLookDip = isSliding ? this.cfg.slideLookDipY : 0;
    const slideDolly = isSliding ? this.cfg.slideDollyZ : 0;

    const desiredPosX = playerX * 0.58;
    const desiredPosY = this.cfg.chaseOffsetY + playerY * 0.36 + slideDipY;
    const desiredPosZ = playerZ + baseZ + slideDolly + this.punchZ;

    const desiredLookX = playerX * 0.26 + this._smoothedLateralVel * 0.035;
    const desiredLookY = this.cfg.chaseLookY + playerY * 0.22 + slideLookDip;
    const desiredLookZ = playerZ + this.cfg.chaseLookAheadZ;

    // Integrate second-order chase springs
    const sx = stepSpring(this.pos.x, this.posVel.x, desiredPosX, 170, 24, dt);
    const sy = stepSpring(this.pos.y, this.posVel.y, desiredPosY, 150, 23, dt);
    const sz = stepSpring(this.pos.z, this.posVel.z, desiredPosZ, 120, 21, dt);
    this.pos.set(sx.value, sy.value, sz.value);
    this.posVel.set(sx.velocity, sy.velocity, sz.velocity);

    const lx = stepSpring(this.look.x, this.lookVel.x, desiredLookX, 200, 26, dt);
    const ly = stepSpring(this.look.y, this.lookVel.y, desiredLookY, 175, 24, dt);
    const lz = stepSpring(this.look.z, this.lookVel.z, desiredLookZ, 140, 22, dt);
    this.look.set(lx.value, ly.value, lz.value);
    this.lookVel.set(lx.velocity, ly.velocity, lz.velocity);

    // Dynamic Speed & Nitro FOV (52° -> 68°)
    const targetFov =
      this._mode === "gameover"
        ? 50.0
        : computeChaseFov({
            speed,
            baseSpeed,
            maxRunSpeed,
            vehicleType,
            isSliding,
            punchFov: this.punchFov,
            cfg: this.cfg,
          });
    this.currentFov = expDamp(this.currentFov, targetFov, 7.2, dt);

    // Dutch Roll Tilt: leans gracefully into high-speed lane switches & vehicle carves!
    const steerIntent = clamp(laneTargetX - playerX, -2.4, 2.4) * 0.45;
    const bankSignal = this._smoothedLateralVel * 0.0052 + steerIntent * 0.022;
    const vehicleRollBoost = vehicleType !== "none" ? 1.32 : 1.0;
    const targetRoll =
      this._mode === "gameover"
        ? 0
        : clamp(
            -bankSignal * vehicleRollBoost,
            -this.cfg.maxDutchRollRad,
            this.cfg.maxDutchRollRad
          );
    const rollStep = stepSpring(this.currentRoll, this.rollVel, targetRoll, 165, 22, dt);
    this.currentRoll = rollStep.value;
    this.rollVel = rollStep.velocity;

    // Sample Trauma² damped impact shake
    const shake = sampleTraumaShake(this.trauma, this.clock, this.cfg);

    // 3. LAUNCH ORBIT WHIP-PAN ('title' -> 'playing' cylindrical flank sweep)
    const finalPos = new THREE.Vector3(
      this.pos.x + shake.x,
      this.pos.y + shake.y,
      this.pos.z
    );
    const finalLook = this.look.clone();
    let finalFov = this.currentFov;
    let finalRoll = this.currentRoll + shake.roll;

    if (this.isTransitioning) {
      this.transitionTimer += dt;
      const rawT = clamp(this.transitionTimer / Math.max(0.05, this.transitionDuration), 0, 1);
      const easePos = easeOutCubic(rawT);
      const easeLook = easeInOutQuint(rawT);

      // Cylindrical polar blend + lateral flank whip-arc around Xiaohei so camera never clips through player!
      const startDx = this._transStartPos.x - playerX;
      const startDz = this._transStartPos.z - playerZ;
      const endDx = finalPos.x - playerX;
      const endDz = finalPos.z - playerZ;

      const startR = Math.max(0.5, Math.hypot(startDx, startDz));
      const endR = Math.max(0.5, Math.hypot(endDx, endDz));
      const startTheta = Math.atan2(startDx, startDz);
      let endTheta = Math.atan2(endDx, endDz);

      let deltaTheta = endTheta - startTheta;
      while (deltaTheta > Math.PI) deltaTheta -= Math.PI * 2;
      while (deltaTheta < -Math.PI) deltaTheta += Math.PI * 2;

      const whipBell = Math.sin(Math.PI * easePos);
      // Add an expressive flank swing even when starting from front-facing (+Z) title stage
      const extraAzimuth =
        Math.abs(deltaTheta) < 0.85 ? this._transArcSign * 0.52 * whipBell : 0;
      const curTheta = startTheta + deltaTheta * easePos + extraAzimuth;
      const curR = Math.max(
        this.cfg.launchMinRadius * whipBell,
        startR + (endR - startR) * easePos
      );

      finalPos.set(
        playerX + Math.sin(curTheta) * curR + shake.x,
        this._transStartPos.y + (finalPos.y - this._transStartPos.y) * easePos + shake.y,
        playerZ + Math.cos(curTheta) * curR
      );
      finalLook.lerpVectors(this._transStartLook, this.look, easeLook);
      finalFov = this._transStartFov + (this.currentFov - this._transStartFov) * easePos;
      finalRoll =
        this._transStartRoll * (1 - easePos) +
        finalRoll * easePos -
        this._transArcSign * 0.045 * whipBell;

      if (rawT >= 1) {
        this.isTransitioning = false;
      }
    }

    this._applyCameraPose(finalPos, finalLook, finalFov, finalRoll);

    if (this.dirLight) {
      this.dirLight.position.set(playerX + 14, 24, playerZ + 12);
      this.dirLight.target.position.set(playerX, 0, playerZ - 10);
    }

    return this._snapshot(effectiveDt);
  }

  _applyCameraPose(position, lookTarget, fov, rollRad) {
    this.camera.position.copy(position);
    this.camera.lookAt(lookTarget);
    // Apply Dutch Roll Tilt around local optical Z axis AFTER lookAt so banking is preserved cleanly
    if (Math.abs(rollRad) > 0.00001) {
      this.camera.rotateZ(rollRad);
    }
    if (Math.abs(this.camera.fov - fov) > 0.005) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  _snapshot(effectiveDt) {
    return {
      mode: this._mode,
      effectiveDt,
      isHitStopped: this.hitStopTimer > 0,
      isTransitioning: this.isTransitioning,
      fov: this.camera.fov,
      roll: this.currentRoll,
      trauma: this.trauma,
      punchZ: this.punchZ,
      position: this.camera.position.clone(),
      lookAt: this.look.clone(),
    };
  }
}

export default CameraRig;
