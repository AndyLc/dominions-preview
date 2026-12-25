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
