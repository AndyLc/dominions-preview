import { UNITS } from '../data/units.js';
import { createCanvas, drawFrame, glow } from './paintKit.js';
import { NON_HUMANOID_ARCHETYPES, heraldicFrame, paintUnit } from './unitBodies.js';
import { clearDeathCache, getCorpseSprite } from './deathEffects.js';
import { paintSpire, paintLandmark } from './spireArt.js';
import { POI_TYPES } from '../data/constants.js';

export { SPRITE_BASELINE } from './paintKit.js';

const roster = Object.values(UNITS);
// Keep the synchronous catalogue available even before the manifest arrives.
export const SPRITE_ARCHETYPES = [...new Set(roster.map(u => u.spriteArchetype))];
const highlighted = new Set(roster.filter(u => u.isCommander || u.size >= 4).map(u => u.spriteArchetype));
const aliases = new Map([
  ['mage', 'elf_mage'], ['infantry', 'halberd'], ['cavalry', 'knight'],
  ['dragon', 'wyrm'], ['zombie', 'thrall'], ['gargoyle', 'demon'],
  ['arbalest', 'crossbow'], ['musket', 'musketeer'],
]);
const poses = new Set([
  'idle',
  'walk_0', 'walk_1', 'walk_2',
  'attack', 'attack_0',
  'shoot', 'shoot_0',
  'cast', 'cast_0',
  'hit',
]);
const poseAliases = new Map([
  ['walk', 'walk_0'],
  ['attack_1', 'attack'],
  ['attack_2', 'attack'],
  ['ranged', 'shoot'],
  ['shoot_1', 'shoot'],
  ['cast_1', 'cast'],
  ['dead', 'dead_0'],
]);
const raisedWeapons = new Set([
  'lich', 'elf_mage', 'mind_flayer', 'druid', 'dryad', 'matriarch', 'hierophant',
  'knight', 'paladin', 'halberd', 'warboss', 'skink', 'vampire', 'elf_blade', 'mummy',
  'sun_guard', 'bone_giant', 'runesmith',
]);
// Portrait centre and square crop width, as fractions of the source frame.
const creaturePortraits = {
  bear: [.73, .42, .46], boar: [.71, .49, .51], stag: [.64, .45, .83],
  spider: [.64, .46, .5], ant: [.72, .43, .5], crab: [.65, .44, .65],
  hydra: [.58, .39, .79], sea_serpent: [.69, .34, .59],
};
const neutral = '#8f7a5a';
let atlas = null;
let loading = null;

async function loadAtlases() {
  const base = new URL('../../assets/sprites/', import.meta.url);
  const response = await fetch(new URL('manifest.json', base));
  if (!response.ok) throw new Error(`Sprite manifest: HTTP ${response.status}`);
  const manifest = await response.json();
  const images = new Map();
  await Promise.all(Object.entries(manifest.atlases).map(async ([file, info]) => {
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
  const attacks = manifest.attacks ? frames(manifest.attacks) : new Map();
  for (const [name, unit] of units) {
    unit.attackFrame = attacks.get(name) ?? null;
  }
  const spires = frames(manifest.spires);
  for (const name of Object.keys(POI_TYPES)) {
    if (!spires.has(name)) spires.set(name, { name, procedural: true, colors: new Map() });
  }
  if (!units.has('halberd') || !spires.has('citadel')) throw new Error('Missing fallback artwork');
  SPRITE_ARCHETYPES.splice(0, SPRITE_ARCHETYPES.length, ...units.keys());
  atlas = { units, attacks, spires };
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
  return atlas.units.get(aliases.get(name) ?? name) ?? atlas.units.get('halberd');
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
  const flip = typeof size === 'boolean' ? size : flipXArg;
  pose = poseAliases.get(pose) ?? pose;
  if (pose === 'dead_0' || pose === 'dead_1' || pose === 'dead_2') {
    const name = archetype === 'cavalry' || archetype === 'zombie' ? archetype : aliases.get(archetype) ?? archetype;
    return getCorpseSprite(name, factionColor, accentColor, Number(pose[5]), flip);
  }
  if (!atlas) return unitPlaceholder ??= silhouette(false);
  const frame = unitFrame(archetype);
  const entry = variant(frame, factionColor, accentColor);
  const cache = flip ? entry.left : entry.right;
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
  return entry.spire ??= frame.procedural ? paintLandmark(frame.name, owner, trim) : paintSpire(frame, owner, trim);
}

export function getPortraitDataURL(archetype, factionColor = '#8c2d2d', accentColor = '#d4aa58') {
  if (!atlas) return getUnitSprite(archetype).toDataURL();
  const frame = unitFrame(archetype);
  const entry = variant(frame, factionColor, accentColor);
  if (entry.portrait) return entry.portrait;

  const canvas = createCanvas(192);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0b0a0d';
  ctx.fillRect(0, 0, 192, 192);
  glow(ctx, 87, 92, 125, 134, factionColor, 0.54);
  glow(ctx, 120, 61, 91, 80, accentColor, 0.28);

  // Crop the lower body, not the crown. Keep creatures' off-center heads in view.
  const creature = NON_HUMANOID_ARCHETYPES.has(frame.name);
  const raised = raisedWeapons.has(frame.name);
  const maxWidth = creature ? 194 : raised ? 234 : 260;
  const h = Math.min(creature ? 225 : 286, maxWidth * frame.h / frame.w);
  const top = creature && h < 190 ? (192 - h) / 2 : 12 - 0.057 * h;
  const cx = raised ? Math.min(96, 185 - h * frame.w / frame.h * 0.45) : 96;
  entry.art ??= heraldicFrame(frame, factionColor);
  const focus = creaturePortraits[frame.name];
  if (focus) {
    const [u, v, span] = focus;
    const width = canvas.width / span;
    const height = width * frame.h / frame.w;
    drawFrame(ctx, entry.art, 96 + (.5 - u) * width, 96 - v * height, height);
  } else {
    drawFrame(ctx, entry.art, cx, top, h);
  }

  const vignette = ctx.createRadialGradient(96, 77, 58, 96, 77, 139);
  vignette.addColorStop(0, 'rgba(5,4,6,0)');
  vignette.addColorStop(1, 'rgba(5,4,6,0.83)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, 192, 192);
  ctx.strokeStyle = 'rgba(190,150,91,0.6)';
  ctx.strokeRect(2.5, 2.5, 187, 187);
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

export function getSpireArtDataURL(spireType = 'citadel', ownerColor = neutral, secondaryColor = '#d4b26a') {
  if (!atlas) return getSpireSprite(spireType).toDataURL();
  const frame = atlas.spires.get(spireType) ?? atlas.spires.get('citadel');
  const owned = ownerColor && ownerColor.toLowerCase() !== neutral && secondaryColor !== false;
  const owner = owned ? ownerColor : null;
  const trim = owned && typeof secondaryColor === 'string' ? secondaryColor : '#d4b26a';
  const entry = variant(frame, owner, trim);
  if (entry.spireArt) return entry.spireArt;
  const sp = getSpireSprite(spireType, ownerColor, secondaryColor);
  entry.spireArt = sp.toDataURL();
  return entry.spireArt;
}

export function clearSpriteCache() {
  clearDeathCache();
  for (const entry of recent) entry.frame.colors.clear();
  recent.clear();
  unitPlaceholder = spirePlaceholder = undefined;
}
