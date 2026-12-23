/**
 * 《小黑环游记：公路狂飙》— GTA 6 Neon Motion Radar HUD View (`体感操控系统`)
 *
 * Idempotently injects & drives:
 * 1. `#cover-gesture-btn` inside `.cover-cta-column` (Cover Screen motion toggle)
 * 2. `#hud-gesture-btn` prepended inside `.hud-right` before `#pause-btn`
 * 3. `#motion-radar-pod` bottom-left PIP telemetry radar pod (auto-docked to
 *    top-right on `#start-screen` so cover CTA buttons & 3D Xiaohei/Motorcycle
 *    stay 100% unobstructed)
 */

const VALID_PHASES = new Set(["loading", "title", "playing", "paused", "gameover"]);
const VALID_STATUSES = new Set(["off", "loading", "searching", "locked", "error"]);
const VALID_SENSITIVITIES = ["normal", "high", "low"];
const VALID_DIRS = new Set(["up", "down", "left", "right"]);

const STATUS_TEXT_MAP = Object.freeze({
  off: "体感已关闭",
  loading: "准备唤醒镜头…",
  searching: "请将单手放入镜头",
  locked: "已锁定手掌 · 挥手操控",
  error: "摄像头不可用",
});

const COVER_BADGE_MAP = Object.freeze({
  off: "OFF",
  loading: "启动中…",
  searching: "已开启 · 上挥开跑",
  locked: "已开启 · 上挥开跑",
  error: "镜头不可用",
});

const SENSITIVITY_LABEL_MAP = Object.freeze({
  normal: "灵敏度: 标准",
  high: "灵敏度: 高敏",
  low: "灵敏度: 防误触",
});

const ACTION_POP_LABEL_MAP = Object.freeze({
  up: "▲ JUMP 跳跃",
  down: "▼ SLIDE 滑铲",
  left: "◀ LEFT 左移",
  right: "▶ RIGHT 右移",
});

const FLASH_DURATION_MS = 380;

function clamp01(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

function normalizePhase(phase) {
  const raw = String(phase || "").trim().toLowerCase();
  if (raw === "start") return "title";
  if (raw === "hud") return "playing";
  return VALID_PHASES.has(raw) ? raw : "playing";
}

export class GestureHudView {
  constructor(callbacks = {}) {
    this._callbacks = {
      onToggle: null,
      onCycleSensitivity: null,
      onRetry: null,
    };

    this._enabled = false;
    this._status = "off";
    this._sensitivity = "normal";
    this._screenPhase = "loading";
    this._minimized = false;
    this._axisCache = { left: -1, right: -1, up: -1, down: -1 };
    this._chevronTimers = new Map();
    this._popTimer = null;
    this._screenObserver = null;

    this.el = {};

    this._ensureStylesheet();
    this._injectOrCacheDom();
    this.bind(callbacks);
    this._bindDomEvents();
    this._installScreenObserver();

    // Initialize clean baseline state
    this.setSensitivity(this._sensitivity);
    this.setStatus("off");
    this.setEnabled(false);
    this.setScreenPhase(this._detectCurrentPhaseFromDom());
  }

  /**
   * Ensure `./styles_gesture.css` is loaded even if not statically linked in `<head>`.
   */
  _ensureStylesheet() {
    if (typeof document === "undefined" || !document.head) return;
    const existing = document.querySelector('link[href*="styles_gesture.css"]');
    if (existing) return;
    const link = document.createElement("link");
    link.id = "gesture-hud-stylesheet";
    link.rel = "stylesheet";
    link.href = "./styles_gesture.css";
    document.head.appendChild(link);
  }

  /**
   * Idempotently create or reuse `#cover-gesture-btn`, `#hud-gesture-btn`, and `#motion-radar-pod`.
   */
  _injectOrCacheDom() {
    const root = document.getElementById("game-root") || document.body;

    // 1. Cover Screen Motion Toggle Button (#cover-gesture-btn)
    let coverBtn = document.getElementById("cover-gesture-btn");
    if (!coverBtn) {
      coverBtn = document.createElement("button");
      coverBtn.id = "cover-gesture-btn";
      coverBtn.className = "cover-gesture-btn";
      coverBtn.type = "button";
      coverBtn.dataset.active = "false";
      coverBtn.dataset.status = "off";
      coverBtn.setAttribute("aria-pressed", "false");
      coverBtn.setAttribute("aria-label", "开关摄像头体感操控");
      coverBtn.title = "开启摄像头挥手体感操控 (C)";
      coverBtn.innerHTML = `
        <span class="cover-gesture-sheen" aria-hidden="true"></span>
        <span class="cover-gesture-inner">
          <span class="cover-gesture-icon-wrap" aria-hidden="true">
            <svg class="gesture-cam-hand-svg" viewBox="0 0 28 28" fill="none">
              <path d="M3 8.5V4h4.5M20.5 4H25v4.5M25 19.5V24h-4.5M7.5 24H3v-4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" opacity="0.82" />
              <path d="M13.8 6.8c.66 0 1.2.54 1.2 1.2v4.3h.7V7.7a1.15 1.15 0 0 1 2.3 0v4.8h.7V9.2a1.1 1.1 0 0 1 2.2 0v6.5c0 3.35-2.35 5.8-5.7 5.8-2.75 0-4.78-1.56-5.86-3.95l-1.42-3.1a1.18 1.18 0 0 1 2.1-.98l.98 1.95V8.6a1.15 1.15 0 0 1 2.3 0v3.7h.5V8c0-.66.54-1.2 1.2-1.2z" fill="currentColor" />
              <path d="M5.4 10.6c.7-1.6 1.85-2.75 3.3-3.4M22.8 10.4c.72 1.45.95 3.05.68 4.65" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity="0.72" />
            </svg>
          </span>
          <span class="cover-gesture-copy">
            <span class="cover-gesture-title-row">
              <span class="cover-gesture-cn">体感操控</span>
              <span class="cover-gesture-en">MOTION CAM</span>
            </span>
            <span id="cover-gesture-badge" class="cover-gesture-badge">OFF</span>
          </span>
        </span>
      `;

      const ctaCol = document.querySelector(".cover-cta-column");
      const startBtn = document.getElementById("start-btn");
      if (ctaCol && startBtn && startBtn.parentElement === ctaCol) {
        startBtn.insertAdjacentElement("afterend", coverBtn);
      } else if (ctaCol) {
        ctaCol.appendChild(coverBtn);
      } else {
        root.appendChild(coverBtn);
      }
    }

    // 2. Top-Right HUD Motion Button (#hud-gesture-btn)
    let hudBtn = document.getElementById("hud-gesture-btn");
    if (!hudBtn) {
      hudBtn = document.createElement("button");
      hudBtn.id = "hud-gesture-btn";
      hudBtn.className = "icon-btn hud-gesture-btn";
      hudBtn.type = "button";
      hudBtn.title = "体感手势操控 (C)";
      hudBtn.setAttribute("aria-label", "开关体感手势操控");
      hudBtn.setAttribute("aria-pressed", "false");
      hudBtn.dataset.active = "false";
      hudBtn.dataset.status = "off";
      hudBtn.innerHTML = `
        <span class="hud-gesture-dot" aria-hidden="true"></span>
        <svg class="ui-svg icon-motion-hand" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M2.5 7V3.5H6M18 3.5h3.5V7M21.5 17v3.5H18M6 20.5H2.5V17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="square" opacity="0.78" />
          <path d="M11.8 5.4c.55 0 1 .45 1 1v3.8h.55V6.2a.95.95 0 1 1 1.9 0v4.2h.55V7.5a.92.92 0 1 1 1.84 0v5.7c0 2.95-2.02 5.05-4.92 5.05-2.38 0-4.12-1.34-5.05-3.4l-1.18-2.6a1 1 0 0 1 1.78-.85l.82 1.62V7c0-.55.45-1 1-1s1 .45 1 1v3.2h.71V6.4c0-.55.45-1 1-1z" fill="currentColor" />
        </svg>
      `;

      const hudRight = document.querySelector(".hud-right");
      const pauseBtn = document.getElementById("pause-btn");
      if (hudRight && pauseBtn && pauseBtn.parentElement === hudRight) {
        hudRight.insertBefore(hudBtn, pauseBtn);
      } else if (hudRight) {
        hudRight.prepend(hudBtn);
      } else {
        root.appendChild(hudBtn);
      }
    }

    // 3. Bottom-Left PIP Motion Radar Pod (#motion-radar-pod)
    let pod = document.getElementById("motion-radar-pod");
    if (!pod) {
      pod = document.createElement("aside");
      pod.id = "motion-radar-pod";
      pod.className = "motion-radar-pod hidden";
      pod.dataset.enabled = "false";
      pod.dataset.status = "off";
      pod.dataset.sensitivity = "normal";
      pod.dataset.screen = "loading";
      pod.dataset.minimized = "false";
      pod.setAttribute("aria-label", "体感手势雷达监控窗");
      pod.setAttribute("aria-hidden", "true");
      pod.innerHTML = `
        <div class="motion-telemetry-head">
          <div class="motion-telemetry-row-main">
            <div class="motion-status-cluster">
              <i class="motion-status-dot" aria-hidden="true"></i>
              <span id="motion-status-text" class="motion-status-text">准备唤醒镜头…</span>
            </div>
            <div class="motion-window-actions">
              <button id="motion-min-btn" class="motion-ctrl-btn motion-min-btn" type="button" title="折叠 / 展开镜头画面" aria-label="折叠或展开体感镜头画面">
                <span id="motion-min-glyph" aria-hidden="true">−</span>
              </button>
              <button id="motion-close-btn" class="motion-ctrl-btn motion-close-btn" type="button" title="关闭体感操控" aria-label="关闭体感操控">
                <span aria-hidden="true">×</span>
              </button>
            </div>
          </div>
          <div class="motion-telemetry-row-sub">
            <span class="motion-radar-callsign">RADAR // CAM-01</span>
            <button id="motion-sens-btn" class="motion-sens-btn" type="button" data-sensitivity="normal" title="切换挥手触发灵敏度">
              <span id="motion-sens-label">灵敏度: 标准</span>
            </button>
          </div>
        </div>

        <div class="motion-stage" id="motion-stage">
          <video id="motion-cam-video" playsinline muted autoplay></video>
          <canvas id="motion-cam-canvas" width="320" height="240"></canvas>
          <div class="motion-stage-reticle" aria-hidden="true"></div>

          <div class="motion-chevrons" aria-hidden="true">
            <span class="motion-chevron" data-dir="up">▲ 跳跃</span>
            <span class="motion-chevron" data-dir="down">▼ 滑铲</span>
            <span class="motion-chevron" data-dir="left">◀ 左道</span>
            <span class="motion-chevron" data-dir="right">▶ 右道</span>
          </div>

          <div id="motion-action-pop" class="motion-action-pop hidden" data-dir="up" aria-live="off">▲ JUMP 跳跃</div>

          <div id="motion-error-panel" class="motion-error-panel hidden" role="alert">
            <svg class="motion-error-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 2L1 21h22L12 2zm1 15h-2v-2h2v2zm0-4h-2V9h2v4z" fill="currentColor" />
            </svg>
            <p id="motion-error-msg" class="motion-error-msg">未检测到可用摄像头或权限被拦截，请允许浏览器访问摄像头后重试。</p>
            <button id="motion-retry-btn" class="motion-retry-btn" type="button">
              <span>重试连接</span>
            </button>
          </div>
        </div>
      `;
      root.appendChild(pod);
    }

    const video = document.getElementById("motion-cam-video");
    if (video) {
      video.playsInline = true;
      video.muted = true;
      video.autoplay = true;
    }

    const chevrons = {};
    for (const dir of VALID_DIRS) {
      chevrons[dir] = pod.querySelector(`.motion-chevron[data-dir="${dir}"]`);
    }

    this.el = {
      root,
      coverBtn,
      coverBadge: document.getElementById("cover-gesture-badge") || coverBtn.querySelector(".cover-gesture-badge"),
      hudBtn,
      pod,
      statusText: document.getElementById("motion-status-text"),
      sensBtn: document.getElementById("motion-sens-btn"),
      sensLabel: document.getElementById("motion-sens-label"),
      minBtn: document.getElementById("motion-min-btn"),
      minGlyph: document.getElementById("motion-min-glyph"),
      closeBtn: document.getElementById("motion-close-btn"),
      stage: document.getElementById("motion-stage"),
      video,
      canvas: document.getElementById("motion-cam-canvas"),
      actionPop: document.getElementById("motion-action-pop"),
      errorPanel: document.getElementById("motion-error-panel"),
      errorMsg: document.getElementById("motion-error-msg"),
      retryBtn: document.getElementById("motion-retry-btn"),
      chevrons,
    };
  }

  /**
   * Bind interaction callbacks (`onToggle`, `onCycleSensitivity`, `onRetry`).
   */
  bind({ onToggle, onCycleSensitivity, onRetry } = {}) {
    if (typeof onToggle === "function") this._callbacks.onToggle = onToggle;
    if (typeof onCycleSensitivity === "function") {
      this._callbacks.onCycleSensitivity = onCycleSensitivity;
    }
    if (typeof onRetry === "function") this._callbacks.onRetry = onRetry;
    return this;
  }

  /**
   * Attach DOM click listeners idempotently (safe across multiple instances on same DOM).
   */
  _bindDomEvents() {
    const bindOnce = (elem, handler) => {
      if (!elem) return;
      elem._gestureHudOwner = this;
      if (elem.dataset.gestureBound === "true") return;
      elem.dataset.gestureBound = "true";
      elem.addEventListener("click", (e) => {
        const owner = elem._gestureHudOwner;
        if (owner) handler.call(owner, e);
      });
    };

    bindOnce(this.el.coverBtn, function onCoverToggleClick(e) {
      e.stopPropagation();
      const next = !this._enabled;
      if (this._callbacks.onToggle) {
        this._callbacks.onToggle(next, e);
      }
    });

    bindOnce(this.el.hudBtn, function onHudToggleClick(e) {
      e.stopPropagation();
      const next = !this._enabled;
      if (this._callbacks.onToggle) {
        this._callbacks.onToggle(next, e);
      }
    });

    bindOnce(this.el.closeBtn, function onPodCloseClick(e) {
      e.stopPropagation();
      if (this._callbacks.onToggle) {
        this._callbacks.onToggle(false, e);
      } else {
        this.setEnabled(false);
      }
    });

    bindOnce(this.el.minBtn, function onPodMinimizeClick(e) {
      e.stopPropagation();
      this.setMinimized(!this._minimized);
    });

    bindOnce(this.el.sensBtn, function onSensitivityClick(e) {
      e.stopPropagation();
      const idx = VALID_SENSITIVITIES.indexOf(this._sensitivity);
      const nextLevel = VALID_SENSITIVITIES[(idx + 1) % VALID_SENSITIVITIES.length];
      if (this._callbacks.onCycleSensitivity) {
        const res = this._callbacks.onCycleSensitivity(nextLevel, e);
        if (typeof res === "string" && VALID_SENSITIVITIES.includes(res)) {
          this.setSensitivity(res);
        }
      } else {
        this.setSensitivity(nextLevel);
      }
    });

    bindOnce(this.el.retryBtn, function onRetryClick(e) {
      e.stopPropagation();
      if (this._callbacks.onRetry) {
        this._callbacks.onRetry(e);
      }
    });
  }

  /**
   * Detect currently visible screen from DOM classes so pod docking never overlaps cover buttons.
   */
  _detectCurrentPhaseFromDom() {
    const isVisible = (id) => {
      const node = document.getElementById(id);
      return Boolean(node && !node.classList.contains("hidden"));
    };
    if (isVisible("start-screen")) return "title";
    if (isVisible("gameover-screen")) return "gameover";
    if (isVisible("pause-screen")) return "paused";
    if (isVisible("hud")) return "playing";
    if (isVisible("loading-screen")) return "loading";
    return "playing";
  }

  /**
   * Automatically observe screen visibility changes (`.hidden` class toggles) as a zero-coupling backup
   * alongside explicit `setScreenPhase(phase)` calls.
   */
  _installScreenObserver() {
    if (typeof MutationObserver === "undefined") return;
    const screenIds = [
      "loading-screen",
      "start-screen",
      "pause-screen",
      "gameover-screen",
      "hud",
    ];
    const targets = screenIds
      .map((id) => document.getElementById(id))
      .filter(Boolean);
    if (!targets.length) return;

    this._screenObserver = new MutationObserver(() => {
      const detected = this._detectCurrentPhaseFromDom();
      if (detected !== this._screenPhase) {
        this.setScreenPhase(detected);
      }
    });

    for (const target of targets) {
      this._screenObserver.observe(target, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }
  }

  getVideoElement() {
    return this.el.video || null;
  }

  getCanvasElement() {
    return this.el.canvas || null;
  }

  /**
   * Toggle compact minimized header-only mode while keeping `<video>` frame decoding active.
   */
  setMinimized(minimized) {
    this._minimized = Boolean(minimized);
    if (this.el.pod) {
      this.el.pod.dataset.minimized = String(this._minimized);
    }
    if (this.el.minGlyph) {
      this.el.minGlyph.textContent = this._minimized ? "□" : "−";
    }
    return this._minimized;
  }

  /**
   * Enable or disable the motion radar HUD and sync Cover + Top-Right HUD toggle buttons.
   */
  setEnabled(enabled) {
    const isOn = Boolean(enabled);
    this._enabled = isOn;

    if (this.el.coverBtn) {
      this.el.coverBtn.dataset.active = String(isOn);
      this.el.coverBtn.setAttribute("aria-pressed", String(isOn));
    }

    if (this.el.hudBtn) {
      this.el.hudBtn.dataset.active = String(isOn);
      this.el.hudBtn.setAttribute("aria-pressed", String(isOn));
    }

    if (this.el.pod) {
      this.el.pod.dataset.enabled = String(isOn);
      this.el.pod.classList.toggle("hidden", !isOn);
      this.el.pod.setAttribute("aria-hidden", String(!isOn));
    }

    if (!isOn) {
      this.setMinimized(false);
      this.setAxisMeter({ left: 0, right: 0, up: 0, down: 0 });
      if (this.el.actionPop) {
        this.el.actionPop.classList.add("hidden");
        this.el.actionPop.classList.remove("is-popping");
      }
      if (this._status !== "error") {
        this._syncCoverBadge("off");
      }
    } else {
      if (this._status === "off") {
        this.setStatus("loading");
      } else {
        this._syncCoverBadge(this._status);
      }
    }

    return isOn;
  }

  /**
   * Set current game screen phase (`"loading" | "title" | "playing" | "paused" | "gameover"`).
   */
  setScreenPhase(phase) {
    const next = normalizePhase(phase);
    this._screenPhase = next;
    if (this.el.pod) {
      this.el.pod.dataset.screen = next;
    }
    return next;
  }

  _syncCoverBadge(state) {
    if (!this.el.coverBadge) return;
    if (!this._enabled && state !== "loading" && state !== "error") {
      this.el.coverBadge.textContent = COVER_BADGE_MAP.off;
      return;
    }
    this.el.coverBadge.textContent = COVER_BADGE_MAP[state] || COVER_BADGE_MAP.off;
  }

  /**
   * Update telemetry status (`"off" | "loading" | "searching" | "locked" | "error"`).
   */
  setStatus(state, customText) {
    const raw = String(state || "").trim().toLowerCase();
    const norm = VALID_STATUSES.has(raw) ? raw : "off";
    this._status = norm;

    const displayMsg =
      typeof customText === "string" && customText.trim().length > 0
        ? customText.trim()
        : STATUS_TEXT_MAP[norm];

    if (this.el.statusText) {
      this.el.statusText.textContent = displayMsg;
    }

    if (this.el.pod) {
      this.el.pod.dataset.status = norm;
    }
    if (this.el.coverBtn) {
      this.el.coverBtn.dataset.status = norm;
    }
    if (this.el.hudBtn) {
      this.el.hudBtn.dataset.status = norm;
    }

    this._syncCoverBadge(norm);

    if (this.el.errorPanel) {
      const isError = norm === "error";
      this.el.errorPanel.classList.toggle("hidden", !isError);
      if (isError && this.el.errorMsg) {
        this.el.errorMsg.textContent =
          typeof customText === "string" && customText.trim().length > 0
            ? customText.trim()
            : "未检测到可用摄像头或权限被拦截，请允许浏览器访问摄像头后重试。";
      }
    }

    return norm;
  }

  /**
   * Set gesture sensitivity badge (`"normal" | "high" | "low"`).
   */
  setSensitivity(level) {
    const raw = String(level || "").trim().toLowerCase();
    const norm = VALID_SENSITIVITIES.includes(raw) ? raw : "normal";
    this._sensitivity = norm;

    const label = SENSITIVITY_LABEL_MAP[norm];
    if (this.el.sensLabel) {
      this.el.sensLabel.textContent = label;
    } else if (this.el.sensBtn) {
      this.el.sensBtn.textContent = label;
    }

    if (this.el.sensBtn) {
      this.el.sensBtn.dataset.sensitivity = norm;
    }
    if (this.el.pod) {
      this.el.pod.dataset.sensitivity = norm;
    }

    return norm;
  }

  /**
   * Update live analog directional proximity glow (`0..1`) on all 4 edge chevrons.
   */
  setAxisMeter(axisScores = {}) {
    if (!axisScores || typeof axisScores !== "object") return;
    for (const dir of VALID_DIRS) {
      const chevron = this.el.chevrons[dir];
      if (!chevron) continue;
      const val = clamp01(axisScores[dir]);
      if (Math.abs(val - this._axisCache[dir]) < 0.004) continue;
      this._axisCache[dir] = val;
      chevron.style.setProperty("--meter", val.toFixed(3));
      chevron.dataset.engaged = val >= 0.45 ? "true" : "false";
    }
  }

  /**
   * Trigger a `380ms` neon directional chevron burst + center holographic action stamp pop.
   */
  flashDirection(dir, customLabel) {
    const normDir = String(dir || "").trim().toLowerCase();
    if (!VALID_DIRS.has(normDir)) return false;

    // 1. Edge Chevron Neon Burst
    const chevron = this.el.chevrons[normDir];
    if (chevron) {
      const prevTimer = this._chevronTimers.get(normDir);
      if (prevTimer) clearTimeout(prevTimer);
      chevron.classList.remove("is-flashing");
      // Force CSS keyframe restart on consecutive rapid swipes in same direction
      void chevron.offsetWidth;
      chevron.classList.add("is-flashing");
      const timer = setTimeout(() => {
        chevron.classList.remove("is-flashing");
        this._chevronTimers.delete(normDir);
      }, FLASH_DURATION_MS);
      this._chevronTimers.set(normDir, timer);
    }

    // 2. Center Skewed Holographic Callout Stamp
    const pop = this.el.actionPop;
    if (pop) {
      if (this._popTimer) clearTimeout(this._popTimer);
      const text =
        typeof customLabel === "string" && customLabel.trim().length > 0
          ? customLabel.trim()
          : ACTION_POP_LABEL_MAP[normDir];
      pop.textContent = text;
      pop.dataset.dir = normDir;
      pop.classList.remove("hidden", "is-popping");
      void pop.offsetWidth;
      pop.classList.add("is-popping");

      this._popTimer = setTimeout(() => {
        pop.classList.remove("is-popping");
        pop.classList.add("hidden");
        this._popTimer = null;
      }, FLASH_DURATION_MS);
    }

    return true;
  }

  destroy() {
    if (this._screenObserver) {
      this._screenObserver.disconnect();
      this._screenObserver = null;
    }
    if (this._popTimer) {
      clearTimeout(this._popTimer);
      this._popTimer = null;
    }
    for (const timer of this._chevronTimers.values()) {
      clearTimeout(timer);
    }
    this._chevronTimers.clear();
  }
}

export function createGestureHud(callbacks = {}) {
  return new GestureHudView(callbacks);
}

export default GestureHudView;
