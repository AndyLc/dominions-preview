import { SPRITE_BASELINE, createCanvas, darken, drawFrame, glow, lighten, mixHex, makeSeededRng } from './paintKit.js';
import { POI_TYPES } from '../data/constants.js';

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

// Procedural miniatures share the atlas contact plane. All texture work happens
// once per cached palette, not in the camera loop.
export function paintLandmark(id, owner, trim) {
  const art = createCanvas(256), ctx = art.getContext('2d'), rand = makeSeededRng(id);
  const def = POI_TYPES[id], tint = def.color || '#d4ae67';
  ctx.translate(128, 227);
  ctx.lineJoin = 'round';
  function face(color, coords, edge = '#231d18') {
    ctx.beginPath();
    for (let i = 0; i < coords.length; i += 2) ctx.lineTo(coords[i], coords[i + 1]);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    if (edge) { ctx.strokeStyle = edge; ctx.lineWidth = 2; ctx.stroke(); }
  }
  function oval(x, y, w, h, fill) {
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }
  function line(color, x, y, u, v, width = 3) {
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(u, v);
    ctx.lineWidth = width; ctx.strokeStyle = color; ctx.stroke();
  }
  function lamp(x, y, color = '#ffa743') {
    glow(ctx, x, y, 19, 23, color, .73);
    oval(x, y, 3, 5, '#fff1ae');
  }
  function rock(x, y, r, color) {
    face(color, [x-r,y, x-r*.8,y-r*.9, x-r*.17,y-r*1.2, x+r*.72,y-r*.78, x+r,y-2, x,y+r*.22]);
    face(lighten(color, .25), [x-r*.8,y-r*.9, x-r*.17,y-r*1.2, x+r*.72,y-r*.78, x,y-r*.55], null);
    face(darken(color, .45), [x,y-r*.55, x+r*.72,y-r*.78, x+r,y-2, x,y+r*.22], null);
  }
  function hall(x, y, w, h, tower = false) {
    ctx.save(); ctx.translate(x, y);
    const wall = tower ? '#91897a' : '#ad926c';
    const roof = id === 'ancient_library' ? '#4b6582' : id === 'fire_forge' ? '#814331' : '#48515a';
    face(wall, [-w,0, -w,-h, 0,-h+6, 0,8]);
    face(darken(wall,.46), [0,8, 0,-h+6, w,-h-3, w,-3]);
    for (let j = 10; j < h; j += 9) {
      line('#382e255e', -w, -j, 0, -j+6, 1.8);
      line('#221c1980', 0, -j+6, w, -j-3, 1.8);
    }
    for (let j = 20; j < h; j += 33) {
      for (const t of [-.76, -.32, .43]) {
        line('#211c17', t*w, -j, t*w, -j-13, 8);
        if (rand() < .6) lamp(t*w, -j-6);
      }
    }
    const rise = w * (tower ? 1.75 : 1.12);
    face(roof, [-w-6,-h, -w*.46,-h-rise, w*.57,-h-rise-7, w+5,-h-3, 0,-h+8]);
    face(darken(roof,.43), [0,-h+8, w*.57,-h-rise-7, w+5,-h-3]);
    line('#b7b6a9', -w*.46,-h-rise, w*.57,-h-rise-7, 3);
    for (let k = .18; k < .98; k += .19) {
      line('#151a2299', -w-5+k*w*.57, -h-rise*k, k*w*.55, -h+7-rise*k, 2);
    }
    if (!tower) {
      line('#31251d', -w*.74, -h-8, -w*.74,-h-rise-13, 10);
      for (let j = 0; j < 7; j++) oval(-w*.74+j*2, -h-rise-16-j*5, 6+j, 7+j, '#d5cbb325');
    }
    ctx.restore();
  }
  oval(0, 0, 97, 21, '#32281d');
  oval(0, -6, 95, 19, '#68553b');
  for (let i = 0; i < 42; i++) {
    const t = rand() * Math.PI * 2;
    rock(Math.sin(t)*91, Math.cos(t)*16-3, 4+rand()*9, rand() < .48 ? '#68604f' : '#595540');
  }
  if (def.population || id === 'ancient_library' || id === 'fire_forge') {
    const large = id === 'city' || id === 'town' || id === 'ancient_library';
    if (large) hall(37, -39, 29, id === 'town' ? 71 : 106, true);
    if (id !== 'hamlet') hall(-42, -29, 37, large ? 64 : 42);
    hall(15,-13, 46, id === 'ancient_library' ? 79 : 47);
    hall(-54, 2, 29, 30);
    if (large) hall(66, 0, 29, 39);
    if (id === 'fire_forge') {
      rock(64, 1, 37, '#503534');
      oval(65, -16, 17, 21, '#291215'); lamp(65, -19, '#ff4813');
      glow(ctx, 66, -18, 55, 68, '#ff5b10', .83);
    }
  } else if (id === 'watchtower' || id === 'border_keep') {
    hall(0, -17, 42, 116, true);
    if (id === 'border_keep') {
      hall(-53, -7, 27, 68, true); hall(53, -7, 27, 68, true);
      face('#71675c', [-45,0,-43,-45,41,-42,45,0,0,10]); oval(0,-9,14,19,'#241d1a');
    }
  } else if (id.endsWith('_mine') || ['deep_quarry', 'earth_cavern', 'monster_lair', 'bone_barrow'].includes(id)) {
    const mine = id.endsWith('_mine') || id === 'deep_quarry';
    const stone = id === 'bone_barrow' ? '#52583d' : '#656059';
    rock(-10,-32,76,stone);
    rock(-62,-13,40,stone); rock(48,-20,52,stone);
    oval(-6,-38,36,44,'#180f0c');
    face('#251912', [-42,1,-42,-39,29,-39,29,2], null);
    if (mine) {
      for (const x of [-44,34]) {
        line('#342519',x,3,x,-85,16); line('#986f42',x-4,3,x-4,-85,6);
      }
      line('#442d1d',-62,-83,51,-83,19); line('#c6965c',-62,-88,51,-88,5);
      for (const x of [-24,9]) line('#b39971', x,-21,x+32,18,4);
      for (let i = 0; i < 7; i++) rock(57+rand()*28, -18-rand()*13, 10, id === 'gold_mine' ? '#deac45' : '#84929e');
      face('#8c6036', [30,-28,93,-28,85,0,37,0]); oval(49,1,9,9,'#26201d'); oval(78,1,9,9,'#26201d');
      lamp(-32,-56);
    } else if (id === 'monster_lair') {
      for (let i = 0; i < 6; i++) face('#cec09f', [-38+i*11,-61,-31+i*11,-40-rand()*13,-27+i*11,-61]);
      lamp(-17,-32,'#ed4328'); lamp(5,-32,'#ed4328');
    } else {
      for (const x of [-64,51]) rock(x,-3,24,'#887f61');
      lamp(-9,-38,tint); glow(ctx,-9,-40,55,55,tint,.68);
    }
  } else if (id === 'sacred_grove') {
    for (const x of [-54,45,0]) {
      const h = x ? 94 : 145;
      face('#523a25',[x-21,0,x-6,-h,x+7,-h,x+20,0]);
      for (let i=0; i<47; i++) {
        const y=rand()*54;
        oval(x+rand()*73-37,-h-y,14+rand()*16,12+rand()*10,mixHex('#182e26','#91a557',y/72+rand()*.22));
      }
      lamp(x,-38,tint);
    }
  } else {
    const ruin = id === 'ancient_ruins', altar = id === 'blood_altar' || id === 'tidal_shrine';
    for (const x of [-68,61,-36,33]) {
      const h = ruin ? 54+rand()*90 : altar ? 62 : 40;
      face('#8a8175',[x-11,0,x-10,-h,x+8,-h+6,x+10,1]);
      line('#393331',x+7,0,x+6,-h+8,7);
    }
    for (let k=0;k<3;k++) {
      const w=53-9*k,y=-k*14;
      face('#776e60',[-w,y-13,-w,y,w,y,w,y-13]);
      line('#c4b599',-w,y-13,w,y-13,4);
    }
    if (!ruin) {
      const h = altar ? 86 : id === 'storm_cairn' ? 136 : 183;
      face('#423d44',[-24,-42,-15,-h+24,0,-h,16,-h+24,24,-42]);
      face('#807b7a',[-24,-42,-15,-h+24,0,-h,0,-42]);
      face(tint, [0,-h+18,11,-h+47,0,-h+67,-11,-h+47]);
      glow(ctx,0,-h+45,48,62,tint,.85); lamp(0,-h+45,tint);
      if (altar) for (const x of [-68,61]) lamp(x,-63,tint);
    } else for (let i=0;i<18;i++) rock(rand()*135-67, rand()*19-12,8+rand()*11,'#857962');
  }
  if (owner) pennant(ctx, -72, -16, 95, owner, trim);
  const pixels = ctx.getImageData(0, 0, 256, 256);
  for (let i=0; i<pixels.data.length; i+=4) {
    const grain = (rand() - .5) * 43;
    for (let j=0; j<3; j++) pixels.data[i+j] += grain;
  }
  ctx.putImageData(pixels, 0, 0);
  return art;
}
