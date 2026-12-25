// Thrones of Ash — painted tactical miniatures on a perspective battlefield.
import { MAGIC_PATHS } from '../data/constants.js';
import { getUnitDef } from '../data/units.js';
import { FIELD_W, FIELD_H, TILE_SIZE } from '../engine/combat.js';
import { getUnitSprite, getSpireSprite, SPRITE_BASELINE } from './sprites.js';
import { CAST_FOCUS } from './unitBodies.js';
import { createCanvas, drawStandard, hexToRgb, mixHex, rgba, rgbToHex } from './paintKit.js';
import { SHADE, groundFrom, seatSprite, shadeOf } from './seat.js';
import { Battle3D, RAD, clamp, random } from './battle3d.js';

const DEFAULT_BOUNDS = { minX: 0, maxX: FIELD_W, minY: 0, maxY: FIELD_H };
const BASE_ROUND_MS = 1550;
const CAMERA_KEYS = new Set(['w', 's', 'a', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright',
  'q', 'e', 'r', 'f', '+', '=', '-', '_', 'c']);
const COMPANY = 130;
const CALLOUT_LIFE = 2.2;
// How far a shadow reaches across the ground for each unit of height, matching the field's sun.
const CAST = { x: .6, z: .44 };
const INK = '#f3ecdc', BLOOD = '#eba294';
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

// Campaign colours are muted for parchment. On the field the same hue is dyed fresh, so a
// line of eight-pixel soldiers still declares its realm.
function dye(hex) {
  const rgb = hexToRgb(hex), top = Math.max(...rgb), chroma = (top - Math.min(...rgb)) / Math.max(1, top);
  const grey = rgb[0] * .299 + rgb[1] * .587 + rgb[2] * .114;
  const vivid = rgb.map(c => Math.max(0, grey + (c - grey) * clamp(.64 / Math.max(.05, chroma), 1, 2.4)));
  const level = clamp(Math.max(...vivid), 158, 206) / Math.max(...vivid);
  return rgbToHex(...vivid.map(c => c * level));
}

function liveries(attacker, defender) {
  const field = [dye(attacker?.color || '#4c6b8a'), dye(defender?.color || '#8c2d2d')];
  const trim = [attacker?.secondaryColor || '#d4aa58', defender?.secondaryColor || '#d4aa58'];
  const cloth = [attacker?.color || '#4c6b8a', defender?.color || '#8c2d2d'];
  const apart = (a, b) => { const [p, q] = [a, b].map(hexToRgb); return Math.hypot(...p.map((c, i) => c - q[i])); };
  if (apart(field[0], field[1]) < 72) {
    // Two realms of one colour would blur into a single host. The defender takes the field in
    // whichever cloth stands furthest from the attacker, bordered in its own colour.
    const clear = c => Math.min(apart(c, field[0]), apart(c, dye(trim[0])));
    trim[1] = field[1];
    cloth[1] = field[1] = [dye(defender?.secondaryColor || '#d4aa58'), '#e3d5b4', '#a8352d', '#3b68a0']
      .reduce((best, c) => (clear(c) > clear(best) ? c : best));
  }
  const side = i => ({ field: field[i], trim: trim[i], cloth: cloth[i] });
  return { attacker: side(0), defender: side(1) };
}

function hasFled(unit) {
  // Older frames used alive=false for an escape, with positive HP left.
  if (unit.dead || unit.hp <= 0) return false;
  return unit.fled || unit.status === 'routed' || (unit.alive === false && unit.hp > 0);
}

function isDead(unit) {
  return unit.dead || unit.hp <= 0 || (unit.alive === false && !hasFled(unit));
}

function isSteady(unit) {
  return unit && !isDead(unit) && !hasFled(unit) && !unit.routing && !unit.routed;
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

// Light adds up: a massed volley dims each spell so the soldiers under it stay visible.
const volleyHush = effects => clamp(2.4 / Math.sqrt(effects.filter(e => e.type === 'spell').length || 1), .3, 1);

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
function scenerySprite(kind, biome, turf, rand) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 160;
  const ctx = sprite.getContext('2d');
  ctx.translate(80, SPRITE_BASELINE * 160);
  const shape = (path, color) => {
    ctx.fillStyle = color;
    ctx.fill(new Path2D(path));
  };
  const stone = ctx.createLinearGradient(-50, -120, 52, 0);
  stone.addColorStop(0, mixHex(biome.fog, biome.rock, .35));
  stone.addColorStop(.42, mixHex(biome.rock, biome.fog, .18));
  stone.addColorStop(1, mixHex(biome.rock, '#2c2a30', .4));
  if (kind === 'pine') {
    const snow = biome.weather === 'snow';
    shape('M-6 0L-1 -140L3 -120L7 1Z', '#4a3b30');
    const width = .21 + rand() * .14;
    for (let i = 0; i < 46; i++) {
      const y = -22 - i * 2.65;
      for (const side of [-1, 1]) {
        const span = (148 + y) * width * (.6 + .53 * rand()) + 2;
        const tint = rand() * 19 + (side === 1 ? 10 : 0) + i * .26;
        ctx.fillStyle = snow && i % 3 === 0 ? '#c3ced0' : `rgb(${43 + tint * 1.1},${60 + tint * 1.25},${44 + tint * .9})`;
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
    shape('M-36 0Q-4 -9 -18 -65L-6 -92L8 -137L7 -89Q-8 -60 9 -21L30 0L6 -5L-4 -2L-15 -6Z', '#4a3f33');
    shape('M-16 0Q0 -31 -12 -61L-6 -70L-2 -38L5 -9Z', '#65573f');
    for (let i = 0; i < 12; i++) {
      const x = (i % 2 ? -1 : 1) * (20 + rand() * 40), y = -64 - rand() * 66;
      ctx.strokeStyle = '#4f4436';
      ctx.lineWidth = 2 + rand() * 4;
      ctx.beginPath();
      ctx.moveTo(-6, y + 31);
      ctx.quadraticCurveTo(x, y + 19, x, y - 13);
      ctx.stroke();
      for (let j = 0; j < 38; j++) {
        const left = x + (rand() - .5) * 34, top = y + rand() * 13;
        ctx.fillStyle = j % 3 ? '#465940' : '#64784d';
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
    shape('M0 -124L26 -132L22 -22L37 -16L38 0L3 -4L-2 -24Z', 'rgba(36,35,43,.34)');
    shape('M-24 -110L-5 -106L-17 -90L-13 -105ZM-23 -58L8 -55L-23 -52ZM-25 -23L7 -20L22 -22L4 -17Z', 'rgba(36,35,43,.6)');
  } else if (kind === 'rock') {
    ctx.scale(1, .69 + rand() * .59);
    shape('M-79 0L-62 -43L-29 -72L12 -83L46 -68L72 -28L68 -2L21 3Z', stone);
    shape('M-62 -43L-29 -72L12 -83L46 -68L10 -60L-12 -39Z', 'rgba(232,209,175,.20)');
    shape('M-62 -43L-12 -39L13 -61L-3 -15L21 3L-79 0Z', 'rgba(36,35,43,.2)');
    shape('M-39 -42L-32 -29L-24 -28L-36 -26L-43 -6L-41 -25L-47 -35Z', 'rgba(36,35,43,.5)');
  }
  if (kind === 'ruin' || kind === 'rock') {
    ctx.save();
    ctx.globalCompositeOperation = 'source-atop';
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = i % 3 ? 'rgba(36,35,43,.12)' : 'rgba(247,228,182,.14)';
      ctx.fillRect(rand() * 150 - 75, -rand() * 148, 1 + rand() * 4, 1 + rand() * 2);
    }
    ctx.restore();
  }
  for (let i = 0; i < 24; i++) {
    const x = (rand() - .5) * (kind === 'grass' ? 102 : 77);
    const h = (kind === 'grass' ? 68 : 21) * rand() + 4;
    ctx.fillStyle = turf[i % 3];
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
    this._hoverScreen = null;
    this.cameraPreset = null;
    this.selectedUnitId = null;
    this._lastDrawList = [];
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
    this._livery = liveries(replay.attacker, replay.defender);
    this.battleSeed = hashString([replay.id, replay.provinceId, replay.provinceName, replay.terrain, replay.turn].join('|'));
    this.battle3d.load(this.bounds, replay.terrain, this.battleSeed, replay.spire);
    this.terrainKey = this.battle3d.terrain;
    this.resetView(false);
    this._prepareEffects();
    this._prepareRegiments();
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
    this.callbacks.onGridChange?.(this.showGrid);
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
    const defaultDist = (legacy ? 585 : mix(220, 458, hostScale)) * ratio;
    return {
      targetX: (minX + maxX) / 2, targetZ: mix(minY, maxY, legacy ? .5 : .5 - .04 * hostScale),
      yaw: 0, pitch: mix(42, 33, hostScale) * RAD, distance: defaultDist, fov: (legacy ? 41 : 48) * RAD,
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
    this._setPreset(null);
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
    this._setPreset('Reset');
    this.battle3d.setCamera(this._camera, this.width, this.height);
    if (redraw) this.render();
  }

  resetCamera() {
    this._keys.clear();
    this.setCamera3D(this._defaultCamera());
    this._setPreset('Reset');
  }

  _setPreset(name) {
    if (this.cameraPreset === name) return;
    this.cameraPreset = name;
    this.callbacks.onCameraPreset?.(name);
  }

  setPreset(name) { this._preset(name); }

  _preset(name) {
    const base = this._defaultCamera();
    const targetZ = (this.bounds.maxY + this.bounds.minY) / 2;
    if (name === 'Low 3D') this.setCamera3D({ ...base, targetZ, pitch: 13 * RAD, distance: base.distance * .42 });
    else if (name === 'Flank') this.setCamera3D({ ...base, targetZ, yaw: 55 * RAD, pitch: 16 * RAD, distance: base.distance * .56 });
    else if (name === 'Top') this.setCamera3D({ ...base, targetZ, pitch: 70 * RAD, distance: base.distance * 1.22 });
    else {
      this.resetCamera();
      return;
    }
    this._setPreset(name);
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
    const step = dt * (cam.distance + this.minDist) * .00079 / Math.max(1, Math.hypot(dx, dz));
    this.setCamera3D({
      ...this._pan(cam, dx * step, dz * step),
      yaw: cam.yaw + (down('e') - down('q')) * dt * .00143,
      pitch: cam.pitch + (down('r') - down('f')) * dt * .00087,
      distance: cam.distance * Math.exp((down('-', '_') - down('+', '=')) * dt * .00165),
    });
  }

  _stepCamera(dt) {
    if (this._keys.size && !this._drag) this._driveKeys(dt);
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
      if (!this.replay || this._drag) return;
      e.preventDefault();
      const delta = e.deltaY * (e.deltaMode === 1 ? 25 : e.deltaMode === 2 ? this.height : 1);
      const dolly = mix(.0015, .002, clamp(this._fieldRatio(), 0, 1));
      this.setCamera3D({ distance: this._goal.distance * Math.exp(clamp(delta, -220, 220) * dolly) });
    }, { passive: false });
    this._on(canvas, 'pointerdown', e => {
      if (!this.replay || this._drag || e.button > 2) return;
      e.preventDefault();
      this._drag = { ...local(e), id: e.pointerId, orbit: e.button !== 0 || e.shiftKey, cam: this.getCamera3D() };
      if (canvas.hasPointerCapture && e.isTrusted) canvas.setPointerCapture(e.pointerId);
    });
    this._on(canvas, 'pointermove', e => {
      if (!this.replay) return;
      const p = this._hoverScreen = local(e), drag = this._drag;
      if (drag) {
        if (drag.id !== e.pointerId) return;
        const dx = p.x - drag.x, dy = p.y - drag.y, cam = drag.cam;
        if (!drag.moved && Math.hypot(dx, dy) <= 4) return;
        drag.moved = true;
        canvas.style.cursor = 'grabbing';
        const step = cam.distance / this.battle3d.focalLen;
        this.setCamera3D(drag.orbit
          ? { yaw: cam.yaw + dx * .006, pitch: cam.pitch + dy * .0045 }
          : this._pan(cam, -dx * step, dy * step / Math.sin(cam.pitch)));
      } else {
        this.hoveredUnitId = this._pickUnitAtScreen(p.x, p.y)?.unit.id ?? null;
        canvas.style.cursor = this.hoveredUnitId != null ? 'pointer' : 'grab';
      }
    });
    const endDrag = e => {
      const drag = this._drag;
      if (!drag || drag.id !== e.pointerId) return;
      this._drag = null;
      if (canvas.hasPointerCapture?.(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      canvas.style.cursor = 'grab';
      if (drag.moved || drag.orbit || e.type !== 'pointerup' || !this.replay) return;
      const pos = local(e);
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
    this._on(canvas, 'dblclick', () => this.resetCamera());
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
      if (Math.abs(x - item.footX) <= Math.max(7, item.drawW * .29) &&
          y >= item.footY - item.drawH * SPRITE_BASELINE && y <= item.footY + 4) return item;
    }
    return null;
  }

  _prepareScenery() {
    const rand = random(this.battleSeed ^ 4921), paint = random(this.battleSeed ^ 5141);
    const { biome, fort, scale } = this.battle3d;
    const { minX, maxX, minY, maxY } = this.bounds;
    const types = new Map();
    const midX = (minX + maxX) / 2, midZ = (minY + maxY) / 2, wide = maxX - minX;
    const near = (x, z) => [[x, z + 5 * scale], [x - 9 * scale, z + 4 * scale], [x + 9 * scale, z + 4 * scale]];
    this._ground = groundFrom(this.battle3d.sampleGround([-.3, -.1, .1, .3].map(k => [midX + k * wide, midZ])));
    const heights = groundFrom(this.battle3d.sampleGround([-.3, 0, .3].flatMap(k => near(midX + k * wide, minY - 34 * scale))));
    const add = (kind, x, z, height) => {
      if (fort && Math.hypot(x - fort.x, (z - fort.z) * .8) < 21 * scale) return;
      const high = z < minY - 12 * scale, land = high ? heights : this._ground;
      const key = kind + Math.floor(rand() * 4) + high;
      if (!types.has(key)) {
        const sprite = scenerySprite(kind, biome, land.turf, paint);
        types.set(key, kind === 'grass' ? sprite : seatSprite(sprite, land, { building: true }));
      }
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
    for (let i = 0; i < (barren ? 130 : 210); i++) {
      const x = mix(minX - 9 * scale, maxX + 9 * scale, rand()), z = mix(minY - 10 * scale, maxY + 10 * scale, rand());
      const margin = Math.min(x - minX, maxX - x, z - minY, maxY - z);
      const rock = barren || rand() < .28;
      add(rock ? 'rock' : 'grass', x, z, (.5 + rand() * 1.7) * (margin < 7 * scale ? 1.4 : .72 / scale));
    }
    if (fort) {
      const def = this.replay.defender;
      const keep = getSpireSprite(this.replay.spire, def?.nationId ? this._livery.defender.cloth : null, this._livery.defender.trim);
      this._props.push({ ...fort, height: 34 * scale, kind: 'fort',
        sprite: seatSprite(keep, groundFrom(this.battle3d.sampleGround(near(fort.x, fort.z))), { building: true }) });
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
          const color = ({ W: '#a9dcf0', N: '#4c6138', D: '#3f3a52', B: '#6b2f33' })[e.path] || '#3d322c';
          scars.push({ x: e.x2, z: e.y2, color, radius: clamp(2.6 + e.aoe, 3, 9) * fs });
        } else if (e.type === 'death') {
          scars.push({ x: e.x1, z: e.y1, color: '#6b302b', radius: (1.2 + rand() * .8) * fs });
        }
      }
      const alive = new Set();
      for (const u of frame.units || []) {
        if (isDead(u) && previous.has(u.id)) {
          scars.push({ x: u.x, z: u.y, color: '#6b302b', radius: (1.2 + rand() * .8) * fs });
        } else if (!isDead(u) && !hasFled(u)) alive.add(u.id);
      }
      previous = alive;
      this._frames.push({ effects, scars });
    }
  }

  getLiveries() {
    return { attacker: this._livery.attacker.field, defender: this._livery.defender.field };
  }

  getTurningPoints() {
    return (this._events || []).flatMap((events, round) =>
      events.map(({ side, name, fate, rank }) => ({ round, side, name, fate, leader: rank >= 3 })));
  }

  // Find the blocks each troop type was deployed in, divide them into companies that carry a
  // standard, and note the rounds in which a block breaks or a leader falls.
  _prepareRegiments() {
    const frames = this.replay.frames, cell = (this.tileSize || 6) * 5;
    const types = new Map();
    for (const u of frames[0].units || []) {
      if (u.isCommander || u.isPretender || u.isSummon) continue;
      const key = `${u.side}|${u.unitId}`;
      if (types.has(key)) types.get(key).push(u);
      else types.set(key, [u]);
    }
    const regiments = [], companies = [];
    for (const units of types.values()) {
      const cells = new Map();
      for (const u of units) {
        const key = `${Math.floor(u.x / cell)},${Math.floor(u.y / cell)}`;
        if (cells.has(key)) cells.get(key).push(u);
        else cells.set(key, [u]);
      }
      const open = new Set(cells.keys());
      while (open.size) {
        const [first] = open, stack = [first], members = [];
        open.delete(first);
        while (stack.length) {
          const key = stack.pop(), [cx, cy] = key.split(',').map(Number);
          members.push(...cells.get(key));
          for (let i = 0; i < 9; i++) {
            const near = `${cx + i % 3 - 1},${cy + Math.floor(i / 3) - 1}`;
            if (open.delete(near)) stack.push(near);
          }
        }
        if (members.length < 8) continue;
        const { side, name } = members[0];
        regiments.push({ side, name, ids: members.map(u => u.id) });
        const xs = members.map(u => u.x), zs = members.map(u => u.y);
        const wide = Math.max(...xs) - Math.min(...xs) > Math.max(...zs) - Math.min(...zs);
        members.sort((a, b) => wide ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x);
        const count = Math.ceil(members.length / COMPANY);
        for (let i = 0; i < count; i++) {
          const ids = members.slice(Math.floor(i * members.length / count), Math.floor((i + 1) * members.length / count));
          companies.push({ side, ids: ids.map(u => u.id), bearer: null });
        }
      }
    }

    let before = new Map();
    this._standards = [];
    this._events = [];
    frames.forEach((frame, round) => {
      const byId = new Map((frame.units || []).map(u => [u.id, u]));
      const standards = new Map(), events = [];
      for (const company of companies) {
        const living = company.ids.map(id => byId.get(id)).filter(u => u && !isDead(u) && !hasFled(u));
        if (!living.length) continue;
        const steady = living.filter(isSteady), broken = steady.length * 2 < living.length;
        const held = byId.get(company.bearer);
        const ranks = broken || !steady.length ? living : steady;
        if (!held || !ranks.includes(held)) {
          const cx = ranks.reduce((sum, u) => sum + u.x, 0) / ranks.length;
          const cz = ranks.reduce((sum, u) => sum + u.y, 0) / ranks.length;
          let best = Infinity;
          for (const u of ranks) {
            const d = (u.x - cx) ** 2 + (u.y - cz) ** 2;
            if (d < best) {
              best = d;
              company.bearer = u.id;
            }
          }
        }
        standards.set(company.bearer, { side: company.side, broken });
      }
      for (const regiment of regiments) {
        if (regiment.done) continue;
        const present = regiment.ids.map(id => byId.get(id)).filter(Boolean);
        const living = present.filter(u => !isDead(u) && !hasFled(u));
        const steady = living.filter(isSteady).length;
        const crowd = living.length ? living : present;
        if (steady * 2 >= living.length && living.length) continue;
        regiment.done = true;
        const lost = present.filter(isDead).length;
        events.push({
          side: regiment.side, name: regiment.name, rank: 1 + regiment.ids.length / 1000,
          fate: living.length || lost < present.length * .6 ? 'Broken' : 'Destroyed',
          x: crowd.reduce((sum, u) => sum + u.x, 0) / Math.max(1, crowd.length),
          z: crowd.reduce((sum, u) => sum + u.y, 0) / Math.max(1, crowd.length),
        });
      }
      for (const u of frame.units || []) {
        if (!(u.isCommander || u.isPretender) || !isDead(u)) continue;
        const was = before.get(u.id);
        if (was && !isDead(was)) {
          events.push({ side: u.side, name: u.name, fate: 'Slain', rank: u.isPretender ? 4 : 3, x: u.x, z: u.y });
        }
      }
      events.sort((a, b) => b.rank - a.rank);
      this._standards.push(standards);
      this._events.push(events);
      before = byId;
    });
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
    const standards = this._standards[this.roundIdx];
    // Figures grow a little beyond true scale as the camera pulls away, and never shrink to dots.
    const lod = clamp(10.4 * distance / (this._unitHeight * this.battle3d.focalLen), 1, 2.4);
    for (const prop of this._props) {
      const p = this.project(prop.x, prop.y, prop.z), h = prop.height * p.scale;
      const w = h * prop.sprite.width / prop.sprite.height;
      if (!this._inView(p, w, h) || h < 1.4) continue;
      const haze = clamp((p.depth - distance * .68) / (244 * landscape), 0, 1);
      const near = clamp((p.depth - 5 * landscape) / Math.max(10, prop.height * 1.7), 0, 1);
      scene.push({ prop, depth: p.depth, footX: p.sx, footY: p.sy, groundY: p.sy, drawW: w, drawH: h, sprite: prop.sprite,
        visibility: near * (1 - haze * (prop.kind === 'fort' ? .46 : .79)) });
    }
    this._sources = new Map();
    const marching = this.tileSize && t < 1 ? new Map() : null;
    const stride = (this.replay.tilesW || Math.ceil((this.bounds.maxX - this.bounds.minX) / (this.tileSize || TILE_SIZE))) + 2;
    for (const u of frames[this.roundIdx].units || []) {
      const pu = prev.get(u.id), escaping = hasFled(u);
      if (escaping && (!pu || hasFled(pu) || t >= 1)) continue;
      const def = getUnitDef(u.unitId);
      const size = Math.max(u.isPretender ? 4 : 1, u.size ?? def?.size ?? (u.isPretender ? 5 : u.role === 'cavalry' ? 3 : 2));
      const height = this._unitHeight * (UNIT_HEIGHTS[size] || 2.24) *
        (u.isCommander && !u.isPretender ? 1.1 : 1) * lod;
      const direction = escaping ? (u.side === 'attacker' ? -1 : 1) : u.facing || (u.side === 'attacker' ? 1 : -1);
      const facing = Math.sign(direction * this.battle3d.right[0]) || 1;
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
      const phase = u.animSeed || 0;
      let pose = 'idle', lift = 0, visibility = 1;
      if (fallen) {
        pose = 'dead';
        visibility = .5;
      } else if (escaping) {
        pose = 'walk';
        const exit = clamp((t - .45) / .55, 0, 1);
        x += direction * exit * 14;
        visibility = 1 - exit * exit;
      } else if (died || (pu && u.hp < pu.hp && t > .32 && t < .72)) {
        pose = 'hit';
        x -= direction * Math.sin(Math.PI * (died ? t / .52 : (t - .32) / .4)) * Math.min(1.14, height * .11);
      } else if (u.action === 'attack' && t < .72) {
        pose = 'attack';
        const lunge = Math.sin(t / .72 * Math.PI);
        x += direction * height * (u.role === 'cavalry' ? .18 : .12) * lunge;
        lift = .4 * lunge;
      } else if (u.action === 'cast' && t < .82) {
        pose = 'cast';
        lift = .48 * Math.sin(Math.PI * t);
      } else if ((u.action === 'ranged' || u.action === 'shoot') && t < .62) {
        pose = 'shoot';
        x -= direction * .5 * Math.sin(Math.PI * t / .62);
      } else if ((nextWalking || t < .92) && (u.action === 'walk' || movedThisRound)) {
        pose = 'walk';
        lift = .34 * Math.abs(Math.sin(phase + this._animTime * 5.2));
      } else lift = .085 * (1 + Math.sin(this._animTime * 2.2 + phase));
      if (!fallen && !pu && u.isSummon && this.roundIdx > 0) {
        visibility = easeOut(t * 1.6);
        lift += (1 - visibility) * 5;
      }
      if (!fallen && !u.unconscious && (u.flying || u.role === 'flyer' || def?.traits?.includes('flying'))) {
        lift += (pose === 'attack' ? 1.1 : 3.6) + .65 * Math.sin(this._animTime * 2.7 + phase);
      }
      const source = { x, y: 0, z, height, facing, role: u.role };
      if (marching && !fallen && !escaping) {
        spaceMarchers(source, u, pu || u, marching, this.tileSize, stride);
        x = source.x;
        z = source.z;
      }
      const y = source.y = this.getTerrainHeight(x, z) + lift;
      const p = this.project(x, y, z), aloft = lift > 1.5;
      this._sources.set(`${u.x},${u.y}`, source);
      const drawH = height * p.scale;
      if (!this._inView(p, drawH * 1.2, drawH)) continue;
      const { cloth: primary, trim: secondary } = this._livery[u.side] || this._livery.attacker;
      const sprite = seatSprite(getUnitSprite(u.spriteArchetype, primary, secondary, pose, size, facing < 0), this._ground, { aloft });
      const drawW = drawH * sprite.width / sprite.height;
      const haze = clamp((p.depth - distance * .83) / (210 * landscape), 0, 1);
      scene.push({
        unit: u, x, y, z, height, facing, pose, sprite, primary, secondary, size, fallen, drawW, drawH,
        standard: standards.get(u.id), scale: p.scale, footX: p.sx, footY: p.sy, depth: p.depth,
        groundY: p.sy + lift * p.scale * this.battle3d.up[1],
        visibility: visibility * (1 - haze * .3) * (u.routing && !fallen ? .84 : 1) * clamp((p.depth - 2) / 7, 0, 1),
      });
    }
    scene.sort((a, b) => b.depth - a.depth);
    this._lastDrawList = scene.filter(item => item.unit && !item.fallen);
    return scene;
  }

  _drawScars(ctx) {
    const tilt = Math.max(.16, -this.battle3d.forward[1]);
    for (let i = 0; i <= this.roundIdx; i++) {
      const fade = i === this.roundIdx ? clamp((this.subProgress - .45) / .25, 0, 1) : 1;
      if (!fade) continue;
      ctx.globalAlpha = fade * .5;
      for (const { x, z, color, radius } of this._frames[i].scars) {
        const p = this.battle3d.ground(x, z), r = p.scale * radius;
        if (r < 2 || !this._inView(p, r * 2, r * 2)) continue;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.ellipse(p.sx, p.sy, r, r * tilt, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // What the host does to the soil, laid over the field as two soft sheets before anyone is
  // drawn: earth worn by feet and faintly warmed by each realm's cloth, then a single pool of
  // sun shadow. Sharing one sheet keeps packed ranks from stacking their shadows into black.
  _drawGrounding(ctx, scene) {
    const { right, up, forward } = this.battle3d, tilt = Math.max(.16, -forward[1]);
    const kx = CAST.x * right[0] + CAST.z * right[2], ky = -(CAST.x * up[0] + CAST.z * up[2]);
    const cast = scene.filter(item => item.drawH > 3 && item.prop?.kind !== 'grass');
    const press = (sheet, color, alpha, radius, test) => {
      sheet.beginPath();
      for (const item of cast) {
        if (!test(item) || item.footY < item.groundY - item.drawH * .12) continue;
        const r = item.drawH * radius, x = item.footX, y = item.groundY - r * tilt * .4;
        sheet.moveTo(x + r, y);
        sheet.ellipse(x, y, r, r * tilt, 0, 0, Math.PI * 2);
      }
      sheet.globalAlpha = alpha;
      sheet.fillStyle = color;
      sheet.fill();
    };

    const earth = this._sheet('_earth', 4);
    press(earth, this._ground.worn, 1, .36, item => item.unit || item.prop.kind === 'rock' || item.prop.kind === 'ruin');
    this._drawScars(earth);
    this._lay(ctx, earth, .42);

    // From the high seat a host also warms the ground it holds with the colour of its cloth.
    const far = clamp(1.5 - this._unitHeight * this.battle3d.focalLen / this._camera.distance / 22, 0, 1);
    if (far > .02) {
      const cloth = this._sheet('_cloth', 9);
      for (const side of ['attacker', 'defender']) {
        press(cloth, this._livery[side].field, 1, .62, ({ unit: u, fallen }) => u?.side === side && !fallen && !u.routing);
      }
      this._lay(ctx, cloth, .24 * far);
    }

    const shade = this._sheet('_shade', 2), base = shade.getTransform();
    shade.fillStyle = SHADE;
    for (const item of cast) {
      const { unit: u, sprite, drawH: h, footX, groundY, visibility } = item, keep = item.prop?.kind === 'fort';
      if (visibility < .06) continue;
      shade.globalAlpha = visibility * (u?.ethereal ? .4 : 1);
      if (!item.fallen && h > 9) {
        const mask = shadeOf(sprite), k = h / 64;
        shade.setTransform(base);
        shade.transform(k, 0, -kx * k, -ky * k,
          footX - mask.width / 2 * k + kx * h * SPRITE_BASELINE, groundY + ky * h * SPRITE_BASELINE - (keep ? h * .07 : 0));
        shade.drawImage(mask, 0, 0);
      }
      shade.setTransform(base);
      if (item.footY < groundY - h * .12) continue;
      if (item.fallen) continue;
      if (keep) {
        const r = h * .56, y = groundY - r * tilt * .5;
        const pool = shade.createRadialGradient(0, 0, r * .55, 0, 0, r);
        pool.addColorStop(0, SHADE);
        pool.addColorStop(1, rgba(SHADE, 0));
        shade.translate(footX + h * .03, y);
        shade.scale(1, tilt);
        shade.fillStyle = pool;
        shade.fillRect(-r, -r, r * 2, r * 2);
        shade.setTransform(base);
        shade.fillStyle = SHADE;
        continue;
      }
      const r = h * (item.prop ? .24 : .19);
      shade.beginPath();
      shade.ellipse(footX + r * .2, groundY - r * tilt * .35, r, r * tilt * .8, 0, 0, Math.PI * 2);
      shade.fill();
    }
    this._lay(ctx, shade, .5);
  }

  _sheet(name, coarse) {
    const width = Math.ceil(this.width * this.dpr / coarse), height = Math.ceil(this.height * this.dpr / coarse);
    let ctx = this[name];
    if (!ctx || ctx.canvas.width !== width || ctx.canvas.height !== height) {
      ctx = this[name] = createCanvas(width, height).getContext('2d');
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, width, height);
    ctx.setTransform(width / this.width, 0, 0, height / this.height, 0, 0);
    return ctx;
  }

  _lay(ctx, sheet, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sheet.canvas, 0, 0, this.width, this.height);
    ctx.restore();
  }

  // Only the soldier under the cursor, or the one being inspected, is ringed.
  _drawMarks(ctx, scene) {
    for (const { unit: u, x, z, height } of scene) {
      if (!u || (u.id !== this.selectedUnitId && u.id !== this.hoveredUnitId)) continue;
      this.battle3d.groundPath(ctx, x, z, height * .32, 24);
      ctx.strokeStyle = 'rgba(255,240,200,.9)';
      ctx.lineWidth = u.id === this.selectedUnitId ? 2 : 1.4;
      ctx.stroke();
    }
  }

  _drawRegimentStandard(ctx, item) {
    const { standard, drawH, footX, footY, facing, visibility } = item;
    const { field, trim } = this._livery[standard.side];
    const height = clamp(drawH * 1.6, 34, 170);
    const wave = Math.sin(this._animTime * 3.1 + footX * .021) * height * .035;
    ctx.save();
    ctx.translate(footX - facing * drawH * .16, footY - drawH * .02);
    if (standard.broken) ctx.rotate(-facing * .34);
    ctx.globalAlpha = visibility * (standard.broken ? .86 : 1);
    drawStandard(ctx, 0, 0, height * (standard.broken ? .86 : 1),
      standard.broken ? mixHex(field, '#2b2a2b', .4) : field, standard.broken ? mixHex(trim, '#4a463f', .5) : trim,
      { wave, width: height * mix(.54, .42, clamp((height - 37) / 60, 0, 1)), flip: facing > 0 });
    ctx.restore();
  }

  _drawBillboard(ctx, item) {
    const { unit: u, footX: x, footY: y, drawW: w, drawH: h, sprite, primary, secondary } = item;
    const top = y - h * SPRITE_BASELINE;
    if (item.standard && !item.fallen) this._drawRegimentStandard(ctx, item);
    ctx.globalAlpha = item.visibility;
    if (u?.ethereal && !item.fallen) ctx.globalAlpha *= .76 + Math.sin(this._animTime * 4 + (u.animSeed || 0)) * .08;
    if (u?.unconscious) ctx.globalAlpha *= .65;
    ctx.drawImage(sprite, x - w / 2, top, w, h);
    ctx.globalAlpha = 1;
    if (!u || item.fallen || hasFled(u)) return;
    const leader = u.isCommander || u.isPretender;
    const marked = u.id === this.hoveredUnitId || u.id === this.selectedUnitId;
    const hp = Math.max(1, u.maxHp || 1), health = clamp((u.hp ?? hp) / hp, 0, 1);
    if (leader && (h > 24 || u.isPretender)) {
      const r = (u.isPretender ? 3.6 : 2.7) * clamp(h / 46, .8, 1.3), cy = top - r * 2;
      ctx.beginPath();
      ctx.moveTo(x, cy - r * 1.3);
      ctx.lineTo(x + r, cy);
      ctx.lineTo(x, cy + r * 1.3);
      ctx.lineTo(x - r, cy);
      ctx.closePath();
      ctx.fillStyle = u.routing ? '#b3aca0' : '#f4d892';
      ctx.fill();
    }
    if (!marked && (h < 46 || health > .5)) return;
    const barW = Math.round(clamp(w * .34, 14, 48)), bx = Math.round(x - barW / 2), by = Math.round(top - 1);
    ctx.fillStyle = 'rgba(46,42,42,.8)';
    ctx.fillRect(bx, by, barW, 3);
    ctx.fillStyle = '#d0604f';
    ctx.fillRect(bx, by, Math.max(1, Math.round(barW * health)), 3);
  }

  _drawGroundEffects(ctx, effects, progress) {
    const fs = this._fxScale || 1, hush = volleyHush(effects);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const [idx, e] of effects.entries()) {
      const t = effectTime(e, idx, progress);
      const { x2: x, y2: z, color } = e;
      if (e.type === 'summon') {
        const pulse = Math.sin(t * Math.PI), r = (3.9 + 1.25 * pulse) * fs;
        this.battle3d.groundPath(ctx, x, z, r, 36);
        ctx.fillStyle = rgba(color, .2 * pulse);
        ctx.fill();
      } else if (e.type === 'spell' && t > .36 && !['A', 'D', 'S', 'B'].includes(e.path)) {
        const k = clamp((t - .36) / .62, 0, 1);
        const r = (1.8 + easeOut(k) * clamp(3.7 + e.aoe * 2.8, 4, 15)) * fs;
        this.battle3d.groundPath(ctx, x, z, r, 28);
        ctx.fillStyle = rgba(e.path === 'W' ? '#9ae6ff' : color, .16 * (1 - k) * hush);
        ctx.fill();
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

  _drawMissile(ctx, e, path, t, spell, hush = 1) {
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
      g.addColorStop(1, rgba(e.color, spell ? .84 * hush : .55));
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
      glow(ctx, head.sx, head.sy, 3.4 * s, e.color, .99 * hush);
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
    const hush = volleyHush(effects);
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
          ctx.strokeStyle = rgba(lightning ? '#76c9ff' : e.color, a * .46 * hush);
          ctx.lineWidth = 1.07 * size;
          ctx.stroke();
          ctx.lineWidth = .24 * size;
          ctx.strokeStyle = rgba('#f8fcff', a * .85 * hush);
          ctx.stroke();
        } else this._drawMissile(ctx, e, path, t, true, hush);
        if (!impactVisible) return;
        const k = clamp((t - .36) / .62, 0, 1);
        const r = clamp(4 + e.aoe * 2.8, 6, 17) * s;
        if (lightning || beam) glow(ctx, x, y, Math.min(132, r * .67), e.color, .41 * hush * Math.sin(Math.PI * t));
        else if (t > .36) glow(ctx, x, y, r * (.25 + easeOut(k)), e.color, (1 - k) * hush);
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
        const k = (t - .1) / .68, from = at(0), fade = Math.sin(k * Math.PI);
        const a = from.visible ? Math.atan2(y - from.sy, x - from.sx) : 0;
        const parried = e.type !== 'slash';
        ctx.globalCompositeOperation = 'lighter';
        if (s < 3.4) {
          // At a distance steel is only a glint.
          ctx.fillStyle = rgba('#ffe2ae', fade * .55);
          ctx.fillRect(x - .9, y - .9, 1.8, 1.8);
          return;
        }
        const reach = this._unitHeight * s * (parried ? .3 : .38 + k * .16);
        ctx.translate(x, y);
        ctx.rotate(a - .55 + k * .7);
        ctx.beginPath();
        ctx.arc(0, 0, reach, -.95, .95);
        ctx.quadraticCurveTo(reach * (1.3 - .16 * fade), 0, Math.cos(.95) * reach, -Math.sin(.95) * reach);
        const edge = ctx.createLinearGradient(0, -reach * .8, 0, reach * .8);
        edge.addColorStop(0, 'rgba(214,190,150,0)');
        edge.addColorStop(.62, rgba(parried ? '#c3cfd8' : '#ffe6bb', fade * .34));
        edge.addColorStop(1, rgba('#fff8e6', fade * .5));
        ctx.fillStyle = edge;
        ctx.fill();
        ctx.rotate(-(a - .55 + k * .7));
        ctx.translate(-x, -y);
      } else if (e.type === 'hit' || e.type === 'death' || e.type === 'heal') {
        const heal = e.type === 'heal', death = e.type === 'death';
        if (!heal && (t < .22 || t > .82 || s < 3.4)) return;
        const k = heal ? t : (t - .22) / .6;
        if (heal) ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = heal ? rgba(e.color, .8 * (1 - k)) : rgba('#7c2a27', .7 * (1 - k * k));
        for (let i = 0; i < (death ? 6 : 3); i++) {
          const a = heal ? i * 2.4 + .4 : -2.7 + i * 2.3 / (death ? 5 : 2) + (idx % 7) * .06;
          const r = heal ? 1.5 : .3 + k * (death ? 2.5 : 1.7) * (.6 + i * .618034 % 1 * .6);
          const dx = Math.cos(a) * r, dy = heal ? -(k * 5 + i % 3) : Math.sin(a) * r + 3.1 * k * k;
          ctx.beginPath();
          ctx.arc(x + dx * s, y + dy * s, (heal ? .16 : .1 + .1 * (i * .37 % 1)) * s, 0, 2 * Math.PI);
          ctx.fill();
        }
      }
    });
    ctx.restore();
  }

  // Only turning points are named: a regiment breaking, a captain falling. Two at most.
  _drawCallouts(ctx) {
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(30,26,26,.95)';
    ctx.shadowBlur = 5 * this.dpr;
    const progress = clamp(this.subProgress, 0, 1), placed = [];
    for (let back = 0; back < CALLOUT_LIFE && back <= this.roundIdx; back++) {
      const age = back + progress;
      const alpha = clamp((age - .22) / .16, 0, 1) * clamp((CALLOUT_LIFE - age) / .34, 0, 1);
      if (!alpha) continue;
      for (const event of this._events[this.roundIdx - back]) {
        if (placed.length >= 2) break;
        const p = this.battle3d.ground(event.x, event.z);
        if (!p.visible || p.sx < 40 || p.sx > this.width - 40 || p.sy < 70 || p.sy > this.height - 8) continue;
        ctx.font = '700 15px "Alegreya Sans",sans-serif';
        const nameW = ctx.measureText(event.name).width, fate = event.fate.toLowerCase();
        ctx.font = 'italic 600 16px "Cormorant",Georgia,serif';
        const w = Math.round(nameW + ctx.measureText(fate).width + 6), h = 20;
        const x = Math.round(clamp(p.sx - w / 2, 8, this.width - w - 8));
        const y = Math.round(p.sy - clamp(p.scale * this._unitHeight * 1.7, 34, 140) - h);
        if (y < 8 || placed.some(b => x < b.x + b.w + 12 && x + w + 12 > b.x && Math.abs(y - b.y) < 30)) continue;
        placed.push({ x, y, w });
        ctx.globalAlpha = alpha;
        for (let pass = 0; pass < 2; pass++) {
          ctx.font = 'italic 600 16px "Cormorant",Georgia,serif';
          ctx.fillStyle = BLOOD;
          ctx.fillText(fate, x + nameW + 6, y + h / 2);
          ctx.font = '700 15px "Alegreya Sans",sans-serif';
          ctx.fillStyle = INK;
          ctx.fillText(event.name, x, y + h / 2);
        }
      }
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

  _drawTooltip(ctx) {
    const item = this.hoveredUnitId != null && this._hoverScreen &&
      this._lastDrawList.find(it => it.unit.id === this.hoveredUnitId);
    if (!item) return;
    const u = item.unit, hp = Math.max(0, Math.round(u.hp ?? 0)), maxHp = Math.max(1, Math.round(u.maxHp ?? 10));
    const status = u.routing || u.routed || hasFled(u) ? 'Routing'
      : u.unconscious ? 'Unconscious' : u.blessed ? 'Blessed' : 'Fighting';
    const title = u.name || u.unitId || 'Warrior';
    const detail = `${hp} / ${maxHp} hp    Morale ${Math.round(u.morale ?? 10)}    ${status}`;
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.font = '700 13px "Cinzel",Georgia,serif';
    const titleW = ctx.measureText(title).width;
    ctx.font = '500 13px "Alegreya Sans",sans-serif';
    const width = Math.ceil(Math.max(titleW, ctx.measureText(detail).width)) + 28, height = 56;
    const x = Math.round(clamp(this._hoverScreen.x + 16, 8, this.width - width - 8));
    const y = Math.round(clamp(this._hoverScreen.y - height - 10, 8, this.height - height - 8));
    ctx.fillStyle = 'rgba(43,43,47,.95)';
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 4);
    ctx.fill();
    ctx.fillStyle = '#cfc6b4';
    ctx.fillText(detail, x + 15, y + 34);
    ctx.font = '700 13px "Cinzel",Georgia,serif';
    ctx.fillStyle = INK;
    ctx.fillText(title, x + 15, y + 16);
    ctx.fillStyle = 'rgba(255,246,228,.12)';
    ctx.fillRect(x + 15, y + 46, width - 28, 3);
    ctx.fillStyle = (this._livery[u.side] || this._livery.attacker).field;
    ctx.fillRect(x + 15, y + 46, (width - 28) * clamp(hp / maxHp, 0, 1), 3);
    ctx.restore();
  }

  render() {
    if (!this.ctx || this._destroyed) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (!this.replay?.frames?.length) {
      ctx.fillStyle = '#2b2b2f';
      ctx.fillRect(0, 0, this.width, this.height);
      ctx.restore();
      return;
    }
    this.battle3d.setCamera(this._camera, this.width, this.height);
    this.battle3d.render(ctx, this.dpr, this._animTime, this._moving, this.showGrid ? this.tileSize || 12 : 0);
    const scene = this._buildScene();
    this._drawGrounding(ctx, scene);
    this._drawMarks(ctx, scene);
    const effects = this._frames[this.roundIdx].effects;
    const t = this.subProgress >= .999 ? .52 : this.subProgress;
    this._drawGroundEffects(ctx, effects, t);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = this.battle3d.focalLen / this._camera.distance < 6 ? 'medium' : 'high';
    for (const item of scene) this._drawBillboard(ctx, item);
    this._drawAirEffects(ctx, effects, t);
    this._drawCallouts(ctx);
    this._drawWeather(ctx);
    this._drawTooltip(ctx);
    ctx.restore();
  }
}

export default BattleRenderer;
