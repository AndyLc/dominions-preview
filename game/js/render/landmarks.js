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
const canvas = '#a3906f', oxblood = '#6d332e', ochre = '#9a7a45', steel = '#73757a', ember = '#e4561f';
const DISCOVERIES = {
  ancient_forge: 'greatForge', old_battlefield: 'battlefield', trade_post: 'caravanserai',
  mercenary_camp: 'freeCompany', aqueduct: 'aqueduct', observatory: 'starDome', deep_gate: 'deepGate',
  siege_workshop: 'siegeYard', monastery: 'monastery', leyline: 'leyline', ancient_portal: 'skyGate',
  monster_lair: 'beastNest', blood_altar: 'summoningCircle',
};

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
  if (['border_keep', 'town', 'gold_mine', 'iron_mine', 'deep_quarry', 'ancient_library', 'ancient_tower'].includes(id) ||
    DISCOVERIES[id]) return 'medium';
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

  /** A realm's first seat: a stake wall, timber watchtowers, a few roofs and one small stone keep. */
  foundingHold() {
    const side = 19;
    this.block(0, 0, -12, side * 2 + 13, side * 2 + 13, 14, basalt, 0, -1, .87);
    for (const k of [-1, 1]) {
      for (const horizontal of [true, false]) {
        this.block(horizontal ? 0 : k * side, horizontal ? k * side : 0, 9.4, side * 2, 1.3, 1.1, iron, horizontal ? 0 : TAU / 4);
        for (let j = -5; j <= 5; j++) {
          if (horizontal && k > 0 && Math.abs(j) < 2) continue;
          const x = horizontal ? j * 3.2 : k * side, z = horizontal ? k * side : j * 3.2, h = 9.5 + (j * j + 3 * k) % 3 * .7;
          this.round(x, z, 1, 1.75, 1.6, h, j % 2 ? timber : oak, 6);
          this.round(x, z, 1 + h, 1.6, 0, 2.6, oak, 6);
        }
      }
      for (const l of [-1, 1]) {
        const x = k * side, z = l * side;
        for (const a of [-1, 1]) for (const b of [-1, 1]) this.block(x + a * 3, z + b * 3, 1, 1.5, 1.5, 17, timber);
        this.block(x, z, 14, 8.4, 8.4, 1.2, oak);
        this.block(x, z, 15.2, 8.4, 8.4, 2.6, timber);
        this.block(x, z, 20.5, 10, 10, 6.5, this.roof, 0, 0, .12);
        this.light(x, 19, z, 8, lamp);
      }
      this.block(k * 5.2, side + .5, 1, 2.6, 3.4, 15, timber);
    }
    this.block(0, side + .5, 13.5, 14, 4, 2.4, oak);
    this.block(0, side, 1, 8, 1, 11, voidColor);
    for (let i = 0; i < 4; i++) this.block(0, side + 6 + i * 2, -8, 10, 2.1, 9 - i, ashlar);
    this.cottage(-9.5, 5, 9, 11, 6, this.roof, 0, true);
    this.cottage(10, 6, 8, 9, 5.5, this.roof, TAU / 4);
    this.tower(0, -6, 1, 7.2, 27);
    this.round(0, -6, 28, 6.4, 0, 11, this.roof);
    this.banner(-side, side, 27);
  }

  castle() {
    if (this.tile.poi === 'great_spire' && this.tile.capLevel === 1) return this.foundingHold();
    // A capital only gets its inner towers and crowning jewel at its last level.
    const capital = this.tile.poi === 'great_spire', grand = capital && (this.tile.capLevel ?? 3) > 2, keep = this.tile.poi === 'border_keep';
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
      for (const l of [-1, 1]) this.tower(k * side, l * side, 3, 5.1, (grand ? 26 : 21) - l*2, grand || l < 0);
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
    const h = grand ? 48 : capital ? 36 : keep ? 25 : 32;
    this.tower(0, -3, 4, 9.5, h, capital);
    if (grand) {
      for (const k of [-1, 1]) {
        this.tower(k * 10, -5, 4, 4.3, 38 + 3*k, true);
        this.tower(k * 8, 6, 4, 3.5, 32, true);
        this.block(k*6, side+6.5, 12, 2.2, .4, 8, this.flag);
        this.block(k*6, side+6.5, 13, 2.4, .52, .66, this.trim);
      }
      this.crystal(0, -3, h + 36, 1.48, 7.2, this.trim);
      this.light(0, h + 39, -3, 18, this.trim);
    }
    this.banner(capital ? side : 0, capital ? side : -3, grand ? 44 : capital ? 22 : h + 4);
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

  rocks() {
    const quarry = this.tile.poi === 'deep_quarry';
    const ore = this.tile.poi === 'gold_mine' ? gold : quarry ? limestone : '#8798a8';
    this.round(0,0,-12,34,32,14,basalt,10);
    for (let i = 0; i < 9; i++) {
      const a = (i - 4)*.51, h = 19 + 8 * cos(i * 3.4);
      this.round(19*sin(a),-18*cos(a),1,12,quarry ? 9 : 1.4,quarry ? 4 + 3*(i % 4) : h,
        i % 2 ? '#807674' : '#645d59', 5, 0, 3 * sin(i));
    }
    this.round(-4,-3,1,19,9,24,basalt,7,0,-4);
    for (let i = 0; i < 14; i++) {
      const a = (i-7)*.33;
      this.round(-4+19*sin(a),-17*cos(a),0,6,1.2,9+6*cos(i*4),i%2 ? basalt : '#514f4c',5,0,4*cos(i));
    }
    this.block(-4,11,1,17,7,17,voidColor,0,0,.66);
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

  // Round section between any two points: logs, wheels, lenses and shields.
  barrel(a, b, r, top, color, sides = 8, surface = 0) {
    const span = b.map((v,i) => v - a[i]), length = Math.hypot(...span);
    const [dx,dy,dz] = span.map(v => v / length), flat = Math.hypot(dx,dz);
    const ux = flat > .01 ? dz/flat : 1, uz = flat > .01 ? -dx/flat : 0;
    const ring = ([x,y,z], k) => Array.from({length: sides}, (_, i) => {
      const u = k*cos(i*TAU/sides), v = k*sin(i*TAU/sides);
      return [x + u*ux + v*dy*uz, y + v*(dz*ux - dx*uz), z + u*uz - v*dy*ux];
    });
    this.loft(ring(a, r), top ? ring(b, top) : [b], color, surface);
  }

  hoop(n, at, width, color, surface = 0) {
    for (let i = 0; i < n; i++) this.beam(at(i*TAU/n), at((i+1)*TAU/n), width, color, surface);
  }

  gable(x, z, y, w, d, h, color, surface = 0) {
    const edge = (level, k) => rectangle.map(([a,b]) => [x + a*w*k/2, level, z + b*d/2]);
    this.loft(edge(y, 1), edge(y + h, .03), color, surface);
  }

  awning(x, z, y, w, d, drop, color) {
    const sheet = rise => rectangle.map(([a,b]) => [x + a*w/2, y + rise - drop*(b+1)/2, z + b*d/2]);
    this.loft(sheet(0), sheet(.7), color);
    for (const k of [-1,1]) for (const b of [-1,1]) {
      this.beam([x+k*(w/2-.6),0,z+b*(d/2-.6)],[x+k*(w/2-.6),y-drop*(b+1)/2,z+b*(d/2-.6)],1,timber);
    }
  }

  turned(x, z, turn, draw) {
    this.house = {cx:x, cz:z, turn};
    draw(x, z);
    this.house = null;
  }

  wheel(x, y, z, r, turn = 0) {
    const at = (a, k = r) => [x + k*cos(a)*cos(turn), y + k*sin(a), z - k*cos(a)*sin(turn)];
    this.hoop(10, a => at(a), 1.7, oak);
    for (let i = 0; i < 4; i++) this.beam(at(i*TAU/8 + .2), at(i*TAU/8 + .2 + TAU/2), 1, timber);
    this.barrel([x-1.3*sin(turn),y,z-1.3*cos(turn)],[x+1.3*sin(turn),y,z+1.3*cos(turn)],1.9,1.9,iron);
  }

  skull(x, z, y, r) {
    this.round(x,z,y+r*.4,r*.8,r,r*.7,bone,7);
    this.round(x,z,y+r*1.1,r,r*.5,r*.6,bone,7);
    this.block(x,z+r*.5,y,r,r*.9,r*.7,bone);
    for (const k of [-1,1]) this.block(x+k*r*.42,z+r*.86,y+r*.72,r*.46,r*.3,r*.46,voidColor);
  }

  brazier(x, z, y, h) {
    this.round(x,z,y,1.1,.8,h,iron,5);
    this.round(x,z,y+h,1.3,2.8,2.2,iron,6);
    this.round(x,z,y+h+2,2.1,0,3.6,lamp,5,1.1);
    this.light(x,y+h+4,z,14,lamp);
  }

  greatForge() {
    const anvil = '#46474d';
    this.block(0,-6,-5,56,44,9,basalt,0,-1,.95);
    this.block(-6,-9,4,30,22,23,ashlar,0,-1,.86);
    this.block(-6,-9,27,28,21,3,basalt);
    this.block(-6,1.5,4,20,3.6,8,limestone,0,-1);
    this.barrel([-6,12,-2],[-6,12,3.3],10,10,limestone,12,-1);
    this.block(-6,1.8,4,14.6,3.8,8,'#a3380f',0,.95);
    this.barrel([-6,12,-1],[-6,12,3.8],7.3,7.3,ember,12,.95);
    for (const k of [-1,0,1]) this.block(-6+k*4,4.3,4,1.1,.8,k ? 13 : 15,iron);
    this.block(-6,4.4,10,14,.9,1.1,iron);
    this.light(-6,11,7,34,ember);
    for (const [x,h] of [[-23,48],[14,32]]) {
      this.block(x,-13,2,13,14,h,basalt,0,-1,.66);
      for (const t of [.34,.72]) this.block(x,-13,h*t,13*(1.04-.34*t),14*(1.04-.34*t),2,brass);
    }
    this.block(-23,-13,50,10.6,11.4,3,ashlar);
    this.light(-23,53,-13,-19,'#4a433e');
    for (const [x,h] of [[11,5],[16.5,3]]) this.block(x,-14,33,4,7,h,basalt,.2,-1,.7);
    for (const [x,z,h] of [[25,-20,19],[26,-11,12],[26,-3,7]]) this.block(x,z,3,5,9,h,ashlar,0,-1,.93);
    this.beam([26,2,-3],[17,23,-16],2.6,timber);
    this.barrel([22,5,4],[31,4,10],3.2,2.8,limestone,8,-1);
    this.turned(15,20,-.16,(x,z) => {
      this.round(x,z,0,9.5,8.6,6,timber,9);
      this.round(x,z,3,9.7,9.4,1.6,iron,9);
      this.block(x,z,6,14,10,3,anvil,0,0,.75);
      this.block(x,z,9,8,6,4,anvil);
      this.block(x-1,z,13,21,9,5.4,anvil);
      this.block(x-1,z,18.3,20,8,.6,steel);
      this.barrel([x+9,15.6,z],[x+22,17.4,z],3.5,0,anvil,8);
      this.block(x-3,z-1,19,8,6,5,iron);
      this.beam([x-3,21.6,z],[x-5,21.6,z+13],1.7,oak);
    });
    for (let i = 0; i < 5; i++) this.block(-26+i*5,18+4*cos(i*2),0,5,4,2+i%3,i%2 ? ashlar : basalt,i,-1);
  }

  battlefield() {
    const rust = '#87807a';
    for (let i = 0; i < 17; i++) {
      const a = i*2.4, r = 10 + i*7%20, x = r*sin(a), z = r*cos(a), h = 15 + i*5%10;
      const dx = 5*sin(i*3.1), dz = 3*cos(i*2.2);
      this.beam([x,0,z],[x+dx,h,z+dz],1.05,i%3 ? oak : timber);
      this.barrel([x+dx,h,z+dz],[x+dx*1.3,h+4.6,z+dz*1.3],1.25,0,rust,4);
    }
    for (const [x,z,h,lean,color] of [[-10,-10,36,-4,oxblood],[13,-13,31,5,'#46535e'],[21,6,25,4,ochre],[-23,2,23,-5,'#5a5d4a']]) {
      this.beam([x,0,z],[x+lean,h,z],1.6,timber);
      this.beam([x+lean-6,h-2,z+.6],[x+lean+6,h-3.4,z+.6],1.1,oak);
      for (let j = 0; j < 5; j++) {
        const drop = 8 + 6*sin(j*2.3+x);
        this.block(x+lean-4.8+j*2.4,z+1.2,h-3-drop,2.45,.5,drop,color,0,0,.96);
      }
    }
    for (const [x,z,lean,color] of [[-4,20,.5,oxblood],[23,17,-.6,'#4b5862'],[-24,-9,.4,ochre],[7,-3,-.4,oxblood]]) {
      this.barrel([x,3.7,z],[x+lean,4.4,z+1],5,4.6,color,10);
      this.barrel([x+lean,4.4,z+1],[x+lean*1.6,5,z+2.1],1.6,.8,steel,6);
    }
    this.wheel(-15,3.5,14,10,.35);
    this.beam([-16,1,10],[-3,6,4],2,timber);
    for (let i = 0; i < 6; i++) this.skull(9+4.6*sin(i*2.4)*(i<5),12+3.4*cos(i*2.4)*(i<5),i<5 ? .6 : 4.6,3.1);
    for (let i = 0; i < 5; i++) for (const k of [-1,1]) {
      const x = -4+3.4*i, at = t => [x,1+9*sin(t),-3+k*6*cos(t)];
      this.beam(at(0),at(.8),1.3,bone);
      this.beam(at(.8),at(1.4),1,bone);
    }
    for (const [x,z] of [[-2,8],[17,-5],[-18,-3],[4,24]]) {
      this.block(x,z,0,1.5,.6,11,rust,.4);
      this.block(x,z,8.5,5,.9,1,brass,.4);
      this.light(x+3,5,z+2,15,'#7f9c66');
    }
  }

  wagon(x, z, turn, cloth) {
    this.turned(x,z,turn,() => {
      this.block(x,z,3.4,16,7.6,3.6,oak);
      this.barrel([x-7.6,7.4,z],[x+7.6,7.4,z],4.5,4.5,cloth,10);
      for (const k of [-1,1]) for (const s of [-1,1]) {
        this.barrel([x+k*5,3.4,z+s*4],[x+k*5,3.4,z+s*5.3],3.5,3.5,timber,9);
        this.barrel([x+k*5,3.4,z+s*5.2],[x+k*5,3.4,z+s*5.8],1.1,1.1,ochre,6);
      }
      this.beam([x+8,4,z],[x+16,1.5,z],1.1,timber);
    });
  }

  caravanserai() {
    const sand = '#b49d79', clay = '#8a6a4b', teal = '#4d6464';
    this.block(0,-4,-5,58,48,7,clay,0,-1,.98);
    for (const k of [-1,1]) {
      this.block(k*26,-4,2,4,42,10,sand,0,-1);
      this.block(k*17,17,2,18,4,7,sand,0,-1);
      for (const z of [-25,17]) {
        this.round(k*26,z,1,5.8,4.9,14,sand,8,-1);
        this.round(k*26,z,15,5.8,5.8,1.6,clay,8);
        this.round(k*26,z,16.6,4.6,3.2,2.6,teal,8);
        this.round(k*26,z,19.2,3.2,0,3.4,teal,8);
      }
      for (let i = 0; i < 6; i++) this.block(k*26,-20+i*6.4,12,3.8,3,2,sand);
    }
    this.block(0,-23,2,50,9,12,sand,0,-1);
    this.block(0,-23,14,52,10,1.4,clay);
    for (let i = -3; i <= 3; i++) {
      this.block(i*6.8,-18.3,2,4,.8,6.5,voidColor);
      this.block(i*6.8,-18.3,8.5,4,.8,2,voidColor,0,0,.3);
    }
    this.block(0,17,2,19,9,18,sand,0,-1);
    this.block(0,17,20,21,11,2,clay);
    for (const k of [-1,0,1]) this.block(k*7.4,17,22,4,9,2.6,sand);
    this.block(0,21.4,2,9,.9,8,voidColor);
    this.barrel([0,10,20],[0,10,21.9],4.5,4.5,voidColor,12);
    for (const k of [-1,1]) {
      this.block(k*7,22,9,1.7,1.4,2.6,lamp,0,1.1);
      this.light(k*7,10,24,11,lamp);
    }
    this.awning(-16,-7,14,14,13,4,oxblood);
    this.awning(16,-9,14,14,12,4,ochre);
    this.awning(15,5,12,13,9,3.4,teal);
    this.round(-15,8,2,7,6.6,4,canvas,8);
    this.round(-15,8,6,7.8,0,10,canvas,8);
    this.round(0,-5,2,5,4.6,2.6,limestone,8,-1);
    this.round(0,-5,4.4,3.6,3.6,.4,'#4f6d72',8);
    for (let i = 0; i < 7; i++) this.block(11+i%3*4,9-(i>2)*4,2+(i>5)*3.4,3.6,3.4,3.4,i%2 ? oak : ochre,i*.3);
    this.wagon(20,28,.24,canvas);
    for (let i = 0; i < 4; i++) this.block(-14-i*4,25+i%2*3,0,3.8,3.8,3.6+i%2*1.4,i%2 ? timber : oak,i*.4);
  }

  freeCompany() {
    for (let i = 0; i < 27; i++) {
      const a = .52 + (TAU-1.04)*i/26, x = 32*sin(a), z = 31*cos(a), h = 10 + 1.4*sin(i*4);
      this.round(x,z,-1,1.9,1.6,h,i%3 ? oak : timber,5);
      this.round(x,z,h-1,1.6,0,3.6,canvas,5);
    }
    for (const [x,z,r,h,a,b] of [[0,-12,12,29,oxblood,ochre],[-19,-5,8,18,canvas,canvas],
      [19,-4,8,18,'#59644f',canvas],[-17,13,7,15,canvas,oxblood],[19,13,7,15,ochre,canvas]]) {
      this.round(x,z,1,r,r*.94,h*.3,a,10);
      this.round(x,z,1+h*.3,r*1.14,r*1.02,1.4,b,10);
      this.round(x,z,2+h*.3,r*1.02,r*.3,h*.42,b,10);
      this.round(x,z,2+h*.72,r*.3,0,h*.26,a,10);
      this.turned(x,z,-x*.03,() => this.block(x,z+r*.86,1,r*.58,r*.34,h*.32,voidColor,0,0,.5));
    }
    this.banner(0,-12,29);
    for (let i = 0; i < 6; i++) this.round(4.4*sin(i),11+4.4*cos(i),1,1.5,1,1.8,basalt,5);
    for (const k of [-1,1]) this.beam([-3,1.6,11-k*2],[3,2.6,11+k*2],1.6,timber);
    this.round(0,11,2,2.7,0,7,ember,5,1.05,1);
    this.round(0,12,2,1.6,0,4.6,lamp,5,1.3);
    this.light(0,6,11,26,lamp);
    this.light(0,9,11,-10,'#6e655b');
    for (const k of [-1,1]) {
      this.beam([9+k*6,0,25],[9+k*6,9,23],1.3,timber);
      this.beam([-9+k*5,1,23],[-9+k*5,4,23],1.4,timber);
    }
    for (const y of [4,8]) this.beam([2,y,24],[16,y,23],1.1,oak);
    for (let i = 0; i < 5; i++) {
      const x = 4+i*2.6;
      this.beam([x,1,26],[x+.4,15+i%2*3,21],.9,oak);
      this.barrel([x+.4,15+i%2*3,21],[x+.5,19+i%2*3,20],1.1,0,steel,4);
    }
    this.beam([-15,4.4,23],[-3,4.4,23],2.4,oak);
    this.barrel([-10,3.6,26],[-10,4.6,27.3],4.2,3.8,oxblood,9);
  }

  aqueduct() {
    const water = '#64858a', reach = (x,y,w,d,h,color,surface) => this.block(x,0,y,w,d,h,color,0,surface);
    [-30,-12,6,25].forEach((x,i) => {
      reach(x,-6,9.4,12,10,basalt,-1);
      reach(x,4,6.4,8.6,i < 3 ? 38 : 19,ashlar,-1);
      if (i < 3) reach(x,28,7.8,10,1.8,limestone);
      reach(x,14,7.2,9.4,1.4,limestone);
    });
    [-21,-3,15].forEach((x,i) => {
      for (let j = 0; j < (i < 2 ? 6 : 2); j++) {
        const dx = -5 + 2*j, y = 30 + 6*Math.sqrt(1-(dx/6)**2);
        reach(x+dx,y,2.06,8,42-y,ashlar,-1);
        this.block(x+dx,4.2,y-.7,2.1,1,2,limestone);
        if (i < 2) reach(x+dx,10+5*Math.sqrt(1-(dx/6)**2),2.06,5,4.2-.2*Math.abs(dx),ashlar,-1);
      }
    });
    reach(-12.4,42,43,10.4,1.8,limestone);
    for (const k of [-1,1]) this.block(-12.4,k*4,43.8,43,1.8,3.4,ashlar,0,-1);
    reach(-12,43.8,43.4,6,1.8,water,.1);
    this.beam([9,44.5,0],[12,37,0],4.6,water,.12);
    this.beam([12,37,0],[13,2,1],5,'#83a0a2',.12);
    this.round(15,5,.6,13,12,1.3,basalt,10);
    this.round(15,5,1.3,11,11,.9,water,10,.1);
    this.light(13,4,4,-9,'#a9b5b2');
    this.block(24,0,22,4,6,5,ashlar,.3,-1,.6);
    for (const [x,z,s] of [[25,14,7],[5,16,6],[17,-10,8],[31,8,5],[-3,12,4],[9,22,5]]) {
      this.block(x,z,0,s,s*.8,s*.6,s%2 ? ashlar : limestone,x,-1,.9);
    }
    this.beam([18,2,14],[29,9,19],5.4,ashlar,-1);
  }

  starDome() {
    const bronze = '#97683a', verdigris = '#5d7467';
    this.round(0,0,-8,34,21,19,'#6d6864',9);
    for (let i = 0; i < 7; i++) {
      const a = .8 + i*.8;
      this.round(24*sin(a),24*cos(a),-3,8,1.8,13+6*cos(i*3),i%2 ? '#77716c' : '#5b5653',5,0,-3*sin(a));
    }
    this.round(0,0,10,17,16,18,limestone,12,-1);
    for (let i = 0; i < 12; i++) {
      const a = i*TAU/12;
      this.block(16.4*sin(a),16.4*cos(a),10,2.6,2.6,18,ashlar,a,-1,.8);
      if (i%2) this.block(16*sin(a+.26),16*cos(a+.26),17,2,1,6,voidColor,a+.26);
    }
    this.round(0,0,28,18,18,2,brass,12);
    const arc = i => Math.sqrt(1-(i/6)**2)*17;
    for (let i = 0; i < 6; i++) this.round(0,0,30+i*2.7,arc(i),arc(i+1),2.7,i === 2 ? verdigris : bronze,12);
    const eye = (t, y = 0) => [t*.52,31+t*.62+y,t*.59];
    this.barrel(eye(10),eye(19.5),7,6.2,verdigris,10);
    this.barrel(eye(15),eye(20),5.4,5.4,voidColor,10);
    this.barrel(eye(12),eye(28),3.4,3.9,gold,10);
    this.barrel(eye(27),eye(42),4.4,5.2,bronze,10);
    for (const t of [27,41.4]) this.barrel(eye(t),eye(t+1.6),5.9,5.9,gold,10);
    this.barrel(eye(42.8),eye(43.4),4.6,4.6,'#93aabd',10,.45);
    this.beam(eye(20,-7),eye(33,-3),1.4,iron);
    this.round(0,0,46,1.6,0,5,gold,6);
    for (let i = 0; i < 6; i++) this.block(-3,17+i*2.8,-2,9,3,12-i*1.9,ashlar);
    this.block(-3,16.8,11,6,1.2,9,timber);
    this.round(-22,17,-1,5,3.6,9,limestone,8,-1);
    this.round(-22,17,8,1.4,1,3,brass,6);
    this.hoop(10,a => [-22+6.6*cos(a),17+6.6*sin(a),17],1,gold);
    this.hoop(10,a => [-22+5.8*cos(a),17+4*sin(a),17+5.4*sin(a)],.9,verdigris);
    this.round(-22,17,15.4,1.6,1.6,3,bronze,6);
  }

  deepGate() {
    const crag = '#625e5a', bronze = '#6d5338';
    for (let i = 0; i < 9; i++) {
      const a = (i-4)*.4;
      this.round(28*sin(a),-8-15*cos(a),-3,12,i%2 ? 2.6 : 4.6,42+11*cos(i*2.6),i%2 ? '#77716b' : crag,6,0,-6*sin(a));
    }
    for (const k of [-1,1]) this.round(k*27,1,-3,10,4,25+4*k,crag,6,0,-3*k);
    this.block(0,-10,-3,44,22,46,crag,0,0,.82);
    this.block(0,0,0,35,8,40,ashlar,0,-1,.9);
    this.block(0,3.4,3,21,2.4,30,voidColor,0,0,.84);
    this.block(0,4,3,2,1.7,28,lamp,0,.62);
    for (const k of [-1,1]) {
      this.block(k*5.1,4.6,3,8.9,1.6,28,bronze,0,0,.93);
      for (const y of [7,24]) this.block(k*5.1,5.2,y,8.8,1.6,1.8,iron);
      this.block(k*14.6,3.6,2,6,8,34,limestone,0,-1,.88);
      this.block(k*14.6,4,1,8,10,4,basalt);
      this.block(k*23,8,0,10,10,5,basalt,0,-1);
      this.block(k*23,7.4,5,9,7,13,ashlar,0,0,.9);
      this.block(k*23,7.4,18,12,8,5,ashlar,0,0,.8);
      this.round(k*23,8,23,3.6,3.4,5,limestone,7);
      this.round(k*23,8,28,4.2,0,4.6,iron,7);
      this.block(k*23,11.4,13,2.6,1.8,11,limestone,0,0,2.1);
      this.beam([k*19,5,12.4],[k*19,26,12.4],1.3,iron);
      this.block(k*19,12.4,22,6.4,1.4,5,steel);
      this.brazier(k*12,21,4,7);
    }
    this.hoop(12,a => [5.6*cos(a),18+5.6*sin(a),6.1],1.2,gold);
    this.block(0,2.6,36,40,12,4.4,limestone,0,-1);
    this.gable(0,2.4,40.4,36,10,11,ashlar,-1);
    this.barrel([0,44,6],[0,44,8.4],2.8,2.4,gold,6);
    for (let i = 0; i < 6; i++) this.block(0,9+i*3.4,-4,28+i*2.4,3.7,8-i*1.05,i%2 ? limestone : ashlar,0,-1);
  }

  siegeYard() {
    const pale = '#94724e';
    for (const z of [-9,5]) {
      for (const k of [-1,1]) {
        this.beam([5+k*15,2,z],[5,33,z],2.6,pale);
        this.beam([5+k*9,14,z],[5-k*5,3,z],1.6,oak);
      }
      this.beam([-13,2.4,z],[24,2.4,z],3,oak);
      this.beam([-4,15,z],[14,15,z],1.8,oak);
    }
    for (const x of [-10,5,20]) this.beam([x,2.6,-11],[x,2.6,7],2.4,timber);
    this.barrel([5,33,-12],[5,33,8],1.7,1.7,iron);
    this.beam([19,22,-2],[-8,46,-2],4,'#a98a62');
    this.beam([-8,46,-2],[-22,58,-2],2.8,'#a98a62');
    for (const t of [.2,.6,.9]) this.barrel([19-27*t,22+24*t,-2],[17.4-27*t,23.4+24*t,-2],3.3,3.3,iron,6);
    this.block(17,-2,9,11,11,11,timber,0,0,1.12);
    this.block(17,-2,11,11.8,11.8,1.6,iron);
    for (const k of [-1,1]) this.beam([17,24,-2+k*3],[17+k*3,20,-2+k*5],1.2,iron);
    this.beam([-22,58,-2],[-24,33,-2],.6,canvas);
    this.round(-24,-2,29,2,2.6,4,canvas,6);
    for (const [x,h] of [[-28,23],[-20,17],[-12,20],[-5,9]]) this.block(x,-22,0,8.4,6,h,ashlar,0,-1,.96);
    for (const x of [-30,-23]) this.block(x,-22,23,3,6,3,limestone,0,-1);
    for (const x of [-30,-19,-8]) for (const z of [-17,-11]) this.beam([x,0,z],[x,26,z],1.2,oak);
    for (const y of [10,19]) this.block(-19,-14,y,25,8,1.1,pale);
    this.beam([-30,1,-10.4],[-19,19,-10.4],1.1,oak);
    this.beam([-8,1,-10.4],[-19,19,-10.4],1.1,oak);
    for (let i = 0; i < 6; i++) {
      const row = i < 3 ? 0 : i < 5 ? 1 : 2, z = 16 + (i - [0,3,5][row] + row*.5)*5;
      this.barrel([9,2.4+row*4.2,z],[29,2.4+row*4.2,z+1],2.5,2.3,i%2 ? oak : pale,7);
    }
    this.wheel(-9,7,20,7,.3);
    this.wheel(-24,6.4,14,6.4,-.3);
    for (const k of [0,1,2]) this.beam([-29+k*3,1.6+k%2*2,24-k],[-10+k*3,1.6+k%2*2,28-k],2.2,k%2 ? oak : pale);
  }

  monastery() {
    const dressed = '#b5a88f', garden = '#59643f';
    this.block(0,-1,-6,64,54,8,basalt,0,-1,.97);
    this.block(17,-3,2,17,37,17,dressed,0,-1);
    this.gable(17,-3,19,20,37,14,this.roof,-2);
    this.gable(17,-3,19,16.6,38.4,11.6,dressed,-1);
    for (let i = 0; i < 4; i++) for (const k of [-1,1]) {
      this.block(17+k*9.4,-17+i*9.6,2,4,2.6,14,limestone,0,-1,.6);
      if (i < 3) this.block(17+k*8.3,-12.2+i*9.6,8,1,2.6,8,lamp,0,.7);
    }
    this.block(17,16.2,2,7.4,1.6,9,limestone,0,-1);
    this.block(17,16.8,2,4.6,1.4,7.4,timber);
    this.barrel([17,18,15],[17,18,16.7],4,4,limestone,10);
    this.barrel([17,18,16],[17,18,17],2.9,2.9,lamp,10,.8);
    this.light(17,16,20,15,lamp);
    this.block(1,-19,2,13,13,38,dressed,0,-1,.93);
    for (const y of [15,27,40]) this.block(1,-19,y,13.8,13.8,1.4,limestone);
    for (const k of [-1,1]) for (const l of [-1,1]) this.block(1+k*4.8,-19+l*4.8,41,2.8,2.8,9,dressed,0,-1);
    this.round(1,-19,42.4,3.2,2.2,2.2,gold,8);
    this.round(1,-19,44.6,2.2,1,3.4,gold,8);
    this.block(1,-19,50,14.6,14.6,1.6,limestone);
    this.block(1,-19,51.6,13.6,13.6,15,this.roof,0,-2,.04);
    this.block(1,-19,66,.9,.9,7,gold);
    this.block(1,-19,69.4,4,.9,.9,gold);
    this.block(1,-12.4,20,1.8,.9,5,lamp,0,.7);
    this.block(-15,7,1.4,22,20,1,garden);
    for (const k of [-1,1]) {
      this.block(-15+k*13,7,2,6,31,7,dressed,0,-1);
      this.gable(-15+k*13,7,9,8,32,5,this.roof,-2);
      this.block(-15,7+k*12.6,2,24,5.8,7,dressed,0,-1);
      this.loft(rectangle.map(([a,b]) => [-15+a*13,9,7+k*12.6+b*4]),
        rectangle.map(([a,b]) => [-15+a*13,14,7+k*12.6+b*.1]),this.roof,-2);
    }
    for (let i = 0; i < 6; i++) {
      this.block(-27.5+i*5,22.7,2,3.1,.6,4.4,i === 2 ? lamp : voidColor,0,i === 2 ? .55 : 0);
      this.block(-27.5+i*5,22.7,6.4,3.1,.6,1.4,voidColor,0,0,.3);
      this.round(-25+i*5,23.4,2,.9,.8,5.4,limestone,6);
    }
    this.light(-17.5,5,25,11,lamp);
    this.round(-15,7,2,1.8,1.1,10,timber,6);
    this.round(-15,7,10,4,7.4,5,'#43532f',7);
    this.round(-15,7,15,7.4,2,8,'#566a3a',7);
  }

  leyline() {
    const hues = ['F','E','W','A'].map(p => tint('#5b554d',MAGIC_PATHS[p].color,.62));
    const line = [[-26,-8],[-19,0],[-11,-5],[-1,5],[8,0],[17,10],[25,8]];
    const crack = (a, b, w, hue) => {
      const dx = b[0]-a[0], dz = b[1]-a[1], at = [(a[0]+b[0])/2,(a[1]+b[1])/2], turn = Math.atan2(dx,dz);
      this.block(...at,0,w*2.3,Math.hypot(dx,dz)+w,1.9+w*.1,'#231f1e',turn);
      this.block(...at,0,w,Math.hypot(dx,dz)+w*.6,2.3+w*.1,hue,turn,1);
    };
    for (let i = 0; i < 6; i++) {
      const [x,z] = line[i+1], k = i%2 ? 1 : -1, hue = hues[Math.min(3,Math.floor(i*.7))];
      crack(line[i],line[i+1],3,hue);
      if (i < 5) crack(line[i+1],[x+k*6,z+k*11],2,hue);
      this.light((x+line[i][0])/2,5,(z+line[i][1])/2,16,hue);
    }
    for (let i = 0; i < 8; i++) {
      const front = i > 4, x = front ? -21+(i-5)*22 : -25+i*13, z = front ? 21+i%2*4 : -17-5*cos(i-2);
      const h = front ? 11+i%3*2 : 22+6*cos(i*2.6), lean = 3*sin(i*2.7), stone = i%2 ? '#77726a' : '#5f5a55';
      this.round(x,z,-2,5,3.9,h*.7,stone,5,0,lean*.6);
      this.round(x+lean*.6,z,h*.7-2,3.9,1.3,h*.34,stone,5,0,lean);
      this.block(x+lean*.4,z+3.7,h*.32,1.1,1.5,h*.26,hues[i%4],0,.6);
    }
    [1,3,4,5].forEach((at,i) => {
      const [x,z] = line[at], k = i%2 ? 3 : -3;
      this.crystal(x,z,0,3.2,16+3*sin(i*4),hues[i],k);
      this.crystal(x+4,z+2,0,1.9,9,hues[i],3);
      this.crystal(x-3.6,z+2,0,1.6,7,hues[i],-3);
    });
  }

  skyGate() {
    const black = '#302e33', rune = '#75659c', at = (a, r, z = 0) => [r*sin(a),31+r*cos(a),z];
    this.round(0,0,-3,33,31,6,basalt,10,-1);
    this.round(0,0,3,25,24,3,black,10,-1);
    this.block(0,0,4,30,13,6,black,0,-1,.9);
    for (let i = 0; i < 18; i++) {
      const a = i*TAU/18, wide = i%3 ? 6.6 : 8.6;
      this.beam(at(a-.18,22.4),at(a+.18,22.4),wide,black,-1);
      if (i%3 === 0) for (const k of [-1,1]) this.beam(at(a,20.8,k*4.2),at(a,24.4,k*4.2),1.5,rune,.7);
    }
    for (const [x,y,r,z,color,glow] of [[0,31,19.6,1,'#171c33',.5],[2,30,14.5,1.4,'#27375c',.55],
      [4,29,9.6,1.8,'#475d86',.6],[5.4,28.4,4.4,2.2,'#7389ab',.65]]) {
      this.barrel([x,y,-z],[x,y,z],r,r,color,18,glow);
    }
    for (let i = 0; i < 16; i++) {
      const [x,y] = at(i*2.4,5+i*.85), s = .4+i%3*.2;
      this.barrel([x,y,-2.4],[x,y,2.4],s,s,'#a9b6c8',5,.8);
    }
    this.light(0,31,5,60,'#4f628e');
    for (let i = 0; i < 4; i++) this.block(0,9+i*3.4,-3,18+i*2,3.6,9-i*1.7,i%2 ? basalt : black,0,-1);
    for (const [x,z,h] of [[-28,9,25],[28,8,15],[-25,-15,13],[26,-15,30]]) {
      this.block(x,z,0,8,8,3.4,basalt,.2,-1);
      this.block(x,z,3,5.4,5.4,h,black,.2,-1,.7);
      this.block(x,z+2.3,h*.5,1.2,1.4,h*.24,rune,.2,.55);
    }
    this.block(28,20,0,4.4,11,4,black,.7,-1);
  }

  beastNest() {
    const rag = ['#5c4836',timber,oak,'#85705a'];
    for (let i = 0; i < 7; i++) {
      const a = (i-3)*.52;
      this.round(28*sin(a),-26*cos(a),-3,9,2,17+7*cos(i*2.7),i%2 ? '#77706a' : basalt,5,0,-3*sin(a));
    }
    for (let i = 0; i < 4; i++) {
      const w = 17+3.4*i, h = 32+4*i, z = -23+7*i;
      for (const k of [-1,1]) for (let j = 0; j < 5; j++) {
        const at = t => [k*w*sin(t)**.8,h*(.5+.5*cos(t)),z+3*sin(t)];
        this.beam(at(j*.54),at(j*.54+.56),3.6-j*.48,bone);
      }
      this.block(0,z,h-2,5,5,4.6,bone,0,0,.6);
      this.block(0,z-1,h+2,1.8,3,4.4,bone,0,0,.4);
    }
    this.round(0,9,0,17,18,4,timber,10);
    this.round(0,9,4,14,14,.6,'#3a2f27',10);
    for (let i = 0; i < 44; i++) {
      const a = i*TAU/11 + i*.05, row = Math.floor(i/11), r = 16.5+row*1.3, y = 2+row*2.7;
      const spread = .42+.1*sin(i*5);
      this.beam([r*sin(a-spread),y+1.6*sin(i*3),9+r*cos(a-spread)],
        [(r+2)*sin(a+spread),y+2+2*cos(i*2),9+(r+2)*cos(a+spread)],2.5+.5*sin(i*7),rag[i%4]);
    }
    for (const [x,z,r] of [[-6,5,5.4],[5.6,3,5.8],[0,13,5],[-1,-3,5]]) {
      this.round(x,z,4,r*.62,r,r*.8,'#a89b7c',9);
      this.round(x,z,4+r*.8,r,r*.78,r*.9,'#bcae8e',9);
      this.round(x,z,4+r*1.7,r*.78,0,r*.75,'#c9bc9c',9);
      for (let j = 0; j < 4; j++) {
        const a = j*1.7-1.6;
        this.block(x+r*.86*sin(a),z+r*.86*cos(a),5+r*(.5+j%2*.4),1.7,.9,1.5,'#6e5b43',a);
      }
    }
    this.skull(-22,24,0,5.4);
    for (const k of [-1,1]) {
      this.barrel([-22+k*4,7,24],[-22+k*10,11,24],1.7,1.2,bone,6);
      this.barrel([-22+k*10,11,24],[-22+k*10,17,26],1.2,0,bone,6);
    }
    this.beam([15,1.4,30],[29,2,23],2.4,bone);
    for (const [x,z] of [[15,30],[29,23]]) this.round(x,z,0,2.4,1.6,3.6,bone,6);
  }

  summoningCircle() {
    const wet = '#3d2627', blood = '#a11a20';
    this.round(0,0,-4,33,31,7,iron,14,-1);
    this.round(0,0,3,19,18,2.6,wet,10,-1);
    this.round(0,0,5.6,13,12,2.4,iron,8,-1);
    const flat = (r, y) => a => [r*sin(a),y,r*cos(a)];
    this.hoop(20,flat(22,3),1.2,blood,.75);
    this.hoop(16,flat(16,5.6),1,blood,.75);
    for (let i = 0; i < 5; i++) this.beam(flat(16,5.6)(i*TAU/5),flat(16,5.6)((i+2)*TAU/5),.9,blood,.6);
    this.round(0,0,8,7.4,6.6,3,wet,8,-1);
    this.round(0,0,10.6,5.6,5.6,.9,blood,8,1.1);
    this.light(0,13,0,46,'#8c1519');
    for (let i = 1; i < 9; i++) {
      const a = i*TAU/9, x = 27*sin(a), z = 26*cos(a), h = 24+5*cos(i*2.6);
      this.block(x,z,0,9,7.6,4,iron,a,-1);
      this.beam([x,2,z],[x*.95,h,z*.95],7,i%2 ? '#5a5250' : '#4a4445');
      this.beam([x*.95,h-1,z*.95],[x*.76,h+8,z*.76],4.4,'#4a4445');
      this.block(x*.84,z*.84,h*.42,1.6,1.4,h*.34,blood,a,.7);
    }
    for (let i = 0; i < 12; i++) {
      const a = (i+.5)*TAU/12, h = 2+1.6*Math.abs(sin(i*3));
      this.round(19.6*sin(a),19.6*cos(a),3,.9,.8,h,bone,5);
      this.round(19.6*sin(a),19.6*cos(a),3+h,.6,0,1.8,lamp,5,1.3);
    }
    for (const k of [-1,1]) this.brazier(k*10,28,2,9);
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
    else if (['iron_mine','gold_mine','deep_quarry'].includes(type)) this.rocks();
    else if (DISCOVERIES[type]) this[DISCOVERIES[type]]();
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
