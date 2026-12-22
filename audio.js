// Procedural Web Audio API Sound Engine & Road-Trip Groove (0 external audio asset latency)

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engineOsc = null;
    this.engineGain = null;
    this.bgmTimer = null;
    this.stepIdx = 0;
    this.isPlayingBgm = false;
    this.vehicleActive = false;
  }

  init() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.muted) {
      this.setVehicleEngine(false);
    }
    return this.muted;
  }

  _tone(freq, dur, type = "triangle", vol = 0.16, slideTo = null, delay = 0, pan = 0) {
    if (this.muted || !this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t0);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    }
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    if (this.ctx.createStereoPanner && pan !== 0) {
      const panner = this.ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), t0);
      osc.connect(gain);
      gain.connect(panner);
      panner.connect(this.ctx.destination);
    } else {
      osc.connect(gain);
      gain.connect(this.ctx.destination);
    }
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  _noise(dur, vol = 0.12, filterFreq = 1200, filterType = "bandpass", delay = 0) {
    if (this.muted || !this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.45));
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filt = this.ctx.createBiquadFilter();
    filt.type = filterType;
    filt.frequency.setValueAtTime(filterFreq, t0);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    src.connect(filt);
    filt.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(t0);
  }

  playLaneSwitch(dir = 0) {
    this.init();
    this._noise(0.11, 0.09, 1450, "bandpass", 0);
    this._tone(320, 0.1, "sine", 0.09, 520, 0, dir * 0.45);
  }

  playJump() {
    this.init();
    this._tone(210, 0.18, "triangle", 0.18, 560);
    this._tone(420, 0.12, "sine", 0.09, 780, 0.04);
  }

  playRoll() {
    this.init();
    this._noise(0.14, 0.12, 720, "lowpass");
    this._tone(360, 0.14, "sine", 0.12, 130);
  }

  playFood(kind = "burger", combo = 1) {
    this.init();
    const boost = Math.min(combo - 1, 6) * 32;
    if (kind === "cola") {
      // Fizzy soda pop + refreshing chime
      this._noise(0.16, 0.11, 3600, "highpass");
    } else {
      // Crisp bite crunch
      this._noise(0.09, 0.13, 1800, "bandpass");
    }
    this._tone(523.25 + boost, 0.11, "triangle", 0.16);
    this._tone(659.25 + boost, 0.11, "triangle", 0.16, null, 0.07);
    this._tone(783.99 + boost, 0.18, "sine", 0.18, 1046.5 + boost, 0.14);
  }

  playVehiclePickup(isCar = false) {
    this.init();
    // Throaty ignition rev + heroic power chord
    this._tone(isCar ? 95 : 82, 0.42, "sawtooth", 0.17, isCar ? 250 : 220);
    this._tone(440, 0.14, "square", 0.09, null, 0.06);
    this._tone(554.37, 0.14, "square", 0.09, null, 0.13);
    this._tone(659.25, 0.28, "triangle", 0.16, 880, 0.2);
    this.setVehicleEngine(true, isCar);
  }

  setVehicleEngine(active, isCar = false) {
    this.vehicleActive = active;
    if (!this.ctx) return;
    if (active && !this.muted) {
      if (!this.engineOsc) {
        const osc = this.ctx.createOscillator();
        const filt = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.value = isCar ? 108 : 88;
        filt.type = "lowpass";
        filt.frequency.value = 380;
        gain.gain.value = 0.055;
        osc.connect(filt);
        filt.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start();
        this.engineOsc = osc;
        this.engineGain = gain;
      } else {
        this.engineOsc.frequency.setTargetAtTime(isCar ? 112 : 90, this.ctx.currentTime, 0.08);
      }
    } else if (this.engineOsc) {
      try {
        this.engineGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.05);
        const oldOsc = this.engineOsc;
        this.engineOsc = null;
        this.engineGain = null;
        setTimeout(() => {
          try { oldOsc.stop(); } catch (_) {}
        }, 120);
      } catch (_) {}
    }
  }

  playSmash() {
    this.init();
    this._noise(0.18, 0.18, 950, "bandpass");
    this._tone(180, 0.15, "sawtooth", 0.14, 75);
    this._tone(880, 0.12, "triangle", 0.11, 1180, 0.04);
  }

  playHit(hazardKind = "pothole") {
    this.init();
    if (hazardKind === "dog") {
      // Fierce double dog bark!
      this._tone(230, 0.11, "sawtooth", 0.2, 125, 0);
      this._noise(0.09, 0.14, 900, "bandpass", 0);
      this._tone(250, 0.13, "sawtooth", 0.2, 115, 0.13);
      this._noise(0.1, 0.14, 900, "bandpass", 0.13);
    } else if (hazardKind === "cat") {
      // Angry street-cat yowl!
      this._tone(680, 0.16, "sawtooth", 0.14, 1120, 0);
      this._tone(1120, 0.2, "sawtooth", 0.13, 490, 0.14);
    } else {
      // Heavy pothole thud
      this._noise(0.22, 0.22, 340, "lowpass");
    }
    // Stumble downward slide
    this._tone(260, 0.28, "triangle", 0.18, 92, 0.05);
  }

  playUrgentTick() {
    this.init();
    this._tone(980, 0.06, "sine", 0.08, 860);
  }

  playGameOver() {
    this.init();
    this.setVehicleEngine(false);
    this._tone(440, 0.18, "triangle", 0.16, 392, 0);
    this._tone(392, 0.18, "triangle", 0.16, 349.23, 0.18);
    this._tone(329.63, 0.42, "triangle", 0.18, 261.63, 0.36);
  }

  startBgm() {
    this.init();
    if (this.isPlayingBgm) return;
    this.isPlayingBgm = true;
    this.stepIdx = 0;
    // Upbeat 126 BPM open-highway groove (A minor pentatonic / Dorian road-trip bass & skank)
    const bassNotes = [110, 110, 130.81, 146.83, 164.81, 146.83, 130.81, 98.0];
    const leadNotes = [440, 0, 523.25, 587.33, 659.25, 0, 587.33, 523.25];
    const tick = () => {
      if (!this.isPlayingBgm) return;
      if (!this.muted && this.ctx && this.ctx.state === "running") {
        const i = this.stepIdx % 8;
        const bass = bassNotes[i] * (this.vehicleActive ? 1.122 : 1.0);
        this._tone(bass, 0.16, "triangle", 0.075, bass * 0.98);
        if (i % 2 === 1) {
          this._noise(0.045, 0.035, 4500, "highpass");
        }
        if (i === 2 || i === 6) {
          this._noise(0.08, 0.05, 1500, "bandpass");
        }
        if (leadNotes[i] > 0 && (this.stepIdx % 16 < 8 || this.vehicleActive)) {
          this._tone(leadNotes[i], 0.12, "sine", 0.04);
        }
        this.stepIdx++;
      }
      const interval = this.vehicleActive ? 185 : 225;
      this.bgmTimer = setTimeout(tick, interval);
    };
    tick();
  }

  stopBgm() {
    this.isPlayingBgm = false;
    if (this.bgmTimer) {
      clearTimeout(this.bgmTimer);
      this.bgmTimer = null;
    }
    this.setVehicleEngine(false);
  }
}
