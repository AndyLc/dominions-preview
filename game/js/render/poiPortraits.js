// A single, isolated miniature of the campaign's landmark pass. Portraits are
// snapshots, not live views: opening the inspector again does no drawing.
import { POI_TYPES, TILE_SIZE } from '../data/constants.js';
import { buildLandmarks } from './landmarks.js';
import { buildHomes, HOME_LOOKS } from './homes.js';
import {
  program, shadows, shadowVS, shadowFS, landmarkVS, landmarkFS, particleVS, particleFS,
  createSunBuffer, mapNoise, pineTexture,
} from './map3d.js';

const cache = new Map();
let canvas, studio;
const WORLD = 256, SHADOW = 256;
const GROUND = 18;
const YAW = -.24, PITCH = .47;
const cy = Math.cos(YAW), sy = Math.sin(YAW), cp = Math.cos(PITCH), sp = Math.sin(PITCH);

// Beyond the forecourt: layers of mist, broken ridgelines and the map's pines.
// Project the lower half onto the actual floor for contact and cast shadows.
const landscapeVS = `#version 300 es
out vec2 uv;
void main() {
  uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(2.*uv-1.,0.,1.);
}`;
const landscapeFS = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D uNoise, uPine;
uniform vec4 uFrame;
uniform vec2 uRight;
uniform bool uReef;
out vec4 color;
${shadows}
float noiseAt(vec2 p) { return textureLod(uNoise,p/256.,0.).r-.5; }
float rough(vec2 p) {
  return noiseAt(p)+.53*noiseAt(p*2.3)+.26*noiseAt(p*5.7)+.11*noiseAt(p*13.);
}
void main() {
  vec2 q=(uv-.5)*vec2(uFrame.x,1.);
  float seed=uFrame.w;
  vec3 sky=vec3(0.), earth=vec3(0.);
  if(q.y>-.25){
    float cloud=rough(q*vec2(3.,10.)+seed);
    sky=mix(vec3(.95,.74,.52),vec3(.18,.23,.29),uv.y+.29*cloud);
    sky+=vec3(.4,.29,.16)*max(0.,1.-length(q-vec2(-.37,.15))*1.5);
    for(int i=0;i<3;i++){
      float k=float(i);
      float ridge=.18-.11*k+.21*rough(vec2(q.x*2.+13.*k,seed))+.04*rough(vec2(q.x*18.,k+seed));
      vec3 rock=mix(vec3(.4,.42,.43),vec3(.12,.17,.18),k*.5);
      sky=mix(sky,rock+.09*cloud,smoothstep(-.01,.01,ridge-q.y));
    }
    for(int i=0;i<3;i++){
      float k=float(i);
      float x=(q.x+5.4*k+seed)*(15.-5.5*k);
      float h=(.15+.07*k)*(1.+.91*noiseAt(vec2(floor(x),3.+k)));
      float base=-.12-.057*k+.13*rough(vec2(q.x*3.,k+seed));
      float t=(q.y-base)/h;
      vec4 pine=textureLod(uPine,vec2(x*.25,clamp(1.-t,.01,.99)),1.2);
      vec3 wood=mix(vec3(.2,.26,.25),pine.rgb*.55,.22+.32*k);
      sky=mix(sky,wood,t<0.?1.:pine.a*step(t,1.));
    }
    sky=mix(sky,vec3(.94,.79,.55),.32*exp(-23.*pow(abs(q.y+.08),2.)));
  }
  float v=q.y*uFrame.y+uFrame.z;
  if(q.y<0.){
    vec2 xz=vec2(q.x*uFrame.y,-v/${sp});
    vec2 field=mat2(uRight,vec2(-uRight.y,uRight.x))*xz;
    vec3 p=vec3(field.x+uSize.x*.5,${GROUND}.0,field.y+uSize.y*.5);
    float grit=rough(field*1.9);
    float turf=rough(field*.11);
    earth=mix(vec3(.24,.27,.17),vec3(.45,.37,.27),.48+turf)+.16*grit;
    if(uReef) earth=vec3(.13,.24,.28)+.11*rough(field*vec2(.19,1.9))+.04*grit;
    earth*=.36+.64*shadow(p);
  }
  vec3 lit=mix(sky,earth,smoothstep(0.,.25,-q.y));
  float vignette=smoothstep(.2,1.1,length((uv-.5)*vec2(2.,1.56)));
  color=vec4(lit*(1.-.78*vignette)+.045*noiseAt(gl_FragCoord.xy),1.);
  gl_FragDepth=clamp(.5+v*${cp / sp / 512},.001,1.);
}`;

function makeStudio(gl) {
  const surface = program(gl, landscapeVS, landscapeFS);
  const solid = program(gl, landmarkVS, landmarkFS);
  const particles = program(gl, particleVS, particleFS);
  const sun = program(gl, shadowVS, shadowFS);
  const vertices = gl.createBuffer(), indices = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
  gl.enableVertexAttribArray(0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
  const texture = i => {
    gl.activeTexture(gl.TEXTURE0 + i);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    return tex;
  };
  texture(0);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, mapNoise());
  gl.generateMipmap(gl.TEXTURE_2D);
  const depth = createSunBuffer(gl, texture(1), SHADOW);
  texture(2);
  // The same fully visible texel for every sight() lookup, including smoke.
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 1, 1, 0, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array([255,255]));
  texture(3);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pineTexture());
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.enable(gl.DEPTH_TEST);
  return { gl, surface, solid, particles, sun, depth };
}

// Waiting for a WebGL canvas toDataURL() on the click path stalls the entire
// map. Queue a GPU copy and only read it after its fence has signalled.
function snapshot(gl, width, height, key) {
  const output = document.createElement('canvas');
  output.width = width;
  output.height = height;
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
  gl.bufferData(gl.PIXEL_PACK_BUFFER, width*height*4, gl.STREAM_READ);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  const source = studio;
  output.ready = new Promise(resolve => {
    const finish = () => {
      const status = studio === source && !gl.isContextLost()
        ? gl.clientWaitSync(fence, 0, 0) : gl.WAIT_FAILED;
      if (status === gl.TIMEOUT_EXPIRED) {
        requestAnimationFrame(finish);
        return;
      }
      if (status === gl.WAIT_FAILED) {
        if (studio === source && !gl.isContextLost()) {
          gl.deleteSync(fence);
          gl.deleteBuffer(buffer);
        }
        if (cache.get(key) === output) cache.delete(key);
        resolve(false);
        return;
      }
      gl.deleteSync(fence);
      const row = width*4, pixels = new Uint8ClampedArray(row*height);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixels);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.deleteBuffer(buffer);
      const frame = new ImageData(width, height);
      for (let i = 0; i < height; i++) {
        frame.data.set(pixels.subarray(i*row, (i+1)*row), (height-1-i)*row);
      }
      output.getContext('2d').putImageData(frame, 0, 0);
      resolve(true);
    };
    requestAnimationFrame(finish);
  });
  return output;
}

function render(poi, ownerColor, secondaryColor, width, height, key, home) {
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 260;
    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      studio = null;
    });
    canvas.addEventListener('webglcontextrestored', () => { studio = undefined; });
  }
  if (studio === undefined) {
    const gl = canvas.getContext('webgl2', {alpha:false, antialias:true});
    try {
      studio = gl ? makeStudio(gl) : null;
    } catch (error) {
      studio = null;
      if (!gl?.isContextLost()) console.warn('Landmark portraits unavailable', error);
    }
  }
  if (!studio || studio.gl.isContextLost()) return null;
  const { gl, surface, solid, particles, sun, depth } = studio;
  // A thumbnail only needs a smaller viewport, not a new drawing buffer.
  if (canvas.width < width) canvas.width = width;
  if (canvas.height < height) canvas.height = height;

  // The builder uses the tile ID to rotate the masonry. Keep its gate in view.
  const tile = { id: 8, x: WORLD/2, y: WORLD/2, poi, passable: true, terrain: 'plains',
    ownerId: ownerColor ? 'owner' : null };
  const owner = { color: ownerColor, secondaryColor };
  const batch = home
    ? buildHomes({ provinces: {[tile.id]:tile}, tileSize:TILE_SIZE }, [{id:tile.id,...home}], () => GROUND)
    : buildLandmarks({ provinces: [tile], tileSize: TILE_SIZE }, { owner }, () => GROUND);
  const v = batch.vertices;
  // Fit the projected silhouette, ignoring the buried part of the foundation.
  let top = 0, bottom = 0, radius = 0;
  for (let i = 0; i < v.length; i += 7) {
    const x = v[i] - tile.x, y = Math.max(0, v[i+1] - GROUND), z = v[i+2] - tile.y;
    const up = y*cp - (x*sy + z*cy)*sp;
    top = Math.max(top, up);
    bottom = Math.min(bottom, up);
    radius = Math.max(radius, Math.abs(x*cy - z*sy));
  }
  const aspect = width/height, span = Math.max(top-bottom, 2*radius/aspect)*1.09;
  const middle = (top+bottom)*.5, sx = 2/(aspect*span), sv = 2/span;
  const mvp = new Float32Array([
    cy*sx, -sy*sp*sv, -sy*cp/256, 0,
    0, cp*sv, -sp/256, 0,
    -sy*sx, -cy*sp*sv, -cy*cp/256, 0,
    0, -middle*sv, 0, 1,
  ]);
  for (let i=0; i<3; i++) mvp[12+i] -= mvp[i]*tile.x + mvp[4+i]*GROUND + mvp[8+i]*tile.y;
  // Match the perspective shader's gl_Position.w for particle sizing.
  const distance = span*1.635;
  for (let i=0; i<16; i++) mvp[i] *= distance;
  const use = ({prog, uniforms:u}) => {
    gl.useProgram(prog);
    if (u.uSize) gl.uniform2f(u.uSize, WORLD, WORLD);
    if (u.uSunDepth) gl.uniform1i(u.uSunDepth, 1);
    if (u.uMVP) {
      gl.uniformMatrix4fv(u.uMVP, false, mvp);
      gl.uniform2f(u.uResolution, width, height);
      gl.uniform1i(u.uFog, 2);
      gl.uniform2f(u.uFogSize, WORLD, WORLD);
    }
    return u;
  };
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STREAM_DRAW);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(batch.indices), gl.STREAM_DRAW);
  gl.bindFramebuffer(gl.FRAMEBUFFER, depth);
  gl.viewport(0, 0, SHADOW, SHADOW);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  use(sun);
  gl.drawElements(gl.TRIANGLES, batch.indices.length, gl.UNSIGNED_INT, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, width, height);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  const bg = use(surface);
  gl.uniform1i(bg.uPine, 3);
  gl.uniform1i(bg.uReef, home?.look === 'reef');
  gl.uniform2f(bg.uRight, cy, -sy);
  const seed = home ? HOME_LOOKS.indexOf(home.look) : Object.keys(POI_TYPES).indexOf(poi);
  gl.uniform4f(bg.uFrame, aspect, span, middle, seed*4.7);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const lm = use(solid);
  gl.uniform3f(lm.uEye, tile.x+sy*cp*distance, GROUND+middle+sp*distance, tile.y+cy*cp*distance);
  gl.uniform1f(lm.uDistance, distance);
  gl.enable(gl.CULL_FACE);
  gl.drawElements(gl.TRIANGLES, batch.indices.length, gl.UNSIGNED_INT, 0);
  gl.disable(gl.CULL_FACE);
  if (batch.particles.length) {
    use(particles);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(batch.particles), gl.STREAM_DRAW);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.drawArraysInstanced(gl.POINTS, 0, batch.particles.length/7, 5);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
  return snapshot(gl, width, height, key);
}

/** Mount the returned 2x canvas directly. Its `ready` promise resolves after
 * painting. Returns null for plain terrain or if WebGL is unavailable. */
export function getPoiPortrait(tileOrPoiKey, options) {
  const poi = typeof tileOrPoiKey === 'string' ? tileOrPoiKey : tileOrPoiKey?.poi;
  if (!Object.hasOwn(POI_TYPES, poi)) return null;
  return portrait(poi, options);
}

export function getHomePortrait(look, {cleared = false, width, height} = {}) {
  if (!HOME_LOOKS.includes(look)) return null;
  return portrait(null, {width,height}, {look,cleared});
}

function portrait(poi, { ownerColor, secondaryColor, width = 400, height = 130 } = {}, home) {
  width = Math.max(1, Math.round(width*2));
  height = Math.max(1, Math.round(height*2));
  const key = [home ? `home:${home.look}:${home.cleared}` : poi, ownerColor, ownerColor && secondaryColor, width, height].join(':');
  const cached = cache.get(key);
  if (cached) {
    if (!cached.parentNode) return cached;
    // A list can contain two identical sites. Never move an existing portrait.
    const copy = document.createElement('canvas');
    copy.width = cached.width;
    copy.height = cached.height;
    copy.ready = cached.ready.then(ok => {
      if (ok) copy.getContext('2d').drawImage(cached, 0, 0);
      return ok;
    });
    return copy;
  }
  const result = render(poi, ownerColor, secondaryColor, width, height, key, home);
  if (result) {
    if (cache.size >= 64) cache.delete(cache.keys().next().value);
    cache.set(key, result);
  }
  return result;
}

export function preloadPoiPortraits() {
  const warm = () => getPoiPortrait('great_spire');
  if (window.requestIdleCallback) window.requestIdleCallback(warm);
  else setTimeout(warm, 0);
}
