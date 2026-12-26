// Procedural Web Audio API Gritty Dark-Fantasy Sound Engine (100% Offline, Zero Assets)

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.volume = 0.28;
    this._lastAt = Object.create(null);
    this._noiseBuf = null;
  }

  _ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  _allow(key, minGapMs) {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowMs - (this._lastAt[key] || 0) < minGapMs) return false;
    this._lastAt[key] = nowMs;
    return true;
  }

  _noise(ctx) {
    if (!this._noiseBuf || this._noiseBuf.sampleRate !== ctx.sampleRate) {
      const len = Math.floor(ctx.sampleRate * 0.7);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this._noiseBuf = buf;
    }
    return this._noiseBuf;
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  playClick() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, t);
    osc.frequency.exponentialRampToValueAtTime(95, t + 0.045);
    gain.gain.setValueAtTime(this.volume * 0.35, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.055);
  }

  playIronClank() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    [520, 785, 1140].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.85, t + 0.14);
      gain.gain.setValueAtTime(this.volume * (0.14 / (i + 1)), t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.16);
    });
  }

  playWarHorn() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc1.type = 'sawtooth';
    osc2.type = 'sawtooth';
    osc1.frequency.setValueAtTime(98, t);
    osc1.frequency.linearRampToValueAtTime(110, t + 0.25);
    osc1.frequency.linearRampToValueAtTime(104, t + 0.85);
    osc2.frequency.setValueAtTime(147, t);
    osc2.frequency.linearRampToValueAtTime(165, t + 0.25);
    osc2.frequency.linearRampToValueAtTime(155, t + 0.85);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(520, t);
    filter.frequency.linearRampToValueAtTime(340, t + 0.85);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(this.volume * 0.45, t + 0.18);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.95);
    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain).connect(ctx.destination);
    osc1.start(t);
    osc2.start(t);
    osc1.stop(t + 0.98);
    osc2.stop(t + 0.98);
  }

  playSwordHit() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const bufSize = Math.floor(ctx.sampleRate * 0.08);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.25));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1800 + Math.random() * 900;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(this.volume * 0.35, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(t);
  }

  playSpellCast(path = 'F', gainScale = 1) {
    if (!this._allow(`spell_${path}`, 95)) return;
    const ctx = this._ensure();
    if (!ctx) return;
    const vol = this.volume * Math.min(1.2, Math.max(0.08, gainScale));
    const t = ctx.currentTime;
    const baseFreq = { F: 180, A: 620, W: 340, E: 110, S: 520, D: 140, N: 390, B: 160 }[path] || 300;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = path === 'A' || path === 'S' ? 'sine' : 'sawtooth';
    osc.frequency.setValueAtTime(baseFreq, t);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.9, t + 0.14);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.65, t + 0.32);
    gain.gain.setValueAtTime(vol * 0.26, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.36);
  }

  playCannonFire(gainScale = 1, kind = 'cannonball') {
    if (!this._allow('cannon_fire', 65)) return;
    const ctx = this._ensure();
    if (!ctx) return;
    const vol = this.volume * Math.min(1.35, Math.max(0.1, gainScale));
    const t = ctx.currentTime;
    const isAether = kind === 'aether_cannon';
    const isBoulder = kind === 'boulder';

    // Deep sub-bass barrel thump
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = isAether ? 'sawtooth' : 'sine';
    osc.frequency.setValueAtTime(isAether ? 240 : isBoulder ? 92 : 118, t);
    osc.frequency.exponentialRampToValueAtTime(isAether ? 62 : 26, t + (isBoulder ? 0.18 : 0.32));
    oscGain.gain.setValueAtTime(vol * (isBoulder ? 0.42 : 0.72), t);
    oscGain.gain.exponentialRampToValueAtTime(0.001, t + (isBoulder ? 0.2 : 0.35));
    osc.connect(oscGain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.38);

    // Filtered black-powder / catapult release roar
    const src = ctx.createBufferSource();
    src.buffer = this._noise(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = isAether ? 'bandpass' : 'lowpass';
    filter.frequency.setValueAtTime(isAether ? 1650 : isBoulder ? 680 : 1150, t);
    filter.frequency.exponentialRampToValueAtTime(isAether ? 420 : 140, t + (isBoulder ? 0.16 : 0.34));
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(vol * (isBoulder ? 0.26 : 0.62), t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + (isBoulder ? 0.18 : 0.36));
    src.connect(filter).connect(nGain).connect(ctx.destination);
    src.start(t);
    src.stop(t + 0.38);
  }

  playMusketShot(gainScale = 1) {
    if (!this._allow('musket_fire', 48)) return;
    const ctx = this._ensure();
    if (!ctx) return;
    const vol = this.volume * Math.min(1.1, Math.max(0.08, gainScale));
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this._noise(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2100 + Math.random() * 550, t);
    filter.Q.value = 0.75;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol * 0.44, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(t);
    src.stop(t + 0.15);

    const punch = ctx.createOscillator();
    const pGain = ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(210, t);
    punch.frequency.exponentialRampToValueAtTime(58, t + 0.075);
    pGain.gain.setValueAtTime(vol * 0.3, t);
    pGain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    punch.connect(pGain).connect(ctx.destination);
    punch.start(t);
    punch.stop(t + 0.09);
  }

  playArrowLoose(gainScale = 1) {
    if (!this._allow('arrow_loose', 85)) return;
    const ctx = this._ensure();
    if (!ctx) return;
    const vol = this.volume * Math.min(0.85, Math.max(0.06, gainScale));
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this._noise(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2600 + Math.random() * 700, t);
    filter.Q.value = 2.1;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol * 0.15, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(t);
    src.stop(t + 0.08);
  }

  playExplosion(gainScale = 1, heavy = true) {
    if (!this._allow(heavy ? 'explosion_heavy' : 'explosion_med', heavy ? 70 : 90)) return;
    const ctx = this._ensure();
    if (!ctx) return;
    const vol = this.volume * Math.min(1.45, Math.max(0.12, gainScale));
    const t = ctx.currentTime;
    const dur = heavy ? 0.56 : 0.32;

    // Shockwave sub-bass concussion
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(heavy ? 105 : 135, t);
    sub.frequency.exponentialRampToValueAtTime(heavy ? 21 : 34, t + dur * 0.88);
    subGain.gain.setValueAtTime(vol * (heavy ? 0.85 : 0.52), t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    sub.connect(subGain).connect(ctx.destination);
    sub.start(t);
    sub.stop(t + dur + 0.03);

    // Debris crunch + rolling rumble
    const src = ctx.createBufferSource();
    src.buffer = this._noise(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(heavy ? 1500 : 1100, t);
    filter.frequency.exponentialRampToValueAtTime(heavy ? 110 : 180, t + dur);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(vol * (heavy ? 0.72 : 0.42), t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filter).connect(nGain).connect(ctx.destination);
    src.start(t);
    src.stop(t + dur + 0.03);
  }

  playImpactHit(gainScale = 1, heavy = false) {
    if (!this._allow(heavy ? 'impact_heavy' : 'impact_light', heavy ? 55 : 65)) return;
    const ctx = this._ensure();
    if (!ctx) return;
    const vol = this.volume * Math.min(1.15, Math.max(0.08, gainScale));
    const t = ctx.currentTime;

    const thud = ctx.createOscillator();
    const tGain = ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(heavy ? 165 : 195, t);
    thud.frequency.exponentialRampToValueAtTime(heavy ? 44 : 68, t + (heavy ? 0.11 : 0.075));
    tGain.gain.setValueAtTime(vol * (heavy ? 0.42 : 0.25), t);
    tGain.gain.exponentialRampToValueAtTime(0.001, t + (heavy ? 0.12 : 0.08));
    thud.connect(tGain).connect(ctx.destination);
    thud.start(t);
    thud.stop(t + 0.13);

    const src = ctx.createBufferSource();
    src.buffer = this._noise(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = (heavy ? 1200 : 1850) + Math.random() * 650;
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(vol * (heavy ? 0.36 : 0.22), t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + (heavy ? 0.1 : 0.07));
    src.connect(filter).connect(nGain).connect(ctx.destination);
    src.start(t);
    src.stop(t + 0.11);
  }

  playShieldBlock(gainScale = 1) {
    if (!this._allow('shield_block', 75)) return;
    const ctx = this._ensure();
    if (!ctx) return;
    const vol = this.volume * Math.min(1.0, Math.max(0.08, gainScale));
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    const base = 540 + Math.random() * 190;
    osc.frequency.setValueAtTime(base, t);
    osc.frequency.exponentialRampToValueAtTime(base * 0.72, t + 0.09);
    gain.gain.setValueAtTime(vol * 0.18, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.11);
  }

  playVictoryFanfare() {
    const ctx = this._ensure();
    if (!ctx) return;
    const notes = [196, 247, 294, 392];
    notes.forEach((n, idx) => {
      const t = ctx.currentTime + idx * 0.14;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(n, t);
      gain.gain.setValueAtTime(this.volume * 0.38, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.48);
    });
  }
}

export const sound = new SoundEngine();
