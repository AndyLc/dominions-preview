// Thrones of Ash — painted tactical miniatures on a perspective battlefield.
import { TERRAIN_TYPES, SPIRE_TYPES, MAGIC_PATHS } from '../data/constants.js';
import { getUnitDef } from '../data/units.js';
import { FIELD_W, FIELD_H, TILE_SIZE } from '../engine/combat.js';
import { sound } from '../audio.js';
import { getUnitSprite, getSpireSprite, SPRITE_BASELINE } from './sprites.js';
import { CAST_FOCUS, SHOT_FOCUS, getLocomotionMode } from './unitBodies.js';
import { createRemains, drawRemains, drawDeathBurst } from './deathEffects.js';
import { hexToRgb, rgba } from './paintKit.js';
import { Battle3D, RAD, clamp, random, SHADOW_SUN_DX, SHADOW_SUN_DZ } from './battle3d.js';

const DEFAULT_BOUNDS = { minX: 0, maxX: FIELD_W, minY: 0, maxY: FIELD_H };
const BASE_ROUND_MS = 1550;
const CAMERA_KEYS = new Set(['w', 's', 'a', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright',
  'q', 'e', 'r', 'f', '+', '=', '-', '_', 'c']);
const PRESETS = ['Low 3D', 'Flank', 'Top', 'Reset'];
const UNIT_HEIGHTS = [0, .64, 1, 1.24, 1.51, 1.85, 2.24];
const SHADOW_SUN_LEN = Math.hypot(SHADOW_SUN_DX, SHADOW_SUN_DZ);
const SHADOW_PERP_X = SHADOW_SUN_DZ / SHADOW_SUN_LEN;
const SHADOW_PERP_Z = -SHADOW_SUN_DX / SHADOW_SUN_LEN;
const SHADOW_CACHE = new WeakMap();

function getShadowSprite(sprite) {
  let cached = SHADOW_CACHE.get(sprite);
  if (cached) return cached;
  const maxDim = 96;
  const scale = Math.min(1, maxDim / Math.max(sprite.width, sprite.height));
  const w = Math.max(12, Math.round(sprite.width * scale));
  const h = Math.max(12, Math.round(sprite.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.filter = 'blur(1.5px)';
  ctx.drawImage(sprite, 0, 0, w, h);
  ctx.filter = 'none';
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = '#0b0e15';
  ctx.fillRect(0, 0, w, h);
  // Natural penumbra falloff: darker right at boot contact, softer toward the far head tip.
  ctx.globalCompositeOperation = 'destination-in';
  const fade = ctx.createLinearGradient(0, 0, 0, h * SPRITE_BASELINE);
  fade.addColorStop(0, 'rgba(0,0,0,0.36)');
  fade.addColorStop(0.55, 'rgba(0,0,0,0.72)');
  fade.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, w, h);
  SHADOW_CACHE.set(sprite, canvas);
  return canvas;
}

const mix = (a, b, t) => a + (b - a) * t;
const easeOut = t => 1 - (1 - clamp(t, 0, 1)) ** 3;
const angle = a => Math.atan2(Math.sin(a), Math.cos(a));
const now = () => globalThis.performance?.now() ?? Date.now();
// Simulation coordinates and saved replay snapshots differ in precision.
const positionKey = (x, z) => `${Math.round(x * 100) / 100},${Math.round(z * 100) / 100}`;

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

function conditionOf(u, rout) {
  if (u.unconscious) return 'Unconscious';
  if (u.stunTurns > 0 || u.stunned) return 'Stunned';
  if (u.webTurns > 0 || u.webbed) return 'Webbed';
  // Current frames encode control effects as modifiers and set AP to zero.
  if (!u.ap && u.mods) {
    if (u.mods.some(m => m.startsWith('-Stunned'))) return 'Stunned';
    if (u.mods.some(m => m.startsWith('-Webbed'))) return 'Webbed';
  }
  if (u.routing || u.routed || u.status === 'routing' || hasFled(u) || rout) return 'Fleeing';
  if (u.fatigue >= 50) return 'Fatigued';
  return u.blessed ? 'Blessed' : 'Fighting';
}

function drawPennant(ctx, item, top) {
  const { unit: u, footX: x, drawH: h, facing, visibility } = item;
  if (h < 12) {
    ctx.strokeStyle = '#e4d5b4';
    ctx.lineWidth = 1;
    ctx.globalAlpha = visibility * .72;
    ctx.beginPath();
    ctx.moveTo(x - facing * 1.4, top - 3);
    ctx.lineTo(x + facing * 1.2, top - 1);
    ctx.lineTo(x - facing * 1.4, top + 1);
    ctx.stroke();
    ctx.globalAlpha = 1;
    return;
  }
  const s = clamp(h / 65, .52, 1.08);
  ctx.save();
  ctx.globalAlpha = visibility * .94;
  ctx.translate(x - facing * Math.min(h * .17, 21), top - 3 * s);
  ctx.scale(-facing * s, s);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#241b14';
  ctx.beginPath();
  ctx.moveTo(-3, 11);
  ctx.lineTo(1, -8);
  ctx.lineWidth = 3.3;
  ctx.stroke();
  ctx.strokeStyle = '#c3a475';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  const flutter = Math.sin((u.animSeed || 0) + item.stepLiftNorm * 3);
  ctx.beginPath();
  ctx.moveTo(1, -7);
  ctx.quadraticCurveTo(6, -8, 15, -5 + flutter);
  ctx.lineTo(9, -2);
  ctx.lineTo(14, 2 + flutter);
  ctx.lineTo(6, 1);
  ctx.lineTo(4, -3);
  ctx.lineTo(4, 1);
  ctx.lineTo(-1, 2);
  ctx.closePath();
  ctx.strokeStyle = '#2a2018';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = '#e6d9b9';
  ctx.fill();
  ctx.restore();
}

function drawIncapacity(ctx, x, y, condition, scale) {
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.scale(scale, scale);
  ctx.fillStyle = '#17191dec';
  ctx.strokeStyle = condition === 'Stunned' ? '#d5b475' : '#b4c4ca';
  ctx.beginPath();
  ctx.arc(0, 0, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  if (condition === 'Webbed') {
    for (let i = 0; i < 3; i++) {
      ctx.moveTo(-5, 0);
      ctx.lineTo(5, 0);
      ctx.rotate(Math.PI / 3);
    }
    ctx.moveTo(2.7, 0);
    ctx.arc(0, 0, 2.7, 0, Math.PI * 2);
  } else if (condition === 'Stunned') {
    ctx.moveTo(-4, 0);
    ctx.lineTo(4, 0);
    ctx.moveTo(0, -4);
    ctx.lineTo(0, 4);
    ctx.moveTo(-2.6, -2.6);
    ctx.lineTo(2.6, 2.6);
    ctx.moveTo(2.6, -2.6);
    ctx.lineTo(-2.6, 2.6);
  } else {
    ctx.moveTo(-4, -2);
    ctx.quadraticCurveTo(0, 3, 4, -2);
    for (const i of [-1, 0, 1]) {
      ctx.moveTo(i * 2, 0);
      ctx.lineTo(i * 3, 2.6 - Math.abs(i));
    }
  }
  ctx.stroke();
  ctx.restore();
}

function normEffect(e) {
  const x1 = e.x1 ?? e.x ?? 0, y1 = e.y1 ?? e.y ?? 0;
  const type = e.type || 'hit';
  const text = e.text != null ? String(e.text) : '';
  const dmg = e.dmg ?? e.damage ?? (type === 'hit' ? Number(/-(\d+)/.exec(text)?.[1] || 0) : null);
  const heal = type === 'heal' ? e.amount ?? e.heal ?? Number(/^\+(\d+)$/.exec(text)?.[1] || 0) : null;
  return {
    x1, y1, x2: e.x2 ?? e.tx ?? x1, y2: e.y2 ?? e.ty ?? y1,
    type, text, dmg, heal,
    proj: e.proj || null,
    shooterId: e.shooterId ?? null,
    unitId: e.unitId ?? null,
    impact: e.impact ?? null,
    heavy: Boolean(e.heavy || type === 'hit' && (e.crit || dmg >= 14 || /CRIT|DECAP|SOUL/i.test(text))),
    path: e.path, aoe: e.aoe || 0,
    color: e.color || MAGIC_PATHS[e.path]?.color || '#e8c97a',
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
const effectDelay = idx => (idx * .618034 % 1) * .26;
const flightTime = spell => spell ? .48 : .72;

function isBeamSpell(e) {
  return e.type === 'spell' && !e.proj && ['A', 'D', 'S', 'B'].includes(e.path);
}

function isHeavyProjectile(e) {
  return Boolean(
    e.proj === 'cannonball' || e.proj === 'mortar' || e.proj === 'boulder' || e.proj === 'aether_cannon' ||
    e.type === 'stone' ||
    ((e.type === 'arrow' || e.type === 'bolt' || e.type === 'spell') && (e.heavy || (e.aoe || 0) >= 2))
  );
}

function flightTimeFor(e) {
  if (e.type === 'spell') return e.proj === 'aether_cannon' ? .44 : .48;
  if (e.proj === 'bullet') return .40;
  if (e.proj === 'cannonball') return .66;
  if (e.proj === 'mortar' || e.proj === 'boulder') return .74;
  if (e.proj === 'bolt') return .58;
  return flightTime(false);
}

function effectImpactTime(effects, idx) {
  const e = effects[idx];
  if (!e) return .36;
  const delay = e.type === 'summon' ? 0 : effectDelay(idx);
  if (e.type === 'slash') return delay + (1 - delay) * .32;
  if (e.type === 'spell') return delay + (1 - delay) * (isBeamSpell(e) ? .26 : flightTimeFor(e));
  if (e.type === 'arrow' || e.type === 'bolt' || e.type === 'stone') {
    return delay + (1 - delay) * flightTimeFor(e);
  }
  return delay + (1 - delay) * .34;
}

function effectTime(e, idx, progress) {
  const delay = e.type === 'summon' ? 0 : effectDelay(idx);
  return clamp((progress - delay) / (1 - delay), 0, 1);
}

// Smooth, size-aware path steering for simultaneously moving units so crossing
// files bow cleanly around blockers without shoving stationary engaged soldiers
// or teleporting in discontinuous spiral jumps.
function unitBodyRadius(size) {
  if (size <= 1) return 0.42;
  if (size === 2) return 0.54;
  if (size === 3) return 0.78;
  if (size === 4) return 0.90;
  return 1.12;
}

function relaxScenePositions(entries, tileSize, t) {
  if (!entries.length || t <= 0.001 || t >= 0.999) return;
  const envelope = Math.sin(Math.PI * clamp(t, 0, 1));
  if (envelope <= 0.002) return;
  const cellSize = Math.max(2.6, (tileSize || TILE_SIZE) * 0.75);
  const maxShift = (tileSize || TILE_SIZE) * 0.62 * envelope;
  const maxShiftSq = maxShift * maxShift;

  // Give moving units smooth C1 boundary weighting; stationary fighters stay anchored.
  let anyMover = false;
  for (const e of entries) {
    e.rawX = e.x;
    e.rawZ = e.z;
    e.weight = e.moved ? envelope : 0;
    if (e.moved) anyMover = true;
  }
  if (!anyMover) return;

  const bins = new Map();
  const cellKey = (cx, cz) => ((cz + 4096) << 14) ^ (cx + 4096);

  for (let pass = 0; pass < 3; pass++) {
    bins.clear();
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const key = cellKey(Math.floor(e.x / cellSize), Math.floor(e.z / cellSize));
      const bucket = bins.get(key);
      if (bucket) bucket.push(i);
      else bins.set(key, [i]);
    }
    for (let i = 0; i < entries.length; i++) {
      const a = entries[i];
      const cx = Math.floor(a.x / cellSize);
      const cz = Math.floor(a.z / cellSize);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const bucket = bins.get(cellKey(cx + dx, cz + dz));
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k++) {
            const j = bucket[k];
            if (j <= i) continue;
            const b = entries[j];
            if (a.airborne !== b.airborne) continue;
            const totalW = a.weight + b.weight;
            if (totalW <= 0.0001) continue;
            const minDist = a.radius + b.radius;
            const rx = b.x - a.x;
            const rz = b.z - a.z;
            const d2 = rx * rx + rz * rz;
            if (d2 >= minDist * minDist) continue;
            const d = Math.sqrt(d2);
            let nx, nz;
            if (d > 0.025) {
              nx = rx / d;
              nz = rz / d;
            } else {
              // Deterministic right-hand passing normal when two paths coincide head-on.
              const ref = a.weight >= b.weight ? a : b;
              const hlen = Math.hypot(ref.hx, ref.hz) || 1;
              nx = -ref.hz / hlen;
              nz = ref.hx / hlen;
            }
            const push = (minDist - d) * 0.72;
            const wa = a.weight / totalW;
            const wb = b.weight / totalW;
            if (wa > 0) {
              a.x -= nx * push * wa;
              a.z -= nz * push * wa;
            }
            if (wb > 0) {
              b.x += nx * push * wb;
              b.z += nz * push * wb;
            }
          }
        }
      }
    }
    for (const e of entries) {
      if (e.weight <= 0) continue;
      const sx = e.x - e.rawX;
      const sz = e.z - e.rawZ;
      const s2 = sx * sx + sz * sz;
      if (s2 > maxShiftSq) {
        const s = maxShift / Math.sqrt(s2);
        e.x = e.rawX + sx * s;
        e.z = e.rawZ + sz * s;
      }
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
    this._pointers = new Map();
    this._pinch = null;
    this._touchOrbit = false;
    this._buttons = [];
    this._hoverScreen = null;
    this.selectedUnitId = null;
    this._lastDrawList = [];
    this._lastFallenList = [];
    this._liveUnitsById = new Map();
    this._lastSelectedLiveKey = '';
    this._facingById = new Map();
    this._headingById = new Map();
    this._rafId = null;
    this._lastTs = 0;
    this._animTime = 0;
    this._shakeAmp = 0;
    this._shakePhase = 0;
    this._destroyed = false;
    this._boundEvents = [];
    this.resetView(false);
    this._bindInteractions();
    this.resize();
  }

  /** @param {{keepCamera?: boolean}} options keepCamera carries the view over from the hosts drawing up to the battle itself. */
  loadReplay(replay, { keepCamera = false } = {}) {
    const view = keepCamera && this.replay ? { goal: this._goal, camera: this._camera } : null;
    this.pause();
    this.replay = replay || null;
    this.roundIdx = 0;
    this.subProgress = 1;
    this._ended = false;
    this.selectedUnitId = null;
    this._lastDrawList = [];
    this._lastFallenList = [];
    this._liveUnitsById = new Map();
    this._lastSelectedLiveKey = '';
    this._props = [];
    this._frames = [];
    this._deaths = new Map();
    this._remains = new Map();
    this.deploy = null;
    this._carry = null;
    this._previousFrame = null;
    this._previousById = new Map();
    this._facingById.clear();
    this._headingById.clear();
    this._shakeAmp = 0;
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
    if (view) {
      this._goal = view.goal;
      this._camera = view.camera;
    }
    this._prepareEffects();
    this._prepareScenery();
    this._emitRoundChange();
    this.render();
    this._ensureLoop();
  }

  // -------------------------------------------------------------------------
  // Drawing up the hosts: the player's battle groups can be picked and dragged before the fighting starts.
  // -------------------------------------------------------------------------

  /**
   * @param {{side: 'attacker'|'defender', selected: string|null, labels: Map<string, string>,
   *   onSelect: (key: string|null) => void, onDrop: (key: string, moved: object[], all: object[]) => void} | null} deploy
   * Groups are keyed `armyId|who`, using the roster of a `deployOnly` replay. Only groups with a label can be moved.
   */
  setDeployment(deploy) {
    this.deploy = deploy;
    this._carry = null;
  }

  /** Swaps in the hosts as they stand after a change of plan, keeping the camera and the ground. */
  updateDeployment(replay) {
    if (!this.replay || this.replay.frames.length !== 1) return;
    this._carry = null;
    Object.assign(this.replay, { frames: replay.frames, roster: replay.roster, attacker: replay.attacker, defender: replay.defender });
    this._previousFrame = null;
    this._facingById.clear();
    this._headingById.clear();
    this.render();
  }

  deployKey(unit) {
    const at = this.deploy && unit?.side === this.deploy.side && this.replay.roster?.[unit.id];
    const key = at && `${at.armyId}|${at.who}`;
    return key && this.deploy.labels.has(key) ? key : null;
  }

  deployUnits(key) {
    return this.replay?.frames[0].units.filter((u) => this.deployKey(u) === key) || [];
  }

  /** The own group under the pointer; gaps between soldiers count as part of the group. */
  _pickGroup(x, y, isTouch) {
    const direct = this._pickUnitAtScreen(x, y, isTouch)?.unit;
    if (direct) return direct;
    let best = null, reach = isTouch ? 30 : 20;
    for (const it of this._lastDrawList) {
      if (!it.unit || !this.deployKey(it.unit)) continue;
      const d = Math.hypot(x - it.footX, y - (it.footY - it.drawH * .4));
      if (d < reach) { reach = d; best = it.unit; }
    }
    return best;
  }

  _startCarry(p, isTouch) {
    const unit = this._pickGroup(p.x, p.y, isTouch);
    const key = this.deployKey(unit);
    const from = key && this.battle3d.pickGround(p.x, p.y);
    if (!from) return false;
    const all = this.deployUnits(key);
    // Riders with no plan of their own wait on both wings; only the wing under the pointer moves.
    const mid = this.replay[this.deploy.side].zone.midY;
    const winged = !this.replay.roster[unit.id].placed && (unit.role === 'cavalry' || unit.role === 'flyer') &&
      all.some((u) => u.ty > mid) && all.some((u) => u.ty < mid);
    const units = winged ? all.filter((u) => (u.ty > mid) === (unit.ty > mid)) : all;
    this._carry = { key, all, units, from, at: units.map((u) => [u.x, u.y, u.tx, u.ty]) };
    return true;
  }

  _moveCarry(p) {
    const { units, from, at } = this._carry;
    const to = this.battle3d.pickGround(p.x, p.y);
    if (!to) return;
    const { frontX, depth, breadth, midY } = this.replay[this.deploy.side].zone;
    const attacking = this.deploy.side === 'attacker', width = this.replay.tilesW;
    const file = tx => attacking ? tx : width - 1 - tx;
    const front = Math.max(...at.map(a => file(a[2])));
    const rows = at.map(a => a[3]), centre = (Math.min(...rows) + Math.max(...rows)) / 2;
    const ahead = Math.round((to.x - from.x) / this.tileSize) * (attacking ? 1 : -1);
    const dx = (clamp(front + ahead, frontX + 6 - depth, frontX + 6) - front) * (attacking ? 1 : -1);
    const dy = clamp(centre + (to.z - from.z) / this.tileSize, midY - breadth / 2, midY + breadth / 2) - centre;
    this._carry.moved = true;
    units.forEach((u, i) => {
      const [x, y, tx, ty] = at[i];
      u.tx = tx + dx;
      u.ty = ty + dy;
      u.x = x + dx * this.tileSize;
      u.y = y + dy * this.tileSize;
    });
    this._facingById.clear();
    this._headingById.clear();
  }

  /** Which half of a split pair of wings a rider stands in, or '' where the group stands together. */
  _wingOf(unit) {
    if (this.replay.roster[unit.id].placed || (unit.role !== 'cavalry' && unit.role !== 'flyer')) return '';
    return unit.ty > this.replay[this.deploy.side].zone.midY ? '+' : '-';
  }

  /** The ground this host may draw up on. */
  _drawZone(ctx) {
    const zone = this.replay[this.deploy.side].zone;
    const { frontX, depth, breadth, midY } = zone, tile = this.tileSize;
    const wx = file => (this.deploy.side === 'attacker' ? file + .5 : this.replay.tilesW - .5 - file) * tile;
    const x0 = wx(frontX + 6.5 - depth), x1 = wx(frontX + 6.5);
    const z0 = (midY + .5 - breadth / 2) * tile, z1 = (midY + .5 + breadth / 2) * tile;
    const line = (ax, az, bx, bz, steps) => {
      for (let i = 0; i <= steps; i++) {
        const p = this.battle3d.ground(mix(ax, bx, i / steps), mix(az, bz, i / steps));
        if (p.visible) ctx.lineTo(p.sx, p.sy);
      }
    };
    ctx.save();
    ctx.beginPath();
    line(x0, z0, x1, z0, 18);
    line(x1, z0, x1, z1, 24);
    line(x1, z1, x0, z1, 18);
    line(x0, z1, x0, z0, 24);
    ctx.closePath();
    ctx.fillStyle = 'rgba(214,190,137,.075)';
    ctx.fill();
    ctx.setLineDash([7, 6]);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(226,205,159,.5)';
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    line(x1, z0, x1, z1, 24);
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = 'rgba(226,205,159,.72)';
    ctx.stroke();
    ctx.restore();
  }

  /** A plate over each own group: its size, and its name while it is picked or pointed at. */
  _drawGroupLabels(ctx) {
    const groups = new Map();
    for (const it of this._lastDrawList) {
      const key = it.unit && this.deployKey(it.unit);
      if (!key) continue;
      const wing = this._wingOf(it.unit), g = groups.get(key + wing) || { key, wing, x: 0, n: 0, top: Infinity };
      g.x += it.footX;
      g.n++;
      g.top = Math.min(g.top, it.footY - it.drawH * .92);
      groups.set(key + wing, g);
    }
    const hoverKey = this._hoverGroup();
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const taken = [];
    const order = g => (g.key === this.deploy.selected ? 0 : g.key === hoverKey ? 1 : 2);
    for (const g of [...groups.values()].sort((a, b) => order(a) - order(b))) {
      const { name, count: total } = this.deploy.labels.get(g.key);
      let count = total;
      if (g.wing && total) {
        const all = this.deployUnits(g.key), here = all.filter((u) => this._wingOf(u) === g.wing).length;
        const share = Math.round(total * (g.wing === '+' ? here : all.length - here) / all.length);
        count = g.wing === '+' ? share : total - share;
      }
      const on = g.key === this.deploy.selected, near = g.key === hoverKey;
      if (!on && !near && !count) continue;
      const text = on || near ? (count ? `${name}  ${count}` : name) : String(count);
      ctx.font = `600 ${on || near ? 13 : 12}px "Alegreya Sans",system-ui,sans-serif`;
      const w = ctx.measureText(text).width + 14, h = 20;
      const x = clamp(g.x / g.n - w / 2, 6, this.width - w - 6);
      let y = clamp(g.top - h - 5, 6, this.height - 60);
      for (let i = 0; i < 6; i++) {
        const hit = taken.find(b => x < b.x + b.w + 3 && b.x < x + w + 3 && y < b.y + h + 3 && b.y < y + h + 3);
        if (!hit) break;
        y = hit.y - h - 3;
      }
      taken.push({ x, y, w });
      ctx.fillStyle = on ? 'rgba(191,165,112,.95)' : 'rgba(13,16,18,.86)';
      ctx.strokeStyle = on ? '#f0dfb6' : near ? '#cfb57f' : 'rgba(178,154,110,.42)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = on ? '#14130f' : '#ebe4d5';
      ctx.fillText(text, x + w / 2, y + h / 2 + .5);
    }
    ctx.restore();
  }

  _hoverGroup() {
    return this._carry?.key || (this.deploy.near ?? this._nearKey ?? null);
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
    this._shakeAmp = 0;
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
    this._shakeAmp = 0;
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
    this._props = this._lastDrawList = this._lastFallenList = this._frames = [];
    this._deaths?.clear();
    this._remains?.clear();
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

  _triggerAudioRange(roundIdx, fromT, toT) {
    const events = this._frames[roundIdx]?.audioEvents;
    if (!events?.length || toT <= fromT) return;
    const cam = this._camera;
    const landscape = this.battle3d.scale || 1;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (ev.at <= fromT) continue;
      if (ev.at > toT) break;
      const dist = Math.hypot((ev.x - cam.targetX), (ev.z - cam.targetZ), cam.distance * 0.45);
      const p = this.battle3d.ground(ev.x, ev.z);
      const inView = p.visible && p.sx >= -120 && p.sx <= this.width + 120 && p.sy >= -120 && p.sy <= this.height + 120;
      const gain = clamp((210 * landscape) / Math.max(70 * landscape, dist), 0.14, 1.15) * (inView ? 1 : 0.48);
      if (ev.kind === 'cannon_fire') {
        sound.playCannonFire(gain, ev.proj);
      } else if (ev.kind === 'musket_fire') {
        sound.playMusketShot(gain);
      } else if (ev.kind === 'arrow_loose') {
        sound.playArrowLoose(gain * 0.85);
      } else if (ev.kind === 'spell_cast') {
        sound.playSpellCast(ev.path || 'F', gain * 0.9);
        if (ev.cataclysm && inView) {
          this._shakeAmp = Math.min(1.4 * landscape, this._shakeAmp + 0.72 * gain * landscape);
        }
      } else if (ev.kind === 'explosion') {
        sound.playExplosion(gain, ev.heavy);
        if (ev.cataclysm && inView) {
          this._shakeAmp = Math.min(1.5 * landscape, this._shakeAmp + 0.85 * gain * landscape);
        }
      } else if (ev.kind === 'hit') {
        sound.playImpactHit(gain, ev.heavy);
      } else if (ev.kind === 'shield') {
        sound.playShieldBlock(gain);
      }
    }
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
      if (this._shakeAmp > 0) {
        this._shakeAmp *= Math.exp(-dt / 125);
        if (this._shakeAmp < 0.01) this._shakeAmp = 0;
        this._shakePhase += dt * 0.062;
      }
      this._stepCamera(dt);
      if (this.isPlaying) {
        const max = this.replay.frames.length - 1;
        const prevRound = this.roundIdx;
        const prevSub = this.subProgress;
        this.subProgress += dt * this.speed / clamp(30000 / Math.max(1, max), BASE_ROUND_MS, 2100);
        if (this.subProgress < 1) {
          this._triggerAudioRange(prevRound, prevSub, this.subProgress);
        } else {
          this._triggerAudioRange(prevRound, prevSub, 1);
        }
        while (this.isPlaying && this.subProgress >= 1) {
          if (this.roundIdx < max) {
            this.subProgress -= 1;
            this.roundIdx++;
            this._emitRoundChange();
            this._triggerAudioRange(this.roundIdx, -0.001, Math.min(1, this.subProgress));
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
    const fov = (legacy ? 41 : 48) * RAD;
    const widest = (legacy ? 585 : 560) * ratio;
    const field = { targetX: (minX + maxX) / 2, targetZ: mix(minY, maxY, legacy ? .5 : .55), yaw: 0, pitch: 42 * RAD, distance: widest, fov };
    const units = this.replay?.frames?.[0]?.units?.filter((u) => Number.isFinite(u.x) && Number.isFinite(u.y));
    if (!units?.length) return field;
    const zone = this.replay.deployOnly && !this.replay.defender.startCount && this.replay.attacker.zone;
    if (zone) {
      // The planner opens on the soldiers, with room around them to move into.
      const tile = this.tileSize, { frontX, midY } = zone, tan = Math.tan(fov / 2), pitch = 36 * RAD;
      const back = Math.min(...units.map(u => u.x)), front = (frontX + 7) * tile;
      const halfW = (front - back) / 2 + tile * 5;
      const halfD = Math.max(tile * 13, ...units.map(u => Math.abs(u.y - midY * tile) + tile * 5));
      const distance = Math.max(halfW / (tan * Math.max(.5, this.width / this.height || 1.6)), halfD * Math.sin(pitch) / tan) + halfD * .55;
      return { ...field, pitch, targetX: (front + back) / 2, targetZ: midY * tile, distance };
    }

    // Frame both hosts as they deploy, so a skirmish opens close and a grand battle opens wide.
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const { x, y } of units) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      z0 = Math.min(z0, y); z1 = Math.max(z1, y);
    }
    const small = clamp(1 - units.length / 160, 0, 1);
    const pitch = mix(42, 33, small) * RAD, tan = Math.tan(fov / 2);
    const pad = this._unitHeight * mix(2.5, 1.1, small);
    const halfW = (x1 - x0) / 2 + pad, halfD = (z1 - z0) / 2 + pad;
    const near = halfD * Math.cos(pitch);
    const distance = Math.max(
      halfW / (tan * Math.max(.5, this.width / this.height || 1.6)) + near,
      halfD * Math.sin(pitch) / tan + near,
    );
    if (distance >= widest) return field;
    return { ...field, pitch, targetX: (x0 + x1) / 2, targetZ: (z0 + z1) / 2, distance: Math.max(distance, this.minDist * 1.5) };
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
    const t = 1 - Math.exp(-dt / (this._drag || this._pinch ? 48 : 108));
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

  zoomBy(factor) {
    if (!this.replay || !Number.isFinite(factor) || factor <= 0) return;
    this.setCamera3D({ distance: this._goal.distance / factor });
  }

  rotateBy(deltaYawDeg = 0, deltaPitchDeg = 0) {
    if (!this.replay) return;
    this.setCamera3D({
      yaw: this._goal.yaw + deltaYawDeg * RAD,
      pitch: this._goal.pitch + deltaPitchDeg * RAD,
    });
  }

  setTouchOrbit(enabled) {
    this._touchOrbit = Boolean(enabled);
  }

  getTouchOrbit() {
    return this._touchOrbit;
  }

  clearSelection() {
    if (this.selectedUnitId == null) return;
    this.selectedUnitId = null;
    this.render();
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
    for (const gEvt of ['gesturestart', 'gesturechange']) {
      this._on(canvas, gEvt, e => e.preventDefault(), { passive: false });
    }
    this._on(canvas, 'wheel', e => {
      if (!this.replay) return;
      e.preventDefault();
      const delta = e.deltaY * (e.deltaMode === 1 ? 25 : e.deltaMode === 2 ? this.height : 1);
      const dolly = e.ctrlKey
        ? 0.0045
        : mix(.0014, .0019, clamp(this._fieldRatio(), 0, 1));
      const clamped = e.ctrlKey ? clamp(delta, -40, 40) : clamp(delta, -160, 160);
      this.setCamera3D({ distance: this._goal.distance * Math.exp(clamped * dolly) });
    }, { passive: false });

    const pinchMetrics = () => {
      const pts = [...this._pointers.values()];
      if (pts.length < 2) return null;
      const [a, b] = pts;
      return {
        dist: Math.max(12, Math.hypot(b.x - a.x, b.y - a.y)),
        ang: Math.atan2(b.y - a.y, b.x - a.x),
        midX: (a.x + b.x) * 0.5,
        midY: (a.y + b.y) * 0.5,
      };
    };

    this._on(canvas, 'pointerdown', e => {
      if (!this.replay || e.button > 2) return;
      e.preventDefault();
      const p = local(e);
      if (canvas.hasPointerCapture && e.isTrusted) {
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      }
      this._pointers.set(e.pointerId, { x: p.x, y: p.y, type: e.pointerType || 'mouse' });
      if (this._pointers.size >= 2) {
        this._drag = null;
        const m = pinchMetrics();
        this._pinch = m ? { ...m, twistUnlocked: false, twistAccum: 0 } : null;
        canvas.style.cursor = 'grabbing';
        return;
      }
      const isTouch = e.pointerType === 'touch';
      const orbit = isTouch ? this._touchOrbit : (e.button !== 0 || e.shiftKey);
      const onButton = this._buttonAt(p);
      const carrying = Boolean(this.deploy && !orbit && !onButton && this._startCarry(p, isTouch));
      if (carrying) this.deploy.onSelect(this._carry.key);
      this._drag = {
        x: p.x, y: p.y, lastX: p.x, lastY: p.y,
        id: e.pointerId, orbit, isTouch, moved: false, carrying,
      };
    });

    this._on(canvas, 'pointermove', e => {
      if (!this.replay) return;
      const p = local(e);
      if (e.pointerType !== 'touch') this._hoverScreen = p;
      if (this._pointers.has(e.pointerId)) {
        this._pointers.set(e.pointerId, { x: p.x, y: p.y, type: e.pointerType || 'mouse' });
      }
      if (this._pinch && this._pointers.size >= 2) {
        const cur = pinchMetrics();
        if (!cur) return;
        const prev = this._pinch;
        const cam = this._goal;
        const scale = clamp(cur.dist / Math.max(12, prev.dist), 0.72, 1.38);
        const nextDistance = cam.distance / scale;

        const dAng = angle(cur.ang - prev.ang);
        prev.twistAccum += dAng;
        let nextYaw = cam.yaw;
        if (!prev.twistUnlocked && Math.abs(prev.twistAccum) > 0.045) {
          prev.twistUnlocked = true;
          nextYaw = cam.yaw - prev.twistAccum;
        } else if (prev.twistUnlocked) {
          nextYaw = cam.yaw - dAng;
        }

        const dmx = cur.midX - prev.midX;
        const dmy = cur.midY - prev.midY;
        const zoomStrength = Math.abs(Math.log(scale));
        const nextPitch = zoomStrength < 0.045 ? cam.pitch + dmy * 0.0052 : cam.pitch;
        const panStep = cam.distance / Math.max(1, this.battle3d.focalLen);
        const panDelta = this._pan({ ...cam, yaw: nextYaw }, -dmx * panStep * 0.85, 0);

        prev.dist = cur.dist;
        prev.ang = cur.ang;
        prev.midX = cur.midX;
        prev.midY = cur.midY;
        this.setCamera3D({
          ...panDelta,
          distance: nextDistance,
          yaw: nextYaw,
          pitch: nextPitch,
        });
        return;
      }

      const drag = this._drag;
      if (drag) {
        if (drag.id !== e.pointerId) return;
        if (!drag.moved) {
          if (Math.hypot(p.x - drag.x, p.y - drag.y) <= (drag.isTouch ? 6 : 4)) return;
          drag.moved = true;
          canvas.style.cursor = 'grabbing';
        }
        const dx = p.x - drag.lastX, dy = p.y - drag.lastY;
        drag.lastX = p.x;
        drag.lastY = p.y;
        if (drag.carrying) {
          if (this._carry) this._moveCarry(p);
          return;
        }
        const cam = this._goal;
        const step = cam.distance / this.battle3d.focalLen;
        this.setCamera3D(drag.orbit
          ? { yaw: cam.yaw + dx * .0065, pitch: cam.pitch + dy * .005 }
          : this._pan(cam, -dx * step, dy * step / Math.sin(cam.pitch)));
      } else if (e.pointerType !== 'touch') {
        const button = this._buttonAt(p);
        const unit = button ? null : this.deploy ? this._pickGroup(p.x, p.y) : this._pickUnitAtScreen(p.x, p.y)?.unit;
        this.hoveredUnitId = unit?.id ?? null;
        this._nearKey = this.deploy ? this.deployKey(unit) : null;
        canvas.style.cursor = this._nearKey ? 'move' : button || unit ? 'pointer' : 'grab';
      }
    });

    const endDrag = e => {
      const hadPointer = this._pointers.delete(e.pointerId);
      if (canvas.hasPointerCapture?.(e.pointerId)) {
        try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
      }
      if (this._pinch) {
        if (this._pointers.size >= 2) {
          const m = pinchMetrics();
          this._pinch = m ? { ...m, twistUnlocked: this._pinch.twistUnlocked, twistAccum: 0 } : null;
          return;
        }
        this._pinch = null;
        if (this._pointers.size === 1) {
          // Seamless 2→1 finger handoff with moved=true so lifting a finger never snaps or taps.
          const [remId, rem] = this._pointers.entries().next().value;
          this._drag = {
            x: rem.x, y: rem.y, lastX: rem.x, lastY: rem.y,
            id: remId, orbit: rem.type === 'touch' ? this._touchOrbit : false,
            isTouch: rem.type === 'touch', moved: true,
          };
          return;
        }
        canvas.style.cursor = 'grab';
        return;
      }
      const drag = this._drag;
      if (!drag || drag.id !== e.pointerId) {
        if (hadPointer && this._pointers.size === 0) canvas.style.cursor = 'grab';
        return;
      }
      this._drag = null;
      canvas.style.cursor = 'grab';
      if (drag.carrying) {
        const carry = this._carry;
        this._carry = null;
        if (!carry?.moved) return;
        if (e.type === 'pointerup') this.deploy?.onDrop(carry.key, carry.units, carry.all);
        else carry.units.forEach((u, i) => ([u.x, u.y, u.tx, u.ty] = carry.at[i]));
        return;
      }
      if (drag.moved || (drag.orbit && !drag.isTouch) || e.type !== 'pointerup' || !this.replay) return;
      const pos = local(e), button = this._buttonAt(pos);
      if (button) {
        this._preset(button.name);
        return;
      }
      const u = this._pickUnitAtScreen(pos.x, pos.y, drag.isTouch)?.unit;
      this.selectedUnitId = u?.id ?? null;
      this.callbacks.onSelectUnit?.(u ? { ...u, routed: Boolean(u.routing || u.routed) } : null);
      this.render();
    };
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) this._on(canvas, event, endDrag);
    this._on(canvas, 'pointerleave', () => {
      this._hoverScreen = null;
      this.hoveredUnitId = null;
      this._nearKey = null;
    });
    this._on(canvas, 'dblclick', e => {
      if (!this._buttonAt(local(e))) this.resetCamera();
    });
    if (typeof window !== 'undefined') {
      this._on(window, 'keydown', e => {
        if (!this.replay || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey ||
            e.target?.closest?.('input:not([type="range"]),textarea,select,[contenteditable]')) return;
        const key = e.key.toLowerCase();
        if (!CAMERA_KEYS.has(key)) return;
        const onRange = Boolean(e.target?.closest?.('input[type="range"]'));
        if (onRange && (key === 'arrowleft' || key === 'arrowright' || key === 'arrowup' || key === 'arrowdown')) return;
        if (onRange) e.target.blur?.();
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
        this._pointers.clear();
        this._pinch = null;
        this._drag = null;
      });
    }
    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(canvas.parentElement);
    } else if (typeof window !== 'undefined') this._on(window, 'resize', () => this.resize());
  }

  _pickUnitAtScreen(x, y, isTouch = false) {
    const padX = isTouch ? 13 : 7;
    const padY = isTouch ? 8 : 4;
    const hit = list => {
      for (let i = list.length - 1; i >= 0; i--) {
        const item = list[i];
        if (item.fallen) {
          const halfW = Math.hypot(65 * item.ux, 32 * item.vx);
          const halfH = Math.hypot(65 * item.uy, 32 * item.vy);
          if (Math.abs(x - item.footX) <= Math.max(padX, halfW) &&
              Math.abs(y - item.footY) <= Math.max(padY, halfH)) return item;
          continue;
        }
        const bodyW = item.bodyW || item.drawW;
        if (Math.abs(x - item.footX) <= Math.max(padX, bodyW * (isTouch ? .36 : .29)) &&
            y >= item.footY - item.drawH * SPRITE_BASELINE - padY * .5 && y <= item.footY + padY) return item;
      }
      return null;
    };
    return hit(this._lastDrawList) || hit(this._lastFallenList);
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
    const fs = this._fxScale || 1;
    for (const frame of this.replay.frames) {
      const effects = (frame.effects || []).map(normEffect);
      const fatalHits = new Set();
      const routs = new Set();
      const shooterShots = new Map();
      const unitHits = new Map();
      const impacts = [];
      const audioEvents = [];

      for (const e of frame.effects || []) {
        if (e.type === 'rout') routs.add(e.unitId ?? positionKey(e.x2 ?? e.x1, e.y2 ?? e.y1));
        if (e.type !== 'death') continue;
        fatalHits.add(e.unitId ?? `${e.x2 ?? e.x1},${e.y2 ?? e.y1}`);
        if (e.unitId == null) continue;
        const at = (e.impact != null && effects[e.impact]) ? effectImpactTime(effects, e.impact) : .26;
        this._deaths.set(e.unitId, { kind: e.kind, at, round: this._frames.length });
      }

      const scars = [];
      for (let idx = 0; idx < effects.length; idx++) {
        const e = effects[idx];
        const delay = e.type === 'summon' ? 0 : effectDelay(idx);
        const isMissile = e.type === 'arrow' || e.type === 'bolt' || e.type === 'stone';
        const heavyProj = isHeavyProjectile(e);

        if (isMissile || e.type === 'spell') {
          const at = effectImpactTime(effects, idx);
          e.launchT = delay;
          e.at = at;
          if (e.shooterId != null && !shooterShots.has(e.shooterId)) {
            shooterShots.set(e.shooterId, { launchT: delay, heavy: heavyProj, proj: e.proj, color: e.color, type: e.type });
          }
          const dx = e.x2 - e.x1, dz = e.y2 - e.y1;
          const len = Math.hypot(dx, dz) || 1;
          impacts.push({
            x: e.x2, z: e.y2,
            radius: Math.max(5, (e.aoe || 0) * 6.5 * fs),
            at, dx: dx / len, dz: dz / len, heavy: heavyProj,
          });

          const isCataclysm = e.type === 'spell' && !e.proj &&
            /Earthquake|Meteor Storm|Tempest of Wrath|Blood Rain|Heat from Hell/i.test(e.text || '');
          if (e.proj === 'cannonball' || e.proj === 'mortar' || e.proj === 'boulder' || e.proj === 'aether_cannon') {
            audioEvents.push({ at: delay, kind: 'cannon_fire', proj: e.proj, x: e.x1, z: e.y1, heavy: true });
          } else if (e.proj === 'bullet') {
            audioEvents.push({ at: delay, kind: 'musket_fire', x: e.x1, z: e.y1 });
          } else if (isMissile) {
            audioEvents.push({ at: delay, kind: 'arrow_loose', x: e.x1, z: e.y1 });
          } else if (e.type === 'spell') {
            audioEvents.push({ at: delay, kind: 'spell_cast', path: e.path, x: e.x1, z: e.y1, cataclysm: isCataclysm && !heavyProj });
          }

          if (heavyProj) {
            audioEvents.push({
              at, kind: 'explosion', x: e.x2, z: e.y2,
              heavy: Boolean(e.proj || (e.aoe || 0) >= 2),
              cataclysm: isCataclysm,
            });
            const isAether = e.proj === 'aether_cannon';
            const craterColor = isAether ? '#1a2634'
              : e.type === 'spell'
                ? (({ W: '#8dd8f8', N: '#344927', D: '#191427', B: '#460f1a' })[e.path] || '#1a110b')
                : '#19120c';
            scars.push({
              x: e.x2, z: e.y2, color: craterColor,
              rimColor: isAether ? '#5a809c' : '#5f4c38',
              radius: clamp(3.3 + Math.max(1, e.aoe || 1) * 1.65, 4.2, 9.6) * fs,
              at, crater: true,
            });
          } else if (e.type === 'spell') {
            const color = ({ W: '#8dd8f8', N: '#344927', D: '#191427', B: '#460f1a' })[e.path] || '#160e0a';
            scars.push({ x: e.x2, z: e.y2, color, radius: clamp(2.6 + e.aoe, 3, 9) * fs, at });
          }
        } else if (e.type === 'summon') {
          e.at = .22;
          scars.push({ x: e.x2, z: e.y2, color: e.color, radius: 4 * fs, sigil: true, at: .22 });
        } else if (e.type === 'hit' || e.type === 'shield' || e.type === 'repel') {
          const shot = e.impact != null ? effects[e.impact] : null;
          const at = shot ? effectImpactTime(effects, e.impact) : clamp(delay + (1 - delay) * .34, .12, .85);
          e.at = at;
          if (e.type === 'repel') continue;
          if (shot?.type === 'slash') shot.contact = true;
          if (e.type === 'hit' && fatalHits.has(e.unitId ?? `${e.x2},${e.y2}`)) {
            // A fatal blow already has a material-specific burst.
            e.lethal = true;
          }
          const srcX = shot ? shot.x1 : e.x1;
          const srcZ = shot ? shot.y1 : e.y1;
          const ddx = e.x2 - srcX, ddz = e.y2 - srcZ;
          const dlen = Math.hypot(ddx, ddz);
          const dx = dlen > 0.05 ? ddx / dlen : 0;
          const dz = dlen > 0.05 ? ddz / dlen : 0;
          if (e.unitId != null && (e.type === 'shield' || (e.dmg || 0) > 0)) {
            let list = unitHits.get(e.unitId);
            if (!list) { list = []; unitHits.set(e.unitId, list); }
            list.push({ at, dmg: Math.max(0, e.dmg || 0), heavy: e.heavy, dx, dz, shield: e.type === 'shield' });
          }
          if (e.type === 'shield') {
            audioEvents.push({ at, kind: 'shield', x: e.x2, z: e.y2 });
          } else if (e.dmg > 0) {
            audioEvents.push({ at, kind: 'hit', x: e.x2, z: e.y2, heavy: e.heavy });
          }
        } else {
          e.at = clamp(delay + (1 - delay) * .28, .08, .75);
        }
      }

      for (const list of unitHits.values()) list.sort((a, b) => a.at - b.at);
      audioEvents.sort((a, b) => a.at - b.at);
      this._frames.push({ effects, scars, shooterShots, unitHits, impacts, audioEvents, routs });
    }
  }

  _inView(p, width, height) {
    return p.visible && p.sx > -width * .55 && p.sx < this.width + width * .55 &&
      p.sy > -height * .1 && p.sy < this.height + height;
  }

  getLiveUnitState(unitId) {
    return this._liveUnitsById?.get(unitId) || null;
  }

  _notifySelectedLive(unit, displayHp, fallen) {
    const rounded = fallen ? 0 : Math.max(0, Math.round(displayHp ?? unit.hp ?? 0));
    const key = `${unit.id}:${rounded}:${fallen ? 1 : 0}`;
    if (key === this._lastSelectedLiveKey) return;
    this._lastSelectedLiveKey = key;
    this.callbacks.onSelectedUnitLive?.({
      id: unit.id,
      hp: rounded,
      maxHp: Math.round(unit.maxHp ?? 10),
      fallen,
    });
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
    this._sourcesById = new Map();
    this._liveUnitsById.clear();
    const frameMeta = this._frames[this.roundIdx];
    const WALK_CYCLE = ['walk_0', 'walk_1', 'walk_2', 'walk_1'];
    const pendingUnits = [];
    const activeSteer = [];
    for (const u of frames[this.roundIdx].units || []) {
      const pu = prev.get(u.id), escaping = hasFled(u);
      if (escaping && (!pu || hasFled(pu) || t >= 1)) continue;
      const def = getUnitDef(u.unitId);
      const size = Math.max(u.isPretender ? 4 : 1, u.size ?? def?.size ?? (u.isPretender ? 5 : u.role === 'cavalry' ? 3 : 2));
      const height = this._unitHeight * (UNIT_HEIGHTS[size] || 2.24) *
        (u.isCommander && !u.isPretender ? 1.1 : 1);
      const phase = u.animSeed || 0;
      const isFlying = Boolean(u.flying || u.role === 'flyer' || def?.traits?.includes('flying'));
      const dead = isDead(u);
      const death = dead && this._deaths.get(u.id);
      const died = dead && (pu ? !isDead(pu) : death?.round === this.roundIdx);
      const deathT = death?.at ?? .26;
      if (dead && (!died || t >= deathT)) {
        this._liveUnitsById.set(u.id, { hp: 0, maxHp: u.maxHp || 1, fallen: true });
        if (this.selectedUnitId === u.id) this._notifySelectedLive(u, 0, true);
        const x = u.x, z = u.y, y = this.getTerrainHeight(x, z);
        const deathLift = died && isFlying && !u.unconscious ? 3.6 + .65 * Math.sin(phase) : 0;
        if (died) {
          const deadSrc = { unit: u, x, y: y + deathLift, z, height, facing: u.facing, role: u.role, archetype: u.spriteArchetype };
          this._sources.set(positionKey(x, z), deadSrc);
          this._sourcesById.set(u.id, deadSrc);
        }
        const p = this.project(x, y, z), drawH = height * p.scale;
        if (!p.visible || p.sx < -drawH || p.sx > this.width + drawH ||
            p.sy < -drawH || p.sy > this.height + drawH * 2 + deathLift * p.scale) continue;
        let remains = this._remains.get(u.id);
        if (!remains) {
          const faction = this.replay[u.side];
          const primary = faction?.color || (u.side === 'attacker' ? '#4c6b8a' : '#8c2d2d');
          remains = createRemains(u, def, primary, faction?.secondaryColor || '#d4aa58',
            u.deathKind ?? death?.kind, hashString(String(u.id)));
          this._remains.set(u.id, remains);
        }
        const haze = clamp((p.depth - distance * .83) / (210 * landscape), 0, 1);
        scene.push({
          unit: u, x, y, z, height, drawH, deathLift, fallen: true, remains,
          progress: died ? Math.min(1, (t - deathT) / Math.min(.56, 1 - deathT)) : 1,
          footX: p.sx, footY: p.sy, depth: p.depth,
          visibility: (1 - haze * .34) * clamp((p.depth - 2) / 7, 0, 1),
        });
        continue;
      }
      const nu = nxt?.get(u.id);
      const movedDist = pu ? Math.hypot(u.x - pu.x, u.y - pu.y) : 0;
      const movedThisRound = Boolean(pu && movedDist > .12);
      const prevWalking = Boolean(pu && (pu.action === 'walk' || pu.routing));
      const nextWalking = Boolean(nu && (nu.action === 'walk' || nu.routing || hasFled(nu)));
      const loco = isFlying ? 'fly' : getLocomotionMode(u.spriteArchetype);
      const canWalk = loco === 'biped' || loco === 'robed' || loco === 'quadruped';
      const unitStepOffset = (Math.abs(phase) * 0.6180339) % 1;
      const strideLen = height * (loco === 'quadruped' ? .78 : size >= 4 ? .66 : .56);
      const stepCount = Math.max(2, Math.round(movedDist / Math.max(1.5, strideLen)));

      let interp = move;
      if (movedThisRound) {
        if (prevWalking && nextWalking) interp = t;
        else if (!prevWalking && nextWalking) interp = 0.5 * t * t + 0.5 * t;
        else if (prevWalking && !nextWalking) interp = t * (2 - t);
      }
      // Subtle monotonic forward step-surge for walkers (exact 0→0, 1→1 boundary continuity).
      let posInterp = died ? t / deathT : interp;
      if (movedThisRound && canWalk && !died) {
        const surgeAmp = loco === 'quadruped' ? 0.28 : size >= 4 ? 0.24 : 0.20;
        const twoPi = Math.PI * 2;
        posInterp = clamp(
          interp - (surgeAmp / (stepCount * twoPi)) *
            (Math.sin((interp * stepCount + unitStepOffset) * twoPi) - Math.sin(unitStepOffset * twoPi)),
          0, 1,
        );
      }
      let x = pu ? mix(pu.x, u.x, posInterp) : u.x;
      let z = pu ? mix(pu.y, u.y, posInterp) : u.y;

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

      const strideSpeed = loco === 'quadruped' ? 4.4 : isFlying ? 3.8 : loco === 'wheel' ? 2.2 : 3.4;
      const stagger = unitStepOffset * 0.14;
      let pose = 'idle', lift = 0, visibility = 1, breathe = 1;
      let stepRoll = 0, stepLiftNorm = 0, stepDust = 0;
      const applyWalkStep = (stepProgress, urgent = false) => {
        const stepFrac = stepProgress - Math.floor(stepProgress);
        if (canWalk) {
          pose = WALK_CYCLE[Math.floor((stepProgress + 0.25) * 2) & 3];
          const stepArc = Math.pow(Math.sin(stepFrac * Math.PI), 0.85);
          const arcScale = loco === 'quadruped' ? 0.092 : loco === 'robed' ? 0.056 : size >= 4 ? 0.062 : 0.074;
          lift = height * arcScale * stepArc * (urgent ? 1.15 : 1);
          const rollAmp = loco === 'quadruped' ? 0.045 : loco === 'robed' ? 0.030 : size >= 4 ? 0.048 : 0.040;
          stepRoll = Math.sin(stepProgress * Math.PI) * rollAmp * facing;
          stepLiftNorm = stepArc;
          if (movedThisRound || urgent) {
            stepDust = stepFrac < 0.36 ? (1 - stepFrac / 0.36) : 0;
          }
        } else if (loco === 'glide') {
          pose = WALK_CYCLE[Math.floor(stepProgress * 1.4) & 3];
          lift = height * (0.042 + 0.024 * Math.sin(this._animTime * 3.1 + phase));
        } else if (loco === 'wheel') {
          pose = (Math.floor(stepProgress * 2) & 1) ? 'walk_1' : 'walk_0';
          lift = height * 0.011 * Math.abs(Math.sin(stepProgress * Math.PI * 2));
        } else {
          pose = WALK_CYCLE[Math.floor(stepProgress * 2) & 3];
        }
      };

      // Impact-synced HP bar, trailing damage ghost bar, hit flash, and directional knockback.
      const preHp = pu ? pu.hp : u.hp;
      const postHp = u.hp;
      let displayHp = postHp;
      let trailHp = postHp;
      let hitFlash = 0;
      let activeHit = null;
      const rawUnitHits = frameMeta?.unitHits?.get(u.id);
      if (pu && postHp < preHp) {
        let dmgHits = rawUnitHits ? rawUnitHits.filter(h => h.dmg > 0) : null;
        if (!dmgHits?.length) {
          // Fallback for compacted hits or legacy replays: bind HP drop to nearest landing shot.
          let bestAt = died ? deathT : .42;
          let bestDx = -hx, bestDz = -hz, bestHeavy = (preHp - postHp) >= 14;
          let bestDist = Infinity;
          for (const imp of frameMeta?.impacts || []) {
            const d = Math.hypot(u.x - imp.x, u.y - imp.z);
            if (d <= imp.radius && d < bestDist) {
              bestDist = d;
              bestAt = imp.at;
              bestDx = imp.dx;
              bestDz = imp.dz;
              bestHeavy = imp.heavy || bestHeavy;
            }
          }
          dmgHits = [{ at: bestAt, dmg: preHp - postHp, heavy: bestHeavy, dx: bestDx, dz: bestDz }];
        }
        const totalLoss = preHp - postHp;
        let sumDmg = 0;
        for (const h of dmgHits) sumDmg += h.dmg;
        const scale = sumDmg > 0 ? totalLoss / sumDmg : 1;
        let landedLoss = 0;
        let trailLoss = 0;
        for (const h of dmgHits) {
          const loss = h.dmg * scale;
          if (t >= h.at) {
            landedLoss += loss;
            const age = t - h.at;
            const rem = clamp(1 - age / .26, 0, 1);
            trailLoss += loss * (1 - rem * rem);
            if (age < .24) {
              const f = clamp(1 - age / .18, 0, 1);
              if (f >= hitFlash) {
                hitFlash = f;
                activeHit = h;
              }
            }
          }
        }
        displayHp = Math.max(postHp, preHp - landedLoss);
        trailHp = Math.max(displayHp, preHp - trailLoss);
      } else if (pu && postHp > preHp) {
        displayHp = mix(preHp, postHp, clamp((t - .22) / .35, 0, 1));
        trailHp = displayHp;
      }
      if (!activeHit && rawUnitHits?.length) {
        for (const h of rawUnitHits) {
          if (h.shield && t >= h.at && t - h.at < .18) {
            activeHit = h;
            break;
          }
        }
      }

      const shotMeta = frameMeta?.shooterShots?.get(u.id);
      const shootLaunchT = shotMeta ? shotMeta.launchT : stagger * .6;

      if (escaping) {
        const exit = clamp((t - .45) / .55, 0, 1);
        const escapeProgress = (exit * 3.6 + unitStepOffset * 2) + this._animTime * (strideSpeed * 0.55);
        applyWalkStep(escapeProgress, true);
        x += hx * exit * 14;
        z += hz * exit * 14;
        visibility = 1 - exit * exit;
      } else if (died) {
        pose = 'idle';
      } else if (u.unconscious) {
        pose = 'idle';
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
      } else if (u.action === 'cast' && t >= shootLaunchT * .6 && t < shootLaunchT * .6 + .80) {
        const ct = clamp((t - shootLaunchT * .6) / .80, 0, 1);
        if (ct < .22) {
          pose = 'cast_0';
          lift = .20 * (ct / .22);
        } else {
          pose = 'cast';
          lift = .30 * Math.sin(((ct - .22) / .78) * Math.PI);
        }
      } else if ((u.action === 'ranged' || u.action === 'shoot') && t >= Math.max(0, shootLaunchT - .14) && t < shootLaunchT) {
        pose = 'shoot_0';
      } else if ((u.action === 'ranged' || u.action === 'shoot') && t >= shootLaunchT && t < shootLaunchT + .60) {
        const k = clamp((t - shootLaunchT) / .60, 0, 1);
        pose = 'shoot';
        const isCannon = u.spriteArchetype === 'cannon' || shotMeta?.proj === 'cannonball' || shotMeta?.proj === 'mortar';
        const isTreb = u.spriteArchetype === 'trebuchet' || shotMeta?.proj === 'boulder';
        if (isCannon) {
          // Sharp artillery kickback & carriage rock synced to exact barrel discharge.
          const kick = k < .15 ? (k / .15) : Math.pow(1 - (k - .15) / .85, 1.55);
          const recoil = height * .25 * kick;
          x -= hx * recoil;
          z -= hz * recoil;
          stepRoll = -0.095 * kick * facing;
          lift += height * .028 * Math.sin(clamp(k * 2.6, 0, 1) * Math.PI);
        } else if (isTreb) {
          const snap = Math.sin(clamp(k * 2.1, 0, 1) * Math.PI);
          x += hx * height * .11 * snap;
          z += hz * height * .11 * snap;
          stepRoll = 0.075 * snap * facing;
          lift += height * .04 * snap;
        } else {
          const kick = k < .18 ? (k / .18) : (1 - (k - .18) / .82);
          const amp = (shotMeta?.proj === 'bullet' || shotMeta?.proj === 'aether_cannon') ? .12 : .065;
          x -= hx * height * amp * kick;
          z -= hz * height * amp * kick;
        }
      } else if ((nextWalking || t < .92) && (u.action === 'walk' || movedThisRound)) {
        const stepProgress = movedThisRound
          ? (interp * stepCount + unitStepOffset * 2 + (this.roundIdx % 2))
          : (phase * 3.1 + this._animTime * strideSpeed * 0.55);
        applyWalkStep(stepProgress, u.routing || u.routed);
      } else {
        breathe = 1 + .013 * Math.sin(this._animTime * 2.2 + phase);
        if (loco === 'glide') lift = height * (0.035 + 0.02 * Math.sin(this._animTime * 2.6 + phase));
      }

      // Apply impact-synced flinch & directional knockback right when a projectile or strike lands.
      if (activeHit && !escaping && !died) {
        const dur = activeHit.shield ? .16 : .22;
        const ht = clamp((t - activeHit.at) / dur, 0, 1);
        const pulse = Math.sin(Math.PI * ht);
        const kdx = (activeHit.dx || activeHit.dz) ? activeHit.dx : -hx;
        const kdz = (activeHit.dx || activeHit.dz) ? activeHit.dz : -hz;
        const kbAmp = activeHit.shield ? .05 : activeHit.heavy ? .17 : .095;
        const kb = pulse * Math.min(activeHit.heavy ? 1.85 : 1.05, height * kbAmp);
        x += kdx * kb;
        z += kdz * kb;
        if (!activeHit.shield) {
          stepRoll += (activeHit.heavy ? .09 : .05) * pulse * -facing;
          if (pose === 'idle' || pose.startsWith('walk')) pose = 'hit';
        }
      }
      if (!pu && u.isSummon && this.roundIdx > 0) {
        visibility = easeOut(t * 1.6);
        lift += (1 - visibility) * 5;
      }
      if (!u.unconscious && isFlying) {
        lift += (pose.startsWith('attack') ? 1.1 : 3.6) + .65 * Math.sin((died ? 0 : this._animTime * 2.7) + phase);
      }
      this._liveUnitsById.set(u.id, { hp: displayHp, maxHp: u.maxHp || 1, fallen: false });
      if (this.selectedUnitId === u.id) this._notifySelectedLive(u, displayHp, false);
      const entry = {
        unit: u, x, z, hx, hz, height, lift, facing, pose, size, escaping,
        breathe, stepRoll, stepLiftNorm, stepDust, visibility,
        displayHp, trailHp, hitFlash, heavyHit: activeHit?.heavy,
        moved: movedThisRound && !died && !escaping,
        airborne: Boolean(isFlying && !u.unconscious),
        radius: unitBodyRadius(size),
      };
      pendingUnits.push(entry);
      if (!escaping) activeSteer.push(entry);
    }

    // Smoothly bow crossing marchers around blockers while keeping stationary fighters planted.
    if (this.tileSize && activeSteer.length > 1) {
      relaxScenePositions(activeSteer, this.tileSize, t);
    }

    for (const entry of pendingUnits) {
      const { unit: u, x, z, hx, hz, height, lift, facing, pose, size } = entry;
      const y = this.getTerrainHeight(x, z) + lift;
      const source = { unit: u, x, y, z, height, facing, role: u.role, archetype: u.spriteArchetype };
      const key = positionKey(u.x, u.y);
      this._sources.set(key, source);
      this._sourcesById.set(u.id, source);
      const p = this.project(x, y, z);
      const drawH = height * p.scale;
      if (!this._inView(p, drawH * 1.4, drawH)) continue;
      const faction = this.replay[u.side];
      const primary = faction?.color || (u.side === 'attacker' ? '#4c6b8a' : '#8c2d2d');
      const secondary = faction?.secondaryColor || '#d4aa58';
      const sprite = getUnitSprite(u.spriteArchetype, primary, secondary, pose, size, facing < 0);
      const drawW = drawH * sprite.width / sprite.height;
      const bodyW = sprite.baseWidth ? drawH * sprite.baseWidth / sprite.height : drawW;
      const haze = clamp((p.depth - distance * .83) / (210 * landscape), 0, 1);
      scene.push({
        unit: u, x, y, z, hx, hz, height, lift, facing, pose, sprite, primary, secondary, size, fallen: false,
        drawW, bodyW, drawH, breathe: entry.breathe,
        stepRoll: entry.stepRoll, stepLiftNorm: entry.stepLiftNorm, stepDust: entry.stepDust,
        condition: conditionOf(u, frameMeta.routs.size && (frameMeta.routs.has(u.id) || frameMeta.routs.has(key))),
        heavyHit: entry.heavyHit,
        displayHp: entry.displayHp, trailHp: entry.trailHp, hitFlash: entry.hitFlash,
        scale: p.scale, footX: p.sx, footY: p.sy, depth: p.depth,
        visibility: entry.visibility * (1 - haze * .34) * clamp((p.depth - 2) / 7, 0, 1),
      });
    }
    scene.sort((a, b) => b.depth - a.depth);
    this._lastDrawList = scene.filter(item => item.unit && !item.fallen);
    this._lastFallenList = scene.filter(item => item.unit && item.fallen);
    return scene;
  }

  _drawScars(ctx) {
    const ryScale = Math.max(0.18, -this.battle3d.forward[1]);
    for (let i = 0; i <= this.roundIdx; i++) {
      const f = this._frames?.[i];
      if (!f?.scars?.length) continue;
      for (const scar of f.scars) {
        const { x, z, color, rimColor, radius, sigil, crater } = scar;
        const fade = i === this.roundIdx
          ? clamp((this.subProgress - (scar.at ?? .45)) / .12, 0, 1)
          : 1;
        if (fade <= 0.01) continue;
        const p = this.battle3d.ground(x, z);
        const r = p.scale * radius;
        if (!this._inView(p, r * 2.2, r * 2.2)) continue;
        if (!sigil && !crater && r < 12) {
          this._ellipse(ctx, p.sx, p.sy, r);
          ctx.globalAlpha = fade * .24;
          ctx.fillStyle = color;
          ctx.fill();
          ctx.globalAlpha = 1;
          continue;
        }
        if (sigil) {
          this.battle3d.groundPath(ctx, x, z, radius, 24);
          ctx.strokeStyle = rgba(color, fade * .22);
          ctx.lineWidth = 1.1;
          ctx.stroke();
        } else if (crater) {
          // Layered blasted-earth crater: disturbed soil ejecta rim -> charred scorch -> sunken pit.
          ctx.save();
          ctx.translate(p.sx, p.sy);
          ctx.scale(1, ryScale);
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.18);
          g.addColorStop(0, rgba('#0b0806', fade * .72));
          g.addColorStop(0.36, rgba(color, fade * .58));
          g.addColorStop(0.62, rgba(rimColor || '#5f4c38', fade * .42));
          g.addColorStop(0.84, rgba(rimColor || '#5f4c38', fade * .16));
          g.addColorStop(1, rgba(color, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, r * 1.18, 0, Math.PI * 2);
          ctx.fill();
          if (r >= 9) {
            ctx.strokeStyle = rgba('#7b664d', fade * .32);
            ctx.lineWidth = Math.max(1, r * 0.08);
            ctx.beginPath();
            ctx.arc(0, 0, r * 0.62, 0.25, Math.PI * 0.95);
            ctx.stroke();
            ctx.strokeStyle = rgba('#090705', fade * .42);
            ctx.beginPath();
            ctx.arc(0, 0, r * 0.56, Math.PI * 1.1, Math.PI * 1.9);
            ctx.stroke();
          }
          ctx.restore();
        } else {
          // Foreshortened radial gradient so spell craters feather cleanly to 0 with no hard oval edge.
          ctx.save();
          ctx.translate(p.sx, p.sy);
          ctx.scale(1, ryScale);
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
          g.addColorStop(0, rgba(color, fade * .44));
          g.addColorStop(0.55, rgba(color, fade * .20));
          g.addColorStop(1, rgba(color, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }
  }

  _ellipse(ctx, x, y, radius) {
    ctx.beginPath();
    ctx.ellipse(x, y, radius, radius * -this.battle3d.forward[1], 0, 0, Math.PI * 2);
  }

  _drawCastShadow(ctx, sprite, wx, wz, worldH, lift, drawH, alpha) {
    const world = this.battle3d;
    const sx0 = wx + SHADOW_SUN_DX * lift;
    const sz0 = wz + SHADOW_SUN_DZ * lift;
    const p0 = world.ground(sx0, sz0);
    const p1 = world.ground(sx0 + SHADOW_SUN_DX * worldH, sz0 + SHADOW_SUN_DZ * worldH);
    if (!p0.visible || !p1.visible || p0.depth < 1.5 || p1.depth < 1.5) return false;
    const lenPx = Math.hypot(p1.sx - p0.sx, p1.sy - p0.sy);
    if (lenPx < 1 || lenPx > Math.max(drawH * 3.8, 360)) return false;

    // Far LOD: crisp directional ground shadow capsule aligned with the world sun.
    if (drawH < 17) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = 'rgba(10, 13, 20, 0.56)';
      ctx.lineWidth = Math.max(1.2, drawH * 0.24);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p0.sx, p0.sy);
      ctx.lineTo(p1.sx, p1.sy);
      ctx.stroke();
      ctx.restore();
      return true;
    }

    const perpSign = (SHADOW_PERP_X * world.right[0] + SHADOW_PERP_Z * world.right[2]) >= 0 ? 1 : -1;
    const worldHalfW = 0.5 * worldH * (sprite.width / sprite.height);
    const pR = world.ground(
      sx0 + SHADOW_PERP_X * perpSign * worldHalfW,
      sz0 + SHADOW_PERP_Z * perpSign * worldHalfW,
    );
    if (!pR.visible || pR.depth < 1.5) return false;

    const shadow = getShadowSprite(sprite);
    const sw = shadow.width;
    const sh = shadow.height;
    const hPx = sh * SPRITE_BASELINE;
    const ux = (pR.sx - p0.sx) / (sw * 0.5);
    const uy = (pR.sy - p0.sy) / (sw * 0.5);
    const vx = -(p1.sx - p0.sx) / hPx;
    const vy = -(p1.sy - p0.sy) / hPx;
    if (!Number.isFinite(ux + uy + vx + vy)) return false;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.transform(ux, uy, vx, vy, p0.sx, p0.sy);
    ctx.drawImage(shadow, -sw * 0.5, -hPx, sw, sh);
    ctx.restore();
    return true;
  }

  _drawContact(ctx, item) {
    const { unit: u, prop, x, z, height, visibility } = item;
    const world = this.battle3d;
    if (prop) {
      if (prop.kind === 'grass' || item.drawH < 5) return;
      const castAlpha = visibility * .24;
      this._drawCastShadow(ctx, prop.sprite, prop.x, prop.z, prop.height * 0.92, 0, item.drawH, castAlpha);
      // Soft ambient occlusion right around trunk/foundation base
      if (item.drawH >= 16) {
        const r = item.drawH * .24;
        const g = ctx.createRadialGradient(item.footX, item.footY, 0, item.footX, item.footY, r);
        g.addColorStop(0, 'rgba(9,10,14,.34)');
        g.addColorStop(1, 'rgba(9,10,14,0)');
        ctx.fillStyle = g;
        ctx.globalAlpha = visibility;
        this._ellipse(ctx, item.footX, item.footY, r);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      return;
    }
    const leader = u.isCommander || u.isPretender;
    const radius = height * (leader ? .31 : .258);
    const lift = item.lift || 0;
    const group = this.deploy && this.deployKey(u);
    const selected = group ? group === this.deploy.selected : u.id === this.selectedUnitId;
    const hover = group ? group === this._hoverGroup() : u.id === this.hoveredUnitId;
    ctx.globalAlpha = visibility;

    const fleeing = item.condition === 'Fleeing';
    if (item.stepDust > 0.02 && item.drawH >= 14 && !u.ethereal) {
      const offset = height * (fleeing ? .24 + (1 - item.stepDust) * .16 : .16);
      const dustX = x - (item.hx || 0) * offset;
      const dustZ = z - (item.hz || 0) * offset;
      const dp = world.ground(dustX, dustZ);
      const dr = Math.max(2.4, radius * item.scale * (.55 + (1 - item.stepDust) * .52));
      const soil = fleeing ? '#d3bc91' : world.biome?.soil || '#8b7d66';
      const dg = ctx.createRadialGradient(dp.sx, dp.sy, 0, dp.sx, dp.sy, dr);
      dg.addColorStop(0, rgba(soil, (fleeing ? .5 : .24) * item.stepDust));
      dg.addColorStop(1, rgba(soil, 0));
      ctx.fillStyle = dg;
      this._ellipse(ctx, dp.sx, dp.sy, dr);
      ctx.fill();
    }

    const shadowH = height * (item.breathe || 1);
    const altFade = clamp(1 - lift / (height * 3.2), .58, 1);
    const baseAlpha = u.ethereal ? .16 : .29;
    this._drawCastShadow(ctx, item.sprite, x, z, shadowH, lift, item.drawH, visibility * baseAlpha * altFade);

    // 2) Subtle soft boot contact AO (never a hard flat circle!)
    const bootFade = clamp(1 - lift / (height * 0.45), 0, 1);
    if (bootFade > 0.05 && item.drawH >= 14) {
      const gp = world.ground(x, z);
      if (gp.visible) {
        const br = radius * item.scale * 0.72 * (1 - 0.12 * (item.stepLiftNorm || 0));
        const bg = ctx.createRadialGradient(gp.sx, gp.sy, 0, gp.sx, gp.sy, br);
        bg.addColorStop(0, u.ethereal ? 'rgba(17,27,38,.13)' : 'rgba(6,7,11,.25)');
        bg.addColorStop(1, 'rgba(6,7,11,0)');
        ctx.fillStyle = bg;
        ctx.globalAlpha = visibility * bootFade;
        this._ellipse(ctx, gp.sx, gp.sy, br);
        ctx.fill();
        ctx.globalAlpha = visibility;
      }
    }

    // 3) Crisp faction base ring + selection/leader halo
    if (item.drawH < 24 && !selected && !hover) {
      const p = world.ground(x, z);
      this._ellipse(ctx, p.sx, p.sy, radius * item.scale * 0.92);
      ctx.strokeStyle = fleeing ? '#b1a690' : leader ? '#dcbc7a' : this._ringColors[u.side] || item.primary;
      ctx.lineWidth = leader ? 1.3 : .88;
      ctx.stroke();
      ctx.globalAlpha = 1;
      return;
    }
    world.groundPath(ctx, x, z, radius);
    ctx.strokeStyle = 'rgba(9,8,10,.62)';
    ctx.lineWidth = leader ? 2.5 : 1.75;
    ctx.stroke();
    ctx.strokeStyle = fleeing ? '#afa48cd9' : u.unconscious ? '#777779' : this._ringColors[u.side] || item.primary;
    ctx.lineWidth = leader ? 1.55 : .91;
    ctx.stroke();
    if (selected || hover || (!fleeing && !u.unconscious && (leader || u.blessed))) {
      // A whole group is lit at once, so each soldier in it gets a finer ring than one picked on his own.
      world.groundPath(ctx, x, z, radius + (group ? .1 : selected || hover ? 1.16 : .48), 28);
      ctx.strokeStyle = selected ? '#ffe082' : hover ? '#fff2ce' : 'rgba(250,204,115,.76)';
      ctx.lineWidth = group ? 1.4 : selected ? 2.4 : hover ? 1.55 : .9;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  _drawBillboard(ctx, item) {
    const { unit: u, footX: x, footY: y, drawW: w, drawH: baseH, sprite, primary, secondary } = item;
    const h = baseH * (item.breathe || 1);
    const top = y - h * SPRITE_BASELINE;
    ctx.globalAlpha = item.visibility;
    if (u?.ethereal) ctx.globalAlpha *= .76 + Math.sin(this._animTime * 4 + (u.animSeed || 0)) * .08;
    if (item.stepRoll) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(item.stepRoll);
      ctx.drawImage(sprite, -w / 2, -h * SPRITE_BASELINE, w, h);
      ctx.restore();
    } else {
      ctx.drawImage(sprite, x - w / 2, top, w, h);
    }
    const flash = item.hitFlash || 0;
    if (flash > 0.04) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      glow(ctx, x, top + h * .5, h * (item.heavyHit ? .36 : .22),
        item.heavyHit ? '#b82024' : '#e5ad73', flash * (item.heavyHit ? .52 : .26) * item.visibility);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    if (!u || item.fallen) return;
    const leader = u.isCommander || u.isPretender;
    const focused = u.id === this.hoveredUnitId || u.id === this.selectedUnitId;
    const routing = item.condition === 'Fleeing';
    if (routing && (h >= 5 || focused || leader)) drawPennant(ctx, item, top);
    if (hasFled(u)) return;
    const incapacitated = u.unconscious || item.condition === 'Stunned' || item.condition === 'Webbed';
    if (incapacitated && (focused || h >= 28)) {
      drawIncapacity(ctx, x, top - (focused || leader ? 15 : 5), item.condition, clamp(h / 60, .75, 1.15));
    }
    if (!focused && h < (leader ? 14 : 36)) return;
    const maxHp = Math.max(1, u.maxHp || 1);
    const liveHp = item.displayHp ?? u.hp ?? maxHp;
    const trailHp = item.trailHp ?? liveHp;
    const health = clamp(liveHp / maxHp, 0, 1);
    const trailHealth = clamp(trailHp / maxHp, health, 1);
    if (!focused && !leader && (routing || incapacitated || trailHealth - health < .01)) return;
    const bodyW = item.bodyW || w;
    const barW = Math.round(clamp(bodyW * (u.isPretender ? .56 : .46), leader ? 15 : 9, 48));
    const barH = leader ? 3 : 2, bx = Math.round(x - barW / 2), by = Math.round(top - 4 - flash * 1.8);
    if (leader && !routing) {
      const s = clamp(h / 64, .58, 1.24), pole = x - item.facing * Math.max(bodyW * .28, barW * .5 + 3);
      const tip = top - s * (u.isPretender ? 18 : 12);
      ctx.strokeStyle = '#c8b482';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(pole, top + 12 * s);
      ctx.lineTo(pole, tip);
      ctx.stroke();
      ctx.fillStyle = primary;
      ctx.strokeStyle = secondary;
      ctx.lineWidth = .9;
      ctx.beginPath();
      ctx.moveTo(pole, tip);
      ctx.lineTo(pole - item.facing * 12 * s, tip + s * (4 + 2 * Math.sin(this._animTime * 4.5 + x * .05)));
      ctx.lineTo(pole, tip + 8 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(8,7,10,.88)';
    ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
    if (trailHealth > health + 0.004) {
      ctx.fillStyle = flash > .2 ? '#fff4d4' : '#f2c16b';
      ctx.fillRect(bx, by, Math.max(1, Math.round(barW * trailHealth)), barH);
    }
    if (health > 0) {
      ctx.fillStyle = health > .55 ? (u.side === 'attacker' ? '#89ae78' : '#c97159') : health > .28 ? '#d8a752' : '#c94d3e';
      ctx.fillRect(bx, by, Math.max(1, Math.round(barW * health)), barH);
    }
    if (flash > .12) {
      ctx.strokeStyle = rgba('#fff2cc', flash * .9);
      ctx.lineWidth = 1;
      ctx.strokeRect(bx - 1, by - 1, barW + 2, barH + 2);
    } else if (leader) {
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
      if (t <= 0) continue;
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
      } else if (isHeavyProjectile(e)) {
        const ft = isBeamSpell(e) ? .26 : flightTimeFor(e);
        if (t >= ft) {
          const k = clamp((t - ft) / Math.max(.2, 1 - ft), 0, 1);
          const blast = clamp(4.6 + Math.max(1, e.aoe || 1) * 3.1, 5.5, 16) * fs;
          const r = (1.6 + easeOut(k) * blast);
          const isAether = e.proj === 'aether_cannon';
          const waveColor = isAether ? '#7ce0ff' : e.type === 'spell' ? color : '#ffb15a';
          // Primary glowing blast shockwave
          this.battle3d.groundPath(ctx, x, z, r, 36);
          ctx.strokeStyle = rgba(waveColor, .9 * (1 - k));
          ctx.lineWidth = 3.2 - k * 1.8;
          ctx.stroke();
          // Secondary ground concussion dust ring
          const r2 = 1.1 + easeOut(clamp(k * 1.18, 0, 1)) * blast * 1.26;
          this.battle3d.groundPath(ctx, x, z, r2, 32);
          ctx.strokeStyle = rgba(isAether ? '#b8f0ff' : '#d6b68a', .48 * (1 - k));
          ctx.lineWidth = 1.8 - k * 0.9;
          ctx.stroke();
        }
      } else if (e.type === 'spell' && t > .36 && !isBeamSpell(e)) {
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

  _targetOf(e) {
    return this._sourcesById.get(e.unitId) || this._sources.get(positionKey(e.x2, e.y2));
  }

  _trajectory(e) {
    const world = this.battle3d;
    const source = this._sourcesById.get(e.shooterId) || this._sources.get(positionKey(e.x1, e.y1));
    const target = this._targetOf(e);
    const x = source?.x ?? e.x1, z = source?.z ?? e.y1;
    const x2 = target?.x ?? e.x2, z2 = target?.z ?? e.y2;
    let y = (source?.y ?? this.getTerrainHeight(x, z)) + (source?.height ?? this._unitHeight) * .58;
    const y2 = (target?.y ?? this.getTerrainHeight(x2, z2)) + (target?.height ?? this._unitHeight) * .43;
    const d = Math.hypot(x2 - x, z2 - z);
    const proj = e.proj || (e.type === 'stone' || (e.type === 'arrow' && (source?.role === 'siege' || e.aoe > 0)) ? 'boulder' : e.type);
    const stone = e.type === 'stone' || proj === 'cannonball' || proj === 'mortar' || proj === 'boulder';
    const bolt = e.type === 'bolt' || proj === 'bolt' || proj === 'bullet';
    const beam = isBeamSpell(e);
    const lightning = beam && e.path === 'A';
    const arcMult = proj === 'bullet' ? .035
      : proj === 'aether_cannon' ? .085
      : proj === 'mortar' ? .44
      : proj === 'boulder' ? .38
      : proj === 'cannonball' ? .21
      : (lightning || bolt) ? .10
      : stone ? .34 : .22;
    const peak = beam ? 0 : clamp(d * arcMult, proj === 'bullet' ? .4 : 1.2, proj === 'mortar' || proj === 'boulder' ? 38 : 28);
    let ox = 0, oz = 0;
    if (lightning && d < 1) {
      y += 29;
    } else if (source && (e.type === 'spell' || e.type === 'arrow' || e.type === 'bolt' || e.type === 'stone')) {
      const focus = e.type === 'spell' && !e.proj ? null : SHOT_FOCUS[source.archetype];
      if (focus) {
        const dx = source.facing * source.height * (focus[0] - .5) * .95;
        const dy = source.height * (1 - focus[1]) * .88;
        ox = world.right[0] * dx + world.up[0] * dy;
        oz = world.right[2] * dx + world.up[2] * dy;
        y = source.y + Math.max(source.height * .26, world.up[1] * dy);
      } else if (e.type === 'spell') {
        // A camera-facing sprite's casting hand lies in its right/up billboard plane.
        const dx = source.facing * source.height * CAST_FOCUS.x, dy = source.height * CAST_FOCUS.y;
        ox = world.right[0] * dx + world.up[0] * dy;
        oz = world.right[2] * dx + world.up[2] * dy;
        y = source.y + world.up[1] * dy;
      }
    }
    const at = (u, side = 0, rise = 0) => this.project(
      mix(x + ox, x2, u) + side * (z2 - z) / Math.max(1, d),
      mix(y, y2, u) + peak * 4 * u * (1 - u) + rise,
      mix(z + oz, z2, u) - side * (x2 - x) / Math.max(1, d));
    return { at, beam, stone, lightning, d, proj, x1: x + ox, y1: y, z1: z + oz, x2, y2, z2 };
  }

  _drawMuzzleFlash(ctx, e, idx, path, t) {
    const proj = path.proj;
    const isCannon = proj === 'cannonball' || proj === 'mortar';
    const isMusket = proj === 'bullet';
    const isAether = proj === 'aether_cannon';
    const isTreb = proj === 'boulder';
    if (!isCannon && !isMusket && !isAether && !isTreb) return;
    const dur = isCannon ? .44 : isAether ? .30 : isMusket ? .26 : .24;
    if (t <= 0 || t >= dur) return;
    const p0 = path.at(0);
    if (!p0.visible || p0.depth < 2 || !this._inView(p0, 36 * p0.scale, 36 * p0.scale)) return;
    const p1 = path.at(.08);
    const s = p0.scale;
    const k = clamp(t / dur, 0, 1);
    const rand = random(this.battleSeed + this.roundIdx * 73 + idx * 29 + 7);
    const dirAngle = p1.visible ? Math.atan2(p1.sy - p0.sy, p1.sx - p0.sx) : 0;

    if (isCannon || isMusket || isAether) {
      // Bright directional barrel flash early in discharge.
      const flashK = clamp(1 - k / (isCannon ? .36 : .48), 0, 1);
      if (flashK > 0.02) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const flashR = (isCannon ? 4.4 : isAether ? 3.2 : 2.1) * s * (.5 + .7 * flashK);
        glow(ctx, p0.sx, p0.sy, flashR, isAether ? '#7ce0ff' : '#ff9838', flashK * .95);
        ctx.translate(p0.sx, p0.sy);
        ctx.rotate(dirAngle);
        const coneLen = (isCannon ? 5.6 : isAether ? 4.2 : 2.9) * s * flashK;
        const coneW = (isCannon ? 2.1 : 1.1) * s * flashK;
        const cg = ctx.createLinearGradient(0, 0, coneLen, 0);
        cg.addColorStop(0, rgba('#fffdf0', flashK * .95));
        cg.addColorStop(.45, rgba(isAether ? '#6ed8ff' : '#ff8e2b', flashK * .72));
        cg.addColorStop(1, rgba(isAether ? '#3588ff' : '#ff4d1a', 0));
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.moveTo(0, -coneW * .35);
        ctx.lineTo(coneLen, 0);
        ctx.lineTo(0, coneW * .35);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    // Billowing black-powder / launch smoke puffs drifting upward from the muzzle.
    const puffCount = isCannon ? 6 : isMusket ? 3 : 2;
    ctx.save();
    for (let i = 0; i < puffCount; i++) {
      const spread = (i / Math.max(1, puffCount - 1) - .5) * (isCannon ? 1.05 : .7) + (rand() - .5) * .35;
      const reach = (.6 + rand() * (isCannon ? 4.2 : 2.0)) * easeOut(k) * s;
      const rise = (0.4 + rand() * (isCannon ? 2.8 : 1.4)) * k * s;
      const px = p0.sx + Math.cos(dirAngle + spread) * reach;
      const py = p0.sy + Math.sin(dirAngle + spread) * reach - rise;
      const pr = ((isCannon ? 1.2 : .65) + k * (isCannon ? 2.6 : 1.15) * (.7 + rand() * .6)) * s;
      const alpha = (1 - k) * (isCannon ? .46 : isTreb ? .28 : .32);
      const col = isAether ? '#9adfff' : (k < .22 && isCannon ? '#d9b589' : '#c6beb3');
      const sg = ctx.createRadialGradient(px, py, 0, px, py, pr);
      sg.addColorStop(0, rgba(col, alpha));
      sg.addColorStop(.55, rgba(isAether ? '#569ec2' : '#78726a', alpha * .55));
      sg.addColorStop(1, rgba('#504c47', 0));
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawMissile(ctx, e, path, t, spell) {
    const { at, stone, d, proj } = path;
    const ft = flightTimeFor(e);
    const flight = clamp(t / ft, 0, 1);
    if (flight >= 1) return;
    const head = at(flight);
    if (!head.visible || head.depth < 2) return;
    const s = head.scale;
    const isCannon = proj === 'cannonball';
    const isMortar = proj === 'mortar';
    const isBoulder = proj === 'boulder';
    const isBullet = proj === 'bullet';
    const isAether = proj === 'aether_cannon';
    const isJavelin = proj === 'javelin';
    const isDart = proj === 'dart';
    const isCrossbow = proj === 'bolt';

    const trail = Math.min(flight, isCannon || isMortar || isBoulder ? .34 : isBullet ? .22 : spell ? .24 : .28);
    const start = at(flight - trail);
    if (start.visible) {
      if (isCannon || isMortar || isBoulder) {
        // Thick powder smoke ribbon + fiery inner streak for artillery rounds.
        ctx.save();
        const sg = ctx.createLinearGradient(start.sx, start.sy, head.sx, head.sy);
        sg.addColorStop(0, 'rgba(90,82,74,0)');
        sg.addColorStop(.55, 'rgba(130,118,104,.46)');
        sg.addColorStop(1, rgba(isMortar ? '#ff8b38' : '#d8c5a8', .74));
        ctx.strokeStyle = sg;
        ctx.lineWidth = Math.max(1.8, (isBoulder ? 1.05 : .82) * s);
        ctx.beginPath();
        for (let i = 0; i <= 10; i++) {
          const p = at(flight - trail * (1 - i / 10));
          if (p.visible) ctx.lineTo(p.sx, p.sy);
        }
        ctx.stroke();

        const fg = ctx.createLinearGradient(start.sx, start.sy, head.sx, head.sy);
        fg.addColorStop(0, rgba(e.color, 0));
        fg.addColorStop(1, rgba(isMortar ? '#ffae42' : '#ff8a34', .88));
        ctx.strokeStyle = fg;
        ctx.lineWidth = Math.max(1.0, .36 * s);
        ctx.stroke();
        ctx.restore();
      } else {
        const g = ctx.createLinearGradient(start.sx, start.sy, head.sx, head.sy);
        g.addColorStop(0, rgba(e.color, 0));
        g.addColorStop(1, rgba(e.color, isBullet || isAether ? .92 : spell ? .84 : .58));
        ctx.strokeStyle = g;
        ctx.lineWidth = Math.max(.85, (isAether ? 1.15 : spell ? 1.0 : isBullet ? .36 : isJavelin ? .26 : .19) * s);
        ctx.beginPath();
        for (let i = 0; i <= 8; i++) {
          const p = at(flight - trail * (1 - i / 8));
          if (p.visible) ctx.lineTo(p.sx, p.sy);
        }
        ctx.stroke();
      }
    }

    if (isAether) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      glow(ctx, head.sx, head.sy, 3.8 * s, '#6ad8ff', .98);
      ctx.fillStyle = '#f2fcff';
      ctx.beginPath();
      ctx.arc(head.sx, head.sy, Math.max(1.4, .58 * s), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (spell) {
      glow(ctx, head.sx, head.sy, 3.4 * s, e.color, .99);
    } else if (isCannon) {
      const r = Math.max(2.1, .86 * s);
      // Warm glow behind heated iron cannonball
      glow(ctx, head.sx, head.sy, r * 2.5, '#ff8e30', .58);
      const g = ctx.createRadialGradient(head.sx - r * .28, head.sy - r * .32, 0, head.sx, head.sy, r);
      g.addColorStop(0, '#a8b0bc');
      g.addColorStop(.32, '#4a4e57');
      g.addColorStop(.78, '#1d1e23');
      g.addColorStop(1, '#0d0e11');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(head.sx, head.sy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,196,120,.45)';
      ctx.lineWidth = Math.max(.7, .12 * s);
      ctx.stroke();
    } else if (isMortar) {
      const r = Math.max(2.2, .94 * s);
      glow(ctx, head.sx, head.sy, r * 3.1, '#ff6e24', .78);
      const g = ctx.createRadialGradient(head.sx - r * .22, head.sy - r * .28, 0, head.sx, head.sy, r);
      g.addColorStop(0, '#ffe394');
      g.addColorStop(.38, '#b56e2c');
      g.addColorStop(.78, '#382a24');
      g.addColorStop(1, '#1a1412');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(head.sx, head.sy, r, 0, Math.PI * 2);
      ctx.fill();
      // Blazing mortar fuse spark
      const sparkX = head.sx + Math.cos(t * 24) * r * .75;
      const sparkY = head.sy + Math.sin(t * 24) * r * .75;
      glow(ctx, sparkX, sparkY, r * 1.6, '#ffcf5c', .92);
    } else if (isBoulder || stone) {
      const r = Math.max(2.3, 1.05 * s);
      glow(ctx, head.sx, head.sy, r * 2.8, '#ff7e28', .72);
      const g = ctx.createRadialGradient(head.sx + r * .31, head.sy - r * .5, 0, head.sx, head.sy, r);
      g.addColorStop(0, '#d8b482');
      g.addColorStop(.38, '#7a634b');
      g.addColorStop(.82, '#362e29');
      g.addColorStop(1, '#1d1918');
      ctx.fillStyle = g;
      ctx.beginPath();
      for (let i = 0; i < 9; i++) {
        const a = i * Math.PI * 2 / 9 + t * 7.5, rad = r * (i % 3 ? 1 : .82);
        ctx.lineTo(head.sx + Math.cos(a) * rad, head.sy + Math.sin(a) * rad);
      }
      ctx.closePath();
      ctx.fill();
    } else if (isBullet) {
      const tail = at(flight - Math.min(.18, 3.6 / Math.max(1, d)));
      if (!tail.visible) return;
      const a = Math.atan2(head.sy - tail.sy, head.sx - tail.sx);
      const len = Math.max(4.5, Math.hypot(head.sx - tail.sx, head.sy - tail.sy));
      ctx.save();
      ctx.translate(head.sx, head.sy);
      ctx.rotate(a);
      const bg = ctx.createLinearGradient(-len, 0, 0, 0);
      bg.addColorStop(0, 'rgba(255,212,130,0)');
      bg.addColorStop(.65, 'rgba(255,218,136,.86)');
      bg.addColorStop(1, '#fffdf2');
      ctx.strokeStyle = bg;
      ctx.lineWidth = Math.max(1.3, .28 * s);
      ctx.beginPath();
      ctx.moveTo(-len, 0);
      ctx.lineTo(0, 0);
      ctx.stroke();
      ctx.fillStyle = '#fff9df';
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(1.1, .28 * s), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      const shaftWorld = isJavelin ? 4.4 : isCrossbow ? 2.1 : isDart ? 1.8 : 2.85;
      const tail = at(flight - Math.min(.28, shaftWorld / Math.max(1, d)));
      if (!tail.visible) return;
      const a = Math.atan2(head.sy - tail.sy, head.sx - tail.sx);
      ctx.save();
      ctx.translate(head.sx, head.sy);
      ctx.rotate(a);
      const len = Math.max(3.5, Math.hypot(head.sx - tail.sx, head.sy - tail.sy));
      ctx.strokeStyle = isDart ? e.color : isJavelin ? '#b69564' : '#dabb87';
      ctx.lineWidth = Math.max(.9, (isJavelin ? .26 : isCrossbow ? .22 : .16) * s);
      ctx.beginPath();
      ctx.moveTo(-len, 0);
      ctx.lineTo(0, 0);
      ctx.stroke();
      ctx.fillStyle = isDart ? e.color : '#f1f4f5';
      const tipL = (isJavelin ? .82 : isCrossbow ? .58 : .48) * s;
      const tipW = (isJavelin ? .36 : .25) * s;
      ctx.beginPath();
      ctx.moveTo(tipL, 0);
      ctx.lineTo(-tipL * .75, -tipW);
      ctx.lineTo(-tipL * .75, tipW);
      ctx.closePath();
      ctx.fill();
      if (!isJavelin) {
        ctx.strokeStyle = isCrossbow ? '#c7b89c' : '#f2eade';
        ctx.beginPath();
        ctx.moveTo(-len - .42 * s, -.26 * s);
        ctx.lineTo(-len, 0);
        ctx.lineTo(-len - .42 * s, .26 * s);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  _drawHeavyImpact(ctx, e, idx, path, t, ft) {
    if (t < ft) return;
    const k = clamp((t - ft) / Math.max(.2, 1 - ft), 0, 1);
    const ground = this.battle3d.ground(path.x2, path.z2);
    if (!ground.visible || ground.depth < 2) return;
    const s = ground.scale;
    const blast = clamp(3.6 + Math.max(1, e.aoe || 1) * 2.2, 4.2, 11.5);
    if (!this._inView(ground, blast * 6 * s, blast * 6 * s)) return;
    const rand = random(this.battleSeed + this.roundIdx * 97 + idx * 43 + 19);
    const isAether = e.proj === 'aether_cannon';
    const isMortar = e.proj === 'mortar';
    const fireColor = isAether ? '#74dcff' : isMortar ? '#ff7c24' : e.type === 'spell' ? e.color : '#ff9838';

    // 1) Blinding core flash right on impact.
    if (k < .38) {
      const fk = clamp(1 - k / .38, 0, 1);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      glow(ctx, ground.sx, ground.sy - 1.2 * s, blast * (1.1 + easeOut(k) * 1.4) * s, fireColor, fk * .98);
      glow(ctx, ground.sx, ground.sy - 1.2 * s, blast * .55 * s, '#fffbe6', fk * .95);
      ctx.restore();
    }

    // 2) Rising dark smoke & fireball plume clouds in 3D world space.
    const clouds = 6;
    ctx.save();
    for (let i = 0; i < clouds; i++) {
      const ang = (i / clouds) * Math.PI * 2 + rand() * .9;
      const spread = (.35 + rand() * .75) * blast * .52 * easeOut(k);
      const lift = (1.1 + rand() * 1.3) * blast * (.22 + easeOut(k) * 1.15);
      const cp = this.project(
        path.x2 + Math.cos(ang) * spread,
        this.getTerrainHeight(path.x2, path.z2) + lift,
        path.z2 + Math.sin(ang) * spread,
      );
      if (!cp.visible || cp.depth < 2) continue;
      const cr = ((.9 + rand() * .9) + easeOut(k) * (1.5 + rand() * 1.1)) * cp.scale * (blast * .28);
      const smokeA = (1 - k * k) * (k < .25 ? k / .25 : 1) * .54;
      const sg = ctx.createRadialGradient(cp.sx, cp.sy, 0, cp.sx, cp.sy, cr);
      if (k < .42) {
        const heat = 1 - k / .42;
        sg.addColorStop(0, rgba(isAether ? '#c8f6ff' : '#ffd27a', smokeA * heat * 1.3));
        sg.addColorStop(.42, rgba(fireColor, smokeA * (.5 + .5 * heat)));
        sg.addColorStop(.78, rgba(isAether ? '#355c78' : '#3a3029', smokeA * .75));
        sg.addColorStop(1, rgba('#1f1a17', 0));
      } else {
        sg.addColorStop(0, rgba(isAether ? '#66a9cc' : '#4a423b', smokeA * .82));
        sg.addColorStop(.55, rgba(isAether ? '#2e4e66' : '#2d2824', smokeA * .52));
        sg.addColorStop(1, rgba('#1c1917', 0));
      }
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(cp.sx, cp.sy, cr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 3) Ballistic dirt clods, stone chunks & glowing embers arcing outward in 3D.
    const shards = 12;
    const baseY = this.getTerrainHeight(path.x2, path.z2);
    ctx.save();
    for (let i = 0; i < shards; i++) {
      const ang = (i / shards) * Math.PI * 2 + (rand() - .5) * .5;
      const dist = (.55 + rand() * 1.15) * blast * 1.15;
      const peakH = (.85 + rand() * 1.25) * blast * .95;
      const pk = clamp(k * (1.1 + rand() * .35), 0, 1);
      const wx = path.x2 + Math.cos(ang) * dist * pk;
      const wz = path.z2 + Math.sin(ang) * dist * pk;
      const wy = baseY + Math.max(0, 4 * peakH * pk * (1 - pk));
      const dp = this.project(wx, wy, wz);
      if (!dp.visible || dp.depth < 2) continue;
      const isEmber = i % 2 === 0;
      const fade = (1 - pk) * (isEmber ? .95 : .82);
      const pr = Math.max(1.1, (isEmber ? .28 : .42) * dp.scale * (1 - pk * .35));
      if (isEmber) {
        ctx.fillStyle = rgba(isAether ? '#a6eeff' : '#ffba52', fade);
        ctx.beginPath();
        ctx.arc(dp.sx, dp.sy, pr * 1.25, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = rgba(isAether ? '#4e738c' : '#4a3a2a', fade);
        ctx.fillRect(dp.sx - pr, dp.sy - pr, pr * 2, pr * 1.7);
      }
    }
    ctx.restore();
  }

  _drawImpact(ctx, e, shot, progress) {
    const deflect = e.type === 'shield' || e.type === 'repel', heal = e.type === 'heal';
    const k = (progress - e.at) / (deflect ? .17 : heal ? .51 : e.heavy ? .23 : .16);
    if (k < 0 || k >= 1 || e.type === 'hit' && !e.dmg) return;
    const target = this._targetOf(e);
    const p = target ? this.project(target.x, target.y, target.z) : this.battle3d.ground(e.x2, e.y2);
    const h = (target?.height || this._unitHeight) * p.scale;
    if (p.depth < 2 || !this._inView(p, h * 1.6, h * 1.6)) return;
    let x = p.sx, y = p.sy - h * .47;
    const from = shot || e;
    const dx = (e.x2 - from.x1) * this.battle3d.right[0] + (e.y2 - from.y1) * this.battle3d.right[2];
    const dir = Math.sign(dx) || -(target?.facing || 1);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    if (deflect) {
      if (e.type === 'repel') {
        // Repel is logged from spear bearer to attacker, not as a shield hit.
        const guard = this._sources.get(positionKey(e.x1, e.y1));
        const q = guard ? this.project(guard.x, guard.y, guard.z) : this.battle3d.ground(e.x1, e.y1);
        if (q.visible) {
          x = mix(q.sx, x, .56);
          y = mix(q.sy - (guard?.height || this._unitHeight) * q.scale * .51, y, .56);
        }
      } else x -= dir * h * .16;
      const r = clamp(h * .14, 3, 16);
      ctx.translate(x, y);
      ctx.scale(dir, 1);
      ctx.rotate(-.46 + .37 * k);
      ctx.globalAlpha = 1 - k * k;
      glow(ctx, 0, 0, r * 1.5, '#c99245', .6 * (1 - k));
      ctx.fillStyle = '#e4e9e6';
      ctx.beginPath();
      ctx.moveTo(r * .36, -r);
      ctx.quadraticCurveTo(-r * .64, 0, r * .32, r);
      ctx.quadraticCurveTo(-r * .2, 0, r * .36, -r);
      ctx.fill();
      ctx.lineWidth = clamp(r * .13, .8, 1.65);
      ctx.strokeStyle = '#f7c878';
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = i * 1.14 + 1.95, dist = r * (1 + k * .80 - i * .13);
        const u = Math.cos(a) * dist, v = Math.sin(a) * dist;
        ctx.moveTo(u * k, v * k);
        ctx.lineTo(u, v);
      }
      ctx.stroke();
    } else if (heal) {
      const r = clamp(h * .24, 3, 32);
      ctx.globalAlpha = Math.sin(Math.PI * k);
      glow(ctx, x, y, 1.45 * r, '#379666', .28);
      ctx.fillStyle = '#8edeac';
      for (let i = 0; i < 4; i++) {
        const sx = x + Math.cos(i * 2.4 + k) * r, sy = y + (1.1 - k * 2.7 - i * .28) * r;
        ctx.fillRect(sx, sy, 1.25, Math.max(1.8, r * .21));
      }
    } else {
      const heavy = e.heavy, r = clamp(h * (heavy ? .24 : .13), 2.8, heavy ? 29 : 14);
      ctx.translate(x, y);
      ctx.scale(dir, 1);
      ctx.globalAlpha = 1 - k;
      glow(ctx, 0, 0, r * 1.25, heavy ? '#d3211d' : e.color, (1 - k) * (heavy ? .67 : .36));
      if (heavy) {
        ctx.fillStyle = '#c82c21';
        ctx.beginPath();
        ctx.moveTo(-r * (1 - k), -r * (1 - k));
        ctx.quadraticCurveTo(.23 * r, -.19 * r, r, .87 * r);
        ctx.quadraticCurveTo(-.04 * r, .24 * r, -r * (1 - k), -r * (1 - k));
        ctx.fill();
      }
      ctx.lineWidth = clamp(r * .11, .8, 1.8);
      ctx.strokeStyle = heavy ? '#e47c4d' : e.color;
      ctx.beginPath();
      for (let i = 0; i < (heavy ? 6 : 3); i++) {
        const a = (i - 1) * (heavy ? .52 : 1.24) - .57;
        const d = r * (.54 + k * 1.12) * (i % 2 ? 1.16 : .76);
        const u = Math.cos(a) * d, v = Math.sin(a) * d;
        ctx.moveTo(u * (.32 + k * .68), v * (.32 + k * .68));
        ctx.lineTo(u, v);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawAirEffects(ctx, effects, progress) {
    ctx.save();
    ctx.lineCap = 'round';
    effects.forEach((e, idx) => {
      if (e.type === 'death' || e.type === 'rout' || e.lethal || e.contact) return;
      if (e.type === 'shield' || e.type === 'repel' || e.type === 'hit' || e.type === 'heal') {
        this._drawImpact(ctx, e, effects[e.impact], progress);
        return;
      }
      const t = effectTime(e, idx, progress);
      const isMissile = e.type === 'arrow' || e.type === 'bolt' || e.type === 'stone';
      const heavyProj = isHeavyProjectile(e);
      if (!t) return;
      const path = this._trajectory(e);
      const { at, lightning, beam } = path;
      ctx.globalCompositeOperation = 'source-over';
      if (isMissile) {
        this._drawMuzzleFlash(ctx, e, idx, path, t);
        this._drawMissile(ctx, e, path, t, false);
        if (heavyProj) this._drawHeavyImpact(ctx, e, idx, path, t, flightTimeFor(e));
        return;
      }
      const p = at(1);
      const x = p.sx, y = p.sy, s = p.scale;
      const impactVisible = p.depth > 2 && this._inView(p, 32 * s, 32 * s);
      if (e.type === 'spell') {
        if (e.proj === 'aether_cannon') this._drawMuzzleFlash(ctx, e, idx, path, t);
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
        if (heavyProj) {
          ctx.globalCompositeOperation = 'source-over';
          this._drawHeavyImpact(ctx, e, idx, path, t, beam ? .26 : flightTimeFor(e));
          return;
        }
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
      else if (e.type === 'slash') {
        if (t < .1 || t > .78) return;
        const k = (t - .1) / .68, from = at(0);
        const a = from.visible ? Math.atan2(y - from.sy, x - from.sx) : 0;
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = rgba(e.color, Math.sin(k * Math.PI) * .38);
        ctx.lineWidth = clamp((.26 - .14 * k) * s, .8, 2.2);
        ctx.beginPath();
        ctx.arc(x, y, (1.1 + k * .85) * s, a - 1 + k * .4, a + .8 + k * .4);
        ctx.stroke();
      }
    });
    ctx.restore();
  }

  _drawCallouts(ctx, effects, progress) {
    const items = [];
    for (const e of effects) {
      const heal = e.type === 'heal';
      if (!heal && (e.type !== 'hit' || !e.dmg || e.lethal)) continue;
      const k = (progress - e.at) / .42;
      if (!(k > 0 && k < 1)) continue;
      const target = this._targetOf(e), u = target?.unit;
      if (!u || isDead(u)) continue;
      const focused = u.id === this.selectedUnitId || u.id === this.hoveredUnitId;
      const notable = u.isCommander || u.isPretender || u.role === 'monster';
      // A spell can report the sum over an entire area. Only attribute
      // individual recovery to the unit; the area still gets its shimmer.
      const amount = Math.round(heal ? e.heal : e.dmg);
      if (heal && (!notable || amount < 6)) continue;
      if (!heal && (focused ? amount < 4 : !notable || !e.heavy || amount < 10)) continue;
      const p = this.project(target.x, target.y, target.z);
      const h = target.height * p.scale;
      const x = p.sx, y = p.sy - h * SPRITE_BASELINE - 14 - 9 * easeOut(k);
      if (!p.visible || h < (focused ? 20 : 44) || x < 14 || x > this.width - 14 || y < 9 || y > this.height - 48) continue;
      items.push({ x, y, label: `${heal ? '+' : '−'}${amount}`, color: heal ? '#a4d8ae' : '#e3a085',
        priority: focused ? 2 : u.isCommander || u.isPretender ? 1 : 0, amount, alpha: Math.min(.94, k * 8, (1 - k) * 3) });
    }
    if (!items.length) return;
    items.sort((a, b) => b.priority - a.priority || b.amount - a.amount);
    const visible = [];
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = 'rgba(10,8,12,.9)';
    ctx.font = '600 12px Georgia,serif';
    for (const it of items) {
      if (visible.some(v => Math.abs(v.x - it.x) < 88 && Math.abs(v.y - it.y) < 42)) continue;
      visible.push(it);
      ctx.globalAlpha = it.alpha;
      ctx.strokeText(it.label, it.x, it.y);
      ctx.fillStyle = it.color;
      ctx.fillText(it.label, it.x, it.y);
      if (visible.length === 3) break;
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
    const w = this.width, h = this.height;
    const isTouchUI = w < 680 || (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)')?.matches);
    const pillH = isTouchUI ? 32 : 27;
    const y = h - pillH - 10;
    const terrain = TERRAIN_TYPES[this.terrainKey]?.name || this.terrainKey.replace(/^./, c => c.toUpperCase());
    const spire = SPIRE_TYPES[this.replay.spire]?.name;
    const location = spire ? `${terrain} · ${spire}` : terrain;
    const hint = this.deploy
      ? `${location}  ·  Drag a group to move it  ·  ${isTouchUI ? 'Pinch' : 'Right-drag to orbit  ·  Scroll'} to zoom`
      : isTouchUI
      ? `${location}  ·  Pinch to zoom  ·  Drag to ${this._touchOrbit ? 'orbit' : 'pan'}`
      : `${location}  ·  Drag to pan  ·  Right-drag to orbit  ·  Scroll to zoom`;
    const scale = Math.min(1, (w - 16) / 316);
    const start = w - 8 - 310 * scale;
    const pill = (px, py, width, active = false) => {
      ctx.fillStyle = active ? 'rgba(191,165,112,.92)' : 'rgba(13,16,18,.84)';
      ctx.strokeStyle = active ? '#e2cd9f' : 'rgba(178,154,110,.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(px, py, width, pillH, 2);
      ctx.fill();
      ctx.stroke();
    };
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.font = '600 11px "Alegreya Sans",system-ui,sans-serif';
    const enchantments = this.replay.frames[this.roundIdx].activeEnchantments;
    const tag = enchantments?.length ? location : ctx.measureText(hint).width < start - 40 ? hint : location;
    const tagWidth = ctx.measureText(tag).width + 24;
    if (start > tagWidth + 22) {
      pill(10, y, tagWidth);
      ctx.fillStyle = '#bdb7a9';
      ctx.fillText(tag, 22, y + pillH * 0.5);
    }
    if (enchantments?.length) {
      const max = w < 680 ? 1 : 2;
      const label = enchantments.slice(-max).join('  ·  ') +
        (enchantments.length > max ? `  +${enchantments.length - max}` : '');
      ctx.font = '600 12px Georgia,serif';
      const width = Math.min(w - 16, ctx.measureText(label).width + 38);
      const inline = start > tagWidth + width + 32;
      const left = inline ? 16 + tagWidth : 8, top = inline ? y : 8;
      pill(left, top, width);
      ctx.fillStyle = '#d4bd89';
      ctx.fillText(`✧  ${label}`, left + 10, top + pillH * .5, width - 18);
      ctx.font = '600 11px "Alegreya Sans",system-ui,sans-serif';
    }
    ctx.textAlign = 'center';
    const angleLabel = `${Math.round(this._camera.pitch / RAD)}° · ${this.zoom.toFixed(1)}×`;
    pill(start, y, 82 * scale);
    ctx.fillStyle = '#ebe4d5';
    ctx.fillText(angleLabel, start + 41 * scale, y + pillH * 0.5, 74 * scale);
    this._buttons = PRESETS.map((name, i) => ({ name, x: start + (86 + i * 57) * scale, y, w: 53 * scale, h: pillH }));
    const hot = this._hoverScreen && this._buttonAt(this._hoverScreen);
    for (const b of this._buttons) {
      pill(b.x, y, b.w, hot === b);
      ctx.fillStyle = hot === b ? '#14130f' : '#cfb57f';
      ctx.fillText(b.name, b.x + b.w / 2, y + pillH * 0.5, b.w - 6);
    }
    if (this.deploy) this._drawGroupLabels(ctx);
    if (this.hoveredUnitId != null && this._hoverScreen && !hot && !this._nearKey && !this._carry) {
      const item = this._lastDrawList.find(it => it.unit.id === this.hoveredUnitId) ||
        this._lastFallenList.find(it => it.unit.id === this.hoveredUnitId);
      if (item) {
        const u = item.unit;
        const status = item.fallen ? 'Slain' : item.condition;
        const title = u.name || u.unitId || 'Warrior';
        const hp = item.fallen ? 0 : Math.max(0, Math.round(item.displayHp ?? u.hp ?? 0));
        const stats = [`HP ${hp}/${Math.round(u.maxHp ?? 10)}`];
        if (!item.fallen) {
          if (u.morale != null) stats.push(`Morale ${Math.round(u.morale)}`);
          if (u.prot != null) stats.push(`Armor ${Math.round(u.prot)}`);
          if (u.fatigue > 0) stats.push(`Fatigue ${Math.round(u.fatigue)}`);
        }
        const detail = stats.join('  ·  ');
        ctx.textAlign = 'left';
        const bodyFont = '500 11px system-ui,sans-serif';
        ctx.font = bodyFont;
        const statusWidth = ctx.measureText(status).width;
        const detailWidth = ctx.measureText(detail).width;
        ctx.font = 'bold 13px Georgia,serif';
        const width = Math.min(w - 16, Math.ceil(Math.max(ctx.measureText(title).width + statusWidth + 22, detailWidth)) + 26);
        const x = Math.round(clamp(item.footX - width * .5, 8, w - width - 8));
        const above = item.footY - item.drawH * (item.fallen ? .45 : item.breathe * SPRITE_BASELINE) - 76;
        const below = item.footY + (item.fallen ? item.drawH * .45 : 0) + 14;
        const top = Math.round(clamp(above >= 8 ? above : below, 8, y - 54));
        ctx.fillStyle = '#101315f5';
        ctx.fillRect(x, top, width, 48);
        ctx.strokeStyle = '#867451';
        ctx.strokeRect(x + .5, top + .5, width - 1, 47);
        ctx.fillStyle = this._ringColors[u.side] || '#a69266';
        ctx.fillRect(x + 2, top + 3, 2, 42);
        ctx.fillStyle = '#eee5d1';
        ctx.fillText(title, x + 13, top + 15, width - statusWidth - 36);
        ctx.font = bodyFont;
        ctx.fillStyle = status === 'Fighting' ? '#b4beac' : status === 'Slain' ? '#cc9078' : '#e1bf84';
        ctx.fillText(status, x + width - 12 - statusWidth, top + 15);
        ctx.fillStyle = '#c7c1b4';
        ctx.fillText(detail, x + 13, top + 33, width - 24);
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
    const cam = this._shakeAmp > 0.01 ? {
      ...this._camera,
      targetX: this._camera.targetX + Math.sin(this._shakePhase * 1.7) * this._shakeAmp,
      targetZ: this._camera.targetZ + Math.cos(this._shakePhase * 2.3) * this._shakeAmp * .75,
    } : this._camera;
    this.battle3d.setCamera(cam, this.width, this.height);
    this.battle3d.render(ctx, this.dpr, this._animTime, this._moving, this.showGrid ? this.tileSize || 12 : 0);
    this._drawScars(ctx);
    if (this.deploy) this._drawZone(ctx);
    const scene = this._buildScene();
    const effects = this._frames[this.roundIdx].effects;
    const t = this.subProgress >= .999 ? .52 : this.subProgress;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = this.battle3d.focalLen / this._camera.distance < 6 ? 'medium' : 'high';
    // Pass 1: Fallen corpses (pools + bodies) always lie beneath marching boots & standing shadows.
    for (const item of this._lastFallenList) drawRemains(ctx, this.battle3d, item);
    // Pass 2: Standing shadows, rings, ground spells, and upright units/props.
    for (const item of scene) {
      if (!item.fallen) this._drawContact(ctx, item);
    }
    this._drawGroundEffects(ctx, effects, t);
    for (const item of scene) {
      if (!item.fallen) this._drawBillboard(ctx, item);
    }
    for (const item of this._lastFallenList) {
      if (item.progress < 1) drawDeathBurst(ctx, this.battle3d, item);
    }
    this._drawAirEffects(ctx, effects, t);
    this._drawCallouts(ctx, effects, t);
    this._drawWeather(ctx);
    this._drawOverlays(ctx);
    ctx.restore();
  }
}

export default BattleRenderer;
