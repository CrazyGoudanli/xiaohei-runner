// Next-Gen Procedural Layered SFX & Dual-Vehicle Dynamic Engine Soundscape
// 100% Web Audio API synthesis (Multi-Oscillator, FM, Vocal Formants, Tube Saturation, Stereo Panning)
// Zero external audio assets, zero node leaks, click-free envelopes, shared AudioContext ready.

function clamp(val, min, max) {
  if (!Number.isFinite(val)) return min;
  return val < min ? min : val > max ? max : val;
}

function normalizePan(pan) {
  if (!Number.isFinite(pan)) return 0;
  // Gracefully accept either normalized [-1, 1] or world lane X coordinates (e.g. [-2.35, 2.35])
  const scaled = Math.abs(pan) > 1.05 ? pan / 2.45 : pan;
  return clamp(scaled, -1, 1);
}

export class SfxEngine {
  /**
   * @param {AudioContext|null} [sharedContext=null] Optional shared AudioContext (e.g. with MusicSequencer)
   */
  constructor(sharedContext = null) {
    this.ctx = null;
    this.muted = false;

    this._masterInput = null;
    this._masterGain = null;
    this._compressor = null;

    // Cached synthesis resources bound to current AudioContext
    this._buffers = {
      white: null,
      pink: null,
      brown: null,
    };
    this._curves = {
      warmTube: null,
      asymPulse: null,
    };
    this._waves = {
      vTwin: null,
      v8: null,
    };

    // Persistent dynamic vehicle engine graph state
    this._engine = null;
    this._revBoost = 0;
    this._lastSpeedNorm = 0;
    this._lastUrgentTime = 0;

    if (sharedContext) {
      this.setContext(sharedContext);
    }
  }

  // ==========================================================================
  // Context Sharing, Initialization & Master Bus Lifecycle
  // ==========================================================================

  /**
   * Attach an externally created AudioContext so SfxEngine and MusicSequencer share one clock & output.
   * @param {AudioContext} ctx
   * @returns {AudioContext|null}
   */
  setContext(ctx) {
    if (!ctx || this.ctx === ctx) return this.ctx;
    this._teardownEngineNow();
    this.ctx = ctx;
    this._setupMasterBus();
    this._buildSynthResources();
    return this.ctx;
  }

  /**
   * Returns the active AudioContext (creating it lazily if needed) for sharing with MusicSequencer.
   * @returns {AudioContext|null}
   */
  getContext() {
    if (!this.ctx) {
      if (typeof window === "undefined") return null;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this._setupMasterBus();
      this._buildSynthResources();
    }
    return this.ctx;
  }

  /**
   * Initializes and resumes the AudioContext on user gesture.
   * @returns {AudioContext|null}
   */
  init() {
    const ctx = this.getContext();
    if (!ctx) return null;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  /**
   * Smoothly mutes or unmutes all SFX & engine layers without clicks or pops.
   * @param {boolean} muted
   * @returns {boolean}
   */
  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.ctx && this._masterGain) {
      const now = this.ctx.currentTime;
      const target = this.muted ? 0.0001 : 0.9;
      this._masterGain.gain.cancelScheduledValues(now);
      this._masterGain.gain.setTargetAtTime(target, now, 0.018);
    }
    if (this.muted && this._engine) {
      this.stopEngine();
    }
    return this.muted;
  }

  /**
   * Toggles mute state and returns the new muted boolean.
   * @returns {boolean}
   */
  toggleMute() {
    return this.setMuted(!this.muted);
  }

  isMuted() {
    return this.muted;
  }

  _setupMasterBus() {
    if (!this.ctx) return;
    const ctx = this.ctx;

    const input = ctx.createGain();
    input.gain.value = 1.0;

    const masterGain = ctx.createGain();
    masterGain.gain.value = this.muted ? 0.0001 : 0.9;

    // Soft-knee dynamics limiter keeps layered impacts + engine roar punchy and distortion-free
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -7.5;
    comp.knee.value = 12;
    comp.ratio.value = 4.2;
    comp.attack.value = 0.003;
    comp.release.value = 0.14;

    input.connect(masterGain);
    masterGain.connect(comp);
    comp.connect(ctx.destination);

    this._masterInput = input;
    this._masterGain = masterGain;
    this._compressor = comp;
  }

  _buildSynthResources() {
    const ctx = this.ctx;
    if (!ctx) return;

    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 2.0);

    // 1. Pre-computed White, Pink (1/f airflow), and Brown (sub-rumble) Noise Buffers
    const whiteBuf = ctx.createBuffer(1, len, sr);
    const pinkBuf = ctx.createBuffer(1, len, sr);
    const brownBuf = ctx.createBuffer(1, len, sr);

    const wData = whiteBuf.getChannelData(0);
    const pData = pinkBuf.getChannelData(0);
    const bData = brownBuf.getChannelData(0);

    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    let brownLast = 0;

    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      wData[i] = white;

      // Paul Kellet pink noise filter
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      pData[i] = clamp((b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.13, -1, 1);
      b6 = white * 0.115926;

      // Leaky integrator brown noise
      brownLast = (brownLast + 0.024 * white) / 1.024;
      bData[i] = clamp(brownLast * 3.2, -1, 1);
    }

    this._buffers.white = whiteBuf;
    this._buffers.pink = pinkBuf;
    this._buffers.brown = brownBuf;

    // 2. Nonlinear WaveShaper Curves: Warm Tube Exhaust Drive & Asymmetric Pulse Shaper
    const curveN = 1024;
    const warmTube = new Float32Array(curveN);
    const asymPulse = new Float32Array(curveN);
    for (let i = 0; i < curveN; i++) {
      const x = (i * 2) / (curveN - 1) - 1;
      // Subtle asymmetric tube saturation adds muscular even + odd harmonics
      warmTube[i] = Math.tanh(x * 2.35 + 0.12) - Math.tanh(0.12);
      // Shapes sawtooth/sine into ~28% duty-cycle combustion pulse wave
      asymPulse[i] = Math.tanh((x - 0.36) * 7.5);
    }
    this._curves.warmTube = warmTube;
    this._curves.asymPulse = asymPulse;

    // 3. Custom PeriodicWaves for Harley 45-deg V-Twin & Cross-Plane V8
    const vTwinReal = new Float32Array([0, 0.25, -0.36, 0.22, -0.15, 0.08, -0.06, 0.04, -0.02]);
    const vTwinImag = new Float32Array([0, 1.0, 0.82, 0.55, 0.36, 0.24, 0.17, 0.11, 0.07]);
    this._waves.vTwin = ctx.createPeriodicWave(vTwinReal, vTwinImag);

    const v8Real = new Float32Array([0, 0.08, 0.24, -0.06, -0.2, 0.05, 0.14, 0, -0.1, 0, 0.06, 0, 0.04]);
    const v8Imag = new Float32Array([0, 0.52, 1.0, 0.44, 0.76, 0.28, 0.48, 0.16, 0.34, 0.1, 0.2, 0.06, 0.13]);
    this._waves.v8 = ctx.createPeriodicWave(v8Real, v8Imag);
  }

  // ==========================================================================
  // Zero-Leak Node Routing & Voice Primitives
  // ==========================================================================

  _canPlay(autoInit = true) {
    if (this.muted) return false;
    const ctx = autoInit ? this.init() : this.ctx;
    if (!ctx || !this._masterInput) return false;
    return true;
  }

  _connectOutput(sourceOut, pan = 0) {
    const ctx = this.ctx;
    const p = normalizePan(pan);
    if (ctx.createStereoPanner && Math.abs(p) > 0.005) {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(p, ctx.currentTime);
      sourceOut.connect(panner);
      panner.connect(this._masterInput);
      return panner;
    }
    sourceOut.connect(this._masterInput);
    return null;
  }

  _bindCleanup(primarySource, nodesToDisconnect) {
    primarySource.onended = () => {
      for (let i = 0; i < nodesToDisconnect.length; i++) {
        const n = nodesToDisconnect[i];
        if (n) {
          try {
            n.disconnect();
          } catch (_) {}
        }
      }
    };
  }

  _applyEnvelope(gainParam, t0, attack, hold, release, peakVol) {
    const safePeak = Math.max(0.0002, peakVol);
    const tAtk = t0 + Math.max(0.002, attack);
    const tHold = tAtk + Math.max(0, hold);
    const tEnd = tHold + Math.max(0.008, release);

    gainParam.setValueAtTime(0.0001, t0);
    gainParam.linearRampToValueAtTime(safePeak, tAtk);
    if (hold > 0) {
      gainParam.setValueAtTime(safePeak, tHold);
    }
    gainParam.exponentialRampToValueAtTime(0.0001, tEnd);
    gainParam.linearRampToValueAtTime(0.0, tEnd + 0.006);
    return tEnd + 0.012;
  }

  /**
   * Layered tonal / FM voice with optional filter sweep and stereo pan sweep.
   */
  _voice({
    freq = 440,
    endFreq = null,
    midFreq = null,
    midTimeRatio = 0.35,
    type = "triangle",
    periodicWave = null,
    attack = 0.006,
    hold = 0.0,
    release = 0.14,
    vol = 0.15,
    delay = 0,
    pan = 0,
    panEnd = null,
    fmRatio = 0,
    fmIndex = 0,
    fmEndIndex = null,
    filterType = null,
    filterFreq = 1800,
    filterEndFreq = null,
    filterQ = 1.2,
    drive = false,
  }) {
    if (!this._canPlay(false)) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + Math.max(0, delay);
    const totalDur = Math.max(0.015, attack + hold + release);

    const osc = ctx.createOscillator();
    if (periodicWave) {
      osc.setPeriodicWave(periodicWave);
    } else {
      osc.type = type;
    }

    const f0 = clamp(freq, 18, 18000);
    osc.frequency.setValueAtTime(f0, t0);
    if (midFreq !== null && endFreq !== null) {
      const tMid = t0 + totalDur * clamp(midTimeRatio, 0.05, 0.95);
      osc.frequency.exponentialRampToValueAtTime(clamp(midFreq, 18, 18000), tMid);
      osc.frequency.exponentialRampToValueAtTime(clamp(endFreq, 18, 18000), t0 + totalDur);
    } else if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(clamp(endFreq, 18, 18000), t0 + totalDur);
    }

    const nodes = [osc];
    let modOsc = null;

    if (fmRatio > 0 && fmIndex > 0) {
      modOsc = ctx.createOscillator();
      const modGain = ctx.createGain();
      modOsc.type = "sine";
      modOsc.frequency.setValueAtTime(clamp(f0 * fmRatio, 1, 20000), t0);
      if (endFreq !== null) {
        modOsc.frequency.exponentialRampToValueAtTime(
          clamp(endFreq * fmRatio, 1, 20000),
          t0 + totalDur
        );
      }
      modGain.gain.setValueAtTime(Math.max(0.01, fmIndex), t0);
      if (fmEndIndex !== null) {
        modGain.gain.exponentialRampToValueAtTime(Math.max(0.01, fmEndIndex), t0 + totalDur);
      }
      modOsc.connect(modGain);
      modGain.connect(osc.frequency);
      nodes.push(modOsc, modGain);
    }

    let chain = osc;

    if (drive && this._curves.warmTube) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = this._curves.warmTube;
      chain.connect(shaper);
      chain = shaper;
      nodes.push(shaper);
    }

    if (filterType) {
      const filt = ctx.createBiquadFilter();
      filt.type = filterType;
      filt.Q.setValueAtTime(filterQ, t0);
      filt.frequency.setValueAtTime(clamp(filterFreq, 25, 18000), t0);
      if (filterEndFreq !== null) {
        filt.frequency.exponentialRampToValueAtTime(
          clamp(filterEndFreq, 25, 18000),
          t0 + totalDur
        );
      }
      chain.connect(filt);
      chain = filt;
      nodes.push(filt);
    }

    const gain = ctx.createGain();
    const stopAt = this._applyEnvelope(gain.gain, t0, attack, hold, release, vol);
    chain.connect(gain);
    nodes.push(gain);

    if (ctx.createStereoPanner && (Math.abs(pan) > 0.005 || panEnd !== null)) {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(normalizePan(pan), t0);
      if (panEnd !== null) {
        panner.pan.linearRampToValueAtTime(normalizePan(panEnd), t0 + totalDur);
      }
      gain.connect(panner);
      panner.connect(this._masterInput);
      nodes.push(panner);
    } else {
      gain.connect(this._masterInput);
    }

    this._bindCleanup(osc, nodes);
    if (modOsc) {
      modOsc.start(t0);
      modOsc.stop(stopAt);
    }
    osc.start(t0);
    osc.stop(stopAt);
  }

  /**
   * Sculpted noise burst using pre-cached white / pink / brown noise buffers.
   */
  _noiseBurst({
    color = "pink",
    attack = 0.004,
    hold = 0.0,
    release = 0.14,
    vol = 0.14,
    delay = 0,
    filterType = "bandpass",
    filterFreq = 1400,
    filterMidFreq = null,
    filterEndFreq = null,
    filterQ = 1.4,
    pan = 0,
    panEnd = null,
    amFreq = 0,
    amDepth = 0,
  }) {
    if (!this._canPlay(false)) return;
    const ctx = this.ctx;
    const buf = this._buffers[color] || this._buffers.pink;
    if (!buf) return;

    const t0 = ctx.currentTime + Math.max(0, delay);
    const totalDur = Math.max(0.012, attack + hold + release);

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const maxOffset = Math.max(0.01, buf.duration - 0.35);
    const randOffset = Math.random() * maxOffset;

    const nodes = [src];
    let chain = src;

    if (filterType) {
      const filt = ctx.createBiquadFilter();
      filt.type = filterType;
      filt.Q.setValueAtTime(filterQ, t0);
      filt.frequency.setValueAtTime(clamp(filterFreq, 30, 18000), t0);
      if (filterMidFreq !== null && filterEndFreq !== null) {
        filt.frequency.exponentialRampToValueAtTime(
          clamp(filterMidFreq, 30, 18000),
          t0 + totalDur * 0.38
        );
        filt.frequency.exponentialRampToValueAtTime(
          clamp(filterEndFreq, 30, 18000),
          t0 + totalDur
        );
      } else if (filterEndFreq !== null) {
        filt.frequency.exponentialRampToValueAtTime(
          clamp(filterEndFreq, 30, 18000),
          t0 + totalDur
        );
      }
      chain.connect(filt);
      chain = filt;
      nodes.push(filt);
    }

    let lfo = null;
    if (amFreq > 0 && amDepth > 0) {
      const modBus = ctx.createGain();
      modBus.gain.setValueAtTime(1.0 - amDepth * 0.5, t0);
      lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.type = "sine";
      lfo.frequency.setValueAtTime(amFreq, t0);
      lfoGain.gain.setValueAtTime(amDepth * 0.5, t0);
      lfo.connect(lfoGain);
      lfoGain.connect(modBus.gain);
      chain.connect(modBus);
      chain = modBus;
      nodes.push(modBus, lfo, lfoGain);
    }

    const gain = ctx.createGain();
    const stopAt = this._applyEnvelope(gain.gain, t0, attack, hold, release, vol);
    chain.connect(gain);
    nodes.push(gain);

    if (ctx.createStereoPanner && (Math.abs(pan) > 0.005 || panEnd !== null)) {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(normalizePan(pan), t0);
      if (panEnd !== null) {
        panner.pan.linearRampToValueAtTime(normalizePan(panEnd), t0 + totalDur);
      }
      gain.connect(panner);
      panner.connect(this._masterInput);
      nodes.push(panner);
    } else {
      gain.connect(this._masterInput);
    }

    this._bindCleanup(src, nodes);
    if (lfo) {
      lfo.start(t0);
      lfo.stop(stopAt);
    }
    src.start(t0, randOffset);
    src.stop(stopAt);
  }

  // ==========================================================================
  // 1. Dual-Vehicle Dynamic Procedural Engine Soundscape
  //    - motorcycle: Harley 45-deg V-Twin Cruiser asymmetric rumble + throttle bark
  //    - car: High-RPM Multi-Harmonic V8 Roar + Turbocharger Whine & Blow-Off Swoosh
  // ==========================================================================

  _normalizeVehicleType(vehicleType) {
    if (!vehicleType || vehicleType === "none" || vehicleType === "foot") return "none";
    const v = String(vehicleType).toLowerCase();
    if (v.includes("car") || v.includes("sport") || v.includes("roadster")) return "car";
    if (v.includes("moto") || v.includes("bike") || v.includes("cruiser")) return "motorcycle";
    return "none";
  }

  _startEngineGraph(type, initialPan = 0) {
    if (!this.ctx || !this._masterInput || this.muted) return;
    if (this.ctx.state !== "running") return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const allNodes = [];
    const sources = [];

    const busGain = ctx.createGain();
    busGain.gain.setValueAtTime(0.0001, now);

    const bodyEq = ctx.createBiquadFilter();
    bodyEq.type = "peaking";
    bodyEq.frequency.setValueAtTime(type === "car" ? 260 : 128, now);
    bodyEq.Q.setValueAtTime(1.4, now);
    bodyEq.gain.setValueAtTime(type === "car" ? 4.0 : 5.5, now);

    const mainFilter = ctx.createBiquadFilter();
    mainFilter.type = "lowpass";
    mainFilter.Q.setValueAtTime(type === "car" ? 2.5 : 3.3, now);
    mainFilter.frequency.setValueAtTime(type === "car" ? 850 : 380, now);

    const shaper = ctx.createWaveShaper();
    shaper.curve = this._curves.warmTube;

    let panner = null;
    if (ctx.createStereoPanner) {
      panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(normalizePan(initialPan) * 0.72, now);
    }

    mainFilter.connect(bodyEq);
    bodyEq.connect(shaper);
    shaper.connect(busGain);
    if (panner) {
      busGain.connect(panner);
      panner.connect(this._masterInput);
      allNodes.push(panner);
    } else {
      busGain.connect(this._masterInput);
    }
    allNodes.push(mainFilter, bodyEq, shaper, busGain);

    const state = {
      type,
      busGain,
      mainFilter,
      panner,
      sources,
      allNodes,
      closing: false,
    };

    if (type === "motorcycle") {
      // Cylinder 1: Custom uneven V-Twin harmonic series
      const oscA = ctx.createOscillator();
      if (this._waves.vTwin) oscA.setPeriodicWave(this._waves.vTwin);
      else oscA.type = "sawtooth";
      oscA.frequency.setValueAtTime(52, now);
      const gainA = ctx.createGain();
      gainA.gain.setValueAtTime(0.46, now);
      oscA.connect(gainA);
      gainA.connect(mainFilter);

      // Cylinder 2: Asymmetric narrow-duty pulse wave (sawtooth -> asymPulse shaper)
      const oscB = ctx.createOscillator();
      oscB.type = "sawtooth";
      oscB.frequency.setValueAtTime(52 * 1.012, now);
      const pulseShaper = ctx.createWaveShaper();
      pulseShaper.curve = this._curves.asymPulse;
      const gainB = ctx.createGain();
      gainB.gain.setValueAtTime(0.36, now);
      oscB.connect(pulseShaper);
      pulseShaper.connect(gainB);
      gainB.connect(mainFilter);

      // Sub-camshaft half-speed firing thump (4-stroke uneven potato-potato cadence)
      const subOsc = ctx.createOscillator();
      subOsc.type = "triangle";
      subOsc.frequency.setValueAtTime(26, now);
      const subGain = ctx.createGain();
      subGain.gain.setValueAtTime(0.42, now);
      subOsc.connect(subGain);
      subGain.connect(mainFilter);

      // Combustion stroke lope modulator on filter cutoff + FM flutter
      const lopeOsc = ctx.createOscillator();
      lopeOsc.type = "sawtooth";
      lopeOsc.frequency.setValueAtTime(15, now);
      const lopeFilterDepth = ctx.createGain();
      lopeFilterDepth.gain.setValueAtTime(115, now);
      lopeOsc.connect(lopeFilterDepth);
      lopeFilterDepth.connect(mainFilter.frequency);

      oscA.start(now);
      oscB.start(now);
      subOsc.start(now);
      lopeOsc.start(now);

      sources.push(oscA, oscB, subOsc, lopeOsc);
      allNodes.push(oscA, gainA, oscB, pulseShaper, gainB, subOsc, subGain, lopeOsc, lopeFilterDepth);

      state.oscA = oscA;
      state.oscB = oscB;
      state.subOsc = subOsc;
      state.lopeOsc = lopeOsc;
      state.lopeFilterDepth = lopeFilterDepth;
    } else {
      // Exotic Roadster V8: Bank A (custom V8 periodic wave) + Bank B (detuned sawtooth) + Octave Harmonic + Turbo Whine
      const oscA = ctx.createOscillator();
      if (this._waves.v8) oscA.setPeriodicWave(this._waves.v8);
      else oscA.type = "sawtooth";
      oscA.frequency.setValueAtTime(98, now);
      const gainA = ctx.createGain();
      gainA.gain.setValueAtTime(0.44, now);
      oscA.connect(gainA);
      gainA.connect(mainFilter);

      const oscB = ctx.createOscillator();
      oscB.type = "sawtooth";
      oscB.frequency.setValueAtTime(98 * 1.008, now);
      const gainB = ctx.createGain();
      gainB.gain.setValueAtTime(0.32, now);
      oscB.connect(gainB);
      gainB.connect(mainFilter);

      // High-order V8 intake scream (2x + subtle fifth mechanical resonance)
      const oscHarm = ctx.createOscillator();
      oscHarm.type = "sawtooth";
      oscHarm.frequency.setValueAtTime(196, now);
      const harmGain = ctx.createGain();
      harmGain.gain.setValueAtTime(0.2, now);
      oscHarm.connect(harmGain);
      harmGain.connect(mainFilter);

      // Turbocharger compressor turbine whistle (bypasses lowpass slightly via dedicated high shelf / direct mix)
      const turboOsc = ctx.createOscillator();
      turboOsc.type = "sine";
      turboOsc.frequency.setValueAtTime(1650, now);
      const turboGain = ctx.createGain();
      turboGain.gain.setValueAtTime(0.022, now);
      turboOsc.connect(turboGain);
      turboGain.connect(busGain);

      oscA.start(now);
      oscB.start(now);
      oscHarm.start(now);
      turboOsc.start(now);

      sources.push(oscA, oscB, oscHarm, turboOsc);
      allNodes.push(oscA, gainA, oscB, gainB, oscHarm, harmGain, turboOsc, turboGain);

      state.oscA = oscA;
      state.oscB = oscB;
      state.oscHarm = oscHarm;
      state.turboOsc = turboOsc;
      state.turboGain = turboGain;
    }

    this._engine = state;
  }

  _fadeOutEngineState(engState, playTurboRelease = false) {
    if (!engState || engState.closing) return;
    engState.closing = true;

    if (playTurboRelease && engState.type === "car" && !this.muted) {
      this._playTurboBlowOff(0, 0.72);
    }

    if (!this.ctx) {
      this._disconnectEngineState(engState);
      return;
    }

    const now = this.ctx.currentTime;
    try {
      engState.busGain.gain.cancelScheduledValues(now);
      engState.busGain.gain.setValueAtTime(Math.max(0.0001, engState.busGain.gain.value), now);
      engState.busGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
      engState.busGain.gain.linearRampToValueAtTime(0.0, now + 0.095);

      if (engState.oscA) {
        engState.oscA.frequency.setTargetAtTime(
          engState.type === "car" ? 64 : 36,
          now,
          0.045
        );
      }
    } catch (_) {}

    const stopTime = now + 0.105;
    for (let i = 0; i < engState.sources.length; i++) {
      try {
        engState.sources[i].stop(stopTime);
      } catch (_) {}
    }

    if (engState.sources[0]) {
      engState.sources[0].onended = () => {
        this._disconnectEngineState(engState);
      };
    } else {
      this._disconnectEngineState(engState);
    }
  }

  _disconnectEngineState(engState) {
    if (!engState) return;
    for (let i = 0; i < engState.allNodes.length; i++) {
      try {
        engState.allNodes[i].disconnect();
      } catch (_) {}
    }
    engState.allNodes.length = 0;
    engState.sources.length = 0;
  }

  _teardownEngineNow() {
    if (!this._engine) return;
    const eng = this._engine;
    this._engine = null;
    for (let i = 0; i < eng.sources.length; i++) {
      try {
        eng.sources[i].stop();
      } catch (_) {}
    }
    this._disconnectEngineState(eng);
  }

  /**
   * Cleanly winds down and disconnects the continuous vehicle engine soundscape.
   */
  stopEngine() {
    if (!this._engine) return;
    const old = this._engine;
    this._engine = null;
    this._revBoost = 0;
    this._fadeOutEngineState(old, true);
  }

  /**
   * Frame-by-frame continuous engine updater.
   * Linearly scales engine pitch, harmonic scream, lope cadence, and filter cutoff with vehicle speed!
   * @param {number} dt Frame delta time in seconds
   * @param {number} speed Current forward speed (e.g. 15.5 .. 45+)
   * @param {string|null} vehicleType 'motorcycle' | 'car' | 'none' | null
   * @param {number} [lanePan=0] Stereo lane pan (-1..1 or world X)
   */
  updateEngine(dt = 0.016, speed = 25, vehicleType = "none", lanePan = 0) {
    const safeDt = clamp(dt, 0.001, 0.25);
    const normType = this._normalizeVehicleType(vehicleType);

    if (normType === "none" || this.muted) {
      if (this._engine) {
        this.stopEngine();
      }
      return;
    }

    const ctx = this.getContext();
    if (!ctx || ctx.state !== "running") return;

    const pan = normalizePan(lanePan);

    // Switch or boot vehicle engine architecture seamlessly
    if (!this._engine || this._engine.type !== normType) {
      if (this._engine) {
        const prev = this._engine;
        this._engine = null;
        this._fadeOutEngineState(prev, false);
      }
      this._startEngineGraph(normType, pan);
      this._revBoost = 0.65;
    }

    const eng = this._engine;
    if (!eng || eng.closing) return;

    // Decay transient throttle rev boost smoothly
    if (this._revBoost > 0) {
      this._revBoost = Math.max(0, this._revBoost - safeDt * 2.5);
    }

    // Linear speed ratio across gameplay range [14 .. 46], allowing linear headroom up to 1.45 for nitro/boosts
    const speedLinear = clamp(( (Number.isFinite(speed) ? speed : 25) - 14.0 ) / 30.0, 0.0, 1.45);
    const driveRatio = speedLinear + this._revBoost * 0.34;
    this._lastSpeedNorm = speedLinear;

    const now = ctx.currentTime;
    const tc = 0.036;

    if (eng.panner) {
      eng.panner.pan.setTargetAtTime(pan * 0.72, now, 0.04);
    }

    if (normType === "motorcycle") {
      // Harley V-Twin: Linear climb from deep 38 Hz idle chug -> 96 Hz highway thunder
      const baseHz = 38.0 + driveRatio * 48.0;
      const cutoffHz = 240.0 + driveRatio * 860.0;
      const lopeHz = 11.5 + driveRatio * 15.5;
      const targetGain = 0.135 + Math.min(0.065, driveRatio * 0.045);

      eng.oscA.frequency.setTargetAtTime(baseHz, now, tc);
      eng.oscB.frequency.setTargetAtTime(baseHz * 1.013, now, tc);
      eng.subOsc.frequency.setTargetAtTime(baseHz * 0.5, now, tc);
      eng.lopeOsc.frequency.setTargetAtTime(lopeHz, now, tc);
      eng.lopeFilterDepth.gain.setTargetAtTime(95 + driveRatio * 110, now, tc);
      eng.mainFilter.frequency.setTargetAtTime(cutoffHz, now, tc);
      eng.busGain.gain.setTargetAtTime(targetGain, now, 0.045);
    } else {
      // Exotic V8 Roadster: Linear climb from 72 Hz burble -> 208 Hz high-RPM shriek + Turbo spool
      const baseHz = 72.0 + driveRatio * 102.0;
      const cutoffHz = 540.0 + driveRatio * 2150.0;
      const turboHz = 1180.0 + driveRatio * 2100.0;
      const turboVol = 0.012 + clamp(driveRatio, 0, 1.3) * 0.024;
      const targetGain = 0.13 + Math.min(0.065, driveRatio * 0.042);

      eng.oscA.frequency.setTargetAtTime(baseHz, now, tc);
      eng.oscB.frequency.setTargetAtTime(baseHz * 1.008, now, tc);
      eng.oscHarm.frequency.setTargetAtTime(baseHz * 2.0, now, tc);
      eng.turboOsc.frequency.setTargetAtTime(turboHz, now, tc);
      eng.turboGain.gain.setTargetAtTime(turboVol, now, tc);
      eng.mainFilter.frequency.setTargetAtTime(cutoffHz, now, tc);
      eng.busGain.gain.setTargetAtTime(targetGain, now, 0.045);
    }
  }

  /**
   * Turbocharger Blow-off Valve ("Pssshhh-tutu-tu!") pressure release swoosh.
   */
  _playTurboBlowOff(pan = 0, intensity = 1.0) {
    if (!this._canPlay(false)) return;
    const p = normalizePan(pan);
    const scale = clamp(intensity, 0.3, 1.3);

    // Pressurized air release hiss + compressor surge flutter ("stu-tu-tu")
    this._noiseBurst({
      color: "white",
      attack: 0.006,
      hold: 0.035,
      release: 0.24,
      vol: 0.115 * scale,
      delay: 0.065,
      filterType: "bandpass",
      filterFreq: 4900,
      filterEndFreq: 1850,
      filterQ: 3.4,
      pan: p,
      panEnd: clamp(p * 0.5, -1, 1),
      amFreq: 25,
      amDepth: 0.62,
    });

    // High metallic valve whistle chirp
    this._voice({
      freq: 2950,
      endFreq: 1420,
      type: "sine",
      attack: 0.004,
      release: 0.13,
      vol: 0.045 * scale,
      delay: 0.06,
      pan: p,
    });
  }

  /**
   * Revs the active engine during aggressive lane changes or throttle blips!
   * - motorcycle: V-Twin throttle bark + exhaust deceleration pop
   * - car: High-RPM V8 downshift blip + Turbo Blow-off Valve Swoosh
   * @param {number} [pan=0] Stereo position (-1..1)
   * @param {string|null} [vehicleType=null] Optional explicit vehicle override
   */
  revEngine(pan = 0, vehicleType = null) {
    if (!this._canPlay(true)) return;
    const p = normalizePan(pan);
    this._revBoost = 1.0;

    const activeType =
      (vehicleType ? this._normalizeVehicleType(vehicleType) : null) ||
      (this._engine ? this._engine.type : "motorcycle");

    if (activeType === "car") {
      // Aggressive V8 throttle blip + intake snarl
      this._voice({
        freq: 122,
        midFreq: 265,
        endFreq: 148,
        midTimeRatio: 0.36,
        periodicWave: this._waves.v8,
        attack: 0.012,
        release: 0.24,
        vol: 0.13,
        pan: p,
        filterType: "lowpass",
        filterFreq: 900,
        filterEndFreq: 2600,
        filterQ: 2.2,
        drive: true,
      });
      // Signature Turbo Blow-off Valve Swoosh right as throttle lifts!
      this._playTurboBlowOff(p, 1.0);
    } else {
      // Harley V-Twin wrist-twist throttle roar
      this._voice({
        freq: 64,
        midFreq: 158,
        endFreq: 78,
        midTimeRatio: 0.38,
        periodicWave: this._waves.vTwin,
        attack: 0.014,
        release: 0.28,
        vol: 0.15,
        pan: p,
        filterType: "lowpass",
        filterFreq: 420,
        filterEndFreq: 1350,
        filterQ: 2.8,
        drive: true,
      });
      // Unburnt-fuel exhaust pipe decel pop ("brap-POP!")
      this._noiseBurst({
        color: "brown",
        attack: 0.003,
        release: 0.075,
        vol: 0.13,
        delay: 0.17,
        filterType: "bandpass",
        filterFreq: 320,
        filterEndFreq: 140,
        filterQ: 2.4,
        pan: p,
      });
    }
  }

  /**
   * Compatibility helper for mounting a vehicle pickup with heroic stinger + immediate engine roar.
   * @param {boolean|string} [vehicleOrIsCar=false]
   * @param {number} [pan=0]
   */
  playVehiclePickup(vehicleOrIsCar = false, pan = 0) {
    if (!this._canPlay(true)) return;
    const isCar =
      vehicleOrIsCar === true || this._normalizeVehicleType(vehicleOrIsCar) === "car";
    const p = normalizePan(pan);

    this.revEngine(p, isCar ? "car" : "motorcycle");

    // Heroic power-chord brassy stinger (A4 -> C#5 -> E5 -> A5)
    const notes = isCar ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25, 880];
    for (let i = 0; i < notes.length; i++) {
      this._voice({
        freq: notes[i],
        endFreq: i === 3 ? notes[i] * 1.015 : null,
        type: "sawtooth",
        attack: 0.008,
        hold: i === 3 ? 0.08 : 0.02,
        release: i === 3 ? 0.28 : 0.14,
        vol: i === 3 ? 0.13 : 0.095,
        delay: i * 0.055,
        pan: p,
        filterType: "lowpass",
        filterFreq: 2800,
        filterEndFreq: 1200,
      });
    }
  }

  /**
   * Legacy compatibility bridge if called via setVehicleEngine(active, isCar).
   */
  setVehicleEngine(active, isCar = false) {
    if (!active) {
      this.stopEngine();
    } else {
      this.init();
      this.updateEngine(0.016, isCar ? 39.5 : 35.0, isCar ? "car" : "motorcycle", 0);
    }
  }

  // ==========================================================================
  // 2. Tactile UI & Core Action Feedback Sound Effects
  // ==========================================================================

  /**
   * Crisp tactile dashboard / UI button click.
   */
  playUiClick(pan = 0) {
    if (!this._canPlay(true)) return;
    const p = normalizePan(pan);

    this._voice({
      freq: 1520,
      endFreq: 640,
      type: "triangle",
      attack: 0.002,
      release: 0.032,
      vol: 0.13,
      pan: p,
      fmRatio: 2.4,
      fmIndex: 180,
      fmEndIndex: 10,
    });
    this._noiseBurst({
      color: "white",
      attack: 0.001,
      release: 0.016,
      vol: 0.06,
      filterType: "highpass",
      filterFreq: 3200,
      pan: p,
    });
  }

  /**
   * "点火出发" Signature Sequence:
   * Crisp metallic key turn -> Dual starter crank -> Muscular engine combustion roar + open-road shimmer!
   */
  playIgnitionStart(pan = 0) {
    if (!this._canPlay(true)) return;
    const p = normalizePan(pan);

    // 1. Metallic key insert & ignition switch click-clack
    this._voice({
      freq: 2750,
      endFreq: 1820,
      type: "sine",
      attack: 0.001,
      release: 0.028,
      vol: 0.13,
      delay: 0.0,
      pan: p,
      fmRatio: 2.73,
      fmIndex: 620,
      fmEndIndex: 25,
    });
    this._voice({
      freq: 3480,
      endFreq: 2200,
      type: "sine",
      attack: 0.001,
      release: 0.035,
      vol: 0.15,
      delay: 0.048,
      pan: p,
      fmRatio: 3.14,
      fmIndex: 780,
      fmEndIndex: 30,
    });

    // 2. Starter motor compression cranks ("whir-chug, whir-chug")
    for (let c = 0; c < 2; c++) {
      const d = 0.085 + c * 0.085;
      this._voice({
        freq: 128 + c * 18,
        endFreq: 182 + c * 24,
        type: "sawtooth",
        attack: 0.008,
        release: 0.072,
        vol: 0.11,
        delay: d,
        pan: p,
        filterType: "bandpass",
        filterFreq: 520,
        filterQ: 2.4,
      });
    }

    // 3. Engine catches fire! Throaty V-engine roar surging up & settling
    this._voice({
      freq: 56,
      midFreq: 205,
      endFreq: 98,
      midTimeRatio: 0.34,
      periodicWave: this._waves.vTwin,
      attack: 0.02,
      hold: 0.12,
      release: 0.48,
      vol: 0.21,
      delay: 0.24,
      pan: p,
      filterType: "lowpass",
      filterFreq: 380,
      filterEndFreq: 1650,
      filterQ: 2.6,
      drive: true,
    });
    this._voice({
      freq: 112,
      midFreq: 410,
      endFreq: 196,
      midTimeRatio: 0.34,
      type: "sawtooth",
      attack: 0.025,
      release: 0.42,
      vol: 0.11,
      delay: 0.245,
      pan: p,
      filterType: "lowpass",
      filterFreq: 1900,
      filterEndFreq: 950,
    });

    // Exhaust combustion burst + brief launch tire grip chirp
    this._noiseBurst({
      color: "pink",
      attack: 0.012,
      release: 0.34,
      vol: 0.15,
      delay: 0.24,
      filterType: "bandpass",
      filterFreq: 460,
      filterEndFreq: 1150,
      filterQ: 1.5,
      pan: p,
    });

    // 4. Uplifting departure highway chime (G5 -> D6)
    this._voice({
      freq: 783.99,
      type: "triangle",
      attack: 0.008,
      release: 0.2,
      vol: 0.1,
      delay: 0.32,
      pan: -0.25,
      fmRatio: 2,
      fmIndex: 140,
      fmEndIndex: 10,
    });
    this._voice({
      freq: 1174.66,
      type: "triangle",
      attack: 0.008,
      release: 0.32,
      vol: 0.12,
      delay: 0.4,
      pan: 0.25,
      fmRatio: 2,
      fmIndex: 180,
      fmEndIndex: 12,
    });
  }

  /**
   * Razor-sharp aerodynamic wind cut with dynamic left-to-right / right-to-left stereo sweep.
   * @param {number} [dir=0] -1 for left switch, +1 for right switch
   */
  playLaneSwitch(dir = 0) {
    if (!this._canPlay(true)) return;
    const d = clamp(dir, -1, 1);
    const startPan = -d * 0.25;
    const endPan = d * 0.85;

    // Sweeping aerodynamic air-shear
    this._noiseBurst({
      color: "pink",
      attack: 0.008,
      hold: 0.02,
      release: 0.115,
      vol: 0.14,
      filterType: "bandpass",
      filterFreq: 720,
      filterMidFreq: 2550,
      filterEndFreq: 920,
      filterQ: 2.8,
      pan: startPan,
      panEnd: endPan,
    });

    // Crisp tonal dash whistle
    this._voice({
      freq: 295,
      endFreq: 590,
      type: "sine",
      attack: 0.006,
      release: 0.1,
      vol: 0.095,
      pan: startPan,
      panEnd: endPan,
      fmRatio: 1.5,
      fmIndex: 85,
      fmEndIndex: 8,
    });

    // If currently riding a vehicle, automatically trigger realistic lane-change throttle rev!
    if (this._engine && !this._engine.closing) {
      this.revEngine(endPan);
    }
  }

  /**
   * Springy push-off footstep + elastic upward pitch sweep + air whoosh.
   */
  playJump(pan = 0) {
    if (!this._canPlay(true)) return;
    const p = normalizePan(pan);

    // Asphalt sole push-off punch
    this._voice({
      freq: 148,
      endFreq: 58,
      type: "sine",
      attack: 0.003,
      release: 0.065,
      vol: 0.17,
      pan: p,
    });

    // Elastic kinetic upward spring
    this._voice({
      freq: 195,
      endFreq: 615,
      type: "triangle",
      attack: 0.008,
      release: 0.175,
      vol: 0.17,
      delay: 0.01,
      pan: p,
      fmRatio: 2.0,
      fmIndex: 110,
      fmEndIndex: 12,
    });

    // Sparkly upper octave lift + upward wind rush
    this._voice({
      freq: 410,
      endFreq: 860,
      type: "sine",
      attack: 0.01,
      release: 0.13,
      vol: 0.085,
      delay: 0.035,
      pan: p,
    });
    this._noiseBurst({
      color: "pink",
      attack: 0.01,
      release: 0.13,
      vol: 0.09,
      delay: 0.02,
      filterType: "bandpass",
      filterFreq: 950,
      filterEndFreq: 3200,
      filterQ: 1.8,
      pan: p,
    });
  }

  /**
   * Fast aerodynamic dive tuck + stylish jacket/sole sliding friction on asphalt!
   */
  playSlide(pan = 0) {
    if (!this._canPlay(true)) return;
    const p = normalizePan(pan);

    // Quick downward tuck swoosh
    this._voice({
      freq: 420,
      endFreq: 108,
      type: "triangle",
      attack: 0.005,
      release: 0.13,
      vol: 0.15,
      pan: p,
    });

    // Realistic fabric & shoe-edge asphalt slide friction
    this._noiseBurst({
      color: "pink",
      attack: 0.012,
      hold: 0.06,
      release: 0.21,
      vol: 0.15,
      delay: 0.022,
      filterType: "bandpass",
      filterFreq: 1850,
      filterEndFreq: 760,
      filterQ: 2.1,
      pan: p,
    });
    this._noiseBurst({
      color: "white",
      attack: 0.015,
      hold: 0.04,
      release: 0.17,
      vol: 0.055,
      delay: 0.03,
      filterType: "highpass",
      filterFreq: 3400,
      pan: p,
    });
  }

  // Alias for compatibility with rollOrFastDrop()
  playRoll(pan = 0) {
    this.playSlide(pan);
  }

  /**
   * Hyper-satisfying layered food pickup SFX:
   * - cola: Metallic pull-tab "PA-TA!" pop + effervescent carbonation fizz + refreshing ascending chime
   * - burger / wing: Crispy double-crunch bite + combo-ascending Major Triad bell arpeggio!
   * @param {string} [kind="burger"] 'cola' | 'burger' | 'wing'
   * @param {number} [combo=1] Consecutive food combo counter (pitch climbs musically!)
   * @param {number} [pan=0]
   */
  playFood(kind = "burger", combo = 1, pan = 0) {
    if (!this._canPlay(true)) return;
    const p = normalizePan(pan);
    const semitones = clamp((Number.isFinite(combo) ? combo : 1) - 1, 0, 12);
    const pitchMult = Math.pow(2, semitones / 12);

    if (kind === "cola") {
      // 1. Aluminum pull-tab "PA-TA!" open snap
      this._voice({
        freq: 3150,
        endFreq: 1900,
        type: "sine",
        attack: 0.001,
        release: 0.02,
        vol: 0.13,
        delay: 0.0,
        pan: p,
        fmRatio: 2.65,
        fmIndex: 750,
        fmEndIndex: 40,
      });
      // Pressurized can seal pop ("POP!")
      this._voice({
        freq: 1750,
        endFreq: 690,
        type: "triangle",
        attack: 0.001,
        release: 0.038,
        vol: 0.16,
        delay: 0.028,
        pan: p,
      });

      // 2. Effervescent soda bubbles fizzing ("Tssssss!")
      this._noiseBurst({
        color: "white",
        attack: 0.006,
        hold: 0.05,
        release: 0.23,
        vol: 0.115,
        delay: 0.034,
        filterType: "highpass",
        filterFreq: 4800,
        pan: p,
        amFreq: 38,
        amDepth: 0.45,
      });

      // 3. Refreshing crystal ascending reward interval (G5 -> D6 -> G6)
      const colaNotes = [783.99, 1174.66, 1567.98];
      for (let i = 0; i < colaNotes.length; i++) {
        this._voice({
          freq: colaNotes[i] * pitchMult,
          type: "sine",
          attack: 0.005,
          release: i === 2 ? 0.24 : 0.13,
          vol: i === 2 ? 0.15 : 0.125,
          delay: 0.055 + i * 0.06,
          pan: p,
          fmRatio: 2.0,
          fmIndex: 220,
          fmEndIndex: 12,
        });
      }
    } else {
      // 1. Crispy juicy double bite crunch (burger / roasted chicken wing)
      const isWing = kind === "wing" || kind === "chicken_wing" || kind === "turkey";
      this._noiseBurst({
        color: "white",
        attack: 0.002,
        release: 0.055,
        vol: 0.16,
        delay: 0.0,
        filterType: "bandpass",
        filterFreq: isWing ? 2350 : 1650,
        filterQ: 1.6,
        pan: p,
      });
      this._noiseBurst({
        color: "pink",
        attack: 0.002,
        release: 0.068,
        vol: 0.15,
        delay: 0.042,
        filterType: "bandpass",
        filterFreq: isWing ? 2850 : 2050,
        filterQ: 1.9,
        pan: p,
      });
      // Juicy bite body thump
      this._voice({
        freq: 220,
        endFreq: 92,
        type: "sine",
        attack: 0.003,
        release: 0.075,
        vol: 0.13,
        delay: 0.005,
        pan: p,
      });

      // 2. Brilliant Major Triad Arpeggio Chime (C5 -> E5 -> G5 -> C6), transposing up with combo!
      const triad = [523.25, 659.25, 783.99, 1046.5];
      const count = combo >= 3 ? 4 : 3;
      for (let i = 0; i < count; i++) {
        const isTop = i === count - 1;
        const nFreq = triad[i] * pitchMult;
        this._voice({
          freq: nFreq,
          endFreq: isTop ? nFreq * 1.008 : null,
          type: "triangle",
          attack: 0.005,
          release: isTop ? 0.24 : 0.12,
          vol: isTop ? 0.165 : 0.135,
          delay: 0.03 + i * 0.055,
          pan: clamp(p + (i - 1.5) * 0.12, -1, 1),
          fmRatio: 2.0,
          fmIndex: 175,
          fmEndIndex: 10,
        });
      }
    }
  }

  /**
   * Extreme close-call Near-Miss feedback:
   * High-speed stereo Doppler pass-by whoosh + electric arc bonus sparkle chime!
   * @param {number} [pan=0] Relative lateral side of the bypassed hazard (-1..1)
   */
  playNearMiss(pan = 0) {
    if (!this._canPlay(true)) return;
    const p = normalizePan(pan) || (Math.random() < 0.5 ? -0.65 : 0.65);
    const exitPan = clamp(-p * 0.45, -1, 1);

    // 1. Relativistic Doppler airflow pass-by (pitch & formant peak at apex, then drop steeply)
    this._noiseBurst({
      color: "pink",
      attack: 0.075,
      hold: 0.015,
      release: 0.19,
      vol: 0.17,
      filterType: "bandpass",
      filterFreq: 520,
      filterMidFreq: 2650,
      filterEndFreq: 380,
      filterQ: 3.1,
      pan: p,
      panEnd: exitPan,
    });
    this._voice({
      freq: 560,
      midFreq: 740,
      endFreq: 255,
      midTimeRatio: 0.3,
      type: "sawtooth",
      attack: 0.065,
      release: 0.21,
      vol: 0.085,
      pan: p,
      panEnd: exitPan,
      filterType: "lowpass",
      filterFreq: 1800,
      filterEndFreq: 480,
    });

    // 2. Electric arc zap + diamond bonus flash (E6 -> B6 -> E7)
    this._voice({
      freq: 2150,
      endFreq: 980,
      type: "sawtooth",
      attack: 0.002,
      release: 0.065,
      vol: 0.085,
      delay: 0.055,
      pan: p * 0.5,
      fmRatio: 1.414,
      fmIndex: 920,
      fmEndIndex: 60,
    });

    const sparkNotes = [1318.51, 1975.53, 2637.02];
    for (let i = 0; i < sparkNotes.length; i++) {
      this._voice({
        freq: sparkNotes[i],
        type: "sine",
        attack: 0.003,
        release: i === 2 ? 0.22 : 0.1,
        vol: 0.115,
        delay: 0.06 + i * 0.042,
        pan: clamp(p * 0.4 + (i - 1) * 0.2, -1, 1),
        fmRatio: 3.0,
        fmIndex: 240,
        fmEndIndex: 8,
      });
    }
  }

  /**
   * Invincible Vehicle Smash:
   * Sub-bass chassis slam + FM metallic shatter & flying debris + bright bonus score ding!
   * @param {number} [pan=0]
   */
  playSmash(pan = 0) {
    if (!this._canPlay(true)) return;
    const p = normalizePan(pan);

    // 1. Chest-thumping sub-bass impact tremor
    this._voice({
      freq: 145,
      endFreq: 34,
      type: "sine",
      attack: 0.003,
      hold: 0.03,
      release: 0.24,
      vol: 0.26,
      pan: p * 0.5,
      drive: true,
    });
    this._noiseBurst({
      color: "brown",
      attack: 0.003,
      release: 0.22,
      vol: 0.22,
      filterType: "lowpass",
      filterFreq: 360,
      filterEndFreq: 95,
      filterQ: 1.4,
      pan: p * 0.5,
    });

    // 2. Metallic crunch & stereo-scattered flying debris shards
    this._voice({
      freq: 460,
      endFreq: 185,
      type: "square",
      attack: 0.002,
      release: 0.16,
      vol: 0.12,
      delay: 0.008,
      pan: p,
      fmRatio: 2.37,
      fmIndex: 860,
      fmEndIndex: 45,
      filterType: "bandpass",
      filterFreq: 1450,
      filterQ: 1.8,
    });

    const shardPans = [clamp(p - 0.55, -1, 1), clamp(p + 0.6, -1, 1), clamp(-p * 0.7, -1, 1)];
    const shardFreqs = [1820, 2460, 1540];
    for (let s = 0; s < 3; s++) {
      const d = 0.032 + s * 0.048;
      this._voice({
        freq: shardFreqs[s],
        endFreq: shardFreqs[s] * 0.68,
        type: "triangle",
        attack: 0.001,
        release: 0.085,
        vol: 0.085,
        delay: d,
        pan: shardPans[s],
        fmRatio: 2.71,
        fmIndex: 540,
        fmEndIndex: 20,
      });
      this._noiseBurst({
        color: "white",
        attack: 0.002,
        release: 0.09,
        vol: 0.085,
        delay: d,
        filterType: "bandpass",
        filterFreq: 2600 - s * 400,
        filterQ: 2.2,
        pan: shardPans[s],
      });
    }

    // 3. Crisp "+15m" score reward bell ding (A5 -> E6)
    this._voice({
      freq: 880,
      type: "sine",
      attack: 0.004,
      release: 0.14,
      vol: 0.13,
      delay: 0.055,
      pan: p * 0.3,
      fmRatio: 2.0,
      fmIndex: 180,
      fmEndIndex: 10,
    });
    this._voice({
      freq: 1318.51,
      type: "sine",
      attack: 0.004,
      release: 0.24,
      vol: 0.15,
      delay: 0.105,
      pan: p * 0.3,
      fmRatio: 2.0,
      fmIndex: 210,
      fmEndIndex: 8,
    });
  }

  /**
   * Distinct hazard collision soundscapes:
   * - dog: Menacing throat growl + ferocious double vocal-formant bark!
   * - cat: Startled street-cat sharp hiss + angry vibrato nasal yowl!
   * - pothole / barrier / high_barrier: Heavy pit/chassis thud + gravel spray + off-balance stumble slide!
   * @param {string} [hazardKind="pothole"]
   * @param {number} [pan=0]
   */
  playHit(hazardKind = "pothole", pan = 0) {
    if (!this._canPlay(true)) return;
    const p = normalizePan(pan);
    const kind = String(hazardKind || "pothole").toLowerCase();

    if (kind === "dog") {
      // Low guttural vocal-fry snarl bed
      this._voice({
        freq: 86,
        endFreq: 68,
        type: "sawtooth",
        attack: 0.015,
        hold: 0.16,
        release: 0.18,
        vol: 0.16,
        pan: p,
        fmRatio: 0.34, // ~29 Hz throat growl rattle
        fmIndex: 42,
        filterType: "bandpass",
        filterFreq: 420,
        filterQ: 2.2,
        drive: true,
      });

      // Double ferocious big-dog bark ("WOOF! WOOF!") with vocal-tract formant filtering
      for (let b = 0; b < 2; b++) {
        const d = 0.015 + b * 0.155;
        const startF = b === 0 ? 235 : 258;
        const peakF = b === 0 ? 285 : 308;
        const endF = b === 0 ? 115 : 102;

        // Formant 1 (chest/throat resonance ~540 Hz)
        this._voice({
          freq: startF,
          midFreq: peakF,
          endFreq: endF,
          midTimeRatio: 0.22,
          type: "sawtooth",
          attack: 0.008,
          release: 0.135,
          vol: 0.21,
          delay: d,
          pan: p,
          filterType: "bandpass",
          filterFreq: 620,
          filterEndFreq: 380,
          filterQ: 2.4,
          drive: true,
        });
        // Formant 2 (snapping jaw bite ~1250 Hz) + breath burst
        this._voice({
          freq: startF,
          midFreq: peakF,
          endFreq: endF,
          midTimeRatio: 0.22,
          type: "sawtooth",
          attack: 0.006,
          release: 0.11,
          vol: 0.13,
          delay: d,
          pan: p,
          filterType: "bandpass",
          filterFreq: 1280,
          filterEndFreq: 820,
          filterQ: 3.0,
        });
        this._noiseBurst({
          color: "pink",
          attack: 0.004,
          release: 0.1,
          vol: 0.14,
          delay: d,
          filterType: "bandpass",
          filterFreq: 950,
          filterQ: 1.8,
          pan: p,
        });
      }
    } else if (kind === "cat") {
      // 1. Sharp startled feline dental hiss ("KSSSS!")
      this._noiseBurst({
        color: "white",
        attack: 0.004,
        hold: 0.03,
        release: 0.095,
        vol: 0.13,
        delay: 0.0,
        filterType: "bandpass",
        filterFreq: 4600,
        filterEndFreq: 3200,
        filterQ: 1.8,
        pan: p,
      });

      // 2. Angry street-cat screeching yowl ("MREEEOOWW!") with nasal formant & fast feline vibrato
      if (this.ctx) {
        const ctx = this.ctx;
        const t0 = ctx.currentTime + 0.025;
        const dur = 0.36;

        const osc = ctx.createOscillator();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(640, t0);
        osc.frequency.exponentialRampToValueAtTime(1390, t0 + 0.11);
        osc.frequency.exponentialRampToValueAtTime(1180, t0 + 0.21);
        osc.frequency.exponentialRampToValueAtTime(470, t0 + dur);

        const vib = ctx.createOscillator();
        const vibGain = ctx.createGain();
        vib.type = "sine";
        vib.frequency.setValueAtTime(22, t0);
        vibGain.gain.setValueAtTime(48, t0);
        vib.connect(vibGain);
        vibGain.connect(osc.frequency);

        const formant = ctx.createBiquadFilter();
        formant.type = "bandpass";
        formant.Q.setValueAtTime(3.8, t0);
        formant.frequency.setValueAtTime(920, t0);
        formant.frequency.exponentialRampToValueAtTime(1750, t0 + 0.12);
        formant.frequency.exponentialRampToValueAtTime(780, t0 + dur);

        const gain = ctx.createGain();
        const stopAt = this._applyEnvelope(gain.gain, t0, 0.012, 0.08, 0.26, 0.2);

        osc.connect(formant);
        formant.connect(gain);
        const panner = this._connectOutput(gain, p);

        this._bindCleanup(osc, [osc, vib, vibGain, formant, gain, panner]);
        vib.start(t0);
        vib.stop(stopAt);
        osc.start(t0);
        osc.stop(stopAt);
      }
    } else {
      // Heavy pothole / road barrier / high_barrier impact thud + gravel spray
      const isBarrier = kind.includes("barrier");
      this._voice({
        freq: isBarrier ? 185 : 148,
        endFreq: 40,
        type: "sine",
        attack: 0.003,
        hold: 0.025,
        release: 0.22,
        vol: 0.25,
        pan: p,
        drive: true,
      });
      if (isBarrier) {
        // Hollow construction plank/steel knock
        this._voice({
          freq: 365,
          endFreq: 145,
          type: "triangle",
          attack: 0.002,
          release: 0.11,
          vol: 0.15,
          pan: p,
          fmRatio: 1.72,
          fmIndex: 220,
          fmEndIndex: 15,
        });
      }
      this._noiseBurst({
        color: "brown",
        attack: 0.003,
        release: 0.22,
        vol: 0.22,
        filterType: "lowpass",
        filterFreq: 340,
        filterEndFreq: 95,
        pan: p,
      });

      // Flying gravel & asphalt pebble spray
      for (let g = 0; g < 3; g++) {
        this._noiseBurst({
          color: "white",
          attack: 0.003,
          release: 0.085 + g * 0.03,
          vol: 0.095 - g * 0.02,
          delay: 0.025 + g * 0.045,
          filterType: "bandpass",
          filterFreq: 2100 + g * 650,
          filterQ: 2.0,
          pan: clamp(p + (g - 1) * 0.45, -1, 1),
        });
      }
    }

    // Shared off-balance stumble downward wobble slide
    this._voice({
      freq: 275,
      endFreq: 88,
      type: "triangle",
      attack: 0.01,
      release: 0.28,
      vol: 0.16,
      delay: 0.055,
      pan: p,
      fmRatio: 0.06,
      fmIndex: 18,
    });
  }

  /**
   * Scenic Highway Checkpoint / Biome Unlock Broadcast Chord!
   * Crisp FM radio cue pip + panoramic wide-stereo Cmaj9 sun-drenched synth chord swell.
   */
  playBiomeUnlock() {
    if (!this._canPlay(true)) return;

    // Radio broadcast checkpoint cue pip
    this._voice({
      freq: 1046.5,
      type: "sine",
      attack: 0.003,
      release: 0.065,
      vol: 0.1,
      delay: 0.0,
      pan: 0,
    });

    // Panoramic highway check-in chord arpeggio (C5 -> G5 -> B5 -> D6 -> E6)
    const chord = [523.25, 783.99, 987.77, 1174.66, 1318.51];
    const pans = [-0.55, 0.55, -0.35, 0.4, 0.0];

    for (let i = 0; i < chord.length; i++) {
      const d = 0.055 + i * 0.065;
      // Warm analog synth pad layer
      this._voice({
        freq: chord[i],
        endFreq: chord[i] * 1.003,
        type: "sawtooth",
        attack: 0.02,
        hold: 0.12,
        release: 0.48,
        vol: 0.08,
        delay: d,
        pan: pans[i],
        filterType: "lowpass",
        filterFreq: 2900,
        filterEndFreq: 1100,
        filterQ: 1.3,
      });
      // Sparkling bell chime attack
      this._voice({
        freq: chord[i],
        type: "sine",
        attack: 0.004,
        release: 0.34,
        vol: 0.095,
        delay: d,
        pan: -pans[i] * 0.6,
        fmRatio: 2.0,
        fmIndex: 150,
        fmEndIndex: 8,
      });
    }
  }

  /**
   * Final 10-Second Countdown Urgency:
   * Visceral low-end "LUB-DUB" heartbeat pulse + crisp mechanical stopwatch tick-tock!
   */
  playUrgentHeartbeat() {
    if (!this._canPlay(true)) return;
    const now = this.ctx.currentTime;
    if (now - this._lastUrgentTime < 0.12) return;
    this._lastUrgentTime = now;

    // 1. Visceral Heartbeat: "LUB" (0.00s) -> "DUB" (0.17s)
    this._voice({
      freq: 76,
      endFreq: 36,
      type: "sine",
      attack: 0.008,
      hold: 0.025,
      release: 0.12,
      vol: 0.22,
      delay: 0.0,
      drive: true,
    });
    this._voice({
      freq: 92,
      endFreq: 44,
      type: "sine",
      attack: 0.006,
      hold: 0.02,
      release: 0.105,
      vol: 0.18,
      delay: 0.17,
      drive: true,
    });

    // 2. Precision mechanical stopwatch escapement "TICK" (0.00s) & subtle half-second "tock" (0.48s)
    this._voice({
      freq: 2480,
      endFreq: 1850,
      type: "sine",
      attack: 0.001,
      release: 0.032,
      vol: 0.095,
      delay: 0.0,
      pan: -0.22,
      fmRatio: 2.8,
      fmIndex: 380,
      fmEndIndex: 15,
    });
    this._noiseBurst({
      color: "white",
      attack: 0.001,
      release: 0.015,
      vol: 0.05,
      delay: 0.0,
      filterType: "highpass",
      filterFreq: 3800,
      pan: -0.22,
    });

    this._voice({
      freq: 1960,
      endFreq: 1480,
      type: "sine",
      attack: 0.001,
      release: 0.028,
      vol: 0.065,
      delay: 0.48,
      pan: 0.22,
      fmRatio: 2.8,
      fmIndex: 260,
      fmEndIndex: 12,
    });
  }

  // Legacy alias for game.js compatibility
  playUrgentTick() {
    this.playUrgentHeartbeat();
  }

  /**
   * Time-Up Finale:
   * Tire brake skid & drivetrain coast-down stop, followed by a Triumphant Synth-Brass Fanfare
   * when breaking a new distance record (or a warm sunset road-trip cadence otherwise)!
   * @param {boolean} [isNewRecord=false]
   */
  playGameOver(isNewRecord = false) {
    this.stopEngine();
    if (!this._canPlay(true)) return;

    // 1. Tire brake screech + asphalt decelerating slide & drivetrain coast-down
    this._noiseBurst({
      color: "pink",
      attack: 0.02,
      hold: 0.14,
      release: 0.42,
      vol: 0.15,
      delay: 0.0,
      filterType: "bandpass",
      filterFreq: 1480,
      filterEndFreq: 420,
      filterQ: 3.6,
      pan: -0.15,
      panEnd: 0.15,
    });
    this._voice({
      freq: 310,
      endFreq: 68,
      type: "sawtooth",
      attack: 0.015,
      release: 0.48,
      vol: 0.11,
      delay: 0.0,
      filterType: "lowpass",
      filterFreq: 920,
      filterEndFreq: 180,
    });

    if (isNewRecord) {
      // 2A. NEW RECORD: Triumphant Polyphonic Synth-Brass Fanfare! (C5 -> E5 -> G5 -> Grand C-Major Brass Chord!)
      const fanfareLead = [
        { f: 523.25, d: 0.36, hold: 0.06, rel: 0.1 },
        { f: 659.25, d: 0.48, hold: 0.06, rel: 0.1 },
        { f: 783.99, d: 0.60, hold: 0.07, rel: 0.11 },
      ];

      for (const n of fanfareLead) {
        this._playSynthBrassNote(n.f, n.d, n.hold, n.rel, 0.125, 0);
      }

      // Heroic sustained final brass chord (C4, G4, E5, G5, C6)
      const grandChord = [
        { f: 261.63, vol: 0.11, pan: 0.0 },
        { f: 392.00, vol: 0.095, pan: -0.45 },
        { f: 659.25, vol: 0.105, pan: 0.45 },
        { f: 783.99, vol: 0.105, pan: -0.25 },
        { f: 1046.50, vol: 0.13, pan: 0.2 },
      ];
      for (const cn of grandChord) {
        this._playSynthBrassNote(cn.f, 0.74, 0.32, 0.58, cn.vol, cn.pan);
      }

      // Celebratory high sparkle chime on chord impact
      this._voice({
        freq: 2093.0,
        type: "sine",
        attack: 0.005,
        release: 0.55,
        vol: 0.09,
        delay: 0.75,
        fmRatio: 2.0,
        fmIndex: 280,
        fmEndIndex: 10,
      });
    } else {
      // 2B. Standard Finish: Warm sunset road-trip coast-down cadence (A4 -> G4 -> F4 -> E4/C4)
      const notes = [
        { f: 440.0, end: 415.3, d: 0.34, dur: 0.18, pan: -0.2 },
        { f: 392.0, end: 369.99, d: 0.51, dur: 0.18, pan: 0.2 },
        { f: 349.23, end: 329.63, d: 0.68, dur: 0.2, pan: -0.15 },
        { f: 329.63, end: 261.63, d: 0.87, dur: 0.46, pan: 0.0 },
      ];
      for (const n of notes) {
        this._voice({
          freq: n.f,
          endFreq: n.end,
          type: "triangle",
          attack: 0.012,
          release: n.dur,
          vol: 0.145,
          delay: n.d,
          pan: n.pan,
          fmRatio: 2.0,
          fmIndex: 75,
          fmEndIndex: 8,
        });
      }
    }
  }

  /**
   * Classic dual-detuned sawtooth Synth-Brass voice with brassy filter-envelope "blat" swell.
   */
  _playSynthBrassNote(freq, delay, hold, release, vol, pan = 0) {
    if (!this._canPlay(false)) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const atk = 0.022;
    const totalDur = atk + hold + release;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = "sawtooth";
    osc2.type = "sawtooth";
    osc1.frequency.setValueAtTime(freq * 0.997, t0);
    osc2.frequency.setValueAtTime(freq * 1.004, t0);

    // Brassy filter envelope snaps open from 320 Hz -> 3400 Hz -> settles to warm 1850 Hz
    const filt = ctx.createBiquadFilter();
    filt.type = "lowpass";
    filt.Q.setValueAtTime(1.8, t0);
    filt.frequency.setValueAtTime(320, t0);
    filt.frequency.exponentialRampToValueAtTime(3400, t0 + atk + 0.018);
    filt.frequency.exponentialRampToValueAtTime(1650, t0 + totalDur);

    const gain = ctx.createGain();
    const stopAt = this._applyEnvelope(gain.gain, t0, atk, hold, release, vol);

    osc1.connect(filt);
    osc2.connect(filt);
    filt.connect(gain);
    const panner = this._connectOutput(gain, pan);

    this._bindCleanup(osc1, [osc1, osc2, filt, gain, panner]);
    osc1.start(t0);
    osc2.start(t0);
    osc1.stop(stopAt);
    osc2.stop(stopAt);
  }

  /**
   * Releases all engine nodes and master bus connections cleanly.
   */
  dispose() {
    this._teardownEngineNow();
    for (const node of [this._masterInput, this._masterGain, this._compressor]) {
      if (node) {
        try {
          node.disconnect();
        } catch (_) {}
      }
    }
    this._masterInput = null;
    this._masterGain = null;
    this._compressor = null;
  }
}

export default SfxEngine;
