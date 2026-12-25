// The Setup screen's backdrop: the realm's own country under an open sky, with its great
// spire on the skyline and real ground for the leader to stand on. No frame, no plinth.

import { SPRITE_BASELINE, createCanvas, glow, hexToRgb, makeSeededRng, mixHex, rgba } from './paintKit.js';
import { getSpireSprite } from './sprites.js';
import { GROUND, seatSprite } from './seat.js';

const HOME_SPIRE = {
  valen: 'citadel', shroud: 'throne_death', moloch: 'throne_fire', thorn: 'throne_verdant',
  solis: 'great_spire', khaz: 'throne_iron', abyss: 'throne_stars', nifl: 'throne_frost',
  khem: 'throne_death', krag: 'ancient_tower', vael: 'throne_stars', blight: 'throne_verdant',
  aethel: 'great_spire', brass: 'throne_iron', chalice: 'throne_blood', xibalba: 'throne_blood',
};

// Zenith, horizon and relief for each homeland. The realm's own colour tints the air.
const SKIES = {
  plains: ['#3d4350', '#a2937c', .5],
  swamp: ['#38423f', '#8d9678', .4],
  wastes: ['#44383a', '#b07a5c', .55],
  forest: ['#37433f', '#96a07f', .45],
  desert: ['#4b4648', '#c4a077', .55],
  highlands: ['#3d4452', '#a3a4a4', .8],
  coast: ['#38475a', '#9aa9a8', .4],
  tundra: ['#435062', '#b4c1ca', .7],
};

// Tileable value noise, baked once and layered for cloud, fog and stone.
const NOISE = 256;
let noise = null;

function noiseField() {
  if (noise) return noise;
  const rng = makeSeededRng('ashen-sky');
  noise = new Float32Array(NOISE * NOISE);
  let norm = 0;
  for (let cells = 4, amp = 1; cells <= 128; cells *= 2, amp *= .54) {
    const grid = Float32Array.from({ length: cells * cells }, rng);
    const step = cells / NOISE;
    norm += amp;
    for (let y = 0; y < NOISE; y++) {
      const gy = Math.floor(y * step), fy = y * step - gy, sy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < NOISE; x++) {
        const gx = Math.floor(x * step), fx = x * step - gx, sx = fx * fx * (3 - 2 * fx);
        const a = grid[gy * cells + gx], b = grid[gy * cells + (gx + 1) % cells];
        const c = grid[((gy + 1) % cells) * cells + gx], d = grid[((gy + 1) % cells) * cells + (gx + 1) % cells];
        noise[y * NOISE + x] += amp * (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy);
      }
    }
  }
  for (let i = 0; i < noise.length; i++) noise[i] /= norm;
  return noise;
}

const clouds = new Map();

function cloudTexture(color, low, high) {
  const key = `${color}|${low}|${high}`;
  if (clouds.has(key)) return clouds.get(key);
  const field = noiseField();
  const canvas = createCanvas(NOISE);
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(NOISE, NOISE);
  const [r, g, b] = hexToRgb(color);
  for (let i = 0; i < field.length; i++) {
    const t = Math.max(0, Math.min(1, (field[i] - low) / (high - low)));
    image.data[i * 4] = r;
    image.data[i * 4 + 1] = g;
    image.data[i * 4 + 2] = b;
    image.data[i * 4 + 3] = 255 * t * t * (3 - 2 * t);
  }
  ctx.putImageData(image, 0, 0);
  if (clouds.size > 24) clouds.clear();
  clouds.set(key, canvas);
  return canvas;
}

function verticalFade(ctx, w, y0, y1, stops) {
  const fade = ctx.createLinearGradient(0, y0, 0, y1);
  for (const [at, color] of stops) fade.addColorStop(at, color);
  ctx.fillStyle = fade;
  ctx.fillRect(0, y0, w, y1 - y0);
}

function ridge(ctx, w, base, height, seed, color, haze, foot) {
  const field = noiseField();
  const row = (seed * 37) % NOISE;
  ctx.beginPath();
  ctx.moveTo(0, foot);
  for (let x = 0; x <= w; x += 3) {
    const u = Math.floor(x / w * 150 + seed * 61) % NOISE;
    const v = Math.floor(x / w * 230 + seed * 17) % NOISE;
    const n = field[row * NOISE + u] * .78 + field[((row + 90) % NOISE) * NOISE + v] * .22;
    ctx.lineTo(x, base - (n - .34) * height * 2.2);
  }
  ctx.lineTo(w, foot);
  ctx.closePath();
  const fill = ctx.createLinearGradient(0, base - height, 0, foot);
  fill.addColorStop(0, color);
  fill.addColorStop(1, mixHex(color, haze, .5));
  ctx.fillStyle = fill;
  ctx.fill();
}

// Where the leader stands, shared with the DOM so the figure and its shadow always meet.
export function stageLayout(w, h) {
  return { figure: Math.round(Math.min(580, w * .8, h * .64)), base: Math.round(h * .8) };
}

function meadow(ctx, w, h, top, ground, haze, rng) {
  const [mid, high, low] = ground.turf;
  verticalFade(ctx, w, top, h, [[0, mixHex(mid, haze, .55)], [.2, mixHex(mid, haze, .2)], [.6, mid], [1, mixHex(low, ground.shade, .35)]]);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, w, h - top);
  ctx.clip();
  for (const [color, alpha, u, tall] of [[low, .5, 90, 160], [high, .42, 10, 220], [low, .5, 150, 90]]) {
    ctx.globalAlpha = alpha;
    ctx.drawImage(cloudTexture(color, .42, .7), u, 0, 100, tall, 0, top, w, h - top);
  }
  // Blades shorten and thin out toward the skyline.
  ctx.lineCap = 'round';
  for (let i = 0; i < 1500; i++) {
    const t = (i / 1500) ** .62, y = top + 6 + (h - top) * t, x = rng() * w, size = 1.4 + t * 11;
    ctx.globalAlpha = .2 + rng() * .5;
    ctx.strokeStyle = rng() < .5 ? ground.turf[2] : mixHex(ground.turf[1], haze, .25);
    ctx.lineWidth = .7 + t * 1.3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x, y - size * .6, x + (rng() - .4) * size * .8, y - size);
    ctx.stroke();
  }
  ctx.restore();
}

export function paintHeroStage(canvas, faction, hero, w, h) {
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  ctx.imageSmoothingQuality = 'high';

  const { figure, base } = stageLayout(w, h);
  const cx = w / 2, horizon = h * .62;
  const land = GROUND[faction.homeTerrain] ? faction.homeTerrain : 'plains', ground = GROUND[land];
  const [zenith, air, peaks] = SKIES[land];
  const haze = mixHex(air, faction.color || '#7e2521', .16);

  verticalFade(ctx, w, 0, horizon + 4, [[0, zenith], [.5, mixHex(zenith, haze, .45)], [1, haze]]);
  glow(ctx, w * .3, horizon * .62, w * .62, h * .5, mixHex(haze, '#fff0cf', .5), .5);
  ctx.save();
  ctx.globalAlpha = .3;
  ctx.drawImage(cloudTexture(mixHex(haze, '#fff4dc', .45), .46, .8), 30, 80, 200, 80, 0, h * .05, w, horizon * .8);
  ctx.restore();

  ridge(ctx, w, horizon - h * .03, h * .15 * peaks, 3, mixHex(haze, zenith, .3), haze, horizon + 6);
  ridge(ctx, w, horizon + h * .01, h * .08 * peaks, 11, mixHex(haze, zenith, .52), haze, horizon + 10);
  meadow(ctx, w, h, horizon, ground, haze, makeSeededRng(faction.id));

  // The home spire, seated on the near downs and veiled by the air in front of it.
  const spire = getSpireSprite(HOME_SPIRE[faction.id] || 'citadel', null, false);
  const seated = seatSprite(spire, land, { building: true });
  const tall = Math.min(h * .4, w * .42), wide = tall * spire.width / spire.height;
  const sx = w * .19, sy = horizon + h * .035;
  const shade = (mask, x, y, width, height, lean, squash, blur, alpha) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.transform(1, 0, -lean, -squash, 0, 0);
    ctx.globalAlpha = alpha;
    ctx.filter = `blur(${blur}px) brightness(0)`;
    ctx.drawImage(mask, -width / 2, -height * SPRITE_BASELINE, width, height);
    ctx.restore();
  };
  shade(spire, sx, sy, wide, tall, .7, .2, 3, .26);
  ctx.drawImage(seated, sx - wide / 2, sy - tall * SPRITE_BASELINE, wide, tall);
  const veil = createCanvas(Math.ceil(wide), Math.ceil(tall)), v = veil.getContext('2d');
  v.drawImage(seated, 0, 0, wide, tall);
  v.globalCompositeOperation = 'source-in';
  v.fillStyle = haze;
  v.fillRect(0, 0, wide, tall);
  ctx.globalAlpha = .46;
  ctx.drawImage(veil, sx - wide / 2, sy - tall * SPRITE_BASELINE);
  ctx.globalAlpha = 1;

  // Trodden soil and one long shadow tie the leader to the same sun as the land.
  const feet = base - figure * .016;
  glow(ctx, cx, feet, figure * .5, figure * .11, mixHex(ground.turf[2], ground.shade, .4), .75);
  shade(hero, cx - figure * .02, feet - figure * .034, figure * hero.width / hero.height, figure, .62, .26, 3, .5);
  for (const [x, wide] of [[-.17, .13], [.17, .13], [0, .3]]) glow(ctx, cx + figure * x, feet - 1, figure * wide, figure * .03, ground.shade, .75);

  verticalFade(ctx, w, h * .8, h, [[0, rgba(ground.shade, 0)], [1, rgba(ground.shade, .78)]]);
}
