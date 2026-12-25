// Thrones of Ash — perspective relief, water and cartographic overlays.
import { SPIRE_TYPES, MAGIC_PATHS } from '../data/constants.js';

export const STRATEGIC_PITCH = 48;
export const TILTED_PITCH = 34;

const COLS = 361, ROWS = 245;
const STRIP_WIDTH = 36, STRIPS = Math.ceil((COLS - 1) / STRIP_WIDTH);
const SEA = 2;
const INK_W = 3072, INK_H = 2048;
const MASK_W = 1024, MASK_H = 704;
const RAD = Math.PI / 180;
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

// Both neighbours sample the same displacement field, in opposite directions.
// The resulting polyline is shared by ink, highlights and mouse picking.
function border(poly, seed) {
  const points = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const n = Math.max(1, Math.round(Math.hypot(a.x - b.x, a.y - b.y) / 10));
    for (let j = 0; j < n; j++) {
      const t = j / n, x = mix(a.x, b.x, t), y = mix(a.y, b.y, t);
      const amp = Math.min(j, n - j, 3) * 8;
      points.push({
        x: x + amp * (fractal(x / 42, y / 46, seed) - .5),
        y: y + amp * (fractal(x / 46, y / 42, seed + 199) - .5),
      });
    }
  }
  return points;
}

function trace(ctx, points, close = true) {
  ctx.beginPath();
  for (const pt of points) ctx.lineTo(pt.x, pt.y);
  if (close) ctx.closePath();
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// Height floor, relief amplitude, surface colour, rock, frost.
const BIOMES = {
  plains:    [16,  27, 141, 133,  78, .07, 0],
  highlands: [49, 135, 107, 104,  99, 1, .82],
  forest:    [21,  43,  49,  90,  68, .14, 0],
  desert:    [14,  30, 197, 139,  81, .08, 0],
  tundra:    [31,  68, 138, 152, 158, .45, 1],
  swamp:     [ 7,  10,  61,  80,  61, .03, 0],
  coast:     [12,  34, 100, 124, 108, .28, 0],
  wastes:    [28,  72, 109,  64,  55, .76, 0],
};

const atmosphere = `
uniform float uDistance;
uniform vec3 uEye;
uniform vec2 uResolution;
vec3 haze(vec3 color, vec3 p) {
  float distance = length(p - uEye) / uDistance;
  float mist = smoothstep(0.96, 1.56, distance);
  vec3 lit = mix(color, vec3(0.23,0.31,0.39), mist * 0.48);
  float luma = dot(lit, vec3(.299, .587, .114));
  lit = mix(lit, vec3(luma), .075);
  lit = mix(lit * vec3(.84, .93, 1.06), lit * vec3(1.05, .985, .90), smoothstep(.10, .62, luma));
  vec2 position = gl_FragCoord.xy * 2. - uResolution;
  float edge = dot(position,position) / dot(uResolution,uResolution);
  // Retain blue skylight even in deep crevices and under the forest canopy.
  lit+=vec3(.103,.135,.166)*(1.-smoothstep(.0,.33,luma));
  return mix(lit, vec3(.125,.187,.247), .19*smoothstep(.36,1.06,edge));
}
`;

const terrainVS = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 tint;
layout(location=3) in vec4 biome;
layout(location=4) in float frost;
uniform mat4 uMVP;
out vec3 P;
out vec3 N;
out vec4 base;
out vec4 climate;
out float snowBias;
void main(){
  P=position; N=normal; base=tint; climate=biome; snowBias=frost;
  gl_Position=uMVP*vec4(P,1.);
}`;

const terrainFS = `#version 300 es
precision highp float;
in vec3 P;
in vec3 N;
in vec4 base;
in vec4 climate;
in float snowBias;
uniform vec2 uSize;
uniform float uTime;
uniform sampler2D uNoise, uInk, uMask;
out vec4 color;
${atmosphere}
void main(){
  vec2 p=P.xz, uv=p/uSize;
  vec4 broad=texture(uNoise,p/10240.);
  vec4 grit=texture(uNoise,(p+10.*broad.rg)/1720.);
  vec4 sand=texture(uNoise,p/389.);
  float grain=dot(vec3(broad.x,grit.y,sand.z)-0.5,vec3(.42,.44,.36));
  float rock=climate.x, dunes=climate.y, waste=climate.z, fen=climate.w;
  vec3 face=normalize(cross(dFdx(P),dFdy(P)));
  vec3 normal=normalize(mix(normalize(N),face,.09+.22*rock));
  vec2 rough=(grit.rg-.5)*.65+(sand.ba-.5)*.51;
  normal=normalize(normal+vec3(rough.x,0.,rough.y)*(.34+.79*rock));
  float slope=1.-max(0.,normal.y);
  float stone=smoothstep(.08,.42,slope+rock*.11+grain*.18);
  float strata=texture(uNoise,vec2(p.x+p.y*.39,P.y*4.+grain*12.)/2910.).b;
  vec3 albedo=base.rgb*(1.+grain*.8);
  vec3 granite=mix(vec3(.17,.165,.16),vec3(.52,.53,.54),strata*.54+grit.b*.46);
  albedo=mix(albedo,granite*(1.+grain),stone*(.82-.28*waste));
  float frost=smoothstep(69.,124.,P.y+snowBias*36.+grain*74.);
  frost*=smoothstep(.42,.91,normal.y+grain*.24)*snowBias;
  albedo=mix(albedo,vec3(.81,.86,.88)+grain*.22,clamp(frost*1.4,0.,1.));

  // Sinuous wind ripples, dark peat pools and fissured basalt.
  float ripple=sin(p.y*1.45+p.x*.44+broad.g*14.+grit.b*2.);
  albedo*=1.+dunes*ripple*.064*(1.-smoothstep(.7,2.,fwidth(p.y)));
  float peat=broad.g*.66+grit.b*.24+sand.g*.10;
  float pool=smoothstep(.51,.59,peat)*smoothstep(.34,.8,fen);
  albedo=mix(albedo,vec3(.074,.135,.128)+grit.g*.035,pool);
  normal=mix(normal,vec3(0.,1.,0.),pool);
  float fracture=abs(grit.a-.5+grain*.14);
  float seam=(1.-smoothstep(.016,.09,fracture))*waste;
  albedo*=1.-.48*seam;
  float damp=1.-smoothstep(2.,12.,P.y);
  albedo*=1.-damp*.21;
  vec3 sun=normalize(vec3(-.71,.66,-.46));
  float diffuse=max(0.,dot(normal,sun));
  vec3 cool=mix(vec3(.28,.335,.39),vec3(.37,.44,.54),normal.y);
  float cloud=texture(uNoise,p/62500.+uTime*vec2(.00032,.0001)).r;
  vec3 light=cool+vec3(1.27,1.04,.76)*diffuse*(1.-cloud*.26);
  vec3 lit=albedo*light*base.a;
  // Broken hypsometric hatching along the dry slopes, in relief coordinates.
  float level=P.y*.097+grain*.26;
  float inkLine=abs(fract(level)-.5)/max(.008, fwidth(level));
  float hatch=(1.-smoothstep(.1,1.22,inkLine))*(1.-smoothstep(.19,.4,fwidth(level)));
  lit*=1.-.15*hatch*smoothstep(.010,.09,slope)*(1.-pool)*(1.-frost);
  float spec=pow(max(0.,dot(normal,normalize(sun+normalize(uEye-P)))),26.);
  lit+=vec3(.92,.88,.77)*spec*(.028+pool*.22+damp*.09+frost*.065);
  lit+=vec3(.76,.21,.055)*seam*smoothstep(.51,.82,broad.r);

  // Premultiplied ink keeps dark edges clean through mipmapping.
  vec4 ink=texture(uInk,uv);
  lit=lit*(1.-ink.a)+ink.rgb*(.78+.32*diffuse);
  vec3 mark=texture(uMask,vec2(uv.x,uv.y*.5)).rgb;
  float hover=texture(uMask,vec2(uv.x,.5+uv.y*.5)).r;
  lit=mix(lit,vec3(1.,.72,.42),mark.r*.64);
  lit=mix(lit,vec3(.45,.86,.87),mark.g*.62);
  lit=mix(lit,vec3(1.,.84,.47),mark.b*.92);
  lit+=vec3(.16,.14,.11)*hover;
  color=vec4(haze(lit,P),1.);
}`;

const waterVS = `#version 300 es
layout(location=0) in vec3 position;
uniform mat4 uMVP;
uniform vec2 uSize;
out vec3 P;
out float depth;
void main(){
  depth=${SEA}.0-position.y;
  P=position;
  // Extend only the outermost, deep-water ring out to the far plane.
  if(P.x < -79. || P.x > uSize.x+79.) P.x+=sign(P.x)*44000.;
  if(P.z < -79. || P.z > uSize.y+79.) P.z+=sign(P.z)*44000.;
  // Keep the coarse ocean and shoreline grids coplanar. Displacing unmatched
  // edges opens visible cracks; the fragment shader animates the wave normals.
  P.y=${SEA}.0;
  gl_Position=uMVP*vec4(P,1.);
}`;

const waterFS = `#version 300 es
precision highp float;
uniform sampler2D uNoise;
uniform float uTime;
in vec3 P;
in float depth;
out vec4 color;
${atmosphere}
void main(){
  if(depth<0.) discard;
  vec2 p=vec2(P.x-.31*P.z,P.z+.22*P.x);
  vec4 drift=texture(uNoise,p/vec2(9600.,5400.)+vec2(.0007,-.0008)*uTime);
  vec4 swell=texture(uNoise,(p+drift.rg*12.)/vec2(4200.,1720.)+vec2(.001,.0018)*uTime);
  vec4 ripple=texture(uNoise,(p+drift.gb*5.)/vec2(1330.,490.)-vec2(.0017,.003)*uTime);
  vec2 gradient=(swell.rg-.5)*.32+(ripple.bg-.5)*.29+(drift.ba-.5)*.15;
  vec3 normal=normalize(vec3(gradient.x,1.,gradient.y));
  vec3 viewDir=normalize(uEye-P);
  vec3 sun=normalize(vec3(-.71,.66,-.46));
  float light=max(0.,dot(normal,sun));
  float fresnel=pow(1.-max(0.,dot(normal,viewDir)),3.);
  float shelf=depth+(drift.a-.5)*8.+(swell.r-.5)*4.;
  vec3 ocean=mix(vec3(.06,.31,.34),vec3(.036,.129,.21),smoothstep(7.,46.,shelf));
  ocean=mix(vec3(.25,.51,.47),ocean,smoothstep(.6,17.,shelf));
  ocean*=.50+.52*light+.32*drift.r;
  float sounding=abs(fract((shelf+1.)*.122)-.5);
  float chart=(1.-smoothstep(.009,.055,sounding))*smoothstep(6.,17.,depth)*(1.-smoothstep(31.,43.,depth));
  ocean+=vec3(.11,.23,.23)*chart*.42;
  ocean+=vec3(.09,.17,.22)*(fresnel+.19*swell.a);
  float shine=max(0.,dot(normal,normalize(sun+viewDir)));
  ocean+=vec3(.95,.87,.7)*(.043*pow(shine,36.)+.21*pow(shine,265.))*(.14+.86*ripple.a);
  float lace=swell.b*.52+ripple.r*.48;
  float phase=sin(depth*1.72-uTime*1.62+drift.x*5.+ripple.b*3.);
  float surf=(1.-smoothstep(2.,12.,depth))*(.19+.58*phase+.55*lace);
  float lip=1.-smoothstep(.05,2.6,depth);
  float foam=clamp((surf+lip*.81)*(.32+.71*lace),0.,.93);
  color=vec4(haze(mix(ocean,vec3(.77,.84,.82),foam),P),1.);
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
  if(pine.a<.18) discard;
  vec3 needles=pine.rgb/pine.a;
  vec3 col=mix(needles,needles*1.18+vec3(.22,.27,.32)*(1.-uv.y),color.y);
  fragColor=vec4(haze(col*color.x,P),smoothstep(.16,.93,pine.a));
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

function pineTexture() {
  const tree = canvas(48 * 4, 64), ctx = tree.getContext('2d'), rand = random(4741);
  for (let variant = 0; variant < 4; variant++) {
    const cx = 24 + variant * 48;
    ctx.fillStyle = '#352e23';
    ctx.fillRect(cx - 1, 3, 3, 61);
    for (let y = 54 - variant * 2; y >= 3; y -= 2 + rand() * 1.5) {
      for (const side of [-1, 1]) {
        const span = Math.min(21, (2 + y * (.27 + variant * .052)) * (.61 + rand() * .49));
        const shade = (side === -1 ? 20 : 1) + rand() * 26 + (54 - y) * .53;
        for (let i = 0; i < span; i++) {
          const reach = i / span;
          const tx = cx + i * side, ty = y - span * .44 * (1 - reach) + rand() * 1.4;
          const light = shade + rand() * 19 + reach * 11;
          ctx.fillStyle = `rgb(${light * .73 + 6},${light + 16},${light * .67 + 11})`;
          ctx.beginPath();
          ctx.moveTo(tx, ty - 2);
          ctx.lineTo(tx - side * 2, ty);
          ctx.lineTo(tx + side * (1 + 3 * rand()), ty + 1.5 + rand() * 3);
          ctx.fill();
        }
      }
    }
  }
  return tree;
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
    this._onLost = e => {
      e.preventDefault();
      this.ready = this.hasMesh = false;
    };
    this._onRestore = () => {
      this._initWebGL();
      if (this.state) this.syncMap(this.state, this.lens);
    };
    if (!element) return;
    element.addEventListener('webglcontextlost', this._onLost);
    element.addEventListener('webglcontextrestored', this._onRestore);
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
      this.mesh = gl.createVertexArray();
      this.trees = gl.createVertexArray();
      this.vertices = gl.createBuffer();
      this.treeData = gl.createBuffer();
      this.treeIndices = gl.createBuffer();
      this.landIndices = gl.createBuffer();
      this.waterIndices = gl.createBuffer();
      this.textures = Array.from({ length: 4 }, () => gl.createTexture());
      this.ink = canvas(INK_W, INK_H);
      this.mask = canvas(MASK_W, MASK_H * 2);
      const rand = random(89271);
      const noiseData = Uint8Array.from({ length: 256 * 256 * 4 }, () => rand() * 256);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[0]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, noiseData);
      gl.generateMipmap(gl.TEXTURE_2D);
      this._upload(3, pineTexture());
      this.lastMapSig = null;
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
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, slot === 1 || slot === 3);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    if (slot !== 2) gl.generateMipmap(gl.TEXTURE_2D);
  }

  resize(width, height, dpr) {
    this.width = width;
    this.height = height;
    // Keep the text/sprite canvas at native DPR; bound terrain fill rate on 4K displays.
    const scale = Math.min(dpr || 1, Math.sqrt(3200000 / (width * height)));
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  syncMap(state, lens = 'political') {
    this.state = state;
    this.lens = lens;
    const map = state.map || state;
    const provinces = map.provinces;
    if (!this.ready || !provinces?.length) return;
    // Rebuild relief mesh only when map geometry/biomes change, not on ownership flips.
    const sig = JSON.stringify([map.seed, map.width, map.height,
      provinces.map(p => [p.id, p.x, p.y, p.terrain, p.elevation])]);
    if (this.lastMapSig !== sig) {
      this.worldW = map.width;
      this.worldH = map.height;
      this.dx = (map.width + 160) / (COLS - 1);
      this.dz = (map.height + 160) / (ROWS - 1);
      this.borders.clear();
      for (const p of provinces) this.borders.set(p.id, border(p.polygon || [], map.seed));
      this._buildRelief(map);
      this.lastMapSig = sig;
      this.lastInk = this.lastMask = null;
    }
    const inkSig = lens + provinces.map(p => lens === 'dominion' ? p.dominantNationId : p.ownerId).join('|');
    if (inkSig !== this.lastInk || lens === 'sites') {
      this._bakeInk(map, state, lens);
      this.lastInk = inkSig;
    }
  }

  _buildRelief(map) {
    const seed = map.seed | 0;
    const sites = map.provinces.map(p => ({ ...p, profile: BIOMES[p.terrain] || BIOMES.plains }));
    const sigma = Math.sqrt(.59 * map.width * map.height / sites.length) * .39;
    const boundary = map.boundaryPoly || [
      { x: 0, y: 0 }, { x: map.width, y: 0 }, { x: map.width, y: map.height }, { x: 0, y: map.height },
    ];
    const channels = [];
    for (const river of map.rivers || []) {
      for (let i = 1; i < river.length; i++) channels.push([river[i - 1], river[i]]);
    }
    const verts = new Float32Array(COLS * ROWS * 15);
    const heights = this.heights;
    this.maxHeight = SEA;
    for (let j = 0; j < ROWS; j++) {
      const z = j * this.dz - 80;
      for (let i = 0; i < COLS; i++) {
        const x = i * this.dx - 80, k = j * COLS + i, off = k * 15;
        verts[off] = x;
        verts[off + 2] = z;
        let inside = false, shore2 = Infinity;
        for (let m = 0, n = boundary.length - 1; m < boundary.length; n = m++) {
          const a = boundary[m], b = boundary[n];
          if ((a.y > z) !== (b.y > z) && x < a.x + (b.x - a.x) * (z - a.y) / (b.y - a.y)) inside = !inside;
          if ((a.x < x - 85 && b.x < x - 85) || (a.x > x + 85 && b.x > x + 85) ||
              (a.y < z - 85 && b.y < z - 85) || (a.y > z + 85 && b.y > z + 85)) continue;
          shore2 = Math.min(shore2, distanceSq(x, z, a, b));
        }
        const shore = (inside ? 1 : -1) * Math.sqrt(shore2) +
          (fractal(x / 58, z / 58, seed) - .5) * 36;
        if (shore < -14) {
          verts[off + 1] = heights[k] = SEA - 9 - smooth(14, 77, -shore) * 37;
          continue;
        }
        let total = 0, floor = 0, amp = 0, rock = 0, frost = 0, r = 0, g = 0, b = 0;
        let desert = 0, forest = 0, fen = 0, waste = 0, nearest2 = Infinity;
        const wx = x + (noise(x / 99, z / 98, seed + 89) - .5) * 42;
        const wz = z + (noise(x / 94, z / 97, seed + 97) - .5) * 39;
        for (const p of sites) {
          const d2 = (wx - p.x) ** 2 + (wz - p.y) ** 2;
          if (d2 > sigma * sigma * 15) continue;
          nearest2 = Math.min(nearest2, (x - p.x) ** 2 + (z - p.y) ** 2);
          const w = Math.exp(-d2 / (2 * sigma * sigma));
          const prof = p.profile;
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
        const calm = smooth(41, 89, Math.sqrt(nearest2));
        let relief = mix(hills, spine, rock) + (grit - .5) * (rock * .18 + forest * .35);
        relief += desert * (.22 + .12 * wind) * (Math.sin(dune) - .27 * Math.sin(2 * dune));
        let h = (floor + amp * mix(.39, relief, .055 + .945 * calm)) / total;
        let river2 = Infinity;
        for (const [a, b] of channels) river2 = Math.min(river2, distanceSq(x, z, a, b));
        h -= Math.min(h * .45, 24) * (1 - smooth(0, 33, Math.sqrt(river2)));
        const cliff = smooth(.29, .67, hills + rock * .24);
        const coast = mix(smooth(0, 51, shore), smooth(-1, 20, shore), cliff);
        h = shore > 0 ? mix(SEA + .4, h, coast) : SEA + shore * .65;
        this.maxHeight = Math.max(this.maxHeight, h);
        verts[off + 1] = heights[k] = h;
        const tone = (.73 + hills * .47 + grit * .09) / (255 * total);
        verts[off + 6] = r * tone;
        verts[off + 7] = g * tone;
        verts[off + 8] = b * tone;
        verts[off + 10] = rock;
        verts[off + 11] = desert;
        verts[off + 12] = waste / total;
        verts[off + 13] = fen / total;
        verts[off + 14] = frost / total;
        // The spare normal component stores canopy density until the normals pass.
        verts[off + 4] = (forest + .035 * frost / total) * calm * smooth(8, 26, shore) * smooth(5, 20, Math.sqrt(river2));
      }
    }

    // Grade a small building plot into the mesh before normals, trees and
    // picking are computed. An apron blends into each hillside, never the sea.
    // Keep unbuilt sites prepared for citadels raised later in the campaign.
    for (const p of sites) {
      const level = this.getElevation(p.x, p.y);
      if (level <= SEA) continue;
      const startX = Math.max(1, Math.ceil((p.x - 84 + 80) / this.dx));
      const startZ = Math.max(1, Math.ceil((p.y - 84 + 80) / this.dz));
      const endX = Math.min(COLS - 2, Math.floor((p.x + 84 + 80) / this.dx));
      const endZ = Math.min(ROWS - 2, Math.floor((p.y + 84 + 80) / this.dz));
      for (let j = startZ; j <= endZ; j++) {
        for (let i = startX; i <= endX; i++) {
          const k = j * COLS + i, off = k * 15;
          const d = Math.hypot(verts[off] - p.x, verts[off + 2] - p.y);
          if (d >= 84 || heights[k] <= SEA) continue;
          const strength = (1 - smooth(34, 84, d)) * smooth(SEA, SEA + 9, heights[k]);
          heights[k] = verts[off + 1] = mix(heights[k], level, strength * .88);
        }
      }
    }
    const land = [], water = [], trees = [];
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
        const k = j * COLS + i, l = k + COLS, off = k * 15;
        const h = heights[k];
        if (Math.min(h, heights[k + 1], heights[l], heights[l + 1]) <= SEA) {
          // Deep ocean needs only a coarse swell. Keep the coastline one-to-one
          // with the relief mesh so the depth, contact foam and cliffs agree.
          let span = 1;
          if (i > 0 && i + 4 < end && Math.max(h, heights[l]) < -42) {
            while (span < 4 && Math.max(heights[k + span], heights[l + span]) < -42) span++;
            if (Math.max(heights[k + span], heights[l + span]) >= -42) span = Math.max(1, span - 1);
          }
          water.push(k, l, k + span, k + span, l, l + span);
          if (span > 1) { i += span - 1; continue; }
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
        for (let step = 1; step <= Math.min(10, i, j); step++) {
          const ridge = heights[k - step - Math.round(step * .72) * COLS] - h;
          shade = Math.max(shade, ridge / (step * this.dx) - .55);
        }
        const valley = (heights[k - 1] + heights[k + 1] + heights[k - COLS] + heights[l]) * .25 - h;
        const ao = 1 - smooth(0, 1.2, shade) * .28 - smooth(-4, 12, valley) * .16;
        verts[off + 9] = ao;
        if (density < .02) continue;
        const x = verts[off], z = verts[off + 2];
        const cluster = smooth(.22, .58, noise(x / 55, z / 55, seed + 839));
        const count = Math.floor(density * cluster * this.dx * this.dz / 56 + rand());
        for (let n = 0; n < count; n++) {
          const tx = x + rand() * this.dx, tz = z + rand() * this.dz, ty = this.getElevation(tx, tz);
          if (ty < SEA + 3) continue;
          const height = 9 + rand() * 15;
          trees.push(tx, ty, tz, height, (.72 + rand() * .58) * ao, verts[off + 14]);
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
    [3, 3, 4, 4, 1].forEach((size, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, 60, offset);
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
    const treeIndices = new Uint32Array(trees.length);
    for (let i = 0; i < trees.length; i += 6) {
      const vertex = i / 6 * 4;
      const tree = this.treeInstances.subarray(i, i + 6);
      for (let q = 0; q < 4; q++) treeVertices.set(tree, (vertex + q) * 6);
      treeIndices.set([vertex, vertex + 1, vertex + 2, vertex + 2, vertex + 1, vertex + 3], i);
    }
    gl.bufferData(gl.ARRAY_BUFFER, treeVertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.treeIndices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, treeIndices, gl.STATIC_DRAW);
    for (const i of [0, 1]) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, i ? 2 : 4, gl.FLOAT, false, 24, i * 16);
    }
    gl.bindVertexArray(null);
    this.hasMesh = true;
  }

  _bakeInk(map, state, lens) {
    const ctx = this.ink.getContext('2d');
    const provinces = new Map(map.provinces.map(p => [p.id, p]));
    const rand = random(map.seed ^ 0xfee);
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
    const shade = canvas(52, 24), brush = shade.getContext('2d');
    brush.scale(2, 1);
    const shadow = brush.createRadialGradient(11, 12, 2, 13, 12, 12);
    shadow.addColorStop(0, '#20272abd');
    shadow.addColorStop(1, '#20272a00');
    brush.fillStyle = shadow;
    brush.fillRect(0, 0, 26, 24);
    for (let i = 0; i < trees.length; i += 6) {
      const size = trees[i + 3];
      ctx.save();
      ctx.translate(trees[i], trees[i + 2]);
      ctx.rotate(.575);
      ctx.drawImage(shade, -size * .46, -size * .36, size * 1.66, size * .72);
      ctx.restore();
    }
    for (const e of map.edges || []) {
      const a = provinces.get(e.from), b = provinces.get(e.to);
      if (!a || !b) continue;
      const dx = b.x - a.x, dz = b.y - a.y;
      const phase = rand() * 6.28;
      ctx.beginPath();
      for (let j = 0; j <= 20; j++) {
        const t = j / 20;
        const bend = Math.sin(t * Math.PI) * (.065 * Math.sin(7 * t + phase) + .012 * Math.sin(21 * t + phase));
        ctx.lineTo(a.x + t * dx - dz * bend, a.y + t * dz + dx * bend);
      }
      const march = !!(a.ownerId || b.ownerId || a.spire || b.spire);
      stroke('#241c14', march ? 4.6 : 3.3, march ? .42 : .26);
      stroke('#a88456', march ? 2.9 : 2, march ? .64 : .38);
      ctx.setLineDash([5, 4.5]);
      stroke('#ffe1a4', lens === 'logistics' ? 2.8 : 1.65, lens === 'logistics' ? .95 : march ? .78 : .54);
      ctx.setLineDash([]);
    }
    for (const p of map.provinces) {
      const nationId = lens === 'dominion' ? p.dominantNationId : p.ownerId;
      const owner = Array.isArray(state.nations) ? state.nations.find(n => n.id === nationId) : state.nations?.[nationId];
      trace(ctx, this.borders.get(p.id));
      if (owner) {
        const color = owner.color || '#945443';
        ctx.save();
        ctx.clip();
        ctx.globalAlpha = lens === 'dominion' ? .30 : .23;
        ctx.fillStyle = color;
        ctx.fill();
        ctx.globalAlpha = 1;
        stroke(color, 28, .18);
        stroke(color, 14, .53);
        stroke('#191e22', 7.2, .68);
        stroke(owner.secondaryColor || '#cfb57f', 5.2, .96);
        ctx.restore();
      }
      stroke('#43352b', 3.6, .18);
      stroke('#302d29', 1.6, .77);
      if (!owner) {
        ctx.setLineDash([3, 7]);
        stroke('#d4bb8a', .95, .48);
        ctx.setLineDash([]);
      }
      if (lens === 'sites') {
        const spire = SPIRE_TYPES[p.spire];
        const site = p.sites?.find(s => s.discoveredBy?.includes(state.playerNationId));
        const tint = spire?.isThrone ? spire.color : site && MAGIC_PATHS[site.path]?.color;
        if (!tint) continue;
        const halo = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, 80);
        halo.addColorStop(0, tint);
        halo.addColorStop(1, 'transparent');
        ctx.fillStyle = halo;
        ctx.globalAlpha = .48;
        ctx.fillRect(p.x - 80, p.y - 80, 160, 160);
        ctx.globalAlpha = 1;
      }
    }
    for (const river of map.rivers || []) {
      if (river.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(river[0].x, river[0].y);
      for (let i = 1; i < river.length - 1; i++) {
        const mx = (river[i].x + river[i + 1].x) * .5;
        const my = (river[i].y + river[i + 1].y) * .5;
        ctx.quadraticCurveTo(river[i].x, river[i].y, mx, my);
      }
      ctx.lineTo(river[river.length - 1].x, river[river.length - 1].y);
      stroke('#10130f', 9.0, .30);
      stroke('#1d2b30', 6.2, .92);
      stroke('#367176', 4.2, .92);
      stroke('#bdd8c6', 1.1, .53);
    }
    this._upload(1, this.ink);
  }

  updateHighlights(provinces, { selectedId, hoveredId, friendlyIds = [], hostileIds = [] }) {
    const sig = `${selectedId}|${hoveredId}|${[...friendlyIds]}|${[...hostileIds]}`;
    if (sig === this.lastMask || !this.ready) return;
    this.lastMask = sig;
    const ctx = this.mask.getContext('2d');
    ctx.resetTransform();
    ctx.fillStyle = 'black';
    ctx.fillRect(0, 0, MASK_W, MASK_H * 2);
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
      ctx.globalAlpha = .24;
      ctx.lineWidth = width * 1.9;
      ctx.stroke();
      ctx.globalAlpha = .88;
      ctx.lineWidth = width;
      ctx.stroke();
      ctx.restore();
    };
    for (const id of hostileIds) mark(id, '#ff0000', 5.5, .05);
    for (const id of friendlyIds) mark(id, '#00ff00', 5.5, .05);
    mark(selectedId, '#0000ff', 8.5, .07);
    // A second atlas row avoids reading a premultiplied canvas back to the CPU.
    ctx.translate(0, this.worldH);
    mark(hoveredId, '#ff0000', 6.5, .06);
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
    const target = this.targetPos = [x, 29, z];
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
  }

  project(x, z, extraY = 0) {
    const elev = Math.max(SEA, this.getElevation(x, z)) + extraY, m = this.mvp;
    const depth = m[3] * x + m[7] * elev + m[11] * z + m[15];
    if (depth < .1) return { x: -9999, y: -9999, depth, scale: 0, elev, visible: false };
    const sx = (1 + (m[0] * x + m[4] * elev + m[8] * z + m[12]) / depth) * this.width * .5;
    const sy = (1 - (m[1] * x + m[5] * elev + m[9] * z + m[13]) / depth) * this.height * .5;
    const ndcZ = (m[2] * x + m[6] * elev + m[10] * z + m[14]) / depth;
    return { x: sx, y: sy, elev, depth, w: depth, ndcZ, scale: this.height * .5 / (depth * this.tanHalfFov),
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
    return { x: x + vx * seaT, y: z + vz * seaT, elev: SEA, water: true };
  }

  render(timeSec) {
    if (!this.ready || !this.hasMesh) return false;
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(.119, .232, .329, 1);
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
      gl.uniform3fv(u.uEye, this.camPos);
      gl.uniform1f(u.uDistance, this.camDist);
      gl.uniform2f(u.uResolution, this.canvas.width, this.canvas.height);
      if (u.uTime) gl.uniform1f(u.uTime, timeSec);
      if (u.uSize) gl.uniform2f(u.uSize, this.worldW, this.worldH);
      if (u.uNoise) gl.uniform1i(u.uNoise, 0);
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
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.landIndices);
    draw(this.landRows);
    use(this.water);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.waterIndices);
    draw(this.waterRows);
    if (this.treeInstances.length) {
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      gl.bindVertexArray(this.trees);
      const trees = use(this.pines);
      gl.uniform3fv(trees.uRight, this.right);
      gl.uniform1i(trees.uPine, 3);
      draw(this.treeRows);
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    }
    gl.bindVertexArray(null);
    return true;
  }

  destroy() {
    this.canvas?.removeEventListener('webglcontextlost', this._onLost);
    this.canvas?.removeEventListener('webglcontextrestored', this._onRestore);
    const gl = this.gl;
    if (gl) {
      for (const item of [this.terrain, this.water, this.pines]) if (item) gl.deleteProgram(item.prog);
      for (const buffer of [this.vertices, this.treeData, this.treeIndices, this.landIndices, this.waterIndices]) if (buffer) gl.deleteBuffer(buffer);
      for (const vao of [this.mesh, this.trees]) if (vao) gl.deleteVertexArray(vao);
      for (const texture of this.textures || []) gl.deleteTexture(texture);
    }
    this.gl = this.state = null;
    this.ready = this.hasMesh = false;
  }
}
