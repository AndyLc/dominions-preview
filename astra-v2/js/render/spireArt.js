import { SPRITE_BASELINE, createCanvas, drawFrame, glow, standard } from './paintKit.js';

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

  standard(ctx, owner, trim);
  ctx.restore();
}

const BEACONS = {
  citadel: [.59, .73, '#ff8c32'], great_spire: [.5, .66, '#feb960'],
  throne_fire: [.48, .25, '#ff721b'], throne_death: [.5, .66, '#49eeff'],
  throne_verdant: [.48, .67, '#9aff42'], throne_blood: [.5, .55, '#ff3442'],
  throne_stars: [.5, .48, '#a282ff'], throne_frost: [.5, .5, '#66ceff'],
};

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
  const [bx, by, light] = BEACONS[frame.name] ?? [.5, .58, trim];
  drawFrame(ctx, frame, cx, top, h);
  ctx.globalCompositeOperation = 'screen';
  glow(ctx, cx + (bx - .5) * w, top + by * h, w * .23, h * .19, light, .38);
  ctx.globalCompositeOperation = 'source-over';
  if (owner) {
    const [u, v, length] = SPIRE_PENNANT_ANCHORS[frame.name] ?? SPIRE_PENNANT_ANCHORS.citadel;
    pennant(ctx, cx + (u - .5) * w, top + v * h, length, owner, trim);
  }
  return canvas;
}
