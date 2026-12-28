// A mark for every people and creature that holds land, so each can be told apart at a glance.
// The map and the side panel draw the same marks. All are drawn in a 24 by 24 box: a filled shape
// (overlapping parts cut holes), and lines where a shape is too thin to fill.
const eyes = (x, y, r = 1.5) => disc(12 - x, y, r) + disc(12 + x, y, r);
const disc = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;

const EMBLEMS = {
  wolf: { fill: 'M3 1l5 6h8l5-6 1 11-4 4-3 7H9l-3-7-4-4zM6.5 11l4 2.5-3.5 1zM17.5 11l-4 2.5 3.5 1z' },
  boar: { fill: 'M3 3l5 3h8l5-3-1 9-3 4v4l-2 3H9l-2-3v-4l-3-4zM7.5 10l3 2-3 1zM16.5 10l-3 2 3 1zM9.5 18h1.5v2.5H9.5zM13 18h1.5v2.5H13zM5.5 14L2 21l4 0zM18.5 14l3.5 7-4 0z' },
  paw: { fill: `M12 11c4 0 7 4 7 7.5S16 22.5 12 22.5 5 22 5 18.5 8 11 12 11z${disc(3.7, 10.5, 2.5)}${disc(8.7, 5.5, 2.7)}${disc(15.3, 5.5, 2.7)}${disc(20.3, 10.5, 2.5)}` },
  antlers: { fill: 'M8.5 13h7l-1 5-2.5 5-2.5-5z', line: 'M10.5 13C9 10 4 11 3 4M6.5 9.5L8 3.5M13.5 13C15 10 20 11 21 4M17.5 9.5L16 3.5', width: 2.2 },
  spider: { fill: `${disc(12, 15, 4.5)}${disc(12, 8, 2.7)}`, line: 'M9 12L4 9 2.5 3M15 12l5-3 1.5-6M8 15H2v5M16 15h6v5M9 9L7 3M15 9l2-6', width: 1.7 },
  serpent: { fill: 'M12 2l7 0 3 4-4 3h-6z', line: 'M14 5.5C6 4 4 9 9 11.5s10 3 8 7.5-10 3-14 1', width: 3.6 },
  wing: { fill: 'M1.5 3c8 0 14 3 21 2-1 4.5-4 6-6.5 6-.5 3.5-3 5-5.5 5 0 3-3 5-6 5C2 16 1 9 1.5 3z' },
  bow: { fill: 'M17 8l7 4-7 4z', line: 'M7 2c12 4 12 16 0 20M7 2v20M1 12h17', width: 2 },
  spear: { fill: 'M12 0l5 8-3.5 3.5V24h-3V11.5L7 8z' },
  dagger: { fill: 'M12 0l3.5 5v10h-7V5zM5 15.200h14v3H5zM10.3 18.400h3.400V24h-3.400z' },
  broken: { fill: 'M8.5 14.5V8l3 1.5L13 6l2.5 2v6.5zM5 14.7h14v3H5zM10.3 18h3.400v6h-3.400zM11 0l5 2-1.5 3.5L10 4z' },
  swords: { fill: '', line: 'M3 2l15 17M21 2L6 19M13 21l7-6M11 21l-7-6', width: 2.6 },
  scimitar: { fill: 'M4 1c10 2 17 8 13 17l-3-1C16 10 11 5 4 1zM9 15l9 4-1 2.5-9-4zM14 20l3 1-1 3-3-1z' },
  axe: { fill: 'M10.5 1h3v22h-3zM10 4C7 4 4 3 2 1c1.5 5 1.5 9 0 14 2-2 5-3 8-3zM14 4c3 0 6-1 8-3-1.5 5-1.5 9 0 14-2-2-5-3-8-3z' },
  horned: { fill: 'M5 12c0-5 3-8 7-8s7 3 7 8v10h-5v-8h-4v8H5zM4 11C1 10 0 6 1.5 1 3 5 5 6 7 6zM20 11c3-1 4-5 2.5-10C21 5 19 6 17 6z' },
  helm: { fill: 'M12 1c6 0 8.5 4 8.5 9v10L12 23.5 3.5 20V10c0-5 2.5-9 8.5-9zM5.5 10.5v2.5H11v-2.5zM13 10.5v2.5h5.5v-2.5zM11.200 14.5h1.600V21h-1.600z' },
  horse: { fill: 'M8 23c1-5 2-7 1-9l-5 2.5L1.5 12 8 5l2-5 3 4c7 1 10 8 9 19zM9.5 7.5h2V9.5h-2z' },
  skull: { fill: `M12 1c6.5 0 10 4 10 9.5 0 3-1.5 5-3.5 6V22h-13v-5.5C3.5 15.5 2 13.5 2 10.5 2 5 5.5 1 12 1z${eyes(4, 11, 2.4)}M12 14l1.5 3h-3z` },
  ghost: { fill: `M4 23V10c0-6 3.5-9 8-9s8 3 8 9v13l-4-3.5-4 3.5-4-3.5z${eyes(3, 9.5, 1.7)}` },
  fiend: { fill: 'M1.5 1C3 6 5 7 7.5 7h9C19 7 21 6 22.5 1 24 9 21.5 12 19.5 13c-1 6-4.5 10-7.5 10s-6.5-4-7.5-10C2.5 12 0 9 1.5 1zM7 11l4 3-3 1zM17 11l-4 3 3 1z' },
  hood: { fill: 'M12 0c5.5 3 7.5 8 7.5 13l3 10h-21l3-10C4.5 8 6.5 3 12 0zM12 6c-3 1.5-4 4-4 7l4 4 4-4c0-3-1-5.5-4-7z' },
  flame: { fill: 'M13 0c0 6 7.5 9 7.5 15.5 0 4.5-3.5 8-8.5 8s-8.5-3.5-8.5-8C3.5 12 6 10 7 7c1 2 2 3 3.5 3C12 7 11 4 13 0zM12 14c-2 2-3 3-3 5s1.5 3 3 3 3-1 3-3-1-3-3-5z' },
  drop: { fill: 'M12 0c4 8 8 11 8 15.5a8 8 0 0 1-16 0C4 11 8 8 12 0z' },
  bolt: { fill: 'M15 0L3 14h6.5L7 24 21 9.5h-7.5z' },
  star: { fill: 'M12 0l3 9 9 3-9 3-3 9-3-9-9-3 9-3z' },
  sun: { fill: disc(12, 12, 5), line: 'M12 0v4.5M12 19.5V24M0 12h4.5M19.5 12H24M3.5 3.5l3.200 3.200M17.3 17.3l3.200 3.200M20.5 3.5l-3.200 3.200M6.7 17.3l-3.200 3.200', width: 2.3 },
  tree: { fill: 'M12 0l7.5 9H16l5 7.5h-7V24h-4v-7.5H3L8 9H4.5z' },
  leaf: { fill: 'M22 2C9 1 2 8 4 17l-3 4 2 2 3.5-3.5C16 21 23 14 22 2zM16 7.5L7.5 17l-.7-1z' },
  hammer: { fill: 'M3 2h14l5 4.5L17 11h-3v13H9.5V11H3z' },
  pick: { fill: 'M0 10C6 1 18 1 24 10 18 6 6 6 0 10z', line: 'M12 4v20', width: 3.2 },
  goblin: { fill: 'M12 3c3.5 0 6 2 6.5 5L24 4c0 6-3 9-5.5 9.5C18 19 15 22 12 22s-6-3-6.5-8.5C3 13 0 10 0 4l5.5 4C6 5 8.5 3 12 3zM7.5 10l3.5 2-3 1.5zM16.5 10L13 12l3 1.5zM8.5 16.5h7l-1.5 2h-4z' },
  rat: { fill: `${disc(4.5, 6, 4)}${disc(19.5, 6, 4)}M6 10.5h12L13 23h-2z${eyes(2.7, 13.2, 1.2)}` },
  club: { fill: 'M14 1c5-2 10 3 8 8-1.5 3-6 6-10 7.5L5 23.5.5 19l7-7C9 7 10 2.5 14 1zM15 5l2 1-1 2-2-1zM18 9l2 0-1 2-2 0z' },
  troll: { fill: 'M5 2h14l3 9-3 11H5L2 11zM6.5 8l4 1.5-1 2-3-1zM17.5 8l-4 1.5 1 2 3-1zM6 18l2.5-5 1.5 4h4l1.5-4L18 18z' },
  anchor: { fill: 'M1 13l6.5 1.5L3 19zM23 13l-6.5 1.5L21 19z', line: 'M12 6v16M7 9.5h10M4 16c1 4 4 6 8 6s7-2 8-6M9.800 3.5a2.200 2.200 0 1 0 4.400 0a2.200 2.200 0 1 0-4.400 0z', width: 2.4 },
  trident: { fill: 'M12 0l3 5H9zM4 1l3 5H1zM20 1l3 5h-6z', line: 'M12 4v20M4 5c0 6 3 8 8 8s8-2 8-8', width: 2.6 },
  fish: { fill: `M0 12c5-8 12-8 17-3l7-5v16l-7-5C12 20 5 20 0 12z${disc(6, 10.7, 1.4)}` },
  house: { fill: 'M12 1l12 10.5h-3.5V23H14v-7h-4v7H3.5V11.5H0z' },
  tower: { fill: 'M3 1h4.5v3h2.5V1h4v3h2.5V1H21v8l-2 2v12h-4.5v-5a2.5 2.5 0 0 0-5 0v5H5V11L3 9z' },
  shield: { fill: 'M12 0l10 3v8c0 6-4 10-10 13C6 21 2 17 2 11V3zM10.5 5v5H6v3h4.5v6h3v-6H18v-3h-4.5V5z' },
  coin: { fill: `${disc(12, 12, 11)}M12 5l5 7-5 7-5-7z` },
  tent: { fill: 'M12 1l12 21H0zM12 10L7 22h10z' },
  cauldron: { fill: `M2 9h20v3h-1.5c.5 7-2.5 10-8.5 10S3 19 3.5 12H2z${disc(9, 4.5, 2)}${disc(14.5, 2.7, 1.7)}M5 20l3 2-2 2.5-2-1zM19 20l-3 2 2 2.5 2-1z` },
  pillars: { fill: 'M12 0l11 5v2.5H1V5zM4 9h3.5v10H4zM10.200 9h3.600v10h-3.600zM16.5 9H20v10h-3.5zM1 20.5h22V24H1z' },
  crescent: { fill: 'M17 1A11.200 11.200 0 1 0 22.5 17 9 9 0 0 1 17 1z' },
  dragon: { fill: 'M0 11l9-6 1-5 4 4c6 1 9 5 10 11l-4-2 1 6-5-4c0 5-4 8-10 9 4-4 5-7 2-10l-5 2-3-1 2-2zM10 7.5l3 1-2 1.5z' },
  ant: { fill: `${disc(12, 4.5, 2.7)}${disc(12, 10.5, 2.3)}${disc(12, 18, 4.5)}`, line: 'M10 10L4 6M14 10l6-4M10 11.5H2M14 11.5h8M9.5 14L4 20M14.5 14l5.5 6M11 2.5L8 0M13 2.5L16 0', width: 1.6 },
  claws: { fill: 'M4 1c4 7 4 15-3 22C3 15 4 9 4 1zM12.5 0c4 7 4 16-3 24 2-8 3-15 3-24zM21 1c4 7 4 15-3 22 2-8 3-14 3-22z' },
};

const MARK_OF = {
  stags: 'antlers', boars: 'boar', bears: 'paw', wolves: 'wolf', spiders: 'spider', reptiles: 'serpent', griffins: 'wing', harpies: 'wing',
  brigands: 'swords', barbarians: 'axe', nomads: 'tent', goblins: 'goblin', lizardfolk: 'serpent', dwarves: 'hammer', hoburgs: 'house',
  empire: 'shield', fae: 'leaf', elementals: 'star', ants: 'ant', dead: 'skull', ghosts: 'ghost', infernals: 'fiend', cultists: 'hood',
  celestials: 'sun', trolls: 'troll', giants: 'club', dragon: 'dragon', pirates: 'anchor', seabeasts: 'fish', deepfolk: 'trident', guardians: 'pillars',
  amazons: 'crescent', outlaws: 'bow', wild_centaurs: 'horse', boar_druids: 'tree', freeholders: 'house', highwaymen: 'dagger', deserters: 'broken',
  penitents: 'hood', horse_clans: 'horse', toll_company: 'coin', hill_clans: 'horned', hill_giants: 'club', ogres: 'club', kobolds: 'goblin',
  fell_hunters: 'spear', fell_clans: 'axe', frost_giants: 'club', bog_folk: 'cauldron', fen_lizards: 'serpent', dune_raiders: 'scimitar',
  caravan_guard: 'tent', scavengers: 'pick', ratfolk: 'rat', wreckers: 'anchor', shore_reavers: 'anchor', fisherfolk: 'fish', burghers: 'tower',
  free_knights: 'helm', hired_company: 'coin', delvers: 'hammer', keepers: 'pillars', fire_cult: 'flame', storm_callers: 'bolt', tide_priests: 'trident',
  cave_dwellers: 'club', barrow_dead: 'skull', grove_wardens: 'tree', altar_cult: 'drop', lair_beasts: 'claws', ruin_dwellers: 'pillars',
};

export const emblemOf = (id) => MARK_OF[id] || 'swords';

const paths = new Map();
/** Draws a mark centred on a point of the map. */
export function drawEmblem(ctx, id, x, y, size, color) {
  const name = emblemOf(id), mark = EMBLEMS[name];
  if (!paths.has(name)) paths.set(name, { fill: new Path2D(mark.fill), line: mark.line && new Path2D(mark.line) });
  const { fill, line } = paths.get(name);
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(size / 24, size / 24);
  ctx.fillStyle = ctx.strokeStyle = color;
  ctx.fill(fill, 'evenodd');
  if (line) {
    ctx.lineWidth = mark.width;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.stroke(line);
  }
  ctx.restore();
}

/** The same mark for the panels, on a disc of the people's colour. */
export function emblemHtml(id, color, size = 22) {
  const { fill, line, width } = EMBLEMS[emblemOf(id)];
  return `<span class="emblem" style="--people:${color};width:${size}px;height:${size}px"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${fill}"/>${
    line ? `<path fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" d="${line}"/>` : ''}</svg></span>`;
}
