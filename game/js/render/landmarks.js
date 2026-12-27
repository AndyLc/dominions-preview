// Local units use a 150-unit reference tile. All the solid architecture
// shares one indexed mesh; only the hearth smoke and light halos are particles.
import { MAGIC_PATHS, POI_TYPES } from '../data/constants.js';
import { structureCenter } from '../engine/grid.js';

const TAU = 2 * Math.PI;
const { sin, cos } = Math;
// Like the circular and beam sections, wind towards the far end of each loft.
const rectangle = [[-1,-1],[-1,1],[1,1],[1,-1]];
const limestone = '#c3b59e', ashlar = '#a79c89', basalt = '#6c6860', slate = '#43454b';
const gold = '#bc9555', brass = '#846039', oak = '#765841', timber = '#48362d';
const iron = '#39383b', voidColor = '#151416', lamp = '#f49743', bone = '#c1b393';
const soil = {plains:'#827456',forest:'#625641',swamp:'#565241',highlands:'#827971',
  tundra:'#958e84',coast:'#857655',wastes:'#68594f',desert:'#a0845e'};

function rgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [value >> 16, value >> 8 & 255, value & 255].map(c => c / 255);
}

function tint(a, b, amount) {
  const other = rgb(b);
  return rgb(a).map((v, i) => v + (other[i] - v) * amount);
}

function landmarkTier(tile) {
  const id = tile?.poi;
  if (!id) return 'minor';
  if (id === 'great_spire') return 'sovereign';
  if (['citadel', 'city'].includes(id) || POI_TYPES[id]?.isThrone) return 'major';
  if (['border_keep', 'town', 'gold_mine', 'iron_mine', 'deep_quarry', 'ancient_library', 'ancient_tower'].includes(id)) return 'medium';
  return 'minor';
}

export class Mason {
  constructor(mesh, tile, nation, ground, scale) {
    this.mesh = mesh;
    this.tile = tile;
    this.ground = ground;
    this.scale = scale;
    const tier = landmarkTier(tile);
    const grand = tier === 'sovereign' || tier === 'major';
    this.angle = grand ? .055 * sin(tile.id * 13 + 8) : .20 + .16 * sin(tile.id * 13 + 8);
    this.horizontal = scale * (tier === 'sovereign' ? 1.16 : tier === 'major' ? 1.14 : tier === 'medium' ? 1.08 : 1.04);
    this.height = this.radius = 0;
    this.flag = tint('#5b4a41', nation?.color || '#733833', .72);
    this.trim = nation?.secondaryColor || gold;
    this.owned = !!nation;
    this.roof = nation ? tint(slate, nation.color, .23) : slate;
    const def = POI_TYPES[tile.poi] || {};
    this.magic = MAGIC_PATHS[def.path]?.glow || def.color || lamp;
    this.gem = def.color || MAGIC_PATHS[def.path]?.color || gold;
  }

  position(x, y, z) {
    if (this.house) {
      const {cx, cz, turn} = this.house;
      const u = x - cx, v = z - cz;
      x = cx + u*cos(turn) + v*sin(turn);
      z = cz + v*cos(turn) - u*sin(turn);
    }
    const c = cos(this.angle) * this.horizontal, s = sin(this.angle) * this.horizontal;
    return [this.tile.x + x * c + z * s, this.ground + y * this.scale, this.tile.y + z * c - x * s];
  }

  light(x, y, z, size, color) {
    this.mesh.particles.push(...this.position(x, y, z), ...rgb(color), size * this.scale);
  }

  // Loft two equal rings or a ring and one apex. Surface: -1 masonry,
  // -2 shingle, -3 wood/iron, 0 diffuse, positive emissive.
  loft(bottom, top, color, surface = 0) {
    const { vertices, indices } = this.mesh;
    const start = vertices.length / 7, n = bottom.length;
    const albedo = typeof color === 'string' ? rgb(color) : color;
    if (!surface && [oak, timber, iron, brass].includes(color)) surface = -3;
    if (!surface && color === this.roof) surface = -2;
    for (const ring of [bottom, top]) for (const [x, y, z] of ring) {
      this.height = Math.max(this.height, y * this.scale);
      this.radius = Math.max(this.radius, Math.hypot(x, z) * this.horizontal);
      const ao = .82 + .18 * Math.min(1, Math.max(0, y / 12));
      vertices.push(...this.position(x, y, z), albedo[0] * ao, albedo[1] * ao, albedo[2] * ao, surface);
    }
    for (let i = 0; i < n; i++) {
      const a = start + i, b = start + (i + 1) % n;
      if (top.length === 1) indices.push(a, b, start + n);
      else indices.push(a, b, b + n, a, b + n, a + n);
      if (i > 0 && i < n - 1) {
        indices.push(start, b, a);
        if (top.length > 1) indices.push(start + n, a + n, b + n);
      }
    }
  }

  block(x, z, y, w, d, h, color, turn = 0, surface = 0, taper = 1) {
    const c = cos(turn), s = sin(turn);
    const corners = (level, scale) => rectangle.map(([a,b]) => [
      x + (a * w * c + b * d * s) * scale / 2, level, z + (b * d * c - a * w * s) * scale / 2,
    ]);
    this.loft(corners(y, 1), corners(y + h, taper), color, surface);
  }

  round(x, z, y, r, top, h, color, sides = 8, surface = 0, tilt = 0) {
    const ring = (cx, level, radius) => Array.from({length: sides}, (_, i) => {
      const a = (i + .5) * TAU / sides;
      return [cx + radius * sin(a), level, z + radius * cos(a)];
    });
    this.loft(ring(x, y, r), top ? ring(x + tilt, y + h, top) : [[x + tilt, y + h, z]], color, surface);
  }

  beam(a, b, width, color, surface = 0) {
    const [dx,dy,dz] = b.map((v,i) => v - a[i]);
    const length = Math.hypot(dx,dy,dz), flat = Math.hypot(dx,dz);
    const c = flat ? dx / flat : 1, s = flat ? dz / flat : 0;
    const end = ([x,y,z]) => [[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v]) => [
      x + (u*s - v*c*dy/length)*width/2, y + v*flat/length*width/2, z - (u*c + v*s*dy/length)*width/2,
    ]);
    this.loft(end(a), end(b), color, surface);
  }

  banner(x, z, y) {
    this.hasStandard = true;
    const mast = this.owned ? 27 : 17;
    const w = this.owned ? 14 : 8, h = this.owned ? 10 : 6.5;
    const base = y + mast - h - 1;
    this.round(x, z, y, .8, .53, mast, brass, 5);
    this.round(x, z, y + mast - .5, 1.45, 0, 3.4, gold, 5);
    this.block(x + w/2, z, base, w, .45, h, this.flag);
    this.block(x + w*.34, z, base, 1.15, .61, h, this.trim);
    this.block(x + w/2, z, base, w, .66, .7, gold);
    if (this.owned) {
      this.block(x + w/2, z, base+h-.7, w, .68, .7, gold);
      this.block(x + w*.38, z, base+h*.49, w*.55, .65, 1.15, this.trim);
    }
  }

  crystal(x, z, y, r, h, color = this.magic, tilt = 0) {
    this.round(x, z, y, r * .56, r, h * .63, color, 5, .26, tilt * .63);
    this.round(x + tilt * .63, z, y + h * .63, r, 0, h * .37, color, 5, .57, tilt * .37);
    this.light(x + tilt, y + h * .78, z, r * 5, color);
  }

  tower(x, z, base, r, h, pointed = false) {
    const top = base + h;
    this.round(x, z, base, r * 1.22, r, h * .32, ashlar, 8, -1);
    this.round(x, z, base + h * .31, r, r * .95, h * .69, limestone, 8, -1);
    this.round(x, z, top - 3.4, r * .97, r * 1.12, 2.1, basalt);
    this.round(x, z, top - 1.3, r * 1.12, r * 1.12, 1.3, ashlar);
    this.round(x, z, top - 12, r, r, 1, ashlar);
    for (let i = 0; i < 8; i++) {
      const a = i * TAU / 8, dx = sin(a) * r, dz = cos(a) * r;
      this.block(x + dx * .9, z + dz * .9, top - 10, 1.2, .53, 5.1, voidColor, a);
      if (i % 3 !== 1) this.block(x + dx * .91, z + dz * .91, top - 9.7, .78, .59, 4.1, lamp, a, .89);
      this.block(x + dx, z + dz, top, r * .38, 1.5, 1.9, ashlar, a);
      if (r >= 8) {
        const b = a + TAU/16;
        this.block(x + r*sin(b), z + r*cos(b), base, 1.75, 3, h - 3, ashlar, b, -1, .48);
        this.round(x + r*sin(b), z + r*cos(b), top - .5, 1.2, 0, 6, this.roof, 5);
        this.block(x + dx*.94, z + dz*.94, top - 25, 1.4, .7, 8.2, voidColor, a);
      }
    }
    if (pointed) {
      this.round(x, z, top, r, r * .71, 4, this.roof);
      this.round(x, z, top + 4, r * .8, r * .36, r * 1.24, this.roof);
      this.round(x, z, top + 4 + r * 1.24, r * .41, .23, r * 1.52, this.roof);
      this.round(x, z, top + 3.9 + r * 2.76, .73, 0, 4, brass, 6);
    }
  }

  castle() {
    const capital = this.tile.poi === 'great_spire', keep = this.tile.poi === 'border_keep';
    const side = keep ? 16 : 20, wall = keep ? 11 : 15;
    this.block(0, 0, -12, side * 2 + 15, side * 2 + 15, 15, basalt, 0, -1, .87);
    this.block(0, 0, 3, side * 2 + 8, side * 2 + 8, 1.2, ashlar);
    for (const k of [-1, 1]) {
      for (const horizontal of [true, false]) {
        const x = horizontal ? 0 : k * side, z = horizontal ? k * side : 0;
        const angle = horizontal ? 0 : TAU / 4;
        this.block(x, z, 4, side * 2, 4.5, wall - 4, ashlar, angle, -1);
        this.block(x, z, wall - 1, side * 2, 5.4, 1.9, limestone, angle);
        for (let j = -3; j <= 3; j++) {
          this.block(x + (horizontal ? j * 4 : 0), z + (horizontal ? 0 : j * 4), wall, 2, 3.8, 2.7, ashlar, angle);
          if (j % 2) this.block(x*1.12 + (horizontal ? j*4 : 0), z*1.12 + (horizontal ? 0 : j*4),
            2, 2, 3.1, wall - 3, basalt, angle, -1, .53);
        }
      }
      for (const l of [-1, 1]) this.tower(k * side, l * side, 3, 5.1, (capital ? 26 : 21) - l*2, capital || l < 0);
    }
    this.block(0, side + 1, 3, 15, 10, wall + 4, limestone, 0, -1);
    this.block(0, side + 1, wall + 7, 17, 12, 7, this.roof, 0, 0, .28);
    this.block(0, side + 6.1, 3, 8, 1, 10, voidColor);
    this.block(0, side + 6.1, 13, 8, 1, 3, voidColor, 0, 0, .27);
    for (const k of [-1, 1]) {
      this.block(k * 5.5, side + 6, 10, 1.3, 1, 3, lamp, 0, 1);
      this.light(k * 5.5, 12, side + 7, 10, lamp);
    }
    for (let i = 0; i < 4; i++) this.block(0, side + 7 + i * 2, -8, 12, 2.1, 11 - i, ashlar);
    const h = capital ? 48 : keep ? 25 : 32;
    this.tower(0, -3, 4, 9.5, h, capital);
    if (capital) {
      for (const k of [-1, 1]) {
        this.tower(k * 10, -5, 4, 4.3, 38 + 3*k, true);
        this.tower(k * 8, 6, 4, 3.5, 32, true);
        this.block(k*6, side+6.5, 12, 2.2, .4, 8, this.flag);
        this.block(k*6, side+6.5, 13, 2.4, .52, .66, this.trim);
      }
      this.crystal(0, -3, h + 36, 1.48, 7.2, this.trim);
      this.light(0, h + 39, -3, 18, this.trim);
    }
    this.banner(capital ? side : 0, capital ? side : -3, capital ? 44 : h + 4);
    if (keep && this.tile.structureW > 1) {
      for (const k of [-1,1]) {
        this.block(k*47,0,-10,54,35,13,basalt,0,-1,.88);
        this.tower(k*68,0,2,8,25,true);
        for (const l of [-1,1]) {
          this.block(k*42,l*14,1,48,4,10,ashlar,0,-1);
          for (let i=0;i<10;i++) this.block(k*(20+i*4.6),l*14,11,2.4,4,2,limestone);
        }
        this.cottage(k*42,0,12,26,10,this.roof,TAU/4);
      }
    }
  }

  cottage(x, z, w, d, h, color, turn, chimney = false) {
    this.house = {cx:x, cz:z, turn};
    this.block(x, z, 1, w, d, h, '#b4a089');
    this.block(x, z, 1, w + 1, d + 1, 2.3, basalt);
    const span = w * .59, deep = d * .55, eaves = h + 1, crest = eaves + w * .78;
    const gable = (a, level) => rectangle.map(([u,v]) => [x + u*a, level, z + v*deep]);
    this.loft(gable(span, eaves), gable(.25, crest), color, -2);
    this.beam([x,crest,z-deep],[x,crest,z+deep],.86,timber);
    this.block(x,z+deep,eaves,.9,.65,crest-eaves,timber);
    for (const k of [-1, 1]) {
      this.block(x + k * (w / 2 - .45), z, 1, 1.4, d + .8, h, timber);
      this.block(x + k * w * .31, z + d * .5, 4.5, w * .095, .8, 2.7, lamp, 0, .94);
      this.block(x + k * w * .5, z, 4.5, .8, 1.6, 2.7, lamp, 0, .92);
      this.beam([x + k*span,eaves,z+deep],[x,crest,z+deep],.94,timber);
      this.beam([x + k*w*.5,3,z - d*.47],[x + k*w*.5,eaves,z],.92,timber);
      this.beam([x + k*w*.5,3,z + d*.47],[x + k*w*.5,eaves,z],.92,timber);
    }
    this.block(x, z + d * .5, 2, w * .22, 1.1, h * .64, timber);
    this.block(x, z, eaves - 1.5, w + 1, d + .9, 1.6, timber);
    if (chimney) {
      this.block(x + 3, z - 3, h, 3, 3, crest - h + 3, basalt);
      this.light(x + 3, crest + 3, z - 3, -16, '#b2a99b');
      this.light(x, 7, z + d * .54, 14, lamp);
    }
    this.house = null;
  }

  village() {
    const type = this.tile.poi, large = type === 'town' || type === 'city';
    const city = type === 'city', fence = city ? 8 : 4;
    this.round(0, 0, -10, 34, 30, 12, soil[this.tile.terrain], 12);
    for (let i = 1; i < 14; i++) {
      if (!large && (i === 5 || i === 12)) continue;
      const a = i * TAU / 14, x = sin(a)*30, z = cos(a)*30;
      this.block(x, z, 1, 14, 1.3, fence + .5*sin(i), city ? ashlar : oak, a, city ? -1 : -3);
      this.block(x, z, 1, 1.35, 1.4, fence + 1.4, city ? limestone : timber, a);
    }
    this.cottage(-11,-7,13,23,large ? 16 : 12,this.roof,.29,true);
    this.cottage(13,10,11,17,10,'#794d3e',-.78,large);
    this.cottage(-10,14,9,15,8,'#73604d',1.12);
    if (type !== 'hamlet') this.cottage(14,-12,10,14,12,this.roof,-.45);
    if (large) {
      this.block(3,-11,2,10,11,30,limestone,0,-1);
      this.block(3,-5.3,23,4,1,7,iron);
      this.block(3,-5,24,2.3,1,4,gold);
      this.block(3,-11,32,14,14,17,this.roof,0,0,.04);
      this.round(3,-11,49,1,0,5,gold);
    }
    if (city) for (const k of [-1,1]) this.tower(10*k,27,1,4.5,15,true);
    if (type === 'town' && this.tile.structureW > 1) for (const k of [-1,1]) {
      this.round(k*50,0,-10,32,28,12,soil[this.tile.terrain],12);
      this.cottage(k*42,-9,13,22,11,this.roof,k*.54,true);
      this.cottage(k*60,6,12,20,9,'#754d3d',k*.33);
      this.cottage(k*40,14,9,13,7,'#665646',1.24);
      for (let i=0;i<7;i++) {
        const a = k*(i+1)*TAU/16;
        this.block(k*50+27*sin(a),27*cos(a),1,11.5,1.3,5,oak,a);
      }
    }
    if (this.tile.ownerId) this.banner(-21, 5, 2);
  }

  rocks(lair) {
    const quarry = this.tile.poi === 'deep_quarry';
    const ore = this.tile.poi === 'gold_mine' ? gold : quarry ? limestone : '#8798a8';
    this.round(0,0,-12,34,32,14,basalt,10);
    for (let i = 0; i < 9; i++) {
      const a = (i - 4)*.51, h = (lair ? 28 : 19) + 8 * cos(i * 3.4);
      this.round(19*sin(a),-18*cos(a),1,12,quarry ? 9 : 1.4,quarry ? 4 + 3*(i % 4) : h,
        i % 2 ? '#807674' : '#645d59', 5, 0, 3 * sin(i));
    }
    this.round(-4,-3,1,19,9,24,basalt,7,0,-4);
    for (let i = 0; i < 14; i++) {
      const a = (i-7)*.33;
      this.round(-4+19*sin(a),-17*cos(a),0,6,1.2,9+6*cos(i*4),i%2 ? basalt : '#514f4c',5,0,4*cos(i));
    }
    this.block(-4,11,1,17,7,17,voidColor,0,0,.66);
    if (lair) {
      for (const k of [-1,1]) for (let i = 0; i < 4; i++) {
        this.round(-4 + k*(9 + 3*i),16 - i*2,1,2.9,0,16 - 2*i,bone,5,0,-k*3);
        this.round(-4 + k*(1 + 2*i),13,17 - i,.15,1.6,5 + i,bone,5);
      }
      for (const k of [-1,1]) this.block(-4 + k*2.4,14.6,9,1.5,.6,1,'#ff5932',0,1.8);
      this.light(-4,9,15,14,'#ee4514');
      return;
    }
    for (const k of [-1,1]) {
      this.block(-4 + k*8,15,1,2.5,3,17,oak);
      this.beam([-4+k*8,10,16],[-4+k*3,18,16],1.6,oak);
      this.block(-4 + k*8,15,14,2.9,3.4,1.4,iron);
      this.block(-4 + k*3,22,2,1,16,.9,iron);
      this.block(17 + k*4,4,1,2.3,3,28,timber);
      this.beam([17+k*4,4,4],[17-k*4,26,4],1.3,oak);
    }
    for (let i = 0; i < 5; i++) this.block(-4,16+i*3,2,10,1,.5,oak);
    this.block(-4,15,17,23,5,2.6,oak);
    this.block(16,4,28,16,8,3,oak);
    this.beam([22,30,4],[3,37,4],2.4,timber);
    this.block(4,4,24,.65,.65,13,iron);
    this.round(4,4,22,2.2,3.2,4,oak);
    for (let i = 0; i < 10; i++) this.round(14 + 6*sin(i*2),17 + 4*cos(i*2),1,4,1,4+i%5,ore,5);
    this.light(-10,14,17,14,lamp);
    this.block(-10,17,13,2,2,3,lamp,0,1.3);
    if (this.tile.structureW > 1) {
      for (const k of [-1,1]) for (let i=0;i<5;i++) {
        const x = k*(31+i*9), z = -7+5*sin(i*7);
        const h = 20 + 11*cos(i*1.2);
        this.round(x,z,-12,18,14,15,basalt,7);
        this.round(x,z,2,14,quarry?10:4,h,'#595551',6,0,k*4);
        for (let j=0;j<4;j++) this.round(x+3*sin(j),z+15+j*2,0,5,1,4+i%3,j%2 ? basalt : ore,5);
      }
      for (const z of [8,15]) {
        this.beam([16,25,z],[59,6,z],2.4,oak);
        this.beam([36,0,z],[36,16,z],2.2,timber);
        this.beam([53,0,z],[53,9,z],2.2,timber);
      }
      this.beam([16,23,11.5],[59,4,11.5],5,timber);
      this.cottage(-48,14,10,23,8,this.roof,1.35);
    }
    if (this.tile.ownerId) this.banner(21,4,30);
  }

  observatory() {
    if (this.tile.poi === 'watchtower') {
      this.tower(0,0,1,12,37,true);
      this.banner(11,4,38);
      return;
    }
    const library = this.tile.poi === 'ancient_library', r = library ? 20 : 12, h = library ? 23 : 43;
    this.round(0,0,1,r+3,r,h,limestone,10,-1);
    for (let i = 0; i < 10; i++) {
      const a = i * TAU / 10, x = sin(a), z = cos(a);
      this.block(x*(r+3),z*(r+3),1,4,7,h-3,ashlar,a,-1,.47);
      this.block(x*(r+.7),z*(r+.7),h-12,2,1.2,9,this.magic,a,.8);
    }
    this.round(0,0,h,r+3,r+3,3,brass,10);
    this.round(0,0,h+3,r+3,r+2,1.5,gold,10);
    for (let i = 0; i < 5; i++) {
      this.round(0,0,h+4+i*r/5,r*Math.sqrt(1-(i/5)**2),r*Math.sqrt(1-((i+1)/5)**2),
        r/5,library ? '#437379' : this.roof,10);
    }
    this.round(0,0,h+r+3,4,2,5,gold);
    this.crystal(0,0,h+r+7,4.2,10);
  }

  shrine() {
    const type = this.tile.poi;
    if (type === 'temple_shrine') {
      this.block(0,0,-5,30,44,9,basalt,0,-1,.92);
      this.block(0,-1,4,24,38,18,ashlar,0,-1);
      this.loft(rectangle.map(([x,z]) => [14*x,22,21*z-1]),
        rectangle.map(([x,z]) => [.4*x,38,21*z-1]),this.roof,-2);
      for (const k of [-1,1]) for (let i=-1;i<=1;i++) {
        this.block(k*12,12*i,3,5,3,19,limestone,0,-1,.48);
        this.block(k*12,12*i-5,10,1,2,8,lamp,0,.72);
      }
      this.tower(0,14,4,7,32,true);
      this.block(0,21,3,7,1,10,timber);
      this.block(0,21,13,7,1,4,timber,0,0,.18);
      for (let i=0;i<4;i++) this.block(0,22+2*i,-2,12,2.3,6-i,limestone);
      this.round(0,14,59,2,0,6,gold,6);
      this.light(0,26,21,12,lamp);
    } else if (type === 'bone_barrow' || type === 'sacred_grove') {
      this.round(0,0,1,26,12,15,'#616842',10);
      if (type === 'sacred_grove') {
        for (let i = 0; i < 6; i++) {
          const x = 13*sin(i), z = 12*cos(i), h = 28 + 11*sin(4*i);
          this.beam([0,12,0],[x,h,z],5,timber);
          this.round(x,z,h-5,6,13,10,'#3c5833',7);
          this.round(x,z,h+5,13,4,11,i % 2 ? '#8eaa52' : '#5f8d45',7);
        }
      }
      this.block(0,20,1,12,5,10,iron);
      for (const k of [-1,1]) this.block(k*8,21,1,5,7,14,ashlar,0,-1,.7);
      this.block(0,21,14,24,9,4,limestone);
      this.crystal(0,22,2,3,9);
    } else if (type === 'earth_cavern' || type === 'star_obelisk') {
      const star = type === 'star_obelisk';
      this.round(0,0,1,22,16,9,basalt,6);
      for (const k of [-1,1]) this.crystal(k*12,5,4,6,star ? 16 : 26,this.magic,k*7);
      this.crystal(0,-3,7,10,star ? 46 : 31,this.gem);
    } else if (type === 'fire_forge') {
      this.round(0,0,1,22,16,11,iron,8,-1);
      this.round(0,0,12,14,20,8,basalt,8,-1);
      this.round(0,0,20,21,21,2,brass);
      this.round(0,0,22,16,16,1,this.gem,8,1.15);
      for (const k of [-1,1]) {
        this.block(k*12,-15,1,10,10,38+5*k,basalt,0,-1,.55);
        this.block(k*12,-15,38+5*k,7,7,2,iron);
        this.light(k*12,40+5*k,-15,-18,'#423c36');
      }
      for (let i = 0; i < 8; i++) {
        const a = i*TAU/8;
        this.block(18*sin(a),18*cos(a),3,2,1.9,6,this.gem,a,.85);
        this.round(8*sin(i*2),7*cos(i*2),23,2.8,0,9+5*sin(i),this.magic,5,1,3);
      }
      this.light(0,27,0,33,this.magic);
    } else if (type === 'blood_altar') {
      for (let i = 0; i < 5; i++) {
        const w = 42 - i*7;
        this.block(0,0,1+5*i,w,w,5,i % 2 ? '#6a292d' : iron,0,-1,.94);
      }
      this.block(0,0,26,19,12,2,gold);
      this.crystal(0,0,28,4.3,12);
      for (const k of [-1,1]) this.round(k*22,0,2,5,0,31,iron,5,0,-k*6);
    } else if (type === 'storm_cairn') {
      for (let i = 0; i < 8; i++) {
        const a = i * TAU / 8;
        this.block(21*sin(a),21*cos(a),1,7,6,16+5*(i%3),basalt,a,-1,.63);
        this.block(21*sin(a),21*cos(a),17+5*(i%3),4.6,4.1,.8,this.gem,a,.72);
        this.round(21*sin(a),21*cos(a),17.8+5*(i%3),2.7,.45,4 + i%3,basalt,5,0,sin(i));
      }
      this.crystal(0,0,2,7,33);
    } else {
      const ruins = type === 'ancient_ruins';
      for (const k of [-1,1]) {
        this.round(k*13,-7,1,5.4,4.3,23,ashlar,8,-1);
        this.round(k*13,-7,24,6,6,3,limestone);
        this.round(k*15,13,1,5,4.6,ruins ? 9 + 5*k : 14,ashlar,8,-1);
        for (let i = 0; i < (ruins && k > 0 ? 2 : 6); i++) {
          const pt = j => [k*(13 - 13*(j/6)**1.65),27+18*j/6,-7];
          this.beam(pt(i),pt(i+1),4.5+.53*sin(i),i%2 ? ashlar : limestone,-1);
        }
      }
      if (ruins) {
        for (let i = 0; i < 9; i++) this.block(18*sin(i*3),13*cos(i),1,9,6,3+i%4,ashlar,i);
      } else {
        this.round(0,3,1,8,16,10,basalt);
        this.round(0,3,11,14,14,1.5,this.gem,12,1);
        this.crystal(0,3,12,6,18);
      }
    }
  }

  bridge() {
    this.angle = this.tile.bridgeAxis === 'x' ? TAU/4 : 0;
    // The arch rises above the channel; broad sunken abutments meet the
    // graded road at each end even where the bank has eroded.
    for (const k of [-1,1]) {
      this.block(0,k*38,-15,34,25,28,basalt,0,-1,.86);
      for (const side of [-1,1]) {
        this.round(side*14,k*29,-12,5,3.7,31,ashlar,7,-1);
        this.round(side*14,k*29,19,4.4,4.4,1.5,limestone,7);
      }
    }
    for (let i=-12;i<=12;i++) {
      const z = i*4, deck = 18 - Math.abs(z)*.12;
      const bottom = 13 * Math.sqrt(Math.max(0,1-(z/29)**2)) - .5;
      this.block(0,z,bottom,26,4.1,deck-bottom,ashlar,0,-1);
      this.block(0,z,deck,27,4.05,1.2,basalt);
      for (const k of [-1,1]) {
        this.block(k*12,z,deck,3,4.1,4.7,ashlar,0,-1);
        this.block(k*12,z,deck+4.6,3.6,4.1,.9,limestone);
        if (Math.abs(i) <= 7) this.block(k*13,z,bottom,1.7,3.7,3.3,limestone);
      }
    }
  }

  throne() {
    for (let i = 0; i < 4; i++) {
      const r = 34 - 4*i;
      this.round(0,0,1+i*4,r,r-1,3.2,iron,8,-1);
      this.round(0,0,4.2+i*4,r-1,r-1,1,gold,8);
    }
    for (let i = 0; i < 8; i++) {
      const a = i * TAU / 8, x = 25*sin(a), z = 25*cos(a);
      this.round(x,z,7,3,2.4,12,basalt,5);
      this.round(x,z,19,2.5,5,4,brass);
      this.crystal(x,z,23,3,8);
    }
    this.block(0,0,16,18,18,41,iron,0,-1,.53);
    for (const k of [-1,1]) {
      this.beam([k*8,17,9],[k*4,57,5],1.25,gold);
      this.beam([0,23,8.8],[k*4,36,7.3],.94,gold);
      this.beam([k*4,36,7.3],[0,49,6],.94,gold);
      this.beam([k*1.2,31,7.7],[0,42,6.7],1.1,this.gem,.58);
      this.round(k*15,-7,15,5,1,32,basalt,5,0,k*5);
    }
    this.block(0,0,57,11,11,2,gold);
    this.crystal(0,0,59,4.4,19,this.gem);
    for (let i = 0; i < 24; i++) {
      const pt = j => [25*sin(j*TAU/24),43+25*cos(j*TAU/24),-5];
      this.beam(pt(i),pt(i+1),i % 3 ? 1.35 : 2.9, i % 3 ? this.gem : gold,.46);
    }
  }

  build() {
    const type = this.tile.poi;
    const def = POI_TYPES[type];
    const dirt = soil[this.tile.terrain] || basalt;
    this.round(0,0,-14,34,27,15.6,dirt,12);
    for (let i = 0; i < 23; i++) {
      const a = i*2.4 + this.tile.id, r = 30 + 4*sin(i*2.7);
      this.round(r*sin(a),r*cos(a),-2,2.7 + 1.7*sin(i),.7,3.5 + 1.4*cos(i),
        i%3 === 0 ? basalt : dirt,5,0,1.1*sin(a));
    }
    if (def.isThrone) this.throne();
    else if (['great_spire','citadel','border_keep'].includes(type)) this.castle();
    else if (['hamlet','village','town','city'].includes(type)) this.village();
    else if (['watchtower','ancient_tower','ancient_library'].includes(type)) this.observatory();
    else if (['iron_mine','gold_mine','deep_quarry','monster_lair'].includes(type)) this.rocks(type === 'monster_lair');
    else this.shrine();
    if (this.owned && !this.hasStandard) this.banner(-24, 9, 1);
  }
}

export function buildLandmarks(map, nations, elevation) {
  const mesh = {vertices: [], indices: [], particles: [], sites: new Map(), bridges: new Map()};
  for (const tile of map.provinces) {
    if ((!tile.poi && !tile.isBridge) || !tile.passable || tile.isStructureAnchor === false) continue;
    const owner = nations?.[tile.throneClaimedBy || tile.ownerId];
    const {x,y} = structureCenter(tile,map.tileSize);
    const tier = landmarkTier(tile);
    const tierMult = tier === 'sovereign' ? 2.15 : tier === 'major' ? 1.92 : tier === 'medium' ? 1.50 : 1.25;
    const scale = tile.isBridge ? map.tileSize / 96 : (map.tileSize / 150) * tierMult;
    const mason = new Mason(mesh, Object.assign(Object.create(tile), {x,y}), owner, tile.isBridge ? 0 : elevation(x,y), scale);
    const start = mesh.indices.length;
    if (tile.isBridge) mason.bridge();
    else mason.build();
    const list = tile.isBridge ? mesh.bridges : mesh.sites;
    list.set(tile.id, {tile, x, y, start, count: mesh.indices.length - start, height: mason.height, radius: mason.radius});
  }
  return mesh;
}
