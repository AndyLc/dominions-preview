// All atlas billboards share this ground contact, including their mirrored poses.
export const SPRITE_BASELINE = 0.96;

export function hexToRgb(hex) {
  let s = typeof hex === 'string' ? hex.trim().replace(/^#/, '') : '';
  if (s.length === 3) s = s.replace(/./g, '$&$&');
  if (!/^[\da-f]{6}$/i.test(s)) return [128, 128, 128];
  const n = parseInt(s, 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map(v =>
    Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
  ).join('');
}

export function rgba(hex, alpha = 1) {
  return `rgba(${hexToRgb(hex).join(',')},${alpha})`;
}

export function mixHex(a, b, t) {
  const start = hexToRgb(a);
  const end = hexToRgb(b);
  const k = Math.max(0, Math.min(t, 1));
  return rgbToHex(...start.map((v, i) => v + (end[i] - v) * k));
}

export const darken = (hex, amount = 0.25) => mixHex(hex, '#000000', amount);
export const lighten = (hex, amount = 0.25) => mixHex(hex, '#fff4de', amount);

export function grittyTone(hex, desaturate = 0.16, shade = 0.08) {
  const [r, g, b] = hexToRgb(hex);
  const luma = r * 0.299 + g * 0.587 + b * 0.114;
  return darken(mixHex(hex, rgbToHex(luma, luma, luma), desaturate), shade);
}

export function hashStr(value) {
  let hash = 2166136261;
  for (const char of String(value)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

export function makeSeededRng(seed) {
  let state = typeof seed === 'number' ? seed : hashStr(seed);
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function createCanvas(width, height = width) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return canvas;
}

// Shared finish for painted figures: a soft umber keyline that survives minification,
// then a thin warm key light on edges facing the upper left. `figure` is a canvas.
export function finishFigure(ctx, figure, { keyline = .58, rim = .5, width = 1, tint = '#ffdca4', aura = null } = {}) {
  const { width: w, height: h } = figure;
  const mask = createCanvas(w, h);
  const m = mask.getContext('2d');
  m.drawImage(figure, 0, 0);
  m.globalCompositeOperation = 'source-in';
  m.fillStyle = '#1b1512';
  m.fillRect(0, 0, w, h);
  ctx.save();
  if (aura) {
    ctx.shadowColor = aura;
    ctx.shadowBlur = 7;
    ctx.drawImage(mask, 0, 0);
    ctx.shadowColor = 'transparent';
  }
  ctx.globalAlpha = keyline;
  for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [.7, .7], [-.7, .7]]) {
    ctx.drawImage(mask, dx * width, dy * width);
  }
  ctx.globalAlpha = 1;
  ctx.drawImage(figure, 0, 0);
  if (rim > 0) {
    m.globalCompositeOperation = 'source-in';
    m.fillStyle = tint;
    m.fillRect(0, 0, w, h);
    m.globalCompositeOperation = 'destination-out';
    m.drawImage(figure, 1.5 * width, 2 * width);
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = rim;
    ctx.drawImage(mask, 0, 0);
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = rim * .55;
    ctx.drawImage(mask, 0, 0);
  }
  ctx.restore();
}

export function drawFrame(ctx, frame, cx, top, height) {
  const { image, x, y, w, h } = frame;
  const width = height * w / h;
  ctx.drawImage(image, x, y, w, h, cx - width / 2, top, width, height);
}

export function glow(ctx, x, y, rx, ry, color, strength) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const light = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  light.addColorStop(0, rgba(color, strength));
  light.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = light;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

// A swallow-tailed house standard on an iron-shod pole. Campaign hosts and battlefield
// regiments fly the same cloth, so a realm is recognised the same way on both maps.
export function drawStandard(ctx, x, foot, height, primary, trim, { wave = 0, width = height * .44, flip = false } = {}) {
  const top = foot - height, drop = width * .62, unit = Math.max(.7, height / 46);
  ctx.save();
  ctx.translate(x, top);
  if (flip) ctx.scale(-1, 1);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, height);
  ctx.lineTo(0, -2 * unit);
  ctx.strokeStyle = 'rgba(38,30,25,.7)';
  ctx.lineWidth = 2.4 * unit;
  ctx.stroke();
  ctx.strokeStyle = '#a5875a';
  ctx.lineWidth = 1.2 * unit;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, 1);
  ctx.bezierCurveTo(width * .34, 1 - wave * .5, width * .62, 1 + wave, width, 1 + wave * .55);
  ctx.lineTo(width * .78, 1 + drop * .5 + wave * .6);
  ctx.lineTo(width, 1 + drop + wave * .55);
  ctx.bezierCurveTo(width * .62, 1 + drop + wave, width * .34, 1 + drop - wave * .5, 0, 1 + drop);
  ctx.closePath();
  ctx.fillStyle = primary;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = trim;
  ctx.fillRect(0, -6, width * .16, drop + 14);
  const folds = ctx.createLinearGradient(0, 0, width, 0);
  folds.addColorStop(0, 'rgba(44,34,30,.34)');
  folds.addColorStop(.25, 'rgba(255,238,200,.2)');
  folds.addColorStop(.58, 'rgba(44,34,30,.28)');
  folds.addColorStop(1, 'rgba(255,238,200,.08)');
  ctx.fillStyle = folds;
  ctx.fillRect(0, -6, width, drop + 14);
  ctx.restore();
  ctx.strokeStyle = 'rgba(38,30,25,.6)';
  ctx.lineWidth = .8 * unit;
  ctx.stroke();
  ctx.restore();
}
