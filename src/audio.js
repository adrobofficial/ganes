/**
 * Rich Web Audio sound layer.
 *
 * Everything is synthesized at runtime: no audio files to download. The mix is
 * one master gain into a compressor so stacked effects never clip, plus two
 * continuous beds (wind that follows player speed, and a thin air-rush layer)
 * so the world always feels alive.
 */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Pentatonic ladder: keeps every short feedback blip musical, so a combo
// literally climbs in pitch instead of turning into noise.
const PENTA = [0, 2, 4, 7, 9, 12, 14, 16];
const note = (semi, base = 440) => base * Math.pow(2, semi / 12);

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.comp = null;
    this.noiseBuffer = null;

    this.stepTimer = 0;
    this.whooshTimer = 0;
    this.hitCooldown = 0;
    this.coinCooldown = 0;
    this.comboCooldown = 0;
    this.heartTimer = 0;
    this.alertCooldown = 0;
    this.ambientTimer = 5;
    this.time = 0;
    this.lastComboPitch = 0;

    this.windGain = null;
    this.windFilter = null;
    this.rushGain = null;
    this.rushFilter = null;

    // Weather beds: a gusty storm rumble and a muffled snowfall hush.
    this.stormGain = null;
    this.stormFilter = null;
    this.hushGain = null;
    this.winterAmount = 0;
    this.windAmount = 0;
    this.gustTimer = 2;
  }

  unlock() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.78;

      this.comp = this.ctx.createDynamicsCompressor();
      this.comp.threshold.value = -16;
      this.comp.knee.value = 24;
      this.comp.ratio.value = 4;
      this.comp.attack.value = 0.004;
      this.comp.release.value = 0.25;

      this.master.connect(this.comp);
      this.comp.connect(this.ctx.destination);
      this._startBeds();
    } else if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  /**
   * Per-frame mix + procedural ambience.
   * state: { oxygen: 0..1 } so the layer can add a low-oxygen heartbeat.
   */
  update(dt, player, web, state = {}) {
    this.time += dt;
    if (this.hitCooldown > 0) this.hitCooldown -= dt;
    if (this.coinCooldown > 0) this.coinCooldown -= dt;
    if (this.comboCooldown > 0) this.comboCooldown -= dt;
    if (this.alertCooldown > 0) this.alertCooldown -= dt;
    if (!this.ctx) return;

    const speed = player.getSpeed();

    if (player.isGrounded && speed > 3.2) {
      this.stepTimer -= dt;
      const interval = Math.max(0.26, 0.5 - speed * 0.012);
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
        this.whooshTimer = 0.5;
        this.whoosh(Math.min(1, speed / 40));
      }
    }

    // Wind follows the swing: louder and brighter the faster you move.
    if (this.windGain && this.windFilter) {
      const now = this.ctx.currentTime;
      const wind = 0.008 + Math.min(0.045, speed * 0.0011);
      this.windGain.gain.setTargetAtTime(wind, now, 0.18);
      this.windFilter.frequency.setTargetAtTime(360 + Math.min(1350, speed * 26), now, 0.18);
      if (this.rushGain) {
        const rush = clamp((speed - 20) / 32, 0, 1) * 0.035;
        this.rushGain.gain.setTargetAtTime(Math.max(0.0001, rush), now, 0.12);
      }
    }

    // Weather layers: the storm bed swells with the wind event, the hush bed
    // muffles everything a little while it snows.
    const winter = state.winter != null ? state.winter : 0;
    const windAmt = state.wind != null ? state.wind : 0;
    this.winterAmount = winter;
    this.windAmount = windAmt;
    if (this.stormGain && this.stormFilter && this.hushGain) {
      const now = this.ctx.currentTime;
      const swell = 0.5 + 0.5 * Math.sin(this.time * 1.7 + Math.sin(this.time * 0.4) * 2);
      const storm = windAmt * (0.028 + 0.026 * swell);
      this.stormGain.gain.setTargetAtTime(Math.max(0.0001, storm), now, 0.45);
      this.stormFilter.frequency.setTargetAtTime(400 + windAmt * 620, now, 0.6);
      this.hushGain.gain.setTargetAtTime(Math.max(0.0001, winter * 0.011), now, 0.9);
    }
    if (windAmt > 0.35) {
      this.gustTimer -= dt;
      if (this.gustTimer <= 0) {
        this.gustTimer = 2.8 + Math.random() * 3.6;
        this.windGust();
      }
    } else {
      this.gustTimer = 1.6;
    }

    // Low oxygen: the forest starts to sound like your own pulse.
    const oxygen = state.oxygen != null ? state.oxygen : 1;
    if (oxygen < 0.3) {
      this.heartTimer -= dt;
      if (this.heartTimer <= 0) {
        const bad = oxygen < 0.14;
        this.heartTimer = bad ? 0.52 : 0.86;
        this.heartbeat(bad ? 1.45 : 1);
      }
    } else {
      this.heartTimer = 0;
    }

    // Birds and crickets, far away and quiet.
    this.ambientTimer -= dt;
    if (this.ambientTimer <= 0) {
      this.ambientTimer = 3.5 + Math.random() * 7;
      if (oxygen >= 0.3) this.ambientChirp();
    }
  }

  // --- Player movement -----------------------------------------------------

  jump() {
    this._tone({ type: 'sine', freq: 230, freqTo: 520, dur: 0.15, gain: 0.12 });
    this._tone({ type: 'triangle', freq: 460, freqTo: 900, dur: 0.1, gain: 0.05, delay: 0.02 });
    this._noise({ dur: 0.14, gain: 0.07, filterFreq: 900, filterTo: 2400, type: 'bandpass' });
  }

  /** force: downward speed on impact in m/s (scales the thump). */
  land(force = 8) {
    const f = clamp(force / 34, 0.12, 1);
    this._noise({ dur: 0.16 + f * 0.16, gain: 0.1 + f * 0.24, filterFreq: 320, filterTo: 60 });
    this._tone({ type: 'sine', freq: 130 + f * 40, freqTo: 40, dur: 0.22 + f * 0.16, gain: 0.1 + f * 0.16 });
    this._tone({ type: 'triangle', freq: 88, freqTo: 55, dur: 0.16, gain: 0.05 + f * 0.06, delay: 0.01 });
    if (f > 0.55) {
      // bone-rattling landing: a little sparkle of debris
      this._noise({ dur: 0.3, gain: 0.08, filterFreq: 2600, filterTo: 700, type: 'bandpass', delay: 0.03 });
    }
  }

  step(speed) {
    const loud = 0.03 + Math.min(0.045, speed * 0.001);
    this._noise({
      dur: 0.05,
      gain: loud,
      filterFreq: 260 + Math.random() * 120,
      filterTo: 80,
    });
    // Deep snow crunches: a short bright scrape on top of the soft footfall.
    if (this.winterAmount > 0.3) {
      const crunch = loud * (0.5 + this.winterAmount * 0.7);
      this._noise({ dur: 0.07, gain: crunch, filterFreq: 2400, filterTo: 1200, type: 'highpass' });
      this._noise({
        dur: 0.1,
        gain: crunch * 0.55,
        filterFreq: 950,
        filterTo: 380,
        type: 'bandpass',
        delay: 0.025,
      });
    }
  }

  /** Snow settles in: airy shimmer drifting down over the forest. */
  snowArrive() {
    this._noise({ dur: 2.4, gain: 0.03, filterFreq: 4200, filterTo: 1400, type: 'bandpass' });
    this._noise({ dur: 2.8, gain: 0.018, filterFreq: 900, filterTo: 380, type: 'bandpass', delay: 0.3 });
    [0, 7, 12].forEach((semi, i) => {
      this._tone({
        type: 'sine',
        freq: note(semi, 1046),
        freqTo: note(semi, 1046) * 0.998,
        dur: 1.2,
        gain: 0.032 - i * 0.006,
        delay: i * 0.2,
      });
    });
  }

  /** The wind arrives with a big gust and a low moan. */
  windArrive() {
    this.windGust();
    this._tone({
      type: 'sawtooth',
      freq: 74,
      freqTo: 42,
      dur: 1.9,
      gain: 0.05,
      vibrato: 5,
      vibratoRate: 4,
    });
  }

  /** The event eases off again: a soft fading band of air. */
  weatherFade(kind = 'winter') {
    this._noise({
      dur: 1.9,
      gain: 0.024,
      filterFreq: kind === 'winter' ? 2800 : 950,
      filterTo: 240,
      type: 'bandpass',
    });
  }

  /** A long gust that swells and pans across the stereo field. */
  windGust() {
    const pan = Math.random() * 1.4 - 0.7;
    this._noise({
      dur: 1.5,
      gain: 0.05,
      filterFreq: 320,
      filterTo: 1050,
      type: 'bandpass',
      pan,
    });
    this._noise({
      dur: 1.1,
      gain: 0.028,
      filterFreq: 1250,
      filterTo: 380,
      type: 'bandpass',
      pan: -pan,
      delay: 0.3,
    });
  }

  // --- Web swinging --------------------------------------------------------

  webShot() {
    // The "thwip": a bright band of noise snapping down, plus a rubbery tone.
    this._noise({ dur: 0.13, gain: 0.2, filterFreq: 3200, filterTo: 620, type: 'bandpass' });
    this._tone({ type: 'triangle', freq: 900, freqTo: 210, dur: 0.11, gain: 0.09 });
    this._tone({ type: 'sawtooth', freq: 1400, freqTo: 420, dur: 0.07, gain: 0.03, delay: 0.015 });
  }

  webAttach() {
    this._tone({ type: 'square', freq: 210, freqTo: 82, dur: 0.07, gain: 0.06 });
    this._noise({ dur: 0.08, gain: 0.09, filterFreq: 1400, filterTo: 500, type: 'bandpass' });
  }

  webRelease() {
    this._noise({ dur: 0.16, gain: 0.05, filterFreq: 2200, filterTo: 600, type: 'bandpass' });
    this._tone({ type: 'sine', freq: 330, freqTo: 140, dur: 0.12, gain: 0.06 });
  }

  whoosh(amount) {
    this._noise({ dur: 0.24, gain: 0.05 * amount, filterFreq: 1100, filterTo: 380, type: 'bandpass' });
  }

  tether() {
    this._tone({ type: 'sawtooth', freq: 175, freqTo: 88, dur: 0.18, gain: 0.07 });
    this._noise({ dur: 0.12, gain: 0.1, filterFreq: 800, filterTo: 220, type: 'bandpass' });
    this._tone({ type: 'square', freq: 660, freqTo: 330, dur: 0.09, gain: 0.035, delay: 0.03 });
  }

  pin() {
    this._tone({ type: 'triangle', freq: 150, freqTo: 66, dur: 0.3, gain: 0.11 });
    this._noise({ dur: 0.22, gain: 0.13, filterFreq: 620, filterTo: 120 });
    // metallic ring so the stake feels permanent
    this._tone({ type: 'triangle', freq: 720, freqTo: 640, dur: 0.36, gain: 0.035, delay: 0.02 });
    this._tone({ type: 'sine', freq: 1080, freqTo: 980, dur: 0.28, gain: 0.022, delay: 0.04 });
  }

  ropeSnap() {
    this._noise({ dur: 0.13, gain: 0.17, filterFreq: 1800, filterTo: 300, type: 'bandpass' });
    this._tone({ type: 'triangle', freq: 560, freqTo: 130, dur: 0.17, gain: 0.09 });
    this._tone({ type: 'sawtooth', freq: 300, freqTo: 90, dur: 0.2, gain: 0.04, delay: 0.02 });
  }

  // --- Forest --------------------------------------------------------------

  plant() {
    this._noise({ dur: 0.12, gain: 0.07, filterFreq: 1300, filterTo: 380 });
    this._tone({ type: 'sine', freq: 392, freqTo: 523, dur: 0.16, gain: 0.09 });
    this._tone({ type: 'sine', freq: 523, freqTo: 659, dur: 0.2, gain: 0.07, delay: 0.1 });
    this._tone({ type: 'triangle', freq: 784, freqTo: 1046, dur: 0.24, gain: 0.04, delay: 0.2 });
  }

  plantReady() {
    this._tone({ type: 'triangle', freq: 784, freqTo: 1046, dur: 0.12, gain: 0.12 });
    this._tone({ type: 'triangle', freq: 1046, freqTo: 1318, dur: 0.14, gain: 0.1, delay: 0.1 });
    this._tone({ type: 'sine', freq: 1568, freqTo: 2093, dur: 0.18, gain: 0.07, delay: 0.22 });
  }

  /** A tree reaching full size: soft rising shimmer. */
  growChime() {
    [0, 4, 7, 12].forEach((semi, i) => {
      this._tone({
        type: 'sine',
        freq: note(semi, 523),
        freqTo: note(semi, 523) * 1.005,
        dur: 0.26,
        gain: 0.045,
        delay: i * 0.07,
      });
    });
  }

  treeHit() {
    if (this.hitCooldown > 0) return;
    this.hitCooldown = 0.2;
    this._noise({ dur: 0.1, gain: 0.13, filterFreq: 520, filterTo: 150, type: 'bandpass' });
    this._tone({ type: 'square', freq: 125, freqTo: 72, dur: 0.09, gain: 0.045 });
  }

  treeFall() {
    this._noise({ dur: 0.14, gain: 0.2, filterFreq: 2600, filterTo: 600, type: 'bandpass' });
    // long wooden creak sliding down in pitch
    this._tone({ type: 'sawtooth', freq: 190, freqTo: 48, dur: 0.75, gain: 0.09, vibrato: 9, vibratoRate: 7 });
    this._tone({ type: 'sine', freq: 95, freqTo: 36, dur: 0.6, gain: 0.13, delay: 0.12 });
    this._noise({ dur: 0.5, gain: 0.18, filterFreq: 340, filterTo: 60, delay: 0.1 });
  }

  // --- Combat --------------------------------------------------------------

  /** combo raises the pitch of the defeat sting: progress you can hear. */
  monsterDown(combo = 1) {
    const k = clamp(combo, 1, 7);
    const base = 150 * Math.pow(1.09, k - 1);
    this._tone({ type: 'triangle', freq: base * 1.7, freqTo: base * 0.62, dur: 0.3, gain: 0.12 });
    this._noise({ dur: 0.24, gain: 0.15, filterFreq: 760, filterTo: 90 });
    this._tone({ type: 'sine', freq: base * 0.62, freqTo: base * 0.3, dur: 0.46, gain: 0.1, delay: 0.02 });
    this._tone({
      type: 'sine',
      freq: note((k - 1) * 2, 1046),
      freqTo: note((k - 1) * 2 + 7, 1046),
      dur: 0.18,
      gain: 0.045,
      delay: 0.12,
    });
  }

  boom() {
    this._noise({ dur: 0.5, gain: 0.42, filterFreq: 260, filterTo: 45 });
    this._noise({ dur: 0.18, gain: 0.3, filterFreq: 4200, filterTo: 900, type: 'highpass' });
    this._tone({ type: 'sine', freq: 110, freqTo: 28, dur: 0.65, gain: 0.34 });
    this._tone({ type: 'sawtooth', freq: 190, freqTo: 58, dur: 0.32, gain: 0.12 });
    // debris raining down + a bright reward sparkle
    this._noise({ dur: 0.7, gain: 0.06, filterFreq: 2800, filterTo: 500, type: 'bandpass', delay: 0.18 });
    [0, 5, 9, 12].forEach((semi, i) => {
      this._tone({
        type: 'sine',
        freq: note(semi, 784),
        freqTo: note(semi, 784) * 1.01,
        dur: 0.22,
        gain: 0.05,
        delay: 0.24 + i * 0.06,
      });
    });
  }

  /**
   * A bound giant bursting: the ropes crack, the trunk-thump hits, splinters
   * spray. power 0.4-1.4 scales loudness and brightness.
   */
  snapBurst(power = 1) {
    const p = clamp(power, 0.35, 1.5);
    // rope crack: two quick highpass snaps
    this._noise({ dur: 0.1, gain: 0.16 * p, filterFreq: 5200, filterTo: 2400, type: 'highpass' });
    this._noise({ dur: 0.12, gain: 0.1 * p, filterFreq: 4200, filterTo: 1800, type: 'highpass', delay: 0.05 });
    // body thump
    this._tone({ type: 'sine', freq: 96, freqTo: 32, dur: 0.5, gain: 0.2 * p });
    this._tone({ type: 'triangle', freq: 150, freqTo: 48, dur: 0.26, gain: 0.09 * p });
    // splinters raining down
    this._noise({ dur: 0.55, gain: 0.07 * p, filterFreq: 2400, filterTo: 600, type: 'bandpass', delay: 0.1 });
  }

  // --- Score / progression -------------------------------------------------

  /** Points blip: pitch climbs with the combo ladder, loudness with the value. */
  points(amount = 100, combo = 1) {
    if (!this.ctx || this.coinCooldown > 0) return;
    this.coinCooldown = 0.05;
    const step = clamp(Math.floor(combo) - 1, 0, PENTA.length - 1);
    const f1 = note(PENTA[step], 880);
    const f2 = note(PENTA[Math.min(step + 2, PENTA.length - 1)], 880);
    const loud = clamp(0.05 + Math.log10(Math.max(10, amount)) * 0.03, 0.05, 0.12);
    this._tone({ type: 'triangle', freq: f1, freqTo: f1 * 1.005, dur: 0.07, gain: loud });
    this._tone({ type: 'triangle', freq: f2, freqTo: f2 * 1.01, dur: 0.11, gain: loud * 0.85, delay: 0.055 });
  }

  /** Combo milestone: a quick fanfare that climbs with the streak. */
  combo(level = 2) {
    if (!this.ctx || this.comboCooldown > 0) return;
    this.comboCooldown = 0.18;
    const k = clamp(level, 2, 9);
    const root = note(clamp((k - 2) * 2, 0, 12), 523);
    [0, 4, 7].forEach((semi, i) => {
      this._tone({
        type: 'square',
        freq: root * Math.pow(2, semi / 12),
        freqTo: root * Math.pow(2, semi / 12) * 1.002,
        dur: 0.09,
        gain: 0.04,
        delay: i * 0.045,
      });
    });
  }

  // --- Waves / rewards -----------------------------------------------------

  wave() {
    this._noise({ dur: 0.45, gain: 0.34, filterFreq: 300, filterTo: 80 });
    this._tone({ type: 'sawtooth', freq: 98, freqTo: 196, dur: 0.55, gain: 0.3 });
    this._tone({ type: 'square', freq: 196, freqTo: 392, dur: 0.42, gain: 0.14, delay: 0.1 });
    this._tone({ type: 'triangle', freq: 392, freqTo: 784, dur: 0.48, gain: 0.2, delay: 0.22 });
    this._tone({ type: 'sine', freq: 784, freqTo: 988, dur: 0.55, gain: 0.16, delay: 0.38 });
    this._tone({ type: 'sine', freq: 1568, freqTo: 1568, dur: 0.5, gain: 0.05, delay: 0.5 });
  }

  /** Wave cleared: bright major arpeggio, the "you did it" button. */
  waveCleared() {
    [0, 4, 7, 12, 16].forEach((semi, i) => {
      this._tone({
        type: 'triangle',
        freq: note(semi, 523),
        freqTo: note(semi, 523) * 1.004,
        dur: 0.3,
        gain: 0.085,
        delay: i * 0.075,
      });
    });
    this._tone({ type: 'sine', freq: 2093, freqTo: 2637, dur: 0.5, gain: 0.045, delay: 0.36 });
    this._noise({ dur: 0.4, gain: 0.05, filterFreq: 5000, filterTo: 1800, type: 'bandpass', delay: 0.1 });
  }

  rewardOpen() {
    this._noise({ dur: 0.45, gain: 0.05, filterFreq: 500, filterTo: 3600, type: 'bandpass' });
    this._tone({ type: 'sine', freq: 392, freqTo: 784, dur: 0.4, gain: 0.06 });
  }

  reward() {
    this._tone({ type: 'sine', freq: 523, freqTo: 784, dur: 0.18, gain: 0.09 });
    this._tone({ type: 'sine', freq: 784, freqTo: 1046, dur: 0.22, gain: 0.07, delay: 0.08 });
  }

  rewardHover() {
    this._tone({ type: 'sine', freq: 1320, freqTo: 1380, dur: 0.05, gain: 0.035 });
  }

  /** Good news gets a soft chime, bad news a dull buzz. Throttled so alerts
   *  that fire in bursts never turn into a drone. */
  alert(kind = 'warn') {
    if (!this.ctx || this.alertCooldown > 0) return;
    this.alertCooldown = 0.4;
    if (kind === 'info') {
      this._tone({ type: 'sine', freq: 660, freqTo: 665, dur: 0.1, gain: 0.04 });
      this._tone({ type: 'sine', freq: 990, freqTo: 995, dur: 0.16, gain: 0.034, delay: 0.07 });
    } else {
      this._tone({ type: 'square', freq: 172, freqTo: 126, dur: 0.14, gain: 0.04 });
      this._tone({ type: 'sine', freq: 86, freqTo: 68, dur: 0.2, gain: 0.04, delay: 0.02 });
    }
  }

  rewardPick() {
    [0, 4, 7, 12, 19].forEach((semi, i) => {
      this._tone({
        type: 'triangle',
        freq: note(semi, 523),
        freqTo: note(semi, 523) * 1.01,
        dur: 0.28,
        gain: 0.08,
        delay: i * 0.06,
      });
    });
    this._tone({ type: 'sine', freq: 1568, freqTo: 2794, dur: 0.55, gain: 0.05, delay: 0.24 });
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
    this._noise({ dur: 0.05, gain: 0.05, filterFreq: 2000, filterTo: 900, type: 'bandpass' });
  }

  // --- Danger / death ------------------------------------------------------

  oxygenWarn() {
    this._tone({ type: 'sine', freq: 440, freqTo: 220, dur: 0.35, gain: 0.08 });
    this._tone({ type: 'triangle', freq: 220, freqTo: 110, dur: 0.4, gain: 0.06, delay: 0.12 });
    this._tone({ type: 'square', freq: 330, freqTo: 330, dur: 0.1, gain: 0.04, delay: 0.3 });
    this._tone({ type: 'square', freq: 330, freqTo: 330, dur: 0.1, gain: 0.04, delay: 0.46 });
  }

  /** scale ~1 = normal pulse, >1 = faster and louder while suffocating. */
  heartbeat(scale = 1) {
    const gain = 0.07 * scale;
    this._tone({ type: 'sine', freq: 78, freqTo: 44, dur: 0.2, gain });
    this._tone({ type: 'sine', freq: 70, freqTo: 38, dur: 0.26, gain: gain * 0.8, delay: 0.19 });
  }

  death() {
    this._tone({ type: 'sawtooth', freq: 240, freqTo: 52, dur: 1.1, gain: 0.16, vibrato: 6, vibratoRate: 5 });
    this._tone({ type: 'sine', freq: 160, freqTo: 34, dur: 1.2, gain: 0.15 });
    this._noise({ dur: 1, gain: 0.12, filterFreq: 900, filterTo: 60 });
    this._tone({ type: 'triangle', freq: 110, freqTo: 55, dur: 0.9, gain: 0.07, delay: 0.25 });
  }

  uiClick() {
    this._tone({ type: 'square', freq: 900, freqTo: 620, dur: 0.045, gain: 0.04 });
  }

  // --- Beds and helpers ----------------------------------------------------

  _startBeds() {
    const rate = this.ctx.sampleRate;
    const buffer = this._noiseBuffer();

    const wind = this.ctx.createBufferSource();
    wind.buffer = buffer;
    wind.loop = true;
    const windFilter = this.ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 380;
    windFilter.Q.value = 0.7;
    const windGain = this.ctx.createGain();
    windGain.gain.value = 0.008;
    wind.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(this.master);
    wind.start(0, Math.random() * 1.4);

    const rush = this.ctx.createBufferSource();
    rush.buffer = buffer;
    rush.loop = true;
    const rushFilter = this.ctx.createBiquadFilter();
    rushFilter.type = 'bandpass';
    rushFilter.frequency.value = 1400;
    rushFilter.Q.value = 1.1;
    const rushGain = this.ctx.createGain();
    rushGain.gain.value = 0.0001;
    rush.connect(rushFilter);
    rushFilter.connect(rushGain);
    rushGain.connect(this.master);
    rush.start(0, Math.random() * 1.4);

    // Storm bed: low band-passed rumble that only opens up during a wind event.
    const storm = this.ctx.createBufferSource();
    storm.buffer = buffer;
    storm.loop = true;
    const stormFilter = this.ctx.createBiquadFilter();
    stormFilter.type = 'bandpass';
    stormFilter.frequency.value = 520;
    stormFilter.Q.value = 0.6;
    const stormGain = this.ctx.createGain();
    stormGain.gain.value = 0.0001;
    storm.connect(stormFilter);
    stormFilter.connect(stormGain);
    stormGain.connect(this.master);
    storm.start(0, Math.random() * 1.4);

    // Hush bed: a soft low bed so snowfall sounds like the world is muffled.
    const hush = this.ctx.createBufferSource();
    hush.buffer = buffer;
    hush.loop = true;
    const hushFilter = this.ctx.createBiquadFilter();
    hushFilter.type = 'lowpass';
    hushFilter.frequency.value = 900;
    const hushGain = this.ctx.createGain();
    hushGain.gain.value = 0.0001;
    hush.connect(hushFilter);
    hushFilter.connect(hushGain);
    hushGain.connect(this.master);
    hush.start(0, Math.random() * 1.4);

    this.windFilter = windFilter;
    this.windGain = windGain;
    this.rushFilter = rushFilter;
    this.rushGain = rushGain;
    this.stormFilter = stormFilter;
    this.stormGain = stormGain;
    this.hushGain = hushGain;
    void rate;
  }

  _noiseBuffer() {
    if (!this.noiseBuffer) {
      const rate = this.ctx.sampleRate;
      const seconds = 2;
      const buffer = this.ctx.createBuffer(1, rate * seconds, rate);
      const data = buffer.getChannelData(0);
      let last = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        last = last * 0.55 + white * 0.45;
        data[i] = last;
      }
      this.noiseBuffer = buffer;
    }
    return this.noiseBuffer;
  }

  ambientChirp() {
    const pan = Math.random() * 1.6 - 0.8;
    if (Math.random() < 0.55) {
      const base = 1750 + Math.random() * 1100;
      const n = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) {
        this._tone({
          type: 'sine',
          freq: base,
          freqTo: base * (1.05 + Math.random() * 0.18),
          dur: 0.06,
          gain: 0.022,
          delay: i * (0.07 + Math.random() * 0.05),
          pan,
        });
      }
    } else {
      const base = 3100 + Math.random() * 900;
      for (let i = 0; i < 3; i++) {
        this._tone({
          type: 'triangle',
          freq: base,
          freqTo: base * 0.82,
          dur: 0.028,
          gain: 0.014,
          delay: i * 0.036,
          pan,
        });
      }
    }
  }

  _tone({
    type = 'sine',
    freq = 440,
    freqTo = freq,
    dur = 0.15,
    gain = 0.1,
    delay = 0,
    pan = 0,
    attack = 0.008,
    vibrato = 0,
    vibratoRate = 6,
  } = {}) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const amp = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqTo), now + dur);

    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + Math.min(attack, dur * 0.5));
    amp.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    let out = amp;
    if (vibrato > 0) {
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      lfo.frequency.value = vibratoRate;
      lfoGain.gain.value = vibrato;
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      lfo.start(now);
      lfo.stop(now + dur + 0.03);
    }
    if (pan !== 0 && this.ctx.createStereoPanner) {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = clamp(pan, -1, 1);
      amp.connect(panner);
      panner.connect(this.master);
      out = panner;
    } else {
      amp.connect(this.master);
    }

    osc.connect(amp);
    osc.start(now);
    osc.stop(now + dur + 0.03);
    void out;
  }

  _noise({
    dur = 0.12,
    gain = 0.1,
    filterFreq = 800,
    filterTo = 200,
    type = 'lowpass',
    delay = 0,
    pan = 0,
  } = {}) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime + delay;

    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuffer();
    src.loop = true;
    src.playbackRate.value = 0.85 + Math.random() * 0.35;

    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(Math.max(40, filterFreq), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, filterTo), now + dur);

    const amp = this.ctx.createGain();
    amp.gain.setValueAtTime(gain, now);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(filter);
    filter.connect(amp);
    if (pan !== 0 && this.ctx.createStereoPanner) {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = clamp(pan, -1, 1);
      amp.connect(panner);
      panner.connect(this.master);
    } else {
      amp.connect(this.master);
    }

    // Random offset into the looping noise keeps repeated hits from stacking
    // into an identical transient.
    src.start(now, Math.random() * 1.5);
    src.stop(now + dur + 0.03);
  }
}
