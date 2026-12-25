// ============================================================================
// THRONES OF ASH — Custom Etched-Iron & Heraldic Inline SVG Icon Library
// Zero OS Unicode emojis anywhere in the interface.
// ============================================================================

const SVG_PATHS = {
  sword: `<path d="M19 4l-1.5 5.5L9.5 17.5 6.5 14.5l8-8L19 4z"/><path d="M5 19l2.5-2.5"/><path d="M10.5 18.5l-5-5"/>`,
  swords: `<path d="M3 3l4 1 10.5 11-2.5 2.5L4 7zM14 19l5-5m-2.5 2.5L21 21M10 14l-2 2m6-7 3-4 4-2-1 4-4 4M5 14l5 5m-2.5-2.5L3 21"/>`,
  shield: `<path d="M12 2 21 5v5c0 5-3 9-9 12C6 19 3 15 3 10V5z"/><path d="M12 5v13l-5-5V7z" fill="currentColor" stroke="none"/>`,
  crown: `<path d="M4.5 16 2 6l6 4 4-7 4 7 6-4-2.5 10zM5 19h14"/><path d="m12 10 1.5 2-1.5 2-1.5-2z" fill="currentColor" stroke="none"/>`,
  coin: `<circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="6.7" stroke-width="1"/><path d="m12 7 3 5-3 5-3-5z" fill="currentColor" stroke="none"/>`,
  gem: `<path d="M12 3l6.5 6.5L12 21 5.5 9.5 12 3z"/><path d="M5.5 9.5h13"/><path d="M12 3l-2.5 6.5L12 21l2.5-11.5L12 3z"/>`,
  scroll: `<path d="M6 4.5h10.5a2.5 2.5 0 0 1 0 5H15v10a2.5 2.5 0 0 1-2.5 2.5H6a2.5 2.5 0 0 1 0-5h1.5V7a2.5 2.5 0 0 0-3-2.45"/><path d="M9.5 10.5h3.5"/><path d="M9.5 14h3.5"/>`,
  castle: `<path d="M4 20h16"/><path d="M5.5 20V8h2.5v2.5h2.5V8h3v2.5H16V8h2.5v12"/><path d="M10 20v-4.5a2 2 0 0 1 4 0V20"/><path d="M5.5 8V5h2v3"/><path d="M16.5 8V5h2v3"/><path d="M11 8V4h2v4"/>`,
  tower: `<path d="M7 20h10"/><path d="M8.5 20L9.5 7h5l1 13"/><path d="M8 7V4.5h2.5V6h3V4.5H16V7H8z"/><path d="M11 13h2v3h-2z"/>`,
  skull: `<path d="M12 3.5c-4.4 0-7.5 3-7.5 7 0 2.5 1.2 4.6 3 5.7V19h9v-2.8c1.8-1.1 3-3.2 3-5.7 0-4-3.1-7-7.5-7z"/><circle cx="9.2" cy="11.2" r="1.4" fill="currentColor" stroke="none"/><circle cx="14.8" cy="11.2" r="1.4" fill="currentColor" stroke="none"/><path d="M10 19v2"/><path d="M12 19v2"/><path d="M14 19v2"/>`,
  flame: `<path d="M12 3c.5 3.2-2.5 5-2.5 8 0 1.6 1.1 2.8 2.5 2.8 1.5 0 2.5-1.1 2.5-2.6 0-1.2-.5-2.2-1-3.2 2.5 1.5 4.5 4.2 4.5 7.2A6 6 0 0 1 6 15.2C6 11.4 8.7 8 12 3z"/>`,
  bolt: `<path d="M13.5 3L5.5 13.5h5.8L10.5 21l8-10.5h-5.8L13.5 3z"/>`,
  frost: `<path d="M12 3v18"/><path d="M4.2 7.5l15.6 9"/><path d="M19.8 7.5l-15.6 9"/><path d="M9.8 5.2L12 7l2.2-1.8"/><path d="M9.8 18.8L12 17l2.2 1.8"/>`,
  stone: `<path d="M5 17.5L7.5 7.5 13 4.5l6 4.5 1 8.5-7.5 2.5L5 17.5z"/><path d="M13 4.5l-1 8 7 5"/><path d="M7.5 7.5l4.5 5-7 5"/>`,
  star: `<path d="M12 3l2.2 6.2L20.5 12l-6.3 2.8L12 21l-2.2-6.2L3.5 12l6.3-2.8L12 3z"/>`,
  leaf: `<path d="M19 5c-6.5 0-12 3.8-13.5 11.5-.3 1.4.8 2.5 2.2 2.2C15.2 17.2 19 11.5 19 5z"/><path d="M6 18.5C9.5 15 13 11.5 17 8"/>`,
  blood: `<path d="M12 3.5c-3.5 5-6 8.2-6 11.2a6 6 0 0 0 12 0c0-3-2.5-6.2-6-11.2z"/><path d="M9.8 15.2a2.5 2.5 0 0 0 2.2 2.3"/>`,
  sun: `<circle cx="12" cy="12" r="4.2"/><path d="M12 3v2.2"/><path d="M12 18.8V21"/><path d="M3 12h2.2"/><path d="M18.8 12H21"/><path d="M5.6 5.6l1.6 1.6"/><path d="M16.8 16.8l1.6 1.6"/><path d="M18.4 5.6l-1.6 1.6"/><path d="M7.2 16.8l-1.6 1.6"/>`,
  menu: `<path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h16"/>`,
  volume: `<path d="M5 9.5h3.8L14 5.5v13l-5.2-4H5v-5z"/><path d="M17.2 9.2a4.2 4.2 0 0 1 0 5.6"/><path d="M19.8 6.8a7.6 7.6 0 0 1 0 10.4"/>`,
  mute: `<path d="M5 9.5h3.8L14 5.5v13l-5.2-4H5v-5z"/><path d="M17.5 9.5l4 5"/><path d="M21.5 9.5l-4 5"/>`,
  play: `<path d="M7.5 5.2L19 12 7.5 18.8V5.2z" fill="currentColor" stroke-linejoin="round"/>`,
  pause: `<rect x="6.5" y="5" width="3.8" height="14" rx="0.8" fill="currentColor"/><rect x="13.7" y="5" width="3.8" height="14" rx="0.8" fill="currentColor"/>`,
  prev: `<path d="M6 6v12"/><path d="M18 6l-8.5 6L18 18V6z" fill="currentColor" stroke-linejoin="round"/>`,
  next: `<path d="M18 6v12"/><path d="M6 6l8.5 6L6 18V6z" fill="currentColor" stroke-linejoin="round"/>`,
  skip: `<path d="M5 6.5L12 12l-7 5.5V6.5z" fill="currentColor" stroke-linejoin="round"/><path d="M12.5 6.5L19.5 12l-7 5.5V6.5z" fill="currentColor" stroke-linejoin="round"/>`,
  close: `<path d="M6 6l12 12"/><path d="M18 6L6 18"/>`,
  chevron: `<path d="M9 6l6 6-6 6"/>`,
  chevronDown: `<path d="M6 9l6 6 6-6"/>`,
  chevronUp: `<path d="M6 15l6-6 6 6"/>`,
  plus: `<path d="M12 5v14"/><path d="M5 12h14"/>`,
  minus: `<path d="M5 12h14"/>`,
  compass: `<circle cx="12" cy="12" r="8.5"/><path d="M15.6 8.4l-2.3 5.3-5.3 2.3 2.3-5.3 5.3-2.3z"/>`,
  book: `<path d="M4.5 5.5h5.8a2.7 2.7 0 0 1 1.7.6 2.7 2.7 0 0 1 1.7-.6h5.8v13.5h-5.8a2.2 2.2 0 0 0-1.7.8 2.2 2.2 0 0 0-1.7-.8H4.5V5.5z"/><path d="M12 6.1V19.5"/>`,
  anvil: `<path d="M4 9.5h15.5c-.5 2.5-2.6 4-5.5 4H9.5c-2.6 0-4.6-1.4-5.5-4z"/><path d="M9 13.5l-1.5 5h9l-1.5-5"/><path d="M6 18.5h12"/>`,
  flag: `<path d="M6 4v16.5"/><path d="M6 5h11.5l-2.2 4 2.2 4H6"/>`,
  eye: `<path d="M2.8 12S6.5 6.5 12 6.5 21.2 12 21.2 12 17.5 17.5 12 17.5 2.8 12 2.8 12z"/><circle cx="12" cy="12" r="2.7"/>`,
  tide: `<path d="M3 16c5 0 6-11 12-11 4 0 6 3 6 6-2-2-5-2-6 1s2 5 6 5M3 20q4 1 8-2 5 4 10 2"/>`,
  plague: `<path d="M12 9V3m-2 2h4M9 14l-6 4m1-3 2 4m9-5 6 4m-1-3-2 4M9 9Q4 7 4 11m11-2q5-2 5 2M9 17q3 6 6 0"/><circle cx="12" cy="12" r="3"/>`,
  tilt: `<path d="M4 17l3.2-10h9.6L20 17H4z"/><path d="M7.5 12h9"/><path d="M12 7v10"/>`,
  check: `<path d="M5 12.5l4.5 4.5L19 7"/>`,
  warning: `<path d="M12 4L3.5 19h17L12 4z"/><path d="M12 9.5v4.5"/><circle cx="12" cy="16.4" r="0.8" fill="currentColor" stroke="none"/>`,
  repeat: `<path d="M17 4l3 3-3 3"/><path d="M4 11V9a2 2 0 0 1 2-2h14"/><path d="M7 20l-3-3 3-3"/><path d="M20 13v2a2 2 0 0 1-2 2H4"/>`,
  trash: `<path d="M4.5 7h15"/><path d="M9.5 7V4.8h5V7"/><path d="M6.8 7l.8 12.5h8.8L17.2 7"/><path d="M10.2 11v5"/><path d="M13.8 11v5"/>`,
  save: `<path d="M5 4.5h11.5L19.5 7.5V19.5H5v-15z"/><path d="M8 4.5v5h7v-5"/><path d="M8.5 19.5v-5.5h7v5.5"/>`,
  folder: `<path d="M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4.5l2 2H19a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5V7z"/>`,
  merge: `<path d="M7 5v5.5a4 4 0 0 0 4 4h2a4 4 0 0 0 4-4V5"/><path d="M12 14.5V20"/><path d="M9 17.5L12 20l3-2.5"/>`,
  sparkle: `<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z"/>`,
  arrowRight: `<path d="M5 12h14"/><path d="M13.5 6.5L19 12l-5.5 5.5"/>`,
  target: `<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="3.5"/><path d="M12 2.5v3"/><path d="M12 18.5v3"/><path d="M2.5 12h3"/><path d="M18.5 12h3"/>`,
  refresh: `<path d="M19 8a7.5 7.5 0 1 0 1.4 6.5"/><path d="M19.5 3.5V8H15"/>`,
  maximize: `<path d="M4.5 9V4.5H9"/><path d="M15 4.5h4.5V9"/><path d="M19.5 15v4.5H15"/><path d="M9 19.5H4.5V15"/>`,
  halberd: `<path d="M12 21.5V5"/><path d="M12 2.5l1.6 3.5h-3.2z" fill="currentColor"/><path d="M12 7.5c3-.8 5.5-.2 7 1.5-1.2 2.6-3.8 4.2-7 4"/><path d="M12 8.5 7.5 7l1.2 3-1.2 2.5 4.5-1"/>`,
  bow: `<path d="M7 3c7.5 1.5 11.5 5.5 13 13"/><path d="M7 3v0L20 16"/><path d="M4 20 15.5 8.5"/><path d="M12.5 8h3.5v3.5"/><path d="M4 20l.6-3M4 20l3-.6"/>`,
  horseshoe: `<path d="M7.5 20.5C4.5 17.5 3.8 14 4.5 10.5 5.3 6.4 8.2 3.5 12 3.5s6.7 2.9 7.5 7c.7 3.500 0 7-3 10l-2.700-1.500c2-2.500 2.600-5 2-7.800C15.300 8.800 14 7 12 7s-3.300 1.800-3.800 4.200c-.6 2.800 0 5.300 2 7.800z"/>`,
  wing: `<path d="M3.500 6c5-1.500 12 .5 17 5.500-3 .8-5 .8-7 .3"/><path d="M16.500 12.200c-2.200 2.300-4.800 3-8 2.300"/><path d="M12 15c-1.800 2-4 2.700-6.500 2.500 1-4-.2-7.800-2-11.500"/>`,
  claw: `<path d="M5 4c1.500 5 1.500 10-.5 16"/><path d="M11 3c1.800 6 1.800 12-.5 18"/><path d="M17 4c1.800 5 1.800 11-.5 16"/>`,
  cuirass: `<path d="M7 3.500 4 6l1.500 5L5 19.500c4.500 1.700 9.500 1.700 14 0L18.500 11 20 6l-3-2.500c-1.200 2-2.800 3-5 3s-3.800-1-5-3z"/><path d="M12 6.500v14"/><path d="M6 12.500c2 1.500 4 1.500 6 .5 2 1 4 1 6-.5"/>`,
  boot: `<path d="M8 3.500h7v9.500l4.500 3c1 .7 1.500 1.700 1.500 3v1H7.500c0-5.500 1-10 .5-16.500z"/><path d="M8.500 7H15"/><path d="M7.600 17.500H21"/>`,
  banner: `<path d="M5 3v18"/><path d="M5 4.500h14l-3.500 4.500 3.500 4.500H5"/>`,
  mountain: `<path d="M2.500 19.500 9 7l4 7 2.500-4 6 9.500z"/><path d="m7.200 10.500 1.800 1.500 1.700-1.700"/>`,
  helmet: `<path d="M5.5 12.5a6.5 6.5 0 0 1 13 0v5.5l-3 1.5-3.5-1.5-3.5 1.5-3-1.5v-5.5z"/><path d="M8.5 12.5h7"/><path d="M12 6v12"/>`,
};

const PATH_ICON_MAP = {
  F: 'flame',
  A: 'bolt',
  W: 'frost',
  E: 'stone',
  S: 'star',
  D: 'skull',
  N: 'leaf',
  B: 'blood',
};

const FACTION_CREST_MAP = {
  valen: 'shield',
  shroud: 'skull',
  moloch: 'flame',
  thorn: 'leaf',
  solis: 'sun',
  khaz: 'anvil',
  abyss: 'tide',
  nifl: 'frost',
  khem: 'tower',
  krag: 'swords',
  vael: 'star',
  blight: 'plague',
  aethel: 'bolt',
  brass: 'castle',
  chalice: 'blood',
  xibalba: 'eye',
};

const REALM_NAMES = {
  valen: 'Valen', shroud: 'Pale Shroud', moloch: 'Moloch', thorn: 'Thorn',
  solis: 'Solis', khaz: 'Khaz-Vorn', abyss: "R’lyeh-Tide", nifl: 'Nifl',
  khem: 'Khem-Ra', krag: 'Krag', vael: 'Vael', blight: 'Blightmoor',
  aethel: 'Aethel', brass: 'Brasskeep', chalice: 'Crimson Chalice', xibalba: 'Xibalba',
};

export function realmName(id, fallback) {
  return REALM_NAMES[id] || fallback;
}

export function icon(name, size = 15, extraClass = '') {
  const body = SVG_PATHS[name] || SVG_PATHS.shield;
  const cls = extraClass ? `ui-icon ui-icon-${name} ${extraClass}` : `ui-icon ui-icon-${name}`;
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export function pathIcon(pathId, size = 14, extraClass = '') {
  return icon(PATH_ICON_MAP[pathId] || 'gem', size, extraClass);
}

export function seasonIcon(seasonName, size = 14) {
  const s = String(seasonName || '').toLowerCase();
  if (s.includes('spring')) return icon('leaf', size);
  if (s.includes('summer')) return icon('sun', size);
  if (s.includes('autumn') || s.includes('fall')) return icon('flame', size);
  return icon('frost', size);
}

export function factionCrest(factionId, size = 16) {
  return icon(FACTION_CREST_MAP[factionId] || 'shield', size);
}
