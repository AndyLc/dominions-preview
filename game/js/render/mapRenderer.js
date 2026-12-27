// ============================================================================
// THRONES OF ASH — 2.5D BILLBOARD MAP OVERLAY & 3D CAMERA CONTROLLER
// ============================================================================
// Map3D depth-tests painted troops against the relief and landmarks. A native
// resolution canvas adds controls, labels and the non-WebGL fallback.
//
// Features:
//  - True 3D perspective camera (pan, zoom-to-cursor, WASD/Arrows, Q/E yaw, tilt)
//  - Fixed world-space ranks with upright sprites grounded on real 3D elevation
//  - Unmistakable Indie Defender figures & threat-accented badges in neutral regions
//  - Upright Player & Rival army cohorts with flanking troops, fluttering banners & shields
//  - Segmented marches, reachable highlights
//  - Instant obsidian floating hover tooltip with full indie/garrison roster
//  - Clean clutter-free viewport (no floating minimap or decorative compass rose)

import { TERRAIN_TYPES, SPIRE_TYPES, POI_TYPES, MAGIC_PATHS, ARMY_STANCES } from '../data/constants.js';
import { canEnterTile, floodGrid, frontierMask, getNeighborCrossability, getStructureAnchor,
  gridPath, hostileStops, structureCenter, tileAt, tileCorners, tileMoveCost, turnPath, marchTurns } from '../engine/grid.js';
import { getUnitDef } from '../data/units.js';
import { whoIs } from '../data/independents.js';
import { getArmyCapabilities, getLeadUnitId, isLeaderless, getProvinceIndieInfo, getArmyTotalCount, getProvinceDefensePower } from '../engine/gameState.js';
import { getTileThreats } from '../engine/wilds.js';
import { canSeeArmy, countLabel, knownState, sightLevels, tileReport, tileSight, REMEMBERED, UNSEEN, VISIBLE } from '../engine/vision.js';
import { getUnitSprite, getSpireSprite, SPRITE_BASELINE } from './sprites.js';
import { NON_HUMANOID_ARCHETYPES } from './unitBodies.js';
import { Map3D, SHADOW_AZIMUTH, STRATEGIC_PITCH, TILTED_PITCH } from './map3d.js';
import { mapHomes } from './homes.js';

// ---------------------------------------------------------------------------
// Utility Helpers
// ---------------------------------------------------------------------------

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

class BlockedGrid {
  constructor(cellSize = 96) {
    this.cellSize = cellSize;
    this.cells = new Map();
  }
  clear() {
    this.cells.clear();
  }
  add(box) {
    const cs = this.cellSize;
    const x0 = Math.floor(box.x / cs), x1 = Math.floor((box.x + box.w) / cs);
    const y0 = Math.floor(box.y / cs), y1 = Math.floor((box.y + box.h) / cs);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const key = (cy + 512) * 2048 + (cx + 512);
        let bucket = this.cells.get(key);
        if (!bucket) { bucket = []; this.cells.set(key, bucket); }
        bucket.push(box);
      }
    }
  }
  overlaps(box, gap = 2, minW = 0) {
    const cs = this.cellSize;
    const x0 = Math.floor((box.x - gap) / cs), x1 = Math.floor((box.x + box.w + gap) / cs);
    const y0 = Math.floor((box.y - gap) / cs), y1 = Math.floor((box.y + box.h + gap) / cs);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const bucket = this.cells.get((cy + 512) * 2048 + (cx + 512));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const b = bucket[i];
          if (minW > 0 && b.w <= minW) continue;
          if (box.x - gap < b.x + b.w && box.x + box.w + gap > b.x &&
              box.y - gap < b.y + b.h && box.y + box.h + gap > b.y) {
            return true;
          }
        }
      }
    }
    return false;
  }
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function parseHex(hex, fallback = [160, 128, 92]) {
  if (!hex || typeof hex !== 'string') return fallback;
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  if (h.length !== 6) return fallback;
  const v = parseInt(h, 16);
  if (Number.isNaN(v)) return fallback;
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function rgba(hex, alpha, fallback) {
  const [r, g, b] = parseHex(hex, fallback);
  return `rgba(${r},${g},${b},${alpha})`;
}

function roundedRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function overlaps(a, b, gap = 2) {
  return a.x < b.x + b.w + gap && a.x + a.w + gap > b.x &&
    a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
}

const shadows = new WeakMap();
const spireBaseAO = new WeakMap();

const TERRAIN_GROUND_PALETTES = {
  plains:    { earth: [118, 112, 72], rim: [158, 150, 98], ao: [34, 33, 24], tuft: [98, 108, 62] },
  forest:    { earth: [74, 88, 56],   rim: [106, 122, 76], ao: [22, 29, 20], tuft: [64, 84, 48] },
  highlands: { earth: [102, 100, 96], rim: [142, 140, 134], ao: [30, 32, 34], tuft: [118, 116, 112] },
  desert:    { earth: [170, 138, 92], rim: [208, 174, 120], ao: [56, 44, 28], tuft: [154, 124, 82] },
  tundra:    { earth: [134, 144, 152], rim: [184, 194, 202], ao: [36, 44, 52], tuft: [172, 182, 190] },
  swamp:     { earth: [70, 82, 62],   rim: [98, 112, 84],  ao: [20, 26, 20], tuft: [66, 82, 54] },
  coast:     { earth: [94, 106, 66],  rim: [128, 142, 88], ao: [28, 34, 24], tuft: [88, 102, 60] },
  wastes:    { earth: [82, 70, 66],   rim: [116, 98, 92],  ao: [24, 20, 20], tuft: [96, 82, 76] },
};

const SPIRE_GROUND_TINTS = {
  throne_fire:    { earth: [68, 52, 46],   ao: [22, 14, 12], tuft: [92, 62, 48] },
  throne_frost:   { earth: [132, 150, 166], ao: [30, 42, 54], tuft: [178, 196, 210] },
  throne_verdant: { earth: [66, 90, 52],   ao: [18, 28, 18], tuft: [78, 110, 56] },
  throne_death:   { earth: [72, 74, 68],   ao: [20, 22, 20], tuft: [88, 90, 82] },
  throne_blood:   { earth: [76, 52, 50],   ao: [26, 14, 14], tuft: [96, 60, 56] },
};

function getSpriteShadowCanvas(sprite) {
  let shadow = shadows.get(sprite);
  if (!shadow) {
    shadow = document.createElement('canvas');
    shadow.width = sprite.width;
    shadow.height = sprite.height;
    const sc = shadow.getContext('2d');
    sc.imageSmoothingEnabled = true;
    sc.imageSmoothingQuality = 'high';
    sc.drawImage(sprite, 0, 0);
    sc.globalCompositeOperation = 'source-in';
    sc.fillStyle = '#12171d';
    sc.fillRect(0, 0, shadow.width, shadow.height);
    shadows.set(sprite, shadow);
  }
  return shadow;
}

function getSpireBaseAOCanvas(sprite) {
  let base = spireBaseAO.get(sprite);
  if (!base) {
    base = document.createElement('canvas');
    base.width = sprite.width;
    base.height = sprite.height;
    const bc = base.getContext('2d');
    bc.imageSmoothingEnabled = true;
    bc.imageSmoothingQuality = 'high';
    // Extract the silhouette of the lower masonry band so contact AO hugs every wall, turret and stair.
    const bandTop = Math.floor(sprite.height * 0.72);
    bc.drawImage(sprite, 0, bandTop, sprite.width, sprite.height - bandTop, 0, bandTop, sprite.width, sprite.height - bandTop);
    bc.globalCompositeOperation = 'source-in';
    const g = bc.createLinearGradient(0, bandTop, 0, sprite.height);
    g.addColorStop(0, 'rgba(14, 17, 20, 0)');
    g.addColorStop(0.35, 'rgba(14, 17, 20, 0.55)');
    g.addColorStop(0.82, 'rgba(12, 15, 18, 0.95)');
    g.addColorStop(1, 'rgba(12, 15, 18, 1)');
    bc.fillStyle = g;
    bc.fillRect(0, bandTop, sprite.width, sprite.height - bandTop);
    spireBaseAO.set(sprite, base);
  }
  return base;
}

function rgbStr(rgb, a) {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})`;
}

function paintSprite(ctx, sprite, x, y, height, flip = false, yaw = 0, roll = 0, shadowScale = 1) {
  if (!sprite) return;
  const h = Math.round(height);
  const w = h * sprite.width / sprite.height;
  const left = -w / 2;
  const top = -h * SPRITE_BASELINE;
  const shadow = getSpriteShadowCanvas(sprite);
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.save();
  ctx.globalAlpha *= 0.28;
  const sunAngle = SHADOW_AZIMUTH + yaw * Math.PI / 180;
  const sx = Math.cos(sunAngle) * 0.42 * shadowScale;
  const sy = Math.sin(sunAngle) * 0.20 * shadowScale;
  ctx.transform((flip ? -1 : 1) * shadowScale, 0, -sx, -sy, 0, -h * 0.015);
  ctx.drawImage(shadow, left, top, w, h);
  ctx.restore();
  if (roll) ctx.rotate(roll);
  if (flip) ctx.scale(-1, 1);
  ctx.drawImage(sprite, left, top, w, h);
  ctx.restore();
}

function inferArchetypeFromId(idStr) {
  if (!idStr || typeof idStr !== 'string') return 'knight';
  const def = getUnitDef(idStr);
  if (def?.spriteArchetype) return def.spriteArchetype;
  const s = idStr.toLowerCase();
  const keys = [
    'pit_lord', 'bone_giant', 'frost_giant', 'mind_flayer', 'deep_one', 'sun_guard',
    'elf_mage', 'elf_archer', 'elf_blade', 'plague_monk', 'sky_knight', 'bat_swarm',
    'elemental_fire', 'elemental_air', 'elemental_water', 'elemental_earth',
    'trebuchet', 'hierophant', 'abomination', 'automaton', 'musketeer', 'alchemist',
    'berserker', 'runesmith', 'matriarch', 'monolith', 'colossus', 'crossbow',
    'paladin', 'halberd', 'skeleton', 'hellhound', 'centaur', 'vampire', 'ushabti',
    'chariot', 'warboss', 'griffin', 'serpent', 'spearman', 'militia', 'kraken',
    'wraith', 'treant', 'knight', 'priest', 'goblin', 'ratman', 'jaguar', 'seraph',
    'archer', 'bandit', 'horror', 'cannon', 'thrall', 'skink', 'skald', 'druid',
    'dryad', 'dwarf', 'golem', 'mummy', 'troll', 'harpy', 'titan', 'demon',
    'lich', 'wolf', 'wyrm', 'imp', 'orc', 'oak',
  ];
  for (const k of keys) {
    if (s.includes(k)) return k;
  }
  if (s.includes('mage') || s.includes('wizard') || s.includes('necro')) return 'elf_mage';
  if (s.includes('cav') || s.includes('rider') || s.includes('lancer')) return 'knight';
  if (s.includes('bow') || s.includes('ranger') || s.includes('slinger')) return 'archer';
  return 'spearman';
}

// ---------------------------------------------------------------------------
// Indie Defender Metadata & Threat Classification
// ---------------------------------------------------------------------------

const THREAT_STYLE = {
  weak:     { accent: '#b9b3a5', text: '#c8c2b4', ticks: 1 },
  moderate: { accent: '#d3b878', text: '#dfd0a8', ticks: 2 },
  strong:   { accent: '#d99355', text: '#e6be98', ticks: 3 },
  elite:    { accent: '#e0705f', text: '#eeb0a6', ticks: 4 },
};

// Beasts and spirits carry no standards.
const BANNERLESS = new Set(['game', 'beast', 'bug', 'reptile', 'deep', 'spirit', 'fae']);

function summarizeIndies(prov) {
  const info = getProvinceIndieInfo(prov);
  if (!info.hasIndies) return null;
  const entries = info.units.map((entry) => ({
    ...entry, size: getUnitDef(entry.unitId)?.size || 2,
  }));
  return {
    name: info.name, people: info.people, color: info.color,
    totalCount: info.totalCount,
    style: THREAT_STYLE[info.threatLevel],
    lead: entries.find(e => e.isCommander) || entries.find(e => e.unitId === info.leadUnitId),
    entries,
  };
}

// Pick real soldiers by squad weight, without expanding a giant stack into
// individual units or drawing a unique monster twice. Ranks run front to back.
export function musterFormation(army, indie) {
  const count = indie?.totalCount ?? getArmyTotalCount(army);
  const tier = count <= 5 ? 0 : count <= 18 ? 1 : count <= 45 ? 2 : 3;
  const retinue = [Math.floor(count / 2), count < 12 ? 3 : 4,
    count < 29 ? 5 : 7, count < 65 ? 9 : 11][tier];
  const leader = army ? getLeadUnitId(army) : indie?.lead.unitId;
  const roster = new Map();
  const add = (id, n) => { if (id && n > 0) roster.set(id, (roster.get(id) || 0) + n); };
  for (const sq of indie?.entries || army.squads) add(sq.unitId, sq.count);
  for (const sub of army?.subCommanders || []) add(sub.unitId, 1);
  // Without a commander, one of the troops stands in the leader's place.
  if (indie || isLeaderless(army)) roster.set(leader, (roster.get(leader) || 1) - 1);
  const pool = [...roster].map(([id, n]) => ({id, n, used: 0}));
  const drawn = [];
  for (let i = 0; i < retinue; i++) {
    let next = null, best = 0;
    for (const sq of pool) {
      if (sq.n <= sq.used) continue;
      const priority = sq.n / (sq.used + .5);
      if (priority > best) { next = sq; best = priority; }
    }
    if (!next) break;
    next.used++;
    drawn.push(getUnitDef(next.id));
  }
  const rows = [[1], [2], [1,2], [2,2], [3,2], [3,3], [3,4], [3,2,3],
    [3,3,3], [3,4,3], [3,4,4], [5,4,3]][drawn.length];
  const commander = leader && getUnitDef(leader);
  const wide = [commander, ...drawn].some(u => u && NON_HUMANOID_ARCHETYPES.has(u.spriteArchetype));
  const file = wide ? 23 : drawn.some(u => u.size >= 4) ? 18 : 15;
  const spacing = wide ? 16 : 13;
  const depth = (rows.length - 1) * spacing;
  const width = (Math.max(...rows) - 1) * file + 25;
  const slots = [];
  const figures = [];
  for (const [row, n] of rows.entries()) {
    for (let i = 0; i < n; i++) {
      const slot = {x: (i - (n - 1) / 2) * file, z: depth / 2 - row * spacing};
      if (row === 0 && i === Math.floor(n / 2)) {
        if (commander) figures.push({...slot, unit: commander, leader: true});
      } else slots.push(slot);
    }
  }
  // Reserve paired wing files first, then fill the back ranks with bows and casters.
  const rank = unit => ['archer','mage','siege'].includes(unit.role) ? 1 :
    ['cavalry','monster','flyer'].includes(unit.role) || unit.size >= 4 ? 0 : 2;
  drawn.sort((a,b) => rank(a) - rank(b));
  for (const unit of drawn) {
    const role = rank(unit);
    const score = slot => role === 0 ? -Math.abs(slot.x) * 4 + Math.abs(slot.z) :
      (role === 1 ? slot.z : -slot.z) * 4 + Math.abs(slot.x);
    slots.sort((a,b) => score(a) - score(b));
    figures.push({...slots.shift(), unit});
  }
  figures.sort((a,b) => a.z - b.z || (a.leader ? 1 : b.leader ? -1 : a.x - b.x));
  return {count, tier, width, depth, figures};
}

// Does marching here mean a fight, as far as the player knows?
function meetsResistance(targetProv, state) {
  targetProv = getStructureAnchor(state.map,targetProv);
  const playerId = state?.playerNationId;
  return targetProv.ownerId !== playerId && tileSight(state, targetProv.id) !== UNSEEN &&
    getProvinceDefensePower(state, targetProv.id, playerId) > 0;
}

// ---------------------------------------------------------------------------
// MapRenderer Class
// ---------------------------------------------------------------------------

export class MapRenderer {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.callbacks = callbacks || {};

    this.state = null;
    this.selectedProvinceId = null;
    this.selectedArmyId = null;
    this.selectedArmyIds = new Set();
    this.moveModeArmyId = null;
    this.rallyPreviewFromProvId = null;
    this.hoveredProvinceId = null;
    this.lens = 'political';
    this.drawerInsets = { left: 0, right: 0 };

    this.width = 1000;
    this.height = 700;
    this.dpr = 1;

    // 3D Camera state (smooth damped targets)
    this._cam = {
      x: 950,
      y: 610,
      zoom: 0.92,
      pitchDeg: STRATEGIC_PITCH,
      yawDeg: 0,
      targetX: 950,
      targetY: 610,
      targetZoom: 0.92,
      targetPitchDeg: STRATEGIC_PITCH,
      targetYawDeg: 0,
    };
    this._camInitialized = false;

    // Pointer & keyboard interaction state
    this.mouseX = -999;
    this.mouseY = -999;
    this.pointerInside = false;
    this.isDragging = false;
    this.dragMoved = false;
    this.dragStartScreen = { x: 0, y: 0 };
    this.dragLastWorld = null;
    this._activePointerId = null;
    this._pointers = new Map();
    this._pinch = null;
    this._touchOrbit = false;
    this.keysDown = new Set();

    // Per-frame interactive hitboxes
    this.armyHitboxes = [];
    this.provinceHitboxes = [];
    this._provinceCenters = [];
    this._indies = new Map();
    this._homes = new Map();
    this._byId = new Map();
    this._labelWidths = new Map();
    this._blockedGrid = new BlockedGrid(96);
    this._activeTiles = [];
    this._sight = [];
    this._landBoundary = [];
    this._minZoomCache = null;
    this._canvasRect = null;
    this._cachedInspectorBox = null;
    this._inspectorCacheAt = 0;
    this._lastHoverRefreshAt = 0;
    this._lastWheelAt = 0;
    this._lastWheelX = -999;
    this._lastWheelY = -999;
    this._wasMoving = false;
    this.hoveredArmyId = null;
    this.hoveredLandmarkId = null;
    this._lastRenderedHoverArmyId = null;
    this._lastRenderedHoverLandmarkId = null;

    // Mount sibling WebGL2 3D canvas directly behind this.canvas
    this.glCanvas = null;
    this.map3d = null;
    this._mountWebGLCanvas();

    // Animation loop
    this._rafId = null;
    this._lastTime = performance.now();
    this._startTime = this._lastTime;
    this._destroyed = false;
    this._movingScale = 1;
    this._frameCost = 16;
    this._motionSamples = 0;
    this._resolutionScale = 1;
    this._lastTerrainFrame = -Infinity;

    // Bind listeners
    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onPointerLeave = this._handlePointerLeave.bind(this);
    this._onGesture = (e) => e.preventDefault();
    this._onWheel = this._handleWheel.bind(this);
    this._onContextMenu = this._handleContextMenu.bind(this);
    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onKeyUp = this._handleKeyUp.bind(this);
    this._onBlur = () => {
      this.keysDown.clear();
      this._pointers.clear();
      this._pinch = null;
      this.isDragging = false;
      this._activePointerId = null;
    };
    this._onResize = () => this.resize();

    this._bindEvents();
    this.resize();
    this._loop(performance.now());
  }

  get cam() {
    return this._cam;
  }

  _mountWebGLCanvas() {
    if (!this.canvas || typeof document === 'undefined') return;
    const parent = this.canvas.parentElement;
    if (!parent) return;

    const existing = parent.querySelector('.map-webgl-canvas');
    if (existing) existing.remove();

    const glCanvas = document.createElement('canvas');
    glCanvas.className = 'map-webgl-canvas';
    glCanvas.setAttribute('aria-hidden', 'true');
    glCanvas.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;z-index:0;';
    parent.insertBefore(glCanvas, this.canvas);
    // A positioned WebGL sibling paints over a static canvas regardless of DOM order.
    this._oldPosition = this.canvas.style.position;
    this.canvas.style.position = 'relative';

    this.glCanvas = glCanvas;
    this.map3d = new Map3D(glCanvas);
  }

  _bindEvents() {
    if (!this.canvas) return;
    if (this.canvas.style) this.canvas.style.touchAction = 'none';
    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
    this.canvas.addEventListener('pointerleave', this._onPointerLeave);
    this.canvas.addEventListener('gesturestart', this._onGesture, { passive: false });
    this.canvas.addEventListener('gesturechange', this._onGesture, { passive: false });
    this.canvas.addEventListener('wheel', this._onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this._onContextMenu);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    window.addEventListener('resize', this._onResize);
  }

  // -------------------------------------------------------------------------
  // Public API (100% compatible with main.js & extended 3D camera controls)
  // -------------------------------------------------------------------------

  setState(state) {
    const prevMap = this._getMap();
    // Everything drawn or picked here is what the player knows, never the truth.
    state = knownState(state);
    this.state = state;
    this.armyHitboxes.length = this.provinceHitboxes.length = this._provinceCenters.length = 0;
    this._reach = null;
    this._crossings = null;
    this._byId.clear();
    this._hoverAnchor = null;
    if (!state) return;
    const map = state.map || state;
    for (const p of map.provinces) this._byId.set(p.id, p);
    // Planning changes orders, not personnel. Reuse the entire GPU atlas,
    // formation buffer and ground shadows until an actual muster changes.
    this._sight = state.nations ? sightLevels(state) : map.provinces.map(() => VISIBLE);
    this._homes = new Map(mapHomes(state).map(h => [h.id,h]));
    const armies = (state.armies || []).filter(a => a.alive !== false);
    const guards = map.provinces.filter(p => !p.ownerId && p.garrison?.length);
    const roster = JSON.stringify([
      armies.map(a => [a.id,a.nationId,a.provinceId,this._homes.has(a.provinceId),a.commanderUnitId,a.isPretender,
        a.subCommanders?.map(q => q.unitId),a.squads.map(q => [q.unitId,q.count])]),
      guards.map(p => [p.id,this._homes.has(p.id),p.garrison]),
      (state.warbands || []).map(b => [b.id,b.provinceId,this._homes.has(b.provinceId),b.commanderUnitId,b.squads]),
      map.provinces.filter(p => p.poi).map(p => [p.id,p.poi,p.structureAnchorId]),
      Object.values(state.nations || {}).map(n => [n.color,n.secondaryColor]),
      this._sight.join(''),
    ]);
    const newMap = map.grid !== prevMap?.grid;
    if (newMap || roster !== this._roster || armies.some(a => this._formations.get(a.id)?.army !== a)) {
      this._roster = roster;
      this._indies.clear();
      this._formations = new Map();
      this._cohorts = new Map();
      for (const p of guards) this._indies.set(p.id, summarizeIndies(p));
      this._placeFormations(map);
      this._rebuildActiveTiles(map);
    }
    if (newMap) {
      this._rebuildLandBoundary(map);
      this._minZoomCache = null;
    }
    this._pillaged = map.provinces.filter(p => p.pillagedUntil > state.turn && this._sight[p.id] === VISIBLE);
    this._inspectorCacheAt = 0;
    this.map3d?.syncMap(state, this.lens, this._cohorts);
    if (this.map3d?.syncFog(this._sight, map.cols, map.rows)) this._lastTerrainFrame = -Infinity;
    if ((!this._camInitialized || newMap) && map.width && map.height) {
      this._camInitialized = true;
      this._labelWidths.clear();
      this.hoveredProvinceId = null;
      this.hoveredArmyId = null;
      this.hoveredLandmarkId = null;
      this._zoomAnchor = null;
      this._cam.x = this._cam.targetX = map.width * 0.5;
      this._cam.y = this._cam.targetY = map.height * 0.5;
      this._cam.zoom = this._cam.targetZoom = clamp(this.height / 780, 0.82, 1.15);
      this._cam.yawDeg = this._cam.targetYawDeg = 0;
      this._cam.pitchDeg = this._cam.targetPitchDeg = STRATEGIC_PITCH;
    }
  }

  _rebuildLandBoundary(map) {
    const boundary = [];
    if (!map?.provinces?.length) { this._landBoundary = boundary; return; }
    const cols = map.cols || 0, rows = map.rows || 0;
    if (cols > 0 && rows > 0) {
      for (let r = 0; r < rows; r++) {
        let first = null, last = null;
        const off = r * cols;
        for (let c = 0; c < cols; c++) {
          const p = map.provinces[off + c];
          if (p && !p.isSea) {
            if (!first) first = p;
            last = p;
          }
        }
        if (first) boundary.push(first);
        if (last && last !== first) boundary.push(last);
      }
    } else {
      for (const p of map.provinces) if (!p.isSea) boundary.push(p);
    }
    this._landBoundary = boundary;
  }

  _rebuildActiveTiles(map) {
    const list = [];
    if (!map?.provinces?.length) { this._activeTiles = list; return; }
    for (const p of map.provinces) {
      if (p.isStructureAnchor === false || this._sight[p.id] === UNSEEN) continue;
      if (p.poi || this._cohorts.has(p.id) || this._indies.has(p.id)) {
        list.push(p);
      }
    }
    this._activeTiles = list;
  }

  setSelectedProvince(id) {
    this.selectedProvinceId = id ?? null;
    this._inspectorCacheAt = 0;
  }

  /** `id` leads: the map shows its reach. `ids` are all the hosts that share its orders. */
  setSelectedArmy(id, ids = id ? [id] : []) {
    this.selectedArmyId = id ?? null;
    this.selectedArmyIds = new Set(ids);
    this._inspectorCacheAt = 0;
  }

  setMoveMode(armyId) {
    this.moveModeArmyId = armyId ?? null;
    if (this.canvas) {
      this.canvas.style.cursor = this.rallyPreviewFromProvId !== null ? 'crosshair' : 'grab';
    }
  }

  setRallyPreview(fromProvId) {
    this.rallyPreviewFromProvId = fromProvId ?? null;
    if (this.canvas) {
      this.canvas.style.cursor = this.rallyPreviewFromProvId !== null ? 'crosshair' : 'grab';
    }
  }

  setLens(lens) {
    const next = lens || 'political';
    if (this.lens !== next) {
      this.lens = next;
      if (this.state && this.map3d) {
        this.map3d.syncMap(this.state, this.lens);
      }
    }
  }

  setDrawerInsets(insets = {}) {
    this.drawerInsets = {
      left: Math.max(0, Number(insets.left) || 0),
      right: Math.max(0, Number(insets.right) || 0),
    };
  }

  /** Pans just enough to bring a tile clear of a panel covering the bottom-left corner. */
  revealTile(id, panel) {
    const tile = this._byId.get(id);
    if (!tile) return;
    const at = this._project(tile.x, tile.y);
    const margin = 150;
    if (at.x > panel.width + margin || at.y < this.height - panel.height - margin) return;
    const from = this._unprojectTerrain(at.x, at.y);
    const to = this._unprojectTerrain(at.x, this.height - panel.height - margin);
    if (!from || !to) return;
    this._zoomAnchor = null;
    this._cam.targetX += from.x - to.x;
    this._cam.targetY += from.y - to.y;
    this._clampCameraTargets();
  }

  centerOnProvince(id) {
    const tile = this._byId.get(id);
    if (!tile) return;
    const anchor = getStructureAnchor(this._getMap(),tile);
    const prov = {...anchor, ...structureCenter(anchor,this._getMap().tileSize)};
    this._zoomAnchor = null;
    const zoom = Math.max(.4, this._cam.targetZoom);
    const insetBias = (this.drawerInsets.right - this.drawerInsets.left) * .35 / zoom;
    this._cam.targetX = prov.x + insetBias;
    this._cam.targetY = prov.y;
    if (prov.spire === 'great_spire' || this._getNation(this.state.playerNationId)?.capitalProvinceId === id) {
      // A northern coast recedes into the far half of the frustum. Pull farther
      // inland there, with a screen-space cap so the capital stays in view.
      const map = this._getMap();
      const inland = (pos, extent, limit) => {
        const delta = extent * .5 - pos;
        const edge = clamp((Math.abs(delta) / extent - .18) / .16, 0, 1);
        return Math.sign(delta) * edge * Math.min(Math.abs(delta) * .45, limit / zoom);
      };
      this._cam.targetX += inland(prov.x, map.width, this.width * .14);
      this._cam.targetY += inland(prov.y, map.height, this.height * (prov.y < map.height / 2 ? .35 : .17));
    }
    this._cam.targetYawDeg = Math.round(this._cam.yawDeg / 360) * 360;
    this.setTilted(false);
    if (!this._camInitialized) {
      this._camInitialized = true;
      this._cam.x = this._cam.targetX;
      this._cam.y = this._cam.targetY;
    }
    this._clampCameraTargets();
  }

  _minZoom() {
    const map = this._getMap();
    if (!map?.width) return 0.32;
    const pKey = Math.round(this._cam.targetPitchDeg * 2);
    const yKey = Math.round(this._cam.targetYawDeg);
    const cache = this._minZoomCache;
    if (cache && cache.map === map && cache.pKey === pKey && cache.yKey === yKey &&
        cache.w === this.width && cache.h === this.height && cache.has3d === Boolean(this.map3d?.ready)) {
      return cache.val;
    }
    let val;
    if (this.map3d?.ready) {
      const boundary = this._landBoundary.length ? this._landBoundary : map.provinces.filter(t => !t.isSea);
      val = this.map3d.overviewZoom(boundary, this._cam.targetPitchDeg, this._cam.targetYawDeg);
    } else {
      val = Math.min(0.54, 0.8 * this.width / map.width, 0.8 * this.height / map.height);
    }
    this._minZoomCache = { map, pKey, yKey, w: this.width, h: this.height, has3d: Boolean(this.map3d?.ready), val };
    return val;
  }

  zoomBy(factor, anchor = null) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const min = this._minZoom();
    const c = this._cam;
    const prev = c.targetZoom;
    c.targetZoom = clamp(prev * factor, min, 2.8);
    this._zoomAnchor = anchor;
    if (c.targetZoom < prev && c.targetZoom < min * 1.65 && this.state) {
      const pull = 1 - (c.targetZoom - min) / (Math.min(prev, min * 1.65) - min);
      c.targetX = lerp(c.targetX, this._getMap().width / 2, pull);
      c.targetY = lerp(c.targetY, this._getMap().height / 2, pull);
      this._zoomAnchor = null;
    }
  }

  setTilted(enabled) {
    this._cam.targetPitchDeg = enabled ? TILTED_PITCH : STRATEGIC_PITCH;
  }

  isTilted() {
    return this._cam.targetPitchDeg < STRATEGIC_PITCH;
  }

  tiltBy(deltaDeg) {
    if (!Number.isFinite(deltaDeg)) return;
    // The HUD expresses positive tilt toward the horizon, not elevation.
    this._cam.targetPitchDeg = clamp(this._cam.targetPitchDeg - deltaDeg, TILTED_PITCH, STRATEGIC_PITCH);
  }

  rotateBy(deltaDeg) {
    if (!Number.isFinite(deltaDeg)) return;
    this._cam.targetYawDeg += deltaDeg;
  }

  setTouchOrbit(enabled) {
    this._touchOrbit = Boolean(enabled);
  }

  getTouchOrbit() {
    return this._touchOrbit;
  }

  resize() {
    if (!this.canvas) return;
    this._hoverAnchor = null;
    const rect = this.canvas.parentElement
      ? this.canvas.parentElement.getBoundingClientRect()
      : this.canvas.getBoundingClientRect();
    const w = Math.max(300, Math.floor(rect.width || window.innerWidth || 1000));
    const h = Math.max(240, Math.floor(rect.height || window.innerHeight || 700));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this._canvasRect = this.canvas.getBoundingClientRect();
    this._minZoomCache = null;
    this._inspectorCacheAt = 0;

    const tw = Math.floor(w * dpr);
    const th = Math.floor(h * dpr);
    if (this.canvas.width !== tw || this.canvas.height !== th) {
      this.canvas.width = tw;
      this.canvas.height = th;
    }
    if (this.map3d) {
      this.map3d.resize(w, h, dpr);
      this._resolutionScale = 1;
      this._lastTerrainFrame = -Infinity;
    }
  }

  destroy() {
    this._destroyed = true;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (this.canvas) {
      this.canvas.style.position = this._oldPosition || '';
      this.canvas.removeEventListener('pointerdown', this._onPointerDown);
      this.canvas.removeEventListener('pointerleave', this._onPointerLeave);
      this.canvas.removeEventListener('gesturestart', this._onGesture);
      this.canvas.removeEventListener('gesturechange', this._onGesture);
      this.canvas.removeEventListener('wheel', this._onWheel);
      this.canvas.removeEventListener('contextmenu', this._onContextMenu);
    }
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    window.removeEventListener('resize', this._onResize);

    if (this.map3d) {
      this.map3d.destroy();
      this.map3d = null;
    }
    if (this.glCanvas) {
      this.glCanvas.remove();
      this.glCanvas = null;
    }
  }

  // -------------------------------------------------------------------------
  // Data Accessors & Projection Wrappers (3D WebGL2 + 2.5D Fallback)
  // -------------------------------------------------------------------------

  _getMap() {
    return this.state?.map || this.state || null;
  }

  _getProvinces() {
    return this._getMap()?.provinces || [];
  }

  _getNation(nationId) {
    if (!nationId || !this.state?.nations) return null;
    return Array.isArray(this.state.nations)
      ? this.state.nations.find((n) => n && n.id === nationId) || null
      : this.state.nations[nationId] || null;
  }

  _getActivePlayerArmy() {
    if (!this.state) return null;
    const playerId = this.state.playerNationId;
    const activeId = this.selectedArmyId ?? this.moveModeArmyId;
    if (activeId === null || activeId === undefined) return null;
    const a = (this.state.armies || []).find((x) => x.id === activeId);
    if (!a || a.alive === false || (a.nationId ?? a.ownerId) !== playerId) return null;
    return a;
  }

  _getReachableSets(provinces) {
    const army = this._getActivePlayerArmy();
    const caps = army && (army.capabilities ?? getArmyCapabilities(army));
    const traits = (caps?.flying ? 1 : 0) | (caps?.amphibious ? 2 : 0) | (caps?.mountaineer ? 4 : 0);
    if (this._reach?.army === army && this._reach.origin === army?.provinceId &&
        this._reach.mp === army?.movePoints && this._reach.traits === traits) return this._reach;
    const friendlyIds = new Set(), hostileIds = new Set();
    if (!army) return this._reach = { army: null, friendlyIds, hostileIds, traits };
    const stops = hostileStops(this.state, army.nationId);
    const { cost } = floodGrid(this.state.map, army.provinceId, { stops, budget: army.movePoints, caps });
    for (const p of provinces) {
      if (p.id === army.provinceId || !Number.isFinite(cost[p.id])) continue;
      (stops.has(p.id) ? hostileIds : friendlyIds).add(p.id);
    }
    return this._reach = { army, origin: army.provinceId, mp: army.movePoints, friendlyIds, hostileIds, stops, caps, traits };
  }

  _clampCameraTargets() {
    const map = this._getMap();
    if (!map) return;
    const w = map.width || 1900;
    const h = map.height || 1220;
    const padX = w * 0.12;
    const padY = h * 0.14;
    this._cam.targetX = clamp(this._cam.targetX, -padX, w + padX);
    this._cam.targetY = clamp(this._cam.targetY, -padY, h + padY);
    this._cam.x = clamp(this._cam.x, -padX, w + padX);
    this._cam.y = clamp(this._cam.y, -padY, h + padY);
  }

  _project(wx, wy, extraY = 0) {
    if (this.map3d && this.map3d.ready && this.map3d.hasMesh) {
      return this.map3d.project(wx, wy, extraY);
    }
    const dx = wx - this._cam.x;
    const dy = wy - this._cam.y;
    const yaw = (this._cam.yawDeg * Math.PI) / 180;
    const rx = dx * Math.cos(yaw) - dy * Math.sin(yaw);
    const ry = dx * Math.sin(yaw) + dy * Math.cos(yaw);
    const pitchTilt = Math.sin((this._cam.pitchDeg * Math.PI) / 180);
    const depthFactor = 1.0 / clamp(1.0 - (ry * 0.00028 * this._cam.zoom), 0.55, 1.85);
    const scale = this._cam.zoom * depthFactor;
    const sx = this.width * 0.5 + rx * scale;
    const sy = this.height * 0.52 + ry * scale * pitchTilt - extraY * scale * 0.72;
    return {
      x: sx,
      y: sy,
      depth: 1200 - ry,
      scale,
      elev: 16 + extraY,
      visible: sx > -240 && sx < this.width + 240 && sy > -240 && sy < this.height + 240,
    };
  }

  _unprojectTerrain(sx, sy) {
    if (this.map3d && this.map3d.ready && this.map3d.hasMesh) {
      return this.map3d.unprojectToTerrain(sx, sy);
    }
    const pitchTilt = Math.sin((this._cam.pitchDeg * Math.PI) / 180) || 0.72;
    const projectedY = (sy - this.height * 0.52) / pitchTilt;
    const denom = clamp(1 / (1 + projectedY * 0.00028), 0.55, 1.85);
    const rx = (sx - this.width * 0.5) * denom / this._cam.zoom;
    const ry = projectedY * denom / this._cam.zoom;
    const yaw = -(this._cam.yawDeg * Math.PI) / 180;
    return {
      x: this._cam.x + rx * Math.cos(yaw) - ry * Math.sin(yaw),
      y: this._cam.y + rx * Math.sin(yaw) + ry * Math.cos(yaw),
      elev: 16,
    };
  }

  _unprojectDragPlane(sx, sy) {
    if (this.map3d && this.map3d.ready && this.map3d.hasMesh) {
      return this.map3d.unprojectToPlane(sx, sy, 22);
    }
    return this._unprojectTerrain(sx, sy);
  }

  _pickProvinceAtScreen(sx, sy) {
    const provinces = this._getProvinces();
    if (provinces.length === 0) return null;
    const center = this._pickCenter(sx, sy);
    if (center) return center.prov;
    const anchor = this._hoverAnchor;
    if (anchor && this.pointerInside && sx >= anchor.x && sx < anchor.x + anchor.w &&
        sy >= anchor.y && sy < anchor.y + anchor.h) return anchor.prov;
    const army = this._pickArmyAtScreen(sx, sy);
    if (army) return this._byId.get(army.provinceId);
    for (let i = this.provinceHitboxes.length - 1; i >= 0; i--) {
      const box = this.provinceHitboxes[i];
      if (sx < box.x || sx > box.x + box.w || sy < box.y || sy > box.y + box.h) continue;
      if (box.prov.structureTiles?.length > 1) {
        const tile = this._tileUnderPointer(sx,sy);
        if (tile?.structureAnchorId === box.prov.structureAnchorId) return tile;
      }
      return box.prov;
    }
    return this._tileUnderPointer(sx,sy);
  }

  _tileUnderPointer(sx,sy) {
    const hit = this._unprojectTerrain(sx, sy);
    if (!hit) return null;
    const map = this.state.map;
    return tileAt(map, Math.floor(hit.x / map.tileSize), Math.floor(hit.y / map.tileSize)) || null;
  }

  _pickCenter(sx, sy) {
    return this._provinceCenters.find(c => Math.abs(c.x + 3 - sx) <= 3 && Math.abs(c.y + 3 - sy) <= 3);
  }

  _pickArmyAtScreen(sx, sy) {
    const center = this._pickCenter(sx, sy);
    for (let i = this.armyHitboxes.length - 1; i >= 0; i--) {
      const hb = this.armyHitboxes[i];
      if (center && center.prov.id !== hb.army.provinceId) continue;
      if (sx >= hb.x && sx <= hb.x + hb.w && sy >= hb.y && sy <= hb.y + hb.h) {
        return hb.army;
      }
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Input Handlers (Mouse, Wheel, Pointer, Keyboard)
  // -------------------------------------------------------------------------

  _getCanvasCoords(e) {
    let rect = this._canvasRect;
    if (!rect || !rect.width || !rect.height) {
      rect = this._canvasRect = this.canvas.getBoundingClientRect();
    }
    return {
      x: (e.clientX - rect.left) * this.width / (rect.width || this.width),
      y: (e.clientY - rect.top) * this.height / (rect.height || this.height),
    };
  }

  _pinchMetrics() {
    const pts = [...this._pointers.values()];
    if (pts.length < 2) return null;
    const [a, b] = pts;
    return {
      dist: Math.max(12, Math.hypot(b.x - a.x, b.y - a.y)),
      ang: Math.atan2(b.y - a.y, b.x - a.x),
      midX: (a.x + b.x) * 0.5,
      midY: (a.y + b.y) * 0.5,
    };
  }

  _handlePointerDown(e) {
    if (e.button === 2) return;
    this._zoomAnchor = null;
    const { x, y } = this._getCanvasCoords(e);
    this.mouseX = x;
    this.mouseY = y;
    this.pointerInside = true;

    const isTouch = e.pointerType === 'touch';
    if (isTouch) e.preventDefault();
    this._pointers.set(e.pointerId, { x, y, type: e.pointerType || 'mouse' });
    if (this.canvas?.setPointerCapture && e.isTrusted && isTouch) {
      try { this.canvas.setPointerCapture(e.pointerId); } catch (_) {}
    }

    if (this._pointers.size >= 2) {
      this.isDragging = false;
      this.dragMoved = true;
      this._activePointerId = null;
      const m = this._pinchMetrics();
      this._pinch = m ? { ...m, twistUnlocked: false, twistAccum: 0 } : null;
      if (this.canvas) this.canvas.style.cursor = 'grabbing';
      return;
    }

    if (e.button === 0 || e.button === 1 || isTouch) {
      this.isDragging = true;
      this._activePointerId = e.pointerId;
      this.dragOrbit = isTouch ? this._touchOrbit : (e.button === 1 || (e.button === 0 && e.shiftKey));
      this.dragIsTouch = isTouch;
      this.dragMoved = false;
      this.dragStartScreen = { x, y };
      this.dragLastScreen = { x, y };
      this.dragLastWorld = this._unprojectDragPlane(x, y);
      if (this.canvas) this.canvas.style.cursor = 'grabbing';
    }
  }

  _handlePointerMove(e) {
    if (!this.canvas) return;
    const { x, y } = this._getCanvasCoords(e);
    const inside = e.target === this.canvas && x >= 0 && x <= this.width && y >= 0 && y <= this.height;

    if (this._pointers.has(e.pointerId)) {
      this._pointers.set(e.pointerId, { x, y, type: e.pointerType || 'mouse' });
    }

    if (this._pinch && this._pointers.size >= 2) {
      const cur = this._pinchMetrics();
      if (!cur) return;
      const prev = this._pinch;
      this._hoverAnchor = null;

      // 1. Pinch zoom anchored at finger midpoint
      const scale = clamp(cur.dist / Math.max(12, prev.dist), 0.72, 1.38);
      const beforeMid = this._unprojectTerrain(cur.midX, cur.midY);
      if (Math.abs(scale - 1) > 0.002) {
        this.zoomBy(scale, beforeMid ? { ...beforeMid, sx: cur.midX, sy: cur.midY } : null);
      }

      // 2. Two-finger twist yaw rotation (clockwise twist = positive dAng = positive yawDeg)
      const rawAng = cur.ang - prev.ang;
      const dAng = Math.atan2(Math.sin(rawAng), Math.cos(rawAng));
      prev.twistAccum += dAng;
      if (!prev.twistUnlocked && Math.abs(prev.twistAccum) > 0.045) {
        prev.twistUnlocked = true;
        this.rotateBy(prev.twistAccum * 180 / Math.PI);
      } else if (prev.twistUnlocked) {
        this.rotateBy(dAng * 180 / Math.PI);
      }

      // 3. Two-finger vertical drag tilts pitch smoothly when not zooming rapidly
      const dmy = cur.midY - prev.midY;
      if (Math.abs(Math.log(scale)) < 0.045 && Math.abs(dmy) > 0.25) {
        this._cam.targetPitchDeg = clamp(this._cam.targetPitchDeg + dmy * 0.16, TILTED_PITCH, STRATEGIC_PITCH);
      }

      prev.dist = cur.dist;
      prev.ang = cur.ang;
      prev.midX = cur.midX;
      prev.midY = cur.midY;
      this.mouseX = cur.midX;
      this.mouseY = cur.midY;
      return;
    }

    if (this.isDragging) {
      if (this._activePointerId !== null && e.pointerId !== this._activePointerId) return;
      const dist = Math.hypot(x - this.dragStartScreen.x, y - this.dragStartScreen.y);
      if (dist > (this.dragIsTouch ? 7 : 5)) this.dragMoved = true;

      if (this.dragMoved) {
        this._hoverAnchor = null;
        if (this.dragOrbit) {
          const sx = x - (this.dragLastScreen?.x ?? x);
          const sy = y - (this.dragLastScreen?.y ?? y);
          this.rotateBy(sx * .24);
          this._cam.targetPitchDeg = clamp(this._cam.targetPitchDeg + sy * 0.16, TILTED_PITCH, STRATEGIC_PITCH);
        } else {
          const curWorld = this._unprojectDragPlane(x, y);
          if (curWorld && this.dragLastWorld) {
            const dx = this.dragLastWorld.x - curWorld.x;
            const dy = this.dragLastWorld.y - curWorld.y;
            const maxStep = 140 / Math.max(0.4, this._cam.zoom);
            const cdx = clamp(dx, -maxStep, maxStep);
            const cdy = clamp(dy, -maxStep, maxStep);
            this._cam.x += cdx;
            this._cam.y += cdy;
            this._cam.targetX += cdx;
            this._cam.targetY += cdy;
            this._clampCameraTargets();
            if (this.map3d && this.map3d.ready) {
              this.map3d.updateCamera(this._cam.x, this._cam.y, this._cam.zoom, this._cam.pitchDeg, this._cam.yawDeg);
            }
            this.dragLastWorld = this._unprojectDragPlane(x, y);
          }
        }
      }
      this.dragLastScreen = { x, y };
      this.mouseX = x;
      this.mouseY = y;
      return;
    }

    if (e.pointerType === 'touch') return;
    this.pointerInside = inside;
    if (!inside) {
      if (this.hoveredProvinceId !== null || this.hoveredArmyId !== null || this.hoveredLandmarkId !== null) {
        this.hoveredProvinceId = null;
        this.hoveredArmyId = null;
        this.hoveredLandmarkId = null;
        this.callbacks.onHoverProvince?.(null);
      }
      return;
    }

    this.mouseX = x;
    this.mouseY = y;
    this._refreshHover();
  }

  _refreshHover() {
    this._lastHoverRefreshAt = performance.now();
    const x = this.mouseX, y = this.mouseY;
    const anchor = this._hoverAnchor;
    if (anchor) {
      const at = this._project(anchor.prov.x, anchor.prov.y);
      if (x < anchor.x || x >= anchor.x + anchor.w || y < anchor.y || y >= anchor.y + anchor.h ||
          Math.abs(at.x - anchor.sx) + Math.abs(at.y - anchor.sy) > 1) this._hoverAnchor = null;
    }
    const hoveredArmy = this._pickArmyAtScreen(x, y);
    const prov = hoveredArmy ? (this._byId.get(hoveredArmy.provinceId) || this._pickProvinceAtScreen(x, y)) : this._pickProvinceAtScreen(x, y);
    const nextId = prov ? prov.id : null;
    const nextArmyId = hoveredArmy ? hoveredArmy.id : null;
    let nextLandmarkId = null;
    if (!nextArmyId && prov && (prov.poi || this._homes.has(prov.id))) {
      const anchorTile = getStructureAnchor(this.state?.map, prov) || prov;
      nextLandmarkId = anchorTile.id;
    }
    // A compact badge can expand in another direction when neighbouring plates
    // block it. Keep its original target until the pointer or camera leaves.
    if (prov && !this._hoverAnchor) {
      const label = this._mapLabels?.find(b => b.prov === prov &&
        x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h);
      if (label) {
        const at = this._project(prov.x, prov.y);
        this._hoverAnchor = { ...label, sx: at.x, sy: at.y };
      }
    }
    this.hoveredArmyId = nextArmyId;
    this.hoveredLandmarkId = nextLandmarkId;
    if (nextId !== this.hoveredProvinceId) {
      this.hoveredProvinceId = nextId;
      this.callbacks.onHoverProvince?.(nextId);
    }

    if (this.rallyPreviewFromProvId !== null) {
      this.canvas.style.cursor = 'crosshair';
    } else {
      this.canvas.style.cursor = hoveredArmy || nextLandmarkId != null || prov?.passable ? 'pointer' : 'grab';
    }
  }

  _handlePointerUp(e) {
    this._pointers.delete(e.pointerId);
    if (this.canvas?.hasPointerCapture?.(e.pointerId)) {
      try { this.canvas.releasePointerCapture(e.pointerId); } catch (_) {}
    }

    if (this._pinch) {
      if (this._pointers.size >= 2) {
        const m = this._pinchMetrics();
        this._pinch = m ? { ...m, twistUnlocked: this._pinch.twistUnlocked, twistAccum: 0 } : null;
        return;
      }
      this._pinch = null;
      if (this._pointers.size === 1) {
        // Seamless 2→1 handoff with dragMoved=true so lifting a finger never snaps or selects.
        const [remId, rem] = this._pointers.entries().next().value;
        this.isDragging = true;
        this._activePointerId = remId;
        this.dragIsTouch = rem.type === 'touch';
        this.dragOrbit = this.dragIsTouch ? this._touchOrbit : false;
        this.dragMoved = true;
        this.dragStartScreen = { x: rem.x, y: rem.y };
        this.dragLastScreen = { x: rem.x, y: rem.y };
        this.dragLastWorld = this._unprojectDragPlane(rem.x, rem.y);
        return;
      }
      if (this.canvas) {
        this.canvas.style.cursor =
          this.rallyPreviewFromProvId !== null ? 'crosshair' : 'grab';
      }
      return;
    }

    if (!this.isDragging) return;
    if (this._activePointerId !== null && e.pointerId !== this._activePointerId) return;
    const wasMoved = this.dragMoved;
    const wasTouch = this.dragIsTouch;
    this.isDragging = false;
    this._activePointerId = null;
    this.dragOrbit = false;
    this.dragIsTouch = false;
    this.dragMoved = false;
    this.dragLastScreen = null;
    this.dragLastWorld = null;

    if (this.canvas) {
      this.canvas.style.cursor =
        this.rallyPreviewFromProvId !== null ? 'crosshair' : 'grab';
    }

    if (wasMoved || e.type === 'pointercancel' || (!wasTouch && e.button !== 0)) return;
    const { x, y } = this._getCanvasCoords(e);
    if (x < 0 || x > this.width || y < 0 || y > this.height) return;

    const clickedArmy = this._pickArmyAtScreen(x, y);
    if (clickedArmy && this.rallyPreviewFromProvId === null) {
      if (clickedArmy.nationId === this.state.playerNationId) {
        this.callbacks.onSelectArmy?.(clickedArmy.id, clickedArmy.provinceId);
      } else this.callbacks.onSelectProvince?.(clickedArmy.provinceId);
      return;
    }
    const prov = this._pickProvinceAtScreen(x, y);
    if (this.rallyPreviewFromProvId !== null && !prov?.passable) return;
    this.callbacks.onSelectProvince?.(prov?.passable || this._homes.has(prov?.id) ? prov.id : null);
  }

  _handlePointerLeave() {
    this.pointerInside = false;
    this._hoverAnchor = null;
    this.hoveredArmyId = null;
    this.hoveredLandmarkId = null;
    if (!this.isDragging && this.hoveredProvinceId !== null) {
      this.hoveredProvinceId = null;
      this.callbacks.onHoverProvince?.(null);
    }
  }

  _handleWheel(e) {
    e.preventDefault();
    const { x, y } = this._getCanvasCoords(e);
    const now = performance.now();
    // Normalize deltaY across pixel, line, and page modes
    const modeScale = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? 240 : 1;
    const rawDy = (Number(e.deltaY) || 0) * modeScale;
    if (rawDy === 0) return;

    // Proportional exponential zoom: gentle on macOS trackpad pinch (ctrlKey) & smooth scroll,
    // crisp on discrete mouse-wheel notches.
    let factor;
    if (e.ctrlKey) {
      // MacBook / trackpad pinch gesture fires rapid fractional wheel events with ctrlKey=true
      factor = Math.exp(-clamp(rawDy, -40, 40) * 0.0055);
    } else if (e.deltaMode === 0 && Math.abs(rawDy) < 48) {
      // Smooth two-finger trackpad scroll
      factor = Math.exp(-rawDy * 0.0022);
    } else {
      // Standard mouse wheel detent
      factor = Math.exp(-clamp(rawDy, -120, 120) * 0.0014);
    }
    factor = clamp(factor, 0.84, 1.18);

    // Reuse terrain unproject anchor during rapid continuous pinch/wheel bursts at same cursor point
    let anchor = null;
    if (this._zoomAnchor && (now - this._lastWheelAt) < 160 &&
        Math.hypot(x - this._lastWheelX, y - this._lastWheelY) < 4) {
      anchor = { ...this._zoomAnchor, sx: x, sy: y };
    } else {
      const before = this._unprojectTerrain(x, y);
      if (before) anchor = { ...before, sx: x, sy: y };
    }
    this._lastWheelAt = now;
    this._lastWheelX = x;
    this._lastWheelY = y;
    this.zoomBy(factor, anchor);
  }

  _handleContextMenu(e) {
    e.preventDefault();
    const { x, y } = this._getCanvasCoords(e);
    const activeArmy = this._getActivePlayerArmy();
    const playerId = this.state?.playerNationId;

    // Right-clicking a visible enemy army (or its tile) issues Follow & Attack (Intercept)!
    if (activeArmy) {
      const pickedArmy = this._pickArmyAtScreen(x, y);
      if (pickedArmy && pickedArmy.alive && pickedArmy.nationId !== playerId && !pickedArmy.hidden && pickedArmy.stance !== 'hide') {
        if (this.callbacks.onInterceptArmy) {
          this.callbacks.onInterceptArmy(activeArmy.id, pickedArmy.id);
          return;
        }
      }
    }

    const prov = this._pickProvinceAtScreen(x, y);
    if (!prov) return;

    if (activeArmy && this.callbacks.onInterceptArmy) {
      const anchor = getStructureAnchor(this.state.map, prov);
      const sTiles = new Set(anchor?.structureTiles || [prov.id]);
      const enemyOnTile = this.state.armies.find(
        (a) => a.alive && a.nationId !== playerId && !a.hidden && a.stance !== 'hide' && sTiles.has(a.provinceId)
      );
      if (enemyOnTile) {
        this.callbacks.onInterceptArmy(activeArmy.id, enemyOnTile.id);
        return;
      }
    }

    if (!this.callbacks.onRightClickProvince && this.callbacks.onIssueMove) {
      if (activeArmy) this.callbacks.onIssueMove(activeArmy.id, prov.id);
      return;
    }
    this.callbacks.onRightClickProvince?.(prov.id);
  }

  _isCampaignInteractive() {
    if (typeof document === 'undefined') return false;
    const camp = document.getElementById('screen-campaign');
    if (camp && camp.classList.contains('hidden')) return false;
    const modal = document.getElementById('modal-backdrop');
    if (modal && !modal.classList.contains('hidden')) return false;
    const el = document.activeElement;
    if (el) {
      const tag = el.tagName?.toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return false;
    }
    return true;
  }

  _handleKeyDown(e) {
    if (!this._isCampaignInteractive()) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      this.keysDown.add(k);
    }
  }

  _handleKeyUp(e) {
    this.keysDown.delete(e.key.toLowerCase());
  }

  // -------------------------------------------------------------------------
  // Main Animation & Render Loop
  // -------------------------------------------------------------------------

  _loop(now) {
    if (this._destroyed) return;
    const dt = clamp((now - this._lastTime) / 1000, 0.001, 0.08);
    this._lastTime = now;
    const timeSec = (now - this._startTime) / 1000;

    if (this.state && this.canvas?.clientWidth && !document.hidden) {
      this._updateCamera(dt);
      const c = this._cam;
      const moving = this.dragMoved || this.keysDown.size > 0 ||
        Math.abs(c.x - c.targetX) + Math.abs(c.y - c.targetY) > .3 ||
        Math.abs(c.zoom - c.targetZoom) > .001 || Math.abs(c.pitchDeg - c.targetPitchDeg) > .04 ||
        Math.abs(c.yawDeg - c.targetYawDeg) > .04;
      this._moving = moving;
      if (this.map3d?.ready && this._resolutionScale !== 1) {
        // Always keep crisp full resolution — never blur or reallocate WebGL buffers while zooming/panning!
        this.map3d.resize(this.width, this.height, Math.min(this.dpr, 2));
        this._resolutionScale = 1;
        this._lastTerrainFrame = -Infinity;
      }
      this._renderFrame(timeSec);
    }

    this._rafId = requestAnimationFrame((t) => this._loop(t));
  }

  _updateCamera(dt) {
    if (this.keysDown.size > 0 && this._isCampaignInteractive()) {
      const panSpeed = (620 / Math.max(0.42, this._cam.zoom)) * dt;
      const yawRad = (this._cam.yawDeg * Math.PI) / 180;
      let fwd = 0;
      let right = 0;
      if (this.keysDown.has('w') || this.keysDown.has('arrowup')) fwd += 1;
      if (this.keysDown.has('s') || this.keysDown.has('arrowdown')) fwd -= 1;
      if (this.keysDown.has('d') || this.keysDown.has('arrowright')) right += 1;
      if (this.keysDown.has('a') || this.keysDown.has('arrowleft')) right -= 1;

      if (fwd !== 0 || right !== 0) {
        this._zoomAnchor = null;
        const len = Math.hypot(fwd, right) || 1;
        fwd /= len;
        right /= len;
        const dx = (right * Math.cos(yawRad) - fwd * Math.sin(yawRad)) * panSpeed;
        const dy = (-right * Math.sin(yawRad) - fwd * Math.cos(yawRad)) * panSpeed;
        this._cam.targetX += dx;
        this._cam.targetY += dy;
        this._clampCameraTargets();
      }
      if (this.keysDown.has('q')) {
        this.rotateBy(-44 * dt);
      }
      if (this.keysDown.has('e')) {
        this.rotateBy(44 * dt);
      }
    }

    const k = 1 - Math.exp(-11.5 * dt);
    this._cam.x = lerp(this._cam.x, this._cam.targetX, k);
    this._cam.y = lerp(this._cam.y, this._cam.targetY, k);
    this._cam.zoom = lerp(this._cam.zoom, this._cam.targetZoom, k);
    this._cam.pitchDeg = lerp(this._cam.pitchDeg, this._cam.targetPitchDeg, k);
    this._cam.yawDeg = lerp(this._cam.yawDeg, this._cam.targetYawDeg, k);
    const anchor = this._zoomAnchor;
    if (anchor && this.map3d?.ready) {
      const cam = this._cam;
      if (Math.abs(cam.zoom - cam.targetZoom) < .0001) {
        cam.zoom = cam.targetZoom;
        this._zoomAnchor = null;
      }
      this.map3d.updateCamera(cam.x, cam.y, cam.zoom, cam.pitchDeg, cam.yawDeg);
      const now = this.map3d.unprojectToPlane(anchor.sx, anchor.sy, anchor.elev);
      if (now) {
        cam.targetX = cam.x + anchor.x - now.x;
        cam.targetY = cam.y + anchor.y - now.y;
        this._clampCameraTargets();
        cam.x = cam.targetX;
        cam.y = cam.targetY;
      }
    }
  }

  _renderFrame(timeSec) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const provinces = this._getProvinces();
    const { army: activeArmy, friendlyIds, hostileIds } = this._getReachableSets(provinces);
    const selectedId = activeArmy?.provinceId ?? this.selectedProvinceId;
    const {caps, traits} = this._reach;
    if (this._crossings?.id !== selectedId || this._crossings?.traits !== traits) {
      this._crossings = { id:selectedId, traits, steps:selectedId == null ? [] :
        getNeighborCrossability(this.state.map,selectedId,caps) };
    }

    // 1. Render WebGL2 3D Sculpted Terrain & Water Layer
    let rendered3D = false;
    const hoverTile = this.hoveredProvinceId != null ? this._byId.get(this.hoveredProvinceId) : null;
    const hoveredArmyForm = this.hoveredArmyId != null ? this._formations.get(this.hoveredArmyId) : null;
    const hoverChanged =
      this._lastRenderedHoverId !== this.hoveredProvinceId ||
      this._lastRenderedHoverArmyId !== this.hoveredArmyId ||
      this._lastRenderedHoverLandmarkId !== this.hoveredLandmarkId;
    const hoverAnimated = Boolean(hoveredArmyForm || this.hoveredLandmarkId != null);
    const camSig = `${this._cam.x.toFixed(2)}|${this._cam.y.toFixed(2)}|${this._cam.zoom.toFixed(4)}|${this._cam.pitchDeg.toFixed(2)}|${this._cam.yawDeg.toFixed(2)}|${[...this.selectedArmyIds]}|${this.moveModeArmyId ?? ''}`;
    const camChanged = camSig !== this._lastRenderedCamSig;
    if (this.map3d && this.map3d.ready && provinces.length > 0) {
      this.map3d.updateCamera(this._cam.x, this._cam.y, this._cam.zoom, this._cam.pitchDeg, this._cam.yawDeg);
      const oldMask = this.map3d.lastMask;
      this.map3d.updateHighlights(provinces, {
        selectedId,
        friendlyIds, hostileIds, crossings:this._crossings.steps,
      });
      const idleCadence = hoverAnimated ? 1 / 30 : 1 / 24;
      if (this._moving === false && !camChanged && !hoverChanged && oldMask === this.map3d.lastMask && timeSec - this._lastTerrainFrame < idleCadence) {
        rendered3D = true;
      } else {
        rendered3D = this.map3d.render(
          timeSec,
          this._formations.get(this.selectedArmyId ?? this.moveModeArmyId),
          hoverTile,
          hoveredArmyForm,
          this.hoveredLandmarkId
        );
        this._lastTerrainFrame = timeSec;
        this._lastRenderedCamSig = camSig;
        this._lastRenderedHoverId = this.hoveredProvinceId;
        this._lastRenderedHoverArmyId = this.hoveredArmyId;
        this._lastRenderedHoverLandmarkId = this.hoveredLandmarkId;
      }
    }

    // 2. Prepare the transparent UI and fallback layer.
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, this.width, this.height);

    if (!rendered3D) {
      this._renderFallback25D(ctx, provinces, friendlyIds, hostileIds, timeSec);
    }

    if (provinces.length === 0) {
      ctx.restore();
      return;
    }

    const byId = this._byId;
    if (!rendered3D) this._drawEdgeVignette(ctx);

    // 5. Draw Planned movement, reactive pursuit arrows, and next-turn continuation
    this._drawMarchOrders(ctx, byId, activeArmy, friendlyIds, hostileIds);

    // 6. Project world-space formations for picking, badges and fallback art.
    this.armyHitboxes.length = this.provinceHitboxes.length = this._provinceCenters.length = 0;
    this._renderDepthSortedBillboards(ctx, provinces, timeSec, rendered3D);

    // Throttle expensive hover ray-marching during active camera motion, refresh immediately when settled
    if (this.pointerInside && !this.isDragging) {
      if (this._moving) {
        if (performance.now() - this._lastHoverRefreshAt > 65) this._refreshHover();
      } else if (this._wasMoving) {
        this._refreshHover();
      }
    }
    this._wasMoving = this._moving;

    // 8. Instant Crisp Obsidian Hover Tooltip
    if (this.hoveredProvinceId !== null && !this.isDragging && this.pointerInside) {
      const hoveredProv = byId.get(this.hoveredProvinceId);
      if (hoveredProv) {
        this._drawHoverTooltip(ctx, hoveredProv, activeArmy, friendlyIds, hostileIds);
      }
    }

    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // Canvas2D 2.5D Tilted Fallback Renderer (Only when WebGL2 is unavailable)
  // -------------------------------------------------------------------------

  _renderFallback25D(ctx, provinces, friendlyIds, hostileIds, timeSec) {
    const bg = ctx.createLinearGradient(0, 0, 0, this.height);
    bg.addColorStop(0, '#0c131d');
    bg.addColorStop(0.5, '#0b1824');
    bg.addColorStop(1, '#081018');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.width, this.height);

    const map = this._getMap();
    const terrainColors = {
      plains: '#5a583f', forest: '#344732', highlands: '#5b5856',
      swamp: '#354034', wastes: '#4b362e', tundra: '#6b7780',
      desert: '#89734f', coast: '#525b52', peak: '#555966', river:'#245266', ford:'#245266',
    };

    const key = this.lens === 'dominion' ? 'dominantNationId' : 'ownerId';
    for (const p of provinces) {
      if (p.isSea) continue;
      const pts = tileCorners(p, map.tileSize).map((pt) => this._project(pt.x, pt.y, 0));
      ctx.beginPath();
      pts.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
      ctx.closePath();
      ctx.fillStyle = terrainColors[p.terrain] || '#55523e';
      ctx.fill();

      const owner = this._getNation(p[key]);
      if (owner) {
        ctx.fillStyle = rgba(owner.color, 0.16);
        ctx.fill();

      }
      ctx.strokeStyle = owner ? 'rgba(18,15,12,.27)' : 'rgba(18,15,12,.65)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      if (p.isBridge) {
        const ax = p.bridgeAxis === 'x' ? 1 : 0;
        const a = this._project(p.x-ax*map.tileSize/2,p.y-(1-ax)*map.tileSize/2);
        const b = this._project(p.x+ax*map.tileSize/2,p.y+(1-ax)*map.tileSize/2);
        ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y);
        ctx.lineWidth = 24*this.cam.zoom; ctx.strokeStyle = '#362e24'; ctx.stroke();
        ctx.lineWidth = 17*this.cam.zoom; ctx.strokeStyle = '#ac9e85'; ctx.stroke();
      }
      if (p.zoneId != null) {
        ctx.beginPath();
        for (const [i,dx,dy] of [[1,1,0],[2,0,1]]) {
          const q = tileAt(map,p.col+dx,p.row+dy);
          if (q?.zoneId == null || q.zoneId === p.zoneId) continue;
          ctx.moveTo(pts[i].x,pts[i].y); ctx.lineTo(pts[i+1].x,pts[i+1].y);
        }
        ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(216,201,154,.44)'; ctx.stroke();
      }

      if (hostileIds.has(p.id) || friendlyIds.has(p.id) || p.id === this.selectedProvinceId) {
        const pulse = 0.55 + 0.25 * Math.sin(timeSec * 4);
        ctx.strokeStyle = p.id === this.selectedProvinceId
          ? `rgba(235, 195, 92, ${pulse + 0.2})`
          : hostileIds.has(p.id)
          ? `rgba(218, 62, 54, ${pulse})`
          : `rgba(216, 178, 78, ${pulse})`;
        ctx.lineWidth = 2.6;
        ctx.stroke();
      }
    }

    for (const p of provinces) {
      const owner = this._getNation(p[key]);
      if (!owner) continue;
      const player = p[key] === this.state.playerNationId;
      const edges = frontierMask(map, p, key);
      const corners = tileCorners(p, map.tileSize).map(pt => this._project(pt.x, pt.y));
      ctx.save();
      ctx.beginPath();
      corners.forEach(({x,y},i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
      ctx.closePath();
      ctx.clip();
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = corners[i], b = corners[(i + 1) % 4];
        if (edges & (16 << i)) { ctx.moveTo(b.x,b.y); ctx.lineTo(b.x,b.y); }
        if (!(edges & (1 << i))) continue;
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
      }
      const width = clamp(5*this.cam.zoom,2.5,6);
      for (const [weight, color] of [[4,rgba(owner.color,.32)],[2,'#1a160f'],[1.55,owner.color],
        [.94,player ? '#ffd575' : owner.secondaryColor],[.38,'#171310']]) {
        ctx.strokeStyle = color;
        ctx.lineWidth = width*weight;
        ctx.stroke();
      }
      ctx.restore();
    }
    for (const [id,home] of this._homes) {
      const tile = provinces[id];
      if (!tile || this._sight[id] === UNSEEN) continue;
      const {x,y,scale} = this._project(tile.x,tile.y-map.tileSize*.075);
      const r = scale * (home.cleared ? 7 : 13);
      ctx.beginPath();
      ctx.moveTo(x-r,y);
      ctx.lineTo(x-r*.22,y-r);
      ctx.lineTo(x+r*.22,y-r*.41);
      ctx.lineTo(x+r*.53,y-r*.62);
      ctx.lineTo(x+r,y);
      ctx.closePath();
      ctx.fillStyle = '#291f19';
      ctx.fill();
      ctx.strokeStyle = home.cleared ? '#706960' : '#ceae76';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }

  _drawRallyRoutes(ctx, provinces, byId, timeSec) {
    const playerId = this.state?.playerNationId;
    ctx.save();
    for (const p of provinces) {
      if (p.ownerId !== playerId || p.rallyTargetProvinceId === null || p.rallyTargetProvinceId === undefined) continue;
      const target = byId.get(p.rallyTargetProvinceId);
      if (!target) continue;
      this._draw3DParabolicArc(ctx, p, target, {
        color: '#d8b464',
        glow: 'rgba(216, 180, 100, 0.35)',
        dashed: true,
        width: 2.2,
        arcHeight: 46,
        timeSec,
      });
    }

    if (this.rallyPreviewFromProvId !== null && this.hoveredProvinceId !== null) {
      const src = byId.get(this.rallyPreviewFromProvId);
      const dst = byId.get(this.hoveredProvinceId);
      if (src && dst && src.id !== dst.id) {
        this._draw3DParabolicArc(ctx, src, dst, {
          color: '#f0cf7b',
          glow: 'rgba(240, 207, 123, 0.5)',
          dashed: true,
          width: 2.8,
          arcHeight: 58,
          timeSec,
          pillText: 'Auto-Reinforce Rally',
          pillColor: '#e2bd66',
        });
      }
    }
    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // March orders. One tapered ribbon lies on the relief for each order: the solid
  // blade is this turn, chevrons carry on to a later goal. A hovered alternative
  // is a separate ghost, so the standing order never moves until it is replaced.
  _drawMarchOrders(ctx, byId, activeArmy, friendlyIds, hostileIds) {
    this._turnMarkers = [];
    this._orderRoutes = [];
    this._previewGoal = null;
    const playerId = this.state?.playerNationId;
    const map = this.state.map;
    const point = id => structureCenter(getStructureAnchor(map, id), map.tileSize);

    for (const army of this.state.armies) {
      if (!army.alive || army.nationId !== playerId) continue;
      const selected = activeArmy === army;
      const form = this._formations.get(army.id);
      const start = form ? { x: form.x, y: form.z } : point(army.provinceId);
      const trace = (path, end, quarry, style) => {
        const pts = [start, ...path.map(point)];
        // Walk beside the standing order wherever the two share ground.
        const lane = style.beside ? map.tileSize * .24 : 0;
        if (lane) for (let i = 0; i < path.length; i++) {
          const at = style.beside.indexOf(path[i]);
          if (at < 0 || (i === path.length - 1 && at === style.beside.length - 1)) continue;
          const a = pts[i], b = point(path[i + 1] ?? path[i]), len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
          pts[i + 1] = { x: pts[i + 1].x - (b.y - a.y) / len * lane, y: pts[i + 1].y + (b.x - a.x) / len * lane };
        }
        const quarryForm = quarry && this._formations.get(quarry.id);
        if (quarryForm) pts[pts.length - 1] = { x: quarryForm.x, y: quarryForm.z };
        this._orderRoutes.push({ armyId: army.id, preview: Boolean(style.preview), goal: path.at(-1) });
        this._drawRoute(ctx, pts, end, style);
      };

      const quarry = army.interceptArmyId
        ? this.state.armies.find(e => e.id === army.interceptArmyId && canSeeArmy(this.state, e))
        : null;
      let path = army.movePath;
      if (quarry && path?.at(-1) !== quarry.provinceId) {
        path = gridPath(map, army.provinceId, quarry.provinceId, { stops: this._reach?.stops, caps: army.capabilities }) || path;
      }

      const target = selected && byId.get(this.hoveredProvinceId);
      if (target && target.id !== army.provinceId && canEnterTile(target, this._reach.caps)) {
        const enemy = this.state.armies.find(e => e.nationId !== playerId && e.provinceId === target.id && canSeeArmy(this.state, e));
        if (enemy ? enemy.id !== army.interceptArmyId : target.id !== path?.at(-1)) {
          const reach = this._reach;
          if (reach.previewId !== target.id) {
            const thisTurn = friendlyIds.has(target.id) || hostileIds.has(target.id);
            reach.previewId = target.id;
            reach.preview = gridPath(map, army.provinceId, target.id,
              { stops: reach.stops, caps: reach.caps, budget: thisTurn ? army.movePoints : Infinity });
            reach.previewEnd = reach.preview ?
              turnPath(map, { ...army, movePath: reach.preview }, reach.stops, reach.caps).length : 0;
            reach.previewTurns = thisTurn ? 1 :
              marchTurns(map, { ...army, movePath: reach.preview || [] }, reach.stops, reach.caps);
          }
          if (reach.preview?.length) {
            trace(reach.preview, reach.previewEnd, enemy, {
              preview: true, beside: path, selected, color: enemy || hostileIds.has(target.id) ? '#e8917c' : '#e9ddc0',
            });
            this._previewGoal = target;
          }
        }
      }

      if (!path?.length) continue;
      const end = Math.max(1, army.plannedTurnPath?.length ||
        turnPath(map, { ...army, movePath: path }, this._reach?.stops, army.capabilities).length);
      const stop = byId.get(path[Math.min(end, path.length) - 1]);
      if (!stop) continue;
      const battle = meetsResistance(stop, this.state);
      const goal = byId.get(path.at(-1));
      const goalBattle = goal === stop ? battle : meetsResistance(goal, this.state);
      const isPursuit = Boolean(quarry);
      const color = isPursuit ? '#c93a35' : army.stance === 'sneak' ? '#86b4c4' :
        goalBattle ? '#cf6236' : '#dfb75c';
      trace(path, end, quarry, { selected, color });
      this._turnMarkers.push({ tile: stop, selected, battle, isPursuit, color, pursuitName: quarry?.name,
        turns: end < path.length ? 0 : 1 });
      if (goal !== stop && selected) {
        this._turnMarkers.push({ tile: goal, selected, battle: goalBattle, future: true, isPursuit, color, pursuitName: quarry?.name,
          arrives: marchTurns(map, army, this._reach?.stops, army.capabilities) });
      }
    }
  }

  // `end` is how many legs are walked this turn. Offsets are taken on the ground
  // plane and then projected, so the ribbon foreshortens with the land beneath it.
  _drawRoute(ctx, pts, end, { color, selected, preview }) {
    const tile = this.state.map.tileSize;
    const curve = [{ ...pts[0], d: 0 }];
    let split = 0;
    const push = (x, y) => {
      const last = curve.at(-1), d = Math.hypot(x - last.x, y - last.y);
      if (d > .01) curve.push({ x, y, d: last.d + d });
    };
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1];
      const from = i === 1 ? a : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const to = c ? { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 } : b;
      for (let k = 1; k <= 8; k++) {
        const t = k / 8, u = 1 - t;
        push(u * u * from.x + 2 * u * t * b.x + t * t * to.x, u * u * from.y + 2 * u * t * b.y + t * t * to.y);
        if (i === end && (c ? k === 4 : k === 8)) split = curve.at(-1).d;
      }
    }
    const total = curve.at(-1).d;
    if (!split || end >= pts.length - 1) split = total;
    let cursor = 1;
    const at = d => {
      d = clamp(d, 0, total);
      while (cursor > 1 && curve[cursor - 1].d > d) cursor--;
      while (cursor < curve.length - 1 && curve[cursor].d < d) cursor++;
      const a = curve[cursor - 1], b = curve[cursor], t = (d - a.d) / (b.d - a.d), len = b.d - a.d;
      return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), tx: (b.x - a.x) / len, ty: (b.y - a.y) / len };
    };
    const edge = (d, side) => {
      const p = at(d);
      return this._project(p.x - p.ty * side, p.y + p.tx * side, 3);
    };

    const mid = at(split / 2), scale = this._project(mid.x, mid.y).scale || 1;
    const half = Math.max(tile * .075, 2.6 / scale) * (selected || preview ? 1 : .8);
    const headLen = Math.min(half * 4.6, split * .5), headHalf = half * 2.5;
    const tail = Math.min(tile * .3, split * .22), tip = split - (split === total ? tile * .1 : 0);
    const neck = tip - headLen;
    const left = [], right = [];
    const steps = Math.max(5, Math.ceil((neck - tail) / (tile * .16)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, d = lerp(tail, neck, t);
      const w = half * (.22 + .78 * Math.min(1, t * 1.5) ** .8);
      left.push(edge(d, w));
      right.push(edge(d, -w));
    }
    const barb = neck - headLen * .22;
    const outline = [...left, edge(barb, headHalf), edge(tip, 0), edge(barb, -headHalf), ...right.reverse()];

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.globalAlpha = preview ? .92 : selected ? 1 : .74;
    const shape = (list, close = true) => {
      ctx.beginPath();
      list.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
      if (close) ctx.closePath();
    };
    // Later turns: shallow chevrons pressed into the ground.
    if (split < total) {
      const gap = Math.max(tile * .3, 11 / scale), size = half * 1.55;
      for (let d = split + gap * .8; d < total - tile * .12; d += gap) {
        const tipPoint = edge(d, 0);
        if (!tipPoint.visible) continue;
        shape([edge(d - size * .9, size), tipPoint, edge(d - size * .9, -size)], false);
        ctx.strokeStyle = 'rgba(17,12,8,.82)'; ctx.lineWidth = clamp(half * scale * 1.05, 4, 8); ctx.stroke();
        ctx.strokeStyle = color; ctx.lineWidth = clamp(half * scale * .5, 1.8, 4); ctx.stroke();
      }
    }
    if (!outline.some(p => p.visible)) { ctx.restore(); return; }
    shape(outline);
    if (preview) {
      ctx.strokeStyle = 'rgba(17,12,8,.8)'; ctx.lineWidth = 4.2; ctx.stroke();
      ctx.fillStyle = rgba(color, .2); ctx.fill();
      ctx.strokeStyle = color; ctx.lineWidth = 1.7; ctx.stroke();
    } else {
      const p0 = outline[0], p1 = outline[left.length + 1];
      const paint = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
      const [r, g, b] = parseHex(color), shade = k => `rgb(${r * k | 0},${g * k | 0},${b * k | 0})`;
      paint.addColorStop(0, shade(.5));
      paint.addColorStop(.55, shade(.88));
      paint.addColorStop(1, color);
      ctx.strokeStyle = 'rgba(15,10,7,.92)'; ctx.lineWidth = selected ? 4.4 : 3.4; ctx.stroke();
      ctx.fillStyle = paint; ctx.fill();
      // A lit upper lip gives the blade weight without a glow.
      shape([...left, edge(barb, headHalf), edge(tip, 0)], false);
      ctx.strokeStyle = 'rgba(255,240,208,.5)'; ctx.lineWidth = 1.1; ctx.stroke();
    }
    ctx.restore();
  }

  // Four worn corner marks frame the destination tile. Words appear only when
  // there is something to decide: a fight, a pursuit or a march of several turns.
  _drawTurnMarkers(ctx) {
    const tileSize = this.state.map.tileSize;
    for (const { tile, selected, battle, future, isPursuit, pursuitName, color, turns, arrives } of this._turnMarkers) {
      const p = this._project(tile.x, tile.y, 3);
      if (!p.visible) continue;
      ctx.save();
      ctx.globalAlpha = selected ? 1 : .7;
      if (selected && (future || turns === 1)) {
        const r = tileSize * .45, arm = tileSize * .15;
        ctx.lineCap = ctx.lineJoin = 'round';
        ctx.beginPath();
        for (const [sx, sy] of [[-1,-1],[1,-1],[1,1],[-1,1]]) {
          const a = this._project(tile.x + sx * (r - arm), tile.y + sy * r, 3);
          const c = this._project(tile.x + sx * r, tile.y + sy * r, 3);
          const b = this._project(tile.x + sx * r, tile.y + sy * (r - arm), 3);
          ctx.moveTo(a.x, a.y); ctx.lineTo(c.x, c.y); ctx.lineTo(b.x, b.y);
        }
        ctx.strokeStyle = 'rgba(15,10,7,.9)'; ctx.lineWidth = 5; ctx.stroke();
        ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
      }
      const label = isPursuit && (future || turns === 1) ? `Pursue ${pursuitName || 'host'}` :
        (battle ? 'Battle' : !future && turns === 0 ? 'Turn end' : '') || (arrives > 1 ? `${arrives} turns` : '');
      if (!label || (!selected && !battle && !isPursuit)) { ctx.restore(); continue; }
      ctx.translate(Math.round(p.x), Math.round(p.y));
      ctx.font = '600 12px "Alegreya Sans", system-ui, sans-serif';
      const icon = battle || isPursuit ? 19 : 0;
      const w = selected ? Math.ceil(ctx.measureText(label).width) + 16 + icon : 24;
      const top = this._anchors.get(tile.id)?.top ?? p.y - 12;
      const above = Math.min(-29, top - p.y - 19);
      const side = w/2 + Math.max(21, 42*p.scale);
      const choices = [[0,above], [side,-18], [-side,-18], [0,above-27], [side,12], [-side,12]];
      const candidates = choices.map(([dx,dy]) => ({x: Math.round(p.x + dx - w/2), y: Math.round(p.y + dy - 11), w, h:22}));
      const room = candidates.filter(b => b.x > 0 && b.y > 0 && b.x + w < this.width && b.y + 22 < this.height);
      const box = room.find(b => !this._blockedGrid.overlaps(b, 2)) || room[0] || candidates[0];
      this._blocked.push(box);
      this._blockedGrid.add(box);
      this.provinceHitboxes.push({...box, prov:tile});
      ctx.translate(box.x + w/2 - p.x, box.y + 11 - p.y);
      roundedRectPath(ctx,-w/2,-11,w,22,3);
      ctx.fillStyle = 'rgba(19,15,12,.94)'; ctx.fill();
      ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#eee3cd';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      if (selected) ctx.fillText(label, -w/2 + 8 + icon, .5);
      if (icon) {
        ctx.translate(selected ? -w/2 + 15 : 0, 0);
        ctx.strokeStyle = color; ctx.lineWidth = 1.7; ctx.lineCap = 'round';
        for (const sign of [1,-1]) {
          ctx.scale(sign,1); ctx.beginPath(); ctx.moveTo(-5,5); ctx.lineTo(5,-5);
          ctx.moveTo(-5,1); ctx.lineTo(-1,5); ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  _draw3DParabolicArc(ctx, fromProv, toProv, opts) {
    const steps = 22;
    const elevA = this.map3d?.getElevation(fromProv.x, fromProv.y) ?? 18;
    const elevB = this.map3d?.getElevation(toProv.x, toProv.y) ?? 18;
    const dist = Math.hypot(toProv.x - fromProv.x, toProv.y - fromProv.y);
    const arcH = Math.max(opts.arcHeight || 54, Math.min(110, dist * 0.24));

    const groundPts = [];
    const arcPts = [];
    let anyVisible = false;

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const wx = lerp(fromProv.x, toProv.x, t);
      const wy = lerp(fromProv.y, toProv.y, t);
      const gElev = this.map3d?.getElevation(wx, wy) ?? lerp(elevA, elevB, t);
      const lift = 4 * t * (1 - t) * arcH + 6;
      const extraY = Math.max(5, lerp(elevA, elevB, t) + lift - gElev);

      const gp = this._project(wx, wy, 2);
      const ap = this._project(wx, wy, extraY);
      if (ap.visible) anyVisible = true;
      groundPts.push(gp);
      arcPts.push(ap);
    }
    if (!anyVisible) return;
    // Stop the arrowhead short of its destination so it stays visible beside the defenders.
    const tip = arcPts[steps];
    const clearance = (toProv.spire ? 60 : 34) * clamp(tip.scale, .46, 2.35);
    while (arcPts.length > 4 && Math.hypot(arcPts.at(-1).x - tip.x, arcPts.at(-1).y - tip.y) < clearance) {
      arcPts.pop();
    }
    const end = arcPts.length - 1;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    groundPts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.strokeStyle = 'rgba(6, 5, 4, 0.36)';
    ctx.lineWidth = (opts.width || 2.8) + 2.5;
    ctx.stroke();

    ctx.beginPath();
    arcPts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.strokeStyle = opts.glow || 'rgba(220, 180, 90, 0.35)';
    ctx.lineWidth = (opts.width || 2.8) + 4.5;
    ctx.stroke();

    ctx.beginPath();
    arcPts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.strokeStyle = opts.color || '#dfc070';
    ctx.lineWidth = opts.width || 2.8;
    if (opts.dashed) {
      ctx.setLineDash([8, 6]);
      ctx.lineDashOffset = -(opts.timeSec || 0) * 28;
    }
    ctx.stroke();
    ctx.setLineDash([]);

    if (opts.animatedFlow) {
      const flowCount = 3;
      for (let f = 0; f < flowCount; f++) {
        const ft = ((opts.timeSec || 0) * 0.52 + f / flowCount) % 1;
        const idx = Math.min(end - 1, Math.floor(ft * end));
        const frac = ft * end - idx;
        const px = lerp(arcPts[idx].x, arcPts[idx + 1].x, frac);
        const py = lerp(arcPts[idx].y, arcPts[idx + 1].y, frac);
        const ang = Math.atan2(arcPts[idx + 1].y - arcPts[idx].y, arcPts[idx + 1].x - arcPts[idx].x);
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(ang);
        ctx.strokeStyle = '#fff5dc';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(-5, -4);
        ctx.lineTo(2, 0);
        ctx.lineTo(-5, 4);
        ctx.stroke();
        ctx.restore();
      }
    }

    const pEnd = arcPts[end];
    const pPrev = arcPts[end - 2];
    const ang = Math.atan2(pEnd.y - pPrev.y, pEnd.x - pPrev.x);
    const headLen = 12 * clamp(pEnd.scale, 0.72, 1.35);
    ctx.save();
    ctx.translate(pEnd.x, pEnd.y);
    ctx.rotate(ang);
    ctx.fillStyle = opts.color || '#dfc070';
    ctx.strokeStyle = '#140f0c';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(4, 0);
    ctx.lineTo(-headLen, -headLen * 0.56);
    ctx.lineTo(-headLen * 0.68, 0);
    ctx.lineTo(-headLen, headLen * 0.56);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    if (opts.pillText && this.cam.zoom > .58) {
      const mid = arcPts[Math.floor(end * 0.5)];
      ctx.font = '600 11.5px "Alegreya Sans", system-ui, sans-serif';
      const tw = ctx.measureText(opts.pillText).width;
      const pw = tw + 18;
      const ph = 21;
      const bx = mid.x - pw * 0.5;
      const by = mid.y - ph - 8;

      roundedRectPath(ctx, bx, by, pw, ph, 2);
      ctx.fillStyle = 'rgba(13, 16, 18, 0.94)';
      ctx.fill();
      ctx.strokeStyle = opts.pillColor || 'rgba(178, 154, 110, 0.48)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = opts.pillColor || '#ebe4d5';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(opts.pillText, mid.x, by + ph * 0.5 + 0.5);
    }

    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // Depth-Sorted 2.5D Upright Billboards (Spires, Indies, Armies, Nameplates)
  // -------------------------------------------------------------------------

  _inspectorBounds() {
    const now = performance.now();
    // Avoid per-frame synchronous DOM reflow during zoom/pan animations!
    if (this._inspectorCacheAt > 0 && (this._moving || now - this._inspectorCacheAt < 250)) {
      return this._cachedInspectorBox;
    }
    this._inspectorCacheAt = now;
    const inspector = document.getElementById('inspector-card');
    if (!inspector || inspector.classList.contains('collapsed')) {
      return (this._cachedInspectorBox = null);
    }
    const rect = inspector.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      return (this._cachedInspectorBox = null);
    }
    const canvas = this._canvasRect || (this._canvasRect = this.canvas.getBoundingClientRect());
    const sx = this.width / (canvas.width || this.width), sy = this.height / (canvas.height || this.height);
    return (this._cachedInspectorBox = {
      x: (rect.left - canvas.left) * sx,
      y: (rect.top - canvas.top) * sy,
      w: rect.width * sx,
      h: rect.height * sy,
    });
  }

  // Muster only on a campaign state change. The GPU and Canvas fallback
  // project the same immutable file positions; yaw never enters this layout.
  _placeFormations(map) {
    const armiesByProv = new Map();
    const playerId = this.state?.playerNationId;
    for (const a of this.state.armies || []) {
      if (a.alive === false) continue;
      if (a.nationId !== playerId && (a.hidden || a.stance === 'hide')) continue;
      const id = getStructureAnchor(map,a.provinceId)?.id;
      if (!armiesByProv.has(id)) armiesByProv.set(id, []);
      armiesByProv.get(id).push(a);
    }
    const bandsByProv = new Map();
    for (const b of this.state.warbands || []) {
      if (!bandsByProv.has(b.provinceId)) bandsByProv.set(b.provinceId, []);
      bandsByProv.get(b.provinceId).push(b);
    }
    const banners = new Map();
    for (const p of map.provinces) {
      const indie = this._indies.get(p.id);
      const armies = armiesByProv.get(p.id) || [];
      const bands = bandsByProv.get(p.id);
      if (!armies.length && !indie && !bands) continue;
      if (indie) armies.unshift(null);
      if (bands) armies.push(...bands);
      const plans = armies.map(army => musterFormation(army, army ? null : indie));
      const gap = 8;
      const span = plans.reduce((sum, plan) => sum + plan.width + gap, -gap);
      const maxDepth = Math.max(...plans.map(plan => plan.depth));
      const center = structureCenter(p,map.tileSize);
      const w = map.tileSize*(p.structureW || 1), h = map.tileSize*(p.structureH || 1);
      const isEpicPoi = Boolean(p.poi && (['great_spire', 'citadel', 'city'].includes(p.poi) || SPIRE_TYPES[p.poi]?.isThrone));
      const home = this._homes.has(p.id);
      const pack = Math.min(1.15, h/123, .91*w/span, p.poi || home || p.isBridge ? (p.poi ? .3 : .22)*h/Math.max(1,maxDepth) : 1);
      const z = center.y + (isEpicPoi ? h*.52 : p.poi ? h*.42 : home ? h*.35 : 0);
      let left = center.x - span * pack / 2;
      const groups = [];
      for (const [i, plan] of plans.entries()) {
        const band = bands?.includes(armies[i]) ? armies[i] : null;
        const army = band ? null : armies[i], nation = army && this._getNation(army.nationId);
        const people = band && whoIs(band);
        const pCol = band ? people.color : nation?.color || (!army && indie?.color) || '#706451';
        const sCol = band ? '#cdb58a' : nation?.secondaryColor || indie?.style.accent || '#dfb868';
        const width = plan.width*pack, x = left + width/2;
        left += width + gap*pack;
        const flip = p.x > map.width/2;
        const tokens = plan.figures.map(({unit,leader,x:dx,z:dz}) => {
          const arch = unit.spriteArchetype || inferArchetypeFromId(unit.id);
          const sprite = getUnitSprite(arch, pCol, sCol, 'idle', unit.size);
          const size = leader ? (army?.isPretender ? 37 : 30 + plan.tier) : 22;
          return {x:x+dx*pack, z:z+dz*pack, sprite, flip, baseline:SPRITE_BASELINE,
            height:size*pack*(unit.size>=4 ? 1.19 : 1)};
        });
        if (army || (band && !BANNERLESS.has(people.side)) || (!band && plan.tier >= 2)) {
          const key = `${pCol}:${sCol}`;
          if (!banners.has(key)) {
            const sprite = document.createElement('canvas');
            sprite.width = 96;
            sprite.height = 100;
            this._drawBanner(sprite.getContext('2d'),48,96,12,2.1,1,pCol,sCol,0);
            banners.set(key, sprite);
          }
          const standard = (side, size) => tokens.push({x:x+side*width*.43, z,
            sprite:banners.get(key), flip:side>0, height:size*pack, banner:true, baseline:SPRITE_BASELINE});
          standard(-1, 31+plan.tier*3.5);
          if (plan.tier === 3) standard(1, 34);
        }
        const group = {x,z,width,depth:plan.depth*pack,army,band,pCol,troops:plan.count,tokens};
        if (p.isBridge && p.bridgeAxis === 'y') {
          for (const t of tokens) [t.x,t.z] = [p.x + t.z-p.y,p.y + t.x-p.x];
          group.x = p.x;
          group.z = p.y+x-p.x;
          group.width = Math.max(15,group.depth);
          group.depth = width;
        }
        groups.push(group);
        if (army) this._formations.set(army.id,group);
      }
      this._cohorts.set(p.id, groups);
    }
  }

  _renderDepthSortedBillboards(ctx, provinces, timeSec, rendered3D) {
    const spriteItems = [];
    const labelItems = [];
    const armyBadges = [];

    const map = this._getMap();
    const bounds = rendered3D && this.map3d?.visibleBounds && map?.cols && map?.rows ? this.map3d.visibleBounds : null;
    // Iterate ONLY active entity tiles (POIs, armies, indies) — O(entities), not O(map tiles) —
    // so Warhammer 3-scale 10,000+ tile worlds render at constant cost per frame!
    let iter = this._activeTiles;
    let extraTiles = null;
    if (this.lens !== 'political') {
      // Lens overlays (dominion/sites) can display on non-POI visible tiles
      extraTiles = [];
      if (bounds) {
        const { minCol, maxCol, minRow, maxRow } = bounds;
        const cols = map.cols;
        for (let r = minRow; r <= maxRow; r++) {
          const rowOff = r * cols;
          for (let c = minCol; c <= maxCol; c++) {
            const t = provinces[rowOff + c];
            if (!t || t.isSea || t.poi || this._cohorts.has(t.id) || this._indies.has(t.id)) continue;
            if ((this.lens === 'dominion' && t.dominion?.[t.dominantNationId] > 0) ||
                (this.lens === 'sites' && t.sites?.some(site => site.discoveredBy?.includes(this.state.playerNationId)))) {
              extraTiles.push(t);
            }
          }
        }
      }
    }
    const pushExtra = (id) => {
      if (id == null) return;
      const t = this._byId.get(id);
      if (t && !t.poi && !this._cohorts.has(t.id) && !this._indies.has(t.id)) {
        if (!extraTiles) extraTiles = [];
        if (!extraTiles.includes(t)) extraTiles.push(t);
      }
    };
    pushExtra(this.hoveredProvinceId);
    pushExtra(this.selectedProvinceId);

    const totalCount = iter.length + (extraTiles ? extraTiles.length : 0);
    for (let i = 0; i < totalCount; i++) {
      const p = i < iter.length ? iter[i] : extraTiles[i - iter.length];
      if (bounds && (p.col < bounds.minCol - 1 || p.col > bounds.maxCol + 1 || p.row < bounds.minRow - 1 || p.row > bounds.maxRow + 1)) {
        continue;
      }
      const tileCenter = this._project(p.x, p.y);
      if (!tileCenter.visible) continue;
      // Only protect active entity tile centers (not thousands of empty terrain tiles!)
      this._provinceCenters.push({ prov: p, x: tileCenter.x - 3, y: tileCenter.y - 3, w: 6, h: 6 });
      if (p.isStructureAnchor === false || (!p.passable && !this._cohorts.has(p.id))) continue;
      const sitePos = structureCenter(p,this.state.map.tileSize);
      const center = p.poi ? this._project(sitePos.x,sitePos.y) : tileCenter;
      const groups = this._cohorts.get(p.id) || [];
      const hasArmies = groups.some(group => group.army);
      const indieInfo = this._indies.get(p.id);
      const hasSpire = Boolean(p.poi);
      let feet = center.y;

      if (hasSpire && rendered3D) {
        const site = this.map3d.sites.get(p.id);
        if (site) {
          const apex = this._project(site.x, site.y, site.height);
          const radius = site.radius * center.scale;
          const depth = Math.min(radius,this.state.map.tileSize*(p.structureH || 1)*.33*center.scale);
          feet = center.y + depth * .67;
          this.provinceHitboxes.push({prov: p, x: center.x - radius * .8, y: center.y - depth,
            w: radius * 1.6, h: depth * 1.67});
          if (apex.y < center.y - depth) {
            this.provinceHitboxes.push({prov: p, x: apex.x - radius * .43, y: apex.y,
              w: radius * .86, h: center.y - depth - apex.y});
          }
        }
        if (p.fortMaxHp > 0 && p.fortHp < p.fortMaxHp) this._drawFortBar(ctx, p, center.x, feet, center.scale);
      } else if (hasSpire) {
        spriteItems.push({kind: 'spire', depth: center.depth, proj:center, prov: p, spireDef: POI_TYPES[p.poi]});
      }

      for (const group of groups) {
        const {army,band,x,z,tokens,pCol,troops} = group;
        const proj = this._project(x,z);
        if (!proj.visible) continue;
        const s = proj.scale;
        const isSelected = army && (this.selectedArmyIds.has(army.id) || army.id === this.moveModeArmyId);
        const isHoveredArmy = army && army.id === this.hoveredArmyId;
        if (!rendered3D && (isSelected || isHoveredArmy)) {
          ctx.beginPath();
          for (let k=0; k<=36; k++) {
            const a = k*Math.PI/18;
            const pt = this._project(x+Math.cos(a)*group.width*.6,z+Math.sin(a)*(group.depth*.6+8));
            if (!k) ctx.moveTo(pt.x,pt.y); else ctx.lineTo(pt.x,pt.y);
          }
          ctx.strokeStyle = isSelected ? '#e8c474' : '#f7e4a8';
          ctx.lineWidth = isHoveredArmy ? 2.2 : 1.6;
          ctx.stroke();
        }
        let left = proj.x, right = proj.x, poleTopY = proj.y, floor = proj.y;
        for (const token of tokens) {
          const at = this._project(token.x, token.z, rendered3D ? .35 : 0);
          const h = token.height*at.scale;
          if (!rendered3D) spriteItems.push({...token, depth:at.depth, proj:at,h});
          poleTopY = Math.min(poleTopY, at.y-h*.86);
          if (token.banner) continue;
          left = Math.min(left, at.x-h*.38);
          right = Math.max(right, at.x+h*.38);
          floor = Math.max(floor,at.y);
          if (!army) this.provinceHitboxes.push({prov:p,x:at.x-h*.37,y:at.y-h*.81,w:h*.74,h:h*.85});
        }
        feet = Math.max(feet, floor + (army || band ? 21 : 3));
        if (army || band) armyBadges.push({army:army || band,band,proj:{...proj,x:(left+right)/2,y:floor},s,troops,
          isSelected,isHovered:isHoveredArmy,pCol,poleTopY,width:right-left,site:hasSpire ? center : null});
      }

      const lblProj = { ...center, y: feet };
      if (lblProj.visible && (hasArmies || hasSpire || indieInfo || this.lens !== 'political' || p.id === this.hoveredProvinceId || p.id === this.selectedProvinceId)) {
        labelItems.push({
          priority: p.id === this.hoveredProvinceId || p.id === this.selectedProvinceId ? 4 :
            hasArmies || SPIRE_TYPES[p.spire]?.isThrone || p.spire === 'great_spire' ? 3 :
            hasSpire ? 2 : 1,
          proj: lblProj,
          prov: p,
          indieInfo,
        });
      }
    }

    spriteItems.sort((a, b) => b.depth - a.depth);
    ctx.save();
    for (const it of spriteItems) {
      if (it.kind === 'spire') this._drawSpireBillboard(ctx, it.proj, it.prov, it.spireDef, timeSec);
      else {
        const {x,y} = it.proj;
        if (!it.banner) this._drawGroundShadow(ctx,x,y,it.h*.38,it.h*.12,.62);
        paintSprite(ctx,it.sprite,x,y,it.h,it.flip,this.cam.yawDeg);
      }
    }
    ctx.restore();
    // A foreground ridge's defenders may obscure part of a distant commander,
    // but its selectable shield must always remain above the sprite layer.
    armyBadges.sort((a,b) => b.proj.depth - a.proj.depth);
    for (const badge of armyBadges) this._drawArmyShield(ctx, badge);
    this._drawPillage(ctx, bounds);

    this._blocked = [...this.armyHitboxes, ...this.provinceHitboxes];
    this._blockedGrid.clear();
    this._anchors = new Map();
    for (const box of this._blocked) {
      this._blockedGrid.add(box);
      const id = box.prov?.id ?? box.army.provinceId;
      const ext = this._anchors.get(id) || { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
      ext.left = Math.min(ext.left, box.x);
      ext.top = Math.min(ext.top, box.y);
      ext.right = Math.max(ext.right, box.x + box.w);
      ext.bottom = Math.max(ext.bottom, box.y + box.h);
      this._anchors.set(id, ext);
    }
    if (this.cam.zoom >= .6) {
      for (const c of this._provinceCenters) {
        this._blocked.push(c);
        this._blockedGrid.add(c);
      }
    }
    this._inspectorBox = this._inspectorBounds();
    if (this._inspectorBox) {
      this._blocked.push(this._inspectorBox);
      this._blockedGrid.add(this._inspectorBox);
    }
    this._drawCrossings(ctx);
    this._drawTurnMarkers(ctx);
    this._mapLabels = [];
    labelItems.sort((a, b) => b.priority - a.priority || b.proj.scale - a.proj.scale);
    for (let i = 0; i < labelItems.length; i++) {
      const it = labelItems[i];
      this._drawProvincePlate(ctx, it.proj, it.prov, it.indieInfo, it.priority);
    }
    this._drawZoneNames(ctx);
  }

  _drawCrossings(ctx) {
    const origin = this._byId.get(this._crossings?.id);
    // Open country needs no arrows. They matter where a river or a peak closes some of the ways out.
    if (!origin || this._crossings.steps.every((s) => s.passable && (!s.special || s.special === 'bridge'))) return;
    const from = this._project(origin.x,origin.y);
    if (!from.visible) return;
    const size = clamp(from.scale*this.state.map.tileSize/100,.63,1.20);
    ctx.save();
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const step of this._crossings.steps) {
      // What bars the way into unexplored country is not known yet.
      if (this._sight[step.id] === UNSEEN) continue;
      const tile = this._byId.get(step.id);
      const to = this._project(tile.x,tile.y);
      const internal = origin.structureAnchorId != null && tile.structureAnchorId === origin.structureAnchorId;
      const shift = internal ? .84 : step.passable ? .59 : .75;
      const x = lerp(from.x,to.x,shift), y = lerp(from.y,to.y,shift);
      const special = step.special && step.special !== 'bridge';
      const marker = {x:x-size*10,y:y-size*10,w:size*20,h:size*20,prov:tile};
      this._blocked.push(marker);
      this._blockedGrid.add(marker);
      this.provinceHitboxes.push(marker);
      ctx.save();
      ctx.translate(x,y);
      const scale = internal ? size*.76 : size;
      ctx.scale(scale,scale);
      ctx.globalAlpha = clamp(this.cam.zoom*1.7,.54,internal ? .68 : .96);
      if (step.passable) {
        ctx.rotate(Math.atan2(to.y-from.y,to.x-from.x));
        ctx.beginPath();
        ctx.moveTo(-3,-5); ctx.lineTo(2,0); ctx.lineTo(-3,5);
        ctx.strokeStyle = '#17150f'; ctx.lineWidth = 4.6; ctx.stroke();
        ctx.strokeStyle = special ? '#86d3d8' : '#dcc288'; ctx.lineWidth = 2.2; ctx.stroke();
      } else {
        ctx.beginPath(); ctx.arc(0,0,7,0,Math.PI*2);
        ctx.fillStyle = '#401b1a'; ctx.fill();
        ctx.moveTo(-5,5); ctx.lineTo(5,-5);
        ctx.lineWidth = 4.6; ctx.strokeStyle = '#210f10'; ctx.stroke();
        ctx.lineWidth = 2; ctx.strokeStyle = '#db806b'; ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  _drawZoneNames(ctx) {
    const zones = this.state.map.zones;
    if (!zones?.length) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.fillStyle = '#f0ddb0';
    ctx.strokeStyle = '#201e1a';
    ctx.lineWidth = 2.4;
    ctx.globalAlpha = .72;
    ctx.letterSpacing = '1.5px';
    const { cols, tileSize } = this.state.map;
    for (const zone of zones) {
      if (this._sight[Math.floor(zone.centerY / tileSize) * cols + Math.floor(zone.centerX / tileSize)] === UNSEEN) continue;
      const p = this._project(zone.centerX, zone.centerY);
      if (!p.visible) continue;
      const size = clamp(Math.round(14*p.scale),11,18);
      ctx.font = `500 ${size}px Georgia, serif`;
      const text = zone.name.toUpperCase();
      const extent = this.state.map.tileSize*p.scale;
      const width = Math.min(this._labelWidth(ctx,text)+8,extent*4.7);
      if (width < 76) continue;
      const shifts = [[0,0],[0,-.38],[0,.38],[0,-.8],[0,.8],[-.6,-.5],[.6,.5],[-.8,.4],[.8,-.4]];
      for (const [dx,dy] of shifts) {
        const x = Math.round(p.x+dx*extent), y = Math.round(p.y+dy*extent);
        const box = {x:x-width/2,y:y-size*.7,w:width,h:size*1.4};
        if (box.x<8 || box.x+width>this.width-8 || box.y<42 || box.y+box.h>this.height-54) continue;
        if (this._blockedGrid.overlaps(box, 3, 6)) continue;
        ctx.strokeText(text,x,y,width-6);
        ctx.fillText(text,x,y,width-6);
        this._blocked.push(box);
        this._blockedGrid.add(box);
        break;
      }
    }
    ctx.restore();
  }

  // Smoke over land the raiders have burned.
  _drawPillage(ctx, bounds) {
    if (!this._pillaged?.length) return;
    if (!this._smoke) {
      const c = this._smoke = document.createElement('canvas');
      c.width = 48;
      c.height = 64;
      const g = c.getContext('2d');
      const puff = (x, y, r, tint) => {
        const fill = g.createRadialGradient(x, y, 0, x, y, r);
        fill.addColorStop(0, `rgba(${tint}, .62)`);
        fill.addColorStop(1, `rgba(${tint}, 0)`);
        g.fillStyle = fill;
        g.fillRect(0, 0, 48, 64);
      };
      puff(33, 12, 13, '92, 86, 80');
      puff(28, 24, 12, '66, 61, 57');
      puff(23, 37, 11, '44, 40, 37');
      puff(22, 50, 9, '30, 24, 20');
      puff(22, 55, 6, '204, 92, 34');
    }
    for (const p of this._pillaged) {
      if (bounds && (p.col < bounds.minCol - 1 || p.col > bounds.maxCol + 1 || p.row < bounds.minRow - 1 || p.row > bounds.maxRow + 1)) continue;
      const at = this._project(p.x + this.state.map.tileSize * .26, p.y - this.state.map.tileSize * .12);
      if (!at.visible) continue;
      const h = 46 * at.scale;
      ctx.drawImage(this._smoke, at.x - h * .34, at.y - h * .88, h * .75, h);
    }
  }

  _drawGroundShadow(ctx, x, y, rx, ry, alpha = 0.46) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, .15, 0, 0, 1);
    g.addColorStop(0, `rgba(11, 13, 16, ${alpha})`);
    g.addColorStop(0.65, `rgba(11, 13, 16, ${alpha * 0.55})`);
    g.addColorStop(1, 'rgba(11, 13, 16, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }

  _drawSpireBillboard(ctx, proj, prov, spireDef, timeSec) {
    const s = clamp(proj.scale, 0.45, 2.35);
    const owner = this._getNation(spireDef.isThrone ? prov.throneClaimedBy : prov.ownerId);
    const sprite = getSpireSprite(prov.poi, owner?.color, owner?.secondaryColor);
    const baseSize = spireDef.isThrone ? 84 : prov.spire === 'great_spire' ? 81 : 68;
    const drawH = Math.round(baseSize * s * this.state.map.tileSize/150 * (prov.structureH || 1));
    const drawW = drawH * sprite.width / sprite.height;

    // Seat the isometric base center directly onto the terrain point (proj.x, proj.y)
    // so front steps and angled side walls rest inside the ground plane instead of hovering above it.
    const cx = Math.round(proj.x);
    const cy = Math.round(proj.y);
    const left = -drawW * 0.5;
    const top = -drawH * 0.915; // isometric center-of-base sits at y=0, front tip steps down to +0.064*drawH
    const baseCenterY = cy + drawH * 0.005;
    const footRx = drawW * 0.56;
    const footRy = Math.max(drawW * 0.22, drawH * 0.145);

    const biomePal = TERRAIN_GROUND_PALETTES[prov.terrain] || TERRAIN_GROUND_PALETTES.plains;
    const spireTint = SPIRE_GROUND_TINTS[prov.spire];
    const earthRgb = spireTint?.earth || biomePal.earth;
    const rimRgb = biomePal.rim;
    const aoRgb = spireTint?.ao || biomePal.ao;
    const tuftRgb = spireTint?.tuft || biomePal.tuft;

    const sunAngle = SHADOW_AZIMUTH + this.cam.yawDeg * Math.PI / 180;
    const sunDx = Math.cos(sunAngle);
    const sunDy = Math.sin(sunAngle);

    ctx.save();
    // 1. Soft feathered biome-matched earthwork / cleared courtyard blending seamlessly into the terrain.
    ctx.save();
    ctx.translate(cx, baseCenterY);
    ctx.scale(footRx * 1.24, footRy * 1.26);
    const apron = ctx.createRadialGradient(0, 0, 0.18, 0, 0, 1);
    apron.addColorStop(0, rgbStr(earthRgb, 0.62));
    apron.addColorStop(0.54, rgbStr(earthRgb, 0.40));
    apron.addColorStop(0.82, rgbStr(earthRgb, 0.14));
    apron.addColorStop(1, rgbStr(earthRgb, 0));
    ctx.fillStyle = apron;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();

    // Subtle graded hillside terrace under the walls.
    ctx.save();
    ctx.translate(cx, baseCenterY);
    ctx.scale(footRx * 0.96, footRy * 0.96);
    const terrace = ctx.createLinearGradient(-sunDx, -sunDy, sunDx, sunDy);
    terrace.addColorStop(0, rgbStr(rimRgb, 0.24));
    terrace.addColorStop(0.46, rgbStr(earthRgb, 0.30));
    terrace.addColorStop(1, rgbStr(aoRgb, 0.48));
    ctx.fillStyle = terrace;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 2. Grounded ambient-occlusion basin directly under the entire isometric foundation (left, center & right walls).
    ctx.save();
    ctx.translate(cx + sunDx * drawW * 0.06, baseCenterY + drawH * 0.014);
    ctx.scale(footRx * 0.92, footRy * 0.80);
    const basin = ctx.createRadialGradient(0, 0, 0.15, 0, 0, 1);
    basin.addColorStop(0, rgbStr(aoRgb, 0.66));
    basin.addColorStop(0.62, rgbStr(aoRgb, 0.38));
    basin.addColorStop(1, rgbStr(aoRgb, 0));
    ctx.fillStyle = basin;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();

    if (spireDef.isThrone) {
      const pulse = 0.65 + 0.35 * Math.sin(timeSec * 2.4 + prov.id);
      const rg = ctx.createRadialGradient(cx, baseCenterY, 2, cx, baseCenterY, drawW * 0.65);
      rg.addColorStop(0, rgba(spireDef.color, 0.32 * pulse));
      rg.addColorStop(1, rgba(spireDef.color, 0));
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.ellipse(cx, baseCenterY, drawW * 0.62, drawW * 0.25, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Tight, high-overhead directional cast shadow + exact silhouette-hugging masonry contact crease.
    ctx.translate(cx, cy);
    const shadow = getSpriteShadowCanvas(sprite);
    ctx.save();
    ctx.globalAlpha *= 0.25;
    ctx.transform(1, 0, -sunDx * .34, -sunDy * .14, sunDx * drawW * .03, -drawH * .035);
    ctx.drawImage(shadow, left, top, drawW, drawH);
    ctx.restore();

    const baseAO = getSpireBaseAOCanvas(sprite);
    ctx.save();
    ctx.globalAlpha *= 0.72;
    ctx.drawImage(baseAO, left - 1.4 * s, top + 2.2 * s, drawW + 2.8 * s, drawH + 1.2 * s);
    ctx.globalAlpha *= 0.65;
    ctx.drawImage(baseAO, left + sunDx * 2.4 * s, top + 3.2 * s, drawW, drawH);
    ctx.restore();

    // 4. Crisp spire architecture itself.
    ctx.drawImage(sprite, left, top, drawW, drawH);

    // 5. Delicate foreground terrain lip & dust/turf overlap along the bottom masonry edge so walls feel rooted in the earth.
    const lipY = drawH * 0.038;
    ctx.save();
    ctx.translate(0, lipY);
    ctx.scale(footRx * 0.80, Math.max(2.2, footRy * 0.36));
    const lip = ctx.createRadialGradient(0, 0, 0.12, 0, 0, 1);
    lip.addColorStop(0, rgbStr(earthRgb, 0.28));
    lip.addColorStop(0.65, rgbStr(earthRgb, 0.16));
    lip.addColorStop(1, rgbStr(earthRgb, 0));
    ctx.fillStyle = lip;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();

    // Subtle deterministic terrain-hugging tufts/pebbles right along the base seam.
    if (s >= 0.62) {
      const seed = (prov.id * 2654435761) >>> 0;
      const tuftCount = drawW > 52 ? 5 : 3;
      ctx.fillStyle = rgbStr(tuftRgb, 0.42);
      for (let t = 0; t < tuftCount; t++) {
        const frac = (t + 0.5) / tuftCount;
        const h1 = ((seed ^ (t * 2246822519)) >>> 0) / 4294967295;
        const h2 = ((seed ^ (t * 3266489917 + 17)) >>> 0) / 4294967295;
        const tx = (frac - 0.5) * drawW * 0.72 + (h1 - 0.5) * 4 * s;
        // Follow the curved V-shaped isometric base profile (slightly higher at left/right corners, lower at center).
        const edgeLift = Math.pow(Math.abs(frac - 0.5) * 2, 1.45) * drawH * 0.055;
        const ty = drawH * 0.048 - edgeLift + (h2 - 0.5) * 2.2 * s;
        const rxT = (2.8 + h1 * 2.4) * s;
        const ryT = (1.1 + h2 * 0.8) * s;
        ctx.beginPath();
        ctx.ellipse(tx, ty, rxT, ryT, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    this.provinceHitboxes.push({ prov, x: cx - drawW * 0.42, y: cy - drawH * 0.88,
      w: drawW * 0.84, h: drawH * 0.96 });

    if (spireDef.isThrone) {
      const col = spireDef.color || '#e5b855';
      ctx.save();
      for (let k = 0; k < 5; k++) {
        const phase = (timeSec * 0.42 + k * 0.21 + prov.id * 0.13) % 1;
        const px = cx + Math.sin(timeSec * 1.9 + k * 2.3 + prov.id) * (drawW * 0.24);
        const py = cy - drawH * (0.14 + phase * 0.82);
        const alpha = Math.sin(phase * Math.PI) * 0.78;
        ctx.fillStyle = rgba(col, alpha);
        ctx.beginPath();
        ctx.arc(px, py, (1.4 + (1 - phase) * 1.3) * s, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    if ((prov.siegeTurns || 0) > 0 || (prov.fortMaxHp > 0 && prov.fortHp < prov.fortMaxHp)) {
      this._drawFortBar(ctx, prov, cx, cy + drawH * .08 + 3 * s, s);
    }
  }

  _drawFortBar(ctx, prov, x, y, scale) {
    const ratio = clamp((prov.fortHp || 0) / Math.max(1, prov.fortMaxHp || 1), 0, 1);
    const w = 30 * scale;
    ctx.fillStyle = 'rgba(12, 10, 9, 0.85)';
    ctx.fillRect(x - w/2 - 1, y - 1, w + 2, 5.5);
    ctx.fillStyle = ratio > .5 ? '#c99b44' : '#c94336';
    ctx.fillRect(x - w/2, y, w * ratio, 3.5);
  }

  _drawBanner(ctx, poleX, poleBaseY, poleTopY, s, bannerDir, pCol, sCol, timeSec) {
    const wave = Math.sin(timeSec * 3.1) * 2.1 * s;
    const bW = 18 * s * bannerDir;
    const bH = 12 * s;

    ctx.save();
    ctx.strokeStyle = '#2c2520';
    ctx.lineWidth = Math.max(.92, 1.35 * s);
    ctx.beginPath();
    ctx.moveTo(poleX, poleBaseY);
    ctx.lineTo(poleX, poleTopY);
    ctx.stroke();

    ctx.fillStyle = sCol;
    ctx.beginPath();
    ctx.moveTo(poleX, poleTopY - 4 * s);
    ctx.lineTo(poleX + 2.2 * s, poleTopY);
    ctx.lineTo(poleX - 2.2 * s, poleTopY);
    ctx.closePath();
    ctx.fill();

    const cloth = ctx.createLinearGradient(poleX, poleTopY, poleX + bW, poleTopY + wave);
    cloth.addColorStop(0, '#332b26');
    cloth.addColorStop(.28, pCol);
    cloth.addColorStop(.59, '#302d2b');
    cloth.addColorStop(.86, pCol);
    cloth.addColorStop(1, '#3b3431');
    ctx.fillStyle = cloth;
    ctx.strokeStyle = '#181310';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(poleX, poleTopY + 1 * s);
    ctx.quadraticCurveTo(poleX + bW * 0.55, poleTopY + 1 * s + wave * 0.5, poleX + bW, poleTopY + 2 * s + wave);
    ctx.lineTo(poleX + bW * .78, poleTopY + bH * .38 + wave);
    ctx.lineTo(poleX + bW * .88, poleTopY + bH * .47 + wave);
    ctx.lineTo(poleX + bW * .65, poleTopY + bH * .66 + wave);
    ctx.lineTo(poleX + bW * .91, poleTopY + bH * .73 + wave);
    ctx.lineTo(poleX + bW, poleTopY + bH + wave * 0.9);
    ctx.quadraticCurveTo(poleX + bW * 0.5, poleTopY + bH + wave * 0.3, poleX, poleTopY + bH);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = sCol;
    ctx.globalAlpha *= .69;
    ctx.lineWidth = Math.max(.75, 1.15 * s);
    ctx.beginPath();
    ctx.moveTo(poleX + 1.5 * s * bannerDir, poleTopY + bH * 0.5);
    ctx.quadraticCurveTo(poleX + bW * 0.5, poleTopY + bH * 0.5 + wave * 0.5, poleX + bW * 0.76, poleTopY + bH * 0.54 + wave * 0.75);
    ctx.stroke();
    ctx.restore();

  }

  _drawArmyShield(ctx, { army, band, proj, s, troops, isSelected, isHovered, pCol, poleTopY, width, site }) {
    const countStr = countLabel(troops, army.estimated);
    const fSize = Math.round(clamp(10.5 * s, 11, 13));
    ctx.save();
    ctx.font = `700 ${fSize}px "Alegreya Sans", system-ui, sans-serif`;
    const tw = ctx.measureText(countStr).width;
    const pw = Math.max(Math.min(24 * s, 40), tw + (s < .5 ? 10 : 14));
    const ph = Math.max(16, fSize + 5);
    let bx = proj.x - pw * 0.5;
    let by = proj.y + 2 * s;
    if (site && proj.depth > site.depth && Math.abs(proj.x-site.x) < 34*s+pw/2) {
      by = poleTopY - ph - 3;
    }
    for (const other of this.armyHitboxes) {
      if (other.army.provinceId !== army.provinceId || !overlaps({x:bx,y:by,w:pw,h:ph}, other)) continue;
      bx = proj.x < other.x + other.w/2 ? other.x - pw - 2 : other.x + other.w + 2;
    }

    if (isHovered && !isSelected) {
      // Crisp clickable hover halo around army shield (no expensive shadowBlur)
      roundedRectPath(ctx, bx - 2.5, by - 2.5, pw + 5, ph + 5, 4);
      ctx.strokeStyle = 'rgba(247, 224, 152, 0.72)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    roundedRectPath(ctx, bx, by, pw, ph, 2);
    ctx.fillStyle = isSelected ? 'rgba(30, 32, 34, 0.97)' : isHovered ? 'rgba(36, 33, 26, 0.96)' : 'rgba(13, 16, 18, 0.90)';
    ctx.fill();
    ctx.strokeStyle = isSelected ? '#e8d098' : isHovered ? '#f7e4a8' : band ? 'rgba(190, 84, 62, 0.85)' : 'rgba(178, 154, 110, 0.42)';
    ctx.lineWidth = isSelected || isHovered ? 1.6 : 1;
    ctx.stroke();

    ctx.fillStyle = pCol;
    ctx.fillRect(bx + 1.5, by + 2, 3, ph - 4);

    ctx.fillStyle = isHovered ? '#fff8e2' : isSelected ? '#ebe4d5' : '#dfd8c8';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(countStr, bx + pw * 0.5 + 1.5, by + ph * 0.5 + 0.5);

    const hasMove = army.targetProvinceId != null || army.orders?.moveTarget != null;
    const stance = army.stance && army.stance !== 'manual' ? ARMY_STANCES?.[army.stance] : null;
    if (hasMove || stance) {
      ctx.fillStyle = hasMove ? '#cfb57f' : '#8bb0c2';
      ctx.beginPath();
      ctx.arc(bx + pw - 2, by + 2, 3.0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#090b0d';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();

    const left = Math.min(bx, proj.x - width/2);
    (band ? this.provinceHitboxes : this.armyHitboxes).push({
      ...(band ? { prov: this._byId.get(band.provinceId) } : { army }),
      x: left,
      y: Math.min(by,poleTopY - 4*s),
      w: Math.max(bx + pw, proj.x + width/2) - left,
      h: Math.max(by+ph,proj.y) - Math.min(by,poleTopY - 4*s),
    });
  }

  _labelWidth(ctx, text) {
    const key = ctx.font + text;
    if (!this._labelWidths.has(key)) this._labelWidths.set(key, Math.ceil(ctx.measureText(text).width));
    return this._labelWidths.get(key);
  }

  _drawProvincePlate(ctx, proj, prov, indieInfo, priority) {
    const s = clamp(proj.scale, 0.44, 1.85);
    const isHovered = prov.id === this.hoveredProvinceId;
    const isSelected = prov.id === this.selectedProvinceId;
    const isThrone = Boolean(prov.spire && SPIRE_TYPES[prov.spire]?.isThrone);
    const nameFontSize = Math.round(clamp(11.4 * s, 11, 15));
    const nameAlpha = !prov.poi ? 0 : priority >= 3 ? 1 : this.cam.zoom < .72 ? 0 : .94;
    const name = prov.poi && !isThrone && prov.spire !== 'great_spire' && prov.ownerId !== this.state.playerNationId ? POI_TYPES[prov.poi].name : prov.name;
    const nameFont = `600 ${nameFontSize}px "Cinzel", Georgia, serif`;
    const bFont = Math.round(clamp(10.5 * s, 10, 12));
    const badgeFont = `700 ${bFont}px "Alegreya Sans", system-ui, sans-serif`;
    const bh = bFont + 4;
    const hasLens = (this.lens === 'dominion' && prov.dominion?.[prov.dominantNationId] > 0) ||
      (this.lens === 'sites' && prov.sites?.some(site => site.discoveredBy?.includes(this.state.playerNationId)));
    const focused = priority === 4 || (this.pointerInside && Math.hypot(proj.x - this.mouseX, proj.y - this.mouseY) < 135);
    ctx.save();
    ctx.font = nameFont;
    const crownW = isThrone ? 14 : 0;
    const nameWidth = this._labelWidth(ctx, name) + 8 + crownW;
    ctx.font = badgeFont;
    const compact = this.cam.zoom < .62 && !focused && priority < 3;
    if (compact) { ctx.restore(); return; }
    const anchor = this._anchors.get(prov.id);
    const countTxt = indieInfo ? countLabel(indieInfo.totalCount, prov.estimated) : '';
    const subW = indieInfo ? 12 + this._labelWidth(ctx, countTxt) + 6 : 0;
    let plate;
    for (let mode = 0; mode < 5 && !plate; mode++) {
      if (mode === 1 && (priority >= 3 || !indieInfo || nameAlpha === 0)) continue;
      if (mode === 3 && (!indieInfo || compact || focused)) continue;
      if (mode === 4 && (priority < 3 || !indieInfo)) break;
      const showName = nameAlpha > 0 && (mode === 0 || !indieInfo || (priority >= 3 && mode < 4));
      const bw = indieInfo ? subW : 0;
      const nameW = mode >= 2 ? Math.ceil(nameWidth * .86) : nameWidth;
      const w = Math.max(showName ? nameW : 0, bw, hasLens ? 60 : 0);
      const h = (showName ? nameFontSize + 3 : 0) + (indieInfo && !prov.ownerId ? bh : 0) + (hasLens ? 18 : 0);
      if (!h || proj.x < 0 || proj.x > this.width || proj.y > this.height + 60) break;
      const y = Math.round(proj.y + 5);
      const x = Math.round(clamp(proj.x - w / 2, 3, this.width - w - 3));
      const shifts = [[0,0], [-w*.23,0], [w*.23,0], [0,7], [-w*.38,6], [w*.38,6]];
      const original = this._hoverAnchor;
      if (original?.prov === prov && isHovered) {
        shifts.unshift([original.x + (original.w - w) / 2 - x, original.y + original.h - h - y]);
      }
      if (anchor) {
        const above = anchor.top - y - h - 4;
        const right = anchor.right - x + 4, left = anchor.left - x - w - 4;
        const middle = (anchor.top + anchor.bottom - h) * .5 - y;
        shifts.push([right,-h], [left,-h], [0,above], [right,middle], [left,middle],
          [-w*.25,above], [w*.25,above], [right,0], [left,0]);
      }
      if (priority >= 3 || focused || mode >= 2) {
        for (const dy of [14, 24, -h - 32, -h - 50]) {
          for (const dx of [0, -16, 16, -32, 32]) shifts.push([dx, dy]);
        }
      }
      const maxShift = Math.min(88, this.state.map.tileSize * proj.scale * .56);
      if (mode >= 2 && (!this._moving || priority >= 3 || isHovered)) {
        const stepR = this._moving ? 16 : 8;
        const spokes = this._moving ? 8 : 16;
        for (let distance = 32; distance <= maxShift; distance += stepR) {
          for (let k = 0; k < spokes; k++) {
            const angle = k * (Math.PI * 2 / spokes);
            shifts.push([distance * Math.cos(angle), distance * Math.sin(angle) - h]);
          }
        }
      }
      for (const [dx, dy] of shifts) {
        const candidate = { prov, x: Math.round(x + dx), y: Math.round(y + dy), w, h, bw, badge: countTxt, showName };
        if (candidate.x < 0 || candidate.y < 0 || candidate.x + w > this.width || candidate.y + h > this.height) continue;
        // Omit a crowded label rather than placing it over another tile or at sea.
        if (!isHovered && Math.hypot(clamp(proj.x, candidate.x, candidate.x + w) - proj.x,
          clamp(proj.y, candidate.y, candidate.y + h) - proj.y) > maxShift) continue;
        if (this._blockedGrid.overlaps(candidate)) continue;
        plate = candidate;
        break;
      }
    }
    if (!plate) {
      ctx.restore();
      return;
    }
    this._blocked.push(plate);
    this._blockedGrid.add(plate);
    this.provinceHitboxes.push(plate);
    this._mapLabels.push(plate);
    if (anchor) {
      const endX = clamp(proj.x, plate.x, plate.x + plate.w);
      const endY = clamp(proj.y, plate.y, plate.y + plate.h);
      const startX = clamp(endX, anchor.left, anchor.right);
      const startY = clamp(endY, anchor.top, anchor.bottom);
      if (Math.hypot(endX - startX, endY - startY) > 10) {
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.lineTo(endX, endY);
        ctx.strokeStyle = 'rgba(207,181,127,.45)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    proj = { ...proj, x: Math.round(plate.x + plate.w / 2) };
    let yCursor = plate.y;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    if (plate.showName) {
      if (isHovered && prov.poi) {
        // Subtle antique-gold pill highlight behind hovered clickable cities & landmarks
        roundedRectPath(ctx, plate.x - 3, yCursor - 2, plate.w + 6, nameFontSize + 5, 3);
        ctx.fillStyle = 'rgba(22, 19, 14, 0.84)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(242, 214, 144, 0.78)';
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
      ctx.font = nameFont;
      ctx.globalAlpha = nameAlpha;
      const textX = isThrone ? proj.x + 6 : proj.x;
      ctx.lineWidth = 3.6;
      ctx.strokeStyle = 'rgba(7, 9, 11, 0.92)';
      ctx.lineJoin = 'round';
      ctx.strokeText(name, textX, yCursor, plate.w - 4 - crownW);
      ctx.fillStyle = isHovered ? '#fff3cc' : isThrone || isSelected ? '#e2cd9f' : '#ebe4d5';
      ctx.fillText(name, textX, yCursor, plate.w - 4 - crownW);
      if (isThrone) {
        const tw = Math.min(this._labelWidth(ctx, name), plate.w - 4 - crownW);
        const cx = Math.round(textX - tw * 0.5 - 12);
        const cy = yCursor + Math.round(nameFontSize * 0.52);
        ctx.beginPath();
        ctx.moveTo(cx, cy + 3);
        ctx.lineTo(cx + 1, cy - 3);
        ctx.lineTo(cx + 4, cy);
        ctx.lineTo(cx + 6, cy - 4);
        ctx.lineTo(cx + 8, cy);
        ctx.lineTo(cx + 11, cy - 3);
        ctx.lineTo(cx + 12, cy + 3);
        ctx.closePath();
        ctx.strokeStyle = 'rgba(7, 9, 11, 0.95)';
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.fillStyle = '#e2cd9f';
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      yCursor += nameFontSize + 3;
    }

    // Keep the headcount legible over both snow and rock.
    if (indieInfo && !prov.ownerId) {
      ctx.font = badgeFont;
      const numW = this._labelWidth(ctx, countTxt);
      const rowW = 13 + numW;
      let rx = Math.round(proj.x - rowW * 0.5);
      const midY = Math.round(yCursor + bh * 0.5);
      roundedRectPath(ctx, rx-3, yCursor, rowW+6, bh, 3);
      ctx.fillStyle = 'rgba(18,17,16,.74)';
      ctx.fill();

      // Tiny bone skull icon
      ctx.fillStyle = 'rgba(7, 9, 11, 0.9)';
      ctx.beginPath();
      ctx.arc(rx + 4.5, midY - 0.5, 4.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = indieInfo.style.accent;
      ctx.beginPath();
      ctx.arc(rx + 4.5, midY - 1, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(rx + 2.8, midY + 1.2, 3.4, 2);
      ctx.fillStyle = '#090b0d';
      ctx.fillRect(rx + 2.8, midY - 1.6, 1.3, 1.3);
      ctx.fillRect(rx + 5.0, midY - 1.6, 1.3, 1.3);
      rx += 13;

      // Troop count
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(7, 9, 11, 0.92)';
      ctx.strokeText(countTxt, rx, midY + 0.5);
      ctx.fillStyle = '#ebe4d5';
      ctx.fillText(countTxt, rx, midY + 0.5);
      ctx.textAlign = 'center';
      yCursor += bh + 2;
    }

    // Active Lens Badges
    if (this.lens === 'dominion' && prov.dominantNationId) {
      const domVal = prov.dominion?.[prov.dominantNationId] || 0;
      if (domVal > 0) {
        const dn = this._getNation(prov.dominantNationId);
        const txt = `✦ ${domVal}`;
        ctx.font = '700 10px "Alegreya Sans", system-ui, sans-serif';
        const tw = ctx.measureText(txt).width + 10;
        roundedRectPath(ctx, proj.x - tw * 0.5, yCursor, tw, 15, 2);
        ctx.fillStyle = 'rgba(13, 16, 18, 0.90)';
        ctx.fill();
        ctx.strokeStyle = dn?.color || '#cfb57f';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#ebe4d5';
        ctx.textBaseline = 'middle';
        ctx.fillText(txt, proj.x, yCursor + 8);
      }
    } else if (this.lens === 'sites') {
      const playerId = this.state?.playerNationId;
      const revealed = (prov.sites || []).filter(
        (site) => Array.isArray(site.discoveredBy) && site.discoveredBy.includes(playerId)
      );
      if (revealed.length > 0) {
        const gems = revealed.map((st) => `${MAGIC_PATHS[st.path]?.icon || '◆'}+${st.gemIncome || 1}`).join(' ');
        ctx.font = '700 10px "Alegreya Sans", system-ui, sans-serif';
        const tw = ctx.measureText(gems).width + 10;
        roundedRectPath(ctx, proj.x - tw * 0.5, yCursor, tw, 15, 2);
        ctx.fillStyle = 'rgba(13, 16, 18, 0.92)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(139, 176, 194, 0.65)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#d4e6f0';
        ctx.textBaseline = 'middle';
        ctx.fillText(gems, proj.x, yCursor + 8);
      }
    }

    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // Subtle Dark-Fantasy Edge Vignette
  // -------------------------------------------------------------------------

  _drawEdgeVignette(ctx) {
    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    const outerR = Math.hypot(cx, cy) * 1.06;
    const g = ctx.createRadialGradient(cx, cy, outerR * 0.52, cx, cy, outerR);
    g.addColorStop(0, 'rgba(0, 0, 0, 0)');
    g.addColorStop(1, 'rgba(5, 6, 8, 0.42)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.width, this.height);
  }

  // -------------------------------------------------------------------------
  // Instant Floating Obsidian Hover Tooltip (Zero Layout Jitter)
  // -------------------------------------------------------------------------

  _drawHoverTooltip(ctx, tile, activeArmy, friendlyIds, hostileIds) {
    const prov = getStructureAnchor(this.state.map,tile);
    const playerId = this.state?.playerNationId;
    const owner = this._getNation(prov.ownerId);
    const terrainDef = TERRAIN_TYPES[tile.terrain] || { name: tile.terrain || 'Wilds' };
    const spireDef = this._sight[prov.id] === UNSEEN ? null : POI_TYPES[prov.poi];
    const indieInfo = this._indies.get(prov.id);
    const armiesHere = (this.state?.armies || []).filter(a => a.alive !== false &&
      (a.provinceId === prov.id || prov.structureTiles?.includes(a.provinceId)));
    const threats = this.state?.wilds ? getTileThreats(this.state, prov.id) : null;

    const lines = [];
    const caps = this._reach?.caps;
    const passable = canEnterTile(tile,caps);
    const crossing = this._crossings?.steps.find(step => step.id === tile.id);
    const yields = [];
    const sight = this._sight[prov.id];
    const known = sight !== UNSEEN;
    const report = sight === REMEMBERED ? tileReport(this.state, prov.id) : null;
    if (report) lines.push({ text: `Last seen turn ${report.turn}`, color: '#a9b3bd', size: 11, bold: true });
    if (!known) {
      lines.push({ text: 'No one has reported from here yet', color: '#a9b3bd', size: 11 });
    } else if (!tile.passable) {
      const barrier = tile.isRiver ? 'Requires Bridge, Amphibious or Flying' :
        tile.terrain === 'peak' ? 'Requires Flying or Mountaineer' : 'Open sea cannot be crossed';
      const trait = caps?.flying ? 'Flying' : tile.isRiver ? 'Amphibious' : 'Mountaineer';
      lines.push({ text: passable ? `Crossable · ${trait}` : `Impassable · ${barrier}`,
        color: passable ? '#84d7d4' : '#e8a186', size: 12, bold: true });
    } else if (crossing?.reason === 'corner') {
      lines.push({text:'Direct crossing blocked · march around the barrier', color:'#e8a186', size:11});
    }
    const cost = known && passable ? `  ·  ${tile.road ? 'Road  ·  ' : ''}${tileMoveCost(tile,caps)} MP` : '';
    lines.push({ text:`Tile ${tile.col+1}, ${tile.row+1}${cost}`, color:'#cdc1aa', size:11 });
    if (known && spireDef && tile.zoneName) lines.push({text:tile.zoneName,color:'#c6b993',size:11});
    if (spireDef?.researchBonus) yields.push(`+${spireDef.researchBonus} Research`);
    if (spireDef?.loot) lines.push({ text: prov.looted ? 'Treasury plundered' : spireDef.desc, color: '#d7ae66', size: 11 });
    if (known && prov.library) yields.push('Library');
    if (known && prov.goldIncome) yields.push(`+${prov.goldIncome} Gold`);
    if (known && prov.ironIncome) yields.push(`+${prov.ironIncome} Iron`);
    if (yields.length > 0) {
      lines.push({ text: yields.join('  ·  '), color: '#d9c496', size: 11, bold: false });
    }
    if (spireDef) {
      lines.push({ text: spireDef.isThrone ? `${spireDef.name} (${spireDef.ascensionPoints} PT)` : spireDef.name,
        color: '#efd08a', size: 12, bold: true });
    }

    const revealedSites = !known ? [] : (prov.sites || []).filter(
      (s) => s.landmark || s.discoveredBy?.includes(playerId)
    );
    if (revealedSites.length > 0) {
      for (const site of revealedSites) {
        lines.push({ text: `${site.name} (+${site.gemIncome || 1} ${MAGIC_PATHS[site.path]?.name || site.path})`, color: '#c4a6f5', size: 11 });
      }
    }

    if (indieInfo && indieInfo.entries.length > 0) {
      lines.push({
        text: `${indieInfo.name || 'Independents'} (${countLabel(indieInfo.totalCount, prov.estimated)})`,
        color: indieInfo.style.accent,
        size: 11,
        bold: true,
        gapTop: 5,
      });
      if (indieInfo.people) lines.push({ text: indieInfo.people, color: '#b9b2a4', size: 11 });
      for (const e of indieInfo.entries) {
        lines.push({ text: `  ${countLabel(e.count, prov.estimated)} ${e.name}`, color: '#e8decc', size: 12, bold: false });
      }
    }
    if (threats?.lair) {
      const { active, name, numbers, threat } = threats.lair;
      lines.push({ text: `${name}${!active ? ', empty' : numbers ? ` · ${numbers}` : ''}`,
        color: !active ? '#a9b3bd' : threat ? '#e0705f' : '#b7c79c', size: 11, bold: true, gapTop: 5 });
    }
    for (const b of threats?.bands || []) {
      lines.push({ text: `${b.name} (${countLabel(b.count, b.estimated)})`, color: b.threat ? '#e88a72' : '#b7c79c', size: 11, bold: true, gapTop: 5 });
      for (const u of b.units) lines.push({ text: `  ${countLabel(u.count, b.estimated)} ${getUnitDef(u.unitId)?.name || u.unitId}`, color: '#e8decc', size: 12 });
      lines.push({ text: `  ${b.intent}`, color: '#d9b39c', size: 11 });
    }
    if (threats?.pillagedTurns) {
      lines.push({ text: `Pillaged: no income for ${threats.pillagedTurns} turn${threats.pillagedTurns === 1 ? '' : 's'}`, color: '#d99355', size: 11, bold: true });
    }
    for (const h of report?.hosts || []) {
      lines.push({ text: `${this._getNation(h.nationId)?.name || 'Enemy'} host, ${countLabel(h.count, true)} strong`, color: '#e8b4a8', size: 11 });
    }
    if (armiesHere.length > 0) {
      lines.push({ text: `Armies Present (${armiesHere.length})`, color: '#d6bc84', size: 11, bold: true, gapTop: 5 });
      for (const a of armiesHere.slice(0, 4)) {
        const an = this._getNation(a.nationId ?? a.ownerId);
        const cnt = getArmyTotalCount(a);
        const cmdName = a.commander?.name || a.name || 'Force';
        lines.push({
          text: `  ${cmdName} (${countLabel(cnt, a.estimated)}) · ${an?.name || 'Host'}`,
          color: an?.id === playerId ? '#cde2b8' : '#e8b4a8',
          size: 11,
          bold: false,
        });
      }
    } else if (prov.ownerId && Array.isArray(prov.garrison) && prov.garrison.length > 0) {
      const gInfo = summarizeIndies(Object.create(prov, { ownerId: { value: null } }));
      if (gInfo) {
        lines.push({ text: `Garrison (${countLabel(gInfo.totalCount, prov.estimated)})`, color: '#b8b0a0', size: 11, bold: true, gapTop: 5 });
        for (const e of gInfo.entries.slice(0, 3)) {
          lines.push({ text: `  ${countLabel(e.count, prov.estimated)} ${e.name}`, color: '#cfc8ba', size: 11, bold: false });
        }
      }
    }

    const isReachable = activeArmy && (friendlyIds.has(tile.id) || hostileIds.has(tile.id));
    if (activeArmy && (passable || !known) && activeArmy.provinceId !== tile.id) {
      const visibleEnemy = armiesHere.find((a) => (a.nationId ?? a.ownerId) !== playerId && !a.hidden && a.stance !== 'hide');
      if (visibleEnemy) {
        lines.push({
          text: `Right-click: Follow & Attack ${visibleEnemy.name || 'Enemy Host'}`,
          color: '#ff6b7d',
          size: 11.5,
          bold: true,
          gapTop: 6,
        });
      } else {
        const battle = meetsResistance(prov, this.state);
        lines.push({ text: `Right-click to ${battle ? 'attack' : 'march'}${isReachable ? ' this turn' : this._reach.previewTurns > 1 && this._reach.previewId === tile.id ? `, ${this._reach.previewTurns} turns` : ''}`,
          color: battle ? '#e8917c' : '#e7c481', size: 11.5, bold: true, gapTop: 6 });
      }
    }

    ctx.save();
    const padX = 12;
    const padY = 9;
    const title = !known ? 'Unexplored' : tile.isBridge ? terrainDef.name : prov.name || `Tile ${prov.id}`;
    const sub = !known ? 'Hidden by the fog of war' : tile.passable ? `${tile.isBridge ? tile.zoneName : terrainDef.name}  ·  ${owner ? owner.name : 'Independent'}` :
      tile.zoneName || 'Beyond the coast';

    ctx.font = '700 13px Georgia, "Times New Roman", serif';
    let maxW = ctx.measureText(title).width + 16;
    ctx.font = '500 11px "Segoe UI", system-ui, sans-serif';
    maxW = Math.max(maxW, ctx.measureText(sub).width + 16);

    let bodyH = 0;
    for (const ln of lines) {
      ctx.font = `${ln.bold ? 600 : 400} ${ln.size}px "Segoe UI", system-ui, sans-serif`;
      maxW = Math.max(maxW, ctx.measureText(ln.text).width);
      bodyH += (ln.gapTop || 0) + ln.size + 4.5;
    }

    const boxW = clamp(Math.ceil(maxW + padX * 2), 200, Math.min(370, this.width - 24));
    const headerH = 34;
    const boxH = padY * 2 + headerH + (lines.length > 0 ? bodyH + 6 : 0);

    const inspector = this._inspectorBox;
    const minX = 12;
    const maxX = this.width - (this.drawerInsets.right || 0) - boxW - 12;
    // Sit on the far side of a planned march so the arrow stays in view.
    const from = this._previewGoal && activeArmy && this.state.map.provinces[activeArmy.provinceId];
    const origin = from && this._project(from.x, from.y);
    const [left, right] = [this.mouseX - boxW - 66, this.mouseX + 66];
    let tx = origin && origin.x > this.mouseX && left >= minX ? left : right;
    let ty = origin && origin.y > this.mouseY + 40 ? this.mouseY - boxH - 14 : this.mouseY + 12;
    if (tx > maxX) tx = left;
    tx = clamp(tx, minX, Math.max(minX, maxX));
    if (ty + boxH > this.height - 54) ty = this.mouseY - boxH - 14;
    ty = clamp(ty, 52, Math.max(52, this.height - boxH - 12));
    if (inspector && overlaps({ x: tx, y: ty, w: boxW, h: boxH }, inspector, 10)) {
      tx = inspector.x > this.width * 0.5
        ? Math.max(minX, inspector.x - boxW - 12)
        : Math.min(maxX, inspector.x + inspector.w + 10);
    }

    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 4;
    roundedRectPath(ctx, tx, ty, boxW, boxH, 2);
    ctx.fillStyle = 'rgba(13, 16, 18, 0.96)';
    ctx.fill();
    ctx.shadowColor = 'transparent';

    ctx.strokeStyle = owner ? rgba(owner.color, 0.62) : 'rgba(178, 154, 110, 0.42)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = owner ? owner.color : indieInfo ? indieInfo.style.accent : '#bfa570';
    ctx.fillRect(tx + 1, ty + 1, boxW - 2, 2);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = '700 13px Georgia, "Times New Roman", serif';
    ctx.fillStyle = '#f2e6ca';
    ctx.fillText(title, tx + padX, ty + padY);

    ctx.font = '500 11px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = owner ? '#d8c59e' : '#a89f8e';
    ctx.fillText(sub, tx + padX, ty + padY + 17);

    if (lines.length > 0) {
      let cy = ty + padY + headerH;
      ctx.strokeStyle = 'rgba(170, 148, 108, 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(tx + padX, cy);
      ctx.lineTo(tx + boxW - padX, cy);
      ctx.stroke();
      cy += 6;

      for (const ln of lines) {
        cy += ln.gapTop || 0;
        ctx.font = `${ln.bold ? 600 : 400} ${ln.size}px "Segoe UI", system-ui, sans-serif`;
        ctx.fillStyle = ln.color;
        ctx.fillText(ln.text, tx + padX, cy, boxW - padX * 2);
        cy += ln.size + 4.5;
      }
    }

    ctx.restore();
  }
}
