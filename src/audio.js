/**
 * Small Web Audio layer. No external files: short synthesized stingers
 * plus a quiet wind bed so the dome feels alive.
 */
export class GameAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.stepTimer = 0;
    this.whooshTimer = 0;
    this.hitCooldown = 0;
  }

  unlock() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.82;
      this.master.connect(this.ctx.destination);
      this._startWind();
    } else if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  update(dt, player, web) {
    if (this.hitCooldown > 0) this.hitCooldown -= dt;
    if (!this.ctx) return;

    const speed = player.getSpeed();
    if (player.isGrounded && speed > 3.2) {
      this.stepTimer -= dt;
      const interval = Math.max(0.28, 0.52 - speed * 0.012);
      if (this.stepTimer <= 0) {
        this.stepTimer = interval;
        this.step(speed);
      }
    } else {
      this.stepTimer = 0;
    }

    if (web.isAttached && speed > 16) {
      this.whooshTimer -= dt;
      if (this.whooshTimer <= 0) {
        this.whooshTimer = 0.55;
        this.whoosh(Math.min(1, speed / 40));
      }
    }
  }

  jump() {
    this._tone({ type: 'sine', freq: 220, freqTo: 420, dur: 0.12, gain: 0.12 });
  }

  land() {
    this._noise({ dur: 0.14, gain: 0.16, filterFreq: 180, filterTo: 70 });
  }

  step(speed) {
    this._noise({ dur: 0.05, gain: 0.035 + Math.min(0.04, speed * 0.001), filterFreq: 240, filterTo: 90 });
  }

  webShot() {
    this._noise({ dur: 0.16, gain: 0.2, filterFreq: 1800, filterTo: 320 });
    this._tone({ type: 'triangle', freq: 640, freqTo: 180, dur: 0.14, gain: 0.08 });
  }

  webRelease() {
    this._tone({ type: 'sine', freq: 300, freqTo: 140, dur: 0.1, gain: 0.07 });
  }

  whoosh(amount) {
    this._noise({ dur: 0.22, gain: 0.05 * amount, filterFreq: 900, filterTo: 400 });
  }

  tether() {
    this._tone({ type: 'sawtooth', freq: 160, freqTo: 90, dur: 0.18, gain: 0.07 });
    this._noise({ dur: 0.12, gain: 0.1, filterFreq: 700, filterTo: 200 });
  }

  pin() {
    this._tone({ type: 'triangle', freq: 140, freqTo: 70, dur: 0.28, gain: 0.1 });
    this._noise({ dur: 0.2, gain: 0.12, filterFreq: 500, filterTo: 120 });
  }

  plant() {
    this._tone({ type: 'sine', freq: 392, freqTo: 523, dur: 0.16, gain: 0.08 });
    this._noise({ dur: 0.1, gain: 0.06, filterFreq: 1200, filterTo: 500 });
  }

  plantReady() {
    this._tone({ type: 'triangle', freq: 784, freqTo: 1046, dur: 0.12, gain: 0.12 });
    this._tone({ type: 'triangle', freq: 1046, freqTo: 1318, dur: 0.14, gain: 0.1, delay: 0.1 });
    this._tone({ type: 'sine', freq: 1568, freqTo: 2093, dur: 0.18, gain: 0.07, delay: 0.22 });
  }

  ropeSnap() {
    this._noise({ dur: 0.12, gain: 0.16, filterFreq: 1400, filterTo: 280 });
    this._tone({ type: 'triangle', freq: 520, freqTo: 140, dur: 0.16, gain: 0.08 });
  }

  oxygenWarn() {
    this._tone({ type: 'sine', freq: 440, freqTo: 220, dur: 0.35, gain: 0.08 });
    this._tone({ type: 'triangle', freq: 220, freqTo: 110, dur: 0.4, gain: 0.06, delay: 0.12 });
  }

  treeHit() {
    if (this.hitCooldown > 0) return;
    this.hitCooldown = 0.22;
    this._noise({ dur: 0.09, gain: 0.12, filterFreq: 420, filterTo: 140 });
    this._tone({ type: 'square', freq: 110, freqTo: 70, dur: 0.08, gain: 0.04 });
  }

  treeFall() {
    this._noise({ dur: 0.55, gain: 0.18, filterFreq: 280, filterTo: 60 });
    this._tone({ type: 'sine', freq: 90, freqTo: 40, dur: 0.5, gain: 0.1 });
  }

  monsterDown() {
    this._tone({ type: 'triangle', freq: 180, freqTo: 55, dur: 0.32, gain: 0.12 });
  }

  boom() {
    this._noise({ dur: 0.45, gain: 0.42, filterFreq: 220, filterTo: 50 });
    this._tone({ type: 'sine', freq: 90, freqTo: 34, dur: 0.42, gain: 0.28 });
    this._tone({ type: 'sawtooth', freq: 180, freqTo: 60, dur: 0.28, gain: 0.12 });
    this._tone({ type: 'triangle', freq: 520, freqTo: 140, dur: 0.16, gain: 0.08, delay: 0.04 });
  }

  wave() {
    this._noise({ dur: 0.42, gain: 0.42, filterFreq: 240, filterTo: 70 });
    this._tone({ type: 'sawtooth', freq: 98, freqTo: 196, dur: 0.55, gain: 0.34 });
    this._tone({ type: 'square', freq: 196, freqTo: 392, dur: 0.4, gain: 0.16, delay: 0.1 });
    this._tone({ type: 'triangle', freq: 392, freqTo: 784, dur: 0.46, gain: 0.22, delay: 0.22 });
    this._tone({ type: 'sine', freq: 784, freqTo: 988, dur: 0.55, gain: 0.18, delay: 0.38 });
  }

  countdown(sec) {
    const last = sec <= 1;
    this._tone({
      type: 'square',
      freq: last ? 880 : 440 + (5 - sec) * 70,
      freqTo: last ? 660 : 360,
      dur: last ? 0.22 : 0.09,
      gain: last ? 0.22 : 0.14,
    });
  }

  reward() {
    this._tone({ type: 'sine', freq: 523, freqTo: 784, dur: 0.18, gain: 0.09 });
    this._tone({ type: 'sine', freq: 784, freqTo: 1046, dur: 0.22, gain: 0.07, delay: 0.08 });
  }

  _startWind() {
    const seconds = 2;
    const rate = this.ctx.sampleRate;
    const buffer = this.ctx.createBuffer(1, rate * seconds, rate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.98 + white * 0.02;
      data[i] = last * 3.2;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    const gain = this.ctx.createGain();
    gain.gain.value = 0.07;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start();
  }

  _tone({ type = 'sine', freq = 440, freqTo = freq, dur = 0.15, gain = 0.1, delay = 0 }) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const amp = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(30, freq), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqTo), now + dur);
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + Math.min(0.03, dur * 0.3));
    amp.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(amp);
    amp.connect(this.master);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  _noise({ dur = 0.12, gain = 0.1, filterFreq = 800, filterTo = 200 }) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const length = Math.floor(this.ctx.sampleRate * dur);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(filterFreq, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, filterTo), now + dur);
    const amp = this.ctx.createGain();
    amp.gain.setValueAtTime(gain, now);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(filter);
    filter.connect(amp);
    amp.connect(this.master);
    src.start(now);
    src.stop(now + dur + 0.02);
  }
}
