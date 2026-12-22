// GTA Vice-City Style Synthwave / Outrun Multi-Track Procedural Music Sequencer
// High-precision Web Audio Lookahead Scheduler + Studio Master Bus (1.6s Warm Stereo Reverb + Dotted-8th Ping-Pong Delay + Glue Compressor)

const VALID_MODES = new Set(["title", "normal", "turbo", "urgent"]);

const LOOKAHEAD_MS = 25;        // Poll every 25ms
const SCHEDULE_AHEAD_SEC = 0.12; // Schedule notes 120ms ahead on audioCtx.currentTime

// Mode mixing & tempo profiles
const MODE_PROFILES = {
  title: {
    bpm: 112,
    drums: 0.28,
    bass: 0.54,
    pad: 0.94,
    arp: 0.34,
    lead: 0.0,
    padCutoff: 1150,
    bassPeakCutoff: 680,
  },
  normal: {
    bpm: 126,
    drums: 0.92,
    bass: 0.88,
    pad: 0.76,
    arp: 0.62,
    lead: 0.84,
    padCutoff: 1750,
    bassPeakCutoff: 1680,
  },
  turbo: {
    bpm: 136,
    drums: 1.04,
    bass: 0.98,
    pad: 0.84,
    arp: 0.78,
    lead: 1.02,
    padCutoff: 2550,
    bassPeakCutoff: 2450,
  },
  urgent: {
    bpm: 132,
    drums: 0.98,
    bass: 0.92,
    pad: 0.68,
    arp: 0.90,
    lead: 0.88,
    padCutoff: 2100,
    bassPeakCutoff: 2100,
  },
};

// Convert MIDI note number to frequency (Hz), A4 (69) = 440Hz
function mtof(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// ============================================================================
// Musical Score Data — Key of F# Minor / A Major (F#m7 -> Dmaj7 -> Amaj7 -> E6)
// 8-bar harmonic & rhythm cycle (128 sixteenth-note steps) with bar-4 & bar-8 fills
// ============================================================================

// Track 2: Rolling Stereo Analog Bass (8 bars x 16 steps = 128 steps)
// Classic octave-bouncing Outrun bassline with melodic passing tones & rock fills
const BASS_PATTERN_128 = [
  // Bar 1: F#m7 (F#2=42, F#3=54, C#3=49, A2=45, G#2=44)
  42, 42, 54, 42,  42, 42, 54, 42,  42, 42, 54, 42,  49, 42, 45, 44,
  // Bar 2: Dmaj7 (D2=38, D3=50, A2=45, C#3=49, F#2=42)
  38, 38, 50, 38,  38, 38, 50, 38,  38, 38, 50, 38,  45, 50, 49, 42,
  // Bar 3: Amaj7 (A2=45, A3=57, E3=52, C#3=49, G#2=44)
  45, 45, 57, 45,  45, 45, 57, 45,  45, 45, 57, 45,  52, 49, 45, 44,
  // Bar 4: E6 + Bar-4 turnaround fill (E2=40, G#2=44, B2=47, C#3=49, E3=52)
  40, 40, 52, 40,  40, 40, 52, 40,  40, 44, 47, 52,  49, 47, 44, 40,

  // Bar 5: F#m9 (adds 5th C#3=49 syncopation & descending walk)
  42, 42, 54, 42,  42, 49, 54, 42,  42, 42, 54, 49,  54, 52, 49, 45,
  // Bar 6: Dmaj9 (wide D2-A2-D3 bounce & ascending lift into A)
  38, 38, 50, 38,  38, 45, 50, 38,  38, 38, 50, 45,  50, 52, 54, 49,
  // Bar 7: Amaj9 -> A/C# first-inversion rock push in 2nd half (C#3=49, C#4=61)
  45, 45, 57, 45,  45, 52, 57, 45,  49, 49, 61, 49,  57, 56, 52, 49,
  // Bar 8: E6 + Heroic 8-bar highway overdrive climb back to F#m!
  40, 40, 52, 40,  40, 47, 52, 40,  44, 47, 49, 52,  54, 56, 57, 52,
];

// Gentle breeze bass pattern for 'title' screen (laid-back warm pulse on 8th/dotted notes)
const TITLE_BASS_BAR = [1, 0, 0, 1,  0, 0, 1, 0,  1, 0, 0, 1,  0, 0, 1, 0];

// Track 3: Lush Sunset Chord Pads (F#m7 - Dmaj7 - Amaj7 - E6 -> F#m9 - Dmaj9 - Amaj9 - E6/9)
const PAD_CHORDS_8BARS = [
  // Bar 1: F#m7 (F#3, A3, C#4, E4)
  { notes: [54, 57, 61, 64] },
  // Bar 2: Dmaj7 (D3, A3, C#4, F#4)
  { notes: [50, 57, 61, 66] },
  // Bar 3: Amaj7 (E3, A3, C#4, G#4)
  { notes: [52, 57, 61, 68] },
  // Bar 4: E6 (E3, G#3, B3, C#4, E4)
  { notes: [52, 56, 59, 61, 64] },
  // Bar 5: F#m9 (F#3, A3, C#4, E4, G#4)
  { notes: [54, 57, 61, 64, 68] },
  // Bar 6: Dmaj9 (D3, A3, C#4, E4, F#4)
  { notes: [50, 57, 61, 64, 66] },
  // Bar 7: Amaj9 (E3, A3, B3, C#4, G#4)
  { notes: [52, 57, 59, 61, 68] },
  // Bar 8: E6/9 radiant sunset lift (E3, G#3, B3, C#4, F#4)
  { notes: [52, 56, 59, 61, 66] },
];

// Track 4: Sparkling 16th-Note Synth Arpeggios per bar (8 bars x 16 steps)
const ARP_PATTERNS_8BARS = [
  // Bar 1: F#m7 (F#4-A4-C#5-E5-F#5-G#5)
  [66, 69, 73, 76,  78, 76, 73, 69,  66, 69, 73, 76,  80, 78, 76, 73],
  // Bar 2: Dmaj7 (D4-F#4-A4-C#5-F#5-E5)
  [62, 66, 69, 73,  78, 73, 69, 66,  62, 66, 69, 73,  76, 78, 73, 69],
  // Bar 3: Amaj7 (E4-A4-C#5-E5-G#5-A5)
  [64, 69, 73, 76,  80, 76, 73, 69,  64, 69, 73, 76,  80, 81, 80, 76],
  // Bar 4: E6 (E4-G#4-B4-C#5-E5-G#5)
  [64, 68, 71, 73,  76, 73, 71, 68,  64, 68, 71, 73,  76, 80, 76, 73],
  // Bar 5: F#m9
  [66, 69, 73, 76,  80, 78, 76, 73,  69, 73, 76, 80,  81, 80, 78, 76],
  // Bar 6: Dmaj9
  [62, 66, 69, 73,  76, 78, 76, 73,  66, 69, 73, 76,  78, 81, 78, 76],
  // Bar 7: Amaj9
  [64, 69, 71, 73,  76, 80, 76, 73,  69, 73, 76, 80,  81, 83, 81, 80],
  // Bar 8: E6 -> turnaround shimmer
  [64, 68, 71, 73,  76, 80, 76, 73,  68, 71, 73, 76,  80, 83, 80, 76],
];

// Track 5: Heroic Vice-City Lead Melody (128-step main cycle = Section A Cruise + Section B Soaring Anthem)
// Map indexed by step (0..127) -> { note, dur, slideFrom?, vib? }
const HEROIC_LEAD_EVENTS = [
  // --- Phrase A (Bars 1-4: Steps 0-63) — Cool Miami Sunset Cruise Hook ---
  // Bar 1 (F#m7)
  { step: 0,  note: 73, dur: 6, slideFrom: 71, vib: true }, // C#5
  { step: 6,  note: 76, dur: 4 },                           // E5
  { step: 10, note: 78, dur: 6, vib: true },                // F#5
  // Bar 2 (Dmaj7)
  { step: 18, note: 76, dur: 2 },                           // E5
  { step: 20, note: 73, dur: 4 },                           // C#5
  { step: 24, note: 69, dur: 6, vib: true },                // A4
  { step: 30, note: 71, dur: 2 },                           // B4
  // Bar 3 (Amaj7)
  { step: 32, note: 73, dur: 6, slideFrom: 71, vib: true }, // C#5
  { step: 38, note: 76, dur: 4 },                           // E5
  { step: 42, note: 80, dur: 6, vib: true },                // G#5 (lush maj7!)
  // Bar 4 (E6)
  { step: 50, note: 78, dur: 2 },                           // F#5
  { step: 52, note: 76, dur: 4 },                           // E5
  { step: 56, note: 73, dur: 4, vib: true },                // C#5 (warm E6 6th!)
  { step: 60, note: 71, dur: 2 },                           // B4
  { step: 62, note: 73, dur: 2 },                           // C#5 pickup into Chorus!

  // --- Phrase B (Bars 5-8: Steps 64-127) — Soaring Full-Throttle Chorus Hook ---
  // Bar 5 (F#m9)
  { step: 64, note: 78, dur: 6, slideFrom: 76, vib: true }, // F#5
  { step: 70, note: 80, dur: 2 },                           // G#5
  { step: 72, note: 81, dur: 6, vib: true },                // A5
  { step: 78, note: 80, dur: 2 },                           // G#5
  // Bar 6 (Dmaj9)
  { step: 80, note: 78, dur: 6, vib: true },                // F#5
  { step: 86, note: 76, dur: 4 },                           // E5
  { step: 90, note: 73, dur: 4 },                           // C#5
  { step: 94, note: 76, dur: 2 },                           // E5
  // Bar 7 (Amaj9 -> A/C#)
  { step: 96,  note: 76, dur: 4, slideFrom: 73 },           // E5
  { step: 100, note: 78, dur: 4 },                          // F#5
  { step: 104, note: 80, dur: 4 },                          // G#5
  { step: 108, note: 81, dur: 4, vib: true },               // A5
  // Bar 8 (E6 Climax!)
  { step: 112, note: 83, dur: 6, slideFrom: 80, vib: true },// B5 soaring peak!
  { step: 118, note: 80, dur: 2 },                          // G#5
  { step: 120, note: 78, dur: 3 },                          // F#5
  { step: 123, note: 76, dur: 3 },                          // E5
  { step: 126, note: 73, dur: 2 },                          // C#5 resolve
];

// Urgent-mode (< 10s left) high-tension syncopated lead motif (indexed mod 64)
const URGENT_LEAD_EVENTS = [
  // Bar A (F#m / F#m9)
  { step: 0,  note: 78, dur: 3, slideFrom: 76 },
  { step: 3,  note: 80, dur: 3 },
  { step: 6,  note: 81, dur: 4, vib: true },
  { step: 12, note: 80, dur: 2 },
  { step: 14, note: 78, dur: 2 },
  // Bar B (Dmaj7)
  { step: 16, note: 81, dur: 3 },
  { step: 19, note: 78, dur: 3 },
  { step: 22, note: 76, dur: 4, vib: true },
  { step: 28, note: 78, dur: 2 },
  { step: 30, note: 80, dur: 2 },
  // Bar C (Amaj7)
  { step: 32, note: 80, dur: 3, slideFrom: 78 },
  { step: 35, note: 81, dur: 3 },
  { step: 38, note: 85, dur: 4, vib: true }, // C#6 urgent high hook
  { step: 44, note: 83, dur: 2 },
  { step: 46, note: 81, dur: 2 },
  // Bar D (E6)
  { step: 48, note: 83, dur: 3 },
  { step: 51, note: 80, dur: 3 },
  { step: 54, note: 78, dur: 4 },
  { step: 58, note: 80, dur: 3 },
  { step: 61, note: 83, dur: 3 },
];

const HEROIC_LEAD_MAP = new Map(HEROIC_LEAD_EVENTS.map((e) => [e.step, e]));
const URGENT_LEAD_MAP = new Map(URGENT_LEAD_EVENTS.map((e) => [e.step, e]));

// ============================================================================
// MusicSequencer Class
// ============================================================================

export class MusicSequencer {
  /**
   * @param {(() => AudioContext | null | undefined) | AudioContext} [sharedCtxGetter]
   */
  constructor(sharedCtxGetter) {
    if (typeof sharedCtxGetter === "function") {
      this._hasExternalGetter = true;
      this._ctxGetter = sharedCtxGetter;
    } else if (sharedCtxGetter && typeof sharedCtxGetter.createGain === "function") {
      this._hasExternalGetter = true;
      this._ctxGetter = () => sharedCtxGetter;
    } else {
      this._hasExternalGetter = false;
      this._fallbackCtx = null;
      this._ctxGetter = () => this._fallbackCtx;
    }

    this.mode = "normal";
    this.muted = false;
    this.isRunning = false;
    this.masterVolume = 0.42;

    // Lookahead scheduler state
    this._timerId = null;
    this.currentStep = 0;       // 0..127 (8-bar primary cycle)
    this.totalStepsPlayed = 0;  // Tracks progression from intro into mid-run lead entry
    this.nextStepTime = 0;
    this.currentBpm = MODE_PROFILES.normal.bpm;
    this.targetBpm = MODE_PROFILES.normal.bpm;
    this._pendingTurboCrash = false;

    // Web Audio graph references (bound to active AudioContext instance)
    this._graphCtx = null;
    this.musicMasterGain = null;
    this.compressor = null;
    this.convolver = null;
    this.delayL = null;
    this.delayR = null;
    this.reverbSend = null;
    this.delaySend = null;
    this.trackBuses = null;
    this.padFilter = null;
    this._buffers = null;

    // Autoplay unlock gesture listener state
    this._gestureBound = false;
    this._onUserGesture = this._handleUserGesture.bind(this);
  }

  /**
   * Start or transition the Synthwave multi-track sequencer.
   * Safe to call before browser audio unlock (never throws).
   * @param {'title' | 'normal' | 'turbo' | 'urgent'} [mode]
   */
  start(mode) {
    const prevMode = this.mode;
    if (mode !== undefined) {
      this._applyModeState(mode, false);
    }

    this._bindUnlockListeners();

    const ctx = this._resolveContext(true);
    if (ctx) {
      this._tryResumeContext(ctx);
      this._ensureAudioGraph(ctx);
    }

    // If already running, reset bar phase cleanly when launching from title -> gameplay
    if (this.isRunning) {
      if (prevMode === "title" && this.mode !== "title") {
        this.currentStep = 0;
        this.totalStepsPlayed = 0;
        this.currentBpm = this.targetBpm;
        if (ctx && ctx.state === "running") {
          this.nextStepTime = Math.max(this.nextStepTime, ctx.currentTime + 0.02);
        }
      }
      if (ctx && this.musicMasterGain) {
        const now = ctx.currentTime;
        const targetGain = this.muted ? 0.0001 : this.masterVolume;
        this.musicMasterGain.gain.cancelScheduledValues(now);
        this.musicMasterGain.gain.setTargetAtTime(targetGain, now, 0.04);
      }
      return;
    }

    this.isRunning = true;
    this.currentStep = 0;
    this.totalStepsPlayed = 0;
    this.currentBpm = this.targetBpm;

    if (ctx) {
      this.nextStepTime = ctx.currentTime + 0.03;
      if (this.musicMasterGain) {
        const now = ctx.currentTime;
        const targetGain = this.muted ? 0.0001 : this.masterVolume;
        this.musicMasterGain.gain.cancelScheduledValues(now);
        this.musicMasterGain.gain.setValueAtTime(0.0001, now);
        this.musicMasterGain.gain.setTargetAtTime(targetGain, now, 0.05);
      }
    } else {
      this.nextStepTime = 0;
    }

    this._schedulerTick();
    this._timerId = setInterval(() => this._schedulerTick(), LOOKAHEAD_MS);
  }

  /**
   * Smoothly stop playback and clear lookahead timer.
   */
  stop() {
    this.isRunning = false;
    this._pendingTurboCrash = false;

    if (this._timerId !== null) {
      clearInterval(this._timerId);
      this._timerId = null;
    }

    const ctx = this._graphCtx;
    if (ctx && this.musicMasterGain) {
      try {
        const now = ctx.currentTime;
        this.musicMasterGain.gain.cancelScheduledValues(now);
        this.musicMasterGain.gain.setTargetAtTime(0.0001, now, 0.045);
      } catch (_) {
        // Ignore stopped/closed context errors
      }
    }
  }

  /**
   * Dynamically morph arrangement, tempo, filter cutoffs & track mix for game states.
   * @param {'title' | 'normal' | 'turbo' | 'urgent'} mode
   */
  setMode(mode) {
    this._applyModeState(mode, true);
  }

  /**
   * Mute or unmute the music bus without losing rhythmic phase.
   * @param {boolean} bool
   */
  setMuted(bool) {
    this.muted = Boolean(bool);
    const ctx = this._graphCtx;
    if (ctx && this.musicMasterGain) {
      try {
        const now = ctx.currentTime;
        const target = this.muted ? 0.0001 : (this.isRunning ? this.masterVolume : 0.0001);
        this.musicMasterGain.gain.cancelScheduledValues(now);
        this.musicMasterGain.gain.setTargetAtTime(target, now, 0.03);
      } catch (_) {}
    }
  }

  // ==========================================================================
  // Internal State, Autoplay Policy & Audio Graph Construction
  // ==========================================================================

  _applyModeState(rawMode, allowTransitionSting) {
    const nextMode = VALID_MODES.has(rawMode) ? rawMode : "normal";
    const prevMode = this.mode;
    this.mode = nextMode;

    const profile = MODE_PROFILES[nextMode];
    this.targetBpm = profile.bpm;

    if (allowTransitionSting && this.isRunning && nextMode === "turbo" && prevMode !== "turbo") {
      this._pendingTurboCrash = true;
    }

    // Smoothly automate submix buses & warm pad filter if audio graph is live
    const ctx = this._graphCtx;
    if (ctx && this.trackBuses) {
      try {
        const now = ctx.currentTime;
        const glide = 0.14;
        this.trackBuses.drums.gain.setTargetAtTime(profile.drums, now, glide);
        this.trackBuses.bass.gain.setTargetAtTime(profile.bass, now, glide);
        this.trackBuses.pad.gain.setTargetAtTime(profile.pad, now, glide);
        this.trackBuses.arp.gain.setTargetAtTime(profile.arp, now, glide);
        this.trackBuses.lead.gain.setTargetAtTime(profile.lead, now, glide);
        if (this.padFilter) {
          this.padFilter.frequency.setTargetAtTime(profile.padCutoff, now, 0.22);
        }
        this._updateDelayTime(ctx, profile.bpm);
      } catch (_) {}
    }
  }

  _resolveContext(allowFallbackCreate = false) {
    let ctx = null;
    try {
      ctx = this._ctxGetter ? this._ctxGetter() : null;
    } catch (_) {
      ctx = null;
    }

    if (!ctx && allowFallbackCreate && !this._hasExternalGetter && !this._fallbackCtx && typeof window !== "undefined") {
      // Only create an internal fallback AudioContext if no external getter was supplied
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          this._fallbackCtx = new AC();
          ctx = this._fallbackCtx;
        }
      } catch (_) {}
    }
    return ctx || null;
  }

  _tryResumeContext(ctx) {
    if (!ctx) return;
    try {
      if (ctx.state === "suspended" && typeof ctx.resume === "function") {
        const p = ctx.resume();
        if (p && typeof p.catch === "function") {
          p.catch(() => {});
        }
      }
    } catch (_) {}
  }

  _bindUnlockListeners() {
    if (this._gestureBound || typeof window === "undefined" || !window.addEventListener) return;
    this._gestureBound = true;
    const opts = { passive: true, capture: true };
    window.addEventListener("pointerdown", this._onUserGesture, opts);
    window.addEventListener("touchstart", this._onUserGesture, opts);
    window.addEventListener("keydown", this._onUserGesture, opts);
  }

  _unbindUnlockListeners() {
    if (!this._gestureBound || typeof window === "undefined" || !window.removeEventListener) return;
    this._gestureBound = false;
    const opts = { capture: true };
    window.removeEventListener("pointerdown", this._onUserGesture, opts);
    window.removeEventListener("touchstart", this._onUserGesture, opts);
    window.removeEventListener("keydown", this._onUserGesture, opts);
  }

  _handleUserGesture() {
    let ctx = this._resolveContext(true);
    if (!ctx) return;

    this._tryResumeContext(ctx);
    this._ensureAudioGraph(ctx);

    if (ctx.state === "running") {
      this._unbindUnlockListeners();
      if (this.isRunning) {
        this._schedulerTick();
      }
    }
  }

  _ensureAudioGraph(ctx) {
    if (!ctx || this._graphCtx === ctx) return;
    this._graphCtx = ctx;

    const now = ctx.currentTime || 0;
    const profile = MODE_PROFILES[this.mode] || MODE_PROFILES.normal;

    // 1. Master Gain -> Glue DynamicsCompressorNode -> destination
    const musicMasterGain = ctx.createGain();
    musicMasterGain.gain.setValueAtTime(this.muted ? 0.0001 : this.masterVolume, now);

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-16, now);
    compressor.knee.setValueAtTime(18, now);
    compressor.ratio.setValueAtTime(3.5, now);
    compressor.attack.setValueAtTime(0.006, now);
    compressor.release.setValueAtTime(0.15, now);

    musicMasterGain.connect(compressor);
    compressor.connect(ctx.destination);

    // 2. Pre-bake reusable Stereo Noise & 1.6s Warm Hall Impulse Buffers (0 runtime GC allocation)
    this._buffers = {
      reverbIR: this._buildWarmReverbIR(ctx, 1.6),
      snareNoise: this._buildGatedSnareBuffer(ctx, 0.28),
      hatNoise: this._buildMetallicHatBuffer(ctx, 0.22),
      crashNoise: this._buildStereoCrashBuffer(ctx, 1.35),
    };

    // 3. Procedural 1.6s Stereo Convolver Reverb Chain
    const reverbSend = ctx.createGain();
    reverbSend.gain.setValueAtTime(1.0, now);

    const reverbHPF = ctx.createBiquadFilter();
    reverbHPF.type = "highpass";
    reverbHPF.frequency.setValueAtTime(190, now);

    const convolver = ctx.createConvolver();
    convolver.buffer = this._buffers.reverbIR;

    const reverbLPF = ctx.createBiquadFilter();
    reverbLPF.type = "lowpass";
    reverbLPF.frequency.setValueAtTime(4800, now);

    const reverbReturn = ctx.createGain();
    reverbReturn.gain.setValueAtTime(0.52, now);

    reverbSend.connect(reverbHPF);
    reverbHPF.connect(convolver);
    convolver.connect(reverbLPF);
    reverbLPF.connect(reverbReturn);
    reverbReturn.connect(musicMasterGain);

    // 4. Dotted-Eighth Stereo Ping-Pong Delay Chain
    const delaySend = ctx.createGain();
    delaySend.gain.setValueAtTime(1.0, now);

    const delayHPF = ctx.createBiquadFilter();
    delayHPF.type = "highpass";
    delayHPF.frequency.setValueAtTime(300, now);

    const delayLPF = ctx.createBiquadFilter();
    delayLPF.type = "lowpass";
    delayLPF.frequency.setValueAtTime(3300, now);

    const dotted8thSec = (60 / profile.bpm) * 0.75;
    const delayL = ctx.createDelay(1.2);
    const delayR = ctx.createDelay(1.2);
    delayL.delayTime.setValueAtTime(dotted8thSec, now);
    delayR.delayTime.setValueAtTime(dotted8thSec, now);

    const fbRtoL = ctx.createGain();
    fbRtoL.gain.setValueAtTime(0.33, now);

    const panL = this._createPanner(ctx, -0.82, now);
    const panR = this._createPanner(ctx, 0.82, now);

    const delayReturn = ctx.createGain();
    delayReturn.gain.setValueAtTime(0.42, now);

    delaySend.connect(delayHPF);
    delayHPF.connect(delayLPF);
    delayLPF.connect(delayL);

    delayL.connect(panL);
    delayL.connect(delayR);

    delayR.connect(panR);
    delayR.connect(fbRtoL);
    fbRtoL.connect(delayL);

    panL.connect(delayReturn);
    panR.connect(delayReturn);
    delayReturn.connect(musicMasterGain);
    // Subtle reverb tail on delay repeats for wide sunset horizon depth
    const delayToRev = ctx.createGain();
    delayToRev.gain.setValueAtTime(0.22, now);
    delayReturn.connect(delayToRev);
    delayToRev.connect(reverbSend);

    // 5. Five Dedicated Track Submix Buses
    const drumsBus = ctx.createGain();
    const bassBus = ctx.createGain();
    const padBus = ctx.createGain();
    const arpBus = ctx.createGain();
    const leadBus = ctx.createGain();

    drumsBus.gain.setValueAtTime(profile.drums, now);
    bassBus.gain.setValueAtTime(profile.bass, now);
    padBus.gain.setValueAtTime(profile.pad, now);
    arpBus.gain.setValueAtTime(profile.arp, now);
    leadBus.gain.setValueAtTime(profile.lead, now);

    // Shared warm lowpass filter on Sunset Pad bus
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = "lowpass";
    padFilter.frequency.setValueAtTime(profile.padCutoff, now);
    padFilter.Q.setValueAtTime(0.85, now);

    drumsBus.connect(musicMasterGain);
    const drumsRevSend = ctx.createGain();
    drumsRevSend.gain.setValueAtTime(0.22, now);
    drumsRevSend.connect(reverbSend);

    bassBus.connect(musicMasterGain);

    padBus.connect(padFilter);
    padFilter.connect(musicMasterGain);
    const padRevSend = ctx.createGain();
    padRevSend.gain.setValueAtTime(0.55, now);
    padFilter.connect(padRevSend);
    padRevSend.connect(reverbSend);

    arpBus.connect(musicMasterGain);
    const arpDelaySend = ctx.createGain();
    arpDelaySend.gain.setValueAtTime(0.46, now);
    arpBus.connect(arpDelaySend);
    arpDelaySend.connect(delaySend);
    const arpRevSend = ctx.createGain();
    arpRevSend.gain.setValueAtTime(0.28, now);
    arpBus.connect(arpRevSend);
    arpRevSend.connect(reverbSend);

    leadBus.connect(musicMasterGain);
    const leadDelaySend = ctx.createGain();
    leadDelaySend.gain.setValueAtTime(0.48, now);
    leadBus.connect(leadDelaySend);
    leadDelaySend.connect(delaySend);
    const leadRevSend = ctx.createGain();
    leadRevSend.gain.setValueAtTime(0.38, now);
    leadBus.connect(leadRevSend);
    leadRevSend.connect(reverbSend);

    this.musicMasterGain = musicMasterGain;
    this.compressor = compressor;
    this.convolver = convolver;
    this.delayL = delayL;
    this.delayR = delayR;
    this.reverbSend = reverbSend;
    this.delaySend = delaySend;
    this.padFilter = padFilter;
    this.drumsRevSend = drumsRevSend;
    this.trackBuses = {
      drums: drumsBus,
      bass: bassBus,
      pad: padBus,
      arp: arpBus,
      lead: leadBus,
    };

    // React instantly when suspended context unlocks to running
    if (typeof ctx.addEventListener === "function") {
      ctx.addEventListener("statechange", () => {
        if (ctx.state === "running" && this.isRunning) {
          this._unbindUnlockListeners();
          this._schedulerTick();
        }
      });
    }
  }

  _updateDelayTime(ctx, bpm) {
    if (!this.delayL || !this.delayR) return;
    const dotted8thSec = Math.max(0.12, Math.min(1.0, (60 / bpm) * 0.75));
    const now = ctx.currentTime;
    this.delayL.delayTime.setTargetAtTime(dotted8thSec, now, 0.25);
    this.delayR.delayTime.setTargetAtTime(dotted8thSec, now, 0.25);
  }

  _createPanner(ctx, panValue, time) {
    if (typeof ctx.createStereoPanner === "function") {
      const p = ctx.createStereoPanner();
      p.pan.setValueAtTime(Math.max(-1, Math.min(1, panValue)), time);
      return p;
    }
    return ctx.createGain();
  }

  _disconnectOnEnd(sourceNode, ...tailNodes) {
    if (!sourceNode) return;
    sourceNode.onended = () => {
      for (let i = 0; i < tailNodes.length; i++) {
        try {
          if (tailNodes[i]) tailNodes[i].disconnect();
        } catch (_) {}
      }
    };
  }

  // ==========================================================================
  // Procedural Buffer Generators (Warm 1.6s Reverb IR & 80s Percussion)
  // ==========================================================================

  _buildWarmReverbIR(ctx, durationSec = 1.6) {
    const sr = ctx.sampleRate;
    const length = Math.max(1, Math.floor(sr * durationSec));
    const buffer = ctx.createBuffer(2, length, sr);
    const preDelaySamples = Math.floor(sr * 0.016);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lpState = 0;

      // Discrete early reflections for wide 80s Lexicon room dimension
      const earlyTaps = ch === 0
        ? [[0.019, 0.36], [0.031, -0.26], [0.047, 0.21], [0.068, -0.16]]
        : [[0.023, 0.35], [0.037, -0.25], [0.053, 0.20], [0.074, -0.15]];
      for (const [tapSec, gain] of earlyTaps) {
        const idx = Math.floor(tapSec * sr);
        if (idx < length) data[idx] += gain;
      }

      for (let i = preDelaySamples; i < length; i++) {
        const norm = (i - preDelaySamples) / (length - preDelaySamples);
        // Dual-stage decay + progressive high-frequency damping for warm sunset air
        const decay = 0.68 * Math.exp(-norm * 4.2) + 0.32 * Math.exp(-norm * 2.1);
        const white = Math.random() * 2 - 1;
        const dampCoeff = 0.24 + 0.48 * (1 - norm); // Darker tail over time
        lpState += dampCoeff * (white - lpState);
        data[i] += lpState * decay * 0.55;
      }
    }
    return buffer;
  }

  _buildGatedSnareBuffer(ctx, durationSec = 0.28) {
    const sr = ctx.sampleRate;
    const length = Math.max(1, Math.floor(sr * durationSec));
    const buffer = ctx.createBuffer(2, length, sr);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let pink = 0;
      for (let i = 0; i < length; i++) {
        const t = i / sr;
        const white = Math.random() * 2 - 1;
        pink = 0.82 * pink + 0.18 * white;
        const raw = 0.65 * white + 0.35 * pink;

        // Authentic 80s Gated Reverb envelope: dense plateau for 165ms, then crisp noise-gate cutoff!
        let gateEnv;
        if (t < 0.004) {
          gateEnv = t / 0.004;
        } else if (t < 0.165) {
          gateEnv = 1.0 - (t - 0.004) * 1.4;
        } else {
          const tailNorm = Math.min(1, (t - 0.165) / (durationSec - 0.165));
          gateEnv = Math.max(0, 0.77 * Math.pow(1 - tailNorm, 3.2));
        }
        data[i] = raw * gateEnv;
      }
    }
    return buffer;
  }

  _buildMetallicHatBuffer(ctx, durationSec = 0.22) {
    const sr = ctx.sampleRate;
    const length = Math.max(1, Math.floor(sr * durationSec));
    const buffer = ctx.createBuffer(1, length, sr);
    const data = buffer.getChannelData(0);
    // Mix crisp high-frequency noise with subtle 80s drum-machine non-harmonic metallic shimmer
    const ratios = [317, 463, 683, 947, 1321, 1877];
    let prev = 0;

    for (let i = 0; i < length; i++) {
      const t = i / sr;
      let metal = 0;
      for (let r = 0; r < ratios.length; r++) {
        metal += Math.sin(2 * Math.PI * ratios[r] * 4.2 * t) >= 0 ? 1 : -1;
      }
      const noise = Math.random() * 2 - 1;
      const sample = noise * 0.72 + (metal / ratios.length) * 0.28;
      // Differentiator boosts crisp air band
      data[i] = (sample - prev * 0.65) * 0.65;
      prev = sample;
    }
    return buffer;
  }

  _buildStereoCrashBuffer(ctx, durationSec = 1.35) {
    const sr = ctx.sampleRate;
    const length = Math.max(1, Math.floor(sr * durationSec));
    const buffer = ctx.createBuffer(2, length, sr);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let prev = 0;
      for (let i = 0; i < length; i++) {
        const norm = i / length;
        const white = Math.random() * 2 - 1;
        const hp = white - prev * 0.55;
        prev = white;
        const env = Math.exp(-norm * 3.8) * (1 - 0.15 * Math.sin(norm * 28 + ch));
        data[i] = hp * env * 0.6;
      }
    }
    return buffer;
  }

  // ==========================================================================
  // High-Precision Web Audio Lookahead Scheduler
  // ==========================================================================

  _schedulerTick() {
    if (!this.isRunning) return;

    const ctx = this._resolveContext(false) || this._fallbackCtx;
    if (!ctx) return;

    this._ensureAudioGraph(ctx);

    // Respect browser autoplay policy: do not pile up scheduled nodes while suspended
    if (ctx.state !== "running") return;

    const now = ctx.currentTime;
    // Clamp cursor if returning from backgrounded tab or freshly unlocked context
    if (this.nextStepTime < now - 0.22 || this.nextStepTime === 0) {
      this.nextStepTime = now + 0.02;
    }

    while (this.nextStepTime < now + SCHEDULE_AHEAD_SEC) {
      this._scheduleStep(ctx, this.currentStep, this.totalStepsPlayed, this.nextStepTime);
      this._advanceStep(ctx);
    }
  }

  _advanceStep(ctx) {
    // Smoothly glide BPM toward mode target (e.g. 126 -> 136 BPM on vehicle turbo dash)
    if (Math.abs(this.targetBpm - this.currentBpm) > 0.05) {
      this.currentBpm += (this.targetBpm - this.currentBpm) * 0.28;
      this._updateDelayTime(ctx, this.currentBpm);
    } else {
      this.currentBpm = this.targetBpm;
    }

    const sixteenthDur = 60 / this.currentBpm / 4;
    this.nextStepTime += sixteenthDur;
    this.currentStep = (this.currentStep + 1) % 128;
    this.totalStepsPlayed++;
  }

  // ==========================================================================
  // Multi-Track Step Orchestration (5 Tracks + Adaptive Mode Arrangement)
  // ==========================================================================

  _scheduleStep(ctx, step128, totalSteps, time) {
    // Skip expensive oscillator allocation while muted, preserving exact musical bar phase
    if (this.muted) return;

    const mode = this.mode;
    const stepDur = 60 / this.currentBpm / 4;
    const barIdx = Math.floor(step128 / 16); // 0..7
    const stepInBar = step128 % 16;          // 0..15

    // Immediate celebratory crash stinger upon entering 'turbo' mode
    if (this._pendingTurboCrash) {
      this._pendingTurboCrash = false;
      this._triggerCrash(ctx, time, 0.36);
    }

    // ------------------------------------------------------------------------
    // TRACK 1: Punchy Kick, Gated 80s Snare, Crisp Hats & 80s Synth Tom Fills
    // ------------------------------------------------------------------------
    this._scheduleDrums(ctx, mode, barIdx, stepInBar, time, stepDur);

    // ------------------------------------------------------------------------
    // TRACK 2: Rolling Stereo Analog Bass (Detuned Dual Saw + Sub + Env LPF)
    // ------------------------------------------------------------------------
    this._scheduleBass(ctx, mode, step128, stepInBar, time, stepDur);

    // ------------------------------------------------------------------------
    // TRACK 3: Lush Sunset Chord Pads (F#m7 - Dmaj7 - Amaj7 - E6 / 9ths)
    // ------------------------------------------------------------------------
    if (stepInBar === 0 || (mode === "turbo" && barIdx === 7 && stepInBar === 8)) {
      const durBars = mode === "turbo" && barIdx === 7 ? 0.5 : 1.0;
      const liftedVoicing = mode === "turbo" && barIdx === 7 && stepInBar === 8
        ? [52, 56, 59, 64, 68]
        : null;
      this._scheduleSunsetPad(ctx, mode, barIdx, time, stepDur * 16 * durBars, liftedVoicing);
    }

    // ------------------------------------------------------------------------
    // TRACK 4: Sparkling Stereo 16th-Note Synth Arpeggio
    // ------------------------------------------------------------------------
    this._scheduleArpeggio(ctx, mode, barIdx, stepInBar, time, stepDur);

    // ------------------------------------------------------------------------
    // TRACK 5: Heroic Vice-City Lead Melody
    // ------------------------------------------------------------------------
    this._scheduleLead(ctx, mode, step128, totalSteps, stepInBar, time, stepDur);
  }

  // --------------------------------------------------------------------------
  // Track 1 Synthesis: Drums
  // --------------------------------------------------------------------------
  _scheduleDrums(ctx, mode, barIdx, stepInBar, time, stepDur) {
    if (mode === "title") {
      // Relaxed Miami beach breeze percussion: soft brushed shaker-hats only
      if (stepInBar % 2 === 0) {
        const vel = stepInBar % 4 === 0 ? 0.22 : 0.12;
        this._triggerHat(ctx, time, false, vel);
      }
      return;
    }

    const isBar4Fill = barIdx === 3 && stepInBar >= 12;
    const isBar8Fill = barIdx === 7 && stepInBar >= 10;

    // Crash cymbal on phrase downbeats (Bar 1 & Bar 5)
    if (stepInBar === 0 && (barIdx === 0 || barIdx === 4)) {
      this._triggerCrash(ctx, time, mode === "turbo" ? 0.34 : 0.24);
    }

    // Four-on-the-floor Outrun Kick (Steps 0, 4, 8, 12) + driving pickup kicks in turbo/urgent
    const isMainKick = stepInBar % 4 === 0 && !isBar8Fill;
    const isSyncopatedKick =
      (mode === "turbo" || mode === "urgent") && (stepInBar === 14 && !isBar4Fill && !isBar8Fill);
    if (isMainKick || isSyncopatedKick) {
      this._triggerKick(ctx, time, isMainKick ? 1.0 : 0.72);
    }

    // Gated 80s Snare on beats 2 & 4 (Steps 4, 12)
    if ((stepInBar === 4 || stepInBar === 12) && !isBar8Fill) {
      this._triggerGatedSnare(ctx, time, mode === "turbo" ? 1.05 : 0.94);
    }

    // Bar 4 mini turnaround fill & Bar 8 signature 80s electronic Simmons Tom + Snare roll!
    if (isBar4Fill) {
      if (stepInBar === 13) this._triggerSynthTom(ctx, time, 195, -0.3, 0.75);
      if (stepInBar === 14) this._triggerGatedSnare(ctx, time, 0.82);
      if (stepInBar === 15) this._triggerSynthTom(ctx, time, 145, 0.35, 0.88);
    } else if (isBar8Fill) {
      if (stepInBar === 10) this._triggerGatedSnare(ctx, time, 0.85);
      if (stepInBar === 11) this._triggerSynthTom(ctx, time, 245, -0.48, 0.86);
      if (stepInBar === 12) this._triggerSynthTom(ctx, time, 205, -0.18, 0.90);
      if (stepInBar === 13) this._triggerSynthTom(ctx, time, 168, 0.18, 0.94);
      if (stepInBar === 14) this._triggerGatedSnare(ctx, time, 1.02);
      if (stepInBar === 15) this._triggerSynthTom(ctx, time, 132, 0.50, 1.0);
    }

    // Crisp 16th Closed Hats & Off-beat Open Hat Groove
    if (!isBar8Fill) {
      const isOpenHat = stepInBar % 4 === 2 && (mode === "turbo" || mode === "urgent" || stepInBar === 6 || stepInBar === 14);
      if (isOpenHat) {
        this._triggerHat(ctx, time, true, mode === "turbo" ? 0.52 : 0.42);
      } else {
        // 16th groove: full 16ths in turbo/urgent, dynamic accented groove in normal
        const playClosed =
          mode === "turbo" ||
          mode === "urgent" ||
          stepInBar % 2 === 0 ||
          stepInBar === 7 ||
          stepInBar === 15;
        if (playClosed) {
          const accent = stepInBar % 4 === 2 ? 0.38 : stepInBar % 2 === 0 ? 0.28 : 0.18;
          this._triggerHat(ctx, time, false, accent);
        }
      }
    }

    // Urgent (< 10s) high-pulse clock-Sync synth rim/ticker on off-beats
    if (mode === "urgent" && stepInBar % 2 === 0) {
      this._triggerUrgentPulse(ctx, time, stepInBar % 4 === 0 ? 0.15 : 0.08);
    }
  }

  _triggerKick(ctx, time, velocity = 1.0) {
    const bus = this.trackBuses.drums;

    // Sub-punch body oscillator (158Hz -> 46.25Hz F#1 -> 34Hz)
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(158, time);
    osc.frequency.exponentialRampToValueAtTime(48, time + 0.044);
    osc.frequency.exponentialRampToValueAtTime(34, time + 0.26);

    const peak = 0.54 * velocity;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peak, time + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.27);

    // Punchy beater click transient
    const clickOsc = ctx.createOscillator();
    const clickGain = ctx.createGain();
    clickOsc.type = "triangle";
    clickOsc.frequency.setValueAtTime(920, time);
    clickOsc.frequency.exponentialRampToValueAtTime(115, time + 0.02);

    clickGain.gain.setValueAtTime(0.22 * velocity, time);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.022);

    osc.connect(gain);
    gain.connect(bus);
    clickOsc.connect(clickGain);
    clickGain.connect(bus);

    this._disconnectOnEnd(osc, gain);
    this._disconnectOnEnd(clickOsc, clickGain);
    osc.start(time);
    osc.stop(time + 0.28);
    clickOsc.start(time);
    clickOsc.stop(time + 0.025);
  }

  _triggerGatedSnare(ctx, time, velocity = 1.0) {
    const bus = this.trackBuses.drums;

    // 1. Snare drum shell body punch
    const bodyOsc = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    bodyOsc.type = "triangle";
    bodyOsc.frequency.setValueAtTime(218, time);
    bodyOsc.frequency.exponentialRampToValueAtTime(126, time + 0.095);

    bodyGain.gain.setValueAtTime(0.0001, time);
    bodyGain.gain.linearRampToValueAtTime(0.32 * velocity, time + 0.003);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.12);

    bodyOsc.connect(bodyGain);
    bodyGain.connect(bus);
    this._disconnectOnEnd(bodyOsc, bodyGain);
    bodyOsc.start(time);
    bodyOsc.stop(time + 0.13);

    // 2. Stereo Gated Reverb White/Pink Noise Burst
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this._buffers.snareNoise;

    const filter = ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.setValueAtTime(420, time);

    const presence = ctx.createBiquadFilter();
    presence.type = "peaking";
    presence.frequency.setValueAtTime(2600, time);
    presence.Q.setValueAtTime(0.9, time);
    presence.gain.setValueAtTime(4.0, time);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.28 * velocity, time);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.27);

    noiseSrc.connect(filter);
    filter.connect(presence);
    presence.connect(noiseGain);
    noiseGain.connect(bus);

    // Touch of lush hall ambience behind the gate
    if (this.drumsRevSend) {
      noiseGain.connect(this.drumsRevSend);
    }

    this._disconnectOnEnd(noiseSrc, noiseGain);
    noiseSrc.start(time);
    noiseSrc.stop(time + 0.28);
  }

  _triggerSynthTom(ctx, time, startFreq, pan, velocity = 0.9) {
    const bus = this.trackBuses.drums;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const panner = this._createPanner(ctx, pan, time);

    osc.type = "triangle";
    osc.frequency.setValueAtTime(startFreq, time);
    osc.frequency.exponentialRampToValueAtTime(startFreq * 0.42, time + 0.18);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.34 * velocity, time + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.19);

    osc.connect(gain);
    gain.connect(panner);
    panner.connect(bus);

    if (this.drumsRevSend) {
      panner.connect(this.drumsRevSend);
    }

    this._disconnectOnEnd(osc, panner);
    osc.start(time);
    osc.stop(time + 0.2);
  }

  _triggerHat(ctx, time, isOpen, velocity) {
    const bus = this.trackBuses.drums;
    const src = ctx.createBufferSource();
    src.buffer = this._buffers.hatNoise;

    const hpf = ctx.createBiquadFilter();
    hpf.type = "highpass";
    hpf.frequency.setValueAtTime(isOpen ? 5800 : 7200, time);

    const dur = isOpen ? 0.17 : 0.048;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.24 * velocity, time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    const panner = this._createPanner(ctx, isOpen ? -0.22 : 0.2, time);

    src.connect(hpf);
    hpf.connect(gain);
    gain.connect(panner);
    panner.connect(bus);

    this._disconnectOnEnd(src, panner);
    src.start(time);
    src.stop(time + dur + 0.01);
  }

  _triggerCrash(ctx, time, velocity = 0.28) {
    const bus = this.trackBuses.drums;
    const src = ctx.createBufferSource();
    src.buffer = this._buffers.crashNoise;

    const hpf = ctx.createBiquadFilter();
    hpf.type = "highpass";
    hpf.frequency.setValueAtTime(3400, time);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(velocity, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 1.25);

    src.connect(hpf);
    hpf.connect(gain);
    gain.connect(bus);

    if (this.drumsRevSend) {
      gain.connect(this.drumsRevSend);
    }

    this._disconnectOnEnd(src, gain);
    src.start(time);
    src.stop(time + 1.3);
  }

  _triggerUrgentPulse(ctx, time, vol) {
    // High F#6 (1479.98Hz) harmonic synth pulse adding urgency when timer < 10s
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const pan = this._createPanner(ctx, 0.35, time);

    osc.type = "triangle";
    osc.frequency.setValueAtTime(mtof(90), time); // F#6
    osc.frequency.exponentialRampToValueAtTime(mtof(78), time + 0.045);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(vol, time + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);

    osc.connect(gain);
    gain.connect(pan);
    pan.connect(this.trackBuses.arp);

    this._disconnectOnEnd(osc, pan);
    osc.start(time);
    osc.stop(time + 0.06);
  }

  // --------------------------------------------------------------------------
  // Track 2 Synthesis: Rolling Stereo Analog Bass (Dual Detuned Saw + Sub + Env LPF)
  // --------------------------------------------------------------------------
  _scheduleBass(ctx, mode, step128, stepInBar, time, stepDur) {
    if (mode === "title") {
      if (!TITLE_BASS_BAR[stepInBar]) return;
      // Warm deep root bass pulse for title screen
      const barRoots = [42, 38, 45, 40, 42, 38, 45, 40];
      const barIdx = Math.floor(step128 / 16);
      const midi = barRoots[barIdx] + (stepInBar === 6 || stepInBar === 14 ? 7 : 0);
      this._triggerAnalogBassNote(ctx, mtof(midi), time, stepDur * 2.4, mode, false);
      return;
    }

    const midi = BASS_PATTERN_128[step128];
    if (!midi) return;

    // Built-in sidechain-style pumping groove: off-beats push out harder than kick downbeats!
    const isKickBeat = stepInBar % 4 === 0;
    this._triggerAnalogBassNote(ctx, mtof(midi), time, stepDur * 0.92, mode, isKickBeat);
  }

  _triggerAnalogBassNote(ctx, freq, time, dur, mode, duckForKick) {
    const bus = this.trackBuses.bass;
    const profile = MODE_PROFILES[mode] || MODE_PROFILES.normal;

    // Dual detuned stereo sawtooth oscillators + centered sub-triangle foundation
    const sawL = ctx.createOscillator();
    const sawR = ctx.createOscillator();
    const subOsc = ctx.createOscillator();

    sawL.type = "sawtooth";
    sawR.type = "sawtooth";
    subOsc.type = "triangle";

    sawL.frequency.setValueAtTime(freq, time);
    sawR.frequency.setValueAtTime(freq, time);
    // Keep sub oscillator in deep 45Hz-95Hz chest pocket
    const subFreq = freq >= 98 ? freq * 0.5 : freq;
    subOsc.frequency.setValueAtTime(subFreq, time);

    sawL.detune.setValueAtTime(-11, time);
    sawR.detune.setValueAtTime(11, time);

    const panL = this._createPanner(ctx, -0.34, time);
    const panR = this._createPanner(ctx, 0.34, time);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.setValueAtTime(mode === "title" ? 1.4 : 3.1, time);

    const peakCutoff = profile.bassPeakCutoff;
    const baseCutoff = mode === "title" ? 190 : 220;
    filter.frequency.setValueAtTime(peakCutoff, time);
    filter.frequency.exponentialRampToValueAtTime(baseCutoff, time + Math.min(0.14, dur * 0.85));

    const env = ctx.createGain();
    const attack = duckForKick ? 0.018 : 0.005;
    const peakGain = duckForKick ? 0.16 : 0.23;

    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(peakGain, time + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.02);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, time);
    subGain.gain.linearRampToValueAtTime(duckForKick ? 0.14 : 0.19, time + attack);
    subGain.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.02);

    sawL.connect(panL);
    sawR.connect(panR);
    panL.connect(filter);
    panR.connect(filter);
    filter.connect(env);
    env.connect(bus);

    subOsc.connect(subGain);
    subGain.connect(bus);

    const stopAt = time + dur + 0.03;
    this._disconnectOnEnd(sawL, env);
    this._disconnectOnEnd(subOsc, subGain);
    sawL.start(time);
    sawR.start(time);
    subOsc.start(time);
    sawL.stop(stopAt);
    sawR.stop(stopAt);
    subOsc.stop(stopAt);
  }

  // --------------------------------------------------------------------------
  // Track 3 Synthesis: Lush Sunset Chord Pads (Warm Polysynth 7th/9th Chords)
  // --------------------------------------------------------------------------
  _scheduleSunsetPad(ctx, mode, barIdx, time, chordDur, customNotes = null) {
    const bus = this.trackBuses.pad;
    const chord = PAD_CHORDS_8BARS[barIdx % PAD_CHORDS_8BARS.length];
    const notes = customNotes || chord.notes;
    const count = notes.length;

    const voiceGainVal = (mode === "title" ? 0.072 : 0.058) * (4 / Math.max(4, count));
    const attack = mode === "title" ? 0.34 : 0.18;
    const release = 0.42;

    for (let i = 0; i < count; i++) {
      const freq = mtof(notes[i]);
      const spreadPan = count > 1 ? -0.46 + (i / (count - 1)) * 0.92 : 0;

      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = "sawtooth";
      osc2.type = "triangle";
      osc1.frequency.setValueAtTime(freq, time);
      osc2.frequency.setValueAtTime(freq, time);
      osc1.detune.setValueAtTime(-13 + i * 2, time);
      osc2.detune.setValueAtTime(13 - i * 2, time);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, time);
      env.gain.linearRampToValueAtTime(voiceGainVal, time + attack);
      env.gain.setValueAtTime(voiceGainVal * 0.88, time + Math.max(attack + 0.02, chordDur - 0.08));
      env.gain.exponentialRampToValueAtTime(0.0001, time + chordDur + release);

      const panner = this._createPanner(ctx, spreadPan, time);

      osc1.connect(env);
      osc2.connect(env);
      env.connect(panner);
      panner.connect(bus);

      const stopAt = time + chordDur + release + 0.04;
      this._disconnectOnEnd(osc1, panner);
      osc1.start(time);
      osc2.start(time);
      osc1.stop(stopAt);
      osc2.stop(stopAt);
    }
  }

  // --------------------------------------------------------------------------
  // Track 4 Synthesis: Sparkling Stereo 16th-Note Synth Arpeggio
  // --------------------------------------------------------------------------
  _scheduleArpeggio(ctx, mode, barIdx, stepInBar, time, stepDur) {
    // In title screen, play dreamy sparse starlight notes every 4 steps
    if (mode === "title" && stepInBar % 4 !== 0) return;

    const pattern = ARP_PATTERNS_8BARS[barIdx % ARP_PATTERNS_8BARS.length];
    let midi = pattern[stepInBar];

    // In urgent mode (< 10s), shift alternate steps up an octave for breathless driving tension!
    if (mode === "urgent" && stepInBar % 2 === 1 && midi < 81) {
      midi += 12;
    }

    const freq = mtof(midi);
    const bus = this.trackBuses.arp;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = "triangle";
    osc2.type = "sawtooth";
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq, time);
    osc2.detune.setValueAtTime(8, time);

    const mix2 = ctx.createGain();
    mix2.gain.setValueAtTime(mode === "title" ? 0.18 : 0.36, time);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.setValueAtTime(2.0, time);
    const peakCut = mode === "urgent" ? 5400 : mode === "turbo" ? 4800 : mode === "title" ? 2200 : 3800;
    filter.frequency.setValueAtTime(peakCut, time);
    filter.frequency.exponentialRampToValueAtTime(620, time + stepDur * 0.9);

    const dur = mode === "title" ? stepDur * 2.2 : stepDur * 0.85;
    const accent = stepInBar % 4 === 0 ? 1.15 : stepInBar % 2 === 0 ? 0.95 : 0.78;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(0.11 * accent, time + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.02);

    // Smooth stereo auto-pan across left/right horizon
    const panPos = Math.sin((barIdx * 16 + stepInBar) * 0.65) * 0.58;
    const panner = this._createPanner(ctx, panPos, time);

    osc1.connect(filter);
    osc2.connect(mix2);
    mix2.connect(filter);
    filter.connect(env);
    env.connect(panner);
    panner.connect(bus);

    const stopAt = time + dur + 0.03;
    this._disconnectOnEnd(osc1, panner);
    osc1.start(time);
    osc2.start(time);
    osc1.stop(stopAt);
    osc2.stop(stopAt);
  }

  // --------------------------------------------------------------------------
  // Track 5 Synthesis: Heroic Vice-City Lead Melody (Dual Synth + Glide + LFO Vibrato)
  // --------------------------------------------------------------------------
  _scheduleLead(ctx, mode, step128, totalSteps, stepInBar, time, stepDur) {
    if (mode === "title") return;

    if (mode === "urgent") {
      const ev = URGENT_LEAD_MAP.get(step128 % 64);
      if (ev) {
        this._triggerLeadVoice(ctx, ev, time, stepDur, mode);
      }
      return;
    }

    // In 'normal' mode: build highway groove for the first 3.75 bars (60 steps),
    // then enter heroically with the pickup at step 60 into Bar 5 mid-run & subsequent choruses!
    // In 'turbo' mode (motorcycle / supercar invincible dash): 100% immediate full-throttle lead!
    if (mode === "normal") {
      if (totalSteps < 60) return;
      // On later 16-bar cycles, give 2 bars of cool breathing space at cycle start so lead feels dynamic & alive
      const stepIn256 = totalSteps % 256;
      if (totalSteps >= 128 && stepIn256 < 30 && stepInBar < 14) return;
    }

    const ev = HEROIC_LEAD_MAP.get(step128);
    if (ev) {
      this._triggerLeadVoice(ctx, ev, time, stepDur, mode);
    }
  }

  _triggerLeadVoice(ctx, ev, time, stepDur, mode) {
    const bus = this.trackBuses.lead;
    const targetFreq = mtof(ev.note);
    const noteDur = Math.max(stepDur * 0.85, ev.dur * stepDur * 0.94);
    const isTurbo = mode === "turbo";

    // Dual detuned lead oscillators (Sawtooth + Pulse/Square blend)
    const oscSaw = ctx.createOscillator();
    const oscSq = ctx.createOscillator();
    oscSaw.type = "sawtooth";
    oscSq.type = "square";

    const startFreq = ev.slideFrom ? mtof(ev.slideFrom) : targetFreq;
    oscSaw.frequency.setValueAtTime(startFreq, time);
    oscSq.frequency.setValueAtTime(startFreq, time);
    if (ev.slideFrom) {
      const glideTime = Math.min(0.042, noteDur * 0.25);
      oscSaw.frequency.exponentialRampToValueAtTime(targetFreq, time + glideTime);
      oscSq.frequency.exponentialRampToValueAtTime(targetFreq, time + glideTime);
    }

    oscSaw.detune.setValueAtTime(isTurbo ? -11 : -8, time);
    oscSq.detune.setValueAtTime(isTurbo ? 11 : 8, time);

    const sqMix = ctx.createGain();
    sqMix.gain.setValueAtTime(0.55, time);

    // Optional octave-up shimmer oscillator active during vehicle 'turbo' overdrive!
    let oscOct = null;
    let octMix = null;
    if (isTurbo) {
      oscOct = ctx.createOscillator();
      oscOct.type = "sawtooth";
      oscOct.frequency.setValueAtTime(startFreq * 2, time);
      if (ev.slideFrom) {
        oscOct.frequency.exponentialRampToValueAtTime(targetFreq * 2, time + Math.min(0.042, noteDur * 0.25));
      }
      oscOct.detune.setValueAtTime(5, time);
      octMix = ctx.createGain();
      octMix.gain.setValueAtTime(0.22, time);
    }

    // Expressive Delayed Vibrato LFO on sustained singing notes
    let lfo = null;
    let lfoDepth = null;
    if (ev.vib && noteDur >= 0.24) {
      lfo = ctx.createOscillator();
      lfo.type = "sine";
      lfo.frequency.setValueAtTime(5.6, time);

      lfoDepth = ctx.createGain();
      lfoDepth.gain.setValueAtTime(0.0001, time);
      lfoDepth.gain.setValueAtTime(0.0001, time + 0.1);
      lfoDepth.gain.linearRampToValueAtTime(16, time + Math.min(noteDur, 0.28)); // +/- 16 cents singing vibrato

      lfo.connect(lfoDepth);
      lfoDepth.connect(oscSaw.detune);
      lfoDepth.connect(oscSq.detune);
    }

    // Singing analog lowpass filter envelope
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.setValueAtTime(isTurbo ? 2.1 : 1.7, time);
    const peakCut = isTurbo ? 5800 : mode === "urgent" ? 4900 : 4200;
    const sustainCut = isTurbo ? 3100 : 2350;
    filter.frequency.setValueAtTime(peakCut, time);
    filter.frequency.exponentialRampToValueAtTime(sustainCut, time + Math.min(0.22, noteDur * 0.75));

    const env = ctx.createGain();
    const peakGain = isTurbo ? 0.18 : 0.155;
    const release = 0.085;
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(peakGain, time + 0.012);
    env.gain.setValueAtTime(peakGain * 0.86, time + Math.max(0.02, noteDur - 0.02));
    env.gain.exponentialRampToValueAtTime(0.0001, time + noteDur + release);

    const panner = this._createPanner(ctx, -0.05, time);

    oscSaw.connect(filter);
    oscSq.connect(sqMix);
    sqMix.connect(filter);
    if (oscOct && octMix) {
      oscOct.connect(octMix);
      octMix.connect(filter);
    }
    filter.connect(env);
    env.connect(panner);
    panner.connect(bus);

    const stopAt = time + noteDur + release + 0.03;
    this._disconnectOnEnd(oscSaw, panner);
    oscSaw.start(time);
    oscSq.start(time);
    oscSaw.stop(stopAt);
    oscSq.stop(stopAt);

    if (oscOct) {
      oscOct.start(time);
      oscOct.stop(stopAt);
    }
    if (lfo) {
      lfo.start(time);
      lfo.stop(stopAt);
    }
  }
}

export default MusicSequencer;
