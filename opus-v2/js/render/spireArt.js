import { gradePixels } from './looks.js';
import { SPRITE_BASELINE, createCanvas, darken, drawFrame, finishFigure, glow, lighten } from './paintKit.js';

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

  // A swallow-tailed house standard: dyed field, trimmed hem, wind folds, plain charge.
  ctx.beginPath();
  ctx.moveTo(1, 0);
  ctx.bezierCurveTo(20, -7, 32, 9, 64, 0);
  ctx.lineTo(48, 17);
  ctx.lineTo(62, 35);
  ctx.bezierCurveTo(34, 43, 20, 27, 1, 35);
  ctx.closePath();
  ctx.fillStyle = darken(owner, .1);
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = lighten(trim, .16);
  ctx.lineWidth = 6.5;
  ctx.stroke();
  ctx.strokeStyle = darken(owner, .62);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(4, 5); ctx.bezierCurveTo(22, -1, 34, 13, 54, 6);
  ctx.moveTo(4, 30); ctx.bezierCurveTo(22, 23, 34, 36, 54, 31);
  ctx.stroke();
  ctx.fillStyle = lighten(trim, .3);
  ctx.beginPath();
  ctx.moveTo(23, 7); ctx.lineTo(31, 18.5); ctx.lineTo(23, 30); ctx.lineTo(15, 18.5);
  ctx.closePath();
  ctx.moveTo(23, 13); ctx.lineTo(19, 18.5); ctx.lineTo(23, 24); ctx.lineTo(27, 18.5);
  ctx.closePath();
  ctx.fill('evenodd');
  const folds = ctx.createLinearGradient(0, 0, 64, 6);
  folds.addColorStop(0, 'rgba(8,5,8,.62)');
  folds.addColorStop(.2, 'rgba(255,236,196,.2)');
  folds.addColorStop(.42, 'rgba(8,5,8,.1)');
  folds.addColorStop(.6, 'rgba(8,5,8,.5)');
  folds.addColorStop(.8, 'rgba(255,236,196,.13)');
  folds.addColorStop(1, 'rgba(8,5,8,.38)');
  ctx.fillStyle = folds;
  ctx.fillRect(0, -10, 70, 56);
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(1, 0);
  ctx.bezierCurveTo(20, -7, 32, 9, 64, 0);
  ctx.lineTo(48, 17);
  ctx.lineTo(62, 35);
  ctx.bezierCurveTo(34, 43, 20, 27, 1, 35);
  ctx.strokeStyle = 'rgba(7,5,8,.9)';
  ctx.lineWidth = 1.3;
  ctx.stroke();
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
  glow(ctx, cx + 3, floor - 3, width * .46, 10, '#221d1a', .5);

  const image = document.createElement('canvas');
  image.width = frame.w; image.height = frame.h;
  const pen = image.getContext('2d', { willReadFrequently: true });
  pen.drawImage(frame.image, frame.x, frame.y, frame.w, frame.h, 0, 0, frame.w, frame.h);
  const pixels = pen.getImageData(0, 0, frame.w, frame.h);
  gradePixels(pixels);
  pen.putImageData(pixels, 0, 0);
  pen.globalCompositeOperation = 'source-atop';
  const crease = pen.createLinearGradient(0, frame.h * .9, 0, frame.h);
  crease.addColorStop(0, 'rgba(34,28,25,0)');
  crease.addColorStop(1, 'rgba(34,28,25,.5)');
  pen.fillStyle = crease;
  pen.fillRect(0, 0, frame.w, frame.h);

  const figure = createCanvas(width, height);
  drawFrame(figure.getContext('2d'), { image, x: 0, y: 0, w: frame.w, h: frame.h }, cx, top, h);
  finishFigure(ctx, figure, { width: 1, keyline: .5, rim: .36 });
  if (owner) {
    const [u, v, length] = SPIRE_PENNANT_ANCHORS[frame.name] ?? SPIRE_PENNANT_ANCHORS.citadel;
    pennant(ctx, cx + (u - .5) * w, top + v * h, length, owner, trim);
  }
  return canvas;
}
