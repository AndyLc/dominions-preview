import { UNITS } from '../data/units.js';
import { LOOKS } from './looks.js';
import { SPRITE_BASELINE, createCanvas, drawFrame, finishFigure, glow, mixHex } from './paintKit.js';
import { NON_HUMANOID_ARCHETYPES, figureArt, paintUnit } from './unitBodies.js';
import { paintSpire } from './spireArt.js';
import { seatSprite } from './seat.js';

export { SPRITE_BASELINE } from './paintKit.js';

const roster = Object.values(UNITS);
// Keep the synchronous catalogue available even before the manifest arrives.
export const SPRITE_ARCHETYPES = [...new Set(roster.map(u => u.spriteArchetype))];
const highlighted = new Set(roster.filter(u => u.isCommander || u.size >= 4).map(u => u.spriteArchetype));
const aliases = new Map([
  ['mage', 'elf_mage'], ['infantry', 'halberd'], ['cavalry', 'knight'],
  ['dragon', 'wyrm'], ['spider', 'horror'], ['zombie', 'thrall'], ['gargoyle', 'demon'],
  ['arbalest', 'crossbow'], ['musket', 'musketeer'],
]);
const poses = new Set(['idle', 'walk', 'attack', 'shoot', 'cast', 'hit', 'dead']);
const raisedWeapons = new Set([
  'lich', 'elf_mage', 'mind_flayer', 'druid', 'dryad', 'matriarch', 'hierophant',
  'knight', 'paladin', 'halberd', 'warboss', 'skink', 'vampire', 'elf_blade', 'mummy',
  'sun_guard', 'bone_giant', 'runesmith', 'man_at_arms', 'castellan', 'free_captain',
]);
const neutral = '#8f7a5a';
let atlas = null;
let loading = null;

async function loadAtlases() {
  const base = new URL('../../assets/sprites/', import.meta.url);
  const response = await fetch(new URL('manifest.json', base));
  if (!response.ok) throw new Error(`Sprite manifest: HTTP ${response.status}`);
  const manifest = await response.json();
  // Extra knightly masters. The game still runs on their base figures without them.
  const extra = await fetch(new URL('variants.json', base))
    .then(r => r.ok ? r.json() : null).catch(() => null);
  const images = new Map();
  await Promise.all(Object.entries({ ...manifest.atlases, ...extra?.atlases }).map(async ([file, info]) => {
    const image = new Image();
    image.src = new URL(file, base).href;
    await image.decode();
    if (image.naturalWidth !== info.w || image.naturalHeight !== info.h) {
      throw new Error(`Unexpected atlas size: ${file}`);
    }
    images.set(file, image);
  }));

  function frames(rectangles) {
    return new Map(Object.entries(rectangles).map(([name, rect]) => {
      const image = images.get(rect.atlas);
      const { x, y, w, h } = rect;
      if (!image || !(x >= 0 && y >= 0 && w > 0 && h > 0 &&
          x + w <= image.naturalWidth && y + h <= image.naturalHeight)) {
        throw new Error(`Invalid sprite frame: ${name}`);
      }
      return [name, { ...rect, image, name, highlight: highlighted.has(name), colors: new Map() }];
    }));
  }

  const units = frames(manifest.units);
  const spires = frames(manifest.spires);
  if (!units.has('halberd') || !spires.has('citadel')) throw new Error('Missing fallback artwork');
  SPRITE_ARCHETYPES.splice(0, SPRITE_ARCHETYPES.length, ...units.keys());
  const baked = frames(extra?.units ?? {});
  const looks = new Map(Object.entries(LOOKS).map(([name, look]) => {
    const master = baked.get(name) ?? units.get(look.base);
    return [name, {
      ...master, name, look, kind: baked.has(name) ? name : look.base,
      highlight: highlighted.has(name), colors: new Map(),
    }];
  }));
  atlas = { units, spires, looks };
}

// An async wrapper would return a different promise on each call.
export function preloadSprites() {
  return loading ??= loadAtlases().catch(error => {
    loading = null;
    throw error;
  });
}

export function areSpritesReady() {
  return atlas !== null;
}

function unitFrame(name) {
  return atlas.units.get(aliases.get(name) ?? name) ?? atlas.looks.get(name) ?? atlas.units.get('halberd');
}

// Evict all poses of a palette together. Nested lookups avoid building strings
// or arrays for every soldier on every frame.
const recent = new Set();
const MAX_VARIANTS = 128;

function variant(frame, primary, accent) {
  let colors = frame.colors.get(primary);
  if (!colors) {
    colors = new Map();
    frame.colors.set(primary, colors);
  }
  let entry = colors.get(accent);
  if (entry) {
    recent.delete(entry);
  } else {
    entry = { frame, primary, accent, left: new Map(), right: new Map() };
    colors.set(accent, entry);
    if (recent.size >= MAX_VARIANTS) {
      const oldest = recent.values().next().value;
      const oldColors = oldest.frame.colors.get(oldest.primary);
      oldColors.delete(oldest.accent);
      if (!oldColors.size) oldest.frame.colors.delete(oldest.primary);
      recent.delete(oldest);
    }
  }
  recent.add(entry);
  return entry;
}

let unitPlaceholder;
let spirePlaceholder;

function silhouette(spire) {
  const canvas = createCanvas(192);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#15161b';
  ctx.strokeStyle = '#887755';
  ctx.lineWidth = 2;
  const path = new Path2D(spire
    ? 'M25 184V82H48V61L67 30L80 61V86H86V39L99 8L112 39V84H125V52L143 23L160 52V184Z'
    : 'M43 184L61 112L46 76L75 52L73 31L92 13L112 28L108 51L134 71L148 45L164 17L159 49L138 91L115 106L143 184H111L91 132L73 184Z');
  ctx.fill(path);
  ctx.stroke(path);
  return canvas;
}

export function getUnitSprite(archetype, factionColor = '#8c2d2d', accentColor = '#d4aa58',
                              pose = 'idle', size = 2, flipXArg = false) {
  if (!atlas) return unitPlaceholder ??= silhouette(false);
  const flip = typeof size === 'boolean' ? size : flipXArg;
  const frame = unitFrame(archetype);
  const entry = variant(frame, factionColor, accentColor);
  const cache = flip ? entry.left : entry.right;
  if (pose === 'ranged') pose = 'shoot';
  if (!poses.has(pose)) pose = 'idle';
  let sprite = cache.get(pose);
  if (!sprite) {
    sprite = paintUnit(frame, factionColor, accentColor, pose, flip, entry);
    cache.set(pose, sprite);
  }
  return sprite;
}

export function getSpireSprite(spireType = 'citadel', ownerColor = neutral, secondaryColor = '#d4b26a') {
  if (!atlas) return spirePlaceholder ??= silhouette(true);
  const frame = atlas.spires.get(spireType) ?? atlas.spires.get('citadel');
  const owned = ownerColor && ownerColor.toLowerCase() !== neutral && secondaryColor !== false;
  const owner = owned ? ownerColor : null;
  const trim = owned && typeof secondaryColor === 'string' ? secondaryColor : '#d4b26a';
  const entry = variant(frame, owner, trim);
  return entry.spire ??= paintSpire(frame, owner, trim);
}

export function getPortraitDataURL(archetype, factionColor = '#8c2d2d', accentColor = '#d4aa58') {
  if (!atlas) return getUnitSprite(archetype).toDataURL();
  const frame = unitFrame(archetype);
  const entry = variant(frame, factionColor, accentColor);
  if (entry.portrait) return entry.portrait;

  const canvas = createCanvas(192);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = mixHex('#4a4642', factionColor, .24);
  ctx.fillRect(0, 0, 192, 192);
  glow(ctx, 74, 70, 130, 130, '#c9b48e', 0.26);

  // Crop the lower body, not the crown. Keep creatures' off-center heads in view.
  const kind = frame.kind || frame.name;
  const creature = NON_HUMANOID_ARCHETYPES.has(kind);
  const raised = raisedWeapons.has(kind);
  const maxWidth = creature ? 194 : raised ? 234 : 260;
  const h = Math.min(creature ? 225 : 286, maxWidth * frame.h / frame.w);
  const top = creature && h < 190 ? (192 - h) / 2 : 12 - 0.057 * h;
  const cx = raised ? Math.min(96, 185 - h * frame.w / frame.h * 0.45) : 96;
  entry.art ??= figureArt(frame, factionColor);
  const figure = createCanvas(192);
  drawFrame(figure.getContext('2d'), entry.art, cx, top, h);
  finishFigure(ctx, figure, { width: 1.15, rim: .55 });

  entry.portrait = canvas.toDataURL();
  return entry.portrait;
}

export function getUnitArtDataURL(archetype, factionColor = '#8c2d2d', accentColor = '#d4aa58', flipX = false) {
  if (!atlas) return getUnitSprite(archetype).toDataURL();
  const frame = unitFrame(archetype);
  const entry = variant(frame, factionColor, accentColor);
  const key = flipX ? 'unitArtLeft' : 'unitArtRight';
  if (entry[key]) return entry[key];
  const sp = getUnitSprite(archetype, factionColor, accentColor, 'idle', 2, flipX);
  entry[key] = sp.toDataURL();
  return entry[key];
}

// A double-size master for the Setup stage. Enlarging softens the paint, so an
// unsharp pass brings the brushwork back before the shared finish.
export function getHeroArtDataURL(archetype, factionColor = '#8c2d2d', accentColor = '#d4aa58', terrain = 'plains') {
  if (!atlas) return getUnitSprite(archetype).toDataURL();
  const frame = unitFrame(archetype);
  const entry = variant(frame, factionColor, accentColor);
  entry.hero ??= {};
  if (entry.hero[terrain]) return entry.hero[terrain];
  const size = 640;
  entry.art ??= figureArt(frame, factionColor);
  const h = Math.min(size * .94, size * .95 * frame.h / frame.w);
  const figure = createCanvas(size);
  const fc = figure.getContext('2d', { willReadFrequently: true });
  drawFrame(fc, entry.art, size / 2, size * SPRITE_BASELINE - h * .97, h);
  const soft = createCanvas(size);
  const sc = soft.getContext('2d', { willReadFrequently: true });
  sc.filter = 'blur(2.2px)';
  sc.drawImage(figure, 0, 0);
  const pixels = fc.getImageData(0, 0, size, size), blur = sc.getImageData(0, 0, size, size).data;
  const data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 24) continue;
    const k = blur[i + 3] > 235 ? .7 : 0;
    for (let c = 0; c < 3; c++) data[i + c] += (data[i + c] - blur[i + c]) * k;
  }
  fc.putImageData(pixels, 0, 0);
  const canvas = createCanvas(size);
  finishFigure(canvas.getContext('2d'), figure, { width: 1.5, rim: .55 });
  return entry.hero[terrain] = seatSprite(canvas, terrain, { bare: true }).toDataURL();
}

export function getSpireArtDataURL(spireType = 'citadel', ownerColor = neutral, secondaryColor = '#d4b26a', terrain = null) {
  if (!atlas) return getSpireSprite(spireType).toDataURL();
  const frame = atlas.spires.get(spireType) ?? atlas.spires.get('citadel');
  const owned = ownerColor && ownerColor.toLowerCase() !== neutral && secondaryColor !== false;
  const owner = owned ? ownerColor : null;
  const trim = owned && typeof secondaryColor === 'string' ? secondaryColor : '#d4b26a';
  const entry = variant(frame, owner, trim);
  entry.spireArt ??= {};
  if (entry.spireArt[terrain]) return entry.spireArt[terrain];
  const sp = getSpireSprite(spireType, ownerColor, secondaryColor);
  return entry.spireArt[terrain] = (terrain ? seatSprite(sp, terrain, { building: true }) : sp).toDataURL();
}

export function clearSpriteCache() {
  for (const entry of recent) entry.frame.colors.clear();
  recent.clear();
  unitPlaceholder = spirePlaceholder = undefined;
}
