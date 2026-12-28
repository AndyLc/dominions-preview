// Warlords: named enemies with a hold, a banner and men of their own. Every realm has one close by,
// and a few worse things sit further out. Beat the lord himself and his following breaks up.
import { SeededRNG } from '../rng.js';
import { getUnitDef } from '../data/units.js';
import { getIndependent, homelands, whoIs } from '../data/independents.js';
import { PEOPLES } from '../data/peoples.js';
import { pickTreasure } from '../data/treasures.js';
import { capitalTiles, chebyshev, guardsPower, isActive, isWater } from './wildBands.js';
import { isShe, nameFor } from './offers.js';

const NEAR = [6, 10], HOLD_POWER = 560, SPECIALS = 3, SWORN_REACH = 3;
const PRIZE_POWER = 520;
const RIDES_FROM = 7, RIDE_GAP = 9;

// Who troubles each realm: [kind, people]. The first that suits the ground nearby is used.
const RIVALS = {
  valen: [['brigands', 'deserters'], ['brigands', 'highwaymen']], shroud: [['goblins', 'ratfolk'], ['trolls']],
  moloch: [['barbarians', 'ogres'], ['brigands', 'highwaymen']], thorn: [['brigands', 'outlaws'], ['cultists']],
  solis: [['nomads', 'dune_raiders'], ['brigands', 'dune_raiders']], khaz: [['goblins', 'kobolds'], ['giants', 'ogres']],
  abyss: [['pirates', 'shore_reavers'], ['pirates', 'wreckers']], nifl: [['barbarians', 'fell_clans'], ['giants']],
  khem: [['brigands', 'dune_raiders'], ['nomads', 'horse_clans']], krag: [['nomads', 'horse_clans'], ['barbarians', 'hill_clans']],
  vael: [['barbarians', 'hill_clans'], ['giants', 'hill_giants']], blight: [['trolls'], ['goblins', 'ratfolk']],
  aethel: [['pirates', 'wreckers'], ['barbarians', 'hill_clans']], brass: [['giants', 'hill_giants'], ['goblins', 'kobolds']],
  chalice: [['brigands', 'amazons'], ['cultists']], xibalba: [['goblins', 'kobolds'], ['trolls']],
};
const ANYONE = [['brigands', 'highwaymen'], ['barbarians', 'fell_clans'], ['goblins', 'kobolds'], ['brigands', 'outlaws'], ['nomads', 'horse_clans'],
  ['barbarians', 'ogres'], ['goblins', 'ratfolk'], ['trolls'], ['giants', 'hill_giants'], ['cultists'], ['brigands', 'dune_raiders'], ['barbarians', 'hill_clans']];
// Kinds fit to be one of the great threats far from any capital, worst first.
const GREAT = ['dragon', 'infernals', 'dead', 'giants', 'trolls', 'cultists', 'barbarians', 'pirates', 'goblins', 'brigands'];

const LORDS = { trolls: 'krag_troll_chief', giants: 'nifl_jarl', dragon: 'pretender_wyrm', infernals: 'moloch_pit_lord', dead: 'ind_gravecaller',
  goblins: 'krag_goblin_shaman', cultists: 'moloch_blood_priest', barbarians: 'ind_clan_chief', brigands: 'ind_outlaw_chief', nomads: 'ind_captain', pirates: 'ind_captain' };
const ROUGH = {
  given: ['Hroth', 'Gorrun', 'Skarn', 'Urzok', 'Brakka', 'Thuld', 'Vorg', 'Dragga', 'Murk', 'Gnash', 'Ulfar', 'Roska'],
  by: ['Bonesplitter', 'the Flayer', 'Nine-Toes', 'Red-Hand', 'Skull-Taker', 'the Hungry', 'Black-Tooth', 'One-Eye', 'Man-Eater', 'Door-Kicker', 'the Fat', 'Kin-Killer'],
};
const STYLES = {
  dragon: { given: ['Vhaurok', 'Sythrax', 'Ormagar', 'Ashmaw'], by: ['the Burning Hill', 'Eater of Kings', 'the Long Hunger', 'who Sleeps on Gold'] },
  infernals: { given: ['Azgareth', 'Belzhur', 'Maltheris', 'Ozruth'], by: ['of the Red Door', 'the Unpaid', 'of the Ninth Pit', 'Oathcollector'] },
  dead: { given: ['King Aldric', 'Queen Ysmere', 'Lord Oswin', 'Dame Hester'], by: ['Under-Barrow', 'the Unburied', 'the Cold', 'of the Long Night'] },
  trolls: ROUGH, giants: ROUGH, goblins: ROUGH, barbarians: ROUGH,
};
// Told apart at a glance on the map, and none of them a realm's colour.
const BANNERS = ['#a33b2a', '#c98a2b', '#6d8f3a', '#8a4f9e', '#3f8f8a', '#b85c84', '#5a78b8', '#9c6b3c', '#d0b13e', '#7a3f3f', '#55915f', '#8d7bc4',
  '#c46a3a', '#4e7f95', '#a08f5a', '#b04f5f', '#6a6fae', '#7f9c52', '#a5607a', '#c7a06a'];

export const getClan = (state, id) => (id && state.wilds?.clans?.find((c) => c.id === id)) || null;
export const livingClan = (state, id) => { const c = getClan(state, id); return c?.alive ? c : null; };
export const nearClan = (state, nationId) => state.wilds?.clans?.find((c) => c.alive && c.near === nationId) || null;
export const shortName = (clan) => (/^(King|Queen|Lord|Dame) /.test(clan.lord) ? clan.lord.split(' ').slice(0, 2) : clan.lord.split(' ').slice(0, 1)).join(' ');
const possessive = (name) => `${name}’${name.endsWith('s') ? '' : 's'}`;
/** "Hroth's clansmen" */
export const clanMen = (clan) => `${possessive(shortName(clan))} ${clan.noun}`;

export const isLady = (lord) => /^(Queen|Dame|Roska) /.test(lord) || isShe(lord);

/** "Hroth Nine-Toes and his clansmen" */
const withMen = (clan) => clan.kind === 'dragon' ? clan.lord : `${clan.lord} and ${isLady(clan.lord) ? 'her' : 'his'} ${clan.noun}`;

/** Whether the lord has sworn to leave this realm alone for now. */
export const hasTruce = (state, clanId, nationId) => (livingClan(state, clanId)?.truce?.[nationId] || 0) > state.turn;

export function breakTruce(state, clanId, nationId) {
  const clan = livingClan(state, clanId);
  if (!clan || !hasTruce(state, clanId, nationId)) return null;
  delete clan.truce[nationId];
  return clan;
}

function nameLord(rng, kind, unitId, used) {
  for (let i = 0; ; i++) {
    const style = STYLES[kind];
    const name = style ? `${rng.pick(style.given)} ${rng.pick(style.by)}` : nameFor(rng, unitId);
    const first = name.split(' ').slice(0, 2).join(' ');
    if (i > 30 || ![...used].some((n) => n.startsWith(first) || n === name || (style && n.split(' ').slice(1).join(' ') === name.split(' ').slice(1).join(' ')))) {
      used.add(name);
      return name;
    }
  }
}

/** Puts a lord over a home that is already manned. `tools` come from wilds.js. */
function crown(state, home, rng, ctx, { near = null, special = false } = {}) {
  const tile = state.map.provinces[home.id], K = whoIs(home), kind = home.kind;
  const lead = PEOPLES[home.people]?.lead;
  const unitId = getUnitDef(lead)?.isCommander ? lead : LORDS[kind] || K.leader?.[0] || 'ind_captain';
  const clan = {
    id: `clan_${state.wilds.clans.length + 1}`, lord: nameLord(rng, kind, unitId, ctx.names), noun: K.noun, color: BANNERS[state.wilds.clans.length % BANNERS.length],
    kind, ...(home.people && { people: home.people }), unitId, homeId: home.id, near, special, alive: true, truce: {},
    item: pickTreasure(rng, ctx.items, special ? 3 : 2, special ? null : K.side) || pickTreasure(rng, ctx.items, special ? 2 : 1, K.side), xp: special ? 200 : 100,
    nextRide: state.turn + (special ? 14 : RIDES_FROM) + rng.int(0, 4),
  };
  state.wilds.clans.push(clan);
  home.clan = tile.clan = clan.id;
  tile.garrison = [{ unitId, count: 1 }, ...tile.garrison.filter((g) => g.unitId !== K.leader?.[0] && g.unitId !== unitId)];
  tile.people = { id: home.people || kind, name: withMen(clan) };
  if (!tile.poi) home.name = `${possessive(shortName(clan))} hold`;
  home.base = guardsPower(tile);
  swear(state, clan, tile, ctx);
  return clan;
}

/** Guarded ground beside the hold answers to the lord too. */
function swear(state, clan, hold, ctx) {
  for (const tile of state.map.provinces) {
    if (tile.ownerId || tile.poi || tile.spire || tile.clan || !tile.garrison?.length || chebyshev(tile, hold) > SWORN_REACH) continue;
    if (ctx.homes.has(tile.id)) continue;
    tile.garrison = ctx.lineUp(whoIs(clan), state.turn, guardsPower(tile), null, tile.id);
    tile.people = { id: clan.people || clan.kind, name: clanMen(clan) };
    tile.clan = clan.id;
  }
}

/** Every realm gets a warlord within a few turns' march, and the worst homes far out get a master. */
export function raiseWarlords(state, tools) {
  const { makeHome, guardHome, lineUp } = tools, { provinces } = state.map, W = state.wilds;
  W.clans = [];
  const rng = new SeededRNG((state.seed ^ 0x2C1B3C6D) >>> 0), capitals = capitalTiles(state);
  const ctx = { names: new Set(), items: new Set(), homes: new Set(W.lairs.map((l) => l.id)), lineUp };
  const distances = (tile) => capitals.map((c) => chebyshev(tile, c));
  const seats = Object.values(state.nations).filter((n) => n.alive !== false).map((n) => ({ nation: n, at: provinces[n.capitalProvinceId] })).filter((s) => s.at);

  for (const { nation, at } of seats) {
    const spots = provinces.filter((p) => {
      const d = chebyshev(p, at);
      return d >= NEAR[0] && d <= NEAR[1] && !p.ownerId && !p.poi && !p.spire && p.passable && !isWater(p) && Math.min(...distances(p)) === d &&
        W.lairs.every((l) => chebyshev(provinces[l.id], p) >= 3) && !p.neighbors.some((id) => provinces[id].ownerId || provinces[id].poi);
    });
    if (!spots.length) continue;
    const taken = new Set(W.clans.map((c) => c.people || c.kind));
    const fits = (kind, people) => {
      const lands = homelands({ kind, people });
      const own = spots.filter((p) => lands.includes(p.terrain));
      return own.length ? own : spots.filter((p) => getIndependent(kind).terrain.includes(p.terrain));
    };
    const wishes = [...(RIVALS[nation.factionId] || []), ...rng.shuffle([...ANYONE])];
    const fresh = wishes.filter(([kind, people]) => !taken.has(people || kind));
    const [kind, people] = fresh.find(([k, p]) => fits(k, p).length) || wishes.find(([k, p]) => fits(k, p).length) || ANYONE[0];
    const ground = fits(kind, people);
    // As close as the range allows, so his smoke is in sight from the start.
    const best = (ground.length ? ground : spots).map((p) => [Math.abs(chebyshev(p, at) - 7) + rng.next() * 1.5, p]).sort((a, b) => a[0] - b[0])[0][1];
    const home = makeHome(state, best, kind, { people, pop: .8 });
    if (!people) delete home.people;
    Object.assign(home, { name: whoIs(home).home, look: whoIs(home).look });
    ctx.homes.add(home.id);
    guardHome(state, home, HOLD_POWER);
    home.next = state.turn + rng.int(3, 5);
    crown(state, home, rng, ctx, { near: nation.id });
  }

  // The great threats: the nastiest homes that are furthest from everyone.
  const count = Math.min(SPECIALS, Math.max(1, Math.round(capitals.length / 2)));
  const chosen = new Set();
  const far = (home) => Math.min(...distances(provinces[home.id]));
  while (chosen.size < count) {
    const open = W.lairs.filter((l) => !l.clan && GREAT.includes(l.kind) && isActive(state, l) && far(l) >= 9 && ![...chosen].some((c) => c.kind === l.kind));
    if (!open.length) break;
    const home = open.sort((a, b) => GREAT.indexOf(a.kind) - GREAT.indexOf(b.kind) || far(b) - far(a) || a.id - b.id)[0], tile = provinces[home.id];
    chosen.add(home);
    if (home.kind !== 'dragon') for (const g of tile.garrison) g.count = Math.ceil(g.count * 1.4);
    crown(state, home, rng, ctx, { special: true });
  }
  return ctx;
}

const lordAt = (tile, clan) => tile.garrison?.findIndex((g) => g.unitId === clan.unitId) ?? -1;
/** Whether the lord himself is on this tile, among its guards. */
export const lordHome = (state, clan) => clan.homeId != null && lordAt(state.map.provinces[clan.homeId], clan) >= 0;

/** The band the lord is leading, if he is out. */
export const lordBand = (state, clan) => state.warbands.find((b) => b.lord && b.clan === clan.id && !b.gone) || null;

/** The lord comes back from a ride. With no hold left to go to he is finished, and his clan is returned. */
export function returnLord(state, band) {
  const clan = livingClan(state, band.clan);
  band.lord = false;
  if (!clan || !band.commanderUnitId) return null;
  const hold = clan.homeId != null && state.map.provinces[clan.homeId];
  if (!hold || hold.ownerId) return clan;
  if (lordAt(hold, clan) < 0) (hold.garrison ??= []).unshift({ unitId: clan.unitId, count: 1 });
  hold.people = { id: clan.people || clan.kind, name: withMen(clan) };
  return null;
}

/** A band of his has settled somewhere. If he has lost his hold, this is the new one. */
export function settleClan(state, band, home, tile) {
  const clan = livingClan(state, band.clan);
  if (!clan) return;
  home.clan = tile.clan = clan.id;
  const hold = clan.homeId != null && state.map.provinces[clan.homeId];
  if (hold && !hold.ownerId) return;
  if (!band.lord) return;
  clan.homeId = tile.id;
  band.lord = false;
  if (!tile.poi) home.name = `${possessive(shortName(clan))} hold`;
}

/** Strong places have more than gold in them. Each realm has one such place in reach, and the rest are where nobody dares to go. */
export function hideTreasures(state, used) {
  const { provinces } = state.map, rng = new SeededRNG((state.seed ^ 0x7E57A11) >>> 0), capitals = capitalTiles(state);
  const seats = capitals.map((c) => c), homes = new Map(state.wilds.lairs.map((l) => [l.id, l]));
  const strong = provinces.filter((p) => !p.ownerId && !p.treasure && !p.clan && p.garrison?.length && (p.poi || homes.has(p.id)) && isAnchor(p))
    .map((p) => ({ tile: p, power: guardsPower(p), reach: Math.min(...capitals.map((c) => chebyshev(p, c))) }));
  const hide = (spot, worth) => {
    const item = pickTreasure(rng, used, worth, whoIs(homes.get(spot.tile.id) || { kind: spot.tile.people?.id })?.side);
    if (item) spot.tile.treasure = item;
  };
  // One prize close to each capital that a first army can win, though not without losses.
  const wild = provinces.filter((p) => !p.ownerId && !p.treasure && !p.clan && !p.spire && !p.poi && p.garrison?.length && !homes.has(p.id) && isAnchor(p))
    .map((p) => ({ tile: p, power: guardsPower(p) }));
  for (const seat of seats) {
    const within = (list, from, to, low, high) => list.map((s) => ({ ...s, d: chebyshev(s.tile, seat) }))
      .filter((s) => !s.tile.treasure && s.d >= from && s.d <= to && s.power >= low && s.power <= high)
      .sort((a, b) => Math.abs(a.power - PRIZE_POWER) + a.d * 15 - Math.abs(b.power - PRIZE_POWER) - b.d * 15 || a.tile.id - b.tile.id)[0];
    const spot = within(strong, 3, 8, 330, 800) || within(wild, 3, 8, 330, 800) || within([...strong, ...wild], 3, 11, 200, 1300);
    if (spot) hide(spot, 1);
  }
  const open = strong.filter((s) => !s.tile.treasure && s.reach >= 8).sort((a, b) => b.power - a.power || a.tile.id - b.tile.id);
  for (const spot of open.slice(0, 5)) hide(spot, 3);
  for (const spot of open.slice(5, 9)) hide(spot, 2);
}
const isAnchor = (p) => p.structureAnchorId == null || p.structureAnchorId === p.id;

/** Called as a clan's home sends a band out. When it is time, the lord leaves the hold and leads it. */
export function rideOut(state, home) {
  const clan = livingClan(state, home.clan);
  if (!clan || clan.homeId !== home.id || state.turn < clan.nextRide) return null;
  const { garrison } = state.map.provinces[home.id], i = lordAt(state.map.provinces[home.id], clan);
  if (i < 0) return null;
  garrison.splice(i, 1);
  clan.nextRide = state.turn + RIDE_GAP;
  return clan;
}

/** A band of a warlord's flies his banner. */
export function enlist(state, band, clan, led) {
  band.clan = clan.id;
  band.name = led ? withMen(clan) : clanMen(clan);
  if (led) band.lord = true;
}

/** How a lord goes into battle: with his own arms and years behind him. */
export function lordKit(state, clanId, unitId) {
  const clan = livingClan(state, clanId);
  return clan && clan.unitId === unitId ? { name: clan.lord, item: clan.item, xp: clan.xp } : null;
}

/** The lord is dead. His ground goes its own way, and what he carried goes to whoever killed him. */
export function breakClan(state, clan, nationId = null) {
  Object.assign(clan, { alive: false, fell: state.turn, slayer: nationId, homeId: null });
  for (const home of state.wilds.lairs) if (home.clan === clan.id) {
    delete home.clan;
    home.pop = Math.max(.1, home.pop * .5);
    if (!state.map.provinces[home.id].poi) home.name = whoIs(home).home;
  }
  for (const tile of state.map.provinces) if (tile.clan === clan.id) {
    delete tile.clan;
    if (tile.ownerId || !tile.garrison?.length) continue;
    for (const g of tile.garrison) if (!getUnitDef(g.unitId)?.isCommander) g.count = Math.max(1, Math.round(g.count * .55));
    tile.people = { id: tile.people?.id || clan.people || clan.kind, name: `Leaderless ${clan.noun}` };
  }
  for (const band of state.warbands) if (band.clan === clan.id) {
    delete band.clan;
    delete band.lord;
    band.name = `Leaderless ${clan.noun}`;
    band.raids = 0;
  }
  const item = clan.item;
  clan.item = null;
  return item;
}

/** Where he is from the capital, in words. */
export function bearing(from, to) {
  const dx = to.col - from.col, dy = to.row - from.row;
  const ns = Math.abs(dy) * 2.2 > Math.abs(dx) ? (dy < 0 ? 'north' : 'south') : '', ew = Math.abs(dx) * 2.2 > Math.abs(dy) ? (dx < 0 ? 'west' : 'east') : '';
  return ns && ew ? `${ns}-${ew}` : ns || ew;
}
