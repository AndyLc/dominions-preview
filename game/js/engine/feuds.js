// Wars between independents. Two peoples who live close together and hate each other muster at once,
// hunt each other's bands and try to burn each other out. Whoever is left standing is stronger for it.
//
// Each war is plain data in `state.wilds.feuds`: { id, a, b, names, since, until, told }, where a and b are homes.
import { getIndependent, whoIs } from '../data/independents.js';
import { chebyshev, getHome, isActive, isWater, nearestCapital } from './wildBands.js';
import { bearing, clanMen, livingClan } from './warlords.js';
import { tileSight, UNSEEN } from './vision.js';

const FROM = 3, REACH = 9, LASTS = [8, 11];
const HEARD = 14; // tiles from the capital within which word of a war reaches the player
const PER_REALM = .6, DECLARES = .5;

export const warAt = (state, homeId) => (state.wilds?.feuds || []).find((f) => f.a === homeId || f.b === homeId) || null;
/** The home this one is at war with, or null. */
export const enemyOf = (state, homeId) => { const f = warAt(state, homeId); return f && (f.a === homeId ? f.b : f.a); };

const nameOf = (state, home) => {
  const clan = livingClan(state, home.clan), tile = state.map.provinces[home.id];
  return clan ? clanMen(clan) : tile.people?.name.replace(/^The /, 'the ') || `the ${whoIs(home).noun} of ${home.name}`;
};
const start = (text) => text[0].toUpperCase() + text.slice(1);

function tell(W, text, tileId) {
  const { state } = W;
  W.H.addEvent('conquest', text, { nationId: state.playerNationId, raid: 'feud', ...(tileId != null && tileSight(state, tileId) !== UNSEEN && { provinceId: tileId }) });
}

/** How likely two homes are to go to war: 0 if they would not. */
function quarrel(state, a, b, capitals) {
  const K = getIndependent(a.kind), R = getIndependent(b.kind), { provinces } = state.map;
  if (a.kind === b.kind || (a.clan && a.clan === b.clan) || chebyshev(provinces[a.id], provinces[b.id]) > REACH) return 0;
  const hate = K.foes.includes(R.side) || R.foes.includes(K.side);
  if (!hate && K.mood !== 'hostile' && R.mood !== 'hostile') return 0;
  const lords = [a, b].filter((h) => h.clan).length;
  return (hate ? 2 : 1) * (nearestCapital(provinces[a.id], capitals) <= HEARD ? 3 : 1) * [1, .7, .3][lords];
}

function declare(W, rng) {
  const { state } = W, { provinces } = state.map, { feuds } = state.wilds;
  if (state.turn < FROM || feuds.length >= Math.max(2, Math.round(W.capitals.length * PER_REALM)) || !rng.chance(DECLARES)) return;
  const homes = state.wilds.lairs.filter((l) => isActive(state, l) && !isWater(provinces[l.id]) && l.pop >= .35 && !warAt(state, l.id) &&
    getIndependent(l.kind).mood !== 'wary' && getIndependent(l.kind).side !== 'game' && (l.warred || 0) <= state.turn);
  const pairs = [];
  for (let i = 0; i < homes.length; i++) for (let j = i + 1; j < homes.length; j++) {
    const weight = quarrel(state, homes[i], homes[j], W.capitals);
    if (weight) pairs.push([homes[i], homes[j], weight]);
  }
  if (!pairs.length) return;
  let roll = rng.next() * pairs.reduce((n, [, , w]) => n + w, 0);
  const [a, b] = pairs.find(([, , w]) => (roll -= w) < 0) || pairs.at(-1);
  const seat = provinces[state.nations[state.playerNationId]?.capitalProvinceId], near = seat && Math.min(...[a, b].map((h) => chebyshev(provinces[h.id], seat)));
  const known = [a, b].find((h) => tileSight(state, h.id) !== UNSEEN);
  const feud = { id: `war_${state.turn}_${a.id}`, a: a.id, b: b.id, names: [a, b].map((h) => nameOf(state, h)), since: state.turn, until: state.turn + rng.int(...LASTS), told: Boolean(seat && (known || near <= HEARD)) };
  feuds.push(feud);
  state.wilds.stats.wars = (state.wilds.stats.wars || 0) + 1;
  if (feud.told) tell(W, `${start(feud.names[0])} and ${feud.names[1]} are at war, ${near} tiles to the ${bearing(seat, provinces[(known || a).id])}. Their bands will be hunting each other.`, (known || a).id);
}

/** Who still stands, and what became of the other. Null while the war goes on. */
function outcome(state, feud) {
  const homes = [feud.a, feud.b].map((id) => getHome(state, id)), stands = homes.map((h) => isActive(state, h) && (h.since || 0) <= feud.since);
  if (stands.every(Boolean)) return state.turn >= feud.until ? `${start(feud.names[0])} and ${feud.names[1]} have stopped fighting. Neither could break the other.` : null;
  const lost = stands[0] ? 1 : 0, won = 1 - lost, place = state.map.provinces[lost ? feud.b : feud.a];
  if (!stands[won]) return `${start(feud.names[0])} and ${feud.names[1]} are both gone from their homes. Their war is over.`;
  if (feud.fell !== place.id) return `${start(feud.names[lost])} have lost their home. Their war with ${feud.names[won]} is over.`;
  const home = getHome(state, feud[won ? 'b' : 'a']);
  if (home) home.pop = Math.min(1, home.pop + .25);
  return `${start(feud.names[won])} ${isActive(state, getHome(state, place.id)) ? `have taken ${place.name} from` : `have burned out`} ${feud.names[lost]}. The winners are stronger for it.`;
}

export function wageWars(W, rng) {
  const { state } = W;
  for (const feud of [...state.wilds.feuds]) {
    const text = outcome(state, feud);
    if (!text) continue;
    state.wilds.feuds = state.wilds.feuds.filter((f) => f !== feud);
    for (const id of [feud.a, feud.b]) { const home = getHome(state, id); if (home) home.warred = state.turn + 5; }
    if (feud.told) tell(W, text, feud.fell ?? feud.a);
  }
  declare(W, rng);
  for (const { a, b } of state.wilds.feuds) for (const id of [a, b]) {
    const home = getHome(state, id);
    home.next = Math.min(home.next, state.turn);
  }
  for (const band of state.warbands) {
    const foe = enemyOf(state, band.lairId);
    if (foe == null) delete band.war;
    else if (band.war !== foe && !band.lord) Object.assign(band, { war: foe, raids: Math.max(band.raids, 2) });
  }
}

/** The war this home is in, as far as the player has heard of it. */
export function warFacts(state, homeId) {
  const f = warAt(state, homeId);
  if (!f?.told) return null;
  const i = f.a === homeId ? 1 : 0;
  return { foe: f.names[i], foeId: i ? f.b : f.a, turns: Math.max(1, f.until - state.turn) };
}
