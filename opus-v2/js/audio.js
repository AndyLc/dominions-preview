// Procedural Web Audio API Gritty Dark-Fantasy Sound Engine (100% Offline, Zero Assets)

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.volume = 0.28;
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

  playSpellCast(path = 'F') {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const baseFreq = { F: 180, A: 620, W: 340, E: 110, S: 520, D: 140, N: 390, B: 160 }[path] || 300;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = path === 'A' || path === 'S' ? 'sine' : 'sawtooth';
    osc.frequency.setValueAtTime(baseFreq, t);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.9, t + 0.14);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.65, t + 0.32);
    gain.gain.setValueAtTime(this.volume * 0.28, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.36);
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
