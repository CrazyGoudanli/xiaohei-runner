/**
 * Pure, zero-DOM, deterministic 4-way hand flick & anti-rebound gesture math engine.
 *
 * Coordinate convention (with mirror = true for front-facing selfie webcam):
 *   +dx > 0 => "right"
 *   -dx < 0 => "left"
 *   -dy < 0 => "up"
 *   +dy > 0 => "down"
 */

export const SENSITIVITY_PRESETS = Object.freeze({
  high: "高敏",
  normal: "标准",
  low: "防误触",
});

export const SENSITIVITY_MULTIPLIERS = Object.freeze({
  high: 0.76,
  normal: 1.0,
  low: 1.3,
});

export const HAND_CONNECTIONS = Object.freeze([
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [0, 17],
]);

const BASE_MIN_DISP = 0.068;
const BASE_MIN_SPEED = 0.62;
const DOMINANT_AXIS_RATIO = 1.28;

const EMA_ALPHA = 0.64;
const MISSING_RESET_MS = 120;
const HISTORY_RETENTION_MS = 240;
const LOOKBACK_MIN_MS = 65;
const LOOKBACK_MAX_MS = 175;
const PREVIEW_MIN_MS = 25;

const COOLDOWN_MS = 175;
const REBOUND_LOCK_MS = 680;
const REBOUND_SETTLE_SPEED = 0.24;
const REBOUND_SETTLE_MS = 55;
const REBOUND_NEUTRAL_MARGIN = 0.085;
const REBOUND_COUNTER_DISP_MULT = 1.85;
const REBOUND_COUNTER_SPEED_MULT = 2.45;

const WARMUP_GLITCH_STEP = 0.16;

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function zeroAxisScores() {
  return { left: 0, right: 0, up: 0, down: 0 };
}

function oppositeDirection(dir) {
  switch (dir) {
    case "left":
      return "right";
    case "right":
      return "left";
    case "up":
      return "down";
    case "down":
      return "up";
    default:
      return null;
  }
}

/**
 * Extracts a pose-invariant weighted palm anchor, hand scale normalization factor,
 * and mirrored 21-point landmarks from MediaPipe normalized hand landmarks.
 *
 * Weighted blend: wrist 0 (0.34), index MCP 5 (0.22), middle MCP 9 (0.26), pinky MCP 17 (0.18).
 *
 * @param {Array<{x:number, y:number, z?:number}>} landmarks21
 * @param {{ mirror?: boolean }} [options]
 * @returns {{ x:number, y:number, handScale:number, scaleFactor:number, mirroredLandmarks:Array<{x:number,y:number,z:number}> } | null}
 */
export function extractPalmAnchor(landmarks21, { mirror = true } = {}) {
  if (!Array.isArray(landmarks21) || landmarks21.length < 21) {
    return null;
  }

  const mirroredLandmarks = new Array(21);
  for (let i = 0; i < 21; i++) {
    const raw = landmarks21[i];
    if (!raw || !Number.isFinite(raw.x) || !Number.isFinite(raw.y)) {
      return null;
    }
    mirroredLandmarks[i] = {
      x: mirror ? 1 - raw.x : raw.x,
      y: raw.y,
      z: Number.isFinite(raw.z) ? raw.z : 0,
    };
  }

  const m0 = mirroredLandmarks[0];
  const m5 = mirroredLandmarks[5];
  const m9 = mirroredLandmarks[9];
  const m17 = mirroredLandmarks[17];

  const x = 0.34 * m0.x + 0.22 * m5.x + 0.26 * m9.x + 0.18 * m17.x;
  const y = 0.34 * m0.y + 0.22 * m5.y + 0.26 * m9.y + 0.18 * m17.y;

  const rawHandScale = Math.hypot(m9.x - m0.x, m9.y - m0.y);
  const handScale = clamp(rawHandScale, 0.055, 0.3);
  const scaleFactor = clamp(0.13 / handScale, 0.65, 1.55);

  return {
    x,
    y,
    handScale,
    scaleFactor,
    mirroredLandmarks,
  };
}

/**
 * Stateful 4-way hand flick recognizer with EMA warm-up, multi-window velocity
 * coherence validation, scale normalization, and opposite-axis anti-rebound lock.
 */
export class HandFlickRecognizer {
  constructor({ sensitivity = "normal", mirror = true } = {}) {
    this.mirror = Boolean(mirror);
    this._sensitivity = "normal";
    this.setSensitivity(sensitivity);
    this.reset();
  }

  setSensitivity(level) {
    if (Object.prototype.hasOwnProperty.call(SENSITIVITY_PRESETS, level)) {
      this._sensitivity = level;
    } else if (!this._sensitivity) {
      this._sensitivity = "normal";
    }
    return this._sensitivity;
  }

  getSensitivity() {
    return this._sensitivity;
  }

  reset() {
    this._clearTracking();
    this._lastSeenAt = null;
    this._lastTriggered = null;
    this._triggerOrigin = null;
    this._cooldownUntil = -Infinity;
    this._reboundDir = null;
    this._reboundUntil = -Infinity;
  }

  _clearTracking() {
    this._samples = [];
    this._emaX = null;
    this._emaY = null;
    this._emaScaleFactor = null;
    this._warmupCount = 0;
    this._restSince = null;
  }

  _getThresholds() {
    const mult = SENSITIVITY_MULTIPLIERS[this._sensitivity] ?? 1.0;
    return {
      minDisp: BASE_MIN_DISP * mult,
      minSpeed: BASE_MIN_SPEED * mult,
    };
  }

  /**
   * Processes a single frame of 21 hand landmarks at timestamp `nowMs`.
   *
   * @param {Array<{x:number,y:number,z?:number}>|null|undefined} landmarks21
   * @param {number} nowMs
   */
  update(landmarks21, nowMs) {
    const t = Number.isFinite(nowMs) ? nowMs : 0;
    const extracted = extractPalmAnchor(landmarks21, { mirror: this.mirror });

    if (!extracted) {
      if (this._lastSeenAt !== null && (t - this._lastSeenAt > MISSING_RESET_MS || t < this._lastSeenAt)) {
        this._clearTracking();
        this._lastSeenAt = null;
      }
      return {
        handDetected: false,
        anchor: null,
        triggered: null,
        axisScores: zeroAxisScores(),
        cooldownActive: false,
        reboundLockedDir: null,
      };
    }

    // Clear tracking history if hand re-entered after > 120ms dropout or clock rewound
    if (this._lastSeenAt !== null && (t - this._lastSeenAt > MISSING_RESET_MS || t < this._lastSeenAt)) {
      this._clearTracking();
      if (t < this._lastSeenAt) {
        this._cooldownUntil = -Infinity;
        this._reboundUntil = -Infinity;
        this._reboundDir = null;
      }
    }
    this._lastSeenAt = t;

    const { mirroredLandmarks, handScale } = extracted;

    // 2-sample EMA warm-up to prevent initial hand entry velocity spikes
    if (this._warmupCount === 0) {
      this._emaX = extracted.x;
      this._emaY = extracted.y;
      this._emaScaleFactor = extracted.scaleFactor;
      this._warmupCount = 1;

      const sample = {
        x: this._emaX,
        y: this._emaY,
        t,
        vx: 0,
        vy: 0,
        speed: 0,
        handScale,
        scaleFactor: this._emaScaleFactor,
      };
      this._samples = [sample];

      return {
        handDetected: true,
        anchor: {
          x: this._emaX,
          y: this._emaY,
          vx: 0,
          vy: 0,
          speed: 0,
          handScale,
        },
        mirroredLandmarks,
        triggered: null,
        axisScores: zeroAxisScores(),
        cooldownActive: t < this._cooldownUntil,
        reboundLockedDir: t < this._reboundUntil ? this._reboundDir : null,
      };
    }

    if (this._warmupCount === 1) {
      const rawStep = Math.hypot(extracted.x - this._emaX, extracted.y - this._emaY);
      if (rawStep > WARMUP_GLITCH_STEP) {
        // Acquisition jump on 2nd frame: re-seed cleanly without spike
        this._emaX = extracted.x;
        this._emaY = extracted.y;
        this._emaScaleFactor = extracted.scaleFactor;
        this._samples = [];
      } else {
        this._emaX = EMA_ALPHA * extracted.x + (1 - EMA_ALPHA) * this._emaX;
        this._emaY = EMA_ALPHA * extracted.y + (1 - EMA_ALPHA) * this._emaY;
        this._emaScaleFactor =
          EMA_ALPHA * extracted.scaleFactor + (1 - EMA_ALPHA) * this._emaScaleFactor;
      }
      this._warmupCount = 2;

      const sample = {
        x: this._emaX,
        y: this._emaY,
        t,
        vx: 0,
        vy: 0,
        speed: 0,
        handScale,
        scaleFactor: this._emaScaleFactor,
      };
      this._samples.push(sample);
      this._pruneSamples(t);

      return {
        handDetected: true,
        anchor: {
          x: this._emaX,
          y: this._emaY,
          vx: 0,
          vy: 0,
          speed: 0,
          handScale,
        },
        mirroredLandmarks,
        triggered: null,
        axisScores: zeroAxisScores(),
        cooldownActive: t < this._cooldownUntil,
        reboundLockedDir: t < this._reboundUntil ? this._reboundDir : null,
      };
    }

    // Post-warmup normal EMA tracking
    const prevSample = this._samples[this._samples.length - 1];
    const nextX = EMA_ALPHA * extracted.x + (1 - EMA_ALPHA) * this._emaX;
    const nextY = EMA_ALPHA * extracted.y + (1 - EMA_ALPHA) * this._emaY;
    const nextScaleFactor =
      EMA_ALPHA * extracted.scaleFactor + (1 - EMA_ALPHA) * this._emaScaleFactor;

    let instVx = 0;
    let instVy = 0;
    let instSpeed = 0;

    if (prevSample) {
      const dtSec = (t - prevSample.t) / 1000;
      if (dtSec > 0.0001) {
        instVx = (nextX - prevSample.x) / dtSec;
        instVy = (nextY - prevSample.y) / dtSec;
        instSpeed = Math.hypot(instVx, instVy);
      } else {
        instVx = prevSample.vx;
        instVy = prevSample.vy;
        instSpeed = prevSample.speed;
      }
    }

    this._emaX = nextX;
    this._emaY = nextY;
    this._emaScaleFactor = nextScaleFactor;

    const currSample = {
      x: nextX,
      y: nextY,
      t,
      vx: instVx,
      vy: instVy,
      speed: instSpeed,
      handScale,
      scaleFactor: nextScaleFactor,
    };

    if (prevSample && Math.abs(t - prevSample.t) <= 0.0001) {
      this._samples[this._samples.length - 1] = currSample;
    } else {
      this._samples.push(currSample);
    }
    this._pruneSamples(t);

    // Update anti-rebound early settle release (after global cooldown finishes AND hand has returned near pre-flick origin, so pausing at outer swing apex never drops the shield!)
    if (t >= this._reboundUntil) {
      this._reboundDir = null;
      this._triggerOrigin = null;
      this._restSince = null;
    } else if (t < this._cooldownUntil) {
      this._restSince = null;
    } else if (instSpeed < REBOUND_SETTLE_SPEED && this._isNearPreFlickOrigin(nextX, nextY)) {
      if (this._restSince === null) {
        this._restSince = t;
      } else if (t - this._restSince >= REBOUND_SETTLE_MS) {
        this._reboundUntil = -Infinity;
        this._reboundDir = null;
        this._triggerOrigin = null;
        this._restSince = null;
      }
    } else {
      this._restSince = null;
    }

    const { minDisp, minSpeed } = this._getThresholds();
    const sqrtScale = Math.sqrt(nextScaleFactor);
    const axisScores = zeroAxisScores();
    const inCooldown = t < this._cooldownUntil;
    const reboundActive = t < this._reboundUntil && this._reboundDir !== null;

    let bestCandidate = null;

    for (let i = 0; i < this._samples.length - 1; i++) {
      const past = this._samples[i];
      const winMs = t - past.t;
      if (winMs < PREVIEW_MIN_MS || winMs > LOOKBACK_MAX_MS) {
        continue;
      }

      const winSec = winMs / 1000;
      const dx = nextX - past.x;
      const dy = nextY - past.y;
      const effDx = dx * sqrtScale;
      const effDy = dy * sqrtScale;

      const absX = Math.abs(effDx);
      const absY = Math.abs(effDy);

      // Update live directional chevron meters for coherent motion
      if (absX > 0.001 && effDx * instVx > 0) {
        const dirX = effDx > 0 ? "right" : "left";
        const speedX = absX / winSec;
        const domPenalty = absX >= DOMINANT_AXIS_RATIO * absY ? 1.0 : 0.62;
        const winCap = winMs >= LOOKBACK_MIN_MS ? 1.0 : 0.85;
        const rawScore = Math.min(absX / minDisp, speedX / minSpeed) * domPenalty;
        axisScores[dirX] = Math.max(axisScores[dirX], clamp(rawScore, 0, winCap));
      }

      if (absY > 0.001 && effDy * instVy > 0) {
        const dirY = effDy > 0 ? "down" : "up";
        const speedY = absY / winSec;
        const domPenalty = absY >= DOMINANT_AXIS_RATIO * absX ? 1.0 : 0.62;
        const winCap = winMs >= LOOKBACK_MIN_MS ? 1.0 : 0.85;
        const rawScore = Math.min(absY / minDisp, speedY / minSpeed) * domPenalty;
        axisScores[dirY] = Math.max(axisScores[dirY], clamp(rawScore, 0, winCap));
      }

      // Trigger evaluation strictly uses lookback windows in [65ms, 175ms]
      if (winMs < LOOKBACK_MIN_MS) {
        continue;
      }

      let dir = null;
      let major = 0;
      let minor = 0;
      let coherent = false;

      if (absX >= absY) {
        major = effDx;
        minor = effDy;
        coherent = effDx * instVx > 0 && Math.abs(instVx) > 0.02;
        dir = effDx > 0 ? "right" : "left";
      } else {
        major = effDy;
        minor = effDx;
        coherent = effDy * instVy > 0 && Math.abs(instVy) > 0.02;
        dir = effDy > 0 ? "down" : "up";
      }

      if (!coherent) {
        continue;
      }

      const effDisp = Math.abs(major);
      const absMinor = Math.abs(minor);
      if (effDisp < DOMINANT_AXIS_RATIO * absMinor) {
        continue;
      }

      const effSpeed = effDisp / winSec;
      const isReboundDir = reboundActive && dir === this._reboundDir;
      const reqDisp = isReboundDir ? minDisp * REBOUND_COUNTER_DISP_MULT : minDisp;
      const reqSpeed = isReboundDir ? minSpeed * REBOUND_COUNTER_SPEED_MULT : minSpeed;
      const readiness = Math.min(effDisp / reqDisp, effSpeed / reqSpeed);

      if (
        !bestCandidate ||
        readiness > bestCandidate.readiness ||
        (readiness === bestCandidate.readiness && effDisp > bestCandidate.effDisp)
      ) {
        bestCandidate = {
          dir,
          effDisp,
          effSpeed,
          readiness,
          originX: past.x,
          originY: past.y,
        };
      }
    }

    let triggered = null;
    if (!inCooldown && bestCandidate && bestCandidate.readiness >= 1.0) {
      triggered = bestCandidate.dir;
      this._lastTriggered = triggered;
      this._triggerOrigin = {
        x: bestCandidate.originX,
        y: bestCandidate.originY,
        dir: triggered,
      };
      this._cooldownUntil = t + COOLDOWN_MS;
      this._reboundDir = oppositeDirection(triggered);
      this._reboundUntil = t + REBOUND_LOCK_MS;
      this._restSince = null;
      // Reset history buffer, keeping only current sample as fresh post-trigger baseline
      this._samples = [currSample];
      axisScores[triggered] = 1;
    }

    return {
      handDetected: true,
      anchor: {
        x: nextX,
        y: nextY,
        vx: instVx,
        vy: instVy,
        speed: instSpeed,
        handScale,
      },
      mirroredLandmarks,
      triggered,
      axisScores,
      cooldownActive: t < this._cooldownUntil,
      reboundLockedDir: t < this._reboundUntil ? this._reboundDir : null,
    };
  }

  _isNearPreFlickOrigin(x, y) {
    if (!this._triggerOrigin) return true;
    const { x: ox, y: oy, dir } = this._triggerOrigin;
    if (dir === "right") return x - ox <= REBOUND_NEUTRAL_MARGIN;
    if (dir === "left") return ox - x <= REBOUND_NEUTRAL_MARGIN;
    if (dir === "down") return y - oy <= REBOUND_NEUTRAL_MARGIN;
    if (dir === "up") return oy - y <= REBOUND_NEUTRAL_MARGIN;
    return true;
  }

  _pruneSamples(nowMs) {
    let dropCount = 0;
    while (
      dropCount < this._samples.length - 1 &&
      nowMs - this._samples[dropCount].t > HISTORY_RETENTION_MS
    ) {
      dropCount++;
    }
    if (dropCount > 0) {
      this._samples.splice(0, dropCount);
    }
  }
}
