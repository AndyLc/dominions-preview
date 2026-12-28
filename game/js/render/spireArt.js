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

// Portraits of the discovery sites. Each receives the brushes of paintLandmark.
const STONE = '#8a8175', SLATE = '#56524c', PALE = '#ab9d82', TIMBER = '#4e3523', OAK = '#84623d';
const BONE = '#cbbd9b', IRON = '#3a3b3f', STEEL = '#85878a', OXBLOOD = '#6b2828', OCHRE = '#a27f43', CANVAS = '#b3a486';
const DISCOVERY_ART = {
  ancient_forge({ctx, face, oval, line, lamp, rock, wall, arch}) {
    for (let i=0; i<9; i++) oval(-46+i*5, -170-i*3, 8+i*1.6, 7+i, '#8c847a22');
    wall(-60,-12,28,150,SLATE); wall(-64,-154,36,10,STONE);
    wall(40,-14,26,84,SLATE); face(SLATE,[40,-96,44,-121,51,-109,57,-126,66,-96]);
    wall(66,-10,22,38,STONE); face(STONE,[66,-46,70,-62,79,-47,88,-46]);
    wall(-44,-4,90,72,STONE);
    face('#4b4a4b',[-52,-74,-40,-98,38,-98,52,-74]); line('#8d8a86',-40,-98,38,-98,3);
    for (const x of [-46,-60]) line('#8a6638',x,-108,x+14,-108,6);
    arch(-4,-3,31,56,PALE); arch(-4,-3,24,48,'#6d2210'); arch(-4,-3,18,38,'#d2571c');
    glow(ctx,-4,-22,50,46,'#ff6a1c',.8); oval(-4,-12,13,9,'#ffc46a');
    for (const x of [-18,-9,1,10]) line(IRON,x,-3,x,-46,3.5);
    line(IRON,-27,-27,19,-27,3.5);
    face(TIMBER,[45,9,50,-9,75,-9,80,9]);
    face(IRON,[48,-9,54,-17,53,-24,40,-27,22,-37,84,-37,84,-26,72,-23,71,-17,77,-9]);
    line(STEEL,25,-36,83,-36,4); line('#c0622b',42,-27,52,-24,2);
    line(OAK,62,-40,88,-55,4); face(IRON,[53,-39,58,-51,70,-46,65,-35]);
    for (const x of [-70,-54,-34]) rock(x,8,8,SLATE);
  },
  old_battlefield({ctx, face, oval, line, rand, banner, spear, wheel, skull, shield}) {
    glow(ctx,0,-22,92,38,'#66804f',.55);
    banner(-42,-14,-50,-138,OXBLOOD); banner(20,-18,30,-156,'#45525c'); banner(66,-10,74,-112,OCHRE);
    for (let i=0; i<13; i++) {
      const x=-84+i*14; spear(x,-8-rand()*12,x+rand()*34-17,-62-rand()*52);
    }
    for (let i=0; i<6; i++) {
      ctx.beginPath(); ctx.ellipse(-4+i*9,-12,12,31-i*2,.18,Math.PI*.95,Math.PI*1.75);
      ctx.lineWidth=5; ctx.strokeStyle='#2a221b'; ctx.stroke(); ctx.lineWidth=3; ctx.strokeStyle=BONE; ctx.stroke();
    }
    wheel(-52,-15,29); face('#5d4c35',[-90,6,-74,-9,-34,-8,-14,8,-50,15]);
    for (const [x,y,color] of [[-24,3,OXBLOOD],[80,-8,'#4d5a63'],[-86,-4,OCHRE]]) shield(x,y,14,color);
    for (const [x,y,r] of [[28,5,8],[46,6,8],[37,-7,9],[62,6,7]]) skull(x,y,r);
    line(STEEL,6,10,10,-32,5); line(OCHRE,0,-22,18,-20,4);
    for (const [x,y] of [[-66,-34],[8,-46],[56,-38]]) glow(ctx,x,y,13,16,'#9ab56e',.6);
  },
  trade_post({face, oval, line, lamp, wall, arch, tent, wheel}) {
    wall(-74,-34,148,48,PALE); line('#7b5b3f',-78,-83,78,-83,7);
    for (let i=0; i<7; i++) arch(-60+i*20,-40,6,27,'#1c1512');
    for (const x of [-88,64]) {
      wall(x,-20,24,78,PALE); line('#7b5b3f',x-2,-99,x+26,-99,6);
      face('#47605f',[x-2,-102,x+3,-116,x+12,-128,x+21,-116,x+26,-102]); line(OCHRE,x+12,-128,x+12,-137,3);
    }
    for (const [x,y,w,color] of [[-62,-30,42,OXBLOOD],[20,-30,42,OCHRE]]) {
      line(TIMBER,x+2,y+8,x+2,y-22,4); line(TIMBER,x+w-2,y+8,x+w-2,y-22,4);
      face(color,[x+4,y-34,x+w-4,y-34,x+w+4,y-14,x-4,y-14]);
      for (let k=.25; k<1; k+=.25) line('#d5bd8b66',x+4+k*(w-8),y-34,x-4+k*(w+8),y-14,3);
    }
    wall(-86,2,172,28,PALE);
    for (let i=0; i<11; i++) wall(-86+i*16.2,-26,10,8,PALE);
    wall(-26,5,52,76,PALE); for (const x of [-28,-8,12]) wall(x,-70,16,12,PALE);
    line('#7b5b3f',-29,-69,29,-69,5); arch(0,5,16,48,'#18110e'); lamp(-21,-36); lamp(21,-36);
    tent(-60,10,24,40,CANVAS,CANVAS);
    face(OAK,[38,-8,88,-8,84,4,42,4]); oval(63,-14,24,18,CANVAS); face(OAK,[36,-12,90,-12,86,-2,40,-2]);
    for (const x of [48,78]) wheel(x,3,9);
    for (const [x,y,s] of [[-34,12,12],[-22,14,10],[-31,1,9]]) {
      face(OAK,[x-s/2,y,x-s/2,y-s,x+s/2,y-s,x+s/2,y]); line(TIMBER,x-s/2,y-s,x+s/2,y,2);
    }
  },
  mercenary_camp({ctx, face, oval, line, lamp, tent, spear, shield}) {
    const stake = (x,y,h) => { face(x%2 ? OAK : '#6b4d30',[x-5,y,x-5,y-h,x,y-h-11,x+5,y-h,x+5,y]); };
    for (let i=0; i<19; i++) stake(-90+i*10,-20+Math.abs(i-9)*1.3,42);
    line(OAK,0,-120,0,-176,4); face(OXBLOOD,[2,-174,42,-168,30,-158,42,-147,2,-150]); line(OCHRE,12,-170,12,-153,3);
    tent(-52,-12,31,66,CANVAS,'#59634f'); tent(54,-12,31,66,'#978a70',OXBLOOD);
    tent(0,-8,44,118,OCHRE,OXBLOOD);
    tent(-68,6,26,46,CANVAS,CANVAS); tent(70,6,25,46,OCHRE,CANVAS);
    glow(ctx,-14,-6,36,40,'#ff8a35',.7);
    for (const k of [-1,1]) line(TIMBER,-14-k*15,10,-14+k*13,2,6);
    face('#d4581d',[-25,5,-23,-15,-17,-10,-13,-34,-7,-14,-3,-17,-3,5],null); face('#f3b659',[-19,5,-14,-17,-8,5],null);
    for (let i=0; i<5; i++) spear(24+i*8,10,27+i*8,-42-i%2*7);
    line(TIMBER,18,-24,66,-24,4); line(TIMBER,18,-5,66,-5,4);
    shield(-42,8,11,OXBLOOD); lamp(-14,-12);
    for (const x of [-91,-80,81,92]) stake(x,8,24);
  },
  aqueduct({ctx, face, line, rock, wall, masonry}) {
    const span = new Path2D();
    span.moveTo(-90,-154); span.lineTo(44,-154); span.lineTo(42,-128); span.lineTo(34,-110); span.lineTo(30,-104);
    for (const x of [27,-25,-77]) {
      span.lineTo(x,-104); span.lineTo(x,-3); span.lineTo(x-15,-3); span.lineTo(x-15,-104);
      if (x > -77) span.arc(x-26,-104,18.5,0,Math.PI,true);
    }
    span.lineTo(-92,-128); span.closePath();
    masonry(span,PALE,-92,-154,136,152);
    for (const x of [27,-25,-77]) { wall(x-19,0,23,16,STONE); line('#cdbf9f',x-18,-103,x+3,-103,5); line('#cdbf9f',x-18,-62,x+3,-62,4); }
    line('#cdbf9f',-94,-135,42,-135,5); line('#60807f',-92,-155,46,-155,6); line('#cdbf9f',-94,-160,40,-160,4);
    face('#5f8184',[44,-158,53,-150,58,-110,60,-3,42,-3,45,-100,42,-150],null);
    for (const x of [46,51,55]) line('#a9bcb7aa',x,-148,x+1,-6,2);
    wall(72,-4,16,70,STONE); face(STONE,[72,-72,76,-90,82,-79,88,-72]); wall(68,-1,24,14,STONE);
    ctx.beginPath(); ctx.ellipse(48,2,31,10,0,0,Math.PI*2); ctx.fillStyle='#486a70'; ctx.fill(); ctx.lineWidth=3; ctx.strokeStyle='#93a7a2'; ctx.stroke();
    face(PALE,[-4,13,-12,-1,6,-13,20,-4,15,11]); face(PALE,[70,14,66,2,84,-6,95,4,90,14]);
    for (const [x,y,r] of [[-52,8,9],[-36,11,6],[28,13,7]]) rock(x,y,r,PALE);
  },
  observatory({ctx, face, oval, line, lamp, rock, wall, arch, barrel}) {
    for (const [x,y,r] of [[-48,-4,38],[48,-4,38],[0,2,52]]) rock(x,y,r,'#5f5b56');
    wall(-46,-32,92,56,PALE);
    for (const x of [-49,-19,11,41]) wall(x,-30,9,58,STONE);
    for (const x of [-30,29]) arch(x,-50,4,22,'#1b1715');
    arch(0,-32,10,32,TIMBER); lamp(16,-52);
    ctx.beginPath(); ctx.arc(0,-92,54,Math.PI,0); ctx.closePath();
    const dome = ctx.createLinearGradient(-54,0,54,0);
    dome.addColorStop(0,'#735030'); dome.addColorStop(.3,'#a97843'); dome.addColorStop(1,'#3c2a1f');
    ctx.fillStyle=dome; ctx.fill(); ctx.strokeStyle='#231d18'; ctx.lineWidth=2; ctx.stroke();
    for (const w of [18,38]) { ctx.beginPath(); ctx.ellipse(0,-92,w,54,0,Math.PI,0); ctx.strokeStyle='#33241b99'; ctx.stroke(); }
    line('#5b7163',-49,-113,49,-113,6); line(OCHRE,-57,-91,57,-91,8); line(OCHRE,0,-146,0,-157,4);
    face('#171416',[6,-122,24,-146,42,-128,24,-104]);
    barrel(20,-122,52,-151,17,'#9d7a40'); barrel(48,-147,88,-184,23,'#7f5835');
    barrel(47,-146,53,-152,27,OCHRE); barrel(84,-180,90,-186,28,OCHRE); oval(90,-186,9,11,'#9aabb5');
    for (let i=0; i<4; i++) face(i%2 ? PALE : STONE,[-15-i*2,-29+i*9,15+i*2,-29+i*9,17+i*2,-20+i*9,-17-i*2,-20+i*9]);
    wall(-79,6,17,22,STONE);
    ctx.strokeStyle=OCHRE; ctx.lineWidth=3; for (const [w,h] of [[17,17],[17,6],[6,17]]) { ctx.beginPath(); ctx.ellipse(-71,-34,w,h,.4,0,Math.PI*2); ctx.stroke(); }
  },
  deep_gate({ctx, face, oval, line, lamp, rock, wall}) {
    face('#4d4a47',[-94,2,-86,-76,-66,-104,-58,-151,-34,-140,-14,-182,12,-158,34,-172,54,-124,74,-112,88,-58,95,2]);
    face('#6d6963',[-94,2,-86,-76,-66,-104,-58,-151,-48,-92,-58,2],null); face('#6d6963',[-34,-140,-14,-182,12,-158,-4,-126],null);
    face('#322f2e',[54,-124,74,-112,88,-58,95,2,60,2,66,-70],null);
    wall(-50,0,100,110,STONE); face(PALE,[-58,-110,0,-144,58,-110,58,-102,-58,-102]); oval(0,-120,9,9,OCHRE);
    for (const x of [-50,32]) { wall(x,2,18,100,PALE); line('#cdbf9f',x-2,-98,x+20,-98,6); line('#cdbf9f',x-3,0,x+21,0,7); }
    face('#130f0e',[-32,0,-29,-96,29,-96,32,0]);
    for (const k of [-1,1]) {
      face(k<0 ? '#775a38' : '#59422c',[k*2,0,k*2,-92,k*27,-92,k*29,0]);
      for (const y of [-78,-14]) line(IRON,k*3,y,k*28,y,6);
      for (const y of [-68,-28]) face(OCHRE,[k*10,y,k*16,y-8,k*22,y,k*16,y+8]);
    }
    glow(ctx,0,-44,12,58,'#f29a42',.75); line('#ffc66e',0,-2,0,-91,2);
    ctx.beginPath(); ctx.arc(0,-48,16,0,Math.PI*2); ctx.lineWidth=5; ctx.strokeStyle='#2a1f16'; ctx.stroke(); ctx.lineWidth=3; ctx.strokeStyle='#c39a50'; ctx.stroke();
    for (const k of [-1,1]) {
      wall(k*70-13,6,26,16,SLATE); face(STONE,[k*70-10,-10,k*70-14,-56,k*70+14,-56,k*70+10,-10]);
      face(PALE,[k*70-6,-50,k*70,-16,k*70+6,-50]); oval(k*70,-62,8,9,PALE); face(IRON,[k*70-10,-64,k*70,-82,k*70+10,-64]);
      line(IRON,k*56,-3,k*56,-74,3); face(STEEL,[k*56-7,-70,k*56,-90,k*56+7,-70]);
    }
    for (let i=0; i<4; i++) wall(-36-i*5,3+i*5,72+i*10,6,i%2 ? STONE : PALE);
    for (const x of [-44,44]) { line(IRON,x,12,x,-14,4); oval(x,-15,7,4,IRON); lamp(x,-21); }
  },
  siege_workshop({ctx, face, oval, line, wall, wood, wheel}) {
    wall(-90,-22,46,82,STONE); wall(-90,-104,12,12,STONE); wall(-68,-104,12,12,STONE); face(STONE,[-44,-22,-44,-84,-36,-70,-28,-76,-22,-40,-14,-22]);
    for (const x of [-86,-54,-24]) wood(x,-10,x,-112,5);
    for (const y of [-48,-84]) wood(-92,y,-18,y,7);
    wood(-86,-12,-54,-48,4); wood(-54,-48,-24,-84,4);
    for (const [k,y] of [[-1,-10],[1,2]]) {
      wood(-26,y,34,y-114,9); wood(84,y,34,y-114,9); wood(-8,y-42,68,y-42,6); wood(-34,y,90,y,9);
      if (k<0) {
        face(TIMBER,[56,-84,88,-78,82,-42,50,-48]); line(IRON,54,-72,86,-66,5); line(IRON,52,-58,84,-52,5);
        line(IRON,74,-94,70,-80,4); wood(78,-92,-42,-186,10);
        for (const t of [.12,.4,.7]) line(IRON,80-120*t,-86-94*t,72-120*t,-98-94*t,6);
        line('#c2b28e',-42,-186,-50,-112,2.5); oval(-50,-106,9,8,CANVAS);
      }
    }
    oval(34,-112,7,7,IRON);
    for (const [x,y] of [[54,12],[70,12],[86,12],[62,-1],[78,-1],[70,-14]]) { oval(x,y-7,8,8,TIMBER); oval(x,y-7,6,6,'#a98659'); oval(x,y-7,2.5,2.5,TIMBER); }
    wheel(-38,-5,19); wheel(-66,0,16);
    wood(-20,14,28,8,6); wood(-14,8,34,14,6);
  },
  monastery({ctx, face, oval, line, lamp, wall, arch}) {
    const cross = (x,y) => { line(OCHRE,x,y,x,y-20,3.5); line(OCHRE,x-6,y-14,x+6,y-14,3.5); };
    wall(8,-6,76,66,PALE); face(PALE,[8,-70,46,-122,84,-70]);
    face('#3c4248',[0,-66,46,-132,92,-66,82,-66,46,-116,10,-66]); cross(46,-130);
    wall(-22,-14,32,136,PALE); for (const y of [-54,-98,-148]) line('#cdbf9f',-24,y,12,y,5);
    arch(-6,-106,10,34,'#241d1a'); face(OCHRE,[-13,-110,-10,-126,-2,-126,1,-110]); oval(-6,-109,2.5,3,IRON);
    face('#3c4248',[-28,-150,-6,-190,16,-150]); face('#23272c',[-6,-190,16,-150,-2,-150]); cross(-6,-188);
    arch(-6,-62,4,20,'#e59b48'); lamp(-6,-70);
    oval(46,-82,14,14,'#cdbf9f'); oval(46,-82,11,11,'#dd9142'); glow(ctx,46,-82,26,26,'#f2a24c',.6);
    for (let i=0; i<4; i++) { const a=i*Math.PI/4; line('#4b392b',46-11*Math.cos(a),-82-11*Math.sin(a),46+11*Math.cos(a),-82+11*Math.sin(a),2); }
    for (const x of [22,70]) { arch(x,-22,5,28,'#e59b48'); lamp(x,-34); }
    arch(46,-6,12,38,'#cdbf9f'); arch(46,-6,9,33,TIMBER);
    line(TIMBER,-58,-20,-58,-64,7); for (const [x,y,r] of [[-70,-62,16],[-48,-66,18],[-58,-78,17]]) { oval(x,y,r,r*.8,'#35432b'); oval(x-3,y-4,r*.7,r*.5,'#53633a'); }
    wall(-92,4,100,40,PALE); face('#3c4248',[-97,-34,-84,-56,0,-56,13,-34]); line('#81858a',-84,-56,0,-56,3);
    for (let i=0; i<6; i++) { arch(-82+i*15.6,4,5.5,29,i === 3 ? '#d48a41' : '#1c1613'); line('#cdbf9f',-74+i*15.6,4,-74+i*15.6,-22,3.5); }
    lamp(-35,-10);
  },
  leyline({ctx, face, line, gem, menhir}) {
    const path=[-88,-6,-66,4,-46,-2,-20,9,4,1,32,11,56,1,86,4], hues=['#a5583a','#93804f','#557f93','#756493'];
    for (const [x,h,lean] of [[-76,70,-5],[-44,92,6],[-8,78,-4],[30,96,5],[68,72,8]]) menhir(x,-22,12,h,lean,hues[Math.abs(x)%4]);
    for (const [x,y,h,i] of [[-60,-13,44,0],[-14,-9,58,1],[24,-9,50,2],[64,-10,46,3]]) {
      gem(x-9,y+2,h*.5,-6,hues[i]); gem(x+9,y+3,h*.42,7,hues[i]); gem(x,y,h,2,hues[i]);
    }
    for (let i=0; i<4; i++) glow(ctx,-66+i*44,2,36,17,hues[i],.7);
    for (const [width,color] of [[13,'#1b1716'],[5,null],[1.6,'#e8dcc0']]) for (let i=0; i<path.length-2; i+=2) {
      const hue=color || hues[Math.min(3,i/3|0)];
      line(hue,path[i],path[i+1],path[i+2],path[i+3],width);
      if (width>2) line(hue,path[i+2],path[i+3],path[i+2]+(i%4 ? 14 : -12),path[i+3]+(i%4 ? -9 : 7),width*.45);
    }
    for (const [x,h,lean] of [[-85,42,-4],[87,46,5]]) menhir(x,13,10,h,lean,hues[Math.abs(x)%4]);
  },
  ancient_portal({ctx, face, oval, line, rand, wall}) {
    const y=-92, rune='#8274a4';
    for (const [x,h] of [[-84,54],[76,82]]) { wall(x-9,-8,18,h,'#35333a'); face('#35333a',[x-9,-8-h,x-3,-22-h,x+9,-8-h]); line(rune,x,-20,x,-h+4,3); }
    glow(ctx,0,y,86,86,'#4d6595',.55);
    const disc=ctx.createRadialGradient(8,y-4,4,0,y,54);
    for (const [t,color] of [[0,'#b4c2d2'],[.18,'#687fa3'],[.5,'#2c3d61'],[1,'#10142a']]) disc.addColorStop(t,color);
    oval(0,y,55,55,disc);
    ctx.lineWidth=2.5;
    for (let i=0; i<5; i++) { ctx.beginPath(); ctx.arc(3,y-2,12+i*8,i*1.3,i*1.3+2.7); ctx.strokeStyle='#8d9fbd66'; ctx.stroke(); }
    for (let i=0; i<26; i++) { const a=rand()*7, r=12+rand()*38; oval(r*Math.cos(a),y+r*Math.sin(a),.8+rand(),.8+rand(),'#d3dbe4'); }
    for (let i=0; i<16; i++) {
      const a=i*Math.PI/8, at=(r,t) => [r*Math.sin(a+t),y-r*Math.cos(a+t)], r=i%4 ? 77 : 83;
      face(i<8 ? '#2b292f' : '#45424a',[...at(54,-.19),...at(r,-.19),...at(r,.19),...at(54,.19)],'#121115');
      line('#6a6670',...at(r-3,-.17),...at(r-3,.12),2);
      if (i%2===0) line(rune,...at(60,0),...at(70,0),4);
    }
    for (let i=0; i<4; i++) wall(-38-i*11,-12+i*7,76+i*22,9,i%2 ? '#4c4950' : '#37353b');
    face('#35333a',[56,14,64,3,92,6,88,16]);
  },
  monster_lair({ctx, face, oval, line, rock, rand, skull}) {
    const rib=(x,y,w,h,k,width) => {
      for (const [color,extra] of [['#2b231b',4],[k<0 ? '#d3c6a6' : '#a3967a',0]]) {
        ctx.beginPath(); ctx.moveTo(x,y-h); ctx.bezierCurveTo(x+k*w*1.15,y-h,x+k*w*1.3,y-h*.35,x+k*w*.72,y);
        ctx.lineWidth=width+extra; ctx.strokeStyle=color; ctx.lineCap='round'; ctx.stroke(); ctx.lineCap='butt';
      }
    };
    rock(-66,-14,30,SLATE); rock(66,-14,32,SLATE); rock(4,-22,44,'#45413d');
    for (let i=0; i<4; i++) {
      const x=30-i*17, y=-30+i*5, h=112+i*7;
      for (const k of [-1,1]) rib(x,y,40+i*4,h,k,6+i);
      face(BONE,[x-9,y-h+6,x-5,y-h-17,x+4,y-h-17,x+8,y-h+6]);
    }
    oval(0,-16,68,25,TIMBER); oval(0,-24,56,17,'#1d1511');
    for (const [x,y,r] of [[-24,-27,17],[25,-27,17],[0,-24,20]]) {
      const shell=ctx.createRadialGradient(x-r*.4,y-r*.8,2,x,y,r*1.5);
      shell.addColorStop(0,'#d8cdae'); shell.addColorStop(.55,'#a99b7b'); shell.addColorStop(1,'#574b3a');
      ctx.beginPath(); ctx.ellipse(x,y-5,r,r*1.4,0,0,Math.PI*2); ctx.fillStyle=shell; ctx.fill(); ctx.lineWidth=2; ctx.strokeStyle='#2b231b'; ctx.stroke();
      for (let i=0; i<9; i++) oval(x+(rand()-.5)*r*1.3,y-5+(rand()-.5)*r*1.8,1+rand()*2,1+rand()*2,'#6b5a42');
    }
    for (let i=0; i<62; i++) {
      const a=rand()*Math.PI*1.16-.25, x=66*Math.cos(a), y=-15+20*Math.sin(a)+rand()*8, t=rand()*.7-.35;
      line(['#2e2017','#6d5035','#8d6c48','#4b3524'][i%4],x-22*Math.cos(t),y-22*Math.sin(t),x+22*Math.cos(t),y+22*Math.sin(t),3+rand()*2);
    }
    skull(-66,8,15);
    for (const k of [-1,1]) face(BONE,[-66+k*12,-8,-66+k*28,-14,-66+k*30,-31,-66+k*21,-20,-66+k*11,-17]);
    line('#2b231b',42,12,82,2,9); line(BONE,42,12,82,2,6); for (const [x,y] of [[41,8],[43,15],[81,-2],[84,5]]) oval(x,y,5,5,BONE);
  },
  blood_altar({ctx, face, oval, line, lamp, wall, menhir}) {
    const ring=(w,h,color,width) => { ctx.beginPath(); ctx.ellipse(0,-10,w,h,0,0,Math.PI*2); ctx.lineWidth=width; ctx.strokeStyle=color; ctx.stroke(); };
    const wet='#a3262a';
    oval(0,-8,94,24,'#2b2527');
    for (const [x,y,h] of [[0,-28,96],[-38,-25,104],[40,-25,90],[-70,-16,92],[72,-16,108]]) menhir(x,y,13,h,x ? -Math.sign(x)*11 : 0,wet,'#565052');
    glow(ctx,0,-34,62,66,'#a81d20',.8);
    ring(80,19,wet,3.5); ring(56,13,wet,2.5);
    for (let i=0; i<5; i++) {
      const a=i*Math.PI*.4-1.57, b=a+Math.PI*.8;
      line(wet,56*Math.cos(a),-10+13*Math.sin(a),56*Math.cos(b),-10+13*Math.sin(b),2.5);
    }
    face('#453437',[-34,-6,-29,-19,29,-19,34,-6]); face('#5c4448',[-23,-19,-18,-38,18,-38,23,-19]);
    line('#8b7774',-29,-19,29,-19,3); oval(0,-39,20,6,'#2b1719'); oval(0,-40,15,4,'#c8322f');
    glow(ctx,0,-46,24,34,'#d02c2a',.8);
    for (let i=0; i<9; i++) {
      const a=i*.35+.18, x=70*Math.cos(a), y=-8+17*Math.sin(a);
      line(BONE,x,y,x,y-8-i%3*3,5); lamp(x,y-13-i%3*3);
    }
    menhir(-86,10,11,56,8,wet,'#494345'); menhir(86,10,11,50,-8,wet,'#494345');
    for (const x of [-34,34]) {
      for (const k of [-1,1]) line(IRON,x+k*9,16,x-k*3,-12,3);
      face(IRON,[x-12,-16,x+12,-16,x+6,-6,x-6,-6]); face('#d86a26',[x-9,-16,x-4,-28,x,-22,x+3,-34,x+9,-16],null); lamp(x,-20);
    }
  },
};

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
  function masonry(path, color, x, y, w, h) {
    const shade = ctx.createLinearGradient(x, 0, x+w, 0);
    shade.addColorStop(0, lighten(color, .12)); shade.addColorStop(.45, color); shade.addColorStop(1, darken(color, .45));
    ctx.save();
    ctx.fillStyle = shade; ctx.fill(path);
    ctx.clip(path);
    for (let j = 1; j*8 < h; j++) {
      line('#241d1870', x, y+j*8, x+w, y+j*8, 1.4);
      for (let k = (j%2)*7+4; k < w; k += 14) line('#241d1855', x+k, y+j*8-8, x+k, y+j*8, 1.3);
    }
    ctx.restore();
    ctx.lineWidth = 2; ctx.strokeStyle = '#231d18'; ctx.stroke(path);
  }
  function wall(x, y, w, h, color) {
    const path = new Path2D();
    path.rect(x, y-h, w, h);
    masonry(path, color, x, y-h, w, h);
  }
  function arch(x, y, w, h, fill) {
    ctx.beginPath();
    ctx.moveTo(x-w, y); ctx.lineTo(x-w, y-h+w); ctx.arc(x, y-h+w, w, Math.PI, 0); ctx.lineTo(x+w, y);
    ctx.fillStyle = fill; ctx.fill();
  }
  function wood(x, y, u, v, width) {
    line('#241a13', x, y, u, v, width+3); line('#7d5c3b', x, y, u, v, width);
    line('#b08a5a', x-width*.25, y-width*.2, u-width*.25, v-width*.2, width*.3);
  }
  function barrel(x, y, u, v, width, color) {
    line('#231a14', x, y, u, v, width+3); line(color, x, y, u, v, width);
    const k = width*.28/Math.hypot(u-x, v-y), dx = (v-y)*k, dy = (x-u)*k;
    line(lighten(color, .4), x+dx, y+dy, u+dx, v+dy, width*.2);
    line(darken(color, .4), x-dx, y-dy, u-dx, v-dy, width*.4);
  }
  function tent(x, y, w, h, body, trimming) {
    const eave = y-h*.3;
    face(trimming, [x-w*.86,y, x-w*.9,eave, x+w*.9,eave, x+w*.86,y]);
    face('#17110e', [x-w*.2,y, x,eave, x+w*.2,y], null);
    face(body, [x-w,eave, x-w*.3,y-h*.72, x,y-h, x+w*.3,y-h*.72, x+w,eave]);
    face(darken(body,.42), [x+w*.16,eave, x,y-h, x+w*.3,y-h*.72, x+w,eave], null);
    for (const k of [-.55,-.15,.5]) line('#2b221a70', x, y-h, x+k*w, eave, 1.6);
    face(trimming, [x-w*.16,y-h*.84, x,y-h, x+w*.16,y-h*.84], null);
    line(trimming, x-w-2, eave, x+w+2, eave, 4);
  }
  function wheel(x, y, r) {
    for (const [color, extra] of [['#231911', 3], ['#86643f', 0]]) {
      ctx.beginPath(); ctx.arc(x, y, r*.88, 0, Math.PI*2);
      ctx.lineWidth = r*.2+extra; ctx.strokeStyle = color; ctx.stroke();
      for (let i = 0; i < 4; i++) {
        const u = r*.86*Math.cos(i*Math.PI/4+.2), v = r*.86*Math.sin(i*Math.PI/4+.2);
        line(color, x-u, y-v, x+u, y+v, r*.09+extra*.7);
      }
    }
    oval(x, y, r*.2, r*.2, IRON);
  }
  function spear(x, y, u, v) {
    line('#271c14', x, y, u, v, 5); line('#7b5c3b', x, y, u, v, 2.6);
    face('#96979a', [u-4,v+2, u+(u-x)*.14,v-15, u+4,v+2]);
  }
  function banner(x, y, u, v, color) {
    wood(x, y, u, v, 4); wood(u-20, v+7, u+20, v+4, 3);
    face(color, [u-17,v+8, u+17,v+6, u+15,v+40, u+9,v+34, u+5,v+53, u,v+38, u-6,v+61, u-10,v+42, u-16,v+48]);
    face(darken(color,.4), [u+3,v+7, u+17,v+6, u+15,v+40, u+9,v+34, u+5,v+53], null);
  }
  function shield(x, y, r, color) {
    oval(x, y, r+1.5, r*.92+1.5, '#231d18'); oval(x, y, r, r*.92, '#7d7c78'); oval(x, y, r*.8, r*.72, color);
    line(darken(color,.4), x-r*.7, y, x+r*.7, y, 2); oval(x, y, r*.26, r*.26, '#8b8b89');
  }
  function skull(x, y, r) {
    face(BONE, [x-r*.5,y, x-r*.6,y-r*.5, x-r,y-r*.8, x-r*.8,y-r*1.6, x,y-r*1.95, x+r*.8,y-r*1.6, x+r,y-r*.8, x+r*.6,y-r*.5, x+r*.5,y]);
    for (const k of [-.42,.42]) oval(x+k*r, y-r*.86, r*.26, r*.3, '#1c1512');
    for (const k of [-.2,.2]) line('#3a2f24', x+k*r, y, x+k*r, y-r*.36, 1.4);
  }
  function menhir(x, y, w, h, lean, rune, color = STONE) {
    face(color, [x-w,y, x-w*.8+lean*.5,y-h*.6, x-w*.4+lean,y-h, x+w*.35+lean,y-h*.93, x+w*.8+lean*.5,y-h*.55, x+w,y+2]);
    face(darken(color,.42), [x+w*.3,y+2, x+w*.35+lean*.5,y-h*.55, x+w*.35+lean,y-h*.93, x+w*.8+lean*.5,y-h*.55, x+w,y+2], null);
    line(rune, x-w*.25+lean*.25, y-h*.3, x-w*.2+lean*.5, y-h*.6, 3);
  }
  function gem(x, y, h, lean, color) {
    const w = h*.19;
    glow(ctx, x+lean*.5, y-h*.5, h*.5, h*.6, color, .5);
    face(color, [x-w*.6,y, x-w+lean*.6,y-h*.62, x+lean,y-h, x+w+lean*.6,y-h*.6, x+w*.6,y]);
    face(lighten(color,.38), [x-w+lean*.6,y-h*.62, x+lean,y-h, x+lean*.55,y-h*.5], null);
    face(darken(color,.38), [x,y, x+lean*.55,y-h*.5, x+lean,y-h, x+w+lean*.6,y-h*.6, x+w*.6,y], null);
  }
  oval(0, 0, 97, 21, '#32281d');
  oval(0, -6, 95, 19, '#68553b');
  for (let i = 0; i < 42; i++) {
    const t = rand() * Math.PI * 2;
    rock(Math.sin(t)*91, Math.cos(t)*16-3, 4+rand()*9, rand() < .48 ? '#68604f' : '#595540');
  }
  if (DISCOVERY_ART[id]) {
    DISCOVERY_ART[id]({ctx, rand, face, oval, line, lamp, rock, masonry, wall, arch, wood, barrel, tent, wheel, spear, banner, shield, skull, menhir, gem});
  } else if (def.population || id === 'ancient_library' || id === 'fire_forge') {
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
  } else if (id.endsWith('_mine') || ['deep_quarry', 'earth_cavern', 'bone_barrow'].includes(id)) {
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
    const ruin = id === 'ancient_ruins', altar = id === 'tidal_shrine';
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
