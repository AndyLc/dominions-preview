import { FACTIONS_BY_ID } from '../data/factions.js';
import { SPRITE_BASELINE, createCanvas, drawFrame, glow, hexToRgb, lighten, makeSeededRng, rgba } from './paintKit.js';

export const NON_HUMANOID_ARCHETYPES = new Set([
  'wyrm', 'wolf', 'hellhound', 'jaguar', 'griffin', 'serpent', 'bat_swarm',
  'bear', 'boar', 'stag', 'spider', 'ant', 'crab', 'hydra', 'sea_serpent',
  'harpy', 'centaur', 'kraken', 'horror', 'abomination', 'treant', 'oak',
  'monolith', 'elemental_fire', 'elemental_water', 'elemental_earth',
  'elemental_air', 'cannon', 'trebuchet', 'chariot',
]);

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

// Dye a native-resolution copy once per palette, before posing, lighting or portrait cropping.
export function heraldicFrame(frame, primary) {
  const bounds = CLOTH_BOUNDS[frame.name];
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
  let xStart = Math.floor(left * w), xEnd = Math.ceil(right * w);
  let yStart = Math.floor(top * h), yEnd = Math.ceil(bottom * h);
  if (frame.baseW) {
    const ox = frame.anchorX - frame.baseW * 0.5;
    const oy = frame.anchorY - frame.baseH * 0.96;
    xStart = Math.max(0, Math.floor(ox + left * frame.baseW));
    xEnd = Math.min(w, Math.ceil(ox + right * frame.baseW + frame.baseW * 0.08));
    yStart = Math.max(0, Math.floor(oy + top * frame.baseH));
    yEnd = Math.min(h, Math.ceil(oy + bottom * frame.baseH));
  }
  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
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
export const SHOT_FOCUS = {
  archer: [.93, .32], elf_archer: [.92, .33], crossbow: [.92, .19],
  musketeer: [.93, .08], cannon: [.89, .16], trebuchet: [.86, .09],
  chariot: [.55, .09], alchemist: [.8, .54], mind_flayer: [.81, .16],
  lich: [.85, .15], elf_mage: [.83, .2], matriarch: [.81, .15],
  priest: [.79, .16], hierophant: [.79, .17], druid: [.82, .2], plague_monk: [.84, .45],
};
const FLYERS = new Set(['wyrm', 'griffin', 'harpy', 'bat_swarm', 'seraph', 'sky_knight', 'imp']);
const GLIDERS = new Set([
  'wraith', 'elemental_air', 'elemental_water', 'elemental_fire', 'monolith', 'serpent', 'kraken',
  'hydra', 'sea_serpent',
]);
const SIEGE_ENGINES = new Set(['cannon', 'trebuchet']);
// Clear gap between leg groups and the hinge below the jaw or shell (u, v).
const LOW_STRIDE = {
  bear: [.63, .7], boar: [.26, .78], stag: [.31, .74],
  spider: [.45, .7], ant: [.4, .68], crab: [.18, .81],
};
const QUADRUPEDS = new Set(['wolf', 'hellhound', 'jaguar', 'centaur', 'chariot', ...Object.keys(LOW_STRIDE)]);
const ROBED_WALKERS = new Set([
  'lich', 'elf_mage', 'druid', 'dryad', 'priest', 'hierophant', 'matriarch',
  'plague_monk', 'alchemist', 'mind_flayer', 'mummy', 'oak', 'treant', 'abomination', 'horror',
]);

export function getLocomotionMode(name) {
  if (FLYERS.has(name)) return 'fly';
  if (GLIDERS.has(name)) return 'glide';
  if (SIEGE_ENGINES.has(name)) return 'wheel';
  if (QUADRUPEDS.has(name)) return 'quadruped';
  if (ROBED_WALKERS.has(name)) return 'robed';
  return 'biped';
}

// The first glimmer of a shot before the release artwork takes over.
function aimGlow(ctx, name, w, h, strength) {
  const [u, v] = SHOT_FOCUS[name] || [.86, .42];
  const fire = name === 'wyrm' || name === 'hellhound' || name === 'elemental_fire';
  ctx.save();
  ctx.translate((u - .5) * w, (v - .5) * h);
  ctx.globalCompositeOperation = 'screen';
  glow(ctx, 0, 0, 12 * strength, 9 * strength, fire ? '#ff8b32' : '#ffcb72', .55 * strength);
  glow(ctx, 0, 0, 5 * strength, 5 * strength, '#fff2c9', .9 * strength);
  ctx.restore();
}

function spellLight(ctx, frame, cx, accent, phase) {
  ctx.save();
  const rand = makeSeededRng(frame.name);
  const x = cx + CAST_FOCUS.x * ctx.canvas.height * (phase === 0 ? 0.72 : 1);
  const y = (SPRITE_BASELINE - CAST_FOCUS.y) * ctx.canvas.height + (phase === 0 ? 10 : 0);
  const k = phase === 0 ? 0.62 : 1;
  ctx.globalCompositeOperation = 'screen';
  glow(ctx, cx + 12, 69, 64 * k, 60 * k, accent, 0.34 * k);
  glow(ctx, x, y, 34 * k, 34 * k, accent, 0.75 * k);
  glow(ctx, x, y, 10 * k, 10 * k, '#fff4cc', 0.86 * k);
  ctx.fillStyle = lighten(accent, 0.58);
  const sparks = phase === 0 ? 8 : 14;
  for (let i = 0; i < sparks; i++) {
    ctx.globalAlpha = (0.35 + 0.6 * rand()) * k;
    ctx.beginPath();
    ctx.ellipse(cx - 30 + rand() * 110, 12 + rand() * 82, 0.9, 1 + rand() * 1.8, 0.4, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.restore();
}

function poseMotion(name, pose) {
  const mode = getLocomotionMode(name);
  const flyer = mode === 'fly';
  const glider = mode === 'glide';
  const siege = mode === 'wheel';
  const quad = mode === 'quadruped';
  const robed = mode === 'robed';
  const beast = WIDE.has(name) || NON_HUMANOID_ARCHETYPES.has(name);
  const split = siege || flyer || glider || LOW_STRIDE[name] ? 0 : beast ? 0.53 : 0.59;
  const base = {
    split,
    legMode: null,
    legSplit: 0,
    backLegAngle: 0,
    frontLegAngle: 0,
    backLegLift: 0,
    frontLegLift: 0,
    frontFirst: false,
    lowerDx: 0,
    lowerShear: 0,
    scaleX: 1,
    scaleY: 1,
    upperTilt: 0,
    upperDx: 0,
    upperScaleX: 1,
    upperScaleY: 1,
    lift: 0,
  };
  if (LOW_STRIDE[name] && pose.startsWith('walk')) {
    const [gap, legSplit] = LOW_STRIDE[name];
    const step = pose === 'walk_1' ? 0 : pose === 'walk_2' ? -1 : 1;
    return {
      ...base, legMode: 'shear', gap, legSplit, lowerDx: step,
      backLegAngle: .29 * step, frontLegAngle: -.29 * step,
      lift: step ? .3 : 3, scaleY: step ? 1 : .99,
    };
  }
  if (pose === 'walk_0') {
    if (siege) return { ...base, lowerDx: -0.7, upperTilt: 0.45, lift: 0.25 };
    if (flyer) return { ...base, upperTilt: 3.2, scaleX: 0.96, scaleY: 1.04, lift: 3.2 };
    if (glider) return { ...base, upperTilt: 3.4, scaleX: 0.99, scaleY: 1.01, lift: 1.2 };
    if (quad) {
      const chariot = name === 'chariot';
      return {
        ...base, legMode: 'split', legSplit: 0.64,
        backLegAngle: chariot ? 0.03 : 0.23, frontLegAngle: -0.25,
        backLegLift: chariot ? 0 : -1.0, frontLegLift: 0.4,
        lowerDx: 1.0, upperTilt: 2.8, upperDx: 0.8, scaleY: 0.99, lift: 0.4,
      };
    }
    if (robed) {
      return { ...base, split: 0.62, lowerDx: 1.5, lowerShear: 0.095, upperTilt: 2.8, upperDx: 0.6, scaleY: 0.99, lift: 0 };
    }
    // Biped stride A: front foot reaching forward & planting, back foot trailing & pushing off
    return {
      ...base, legMode: 'split', legSplit: 0.72,
      backLegAngle: 0.23, frontLegAngle: -0.24,
      backLegLift: -1.1, frontLegLift: 0.4,
      lowerDx: 0.9, upperTilt: 3.0, upperDx: 0.7, upperScaleX: 1.01, scaleY: 0.99, lift: 0,
    };
  }
  if (pose === 'walk_1') {
    if (siege) return { ...base, lowerDx: 0.7, upperTilt: -0.4, lift: 0.85 };
    if (flyer) return { ...base, upperTilt: 1.1, scaleX: 1.05, scaleY: 0.95, lift: 0.6 };
    if (glider) return { ...base, upperTilt: 2.2, scaleX: 1.01, scaleY: 0.99, lift: 2.2 };
    if (quad) {
      const chariot = name === 'chariot';
      return {
        ...base, legMode: 'split', legSplit: 0.64,
        backLegAngle: chariot ? -0.02 : -0.14, frontLegAngle: 0.14,
        backLegLift: chariot ? 0 : -3.2, frontLegLift: -4.2,
        lowerDx: 0, upperTilt: -1.0, scaleY: 1.015, lift: 3.4,
      };
    }
    if (robed) {
      return { ...base, split: 0.62, lowerDx: 0, lowerShear: -0.015, upperTilt: 1.2, scaleY: 1.015, lift: 2.8 };
    }
    // Biped passing mid-step: stance foot planted straight, trailing foot lifted & swinging through
    return {
      ...base, legMode: 'split', legSplit: 0.72,
      backLegAngle: -0.15, frontLegAngle: 0.03,
      backLegLift: -4.6, frontLegLift: 0,
      lowerDx: 0, upperTilt: 1.3, scaleY: 1.012, lift: 2.8,
    };
  }
  if (pose === 'walk_2') {
    if (siege) return { ...base, lowerDx: 0.6, upperTilt: 0.35, lift: 0.3 };
    if (flyer) return { ...base, upperTilt: 2.4, scaleX: 1.0, scaleY: 1.0, lift: 2.1 };
    if (glider) return { ...base, upperTilt: 3.0, scaleX: 1.0, scaleY: 1.0, lift: 1.6 };
    if (quad) {
      const chariot = name === 'chariot';
      return {
        ...base, legMode: 'split', legSplit: 0.64,
        backLegAngle: chariot ? -0.03 : -0.20, frontLegAngle: 0.21,
        backLegLift: 0.3, frontLegLift: -1.4, frontFirst: !chariot,
        lowerDx: -0.6, upperTilt: 1.8, upperDx: 0.4, scaleY: 0.992, lift: 0.2,
      };
    }
    if (robed) {
      return { ...base, split: 0.62, lowerDx: -1.2, lowerShear: -0.09, upperTilt: 2.0, upperScaleX: 0.985, scaleY: 0.992, lift: 0 };
    }
    // Biped stride B: opposite foot swinging forward & planting, front foot pushing behind
    return {
      ...base, legMode: 'split', legSplit: 0.72,
      backLegAngle: -0.24, frontLegAngle: 0.22,
      backLegLift: 0.4, frontLegLift: -1.1, frontFirst: true,
      lowerDx: -0.5, upperTilt: 2.3, upperDx: 0.4, upperScaleX: 0.985, scaleY: 0.992, lift: 0,
    };
  }
  if (pose === 'shoot_0') {
    if (siege) return { ...base, lowerDx: -1, upperTilt: -1.5 };
    return { ...base, lowerDx: 1, lowerShear: -0.03, upperTilt: 2.5, upperScaleX: 0.98, upperScaleY: 1.02 };
  }
  if (pose === 'cast_0') {
    return { ...base, lowerShear: -0.02, upperTilt: -2.5, upperScaleY: 1.035, lift: 2.5 };
  }
  if (pose === 'hit') {
    return { ...base, lowerDx: -4, lowerShear: -0.05, upperTilt: -9.5, upperScaleY: 0.97, lift: 0.5 };
  }
  return base;
}

export function paintUnit(frame, primary, accent, pose, flip, palette) {
  const art = palette.art ??= heraldicFrame(frame, primary);
  const baseWidth = WIDE.has(frame.name) || frame.w > frame.h ? 224 : 192;
  const height = 192;
  const floor = height * SPRITE_BASELINE;
  const ratio = frame.w / frame.h;
  const idleH = Math.min(180, (baseWidth - 8) / (0.92 * ratio));

  if (frame.attackFrame && (pose === 'attack' || pose === 'shoot' || pose === 'cast')) {
    const atkFrame = frame.attackFrame;
    const atkArt = palette.attackArt ??= heraldicFrame(atkFrame, primary);
    const pxScale = idleH / atkFrame.baseH;
    const leftExt = atkFrame.anchorX * pxScale;
    const rightExt = (atkFrame.w - atkFrame.anchorX) * pxScale;
    const width = Math.max(baseWidth, Math.ceil(Math.max(leftExt, rightExt) * 2 + 8));
    const canvas = createCanvas(width, height);
    canvas.baseWidth = baseWidth;
    const ctx = canvas.getContext('2d');
    const cx = width / 2;
    ctx.save();
    if (flip) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    if (frame.highlight) {
      ctx.shadowColor = rgba(lighten(primary, 0.2), 0.42);
      ctx.shadowBlur = 7;
    }
    const dw = atkArt.w * pxScale;
    const dh = atkArt.h * pxScale;
    const dx = cx - leftExt;
    const dy = (floor - 0.01 * idleH) - atkFrame.anchorY * pxScale;
    ctx.drawImage(atkArt.image, atkArt.x, atkArt.y, atkArt.w, atkArt.h, dx, dy, dw, dh);
    if (pose === 'cast') {
      ctx.shadowBlur = 0;
      spellLight(ctx, frame, cx, accent, 1);
    }
    ctx.restore();
    return canvas;
  }

  const width = baseWidth;
  const canvas = createCanvas(width, height);
  canvas.baseWidth = baseWidth;
  const ctx = canvas.getContext('2d');
  const cx = width / 2;
  ctx.save();
  if (flip) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }

  const m = poseMotion(frame.name, pose);
  const upperAngle = m.upperTilt * Math.PI / 180;
  const maxShift = Math.abs(m.lowerDx) + Math.abs(m.upperDx) + Math.abs(m.lowerShear) * 26;
  // Packed frames have ~3% transparent padding below the feet and ~5% at the sides.
  const h = Math.min(180, (width - 8 - 2 * maxShift) /
    (0.92 * ratio * Math.cos(upperAngle) + Math.abs(Math.sin(upperAngle)) * 0.92));

  const applyHighlight = () => {
    if (frame.highlight && pose !== 'hit') {
      ctx.shadowColor = rgba(lighten(primary, 0.2), 0.42);
      ctx.shadowBlur = 7;
    }
  };

  if (m.legMode && m.legSplit > 0) {
    // Hip-pivoted alternating split-leg stride so feet clearly step instead of gliding.
    const legSplit = m.legSplit;
    const legLen = (0.97 - legSplit) * h;
    const hipScreenX = cx + m.lowerDx;
    const hipScreenY = floor - m.lift - legLen * m.scaleY;
    const drawLeg = (isFront) => {
      const ang = isFront ? m.frontLegAngle : m.backLegAngle;
      const dy = isFront ? m.frontLegLift : m.backLegLift;
      ctx.save();
      ctx.translate(hipScreenX, hipScreenY + dy);
      // Shearing a broad creature's feet leaves the entire hip seam attached.
      if (m.legMode === 'shear') ctx.transform(1, 0, -ang, 1, 0, 0);
      else ctx.rotate(ang);
      ctx.scale(m.scaleX, m.scaleY);
      ctx.beginPath();
      const gap = ((m.gap ?? .5) - .5) * h * ratio;
      if (isFront) ctx.rect(gap - 1, -2, width + 1, legLen + 26);
      else ctx.rect(gap - width, -2, width + 1, legLen + 26);
      ctx.clip();
      applyHighlight();
      drawFrame(ctx, art, 0, -legSplit * h, h);
      ctx.restore();
    };
    if (m.frontFirst) {
      drawLeg(true);
      drawLeg(false);
    } else {
      drawLeg(false);
      drawLeg(true);
    }

    // Upper body overlaps 3px below hip line so the joint stays completely seamless.
    ctx.save();
    ctx.translate(hipScreenX + m.upperDx, hipScreenY);
    ctx.rotate(upperAngle);
    ctx.scale(m.scaleX * m.upperScaleX, m.scaleY * m.upperScaleY);
    ctx.beginPath();
    ctx.rect(-width, -height, width * 2, height + 3);
    ctx.clip();
    applyHighlight();
    drawFrame(ctx, art, 0, -legSplit * h, h);
    ctx.restore();
  } else if (m.split <= 0 || pose === 'idle') {
    ctx.save();
    ctx.translate(cx + m.lowerDx + m.upperDx, floor - h * 0.47 - m.lift - h * ratio * Math.abs(Math.sin(upperAngle)) * 0.16);
    ctx.rotate(upperAngle);
    ctx.scale(m.scaleX * m.upperScaleX, m.scaleY * m.upperScaleY);
    applyHighlight();
    drawFrame(ctx, art, 0, -h / 2, h);
    if (pose === 'shoot_0') aimGlow(ctx, frame.name, h * ratio, h, 0.42);
    ctx.restore();
  } else {
    const footY = floor - m.lift;
    const hipY = -(0.97 - m.split) * h;
    const hipShiftX = m.lowerShear * hipY;

    // Lower body: feet stay planted on the ground while legs shear into the stride
    ctx.save();
    ctx.translate(cx + m.lowerDx, footY);
    ctx.transform(m.scaleX, 0, m.lowerShear, m.scaleY, 0, 0);
    ctx.beginPath();
    ctx.rect(-width, hipY - 3, width * 2, h);
    ctx.clip();
    applyHighlight();
    drawFrame(ctx, art, 0, -0.97 * h, h);
    ctx.restore();

    // Upper body: pivots cleanly around the waist/hip joint with 6px overlap to prevent seams
    ctx.save();
    ctx.translate(cx + m.lowerDx + hipShiftX + m.upperDx, footY + hipY * m.scaleY);
    ctx.rotate(upperAngle);
    ctx.scale(m.scaleX * m.upperScaleX, m.scaleY * m.upperScaleY);
    ctx.beginPath();
    ctx.rect(-width, -height, width * 2, height + 3);
    ctx.clip();
    applyHighlight();
    drawFrame(ctx, art, 0, -m.split * h, h);
    ctx.restore();

    if (pose === 'shoot_0') {
      ctx.save();
      ctx.translate(cx + m.lowerDx + hipShiftX + m.upperDx, footY + hipY * m.scaleY);
      ctx.rotate(upperAngle);
      ctx.scale(m.scaleX * m.upperScaleX, m.scaleY * m.upperScaleY);
      ctx.translate(0, (0.5 - m.split) * h);
      aimGlow(ctx, frame.name, h * ratio, h, 0.44);
      ctx.restore();
    }
  }

  if (pose === 'cast_0') {
    spellLight(ctx, frame, cx, accent, 0);
  } else if (pose === 'hit') {
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = 'rgba(209, 30, 25, 0.24)';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.restore();
  return canvas;
}
