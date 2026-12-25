import { SPRITE_BASELINE, createCanvas, darken, drawFrame, glow, lighten, mixHex } from './paintKit.js';

// Socket in normalized atlas coordinates, then exposed pole length at 288px.
const SPIRE_PENNANT_ANCHORS = {
  citadel:        [.77, .42, 96],
  great_spire:    [.60, .46, 108],
  ancient_tower:  [.68, .22, 49],
  throne_fire:    [.71, .30, 66],
  throne_death:   [.72, .37, 83],
  throne_stars:   [.72, .27, 58],
  throne_iron:    [.64, .33, 72],
  throne_frost:   [.70, .45, 99],
  throne_blood:   [.70, .36, 78],
  throne_verdant: [.76, .73, 57], // Right stone buttress, below the boughs.
};

function pennant(ctx, x, base, length, owner, trim) {
  ctx.save();
  ctx.translate(x, base - length);
  ctx.lineJoin = 'round';
  const pole = ctx.createLinearGradient(-2.5, 0, 2.5, 0);
  pole.addColorStop(0, '#2e2117');
  pole.addColorStop(.35, '#f2d59a');
  pole.addColorStop(.62, '#997345');
  pole.addColorStop(1, '#241915');
  ctx.fillStyle = pole;
  ctx.fillRect(-2.5, -3, 5, length + 3);
  ctx.fillStyle = '#30261d';
  ctx.fillRect(-5, length - 4, 10, 6);
  ctx.fillStyle = '#deb977';
  ctx.fillRect(-4, length - 4, 8, 1.5);
  ctx.beginPath();
  ctx.moveTo(0, -10);
  ctx.lineTo(4, -2);
  ctx.lineTo(0, 2);
  ctx.lineTo(-4, -2);
  ctx.closePath();
  ctx.fill();

  const cloth = ctx.createLinearGradient(0, 0, 54, 0);
  cloth.addColorStop(0, darken(owner, 0.25));
  cloth.addColorStop(0.28, lighten(owner, 0.24));
  cloth.addColorStop(0.66, darken(owner, 0.36));
  cloth.addColorStop(1, owner);
  ctx.beginPath();
  ctx.moveTo(1, 1);
  ctx.bezierCurveTo(21, -7, 28, 12, 55, 4);
  ctx.lineTo(41, 18);
  ctx.lineTo(53, 31);
  ctx.bezierCurveTo(32, 39, 18, 20, 1, 29);
  ctx.closePath();
  ctx.fillStyle = cloth;
  ctx.fill();
  ctx.strokeStyle = lighten(trim, 0.25);
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.fillStyle = ctx.strokeStyle;
  ctx.beginPath();
  ctx.moveTo(16, 5);
  ctx.lineTo(23, 15);
  ctx.lineTo(16, 24);
  ctx.lineTo(9, 14);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function paintSpire(frame, owner, trim) {
  const height = 288;
  const h = height * 0.95;
  const w = h * frame.w / frame.h;
  const width = Math.max(190, Math.ceil(w + 16));
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const cx = width / 2;
  const floor = height * SPRITE_BASELINE;
  const top = floor - h * 0.98;
  if (owner) {
    glow(ctx, cx, floor - 6, width * 0.49, 17, mixHex(owner, '#ffc171', 0.33), 0.76);
  }
  drawFrame(ctx, frame, cx, top, h);
  if (owner) {
    const [u, v, length] = SPIRE_PENNANT_ANCHORS[frame.name] ?? SPIRE_PENNANT_ANCHORS.citadel;
    pennant(ctx, cx + (u - .5) * w, top + v * h, length, owner, trim);
  }
  return canvas;
}
