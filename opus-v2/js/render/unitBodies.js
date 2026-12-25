import { FACTIONS_BY_ID } from '../data/factions.js';
import { gradePixels } from './looks.js';
import { SPRITE_BASELINE, createCanvas, drawFrame, finishFigure, glow, hexToRgb, lighten, makeSeededRng, rgba } from './paintKit.js';

export const NON_HUMANOID_ARCHETYPES = new Set([
  'wyrm', 'wolf', 'hellhound', 'jaguar', 'griffin', 'serpent', 'bat_swarm',
  'harpy', 'centaur', 'kraken', 'horror', 'abomination', 'treant', 'oak',
  'monolith', 'elemental_fire', 'elemental_water', 'elemental_earth',
  'elemental_air', 'cannon', 'trebuchet', 'chariot',
  'oath_lancer', 'cataphract', 'moon_lancer', 'free_lancer',
]);
// These never touch the ground plane, so they carry no painted contact shadow.
const AIRBORNE = new Set(['griffin', 'harpy', 'bat_swarm', 'imp', 'elemental_air', 'wraith']);

const WIDE = new Set(['wyrm', 'chariot', 'centaur', 'griffin', 'cannon', 'trebuchet', 'kraken']);
// Offsets from the feet, in sprite heights, shared with battle projectiles.
export const CAST_FOCUS = { x: 0.26, y: 0.76 };

// Restrict the dye to known textile regions (left, top, right, bottom).
// In particular, red wings, embers and the matriarch's staff are not cloth.
const CLOTH_BOUNDS = {
  knight: [0, 0, .68, 1], paladin: [0, .27, .66, 1], sun_guard: [0, .37, .7, 1],
  halberd: [0, .3, .72, 1], crossbow: [.1, .18, .68, .77],
  skeleton: [0, .35, .76, 1], vampire: [0, .23, .72, 1], matriarch: [0, .26, .69, 1],
  warboss: [0, .19, .48, .86], centaur: [.18, 0, .77, .62], chariot: [.12, 0, .78, .66],
};
// Atlas master behind a heraldic look; pose and dye tables are keyed by it.
const kind = frame => frame.kind || frame.name;
const CLOTH_HUES = {
  [FACTIONS_BY_ID.valen.color]: null, // The original crimson complements Valen steel.
  [FACTIONS_BY_ID.shroud.color]: '#28b79e',
  [FACTIONS_BY_ID.thorn.color]: '#339e56',
  [FACTIONS_BY_ID.solis.color]: '#e1a440',
  [FACTIONS_BY_ID.nifl.color]: '#427acd',
};
const linear = Float64Array.from({ length: 256 }, (_, i) =>
  i <= 10 ? i / 3294.6 : ((i / 255 + .055) / 1.055) ** 2.4);
const srgb = c => 255 * (c <= .0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - .055);
const luminance = (r, g, b) => .2126 * r + .7152 * g + .0722 * b;

// Heraldry first, then the shared darkroom grade. Cached once per palette.
export function figureArt(frame, primary) {
  const source = heraldicFrame(frame, primary);
  const { w, h } = frame;
  const image = document.createElement('canvas');
  image.width = w; image.height = h;
  const ctx = image.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source.image, source.x, source.y, w, h, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h);
  gradePixels(pixels, frame.look);
  // Find where the figure really stands so its shadow sits under the feet.
  let left = w, right = 0;
  for (let y = Math.floor(h * .9); y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (pixels.data[(y * w + x) * 4 + 3] > 150) { left = Math.min(left, x); right = Math.max(right, x); }
    }
  }
  ctx.putImageData(pixels, 0, 0);
  const feet = right > left ? { x: (left + right) / 2 / w - .5, half: (right - left) / 2 / w } : { x: 0, half: .3 };
  return { ...frame, x: 0, y: 0, image, feet };
}

// Dye a native-resolution copy once per palette, before posing, lighting or portrait cropping.
export function heraldicFrame(frame, primary) {
  const bounds = CLOTH_BOUNDS[kind(frame)];
  if (!bounds || typeof primary !== 'string') return frame;
  const key = primary.toLowerCase();
  const dye = Object.hasOwn(CLOTH_HUES, key) ? CLOTH_HUES[key] : primary;
  if (!dye) return frame;
  const rgb = hexToRgb(dye);
  const min = Math.min(...rgb), max = Math.max(...rgb);
  const crimson = rgb[0] === max && Math.abs(rgb[1] - rgb[2]) < (max - min) * .25;
  if (!max || max - min < max * .3 || crimson) return frame;
  const [dr, dg, db] = rgb.map(c => (linear[c] - linear[min]) / (linear[max] - linear[min]));
  const dyeY = luminance(dr, dg, db);
  const { w, h } = frame;
  const image = createCanvas(w, h);
  const ctx = image.getContext('2d');
  drawFrame(ctx, frame, w / 2, 0, h);
  const pixels = ctx.getImageData(0, 0, w, h);
  const data = pixels.data;
  const [left, top, right, bottom] = bounds;
  for (let y = Math.floor(top * h); y < bottom * h; y++) {
    for (let x = Math.floor(left * w); x < right * w; x++) {
      const i = (y * w + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (data[i + 3] < 128 || r < 16 || r <= Math.max(g, b)) continue;
      const low = Math.min(g, b);
      const hue = 60 * (g - b) / (r - low);
      const saturation = (r - low) / r;
      const mask = Math.min(1, (saturation - .4) / .25, (hue + 23) / 10, (10 - hue) / 5);
      if (mask <= 0) continue;

      // Move only chroma in linear light. Limit it by the available highlight
      // headroom rather than clipping a channel and flattening the folds.
      const Y = luminance(linear[r], linear[g], linear[b]);
      const chroma = Math.min((Y - linear[low]) / dyeY, (1 - Y) / (1 - dyeY));
      data[i]     = srgb(linear[r] + mask * (Y + chroma * (dr - dyeY) - linear[r]));
      data[i + 1] = srgb(linear[g] + mask * (Y + chroma * (dg - dyeY) - linear[g]));
      data[i + 2] = srgb(linear[b] + mask * (Y + chroma * (db - dyeY) - linear[b]));
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return { ...frame, x: 0, y: 0, image };
}

// Normalized release points in the artwork, before the attack lean and mirror.
const SHOT_FOCUS = {
  archer: [.93, .32], elf_archer: [.92, .33], crossbow: [.92, .19],
  musketeer: [.93, .08], cannon: [.89, .16], trebuchet: [.86, .09],
  chariot: [.55, .09], alchemist: [.8, .54], mind_flayer: [.81, .16],
  lich: [.85, .15], elf_mage: [.83, .2], matriarch: [.81, .15],
  priest: [.79, .16], hierophant: [.79, .17], druid: [.82, .2], plague_monk: [.84, .45],
};
const BEAST_FOCUS = {
  wyrm: [.9, .52], hellhound: [.85, .5], wolf: [.89, .52], griffin: [.9, .45],
  jaguar: [.86, .5], serpent: [.84, .3], kraken: [.84, .48], oak: [.72, .59],
};

function attackBurst(ctx, name, w, h, accent, ranged) {
  const shot = SHOT_FOCUS[name] || (ranged && [.86, .42]);
  const [u, v] = shot || BEAST_FOCUS[name] || [.84, .54];
  const fire = name === 'wyrm' || name === 'hellhound' || name === 'elemental_fire';
  const color = fire ? '#ff8b32' : shot ? '#ffcb72' : accent;
  const rand = makeSeededRng(name);
  ctx.translate((u - .5) * w, (v - .5) * h);
  ctx.globalCompositeOperation = 'screen';
  glow(ctx, 0, 0, shot ? 12 : 23, shot ? 9 : 18, color, .55);
  glow(ctx, 0, 0, 5, 5, '#fff2c9', .9);
  ctx.fillStyle = lighten(color, .42);
  for (let i = 0; i < 7; i++) {
    const a = (rand() - .5) * (shot ? 4.5 : 2.7);
    const length = (shot ? 7 : 14) + rand() * (shot ? 8 : 13);
    ctx.save();
    ctx.rotate(a);
    ctx.globalAlpha = .46 + .42 * rand();
    ctx.beginPath();
    ctx.moveTo(shot ? 0 : 5, -1);
    if (shot) ctx.lineTo(length, 0);
    else ctx.quadraticCurveTo(length * .7, -1, length, -6);
    ctx.lineTo(length * .4, 1.5);
    ctx.fill();
    ctx.restore();
  }
}

function slash(ctx, width, height) {
  const x = width - 6;
  const glint = ctx.createLinearGradient(0, 32, 0, height - 22);
  glint.addColorStop(0, 'rgba(255,209,119,0)');
  glint.addColorStop(0.42, '#fce7af');
  glint.addColorStop(0.54, '#f7fcff');
  glint.addColorStop(1, 'rgba(156,192,218,0)');
  ctx.fillStyle = glint;
  ctx.beginPath();
  ctx.moveTo(x - 48, 32);
  ctx.bezierCurveTo(x + 6, 60, x + 12, 123, x - 28, height - 22);
  ctx.bezierCurveTo(x + 6, 118, x, 62, x - 48, 32);
  ctx.fill();
}

function spellLight(ctx, frame, cx, accent) {
  const rand = makeSeededRng(kind(frame));
  const x = cx + CAST_FOCUS.x * ctx.canvas.height;
  const y = (SPRITE_BASELINE - CAST_FOCUS.y) * ctx.canvas.height;
  ctx.globalCompositeOperation = 'screen';
  glow(ctx, cx + 14, 67, 72, 66, accent, 0.42);
  glow(ctx, x, y, 34, 34, accent, 0.75);
  glow(ctx, x, y, 10, 10, '#fff4cc', 0.86);
  ctx.fillStyle = lighten(accent, 0.58);
  for (let i = 0; i < 14; i++) {
    ctx.globalAlpha = 0.4 + 0.6 * rand();
    ctx.beginPath();
    ctx.ellipse(cx - 32 + rand() * 114, 10 + rand() * 83, 0.9, 1 + rand() * 1.8, 0.4, 0, 2 * Math.PI);
    ctx.fill();
  }
}

export function paintUnit(frame, primary, accent, pose, flip, palette = {}) {
  const art = palette.art ??= figureArt(frame, primary);
  const name = kind(frame);
  const width = WIDE.has(name) || frame.w > frame.h ? 224 : 192;
  const height = 192;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const cx = width / 2;
  const floor = height * SPRITE_BASELINE;
  const ratio = frame.w / frame.h;
  ctx.save();
  if (flip) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }

  if (pose === 'dead') {
    // Project the fallen figure onto the foreshortened battlefield plane.
    const angle = -80 * Math.PI / 180;
    const h = Math.min(182, (width - 6) / (Math.abs(Math.sin(angle)) + ratio * Math.cos(angle)));
    const span = h * (Math.cos(angle) + ratio * Math.abs(Math.sin(angle)));
    ctx.translate(cx, floor);
    ctx.scale(1, 0.46);
    ctx.translate(0, -span * 0.42);
    ctx.rotate(angle);
    ctx.filter = 'brightness(55%) saturate(55%)';
    drawFrame(ctx, art, 0, -h / 2, h);
    ctx.restore();
    return canvas;
  }

  const tilt = pose === 'walk' ? 4.5 : pose === 'attack' ? 9 : pose === 'hit' ? -6 : 0;
  const shift = pose === 'attack' ? 6 : pose === 'hit' ? -4 : 0;
  const angle = tilt * Math.PI / 180;
  // Packed frames have ~3% transparent padding below the feet and ~5% at the sides.
  const h = Math.min(182, (width - 6 - 2 * Math.abs(shift)) /
    (0.92 * ratio * Math.cos(angle) + Math.abs(Math.sin(angle))));
  const lift = pose === 'walk' ? 2 : 0;
  const { x: footX, half } = art.feet;
  if (!AIRBORNE.has(name)) {
    const reach = Math.max(18, Math.min(width * .44, (half + .05) * h * ratio));
    const at = cx + shift * .4 + footX * h * ratio;
    glow(ctx, at + 2, floor, reach * .92, 5, '#221d1a', .5);
  }
  const figure = createCanvas(width, height);
  const fc = figure.getContext('2d');
  if (flip) {
    fc.translate(width, 0);
    fc.scale(-1, 1);
  }
  fc.translate(cx + shift, floor - h * 0.47 - lift - h * ratio * Math.abs(Math.sin(angle)) * 0.2);
  fc.rotate(angle);
  drawFrame(fc, art, 0, -h / 2, h);
  // Lighting is applied in screen space so mirrored ranks share one sun.
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  finishFigure(ctx, figure);
  ctx.restore();
  ctx.save();
  ctx.translate(cx + shift, floor - h * 0.47 - lift - h * ratio * Math.abs(Math.sin(angle)) * 0.2);
  ctx.rotate(angle);
  const burst = pose === 'shoot' || (pose === 'attack' &&
    (SHOT_FOCUS[name] || NON_HUMANOID_ARCHETYPES.has(name)));
  if (burst) attackBurst(ctx, name, h * ratio, h, accent, pose === 'shoot');
  ctx.restore();

  if (pose === 'attack' && !burst) {
    slash(ctx, width, height);
  } else if (pose === 'cast') {
    spellLight(ctx, frame, cx, accent);
  } else if (pose === 'hit') {
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = 'rgba(209, 30, 25, 0.24)';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.restore();
  return canvas;
}
