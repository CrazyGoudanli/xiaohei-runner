/**
 * 《小黑环游记：公路狂飙》— Webcam Motion Mode & GTA Vice Neon Gesture Controller
 *
 * Responsibilities:
 * - Lazy-loads MediaPipe HandLandmarker WASM + task bundle only when Motion Mode is enabled,
 *   with automatic GPU -> CPU delegate fallback for headless/software WebGL environments.
 * - Manages front-facing webcam lifecycle cleanly (guaranteed track teardown so macOS camera
 *   green LED extinguishes immediately on disable/error).
 * - Runs real-time 21-point hand detection + `HandFlickRecognizer` 4-way flick inference.
 * - Renders a crisp 320x240 GTA Vice Neon Cyber-Skeleton HUD overlay (reticle, comet trail,
 *   glowing cyan bones, magenta fingertips, white-hot gold palm ring, and trigger burst shockwave).
 * - Supports full headless/synthetic mode (`enableSyntheticMode`, `feedSyntheticLandmarks`, `getState`).
 */

import {
  HAND_CONNECTIONS,
  HandFlickRecognizer,
  SENSITIVITY_PRESETS,
} from "./gesture_math.js";

const SENSITIVITY_STORAGE_KEY = "xiaohei_motion_sensitivity_v1";
const SENSITIVITY_CYCLE = ["normal", "high", "low"];
const FINGERTIP_INDICES = new Set([4, 8, 12, 16, 20]);

const DEFAULT_CANVAS_W = 320;
const DEFAULT_CANVAS_H = 240;

const HAND_LOCK_SFX_COOLDOWN_MS = 2500;
const MIN_INFERENCE_INTERVAL_MS = 20;
const TRAIL_MAX_POINTS = 12;
const TRAIL_MAX_AGE_MS = 380;
const BURST_DURATION_MS = 340;
const FLICK_GLOW_DURATION_MS = 260;

function nowTimestamp() {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function readStoredSensitivity() {
  try {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem(SENSITIVITY_STORAGE_KEY);
      if (saved && Object.prototype.hasOwnProperty.call(SENSITIVITY_PRESETS, saved)) {
        return saved;
      }
    }
  } catch {
    // Ignore storage restriction errors in sandboxed/private contexts
  }
  return "normal";
}

function writeStoredSensitivity(level) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(SENSITIVITY_STORAGE_KEY, level);
    }
  } catch {
    // Ignore storage restriction errors
  }
}

function formatCameraError(err) {
  const name = err?.name || "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "摄像头权限未开启，请在浏览器地址栏允许访问摄像头";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "未检测到可用摄像头设备";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "摄像头正被其他应用占用，请关闭后重试";
  }
  return err?.message ? String(err.message) : "体感引擎启动失败";
}

export class GestureController {
  constructor({
    hud = null,
    gestureSfx = null,
    onAction = null,
    onStatusChange = null,
    mediapipeBasePath = "./vendor/mediapipe",
  } = {}) {
    this.hud = hud;
    this.gestureSfx = gestureSfx;
    this.onAction = onAction;
    this.onStatusChange = onStatusChange;
    this.mediapipeBasePath = mediapipeBasePath;

    const initialSensitivity = readStoredSensitivity();
    this.recognizer = new HandFlickRecognizer({
      sensitivity: initialSensitivity,
      mirror: true,
    });

    this._enabled = false;
    this._syntheticMode = false;
    this._status = "off";
    this._handLocked = false;
    this._error = null;

    this._handLandmarker = null;
    this._delegate = null;
    this._modelLoadPromise = null;
    this._lastDetectTimestampMs = -1;

    this._stream = null;
    this._fallbackVideo = null;
    this._rafId = null;
    this._lastVideoTime = -1;
    this._lastInferenceAt = -Infinity;
    this._sessionToken = 0;

    this._lastGesture = null;
    this._lastGestureAt = null;
    this._triggerCount = 0;
    this._lastLockSfxAt = -Infinity;

    this._trail = [];
    this._burst = null;
    this._flickGlowUntil = -Infinity;
    this._cachedCanvas = null;
    this._canvasCssMirrored = false;

    this._autoBindHudFallbacks();
    this.hud?.setSensitivity?.(initialSensitivity);
  }

  _autoBindHudFallbacks() {
    if (!this.hud || typeof this.hud.bind !== "function") return;
    const existing = this.hud._callbacks || {};
    const fallbacks = {};
    if (!existing.onToggle) {
      fallbacks.onToggle = (next) => {
        if (next) {
          void this.enable();
        } else {
          this.disable();
        }
      };
    }
    if (!existing.onCycleSensitivity) {
      fallbacks.onCycleSensitivity = () => this.cycleSensitivity();
    }
    if (!existing.onRetry) {
      fallbacks.onRetry = () => {
        void this.enable();
      };
    }
    if (Object.keys(fallbacks).length > 0) {
      this.hud.bind(fallbacks);
    }
  }

  /**
   * Enables Motion Mode. Lazy-loads MediaPipe WASM + HandLandmarker and starts webcam
   * unless `syntheticOnly === true`.
   *
   * @param {{ syntheticOnly?: boolean }} [options]
   * @returns {Promise<boolean>}
   */
  async enable({ syntheticOnly = false } = {}) {
    if (syntheticOnly) {
      return this.enableSyntheticMode({ loadModel: false });
    }

    if (this._enabled && !this._syntheticMode && this._status !== "error") {
      return true;
    }

    // Tear down any previous synthetic or half-open stream state cleanly first
    this._stopLoop();
    this._stopStream();

    const token = ++this._sessionToken;
    this._enabled = false;
    this._syntheticMode = false;
    this._handLocked = false;
    this._error = null;
    this.recognizer.reset();
    this._resetOverlayEffects();

    this.hud?.setEnabled?.(true);
    this.hud?.setSensitivity?.(this.recognizer.getSensitivity());
    this.hud?.setAxisMeter?.({ left: 0, right: 0, up: 0, down: 0 });
    this._setStatus("loading");
    this.gestureSfx?.playCamBoot?.();

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      const msg = "当前环境不支持摄像头访问 (需 HTTPS 或 localhost)";
      this._handleEnableFailure(msg);
      return false;
    }

    // Trigger getUserMedia immediately to preserve browser user-activation gesture,
    // in parallel with MediaPipe WASM + task model initialization.
    const streamPromise = navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: "user",
        width: { ideal: 480 },
        height: { ideal: 360 },
        frameRate: { ideal: 30, max: 60 },
      },
      audio: false,
    });
    const modelPromise = this._ensureLandmarker();

    let stream = null;
    try {
      [stream] = await Promise.all([streamPromise, modelPromise]);
    } catch (err) {
      // Ensure any stream that resolved before the other promise failed is stopped immediately!
      streamPromise
        .then((s) => this._stopMediaStreamTracks(s))
        .catch(() => {});
      if (token !== this._sessionToken) {
        return false;
      }
      this._handleEnableFailure(formatCameraError(err));
      return false;
    }

    if (token !== this._sessionToken) {
      this._stopMediaStreamTracks(stream);
      return false;
    }

    try {
      this._stream = stream;
      const video = this._getVideoElement();
      await this._attachStreamToVideo(video, stream, token);
      if (token !== this._sessionToken) {
        this._stopStream();
        return false;
      }

      this._enabled = true;
      this._syntheticMode = false;
      this._handLocked = false;
      this._lastVideoTime = -1;
      this._lastInferenceAt = -Infinity;
      this._setStatus("searching");
      this._renderOverlay(null, nowTimestamp());
      this._startLoop(token);
      return true;
    } catch (err) {
      this._stopStream();
      if (token !== this._sessionToken) {
        return false;
      }
      this._handleEnableFailure(formatCameraError(err));
      return false;
    }
  }

  /**
   * Cleanly disables Motion Mode, cancels RAF loop, and stops all MediaStreamTracks
   * so the hardware camera LED turns off immediately.
   */
  disable() {
    const wasActive = this._enabled || this._status === "loading";
    this._sessionToken++;
    this._stopLoop();
    this._stopStream();
    this.recognizer.reset();
    this._resetOverlayEffects();
    this._clearCanvas();

    this._enabled = false;
    this._syntheticMode = false;
    this._handLocked = false;
    this._error = null;
    this._status = "off";

    if (wasActive) {
      this.gestureSfx?.playCamOff?.();
    }

    this.hud?.setAxisMeter?.({ left: 0, right: 0, up: 0, down: 0 });
    this.hud?.setStatus?.("off");
    this.hud?.setEnabled?.(false);
    this._emitStatusChange();
  }

  /**
   * Convenience toggle for UI button bindings.
   */
  async toggle(options = {}) {
    if (this._enabled) {
      this.disable();
      return false;
    }
    return this.enable(options);
  }

  /**
   * Cycles sensitivity: "normal" -> "high" -> "low" -> "normal", persists to localStorage,
   * and updates recognizer & HUD.
   *
   * @returns {"normal" | "high" | "low"}
   */
  cycleSensitivity() {
    const current = this.recognizer.getSensitivity();
    const idx = SENSITIVITY_CYCLE.indexOf(current);
    const next = SENSITIVITY_CYCLE[(idx + 1) % SENSITIVITY_CYCLE.length];
    return this.setSensitivity(next);
  }

  setSensitivity(level) {
    const applied = this.recognizer.setSensitivity(level);
    writeStoredSensitivity(applied);
    this.hud?.setSensitivity?.(applied);
    this._emitStatusChange();
    return applied;
  }

  getSensitivity() {
    return this.recognizer.getSensitivity();
  }

  /**
   * Enables headless/synthetic mode without requiring webcam hardware.
   * Optionally loads HandLandmarker WASM + model asset when `loadModel: true`.
   *
   * @param {{ loadModel?: boolean }} [options]
   * @returns {Promise<boolean>}
   */
  async enableSyntheticMode({ loadModel = false } = {}) {
    const token = ++this._sessionToken;
    this._stopLoop();
    this._stopStream();
    this.recognizer.reset();
    this._resetOverlayEffects();

    this._error = null;
    this._handLocked = false;
    this._syntheticMode = true;

    this.hud?.setEnabled?.(true);
    this.hud?.setSensitivity?.(this.recognizer.getSensitivity());
    this.hud?.setAxisMeter?.({ left: 0, right: 0, up: 0, down: 0 });

    if (loadModel) {
      this._setStatus("loading");
      try {
        await this._ensureLandmarker();
      } catch (err) {
        if (token !== this._sessionToken) {
          return false;
        }
        this._syntheticMode = false;
        this._handleEnableFailure(formatCameraError(err));
        return false;
      }
      if (token !== this._sessionToken) {
        return false;
      }
    }

    this._enabled = true;
    this._syntheticMode = true;
    this._setStatus("searching");
    this.gestureSfx?.playCamBoot?.();
    this._renderOverlay(null, nowTimestamp());
    return true;
  }

  /**
   * Feeds a frame of 21 normalized landmarks directly through the recognizer,
   * PIP neon canvas renderer, HUD directional meters, SFX, and `onAction` callback.
   *
   * @param {Array<{x:number,y:number,z?:number}>|null} landmarks21
   * @param {number} [nowMs]
   */
  feedSyntheticLandmarks(landmarks21, nowMs = nowTimestamp()) {
    if (!this._enabled) {
      this._enabled = true;
      this._syntheticMode = true;
      this._error = null;
      this.hud?.setEnabled?.(true);
      this.hud?.setSensitivity?.(this.recognizer.getSensitivity());
    }
    return this._processFrame(landmarks21, nowMs);
  }

  /**
   * Returns a snapshot of current controller state for HUD/diagnostics/testing.
   */
  getState() {
    return {
      enabled: this._enabled,
      syntheticMode: this._syntheticMode,
      status: this._status,
      handLocked: this._handLocked,
      sensitivity: this.recognizer.getSensitivity(),
      modelReady: Boolean(this._handLandmarker),
      lastGesture: this._lastGesture,
      lastGestureAt: this._lastGestureAt,
      triggerCount: this._triggerCount,
      error: this._error,
    };
  }

  destroy() {
    this.disable();
    try {
      this._handLandmarker?.close?.();
    } catch {
      // Ignore landmarker teardown errors
    }
    this._handLandmarker = null;
    this._modelLoadPromise = null;
  }

  // ---------------------------------------------------------------------------
  // Internal MediaPipe & Webcam Helpers
  // ---------------------------------------------------------------------------

  _resolveMediaPipeUrls() {
    const rawBase = String(this.mediapipeBasePath || "./vendor/mediapipe").replace(/\/+$/, "");
    let baseHref = null;

    if (typeof document !== "undefined" && document.baseURI) {
      baseHref = new URL(`${rawBase}/`, document.baseURI).href;
    } else if (typeof window !== "undefined" && window.location?.href) {
      baseHref = new URL(`${rawBase}/`, window.location.href).href;
    } else {
      // Fallback relative to `public/src/gesture_controller.js` -> `public/vendor/mediapipe/`
      const rel = rawBase.startsWith("./") ? `../${rawBase.slice(2)}/` : `${rawBase}/`;
      baseHref = new URL(rel, import.meta.url).href;
    }

    return {
      bundleUrl: new URL("vision_bundle.js", baseHref).href,
      wasmDirUrl: new URL("wasm", baseHref).href,
      modelAssetPath: new URL("hand_landmarker.task", baseHref).href,
    };
  }

  async _ensureLandmarker() {
    if (this._handLandmarker) {
      return this._handLandmarker;
    }
    if (this._modelLoadPromise) {
      return this._modelLoadPromise;
    }

    this._modelLoadPromise = (async () => {
      const { bundleUrl, wasmDirUrl, modelAssetPath } = this._resolveMediaPipeUrls();
      const mpModule = await import(bundleUrl);
      const FilesetResolver = mpModule.FilesetResolver || mpModule.default?.FilesetResolver;
      const HandLandmarker = mpModule.HandLandmarker || mpModule.default?.HandLandmarker;

      if (!FilesetResolver || !HandLandmarker) {
        throw new Error("MediaPipe vision_bundle 缺少 FilesetResolver 或 HandLandmarker");
      }

      const vision = await FilesetResolver.forVisionTasks(wasmDirUrl);
      const makeOptions = (delegate) => ({
        baseOptions: {
          modelAssetPath,
          delegate,
        },
        runningMode: "VIDEO",
        numHands: 1,
        minHandDetectionConfidence: 0.52,
        minHandPresenceConfidence: 0.52,
        minTrackingConfidence: 0.52,
      });

      let landmarker = null;
      try {
        landmarker = await HandLandmarker.createFromOptions(vision, makeOptions("GPU"));
        this._delegate = "GPU";
      } catch (gpuErr) {
        console.warn(
          "[GestureController] GPU delegate failed, falling back to CPU delegate:",
          gpuErr
        );
        landmarker = await HandLandmarker.createFromOptions(vision, makeOptions("CPU"));
        this._delegate = "CPU";
      }

      this._handLandmarker = landmarker;
      this._lastDetectTimestampMs = -1;
      return landmarker;
    })();

    try {
      return await this._modelLoadPromise;
    } catch (err) {
      this._modelLoadPromise = null;
      throw err;
    }
  }

  _getVideoElement() {
    const hudVideo = this.hud?.getVideoElement?.();
    if (hudVideo) {
      return hudVideo;
    }
    if (!this._fallbackVideo && typeof document !== "undefined") {
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.setAttribute("playsinline", "");
      v.width = 480;
      v.height = 360;
      this._fallbackVideo = v;
    }
    return this._fallbackVideo;
  }

  async _attachStreamToVideo(video, stream, token) {
    if (!video) {
      throw new Error("缺少摄像头预览 Video 元素");
    }

    video.muted = true;
    video.playsInline = true;
    video.setAttribute?.("playsinline", "");
    video.srcObject = stream;

    if (!(video.readyState >= 2)) {
      await new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            cleanup();
            resolve();
          }
        }, 3000);

        const onLoaded = () => {
          if (!settled) {
            settled = true;
            cleanup();
            resolve();
          }
        };
        const onError = (e) => {
          if (!settled) {
            settled = true;
            cleanup();
            reject(e?.error || new Error("视频流加载失败"));
          }
        };
        const cleanup = () => {
          clearTimeout(timer);
          video.removeEventListener?.("loadeddata", onLoaded);
          video.removeEventListener?.("error", onError);
        };

        video.addEventListener?.("loadeddata", onLoaded, { once: true });
        video.addEventListener?.("error", onError, { once: true });
      });
    }

    if (token !== this._sessionToken) {
      return;
    }

    if (typeof video.play === "function") {
      await video.play();
    }
  }

  _stopMediaStreamTracks(stream) {
    if (!stream) return;
    try {
      const tracks = stream.getTracks?.() || [];
      for (const track of tracks) {
        try {
          track.stop();
        } catch {
          // Ignore individual track stop error
        }
      }
    } catch {
      // Ignore stream teardown error
    }
  }

  _stopStream() {
    if (this._stream) {
      this._stopMediaStreamTracks(this._stream);
      this._stream = null;
    }

    const hudVideo = this.hud?.getVideoElement?.();
    for (const video of [hudVideo, this._fallbackVideo]) {
      if (video) {
        try {
          video.pause?.();
        } catch {
          // Ignore pause error
        }
        try {
          if (video.srcObject) {
            this._stopMediaStreamTracks(video.srcObject);
            video.srcObject = null;
          }
        } catch {
          // Ignore srcObject reset error
        }
      }
    }
  }

  _startLoop(token) {
    this._stopLoop();
    if (typeof requestAnimationFrame !== "function") {
      return;
    }

    const tick = (rafNow) => {
      if (!this._enabled || this._syntheticMode || token !== this._sessionToken) {
        return;
      }

      const nowMs = Number.isFinite(rafNow) ? rafNow : nowTimestamp();
      const video = this._getVideoElement();

      if (
        video &&
        this._handLandmarker &&
        video.readyState >= 2 &&
        video.currentTime !== this._lastVideoTime &&
        nowMs - this._lastInferenceAt >= MIN_INFERENCE_INTERVAL_MS
      ) {
        this._lastVideoTime = video.currentTime;
        this._lastInferenceAt = nowMs;

        // MediaPipe VIDEO mode requires strictly monotonically increasing integer timestamps
        let detectTs = Math.floor(nowMs);
        if (detectTs <= this._lastDetectTimestampMs) {
          detectTs = this._lastDetectTimestampMs + 1;
        }
        this._lastDetectTimestampMs = detectTs;

        try {
          const detection = this._handLandmarker.detectForVideo(video, detectTs);
          const landmarks21 = detection?.landmarks?.[0] || null;
          this._processFrame(landmarks21, nowMs);
        } catch (err) {
          console.warn("[GestureController] Frame detection warning:", err);
        }
      }

      if (this._enabled && !this._syntheticMode && token === this._sessionToken) {
        this._rafId = requestAnimationFrame(tick);
      }
    };

    this._rafId = requestAnimationFrame(tick);
  }

  _stopLoop() {
    if (this._rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this._rafId);
    }
    this._rafId = null;
  }

  _handleEnableFailure(message) {
    this._enabled = false;
    this._syntheticMode = false;
    this._handLocked = false;
    this._error = message;
    this._status = "error";
    this.hud?.setStatus?.("error", message);
    this._emitStatusChange();
  }

  _setStatus(nextStatus, detail) {
    const changed = this._status !== nextStatus;
    this._status = nextStatus;
    this.hud?.setStatus?.(nextStatus, detail);
    if (changed) {
      this._emitStatusChange();
    }
  }

  _emitStatusChange() {
    try {
      this.onStatusChange?.(this.getState());
    } catch (err) {
      console.warn("[GestureController] onStatusChange listener error:", err);
    }
  }

  // ---------------------------------------------------------------------------
  // Frame Recognition, Audio/HUD Dispatch & Neon Skeleton Canvas Renderer
  // ---------------------------------------------------------------------------

  _processFrame(landmarks21, nowMs) {
    const res = this.recognizer.update(landmarks21, nowMs);
    const wasLocked = this._handLocked;
    const nextLocked = Boolean(res.handDetected);
    const nextStatus = nextLocked ? "locked" : "searching";
    const statusOrLockChanged = wasLocked !== nextLocked || this._status !== nextStatus;

    this._handLocked = nextLocked;
    this._status = nextStatus;

    if (statusOrLockChanged) {
      this.hud?.setStatus?.(nextStatus);
    }

    if (!wasLocked && nextLocked) {
      if (nowMs - this._lastLockSfxAt >= HAND_LOCK_SFX_COOLDOWN_MS) {
        this._lastLockSfxAt = nowMs;
        this.gestureSfx?.playHandLocked?.();
      }
    }

    this.hud?.setAxisMeter?.(res.axisScores);

    if (res.handDetected && res.anchor) {
      this._trail.push({
        x: res.anchor.x,
        y: res.anchor.y,
        t: nowMs,
      });
      while (this._trail.length > TRAIL_MAX_POINTS) {
        this._trail.shift();
      }
      while (this._trail.length > 0 && nowMs - this._trail[0].t > TRAIL_MAX_AGE_MS) {
        this._trail.shift();
      }
    } else if (!res.handDetected) {
      while (this._trail.length > 0 && nowMs - this._trail[0].t > 140) {
        this._trail.shift();
      }
    }

    if (res.triggered) {
      this._lastGesture = res.triggered;
      this._lastGestureAt = nowMs;
      this._triggerCount += 1;
      this._flickGlowUntil = nowMs + FLICK_GLOW_DURATION_MS;

      if (res.anchor) {
        this._burst = {
          x: res.anchor.x,
          y: res.anchor.y,
          dir: res.triggered,
          startedAt: nowMs,
        };
      }

      this.hud?.flashDirection?.(res.triggered);
      this.gestureSfx?.playGestureTrigger?.(res.triggered);

      try {
        this.onAction?.(res.triggered, res);
      } catch (err) {
        console.warn("[GestureController] onAction callback error:", err);
      }
    }

    this._renderOverlay(res, nowMs);

    if (statusOrLockChanged || res.triggered) {
      this._emitStatusChange();
    }

    return res;
  }

  _resetOverlayEffects() {
    this._trail = [];
    this._burst = null;
    this._flickGlowUntil = -Infinity;
  }

  _getCanvasContext() {
    const canvas = this.hud?.getCanvasElement?.();
    if (!canvas || typeof canvas.getContext !== "function") {
      return null;
    }

    if (!canvas.width || canvas.width <= 0) {
      canvas.width = DEFAULT_CANVAS_W;
    }
    if (!canvas.height || canvas.height <= 0) {
      canvas.height = DEFAULT_CANVAS_H;
    }

    if (this._cachedCanvas !== canvas) {
      this._cachedCanvas = canvas;
      this._canvasCssMirrored = false;
      try {
        if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
          const tf = window.getComputedStyle(canvas)?.transform || "";
          if (tf.startsWith("matrix(-") || tf.startsWith("matrix3d(-")) {
            this._canvasCssMirrored = true;
          }
        }
      } catch {
        this._canvasCssMirrored = false;
      }
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    return { canvas, ctx, w: canvas.width, h: canvas.height };
  }

  _clearCanvas() {
    const surface = this._getCanvasContext();
    if (!surface) return;
    surface.ctx.clearRect(0, 0, surface.w, surface.h);
  }

  _mapX(normX, w) {
    return (this._canvasCssMirrored ? 1 - normX : normX) * w;
  }

  _renderOverlay(res, nowMs) {
    const surface = this._getCanvasContext();
    if (!surface) return;

    const { ctx, w, h } = surface;
    ctx.clearRect(0, 0, w, h);

    const handDetected = Boolean(res?.handDetected && res?.anchor);
    const scores = res?.axisScores || { left: 0, right: 0, up: 0, down: 0 };
    const flickGlow = nowMs < this._flickGlowUntil;

    // 1. Center Cyber Reticle & 4-Way Axis Guide
    this._drawCyberReticle(ctx, w, h, handDetected, scores);

    // 2. Comet Motion Trail (last ~12 palm anchor positions)
    if (this._trail.length >= 2) {
      this._drawCometTrail(ctx, w, h, flickGlow);
    }

    // 3. 21-Point Neon Hand Skeleton & White-Hot Gold Palm Core Target Ring
    if (handDetected && res.mirroredLandmarks) {
      this._drawHandSkeleton(ctx, w, h, res.mirroredLandmarks, res.anchor, flickGlow);
    }

    // 4. Directional Burst Arrow & Shock Ring on Flick Trigger
    if (this._burst) {
      const age = Math.max(0, nowMs - this._burst.startedAt);
      if (age <= BURST_DURATION_MS) {
        this._drawTriggerBurst(ctx, w, h, this._burst, age / BURST_DURATION_MS);
      } else {
        this._burst = null;
      }
    }
  }

  _drawCyberReticle(ctx, w, h, locked, scores) {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const baseAlpha = locked ? 0.34 : 0.22;

    ctx.save();
    ctx.strokeStyle = `rgba(0, 240, 255, ${baseAlpha})`;
    ctx.lineWidth = 1.2;

    // Segmented center ring
    const radius = Math.min(w, h) * 0.14;
    for (let q = 0; q < 4; q++) {
      const start = q * (Math.PI * 0.5) + 0.24;
      const end = (q + 1) * (Math.PI * 0.5) - 0.24;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, start, end);
      ctx.stroke();
    }

    // Center micro-crosshair
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy);
    ctx.lineTo(cx - 2, cy);
    ctx.moveTo(cx + 2, cy);
    ctx.lineTo(cx + 6, cy);
    ctx.moveTo(cx, cy - 6);
    ctx.lineTo(cx, cy - 2);
    ctx.moveTo(cx, cy + 2);
    ctx.lineTo(cx, cy + 6);
    ctx.stroke();

    // Framing tactical corner brackets
    const padX = w * 0.12;
    const padY = h * 0.14;
    const arm = 12;
    ctx.strokeStyle = locked ? "rgba(0, 240, 255, 0.38)" : "rgba(255, 46, 147, 0.26)";
    ctx.beginPath();
    // Top-left
    ctx.moveTo(padX, padY + arm);
    ctx.lineTo(padX, padY);
    ctx.lineTo(padX + arm, padY);
    // Top-right
    ctx.moveTo(w - padX - arm, padY);
    ctx.lineTo(w - padX, padY);
    ctx.lineTo(w - padX, padY + arm);
    // Bottom-left
    ctx.moveTo(padX, h - padY - arm);
    ctx.lineTo(padX, h - padY);
    ctx.lineTo(padX + arm, h - padY);
    // Bottom-right
    ctx.moveTo(w - padX - arm, h - padY);
    ctx.lineTo(w - padX, h - padY);
    ctx.lineTo(w - padX, h - padY - arm);
    ctx.stroke();

    // Subtle 4-way directional chevrons around reticle illuminated by live axisScores
    const drawMiniChevron = (dx, dy, score) => {
      const s = clamp(score || 0, 0, 1);
      const dist = radius + 10 + s * 5;
      const px = cx + dx * dist;
      const py = cy + dy * dist;
      const alpha = 0.18 + s * 0.78;
      ctx.strokeStyle = s > 0.72 ? `rgba(255, 184, 0, ${alpha})` : `rgba(0, 240, 255, ${alpha})`;
      ctx.lineWidth = 1.4 + s * 1.4;
      ctx.beginPath();
      if (dx !== 0) {
        const sign = this._canvasCssMirrored ? -dx : dx;
        ctx.moveTo(px - sign * 5, py - 5);
        ctx.lineTo(px, py);
        ctx.lineTo(px - sign * 5, py + 5);
      } else {
        ctx.moveTo(px - 5, py - dy * 5);
        ctx.lineTo(px, py);
        ctx.lineTo(px + 5, py - dy * 5);
      }
      ctx.stroke();
    };

    drawMiniChevron(this._canvasCssMirrored ? 1 : -1, 0, scores.left);
    drawMiniChevron(this._canvasCssMirrored ? -1 : 1, 0, scores.right);
    drawMiniChevron(0, -1, scores.up);
    drawMiniChevron(0, 1, scores.down);

    ctx.restore();
  }

  _drawCometTrail(ctx, w, h, flickGlow) {
    const len = this._trail.length;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (let i = 1; i < len; i++) {
      const p0 = this._trail[i - 1];
      const p1 = this._trail[i];
      const t = i / (len - 1);

      const x0 = this._mapX(p0.x, w);
      const y0 = p0.y * h;
      const x1 = this._mapX(p1.x, w);
      const y1 = p1.y * h;

      // Blend from transparent Vice Pink (#FF2E93) at tail to glowing Cyan (#00F0FF) or Gold (#FFB800) at head
      let r;
      let g;
      let b;
      if (flickGlow) {
        r = Math.round(255);
        g = Math.round(46 + (184 - 46) * t);
        b = Math.round(147 * (1 - t));
      } else {
        r = Math.round(255 * (1 - t));
        g = Math.round(46 + (240 - 46) * t);
        b = Math.round(147 + (255 - 147) * t);
      }

      const alpha = (0.08 + 0.78 * t * t).toFixed(3);
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${alpha})`;
      ctx.lineWidth = 1.2 + 4.4 * t;
      if (i >= len - 3) {
        ctx.shadowColor = flickGlow ? "#FFB800" : "#00F0FF";
        ctx.shadowBlur = 10 * t;
      }

      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawHandSkeleton(ctx, w, h, landmarks, anchor, flickGlow) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Outer neon cyan bone glow + crisp inner core
    ctx.strokeStyle = "#00F0FF";
    ctx.lineWidth = 2.2;
    ctx.shadowColor = "#00F0FF";
    ctx.shadowBlur = 9;

    ctx.beginPath();
    for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
      const [aIdx, bIdx] = HAND_CONNECTIONS[i];
      const a = landmarks[aIdx];
      const b = landmarks[bIdx];
      if (!a || !b) continue;
      ctx.moveTo(this._mapX(a.x, w), a.y * h);
      ctx.lineTo(this._mapX(b.x, w), b.y * h);
    }
    ctx.stroke();

    // Inner bright cyan-white core pass
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(210, 252, 255, 0.78)";
    ctx.lineWidth = 0.9;
    ctx.stroke();

    // Intermediate joint nodes (#00F0FF) & Vice Pink fingertip nodes (#FF2E93)
    for (let i = 0; i < 21; i++) {
      const pt = landmarks[i];
      if (!pt) continue;
      const px = this._mapX(pt.x, w);
      const py = pt.y * h;
      const isTip = FINGERTIP_INDICES.has(i);

      ctx.beginPath();
      if (isTip) {
        ctx.fillStyle = "#FF2E93";
        ctx.shadowColor = "#FF2E93";
        ctx.shadowBlur = 10;
        ctx.arc(px, py, 3.8, 0, Math.PI * 2);
        ctx.fill();

        ctx.shadowBlur = 0;
        ctx.fillStyle = "#FFE6F2";
        ctx.beginPath();
        ctx.arc(px, py, 1.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.shadowBlur = 0;
        ctx.fillStyle = i === 0 ? "#FFB800" : "#00F0FF";
        ctx.arc(px, py, i === 0 ? 3.0 : 2.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // White-hot #FFB800 palm core target ring around (anchor.x, anchor.y)
    const ax = this._mapX(anchor.x, w);
    const ay = anchor.y * h;
    const ringRadius = flickGlow ? 12.5 : 9.5;

    ctx.shadowColor = "#FFB800";
    ctx.shadowBlur = flickGlow ? 18 : 12;
    ctx.strokeStyle = "#FFB800";
    ctx.lineWidth = flickGlow ? 2.6 : 2.0;
    ctx.beginPath();
    ctx.arc(ax, ay, ringRadius, 0, Math.PI * 2);
    ctx.stroke();

    // Tick notches around palm target ring
    const notchIn = ringRadius + 2;
    const notchOut = ringRadius + 5.5;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(ax - notchOut, ay);
    ctx.lineTo(ax - notchIn, ay);
    ctx.moveTo(ax + notchIn, ay);
    ctx.lineTo(ax + notchOut, ay);
    ctx.moveTo(ax, ay - notchOut);
    ctx.lineTo(ax, ay - notchIn);
    ctx.moveTo(ax, ay + notchIn);
    ctx.lineTo(ax, ay + notchOut);
    ctx.stroke();

    // White-hot inner core
    ctx.fillStyle = "#FFF7DC";
    ctx.beginPath();
    ctx.arc(ax, ay, flickGlow ? 4.2 : 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  _drawTriggerBurst(ctx, w, h, burst, rawProgress) {
    const progress = clamp(rawProgress, 0, 1);
    const ease = 1 - Math.pow(1 - progress, 3);
    const alpha = clamp(1 - progress * 0.92, 0, 1);

    const bx = this._mapX(burst.x, w);
    const by = burst.y * h;

    let vx = 0;
    let vy = 0;
    if (burst.dir === "right") vx = this._canvasCssMirrored ? -1 : 1;
    else if (burst.dir === "left") vx = this._canvasCssMirrored ? 1 : -1;
    else if (burst.dir === "up") vy = -1;
    else if (burst.dir === "down") vy = 1;

    ctx.save();

    // Expanding golden-cyan shock ring
    const shockRadius = 11 + ease * 34;
    ctx.strokeStyle = `rgba(255, 184, 0, ${(alpha * 0.9).toFixed(3)})`;
    ctx.lineWidth = 2.8 * (1 - progress * 0.55);
    ctx.shadowColor = "#FFB800";
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(bx, by, shockRadius, 0, Math.PI * 2);
    ctx.stroke();

    // Secondary cyan shock ripple
    ctx.strokeStyle = `rgba(0, 240, 255, ${(alpha * 0.65).toFixed(3)})`;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(bx, by, shockRadius * 0.72, 0, Math.PI * 2);
    ctx.stroke();

    // Directional burst vector arrow shooting along triggered flick axis
    if (vx !== 0 || vy !== 0) {
      const startDist = 8 + ease * 10;
      const tipDist = 28 + ease * 28;
      const sx = bx + vx * startDist;
      const sy = by + vy * startDist;
      const tx = bx + vx * tipDist;
      const ty = by + vy * tipDist;

      const px = -vy;
      const py = vx;
      const headLen = 10;
      const headWing = 7.5;

      ctx.strokeStyle = `rgba(255, 242, 200, ${alpha.toFixed(3)})`;
      ctx.lineWidth = 3.0;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.shadowColor = "#FFB800";
      ctx.shadowBlur = 16;

      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(tx, ty);
      ctx.moveTo(tx - vx * headLen + px * headWing, ty - vy * headLen + py * headWing);
      ctx.lineTo(tx, ty);
      ctx.lineTo(tx - vx * headLen - px * headWing, ty - vy * headLen - py * headWing);
      ctx.stroke();
    }

    ctx.restore();
  }
}

export default GestureController;
