import { SPRITE_BASELINE, createCanvas, hexToRgb, makeSeededRng, mixHex, rgba, rgbToHex } from './paintKit.js';

// What the ground does to a painting that stands on it. `shade` is the darkest tone that
// biome can show under open sky, `bounce` the light it throws back up, `turf` its cover.
export const GROUND = {
  plains:    { shade: '#322c20', bounce: '#9a8a50', turf: ['#6f6a36', '#8d8248', '#55512e'] },
  highlands: { shade: '#302f2f', bounce: '#8a8276', turf: ['#6d675c', '#8b8577', '#524e47'] },
  forest:    { shade: '#262e24', bounce: '#5f7444', turf: ['#465a34', '#5f7543', '#33442a'] },
  desert:    { shade: '#43321f', bounce: '#c69a60', turf: ['#a88250', '#c59f66', '#866440'] },
  tundra:    { shade: '#3a434c', bounce: '#b2c0c9', turf: ['#bac5cb', '#d9e1e4', '#93a1aa'] },
  swamp:     { shade: '#293027', bounce: '#62754a', turf: ['#4e6040', '#687a50', '#394732'] },
  coast:     { shade: '#312f27', bounce: '#968f68', turf: ['#76704a', '#928b60', '#59543a'] },
  wastes:    { shade: '#33251f', bounce: '#8c5b47', turf: ['#64473b', '#7f5a4a', '#48322b'] },
};

// Shadow under open sky: cool and dark, never black.
export const SHADE = '#24232b';

const seated = new WeakMap();
const masks = new WeakMap();
const shades = new WeakMap();
let nextId = 0;

// A flat silhouette for the shadow pass, with an id that changes whenever the art does. It is
// kept small: scaling it back up softens the edge, where a blur per figure would cost seconds.
export function shadowOf(sprite, building = false) {
  let entry = masks.get(sprite);
  if (!entry) {
    const h = building ? 44 : 24;
    const canvas = createCanvas(Math.round(sprite.width * h / sprite.height), h), ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sprite, 0, 0, canvas.width, h);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#f00';
    ctx.fillRect(0, 0, canvas.width, h);
    masks.set(sprite, entry = { canvas, id: ++nextId });
  }
  return entry;
}

// The silhouette in miniature and in shadow colour, for hosts that cast hundreds in one frame.
export function shadeOf(sprite) {
  let canvas = shades.get(sprite);
  if (!canvas) {
    canvas = createCanvas(Math.round(sprite.width * 64 / sprite.height), 64);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sprite, 0, 0, canvas.width, 64);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = SHADE;
    ctx.fillRect(0, 0, canvas.width, 64);
    shades.set(sprite, canvas);
  }
  return canvas;
}

// Describe the ground from the colour it was actually rendered in, so turf, bounce light and
// shadow floor cannot drift from the terrain a sprite is standing on.
export function groundFrom([r, g, b]) {
  const step = v => Math.round(v / 8) * 8;
  const tone = rgbToHex(step(r), step(g), step(b));
  return {
    key: tone,
    shade: mixHex(mixHex(tone, '#1c1a1c', .62), '#3a322b', .3),
    bounce: mixHex(tone, '#ffe9bd', .16),
    worn: mixHex(tone, '#4a3a2a', .42),
    turf: [tone, mixHex(tone, '#f3e6c0', .16), mixHex(tone, '#262019', .26)],
  };
}

// Repaint a figure as it would look standing in one biome: same sky in its shadows, same
// light off the soil, and turf growing over its feet.
export function seatSprite(sprite, land, { building = false, aloft = false, bare = false } = {}) {
  const ground = land?.turf ? land : GROUND[land] || GROUND.plains, key = (ground.key || land) + (aloft ? '^' : bare ? '-' : '');
  let lands = seated.get(sprite);
  if (!lands) seated.set(sprite, lands = new Map());
  let out = lands.get(key);
  if (!out) lands.set(key, out = paint(sprite, ground, building, aloft, bare));
  return out;
}

function paint(sprite, ground, building, aloft, bare) {
  const { width: w, height: h } = sprite;
  const out = createCanvas(w, h), ctx = out.getContext('2d', { willReadFrequently: true });
  const floor = h * SPRITE_BASELINE;
  const wash = (mode, fill, alpha = 1) => {
    ctx.globalCompositeOperation = mode;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, w, h);
  };
  ctx.drawImage(sprite, 0, 0);
  // Open sky fills the shadows on the figure exactly as it fills those on the hills.
  wash('lighten', ground.shade);
  wash('saturation', '#808080', .15);
  const sun = ctx.createLinearGradient(w * .12, h * .1, w * .9, h * .75);
  sun.addColorStop(0, 'rgba(255,222,160,.42)');
  sun.addColorStop(.48, 'rgba(255,222,160,0)');
  sun.addColorStop(1, rgba(ground.shade, .5));
  wash('soft-light', sun);
  const reach = h * (building ? .34 : .42);
  const bounce = ctx.createLinearGradient(0, floor, 0, floor - reach);
  bounce.addColorStop(0, rgba(ground.bounce, .38));
  bounce.addColorStop(1, rgba(ground.bounce, 0));
  wash('source-over', bounce);
  const crease = ctx.createLinearGradient(0, floor, 0, floor - h * (building ? .11 : .05));
  crease.addColorStop(0, rgba(ground.shade, .62));
  crease.addColorStop(1, rgba(ground.shade, 0));
  wash('source-over', crease);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.globalAlpha = 1;
  ctx.drawImage(sprite, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  if (!aloft) bed(ctx, w, h, floor, ground, building, bare);
  return out;
}

// Follow the lowest painted edge column by column. Wear it away unevenly, then let the
// local cover grow over the seam so the foot is in the ground instead of on it.
function bed(ctx, w, h, floor, ground, building, bare) {
  const image = ctx.getImageData(0, 0, w, h), data = image.data;
  const rand = makeSeededRng(w * 31 + h);
  const k = h / (building ? 288 : 192);
  const limit = floor - h * (building ? .17 : .045);
  const edge = new Int16Array(w).fill(-1);
  for (let x = 0; x < w; x++) {
    for (let y = h - 1; y > limit; y--) {
      if (data[(y * w + x) * 4 + 3] > 150) { edge[x] = y; break; }
    }
  }
  const [r, g, b] = hexToRgb(ground.turf[2]);
  let wear = 0;
  for (let x = 0; x < w; x++) {
    if (x % Math.round(3 * k) === 0) wear = rand();
    if (edge[x] < 0) continue;
    const deep = (building ? 4 + wear * 6 : 2 + wear * 2.5) * k;
    for (let y = edge[x]; y > edge[x] - deep; y--) {
      const i = (y * w + x) * 4, t = 1 - (edge[x] - y) / deep;
      data[i] += (r - data[i]) * t * .8;
      data[i + 1] += (g - data[i + 1]) * t * .8;
      data[i + 2] += (b - data[i + 2]) * t * .8;
      data[i + 3] *= 1 - t * t * .85;
    }
    for (let y = edge[x] + 1; y < h; y++) data[(y * w + x) * 4 + 3] *= .4;
  }
  ctx.putImageData(image, 0, 0);
  if (building) return bank(ctx, edge, limit, k, ground);
  if (bare) return;
  ctx.lineCap = 'round';
  const step = 9 * k;
  for (let x = 2; x < w - 2; x += step * (.6 + rand())) {
    const y = edge[Math.floor(x)];
    if (y < 0 || rand() < .25) continue;
    const size = (3 + rand() * 4) * k;
    for (let blade = 0; blade < 3; blade++) {
      ctx.strokeStyle = ground.turf[Math.floor(rand() * 3)];
      ctx.globalAlpha = .4 + rand() * .45;
      ctx.lineWidth = 1.4 * k;
      const foot = x + (rand() - .5) * size, lean = (rand() - .4) * size * .7;
      ctx.beginPath();
      ctx.moveTo(foot, y + 1.5);
      ctx.quadraticCurveTo(foot, y - size * .5, foot + lean, y - size * (.5 + rand() * .6));
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

// Soil banked against a foundation. It follows the lowest stones as one smooth line, bridging
// the gaps between towers, and takes the colour of the shaded earth in front of the wall. Any
// lighter and it reads as the rim of a plinth, with the whole keep hovering on it.
function bank(ctx, edge, limit, k, ground) {
  const w = edge.length, reach = Math.round(16 * k);
  const low = Float32Array.from(edge, (_, x) => {
    let y = -1;
    for (let i = Math.max(0, x - reach); i <= Math.min(w - 1, x + reach); i++) y = Math.max(y, edge[i]);
    return y;
  });
  const tone = mixHex(ground.turf[0], ground.shade, .72);
  for (let x = 0; x < w; x++) {
    let sum = 0, count = 0;
    for (let i = x - reach; i <= x + reach; i++) {
      if (i < 0 || i >= w || low[i] < 0) continue;
      sum += low[i];
      count++;
    }
    const cover = count / (reach * 2 + 1);
    if (cover < .2) continue;
    const y = Math.max(limit, sum / count) + Math.sin(x * .19 / k) * 1.1 * k;
    const soil = ctx.createLinearGradient(0, y - 15 * k, 0, y + 9 * k);
    soil.addColorStop(0, rgba(tone, 0));
    soil.addColorStop(.58, rgba(tone, .66 * Math.min(1, cover * 1.5)));
    soil.addColorStop(1, rgba(tone, 0));
    ctx.fillStyle = soil;
    ctx.fillRect(x, y - 15 * k, 1, 24 * k);
  }
}
