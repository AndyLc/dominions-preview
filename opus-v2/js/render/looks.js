// Heraldic looks: distinct ranks and castes regraded from the same painted master.
// Each look names its master frame plus a material recipe, so lines that used to
// share one identical figure keep the brushwork but read as different troops.
//
//   hide    [r,g,b]  re-dye flesh, fur, cloth and leather by luminance
//   hideK            strength of that dye (0..1)
//   gild    0..1     turn mid-bright plate and bone into aged gold (leaders)
//   hue     degrees  rotate the saturated paint only (robes, crests, scales)
//   sat, gain        overall chroma and exposure
//   ember            keep glowing pixels untouched (flames, runes, eyes)

export const LOOKS = {
  // Baked masters: atlas_variants_0.png (mounted lancers and Valen's knightly orders)
  man_at_arms: { baked: true, base: 'knight' },
  castellan: { baked: true, base: 'knight' },
  free_captain: { baked: true, base: 'knight' },
  oath_lancer: { baked: true, base: 'knight' },
  cataphract: { baked: true, base: 'paladin' },
  moon_lancer: { baked: true, base: 'sky_knight' },
  free_lancer: { baked: true, base: 'knight' },

  imp_cinder: { base: 'imp', hide: [112, 100, 98], hideK: .72, gain: .95, ember: true },
  centaur_warden: { base: 'centaur', hide: [196, 186, 160], hideK: .42, gild: .5, gain: 1.1 },
  druid_arch: { base: 'druid', hide: [214, 206, 180], hideK: .5, gild: .25, gain: 1.14, ember: true },
  paladin_lord: { base: 'paladin', hide: [236, 226, 204], hideK: .46, gild: .35, gain: 1.16 },
  dwarf_thane: { base: 'dwarf', gild: .85, gain: 1.05 },
  runesmith_hammer: { base: 'runesmith', hide: [132, 138, 148], hideK: .6, gain: 1.02, ember: true },
  runesmith_forge: { base: 'runesmith', gild: .8, hue: -8, gain: 1.08 },
  deep_one_tide: { base: 'deep_one', hide: [62, 104, 142], hideK: .62, sat: 1.1, gain: 1.04 },
  deep_one_herald: { base: 'deep_one', hide: [150, 92, 112], hideK: .5, gild: .6, gain: 1.12, sat: 1.1 },
  mind_flayer_spawn: { base: 'mind_flayer', hue: -92, sat: .95 },
  mind_flayer_priest: { base: 'mind_flayer', hue: 64, gild: .65, gain: 1.12 },
  kraken_void: { base: 'kraken', hue: 84, sat: 1.25, gain: 1.05, ember: true },
  skald_mage: { base: 'skald', hide: [118, 146, 182], hideK: .5, gain: 1.05 },
  frost_giant_jarl: { base: 'frost_giant', gild: .5, hide: [206, 214, 226], hideK: .25, gain: 1.08 },
  mummy_guard: { base: 'mummy', hide: [96, 128, 120], hideK: .5, gain: .95 },
  mummy_prince: { base: 'mummy', gild: .75, hue: 150, gain: 1.1 },
  orc_iron: { base: 'orc', hide: [122, 126, 132], hideK: .62, gain: .98 },
  troll_chief: { base: 'troll', hide: [164, 92, 66], hideK: .5, gain: 1.05 },
  elf_blade_lancer: { base: 'elf_blade', hue: -44, sat: .8, gain: 1.05 },
  elf_blade_lord: { base: 'elf_blade', hue: 38, gild: .62, gain: 1.08 },
  elf_mage_arch: { base: 'elf_mage', hue: 48, gild: .4, gain: 1.12 },
  ratman_vermin: { base: 'ratman', hide: [86, 88, 98], hideK: .78, gain: .96 },
  ratman_warlord: { base: 'ratman', hide: [206, 196, 176], hideK: .55, gild: .4, gain: 1.12 },
  plague_monk_weaver: { base: 'plague_monk', hide: [118, 84, 128], hideK: .55, ember: true },
  plague_monk_pontiff: { base: 'plague_monk', hide: [214, 200, 164], hideK: .55, gild: .4, gain: 1.16, ember: true },
  griffin_marshal: { base: 'griffin', hide: [196, 208, 224], hideK: .55, gild: .3, gain: 1.1 },
  sky_knight_tempest: { base: 'sky_knight', hue: 40, sat: 1.1, gain: 1.04 },
  automaton_juggernaut: { base: 'automaton', hide: [116, 118, 126], hideK: .7, gain: .98, ember: true },
  musketeer_brass: { base: 'musketeer', hide: [186, 138, 74], hideK: .5, gain: 1.12 },
  musketeer_marshal: { base: 'musketeer', hide: [168, 54, 46], hideK: .5, gild: .3, gain: 1.14 },
  alchemist_chief: { base: 'alchemist', gild: .7, hide: [70, 118, 116], hideK: .35, gain: 1.12, ember: true },
  vampire_stalker: { base: 'vampire', hide: [92, 94, 112], hideK: .82, gain: .95 },
  vampire_lord: { base: 'vampire', gild: .6, gain: 1.12, sat: 1.12 },
  skink_spear: { base: 'skink', hide: [168, 142, 78], hideK: .56, gain: 1.04 },
  skink_obsidian: { base: 'skink', hide: [82, 84, 104], hideK: .74, gain: .98 },
  skink_priest: { base: 'skink', gild: .7, hue: 16, gain: 1.14 },
  jaguar_chief: { base: 'jaguar', hide: [62, 58, 78], hideK: .9, gain: .5, dark: true },
  serpent_oracle: { base: 'serpent', hide: [128, 108, 176], hideK: .6, gild: .3, gain: 1.12 },
  skeleton_ghoul: { base: 'skeleton', hide: [142, 158, 118], hideK: .5, gain: .96 },
};

const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
const step = (v, a, b) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

function hueMatrix(degrees) {
  const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [
    .213 + c * .787 - s * .213, .715 - c * .715 - s * .715, .072 - c * .072 + s * .928,
    .213 - c * .213 + s * .143, .715 + c * .285 + s * .140, .072 - c * .072 - s * .283,
    .213 - c * .213 - s * .787, .715 - c * .715 + s * .715, .072 + c * .928 + s * .072,
  ];
}

// One shared darkroom for every figure: optional look recipe, matched exposure,
// a cool-shadow / warm-light split tone and a light unsharp pass. Works in place.
export function gradePixels(pixels, look = null) {
  const { data, width: w, height: h } = pixels;
  const n = w * h;
  const luma = new Float32Array(n);
  const histogram = new Uint32Array(256);
  let count = 0;
  const m = look?.hue ? hueMatrix(look.hue) : null;
  const dye = look?.hide && look.hide.map(v => v / 255);
  const dyeY = dye && Math.max(.05, .2126 * dye[0] + .7152 * dye[1] + .0722 * dye[2]);

  for (let p = 0, i = 0; p < n; p++, i += 4) {
    if (data[i + 3] < 8) continue;
    let r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    if (look && !look.baked) {
      const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
      const s = hi ? (hi - lo) / hi : 0;
      const Y = .2126 * r + .7152 * g + .0722 * b;
      const glow = look.ember ? step(hi, .62, .82) * step(s, .45, .7) : 0;
      const k = 1 - glow;
      if (m && s > .12) {
        const q = k * step(s, .12, .34);
        const nr = m[0] * r + m[1] * g + m[2] * b;
        const ng = m[3] * r + m[4] * g + m[5] * b;
        const nb = m[6] * r + m[7] * g + m[8] * b;
        r += (clamp(nr) - r) * q; g += (clamp(ng) - g) * q; b += (clamp(nb) - b) * q;
      }
      if (dye) {
        const q = k * look.hideK;
        const t = Y / dyeY;
        r += (Math.min(1, dye[0] * t) - r) * q;
        g += (Math.min(1, dye[1] * t) - g) * q;
        b += (Math.min(1, dye[2] * t) - b) * q;
      }
      if (look.gild) {
        const q = k * look.gild * step(Y, .2, .5) * (1 - step(s, .34, .58));
        r += (Math.min(1, Y * 1.34 + .03) - r) * q;
        g += (Y * 1.02 - g) * q;
        b += (Y * .54 - b) * q;
      }
      if (look.sat) {
        const Z = .2126 * r + .7152 * g + .0722 * b;
        r = clamp(Z + (r - Z) * look.sat); g = clamp(Z + (g - Z) * look.sat); b = clamp(Z + (b - Z) * look.sat);
      }
      if (look.gain) { r = Math.min(1, r * look.gain); g = Math.min(1, g * look.gain); b = Math.min(1, b * look.gain); }
      data[i] = r * 255; data[i + 1] = g * 255; data[i + 2] = b * 255;
    }
    const Y = .2126 * r + .7152 * g + .0722 * b;
    luma[p] = Y;
    if (data[i + 3] > 180) { histogram[Y * 255 | 0]++; count++; }
  }
  if (!count) return;

  let sum = 0, mid = 0, top = 0;
  for (let v = 0; v < 256; v++) {
    sum += histogram[v];
    if (!mid && sum > count * .5) mid = v / 255;
    if (!top && sum > count * .94) { top = v / 255; break; }
  }
  // Pull each master toward one exposure without flattening black robes or white wings.
  const gain = look?.dark ? 1 : clamp(.66 / Math.max(top, .2), .94, 1.34);
  const lift = look?.dark ? 1 : clamp(Math.log(.27) / Math.log(clamp(mid * gain, .06, .8)), .8, 1.06);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    if (data[i + 3] < 8) continue;
    const Y = luma[p];
    const x = p % w;
    const around = (luma[x ? p - 1 : p] + luma[x < w - 1 ? p + 1 : p] +
      luma[p >= w ? p - w : p] + luma[p + w < n ? p + w : p]) / 4;
    const detail = clamp((Y - around) * .55, -.07, .09);
    const target = clamp((clamp(Y * gain) ** lift) + detail);
    const k = Y > .003 ? target / Y : 1;
    const warm = step(target, .3, .78), cool = 1 - step(target, .02, .3);
    data[i] = data[i] * k * (1 + .035 * warm - .03 * cool);
    data[i + 1] = data[i + 1] * k * (1 + .008 * warm - .008 * cool);
    data[i + 2] = data[i + 2] * k * (1 - .05 * warm + .07 * cool);
  }
}
