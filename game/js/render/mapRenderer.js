// ============================================================================
// THRONES OF ASH — 2.5D BILLBOARD MAP OVERLAY & 3D CAMERA CONTROLLER
// ============================================================================
// Layers a crisp transparent 2D sprite/UI canvas directly over the WebGL2 3D
// sculpted terrain canvas (Map3D) with automatic Canvas2D relief fallback.
//
// Features:
//  - True 3D perspective camera (pan, zoom-to-cursor, WASD/Arrows, Q/E yaw, tilt)
//  - Back-to-front depth-sorted 2.5D upright sprites grounded on real 3D elevation
//  - Unmistakable Indie Defender figures & threat-accented badges in neutral regions
//  - Upright Player & Rival army cohorts with flanking troops, fluttering banners & shields
//  - Elevated 3D parabolic marching arcs, reachable highlights & battle odds pills
//  - Instant obsidian floating hover tooltip with full indie/garrison roster
//  - Clean clutter-free viewport (no floating minimap or decorative compass rose)

import { TERRAIN_TYPES, SPIRE_TYPES, MAGIC_PATHS, ARMY_STANCES } from '../data/constants.js';
import { getUnitDef } from '../data/units.js';
import { getProvinceIndieInfo, getArmyPower, getArmyTotalCount, getProvinceDefensePower } from '../engine/gameState.js';
import { estimateBattleOdds } from '../engine/combat.js';
import { getUnitSprite, getSpireSprite, SPRITE_BASELINE } from './sprites.js';
import { Map3D, STRATEGIC_PITCH, TILTED_PITCH } from './map3d.js';

// ---------------------------------------------------------------------------
// Utility Helpers
// ---------------------------------------------------------------------------

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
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

function pointInPolygon(px, py, poly) {
  if (!poly || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-8) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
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

function paintSprite(ctx, sprite, x, y, height, flip = false, yaw = 0) {
  if (!sprite) return;
  const h = Math.round(height);
  const w = h * sprite.width / sprite.height;
  const left = -w / 2;
  const top = -h * SPRITE_BASELINE;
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
    sc.fillStyle = '#080a0b';
    sc.fillRect(0, 0, shadow.width, shadow.height);
    shadows.set(sprite, shadow);
  }
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.save();
  ctx.globalAlpha *= 0.4;
  const angle = (45 + yaw) * Math.PI / 180;
  ctx.transform(flip ? -1 : 1, 0, -0.56 * Math.cos(angle), -0.32 * Math.sin(angle), 0, 0);
  ctx.drawImage(shadow, left, top, w, h);
  ctx.restore();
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
  weak:     { accent: '#b9b3a5', label: 'Light',    text: '#c8c2b4', ticks: 1 },
  moderate: { accent: '#d3b878', label: 'Moderate', text: '#dfd0a8', ticks: 2 },
  strong:   { accent: '#d99355', label: 'Strong',   text: '#e6be98', ticks: 3 },
  elite:    { accent: '#e0705f', label: 'Elite',    text: '#eeb0a6', ticks: 4 },
};

function summarizeIndies(prov) {
  const info = getProvinceIndieInfo(prov);
  if (!info.hasIndies) return null;
  const entries = info.units.map((entry) => ({
    ...entry, size: getUnitDef(entry.unitId)?.size || 2,
  }));
  const lead = entries.find(e => e.unitId === info.leadUnitId);
  const secondary = entries.find((e) => e.archetype !== lead.archetype) || entries[1] || null;
  const label = lead.unitId === 'ind_lizard' ? 'Fen Lizards' : info.shortLabel;
  const mixed = entries.length >= 2 && info.totalCount - lead.count >= info.totalCount * .25;
  return {
    totalCount: info.totalCount,
    style: THREAT_STYLE[info.threatLevel],
    lead,
    secondary,
    entries,
    badgeText: `${label}${mixed ? '+' : ''} · ${info.totalCount}`,
  };
}

const ODDS_LABELS = {
  Free: 'Strongly favored', Favored: 'Strongly favored', Likely: 'Favored',
  Even: 'Even', Risky: 'Risky', Deadly: 'Deadly',
};

function computeBattleOdds(attackerArmy, targetProv, state) {
  const playerId = state?.playerNationId;
  if (targetProv.ownerId === playerId) {
    return { label: 'March', color: '#d4b362', isHostile: false };
  }

  const atkPow = getArmyPower(attackerArmy, state.nations[playerId]);
  const defPow = getProvinceDefensePower(state, targetProv.id, playerId);

  const odds = estimateBattleOdds(atkPow, defPow);
  return { label: ODDS_LABELS[odds.short], color: odds.color, isHostile: true };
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
    this.keysDown = new Set();

    // Per-frame interactive hitboxes
    this.armyHitboxes = [];
    this.provinceHitboxes = [];
    this._provinceCenters = [];
    this._indies = new Map();
    this._byId = new Map();
    this._labelWidths = new Map();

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
    this._onWheel = this._handleWheel.bind(this);
    this._onContextMenu = this._handleContextMenu.bind(this);
    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onKeyUp = this._handleKeyUp.bind(this);
    this._onBlur = () => this.keysDown.clear();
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
    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    this.canvas.addEventListener('pointerleave', this._onPointerLeave);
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
    this.state = state;
    this.armyHitboxes.length = this.provinceHitboxes.length = this._provinceCenters.length = 0;
    this._indies.clear();
    this._byId.clear();
    this._hoverAnchor = null;
    if (!state) return;
    const map = state.map || state;
    for (const p of map.provinces) {
      this._byId.set(p.id, p);
      if (!p.ownerId && p.garrison?.length) this._indies.set(p.id, summarizeIndies(p));
    }
    if (this.map3d) {
      this.map3d.syncMap(state, this.lens);
    }
    if ((!this._camInitialized || map !== prevMap) && map.width && map.height) {
      this._camInitialized = true;
      this._labelWidths.clear();
      this.hoveredProvinceId = null;
      this._zoomAnchor = null;
      this._cam.x = this._cam.targetX = map.width * 0.5;
      this._cam.y = this._cam.targetY = map.height * 0.5;
      this._cam.zoom = this._cam.targetZoom = clamp(this.height / 780, 0.82, 1.15);
      this._cam.yawDeg = this._cam.targetYawDeg = 0;
      this._cam.pitchDeg = this._cam.targetPitchDeg = STRATEGIC_PITCH;
    }
  }

  setSelectedProvince(id) {
    this.selectedProvinceId = id ?? null;
  }

  setSelectedArmy(id) {
    this.selectedArmyId = id ?? null;
  }

  setMoveMode(armyId) {
    this.moveModeArmyId = armyId ?? null;
    if (this.canvas) {
      this.canvas.style.cursor = this.moveModeArmyId !== null ? 'crosshair' : 'grab';
    }
  }

  setRallyPreview(fromProvId) {
    this.rallyPreviewFromProvId = fromProvId ?? null;
    if (this.canvas && this.moveModeArmyId === null) {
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

  centerOnProvince(id) {
    const prov = this._byId.get(id);
    if (!prov) return;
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
    this._cam.targetYawDeg = 0;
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
    if (this.map3d?.ready && map.boundaryPoly) {
      return this.map3d.overviewZoom(map.boundaryPoly, this.cam.targetPitchDeg, this.cam.targetYawDeg);
    }
    return Math.min(0.54, 0.8 * this.width / map.width, 0.8 * this.height / map.height);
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
    this._cam.targetYawDeg = clamp(this._cam.targetYawDeg + deltaDeg, -42, 42);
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
      this.canvas.removeEventListener('wheel', this._onWheel);
      this.canvas.removeEventListener('contextmenu', this._onContextMenu);
    }
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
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
    const activeId = this.moveModeArmyId ?? this.selectedArmyId;
    if (activeId === null || activeId === undefined) return null;
    const a = (this.state.armies || []).find((x) => x.id === activeId);
    if (!a || a.alive === false || (a.nationId ?? a.ownerId) !== playerId) return null;
    return a;
  }

  _getReachableSets(provinces) {
    const friendlyIds = new Set();
    const hostileIds = new Set();
    const army = this._getActivePlayerArmy();
    if (!army) return { army: null, friendlyIds, hostileIds };

    const playerId = this.state?.playerNationId;
    const origin = provinces.find((p) => p.id === army.provinceId);
    if (!origin || !Array.isArray(origin.neighbors)) return { army, friendlyIds, hostileIds };

    for (const nid of origin.neighbors) {
      const nb = this._byId.get(nid);
      if (!nb) continue;
      if (nb.ownerId === playerId) friendlyIds.add(nid);
      else hostileIds.add(nid);
    }
    return { army, friendlyIds, hostileIds };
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
    const anchor = this._hoverAnchor;
    if (anchor && this.pointerInside && sx >= anchor.x && sx < anchor.x + anchor.w &&
        sy >= anchor.y && sy < anchor.y + anchor.h) return anchor.prov;
    const center = this._pickCenter(sx, sy);
    if (center) return center.prov;
    const army = this._pickArmyAtScreen(sx, sy);
    if (army) return this._byId.get(army.provinceId);
    for (let i = this.provinceHitboxes.length - 1; i >= 0; i--) {
      const box = this.provinceHitboxes[i];
      if (sx >= box.x && sx <= box.x + box.w && sy >= box.y && sy <= box.y + box.h) return box.prov;
    }
    const hit = this._unprojectTerrain(sx, sy);
    if (!hit || hit.water) return null;

    for (let i = 0; i < provinces.length; i++) {
      const p = provinces[i];
      const poly = this.map3d?.ready ? this.map3d.borders.get(p.id) : p.polygon;
      if (poly && pointInPolygon(hit.x, hit.y, poly)) {
        return p;
      }
    }

    let best = null;
    let bestD = this.map3d?.ready ? Infinity : 54;
    for (let i = 0; i < provinces.length; i++) {
      const p = provinces[i];
      const d = Math.hypot(hit.x - p.x, hit.y - p.y);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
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
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * this.width / (rect.width || this.width),
      y: (e.clientY - rect.top) * this.height / (rect.height || this.height),
    };
  }

  _handlePointerDown(e) {
    if (e.button === 2) return;
    this._zoomAnchor = null;
    const { x, y } = this._getCanvasCoords(e);
    this.mouseX = x;
    this.mouseY = y;
    this.pointerInside = true;

    if (e.button === 0 || e.button === 1) {
      this.isDragging = true;
      this.dragOrbit = e.button === 1 || (e.button === 0 && e.shiftKey);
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

    if (this.isDragging) {
      const dist = Math.hypot(x - this.dragStartScreen.x, y - this.dragStartScreen.y);
      if (dist > 5) this.dragMoved = true;

      if (this.dragMoved) {
        this._hoverAnchor = null;
        if (this.dragOrbit) {
          const sx = x - (this.dragLastScreen?.x ?? x);
          const sy = y - (this.dragLastScreen?.y ?? y);
          this._cam.targetYawDeg = clamp(this._cam.targetYawDeg + sx * 0.24, -42, 42);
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

    this.pointerInside = inside;
    if (!inside) {
      if (this.hoveredProvinceId !== null) {
        this.hoveredProvinceId = null;
        this.callbacks.onHoverProvince?.(null);
      }
      return;
    }

    this.mouseX = x;
    this.mouseY = y;
    this._refreshHover();
  }

  _refreshHover() {
    const x = this.mouseX, y = this.mouseY;
    const anchor = this._hoverAnchor;
    if (anchor) {
      const at = this._project(anchor.prov.x, anchor.prov.y);
      if (x < anchor.x || x >= anchor.x + anchor.w || y < anchor.y || y >= anchor.y + anchor.h ||
          Math.abs(at.x - anchor.sx) + Math.abs(at.y - anchor.sy) > 1) this._hoverAnchor = null;
    }
    const prov = this._pickProvinceAtScreen(x, y);
    const nextId = prov ? prov.id : null;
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
    if (nextId !== this.hoveredProvinceId) {
      this.hoveredProvinceId = nextId;
      this.callbacks.onHoverProvince?.(nextId);
    }

    if (this.moveModeArmyId !== null || this.rallyPreviewFromProvId !== null) {
      this.canvas.style.cursor = 'crosshair';
    } else {
      const hoveredArmy = this._pickArmyAtScreen(x, y);
      this.canvas.style.cursor = hoveredArmy || prov ? 'pointer' : 'grab';
    }
  }

  _handlePointerUp(e) {
    if (!this.isDragging) return;
    const wasMoved = this.dragMoved;
    this.isDragging = false;
    this.dragOrbit = false;
    this.dragMoved = false;
    this.dragLastScreen = null;
    this.dragLastWorld = null;

    if (this.canvas) {
      this.canvas.style.cursor =
        this.moveModeArmyId !== null || this.rallyPreviewFromProvId !== null ? 'crosshair' : 'grab';
    }

    if (wasMoved || e.button !== 0) return;
    const { x, y } = this._getCanvasCoords(e);
    if (x < 0 || x > this.width || y < 0 || y > this.height) return;

    const clickedArmy = this._pickArmyAtScreen(x, y);
    if (clickedArmy && this.rallyPreviewFromProvId === null &&
        (this.moveModeArmyId === null || clickedArmy.nationId === this.state.playerNationId)) {
      this.callbacks.onSelectArmy?.(clickedArmy.id, clickedArmy.provinceId);
      return;
    }
    if (this.moveModeArmyId !== null || this.rallyPreviewFromProvId !== null) {
      const prov = this._pickProvinceAtScreen(x, y);
      if (prov) {
        if (this.moveModeArmyId !== null && this.callbacks.onIssueMove && !e.shiftKey) {
          this.callbacks.onIssueMove(this.moveModeArmyId, prov.id);
        } else {
          this.callbacks.onSelectProvince?.(prov.id);
        }
      }
      return;
    }

    const prov = this._pickProvinceAtScreen(x, y);
    if (prov) {
      this.callbacks.onSelectProvince?.(prov.id);
    }
  }

  _handlePointerLeave() {
    this.pointerInside = false;
    this._hoverAnchor = null;
    if (!this.isDragging && this.hoveredProvinceId !== null) {
      this.hoveredProvinceId = null;
      this.callbacks.onHoverProvince?.(null);
    }
  }

  _handleWheel(e) {
    e.preventDefault();
    const { x, y } = this._getCanvasCoords(e);
    const before = this._unprojectTerrain(x, y);
    const step = e.deltaY < 0 ? 1.14 : 1 / 1.14;
    this.zoomBy(step, before ? { ...before, sx: x, sy: y } : null);
  }

  _handleContextMenu(e) {
    e.preventDefault();
    const { x, y } = this._getCanvasCoords(e);
    const prov = this._pickProvinceAtScreen(x, y);
    if (!prov) return;

    if (this.callbacks.onRightClickProvince) {
      this.callbacks.onRightClickProvince(prov.id);
    } else if (this.callbacks.onIssueMove) {
      const army = this._getActivePlayerArmy();
      if (army) this.callbacks.onIssueMove(army.id, prov.id);
    }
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
      if (this.map3d?.ready) {
        // Only lower terrain resolution while navigating on a fill-rate-limited GPU.
        // Projection, masks and the native-pixel sprite layer stay in CSS coordinates.
        if (moving && this._moving) {
          this._frameCost = lerp(this._frameCost, dt * 1000, .23);
          this._motionSamples++;
          if (this._frameCost > 22 && this._movingScale > .42 && this._motionSamples >= 5) {
            this._movingScale = Math.max(.42, this._movingScale * .75);
            this._frameCost = 16;
            this._motionSamples = 0;
          } else if (this._frameCost < 17.4 && this._movingScale < 1 && this._motionSamples >= 40) {
            this._movingScale = Math.min(1, this._movingScale + .1);
            this._frameCost = 16;
            this._motionSamples = 0;
          }
        }
        this._moving = moving;
        const scale = moving ? this._movingScale : 1;
        if (this._resolutionScale !== scale) {
          this.map3d.resize(this.width, this.height, this.dpr * scale);
          this._resolutionScale = scale;
          this._lastTerrainFrame = -Infinity;
        }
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
        this._cam.targetYawDeg = clamp(this._cam.targetYawDeg - 44 * dt, -42, 42);
      }
      if (this.keysDown.has('e')) {
        this._cam.targetYawDeg = clamp(this._cam.targetYawDeg + 44 * dt, -42, 42);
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

    // 1. Render WebGL2 3D Sculpted Terrain & Water Layer
    let rendered3D = false;
    if (this.map3d && this.map3d.ready && provinces.length > 0) {
      this.map3d.updateCamera(this._cam.x, this._cam.y, this._cam.zoom, this._cam.pitchDeg, this._cam.yawDeg);
      const oldMask = this.map3d.lastMask;
      this.map3d.updateHighlights(provinces, {
        selectedId: this.selectedProvinceId,
        hoveredId: this.hoveredProvinceId,
        friendlyIds,
        hostileIds,
      });
      const idleCadence = this._movingScale < .7 ? 1 / 12 : 1 / 30;
      if (this._moving === false && oldMask === this.map3d.lastMask && timeSec - this._lastTerrainFrame < idleCadence) {
        rendered3D = true;
      } else {
        rendered3D = this.map3d.render(timeSec);
        this._lastTerrainFrame = timeSec;
      }
    }

    // 2. Prepare Transparent 2D Billboard Overlay Layer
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

    // 3. Draw 3D Projected Reachable Target Rim Accents
    if (!rendered3D && (friendlyIds.size > 0 || hostileIds.size > 0)) {
      this._drawReachableRimAccents(ctx, byId, friendlyIds, hostileIds, timeSec);
    }

    // 4. Draw Logistics Auto-Reinforce Rally Routes
    if (this.lens === 'logistics' || this.rallyPreviewFromProvId !== null) {
      this._drawRallyRoutes(ctx, provinces, byId, timeSec);
    }

    // 5. Draw 3D Parabolic Marching Arrows (Existing Orders + Hover Attack/March Preview)
    this._drawMarchOrders(ctx, byId, activeArmy, friendlyIds, hostileIds, timeSec);

    // 6. Build & Depth-Sort Back-to-Front 2.5D Upright Billboards (Spires, Indies, Armies, Labels)
    this.armyHitboxes.length = this.provinceHitboxes.length = this._provinceCenters.length = 0;
    this._renderDepthSortedBillboards(ctx, provinces, timeSec);

    if (this.pointerInside && !this.isDragging) this._refreshHover();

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
      desert: '#89734f', coast: '#525b52',
    };

    const sorted = [...provinces].sort((a, b) => a.y - b.y);
    for (const p of sorted) {
      if (!p.polygon || p.polygon.length < 3) continue;
      const pts = p.polygon.map((pt) => this._project(pt.x, pt.y, 0));
      ctx.beginPath();
      pts.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
      ctx.closePath();
      ctx.fillStyle = terrainColors[p.terrain] || '#55523e';
      ctx.fill();

      const owner = this._getNation(p.ownerId);
      if (owner) {
        ctx.fillStyle = rgba(owner.color, 0.16);
        ctx.fill();
        ctx.strokeStyle = rgba(owner.color, 0.65);
        ctx.lineWidth = 3.5;
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(18, 15, 12, 0.65)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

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

    if (map?.edges) {
      const byId = new Map(provinces.map((p) => [p.id, p]));
      ctx.strokeStyle = 'rgba(162, 144, 108, 0.34)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 4]);
      for (const e of map.edges) {
        const a = byId.get(e.from);
        const b = byId.get(e.to);
        if (!a || !b) continue;
        const pa = this._project(a.x, a.y, 1);
        const pb = this._project(b.x, b.y, 1);
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
  }

  // -------------------------------------------------------------------------
  // Reachable Province 3D Rim Outlines & Rally Routes
  // -------------------------------------------------------------------------

  _drawReachableRimAccents(ctx, byId, friendlyIds, hostileIds, timeSec) {
    const pulse = 0.58 + 0.28 * Math.sin(timeSec * 3.8);
    const drawPolyRim = (prov, strokeStyle, lineWidth) => {
      if (!prov || !prov.polygon || prov.polygon.length < 3) return;
      ctx.beginPath();
      let anyVis = false;
      for (let i = 0; i < prov.polygon.length; i++) {
        const pt = prov.polygon[i];
        const pr = this._project(pt.x, pt.y, 1.5);
        if (pr.visible) anyVis = true;
        if (i === 0) ctx.moveTo(pr.x, pr.y);
        else ctx.lineTo(pr.x, pr.y);
      }
      if (!anyVis) return;
      ctx.closePath();
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.lineJoin = 'round';
      ctx.stroke();
    };

    ctx.save();
    for (const id of friendlyIds) {
      drawPolyRim(byId.get(id), `rgba(218, 184, 92, ${0.42 * pulse})`, 1.8);
    }
    for (const id of hostileIds) {
      drawPolyRim(byId.get(id), `rgba(222, 66, 56, ${0.55 * pulse})`, 2.2);
    }
    ctx.restore();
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
  // 3D Parabolic Marching Arcs & Hover Attack/Move Preview
  // -------------------------------------------------------------------------

  _drawMarchOrders(ctx, byId, activeArmy, friendlyIds, hostileIds, timeSec) {
    const armies = this.state?.armies || [];
    const playerId = this.state?.playerNationId;

    for (const a of armies) {
      const ownerId = a.nationId ?? a.ownerId;
      if (ownerId !== playerId || a.alive === false) continue;
      const targetId = a.targetProvinceId ?? a.orders?.moveTarget ?? a.orders?.targetProvinceId;
      if (targetId === null || targetId === undefined || targetId === a.provinceId) continue;
      const fromProv = byId.get(a.provinceId);
      const toProv = byId.get(targetId);
      if (!fromProv || !toProv) continue;

      if (a === activeArmy && a.movePath?.length > 1) {
        for (let step = 1; step < a.movePath.length; step++) {
          const start = byId.get(a.movePath[step - 1]), end = byId.get(a.movePath[step]);
          if (!start || !end) break;
          this._draw3DParabolicArc(ctx, start, end, {
            color: '#c8ad78', glow: 'rgba(30,23,16,.36)', width: 1.7, arcHeight: 36, dashed: true, timeSec,
          });
        }
      }
      if (activeArmy === a && this.hoveredProvinceId === targetId) continue;
      const isHostile = toProv.ownerId !== playerId;
      const isSelected = a.id === this.selectedArmyId;
      this._draw3DParabolicArc(ctx, fromProv, toProv, {
        color: isHostile ? '#e05848' : '#dfc070',
        glow: isHostile ? 'rgba(224, 88, 72, 0.42)' : 'rgba(223, 192, 112, 0.36)',
        width: isSelected ? 3.2 : 2.3,
        arcHeight: isSelected ? 64 : 50,
        dashed: false,
        timeSec,
        animatedFlow: true,
      });
    }

    if (activeArmy && this.hoveredProvinceId !== null && this.hoveredProvinceId !== activeArmy.provinceId) {
      const isReachable = friendlyIds.has(this.hoveredProvinceId) || hostileIds.has(this.hoveredProvinceId);
      if (isReachable) {
        const fromProv = byId.get(activeArmy.provinceId);
        const toProv = byId.get(this.hoveredProvinceId);
        if (fromProv && toProv) {
          const odds = computeBattleOdds(activeArmy, toProv, this.state);
          this._draw3DParabolicArc(ctx, fromProv, toProv, {
            color: odds.isHostile ? '#ef5948' : '#edd07c',
            glow: odds.isHostile ? 'rgba(239, 89, 72, 0.55)' : 'rgba(237, 208, 124, 0.48)',
            width: 3.6,
            arcHeight: 74,
            dashed: false,
            timeSec,
            animatedFlow: true,
            pillText: odds.isHostile ? `Attack · ${odds.label}` : 'March',
            pillColor: odds.color,
          });
        }
      }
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
    const inspector = document.getElementById('inspector-card');
    if (!inspector || inspector.classList.contains('collapsed')) return null;
    const rect = inspector.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const canvas = this.canvas.getBoundingClientRect();
    const sx = this.width / canvas.width, sy = this.height / canvas.height;
    return { x: (rect.left - canvas.left) * sx, y: (rect.top - canvas.top) * sy,
      w: rect.width * sx, h: rect.height * sy };
  }

  _renderDepthSortedBillboards(ctx, provinces, timeSec) {
    const armies = this.state?.armies || [];
    const armiesByProv = new Map();
    for (const a of armies) {
      if (a.alive === false) continue;
      if (!armiesByProv.has(a.provinceId)) armiesByProv.set(a.provinceId, []);
      armiesByProv.get(a.provinceId).push(a);
    }

    const spriteItems = [];
    const labelItems = [];
    const yaw = this.cam.yawDeg * Math.PI / 180;
    const cos = Math.cos(yaw), sin = Math.sin(yaw);

    for (let i = 0; i < provinces.length; i++) {
      const p = provinces[i];
      const center = this._project(p.x, p.y);
      if (!center.visible) continue;
      // Protect the shared anchor between a spire and its defenders, including on
      // foreshortened mountain slopes where a foreground unit can intrude.
      this._provinceCenters.push({ prov: p, x: center.x - 3, y: center.y - 3, w: 6, h: 6 });
      const provArmies = armiesByProv.get(p.id) || [];
      const hasArmies = provArmies.length > 0;
      const indieInfo = this._indies.get(p.id);
      const hasSpire = Boolean(p.spire && SPIRE_TYPES[p.spire]);
      const offset = (dx, dy) => this._project(p.x + dx * cos + dy * sin, p.y - dx * sin + dy * cos);
      let feet = center.y;

      if (hasSpire) {
        const proj = offset(hasArmies ? -18 : indieInfo ? -24 : 0, hasArmies ? -32 : -7);
        feet = Math.max(feet, proj.y + 6 * proj.scale);
        if (proj.visible) {
          spriteItems.push({
            kind: 'spire',
            depth: proj.depth,
            proj,
            prov: p,
            spireDef: SPIRE_TYPES[p.spire],
          });
        }
      }

      if (indieInfo) {
        const proj = offset(hasSpire ? 26 : 0, hasArmies ? -18 : 4);
        feet = Math.max(feet, proj.y + 5 * proj.scale);
        if (proj.visible) {
          spriteItems.push({
            kind: 'indies',
            depth: proj.depth - 0.5,
            proj,
            prov: p,
            indieInfo,
          });
        }
      }

      if (hasArmies) {
        const count = provArmies.length;
        const spacing = Math.max(29, 46 * Math.min(center.scale, 2));
        for (let k = 0; k < count; k++) {
          const army = provArmies[k];
          const col = k % 4;
          const row = Math.floor(k / 4);
          const cols = Math.min(4, count - row * 4);
          const dx = (col - (cols - 1) / 2) * spacing + (hasSpire && count === 1 ? 22 * center.scale : 0);
          const dy = (hasSpire || indieInfo ? 34 : 0) * center.scale + row * (spacing + 18);
          const proj = offset(dx / center.scale, dy / center.scale);
          // Keep a stack's separate order targets stable over exceptionally steep slopes.
          proj.x = center.x + dx;
          proj.y = Math.max(proj.y, center.y + dy * 0.65);
          feet = Math.max(feet, proj.y + 21);
          if (proj.visible) {
            spriteItems.push({
              kind: 'army',
              depth: proj.depth - 1.0,
              proj,
              prov: p,
              army,
            });
          }
        }
      }

      const lblProj = { ...center, y: feet };
      if (lblProj.visible) {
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

    const armyBadges = [];
    spriteItems.sort((a, b) => b.depth - a.depth);
    for (let i = 0; i < spriteItems.length; i++) {
      const it = spriteItems[i];
      if (it.kind === 'spire') this._drawSpireBillboard(ctx, it.proj, it.prov, it.spireDef, timeSec);
      else if (it.kind === 'indies') this._drawIndieCohortBillboard(ctx, it.proj, it.prov, it.indieInfo);
      else if (it.kind === 'army') armyBadges.push(this._drawArmyBillboard(ctx, it.proj, it.prov, it.army, timeSec));
    }
    // A foreground ridge's defenders may obscure part of a distant commander,
    // but its selectable shield must always remain above the sprite layer.
    for (const badge of armyBadges) this._drawArmyShield(ctx, badge);

    this._blocked = [...this.armyHitboxes, ...this.provinceHitboxes];
    this._anchors = new Map();
    for (const box of this._blocked) {
      const id = box.prov?.id ?? box.army.provinceId;
      const ext = this._anchors.get(id) || { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
      ext.left = Math.min(ext.left, box.x);
      ext.top = Math.min(ext.top, box.y);
      ext.right = Math.max(ext.right, box.x + box.w);
      ext.bottom = Math.max(ext.bottom, box.y + box.h);
      this._anchors.set(id, ext);
    }
    this._blocked.push(...this._provinceCenters);
    this._inspectorBox = this._inspectorBounds();
    if (this._inspectorBox) this._blocked.push(this._inspectorBox);
    this._mapLabels = [];
    labelItems.sort((a, b) => b.priority - a.priority || b.proj.scale - a.proj.scale);
    for (let i = 0; i < labelItems.length; i++) {
      const it = labelItems[i];
      this._drawProvincePlate(ctx, it.proj, it.prov, it.indieInfo, it.priority);
    }
  }

  _drawGroundShadow(ctx, x, y, rx, ry, alpha = 0.46) {
    ctx.save();
    const g = ctx.createRadialGradient(x, y, rx * 0.15, x, y, rx);
    g.addColorStop(0, `rgba(4, 3, 3, ${alpha})`);
    g.addColorStop(0.65, `rgba(4, 3, 3, ${alpha * 0.55})`);
    g.addColorStop(1, 'rgba(4, 3, 3, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x + rx * 0.18, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawSpireBillboard(ctx, proj, prov, spireDef, timeSec) {
    const s = clamp(proj.scale, 0.45, 2.35);
    const owner = this._getNation(spireDef.isThrone ? prov.throneClaimedBy : prov.ownerId);
    const sprite = getSpireSprite(prov.spire, owner?.color, owner?.secondaryColor);
    const baseSize = spireDef.isThrone ? 84 : prov.spire === 'great_spire' ? 81 : 68;
    const drawH = baseSize * s;
    const drawW = drawH * sprite.width / sprite.height;

    this._drawGroundShadow(ctx, proj.x, proj.y + 2 * s, drawW * 0.40, drawW * 0.16, 0.55);

    if (spireDef.isThrone) {
      const pulse = 0.65 + 0.35 * Math.sin(timeSec * 2.4 + prov.id);
      const rg = ctx.createRadialGradient(proj.x, proj.y, 2, proj.x, proj.y, drawW * 0.65);
      rg.addColorStop(0, rgba(spireDef.color, 0.38 * pulse));
      rg.addColorStop(1, rgba(spireDef.color, 0));
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.ellipse(proj.x, proj.y, drawW * 0.62, drawW * 0.25, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    paintSprite(ctx, sprite, proj.x, proj.y, drawH, false, this.cam.yawDeg);
    this.provinceHitboxes.push({ prov, x: proj.x - drawW * 0.4, y: proj.y - drawH * 0.86,
      w: drawW * 0.8, h: drawH * 0.93 });

    if (spireDef.isThrone) {
      const col = spireDef.color || '#e5b855';
      ctx.save();
      for (let k = 0; k < 5; k++) {
        const phase = (timeSec * 0.42 + k * 0.21 + prov.id * 0.13) % 1;
        const px = proj.x + Math.sin(timeSec * 1.9 + k * 2.3 + prov.id) * (drawW * 0.24);
        const py = proj.y - drawH * (0.18 + phase * 0.82);
        const alpha = Math.sin(phase * Math.PI) * 0.78;
        ctx.fillStyle = rgba(col, alpha);
        ctx.beginPath();
        ctx.arc(px, py, (1.4 + (1 - phase) * 1.3) * s, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    if ((prov.siegeTurns || 0) > 0 || (prov.fortMaxHp > 0 && prov.fortHp < prov.fortMaxHp)) {
      const ratio = clamp((prov.fortHp || 0) / Math.max(1, prov.fortMaxHp || 1), 0, 1);
      const barW = 30 * s;
      const barH = 3.5;
      const bx = proj.x - barW * 0.5;
      const by = proj.y + 4 * s;
      ctx.fillStyle = 'rgba(12, 10, 9, 0.85)';
      ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
      ctx.fillStyle = ratio > 0.5 ? '#c99b44' : '#c94336';
      ctx.fillRect(bx, by, barW * ratio, barH);
    }
  }

  _drawIndieCohortBillboard(ctx, proj, prov, indieInfo) {
    const s = clamp(proj.scale, 0.48, 2.35);
    const lead = indieInfo.lead;
    const sec = indieInfo.secondary;
    const primaryCol = '#706451';
    const accentCol = '#d3ad73';

    const count = indieInfo.totalCount;
    const figureCount = proj.scale < 0.48 ? 1 : count >= 18 ? 3 : count >= 8 ? 2 : 1;
    const baseDraw = (lead.size >= 4 ? 54 : 48) * s;

    const slots =
      figureCount === 3
        ? [
            { dx: -13 * s, dy: -3 * s, scale: 0.82, unit: sec || lead, flip: false },
            { dx:  13 * s, dy: -2 * s, scale: 0.82, unit: sec || lead, flip: true },
            { dx:   0,     dy:  2 * s, scale: 1.00, unit: lead,        flip: false },
          ]
        : figureCount === 2
        ? [
            { dx: -9 * s,  dy: -2 * s, scale: 0.86, unit: sec || lead, flip: false },
            { dx:  8 * s,  dy:  2 * s, scale: 0.98, unit: lead,        flip: true },
          ]
        : [{ dx: 0, dy: 0, scale: 1.0, unit: lead, flip: false }];

    for (let i = 0; i < slots.length; i++) {
      const sl = slots[i];
      const sprite = getUnitSprite(sl.unit.archetype, primaryCol, accentCol, 'idle', sl.unit.size || 2);
      const dw = baseDraw * sl.scale * (sl.unit.size >= 4 ? 1.15 : 1.0);
      const fx = proj.x + sl.dx;
      const fy = proj.y + sl.dy;

      this._drawGroundShadow(ctx, fx, fy + 1 * s, dw * 0.30, dw * 0.12, 0.48);

      paintSprite(ctx, sprite, fx, fy, dw, sl.flip, this.cam.yawDeg);
      this.provinceHitboxes.push({ prov, x: fx - dw * 0.3, y: fy - dw * 0.82, w: dw * 0.6, h: dw * 0.9 });
    }
  }

  _resolveArmyFacing(army, prov, proj) {
    const ownerId = army.nationId ?? army.ownerId;
    const targetId = army.targetProvinceId ?? army.orders?.moveTarget ?? army.orders?.targetProvinceId;
    const targetProv = targetId != null ? this._byId.get(targetId) : null;
    let dx = 0;
    let dy = 0;
    let marching = false;
    if (targetProv && targetProv.id !== prov.id) {
      dx = targetProv.x - prov.x;
      dy = targetProv.y - prov.y;
      marching = true;
    } else if (Array.isArray(prov.neighbors) && prov.neighbors.length) {
      let front = null;
      for (const nid of prov.neighbors) {
        const nb = this._byId.get(nid);
        if (nb && nb.ownerId !== ownerId) {
          front = nb;
          break;
        }
      }
      if (front) {
        dx = front.x - prov.x;
        dy = front.y - prov.y;
      }
    }
    const mapObj = this._getMap();
    if (Math.hypot(dx, dy) < 1e-3 && mapObj) {
      dx = (mapObj.width || 1200) * 0.5 - prov.x;
      dy = (mapObj.height || 800) * 0.5 - prov.y;
    }
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) return { flip: false, marching };
    const pAhead = this._project(prov.x + (dx / len) * 36, prov.y + (dy / len) * 36, 0);
    return { flip: pAhead.x < proj.x, marching };
  }

  _drawArmyBillboard(ctx, proj, prov, army, timeSec) {
    const s = clamp(proj.scale, 0.52, 2.0);
    const ownerId = army.nationId ?? army.ownerId;
    const nation = this._getNation(ownerId);
    const pCol = nation?.color || '#b8483c';
    const sCol = nation?.secondaryColor || '#dfb868';
    const isSelected = army.id === this.selectedArmyId || army.id === this.moveModeArmyId;
    const isPretender = Boolean(army.isPretender ?? army.commander?.isPretender);
    const troops = getArmyTotalCount(army);

    if (isSelected) {
      const pulse = 0.72 + 0.28 * Math.sin(timeSec * 4.4);
      const rx = 25 * s;
      const ry = 10.5 * s;
      ctx.save();
      const rg = ctx.createRadialGradient(proj.x, proj.y + 1 * s, rx * 0.3, proj.x, proj.y + 1 * s, rx * 1.25);
      rg.addColorStop(0, `rgba(242, 200, 96, ${0.34 * pulse})`);
      rg.addColorStop(1, 'rgba(242, 200, 96, 0)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.ellipse(proj.x, proj.y + 1 * s, rx * 1.2, ry * 1.25, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `rgba(246, 212, 114, ${0.88 * pulse})`;
      ctx.lineWidth = Math.max(1.6, 2.2 * s);
      ctx.beginPath();
      ctx.ellipse(proj.x, proj.y + 1 * s, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const cmdId = army.commanderUnitId || army.commander?.unitId;
    const cmdDef = cmdId ? getUnitDef(cmdId) : null;
    const cmdArch = army.spriteArchetype || army.commander?.spriteArchetype || cmdDef?.spriteArchetype || inferArchetypeFromId(cmdId);
    const cmdSize = isPretender ? Math.max(4, cmdDef?.size || 4) : (cmdDef?.size || 2);

    const sq0 = army.squads?.[0];
    const sq1 = army.squads?.[1] || sq0;
    const f0Def = sq0 ? getUnitDef(sq0.unitId) : null;
    const f1Def = sq1 ? getUnitDef(sq1.unitId) : null;
    const f0Arch = f0Def?.spriteArchetype || (sq0 ? inferArchetypeFromId(sq0.unitId) : null);
    const f1Arch = f1Def?.spriteArchetype || (sq1 ? inferArchetypeFromId(sq1.unitId) : f0Arch);

    const { flip: armyFlip, marching } = this._resolveArmyFacing(army, prov, proj);
    const marchCycle = ['walk_0', 'walk_1', 'walk_2', 'walk_1'];
    const armyPose = marching ? marchCycle[Math.floor(timeSec * 3.8 + prov.id) & 3] : 'idle';
    const marchBob = marching ? Math.abs(Math.sin(timeSec * 3.8 * Math.PI * 0.5 + prov.id)) * 1.4 * s : 0;

    const cmdDraw = (isPretender ? 63 : 51) * s;
    const flankDraw = 37 * s;
    if (troops >= 4 && f0Arch && proj.scale > 0.5) {
      const f0Pose = marching ? marchCycle[Math.floor(timeSec * 3.8 + prov.id + 1) & 3] : 'idle';
      const f0Sprite = getUnitSprite(f0Arch, pCol, sCol, f0Pose, f0Def?.size || 2);
      const lx = proj.x - 15 * s;
      const ly = proj.y - 4 * s - marchBob * 0.7;
      this._drawGroundShadow(ctx, lx, proj.y - 3 * s, flankDraw * 0.30, flankDraw * 0.12, 0.45);
      paintSprite(ctx, f0Sprite, lx, ly, flankDraw, armyFlip, this.cam.yawDeg);
    }
    if (troops >= 10 && f1Arch && proj.scale > 0.5) {
      const f1Pose = marching ? marchCycle[Math.floor(timeSec * 3.8 + prov.id + 2) & 3] : 'idle';
      const f1Sprite = getUnitSprite(f1Arch, pCol, sCol, f1Pose, f1Def?.size || 2);
      const rx = proj.x + 15 * s;
      const ry = proj.y - 3 * s - marchBob * 0.7;
      this._drawGroundShadow(ctx, rx, proj.y - 2 * s, flankDraw * 0.30, flankDraw * 0.12, 0.45);
      paintSprite(ctx, f1Sprite, rx, ry, flankDraw, armyFlip, this.cam.yawDeg);
    }

    // Fluttering Heraldic Nation War-Banner (anchored behind the army's facing direction)
    const bannerDir = armyFlip ? -1 : 1;
    const poleX = proj.x - bannerDir * 16 * s;
    const poleBaseY = proj.y + 1 * s;
    const poleTopY = proj.y - cmdDraw * 0.98;
    const wave = Math.sin(timeSec * 4.2 + prov.id) * 2.6 * s;
    const bW = 20 * s * bannerDir;
    const bH = 14 * s;

    ctx.save();
    ctx.strokeStyle = '#2c2520';
    ctx.lineWidth = Math.max(1.4, 2.0 * s);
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

    ctx.fillStyle = pCol;
    ctx.strokeStyle = '#181310';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(poleX, poleTopY + 1 * s);
    ctx.quadraticCurveTo(poleX + bW * 0.55, poleTopY + 1 * s + wave * 0.5, poleX + bW, poleTopY + 2 * s + wave);
    ctx.lineTo(poleX + bW * 0.78, poleTopY + bH * 0.55 + wave * 0.8);
    ctx.lineTo(poleX + bW, poleTopY + bH + wave * 0.9);
    ctx.quadraticCurveTo(poleX + bW * 0.5, poleTopY + bH + wave * 0.3, poleX, poleTopY + bH);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = sCol;
    ctx.lineWidth = Math.max(1.0, 1.8 * s);
    ctx.beginPath();
    ctx.moveTo(poleX + 1.5 * s * bannerDir, poleTopY + bH * 0.5);
    ctx.quadraticCurveTo(poleX + bW * 0.5, poleTopY + bH * 0.5 + wave * 0.5, poleX + bW * 0.76, poleTopY + bH * 0.54 + wave * 0.75);
    ctx.stroke();
    ctx.restore();

    // Heroic Upright Commander / Pretender Sprite
    this._drawGroundShadow(ctx, proj.x, proj.y + 2 * s, cmdDraw * 0.34, cmdDraw * 0.14, 0.55);
    if (isPretender) {
      const aura = ctx.createRadialGradient(proj.x, proj.y - cmdDraw * 0.42, 2, proj.x, proj.y - cmdDraw * 0.42, cmdDraw * 0.58);
      aura.addColorStop(0, rgba(sCol, 0.34));
      aura.addColorStop(1, rgba(sCol, 0));
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(proj.x, proj.y - cmdDraw * 0.42, cmdDraw * 0.58, 0, Math.PI * 2);
      ctx.fill();
    }
    const cmdSprite = getUnitSprite(cmdArch, pCol, sCol, armyPose, cmdSize);
    paintSprite(ctx, cmdSprite, proj.x, proj.y - marchBob, cmdDraw, armyFlip, this.cam.yawDeg);
    return { army, proj, s, troops, isSelected, pCol, poleTopY };
  }

  _drawArmyShield(ctx, { army, proj, s, troops, isSelected, pCol, poleTopY }) {
    const countStr = String(troops);
    const fSize = Math.round(clamp(10.5 * s, 11, 13));
    ctx.save();
    ctx.font = `700 ${fSize}px "Alegreya Sans", system-ui, sans-serif`;
    const tw = ctx.measureText(countStr).width;
    const pw = Math.max(24 * s, tw + 14);
    const ph = Math.max(16, fSize + 5);
    const bx = proj.x - pw * 0.5;
    const by = proj.y + 2 * s;

    roundedRectPath(ctx, bx, by, pw, ph, 2);
    ctx.fillStyle = isSelected ? 'rgba(26, 28, 30, 0.96)' : 'rgba(13, 16, 18, 0.90)';
    ctx.fill();
    ctx.strokeStyle = isSelected ? '#e2cd9f' : 'rgba(178, 154, 110, 0.42)';
    ctx.lineWidth = isSelected ? 1.5 : 1;
    ctx.stroke();

    ctx.fillStyle = pCol;
    ctx.fillRect(bx + 1.5, by + 2, 3, ph - 4);

    ctx.fillStyle = isSelected ? '#ebe4d5' : '#dfd8c8';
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

    const width = Math.max(pw, 44 * s);
    this.armyHitboxes.push({
      army,
      x: proj.x - width / 2,
      y: poleTopY - 4 * s,
      w: width,
      h: by + ph - poleTopY + 4 * s,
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
    const nameAlpha = priority >= 3 ? 1 : clamp((this.cam.zoom - .42) / .09, 0, 1);
    const name = prov.name || `Province ${prov.id}`;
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
    const compact = this.cam.zoom < .43 && !focused && priority < 3;
    const anchor = this._anchors.get(prov.id);
    const countTxt = indieInfo ? String(indieInfo.totalCount) : '';
    const subW = indieInfo ? 12 + this._labelWidth(ctx, countTxt) + 28 : 0;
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
      if (mode >= 2) {
        for (let distance = 32; distance <= (priority >= 3 || !compact ? 136 : 88); distance += 8) {
          for (let k = 0; k < 16; k++) {
            const angle = k * Math.PI / 8;
            shifts.push([distance * Math.cos(angle), distance * Math.sin(angle) - h]);
          }
        }
      }
      for (const [dx, dy] of shifts) {
        const candidate = { prov, x: Math.round(x + dx), y: Math.round(y + dy), w, h, bw, badge: countTxt, showName };
        if (candidate.x < 0 || candidate.y < 0 || candidate.x + w > this.width || candidate.y + h > this.height) continue;
        if (this._blocked.some(other => overlaps(candidate, other))) continue;
        plate = candidate;
        break;
      }
    }
    if (!plate) {
      ctx.restore();
      return;
    }
    this._blocked.push(plate);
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
      ctx.font = nameFont;
      ctx.globalAlpha = nameAlpha;
      const textX = isThrone ? proj.x + 6 : proj.x;
      ctx.lineWidth = 3.6;
      ctx.strokeStyle = 'rgba(7, 9, 11, 0.92)';
      ctx.lineJoin = 'round';
      ctx.strokeText(name, textX, yCursor, plate.w - 4 - crownW);
      ctx.fillStyle = isThrone || isSelected ? '#e2cd9f' : isHovered ? '#f7f1e3' : '#ebe4d5';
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

    // Typographic 1-line Garrison Readout: tiny skull + numeric count + 4 strength ticks (no pill box)
    if (indieInfo && !prov.ownerId) {
      ctx.font = badgeFont;
      const numW = this._labelWidth(ctx, countTxt);
      const ticksW = 4 * 4 + 3 * 2;
      const rowW = 10 + 3 + numW + 5 + ticksW;
      let rx = Math.round(proj.x - rowW * 0.5);
      const midY = Math.round(yCursor + bh * 0.5);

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
      rx += numW + 5;

      // 4 strength pip ticks
      const litTicks = indieInfo.style.ticks || 1;
      for (let t = 0; t < 4; t++) {
        const tx = rx + t * 6;
        const ty = midY - 3;
        ctx.fillStyle = 'rgba(7, 9, 11, 0.85)';
        ctx.fillRect(tx - 1, ty - 1, 5, 8);
        ctx.fillStyle = t < litTicks ? indieInfo.style.accent : 'rgba(235, 228, 213, 0.22)';
        ctx.fillRect(tx, ty, 3, 6);
      }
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

  _drawHoverTooltip(ctx, prov, activeArmy, friendlyIds, hostileIds) {
    const playerId = this.state?.playerNationId;
    const owner = this._getNation(prov.ownerId);
    const terrainDef = TERRAIN_TYPES[prov.terrain] || { name: prov.terrain || 'Wilds' };
    const spireDef = prov.spire ? SPIRE_TYPES[prov.spire] : null;
    const indieInfo = this._indies.get(prov.id);
    const armiesHere = (this.state?.armies || []).filter((a) => a.alive !== false && a.provinceId === prov.id);

    const lines = [];

    const yields = [];
    if (prov.goldIncome) yields.push(`+${prov.goldIncome} Gold`);
    if (prov.ironIncome) yields.push(`+${prov.ironIncome} Iron`);
    if (yields.length > 0) {
      lines.push({ text: yields.join('  ·  '), color: '#d9c496', size: 11, bold: false });
    }
    if (spireDef) {
      lines.push({ text: spireDef.isThrone ? `${spireDef.name} (${spireDef.ascensionPoints} PT)` : spireDef.name,
        color: '#efd08a', size: 12, bold: true });
    }

    const revealedSites = (prov.sites || []).filter(
      (s) => Array.isArray(s.discoveredBy) && s.discoveredBy.includes(playerId)
    );
    if (revealedSites.length > 0) {
      for (const site of revealedSites) {
        lines.push({ text: `${site.name} (+${site.gemIncome || 1} ${MAGIC_PATHS[site.path]?.name || site.path})`, color: '#c4a6f5', size: 11 });
      }
    }

    if (indieInfo && indieInfo.entries.length > 0) {
      lines.push({
        text: `Independents (${indieInfo.totalCount}) — ${indieInfo.style.label} Threat`,
        color: indieInfo.style.accent,
        size: 11,
        bold: true,
        gapTop: 5,
      });
      for (const e of indieInfo.entries) {
        lines.push({ text: `  ${e.count}× ${e.name}`, color: '#e8decc', size: 12, bold: false });
      }
    }
    if (armiesHere.length > 0) {
      lines.push({ text: `Armies Present (${armiesHere.length})`, color: '#d6bc84', size: 11, bold: true, gapTop: 5 });
      for (const a of armiesHere.slice(0, 4)) {
        const an = this._getNation(a.nationId ?? a.ownerId);
        const cnt = getArmyTotalCount(a);
        const cmdName = a.commander?.name || a.name || 'Force';
        lines.push({
          text: `  ${cmdName} (${cnt}) · ${an?.name || 'Host'}`,
          color: an?.id === playerId ? '#cde2b8' : '#e8b4a8',
          size: 11,
          bold: false,
        });
      }
    } else if (prov.ownerId && Array.isArray(prov.garrison) && prov.garrison.length > 0) {
      const gInfo = summarizeIndies({ ...prov, ownerId: null });
      if (gInfo) {
        lines.push({ text: `Garrison (${gInfo.totalCount})`, color: '#b8b0a0', size: 11, bold: true, gapTop: 5 });
        for (const e of gInfo.entries.slice(0, 3)) {
          lines.push({ text: `  ${e.count}× ${e.name}`, color: '#cfc8ba', size: 11, bold: false });
        }
      }
    }

    const isReachable = activeArmy && (friendlyIds.has(prov.id) || hostileIds.has(prov.id));
    if (activeArmy && activeArmy.provinceId !== prov.id && (isReachable || prov.ownerId !== playerId)) {
      const odds = computeBattleOdds(activeArmy, prov, this.state);
      const verb = this.moveModeArmyId !== null ? 'Click' : 'Right-click';
      const actionLine = odds.isHostile
        ? `${isReachable ? `${verb} to Attack  ·  ` : ''}Battle Odds: ${odds.label}`
        : `${verb} to March Here`;
      lines.push({ text: actionLine, color: odds.color, size: 11.5, bold: true, gapTop: 6 });
    }

    ctx.save();
    const padX = 12;
    const padY = 9;
    const title = prov.name || `Province ${prov.id}`;
    const sub = `${terrainDef.name}  ·  ${owner ? owner.name : 'Independent Region'}`;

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
    let tx = this.mouseX + 66;
    let ty = this.mouseY + 12;
    if (tx > maxX) tx = this.mouseX - boxW - 66;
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
