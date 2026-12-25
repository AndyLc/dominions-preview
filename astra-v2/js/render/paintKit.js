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

// Draw at the pole head in a 56 x 36 design space. The split and pointed
// standards remain distinct in monochrome and at tactical zoom.
export function standard(ctx, owner, trim, pointed = false) {
  const cloth = ctx.createLinearGradient(0, 0, 56, 5);
  cloth.addColorStop(0, darken(owner, .46));
  cloth.addColorStop(.16, lighten(owner, .24));
  cloth.addColorStop(.39, darken(owner, .22));
  cloth.addColorStop(.56, lighten(owner, .07));
  cloth.addColorStop(.8, darken(owner, .45));
  cloth.addColorStop(1, owner);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(19, -8, 31, 9, 55, 3);
  ctx.lineTo(pointed ? 55 : 38, 17);
  ctx.lineTo(pointed ? 26 : 54, pointed ? 39 : 33);
  ctx.bezierCurveTo(31, 38, 16, 23, 0, 32);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#2b3137';
  ctx.stroke();
  ctx.fillStyle = cloth;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = lighten(trim, .24);
  ctx.stroke();
  ctx.fillStyle = lighten(trim, .45);
  const charge = new Path2D(pointed
    ? 'M9 5 Q24 21 31 6 Q30 18 21 23 L18 30 L15 22 Q9 18 9 5'
    : 'M18 2 L21 12 L31 15 L21 18 L18 28 L15 18 L5 15 L15 12Z');
  ctx.fill(charge);
}
