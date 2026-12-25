import { createCanvas, glow, makeSeededRng, rgba, SPRITE_BASELINE } from './paintKit.js';

// Loose earth, surface cover and the sunlit edge of stones or blades of grass.
const soils = {
  plains:    ['#846039', '#788046', '#c3b77a'],
  forest:    ['#544934', '#506c43', '#9ca070'],
  swamp:     ['#423c30', '#445d4d', '#8d9673'],
  desert:    ['#ad7544', '#c79255', '#ecc889'],
  coast:     ['#79705b', '#798678', '#b9b99c'],
  highlands: ['#766d60', '#888985', '#c4c7bb'],
  tundra:    ['#76818a', '#b4bec0', '#e3ebed'],
  wastes:    ['#533d35', '#594b46', '#9a7664'],
};
const surfaces = new Map();
const frames = new WeakMap();
let penumbra;

function surface(terrain) {
  if (terrain === 'volcanic' || terrain === 'wasteland') terrain = 'wastes';
  if (terrain === 'mountains') terrain = 'highlands';
  if (!Object.hasOwn(soils, terrain)) terrain = 'plains';
  if (surfaces.has(terrain)) return surfaces.get(terrain);
  const [earth, cover, edge] = soils[terrain];
  const rng = makeSeededRng(terrain);
  const grass = ['plains', 'forest', 'swamp'].includes(terrain);
  const ground = createCanvas(192, 96), lip = createCanvas(192, 96), track = createCanvas(96, 48);
  const soil = ground.getContext('2d'), front = lip.getContext('2d'), dust = track.getContext('2d');
  glow(soil, 96, 48, 96, 48, cover, .56);
  glow(soil, 96, 48, 82, 39, earth, .70);
  glow(dust, 48, 24, 48, 24, earth, .58);
  glow(dust, 48, 25, 39, 16, '#242325', .66);
  for (let i = 0; i < 230; i++) {
    const a = rng() * 2 * Math.PI, r = .23 + rng() * .73;
    const x = 96 + Math.cos(a) * 94 * r, y = 48 + Math.sin(a) * 42 * r;
    const w = .7 + rng() * 3.2, h = w * (.33 + rng() * .45);
    const ctx = y > 51 && r < .79 ? front : soil;
    ctx.globalAlpha = (1 - r) * .64;
    ctx.fillStyle = rng() > .5 ? earth : cover;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, rng() * .5 - .25, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = edge;
    ctx.fillRect(x - w * .7, y - h * .68, w, Math.max(.45, h * .38));
    if (grass && rng() > .38) {
      ctx.fillStyle = cover;
      ctx.beginPath();
      ctx.moveTo(x - 2, y);
      ctx.lineTo(x - 3, y - 3 - rng() * 6);
      ctx.lineTo(x, y - 2);
      ctx.lineTo(x + 3, y - 5);
      ctx.lineTo(x + 2, y);
      ctx.fill();
    }
  }
  soil.globalAlpha = 1;
  glow(soil, 96, 47, 75, 29, '#29272a', .74);
  const result = { ground, lip, track, cover };
  surfaces.set(terrain, result);
  return result;
}

// Measure each painted pose once. Atlas padding, wide mounts and a rotated
// attack all put the actual foot pixels at slightly different heights.
function contact(sprite) {
  const w = sprite.width, h = sprite.height;
  const pixels = sprite.getContext('2d').getImageData(0, 0, w, h).data;
  const edge = new Uint16Array(w);
  let bottom = 0, left = w, right = 0;
  for (let y = h - 1; y > (bottom || h) - h * .13; y--) {
    for (let x = 0; x < w; x++) {
      if (pixels[(y * w + x) * 4 + 3] < 166) continue;
      if (!bottom) bottom = y;
      if (!edge[x]) edge[x] = y;
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  // Follow the soles and buttresses, not the gaps between them.
  const stripH = Math.ceil(h * .21);
  const mask = createCanvas(w, stripH), mc = mask.getContext('2d');
  mc.fillStyle = '#1d2023';
  for (let x = left; x <= right; x++) {
    if (!edge[x]) continue;
    const gap = bottom - edge[x];
    mc.globalAlpha = Math.max(0, 1 - gap / (h * .12));
    mc.fillRect(x, stripH * .69 - gap, 1, h * .041);
  }
  const ao = createCanvas(w, stripH), ac = ao.getContext('2d');
  ac.filter = `blur(${h * .013}px)`;
  ac.drawImage(mask, 0, 0);
  const shadow = createCanvas(120, 120);
  const sc = shadow.getContext('2d');
  sc.filter = 'blur(3.5px)';
  sc.drawImage(sprite, 0, 0, 120, 120);
  sc.filter = 'none';
  sc.globalCompositeOperation = 'source-in';
  sc.fillStyle = '#202429';
  sc.fillRect(0, 0, 120, 120);
  return {
    shadow, ao, baseline: bottom ? (bottom + 1) / h : SPRITE_BASELINE,
    center: bottom ? ((left + right) / 2 - w / 2) / h : 0,
    span: Math.max(.32, (right - left) / h), lit: new Map(),
  };
}

export function fieldArt(sprite, terrain) {
  let frame = frames.get(sprite);
  if (!frame) {
    frame = contact(sprite);
    frames.set(sprite, frame);
  }
  const soil = surface(terrain);
  if (frame.lit.has(soil)) return frame.lit.get(soil);
  const w = sprite.width, h = sprite.height;
  const image = createCanvas(w, h);
  const ctx = image.getContext('2d');
  ctx.filter = 'saturate(92%) contrast(94%) brightness(103%)';
  ctx.drawImage(sprite, 0, 0);
  ctx.filter = 'none';
  ctx.globalCompositeOperation = 'source-atop';
  const bounce = ctx.createLinearGradient(0, 0, 0, h);
  bounce.addColorStop(0, '#f6d8a415');
  bounce.addColorStop(.52, '#72869a05');
  bounce.addColorStop(.8, rgba(soil.cover, .10));
  bounce.addColorStop(1, rgba(soil.cover, .37));
  ctx.fillStyle = bounce;
  ctx.fillRect(0, 0, w, h);
  // Let individual grains of the real ground show through the hem.
  ctx.globalCompositeOperation = 'destination-out';
  ctx.globalAlpha = .58;
  ctx.drawImage(frame.ao, 0, frame.baseline * h - frame.ao.height * .69);
  const art = { image, soil, shadow: frame.shadow, ao: frame.ao, baseline: frame.baseline, center: frame.center, span: frame.span };
  frame.lit.set(soil, art);
  return art;
}

// dx/dy are the sun's projected ground ray, not a fixed screen-space offset.
export function castShadow(ctx, art, x, y, h, dx, dy, flip = false) {
  const w = h * art.image.width / art.image.height;
  ctx.save();
  ctx.globalAlpha *= .48;
  // As the projected silhouette goes edge-on, blend into a soft penumbra
  // instead of letting it disappear or flip across the feet during orbit.
  const weight = Math.min(1, Math.abs(dy) / (.16 * h));
  if (weight < 1) {
    if (!penumbra) {
      penumbra = createCanvas(96, 48);
      glow(penumbra.getContext('2d'), 43, 24, 43, 24, '#202429', .95);
    }
    const length = Math.hypot(dx, dy);
    const depth = h * art.span * .6;
    ctx.save();
    ctx.globalAlpha *= 1 - weight;
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(dy, dx));
    ctx.drawImage(penumbra, -length * .4, -depth / 2, length * 1.9, depth);
    ctx.restore();
    ctx.globalAlpha *= weight;
  }
  ctx.transform(flip ? -1 : 1, 0, -dx / h, -dy / h, x, y);
  ctx.drawImage(art.shadow, -w / 2, -h * art.baseline, w, h);
  ctx.restore();
}

export function footprint(ctx, art, x, y, h, pitch, building, flip = false, foreground = false) {
  const cx = x + h * art.center * (flip ? -1 : 1);
  const w = h * art.span * (building ? 1.79 : 1.6);
  const depth = w * (building ? .56 : .46) * pitch;
  const image = building ? (foreground ? art.soil.lip : art.soil.ground) : art.soil.track;
  ctx.drawImage(image, cx - w / 2, y - depth * .57, w, depth);
  if (foreground) return;
  const width = h * art.image.width / art.image.height;
  const height = h * art.ao.height / art.image.height;
  ctx.save();
  ctx.translate(x, y + h * (building ? .035 : .012));
  ctx.globalAlpha *= .8;
  if (flip) ctx.scale(-1, 1);
  ctx.drawImage(art.ao, -width / 2, -height * .69, width, height);
  ctx.restore();
}
