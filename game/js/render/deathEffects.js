import { createCanvas, glow, makeSeededRng } from './paintKit.js';
import { BODY_SCALE, paintCorpse, paintPart } from './corpseArt.js';

// Cause controls the impulse, spray and residue; physiology controls what breaks off.
// All animation is sampled from replay progress, including on a backwards seek.
const DEATH_HANDLERS = {
  generic:     { spread: 1,    arc: 1 },
  slash:       { spread: 1.19, arc: 1.1, fan: .48 },
  pierce:      { spread: 1.06, arc: .88, fan: .23 },
  blunt:       { spread: .89,  arc: 1.22 },
  crushed:     { spread: 1.24, arc: .63 },
  fire:        { spread: 1.03, arc: 1.3, spray: '#ff8b31', stain: '#301712', part: 'ember', burn: true },
  frost:       { spread: 1.06, arc: 1.1, spray: '#bfe7ff', stain: '#5395bc', part: 'ice' },
  lightning:   { spread: 1.18, arc: 1.5, spray: '#e1d9ff', stain: '#262238', part: 'shard', burn: true, spark: true },
  death_magic: { spread: .87,  arc: 1.2, spray: '#8970a5', stain: '#291936', wisp: true },
  poison:      { spread: .91,  arc: .85, spray: '#a2b854', stain: '#4a5016', wisp: true },
};

const MATERIALS = {
  flesh:     { spray: '#751610', parts: ['arm', 'meat', 'meat', 'shield'] },
  undead:    { spray: '#ba9e72', parts: ['bone', 'bone', 'stone', 'bone'] },
  construct: { spray: '#b08b63', parts: ['plate', 'stone', 'cog', 'stone'] },
  siege:     { spray: '#c39458', parts: ['wood', 'plate', 'wood', 'cog'] },
  infernal:  { spray: '#ed6226', parts: ['char', 'ember', 'shard', 'char'] },
  ethereal:  { spray: '#78c3b6', parts: ['crystal', 'shard', 'crystal', 'shard'] },
  nature:    { spray: '#959751', parts: ['wood', 'leaf', 'wood', 'leaf'] },
  ichor:     { spray: '#56867a', parts: ['shell', 'tooth', 'shell', 'tentacle'] },
  linen:     { spray: '#c5a170', parts: ['linen', 'bone', 'stone', 'ankh'] },
  sanguine:  { spray: '#ab2434', parts: ['ash', 'cloth', 'ash', 'blade'] },
};

// A sprite is a better guide to anatomy than role: wolves are cavalry,
// constructs can be undead, and both kraken and trolls can be spellcasters.
const ARCHETYPES = {
  knight: 'soldier', paladin: 'soldier', sun_guard: 'soldier', elf_blade: 'soldier',
  dwarf: 'dwarf', runesmith: 'dwarf', halberd: 'polearm', spearman: 'spearman',
  militia: 'light', bandit: 'light', berserker: 'light', thrall: 'spearman', skald: 'light',
  archer: 'archer', elf_archer: 'archer', crossbow: 'crossbow', musketeer: 'musket',
  mage: 'mage', elf_mage: 'mage', matriarch: 'mage', necromancer: 'mage',
  priest: 'priest', hierophant: 'priest', plague_monk: 'monk', druid: 'druid', alchemist: 'alchemist',
  skeleton: 'skeleton', bone_giant: 'boneGiant', lich: 'lich', zombie: 'skeleton', mummy: 'mummy',
  vampire: 'vampire', orc: 'orc', warboss: 'orc', goblin: 'goblin', troll: 'troll',
  frost_giant: 'jotun', jotun: 'jotun', giant: 'troll', titan: 'titan', ratman: 'rat',
  wolf: 'beast', jaguar: 'jaguar', hellhound: 'hellhound', serpent: 'serpent', wyrm: 'dragon', dragon: 'dragon',
  bear: 'beast', boar: 'beast', stag: 'beast', hydra: 'serpent', sea_serpent: 'serpent',
  spider: 'chitin', ant: 'chitin', crab: 'chitin',
  griffin: 'griffin', seraph: 'seraph', angel: 'seraph', sky_knight: 'winged', valkyrie: 'winged', harpy: 'harpy',
  kraken: 'kraken', deep_one: 'deep', mind_flayer: 'flayer', skink: 'skink',
  abomination: 'plague', bat_swarm: 'bats', cavalry: 'mount', centaur: 'centaur', chariot: 'chariot',
  demon: 'demon', imp: 'demon', pit_lord: 'demon', elemental_fire: 'fire',
  wraith: 'spirit', reaper: 'spirit', horror: 'spirit', elemental_air: 'air', elemental_water: 'water',
  golem: 'golem', automaton: 'automaton', colossus: 'golem', monolith: 'monolith',
  ushabti: 'sandstone', elemental_earth: 'basalt', treant: 'tree', oak: 'tree', dryad: 'tree',
  cannon: 'siege', mortar: 'siege', trebuchet: 'trebuchet',
};

function familyOf(u, def) {
  const name = u.spriteArchetype || def?.spriteArchetype;
  const role = u.role || def?.role, faction = def?.factionId || u.factionId;
  const traits = def?.traits || u.traits || [];
  const has = trait => traits instanceof Set ? traits.has(trait) : traits.includes(trait);
  if (name === 'elemental_fire') return 'fire';
  if (name === 'elemental_air') return 'air';
  if (u.ethereal || has('ethereal')) return 'spirit';
  if (name === 'hellhound') return 'hellhound';
  if (has('demon')) return 'demon';
  if (role === 'cavalry' && ['knight', 'paladin', 'sky_knight', 'vampire'].includes(name)) {
    return name === 'vampire' ? 'bloodKnight' : 'mount';
  }
  if (faction === 'khem' && name === 'colossus') return 'sandstone';
  if (faction === 'khem' && (name === 'lich' || name === 'hierophant')) return 'mummy';
  if ((name === 'matriarch' && has('undead')) || (name === 'halberd' && faction === 'chalice')) return 'vampire';
  if (name === 'lich' && faction === 'chalice') return 'mage';
  if (name === 'wolf' && faction === 'krag') return 'warg';
  if (name === 'thrall' && has('undead')) return 'skeleton';
  if (name === 'archer') {
    if (has('undead')) return 'boneArcher';
    if (faction === 'krag') return 'goblinArcher';
    if (faction === 'nifl') return 'spearman';
  }
  if (name === 'skald' && role === 'mage') return 'mage';
  if (name === 'halberd' && role === 'infantry') return 'soldier';
  if (name === 'elf_blade' && role === 'pike') return 'polearm';
  return ARCHETYPES[name] || (has('undead') ? 'skeleton' :
    ({ siege: 'siege', mage: 'mage', cavalry: 'mount', archer: 'archer', pike: 'spearman' })[role] ||
    (def?.prot >= 13 ? 'soldier' : 'light'));
}

const FAMILIES = {
  demon: 'infernal', hellhound: 'infernal', fire: 'infernal',
  skeleton: 'undead', boneArcher: 'undead', boneGiant: 'undead', lich: 'undead', mummy: 'linen',
  vampire: 'sanguine', bloodKnight: 'sanguine', bats: 'sanguine',
  golem: 'construct', basalt: 'construct', sandstone: 'construct', automaton: 'construct', monolith: 'construct',
  spirit: 'ethereal', air: 'ethereal', water: 'ethereal', tree: 'nature',
  siege: 'siege', trebuchet: 'siege', chariot: 'siege',
  deep: 'ichor', flayer: 'ichor', kraken: 'ichor', skink: 'ichor', dragon: 'ichor', serpent: 'ichor', plague: 'ichor',
  chitin: 'ichor',
};
const PARTS = {
  polearm: ['arm', 'wood', 'meat', 'blade'], dwarf: ['arm', 'plate', 'meat', 'helm'],
  light: ['cloth', 'meat', 'wood', 'blade'], spearman: ['cloth', 'wood', 'meat', 'blade'],
  archer: ['arrow', 'cloth', 'meat', 'arrow'], crossbow: ['wood', 'arrow', 'cloth', 'arrow'],
  musket: ['cloth', 'wood', 'meat', 'lock'], mage: ['cloth', 'wood', 'meat', 'crystal'],
  priest: ['cloth', 'wood', 'meat', 'censer'], monk: ['cloth', 'meat', 'ash', 'censer'],
  druid: ['leaf', 'wood', 'meat', 'leaf'], alchemist: ['vial', 'cloth', 'crystal', 'vial'],
  boneArcher: ['bone', 'arrow', 'bone', 'arrow'], boneGiant: ['bone', 'bone', 'stone', 'blade'],
  lich: ['bone', 'cloth', 'bone', 'crystal'],
  orc: ['tooth', 'meat', 'plate', 'blade'], goblin: ['tooth', 'wood', 'meat', 'skull'],
  goblinArcher: ['arrow', 'meat', 'tooth', 'arrow'], troll: ['bone', 'meat', 'stone', 'tooth'],
  jotun: ['ice', 'meat', 'bone', 'ice'], titan: ['plate', 'meat', 'stone', 'blade'],
  rat: ['tooth', 'meat', 'cloth', 'blade'], beast: ['meat', 'bone', 'meat', 'tooth'],
  jaguar: ['tooth', 'meat', 'bone', 'tooth'], hellhound: ['char', 'ember', 'shard', 'tooth'],
  warg: ['bone', 'meat', 'wood', 'blade'],
  serpent: ['shell', 'plume', 'shell', 'plume'], dragon: ['shard', 'shell', 'ember', 'horn'],
  chitin: ['shell', 'tooth', 'shell', 'shell'],
  winged: ['plume', 'arm', 'meat', 'plume'], harpy: ['plume', 'meat', 'tooth', 'plume'],
  seraph: ['plume', 'plate', 'plume', 'plume'], griffin: ['plume', 'tooth', 'meat', 'plume'],
  skink: ['shell', 'tooth', 'shell', 'blade'], plague: ['tooth', 'shell', 'bone', 'tentacle'],
  bats: ['ash', 'bat', 'ash', 'bat'], mount: ['meat', 'bone', 'arm', 'shield'],
  centaur: ['meat', 'wood', 'bone', 'blade'], chariot: ['wood', 'linen', 'bone', 'cog'],
  demon: ['char', 'shard', 'ember', 'horn'], fire: ['ember', 'shard', 'ember', 'shard'],
  sandstone: ['stone', 'plate', 'stone', 'ankh'], basalt: ['stone', 'stone', 'crystal', 'stone'],
  monolith: ['shard', 'crystal', 'stone', 'shard'], automaton: ['plate', 'cog', 'plate', 'cog'],
  siege: ['wood', 'ash', 'plate', 'shot'], trebuchet: ['wood', 'stone', 'wood', 'stone'],
};
const PART_HEIGHTS = { helm: 5, skull: 4, shield: 2.5, cog: 2.5, stone: 2, plate: 2, shot: 4, horn: 3, vial: 2 };
const templates = new Map(), fragments = new Map();
const reliefAmount = drawH => Math.min(1, Math.max(0, (drawH - 22) / 16));

export function clearDeathCache() {
  templates.clear();
  fragments.clear();
}

function drawPart(ctx, part, angle) {
  ctx.rotate(angle);
  const size = part.size;
  ctx.drawImage(part.sprite, -size / 2, -size / 2, size, size);
}

function fragment(type, primary, trim) {
  if (!['spatter', 'shield', 'cloth', 'plume'].includes(type)) primary = '';
  if (!['shield', 'helm', 'arm', 'plate', 'lock', 'blade', 'cloth'].includes(type)) trim = '';
  const id = `${type}:${primary}:${trim}`;
  if (!fragments.has(id)) {
    if (fragments.size >= 128) fragments.delete(fragments.keys().next().value);
    fragments.set(id, paintPart(type, primary, trim));
  }
  return fragments.get(id);
}

// Use the same projected fragment at the end of a bounce and on the ground.
function drawFragment(ctx, item, part, travel, p, arcX, arcY) {
  const { ux, uy, vx, vy, upX = 0, upY = 0, fu = 0, fv = 0 } = item;
  const lift = part.relief * p, slope = lift / (part.size * .4);
  ctx.save();
  ctx.transform(ux + upX * slope * fu, uy + upY * slope * fu,
    vx + upX * slope * fv, vy + upY * slope * fv,
    (ux * part.x + vx * part.y) * travel + upX * lift + arcX,
    (uy * part.x + vy * part.y) * travel + upY * lift + arcY);
  drawPart(ctx, part, part.angle + part.spin * (1 - p));
  ctx.restore();
}

function template(family, primary, trim, variant, kind) {
  if (!Object.hasOwn(DEATH_HANDLERS, kind)) kind = 'generic';
  const key = `${family}:${primary}:${trim}:${variant}:${kind}`;
  let art = templates.get(key);
  if (art) return art;
  const fx = DEATH_HANDLERS[kind];
  const material = FAMILIES[family] || 'flesh';
  const profile = MATERIALS[material];
  const rand = makeSeededRng(`${family}:${variant}:${kind}`);
  const body = paintCorpse(family, material, primary, trim, variant, fx, rand);
  const sprite = createCanvas(body.width, body.height);
  const c = sprite.getContext('2d');
  c.drawImage(body, 0, 0);
  c.translate(sprite.width / 2, sprite.height / 2);
  const types = [...(PARTS[family] || profile.parts)];
  if (family === 'soldier' && variant === 1) types[3] = 'helm';
  if ((family === 'skeleton' || family === 'boneArcher') && variant === 1) types[3] = 'skull';
  if (fx.burn && material === 'flesh') types.splice(0, 3, 'char', 'ember', 'shard');
  if (fx.part) types.push(fx.part);
  const parts = types.map((type, i) => {
    const a = i * 2.4 + .5 + variant * 1.65 + rand() * .51;
    const r = (.77 + rand() * .23) * Math.min(fx.spread, 1.1);
    const part = {
      sprite: fragment(type, primary, trim), x: Math.cos(a) * r * 96, y: Math.sin(a) * r * 61,
      angle: rand() * 6.28, spin: (rand() - .5) * 12, size: i === 3 ? 38 : 23 + rand() * 12,
      relief: PART_HEIGHTS[type] || 0,
      rise: (34 + rand() * 45) * fx.arc, duration: .63 + rand() * .36,
    };
    c.save();
    c.translate(part.x, part.y);
    drawPart(c, part, part.angle);
    c.restore();
    return part;
  });
  const spray = fx.spray || profile.spray;
  const droplets = Array.from({ length: 21 }, () => {
    const a = fx.fan ? (rand() - .5) * fx.fan * 3 + Math.PI : rand() * Math.PI * 2;
    const r = (26 + rand() * 108) * fx.spread;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r, h: rand() * 88 * fx.arc,
      size: .47 + rand() ** 2 * 2.38, duration: .27 + rand() * .43 };
  });
  const wisp = fx.wisp || material === 'ethereal' || family === 'fire' || material === 'linen';
  const spatter = wisp || fx.spark ? null : fragment('spatter', spray, spray);
  art = { sprite, body, fx, parts, droplets, spray, spatter, wisp };
  if (templates.size >= 160) templates.delete(templates.keys().next().value);
  templates.set(key, art);
  return art;
}

// Legacy sprite consumers get a complete, settled image, even before atlas load.
export function getCorpseSprite(archetype, primary, trim, variant = 0, flip = false) {
  const art = template(familyOf({ spriteArchetype: archetype }), primary, trim, variant, 'generic');
  if (!flip) return art.sprite;
  if (!art.flipped) {
    const { width, height } = art.sprite;
    art.flipped = createCanvas(width, height);
    const ctx = art.flipped.getContext('2d');
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(art.sprite, 0, 0);
  }
  return art.flipped;
}

export function createRemains(unit, def, primary, trim, kind, seed) {
  const art = template(familyOf(unit, def), primary, trim, seed % 3, kind);
  const rand = makeSeededRng(seed);
  const angle = rand() * 2 * Math.PI;
  return { art, cos: Math.cos(angle), sin: Math.sin(angle), mirror: rand() < .5 ? -1 : 1 };
}

export function drawRemains(ctx, world, item) {
  const { x, z, footX, footY, height, remains, progress } = item;
  const { cos, sin, mirror, art } = remains;
  // Two tangent samples keep the body and its scatter locked to the soil as
  // the camera orbits. Use the same transform for fragment landings and picking.
  const d = height * .5;
  const a = world.ground(x + d * cos, z + d * sin);
  const b = world.ground(x - d * sin, z + d * cos);
  if (!a.visible || !b.visible) return;
  const ux = item.ux = (a.sx - footX) * 2 / BODY_SCALE;
  const uy = item.uy = (a.sy - footY) * 2 / BODY_SCALE;
  const vx = item.vx = (b.sx - footX) * mirror * 2 / BODY_SCALE;
  const vy = item.vy = (b.sy - footY) * mirror * 2 / BODY_SCALE;
  const amount = reliefAmount(item.drawH);
  const flat = progress === 1 && !amount;
  let image = flat ? art.sprite : art.body;
  if (flat && item.drawH < 18) {
    if (!art.small) {
      art.small = createCanvas(40, 28);
      art.small.getContext('2d').drawImage(image, 0, 0, 40, 28);
    }
    image = art.small;
  }
  ctx.save();
  ctx.globalAlpha = item.visibility;
  ctx.transform(ux, uy, vx, vy, footX, footY);
  const { width, height: h } = art.sprite;
  ctx.drawImage(image, -width / 2, -h / 2, width, h);
  ctx.restore();
  if (flat) return;

  // Project world +Y independently of the ground tangents. A camera orbit
  // must not rotate the profile sideways, nor lift the blood or contact shadow.
  let dx = 0, dy = 0, fu = 0, fv = 0;
  if (amount) {
    const up = world.project(x, item.y + height * .1, z);
    if (up.visible) {
      const lift = amount / (BODY_SCALE * .1);
      dx = (up.sx - footX) * lift;
      dy = (up.sy - footY) * lift;
      if (!art.relief) {
        art.relief = art.body.makeRelief();
        delete art.body.makeRelief;
      }
      const { sheet, w, h, caps, cos: ca, sin: sa } = art.relief;
      // The near lip meets the soil; bank the far lip toward the crown as
      // the view lowers. In a top view every patch lies in its original UVs.
      const forward = world.forward;
      fu = forward[0] * cos + forward[2] * sin;
      fv = (forward[2] * cos - forward[0] * sin) * mirror;
      const side = Math.hypot(fu, fv);
      ctx.save();
      ctx.globalAlpha = item.visibility * .85 * side * amount;
      ctx.transform(ux, uy, vx, vy, footX, footY);
      ctx.drawImage(sheet, 0, 0, w, h, -w / 2, -h / 2, w, h);
      ctx.restore();
      for (const { x: cx, y: cy, rx, ry, row, size, crown } of caps) {
        const depth = Math.hypot((fu * ca + fv * sa) * rx, (fv * ca - fu * sa) * ry);
        const altitude = crown * .67;
        const slope = altitude * side / Math.max(.01, depth);
        ctx.save();
        ctx.globalAlpha = item.visibility * amount;
        ctx.transform(ux + dx * slope * fu, uy + dy * slope * fu,
          vx + dx * slope * fv, vy + dy * slope * fv,
          footX + ux * cx + vx * cy + dx * altitude, footY + uy * cx + vy * cy + dy * altitude);
        ctx.drawImage(sheet, 0, row, size, size, -size / 2, -size / 2, size, size);
        ctx.restore();
      }
    }
  }
  item.upX = dx;
  item.upY = dy;
  item.fu = fu;
  item.fv = fv;
  ctx.save();
  ctx.globalAlpha = item.visibility;
  ctx.translate(footX, footY);
  for (const part of art.parts) {
    if (progress >= part.duration) drawFragment(ctx, item, part, 1, 1, 0, 0);
  }
  ctx.restore();
}

export function drawDeathBurst(ctx, world, item) {
  const { progress: t, footX, footY, ux, uy, vx, vy, height, drawH, visibility } = item;
  if (ux == null || t === 1) return;
  const { parts, droplets, spray, spatter, wisp, fx } = item.remains.art;
  const above = world.project(item.x, item.y + height * .5, item.z);
  if (!above.visible) return;
  const dx = (above.sx - footX) * 2 / BODY_SCALE, dy = (above.sy - footY) * 2 / BODY_SCALE;
  const start = BODY_SCALE * (.4 + item.deathLift / height);
  ctx.save();
  ctx.translate(footX, footY);
  ctx.globalAlpha = visibility;
  if (t < .63) {
    const r = drawH * (.16 + t * .43);
    glow(ctx, dx * start, dy * start, r, r * .78, spray, .72 * (1 - t / .63));
  }
  if (drawH >= 14) {
    ctx.strokeStyle = spray;
    for (const drop of droplets) {
      const p = t / drop.duration;
      if (p >= 1) continue;
      const lift = wisp ? start + p * drop.h : (start + drop.h * 4 * p) * (1 - p);
      const x = (ux * drop.x + vx * drop.y) * p + dx * lift;
      const y = (uy * drop.x + vy * drop.y) * p + dy * lift;
      const r = Math.max(.56, drop.size * drawH / BODY_SCALE);
      const sx = x - dx * start, sy = y - dy * start;
      ctx.globalAlpha = visibility * (1 - p * p);
      if (wisp || fx.spark) {
        ctx.globalAlpha *= wisp ? .24 : .76;
        ctx.lineWidth = wisp ? r * 1.25 : r * .63;
        ctx.beginPath();
        ctx.moveTo(x - sx * .68, y - sy * .68);
        if (wisp) ctx.bezierCurveTo(x + r * 4, y - sy * .6, x - r * 4, y - sy * .2, x, y);
        else {
          ctx.lineTo(x - sx * .27 - r * 2, y - sy * .33);
          ctx.lineTo(x - sx * .34 + r, y - sy * .27);
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      } else {
        const a = Math.atan2(sy, sx), cx = Math.cos(a) * r, cy = Math.sin(a) * r;
        ctx.save();
        ctx.transform(cx, cy, -cy, cx, x, y);
        ctx.drawImage(spatter, -4.6, -3.4, 6.8, 6.8);
        ctx.restore();
      }
    }
  }
  ctx.globalAlpha = visibility;
  for (const part of parts) {
    if (t >= part.duration) continue;
    const p = t / part.duration;
    const flight = Math.min(1, p / .76), bounce = Math.max(0, (p - .76) / .24);
    const lift = (start + 4 * part.rise * flight) * (1 - flight) + part.rise * .5 * bounce * (1 - bounce);
    const travel = .92 * flight + .08 * bounce;
    drawFragment(ctx, item, part, travel, p, dx * lift, dy * lift);
  }
  ctx.restore();
}
