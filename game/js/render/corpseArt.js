// Ground-plane artwork. One standing height is 160 paint units; the origin is
// the centre of the body. Nothing in this module reads the living sprite atlas.
import { createCanvas, darken, glow, lighten, makeSeededRng, mixHex, rgba } from './paintKit.js';

export const BODY_SCALE = 160;
const ink = '#171313', ivory = '#b69a6e', iron = '#585661', bronze = '#89623b';

function brush(canvas) {
  const c = canvas.getContext('2d');
  c.translate(canvas.width / 2, canvas.height / 2);
  c.lineJoin = c.lineCap = 'round';
  function path(d, fill, rim = ink, width = 1.2) {
    const p = new Path2D(d);
    if (fill) { c.fillStyle = fill; c.fill(p); }
    if (rim) { c.strokeStyle = rim; c.lineWidth = width; c.stroke(p); }
  }
  function line(d, color, w = 1) { path(d, null, color, w); }
  function oval(x, y, w, h, color, a = 0) {
    c.beginPath();
    c.ellipse(x, y, w, h, a, 0, 2 * Math.PI);
    c.fillStyle = color;
    c.fill();
  }
  function shade(col, top, bottom, gloss = .3) {
    const g = c.createLinearGradient(-2, top, 2, bottom);
    g.addColorStop(0, mixHex(col, '#1e1311', .56));
    g.addColorStop(.16, col);
    g.addColorStop(.27, lighten(col, gloss * .8));
    g.addColorStop(.38, mixHex(col, '#666782', .15));
    g.addColorStop(.61, mixHex(col, '#241917', .54));
    g.addColorStop(.83, mixHex(col, '#100e17', .76));
    g.addColorStop(1, mixHex(col, '#33252a', .53));
    return g;
  }
  function studs(x, y, dx, dy, n, color) {
    for (let i = 0; i < n; i++, x += dx, y += dy) {
      oval(x, y, 1.12, 1.1, '#150d0c');
      oval(x - .15, y - .42, .78, .68, color);
      oval(x - .35, y - .63, .38, .36, '#fff0ce');
    }
  }
  function at(x, y, angle, draw, scale = 1) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.scale(scale, scale);
    draw();
    c.restore();
  }
  return { c, path, line, oval, shade, at, studs };
}

function skull({ path, line, shade, oval }, bone = ivory) {
  path('M-8 2Q-12-5-7-9Q-2-13 5-10Q11-8 9 0L10 3 6 4 5 9 1 11-5 9-6 5-9 4Z',
    shade(bone, -11, 11, .52));
  path('M-8-3Q-3-4-2-1L-4 3-7 2ZM2-1Q4-4 8-3L7 2 4 3ZM0 1L2 6-2 6Z', '#0e0909', null);
  line('M-7-6Q-3-10 3-9M-8 3L-5 4-3 6M-8-3L-5-4-2-2M2-2L5-4 8-4', lighten(bone, .45), 1.15);
  line('M2-10L-1-7 1-6-1-3M6 4L4 6M-4 9H5', '#47352a');
  for (let j = -3; j <= 4; j += 1.6) oval(j, 7.4, .54, 1.2, lighten(bone, .36));
}

function helm({ path, line, oval, shade, studs }, trim) {
  path('M-12 3Q-15-10-3-13Q7-15 11-5L10 7 4 12-7 10Z', shade(iron, -13, 12, .7));
  path('M-11-3Q-7-12 2-13L-1-7 5-4-2 1Z', '#9396a0', null);
  line('M-12-1Q-9-12 1-12M-5-7L-2-10', '#ede2cc', 1.3);
  path('M-12-3L-6-5 12-3 10 2-8 1Z', '#0c090b');
  path('M-10 0L2 2 12-1 8 8 1 13-8 9Z', shade('#747584', 0, 13, .54));
  path('M2 2L11 0 8 8 1 12Z', '#27232a', null);
  line('M-10 0L2 2 11-1M2 2L1 11', '#eddfc9', 1.1);
  line('M0-13Q-4-10-2-4M-12-4L-4-5 9-4M-7 9L1 12 8 8', trim, 1.3);
  line('M-6 3L-5 6M-3 4L-2 7M0 4L0 8M6-11L3-7 6-6 2-4', ink, 1.25);
  studs(-9, -6, 6, .1, 3, trim);
  oval(-8, -8, 1.5, .7, '#fff5d8', -.7);
}

function wheel({ oval, line, at, shade, studs }, metal) {
  oval(0, 1, 16, 16, ink);
  oval(0, 0, 15, 15, shade(metal, -14, 18));
  oval(0, 0, 12, 12, '#130e0c');
  for (let j = 0; j < 10; j++) at(0, 0, j * Math.PI / 5, () => {
    line('M0 0H12', darken(metal, .47), 2.6);
    line('M2-.8H11', lighten(metal, .13), .85);
    line('M12-2L14-3 15 1', '#432e20', 2.1);
    studs(13.6, -.4, 0, 0, 1, '#aea693');
  });
  oval(0, 0, 5, 5, ink);
  oval(0, 0, 4, 4, shade(iron, -4, 5));
  oval(0, 0, 2, 2, '#181211');
  line('M-13-7Q-7-17 4-14M-10 7Q-3 15 6 10M-3 0Q-2-4 1-3', '#c1ab87', .88);
}

function feather({ path, line, shade }, color) {
  path('M-14 0Q-11-6 1-6L-2-3 4-6 12-4 8-2 17-3Q8 4 1 4L-1 2-1 5Q-10 6-14 0Z', shade(color, -8, 10), ink, .8);
  line('M-18 2Q-8-1 14-3M-7 0L-2-4M0-1L7 0', lighten(color, .4), .9);
  line('M-10 2L-4 3M3-2L8-4', darken(color, .6), .8);
}

function tentacle({ path, line, shade, oval }, flesh) {
  path('M-17-5Q-9-9 1-1Q12 8 15-2Q15-7 11-4L13-7Q20-7 17 1Q12 12-1 5Q-11 0-17 5Z', shade(flesh, -8, 9));
  line('M-16-3Q-8-7 0 0T15 1', lighten(flesh, .42));
  for (let j = 0; j < 7; j++) {
    const x = -14 + j * 4, y = 2 + 3 * Math.sin(x * .19);
    oval(x, y, 1.6, 1.2, '#c1aa8d', .5);
    oval(x, y, .85, .66, '#442420', .5);
  }
}

function bat({ path, shade, line, oval }) {
  path('M-2-3Q-10-14-18-8L-14-6-17 4Q-11 0-10 6Q-6 2-3 9L1 4 6 8Q7 3 11 5Q12-1 17 1L14-9Q12-13 1-3Z', shade('#783038', -11, 9));
  line('M-15-8L-2-2-10 4M-15 1L-10-6M1-2L13-9 16 0M2-2L10 4', '#a46853', .85);
  oval(0, 0, 3.8, 7, shade('#504041', -8, 6), -.3);
  path('M-4-4L-6-10-2-7 2-10 1-4Z', '#312223');
}

function relic(b, type) {
  const { path, line, oval, shade, studs } = b;
  if (type === 'ankh') {
    const d = 'M0 16V-1C-16-20 16-20 0-1M-9 0H9';
    line(d, ink, 5);
    line(d, '#ba8534', 3.2);
    line('M-1 15V0M-8-1H8M-4-5Q-8-16 2-14', '#ffe2a0', 1);
    oval(0, 0, 2.3, 2.3, '#378c84');
    return;
  }
  const glass = type === 'vial';
  path('M-4-14H4L3-6Q15 4 7 11Q1 16-7 10Q-14 3-3-5Z', shade(glass ? '#6ea59b' : bronze, -9, 14, .62));
  if (glass) {
    path('M-8 3Q-4 0 8 2Q8 13 0 12Q-7 12-8 3Z', shade('#91aa37', -1, 14), null);
    line('M-2-9V-5Q-9 0-6 5M-5 7L-4 9', '#e2ffe4', 1.6);
    line('M-3-14H3', '#935736', 4);
  } else {
    line('M-9 0H9M-8 7H8M-5 11H6M-4-9H4', '#d5b068', 1.6);
    studs(-6, -2, 4, 0, 4, bronze);
    for (let x = -6; x < 8; x += 4) oval(x, 3, 1, 2, ink);
  }
  line('M-5-11H4', '#ebd8a5', 1.4);
}

function crystal({ path, line, shade }, color) {
  path('M-10 8L-6-4 8-17 11 3 5 11-4 15Z', shade(color, -17, 16, .7));
  path('M-9 8L7-15 3 3-4 14Z', darken(color, .4), null);
  line('M-9 7L-5-4 7-15 3 3-4 13M3 3L9 2', lighten(color, .72), 1.3);
  line('M-8 9L2 5 4 11', color, 1.2);
}

export function paintPart(type, primary, trim) {
  const canvas = createCanvas(40), b = brush(canvas);
  const { path, line, oval, shade, studs } = b;
  trim = mixHex(trim, bronze, .36);
  if (type !== 'spatter') glow(b.c, 0, 2, 19, 12, '#120b09', .84);
  switch (type) {
    case 'spatter':
      path('M-18 0Q-5-1 2-4Q7-8 11-4L13 0Q12 7 6 6L1 4-4 2Z',
        shade(primary, -7, 8, .17), darken(primary, .58), 1.5);
      line('M-8 0L4-3 7-4M3 3L7 4', lighten(primary, .24), 1.4);
      oval(16, 6, 2, 1.6, primary, .52);
      oval(-7, -6, 3.2, 1.4, darken(primary, .16), -.27);
      oval(-13, 5, 1.8, 1.1, primary);
      break;
    case 'plume': feather(b, mixHex(primary, '#e7d5b7', .77)); break;
    case 'tentacle': tentacle(b, '#698583'); break;
    case 'bat': bat(b); break;
    case 'ankh':
    case 'vial':
    case 'censer': relic(b, type); break;
    case 'crystal': crystal(b, '#63b3a5'); break;
    case 'ice': crystal(b, '#99c8dd'); break;
    case 'ember':
    case 'shard':
      crystal(b, '#55434c');
      if (type === 'ember') {
        glow(b.c, 0, 3, 18, 18, '#dd400e', .72);
        line('M7-12L2-3 6 1-3 8 0 12M6 1L9 2', '#ffb13c', 1.5);
      }
      break;
    case 'ash':
      for (let j = 0; j < 13; j++) oval(Math.cos(j * 2) * j, Math.sin(j * 3) * j, 4, 2,
        shade(j % 3 ? '#393332' : '#7d3633', -9, 10), j);
      break;
    case 'shot':
      oval(0, 0, 10, 10, ink);
      oval(0, 0, 9, 9, shade('#49474c', -9, 10, .48));
      line('M-7-4Q-3-10 3-7', '#d2c3a9', 1.4);
      break;
    case 'horn':
    case 'tooth':
      path('M-16-5Q-4 5 16-12Q8 7-10 10L-16 5Z', shade(type === 'horn' ? '#91644d' : ivory, -8, 10));
      line('M-14-3Q-5 3 13-9M-7 0L-5 8M-3-1L0 6', '#ebd0a0', 1.1);
      break;
    case 'cloth':
    case 'linen':
      path('M-17-2L-9-8 2-4 17-7 11-1 18-1 8 6 6 3-1 8-12 2-16 6Z',
        shade(type === 'linen' ? '#cab086' : primary, -8, 8));
      line('M-15-1L-9-6 2-2 14-5M-6 2L-1 5 6 2', type === 'linen' ? '#f4deb0' : trim, 1.2);
      break;
    case 'leaf':
      path('M-16 7L-11-2-6-2-3-8 0-5 5-10 17-8 11-4 13-2 5 1 7 4-4 3-8 8Z', shade('#7f9036', -10, 8));
      line('M-17 10L-7 2 15-8M-6 2L-3-6M0-1L8-1', '#b8ab57');
      break;
    case 'arrow':
      line('M-17 1H12M-10 8L8-8', ink, 3);
      line('M-17 0H12M-10 7L8-9', '#be9560', 1.25);
      path('M9-3L18 0 9 3 11 0ZM-9 0L-15-4-18-3-15 0-18 3-14 3Z', shade('#aaa29a', -3, 5), ink, .7);
      break;
    case 'blade':
      path('M-17 2L-9-2-10-6 9-4 17 0 5 5-9 6-8 2Z', shade('#918e8f', -6, 6));
      line('M-10-5L8-3 15 0M-5 0L12 0', '#e6e0cd');
      line('M-11-6L-11 6', trim, 2);
      break;
    case 'lock':
      path('M-16-5L-7-2-2-3 14-3 17 4-10 4-15 7Z', shade('#835031', -6, 7));
      line('M-6-3H15M-4 0L1-9-5-11M-2 4Q4 13 8 4', iron, 3.5);
      line('M-5-4H14M-5-1L0-9-5-10M-2 5Q4 12 7 5', '#dcd5bc');
      studs(-8, 1, 7, 0, 3, trim);
      break;
    case 'shield':
      path('M-14-9L-1-14 14-10 13 2 9 8 5 6 6 11 0 16Q-13 10-14-9Z',
        shade(mixHex(primary, '#15364b', .66), -17, 16), '#271914', 2.5);
      line('M-12-8L-1-12 12-9 11 1M-12-8Q-11 8 0 14M0-11V12M-11-4L11-3', '#59351e', 3.2);
      line('M-12-8L-1-12 12-9 11 1M-12-8Q-11 8 0 14M0-11V12M-11-4L11-3', trim, 1.8);
      line('M-12-7L-2-12M-1-10V9M-11-5L9-4', '#d7bd8c', .8);
      studs(-9, -9, 5.5, -.3, 4, trim);
      path('M14-5L6-2 7 0 2 2 6 1 3 5 8 2 10 3 14 1Z', ink, null);
      oval(0, -3, 3, 3, shade(iron, -6, 1, .62));
      break;
    case 'helm': helm(b, trim); break;
    case 'arm':
      path('M-14-2L-9-6 3-5 8-3 11-6 13-4 16-3 14 3 11 5-3 4-12 6Z', shade('#845b43', -6, 6));
      path('M-7-6L5-5 7 5-6 6Z', shade(iron, -7, 6));
      line('M-5-5L-4 5M3-4L4 4', trim, 1.3);
      line('M7-3L8 2M9-3L10 2M12-2L15-1M11 0L14 1M11 2L13 3', ink, 1.1);
      line('M-4-4L2-3M6-2L9-4', '#e2d6c0');
      path('M-8-6L-13-6-12-3-17-1-12 0-15 5-9 3-7 5Z', shade('#600f0c', -7, 7));
      line('M-15 1L-10-1-9 3', '#ac5437', 1.35);
      break;
    case 'skull': skull(b); break;
    case 'bone':
    case 'char':
      path('M-14 3Q-18 1-14 0Q-17-6-11-4L-9-2 9-2Q14-7 14-2L13 0Q17 6 10 4L8 2-9 2Z',
        shade(type === 'bone' ? ivory : '#544036', -4, 6));
      line('M-14-3L-11-2-6-1M-3-1L9-1 13-3', type === 'bone' ? '#dec594' : '#a9521a', 1.3);
      line('M-10 1L-4 0M-14 2L-12 1M11-3L12-1', '#56371f', 1);
      break;
    case 'cog': wheel(b, bronze); break;
    case 'wood':
      path('M-15-4L-5-2 11-6 16-3 5 0 11 1-8 5-4 2-16 3-9 0Z', shade('#88552e', -5, 6));
      line('M-8 1L12-4M-6 3L3 1', '#a07850', 1.1);
      line('M-12-2L-3-1 7-3M-4 4L4 2', '#261a13', 1);
      break;
    case 'meat':
      glow(b.c, -2, 0, 19, 10, '#430a09', .83);
      path('M-17 5Q-11 1-12-3L-9-5-8-3Q-7-7-1-4L3-6 4-2Q11-5 15 1L7 0Q3 7-4 3L-7 6-6 2Z',
        shade('#590c0d', -6, 6, .13), '#2b1010');
      line('M-11 0L-6-4-4-1 0-3M0 1L3-3M-8 3L-3 0M3 4L12 5', '#87251a', 1.3);
      line('M-6-2L-3-3M2-1L6-3', '#bd7050', .85);
      oval(-11, 7, 2, 1.2, '#4b0808');
      oval(9, 3, 1.4, 1, '#4b0808');
      break;
    default: {
      const color = ({ shell: '#54726c', plate: bronze, stone: '#726a60' })[type] || iron;
      path('M-14 1L-9-3-10-6-7-9-1-8 2-9 5-6 12-5 14 2 8 4 6 8-2 6-6 9-9 6Z',
        shade(color, -9, 8), darken(color, .72));
      path('M-14 1L-6 1-4-4 2-3 8 4 6 8-2 6-6 9-9 6Z', darken(color, .57), null);
      line('M-12-1L-7-8-1-7M-6 0L-4-4 2-3 5-5 10-4', lighten(color, .36), 1);
      line('M-2-7L1-3-2 3 1 6M4 0L8-2M7-5L9-1 13 2', '#140e109c', 1.3);
      if (type === 'plate') studs(-7, -5, 4, .45, 5, trim);
    }
  }
  finishPaint(canvas, type);
  return canvas;
}

function stain(b, material, fx, rand) {
  const { c, oval, line } = b;
  const blood = (material === 'flesh' || material === 'sanguine') && !fx.burn;
  const color = fx.stain || ({ flesh: '#480b0b', undead: '#232321', infernal: '#331714',
    ethereal: '#24504c', nature: '#303415', linen: '#946831', sanguine: '#5f071d',
    ichor: '#18382d', siege: '#1b1512' })[material] || '#2b221d';
  glow(c, 1, 4, 103, 61, '#1e1410', .6);
  for (let i = 0; i < 45; i++) {
    const x = -18 + (rand() - .5) * 77, y = (rand() - .5) * 40;
    oval(x, y, 5 + rand() * 20, 2 + rand() * 9, rgba(color, .16 + rand() * .34), rand() * 2);
    if (blood && i % 3 === 0) {
      line(`M${x} ${y}l${x * .38} ${y * .62}`, '#46110ca0', 1.9);
      line(`M${x} ${y}l${x * .31} ${y * .57}`, '#862e1f99', .7);
    }
  }
  for (let i = 0; i < 90; i++) {
    const a = rand() * 6.28, d = .28 + rand() * .72;
    const x = Math.cos(a) * d * 94 - 10, y = Math.sin(a) * d * 63;
    const s = .45 + rand() ** 3 * 3;
    oval(x, y, s * (blood ? 1.76 : 1), s * .8, rgba(color, .36 + rand() * .57), a);
    if (i % 6 === 0) line(`M${x} ${y}l${-x * .24} ${-y * .24}`, rgba(color, .58), s);
    if (blood && s > 2) oval(x, y - 1, s * .72, .7, '#7c281b', a);
  }
  if (fx.burn || material === 'infernal') {
    for (let j = 0; j < 26; j++) {
      const a = j * .24, x = Math.cos(a) * 74, y = Math.sin(a) * 46;
      glow(c, x, y, 18, 14, '#130c0b', .48);
      oval(x, y, rand() * 3, 1, '#e76d2a', a);
    }
  }
  glow(c, 0, 6, 78, 33, '#090709', .92);
}

function cloak({ path, shade, line, studs }, primary, trim) {
  const dark = mixHex(primary, ink, .73), light = lighten(primary, .16);
  path('M-39-5Q-36-28-14-23Q-9-29-6-27L-1-32Q10-26 19-27L15-25 36-29 30-25 46-28 40-23 50-24 41-20 65-21 49-17 57-16 38-11 47-9 36-4 53 1 31 0 24 9 19 8 16 14 5 12-2 16-5 13-18 19-25 14-28 17-39 11Z',
    shade(primary, -33, 27, .12));
  path('M-34-15Q-19-23-8-21Q10-28 29-25Q3-20-4-17L21-19 12-15 38-17 7-5-14-6-24 11Z', dark, null);
  path('M-17-16Q4-28 42-24Q18-22-6-16L20-18-22-5Z', shade(primary, -24, -9, .16), null);
  line('M-32-17Q-21-26-12-23L-7-27-4-27M0-30Q11-24 24-26M26-26L33-27', darken(trim, .35), .85);
  line('M-29-15Q-19-22-10-21M-11-19Q0-24 14-23M8-14Q27-21 51-19M-16 12L3 8', light, 1.1);
  line('M-19-16Q-6-18 14-21M1-10Q26-14 35-19M19-12L38-16M-31 10L-22 13', dark, 1.7);
  studs(-3, -26, 4, .3, 4, darken(trim, .14));
}

function polearm({ path, shade, line, studs }, broad = false) {
  line('M-68 0H-9L-15 2M0 3L47-1', ink, 5.4);
  line('M-67-1H-10M0 2L50-2', '#a37448', 2.5);
  line('M-64-2H-23M12 0L43-2', '#d1a674', .8);
  if (broad) {
    path('M37-2L31-12Q42-8 47-16Q54-9 48-3L50 1 44 10 36 6Z', shade(iron, -15, 12, .68));
    line('M32-11Q43-8 47-15M38 6L44 9 49 1', '#dfdfdc', 1.5);
  }
  path('M45-2L53-6 72-3 54 1 46 0Z', shade('#85858a', -6, 2));
  line('M48-2L69-3', '#e4ddd0');
  studs(31, -1, 3, -.25, 4, bronze);
}

function soldier(b, primary, trim, variant, family) {
  const { path, shade, line, oval, at, studs } = b;
  const steel = family === 'dwarf' ? '#5d5250' : iron;
  cloak(b, primary, trim);
  for (const sign of [-1, 1]) {
    at(8, sign * 6, sign * (sign < 0 ? [.4, .55, .16] : [.54, .27, .66])[variant], () => {
      path('M-4-8L21-7 29-4 33 2 29 6 15 6 9 9-3 6Z', shade('#584337', -8, 10));
      for (let i = 0; i < 3; i++) {
        at(i * 5.5, 0, 0, () => {
          path('M0-8L8-7Q11-3 9 4L5 8-1 6Z', shade(steel, -9, 8));
          line('M6-6Q9-5 8 3L5 6', i ? '#9799a2' : trim, 1.12);
          studs(4, -2, 0, 0, 1, trim);
        });
      }
      at(26, 0, sign < 0 ? .42 : (variant === 2 ? -.92 : -.52), () => {
        path('M-5-4L17-4 20-8 24-13 27-11 24-2 23 5 18 6 14 4 4 6-6 4Z', shade('#473126', -7, 7));
        path('M-3-5Q4-9 18-4L16 4 1 6-5 2Z', shade(steel, -6, 6, .52));
        line('M0-4L12-3M14-4L14 3M17 3L20-5 23-8M20-1L24 0', '#9c9692');
        path('M-7-5L-4-8 0-6 4-3 1 5-4 7-8 4Z', shade(steel, -8, 7, .7));
        line('M-6-4L-3-6 1-5M0 4L-3 6', trim, 1.2);
        studs(-5, -2, 0, 4, 2, trim);
      });
    });
  }
  path('M-34-6Q-32-17-17-17L-8-14 12-10 14 10-3 15Q-28 21-34 6Z', shade(steel, -17, 19, .58));
  path('M-22-11Q-9-15 1-9L5-4-7-6-18-4-24-6Z', shade('#84818b', -14, -3, .47), null);
  path('M-22-3Q-16 1-3-1L3 4-11 8-20 4Z', shade('#444352', -4, 7), null);
  line('M-22-11Q-13-15-6-12M-21-6Q-17-8-9-6M-22 1Q-14 11-2 7', '#c7c8c8', 1.1);
  line('M-27-10Q-19-5-24 8M-23-14Q-28-10-29-2M-20 7L-10 12-1 10', bronze, 2);
  for (let x = -2; x < 8; x += 4) {
    line(`M${x}-10q5 8 3 20`, ink, 2.5);
    line(`M${x + 1}-10q5 8 3 20`, '#918d8c', .9);
  }
  line('M7-10L12 10', '#322019', 6);
  path('M5-5L11-6 13 0 7 2Z', '#432b20', trim, 1.1);
  studs(-21, 0, 5, .34, 4, trim);
  line('M-10-13L-5-4-10 1-2 9M-7 0L0 3', '#410f0d', 2.2);
  line('M-8-7L-4-4-6-2M-11 2L-13 4M-2 8L1 9', '#8e3322');
  path('M-24 8L-13 16-3 25-8 30-22 24-33 15Z', shade(steel, 7, 30));
  for (let i = 0; i < 3; i++) {
    at(-26 + i * 4, 11 + i * 3, .53, () => {
      path('M-10 2Q-10-9-2-10L5-9Q10-3 6 8L-4 9Z', shade(steel, -11, 10, .56));
      line('M4-7Q8-4 5 6L-1 8', i ? '#999592' : trim);
      studs(3, -3, 0, 6, 2, trim);
    }, 1 - i * .14);
  }
  oval(-5, 26, 4, 4, '#4a1010');
  if (family === 'dwarf') {
    at(-41, 0, -.94, () => helm(b, trim), 1.14);
    path('M-41 4L-36-4-19 2-4 15-15 14-13 19-25 14-27 18-39 12Z', shade('#a3552b', -4, 20));
    for (let i = 0; i < 6; i++) line(`M-39 ${i * 1.5}q11 0 ${18 + i} ${10 - i * .5}`, i % 2 ? '#ebae69' : '#492d1d', 1.3);
    studs(-24, 6, 0, 3, 3, trim);
  } else if (variant === 1) {
    path('M-52-4Q-44-16-32-6L-28 1-36 9-48 6Z', shade('#a0674a', -10, 8));
    path('M-50-4Q-49-16-37-11L-30-5-41-7-40 0-47 8Z', shade('#47332a', -14, 8));
    line('M-39-1L-33 0M-38 4L-35 4', ink, 1.4);
  } else {
    path('M-47-7Q-63-20-69-8L-62-12-71-4-65-6-76 3-61-1-64 3-45-4Z', shade(primary, -17, 4));
    line('M-48-6Q-61-14-66-7M-57-6L-68 0', lighten(primary, .18), 1.1);
    at(-42, -1, variant === 2 ? -2.3 : -1.7, () => helm(b, trim), .94);
  }
  if (family === 'polearm' || family === 'winged') return at(0, 33, -.08, () => polearm(b, true));
  if (family === 'dwarf') return at(20, -32, .1, () => {
    line('M-38 0H30', ink, 7);
    line('M-37-1H30', '#985f33', 3);
    path('M18-13L35-15 40-7 37 5 43 14 17 16 22 8Z', shade(iron, -15, 17, .66));
    line('M19-12L34-14 39-6M26-8V11M26 0L33-5 32 3 26 7M19 14L41 12', trim, 2);
  });
  at(28, 32, -.12, () => {
    path('M-13 0L-6-3 29-2 36 1 27 3-6 2Z', shade(iron, -3, 3));
    line('M-6-2L28-1M-6 0L23 0', '#cac6bd', .85);
    line('M-24 0H-7', '#281512', 4);
    line('M-10-6L-7-3-7 3-10 7M-23-1V1', trim, 2.3);
    studs(-20, -1, 3, 0, 4, bronze);
  });
}

function bow(b, variant, crossbow) {
  const { at, path, line, shade, studs } = b;
  at(13, -34, variant === 1 ? .16 : -.14, () => {
    const bow = 'M-54 6Q-44 6-37-1Q-23-14-5-6L-10-5M3-9Q20-14 34 1L45 3';
    line('M-54 6L-10 1M45 3L24 7', '#cdb894', .95);
    line(bow, ink, 4.7);
    line(bow, '#956239', 2.7);
    line('M-50 5Q-42 3-37-2Q-21-15-6-7M5-10Q19-14 34 0', '#dfb77a', .9);
    if (crossbow) {
      path('M-3-12L3-12 4 16 9 31-2 33-5 23Z', shade('#764c31', -14, 31));
      line('M-2-11V17L2 20M1-12L2 10M-5 2L6 1', '#b4b3b5', 1.5);
    }
    studs(-27, -9, 4, -.15, 3, bronze);
  }, crossbow ? .78 : 1);
  at(25, 29, -.08, () => {
    path('M-24-6L11-8 12 6-25 4Z', shade('#73482b', -7, 7));
    line('M-21-5V4M7-7V6M11-7V6', '#b79152', 2);
    for (let n = -1; n <= 1; n++) at(8, n * 2, n * .23, () => {
      line('M2 0H36', ink, 2.5);
      line('M2-.5H35', '#c39d6a', 1.2);
      path('M26 0L34-3 39-3 36 0 39 2 34 2Z', shade('#d0c3a4', -3, 4), ink, .6);
    });
  });
}

function musket({ path, line, shade, studs }) {
  path('M-62-5L-42-3-33-7-11-6-17-3-9 1-32 0-42 8-64 12Z', shade('#925837', -7, 11));
  line('M-60-5L-61 11M-38-1L-48 6M-33-5L-29-12-34-15M-34 1Q-27 11-21 0', '#cea572', 2);
  line('M-38-7H-14M-6-3L57 3', ink, 6);
  line('M-37-8H-14M-6-4L58 2', '#87888b', 3.3);
  line('M-36-9H-14M-4-5L55 1', '#e7e7df', .9);
  line('M-2 0L49 5', '#a1724a', 2.3);
  line('M1-6L0 1M32-3L31 4M52-1L51 5', '#c19a68', 2.4);
  studs(-56, 4, 5, -1.55, 5, bronze);
}

function face({ path, line, shade, oval }, skin, hair) {
  path('M-9-6Q-3-14 7-8L8-3 12 1 8 3 6 9-7 7Z', shade(skin, -10, 11, .4));
  path('M-10 6Q-17-4-8-11Q1-14 9-8L0-6-4-1-1 6-7 3-5 10Z', shade(hair, -13, 9));
  line('M-9-6L-4-10 4-9M-6-6L-3-7', lighten(hair, .36), 1.15);
  line('M2-3L7-2M4 4L8 4', '#211616', 1.6);
  line('M1-5L7-4M6-1L9 1', lighten(skin, .44), 1);
  oval(-3, 1, 2.3, 3, shade(skin, -3, 4));
}

// A cloth silhouette with bent knees and splayed boots, also used under hides,
// burial wrappings and high collars. Separate from the knight's articulated plate.
function footman(b, primary, trim, variant, family) {
  const { path, line, shade, at, studs, oval } = b;
  const wrapped = family === 'mummy', vampire = family === 'vampire';
  const goblin = family === 'goblinArcher';
  const cloth = wrapped ? '#c9b48b' : vampire ? '#33212f' : mixHex(primary, '#7a624f', .36);
  const boot = wrapped ? cloth : vampire ? '#302129' : '#644532';
  const skin = wrapped ? cloth : vampire ? '#e6d6c1' : goblin ? '#83944d' : '#b27e60';
  if (vampire) {
    cloak(b, '#841729', '#c19564');
    path('M-37 0Q-28 40 53 39L41 31 72 25 19 16-8 2Z', shade('#711124', 2, 41));
    line('M-28 16Q-13 33 46 37M-7 19Q21 30 63 26', '#c34340', 1.2);
  } else if (!wrapped) at(-11, 1, .03, () => cloak(b, primary, trim), .76);
  for (const side of [-1, 1]) {
    at(6, side * 5, side * (.17 + .16 * (side > 0 ? variant : 2 - variant)), () => {
      path('M-1-7L22-7 29-2 28 4 18 6 8 5 1 7Z', shade(wrapped ? cloth : '#54463b', -7, 8));
      line('M8-4L18-2 24-5M13 3L18 0', wrapped ? '#f2daaf' : '#947457');
      at(25, 0, side === 1 ? -.45 : .47, () => {
        path('M-4-6L17-4 22-10 28-11 27-6 22 6 12 5 3 7-4 4Z', shade(boot, -7, 7));
        line('M-2-5L1 5M3-5L6 5M15-4L18 3M20 5L27-9', wrapped ? '#e0cc9e' : '#b28962', 1.25);
        if (wrapped) line('M-12-5L-8 4M-8-5L-5 4M0-5L5 5M8-4L11 4M14-4L16 4M20 1L25-2', '#70573c', 1.4);
      });
    });
  }
  path('M-34-5Q-32-17-15-14L2-10 18-15 16-7 21-4 17 2 22 13 1 9-16 13-33 7Z', shade(cloth, -16, 14));
  path('M-30 5L-11 10 0 17-2 26-18 21-32 16Z', shade(cloth, 4, 25));
  line('M-5 21L8 25 12 24', ink, 7);
  line('M-5 20L8 24 12 23', skin, 4);
  line('M-7 15L-10 23M-4 16L-7 24M-20-12L-7 10M1-10L4 9', '#40281a', 4.6);
  line('M-7 15L-10 23M-20-12L-7 10M1-10L4 9M6-8L16-13M7 5L18 10', trim, 1.3);
  path('M-1-4L5-5 6 2 0 3Z', shade(bronze, -4, 3), trim);
  studs(-23, -1, 4, .25, 5, trim);
  at(-41, 0, -.66 + variant * .26, () => face(b, skin, vampire ? '#271823' : '#4c3227'));
  if (wrapped) {
    for (let j = -49; j < 18; j += 5) {
      const h = j < -34 ? 8 : 11;
      line(`M${j} ${-h}q-5 8 3 ${2 * h}`, '#654931', 1.6);
      line(`M${j + 1} ${-h}q-5 8 3 ${2 * h - 1}`, '#f7e1b3', 1.1);
    }
    line('M-42-5L-39-2-39 3', ink, 2.6);
    path('M-36-13Q-22 0-35 14L-23 16Q-6 0-25-15Z', shade('#c08b3b', -15, 20), '#755425');
    line('M-31-13Q-18 0-30 14M-26-13Q-11-1-24 14', '#246b72', 2);
    studs(-22, -9, .18, 4, 6, '#ebc681');
    at(-10, 2, -1.4, () => relic(b, 'ankh'), .58);
    line('M17-5Q44-20 59-8T79-16M-30-11Q-45-29-60-20', '#cfb58a', 3);
  } else if (vampire) {
    path('M-32 6L-55 22-39 15-34 21-23 10-28-9-44-25-43-15-54-17-37-5Z', shade('#691327', -27, 25));
    line('M-53-17L-38-7-29-9M-47 17L-32 7-23 9', '#dc9169', 1.25);
    oval(-28, 0, 4, 4, shade('#b21625', -5, 4));
    line('M-39 4L-36 4M-38 6L-36 6', '#fff2c8');
  } else {
    path('M-51 5Q-61-12-42-14L-29-12-37-5-48-2Z', shade(primary, -16, 6));
    line('M-50 4L-46-4-33-10', trim, 1.1);
    line('M-19-5L-11-2-15 4-6 5', '#601514', 2.5);
    if (goblin) path('M-47-5L-66-13-54 1Z', shade(skin, -12, 1));
  }
  if (family === 'archer' || family === 'crossbow' || goblin) bow(b, variant, family === 'crossbow');
  if (family === 'musket') at(5, -31, .01, () => musket(b));
  if (family === 'spearman') at(0, -30, .09, () => polearm(b));
}

function mage(b, primary, trim, variant, family) {
  const { path, shade, line, oval, at, studs } = b;
  primary = mixHex(primary, ({ priest: '#e7ce9a', monk: '#6a7835', druid: '#557640',
    alchemist: '#87603d', lich: '#301e37' })[family] || '#182650', .5);
  cloak(b, primary, trim);
  path('M-39-9L-11-18 22-12 43-15 62-8 55-2 67 6 48 6 55 17 37 13 33 21 20 15 2 23-18 15-29 21-38 12Z',
    shade(primary, -22, 25, .32));
  path('M-27-3Q3-7 51-9L9-2 37 0 49 5 2 3 31 17-18 11Z', darken(primary, .57), null);
  for (let j = 0; j < 8; j++) {
    const y = j * 3.9 - 14, end = 43 + (j % 3) * 7;
    path(`M-13 ${y * .53}Q15 ${y * .9} ${end} ${y}L${end - 6} ${y + 4}Q21 ${y + 4} -13 ${y * .53}Z`,
      shade(primary, y - 1, y + 6, .32), null);
    line(`M2 ${y * .7}Q20 ${y} ${end - 4} ${y + 1}`, j % 2 ? '#9494a2' : '#545872', .64);
  }
  line('M39-13L50-6 44 2 50 12M-6-14L0-6-5 8 0 19M-32 10L-26 16-18 10', '#604529', 2.6);
  line('M39-14L50-7 44 1 50 11M-6-14L0-6-5 8 0 19M-32 10L-26 16-18 10', trim, 1);
  studs(39, -10, .6, 3.4, 7, '#bea477');
  path('M-30-8Q-22-15-10-14L-5-3-11 11-25 7Z', shade('#343544', -14, 11, .5));
  for (let j = 0; j < 4; j++) line(`M${-27 + j * 4}-9q6 7 2 16`, j % 2 ? trim : '#a6abb2', .85);
  path('M-21 9L-4 14 14 21 10 29-5 26-25 22Z', shade(primary, 7, 30));
  line('M7 20L4 27', trim, 2);
  line('M13 24L20 26 25 25', '#997559', 3.5);
  line('M17 24L22 24M17 26L24 26M17 27L22 28', '#d9b68b', .75);
  path('M-28-7Q-43-26-59-8L-53-5-57 1Q-51 20-34 13Z', shade(primary, -16, 17));
  oval(-45, 1, 9, 11, '#130e14', -.47);
  path('M-47-7Q-39-6-40 4L-43 8-48 5-51 0Z', shade('#9c714a', -9, 7));
  line('M-50-11Q-32-6-38 11M-48 4L-46 7-43 6', trim, .97);
  for (let j = 0; j < 13; j++) {
    line(`M-49 ${-7 + j * .7}q${-5 - j} ${-8 + j} ${-13 - (j % 5) * 2} ${j - 6}`,
      ['#82756c', '#e1d7c6', '#433f41'][j % 3], .85);
  }
  if (family === 'lich') {
    at(-45, 1, -1.3, () => skull(b), .95);
    path('M-53 10L-67 12-59 4-71 0-59-5-66-14-53-10Z', shade(bronze, -13, 13));
    studs(-56, -8, 0, 4, 5, '#adb779');
  } else if (family === 'priest') {
    path('M-50-11L-65-13-77-3-67 10-52 9Z', shade('#d7c091', -14, 11), bronze);
    line('M-73-3L-51-1M-56-11L-57 8M-62-10V8', '#9e5b27', 2.2);
    studs(-70, -3, 5, .7, 4, '#f0c574');
    at(32, 29, 1.18, () => relic(b, 'censer'), .83);
  } else if (family === 'druid') {
    line('M-40-10L-53-22-70-28M-54-22L-58-32M-39 12L-54 23-68 20M-54 23L-63 30', '#785633', 4);
    for (let j = 0; j < 15; j++) oval(-42 + Math.cos(j) * 14, Math.sin(j) * 15, 6, 2.5, j % 2 ? '#879440' : '#3d5726', j);
  } else if (family === 'alchemist' || family === 'monk') {
    line('M10 24Q31 41 40 30', ink, 3);
    studs(12, 25, 3, 1.1, 9, bronze);
    at(44, 29, 2.1, () => relic(b, family === 'monk' ? 'censer' : 'vial'));
    if (family === 'alchemist') {
      at(0, -30, .3, () => relic(b, 'vial'), .81);
      at(-23, -33, -1.2, () => relic(b, 'vial'));
      return;
    }
  }
  at(1, -33, variant === 1 ? .19 : -.14, () => {
    line('M-59 0H-9L-12 2M1 1L48 7', ink, 5);
    line('M-59-1H-10M2 0L47 6', '#9b6e44', 2);
    path('M-58 0L-64-6-71-1-66 6Z', shade('#6d81ce', -6, 6), trim);
    line('M-65-4L-69-1-65 2M-60-3L-57 2M-54-3V3M-50-3V3', '#dbdfea', 1.15);
    line('M-58-1H-16M7 0L46 5', trim, .6);
  });
}

function skeleton(b, primary, trim, variant, family) {
  const { path, line, shade, at, oval } = b;
  const burned = family === 'demon', giant = family === 'boneGiant';
  const bone = burned ? '#866556' : ivory;
  cloak(b, darken(primary, .37), trim);
  for (const sign of [-1, 1]) {
    at(8, sign * 6, sign * (.23 + variant * .18), () => {
      const d = 'M0 0L25 2 48-5M-27 5L-31 19-6 20';
      line(d, ink, 4.8);
      line(d, darken(bone, .36), 3);
      line('M0-1L24 1 48-6M-27 4L-31 18-6 19', bone, 1.9);
      line('M4-1L19 0M28 0L45-5M-24 18L-10 19', lighten(bone, .6), .8);
      oval(25, 1, 3, 2.4, shade(bone, -2, 4));
      line('M46-5L50-6 51-1M-7 20L-3 18-2 15', bone, 1.5);
    });
  }
  path('M1-5L6-14 18-12 13-5 17 6 11 11 3 8Z', shade(bone, -13, 16));
  oval(11, -6, 3, 4, ink);
  path('M-33-2Q-30-17-12-15L0-7-2 11Q-25 21-33 4Z', '#120e0d', '#31251e');
  for (let i = 0; i < 7; i++) {
    const x = i * 4.55 - 27, h = (7 + Math.sin(i * .63) * 6) * (giant ? 1.42 : 1);
    const d = `M${x} 0q-6 ${-h} 4 ${-h}M${x} 0q-4 ${h} ${i === 2 ? -1 : 5} ${h}`;
    line(d, '#533527', 3.6);
    line(d, bone, 1.94);
    line(`M${x - 1} -2q-3 ${-h * .82} 4 ${-h + 1}M${x} 2l-1 4`, lighten(bone, .53), .87);
    oval(x + 1, 0, 2.6, 2.4, shade(bone, -3, 3));
  }
  if (burned || giant || variant !== 1) at(giant ? -48 : -42, 1, -1.1 + variant * .42,
    () => skull(b, bone), giant ? 1.57 : 1.08);
  if (giant) {
    path('M-55-10L-72-20-57-17-61-31-47-19-41-28-38-12Z', shade('#84633d', -29, -10));
    line('M-56-15L-40-17M-52-17L-56-23', '#d9b474', 1.6);
    at(4, 32, -.12, () => {
      line('M-37 0H-7', ink, 6);
      line('M-36-1H-5', '#906741', 3);
      path('M-8-7L50-12 60-5 53 10 31 8 24 5 21 9-7 8Z', shade(iron, -12, 9, .74));
      line('M-6 6L20 7 23 4 32 7 52 8 58-5M-4-5L47-10', '#c6bda8', 1.5);
      b.studs(0, -3, 6, -.63, 7, bronze);
    });
  }
  if (burned) {
    path('M-35-8Q-12-42 23-39L9-31 28-33Q14-26 28-24L12-17 16-14-6-7Z', shade('#4a1915', -38, -12));
    line('M-33-9Q-10-35 22-39M-31-9Q-4-30 25-32M-32-8Q-12-24 22-24', '#140f0f', 3.6);
    line('M-32-9Q-10-35 22-39M-31-9Q-4-30 25-32M-32-8Q-12-24 22-24', '#6c4536', 1);
    path('M-50-4Q-68-8-62-25Q-57-12-43-9M-48 11Q-64 20-67 12Q-65 22-46 19Z', shade('#552812', -18, 24));
    line('M-26-9L-15-4-10-11M-6 5L3 3', '#ec7932', 1.7);
  }
}

function brute(b, primary, trim, variant, family) {
  const { path, shade, line, oval, at, studs } = b;
  const skin = ({ orc: '#738045', goblin: '#8e9f50', jotun: '#81adca', troll: '#787965',
    titan: '#af7950', skink: '#44907d', deep: '#698080', flayer: '#94778e', rat: '#88694e',
    plague: '#a8a077' })[family];
  const frost = family === 'jotun', scale = family === 'deep' || family === 'skink';
  const plague = family === 'plague', flayer = family === 'flayer';
  if (flayer) cloak(b, primary, trim);
  if (family === 'rat' || family === 'skink') {
    const d = 'M7 4Q28 0 53-7C89-18 75 36 47 24Q64 26 66 11Q67-4 41 7L18 16Z';
    path(d, shade(skin, -12, 26));
    line('M27 4Q63-15 71 2T54 24', lighten(skin, .35), 1.5);
  }
  for (const side of [-1, 1]) {
    at(7, side * 7, side * (.28 + variant * .13), () => {
      path('M-5-9Q14-13 22-9L27-4 40-4 45-11 53-9 52 0 46 7 30 5 20 8 8 5-3 8Z', shade(skin, -10, 9));
      path('M24-6L39-6 40 6 26 6Z', shade('#584036', -7, 7));
      line('M20-7L23-3 20 2M26-5L29 5M35-4L37 4M46-10L47-4M50-9L50-5', lighten(skin, .36), 1.5);
      studs(27, -2, 4, .16, 3, trim);
    });
    at(-24, 9 * side, side * .95, () => {
      path('M-9-6Q5-16 18-6L31-8 36-5 34 2 30 7 12 8-7 7Z', shade(skin, -12, 9));
      line('M-5-7L6-8 15-3M27-5L31-3M30-1L34-1M30 2L32 2', lighten(skin, .46), 1.35);
      path('M12-7L24-8 26 6 14 8Z', shade(scale ? '#4d6763' : '#544943', -8, 9));
      studs(15, -4, 4, .15, 3, bronze);
    });
  }
  path('M-38-9Q-33-24-13-20L4-15 21-17 15-9 21-3 17 3 22 13 4 12Q-30 25-37 9Z', shade(skin, -23, 20));
  path('M-2-14L8-20 23-14 17-7 23-3 17 1 20 15 14 12 4 19-2 12Z', shade(mixHex(primary, '#5b3723', .6), -18, 18));
  line('M-18-19L-3 12M-4-14L1 15', '#332117', 5);
  line('M-33-10Q-26-22-16-14M-26-7Q-18-2-14-7M-26 0L-19 7M-4-14L1 13', lighten(skin, .43), 1.6);
  studs(-15, -13, 2, 4, 6, trim);
  if (plague) {
    path('M-31-10Q-24-40 1-24Q29-27 26 3Q29 31-4 24Q-32 32-31-10Z', shade('#a79e75', -28, 32));
    line('M-22 15Q-15 0-1 3L12-8 15-19', '#571914', 3);
    for (let j = 0; j < 9; j++) {
      line(`M${j * 4 - 24} ${6 - j * 2}l5 9`, '#39241a', 1.6);
      const x = Math.cos(j * 2.4) * 19, y = Math.sin(j * 2.4) * 17;
      oval(x, y, 4, 4, shade(j % 2 ? '#958b36' : '#8f4c35', y - 4, y + 5));
      oval(x - 1, y - 1, 1.1, 1.1, '#ecd99d');
    }
  }
  at(-42, 0, -.6, () => face(b, skin, darken(skin, .5)), 1.25);
  if (scale || family === 'rat') {
    path('M-35-7L-53-13-72-3-72 3-53 9-35 6Z', shade(skin, -15, 11));
    line('M-71 2L-51 4-47 2M-55-6L-49-5', ink, 2.4);
    line('M-66 2L-64 6-62 2M-58 3L-56 5-55 3', '#e5d0ab', 1.2);
    if (scale) {
      path('M-54-11L-55-25-48-20-43-29-36-20-24-26-28-11-42-6Z', shade(family === 'skink' ? '#bb4828' : '#34756d', -28, -5));
      line('M-53-21L-46-10M-43-27L-41-9M-26-24L-34-13', '#d9ae71', 1.4);
      for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++)
        line(`M${-33 + i * 6 + (j % 2) * 3} ${-14 + j * 4}q5 5 7 0`, i % 2 ? '#40716b' : '#a0c1a0', 1.5);
      if (family === 'deep') at(-61, 10, 2.43, () => tentacle(b, skin), .75);
    } else {
      oval(-42, -12, 8, 9, shade('#a57166', -22, -3));
      line('M-69 0L-75-6M-65 1L-75 5M-69 1L-72 10', '#bcaa98');
    }
  } else if (flayer) {
    oval(-39, -4, 17, 19, shade(skin, -25, 18), -.4);
    line('M-53-5L-48-1M-49 6L-47 8', ink, 2);
    for (let j = 0; j < 5; j++) at(-57, 7 + (j - 2) * 6, 3.1 + (j - 2) * .42, () => tentacle(b, skin), .94);
  } else {
    path('M-45-9L-62-18-54-3-49 0-62 11-45 9Z', shade(skin, -17, 10));
    path('M-49 3Q-36 10-35-4L-28-1-31 9-46 12Z', shade(skin, -4, 13));
    path('M-45 6Q-50 4-49-5L-39 6ZM-36 5L-32-5-31 4Z', shade(ivory, -6, 7), ink, .85);
    if (frost || family === 'titan' || family === 'orc') {
      path('M-54-1Q-62-16-45-19L-29-14-37-7Z', shade(iron, -20, 0));
      path('M-48-12Q-70-13-65-32Q-60-19-43-20Z', shade(ivory, -31, -10));
      studs(-51, -6, 4, -1.5, 5, bronze);
    }
    if (frost) for (let j = 0; j < 15; j++) {
      path(`M${-36 + j * 3}-14l-4-9 6 3 7-6-1 10Z`, shade(j % 2 ? '#94aec3' : '#d5dbe0', -28, -10), ink, .8);
    }
    if (!plague) at(-1, -35, -.03, () => {
      line('M-43 1L46 0', ink, 8);
      line('M-43 0L46-1', '#825936', 5);
      line('M-42-1H32', '#bea37f', 1.4);
      if (family === 'goblin') return at(42, 0, 1.5, () => skull(b), .78);
      path('M23-9L40-16 57-11 64 0 60 8 38 14 25 8Z', shade(frost ? '#739fb3' : '#696460', -14, 15));
      line('M25-8L40-14 55-10M38-14L32 0 47 4 55-10M40 12L47 4', frost ? '#d3fbff' : '#b4a58b', 1.7);
      line('M28-10L33 10M34-12L38 12', '#38251c', 3);
    });
  }
}

function beast(b, primary, trim, variant, family) {
  const { path, line, shade, at, oval, studs } = b;
  const mounted = ['mount', 'bloodKnight', 'centaur'].includes(family);
  const spotted = family === 'jaguar' || family === 'griffin', hell = family === 'hellhound';
  const hide = mounted ? ['#724b32', '#665749', '#534641'][variant] : spotted ? '#ab703a' : hell ? '#462727' : '#474346';
  const rand = makeSeededRng(`fur:${variant}`);
  path('M36-3Q58-20 75-3L66-5 78 3 65 0 68 4Q55-5 40 3Z', shade(mounted ? '#453529' : hide, -14, 4));
  line('M43-4Q58-13 70-5M51-4L68-1', mounted ? '#76543b' : '#797475');
  for (const x of [-25, 23]) for (const side of [-1, 1]) at(x + side * 6, 7, side * .43, () => {
    path('M-7-3L6-1 8 15-8 28-9 34-16 34-15 25-4 12Z', shade(hide, -3, 36));
    line('M-10 33L-16 32', '#18171b', 6);
    line('M5 6L5 14-10 26', lighten(hide, .27), 1.6);
    if (!mounted) {
      path('M-7 27L-8 35-10 33-15 36-22 34-19 28-14 28Z', shade(hide, 27, 36));
      line('M-8 16L-14 25M-12 27L-17 30M-17 31L-22 32M-17 33L-22 34', '#a29b95', 1.2);
    }
  });
  path('M-54-8Q-35-31-6-21C10-19 26-34 43-14Q54 9 28 17L6 13Q-29 28-42 5L-58 10Z',
    shade(hide, -27, 21, .29));
  if (family !== 'centaur') {
    path('M-45-16L-61-23-58-14-67-18-62-8-72 5-70 10-63 12-49 6-41 5-38-9Z', shade(hide, -20, 15));
    line('M-58-9L-50-7M-68 5L-60 10M-34-15L-21 0-25 11', '#291917', 3);
    line('M-59-11L-55-9M-60 4L-53 3M-49-1L-43-8M-32 3L-28 9', '#c19669', 1.3);
  }
  for (let j = 0; j < 9; j++) {
    const x = -48 + 3 * j, y = -11 - Math.sin(j * .24) * 9;
    path(`M${x} ${y}l-1-5 6 4 6 7-4-1 3 6Z`, j % 2 ? '#37211a' : '#523727', null);
    line(`M${x} ${y - 3}l6 4`, '#886547');
  }
  if (mounted) {
    path('M-18-20L10-24 19 11 1 17-15 13Z', shade(primary, -22, 18));
    line('M-15-16L-12 10 2 14 16 9', trim, 2);
    path('M-12-18L7-22 9-3-9-3Z', shade('#493322', -23, 1));
    line('M-10-13L-4-15 6-17M-14 8Q0 15 15 6M-10-17L-14-11-12 12', '#a28359');
    studs(-11, 6, 4, .35, 7, trim);
    if (family === 'centaur') {
      at(-46, -10, .33, () => {
        path('M-14-7L7-13 22-7 21 12 7 17-9 11Z', shade('#aa7351', -15, 15));
        line('M-9-6L8 12M1-10L17 6', '#4a2e1b', 4);
        studs(-4, -2, 2, 2, 5, trim);
        at(-18, 1, -.2, () => face(b, '#ad7551', '#6d4128'));
      });
      at(0, -34, -.04, () => polearm(b));
    } else {
      line('M-50-14L-48 6-64-1', trim, 2);
      at(7, 26, -.22, () => family === 'bloodKnight' ? footman(b, primary, trim, variant, 'vampire')
        : soldier(b, primary, trim, variant, 'soldier'), .64);
    }
  } else {
    const fur = spotted ? ['#322015', '#744326', '#a96a38', '#ce9149', '#f3d39a'] :
      hell ? ['#150f14', '#2c1b1e', '#482c2c', '#744232', '#ae4927'] :
      ['#100f12', '#322d30', '#615b5a', '#958a7c', '#c1b8ab'];
    for (let i = 0; i < 485; i++) {
      const x = rand() * 92 - 51, y = rand() * 31 - 17;
      const s = 2 + rand() * 6;
      const tone = Math.max(0, Math.min(4, Math.floor(1 + rand() * 2.5 - y * .075 - Math.cos(x * .3))));
      line(`M${x} ${y}l${s} ${y * .24 - rand() * 4}`, fur[tone], .6 + rand() * .8);
    }
    for (let i = 0; i < 38; i++) {
      const x = -58 + rand() * 13, y = rand() * 16 - 11;
      line(`M${x} ${y}l${3 + rand() * 8} ${y * .5 - rand()}`, fur[i % 5], 1.14);
    }
    path('M-58-8L-63-24-48-15-43-19-39-8Z', shade(hide, -24, -5));
    line('M-58-11L-61-21-51-15M-42-17L-41-13', '#97908d', 1.3);
    path('M-70 4L-62 2-50 0-61 7-70 8Z', '#3b100c');
    line('M-62 3L-61 6-60 3M-57 2L-56 4', '#d3bc98');
    oval(-69, 4, 3.3, 2, ink);
    line('M-60-7L-53-5M-54-2L-58 0', '#c6b9a9', 1.6);
    line('M-60-5L-53-4', ink, 1.6);
    if (spotted) for (let j = 0; j < 28; j++) {
      const x = -42 + (j % 7) * 12 + rand() * 5, y = -15 + Math.floor(j / 7) * 8 + rand() * 4;
      oval(x, y, 3.8, 2.9, '#2b1915', j);
      oval(x + 1, y, 2, 1.5, '#af723d', j);
    }
    if (hell) {
      path('M-51-14Q-72-22-65-35Q-58-23-42-21Z', shade(bronze, -36, -13));
      line('M-40-8L-34 0-28-11-17 3-12-5M-22-4L-21-16-14-19M4 9L11-5 19-2 28-12', '#e45c20', 2);
      line('M-34 0L-28-11-23-4M11-5L18-2', '#ffcf64');
    }
    if (family === 'griffin') {
      path('M-56-10Q-81-9-74 15L-68 7-48 3Z', shade('#bd883b', -10, 15));
      line('M-74 0L-67-6-56-8M-71 4L-59 3', '#eed489', 1.5);
      wings(b, '#c6a773', 1);
      at(-34, 22, .42, () => helm(b, trim), .76);
    }
    if (family === 'warg') at(8, 29, -.31, () => brute(b, primary, trim, variant, 'orc'), .56);
  }
  path('M17 10L22-1 27-3 35-11 31-3 24 7Z', '#440e0b', '#270f0a');
  line('M19 5L23-2 29-3 34-11M24 7L28 1 32-2', '#893423', 1.4);
}

function chitin({ at, line, oval, path, shade }, variant) {
  const shell = ['#75452c', '#4f4342', '#87442c'][variant];
  const rim = lighten(shell, .38);
  for (const side of [-1, 1]) for (let i = 0; i < 4; i++) {
    at(-25 + i * 14, side * 9, side * (1.2 - i * .69), () => {
      path('M-4 0L-6 16-18 22-25 19-17 27-1 21 3 16 5 4Z', shade(shell, 0, 24));
      line('M-3 6L-3 15-14 22M-5 17L1 18', rim, 1.3);
    }, side * (i === variant ? .7 : 1.14));
  }
  for (const [x, r] of [[24, 24], [-7, 20], [-31, 13]]) {
    oval(x, 0, r + 1, r, ink);
    oval(x, 0, r, r - 2, shade(shell, -r, r, .5));
    line(`M${x - 5} ${-r + 3}q8-2 14 4`, rim, 1.6);
  }
  path('M-39-7Q-56-16-62-3L-54-6-39-2M-39 4Q-58 12-61 4L-54 13-35 8Z', shade(shell, -12, 13));
  path('M17-20L29-8 22-5 33 9 20 0 15 4 22-9Z', '#142b21');
  line('M16-19L23-9 18 2M23-5L31 7', '#63937a', 1.7);
}

function wings(b, color, pairs) {
  const { c, at, path, shade, line } = b;
  for (let i = 0; i < pairs; i++) for (const side of [-1, 1]) {
    const spread = pairs > 1 ? .38 - i * .37 : .07;
    at(-22 + i * 13, side * (6 + i * 3), side * spread, () => {
      c.scale(1, side);
      path('M0 0Q3 27 24 34L63 39 56 33 75 29 48 24 57 18 25 9Z', shade(darken(color, .25), 0, 43));
      for (let j = 0; j < 9; j++) {
        at(56 - j * 4, 14 + j * 3.1, .15 + j * .053, () =>
          feather(b, mixHex(color, '#43342c', (j % 3) * .13)), 1.4 - j * .045);
      }
      for (let j = 0; j < 7; j++) {
        at(38 - j * 4, 12 + j * 3.1, .08 + j * .11, () => feather(b, color), .94);
      }
      path('M-2-4Q0 18 16 28L16 21 29 24 24 16 40 16 21 9 17 1Z', shade(color, -2, 33));
      line('M0 0Q9 15 20 16M7 1L18 10 29 11M16 3L28 7', lighten(color, .46), 1.5);
    }, pairs > 1 ? .86 : 1);
  }
}

function serpent(b, dragon, variant) {
  const { path, shade, line, oval, at, c } = b;
  const scales = dragon ? '#793c31' : '#3c8874';
  if (dragon) for (const side of [-1, 1]) {
    at(-20, 0, side * .04, () => {
      c.scale(1, side);
      path('M-9 4Q-13 33 13 48L10 38Q29 52 45 50L37 41 52 46 49 40Q67 46 81 36L63 33 73 25 44 29 54 19 18 4Z',
        shade('#7d2720', 10, 57));
      const ribs = 'M-7 5Q-9 35 12 46M-5 11Q7 37 43 49M-4 11Q24 37 77 36M-1 9Q23 26 60 26';
      line(ribs, '#1d1215', 4.5);
      line(ribs, '#a66040', 1.5);
      path('M16 29L30 38 17 32ZM37 30L48 30 51 34 44 31Z', '#170e10', null);
    }, side < 0 ? .9 : .98);
  } else wings(b, '#a8873d', 1);
  // Gradually overlapping transverse plates follow the bend of the neck and tail.
  const knots = [[78, -17], [72, -4], [58, 1], [42, -8], [30, -20], [12, -24], [0, -16],
    [0, 1], [12, 12], [30, 12], [39, 19], [33, 29], [13, 30], [-6, 25], [-23, 11],
    [-28, -4 - variant * 3], [-38, -11], [-50, -6]];
  for (let j = 1; j < knots.length; j++) {
    const [x, y] = knots[j - 1], dx = knots[j][0] - x, dy = knots[j][1] - y;
    const count = Math.ceil(Math.hypot(dx, dy) / 4);
    for (let k = 0; k < count; k++) {
      const t = k / count;
      at(x + dx * t, y + dy * t, Math.atan2(dy, dx), () => {
        path('M-5-8L-11-15-1-10 5-9 7-2 5 7 0 10-5 8-2 1Z', shade(scales, -11, 11, .52), ink, .86);
        line('M-6-11L-1-8 1-3-1 0 2 3 0 8', lighten(scales, .49), 1.15);
        oval(1, 6, 1.6, 1.8, '#ae874b');
      }, Math.min(1.27, .18 + (j + t) * .147, 2.7 - j * .1));
    }
  }
  path('M-51-9L-32-26-49-22-46-33-61-17-71-19-69-10-80 1-77 10-58 8-52 15-41 7-44-5Z',
    shade(scales, -24, 18, .53));
  path('M-66-12Q-62-27-40-36Q-50-25-52-14ZM-52 6L-37 19-54 15Z', shade('#b5936b', -34, 15));
  path('M-78 3L-56 0-48-3-58 6-77 8Z', '#260f0c');
  line('M-76 3L-73 9-71 3M-66 2L-63 6-61 1M-60-17L-50-28', '#f1d7ac', 1.4);
  line('M-68-6L-59-8-55-7M-74-1L-71-3', ink, 2.4);
  line('M-69-8L-60-11-53-9M-58-4L-50-8M-50 2L-45 3', '#e0b686', 1.6);
}

function kraken(b, variant) {
  const { path, line, shade, at, oval } = b;
  for (let j = 0; j < 9; j++) {
    const a = (j - 4) * .42 + variant * .09;
    const flesh = ['#547676', '#806475', '#668078'][j % 3];
    const x = Math.cos(a) * 45, y = Math.sin(a) * 35;
    const arm = `M-19 0Q10 ${y * .4} ${x} ${y}`;
    line(arm, ink, 14);
    line(arm, flesh, 10);
    line(arm, lighten(flesh, .42), 2);
    at(x + 6, y, a * .52, () => tentacle(b, flesh), 1.64);
  }
  path('M-22-24Q-49-39-68-11L-77-8-66-2Q-61 23-33 22L-10 18 2 7-4-8Z', shade('#678987', -30, 25, .56));
  path('M-66-17L-47-34-25-26-39-17-56-16Z', shade('#586a76', -35, -14));
  line('M-65-12Q-42-30-28-16M-56-6Q-42 1-32-6M-40 14L-26 10', '#aacbbb', 1.6);
  oval(-22, -3, 10, 9, ink);
  oval(-23, -4, 8, 7, shade('#bd8741', -12, 4));
  line('M-28-5L-18-4', '#1d1214', 2.8);
}

function elemental(b, family, rand) {
  const { c, at, line, oval } = b;
  const fire = family === 'fire', water = family === 'water';
  const hue = fire ? '#ef6720' : water ? '#5398a7' : '#a9c4d1';
  glow(c, 0, 0, 80, 45, hue, .56);
  for (let j = 0; j < 7; j++) {
    const r = 72 - j * 7;
    at((rand() - .5) * 16, (rand() - .5) * 12, j * .06 - .2, () => {
      c.globalAlpha = .64;
      oval(0, 0, r, r * .56, rgba(fire ? '#211515' : hue, .22));
      line(`M${-r} 0C${-r} ${r * .7} ${r} ${r * .7} ${r} 0Q${r * .9} ${-r * .5} 4 ${-r * .52}`,
        j % 2 ? hue : lighten(hue, .48), 1.1 + rand() * 1.6);
    });
  }
  for (let j = 0; j < (fire ? 15 : 7); j++) {
    at((rand() - .5) * 89, (rand() - .5) * 36, rand() * 5, () => {
      crystal(b, fire ? '#453332' : hue);
      if (fire) line('M8-14L1-1 4 2-4 13M2 1L9 0', '#ff9235', 1.6);
    }, .54 + rand() * .78);
  }
}

function ironwood(b, rand) {
  const { path, shade, line, oval } = b;
  for (let side of [-1, 1]) for (let j = 0; j < 5; j++) {
    const x = -39 + j * 20, d = side * (17 + rand() * 26);
    const limb = `M${x} 0q-20 ${d * .46} 0 ${d}l${side * 8} -3`;
    line(limb, ink, 9);
    line(limb, '#634329', 6);
    line(limb, '#a87e43', 1.3);
    for (let i = 0; i < 10; i++) oval(x - rand() * 17, d + rand() * 12 - 4, 5, 2.6,
      ['#303c19', '#5c672c', '#9da044'][i % 3], rand() * 4);
  }
  path('M-67-17L-42-11-53-19-23-16Q2-26 38-14L67-25 53-8 79-5 55 0 68 15 40 10 36 21 12 15-12 22-45 13-69 22-56 6-74 2-49-1Z',
    shade('#79502f', -22, 24));
  for (let j = 0; j < 8; j++) {
    const y = -13 + j * 4, d = `M-48 ${y}q16 6 42 -1t${49 + rand() * 12} ${rand() * 7 - 3}`;
    line(d, '#241810', 3.4);
    line(d, j % 3 ? '#946334' : '#b09555', 1.1);
  }
  for (let j = 0; j < 4; j++) oval(41, -1, 11 - j * 2.7, 17 - j * 4,
    j % 2 ? '#764b26' : '#bd9250', -.08);
  path('M-41-3L-32-7-25-3-35 1ZM-20-5L-13-10-7-6-17-2ZM-33 7L-25 5-21 8-12 3-16 12-29 11Z', ink);
  line('M-40-5L-32-8-25-5M-20-7L-13-12-7-8M-27 5L-23-2-25-11', '#ceab6c', 1.7);
}

function wreck(b, family, primary, trim, rand) {
  const { path, line, shade, at, oval, studs } = b;
  const timber = family === 'siege' || family === 'trebuchet' || family === 'chariot';
  const stone = ({ sandstone: '#c39c64', basalt: '#4a4a50', automaton: '#a96b37', monolith: '#4b4456' })[family] || '#65615b';
  const chips = makeSeededRng(`${family}:chips`);
  function rubble() {
    for (let j = 0; j < 13; j++) {
      const x = chips() * 20 - 10, y = chips() * 15 - 7, d = 1 + chips() * 4;
      path(`M${x} ${y}l${-d} ${.6 * d} ${.4 * d} ${d} ${d} ${-.35 * d}Z`,
        ['#272322', '#6d6556', '#979180', '#373531'][j % 4], '#141210', .7);
      line(`M${x - d} ${y + .5 * d}l${d * .8} ${-d * .45}`, '#afa891', .82);
    }
  }
  for (let i = 0; i < (timber ? 9 : 16); i++) at((rand() - .5) * 108, (rand() - .5) * 47, rand() * 3, () => {
    if (timber) {
      path('M-26-6L11-5 27-9 18-3 29 0 12 2 20 6-27 7Z', shade('#67452c', -7, 8));
      line('M-23-4L14-5M-17-1L22 0', '#987453');
      line('M-24-1L-7-3 0-2M-11 4L15 2M-21 2L-8 1', '#261c16');
      studs(-22, -2, 2, 5, 2, iron);
    } else {
      const base = i % 4 || family === 'basalt' ? stone : bronze;
      path('M-15 2L-10-12-5-10 5-14 10-6 14-4 11 2 12 9 4 9-7 13-9 6Z', shade(base, -13, 13));
      path('M-15 2L-4-3 0 1 9 4 12 9-7 13Z', darken(base, .55), null);
      line('M-11-9L-6-8-3-11 4-12 10-6M-4-3L1-8 4-12', lighten(base, .48), 1.5);
      rubble();
    }
  }, .6 + rand() * .55);
  if (family === 'trebuchet') {
    for (const d of ['M-57 19L19-31 48 21-57 19', 'M-67-16L-7-1M3 2L68 26']) {
      line(d, ink, 13);
      line(d, '#714525', 10);
      line(d, '#ad7c45', 3);
      line(d, '#49311d', 1.1);
    }
    line('M-64-15Q-78-40-33-33L-19-24M67 27Q55 45 34 31', '#b8a47c', 1.9);
    path('M-57-35L-26-29-20-5-58-9Z', shade('#877d68', -36, -4));
    line('M-55-33L-30-28-23-9M-51-34L-48-10M-34-30L-30-6', '#d3b785', 2.6);
    at(-40, -18, 0, rubble);
    at(47, 31, 0, rubble);
    studs(-53, 17, 12, .15, 9, iron);
  } else if (family === 'chariot') {
    path('M-44-20L9-28 27-8 13 22-31 25-46 12Z', shade(primary, -28, 26), bronze, 4);
    line('M-41-17L8-25 23-9 12 19-29 22M17-12L72-21M18 9L50 5 68 9', '#c1934e', 4);
    studs(-35, -15, 5, -.8, 9, '#e4b65d');
    at(-12, -5, .1, () => footman(b, primary, trim, 1, 'mummy'), .61);
    at(21, -18, -.5, () => wheel(b, bronze), 1.18);
    at(-26, 16, .1, () => wheel(b, '#b77a38'), 1.59);
  } else if (family === 'siege') {
    at(12, -5, -.27, () => {
      path('M-44-13L46-8 47 9-42 14Z', shade('#806342', -14, 14, .59));
      for (const x of [-35, -30, -8, -3, 34, 40]) {
        const r = 11 - x * .05;
        line(`M${x} ${-r}q-7 ${r} 0 ${2 * r}`, '#211814', 4.6);
        line(`M${x} ${-r}q-7 ${r} 0 ${2 * r}`, bronze, 2.7);
        line(`M${x} ${-r}q-4 4 -3 10`, '#d8bb89', 1.1);
      }
      oval(46, 0, 4.6, 11, bronze);
      oval(47, 0, 3.1, 8, '#100c0c');
      path('M6-10L13-3 8 0 16 6 14 11 26 10 21 2 24-2 18-9 20-11Z', '#170e0d');
      line('M6-10L13-3 8 0 16 6M21 2L24-2 18-9', '#d09857', 1.5);
      studs(2, 7, 6, -.3, 5, bronze);
    });
    at(-31, 8, .45, () => wheel(b, '#605d59'), 1.42);
  } else if (family === 'monolith') {
    path('M-73-2L-48-23 20-23 15-9 23-4 15 5 24 14 18 21-47 19Z', shade(stone, -24, 24, .67));
    path('M29-24L55-23 68-17 66 20 31 23 34 12 24 5 30-7 24-11Z', shade(stone, -24, 24, .67));
    line('M-67-2L-45-16 16-17M-49 12L-43-2 12-2M33-17H58V13H37', trim, 2);
    for (let j = 0; j < 4; j++) line(`M${j * 12 - 38}-13l9 5-9 9 8 8`, '#9fd2d9', 1.5);
  } else {
    path('M-27-18L4-23 24-8 17 14-5 19-28 9-16 4-23-1-16-4Z', shade(stone, -25, 22, .46));
    at(-8, -10, .1, rubble);
    at(-8, 5, .3, rubble);
    at(10, -4, -.2, rubble);
    line('M-19-16L3-20 21-8 15 11M-9 14L-23 9', trim, 2);
    line('M-18-5L-1 0-4 6 7 8 12 15M-1 0L6-7 2-19', '#201916', 3);
    line('M-12-4L-1 0-4 6 7 8M-1 0L4-6', '#467f8a', 2);
    line('M-9-3L-1 0-3 4M2-3L3-5', '#9ddae1');
    studs(-21, -15, 4.4, -.67, 6, trim);
    if (family === 'automaton' || family === 'golem') at(22, 7, .23, () => wheel(b, bronze), family === 'automaton' ? 1.3 : .72);
    if (family === 'sandstone') at(7, -3, .95, () => relic(b, 'ankh'), .9);
    at(-43, 2, -1.2, () => {
      path('M-12 0L-8-11 3-13 11-8 12 7 7 12-6 10Z', shade(stone, -14, 10));
      rubble();
      line('M-9-3L-2-1 10-3M0 0L2 8', ink, 3.5);
      line('M-7-3L-2-2M3-2L8-3', '#8bd3dd', 1.5);
      line('M-8-8L2-11 11-6', trim, 1.7);
    }, 1.18);
  }
}

// Scumble and edge lighting are baked once, at miniature resolution. Coarse
// patches follow the dry brush direction; fine chips pick up the light at ridges.
function finishPaint(canvas, seed) {
  const ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
  const pixels = ctx.getImageData(0, 0, w, h), data = pixels.data;
  const value = new Uint8Array(w * h), rand = makeSeededRng(seed);
  const grain = new Float32Array(w * h);
  for (let i = 0; i < value.length; i++) {
    value[i] = (data[i * 4] + 2 * data[i * 4 + 1] + data[i * 4 + 2]) >> 2;
    grain[i] = rand() - .5;
  }
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = x + y * w, p = i * 4;
    if (!data[p + 3]) continue;
    const coarse = grain[((x + (y >> 1)) >> 2) + (y >> 1) * w];
    const ridge = value[i] - .25 * (value[i - 1] + value[i + 1] + value[i - w] + value[i + w]);
    const patina = .89 + .43 * grain[i] + .39 * coarse + .13 * grain[i + 1];
    const fleck = grain[i] > .42 && ridge > 8 ? 43 : grain[i] < -.39 ? -18 : 0;
    const light = ridge * .53 + fleck;
    data[p] = Math.max(13, data[p] * patina + light);
    data[p + 1] = Math.max(10, data[p + 1] * patina + light * .94);
    data[p + 2] = Math.max(12, data[p + 2] * patina + light * .83);
  }
  ctx.putImageData(pixels, 0, 0);
}

// Each mound describes a mass in local artwork coordinates: centre, radii
// and crown height. The painted alpha cuts out the exact silhouette.
const masses = {
  soldier: [[-12, 0, 31, 18, 15], [-42, 0, 14, 14, 13], [-26, 12, 14, 13, 13], [23, 0, 32, 19, 7]],
  mage: [[-14, 0, 32, 17, 12], [-43, 0, 16, 14, 10], [22, 1, 29, 14, 6]],
  skeleton: [[-13, 0, 21, 16, 13], [-42, 1, 14, 14, 12], [9, 0, 12, 14, 6]],
  beast: [[-18, -2, 31, 23, 19], [21, -4, 28, 25, 17], [-49, -4, 25, 18, 14]],
  golem: [[-43, 0, 20, 19, 14], [-7, -2, 31, 24, 20], [24, 5, 16, 16, 16], [43, 0, 23, 22, 10]],
  siege: [[-31, 8, 25, 24, 14], [-7, 0, 28, 15, 17], [24, -8, 28, 13, 17], [47, -15, 13, 12, 16]],
  tree: [[-17, 0, 38, 26, 13], [25, -6, 31, 21, 12]],
  spirit: [[-29, 2, 22, 15, 10], [2, -4, 25, 15, 5]],
  light: [[-16, 0, 26, 15, 11], [-42, 0, 14, 13, 10], [23, 1, 31, 15, 6]],
  brute: [[-14, 0, 33, 22, 19], [-44, -1, 18, 17, 15], [28, 0, 24, 21, 9]],
  dragon: [[-57, -3, 23, 17, 14], [-18, 4, 21, 24, 18], [17, -17, 20, 17, 13], [21, 20, 28, 17, 16]],
  kraken: [[-40, -3, 33, 24, 21], [-10, 0, 25, 18, 16], [23, -2, 29, 22, 8]],
  elemental: [[0, 1, 38, 18, 7]],
  chariot: [[-26, 16, 25, 24, 14], [-4, -5, 33, 20, 16], [21, -18, 20, 20, 12]],
};

const reliefProfiles = {
  archer: 'light', goblinArcher: 'light', crossbow: 'light', musket: 'light', spearman: 'light', mummy: 'light', vampire: 'light',
  priest: 'mage', monk: 'mage', alchemist: 'mage', druid: 'mage', lich: 'mage',
  demon: 'skeleton', boneArcher: 'skeleton', boneGiant: 'brute', mount: 'beast', centaur: 'beast', bloodKnight: 'beast',
  warg: 'beast', chitin: 'beast',
  hellhound: 'beast', griffin: 'beast', jaguar: 'beast', serpent: 'dragon',
  orc: 'brute', goblin: 'brute', troll: 'brute', titan: 'brute', jotun: 'brute', deep: 'brute',
  flayer: 'brute', skink: 'brute', rat: 'brute', plague: 'brute',
  automaton: 'golem', sandstone: 'golem', basalt: 'golem', monolith: 'golem', trebuchet: 'tree',
  air: 'elemental', water: 'elemental', fire: 'elemental', bats: 'elemental',
};

// A soft, painted cap per mass, rather than a stack of repeated silhouettes:
// even at grazing angles each visor, rib or rivet must only appear once.
function reliefCaps(surface, family, angle) {
  const profile = reliefProfiles[family] || family;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const { width: w, height: h } = surface;
  let row = h;
  const caps = (masses[profile] || masses.soldier).map(([u, v, rx, ry, crown]) => {
    const x = Math.round(u * cos - v * sin), y = Math.round(u * sin + v * cos);
    const size = Math.ceil(Math.max(rx, ry) * 2) + 4;
    const cap = { x, y, rx, ry, crown, size, row };
    row += size;
    return cap;
  });
  const sheet = createCanvas(w, row), ctx = sheet.getContext('2d');
  for (const { x, y, rx, ry, size, row } of caps) {
    for (const base of [true, false]) {
      ctx.save();
      ctx.translate(base ? w / 2 + x : size / 2, base ? h / 2 + y : row + size / 2);
      ctx.rotate(angle);
      ctx.scale(rx, ry);
      const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      fade.addColorStop(0, '#0c0909');
      fade.addColorStop(base ? .76 : .82, '#0c0909');
      fade.addColorStop(1, '#0c090900');
      ctx.fillStyle = fade;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
  }
  // Mask out transparent pixels (tears in the cloth, open jaws, gaps in bone).
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();
  ctx.drawImage(surface, 0, 0);
  ctx.restore();
  ctx.globalCompositeOperation = 'source-in';
  for (const { x, y, size, row } of caps) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, row, size, size);
    ctx.clip();
    ctx.drawImage(surface, w / 2 + x - size / 2, h / 2 + y - size / 2, size, size, 0, row, size, size);
    ctx.restore();
  }
  return { sheet, caps, cos, sin, w, h };
}

export function paintCorpse(family, material, primary, trim, variant, fx, rand) {
  const canvas = createCanvas(256, 176), ground = brush(canvas);
  const surface = createCanvas(184, 128), b = brush(surface);
  const angle = [-.09, .13, -.25][variant];
  stain(ground, material, fx, rand);
  primary = mixHex(primary, '#200f13', .18);
  trim = mixHex(trim, bronze, .38);
  if (fx.burn) primary = darken(primary, .56);
  b.at(0, 0, angle, () => {
    switch (family) {
      case 'light': case 'spearman': case 'archer': case 'goblinArcher': case 'crossbow':
      case 'musket': case 'vampire': case 'mummy': footman(b, primary, trim, variant, family); break;
      case 'mage': case 'priest': case 'monk': case 'alchemist': case 'druid': case 'lich':
        mage(b, primary, trim, variant, family); break;
      case 'orc': case 'goblin': case 'troll': case 'titan': case 'jotun': case 'rat':
      case 'deep': case 'skink': case 'flayer': case 'plague':
        brute(b, primary, trim, variant, family); break;
      case 'skeleton': case 'demon': case 'boneGiant': case 'boneArcher':
        skeleton(b, primary, trim, variant, family);
        if (family === 'boneArcher') bow(b, variant, false);
        break;
      case 'mount': case 'centaur': case 'bloodKnight': case 'beast': case 'hellhound': case 'jaguar': case 'warg':
      case 'griffin': beast(b, primary, trim, variant, family); break;
      case 'chitin': chitin(b, variant); break;
      case 'dragon': case 'serpent': serpent(b, family === 'dragon', variant); break;
      case 'seraph': case 'winged': case 'harpy':
        wings(b, family === 'harpy' ? '#947c70' : family === 'seraph' ? '#ead299' : '#d9d6c9', family === 'seraph' ? 3 : 1);
        if (family === 'harpy') footman(b, primary, trim, variant, family);
        else soldier(b, primary, trim, variant, family);
        if (family === 'seraph') {
          b.line('M-50-17Q-75-5-56 16M-51 19Q-37 23-30 10', '#533519', 5);
          b.line('M-50-17Q-75-5-56 16M-51 19Q-37 23-30 10', '#e3bb64', 2.8);
          b.line('M-53-16Q-66-7-62 6M-46 19L-38 17', '#fff2b1');
        }
        break;
      case 'kraken': kraken(b, variant); break;
      case 'bats':
        for (let j = 0; j < 9; j++) b.at((rand() - .5) * 110, (rand() - .5) * 61, rand() * 6.28,
          () => bat(b), .75 + rand() * .74);
        break;
      case 'golem': case 'automaton': case 'monolith': case 'sandstone': case 'basalt':
      case 'siege': case 'trebuchet': case 'chariot': wreck(b, family, primary, trim, rand); break;
      case 'tree': ironwood(b, rand); break;
      case 'fire': case 'air': case 'water': elemental(b, family, rand); break;
      case 'spirit':
        b.c.globalAlpha = .62;
        cloak(b, mixHex(primary, '#406463', .5), '#8bb4ac');
        b.at(-32, 4, -1.1, () => skull(b, '#a5b9aa'));
        b.line('M-40 27L-12 18M-2 21L35 13', '#271e18', 4);
        b.path('M-41 31Q-67 16-50-21Q-57 10-39 23Z', b.shade('#87a7a5', -17, 29));
        for (let i = 0; i < 12; i++) b.line(`M-22 ${i - 7}q21 ${rand() * 54} ${50 + rand() * 40} ${rand() * 29 - 10}`,
          i % 2 ? '#2b4a4c' : '#79a494', 1.4);
        break;
      default: soldier(b, primary, trim, variant, family);
    }
  });
  b.c.globalCompositeOperation = 'source-atop';
  if (fx.stain) {
    b.c.fillStyle = rgba(fx.stain, fx.burn ? .32 : .14);
    b.c.fillRect(-105, -64, 210, 128);
  }
  finishPaint(surface, `${family}:${variant}`);
  ground.c.shadowColor = '#0d0908f0';
  ground.c.shadowBlur = 5;
  ground.c.shadowOffsetY = 2;
  ground.c.drawImage(surface, -surface.width / 2, -surface.height / 2);
  // The atlas-compatible image and distant LOD need only the flat composite.
  canvas.makeRelief = () => reliefCaps(surface, family, angle);
  return canvas;
}
