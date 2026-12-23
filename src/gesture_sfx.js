// Procedural Motion Gesture Foley & Haptic Audio Engine (GTA Vice Cyber-Optic Edition)
// 100% Web Audio API synthesis — zero external audio assets, zero node leaks,
// click-free envelopes, shared AudioContext & headless-Chrome safe.

const MAX_PEAK_GAIN = 0.22;

function clamp(val, min, max) {
  if (!Number.isFinite(val)) return min;
  return val < min ? min : val > max ? max : val;
}

function nowMs() {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export class GestureSfx {
  /**
   * @param {() => (AudioContext|null)} getContextFn Function returning the shared AudioContext
   * @param {() => boolean} [isMutedFn=() => false] Function returning boolean mute state
   */
  constructor(getContextFn, isMutedFn = () => false) {
    this._getContextFn =
      typeof getContextFn === "function" ? getContextFn : () => getContextFn || null;
    this._isMutedFn =
      typeof isMutedFn === "function" ? isMutedFn : () => Boolean(isMutedFn);

    // Per-AudioContext cached noise AudioBuffers (pure sample buffers, zero persistent graph nodes)
    this._bufferCache = new WeakMap();
    this._resumeToken = 0;
  }

  // ==========================================================================
  // Public Motion Gesture Foley & Cyber-Optic Haptic Cues
  // ==========================================================================

  /**
   * Futuristic GTA Vice cyber-optic activation chime:
   * crisp dual-oscillator rising perfect fifth + airy bandpass shimmer (~220ms).
   */
  playCamBoot() {
    this._dispatch(true, (ctx) => this._synthCamBoot(ctx));
  }

  /**
   * Soft power-down descend blip (~140ms).
   */
  playCamOff() {
    this._dispatch(true, (ctx) => this._synthCamOff(ctx));
  }

  /**
   * Subtle warm holographic target-lock tick (~90ms, soft sine harmonic ping)
   * when the player's hand locks into tracking view.
   */
  playHandLocked() {
    this._dispatch(false, (ctx) => this._synthHandLocked(ctx));
  }

  /**
   * Tactile air-swipe confirmation transient (~110ms) tailored per direction:
   * - "up":    bright upward pitch-swept air whoosh + high-tech crystalline transient (pan 0)
   * - "down":  punchy downward filter-swept zip + tight sub thump (pan 0)
   * - "left":  crisp stereo-panned (pan = -0.68) aerodynamic snap-whoosh
   * - "right": crisp stereo-panned (pan = +0.68) aerodynamic snap-whoosh
   *
   * @param {"up"|"down"|"left"|"right"|string|number} dir
   */
  playGestureTrigger(dir) {
    const normalized = this._normalizeDirection(dir);
    this._dispatch(false, (ctx) => this._synthGestureTrigger(ctx, normalized));
  }

  // ==========================================================================
  // Synthesis Implementations (Tasteful Headroom: Composite Peak Gain <= 0.22)
  // ==========================================================================

  _synthCamBoot(ctx) {
    // 1. Precision optical iris wake micro-chirp (0ms -> 34ms)
    this._playTone(ctx, {
      type: "sine",
      freq: 1320,
      endFreq: 2640,
      attack: 0.002,
      hold: 0.004,
      release: 0.028,
      vol: 0.036,
      pan: 0,
    });

    // 2a. Dual-oscillator Rising Fifth — Root voice (C5 -> D5 glide + warm sustain, ~216ms)
    this._playTone(ctx, {
      type: "triangle",
      freq: 523.25,
      midFreq: 587.33,
      midTimeRatio: 0.22,
      endFreq: 587.33,
      attack: 0.008,
      hold: 0.044,
      release: 0.156,
      vol: 0.072,
      delay: 0,
      pan: -0.14,
      filterType: "lowpass",
      filterFreq: 1500,
      filterEndFreq: 5800,
      filterQ: 1.5,
    });

    // 2b. Dual-oscillator Rising Fifth — Perfect Fifth upper voice (A5 = 880 Hz, 3:2 ratio, ~222ms end)
    this._playTone(ctx, {
      type: "sine",
      freq: 874.0,
      midFreq: 880.0,
      midTimeRatio: 0.18,
      endFreq: 882.5,
      attack: 0.012,
      hold: 0.040,
      release: 0.126,
      vol: 0.068,
      delay: 0.032,
      pan: 0.14,
      fmRatio: 2.0,
      fmIndex: 22,
      fmEndIndex: 1.2,
    });

    // 3. Airy cyber-optic bandpass shimmer halo (+10ms -> 222ms)
    this._playNoise(ctx, {
      color: "white",
      attack: 0.024,
      hold: 0.026,
      release: 0.150,
      vol: 0.038,
      delay: 0.010,
      pan: 0,
      filterType: "bandpass",
      filterFreq: 2200,
      filterEndFreq: 6800,
      filterQ: 3.0,
    });
  }

  _synthCamOff(ctx) {
    // 1a. Smooth optical sensor power-down descend (G5 -> E4, ~140ms)
    this._playTone(ctx, {
      type: "sine",
      freq: 783.99,
      endFreq: 329.63,
      attack: 0.005,
      hold: 0.010,
      release: 0.115,
      vol: 0.098,
      pan: 0,
    });

    // 1b. Warm closing-filter sub-fifth body (C5 -> A3, ~136ms)
    this._playTone(ctx, {
      type: "triangle",
      freq: 523.25,
      endFreq: 220.0,
      attack: 0.005,
      hold: 0.008,
      release: 0.115,
      vol: 0.052,
      pan: 0,
      filterType: "lowpass",
      filterFreq: 3400,
      filterEndFreq: 460,
      filterQ: 1.15,
    });

    // 2. Soft shutter settle whisper (0ms -> 84ms)
    this._playNoise(ctx, {
      color: "pink",
      attack: 0.004,
      hold: 0.006,
      release: 0.074,
      vol: 0.026,
      pan: 0,
      filterType: "bandpass",
      filterFreq: 2300,
      filterEndFreq: 620,
      filterQ: 2.0,
    });
  }

  _synthHandLocked(ctx) {
    // 1. Warm tactile holographic reticle lock tick (0ms -> 20ms)
    this._playTone(ctx, {
      type: "sine",
      freq: 1520,
      endFreq: 760,
      attack: 0.002,
      hold: 0.002,
      release: 0.016,
      vol: 0.048,
      pan: 0,
    });

    // 2a. Soft warm sine harmonic ping fundamental (C6 = 1046.5 Hz, ~90ms total)
    this._playTone(ctx, {
      type: "sine",
      freq: 1046.5,
      endFreq: 1049.0,
      attack: 0.004,
      hold: 0.008,
      release: 0.062,
      vol: 0.088,
      delay: 0.006,
      pan: 0,
      fmRatio: 2.0,
      fmIndex: 14,
      fmEndIndex: 0.5,
    });

    // 2b. Subtle upper fifth harmonic glow (G6 = 1567.98 Hz, ~88ms end)
    this._playTone(ctx, {
      type: "sine",
      freq: 1567.98,
      attack: 0.006,
      hold: 0.006,
      release: 0.058,
      vol: 0.034,
      delay: 0.010,
      pan: 0,
    });
  }

  _synthGestureTrigger(ctx, dir) {
    if (dir === "up") {
      // Bright upward pitch-swept air whoosh + high-tech crystalline transient (center pan 0, ~110ms)
      this._playNoise(ctx, {
        color: "pink",
        attack: 0.008,
        hold: 0.012,
        release: 0.080,
        vol: 0.082,
        pan: 0,
        filterType: "bandpass",
        filterFreq: 780,
        filterEndFreq: 5800,
        filterQ: 2.2,
      });

      this._playTone(ctx, {
        type: "triangle",
        freq: 430,
        endFreq: 1380,
        attack: 0.004,
        hold: 0.008,
        release: 0.084,
        vol: 0.058,
        pan: 0,
        filterType: "highpass",
        filterFreq: 320,
        filterQ: 0.8,
      });

      this._playTone(ctx, {
        type: "sine",
        freq: 1760,
        endFreq: 2349.32,
        attack: 0.002,
        hold: 0.006,
        release: 0.082,
        vol: 0.048,
        delay: 0.010,
        pan: 0,
        fmRatio: 2.0,
        fmIndex: 42,
        fmEndIndex: 1.0,
      });
      return;
    }

    if (dir === "down") {
      // Punchy downward filter-swept zip + tight sub thump (center pan 0, ~110ms)
      this._playTone(ctx, {
        type: "sawtooth",
        freq: 760,
        endFreq: 148,
        attack: 0.003,
        hold: 0.007,
        release: 0.088,
        vol: 0.066,
        pan: 0,
        filterType: "lowpass",
        filterFreq: 4800,
        filterEndFreq: 310,
        filterQ: 3.2,
      });

      this._playNoise(ctx, {
        color: "white",
        attack: 0.004,
        hold: 0.008,
        release: 0.084,
        vol: 0.054,
        pan: 0,
        filterType: "bandpass",
        filterFreq: 4200,
        filterEndFreq: 420,
        filterQ: 2.3,
      });

      this._playTone(ctx, {
        type: "sine",
        freq: 168,
        midFreq: 72,
        midTimeRatio: 0.34,
        endFreq: 48,
        attack: 0.003,
        hold: 0.010,
        release: 0.083,
        vol: 0.082,
        delay: 0.004,
        pan: 0,
      });
      return;
    }

    // Left / Right crisp stereo-panned aerodynamic snap-whoosh (~110ms)
    const isLeft = dir === "left";
    const pan = isLeft ? -0.68 : 0.68;

    // 1. Crisp fingertip/wrist aerodynamic snap transient (0ms -> 36ms)
    this._playTone(ctx, {
      type: "triangle",
      freq: isLeft ? 1220 : 1340,
      endFreq: isLeft ? 440 : 495,
      attack: 0.002,
      hold: 0.003,
      release: 0.031,
      vol: 0.062,
      pan,
      fmRatio: 1.5,
      fmIndex: 28,
      fmEndIndex: 1.0,
    });

    // 2. Sculpted air-blade whoosh contour (0ms -> 110ms)
    this._playNoise(ctx, {
      color: "pink",
      attack: 0.006,
      hold: 0.012,
      release: 0.082,
      vol: 0.086,
      pan,
      filterType: "bandpass",
      filterFreq: isLeft ? 1050 : 1180,
      filterMidFreq: isLeft ? 3500 : 3850,
      filterEndFreq: isLeft ? 920 : 1020,
      filterQ: 2.0,
    });

    // 3. Sleek laminar air-whistle body (+4ms -> 108ms)
    this._playTone(ctx, {
      type: "sine",
      freq: isLeft ? 620 : 680,
      endFreq: isLeft ? 455 : 510,
      attack: 0.005,
      hold: 0.008,
      release: 0.083,
      vol: 0.044,
      delay: 0.004,
      pan,
    });
  }

  // ==========================================================================
  // Context Guarding, Noise Caching & Zero-Leak Web Audio Primitives
  // ==========================================================================

  _isMuted() {
    try {
      return Boolean(this._isMutedFn());
    } catch (_) {
      return true;
    }
  }

  _normalizeDirection(dir) {
    if (dir === -1) return "left";
    if (dir === 1) return "right";
    const s = String(dir ?? "")
      .trim()
      .toLowerCase();
    if (s === "left" || s === "l") return "left";
    if (s === "right" || s === "r") return "right";
    if (s === "down" || s === "d" || s === "slide" || s === "duck") return "down";
    return "up";
  }

  /**
   * Resolves the shared AudioContext safely without throwing or allocating nodes
   * onto a suspended/closed context (preventing headless Chrome leaks & errors).
   */
  _dispatch(allowUserGestureResume, synthFn) {
    if (this._isMuted()) return;

    let ctx = null;
    try {
      ctx = this._getContextFn();
    } catch (_) {
      return;
    }

    if (!ctx || typeof ctx !== "object") return;
    if (
      typeof ctx.createGain !== "function" ||
      typeof ctx.createOscillator !== "function" ||
      !ctx.destination
    ) {
      return;
    }

    const state = ctx.state;
    if (state === "closed") return;

    if (state === "suspended" || state === "interrupted") {
      let resumePromise = null;
      if (typeof ctx.resume === "function") {
        try {
          resumePromise = Promise.resolve(ctx.resume());
        } catch (_) {
          resumePromise = null;
        }
      }

      // Only camera toggle cues (triggered directly by user button click) briefly await
      // an immediate browser gesture unlock; tracking-loop cues never queue while suspended.
      if (allowUserGestureResume && resumePromise) {
        const token = ++this._resumeToken;
        const tTrigger = nowMs();
        resumePromise
          .then(() => {
            if (token !== this._resumeToken) return;
            if (nowMs() - tTrigger > 140) return;
            if (ctx.state !== "running" || this._isMuted()) return;
            try {
              synthFn(ctx);
            } catch (_) {}
          })
          .catch(() => {});
      }
      return;
    }

    try {
      synthFn(ctx);
    } catch (_) {}
  }

  _getNoiseBuffers(ctx) {
    let cached = this._bufferCache.get(ctx);
    if (cached) return cached;

    if (typeof ctx.createBuffer !== "function") return null;

    const sr = clamp(Number(ctx.sampleRate) || 44100, 8000, 192000);
    const len = Math.max(1024, Math.floor(sr * 0.5));
    const whiteBuf = ctx.createBuffer(1, len, sr);
    const pinkBuf = ctx.createBuffer(1, len, sr);

    const wData = whiteBuf.getChannelData(0);
    const pData = pinkBuf.getChannelData(0);

    // Paul Kellet 1/f pink noise filter for smooth aerodynamic airflow
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;

    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      wData[i] = white;

      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      pData[i] = clamp(
        (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.13,
        -1,
        1
      );
      b6 = white * 0.115926;
    }

    cached = { white: whiteBuf, pink: pinkBuf, duration: len / sr };
    this._bufferCache.set(ctx, cached);
    return cached;
  }

  _applyEnvelope(gainParam, t0, attack, hold, release, peakVol) {
    const safePeak = clamp(peakVol, 0.0002, MAX_PEAK_GAIN);
    const tAtk = t0 + Math.max(0.002, attack);
    const tHold = tAtk + Math.max(0, hold);
    const tEnd = tHold + Math.max(0.008, release);

    gainParam.setValueAtTime(0.0001, t0);
    gainParam.linearRampToValueAtTime(safePeak, tAtk);
    if (hold > 0) {
      gainParam.setValueAtTime(safePeak, tHold);
    }
    gainParam.exponentialRampToValueAtTime(0.0001, tEnd);
    gainParam.linearRampToValueAtTime(0.0, tEnd + 0.005);
    return tEnd + 0.010;
  }

  _connectToDestination(ctx, lastNode, pan, t0, nodes) {
    const p = clamp(pan, -1, 1);
    if (typeof ctx.createStereoPanner === "function" && Math.abs(p) > 0.001) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = p;
      if (panner.pan && typeof panner.pan.setValueAtTime === "function") {
        panner.pan.setValueAtTime(p, t0);
      }
      lastNode.connect(panner);
      panner.connect(ctx.destination);
      nodes.push(panner);
      return;
    }
    lastNode.connect(ctx.destination);
  }

  _bindCleanup(sources, nodes) {
    let remaining = sources.length;
    const disconnectAll = () => {
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (n) {
          try {
            n.disconnect();
          } catch (_) {}
        }
      }
    };

    for (let i = 0; i < sources.length; i++) {
      const src = sources[i];
      let ended = false;
      src.onended = () => {
        if (ended) return;
        ended = true;
        try {
          src.disconnect();
        } catch (_) {}
        remaining -= 1;
        if (remaining <= 0) {
          disconnectAll();
        }
      };
    }
  }

  _playTone(
    ctx,
    {
      type = "sine",
      freq = 440,
      midFreq = null,
      midTimeRatio = 0.35,
      endFreq = null,
      attack = 0.004,
      hold = 0.0,
      release = 0.08,
      vol = 0.08,
      delay = 0,
      pan = 0,
      fmRatio = 0,
      fmIndex = 0,
      fmEndIndex = null,
      filterType = null,
      filterFreq = 2000,
      filterEndFreq = null,
      filterQ = 1.2,
    }
  ) {
    const baseNow = Math.max(0, Number(ctx.currentTime) || 0);
    const t0 = baseNow + Math.max(0, delay);
    const totalDur = Math.max(0.012, attack + hold + release);

    const osc = ctx.createOscillator();
    osc.type = type;

    const f0 = clamp(freq, 20, 18000);
    osc.frequency.setValueAtTime(f0, t0);
    if (midFreq !== null && endFreq !== null) {
      const tMid = t0 + totalDur * clamp(midTimeRatio, 0.05, 0.95);
      osc.frequency.exponentialRampToValueAtTime(clamp(midFreq, 20, 18000), tMid);
      osc.frequency.exponentialRampToValueAtTime(clamp(endFreq, 20, 18000), t0 + totalDur);
    } else if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(clamp(endFreq, 20, 18000), t0 + totalDur);
    }

    const sources = [osc];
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
      sources.push(modOsc);
      nodes.push(modOsc, modGain);
    }

    let chain = osc;

    if (filterType && typeof ctx.createBiquadFilter === "function") {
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

    this._connectToDestination(ctx, gain, pan, t0, nodes);
    this._bindCleanup(sources, nodes);

    if (modOsc) {
      modOsc.start(t0);
      modOsc.stop(stopAt);
    }
    osc.start(t0);
    osc.stop(stopAt);
  }

  _playNoise(
    ctx,
    {
      color = "pink",
      attack = 0.006,
      hold = 0.0,
      release = 0.09,
      vol = 0.08,
      delay = 0,
      pan = 0,
      filterType = "bandpass",
      filterFreq = 1600,
      filterMidFreq = null,
      filterEndFreq = null,
      filterQ = 2.0,
    }
  ) {
    if (typeof ctx.createBufferSource !== "function") return;
    const buffers = this._getNoiseBuffers(ctx);
    if (!buffers) return;

    const buf = color === "white" ? buffers.white : buffers.pink;
    if (!buf) return;

    const baseNow = Math.max(0, Number(ctx.currentTime) || 0);
    const t0 = baseNow + Math.max(0, delay);
    const totalDur = Math.max(0.012, attack + hold + release);

    const src = ctx.createBufferSource();
    src.buffer = buf;

    const nodes = [src];
    let chain = src;

    if (filterType && typeof ctx.createBiquadFilter === "function") {
      const filt = ctx.createBiquadFilter();
      filt.type = filterType;
      filt.Q.setValueAtTime(filterQ, t0);
      filt.frequency.setValueAtTime(clamp(filterFreq, 30, 18000), t0);
      if (filterMidFreq !== null && filterEndFreq !== null) {
        filt.frequency.exponentialRampToValueAtTime(
          clamp(filterMidFreq, 30, 18000),
          t0 + totalDur * 0.42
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

    const gain = ctx.createGain();
    const stopAt = this._applyEnvelope(gain.gain, t0, attack, hold, release, vol);
    chain.connect(gain);
    nodes.push(gain);

    this._connectToDestination(ctx, gain, pan, t0, nodes);
    this._bindCleanup([src], nodes);

    const maxOffset = Math.max(0, buffers.duration - (stopAt - t0) - 0.02);
    const offset = maxOffset > 0 ? Math.random() * maxOffset : 0;
    try {
      src.start(t0, offset);
    } catch (_) {
      src.start(t0);
    }
    src.stop(stopAt);
  }
}
