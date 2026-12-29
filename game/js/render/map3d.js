// Thrones of Ash — perspective relief, water and cartographic overlays.
import { frontierMask, tileAt, tileCorners, getStructureAnchor, structureCenter } from '../engine/grid.js';
import { buildLandmarks } from './landmarks.js';
import { buildHomes, mapHomes } from './homes.js';
import { livingClan } from '../engine/warlords.js';

export const STRATEGIC_PITCH = 48;
export const TILTED_PITCH = 34;

const COLS = 361, ROWS = 245;
const VERTEX_FLOATS = 19;
const STRIP_WIDTH = 36, STRIPS = Math.ceil((COLS - 1) / STRIP_WIDTH);
const SEA = 2;
const INK_W = 3072, INK_H = 2048;
const MASK_W = 1024, MASK_H = 704;
const SHADOW_SIZE = 2048;
const RAD = Math.PI / 180;
// World +Z is towards the default camera. The key is 42° above its left forecourt.
const SUN = [-.51, .68, .55];
export const SHADOW_AZIMUTH = Math.atan2(-SUN[2], -SUN[0]);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mix = (a, b, t) => a + (b - a) * t;
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function random(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let n = Math.imul(s ^ (s >>> 15), 1 | s);
    n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(x, z, seed) {
  let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + seed) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(x, z, seed) {
  const i = Math.floor(x), j = Math.floor(z);
  const u = smooth(0, 1, x - i), v = smooth(0, 1, z - j);
  return mix(mix(hash(i, j, seed), hash(i + 1, j, seed), u),
    mix(hash(i, j + 1, seed), hash(i + 1, j + 1, seed), u), v);
}

function fractal(x, z, seed, ridged = false) {
  let sum = 0;
  for (let i = 0, amp = 0.54; i < 4; i++, amp *= 0.47) {
    const n = noise(x, z, seed + i * 907);
    sum += amp * (ridged ? (1 - Math.abs(2 * n - 1)) ** 2 : n);
    [x, z] = [x * 1.72 + z * 1.07, z * 1.72 - x * 1.07];
  }
  return sum;
}

function distanceSq(x, z, a, b) {
  const dx = b.x - a.x, dz = b.y - a.y;
  const t = clamp(((x - a.x) * dx + (z - a.y) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  return (x - a.x - dx * t) ** 2 + (z - a.y - dz * t) ** 2;
}

function addPoly(ctx, points) {
  points?.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
  if (points) ctx.closePath();
}

function trace(ctx, points, close = true) {
  ctx.beginPath();
  for (const pt of points) ctx.lineTo(pt.x, pt.y);
  if (close) ctx.closePath();
}

function roadPaths(map) {
  const rand = random(map.seed ^ 0xfee), paths = [];
  for (const a of map.provinces) {
    if (!a.road) continue;
    for (const id of a.neighbors) {
      const b = map.provinces[id];
      if (id <= a.id || !b.road) continue;
      if (a.col !== b.col && a.row !== b.row &&
          [tileAt(map, a.col, b.row), tileAt(map, b.col, a.row)].some((p, i, both) => p.road || (!p.passable && !both[1 - i].passable))) continue;
      const dx = b.x - a.x, dz = b.y - a.y;
      const phase = rand() * 6.28;
      const path = [];
      for (let j = 0; j <= 28; j++) {
        const t = j / 28;
        const bend = Math.sin(t * Math.PI) * (.065 * Math.sin(7 * t + phase) + .012 * Math.sin(21 * t + phase));
        path.push({ x: a.x + t * dx - dz * bend, y: a.y + t * dz + dx * bend });
      }
      paths.push(Object.assign(path, { ends: [a.id, id] }));
    }
  }
  return paths;
}

// Smooth the bends without opening holes between river tiles. Index segments
// by nearby cells so carving the heightfield is independent of river length.
// Each segment is [a, b, metres downstream at a, length, width at a, width at b].
function riverSegments(map) {
  const bins = new Map(), size = map.tileSize, travelled = new Map();
  const steps = [[0,1],[1,0],[0,-1],[-1,0]];
  const joins = [];
  const place = (p, segment) => {
    for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) {
      const q = tileAt(map,p.col+dx,p.row+dy);
      if (!q) continue;
      if (!bins.has(q.id)) bins.set(q.id,[]);
      bins.get(q.id).push(segment);
    }
  };
  for (const ids of map.rivers || []) {
    const path = ids.map((id,i) => {
      const p = map.provinces[id];
      if (p.isBridge || !i || i === ids.length-1) return {id,col:p.col,row:p.row,x:p.x,y:p.y};
      const bend = size * .34;
      return {id,col:p.col,row:p.row,x:p.x+(hash(i,id,map.seed)-.5)*bend,
        y:p.y+(hash(id,i,map.seed)-.5)*bend};
    });
    // Finish in open water or in the middle of the parent river, whichever the
    // last tile actually touches.
    const mouth = path.at(-1), prev = path.at(-2) || mouth, own = new Set(ids);
    const heading = ([dx,dy]) => dx*(mouth.col-prev.col) + dy*(mouth.row-prev.row);
    const exits = steps.map(d => ({d, q:tileAt(map,mouth.col+d[0],mouth.row+d[1])}))
      .filter(({q}) => q && !own.has(q.id) && (q.isSea || q.isRiver || q.isBridge))
      .sort((a,b) => (b.q.isSea - a.q.isSea) || heading(b.d) - heading(a.d));
    const exit = exits[0];
    const sea = exit?.q.isSea;
    if (exit) {
      const {d:[dx,dy], q} = exit;
      path.push({col:q.col,row:q.row,x:q.x,y:q.y});
      if (sea) path.push({col:q.col+dx,row:q.row+dy,x:q.x+dx*size,y:q.y+dy*size});
    }
    const segments = [];
    let last = path[0], along = 0;
    for (let i=0; i<path.length-1; i++) {
      const p = path[i], a = path[i-1] || p, b = path[i+1];
      for (let j=1; j<=6; j++) {
        const t = j/6, u = 1-t;
        const next = {x:p.x + ((a.x-p.x)*u*u+(b.x-p.x)*t*t)*.5,
          y:p.y + ((a.y-p.y)*u*u+(b.y-p.y)*t*t)*.5};
        const length = Math.hypot(next.x-last.x, next.y-last.y);
        const width = step => mix(.62, 1, smooth(0, 14, step)) *
          (sea ? 1 + .55*smooth((ids.length-1.2)*6, (ids.length+1)*6, step) : 1);
        if (length > .01) segments.push({p, segment:[last,next,along,length,width(i*6+j-1),width(i*6+j)]});
        along += length;
        last = next;
      }
      if (p.id != null && !travelled.has(p.id)) travelled.set(p.id, along);
    }
    // A tributary arrives in phase with the river it joins.
    const offset = exit && !sea ? (travelled.get(exit.q.id) ?? along) - along : 0;
    for (const {p, segment} of segments) {
      segment[2] += offset;
      place(p, segment);
    }
    if (exit && !sea) joins.push({q:exit.q, last, along:along+offset, own:new Set(segments.map(s => s.segment))});
  }
  // The parent's bends are only known once every course is laid, so each
  // tributary runs its last stretch to the parent's centre line here.
  for (const {q, last, along, own} of joins) {
    let best = Infinity, meet = null;
    for (const s of bins.get(q.id) || []) if (!own.has(s)) {
      const [a,b,,length] = s;
      const t = clamp(((last.x-a.x)*(b.x-a.x)+(last.y-a.y)*(b.y-a.y))/(length*length), 0, 1);
      const x = a.x+(b.x-a.x)*t, y = a.y+(b.y-a.y)*t, d = Math.hypot(x-last.x,y-last.y);
      if (d < best) { best = d; meet = {x,y}; }
    }
    if (meet && best > .01) place(q, [last,meet,along,best,1,1]);
  }
  return bins;
}

// Nearest point on the river, in tile widths, with downstream coordinates.
function riverAt(segments, x, z, size) {
  let best = Infinity, found = null;
  for (const s of segments) {
    const [a,b,start,length,wa,wb] = s;
    const dx = b.x-a.x, dz = b.y-a.y;
    const t = clamp(((x-a.x)*dx+(z-a.y)*dz)/(length*length), 0, 1);
    const width = mix(wa,wb,t);
    const ex = x-a.x-dx*t, ez = z-a.y-dz*t;
    const d = Math.hypot(ex,ez)/(size*width);
    if (d < best) {
      best = d;
      found = {dist:d, along:start+length*t, across:(ex*dz-ez*dx)/length};
    }
  }
  return found;
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// Height floor, relief amplitude, surface colour, rock, frost.
const BIOMES = {
  peak:      [64, 128,  91,  95, 103, 1, .65],
  river:     [12,   9, 103,  94,  75, .34, 0],
  ford:      [12,   9, 125, 112,  89, .39, 0],
  plains:    [16,  22, 155, 151,  93, .05, 0],
  highlands: [45, 114, 144, 142, 135, 1, .73],
  forest:    [20,  34, 107, 127,  77, .13, 0],
  desert:    [15,  24, 212, 175, 120, .08, 0],
  tundra:    [30,  54, 172, 184, 192, .37, 1],
  swamp:     [ 9,  12, 104, 122,  91, .03, 0],
  coast:     [16,  25, 125, 142,  84, .23, 0],
  wastes:    [27,  61, 120, 102,  96, .71, 0],
};

// Fog of war, one soft-edged texture shared by every surface: red is how well the
// land is known, green whether anyone is watching it now. Blue holds snow and alpha ice.
const sight = `
uniform sampler2D uFog;
uniform vec2 uFogSize;
vec2 sight(vec2 p) { return textureLod(uFog,p/uFogSize,0.).rg; }
vec2 winter(vec2 p) { return textureLod(uFog,p/uFogSize,0.).ba; }
`;

const atmosphere = `
${sight}
uniform sampler2D uFogNoise;
uniform float uFogTime;
vec3 shroud(vec3 color, vec3 p) {
  vec2 seen=sight(p.xz);
  if(seen.g>.995) return color;
  vec2 q=p.xz+vec2(uFogTime*5.,-uFogTime*2.2);
  float smoke=texture(uFogNoise,q/52000.).r*.68+texture(uFogNoise,(q.yx+uFogTime*3.)/19000.).g*.32;
  float watched=smoothstep(.12,.88,seen.g);
  float known=smoothstep(.30,.72,seen.r+(smoke-.5)*.34);
  color=clamp(color,0.,4.);
  float grey=dot(color,vec3(.30,.58,.12));
  vec3 memory=mix(vec3(grey),color,.34)*vec3(.50,.52,.57)+(smoke-.5)*.045;
  vec3 dark=vec3(.066,.069,.076)+vec3(.052,.053,.057)*smoothstep(.30,.74,smoke);
  dark+=vec3(.040,.040,.041)*smoothstep(.02,.40,seen.r);
  return known<=0. ? dark : mix(dark,mix(memory,color,watched),known);
}
uniform float uDistance;
uniform vec3 uEye;
uniform vec2 uResolution;
vec3 haze(vec3 color, vec3 p) {
  float range = length(p - uEye) / uDistance;
  float mist = .10*smoothstep(1.,1.5,range)+.68*smoothstep(1.24,2.14,range);
  vec3 lit = mix(color, vec3(.59,.68,.77), mist);
  vec2 position = gl_FragCoord.xy * 2. - uResolution;
  float edge = dot(position,position) / dot(uResolution,uResolution);
  return shroud(lit,p)*(1.-.23*smoothstep(.34,1.10,edge));
}
`;

const sunDirection = `const vec3 sun=normalize(vec3(${SUN.join(',')}));`;
// Orthographic light space: every point along a sun ray must hit the same texel.
const sunSpace = `
${sunDirection}
uniform vec2 uSize;
vec3 lightSpace(vec3 p) {
  return vec3((p.xz-sun.xz*p.y/sun.y)/uSize,1.-p.y/384.);
}`;

const shadows = `
${sunSpace}
uniform highp sampler2DShadow uSunDepth;
float shadow(vec3 p) {
  vec3 coord=lightSpace(p);
  coord.z-=.005;
  vec3 d=vec3(.48/vec2(textureSize(uSunDepth,0)),0.);
  return .25*(texture(uSunDepth,coord+d)+texture(uSunDepth,coord-d)
             +texture(uSunDepth,coord+vec3(d.x,-d.y,0.))+texture(uSunDepth,coord-vec3(d.x,-d.y,0.)));
}
vec3 daylight(vec3 n, float direct) {
  vec3 sky=mix(vec3(.50,.42,.35),vec3(.44,.50,.59),n.y*.5+.5);
  vec3 bounce=vec3(.13,.115,.094)*(1.-abs(n.y));
  return sky+bounce+vec3(.80,.70,.54)*direct;
}
float cloudCover(vec2 p, vec2 field, float time) {
  return texture(uNoise,(p+field*52.)/78000.+time*vec2(.00032,.0001)).r;
}`;

const shadowVS = `#version 300 es
layout(location=0) in vec3 position;
${sunSpace}
void main(){gl_Position=vec4(lightSpace(position)*2.-1.,1.);}`;
const shadowFS = `#version 300 es
precision highp float;
void main(){}`;

const landmarkVS = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec4 material;
uniform mat4 uMVP;
out vec3 P;
out vec4 tint;
void main(){
  P=position;
  tint=material;
  gl_Position=uMVP*vec4(P,1.);
}`;

const landmarkFS = `#version 300 es
precision highp float;
in vec3 P;
in vec4 tint;
uniform sampler2D uNoise;
uniform float uTime;
uniform vec4 uHoverSite;
out vec4 color;
${atmosphere}
${shadows}
void main(){
  vec3 normal=normalize(cross(dFdx(P),dFdy(P)));
  float light=shadow(P);
  if(sight(P.xz).r<.48) discard;
  float cloud=cloudCover(P.xz,texture(uNoise,P.xz/35600.).rg,uTime);
  float diffuse=clamp((dot(normal,sun)+.18)/1.18,0.,1.)*light*(1.-cloud*.21);
  vec3 stone=mix(tint.rgb,vec3(dot(tint.rgb,vec3(.30,.58,.12))),.18);
  vec2 wall=vec2(dot(P.xz,normalize(vec2(normal.z,-normal.x)+vec2(.0001))),P.y);
  vec2 uv=mix(wall,P.xz,smoothstep(.78,.94,abs(normal.y)));
  vec4 grit=texture(uNoise,uv/248.);
  vec4 ash=texture(uNoise,(uv+grit.xy*.54)/1200.);
  float seep=texture(uNoise,(uv+.31*grit.xy)/vec2(385.,2600.)).g;
  float patina=smoothstep(.45,.87,.48*seep+.32*ash.g+.20*grit.a);
  float detail=1.-smoothstep(.28,1.05,fwidth(P.y));
  stone*=1.045+.42*(grit.x-.5)+.27*(ash.y-.5)+.17*(seep-.5);
  if(tint.w<-.5 && tint.w>-2.5){
    bool roof=tint.w<-1.5;
    vec2 course=(uv+.16*(grit.zy-.5))/(roof?vec2(2.0,1.18):vec2(3.7,1.72));
    course.x+=.5*mod(floor(course.y),2.);
    vec2 seam=abs(fract(course)-.5);
    float mortar=smoothstep(.36,.49,max(seam.x*(roof?.84:1.),seam.y));
    float block=texture(uNoise,(floor(course)+.5)/256.).x;
    float wear=roof?.39:.25;
    stone*=1.+detail*((block-.5)*wear-mortar*(roof?.39:.27));
    stone*=1.-patina*(roof?.17:.19);
    stone+=vec3(.028,.033,.009)*patina;
    stone+=vec3(.06,.055,.04)*detail*(1.-smoothstep(0.,.11,abs(fract(course.y)-.17)));
  }else if(tint.w<-2.5){
    float fibre=texture(uNoise,uv/vec2(148.,1830.)).x;
    stone*=.74+.4*fibre;
    stone+=vec3(.065,.028,.009)*patina;
  }
  vec3 viewDir=normalize(uEye-P);
  vec3 lit=stone*daylight(normal,diffuse);
  vec3 halfSun=normalize(sun+viewDir);
  lit+=vec3(.13,.12,.11)*light*pow(max(0.,dot(halfSun,normal)),26.);
  float glow=max(0.,tint.w);
  lit=mix(lit,lit*.49,min(1.,glow));
  lit+=tint.rgb*glow*(.54+.07*sin(uTime*3.+P.x*.35));
  if(uHoverSite.w>0.){
    float d=length(P.xz-uHoverSite.xy);
    if(d<uHoverSite.z){
      float rim=pow(1.-clamp(dot(normal,viewDir),0.,1.),2.0);
      float pulse=.88+.12*sin(uTime*5.2);
      lit=mix(lit,lit*1.26+vec3(.16,.13,.06),uHoverSite.w*.65*pulse);
      lit+=vec3(.96,.82,.46)*rim*uHoverSite.w*.58*pulse;
    }
  }
  color=vec4(haze(lit,P),1.);
}`;

const particleVS = `#version 300 es
layout(location=0) in vec3 origin;
layout(location=1) in vec4 emitter;
uniform mat4 uMVP;
uniform vec2 uResolution;
uniform float uTime;
out vec4 tint;
${sight}
void main(){
  vec3 p=origin;
  float size=emitter.a;
  float alpha=.22+.025*sin(uTime*4.+p.x);
  if(size<0.){
    float t=fract(uTime*.27+p.z+float(gl_InstanceID)*.2);
    p+=vec3(t*t*15.+sin(p.z+6.*t)*t,26.*t,t*4.);
    alpha=.31*sin(t*3.14159);
    size=-size*(.3+1.1*t);
  }else if(gl_InstanceID>0){
    gl_Position=vec4(2.,2.,2.,1.);
    gl_PointSize=1.;
    return;
  }
  tint=vec4(emitter.rgb,alpha*smoothstep(.4,.9,sight(origin.xz).g));
  gl_Position=uMVP*vec4(p,1.);
  gl_PointSize=clamp(size*uResolution.y*1.635/gl_Position.w,1.,100.);
}`;
const particleFS = `#version 300 es
precision highp float;
in vec4 tint;
out vec4 color;
void main(){
  float r=length(gl_PointCoord-.5)*2.;
  color=vec4(tint.rgb,tint.a*(1.-smoothstep(0.,1.,r)));
}`;

const terrainVS = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 tint;
layout(location=3) in vec4 biome;
layout(location=4) in vec2 frostShore;
layout(location=5) in vec3 river;
uniform mat4 uMVP;
out vec3 P;
out vec3 N;
out vec4 base;
out vec4 climate;
out float snowBias, shore, bank;
${sight}
void main(){
  bank=river.x;
  // Unknown country lies flat, so its mountains can't be read from their outline.
  P=vec3(position.x,mix(${SEA}.0,position.y,smoothstep(.22,.62,sight(position.xz).r)),position.z); N=normal; base=tint; climate=biome; snowBias=frostShore.x; shore=frostShore.y;
  gl_Position=uMVP*vec4(P,1.);
}`;

const terrainFS = `#version 300 es
precision highp float;
in vec3 P;
in vec3 N;
in vec4 base;
in vec4 climate;
in float snowBias, shore, bank;
uniform float uTime;
uniform sampler2D uNoise, uInk, uMask;
uniform highp usampler2D uRealms;
uniform vec4 uMuster;
uniform vec4 uHoverMuster;
uniform vec4 uHoverRect;
uniform float uLineScale;
${shadows}
out vec4 color;
${atmosphere}

// One integer texel per tile. Distances use continuous world coordinates,
// not a mipmapped image, so the frontier stays sharp at either zoom extreme.
vec3 kingdom(vec3 ground, vec2 uv) {
  ivec2 dims=textureSize(uRealms,0);
  vec2 cell=uv*vec2(dims);
  vec2 px=max(vec2(.00001),sqrt(dFdx(cell)*dFdx(cell)+dFdy(cell)*dFdy(cell)));
  float coastalPixel=clamp(length(vec2(dFdx(shore),dFdy(shore)))*uLineScale,.75,3.9);
  uvec4 realm=texelFetch(uRealms,clamp(ivec2(cell),ivec2(0),dims-1),0);
  if(realm.a==0u) return ground;
  bool player=(realm.a&512u)!=0u;
  vec3 dye=vec3(realm.rgb)/255.;
  vec3 ribbon=dye*(.84/max(.36,max(dye.r,max(dye.g,dye.b))));
  vec2 f=fract(cell);
  vec4 sides=vec4(f.y,1.-f.x,1.-f.y,f.x);
  vec4 scale=clamp(px.yxyx*uLineScale,vec4(.005),vec4(.026));
  vec4 d=sides/scale;
  vec4 edge=mix(vec4(100.),d,notEqual(realm.aaaa&uvec4(1,2,4,8),uvec4(0)));
  vec4 elbow=mix(vec4(100.),max(d,d.yzwx),notEqual(realm.aaaa&uvec4(16,32,64,128),uvec4(0)));
  vec4 band=min(edge,elbow);
  float dist=min(min(band.x,band.y),min(band.z,band.w));
  // Where the waterline cuts into the last land tile, turn the ribbon inland
  // with the beach instead of losing the outside of the kingdom under water.
  if(shore<30.) dist=min(dist,max(shore,0.)/coastalPixel);
  float width=player?5.4:4.1;
  float wash=1.-smoothstep(width,width+10.,dist);
  vec3 result=mix(ground,dye,(player?.16:.10)+.34*wash);
  vec3 gilt=player?vec3(.98,.80,.43):mix(ribbon,vec3(1.,.96,.84),.22);
  vec3 line=mix(vec3(.083,.064,.052),gilt,smoothstep(1.,1.75,dist));
  line=mix(line,ribbon,smoothstep(width*.58,width*.73,dist));
  line=mix(line,vec3(.10,.082,.07),smoothstep(width-.9,width,dist));
  return mix(result,line,.97*(1.-smoothstep(width-.10,width+.55,dist)));
}

void main(){
  vec2 p=P.xz, uv=p/uSize;
  vec4 field=texture(uNoise,p/35600.);
  vec2 q=mat2(.8,.6,-.6,.8)*p;
  vec4 broad=texture(uNoise,(q+field.rg*69.)/10880.);
  vec4 grit=texture(uNoise,(p+broad.rg*18.)/2430.);
  vec4 sand=texture(uNoise,(q+grit.ba*3.)/642.);
  vec4 fleck=texture(uNoise,(p+sand.xz*1.2)/260.);
  float grain=dot(vec3(broad.x,grit.y,sand.z)-.5,vec3(.19,.14,.13))+(fleck.x-.5)*.073;
  float rock=climate.x, dunes=climate.y, waste=climate.z, fen=climate.w;
  vec3 face=normalize(cross(dFdx(P),dFdy(P)));
  float coast=1.-smoothstep(6.,23.,shore);
  float summit=rock*smoothstep(70.,132.,P.y);
  vec3 normal=normalize(mix(normalize(N),face,.05+.06*rock+.39*coast+.23*summit));
  float slope=1.-max(0.,normal.y);
  float strand=1.-smoothstep(3.,16.,P.y);
  float stone=smoothstep(.085,.35,slope+.105*rock+.29*grain);
  float cliff=smoothstep(.060,.26,slope)*coast;
  vec2 rough=(grit.rg-.5)*.37+(sand.ba-.5)*.39+(fleck.ag-.5)*.23;
  normal=normalize(normal+vec3(rough.x,0.,rough.y)*(.19+.34*stone));

  // Broad changes of soil and pasture, with fine grain reserved for rock faces.
  float meadow=smoothstep(.38,.61,field.g*.53+broad.b*.28+grit.g*.11+sand.a*.08);
  float tufts=smoothstep(.53,.73,broad.a*.35+grit.b*.35+sand.b*.20+fleck.r*.10);
  vec3 albedo=base.rgb*(1.+grain*.66);
  albedo+=vec3(-.115,.024,-.040)*(meadow-.4)*(1.-max(rock,dunes));
  albedo+=vec3(.075,.059,.034)*tufts*(.65+.7*fleck.b);
  albedo=mix(albedo,vec3(.80,.68,.48)+grain*.3,strand*(1.-stone)*.77);
  // Use vertical texture projections on escarpments so cracks don't stretch
  // with the top-down grass and road layers. Skip 2 texture fetches on flat soil/grass.
  float rockMix=max(stone*(.91-.41*waste),cliff);
  if(rockMix>.004){
    vec2 wall=vec2(P.y+grit.a*1.6+broad.a*7.,P.y*.18);
    vec4 bedding=mix(texture(uNoise,vec2(p.y+wall.y,wall.x)/vec2(2120.,830.)),
                     texture(uNoise,vec2(p.x-wall.y,wall.x)/vec2(2120.,830.)),face.z*face.z);
    float crevice=1.-smoothstep(.01,.11,abs(grit.a*.56+bedding.g*.44-.5));
    vec3 granite=mix(vec3(.32,.325,.36),vec3(.60,.575,.53),bedding.b*.52+grit.b*.48);
    granite*=1.+grain*.62-.18*crevice+.26*(bedding.a-.5);
    granite*=mix(vec3(1.),vec3(.63,.70,.81),summit);
    granite+=cliff*(vec3(.026,.045,.070)+.22*(bedding.r-.5)+.13*(bedding.g-.5));
    albedo=mix(albedo,granite,rockMix);
  }
  float frost=smoothstep(76.,112.,P.y+snowBias*47.+grain*75.);
  frost*=smoothstep(.48,.87,normal.y+grain*.28)*snowBias;
  albedo=mix(albedo,vec3(.81,.84,.89)+grain*.32,clamp(frost*1.23,0.,1.));
  // Winter snow lies thick on level ground and leaves steep faces and tufts bare.
  float cover=smoothstep(.26,.70,winter(p).x+grain*1.5-.06*tufts)*smoothstep(.50,.84,normal.y+grain*.4)*(1.-.75*coast);
  albedo=mix(albedo,vec3(.74,.78,.84)+grain*.40,cover*.86);

  float ripple=sin(p.y*.97+p.x*.33+broad.g*14.+grit.b*2.);
  albedo*=1.+dunes*ripple*.023*(1.-smoothstep(.7,2.,fwidth(p.y)));
  float peat=field.b*.52+broad.g*.40+grit.g*.08;
  float pool=smoothstep(.56,.68,peat)*smoothstep(.46,.87,fen)*(1.-cover*.8);
  albedo=mix(albedo,vec3(.17,.29,.26)+grain*.2,pool);
  normal=mix(normal,vec3(0.,1.,0.),pool);
  float seam=(1.-smoothstep(.006,.047,abs(grit.a-.5+grain*.23)))*smoothstep(.37,.85,waste)*smoothstep(.37,.72,broad.r);
  albedo*=1.-.17*seam;
  float damp=1.-smoothstep(2.,7.,P.y);
  vec3 gravel=mix(vec3(.29,.233,.178),vec3(.45,.428,.37),smoothstep(.37,.56,sand.b));
  albedo=mix(albedo,gravel+grain,bank*(.3+.7*(1.-smoothstep(3.,16.,P.y))));
  albedo*=1.-damp*.21;
  float diffuse=max(0.,dot(normal,sun));
  float cloud=cloudCover(p,field.rg,uTime);
  float visibility=shadow(P);
  vec3 light=daylight(normal,diffuse*(1.-cloud*.21)*visibility);
  vec3 lit=albedo*light*base.a;
  lit*=1.+.075*(fleck.x-.5)+.065*(sand.z-.5);
  float spec=pow(max(0.,dot(normal,normalize(sun+normalize(uEye-P)))),26.);
  lit+=vec3(.92,.88,.77)*spec*visibility*(.012+pool*.15+damp*.08+frost*.032);
  lit+=vec3(.49,.14,.04)*seam*smoothstep(.64,.93,broad.r);

  // Premultiplied ink keeps dark edges clean through mipmapping.
  vec4 ink=texture(uInk,uv);
  ink*=smoothstep(1.,12.,shore)*(1.-.63*cliff);
  lit=lit*(1.-ink.a)+ink.rgb*(.54+.26*visibility+.28*diffuse*visibility);
  vec3 mark=texture(uMask,vec2(uv.x,uv.y*.5)).rgb*(1.-coast);
  // Grey in the mask is land the selected host can't reach this turn.
  float beyond=min(mark.r,min(mark.g,mark.b));
  mark-=beyond;
  lit=mix(lit,vec3(dot(lit,vec3(.3,.59,.11)))*.42,beyond);
  vec2 hoverCell=uv*vec2(textureSize(uRealms,0));
  float inHover=(uHoverRect.z>0.&&hoverCell.x>=uHoverRect.x&&hoverCell.x<uHoverRect.x+uHoverRect.z&&hoverCell.y>=uHoverRect.y&&hoverCell.y<uHoverRect.y+uHoverRect.w)?1.:0.;
  vec2 hLocal=(hoverCell-uHoverRect.xy)/max(uHoverRect.zw,vec2(1.));
  float hEdge=inHover*smoothstep(.42,.49,max(abs(hLocal.x-.5),abs(hLocal.y-.5)));
  float hover=inHover*(1.-coast);
  lit=mix(lit,vec3(.79,.33,.22),mark.r*.71);
  lit=mix(lit,vec3(.92,.80,.53),mark.g*.65);
  lit=mix(lit,vec3(.95,.82,.56),mark.b*.86);
  lit+=vec3(.13,.11,.07)*hover+vec3(.32,.25,.13)*hEdge*(1.-coast);
  lit=kingdom(lit,uv);
  if(uMuster.z>0.){
    float radius=length((p-uMuster.xy)/uMuster.zw);
    float aa=max(.018,fwidth(radius));
    float ring=1.-smoothstep(0.,aa*1.6,abs(radius-1.));
    lit=mix(lit,vec3(.99,.80,.43),.10*(1.-smoothstep(.90,1.,radius))+.76*ring);
  }
  if(uHoverMuster.z>0.){
    float hRad=length((p-uHoverMuster.xy)/uHoverMuster.zw);
    float hAa=max(.020,fwidth(hRad));
    float hRing=1.-smoothstep(0.,hAa*1.9,abs(hRad-1.));
    float pulse=.84+.16*sin(uTime*5.5);
    lit=mix(lit,vec3(1.,.92,.68),(.14*(1.-smoothstep(.82,1.,hRad))+.82*hRing)*pulse);
  }
  color=vec4(haze(lit,P),1.);
}`;

const waterVS = `#version 300 es
layout(location=0) in vec3 position;
layout(location=5) in vec3 river;
uniform mat4 uMVP;
uniform vec2 uSize;
out vec3 P;
out float depth, channel;
out vec2 stream;
void main(){
  channel=river.x;
  stream=river.yz;
  depth=${SEA}.0-position.y;
  P=position;
  // Extend only the outermost, deep-water ring out to the far plane.
  if(P.x < -79. || P.x > uSize.x+79.) P.x+=sign(P.x)*44000.;
  if(P.z < -79. || P.z > uSize.y+79.) P.z+=sign(P.z)*44000.;
  // Sea level stays aligned with terrain picking; only the wave normals move.
  P.y=${SEA}.0;
  gl_Position=uMVP*vec4(P,1.);
}`;

const waterFS = `#version 300 es
precision highp float;
uniform sampler2D uNoise, uWaves;
uniform float uTime;
in vec3 P;
in float depth, channel;
in vec2 stream;
out vec4 color;
${atmosphere}
${sunDirection}
void main(){
  vec2 p=mat2(.96,-.28,.28,.96)*P.xz;
  vec4 bed=texture(uNoise,p/28200.);
  vec4 reef=texture(uNoise,(P.xz+bed.rg*84.)/6370.);
  vec3 swell=texture(uWaves,(p+uTime*vec2(2.4,-6.5))/422.).rgb-.5;
  vec2 crossSea=mat2(.77,-.64,.64,.77)*p;
  vec3 chop=texture(uWaves,(crossSea+swell.rg*4.+uTime*vec2(1.1,-3.9))/157.).rgb-.5;
  vec3 ripple=texture(uWaves,(p+chop.rg*1.9-uTime*vec2(1.1,2.4))/64.).rgb-.5;
  float aa=min(fwidth(depth)*.46,.9);
  // stream.x runs downstream and stream.y across it, so long threads of
  // current slide along every bend. Open-water swell dies out in the channel.
  float flow=smoothstep(.04,.62,channel);
  vec4 thread=texture(uNoise,vec2((stream.x-uTime*17.)/5200.,stream.y/900.));
  vec4 riffle=texture(uNoise,vec2((stream.x-uTime*25.)/1500.,(stream.y+thread.r*9.)/520.));
  float braid=thread.g*.58+riffle.b*.42-.5;
  if(depth<0.) discard;
  vec2 gradient=swell.rg*.31+mat2(.77,.64,-.64,.77)*chop.rg*.27+ripple.rg*.26;
  gradient=mix(gradient,vec2(braid,riffle.r-.5)*.34,flow);
  swell*=1.-flow; chop*=1.-flow; ripple*=1.-flow;
  vec3 normal=normalize(vec3(gradient.x,1.,gradient.y));
  vec3 viewDir=normalize(uEye-P);
  vec3 skyGlint=normalize(vec3(-.32,.74,-.60));

  // Refract a mottled, pale seabed through progressively deeper green and blue water.
  float waterDepth=depth*(1.+(reef.r-.5)*.36+(bed.b-.5)*.41)+swell.b*1.8+chop.g;
  float shelf=1.-smoothstep(5.,34.,waterDepth);
  vec3 ocean=mix(vec3(.037,.122,.233),vec3(.060,.247,.350),bed.g);
  ocean=mix(ocean,vec3(.045,.325,.383),1.-smoothstep(12.,41.,waterDepth));
  ocean=mix(ocean,vec3(.072,.418,.373),shelf);
  vec3 bottom=mix(vec3(.20,.48,.395),vec3(.54,.73,.59),reef.g*.53+bed.r*.47);
  float caustic=1.-smoothstep(.008,.085,abs(chop.b+swell.r*.51+ripple.b*.41));
  bottom+=vec3(.19,.22,.16)*caustic*(.66+ripple.b);
  ocean=mix(ocean,bottom,.72*exp(-max(waterDepth,0.)*.115));
  ocean*=.96+dot(gradient,vec2(-.46,-.70))+.13*swell.b;
  ocean*=.77+.23*smoothstep(0.,4.3,depth);

  float fresnel=pow(1.-clamp(dot(normal,viewDir),0.,1.),3.);
  vec3 sky=mix(vec3(.20,.37,.52),vec3(.75,.83,.90),1.-max(0.,reflect(-viewDir,normal).y));
  ocean=mix(ocean,sky,.06+.72*fresnel);
  float crest=smoothstep(.166,.36,-gradient.y+.15*chop.b);
  ocean+=vec3(.26,.37,.42)*crest*(.36+.65*reef.a);
  float shine=max(0.,dot(normal,normalize(skyGlint+viewDir)));
  ocean+=vec3(1.,.95,.80)*(.080*pow(shine,24.)+.72*pow(shine,390.))*(.69+ripple.b);
  float sunGlint=max(0.,dot(normal,normalize(sun+viewDir)));
  ocean+=vec3(1.,.91,.72)*.46*pow(sunGlint,180.);

  // A narrow wet edge persists between the moving, broken lines of surf.
  float lace=clamp(.52+chop.b*.93+ripple.r*.89+swell.b*.42,0.,1.);
  float wave=depth+1.33*swell.b+.71*chop.b+.35*ripple.b;
  float phase=abs(fract((wave+uTime*1.42+reef.b*1.4)/4.8)-.5)*4.8;
  float breaker=1.-smoothstep(.085,.62+aa,phase);
  float surf=breaker*smoothstep(.20,.66,lace)*(1.-smoothstep(2.,11.,depth));
  float lip=1.-smoothstep(.44,2.2+aa,wave);
  float foam=clamp(lip*(.38+.60*lace)+surf*.68,0.,.91);
  // Same water as the sea, a little silted and streaked along the current.
  ocean=mix(ocean,ocean*vec3(.90,.88,.86)+vec3(.012,.010,.004),flow);
  ocean+=vec3(.11,.135,.135)*braid*flow;
  ocean+=vec3(.12,.14,.135)*flow*smoothstep(.12,.30,braid)*(1.-smoothstep(3.,12.,depth));
  float riverLip=(1.-smoothstep(.2,1.5+aa,depth+braid*1.6))*.24;
  foam=mix(foam,riverLip,flow);
  ocean=mix(ocean,vec3(.84,.92,.87),foam);
  // Winter ice: a dull, cracked sheet with drifts of snow blown across it.
  float ice=smoothstep(.36,.56,winter(P.xz).y+(reef.r-.5)*.22);
  if(ice>0.){
    vec4 floe=texture(uNoise,P.xz/6100.), chip=texture(uNoise,P.zx/1500.);
    float drift=smoothstep(.36,.68,floe.g*.72+chip.b*.28);
    vec3 sheet=mix(vec3(.42,.54,.61),vec3(.70,.76,.81),drift)*(.94+.14*chip.r);
    float crack=1.-smoothstep(.003,.016+aa*.02,abs(floe.r*.8+chip.g*.2-.5));
    sheet=mix(sheet,vec3(.15,.25,.33),crack*(.75-.45*drift));
    ocean=mix(ocean,sheet,ice*.95);
  }
  color=vec4(haze(ocean,P),1.);
}`;

const pineVS = `#version 300 es
layout(location=0) in vec4 tree;
layout(location=1) in vec2 tint;
uniform vec3 uRight;
uniform mat4 uMVP;
out vec3 P;
out vec2 uv;
out vec2 color;
void main(){
  uv=vec2(gl_VertexID & 1,(gl_VertexID >> 1) & 1);
  P=tree.xyz+uRight*((uv.x-.5)*tree.w*.84);
  P.y+=(1.-uv.y)*tree.w-1.4;
  uv.x=(uv.x+mod(floor(tree.x+tree.z),4.))*.25;
  color=tint;
  gl_Position=uMVP*vec4(P,1.);
}`;

const pineFS = `#version 300 es
precision highp float;
in vec2 uv;
in vec3 P;
in vec2 color;
uniform sampler2D uPine;
out vec4 fragColor;
${atmosphere}
void main(){
  vec4 pine=texture(uPine,uv);
  if(pine.a<.43 || sight(P.xz).r<.48) discard;
  vec3 col=pine.rgb/pine.a;
  float cap=smoothstep(.21,.52,col.g+.12*(1.-uv.y));
  vec3 needles=mix(vec3(.18,.22,.26),vec3(.82,.86,.91),cap);
  col=mix(col,needles,smoothstep(.18,.90,max(color.y,winter(P.xz).x*.80)));
  fragColor=vec4(haze(col*color.x,P),1.);
}`;

// Upright painted cutouts: only their art plane faces the viewer. The feet,
// formation axes and shadows remain in the same world space as the gate.
const tokenVS = `#version 300 es
layout(location=0) in vec3 foot;
layout(location=1) in vec3 dimensions;
layout(location=2) in vec4 frame;
uniform mat4 uMVP;
uniform vec3 uRight, uUp;
out vec3 P;
out vec2 uv;
void main(){
  vec2 corner=vec2(gl_VertexID&1,(gl_VertexID>>1)&1);
  uv=frame.xy+corner*frame.zw;
  P=foot+uRight*((corner.x-.5)*dimensions.x)+uUp*((dimensions.z-corner.y)*dimensions.y);
  gl_Position=uMVP*vec4(P,1.);
}`;

const tokenFS = `#version 300 es
precision highp float;
uniform sampler2D uTokens;
in vec3 P;
in vec2 uv;
out vec4 fragColor;
${atmosphere}
void main(){
  vec4 tex=texture(uTokens,uv);
  if(tex.a<.20 || sight(P.xz).r<.48) discard;
  fragColor=vec4(haze(tex.rgb/tex.a,P),smoothstep(.18,.72,tex.a));
}`;

function program(gl, vertex, fragment) {
  const prog = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(prog, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  const uniforms = {};
  for (let i = 0; i < gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS); i++) {
    const name = gl.getActiveUniform(prog, i).name;
    uniforms[name] = gl.getUniformLocation(prog, name);
  }
  return { prog, uniforms };
}

// Integer wave vectors make this wind spectrum tile seamlessly. Bake slopes
// and crest height once, then advect the same mipmapped field at three scales.
function waveTexture() {
  const rand = random(17291);
  const waves = new Float32Array(256 * 256 * 3);
  const sine = Float32Array.from({ length: 256 }, (_, i) => Math.sin(i * Math.PI / 128));
  for (let i = 0; i < 36; i++) {
    const angle = (rand() - .5) * 1.88;
    const frequency = 4 * 2 ** (i / 12);
    const dx = Math.round(frequency * Math.sin(angle)), dz = Math.round(frequency * Math.cos(angle));
    const phase = Math.floor(rand() * 256);
    for (let z = 0, n = 0; z < 256; z++) {
      for (let x = 0; x < 256; x++, n += 3) {
        const a = phase + dx * x + dz * z;
        const slope = sine[a & 255] / frequency;
        waves[n] += dx * slope;
        waves[n + 1] += dz * slope;
        waves[n + 2] += sine[(a + 64) & 255];
      }
    }
  }
  return Uint8Array.from(waves, v => clamp(128 + 11 * v, 0, 255));
}

function pineTexture() {
  const tree = canvas(96 * 4, 128), ctx = tree.getContext('2d'), rand = random(4741);
  ctx.lineCap = 'round';
  for (let variant = 0; variant < 4; variant++) {
    const cx = 48 + variant * 96;
    ctx.fillStyle = '#3d3426';
    ctx.fillRect(cx - 2, 5, 5, 123);
    for (let y = 105 - variant * 3; y >= 3; y -= 5 + rand() * 4) {
      for (const side of [-1, 1]) {
        const span = Math.min(41, (4 + y * (.28 + variant * .045)) * (.58 + rand() * .58));
        const drop = span * (.28 + .38 * rand());
        const shade = (side < 0 ? 27 : 1) + rand() * 24 + (108 - y) * .29;
        const base = y - drop * .48 + rand() * 4;
        ctx.fillStyle = '#192e25';
        ctx.beginPath();
        ctx.moveTo(cx - side * 2, base - 3);
        ctx.lineTo(cx + side * span, base + drop);
        ctx.lineTo(cx - side * 3, base + 10);
        ctx.fill();
        for (let i = 0; i < span; i += 1.2) {
          const t = i / span;
          const x = cx + i * side, tip = base + drop * t + rand() * 4;
          const light = shade + rand() * 47 + t * 19;
          ctx.strokeStyle = `rgb(${light * .84 + 4},${light + 23},${light * .56 + 18})`;
          ctx.lineWidth = 1.7 + rand() * 2.8;
          ctx.beginPath();
          ctx.moveTo(x - side * 2, tip - 3 - rand() * 4);
          ctx.lineTo(x + side * (1 + rand() * 4), tip + rand() * 5);
          ctx.stroke();
        }
      }
    }
  }
  return tree;
}

export { program, shadows, shadowVS, shadowFS, landmarkVS, landmarkFS, particleVS, particleFS, pineTexture };

export function mapNoise() {
  const rand = random(89271);
  return Uint8Array.from({ length: 256 * 256 * 4 }, () => rand() * 256);
}

export function createSunBuffer(gl, texture, size) {
  const buffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return buffer;
}

export class Map3D {
  constructor(element) {
    this.canvas = element;
    this.width = 800;
    this.height = 600;
    this.ready = this.hasMesh = false;
    this.heights = new Float32Array(COLS * ROWS);
    this.borders = new Map();
    this.mvp = new Float32Array(16);
    this.tanHalfFov = Math.tan(17 * RAD);
    element.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      this.ready = this.hasMesh = false;
    });
    element.addEventListener('webglcontextrestored', () => {
      const fog = this._fog;
      this._initWebGL();
      if (this.state) this.syncMap(this.state, this.cohorts);
      if (fog) this.syncFog(...fog);
    });
    this._initWebGL();
  }

  _initWebGL() {
    try {
      const gl = this.gl = this.canvas.getContext('webgl2', {
        alpha: false, antialias: true, powerPreference: 'high-performance',
      });
      if (!gl) return;
      this.terrain = program(gl, terrainVS, terrainFS);
      this.water = program(gl, waterVS, waterFS);
      this.pines = program(gl, pineVS, pineFS);
      this.landmarks = program(gl, landmarkVS, landmarkFS);
      this.tokens = program(gl, tokenVS, tokenFS);
      this.tokenVAO = gl.createVertexArray();
      this.tokenVertices = gl.createBuffer();
      this.tokenIndices = gl.createBuffer();
      this.lastCohorts = null;
      this.sun = program(gl, shadowVS, shadowFS);
      this.effects = program(gl, particleVS, particleFS);
      this.buildings = gl.createVertexArray();
      this.emitters = gl.createVertexArray();
      this.buildingData = gl.createBuffer();
      this.buildingIndices = gl.createBuffer();
      this.emitterData = gl.createBuffer();
      this.mesh = gl.createVertexArray();
      this.trees = gl.createVertexArray();
      this.vertices = gl.createBuffer();
      this.treeData = gl.createBuffer();
      this.treeIndices = gl.createBuffer();
      this.landIndices = gl.createBuffer();
      this.waterIndices = gl.createBuffer();
      this.textures = Array.from({ length: 9 }, () => gl.createTexture());
      this.sunBuffer = createSunBuffer(gl, this.textures[5], SHADOW_SIZE);
      this.ink = canvas(INK_W, INK_H);
      this.mask = canvas(MASK_W, MASK_H * 2);
      for (const [slot, format, data] of [[0, gl.RGBA, mapNoise()], [4, gl.RGB, waveTexture()]]) {
        gl.bindTexture(gl.TEXTURE_2D, this.textures[slot]);
        gl.texImage2D(gl.TEXTURE_2D, 0, format, 256, 256, 0, format, gl.UNSIGNED_BYTE, data);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
      const pines = pineTexture();
      this._upload(3, pines);
      const shadow = pines.getContext('2d');
      shadow.globalCompositeOperation = 'source-in';
      shadow.fillStyle = '#182025';
      shadow.fillRect(0, 0, pines.width, pines.height);
      this.pineShadow = pines;
      this.lastMapSig = this.lastFog = null;
      this.ready = true;
    } catch (err) {
      console.warn('WebGL terrain unavailable', err);
      this.ready = false;
    }
  }

  _upload(slot, source) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[slot]);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, slot === 2 ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, slot === 1 || slot === 3 || slot === 6);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    if (slot !== 2) gl.generateMipmap(gl.TEXTURE_2D);
  }

  resize(width, height, dpr) {
    this.width = width;
    this.height = height;
    // Keep the overlay at native DPR; bound terrain fill rate on 4K displays.
    const scale = Math.min(dpr || 1, Math.sqrt(3200000 / (width * height)));
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  syncMap(state, cohorts) {
    this.state = state;
    this.cohorts = cohorts;
    const map = state.map || state;
    const provinces = map.provinces;
    if (!this.ready || !provinces?.length) return;
    // Rebuild relief mesh only when map geometry/biomes change, not on ownership flips.
    const sig = JSON.stringify([map.seed, map.width, map.height,
      provinces.map(p => [p.terrain, p.elevation, !!p.poi, p.structureAnchorId])]);
    const roadSig = provinces.map(p => p.road ? 1 : 0).join('');
    if (this.lastMapSig !== sig) {
      this.worldW = map.width;
      this.worldH = map.height;
      this.dx = (map.width + 160) / (COLS - 1);
      this.dz = (map.height + 160) / (ROWS - 1);
      this.borders.clear();
    this.cols = map.cols;
    this.rows = map.rows;
    this.tileSize = map.tileSize;
      for (const p of provinces) if (!p.isSea) this.borders.set(p.id, tileCorners(p, map.tileSize));
      this._buildRelief(map);
      this.lastMapSig = sig;
      this.lastRoads = roadSig;
      this.lastInk = this.lastMask = this.lastSites = this.lastHomes = this.lastCohorts = null;
    }
    // A new road is only ink on the ground, and trees moved out of its way.
    if (this.lastRoads !== roadSig) {
      this.roads = roadPaths(map);
      this.lastRoads = roadSig;
      this.lastHomes = this.lastInk = null;
    }
    const siteSig = provinces.filter(p => p.poi && p.isStructureAnchor !== false).map(p => {
      const owner = state.nations?.[p.throneClaimedBy || p.ownerId];
      return `${p.id}:${p.poi}:${p.capLevel || ''}:${owner?.color}:${owner?.secondaryColor}`;
    }).join('|');
    const homes = mapHomes(state).sort((a,b) => a.id-b.id);
    const homeSig = homes.map(h => `${h.id}:${h.look}:${Boolean(h.cleared)}:${h.color || ''}`).join('|');
    if (siteSig !== this.lastSites || homeSig !== this.lastHomes) {
      if (siteSig !== this.lastSites) {
        this.poiBatch = buildLandmarks(map, state.nations, (x,z) => this.getElevation(x,z));
      }
      if (homeSig !== this.lastHomes) {
        const previous = this.homeBatch?.sites;
        this.homeBatch = buildHomes(map, homes, (x,z) => this.surfaceHeight(x,z));
        if (this.lastHomes === null || previous.size !== this.homeBatch.sites.size ||
            homes.some(h => !previous.has(h.id))) this._clearHomeTrees(map);
      }
      this._uploadLandmarks(map, siteSig !== this.lastSites);
      this.lastSites = siteSig;
      this.lastHomes = homeSig;
      this.lastInk = null;
    }
    if (this.lastCohorts !== cohorts) {
      this._buildTokens(cohorts);
      this.lastCohorts = cohorts;
      this.lastInk = null;
    }
    const inkSig = state.playerNationId + provinces.map(p => p.ownerId || p.clan).join('|') + state.wilds?.clans?.map(c => c.alive) + provinces.map(p => p.blight?.[0] || '').join('');
    if (inkSig !== this.lastInk) {
      this._bakeInk(map, state);
      this.lastInk = inkSig;
    }
  }

  // `levels` holds UNSEEN, REMEMBERED or VISIBLE for each tile, `frost` 1 for snow, 2 for ice and 3 for both.
  syncFog(levels, frost, cols, rows) {
    if (!this.ready) return false;
    const sig = levels.join('') + frost.join('');
    if (sig === this.lastFog) return false;
    this.lastFog = sig;
    this._fog = [levels, frost, cols, rows];
    const scale = 4, w = cols * scale, h = rows * scale;
    let field = new Float32Array(w * h * 4), next = new Float32Array(w * h * 4);
    for (let y = 0, n = 0; y < h; y++) for (let x = 0; x < w; x++, n += 4) {
      const tile = Math.floor(y / scale) * cols + Math.floor(x / scale), level = levels[tile];
      field[n] = level ? 255 : 0;
      field[n + 1] = level === 2 ? 255 : 0;
      field[n + 2] = frost[tile] & 1 ? 255 : 0;
      field[n + 3] = frost[tile] & 2 ? 255 : 0;
    }
    for (let pass = 0; pass < 4; pass++) {
      const [dx, dy] = pass % 2 ? [0, 1] : [1, 0];
      for (let y = 0, n = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++, n++) {
        let sum = 0;
        for (let k = -2; k <= 2; k++) sum += field[(clamp(y + dy * k, 0, h - 1) * w + clamp(x + dx * k, 0, w - 1)) * 4 + c];
        next[n] = sum / 5;
      }
      [field, next] = [next, field];
    }
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE8);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[8]);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    for (const [key, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, Uint8Array.from(field));
    return true;
  }

  _buildTokens(cohorts) {
    const gl = this.gl;
    const tokens = [...(cohorts?.values() || [])].flat().flatMap(group => group.tokens);
    this.tokenCount = tokens.length;
    if (!tokens.length) return;
    const sprites = [...new Set(tokens.map(t => t.sprite))];
    const count = Math.ceil(Math.sqrt(sprites.length));
    const cell = Math.min(128, Math.floor(gl.getParameter(gl.MAX_TEXTURE_SIZE) / count));
    const side = count * cell, pad = 4;
    const atlas = canvas(side, side), ctx = atlas.getContext('2d');
    const frames = new Map();
    sprites.forEach((sprite, i) => {
      const x = i % count * cell + pad, y = Math.floor(i / count) * cell + pad;
      const size = cell - 2 * pad;
      ctx.drawImage(sprite, x, y, size, size);
      frames.set(sprite, [x/side, y/side, size/side, size/side]);
    });
    this._upload(6, atlas);
    const vertices = new Float32Array(tokens.length * 40);
    const indices = new Uint32Array(tokens.length * 6);
    tokens.forEach(({x,z,sprite,flip,height,baseline}, i) => {
      const width = height * sprite.width / sprite.height;
      const vertex = [x, this.surfaceHeight(x,z) + .35, z,
        flip ? -width : width, height, baseline, ...frames.get(sprite)];
      for (let j = 0; j < 4; j++) vertices.set(vertex, (4*i + j)*10);
      const k = 4*i;
      indices.set([k,k+1,k+2,k+2,k+1,k+3], i*6);
    });
    gl.bindVertexArray(this.tokenVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.tokenVertices);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, i === 2 ? 4 : 3, gl.FLOAT, false, 40, i * 12);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.tokenIndices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }

  _uploadLandmarks(map, rebuildSites) {
    const gl = this.gl;
    const batch = this.poiBatch, homes = this.homeBatch;
    // Keep the static architecture and mutable homes independently cached,
    // but draw them together in both the shadow pass and the main view.
    for (const part of [batch, homes]) {
      if (!Array.isArray(part.vertices)) continue;
      part.vertices = new Float32Array(part.vertices);
      part.particles = new Float32Array(part.particles);
      part.indices = new Uint32Array(part.indices);
    }
    this.sites = batch.sites;
    this.bridges = batch.bridges;
    this.landmarkIndexCount = batch.indices.length + homes.indices.length;
    this.particleCount = (batch.particles.length + homes.particles.length) / 7;
    // Reserve space for discoveries. A cleared camp only replaces the small
    // suffix of each buffer, not the many megabytes of towns and castles.
    const upload = (target, key, b) => {
      const a = batch[key];
      if (rebuildSites || b.byteLength > this.homeCapacity[key]) {
        this.homeCapacity[key] = Math.ceil(b.byteLength * 1.25);
        gl.bufferData(target, a.byteLength + this.homeCapacity[key], gl.STATIC_DRAW);
        if (a.length) gl.bufferSubData(target, 0, a);
      }
      if (b.length) gl.bufferSubData(target, a.byteLength, b);
    };
    if (rebuildSites) this.homeCapacity = {};
    for (const [vao, buffer, key] of [[this.emitters, this.emitterData, 'particles'],
      [this.buildings, this.buildingData, 'vertices']]) {
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      upload(gl.ARRAY_BUFFER, key, homes[key]);
      gl.enableVertexAttribArray(0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buildingIndices);
    const base = batch.vertices.length / 7;
    upload(gl.ELEMENT_ARRAY_BUFFER, 'indices', homes.indices.map(i => base + i));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sunBuffer);
    gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.sun.prog);
    gl.uniform2f(this.sun.uniforms.uSize, map.width, map.height);
    gl.drawElements(gl.TRIANGLES, this.landmarkIndexCount, gl.UNSIGNED_INT, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
  }

  _buildRelief(map) {
    const seed = map.seed | 0;
    const size = map.tileSize, sigma = size * .38;
    const dry = (col, row) => {
      const tile = tileAt(map, col, row);
      return tile && !tile.isSea ? 1 : 0;
    };
    this.roads = roadPaths(map);
    const channels = riverSegments(map);
    const platforms = new Map();
    for (const p of map.provinces) if (p.poi) {
      const anchor = getStructureAnchor(map,p);
      platforms.set(p.id, {...structureCenter(anchor,size), w:anchor.structureW || 1, h:anchor.structureH || 1, elevation:anchor.elevation});
    }
    // Leave a passable verge under each canopy. Only test segments whose
    // bounds overlap the candidate tree's mesh row.
    const roadRows = Array.from({ length: ROWS }, () => []);
    for (const path of this.roads) {
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i];
        const low = Math.floor((Math.min(a.y, b.y) + 80 - 5) / this.dz);
        const high = Math.floor((Math.max(a.y, b.y) + 80 + 5) / this.dz);
        for (let j = Math.max(low, 0); j <= Math.min(high, ROWS - 1); j++) roadRows[j].push([a, b]);
      }
    }
    const verts = new Float32Array(COLS * ROWS * VERTEX_FLOATS);
    const heights = this.heights;
    this.maxHeight = SEA;
    for (let j = 0; j < ROWS; j++) {
      const z = j * this.dz - 80;
      for (let i = 0; i < COLS; i++) {
        const x = i * this.dx - 80, k = j * COLS + i, off = k * VERTEX_FLOATS;
        verts[off] = x;
        verts[off + 2] = z;
        // Interpolate the land mask between cell centres, then perturb just the
        // shore. Inland seas and headlands use the same continuously lit mesh.
        const u = (x + (fractal(x / 66, z / 75, seed) - .5) * size*.32) / size - .5;
        const v = (z + (fractal(x / 74, z / 64, seed + 74) - .5) * size*.32) / size - .5;
        const c = Math.floor(u), row = Math.floor(v);
        const shore = (mix(mix(dry(c, row), dry(c + 1, row), u - c),
          mix(dry(c, row + 1), dry(c + 1, row + 1), u - c), v - row) - .48) * size * 1.25;
        verts[off + 15] = clamp(shore, -32, 32);
        const nearby = channels.get(tileAt(map, Math.floor(x / size), Math.floor(z / size))?.id);
        const river = nearby && riverAt(nearby, x, z, size);
        let bank = 0;
        if (river) {
          bank = 1 - smooth(.24, .52, river.dist);
          // The current carries past the beach before the swell takes over.
          verts[off + 16] = bank * smooth(-46, -6, shore);
          verts[off + 17] = river.along;
          verts[off + 18] = river.across;
        }
        if (shore < -14) {
          const shelf = 81 + 39 * noise(x / 116, z / 123, seed + 107);
          const edge = !i || !j || i === COLS - 1 || j === ROWS - 1;
          verts[off + 1] = heights[k] = SEA - 6.3 - (edge ? 1 : smooth(14, shelf, -shore)) * 39.7;
          continue;
        }
        let total = 0, floor = 0, amp = 0, rock = 0, frost = 0, r = 0, g = 0, b = 0;
        let desert = 0, forest = 0, fen = 0, waste = 0, nearest2 = Infinity;
        let terraceWeight = 0, terraceHeight = 0;
        let gradeWeight = 0, gradeHeight = 0, passable2 = Infinity;
        const wx = x + (noise(x / 99, z / 98, seed + 89) - .5) * 42;
        const wz = z + (noise(x / 94, z / 97, seed + 97) - .5) * 39;
        const col = Math.floor(x / size), r0 = Math.floor(z / size);
        const tile = tileAt(map, col, r0);
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
          const p = tileAt(map, col + dx, r0 + dz);
          if (!p || p.isSea) continue;
          const distance2 = (x - p.x) ** 2 + (z - p.y) ** 2;
          if (p.passable) passable2 = Math.min(passable2, distance2);
          const grade = Math.max(0, 1 - distance2 / (size*size*1.96)) ** 3;
          gradeWeight += grade;
          gradeHeight += p.elevation * grade;
          if (p.poi) {
            // Grade the approach across the grid seam, not just inside the
            // tile. Otherwise an adjacent ridge can hide the gate behind a lip.
            const distance = Math.sqrt(distance2);
            const influence = 1 - smooth(.38, .76, distance / size);
            terraceWeight += influence;
            terraceHeight += p.elevation * influence;
          }
          const d2 = (wx - p.x) ** 2 + (wz - p.y) ** 2;
          if (d2 > sigma * sigma * 15) continue;
          nearest2 = Math.min(nearest2, distance2);
          const w = Math.exp(-d2 / (2 * sigma * sigma));
          const prof = BIOMES[p.terrain];
          total += w;
          floor += prof[0] * w;
          amp += prof[1] * w;
          r += prof[2] * w;
          g += prof[3] * w;
          b += prof[4] * w;
          rock += prof[5] * w;
          frost += prof[6] * w;
          if (p.terrain === 'forest') forest += w;
          if (p.terrain === 'desert') desert += w;
          if (p.terrain === 'swamp') fen += w;
          if (p.terrain === 'wastes') waste += w;
        }
        if (!total) { total = 1; floor = 14; amp = 32; r = 100; g = 102; b = 78; }
        rock /= total;
        forest /= total;
        desert /= total;
        const hills = fractal(x / 145, z / 152, seed + 317);
        const spine = fractal((x + z * .63) / 118 + hills * 1.63, (z - x * .63) / 206, seed + 521, true);
        const grit = noise(x / 23, z / 22, seed + 99);
        const wind = noise(x / 136, z / 186, seed + 817);
        const dune = z * .09 + x * .034 + hills * 7.8 + wind * 9.4;
        const calm = smooth(19, 66, Math.sqrt(nearest2));
        let relief = mix(hills, spine, rock * .84) + (grit - .5) * (rock * .11 + forest * .095);
        relief += desert * (.15 + .08 * wind) * (Math.sin(dune) - .27 * Math.sin(2 * dune));
        let h = (floor + amp * mix(.39, relief, .29 + .71 * calm)) / total;
        const radius = Math.sqrt(nearest2) / size;
        if (tile?.terrain === 'peak') {
          const ridge = 1 - smooth(.015, .59, radius);
          const spur = Math.abs(noise(x/38,z/61,seed+284)-.47);
          h += ridge * (tile.elevation * .48 + 115*(spine-.35) + 36*(grit-.5) - 57*spur);
        } else if (tile?.passable && !tile.poi) {
          h = mix(h, tile.elevation, .55 * (1 - smooth(.10, .37, radius)));
        }
        // Keep passable grid seams visible from a grazing angle. Dampen the
        // high-frequency relief at borders, not the jagged peaks in between.
        const seam = Math.min(Math.abs(x/size - Math.round(x/size)), Math.abs(z/size - Math.round(z/size)));
        if (gradeWeight) {
          const verge = (1 - smooth(.09,.34,seam)) * (1 - smooth(.71,.97,Math.sqrt(passable2)/size));
          h = mix(h, gradeHeight / gradeWeight, .72 * verge);
        }
        if (terraceWeight) h = mix(h, terraceHeight / terraceWeight, Math.min(1, terraceWeight));
        // Grade a saddle only where a tall foreground ridge would obscure a
        // landmark and its forecourt from the low camera south of the map.
        let approach = Infinity;
        const ridgeWeight = smooth(58, 80, h);
        if (ridgeWeight && tile?.terrain !== 'peak') {
          for (let dz = 0; dz <= 2; dz++) for (let dx = -1; dx <= 1; dx++) {
            const site = tileAt(map, col + dx, r0 - dz);
            if (!site?.poi || z <= site.y) continue;
            const distance = Math.hypot(x - site.x, z - site.y);
            const flank = Math.abs(x - site.x) / (size * .25 + (z - site.y) * .38);
            const fringe = Math.max(smooth(1.44, 2.25, distance / size), smooth(.59, 1.22, flank));
            const limit = site.elevation + .26 * Math.max(0, distance - size * .36);
            approach = Math.min(approach, mix(limit, h + 32, fringe));
          }
          if (h > approach) h = mix(h, approach, .84 * ridgeWeight);
        }
        const cliff = smooth(.31, .59, hills + rock * .26);
        const coast = mix(smooth(0, 44, shore), smooth(-4, 13, shore), cliff);
        h = shore > 0 ? mix(SEA + .3, h, coast) : SEA + shore * .45;
        if (tile?.poi) {
          const pad = platforms.get(tile.id);
          const edge = Math.max(Math.abs(x-pad.x)/(size*pad.w), Math.abs(z-pad.y)/(size*pad.h));
          h = mix(h, pad.elevation, 1-smooth(.34,.50,edge));
        }
        if (bank) {
          const run = river.dist + (grit-.5)*.084 + (hills-.5)*.12;
          const bed = mix(-12,13,smooth(.082,.32,run));
          h = mix(h,bed,bank*smooth(-22,-4,shore));
        }
        this.maxHeight = Math.max(this.maxHeight, h);
        verts[off + 1] = heights[k] = h;
        const tone = (.88 + hills * .23 + grit * .023) / (255 * total);
        verts[off + 6] = r * tone;
        verts[off + 7] = g * tone;
        verts[off + 8] = b * tone;
        verts[off + 10] = rock;
        verts[off + 11] = desert;
        verts[off + 12] = waste / total;
        verts[off + 13] = fen / total;
        verts[off + 14] = frost / total;
        // The spare normal component stores canopy density until the normals pass.
        const grove = smooth(.46, .71, noise(x / 98, z / 99, seed + 215));
        const canopy = forest + grove * (.18 * frost / total + .080 * (1 - desert - waste / total));
        const clear = tile?.poi || tile?.isBridge || tile?.isRiver ? 0 : calm;
        verts[off + 4] = canopy * clear * smooth(8, 26, shore) * mix(1, smooth(0, 26, approach - h), ridgeWeight);
      }
    }

    const land = [], water = [], trees = [];
    const sunSlope = SUN[2] / -SUN[0] * this.dx / this.dz;
    const rowCount = STRIPS * (ROWS - 1);
    const landRows = this.landRows = new Uint32Array(rowCount + 1);
    const waterRows = this.waterRows = new Uint32Array(rowCount + 1);
    const treeRows = this.treeRows = new Uint32Array(rowCount + 1);
    const rand = random(seed ^ 0xd71);
    // Each vertical strip stores contiguous rows so a close camera can skip
    // off-screen columns and rows without changing the geometry used for picking.
    for (let row = 0; row < rowCount; row++) {
      const j = row % (ROWS - 1);
      const first = Math.floor(row / (ROWS - 1)) * STRIP_WIDTH;
      const end = Math.min(first + STRIP_WIDTH, COLS - 1);
      landRows[row] = land.length;
      waterRows[row] = water.length;
      treeRows[row] = trees.length;
      for (let i = first; i < end; i++) {
        const k = j * COLS + i, l = k + COLS, off = k * VERTEX_FLOATS;
        const h = heights[k];
        if (Math.min(h, heights[k + 1], heights[l], heights[l + 1]) <= SEA) {
          // Matching edge vertices prevent single-sample cracks between rows.
          water.push(k, l, k + 1, k + 1, l, l + 1);
        }
        if (Math.max(h, heights[k + 1], heights[l], heights[l + 1]) >= SEA)
          land.push(k, l, k + 1, k + 1, l, l + 1);
        if (!i || !j || h < SEA - 10) continue;
        const density = verts[off + 4];
        const nx = (heights[k - 1] - heights[k + 1]) / (2 * this.dx);
        const nz = (heights[k - COLS] - heights[l]) / (2 * this.dz);
        const normalScale = 1 / Math.hypot(nx, 1, nz);
        verts[off + 3] = nx * normalScale;
        verts[off + 4] = normalScale;
        verts[off + 5] = nz * normalScale;
        let shade = 0;
        for (let step = 1; step <= Math.min(10, i); step++) {
          const dz = Math.round(step * sunSlope);
          if (j + dz >= ROWS) break;
          const ridge = heights[k - step + dz * COLS] - h;
          shade = Math.max(shade, ridge / (step * this.dx) - SUN[1] / -SUN[0]);
        }
        const valley = (heights[k - 1] + heights[k + 1] + heights[k - COLS] + heights[l]) * .25 - h;
        const ao = 1 - smooth(0, 1.3, shade) * .21 - smooth(-3, 12, valley) * .14;
        verts[off + 9] = ao;
        if (density < .02) continue;
        const x = verts[off], z = verts[off + 2];
        const cluster = smooth(.45, .63, noise(x / 56, z / 56, seed + 839));
        const count = Math.floor(density * cluster * this.dx * this.dz / 31 + rand());
        for (let n = 0; n < count; n++) {
          const tx = x + rand() * this.dx, tz = z + rand() * this.dz, ty = this.getElevation(tx, tz);
          const height = 12 + rand() * 14;
          const shade = (.83 + rand() * .39) * ao;
          if (ty < SEA + 3 || roadRows[j].some(([a, b]) => distanceSq(tx, tz, a, b) < 25)) continue;
          if (Math.abs(tx/size - Math.round(tx/size)) < .043 ||
              Math.abs(tz/size - Math.round(tz/size)) < .043) continue;
          trees.push(tx, ty, tz, height, shade, verts[off + 14]);
        }
      }
    }
    landRows[rowCount] = land.length;
    waterRows[rowCount] = water.length;
    treeRows[rowCount] = trees.length;
    const gl = this.gl;
    gl.bindVertexArray(this.mesh);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertices);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    let offset = 0;
    [3, 3, 4, 4, 2, 3].forEach((size, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, VERTEX_FLOATS * 4, offset);
      offset += size * 4;
    });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.landIndices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(land), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.waterIndices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(water), gl.STATIC_DRAW);
    this.treeInstances = new Float32Array(trees);
    gl.bindVertexArray(this.trees);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.treeData);
    // Batch quads into one indexed mesh. Some software GL drivers emulate each
    // instanced triangle strip with an individual draw call.
    const treeVertices = new Float32Array(trees.length * 4);
    for (let i = 0; i < trees.length; i += 6) {
      const vertex = i / 6 * 4;
      const tree = this.treeInstances.subarray(i, i + 6);
      for (let q = 0; q < 4; q++) treeVertices.set(tree, (vertex + q) * 6);
    }
    gl.bufferData(gl.ARRAY_BUFFER, treeVertices, gl.STATIC_DRAW);
    for (const i of [0, 1]) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, i ? 2 : 4, gl.FLOAT, false, 24, i * 16);
    }
    gl.bindVertexArray(null);
    this.hasMesh = true;
  }

  _clearHomeTrees(map) {
    // Leave the strip offsets and vertex buffer intact. Empty triangles are
    // reversible if a tile drops out of the player's known list.
    const gl = this.gl, trees = this.treeInstances, size = map.tileSize;
    const indices = new Uint32Array(trees.length);
    this.hiddenTrees = new Uint8Array(trees.length / 6);
    const roads = new Map();
    for (const path of this.roads) for (const id of path.ends) roads.set(id, [...roads.get(id) || [], path]);
    const onRoad = (tile, x, z) => tile?.road && roads.get(tile.id)?.some(path =>
      path.some((b, k) => k && distanceSq(x, z, path[k - 1], b) < 25));
    for (let i = 0; i < trees.length; i += 6) {
      const tile = tileAt(map, Math.floor(trees[i]/size), Math.floor(trees[i+2]/size));
      if (this.homeBatch.sites.has(tile?.id) || onRoad(tile, trees[i], trees[i+2])) {
        this.hiddenTrees[i/6] = 1;
        continue;
      }
      const v = i / 6 * 4;
      indices.set([v, v+1, v+2, v+2, v+1, v+3], i);
    }
    gl.bindVertexArray(this.trees);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.treeIndices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }

  /** Ground a great power has changed: cracked and burning, or grown over with briars. */
  _inkBlight(ctx, p, stroke) {
    const corners = this.borders.get(p.id), fire = p.blight === 'fire';
    if (!corners) return;
    const xs = corners.map(c => c.x), zs = corners.map(c => c.y);
    const x0 = Math.min(...xs), z0 = Math.min(...zs), w = Math.max(...xs) - x0, h = Math.max(...zs) - z0;
    const roll = n => { const v = Math.sin((p.id + 1) * 12.9898 + n * 78.233) * 43758.5453; return v - Math.floor(v); };
    ctx.save();
    trace(ctx,corners);
    ctx.globalAlpha = fire ? .6 : .5;
    ctx.fillStyle = fire ? '#1d0d09' : '#142a12';
    ctx.fill();
    ctx.clip();
    for (let i=0; i<(fire ? 5 : 9); i++) {
      let x = x0 + roll(i) * w, z = z0 + roll(i + 20) * h, turn = roll(i + 40) * 6.28;
      const path = [{x, y: z}];
      for (let k=0; k<4; k++) {
        turn += (roll(i * 7 + k + 60) - .5) * (fire ? 1.9 : 2.6);
        x += Math.cos(turn) * w * .13;
        z += Math.sin(turn) * w * .13;
        path.push({x, y: z});
      }
      trace(ctx,path,false);
      if (fire) {
        stroke('#c4310c',5.5,.45);
        stroke('#ff9a3c',1.8,.85);
      } else {
        stroke('#0b160a',5,.7);
        stroke(i % 3 ? '#4d7434' : '#7c8f4a',2,.8);
      }
    }
    ctx.restore();
  }

  _bakeInk(map, state) {
    const ctx = this.ink.getContext('2d');
    ctx.setTransform(INK_W / map.width, 0, 0, INK_H / map.height, 0, 0);
    ctx.clearRect(0, 0, map.width, map.height);
    ctx.lineCap = ctx.lineJoin = 'round';
    const stroke = (color, width, alpha = 1) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.globalAlpha = alpha;
      ctx.stroke();
      ctx.globalAlpha = 1;
    };
    const trees = this.treeInstances;
    ctx.save();
    ctx.globalAlpha = .38;
    for (let i = 0; i < trees.length; i += 6) {
      if (this.hiddenTrees[i/6]) continue;
      const x = trees[i], z = trees[i + 2], size = trees[i + 3];
      const variant = Math.floor(x + z) % 4;
      ctx.setTransform(INK_W / map.width, 0, 0, INK_H / map.height, 0, 0);
      ctx.transform(-Math.sin(SHADOW_AZIMUTH), Math.cos(SHADOW_AZIMUTH), SUN[0]/SUN[1], SUN[2]/SUN[1], x, z);
      ctx.drawImage(this.pineShadow, variant * 96, 0, 96, 128, -size * .42, -size, size * .84, size);
    }
    ctx.restore();
    for (const path of this.roads) {
      trace(ctx, path, false);
      stroke('#503b29', 4.6, .32);
      stroke('#ac7748', 3.0, .77);
      stroke('#f2d19a', 1.45, .74);
    }
    for (const {x,y,radius} of [...this.sites.values(), ...this.homeBatch.sites.values()]) {
      const r = radius * 1.36;
      const shadow = ctx.createRadialGradient(x,y,0,x,y,r);
      shadow.addColorStop(0, 'rgba(30,22,18,.86)');
      shadow.addColorStop(.53, 'rgba(36,26,18,.58)');
      shadow.addColorStop(.76, 'rgba(66,47,29,.26)');
      shadow.addColorStop(1, 'rgba(77,55,32,0)');
      ctx.fillStyle = shadow;
      ctx.fillRect(x-r, y-r, 2*r, 2*r);
    }
    for (const groups of this.cohorts?.values() || []) for (const group of groups) {
      for (const {x, z, height, banner} of group.tokens) {
        if (banner) continue;
        const r = height * .37;
        const contact = ctx.createRadialGradient(x,z,0,x,z,r);
        contact.addColorStop(0, 'rgba(15,12,10,.81)');
        contact.addColorStop(.64, 'rgba(19,16,13,.38)');
        contact.addColorStop(1, 'rgba(19,16,13,0)');
        ctx.fillStyle = contact;
        ctx.fillRect(x-r,z-r,r*2,r*2);
        ctx.fillStyle = 'rgba(18,15,15,.25)';
        ctx.beginPath();
        ctx.ellipse(x - SUN[0]*r, z - SUN[2]*r, r*1.18, r*.51, SHADOW_AZIMUTH, 0, 2*Math.PI);
        ctx.fill();
      }
    }
    for (const p of map.provinces) if (p.blight) this._inkBlight(ctx,p,stroke);
    // Land held by a warlord's men: a wash of his colour inside a dashed line.
    for (const p of map.provinces) {
      const clan = !p.ownerId && livingClan(state,p.clan);
      if (!clan) continue;
      const corners = this.borders.get(p.id);
      trace(ctx,corners);
      ctx.globalAlpha = .2;
      ctx.fillStyle = clan.color;
      ctx.fill();
      for (let i=0; i<4; i++) {
        const q = tileAt(map,p.col+[0,1,0,-1][i],p.row+[-1,0,1,0][i]);
        if (q && !q.ownerId && q.clan === p.clan) continue;
        trace(ctx,[corners[i],corners[(i+1)%4]],false);
        stroke('#17110d',6.6,.6);
        ctx.setLineDash([12,11]);
        stroke(clan.color,4.2,1);
        ctx.setLineDash([]);
      }
    }
    const realms = new Uint16Array(map.cols * map.rows * 4);
    for (const p of map.provinces) {
      if (p.isSea) continue;
      const nationId = p.ownerId;
      const owner = Array.isArray(state.nations) ? state.nations.find(n => n.id === nationId) : state.nations?.[nationId];
      const corners = this.borders.get(p.id);
      for (let i=0; i<4; i++) {
        const q = tileAt(map,p.col+[0,1,0,-1][i],p.row+[-1,0,1,0][i]);
        if (q && !q.isSea && (q.id < p.id || (p.structureAnchorId != null && p.structureAnchorId === q.structureAnchorId))) continue;
        trace(ctx,[corners[i],corners[(i+1)%4]],false);
        const divider = q && !q.isSea && p.zoneId !== q.zoneId;
        if (divider) stroke('#ead9aa',4,.28);
        stroke('#281e16',divider ? 2.6 : 1.34,divider ? .62 : owner ? .26 : .42);
      }
      if (owner) {
        const rgb = parseInt((owner.color || '#945443').slice(1), 16);
        const flags = frontierMask(map,p) | (nationId === state.playerNationId ? 512 : 256);
        realms.set([rgb >> 16, rgb >> 8 & 255, rgb & 255, flags], (p.row * map.cols + p.col)*4);
      }
    }
    this._upload(1, this.ink);
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[7]);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16UI, map.cols, map.rows, 0, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, realms);
  }

  updateHighlights(provinces, { selectedId, friendlyIds = [], hostileIds = [], crossings = [] }) {
    if (!this.ready) return;
    // Zero-allocation fast-path when highlight inputs are unchanged by reference
    const prev = this._lastHighlightRefs;
    if (prev && prev.selectedId === selectedId && prev.friendlyIds === friendlyIds &&
        prev.hostileIds === hostileIds && prev.crossings === crossings &&
        prev.fSize === (friendlyIds.size ?? friendlyIds.length) &&
        prev.hSize === (hostileIds.size ?? hostileIds.length) &&
        prev.cLen === crossings.length && this.lastMask) {
      return;
    }
    this._lastHighlightRefs = {
      selectedId, friendlyIds, hostileIds, crossings,
      fSize: friendlyIds.size ?? friendlyIds.length,
      hSize: hostileIds.size ?? hostileIds.length,
      cLen: crossings.length,
    };
    const sig = `${selectedId}|${[...friendlyIds]}|${[...hostileIds]}|${crossings.map(s => s.special)}`;
    if (sig === this.lastMask) return;
    this.lastMask = sig;
    const ctx = this.mask.getContext('2d');
    ctx.resetTransform();
    const reach = new Set([...friendlyIds, ...hostileIds]);
    ctx.fillStyle = reach.size ? '#808080' : 'black';
    ctx.fillRect(0, 0, MASK_W, MASK_H);
    ctx.scale(MASK_W / this.worldW, MASK_H / this.worldH);
    ctx.lineJoin = 'round';
    const mark = (id, color, width, wash = .05) => {
      const poly = this.borders.get(id);
      if (!poly?.length) return;
      ctx.save();
      trace(ctx, poly);
      ctx.clip();
      ctx.fillStyle = ctx.strokeStyle = color;
      ctx.globalAlpha = wash;
      ctx.fill();
      ctx.globalAlpha = .16;
      ctx.lineWidth = width * 1.75;
      ctx.stroke();
      ctx.globalAlpha = .88;
      ctx.lineWidth = width;
      ctx.stroke();
      ctx.restore();
    };
    if (reach.size) {
      reach.add(selectedId);
      ctx.save();
      ctx.beginPath();
      for (const id of reach) addPoly(ctx, this.borders.get(id));
      ctx.fillStyle = 'black';
      ctx.fill();
      ctx.clip();
      ctx.fillStyle = '#00ff00';
      ctx.globalAlpha = .1;
      ctx.fill();
      // Stroking only the tiles just outside leaves one clean line around the whole reach.
      ctx.strokeStyle = '#00ff00';
      ctx.globalAlpha = 1;
      ctx.lineWidth = 9;
      const { cols, rows } = this;
      const rim = new Set();
      for (const id of reach) {
        const col = id % cols, row = Math.floor(id / cols);
        for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++) {
          for (let c = Math.max(0, col - 1); c <= Math.min(cols - 1, col + 1); c++) {
            if (!reach.has(r * cols + c)) rim.add(r * cols + c);
          }
        }
      }
      for (const id of rim) {
        ctx.beginPath();
        addPoly(ctx, this.borders.get(id) || tileCorners(provinces[id], this.tileSize));
        ctx.stroke();
      }
      ctx.restore();
    }
    for (const id of hostileIds) mark(id, '#ff0000', 4, .2);
    for (const {id,passable,special} of crossings) {
      if (reach.size && passable && !special) continue;
      mark(id, !passable ? '#c00000' : special ? '#007fdf' : '#00f060', 3.2, .09);
    }
    mark(selectedId, '#0000ff', 6, .035);
    this._upload(2, this.mask);
  }

  getElevation(x, z) {
    if (!this.dx) return SEA;
    const gx = (x + 80) / this.dx, gz = (z + 80) / this.dz;
    const i = Math.floor(gx), j = Math.floor(gz);
    if (i < 0 || j < 0 || i >= COLS - 1 || j >= ROWS - 1) return SEA - 46;
    const u = gx - i, v = gz - j, k = j * COLS + i, h = this.heights;
    // The index buffer splits every cell along u+v=1, not a bilinear patch.
    return u + v <= 1
      ? h[k] * (1 - u - v) + h[k + 1] * u + h[k + COLS] * v
      : h[k + COLS + 1] * (u + v - 1) + h[k + 1] * (1 - v) + h[k + COLS] * (1 - u);
  }

  _pitch(zoom, pitchDeg) {
    return clamp(pitchDeg + Math.max(0, .78 - zoom) * 23 - Math.max(0, zoom - 1.4) * 6, 28, 74) * RAD;
  }

  overviewZoom(boundary, pitchDeg, yawDeg) {
    const cy = Math.cos(yawDeg * RAD), sy = Math.sin(yawDeg * RAD);
    const halfW = this.width * .5 - 38, halfH = this.height * .5 - 54;
    const f = this.height * .5 / this.tanHalfFov;
    let zoom = .36;
    // Solve both perspective frustum limits against the actual, asymmetric coast.
    for (let pass = 0; pass < 3; pass++) {
      const angle = this._pitch(zoom, pitchDeg);
      const cp = Math.cos(angle), sp = Math.sin(angle);
      let distance = 0;
      for (const pt of boundary) {
        const x = pt.x - this.worldW / 2, z = pt.y - this.worldH / 2;
        const side = x * cy - z * sy, along = x * sy + z * cy;
        const depth = along * cp - 27 * sp;
        distance = Math.max(distance, depth + f *
          Math.max(Math.abs(side) / halfW, Math.abs(along * sp + 27 * cp) / halfH));
      }
      zoom = Math.min(.6, f / distance);
    }
    return zoom;
  }

  updateCamera(x, z, zoom, pitchDeg = STRATEGIC_PITCH, yawDeg = 0) {
    const pitch = this._pitch(zoom, pitchDeg);
    const cy = Math.cos(yawDeg * RAD), sy = Math.sin(yawDeg * RAD);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const dist = this.camDist = this.height * .5 / (this.tanHalfFov * zoom);
    const right = this.right = [cy, 0, -sy];
    const up = this.up = [-sy * sp, cp, -cy * sp];
    const forward = this.forward = [-sy * cp, -sp, -cy * cp];
    const target = [x, 29, z];
    this.camPos = target.map((value, i) => value - forward[i] * dist);
    const near = Math.max(2, dist * .03), far = Math.max(9000, dist * 8);
    const sx = this.height / (this.width * this.tanHalfFov), sz = (far + near) / (far - near);
    const m = this.mvp;
    for (let i = 0; i < 3; i++) {
      m[i * 4] = right[i] * sx;
      m[i * 4 + 1] = up[i] / this.tanHalfFov;
      m[i * 4 + 2] = forward[i] * sz;
      m[i * 4 + 3] = forward[i];
    }
    const dot = v => x * v[0] + target[1] * v[1] + z * v[2];
    m[12] = -dot(right) * sx;
    m[13] = -dot(up) / this.tanHalfFov;
    m[14] = (dist - dot(forward)) * sz - 2 * far * near / (far - near);
    m[15] = dist - dot(forward);
    // Project the frustum onto both height limits, including the canopy.
    let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
    for (const sx of [0, this.width]) {
      for (const sy of [0, this.height]) {
        for (const elevation of [SEA, this.maxHeight + 25]) {
          const corner = this.unprojectToPlane(sx, sy, elevation);
          if (!corner) {
            xMin = zMin = -Infinity;
            xMax = zMax = Infinity;
            break;
          }
          xMin = Math.min(xMin, corner.x);
          xMax = Math.max(xMax, corner.x);
          zMin = Math.min(zMin, corner.y);
          zMax = Math.max(zMax, corner.y);
        }
      }
    }
    // The outer ring of water extends to the horizon; keep at least its edge.
    this.firstStrip = clamp(Math.floor(((xMin + 80) / this.dx - 2) / STRIP_WIDTH), 0, STRIPS - 1);
    this.lastStrip = clamp(Math.floor(((xMax + 80) / this.dx + 2) / STRIP_WIDTH), 0, STRIPS - 1);
    this.firstRow = clamp(Math.floor((zMin + 80) / this.dz) - 2, 0, ROWS - 2);
    this.endRow = clamp(Math.ceil((zMax + 80) / this.dz) + 2, 1, ROWS - 1);
    const map = this.state?.map || this.state;
    if (map?.tileSize && map.cols && map.rows) {
      const ts = map.tileSize;
      this.visibleBounds = Number.isFinite(xMin) && Number.isFinite(xMax) && Number.isFinite(zMin) && Number.isFinite(zMax)
        ? {
            minCol: clamp(Math.floor(xMin / ts) - 4, 0, map.cols - 1),
            maxCol: clamp(Math.ceil(xMax / ts) + 4, 0, map.cols - 1),
            minRow: clamp(Math.floor(zMin / ts) - 4, 0, map.rows - 1),
            maxRow: clamp(Math.ceil(zMax / ts) + 4, 0, map.rows - 1),
          }
        : { minCol: 0, maxCol: map.cols - 1, minRow: 0, maxRow: map.rows - 1 };
    }
  }

  surfaceHeight(x, z) {
    const map = this.state.map || this.state, size = map.tileSize;
    const p = tileAt(map, Math.floor(x/size), Math.floor(z/size));
    if (p?.isBridge) {
      const across = p.bridgeAxis === 'x' ? z-p.y : x-p.x;
      const along = p.bridgeAxis === 'x' ? x-p.x : z-p.y;
      if (Math.abs(across) <= size * 0.146) return 19.2 - Math.abs(along)*.12;
    }
    return Math.max(SEA, this.getElevation(x,z));
  }

  project(x, z, extraY = 0) {
    const elev = this.surfaceHeight(x,z) + extraY, m = this.mvp;
    const depth = m[3] * x + m[7] * elev + m[11] * z + m[15];
    if (depth < .1) return { x: -9999, y: -9999, depth, scale: 0, elev, visible: false };
    const sx = (1 + (m[0] * x + m[4] * elev + m[8] * z + m[12]) / depth) * this.width * .5;
    const sy = (1 - (m[1] * x + m[5] * elev + m[9] * z + m[13]) / depth) * this.height * .5;
    const ndcZ = (m[2] * x + m[6] * elev + m[10] * z + m[14]) / depth;
    return { x: sx, y: sy, elev, depth, scale: this.height * .5 / (depth * this.tanHalfFov),
      visible: ndcZ >= -1 && ndcZ <= 1 && sx > -180 && sx < this.width + 180 && sy > -160 && sy < this.height + 260 };
  }

  _screenRay(sx, sy) {
    if (!this.camPos) return null;
    const u = (2 * sx - this.width) * this.tanHalfFov / this.height;
    const v = (1 - 2 * sy / this.height) * this.tanHalfFov;
    return this.forward.map((value, i) => value + this.right[i] * u + this.up[i] * v);
  }

  unprojectToPlane(sx, sy, planeY = 20) {
    const dir = this._screenRay(sx, sy);
    if (!dir || dir[1] >= 0) return null;
    const [x, y, z] = this.camPos;
    const t = (planeY - y) / dir[1];
    return t <= 0 ? null : { x: x + dir[0] * t, y: z + dir[2] * t };
  }

  unprojectToTerrain(sx, sy) {
    const ray = this._screenRay(sx, sy);
    if (!ray || ray[1] >= 0) return null;
    const [x, y, z] = this.camPos;
    const [vx, vy, vz] = ray;
    const seaT = (SEA - y) / vy;
    let t = Math.max(0, (this.maxHeight + 1 - y) / vy);
    const gx = (x + 80) / this.dx, gz = (z + 80) / this.dz;
    const sxGrid = vx / this.dx, szGrid = vz / this.dz;
    // Traverse vertical, horizontal AND diagonal mesh edges. Within each interval
    // the signed ray/terrain distance is linear; the first zero is the visible face.
    const crossing = (origin, velocity) => {
      if (Math.abs(velocity) < 1e-12) return Infinity;
      const start = origin + t * velocity;
      const next = velocity > 0 ? Math.floor(start) + 1 : Math.ceil(start) - 1;
      return (next - origin) / velocity;
    };
    let tx = crossing(gx, sxGrid), tz = crossing(gz, szGrid), td = crossing(gx + gz, sxGrid + szGrid);
    const stepX = 1 / Math.abs(sxGrid), stepZ = 1 / Math.abs(szGrid), stepD = 1 / Math.abs(sxGrid + szGrid);
    const gap = time => y + vy * time - this.getElevation(x + vx * time, z + vz * time);
    let prev = gap(t);
    while (t < seaT) {
      const next = Math.min(tx, tz, td, seaT);
      const diff = gap(next);
      if (prev >= 0 && diff <= 0) {
        const hit = mix(t, next, prev / (prev - diff || 1));
        return { x: x + vx * hit, y: z + vz * hit, elev: y + vy * hit };
      }
      if (tx === next) tx += stepX;
      if (tz === next) tz += stepZ;
      if (td === next) td += stepD;
      prev = diff;
      t = next;
    }
    return { x: x + vx * seaT, y: z + vz * seaT, elev: SEA };
  }

  render(timeSec, selected, hoverTile = null, hoveredArmyForm = null, hoveredLandmarkId = null) {
    if (!this.ready || !this.hasMesh) return false;
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(.035, .073, .106, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.bindVertexArray(this.mesh);
    for (let i = 0; i < this.textures.length; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[i]);
    }
    const use = ({ prog, uniforms: u }) => {
      gl.useProgram(prog);
      gl.uniformMatrix4fv(u.uMVP, false, this.mvp);
      if (u.uEye) gl.uniform3fv(u.uEye, this.camPos);
      if (u.uDistance) gl.uniform1f(u.uDistance, this.camDist);
      gl.uniform2f(u.uResolution, this.canvas.width, this.canvas.height);
      if (u.uTime) gl.uniform1f(u.uTime, timeSec);
      if (u.uSize) gl.uniform2f(u.uSize, this.worldW, this.worldH);
      if (u.uFog) {
        gl.uniform1i(u.uFog, 8);
        gl.uniform2f(u.uFogSize, this.worldW, this.worldH);
      }
      if (u.uFogNoise) {
        gl.uniform1i(u.uFogNoise, 0);
        gl.uniform1f(u.uFogTime, timeSec);
      }
      if (u.uNoise) gl.uniform1i(u.uNoise, 0);
      if (u.uSunDepth) gl.uniform1i(u.uSunDepth, 5);
      return u;
    };
    const draw = offsets => {
      const fullHeight = this.firstRow === 0 && this.endRow === ROWS - 1;
      for (let strip = this.firstStrip; strip <= this.lastStrip; strip++) {
        const start = offsets[strip * (ROWS - 1) + this.firstRow];
        if (fullHeight) strip = this.lastStrip;
        const end = offsets[strip * (ROWS - 1) + this.endRow];
        if (end > start) gl.drawElements(gl.TRIANGLES, end - start, gl.UNSIGNED_INT, start * 4);
      }
    };
    const terrain = use(this.terrain);
    gl.uniform1i(terrain.uInk, 1);
    gl.uniform1i(terrain.uMask, 2);
    gl.uniform1i(terrain.uRealms, 7);
    gl.uniform1f(terrain.uLineScale, this.canvas.height / this.height);
    if (selected) gl.uniform4f(terrain.uMuster, selected.x, selected.z, selected.width*.57, selected.depth*.57+7);
    else gl.uniform4f(terrain.uMuster, 0,0,0,0);
    if (hoveredArmyForm && hoveredArmyForm !== selected) {
      gl.uniform4f(terrain.uHoverMuster, hoveredArmyForm.x, hoveredArmyForm.z, hoveredArmyForm.width*.62 + 4, hoveredArmyForm.depth*.62 + 9);
    } else {
      gl.uniform4f(terrain.uHoverMuster, 0, 0, 0, 0);
    }
    if (hoverTile && !hoverTile.isSea) {
      const map = this.state?.map || this.state;
      const anchor = hoverTile.structureAnchorId != null ? map?.provinces?.[hoverTile.structureAnchorId] || hoverTile : hoverTile;
      gl.uniform4f(terrain.uHoverRect, anchor.col, anchor.row, anchor.structureW || 1, anchor.structureH || 1);
    } else {
      gl.uniform4f(terrain.uHoverRect, -10, -10, 0, 0);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.landIndices);
    draw(this.landRows);
    const water = use(this.water);
    gl.uniform1i(water.uWaves, 4);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.waterIndices);
    draw(this.waterRows);
    if (this.landmarkIndexCount > 0) {
      gl.bindVertexArray(this.buildings);
      const lm = use(this.landmarks);
      const hoverSite = hoveredLandmarkId != null
        ? this.sites.get(hoveredLandmarkId) || this.homeBatch.sites.get(hoveredLandmarkId) : null;
      if (hoverSite) {
        gl.uniform4f(lm.uHoverSite, hoverSite.x, hoverSite.y, Math.max(24, hoverSite.radius * 1.35 + 12), 1.0);
      } else {
        gl.uniform4f(lm.uHoverSite, 0, 0, 0, 0);
      }
      // Single batched draw call for all 3D landmarks (hardware clips offscreen triangles in <0.05ms)
      gl.drawElements(gl.TRIANGLES, this.landmarkIndexCount, gl.UNSIGNED_INT, 0);
    }
    gl.disable(gl.CULL_FACE);
    if (this.treeInstances.length) {
      gl.bindVertexArray(this.trees);
      const trees = use(this.pines);
      gl.uniform3fv(trees.uRight, this.right);
      gl.uniform1i(trees.uPine, 3);
      draw(this.treeRows);
    }
    if (this.tokenCount) {
      gl.bindVertexArray(this.tokenVAO);
      const tokens = use(this.tokens);
      gl.uniform3fv(tokens.uRight, this.right);
      gl.uniform3fv(tokens.uUp, this.up);
      gl.uniform1i(tokens.uTokens, 6);
      gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      gl.drawElements(gl.TRIANGLES, this.tokenCount*6, gl.UNSIGNED_INT, 0);
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    }
    if (this.particleCount) {
      gl.bindVertexArray(this.emitters);
      use(this.effects);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.drawArraysInstanced(gl.POINTS, 0, this.particleCount, 5);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);
    return true;
  }
}
