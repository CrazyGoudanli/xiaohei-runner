/**
 * 《小黑环游记：公路狂飙》— Next-Gen GTA 6 / Asphalt Legends UI Controller
 *
 * Responsibilities:
 * 1. Exports clean `GameUI` class (named + default + `ui` singleton) for main `game.js`
 *    to drive screens, 60fps HUD telemetry, 5-mode skewed neon toasts, non-overlapping
 *    time delta popups, vehicle nitro overdrive bar, and GTA poster game-over summary.
 * 2. Includes an idempotent zero-loop DOM bridge (`takeRecords()` + structural check)
 *    so direct legacy DOM writes (e.g. `#timer-val.textContent = "36.1s"`) seamlessly
 *    upgrade into split-decimal reactor digits, 6-segment dynamic speed gears,
 *    `<10s` screen-edge crimson breathing alert, and vector SVG icons.
 */

const BEST_STORAGE_KEY = "xiaohei_runner_best_m_v1";

const TOAST_KIND_MAP = {
  food: "toast-food",
  good: "toast-food",
  vehicle: "toast-vehicle",
  ride: "toast-vehicle",
  nitro: "toast-vehicle",
  nearmiss: "toast-nearmiss",
  near_miss: "toast-nearmiss",
  near: "toast-nearmiss",
  dodge: "toast-nearmiss",
  biome: "toast-biome",
  stage: "toast-biome",
  route: "toast-biome",
  hit: "toast-hit",
  bad: "toast-hit",
  damage: "toast-hit",
  hazard: "toast-hit",
};

const DELTA_SLOTS = [
  { x: 0, y: 0 },
  { x: 34, y: 8 },
  { x: -34, y: 12 },
];

export class GameUI {
  constructor(options = {}) {
    if (GameUI._instance && !options.isolated) {
      GameUI._instance.bind(options);
      return GameUI._instance;
    }

    this.root = document;
    this._callbacks = {
      onStart: null,
      onRestart: null,
      onMute: null,
      onPause: null,
      onResume: null,
    };

    this._obsMap = new Map();
    this._paused = false;
    this._muted = false;
    this._lastBestFormatted = "";
    this._deltaSlotIdx = 0;
    this._touchHintTimer = null;
    this._damageFlashTimer = null;

    this._cacheElements();
    this._bindEvents();
    this._installDomBridge();
    this._syncStoredBestRecord();
    this.bind(options);

    if (!options.isolated) {
      GameUI._instance = this;
    }
  }

  _cacheElements() {
    const $ = (id) => document.getElementById(id);
    this.el = {
      canvas: $("game-canvas"),
      hud: $("hud"),
      loadingScreen: $("loading-screen"),
      loadingText: $("loading-text"),
      loadingFill: $("loading-fill"),
      startScreen: $("start-screen"),
      startBestVal: $("start-best-val"),
      startBtn: $("start-btn"),
      pauseScreen: $("pause-screen"),
      pauseBtn: $("pause-btn"),
      resumeBtn: $("resume-btn"),
      muteBtn: $("mute-btn"),
      gameoverScreen: $("gameover-screen"),
      gameoverBadge: $("gameover-badge"),
      newRecordTag: $("new-record-tag"),
      finalDistance: $("final-distance"),
      gameoverBestVal: $("gameover-best-val"),
      statBiome: $("stat-biome"),
      statFood: $("stat-food"),
      statVehicle: $("stat-vehicle"),
      statHits: $("stat-hits"),
      restartBtn: $("restart-btn"),

      biomeCode: $("biome-code"),
      biomeName: $("biome-name"),
      distanceVal: $("distance-val"),
      bestVal: $("best-val"),

      timerPlate: $("timer-plate"),
      timerVal: $("timer-val"),
      timerInt: $("timer-int"),
      timerDec: $("timer-dec"),
      timerFill: $("timer-fill"),
      timeDeltas: $("time-deltas"),
      timeDeltasStage: $("time-deltas-stage"),

      speedCluster: $("speed-cluster"),
      speedometerPod: $("speedometer-pod"),
      speedVal: $("speed-val"),
      speedDigits: $("speed-digits"),
      speedGearBars: $("speed-gear-bars"),
      comboChip: $("combo-chip"),
      comboText: $("combo-text"),

      toastLayer: $("toast-layer"),
      vehicleHud: $("vehicle-hud"),
      vehicleTitle: $("vehicle-title"),
      vehicleTime: $("vehicle-time"),
      vehicleBarFill: $("vehicle-bar-fill"),

      speedLines: $("speed-lines"),
      lowTimeVignette: $("low-time-vignette"),
      damageFlash: $("damage-flash"),
      touchHint: $("touch-hint"),
    };

    this._gearSegs = this.el.speedGearBars
      ? Array.from(this.el.speedGearBars.querySelectorAll(".gear-seg"))
      : [];
  }

  /**
   * Bind gameplay callbacks (`onStart`, `onRestart`, `onMute`, `onPause`, `onResume`).
   */
  bind(callbacks = {}) {
    if (!callbacks || typeof callbacks !== "object") return this;
    if (typeof callbacks.onStart === "function") this._callbacks.onStart = callbacks.onStart;
    if (typeof callbacks.onRestart === "function") this._callbacks.onRestart = callbacks.onRestart;
    if (typeof callbacks.onMute === "function") this._callbacks.onMute = callbacks.onMute;
    if (typeof callbacks.onToggleMute === "function") this._callbacks.onMute = callbacks.onToggleMute;
    if (typeof callbacks.onPause === "function") this._callbacks.onPause = callbacks.onPause;
    if (typeof callbacks.onTogglePause === "function") this._callbacks.onPause = callbacks.onTogglePause;
    if (typeof callbacks.onResume === "function") this._callbacks.onResume = callbacks.onResume;
    return this;
  }

  onStart(fn) {
    this._callbacks.onStart = fn;
    return this;
  }

  onRestart(fn) {
    this._callbacks.onRestart = fn;
    return this;
  }

  onMute(fn) {
    this._callbacks.onMute = fn;
    return this;
  }

  onPause(fn) {
    this._callbacks.onPause = fn;
    return this;
  }

  onResume(fn) {
    this._callbacks.onResume = fn;
    return this;
  }

  _bindEvents() {
    const { startBtn, restartBtn, muteBtn, pauseBtn, resumeBtn } = this.el;

    if (startBtn) {
      startBtn.addEventListener("click", () => {
        if (this._callbacks.onStart) this._callbacks.onStart();
      });
    }

    if (restartBtn) {
      restartBtn.addEventListener("click", () => {
        if (this._callbacks.onRestart) this._callbacks.onRestart();
      });
    }

    if (muteBtn) {
      muteBtn.addEventListener("click", () => {
        if (this._callbacks.onMute) {
          const next = this._callbacks.onMute();
          if (typeof next === "boolean") {
            this.setMuted(next);
          } else {
            this.setMuted(!this._muted);
          }
        }
      });
    }

    if (pauseBtn) {
      pauseBtn.addEventListener("click", () => this.togglePause());
    }

    if (resumeBtn) {
      resumeBtn.addEventListener("click", () => this.setPaused(false));
    }

    window.addEventListener("keydown", (e) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if ((k === "p" || k === "escape") && this.el.hud && !this.el.hud.classList.contains("hidden")) {
        if (this.el.gameoverScreen && !this.el.gameoverScreen.classList.contains("hidden")) return;
        if (this._paused || this._callbacks.onPause) {
          e.preventDefault();
          this.togglePause();
        }
      }
    });
  }

  _syncStoredBestRecord() {
    try {
      const saved = Number(localStorage.getItem(BEST_STORAGE_KEY) || 0) || 0;
      this.setBestDistance(saved);
    } catch {
      // Ignore storage access errors in sandboxed contexts
    }
  }

  _flushObserver(key) {
    const obs = this._obsMap.get(key);
    if (obs) obs.takeRecords();
  }

  _clearTransientPopups() {
    if (this.el.toastLayer) this.el.toastLayer.innerHTML = "";
    if (this.el.timeDeltas) this.el.timeDeltas.innerHTML = "";
    if (this.el.timeDeltasStage) this.el.timeDeltasStage.innerHTML = "";
    this._flushObserver("toast");
    this._flushObserver("deltas");
  }

  // ==========================================================================
  // Screen & State Management
  // ==========================================================================
  setLoadingProgress(loaded, total, customText) {
    const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((loaded / total) * 100))) : 0;
    if (this.el.loadingFill) {
      this.el.loadingFill.style.width = `${pct}%`;
    }
    if (this.el.loadingText) {
      this.el.loadingText.textContent =
        customText || `正在装载小黑与 3D 海岸公路资产 (${loaded}/${total})…`;
    }
  }

  updateLoading(loaded, total, customText) {
    this.setLoadingProgress(loaded, total, customText);
  }

  showScreen(screenName) {
    const { loadingScreen, startScreen, gameoverScreen, pauseScreen, hud } = this.el;
    const mode = String(screenName || "").toLowerCase();

    if (loadingScreen) loadingScreen.classList.toggle("hidden", mode !== "loading");
    if (startScreen) startScreen.classList.toggle("hidden", mode !== "title" && mode !== "start");
    if (gameoverScreen) gameoverScreen.classList.toggle("hidden", mode !== "gameover");
    if (pauseScreen && mode !== "paused") pauseScreen.classList.add("hidden");

    const showHud = mode === "playing" || mode === "hud" || mode === "paused" || mode === "gameover";
    if (hud) hud.classList.toggle("hidden", !showHud);

    if (mode === "title" || mode === "start" || mode === "gameover") {
      this._setLowTimeAlert(false);
      this._clearTransientPopups();
    }
    this._flushObserver("gameover");
  }

  setPhase(phase) {
    this.showScreen(phase);
  }

  showStartScreen({ bestDistance } = {}) {
    if (typeof bestDistance === "number") this.setBestDistance(bestDistance);
    this.showScreen("start");
  }

  startGameplay({ bestDistance, showTouchHint = true } = {}) {
    this._paused = false;
    if (typeof bestDistance === "number") this.setBestDistance(bestDistance);
    this.showScreen("playing");
    this.hideVehicleHud();
    this.updateCombo(0);
    this._setLowTimeAlert(false);
    if (showTouchHint) this.showTouchHint(4200);
  }

  setPaused(paused) {
    this._paused = Boolean(paused);
    const { pauseBtn, pauseScreen } = this.el;
    if (pauseBtn) {
      pauseBtn.dataset.paused = String(this._paused);
      const pauseIcon = pauseBtn.querySelector(".icon-pause");
      const playIcon = pauseBtn.querySelector(".icon-play");
      if (pauseIcon) pauseIcon.classList.toggle("hidden", this._paused);
      if (playIcon) playIcon.classList.toggle("hidden", !this._paused);
    }
    if (pauseScreen) {
      pauseScreen.classList.toggle("hidden", !this._paused);
    }
    if (this._callbacks.onPause) {
      this._callbacks.onPause(this._paused);
    }
    if (!this._paused && this._callbacks.onResume) {
      this._callbacks.onResume();
    }
    window.dispatchEvent(
      new CustomEvent("xiaohei:pause", { detail: { paused: this._paused } })
    );
  }

  togglePause() {
    this.setPaused(!this._paused);
    return this._paused;
  }

  setMuted(muted) {
    this._muted = Boolean(muted);
    const { muteBtn } = this.el;
    if (!muteBtn) return;
    muteBtn.dataset.muted = String(this._muted);
    if (!muteBtn.querySelector(".icon-sound-on")) {
      muteBtn.innerHTML = `
        <svg class="ui-svg icon-sound-on" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 9v6h4l5 4V5L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" fill="currentColor" />
        </svg>
        <svg class="ui-svg icon-sound-off" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 4v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z" fill="currentColor" />
        </svg>`;
    }
    const onSvg = muteBtn.querySelector(".icon-sound-on");
    const offSvg = muteBtn.querySelector(".icon-sound-off");
    if (onSvg) onSvg.classList.toggle("hidden", this._muted);
    if (offSvg) offSvg.classList.toggle("hidden", !this._muted);
    this._flushObserver("mute");
  }

  // ==========================================================================
  // 60 FPS Telemetry & HUD Updates
  // ==========================================================================
  updateHud(data = {}) {
    if (typeof data.biomeCode === "string" || typeof data.biomeName === "string") {
      this.setBiome(data.biomeCode, data.biomeName);
    }
    if (typeof data.distance === "number") {
      this.setDistance(data.distance);
    }
    if (typeof data.bestDistance === "number") {
      this.setBestDistance(data.bestDistance);
    }
    if (typeof data.speedKmh === "number") {
      this.setSpeed(data.speedKmh);
    } else if (typeof data.speed === "number") {
      this.setSpeed(Math.round(data.speed * 4.6));
    }
    if (typeof data.timeRemaining === "number") {
      this.updateTimer(data.timeRemaining, data.initialTime || data.maxTime || 45.0);
    }
    if (typeof data.combo === "number" || typeof data.heat === "number") {
      this.updateCombo(data.combo ?? data.heat ?? 0);
    }
    if (data.vehicleType && data.vehicleType !== "none") {
      this.updateVehicle({
        active: true,
        type: data.vehicleType,
        title: data.vehicleTitle,
        timeRemaining: data.vehicleTimer ?? 0,
        maxTime: data.vehicleMaxTime || 7.0,
      });
    } else if (data.vehicleType === "none") {
      this.hideVehicleHud();
    }
  }

  update(data = {}) {
    this.updateHud(data);
  }

  setBiome(code, name) {
    if (code && this.el.biomeCode && this.el.biomeCode.textContent !== code) {
      this.el.biomeCode.textContent = code;
    }
    if (name && this.el.biomeName && this.el.biomeName.textContent !== name) {
      this.el.biomeName.textContent = name;
    }
  }

  setDistance(meters) {
    if (!this.el.distanceVal) return;
    const txt = Math.max(0, Math.floor(meters)).toLocaleString("zh-CN");
    if (this.el.distanceVal.textContent !== txt) {
      this.el.distanceVal.textContent = txt;
    }
  }

  setBestDistance(meters) {
    const clean = Math.max(0, Math.floor(Number(meters) || 0));
    const formatted = `${clean.toLocaleString("zh-CN")} M`;
    this._lastBestFormatted = formatted;
    if (this.el.bestVal && this.el.bestVal.textContent !== formatted) {
      this.el.bestVal.textContent = formatted;
    }
    if (this.el.startBestVal && this.el.startBestVal.textContent !== formatted) {
      this.el.startBestVal.textContent = formatted;
    }
    if (this.el.gameoverBestVal && this.el.gameoverBestVal.textContent !== formatted) {
      this.el.gameoverBestVal.textContent = formatted;
    }
    this._flushObserver("best");
  }

  updateTimer(seconds, referenceMax = 45.0, updateBar = true) {
    const clamped = Math.max(0, Number(seconds) || 0);
    const fixed = clamped.toFixed(1);
    const [intPart, decDigit] = fixed.split(".");
    const decStr = `.${decDigit}`;

    if (this.el.timerVal) {
      if (!this.el.timerVal.querySelector(".timer-int")) {
        this.el.timerVal.innerHTML = `<span class="timer-int">${intPart}</span><span class="timer-dec">${decStr}</span><small class="timer-sec-unit">S</small>`;
        this.el.timerInt = this.el.timerVal.querySelector(".timer-int");
        this.el.timerDec = this.el.timerVal.querySelector(".timer-dec");
      } else {
        if (this.el.timerInt.textContent !== intPart) this.el.timerInt.textContent = intPart;
        if (this.el.timerDec.textContent !== decStr) this.el.timerDec.textContent = decStr;
      }
    }

    const tier = clamped <= 10.0 ? "critical" : clamped <= 22.0 ? "warning" : "abundant";
    if (this.el.timerPlate) {
      if (this.el.timerPlate.dataset.tier !== tier) {
        this.el.timerPlate.dataset.tier = tier;
      }
      this.el.timerPlate.classList.toggle("urgent", clamped <= 10.0 && clamped > 0);
    }

    if (updateBar && this.el.timerFill && referenceMax > 0) {
      const pct = Math.max(0, Math.min(100, (clamped / referenceMax) * 100));
      this.el.timerFill.style.width = `${pct}%`;
    }

    this._setLowTimeAlert(clamped <= 10.0 && clamped > 0);
    this._flushObserver("timer");
  }

  setTimer(seconds, referenceMax = 45.0) {
    this.updateTimer(seconds, referenceMax, true);
  }

  _setLowTimeAlert(active) {
    if (this.el.lowTimeVignette) {
      this.el.lowTimeVignette.classList.toggle("active", Boolean(active));
    }
  }

  setSpeed(kmh) {
    const val = Math.max(0, Math.round(Number(kmh) || 0));
    const strVal = String(val);

    if (this.el.speedVal) {
      if (!this.el.speedVal.querySelector(".speed-digits")) {
        this.el.speedVal.innerHTML = `<span class="speed-digits">${strVal}</span><small class="speed-unit">KM/H</small>`;
        this.el.speedDigits = this.el.speedVal.querySelector(".speed-digits");
      } else if (this.el.speedDigits.textContent !== strVal) {
        this.el.speedDigits.textContent = strVal;
      }
    }

    let gear = 1;
    if (val >= 168) gear = 6;
    else if (val >= 145) gear = 5;
    else if (val >= 122) gear = 4;
    else if (val >= 102) gear = 3;
    else if (val >= 82) gear = 2;

    if (this.el.speedometerPod && this.el.speedometerPod.dataset.gear !== String(gear)) {
      this.el.speedometerPod.dataset.gear = String(gear);
    }
    for (let i = 0; i < this._gearSegs.length; i++) {
      this._gearSegs[i].classList.toggle("active", i < gear);
    }
    this._flushObserver("speed");
  }

  updateSpeed(kmhOrSpeed, isRawSpeed = false) {
    this.setSpeed(isRawSpeed ? Math.round(kmhOrSpeed * 4.6) : kmhOrSpeed);
  }

  updateCombo(comboCount) {
    const count = Math.floor(Number(comboCount) || 0);
    const { comboChip } = this.el;
    if (!comboChip) return;

    if (count < 2) {
      comboChip.classList.add("hidden");
      this._flushObserver("combo");
      return;
    }

    const tier = count >= 8 ? "inferno" : count >= 5 ? "blazing" : "hot";
    const label = `HEAT ×${count}`;
    comboChip.dataset.heat = tier;

    if (!comboChip.querySelector(".combo-text")) {
      comboChip.innerHTML = `
        <svg class="heat-flame-svg" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M13.5.67s.74 2.65.74 4.8c0 2.06-1.35 3.73-3.41 3.73-2.07 0-3.63-1.67-3.63-3.73l.03-.36C5.21 7.51 4 10.62 4 14c0 4.42 3.58 8 8 8s8-3.58 8-8C20 8.61 17.41 3.8 13.5.67zM11.71 19c-1.78 0-3.22-1.4-3.22-3.14 0-1.62 1.05-2.76 2.81-3.12 1.77-.36 3.6-1.21 4.62-2.58.39 1.29.59 2.65.59 4.04 0 2.65-2.15 4.8-4.8 4.8z" fill="currentColor" />
        </svg>
        <span class="combo-text">${label}</span>`;
    } else {
      const span = comboChip.querySelector(".combo-text");
      if (span.textContent !== label) span.textContent = label;
    }

    comboChip.classList.remove("hidden");
    comboChip.style.animation = "none";
    void comboChip.offsetWidth;
    comboChip.style.animation = "";
    this._flushObserver("combo");
  }

  setCombo(comboCount) {
    this.updateCombo(comboCount);
  }

  // ==========================================================================
  // Vehicle Nitro Overdrive Gauge
  // ==========================================================================
  updateVehicle({ active = true, type = "motorcycle", title, timeRemaining = 0, maxTime = 7.0 } = {}) {
    const { vehicleHud, vehicleTitle, vehicleTime, vehicleBarFill } = this.el;
    if (!vehicleHud) return;

    if (!active) {
      this.hideVehicleHud();
      return;
    }

    const isCar = type === "car" || type === "supercar" || type === "convertible";
    vehicleHud.dataset.vehicle = isCar ? "car" : "motorcycle";
    vehicleHud.classList.remove("hidden");
    this.hideTouchHint();
    this.setSpeedLines(true);

    if (vehicleTitle) {
      const cleanTitle = (
        title || (isCar ? "敞篷超跑 · 氮气无敌狂飙" : "豪迈铁骑 · 氮气无敌冲锋")
      ).replace(/^[\u{1F3CE}\u{1F3CD}\u{FE0F}\s]+/u, "");
      vehicleTitle.textContent = cleanTitle;
      this._flushObserver("vehicleTitle");
    }
    if (vehicleTime) {
      vehicleTime.textContent = `${Math.max(0, timeRemaining).toFixed(1)}s`;
    }
    if (vehicleBarFill && maxTime > 0) {
      const pct = Math.max(0, Math.min(100, (timeRemaining / maxTime) * 100));
      vehicleBarFill.style.width = `${pct}%`;
    }
  }

  showVehicleHud(type, title, duration) {
    this.updateVehicle({
      active: true,
      type,
      title,
      timeRemaining: duration,
      maxTime: duration,
    });
  }

  hideVehicleHud() {
    if (this.el.vehicleHud) this.el.vehicleHud.classList.add("hidden");
    this.setSpeedLines(false);
  }

  // ==========================================================================
  // Dynamic Floating Deltas, 5-Mode Skewed Toasts & Screen FX
  // ==========================================================================
  showTimeDelta(seconds, suffix = "") {
    const stage = this.el.timeDeltasStage || this.el.timeDeltas;
    if (!stage) return;

    const val = Number(seconds) || 0;
    const sign = val >= 0 ? "+" : "";
    const slot = DELTA_SLOTS[this._deltaSlotIdx % DELTA_SLOTS.length];
    this._deltaSlotIdx++;

    const pop = document.createElement("div");
    pop.className = `delta-pop ${val >= 0 ? "plus" : "minus"}`;
    pop.style.setProperty("--slot-x", `${slot.x}px`);
    pop.style.setProperty("--slot-y", `${slot.y}px`);
    pop.textContent = `${sign}${val.toFixed(1)}s${suffix ? ` ${suffix}` : ""}`;
    stage.appendChild(pop);
    this._flushObserver("deltas");

    setTimeout(() => {
      if (pop.parentNode) pop.remove();
    }, 980);
  }

  showToast(text, kind = "food") {
    const { toastLayer } = this.el;
    if (!toastLayer || !text) return;

    const resolvedClass = this._resolveToastClass(text, kind);

    while (toastLayer.children.length >= 2) {
      toastLayer.firstElementChild.remove();
    }

    const toast = document.createElement("div");
    toast.className = `action-toast ${resolvedClass}`;
    toast.dataset.enhanced = "true";
    toast.textContent = text;
    toastLayer.appendChild(toast);
    this._flushObserver("toast");

    setTimeout(() => {
      if (toast.parentNode) toast.remove();
    }, 1200);
  }

  _resolveToastClass(text, kind) {
    const raw = String(text || "");
    if (raw.includes("擦肩") || raw.toUpperCase().includes("NEAR MISS")) {
      return "toast-nearmiss";
    }
    if (raw.includes("驶入") || raw.includes("赛段") || raw.includes("旅途：") || raw.includes("📍")) {
      return "toast-biome";
    }
    return TOAST_KIND_MAP[String(kind || "food").toLowerCase()] || "toast-food";
  }

  triggerDamageFlash(durationMs = 260) {
    const { damageFlash } = this.el;
    if (!damageFlash) return;
    damageFlash.classList.add("active");
    clearTimeout(this._damageFlashTimer);
    this._damageFlashTimer = setTimeout(() => {
      damageFlash.classList.remove("active");
    }, durationMs);
  }

  flashDamage(durationMs = 260) {
    this.triggerDamageFlash(durationMs);
  }

  setSpeedLines(active) {
    if (this.el.speedLines) {
      this.el.speedLines.classList.toggle("hidden", !active);
    }
  }

  showTouchHint(durationMs = 4200) {
    if (!this.el.touchHint) return;
    this.el.touchHint.classList.remove("hidden");
    clearTimeout(this._touchHintTimer);
    if (durationMs > 0) {
      this._touchHintTimer = setTimeout(() => this.hideTouchHint(), durationMs);
    }
  }

  hideTouchHint() {
    if (this.el.touchHint) this.el.touchHint.classList.add("hidden");
  }

  // ==========================================================================
  // GTA Poster-Grade Game Over Summary
  // ==========================================================================
  showGameOver(stats = {}) {
    this._setLowTimeAlert(false);
    this.hideTouchHint();
    this.hideVehicleHud();

    const finalMeters = Math.max(
      0,
      Math.floor(Number(stats.distance ?? stats.finalDistance ?? 0))
    );
    const isNewRecord = Boolean(stats.isNewRecord);

    if (typeof stats.bestDistance === "number") {
      this.setBestDistance(stats.bestDistance);
    } else if (isNewRecord) {
      this.setBestDistance(finalMeters);
    }

    if (this.el.newRecordTag) {
      this.el.newRecordTag.classList.toggle("hidden", !isNewRecord);
    }
    if (this.el.finalDistance) {
      this.el.finalDistance.textContent = finalMeters.toLocaleString("zh-CN");
    }
    if (this.el.statBiome) {
      this.el.statBiome.textContent =
        stats.biomeName || stats.biome || stats.stageName || "椰风海滨大道";
    }
    if (this.el.statFood) {
      const foods = stats.foodsEaten ?? stats.foods ?? 0;
      this.el.statFood.textContent = typeof foods === "number" ? `${foods} 份` : String(foods);
    }
    if (this.el.statVehicle) {
      const veh = stats.vehiclesUsed ?? stats.vehicles ?? 0;
      const smashed = stats.obstaclesSmashed ?? stats.smashed;
      this.el.statVehicle.textContent =
        typeof smashed === "number" && smashed > 0
          ? `${veh} 次 / 撞飞 ${smashed}`
          : typeof veh === "number"
          ? `${veh} 次`
          : String(veh);
    }
    if (this.el.statHits) {
      const hits = stats.obstaclesHit ?? stats.hits ?? 0;
      const nearMiss = stats.nearMisses ?? stats.nearMissCount;
      this.el.statHits.textContent =
        typeof nearMiss === "number"
          ? `擦肩 ${nearMiss} / 踩坑 ${hits}`
          : typeof hits === "number"
          ? `${hits} 次`
          : String(hits);
    }

    this.showScreen("gameover");
  }

  // ==========================================================================
  // Idempotent Zero-Loop DOM Bridge (Upgrades Direct Legacy `game.js` Writes)
  // ==========================================================================
  _observe(key, target, options, handler) {
    if (!target) return;
    const obs = new MutationObserver(handler);
    obs.observe(target, options);
    this._obsMap.set(key, obs);
  }

  _installDomBridge() {
    // 1. Timer split-decimal & <10s edge crimson breathing bridge
    this._observe("timer", this.el.timerVal, { childList: true }, () => {
      if (this.el.timerVal.querySelector(".timer-int")) return;
      const raw = this.el.timerVal.textContent || "";
      const m = raw.match(/(\d+(?:\.\d+)?)/);
      if (m) {
        this.updateTimer(parseFloat(m[1]), 45.0, false);
      }
    });

    // 2. Speedometer digits & 6-gear neon bar bridge
    this._observe("speed", this.el.speedVal, { childList: true }, () => {
      if (this.el.speedVal.querySelector(".speed-digits")) return;
      const raw = this.el.speedVal.textContent || "";
      const m = raw.match(/(\d+)/);
      if (m) {
        this.setSpeed(parseInt(m[1], 10));
      }
    });

    // 3. Best record mirror to Start Cover Medal & Game Over Poster
    this._observe("best", this.el.bestVal, { childList: true }, () => {
      const current = (this.el.bestVal.textContent || "").trim();
      if (!current || current === this._lastBestFormatted) return;
      const digits = current.replace(/[^\d]/g, "");
      if (digits) {
        this.setBestDistance(parseInt(digits, 10));
      }
    });

    // 4. Combo chip upgrade (`🔥 连吃 x5` -> `HEAT ×5` flame badge)
    this._observe("combo", this.el.comboChip, { childList: true }, () => {
      if (this.el.comboChip.querySelector(".combo-text")) return;
      const raw = this.el.comboChip.textContent || "";
      const m = raw.match(/[x×](\d+)/i);
      if (m) {
        this.updateCombo(parseInt(m[1], 10));
      }
    });

    // 5. Mute button emoji-to-vector-SVG bridge
    this._observe("mute", this.el.muteBtn, { childList: true }, () => {
      if (this.el.muteBtn.querySelector(".icon-sound-on")) return;
      const txt = (this.el.muteBtn.textContent || "").trim();
      if (txt === "🔇") this.setMuted(true);
      else if (txt === "🔊") this.setMuted(false);
    });

    // 6. Strip monochrome OS vehicle emoji prefix from `#vehicle-title`
    this._observe("vehicleTitle", this.el.vehicleTitle, { childList: true }, () => {
      const raw = this.el.vehicleTitle.textContent || "";
      const cleaned = raw.replace(/^[\u{1F3CE}\u{1F3CD}\u{FE0F}\s]+/u, "");
      if (cleaned !== raw) {
        this.el.vehicleTitle.textContent = cleaned;
        this._flushObserver("vehicleTitle");
      }
    });

    // 7. Non-overlapping rescue for rapid legacy `#time-deltas` writes
    if (this.el.timeDeltas && this.el.timeDeltasStage) {
      this._observe("deltas", this.el.timeDeltas, { childList: true }, (records) => {
        for (const rec of records) {
          for (const node of rec.addedNodes) {
            if (node.nodeType === 1 && node.classList.contains("delta-pop")) {
              const slot = DELTA_SLOTS[this._deltaSlotIdx % DELTA_SLOTS.length];
              this._deltaSlotIdx++;
              node.style.setProperty("--slot-x", `${slot.x}px`);
              node.style.setProperty("--slot-y", `${slot.y}px`);
              this.el.timeDeltasStage.appendChild(node);
            }
          }
        }
        this._flushObserver("deltas");
      });
    }

    // 8. Auto-classify 5 toast modes (`nearmiss`, `biome`, `food`, `vehicle`, `hit`)
    this._observe("toast", this.el.toastLayer, { childList: true }, (records) => {
      for (const rec of records) {
        for (const node of rec.addedNodes) {
          if (node.nodeType === 1 && node.classList.contains("action-toast") && !node.dataset.enhanced) {
            node.dataset.enhanced = "true";
            const extra = this._resolveToastClass(node.textContent || "", node.className);
            node.classList.add(extra);
          }
        }
      }
    });

    // 9. Clear low-time crimson vignette & transient toasts automatically when Start or Game Over opens
    this._observe(
      "gameover",
      this.el.gameoverScreen,
      { attributes: true, attributeFilter: ["class"] },
      () => {
        if (!this.el.gameoverScreen.classList.contains("hidden")) {
          this._setLowTimeAlert(false);
          this._clearTransientPopups();
        }
      }
    );

    this._observe(
      "start",
      this.el.startScreen,
      { attributes: true, attributeFilter: ["class"] },
      () => {
        if (!this.el.startScreen.classList.contains("hidden")) {
          this._setLowTimeAlert(false);
          this._clearTransientPopups();
        }
      }
    );
  }
}

export const ui = new GameUI();

export function createGameUI(options = {}) {
  return ui.bind(options);
}

if (typeof window !== "undefined") {
  window.__UI__ = ui;
}

export default GameUI;
