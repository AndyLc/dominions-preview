// Thrones of Ash — painted tactical miniatures on a perspective battlefield.
import { TERRAIN_TYPES, SPIRE_TYPES, MAGIC_PATHS } from '../data/constants.js';
import { getUnitDef } from '../data/units.js';
import { FIELD_W, FIELD_H, TILE_SIZE } from '../engine/combat.js';
import { getUnitSprite, getSpireSprite, SPRITE_BASELINE } from './sprites.js';
import { CAST_FOCUS } from './unitBodies.js';
import { hexToRgb, rgba } from './paintKit.js';
import { Battle3D, RAD, clamp, random } from './battle3d.js';

const DEFAULT_BOUNDS = { minX: 0, maxX: FIELD_W, minY: 0, maxY: FIELD_H };
const BASE_ROUND_MS = 1550;
const CAMERA_KEYS = new Set(['w', 's', 'a', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright',
  'q', 'e', 'r', 'f', '+', '=', '-', '_', 'c']);
const PRESETS = ['Low 3D', 'Flank', 'Top', 'Reset'];
const UNIT_HEIGHTS = [0, .64, 1, 1.24, 1.51, 1.85, 2.24];
const mix = (a, b, t) => a + (b - a) * t;
const easeOut = t => 1 - (1 - clamp(t, 0, 1)) ** 3;
const angle = a => Math.atan2(Math.sin(a), Math.cos(a));
const now = () => globalThis.performance?.now() ?? Date.now();

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

function factionRingColor(hex) {
  const rgb = hexToRgb(hex);
  const lift = clamp((195 - Math.max(...rgb)) / 180, .08, .45);
  return `rgb(${rgb.map(c => Math.round(mix(c, 255, lift))).join(',')})`;
}

function hasFled(unit) {
  // Older frames used alive=false for an escape, with positive HP left.
  if (unit.dead || unit.hp <= 0) return false;
  return unit.fled || unit.status === 'routed' || (unit.alive === false && unit.hp > 0);
}

function isDead(unit) {
  return unit.dead || unit.hp <= 0 || (unit.alive === false && !hasFled(unit));
}

function normEffect(e) {
  const x1 = e.x1 ?? e.x ?? 0, y1 = e.y1 ?? e.y ?? 0;
  return {
    x1, y1, x2: e.x2 ?? e.tx ?? x1, y2: e.y2 ?? e.ty ?? y1,
    type: e.type || 'hit', path: e.path, aoe: e.aoe || 0,
    color: e.color || MAGIC_PATHS[e.path]?.color || '#e8c97a',
    text: e.text != null ? String(e.text) : e.damage != null ? `-${Math.round(e.damage)}` : '',
  };
}

function glow(ctx, x, y, radius, color, strength) {
  if (radius <= 0 || strength <= 0) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, rgba('#fff7df', strength));
  g.addColorStop(.32, rgba(color, strength * .76));
  g.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

// Stagger volleys within one simulation round, keeping impacts and ground waves in sync.
function effectTime(e, idx, progress) {
  const delay = e.type === 'summon' ? 0 : (idx * .618034 % 1) * .26;
  return clamp((progress - delay) / (1 - delay), 0, 1);
}

// Sequential legal steps can cross when replayed simultaneously (e.g. two
// files trading places). Bend just the interpolated paths, never the snapshots.
function spaceMarchers(p, unit, from, bins, spacing, stride) {
  const x = p.x, z = p.z;
  const clearance = spacing * .27;
  for (let attempt = 0; ; attempt++) {
    const key = Math.floor(p.z / spacing) * stride + Math.floor(p.x / spacing);
    let blocker;
    for (let row = -1; row <= 1 && !blocker; row++) {
      for (let col = -1; col <= 1 && !blocker; col++) {
        const nearby = bins.get(key + row * stride + col);
        if (!nearby) continue;
        for (const q of nearby) {
          if ((q.x - p.x) ** 2 + (q.z - p.z) ** 2 < clearance * clearance) {
            blocker = q;
            break;
          }
        }
      }
    }
    if (!blocker) {
      const bin = bins.get(key);
      if (bin) bin.push(p);
      else bins.set(key, [p]);
      return;
    }
    if (!attempt) {
      const dx = unit.x - from.x, dz = unit.y - from.y;
      const len = Math.hypot(dx, dz);
      const nx = len ? -dz / len : 1, nz = len ? dx / len : 0;
      const lateral = (x - blocker.x) * nx + (z - blocker.z) * nz;
      const along = (x - blocker.x) * nz - (z - blocker.z) * nx;
      const shift = (Math.sqrt(Math.max(0, clearance ** 2 - along ** 2)) + .001) *
        (lateral < -.001 ? -1 : 1) - lateral;
      p.x += nx * shift;
      p.z += nz * shift;
    } else {
      // Congested crossing: search a widening spiral around the intended path.
      const angle = attempt * 2.399963 + (unit.animSeed || 0);
      const radius = clearance * Math.sqrt(attempt);
      p.x = x + radius * Math.cos(angle);
      p.z = z + radius * Math.sin(angle);
    }
  }
}

// Prepaint a small stand of different trees and fractured masonry once per battle.
function scenerySprite(kind, biome, rand) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 160;
  const ctx = sprite.getContext('2d');
  ctx.translate(80, SPRITE_BASELINE * 160);
  const shape = (path, color) => {
    ctx.fillStyle = color;
    ctx.fill(new Path2D(path));
  };
  const stone = ctx.createLinearGradient(-50, -120, 52, 0);
  stone.addColorStop(0, biome.fog);
  stone.addColorStop(.42, biome.rock);
  stone.addColorStop(1, '#151419');
  if (kind === 'pine') {
    const snow = biome.weather === 'snow';
    shape('M-6 0L-1 -140L3 -120L7 1Z', '#362921');
    const width = .21 + rand() * .14;
    for (let i = 0; i < 46; i++) {
      const y = -22 - i * 2.65;
      for (const side of [-1, 1]) {
        const span = (148 + y) * width * (.6 + .53 * rand()) + 2;
        const tint = rand() * 19 + (side === 1 ? 10 : 0) + i * .26;
        ctx.fillStyle = snow && i % 4 === 0 ? '#98a9a4' : `rgb(${9 + tint * .76},${22 + tint},${20 + tint * .74})`;
        ctx.beginPath();
        ctx.moveTo(0, y - 7);
        ctx.lineTo(side * span, y + span * .43);
        for (let d = span; d > 0; d -= 2.2) {
          ctx.lineTo(d * side, y + d * .48 + rand() * 8);
          ctx.lineTo((d - 1.4) * side, y + d * .42);
        }
        ctx.lineTo(-side * 3, y + 3);
        ctx.fill();
      }
    }
  } else if (kind === 'willow') {
    shape('M-36 0Q-4 -9 -18 -65L-6 -92L8 -137L7 -89Q-8 -60 9 -21L30 0L6 -5L-4 -2L-15 -6Z', '#261f19');
    shape('M-16 0Q0 -31 -12 -61L-6 -70L-2 -38L5 -9Z', '#43382a');
    for (let i = 0; i < 12; i++) {
      const x = (i % 2 ? -1 : 1) * (20 + rand() * 40), y = -64 - rand() * 66;
      ctx.strokeStyle = '#2c251d';
      ctx.lineWidth = 2 + rand() * 4;
      ctx.beginPath();
      ctx.moveTo(-6, y + 31);
      ctx.quadraticCurveTo(x, y + 19, x, y - 13);
      ctx.stroke();
      for (let j = 0; j < 38; j++) {
        const left = x + (rand() - .5) * 34, top = y + rand() * 13;
        ctx.fillStyle = j % 3 ? '#233125' : '#405034';
        ctx.beginPath();
        ctx.moveTo(left - 4, top - 12);
        ctx.lineTo(left + 1, top - 7);
        ctx.lineTo(left + rand() * 6, top + 6 + 36 * rand());
        ctx.fill();
      }
    }
  } else if (kind === 'ruin') {
    shape('M-39 1L-38 -19L-22 -21L-24 -109L-29 -119L-22 -141L-5 -135L16 -147L27 -132L23 -23L38 -17L41 0Z', stone);
    shape('M-22 -141L-5 -135L16 -147L26 -132L3 -123L-12 -131Z', 'rgba(244,214,182,.31)');
    shape('M0 -124L26 -132L22 -22L37 -16L38 0L3 -4L-2 -24Z', 'rgba(12,12,16,.48)');
    shape('M-24 -110L-5 -106L-17 -90L-13 -105ZM-23 -58L8 -55L-23 -52ZM-25 -23L7 -20L22 -22L4 -17Z', '#171619');
  } else if (kind === 'rock') {
    ctx.scale(1, .69 + rand() * .59);
    shape('M-79 0L-62 -43L-29 -72L12 -83L46 -68L72 -28L68 -2L21 3Z', stone);
    shape('M-62 -43L-29 -72L12 -83L46 -68L10 -60L-12 -39Z', 'rgba(232,209,175,.20)');
    shape('M-62 -43L-12 -39L13 -61L-3 -15L21 3L-79 0Z', 'rgba(10,12,15,.29)');
    shape('M-39 -42L-32 -29L-24 -28L-36 -26L-43 -6L-41 -25L-47 -35Z', '#282524');
  }
  if (kind === 'ruin' || kind === 'rock') {
    ctx.save();
    ctx.globalCompositeOperation = 'source-atop';
    for (let i = 0; i < 1550; i++) {
      ctx.fillStyle = i % 3 ? 'rgba(15,14,17,.18)' : 'rgba(247,228,182,.16)';
      ctx.fillRect(rand() * 150 - 75, -rand() * 148, 1 + rand() * 4, 1 + rand() * 2);
    }
    ctx.restore();
  }
  for (let i = 0; i < 24; i++) {
    const x = (rand() - .5) * (kind === 'grass' ? 102 : 77);
    const h = (kind === 'grass' ? 68 : 21) * rand() + 4;
    ctx.fillStyle = i % 3 ? biome.soil : '#282925';
    ctx.beginPath();
    ctx.moveTo(x, 1);
    ctx.quadraticCurveTo(x, -h * .6, x + rand() * 26 - 13, -h);
    ctx.lineTo(x + 3, 1);
    ctx.fill();
  }
  return sprite;
}

export class BattleRenderer {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas?.getContext?.('2d') || null;
    this.callbacks = callbacks || {};
    this.replay = null;
    this.bounds = { ...DEFAULT_BOUNDS };
    this.battle3d = new Battle3D();
    this.terrainKey = 'plains';
    this.roundIdx = 0;
    this.subProgress = 1;
    this.isPlaying = false;
    this.speed = 1;
    this.showGrid = false;
    this._ended = false;
    this.width = 960;
    this.height = 540;
    this.dpr = 1;
    this._keys = new Set();
    this._buttons = [];
    this._hoverScreen = null;
    this.selectedUnitId = null;
    this._lastDrawList = [];
    this._facingById = new Map();
    this._headingById = new Map();
    this._rafId = null;
    this._lastTs = 0;
    this._animTime = 0;
    this._destroyed = false;
    this._boundEvents = [];
    this.resetView(false);
    this._bindInteractions();
    this.resize();
  }

  loadReplay(replay) {
    this.pause();
    this.replay = replay || null;
    this.roundIdx = 0;
    this.subProgress = 1;
    this._ended = false;
    this.selectedUnitId = null;
    this._lastDrawList = [];
    this._props = [];
    this._frames = [];
    this._previousFrame = null;
    this._previousById = new Map();
    this._facingById.clear();
    this._headingById.clear();
    this._weather = [];
    this._hoverScreen = null;
    if (!replay?.frames?.length) {
      this.resetView();
      return;
    }

    const b = replay.bounds;
    this.bounds = {
      minX: b?.minX ?? 0, minY: b?.minY ?? 0,
      maxX: replay.fieldWidth ?? b?.maxX ?? b?.width ?? replay.gridW ?? FIELD_W,
      maxY: replay.fieldHeight ?? b?.maxY ?? b?.height ?? replay.gridH ?? FIELD_H,
    };
    if (this.bounds.maxX - this.bounds.minX < 10 || this.bounds.maxY - this.bounds.minY < 6) {
      this.bounds = { ...DEFAULT_BOUNDS };
    }
    this.tileSize = replay.tileSize || (this.bounds.maxX - this.bounds.minX === FIELD_W ? TILE_SIZE : 0);
    this._fxScale = this.tileSize ? this.tileSize / 6 : 1;
    this.armyDensityCount = Math.max(16, ...replay.frames.map(f => f.units?.length || 0));
    const density = clamp((this.armyDensityCount - 36) / 230, 0, 1);
    this._unitHeight = this.tileSize ? this.tileSize * .84 :
      mix(9.2, 6.6, density) * Math.min(1, Math.sqrt(this._fieldRatio() * 3));
    this._ringColors = {
      attacker: factionRingColor(replay.attacker?.color || '#4c6b8a'),
      defender: factionRingColor(replay.defender?.color || '#8c2d2d'),
    };
    this.battleSeed = hashString([replay.id, replay.provinceId, replay.provinceName, replay.terrain, replay.turn].join('|'));
    this.battle3d.load(this.bounds, replay.terrain, this.battleSeed, replay.spire);
    this.terrainKey = this.battle3d.terrain;
    this.resetView(false);
    this._prepareEffects();
    this._prepareScenery();
    this._emitRoundChange();
    this.render();
    this._ensureLoop();
  }

  play() {
    if (!this.replay?.frames || this.replay.frames.length < 2) return;
    const maxIdx = this.replay.frames.length - 1;
    if (this.roundIdx >= maxIdx && this.subProgress >= .999) {
      this.roundIdx = 0;
      this.subProgress = 1;
      this._ended = false;
      this._emitRoundChange();
    }
    this._ended = false;
    if (!this.isPlaying) {
      this.isPlaying = true;
      this._emitPlaybackChange();
    }
    this._lastTs = now();
    this._ensureLoop();
  }

  pause() {
    const wasPlaying = this.isPlaying;
    this.isPlaying = false;
    if (wasPlaying) this._emitPlaybackChange();
    this.render();
  }

  togglePlay() {
    if (this.isPlaying) this.pause();
    else this.play();
    return this.isPlaying;
  }

  setSpeed(speed) {
    const s = Number(speed);
    this.speed = Number.isFinite(s) && s > 0 ? clamp(s, .25, 8) : 1;
  }

  seekRound(roundIdx) {
    if (!this.replay?.frames?.length) return;
    const maxIdx = this.replay.frames.length - 1;
    this.roundIdx = clamp(Math.round(Number(roundIdx) || 0), 0, maxIdx);
    this.subProgress = 1;
    if (this.roundIdx < maxIdx) this._ended = false;
    this._emitRoundChange();
    this.render();
  }

  stepRound(delta) {
    if (!this.replay?.frames?.length) return;
    this.pause();
    this.seekRound(this.roundIdx + Math.trunc(Number(delta) || 0));
  }

  stepForward() { this.stepRound(1); }
  stepBackward() { this.stepRound(-1); }

  setShowGrid(enabled) {
    this.showGrid = Boolean(enabled);
    this.render();
  }

  skipToEnd() {
    if (!this.replay?.frames?.length) return;
    this.pause();
    this.seekRound(this.replay.frames.length - 1);
    this._fireBattleEndOnce();
  }

  jumpToEnd() { this.skipToEnd(); }

  getForceCounts(roundIdx = this.roundIdx) {
    const frames = this.replay?.frames;
    if (!frames?.length) {
      return { attAlive: 0, defAlive: 0, attInitial: 0, defInitial: 0, attSummons: 0, defSummons: 0 };
    }
    const frame = frames[clamp(Math.round(Number(roundIdx) || 0), 0, frames.length - 1)];
    const first = frames[0];
    let attAlive = frame.attackerTotalAlive ?? frame.attackerAlive;
    let defAlive = frame.defenderTotalAlive ?? frame.defenderAlive;
    let attSummons = frame.attackerSummonsAlive ?? 0;
    let defSummons = frame.defenderSummonsAlive ?? 0;
    if (attAlive == null || defAlive == null) {
      attAlive = defAlive = attSummons = defSummons = 0;
      for (const u of frame.units || []) {
        if (isDead(u) || hasFled(u)) continue;
        if (u.side === 'attacker') {
          attAlive++;
          if (u.isSummon) attSummons++;
        } else {
          defAlive++;
          if (u.isSummon) defSummons++;
        }
      }
    }
    const attInitial = this.replay.attacker?.startCount ?? first.attackerAlive ??
      (first.units || []).filter(u => u.side === 'attacker' && !u.isSummon).length;
    const defInitial = this.replay.defender?.startCount ?? first.defenderAlive ??
      (first.units || []).filter(u => u.side === 'defender' && !u.isSummon).length;
    return { attAlive, defAlive, attInitial, defInitial, attSummons, defSummons };
  }

  resize() {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect?.();
    const parent = this.canvas.parentElement?.getBoundingClientRect?.();
    if (!rect?.width && !parent?.width) return;
    this.width = Math.max(1, Math.round(rect?.width || parent?.width || this.width));
    this.height = Math.max(1, Math.round(rect?.height || parent?.height || this.height));
    this.dpr = clamp(globalThis.devicePixelRatio || 1, 1, 2);
    const w = Math.round(this.width * this.dpr), h = Math.round(this.height * this.dpr);
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    this.battle3d.setCamera(this._camera, this.width, this.height);
    this.render();
  }

  destroy() {
    this._destroyed = true;
    this.isPlaying = false;
    if (this._rafId != null) cancelAnimationFrame(this._rafId);
    this._rafId = null;
    for (const [el, type, fn, opts] of this._boundEvents) el.removeEventListener(type, fn, opts);
    this._boundEvents.length = 0;
    this._resizeObserver?.disconnect();
    this.battle3d.destroy();
    this._props = this._lastDrawList = this._frames = [];
    this.replay = null;
  }

  _emitRoundChange() {
    const frames = this.replay.frames;
    this.callbacks.onRoundChange?.(this.roundIdx, frames.length, frames[this.roundIdx]);
    this.callbacks.onFrameChange?.(this.roundIdx, frames.length, frames[this.roundIdx]);
  }

  _emitPlaybackChange() {
    this.callbacks.onPlaybackChange?.(this.isPlaying);
  }

  _fireBattleEndOnce() {
    if (this._ended || !this.replay) return;
    this._ended = true;
    this.callbacks.onBattleEnd?.(this.replay);
    this.callbacks.onComplete?.(this.replay);
  }

  _ensureLoop() {
    if (this._destroyed || this._rafId != null || typeof requestAnimationFrame !== 'function') return;
    this._lastTs = now();
    const tick = ts => {
      if (this._destroyed || !this.replay) {
        this._rafId = null;
        return;
      }
      const dt = clamp(ts - this._lastTs, 0, 80);
      this._lastTs = ts;
      this._animTime += dt / 1000;
      this._stepCamera(dt);
      if (this.isPlaying) {
        const max = this.replay.frames.length - 1;
        this.subProgress += dt * this.speed / clamp(30000 / Math.max(1, max), BASE_ROUND_MS, 2100);
        while (this.isPlaying && this.subProgress >= 1) {
          if (this.roundIdx < max) {
            this.subProgress -= 1;
            this.roundIdx++;
            this._emitRoundChange();
          } else {
            this.subProgress = 1;
            this.isPlaying = false;
            this._emitPlaybackChange();
            this._fireBattleEndOnce();
          }
        }
      }
      this.render();
      this._rafId = this.replay && !this._destroyed ? requestAnimationFrame(tick) : null;
    };
    this._rafId = requestAnimationFrame(tick);
  }

  _fieldRatio() {
    const b = this.bounds;
    return Math.max(b.maxX - b.minX, b.maxY - b.minY) / Math.max(FIELD_W, FIELD_H);
  }

  get minDist() { return 42 * Math.sqrt(this._fieldRatio()); }
  get maxDist() { return 1680 * this._fieldRatio(); }

  _defaultCamera() {
    const { minX, maxX, minY, maxY } = this.bounds;
    const ratio = this._fieldRatio();
    const legacy = !this.tileSize && ratio < 1;
    const hostScale = clamp(((this.armyDensityCount ?? 1680) - 160) / 1320, 0, 1);
    const defaultDist = (legacy ? 585 : mix(220, 560, hostScale)) * ratio;
    return {
      targetX: (minX + maxX) / 2, targetZ: mix(minY, maxY, legacy ? .5 : .5 + .05 * hostScale),
      yaw: 0, pitch: 42 * RAD, distance: defaultDist, fov: (legacy ? 41 : 48) * RAD,
    };
  }

  // Angles (including FOV) are radians. Use immediate for deterministic replay captures.
  setCamera3D(changes, immediate = false) {
    const cam = this._goal;
    for (const key of Object.keys(cam)) {
      if (Number.isFinite(changes[key])) cam[key] = changes[key];
    }
    const b = this.bounds;
    cam.targetX = clamp(cam.targetX, b.minX, b.maxX);
    cam.targetZ = clamp(cam.targetZ, b.minY, b.maxY);
    cam.distance = clamp(cam.distance, this.minDist, this.maxDist);
    cam.pitch = clamp(cam.pitch, 12 * RAD, 78 * RAD);
    cam.fov = clamp(cam.fov, 36 * RAD, 62 * RAD);
    cam.yaw = angle(cam.yaw);
    this.hoveredUnitId = null;
    if (immediate || !this.replay) {
      this._camera = { ...cam };
      this._moving = false;
      this.battle3d.setCamera(cam, this.width, this.height);
      this.render();
    }
  }

  getCamera3D() { return { ...this._camera }; }
  get zoom() { return this._defaultCamera().distance / this._camera.distance; }
  getTerrainHeight(x, z) { return this.battle3d.getTerrainHeight(x, z); }
  project(x, y, z) { return this.battle3d.project(x, y, z); }

  worldToScreen(wx, wy) {
    const p = this.battle3d.ground(wx, wy);
    const depthT = clamp(.5 + (this._camera.distance - p.depth) / (this.bounds.maxY - this.bounds.minY), 0, 1);
    return { ...p, x: p.sx, y: p.sy, depthT };
  }

  resetView(redraw = true) {
    this._keys.clear();
    this._drag = null;
    this.hoveredUnitId = null;
    this._goal = this._defaultCamera();
    this._camera = { ...this._goal };
    this._moving = false;
    this.battle3d.setCamera(this._camera, this.width, this.height);
    if (redraw) this.render();
  }

  resetCamera() {
    this._keys.clear();
    this.setCamera3D(this._defaultCamera());
  }

  _preset(name) {
    const base = this._defaultCamera();
    const targetZ = (this.bounds.maxY + this.bounds.minY) / 2;
    if (name === 'Low 3D') this.setCamera3D({ ...base, targetZ, pitch: 13 * RAD, distance: base.distance * .42 });
    else if (name === 'Flank') this.setCamera3D({ ...base, targetZ, yaw: 55 * RAD, pitch: 16 * RAD, distance: base.distance * .56 });
    else if (name === 'Top') this.setCamera3D({ ...base, targetZ, pitch: 70 * RAD, distance: base.distance * 1.22 });
    else this.resetCamera();
  }

  _pan(cam, right, forward) {
    const c = Math.cos(cam.yaw), s = Math.sin(cam.yaw);
    return { targetX: cam.targetX + right * c + forward * s, targetZ: cam.targetZ + right * s - forward * c };
  }

  _driveKeys(dt) {
    const cam = this._goal, keys = this._keys;
    const down = (key, alias) => Number(keys.has(key) || keys.has(alias));
    const dx = down('d', 'arrowright') - down('a', 'arrowleft');
    const dz = down('w', 'arrowup') - down('s', 'arrowdown');
    const yaw = cam.yaw + (down('e') - down('q')) * dt * .00143;
    const step = dt * (cam.distance + this.minDist) * .00079 / Math.max(1, Math.hypot(dx, dz));
    this.setCamera3D({
      ...this._pan({ ...cam, yaw }, dx * step, dz * step),
      yaw,
      pitch: cam.pitch + (down('r') - down('f')) * dt * .00087,
      distance: cam.distance * Math.exp((down('-', '_') - down('+', '=')) * dt * .00165),
    });
  }

  _stepCamera(dt) {
    if (this._keys.size) this._driveKeys(dt);
    const cam = this._camera, goal = this._goal;
    const t = 1 - Math.exp(-dt / (this._drag ? 52 : 108));
    this._moving = false;
    for (const key of Object.keys(cam)) {
      let d = goal[key] - cam[key];
      if (key === 'yaw') d = angle(d);
      const epsilon = key === 'distance' || key.startsWith('target') ? .012 : .00009;
      if (Math.abs(d) < epsilon) cam[key] = goal[key];
      else {
        cam[key] += d * t;
        this._moving = true;
      }
    }
    cam.yaw = angle(cam.yaw);
  }

  _on(el, type, fn, opts) {
    if (!el?.addEventListener) return;
    el.addEventListener(type, fn, opts);
    this._boundEvents.push([el, type, fn, opts]);
  }

  _buttonAt({ x, y }) {
    return this._buttons.find(b => x >= b.x && y >= b.y && x <= b.x + b.w && y <= b.y + b.h);
  }

  _bindInteractions() {
    const canvas = this.canvas;
    if (!canvas) return;
    if (canvas.style) canvas.style.touchAction = 'none';
    const local = e => {
      const rect = canvas.getBoundingClientRect();
      return { x: (e.clientX - rect.left) * this.width / rect.width, y: (e.clientY - rect.top) * this.height / rect.height };
    };
    this._on(canvas, 'contextmenu', e => e.preventDefault());
    this._on(canvas, 'wheel', e => {
      if (!this.replay) return;
      e.preventDefault();
      const delta = e.deltaY * (e.deltaMode === 1 ? 25 : e.deltaMode === 2 ? this.height : 1);
      const dolly = mix(.0015, .002, clamp(this._fieldRatio(), 0, 1));
      this.setCamera3D({ distance: this._goal.distance * Math.exp(clamp(delta, -220, 220) * dolly) });
    }, { passive: false });
    this._on(canvas, 'pointerdown', e => {
      if (!this.replay || this._drag || e.button > 2) return;
      e.preventDefault();
      const p = local(e);
      this._drag = { x: p.x, y: p.y, lastX: p.x, lastY: p.y, id: e.pointerId, orbit: e.button !== 0 || e.shiftKey };
      if (canvas.hasPointerCapture && e.isTrusted) canvas.setPointerCapture(e.pointerId);
    });
    this._on(canvas, 'pointermove', e => {
      if (!this.replay) return;
      const p = this._hoverScreen = local(e), drag = this._drag;
      if (drag) {
        if (drag.id !== e.pointerId) return;
        if (!drag.moved) {
          if (Math.hypot(p.x - drag.x, p.y - drag.y) <= 4) return;
          drag.moved = true;
          canvas.style.cursor = 'grabbing';
        }
        const dx = p.x - drag.lastX, dy = p.y - drag.lastY;
        drag.lastX = p.x;
        drag.lastY = p.y;
        const cam = this._goal;
        const step = cam.distance / this.battle3d.focalLen;
        this.setCamera3D(drag.orbit
          ? { yaw: cam.yaw + dx * .006, pitch: cam.pitch + dy * .0045 }
          : this._pan(cam, -dx * step, dy * step / Math.sin(cam.pitch)));
      } else {
        const button = this._buttonAt(p);
        this.hoveredUnitId = button ? null : this._pickUnitAtScreen(p.x, p.y)?.unit.id ?? null;
        canvas.style.cursor = button || this.hoveredUnitId != null ? 'pointer' : 'grab';
      }
    });
    const endDrag = e => {
      const drag = this._drag;
      if (!drag || drag.id !== e.pointerId) return;
      this._drag = null;
      if (canvas.hasPointerCapture?.(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      canvas.style.cursor = 'grab';
      if (drag.moved || drag.orbit || e.type !== 'pointerup' || !this.replay) return;
      const pos = local(e), button = this._buttonAt(pos);
      if (button) {
        this._preset(button.name);
        return;
      }
      const u = this._pickUnitAtScreen(pos.x, pos.y)?.unit;
      this.selectedUnitId = u?.id ?? null;
      this.callbacks.onSelectUnit?.(u ? { ...u, routed: Boolean(u.routing || u.routed) } : null);
      this.render();
    };
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) this._on(canvas, event, endDrag);
    this._on(canvas, 'pointerleave', () => {
      this._hoverScreen = null;
      this.hoveredUnitId = null;
    });
    this._on(canvas, 'dblclick', e => {
      if (!this._buttonAt(local(e))) this.resetCamera();
    });
    if (typeof window !== 'undefined') {
      this._on(window, 'keydown', e => {
        if (!this.replay || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey ||
            e.target?.closest?.('input,textarea,select,[contenteditable]')) return;
        const key = e.key.toLowerCase();
        if (!CAMERA_KEYS.has(key)) return;
        // Off the stage, preserve main.js's left/right replay-step shortcuts.
        if (!this._hoverScreen && (key === 'arrowleft' || key === 'arrowright')) return;
        e.preventDefault();
        if (key === 'c') this.resetCamera();
        else if (!this._keys.has(key)) {
          this._keys.add(key);
          this._driveKeys(20);
        }
      });
      this._on(window, 'keyup', e => this._keys.delete(e.key.toLowerCase()));
      this._on(window, 'blur', () => {
        this._keys.clear();
        this._drag = null;
      });
    }
    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(canvas.parentElement);
    } else if (typeof window !== 'undefined') this._on(window, 'resize', () => this.resize());
  }

  _pickUnitAtScreen(x, y) {
    for (let i = this._lastDrawList.length - 1; i >= 0; i--) {
      const item = this._lastDrawList[i];
      const bodyW = item.bodyW || item.drawW;
      if (Math.abs(x - item.footX) <= Math.max(7, bodyW * .29) &&
          y >= item.footY - item.drawH * SPRITE_BASELINE && y <= item.footY + 4) return item;
    }
    return null;
  }

  _prepareScenery() {
    const rand = random(this.battleSeed ^ 4921), paint = random(this.battleSeed ^ 5141);
    const { biome, fort, scale } = this.battle3d;
    const { minX, maxX, minY, maxY } = this.bounds;
    const types = new Map();
    const add = (kind, x, z, height) => {
      if (fort && Math.hypot(x - fort.x, z - fort.z) < 15 * scale) return;
      const key = kind + Math.floor(rand() * 4);
      if (!types.has(key)) types.set(key, scenerySprite(kind, biome, paint));
      this._props.push({ x, z, height: height * scale, sprite: types.get(key), kind });
    };
    const woods = ['forest', 'swamp', 'tundra'].includes(this.terrainKey);
    const barren = ['desert', 'wastes', 'volcanic', 'wasteland'].includes(this.terrainKey);
    const tree = this.terrainKey === 'swamp' ? 'willow' : 'pine';
    // Seed broken clumps rather than a rectangular wall of regularly spaced trees.
    for (let i = 0; i < (woods ? 175 : 105); i++) {
      const along = i % 2, far = i % 4 < 2;
      const offset = (14 + rand() ** 1.6 * 101) * scale;
      const x = along ? mix(minX - 60 * scale, maxX + 60 * scale, rand()) : far ? minX - offset : maxX + offset;
      const z = !along ? mix(minY - 60 * scale, maxY + 60 * scale, rand()) : far ? minY - offset : maxY + offset;
      const trees = !barren && rand() < (woods ? .85 : .54);
      const count = trees ? 4 + rand() * 8 : 2 + rand() * 3;
      for (let j = 0; j < count; j++) {
        const kind = trees ? tree : rand() < (this.terrainKey === 'ruins' ? .55 : .095) ? 'ruin' : 'rock';
        const h = kind === 'rock' ? 2 + rand() * 8 : 6 + rand() * 12;
        add(kind, x + (rand() * 20 - 10) * scale, z + (rand() * 20 - 10) * scale, h * .8);
      }
    }
    for (let i = 0; i < 440; i++) {
      const x = mix(minX - 9 * scale, maxX + 9 * scale, rand()), z = mix(minY - 10 * scale, maxY + 10 * scale, rand());
      const margin = Math.min(x - minX, maxX - x, z - minY, maxY - z);
      const rock = barren || rand() < .28;
      add(rock ? 'rock' : 'grass', x, z, (.5 + rand() * 1.7) * (margin < 7 * scale ? 1.4 : .72 / scale));
    }
    if (fort) {
      const def = this.replay.defender;
      this._props.push({ ...fort, height: 38 * scale, kind: 'fort',
        sprite: getSpireSprite(this.replay.spire, def?.nationId ? def.color : null, def?.secondaryColor) });
    }
    for (const p of this._props) p.y = this.getTerrainHeight(p.x, p.z);
    for (let i = 0; i < 78; i++) this._weather.push([rand(), rand(), rand(), rand()]);
  }

  _prepareEffects() {
    const rand = random(this.battleSeed ^ 719);
    const fs = this._fxScale || 1;
    let previous = new Set();
    for (const frame of this.replay.frames) {
      const effects = (frame.effects || []).map(normEffect);
      const scars = [];
      for (const e of effects) {
        if (e.type === 'spell') {
          const color = ({ W: '#8dd8f8', N: '#344927', D: '#191427', B: '#460f1a' })[e.path] || '#160e0a';
          scars.push({ x: e.x2, z: e.y2, color, radius: clamp(2.6 + e.aoe, 3, 9) * fs });
        } else if (e.type === 'summon') {
          scars.push({ x: e.x2, z: e.y2, color: e.color, radius: 4 * fs, sigil: true });
        } else if (e.type === 'death') {
          scars.push({ x: e.x1, z: e.y1, color: '#37080c', radius: (1.5 + rand()) * fs });
        }
      }
      const alive = new Set();
      for (const u of frame.units || []) {
        if (isDead(u) && previous.has(u.id)) {
          scars.push({ x: u.x, z: u.y, color: '#360709', radius: (1.4 + rand()) * fs });
        } else if (!isDead(u) && !hasFled(u)) alive.add(u.id);
      }
      previous = alive;
      this._frames.push({ effects, scars });
    }
  }

  _inView(p, width, height) {
    return p.visible && p.sx > -width * .55 && p.sx < this.width + width * .55 &&
      p.sy > -height * .1 && p.sy < this.height + height;
  }

  _buildScene() {
    const scene = [], frames = this.replay.frames;
    const t = clamp(this.subProgress, 0, 1), move = t < .5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2;
    const previous = frames[this.roundIdx - 1];
    if (previous !== this._previousFrame) {
      this._previousFrame = previous;
      this._previousById.clear();
      for (const u of previous?.units || []) this._previousById.set(u.id, u);
    }
    const next = frames[this.roundIdx + 1];
    if (next !== this._nextFrame) {
      this._nextFrame = next;
      if (!this._nextById) this._nextById = new Map();
      this._nextById.clear();
      for (const u of next?.units || []) this._nextById.set(u.id, u);
    }
    const prev = this._previousById;
    const nxt = this._nextById;
    const distance = this._camera.distance;
    const landscape = this.battle3d.scale;
    for (const prop of this._props) {
      const p = this.project(prop.x, prop.y, prop.z), h = prop.height * p.scale;
      const w = h * prop.sprite.width / prop.sprite.height;
      if (!this._inView(p, w, h) || h < 1.4) continue;
      const haze = clamp((p.depth - distance * .68) / (244 * landscape), 0, 1);
      const near = clamp((p.depth - 5 * landscape) / Math.max(10, prop.height * 1.7), 0, 1);
      scene.push({ prop, depth: p.depth, footX: p.sx, footY: p.sy, drawW: w, drawH: h, sprite: prop.sprite,
        visibility: near * (1 - haze * (prop.kind === 'fort' ? .46 : .79)) });
    }
    this._sources = new Map();
    const marching = this.tileSize && t < 1 ? new Map() : null;
    const stride = (this.replay.tilesW || Math.ceil((this.bounds.maxX - this.bounds.minX) / (this.tileSize || TILE_SIZE))) + 2;
    const WALK_CYCLE = ['walk_0', 'walk_1'];
    for (const u of frames[this.roundIdx].units || []) {
      const pu = prev.get(u.id), escaping = hasFled(u);
      if (escaping && (!pu || hasFled(pu) || t >= 1)) continue;
      const def = getUnitDef(u.unitId);
      const size = Math.max(u.isPretender ? 4 : 1, u.size ?? def?.size ?? (u.isPretender ? 5 : u.role === 'cavalry' ? 3 : 2));
      const height = this._unitHeight * (UNIT_HEIGHTS[size] || 2.24) *
        (u.isCommander && !u.isPretender ? 1.1 : 1);
      const died = pu && !isDead(pu) && isDead(u);
      const fallen = isDead(u) && (!died || t >= .52);
      const nu = nxt?.get(u.id);
      const movedThisRound = Boolean(pu && Math.hypot(u.x - pu.x, u.y - pu.y) > .12);
      const prevWalking = Boolean(pu && (pu.action === 'walk' || pu.routing));
      const nextWalking = Boolean(nu && (nu.action === 'walk' || nu.routing || hasFled(nu)));
      let interp = move;
      if (movedThisRound) {
        if (prevWalking && nextWalking) interp = t;
        else if (!prevWalking && nextWalking) interp = 0.5 * t * t + 0.5 * t;
        else if (prevWalking && !nextWalking) interp = t * (2 - t);
      }
      let x = pu ? mix(pu.x, u.x, interp) : u.x;
      let z = pu ? mix(pu.y, u.y, interp) : u.y;

      // True 2D world heading (hx, hz) + exact perspective camera-relative screen facing
      let hx = 0, hz = 0;
      if (escaping) {
        hx = u.side === 'attacker' ? -1 : 1;
      } else if (movedThisRound) {
        const mdx = u.x - pu.x, mdz = u.y - pu.y, mlen = Math.hypot(mdx, mdz);
        hx = mdx / mlen;
        hz = mdz / mlen;
      } else if (typeof u.dirX === 'number' && typeof u.dirY === 'number' && Math.hypot(u.dirX, u.dirY) > 0.01) {
        hx = u.dirX;
        hz = u.dirY;
      } else {
        const cachedHeading = this._headingById.get(u.id);
        if (cachedHeading) {
          hx = cachedHeading[0];
          hz = cachedHeading[1];
        } else {
          hx = u.facing || (u.side === 'attacker' ? 1 : -1);
        }
      }
      this._headingById.set(u.id, [hx, hz]);

      const baseGroundY = this.getTerrainHeight(x, z);
      const pBase = this.project(x, baseGroundY, z);
      const pAhead = this.project(x + hx * 2.5, baseGroundY, z + hz * 2.5);
      const rightDot = hx * this.battle3d.right[0] + hz * this.battle3d.right[2];
      const screenDx = (pBase.visible && pAhead.visible) ? (pAhead.sx - pBase.sx) : rightDot * 12;
      let facing;
      if (Math.abs(screenDx) >= 0.35) {
        facing = screenDx > 0 ? 1 : -1;
        this._facingById.set(u.id, facing);
      } else {
        facing = this._facingById.get(u.id) || (Math.sign(rightDot) || 1);
      }

      const phase = u.animSeed || 0;
      const isFlying = Boolean(u.flying || u.role === 'flyer' || def?.traits?.includes('flying'));
      const strideSpeed = u.role === 'cavalry' ? 4.4 : isFlying ? 3.8 : u.role === 'siege' ? 2.2 : 3.4;
      const stagger = ((Math.abs(phase) * 0.6180339) % 1) * 0.14;
      let pose = 'idle', lift = 0, visibility = 1, breathe = 1;
      if (fallen) {
        pose = 'dead';
        visibility = .72;
      } else if (escaping) {
        const sp = phase * 3.1 + this._animTime * (strideSpeed * 1.25);
        pose = WALK_CYCLE[Math.floor(sp) & 1];
        lift = .08 * Math.abs(Math.sin(sp * Math.PI));
        const exit = clamp((t - .45) / .55, 0, 1);
        x += hx * exit * 14;
        z += hz * exit * 14;
        visibility = 1 - exit * exit;
      } else if (died) {
        pose = 'hit';
        const kb = Math.sin(Math.PI * clamp(t / .52, 0, 1)) * Math.min(1.14, height * .11);
        x -= hx * kb;
        z -= hz * kb;
      } else if (u.action === 'attack' && t >= stagger && t < stagger + .72) {
        const at = clamp((t - stagger) / .72, 0, 1);
        if (at < .12) {
          pose = 'idle';
        } else if (at < .86) {
          pose = 'attack';
          const step = Math.sin(((at - .12) / .74) * Math.PI);
          const dist = height * (u.role === 'cavalry' ? .14 : .09) * step;
          x += hx * dist;
          z += hz * dist;
        } else {
          pose = 'idle';
        }
      } else if (u.action === 'cast' && t >= stagger * .5 && t < stagger * .5 + .80) {
        const ct = clamp((t - stagger * .5) / .80, 0, 1);
        if (ct < .24) {
          pose = 'cast_0';
          lift = .20 * (ct / .24);
        } else {
          pose = 'cast';
          lift = .30 * Math.sin(((ct - .24) / .76) * Math.PI);
        }
      } else if ((u.action === 'ranged' || u.action === 'shoot') && t >= stagger * .6 && t < stagger * .6 + .68) {
        const st = clamp((t - stagger * .6) / .68, 0, 1);
        if (st < .14) {
          pose = 'idle';
        } else if (st < .86) {
          pose = 'shoot';
          const recoil = .32 * Math.sin(((st - .14) / .72) * Math.PI);
          x -= hx * recoil;
          z -= hz * recoil;
        } else {
          pose = 'idle';
        }
      } else if (pu && u.hp < pu.hp && (
        (u.action === 'attack' || u.action === 'ranged' || u.action === 'shoot' || u.action === 'cast')
          ? (t >= .76 && t < .92)
          : (t > .38 && t < .62)
      )) {
        pose = 'hit';
        const isAtk = (u.action === 'attack' || u.action === 'ranged' || u.action === 'shoot' || u.action === 'cast');
        const ht = isAtk ? (t - .76) / .16 : (t - .38) / .24;
        const kb = Math.sin(Math.PI * clamp(ht, 0, 1)) * Math.min(0.95, height * .09);
        x -= hx * kb;
        z -= hz * kb;
      } else if ((nextWalking || t < .92) && (u.action === 'walk' || movedThisRound)) {
        const sp = phase * 3.1 + this._animTime * strideSpeed;
        pose = WALK_CYCLE[Math.floor(sp) & 1];
        lift = (u.role === 'siege' ? .04 : .08) * Math.abs(Math.sin(sp * Math.PI));
      } else {
        breathe = 1 + .013 * Math.sin(this._animTime * 2.2 + phase);
      }
      if (!fallen && !pu && u.isSummon && this.roundIdx > 0) {
        visibility = easeOut(t * 1.6);
        lift += (1 - visibility) * 5;
      }
      if (!fallen && !u.unconscious && isFlying) {
        lift += (pose.startsWith('attack') ? 1.1 : 3.6) + .65 * Math.sin(this._animTime * 2.7 + phase);
      }
      const source = { x, y: 0, z, height, facing, role: u.role };
      if (marching && !fallen && !escaping) {
        spaceMarchers(source, u, pu || u, marching, this.tileSize, stride);
        x = source.x;
        z = source.z;
      }
      const y = source.y = this.getTerrainHeight(x, z) + lift;
      const p = this.project(x, y, z);
      this._sources.set(`${u.x},${u.y}`, source);
      const drawH = height * p.scale;
      if (!this._inView(p, drawH * 1.2, drawH)) continue;
      const faction = this.replay[u.side];
      const primary = faction?.color || (u.side === 'attacker' ? '#4c6b8a' : '#8c2d2d');
      const secondary = faction?.secondaryColor || '#d4aa58';
      const sprite = getUnitSprite(u.spriteArchetype, primary, secondary, pose, size, facing < 0);
      const drawW = drawH * sprite.width / sprite.height;
      const bodyW = sprite.baseWidth ? drawH * sprite.baseWidth / sprite.height : drawW;
      const haze = clamp((p.depth - distance * .83) / (210 * landscape), 0, 1);
      scene.push({
        unit: u, x, y, z, height, facing, pose, sprite, primary, secondary, size, fallen, drawW, bodyW, drawH, breathe,
        scale: p.scale, footX: p.sx, footY: p.sy, depth: p.depth,
        visibility: visibility * (1 - haze * .34) * clamp((p.depth - 2) / 7, 0, 1),
      });
    }
    scene.sort((a, b) => b.depth - a.depth);
    this._lastDrawList = scene.filter(item => item.unit && !item.fallen);
    return scene;
  }

  _drawScars(ctx) {
    for (let i = 0; i <= this.roundIdx; i++) {
      const fade = i === this.roundIdx ? clamp((this.subProgress - .45) / .25, 0, 1) : 1;
      if (!fade) continue;
      for (const { x, z, color, radius, sigil } of this._frames[i].scars) {
        const p = this.battle3d.ground(x, z);
        const r = p.scale * radius;
        if (!this._inView(p, r * 2, r * 2)) continue;
        if (!sigil && r < 12) {
          this._ellipse(ctx, p.sx, p.sy, r);
          ctx.globalAlpha = fade * .24;
          ctx.fillStyle = color;
          ctx.fill();
          ctx.globalAlpha = 1;
          continue;
        }
        this.battle3d.groundPath(ctx, x, z, radius, sigil ? 24 : 12);
        if (sigil) {
          ctx.strokeStyle = rgba(color, fade * .22);
          ctx.lineWidth = 1.1;
          ctx.stroke();
        } else {
          const g = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, r);
          g.addColorStop(0, rgba(color, fade * .52));
          g.addColorStop(1, rgba(color, 0));
          ctx.fillStyle = g;
          ctx.fill();
        }
      }
    }
  }

  _ellipse(ctx, x, y, radius) {
    ctx.beginPath();
    ctx.ellipse(x, y, radius, radius * -this.battle3d.forward[1], 0, 0, Math.PI * 2);
  }

  _drawContact(ctx, item) {
    const { unit: u, prop, x, z, height, visibility, fallen } = item;
    const world = this.battle3d;
    if (prop) {
      if (prop.kind === 'grass' || item.drawH < 5) return;
      const r = item.drawH * .32;
      if (item.drawH < 40) {
        this._ellipse(ctx, item.footX, item.footY, r);
        ctx.fillStyle = 'rgba(9,9,10,.24)';
        ctx.globalAlpha = visibility;
        ctx.fill();
        ctx.globalAlpha = 1;
        return;
      }
      world.groundPath(ctx, prop.x - prop.height * .06, prop.z + prop.height * .08, prop.height * .28, 14);
      const g = ctx.createRadialGradient(item.footX, item.footY, 0, item.footX, item.footY, r);
      g.addColorStop(0, 'rgba(9,9,10,.46)');
      g.addColorStop(1, 'rgba(9,9,10,0)');
      ctx.fillStyle = g;
      ctx.globalAlpha = visibility;
      ctx.fill();
      ctx.globalAlpha = 1;
      return;
    }
    const leader = u.isCommander || u.isPretender;
    const radius = height * (leader ? .31 : .258);
    const selected = u.id === this.selectedUnitId, hover = u.id === this.hoveredUnitId;
    ctx.globalAlpha = visibility;
    if (item.drawH < 24 && !selected && !hover) {
      const p = world.ground(x, z);
      this._ellipse(ctx, p.sx, p.sy, radius * item.scale);
      ctx.fillStyle = 'rgba(5,5,8,.56)';
      ctx.fill();
      if (!fallen) {
        ctx.strokeStyle = leader ? '#f6cf78' : this._ringColors[u.side] || item.primary;
        ctx.lineWidth = leader ? 1.3 : .88;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      return;
    }
    world.groundPath(ctx, x - .34, z + .39, radius * 1.08, 12);
    ctx.fillStyle = u.ethereal ? 'rgba(17,27,38,.24)' : 'rgba(6,5,8,.49)';
    ctx.fill();
    if (!fallen) {
      world.groundPath(ctx, x, z, radius);
      ctx.strokeStyle = 'rgba(9,8,10,.72)';
      ctx.lineWidth = leader ? 2.65 : 1.85;
      ctx.stroke();
      ctx.strokeStyle = this._ringColors[u.side] || item.primary;
      ctx.lineWidth = leader ? 1.55 : .91;
      ctx.stroke();
      if (leader || u.blessed || selected || hover) {
        world.groundPath(ctx, x, z, radius + (selected || hover ? 1.16 : .48), 28);
        ctx.strokeStyle = selected ? '#ffe082' : hover ? '#fff2ce' : 'rgba(250,204,115,.76)';
        ctx.lineWidth = selected ? 2.4 : hover ? 1.55 : .9;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  _drawBillboard(ctx, item) {
    const { unit: u, footX: x, footY: y, drawW: w, drawH: baseH, sprite, primary, secondary } = item;
    const h = baseH * (item.breathe || 1);
    const top = y - h * SPRITE_BASELINE;
    ctx.globalAlpha = item.visibility;
    if (u?.ethereal && !item.fallen) ctx.globalAlpha *= .76 + Math.sin(this._animTime * 4 + (u.animSeed || 0)) * .08;
    if (u?.unconscious) ctx.globalAlpha *= .65;
    ctx.drawImage(sprite, x - w / 2, top, w, h);
    ctx.globalAlpha = 1;
    if (!u || item.fallen || hasFled(u)) return;
    const leader = u.isCommander || u.isPretender;
    if (h < (leader ? 12 : 26) && u.id !== this.hoveredUnitId && u.id !== this.selectedUnitId) return;
    const hp = Math.max(1, u.maxHp || 1), health = clamp((u.hp ?? hp) / hp, 0, 1);
    if (health >= .995 && !leader && !u.routing && !u.routed &&
        u.id !== this.hoveredUnitId && u.id !== this.selectedUnitId) return;
    const bodyW = item.bodyW || w;
    const barW = Math.round(clamp(bodyW * (u.isPretender ? .56 : .46), leader ? 15 : 9, 48));
    const barH = leader ? 3 : 2, bx = Math.round(x - barW / 2), by = Math.round(top - 4);
    const routing = u.routing || u.routed;
    if (leader || routing) {
      const s = clamp(h / 42, .58, 1.5), pole = x - item.facing * Math.max(bodyW * .28, barW * .5 + 3);
      const tip = top - s * (u.isPretender ? 18 : 12);
      ctx.strokeStyle = '#c8b482';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(pole, top + 12 * s);
      ctx.lineTo(pole, tip);
      ctx.stroke();
      ctx.fillStyle = routing ? '#fbf6eb' : primary;
      ctx.strokeStyle = routing ? '#33251d' : secondary;
      ctx.lineWidth = .9;
      ctx.beginPath();
      ctx.moveTo(pole, tip);
      ctx.lineTo(pole - item.facing * 12 * s, tip + s * (4 + 2 * Math.sin(this._animTime * 4.5 + x * .05)));
      ctx.lineTo(pole, tip + 8 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(8,7,10,.85)';
    ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
    ctx.fillStyle = health > .55 ? (u.side === 'attacker' ? '#64b86a' : '#d4624c') : health > .28 ? '#e2a83c' : '#e04038';
    ctx.fillRect(bx, by, Math.max(1, Math.round(barW * health)), barH);
    if (leader) {
      ctx.strokeStyle = 'rgba(232,194,96,.72)';
      ctx.lineWidth = .8;
      ctx.strokeRect(bx - 1, by - 1, barW + 2, barH + 2);
    }
  }

  _drawGroundEffects(ctx, effects, progress) {
    const fs = this._fxScale || 1;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const [idx, e] of effects.entries()) {
      const t = effectTime(e, idx, progress);
      const { x2: x, y2: z, color } = e;
      if (e.type === 'summon') {
        const pulse = Math.sin(t * Math.PI), r = (3.9 + 1.25 * pulse) * fs;
        this.battle3d.groundPath(ctx, x, z, r, 36);
        ctx.fillStyle = rgba(color, .105 * pulse);
        ctx.fill();
        ctx.strokeStyle = rgba(color, .77 * pulse);
        ctx.lineWidth = 1.45;
        ctx.stroke();
        this.battle3d.groundPath(ctx, x, z, r * .92, 5, this._animTime * 1.6 + t * 2.2, 2);
        ctx.stroke();
        this.battle3d.groundPath(ctx, x, z, r * .76, 32);
        ctx.lineWidth = .85;
        ctx.stroke();
      } else if (e.type === 'spell' && t > .36 && !['A', 'D', 'S', 'B'].includes(e.path)) {
        const k = clamp((t - .36) / .62, 0, 1);
        const r = (1.8 + easeOut(k) * clamp(3.7 + e.aoe * 2.8, 4, 15)) * fs;
        this.battle3d.groundPath(ctx, x, z, r, 36);
        ctx.strokeStyle = rgba(e.path === 'W' ? '#9ae6ff' : color, .8 * (1 - k));
        ctx.lineWidth = 2.5 - k;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  _trajectory(e) {
    const world = this.battle3d;
    // Replay unit coordinates are rounded to 2 decimals; effect coordinates are not.
    const lookup = (x, z) => this._sources.get(`${Math.round(x * 100) / 100},${Math.round(z * 100) / 100}`);
    const source = lookup(e.x1, e.y1), target = lookup(e.x2, e.y2);
    const x = source?.x ?? e.x1, z = source?.z ?? e.y1;
    const x2 = target?.x ?? e.x2, z2 = target?.z ?? e.y2;
    let y = (source?.y ?? this.getTerrainHeight(x, z)) + (source?.height ?? this._unitHeight) * .58;
    const y2 = (target?.y ?? this.getTerrainHeight(x2, z2)) + (target?.height ?? this._unitHeight) * .43;
    const d = Math.hypot(x2 - x, z2 - z);
    const stone = e.type === 'stone' || (e.type === 'arrow' && (source?.role === 'siege' || e.aoe > 0));
    const bolt = e.type === 'bolt';
    const lightning = e.type === 'spell' && e.path === 'A';
    const beam = e.type === 'spell' && ['D', 'S', 'B'].includes(e.path);
    const peak = beam ? 0 : clamp(d * (lightning || bolt ? .08 : stone ? .34 : .22), 1.2, 30);
    let ox = 0, oz = 0;
    if (lightning && d < 1) y += 29;
    else if (source && e.type === 'spell') {
      // A camera-facing sprite's casting hand lies in its right/up billboard plane.
      const dx = source.facing * source.height * CAST_FOCUS.x, dy = source.height * CAST_FOCUS.y;
      ox = world.right[0] * dx + world.up[0] * dy;
      oz = world.right[2] * dx + world.up[2] * dy;
      y = source.y + world.up[1] * dy;
    }
    const at = (u, side = 0, rise = 0) => this.project(
      mix(x + ox, x2, u) + side * (z2 - z) / Math.max(1, d),
      mix(y, y2, u) + peak * 4 * u * (1 - u) + rise,
      mix(z + oz, z2, u) - side * (x2 - x) / Math.max(1, d));
    return { at, beam, stone, lightning, d };
  }

  _drawMissile(ctx, e, path, t, spell) {
    const { at, stone, d } = path;
    const flight = clamp(t / (spell ? .48 : .72), 0, 1);
    if (flight >= 1) return;
    const head = at(flight);
    if (!head.visible || head.depth < 2) return;
    const s = head.scale, trail = Math.min(flight, spell ? .2 : .28);
    const start = at(flight - trail);
    if (start.visible) {
      const g = ctx.createLinearGradient(start.sx, start.sy, head.sx, head.sy);
      g.addColorStop(0, rgba(e.color, 0));
      g.addColorStop(1, rgba(e.color, spell ? .84 : .55));
      ctx.strokeStyle = g;
      ctx.lineWidth = Math.max(.8, (spell ? 1.1 : .19) * s);
      ctx.beginPath();
      for (let i = 0; i <= 8; i++) {
        const p = at(flight - trail * (1 - i / 8));
        if (p.visible) ctx.lineTo(p.sx, p.sy);
      }
      ctx.stroke();
    }
    if (spell) {
      glow(ctx, head.sx, head.sy, 3.4 * s, e.color, .99);
    } else if (stone) {
      const r = .73 * s;
      const g = ctx.createRadialGradient(head.sx + r * .31, head.sy - r * .5, 0, head.sx, head.sy, r);
      g.addColorStop(0, '#bda47b');
      g.addColorStop(.36, '#74614d');
      g.addColorStop(.8, '#373333');
      g.addColorStop(1, '#201f23');
      ctx.fillStyle = g;
      ctx.beginPath();
      for (let i = 0; i < 9; i++) {
        const a = i * Math.PI * 2 / 9 + t * 6, d = r * (i % 3 ? 1 : .85);
        ctx.lineTo(head.sx + Math.cos(a) * d, head.sy + Math.sin(a) * d);
      }
      ctx.fill();
    } else {
      const tail = at(flight - Math.min(.25, 2.85 / Math.max(1, d)));
      if (!tail.visible) return;
      const a = Math.atan2(head.sy - tail.sy, head.sx - tail.sx);
      ctx.save();
      ctx.translate(head.sx, head.sy);
      ctx.rotate(a);
      const len = Math.hypot(head.sx - tail.sx, head.sy - tail.sy);
      ctx.strokeStyle = '#dabb87';
      ctx.lineWidth = Math.max(.85, .16 * s);
      ctx.beginPath();
      ctx.moveTo(-len, 0);
      ctx.lineTo(0, 0);
      ctx.stroke();
      ctx.fillStyle = '#f1f4f5';
      ctx.beginPath();
      ctx.moveTo(.48 * s, 0);
      ctx.lineTo(-.37 * s, -.25 * s);
      ctx.lineTo(-.37 * s, .25 * s);
      ctx.fill();
      ctx.strokeStyle = '#f2eade';
      ctx.beginPath();
      ctx.moveTo(-len - .42 * s, -.26 * s);
      ctx.lineTo(-len, 0);
      ctx.lineTo(-len - .42 * s, .26 * s);
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawAirEffects(ctx, effects, progress) {
    ctx.save();
    ctx.lineCap = 'round';
    effects.forEach((e, idx) => {
      const t = effectTime(e, idx, progress);
      if (!t) return;
      const path = this._trajectory(e);
      const { at, lightning, beam } = path;
      ctx.globalCompositeOperation = 'source-over';
      if (['arrow', 'bolt', 'stone'].includes(e.type)) this._drawMissile(ctx, e, path, t, false);
      const p = at(1);
      const x = p.sx, y = p.sy, s = p.scale;
      const impactVisible = p.depth > 2 && this._inView(p, 32 * s, 32 * s);
      if (e.type === 'spell') {
        ctx.globalCompositeOperation = 'screen';
        if (lightning || beam) {
          const a = Math.sin(Math.PI * clamp(t / .75, 0, 1));
          const rand = random(this.battleSeed + this.roundIdx * 31 + idx * 17);
          const steps = lightning ? 13 : 1;
          ctx.beginPath();
          let move = true;
          for (let i = 0; i <= steps; i++) {
            const jitter = i === 0 || i === steps ? 0 : 3.1;
            const q = at(i / steps, (rand() - .5) * jitter, (rand() - .5) * jitter);
            if (q.depth <= 2) { move = true; continue; }
            if (move) ctx.moveTo(q.sx, q.sy);
            else ctx.lineTo(q.sx, q.sy);
            move = false;
          }
          const size = clamp(at(.5).scale, 2.2, 9);
          ctx.strokeStyle = rgba(lightning ? '#76c9ff' : e.color, a * .46);
          ctx.lineWidth = 1.07 * size;
          ctx.stroke();
          ctx.lineWidth = .24 * size;
          ctx.strokeStyle = rgba('#f8fcff', a * .85);
          ctx.stroke();
        } else this._drawMissile(ctx, e, path, t, true);
        if (!impactVisible) return;
        const k = clamp((t - .36) / .62, 0, 1);
        const r = clamp(4 + e.aoe * 2.8, 6, 17) * s;
        if (lightning || beam) glow(ctx, x, y, Math.min(132, r * .67), e.color, .41 * Math.sin(Math.PI * t));
        else if (t > .36) glow(ctx, x, y, r * (.25 + easeOut(k)), e.color, 1 - k);
      } else if (e.type === 'summon') {
        const ground = this.battle3d.ground(e.x2, e.y2);
        const tip = this.project(e.x2, this.getTerrainHeight(e.x2, e.y2) + 20, e.y2);
        if (tip.depth < 2 || ground.depth < 2) return;
        const g = ctx.createLinearGradient(ground.sx, ground.sy, tip.sx, tip.sy);
        g.addColorStop(0, rgba(e.color, .45 * Math.sin(Math.PI * t)));
        g.addColorStop(1, rgba(e.color, 0));
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = g;
        ctx.lineWidth = 2.6 * ground.scale;
        ctx.lineCap = 'butt';
        ctx.beginPath();
        ctx.moveTo(ground.sx, ground.sy);
        ctx.lineTo(tip.sx, tip.sy);
        ctx.stroke();
        ctx.lineCap = 'round';
      } else if (!impactVisible) return;
      else if (e.type === 'slash' || e.type === 'shield' || e.type === 'repel') {
        if (t < .1 || t > .78) return;
        const k = (t - .1) / .68, from = at(0);
        const a = e.type === 'slash' && from.visible ? Math.atan2(y - from.sy, x - from.sx) : 0;
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = rgba(e.type === 'slash' ? e.color : '#fff1ab', Math.sin(k * Math.PI) * .88);
        ctx.lineWidth = Math.max(1.15, (.56 - .29 * k) * s);
        ctx.beginPath();
        ctx.arc(x, y, (1.65 + k * 1.4) * s, a - 1 + k * .4, a + .8 + k * .4);
        ctx.stroke();
      } else if (e.type === 'hit' || e.type === 'death' || e.type === 'heal') {
        const heal = e.type === 'heal', death = e.type === 'death';
        if (!heal && (t < .22 || t > .82)) return;
        const k = heal ? t : (t - .22) / .6;
        if (heal) ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = rgba(death ? '#ad2225' : e.color, .85 * (1 - k));
        for (let i = 0; i < (death ? 7 : 5); i++) {
          const a = i * 2.4 + .4;
          const r = heal ? 2.2 : .75 + k * (death ? 4.5 : 2.8);
          ctx.beginPath();
          ctx.arc(x + Math.cos(a) * r * s, y + (heal ? -(k * 7 + i % 3) : Math.sin(a) * r) * s,
            .26 * s, 0, 2 * Math.PI);
          ctx.fill();
        }
      }
    });
    ctx.restore();
  }

  _drawCallouts(ctx, effects, t) {
    const k = clamp((t - .16) / .82, 0, 1);
    const alpha = Math.min(1, k / .18, (1 - k) / .38);
    if (alpha <= .02) return;
    const items = [];
    for (const e of effects) {
      const label = e.text || ({ rout: 'ROUT!', shield: 'SHIELD!', repel: 'REPEL!' })[e.type];
      if (!label) continue;
      const p = this.battle3d.ground(e.x2, e.y2);
      const x = p.sx, y = p.sy - (this._unitHeight + 2 + k * 4) * p.scale;
      if (!p.visible || x < -25 || x > this.width + 25 || y < 0 || y > this.height) continue;
      const priority = /SOUL|KO|TERROR|ROUT/i.test(label) ? 3 : e.type === 'spell' || e.type === 'heal' ? 2 : 1;
      const color = ({ rout: '#ffce5c', heal: '#7af098', shield: '#d4dde8', hit: '#ff7b64' })[e.type] || e.color;
      items.push({ x, y, label, color, priority, count: 1, scale: p.scale });
    }
    items.sort((a, b) => b.priority - a.priority || a.y - b.y);
    const visible = [];
    for (const it of items) {
      const group = visible.find(v => v.label === it.label && Math.abs(v.x - it.x) < 82 && Math.abs(v.y - it.y) < 58);
      if (group) group.count++;
      else if (visible.length < 16 && !visible.some(v => Math.abs(v.x - it.x) < 72 && Math.abs(v.y - it.y) < 22)) visible.push(it);
    }
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 2.8;
    ctx.strokeStyle = 'rgba(10,8,12,.9)';
    for (const it of visible) {
      const size = Math.round(clamp(it.scale * 1.7 + (it.priority === 3 ? 4 : 1), 9, 15));
      ctx.font = `700 ${size}px "Cinzel", Georgia, serif`;
      const label = it.count > 1 ? `${it.label} ×${it.count}` : it.label;
      ctx.strokeText(label, it.x, it.y);
      ctx.fillStyle = it.color;
      ctx.fillText(label, it.x, it.y);
    }
    ctx.restore();
  }

  _drawWeather(ctx) {
    const { weather } = this.battle3d.biome;
    const colors = { snow: '#e4eef8', embers: '#ff8835', spores: '#b6d898', sand: '#dfb680', spray: '#d9edf4' };
    const time = this._animTime, ember = weather === 'embers', rain = weather === 'rain';
    ctx.save();
    if (ember) ctx.globalCompositeOperation = 'lighter';
    for (const [u, v, f, g] of this._weather) {
      const speed = rain ? 280 : ember ? -42 : weather === 'snow' ? 38 : 4;
      const wind = rain ? -95 : weather === 'sand' ? 92 : 13;
      const x = ((u + time * wind * (.7 + g) / this.width) % 1 + 1) % 1 * this.width;
      const y = ((v + time * speed * (.6 + f) / this.height) % 1 + 1) % 1 * this.height;
      if (rain) {
        ctx.strokeStyle = 'rgba(176,198,218,.22)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - 4, y + 13);
        ctx.stroke();
      } else if (weather === 'mist') {
        if (g > .29) continue;
        ctx.save();
        ctx.translate(x, y * .6);
        ctx.scale(1, .14);
        glow(ctx, 0, 0, (.06 + f * .13) * this.width, '#aabaaa', .08);
        ctx.restore();
      } else {
        ctx.fillStyle = rgba(colors[weather] || '#d7c4a9', (ember ? .48 : .24) * (.3 + g));
        ctx.beginPath();
        ctx.arc(x, y, .48 + f * (ember || weather === 'snow' ? 2.2 : 1.1), 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _drawOverlays(ctx) {
    const w = this.width, h = this.height, y = h - 37;
    const terrain = TERRAIN_TYPES[this.terrainKey]?.name || this.terrainKey.replace(/^./, c => c.toUpperCase());
    const spire = SPIRE_TYPES[this.replay.spire]?.name;
    const location = spire ? `${terrain} · ${spire}` : terrain;
    const hint = `${location}  ·  Drag pan  ·  Right-drag / Q·E / R·F 3D camera  ·  Scroll zoom`;
    const scale = Math.min(1, (w - 12) / 316);
    const start = w - 8 - 310 * scale;
    const pill = (x, y, width, active = false) => {
      ctx.fillStyle = active ? 'rgba(191,165,112,.92)' : 'rgba(13,16,18,.84)';
      ctx.strokeStyle = active ? '#e2cd9f' : 'rgba(178,154,110,.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x, y, width, 27, 2);
      ctx.fill();
      ctx.stroke();
    };
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.font = '600 11px "Alegreya Sans",system-ui,sans-serif';
    const tag = ctx.measureText(hint).width < start - 40 ? hint : location;
    const tagWidth = ctx.measureText(tag).width + 24;
    if (start > tagWidth + 22) {
      pill(10, y, tagWidth);
      ctx.fillStyle = '#bdb7a9';
      ctx.fillText(tag, 22, y + 13);
    }
    ctx.textAlign = 'center';
    const angleLabel = `${Math.round(this._camera.pitch / RAD)}° · ${this.zoom.toFixed(1)}×`;
    pill(start, y, 82 * scale);
    ctx.fillStyle = '#ebe4d5';
    ctx.fillText(angleLabel, start + 41 * scale, y + 13, 74 * scale);
    this._buttons = PRESETS.map((name, i) => ({ name, x: start + (86 + i * 57) * scale, y, w: 53 * scale, h: 27 }));
    const hot = this._hoverScreen && this._buttonAt(this._hoverScreen);
    for (const b of this._buttons) {
      pill(b.x, y, b.w, hot === b);
      ctx.fillStyle = hot === b ? '#14130f' : '#cfb57f';
      ctx.fillText(b.name, b.x + b.w / 2, y + 13, b.w - 6);
    }
    if (this.hoveredUnitId != null && this._hoverScreen && !hot) {
      const item = this._lastDrawList.find(it => it.unit.id === this.hoveredUnitId);
      if (item) {
        const u = item.unit;
        const status = u.routing || u.routed || hasFled(u) ? 'Routing'
          : u.unconscious ? 'Unconscious' : u.blessed ? 'Blessed' : 'Fighting';
        const title = u.name || u.unitId || 'Warrior';
        const detail = `HP ${Math.max(0, Math.round(u.hp ?? 0))}/${Math.round(u.maxHp ?? 10)} · Morale ${Math.round(u.morale ?? 10)} · ${status}`;
        ctx.textAlign = 'left';
        const width = Math.max(ctx.measureText(title).width, ctx.measureText(detail).width) + 22;
        const x = clamp(this._hoverScreen.x + 14, 8, w - width - 8);
        const top = clamp(this._hoverScreen.y - 52, 8, h - 82);
        ctx.fillStyle = 'rgba(13,16,18,.94)';
        ctx.fillRect(x, top, width, 42);
        ctx.strokeStyle = 'rgba(178,154,110,.42)';
        ctx.strokeRect(x + .5, top + .5, width - 1, 41);
        ctx.fillStyle = '#ebe4d5';
        ctx.font = '700 12px "Cinzel",Georgia,serif';
        ctx.fillText(title, x + 10, top + 13);
        ctx.font = '500 11px system-ui,sans-serif';
        ctx.fillStyle = '#c4baa6';
        ctx.fillText(detail, x + 10, top + 29);
      }
    }
    ctx.restore();
  }

  render() {
    if (!this.ctx || this._destroyed) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (!this.replay?.frames?.length) {
      ctx.fillStyle = '#0d0c10';
      ctx.fillRect(0, 0, this.width, this.height);
      ctx.restore();
      return;
    }
    this.battle3d.setCamera(this._camera, this.width, this.height);
    this.battle3d.render(ctx, this.dpr, this._animTime, this._moving, this.showGrid ? this.tileSize || 12 : 0);
    this._drawScars(ctx);
    const scene = this._buildScene();
    for (const item of scene) this._drawContact(ctx, item);
    const effects = this._frames[this.roundIdx].effects;
    const t = this.subProgress >= .999 ? .52 : this.subProgress;
    this._drawGroundEffects(ctx, effects, t);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = this.battle3d.focalLen / this._camera.distance < 6 ? 'medium' : 'high';
    for (const item of scene) this._drawBillboard(ctx, item);
    this._drawAirEffects(ctx, effects, t);
    this._drawCallouts(ctx, effects, t);
    this._drawWeather(ctx);
    this._drawOverlays(ctx);
    ctx.restore();
  }
}

export default BattleRenderer;
