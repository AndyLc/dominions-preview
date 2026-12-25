// Thrones of Ash — battlefield relief and the shared WebGL / miniature camera.
export const RAD = Math.PI / 180;
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mix = (a, b, t) => a + (b - a) * t;
function smooth(t) {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
}
const NEAR = .1;

// Stretch only the outermost grid rows, beyond the finely sampled valley rim.
// This also covers the corners of wide, high-altitude views aimed at a field edge.
function skirt(index, count, factor) {
  const edge = clamp(index, 18, count - 19);
  return edge + (index - edge) * factor;
}

// Grass/soil, rock, low fog, storm sky, light, weather, ridge amplitude.
const palettes = {
  plains:     ['#646442', '#5b5140', '#a3a9a6', '#33465c', '#ffe5bb', 'dust', 19],
  forest:     ['#485c32', '#473b2d', '#90aca0', '#192e38', '#dbf1d1', 'spores', 21],
  hills:      ['#68633e', '#534739', '#adbbb6', '#283c49', '#ffe4b8', 'dust', 24],
  highlands:  ['#686749', '#575451', '#9eafbf', '#243345', '#e4edff', 'rain', 28],
  mountains:  ['#66675b', '#555353', '#a6bbd0', '#223649', '#e0ecff', 'rain', 28],
  swamp:      ['#474e2c', '#303d31', '#9cae91', '#1d3230', '#e7edb8', 'mist', 16],
  desert:     ['#a58356', '#7d5239', '#c69c6f', '#4f2f33', '#ffe6b0', 'sand', 19],
  tundra:     ['#929da2', '#666c74', '#c5d6df', '#1c314d', '#edfdff', 'snow', 26],
  volcanic:   ['#423535', '#2d2323', '#b85a39', '#280e1b', '#ff9449', 'embers', 28],
  wastes:     ['#523d33', '#302729', '#b16d52', '#321b23', '#ffa656', 'embers', 24],
  wasteland:  ['#70513c', '#493532', '#bf8f71', '#3d2733', '#ffbb72', 'dust', 22],
  coast:      ['#968864', '#4c5354', '#a6bfcb', '#203848', '#fff5d2', 'spray', 18],
  ruins:      ['#656047', '#474447', '#b8af9e', '#302e3a', '#ffdfac', 'dust', 21],
};

export function random(seed) {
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
  const u = smooth(x - i), v = smooth(z - j);
  return mix(mix(hash(i,j,seed), hash(i+1,j,seed), u),
    mix(hash(i,j+1,seed), hash(i+1,j+1,seed), u), v);
}

const skyVS = `#version 300 es
uniform vec3 uRight, uUp, uForward;
uniform vec2 uLens;
out vec3 ray;
void main() {
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.;
  ray=uForward+uRight*p.x*uLens.x+uUp*p.y*uLens.y;
  gl_Position=vec4(p,1.,1.);
}`;

const skyFS = `#version 300 es
precision highp float;
in vec3 ray;
uniform sampler2D uNoise;
uniform vec3 uSky, uFog, uLight;
uniform float uTime;
out vec4 color;
void main() {
  vec3 dir=normalize(ray);
  vec2 bearing=normalize(dir.xz);
  float alt=max(0.,dir.y);
  vec2 p=bearing*vec2(.067,.075)/(alt+.085)+uTime*vec2(.0008,.0003);
  vec4 clouds=texture(uNoise,p*.19)*.53+texture(uNoise,p*.44)*.28+
              texture(uNoise,p*1.09)*.13+texture(uNoise,p*2.3)*.06;
  float storm=smoothstep(.33,.76,clouds.r+.12*clouds.b);
  vec3 sky=mix(uFog,uSky,smoothstep(-.02,.095,alt));
  sky+=vec3(.06,.03,.0)*exp(-alt*30.);
  sky=mix(sky,uSky*.86,storm*.4*smoothstep(.0,.052,alt));
  float moon=length(dir-normalize(vec3(-.62,.031,-.784)));
  sky+=uLight*(.16*exp(-moon*7.)+.56*exp(-moon*42.))*(1.-.62*storm);
  sky=mix(sky,uLight, (1.-smoothstep(.013,.014,moon))*(1.-.3*storm));
  float peaks=texture(uNoise,bearing*.047).b*.028+texture(uNoise,bearing*.24).r*.012+
              texture(uNoise,bearing*.95).g*.006;
  sky=mix(mix(uFog,uSky,.30),sky,smoothstep(peaks-.017,peaks-.015,dir.y));
  float range=texture(uNoise,bearing*.082).a*.026+texture(uNoise,bearing*.53).b*.013;
  sky=mix(mix(uFog,uSky,.43),sky,smoothstep(range-.04,range-.039,dir.y));
  sky=mix(uFog,sky,smoothstep(-.067,.009,dir.y));
  color=vec4(sky,1.);
}`;

const landVS = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
uniform mat4 uVP;
out vec3 P, N;
void main() {
  P=position; N=normal;
  gl_Position=uVP*vec4(position,1.);
}`;

const landFS = `#version 300 es
precision highp float;
in vec3 P, N;
uniform vec3 uEye, uSoil, uRock, uFog, uLight;
uniform vec4 uBounds, uClimate;
uniform sampler2D uNoise;
uniform float uDistance, uScale, uTile;
out vec4 color;
void main() {
  vec2 p=P.xz/uScale;
  vec4 broad=texture(uNoise,p/7610.);
  vec4 peat=texture(uNoise,(p+9.*broad.rg)/1620.);
  vec4 grit=texture(uNoise,(p+2.*peat.rg)/348.);
  vec4 fine=texture(uNoise,p/62.);
  vec4 fleck=texture(uNoise,P.xz/32.);
  float grain=dot(vec4(broad.r,peat.b,grit.g,fine.b)-.5,vec4(.35,.39,.36,.46))+.18*(fleck.r-.5);
  float sand=uClimate.x, frost=uClimate.y, lava=uClimate.z, water=uClimate.w;
  vec2 away=max(max(uBounds.xy-p,p-uBounds.zw),0.);
  float edge=length(away);
  float rim=smoothstep(0.,58.,edge);
  vec3 face=normalize(cross(dFdx(P),dFdy(P)));
  vec3 n=normalize(mix(normalize(N),face,.07+.32*rim));
  vec2 rough=(grit.ra-.5)*.29+(fine.rg-.5)*.42+(fleck.gb-.5)*.24;
  n=normalize(n+vec3(rough.x,0.,rough.y)*(.54+.72*rim));
  float stone=smoothstep(.05,.38,1.-n.y+.13*rim+.21*grain);
  float straw=smoothstep(.4,.76,.6*peat.g+.4*broad.a+.24*(grit.b-.5));
  float damp=smoothstep(.48,.8,.6*broad.r+.4*peat.r+.22*(grit.a-.5));
  vec3 soil=uSoil*(.9+.2*broad.b+.42*grain);
  soil=mix(soil,soil*vec3(1.3,1.15,.98)+vec3(.022,.014,.004),straw*.6);
  soil=mix(soil,soil*vec3(.78,.86,.8),damp*.6);
  // Two hosts have churned the middle of the field to mud.
  vec2 mid=(p-.5*(uBounds.xy+uBounds.zw))/(uBounds.zw-uBounds.xy);
  float churn=1.-smoothstep(.13,.4,length(mid*vec2(1.02,1.12))+.26*(peat.g-.5)+.16*(grit.r-.5));
  soil=mix(soil,vec3(.43,.34,.235)*(.86+.28*grit.g+.6*grain),churn*.5*(1.-lava)*(1.-.5*sand));
  vec3 rock=uRock*(.69+.65*peat.r+grain);
  soil=mix(soil,rock,clamp(stone+.46*rim+.18*grit.r,0.,1.));
  float road=abs(p.y-mix(uBounds.y,uBounds.w,.49)-4.*sin(p.x*.06)-6.*(broad.g-.5)+1.9*(peat.g-.5));
  float tracks=(1.-smoothstep(3.,8.,road+grain*5.))*(1.-rim);
  soil=mix(soil,vec3(.47,.375,.26)*(1.+.6*grain),tracks*.35*(1.-frost)*(1.-lava));
  soil*=1.-.17*tracks*(1.-smoothstep(.05,.39,abs(road-1.55)));
  float snow=smoothstep(.38,.74,.35*peat.b+.48*broad.g+.19*grit.g+P.y*.016/uScale)*frost*(1.-.62*churn);
  soil=mix(soil,vec3(.8,.86,.9)+grain*.26,snow*smoothstep(.5,.96,n.y));
  float pool=smoothstep(.56,.69,.56*broad.g+.33*peat.a+.11*grit.a)*water*(1.-rim);
  float puddle=smoothstep(.6,.7,.62*peat.a+.38*grit.a)*churn*(1.-sand)*(1.-lava)*(1.-frost);
  soil=mix(soil,vec3(.17,.255,.245)+.053*grit.r,pool);
  soil*=1.-.12*puddle;
  n=mix(n,vec3(0.,1.,0.),max(pool*.92,puddle*.8));
  float waves=sin(p.y*4.1+p.x*1.17+broad.b*22.+peat.b*5.);
  soil*=1.+waves*sand*.071*(1.-smoothstep(.28,.98,fwidth(p.y)));
  float crack=abs(peat.g-.5+.31*(grit.g-.5)+.081*(fine.r-.5));
  float seam=(1.-smoothstep(.008,.045,crack))*lava;
  soil*=1.-.4*seam;
  // The same late sun as the War Table: high on the left, behind the field.
  vec3 sun=normalize(vec3(-.66,.64,-.48));
  vec3 view=normalize(uEye-P);
  float light=max(0.,dot(n,sun));
  // Broken cloud drags pools of late sun and cold shade across the valley.
  float cloud=smoothstep(.3,.7,.7*texture(uNoise,p/19500.+.13).g+.3*texture(uNoise,p/6400.).b);
  vec3 lit=soil*(vec3(.47,.49,.55)*(.62+.42*n.y)+uLight*light*mix(1.,1.36,cloud));
  lit+=uLight*pow(max(0.,dot(n,normalize(sun+view))),32.)*(.022+.28*pool+.13*puddle+.11*snow);
  lit+=vec3(.52,.15,.035)*seam*smoothstep(.44,.8,broad.g);
  lit+=uFog*.12*rim*pow(1.-max(0.,dot(view,n)),2.);
  if(uTile>0.) {
    vec2 tile=(P.xz-uBounds.xy*uScale)/uTile;
    vec2 pixel=max(fwidth(tile),vec2(.0001));
    vec2 grid=abs(fract(tile-.5)-.5)/pixel;
    float line=1.-smoothstep(.12,.92,min(grid.x,grid.y));
    float clarity=1.-smoothstep(.08,.36,max(pixel.x,pixel.y));
    vec2 block=abs(fract(tile/8.-.5)-.5)*8./pixel;
    float major=(1.-smoothstep(.3,1.3,min(block.x,block.y)))*(1.-smoothstep(.5,1.6,max(pixel.x,pixel.y)));
    lit=mix(lit,vec3(.93,.85,.66),max(line*clarity*.09,major*.15)*(1.-smoothstep(0.,.35,edge)));
  }
  float dist=distance(uEye,P)/uScale;
  float mist=smoothstep(uDistance*.74,uDistance+209.,dist);
  float veil=.46*mist+.1*rim+.15*rim*(1.-smoothstep(2.,14.,P.y/uScale));
  // Haze takes the sun's colour in its direction, and stays cold away from it.
  vec3 air=mix(uFog*.92,uLight*.86,.4*pow(max(0.,dot(-view,normalize(vec3(-.62,-.1,-.784)))),5.));
  lit=mix(lit,air,clamp(veil,0.,.8));
  lit=mix(lit,air,smoothstep(.25,1.,smoothstep(262.,505.,edge)));
  lit=mix(lit,uFog,max(smoothstep(262.,505.,edge),smoothstep(410.,640.,dist)));
  lit=mix(vec3(dot(lit,vec3(.3,.59,.11))),lit,.94);
  lit=max(lit,mix(vec3(.115,.105,.1),uFog,.08));
  lit=min(lit,.6+.3*(1.-exp(-max(lit-.6,0.)/.3)));
  color=vec4(lit,1.);
}`;

function program(gl, vs, fs) {
  const handle = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(handle, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(handle);
  if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(handle));
  const uniforms = {};
  for (let i = 0; i < gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS); i++) {
    const { name } = gl.getActiveUniform(handle, i);
    uniforms[name] = gl.getUniformLocation(handle, name);
  }
  return { handle, uniforms };
}

export class Battle3D {
  constructor() {
    this.viewProj = new Float32Array(16);
    this.ready = false;
    this.canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    this.canvas?.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      this.ready = false;
    });
    this.canvas?.addEventListener('webglcontextrestored', () => this._init());
  }

  _init() {
    try {
      const gl = this.gl = this.canvas?.getContext('webgl2', {
        alpha: false, antialias: false, preserveDrawingBuffer: true,
      });
      if (!gl) return;
      this.sky = program(gl, skyVS, skyFS);
      this.land = program(gl, landVS, landFS);
      this.mesh = gl.createVertexArray();
      this.vertices = gl.createBuffer();
      this.indices = gl.createBuffer();
      this.texture = gl.createTexture();
      this.ready = true;
      this._upload();
    } catch (err) {
      this.ready = false;
      console.warn('Battle relief using software projection:', err);
    }
  }

  load(bounds, terrain, seed, spire) {
    this.bounds = bounds;
    this.terrain = Object.hasOwn(palettes, terrain) ? terrain : 'plains';
    this.seed = seed;
    const [soil, rock, fog, sky, light, weather, height] = palettes[this.terrain];
    this.biome = { soil, rock, fog, sky, light, weather, height };
    this.picture = null;
    const { minX, maxX, minY, maxY } = bounds;
    // Author the relief in legacy 288-wide landscape units; sample and project
    // in replay coordinates. The new field has a 520 × 360 skirt on each side.
    const scale = this.scale = Math.max(maxX - minX, maxY - minY) / 288;
    const step = this.step = 3 * scale;
    const marginX = scale * (520 / 3), marginZ = scale * 120;
    this.far = 2400 * scale;
    this.fort = spire ? { x: maxX - 22 * scale, z: minY - 21 * scale } : null;
    this.x0 = minX - marginX;
    this.z0 = minY - marginZ;
    this.cols = Math.ceil((maxX - minX + 2 * marginX) / step) + 1;
    this.rows = Math.ceil((maxY - minY + 2 * marginZ) / step) + 1;
    this.xs = Float32Array.from({ length: this.cols }, (_, i) => this.x0 + skirt(i, this.cols, 8) * step);
    this.zs = Float32Array.from({ length: this.rows }, (_, j) => this.z0 + skirt(j, this.rows, 8) * step);
    this.heights = new Float32Array(this.cols * this.rows);
    for (let j = 0; j < this.rows; j++) {
      const wz = this.zs[j], z = wz / scale;
      for (let i = 0; i < this.cols; i++) {
        const wx = this.xs[i], x = wx / scale;
        const edge = Math.hypot(Math.max(minX - wx, 0, wx - maxX), Math.max(minY - wz, 0, wz - maxY)) / scale;
        const low = noise(x / 36, z / 36, seed);
        const mid = noise(x / 15, z / 15, seed + 281);
        const fine = noise(x / 6, z / 6, seed + 371);
        const valley = low * 2.1 + mid * .74 + fine * .16;
        const spine = 1 - Math.abs(2 * noise((x + 9 * mid) / 28, (z + low * 12) / 28, seed + 613) - 1);
        const ridge = height * (.13 + .42 * spine ** 2 + .27 * low + .19 * mid + .11 * fine);
        const hills = smooth(edge / 86) * ridge + smooth(edge / 28) * (mid * 5 + fine * 1.5);
        const hill = this.fort ? 9 * smooth(1 - Math.hypot(wx - this.fort.x, wz - this.fort.z) / (26 * scale)) : 0;
        // Keep every line of sight into the playable valley clear at minimum pitch.
        this.heights[j * this.cols + i] = scale * Math.min(85 / 3, 3 + .205 * edge, valley + hills + hill);
      }
    }
    if (this.gl === undefined) this._init();
    else if (this.ready) this._upload();
  }

  getTerrainHeight(x, z) {
    if (!this.heights) return 0;
    const u = clamp(skirt((x - this.x0) / this.step, this.cols, 1 / 8), 0, this.cols - 1);
    const v = clamp(skirt((z - this.z0) / this.step, this.rows, 1 / 8), 0, this.rows - 1);
    const i = Math.min(Math.floor(u), this.cols - 2), j = Math.min(Math.floor(v), this.rows - 2);
    const t = u - i, s = v - j, k = j * this.cols + i, h = this.heights;
    // Piecewise linear interpolation on the very same diagonal as the index buffer.
    return t + s <= 1
      ? h[k] * (1 - t - s) + h[k + 1] * t + h[k + this.cols] * s
      : h[k + 1] * (1 - s) + h[k + this.cols] * (1 - t) + h[k + this.cols + 1] * (t + s - 1);
  }

  _upload() {
    const { gl, cols, rows, heights, xs, zs, biome, bounds, terrain } = this;
    const data = new Float32Array(rows * cols * 6);
    const indices = new Uint32Array((rows - 1) * (cols - 1) * 6);
    let n = 0;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i, p = k * 6;
        data[p] = xs[i];
        data[p + 1] = heights[k];
        data[p + 2] = zs[j];
        data[p + 3] = i && i < cols - 1 ? (heights[k - 1] - heights[k + 1]) / (xs[i + 1] - xs[i - 1]) : 0;
        data[p + 4] = 1;
        data[p + 5] = j && j < rows - 1 ? (heights[k - cols] - heights[k + cols]) / (zs[j + 1] - zs[j - 1]) : 0;
        if (i === cols - 1 || j === rows - 1) continue;
        indices[n++] = k; indices[n++] = k + cols; indices[n++] = k + 1;
        indices[n++] = k + 1; indices[n++] = k + cols; indices[n++] = k + cols + 1;
      }
    }
    this.indexCount = n;
    gl.bindVertexArray(this.mesh);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertices);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    for (let i = 0; i < 2; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, i * 12);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const rand = random(this.seed);
    const texture = Uint8Array.from({ length: 256 * 256 * 4 }, () => rand() * 256);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, texture);
    gl.generateMipmap(gl.TEXTURE_2D);
    for (const { handle, uniforms } of [this.sky, this.land]) {
      gl.useProgram(handle);
      for (const key of ['Soil', 'Rock', 'Fog', 'Light', 'Sky']) {
        const uniform = uniforms['u' + key];
        if (uniform) gl.uniform3fv(uniform, biome[key.toLowerCase()].slice(1).match(/../g).map(s => parseInt(s, 16) / 255));
      }
      const fog = biome.fog.slice(1).match(/../g).map(s => parseInt(s, 16) / 255);
      gl.clearColor(...fog, 1);
    }
    const u = this.land.uniforms;
    gl.uniform1f(u.uScale, this.scale);
    gl.uniform4f(u.uBounds, bounds.minX / this.scale, bounds.minY / this.scale,
      bounds.maxX / this.scale, bounds.maxY / this.scale);
    gl.uniform4f(u.uClimate, terrain === 'desert' ? 1 : terrain === 'coast' ? .6 : 0,
      terrain === 'tundra' ? 1 : terrain === 'mountains' ? .66 : 0,
      terrain === 'volcanic' ? 1 : terrain === 'wastes' ? .62 : 0,
      terrain === 'swamp' ? 1 : terrain === 'coast' ? .7 : 0);
    this.lastFrame = null;
  }

  setCamera(camera, width, height) {
    const { yaw, pitch, distance, targetX, targetZ, fov } = camera;
    const s = Math.sin(yaw), c = Math.cos(yaw), h = Math.sin(pitch), v = Math.cos(pitch);
    this.width = width;
    this.height = height;
    this.focalLen = height / (2 * Math.tan(fov / 2));
    this.distance = distance;
    const R = this.right = [c, 0, s];
    const U = this.up = [h * s, v, -h * c];
    const F = this.forward = [v * s, -h, -v * c];
    const E = this.eye = [targetX - distance * F[0], this.getTerrainHeight(targetX, targetZ) + distance * h,
      targetZ - distance * F[2]];
    // Column-major perspective × lookAt, with positive clip W along F.
    const m = this.viewProj;
    const far = this.far || 7200;
    const a = (far + NEAR) / (far - NEAR), b = -2 * far * NEAR / (far - NEAR);
    for (let k = 0; k < 3; k++) {
      m[k * 4] = R[k] * 2 * this.focalLen / width;
      m[k * 4 + 1] = U[k] * 2 * this.focalLen / height;
      m[k * 4 + 2] = a * F[k];
      m[k * 4 + 3] = F[k];
    }
    for (let k = 0; k < 4; k++) {
      m[12 + k] = (k === 2 ? b : 0) - m[k] * E[0] - m[4 + k] * E[1] - m[8 + k] * E[2];
    }
  }

  project(x, y, z) {
    const m = this.viewProj;
    const depth = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (depth <= NEAR || depth >= this.far) return { sx: 0, sy: 0, depth, scale: 0, visible: false };
    const sx = (1 + (m[0] * x + m[4] * y + m[8] * z + m[12]) / depth) * this.width * .5;
    const sy = (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / depth) * this.height * .5;
    return { sx, sy, depth, scale: this.focalLen / depth, visible: true };
  }

  ground(x, z) {
    return this.project(x, this.getTerrainHeight(x, z), z);
  }

  // Paths are sampled in world space, not painted as flattened screen ellipses.
  groundPath(ctx, x, z, radius, sides) {
    ctx.beginPath();
    for (let i = 0; i < sides; i++) {
      const a = i * Math.PI * 2 / sides;
      const p = this.ground(x + radius * Math.cos(a), z + radius * Math.sin(a));
      if (!p.visible) {
        ctx.beginPath();
        return;
      }
      ctx.lineTo(p.sx, p.sy);
    }
    ctx.closePath();
  }

  render(ctx, dpr, time, moving, gridSpacing = 0) {
    if (!this.ready) {
      this._software(ctx, gridSpacing);
      return;
    }
    const { gl, canvas, width, height, focalLen } = this;
    // Keep painted sprites at native DPR; cap the terrain fill rate on larger screens.
    const res = Math.min(dpr, Math.sqrt((moving ? 680000 : 1900000) / (width * height)));
    const w = Math.max(1, Math.round(width * res)), h = Math.max(1, Math.round(height * res));
    const skyTick = this.forward[1] > -.36 ? Math.floor(time * 12) : 0;
    const key = `${w}:${h}:${skyTick}:${gridSpacing}:${this.viewProj}`;
    if (key !== this.lastFrame) {
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (this.forward[1] > -.46) {
        gl.disable(gl.DEPTH_TEST);
        gl.useProgram(this.sky.handle);
        const sky = this.sky.uniforms;
        gl.uniform3fv(sky.uRight, this.right);
        gl.uniform3fv(sky.uUp, this.up);
        gl.uniform3fv(sky.uForward, this.forward);
        gl.uniform2f(sky.uLens, width / (2 * focalLen), height / (2 * focalLen));
        gl.uniform1f(sky.uTime, time);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(this.land.handle);
      const land = this.land.uniforms;
      gl.uniformMatrix4fv(land.uVP, false, this.viewProj);
      gl.uniform3fv(land.uEye, this.eye);
      gl.uniform1f(land.uDistance, this.distance / this.scale);
      gl.uniform1f(land.uTile, gridSpacing);
      gl.bindVertexArray(this.mesh);
      gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_INT, 0);
      gl.bindVertexArray(null);
      this.lastFrame = key;
    }
    ctx.drawImage(canvas, 0, 0, width, height);
  }

  // The mean colour the ground renders in around some places, read from the picture itself.
  // The picture is taken once per battle, from whichever camera is set at the time.
  sampleGround(places) {
    if (!this.picture) {
      const probe = document.createElement('canvas');
      probe.width = 160; probe.height = 90;
      const ctx = probe.getContext('2d', { willReadFrequently: true });
      ctx.scale(160 / this.width, 90 / this.height);
      this.render(ctx, 1, 0, true);
      this.picture = ctx.getImageData(0, 0, 160, 90).data;
    }
    const sum = [0, 0, 0];
    let count = 0;
    for (const [x, z] of places) {
      const p = this.ground(x, z);
      const u = Math.round(p.sx / this.width * 160), v = Math.round(p.sy / this.height * 90);
      if (!p.visible || u < 3 || v < 2 || u > 156 || v > 87) continue;
      for (let j = v - 2; j <= v + 2; j++) {
        for (let i = u - 3; i <= u + 3; i++, count++) {
          for (let k = 0; k < 3; k++) sum[k] += this.picture[(j * 160 + i) * 4 + k];
        }
      }
    }
    return count ? sum.map(v => v / count) : this.biome.soil.slice(1).match(/../g).map(v => parseInt(v, 16));
  }

  drawGrid(ctx, spacing = 12) {
    const { minX, maxX, minY, maxY } = this.bounds;
    ctx.save();
    ctx.strokeStyle = 'rgba(250,225,166,.21)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const across of [false, true]) {
      const start = across ? minY : minX, end = across ? maxY : maxX;
      const from = across ? minX : minY, to = across ? maxX : maxY;
      const count = Math.ceil((end - start) / spacing);
      for (let k = 0; k <= count; k++) {
        const fixed = mix(start, end, k / count);
        let move = true;
        for (let t = from; t < to + 4; t += 4) {
          const p = across ? this.ground(Math.min(t, to), fixed) : this.ground(fixed, Math.min(t, to));
          if (p.depth < 1) { move = true; continue; }
          if (move) ctx.moveTo(p.sx, p.sy);
          else ctx.lineTo(p.sx, p.sy);
          move = false;
        }
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  _software(ctx, gridSpacing) {
    const { width, height, biome } = this;
    const horizon = height / 2 + this.focalLen * this.forward[1] / this.up[1];
    const g = ctx.createLinearGradient(0, horizon - height * .22, 0, height);
    g.addColorStop(0, biome.sky);
    const line = height * .22 / (height * 1.22 - horizon);
    g.addColorStop(line, biome.fog);
    g.addColorStop(line + .2, biome.soil);
    g.addColorStop(1, biome.rock);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
    if (gridSpacing) this.drawGrid(ctx, gridSpacing);
  }

  destroy() {
    const gl = this.gl;
    if (!gl) return;
    gl.deleteProgram(this.sky?.handle);
    gl.deleteProgram(this.land?.handle);
    gl.deleteBuffer(this.vertices);
    gl.deleteBuffer(this.indices);
    gl.deleteVertexArray(this.mesh);
    gl.deleteTexture(this.texture);
    this.ready = false;
  }
}
