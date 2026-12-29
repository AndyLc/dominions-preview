// The independents: where they live, how their numbers rise and fall, and what the
// player may know of them. How a band thinks is in wildBands.js; who they are is in
// data/independents.js.
//
// Homes live in `state.wilds.lairs`, bands in `state.warbands`, apart from the armies
// of nations. gameState.js resolves battles through the usual battle path and hands in
// the few helpers (`H`) that touch nations.
import { SeededRNG } from '../rng.js';
import { getUnitDef } from '../data/units.js';
import { COMMON_KINDS, ELEMENT_GEM, getIndependent, INDEPENDENTS, RIFT_ELEMENTS, whoIs } from '../data/independents.js';
import { nameGroup } from '../data/peoples.js';
import { getPassableNeighbors } from './grid.js';
import { getUnitPower } from './gameState.js';
import { countLabel, hearOf, knownState, inSight, tileSight, holdVision, UNSEEN, VISIBLE } from './vision.js';
import {
  BAND_COST, canRest, capitalTiles, chebyshev, DEFAULT_WILDS, fallBack, fightHosts, findHomeGround, getBandPower,
  guardsPower, heads, isActive, isHabitat, isThreat, isWater, levelOf, marchBand, mingle, nearestCapital, offend, cull, retire,
  ruinHome, shoreDistances, survey, WILDS_LEVELS,
} from './wildBands.js';
import { clanMen, enlist, livingClan, lordBand, lordHome, nearClan, bearing, hideTreasures, isLady, raiseWarlords, RIDE_GAP, rideOut, shortName } from './warlords.js';
import { blightLord, deedNote, greatDeeds } from './greatDeeds.js';
import { greatPower } from '../data/greatPowers.js';
import { enemyOf, wageWars, warFacts } from './feuds.js';

export { bandsOn, DEFAULT_WILDS, getBandPower, isThreat, offend, WILDS_LEVELS } from './wildBands.js';

const MAX_BANDS = 36, MAX_HOMES = 42, CLAN_SPARE = 10; // room kept for warlords once the map is full
const HOSTILE = Object.values(INDEPENDENTS).filter(K => K.mood === 'hostile' && !K.dragon).map(K => K.id);
const LOCAL = Object.values(INDEPENDENTS).filter(K => K.mood !== 'hostile').map(K => K.id);

// ---------------------------------------------------------------------------
// Homes
// ---------------------------------------------------------------------------

/** Troops of one people worth about `power`. */
export function lineUp(K, turn, power, element = null, cut = 0) {
  const mix = element ? [[element, 1]] : (K.mixes ? K.mixes[cut % K.mixes.length] : K.mix).filter(([, , from]) => (from || 0) <= turn);
  const whole = mix.reduce((n, [, share]) => n + share, 0);
  const line = mix.map(([unitId, share]) => ({ unitId, count: Math.round(power * share / whole / getUnitPower(unitId)) })).filter(s => s.count > 0);
  return line.length ? line : [{ unitId: mix[0][0], count: 1 }];
}

/** Which of a kind's peoples settles here: the one with fewest homes so far. */
function localPeople(state, kind, tile) {
  const peoples = getIndependent(kind).local?.[tile.terrain];
  if (!peoples) return null;
  const homes = people => state.wilds.lairs.filter(l => l.kind === kind && (l.people || null) === people).length;
  return [...peoples].sort((a, b) => homes(a) - homes(b))[0];
}

/** A name no other band or garrison goes by. */
function freshName(state, K, rng, tile) {
  const used = new Set(state.warbands.map(b => b.name));
  for (const p of state.map.provinces) if (p.people && !p.ownerId) used.add(p.people.name);
  if (K.people) return nameGroup(K.people, rng, used, tile.poi ? tile.name : (tile.zoneName || '').split(' ')[0]);
  const free = K.names.filter(n => !used.has(n));
  if (free.length) return rng.pick(free);
  // Every name is taken, so this lot is known by where it comes from.
  const from = tile.zoneName || tile.name, first = rng.int(0, K.names.length - 1);
  for (let i = 0; ; i++) {
    const name = `${K.names[(first + i) % K.names.length]} of ${from}${i < K.names.length ? '' : ` (${Math.floor(i / K.names.length) + 1})`}`;
    if (!used.has(name)) return name;
  }
}

const namePlace = (state, home, tile) => {
  const rng = new SeededRNG((state.seed ^ Math.imul(tile.id + 1, 7919) ^ state.turn) >>> 0);
  tile.people = { id: home.people || home.kind, name: freshName(state, whoIs(home), rng, tile) };
};

function makeHome(state, tile, kind, extra = {}) {
  const people = localPeople(state, kind, tile), K = whoIs({ kind, people });
  const home = { id: tile.id, kind, ...(people && { people }), name: tile.poi ? tile.name : K.home, look: K.look, pop: .6, next: 0, since: state.turn, base: 0, cleared: false, ...extra };
  if (kind === 'elementals') home.element = RIFT_ELEMENTS[tile.poi] || RIFT_ELEMENTS[tile.terrain] || 'summon_earth_elem';
  state.wilds.lairs = state.wilds.lairs.filter(l => l.id !== tile.id);
  state.wilds.lairs.push(home);
  return home;
}

/** Those who stay behind to hold the place. Nothing garrisons open water. */
function guardHome(state, home, power) {
  const tile = state.map.provinces[home.id], K = whoIs(home);
  if (isWater(tile)) { tile.garrison = []; return; }
  tile.garrison = lineUp(K, state.turn, power, home.element, home.id);
  namePlace(state, home, tile);
  if (K.leader && (K.solitary || (K.leader[1] <= state.turn && power >= 420))) tile.garrison.unshift({ unitId: K.leader[0], count: 1 });
  home.base = guardsPower(tile);
}

function denPower(state, K, tile, capitals = capitalTiles(state)) {
  const far = Math.min(18, nearestCapital(tile, capitals));
  return (K.mood === 'wary' ? 120 + 15 * far : 220 + 50 * far) * K.guard * levelOf(state).dens;
}

function pickHomes(state, rng) {
  const L = levelOf(state), { provinces } = state.map, capitals = capitalTiles(state), { land } = shoreDistances(state.map);
  const { width, height } = state.map, free = provinces.filter(p => !p.ownerId && (!p.spire || getIndependent('empire').sites.includes(p.poi)));
  const distance = new Map(free.map(p => [p.id, nearestCapital(p, capitals)]));
  const acres = provinces.filter(p => p.passable).length, room = Math.max(1, acres / 1200);
  const taken = [], counts = {};
  const spaced = (p, gap) => taken.every(t => chebyshev(t, p) >= gap);

  const place = (kind, deep = getIndependent(kind).deep) => {
    const K = getIndependent(kind);
    const sites = free.filter(p => p.poi && K.sites.includes(p.poi) && p.passable && distance.get(p.id) >= deep && spaced(p, 3));
    let open = free.filter(p => !p.poi && isHabitat(K, p) && distance.get(p.id) >= deep && spaced(p, 4) &&
      (K.sea ? land[p.id] >= 2 && land[p.id] <= 4 : p.passable));
    if (K.edge) {
      const rim = open.filter(p => Math.min(p.col, p.row, width - 1 - p.col, height - 1 - p.row) <= 5);
      if (rim.length) open = rim;
    }
    if (!sites.length && !open.length) return false;
    const tile = rng.pick(sites.length && (!open.length || rng.chance(.6)) ? sites : open);
    const home = makeHome(state, tile, kind, { pop: .5 + rng.next() * .35 });
    guardHome(state, home, tile.poi ? guardsPower(tile) * 1.15 : denPower(state, K, tile, capitals));
    home.next = state.turn - 1 + (K.mood === 'hostile' ? L.first + rng.int(0, L.gap[1]) + (K.tempo ? 5 : 0) : rng.int(2, 7));
    taken.push(tile);
    counts[kind] = (counts[kind] || 0) + 1;
    return true;
  };

  const budget = { hostile: Math.round(capitals.length * L.lairs), local: Math.round(acres / 90) };
  const spend = kind => { budget[getIndependent(kind).mood === 'hostile' ? 'hostile' : 'local']--; };

  // The deepest monster lair belongs to something far worse than wolves.
  const deepest = free.filter(p => p.poi === 'monster_lair' && distance.get(p.id) >= 8)
    .sort((a, b) => distance.get(b.id) - distance.get(a.id) || a.id - b.id)[0];
  if (deepest) {
    const kind = rng.chance(.5) ? 'dragon' : 'giants';
    const home = makeHome(state, deepest, kind, { pop: .7, next: state.turn + 4 + L.first + rng.int(0, L.gap[1]) });
    guardHome(state, home, guardsPower(deepest) * 1.15);
    taken.push(deepest);
    counts[kind] = 1;
    spend(kind);
  }
  for (const kind of COMMON_KINDS) if (place(kind) || place(kind, getIndependent(kind).deep - 2)) spend(kind);
  for (const [pool, side] of [[HOSTILE, 'hostile'], [LOCAL, 'local']]) {
    const open = new Set(pool);
    while (budget[side] > 0 && open.size) {
      // New faces first; a second den of the same people is worth less.
      const choices = [...open].map(kind => [kind, 1 / (1 + (counts[kind] || 0) * 3)]);
      let roll = rng.next() * choices.reduce((n, [, w]) => n + w, 0);
      const kind = (choices.find(([, w]) => (roll -= w) < 0) || choices.at(-1))[0];
      if ((counts[kind] || 0) < Math.ceil(getIndependent(kind).per * room) && place(kind)) budget[side]--;
      else open.delete(kind);
    }
  }
  // Every kingdom hears early from the thieves living closest to it.
  const raiders = state.wilds.lairs.filter(home => getIndependent(home.kind).mood === 'hostile' && getIndependent(home.kind).tempo === undefined && home.id !== deepest?.id);
  for (const c of capitals) {
    const near = raiders.reduce((best, home) => !best || chebyshev(provinces[home.id], c) < chebyshev(provinces[best.id], c) ? home : best, null);
    if (near) near.next = Math.min(near.next, L.first);
  }
}

function strengthenGuards(state) {
  const L = levelOf(state);
  if (!L.guards) return;
  const capitals = capitalTiles(state);
  for (const p of state.map.provinces) {
    if (p.ownerId || !p.garrison?.length) continue;
    const far = Math.min(1, Math.max(0, nearestCapital(p, capitals) - 4) / 9);
    const more = 1 + L.guards * far * (p.spire ? .5 : p.poi ? 1 : .7);
    if (far) for (const g of p.garrison) if (!getUnitDef(g.unitId)?.isCommander) g.count = Math.round(g.count * more);
  }
}

export function initWilds(state, level = DEFAULT_WILDS) {
  state.wilds = {
    level: WILDS_LEVELS[level] ? level : DEFAULT_WILDS, lairs: [], feuds: [], prizes: [], nextBandSeq: 1, grudges: {}, nextEvent: 0,
    stats: { spawned: 0, destroyed: 0, wasted: 0, sitesTaken: 0, fortsTaken: 0, capitalsTaken: 0, lairsCleared: 0, feuds: 0, battles: 0,
      storms: 0, extinct: 0, founded: 0, merged: 0, events: 0 },
  };
  state.warbands = [];
  const rng = new SeededRNG((state.seed ^ 0x51AB1E5) >>> 0);
  state.wilds.nextEvent = state.turn + rng.int(6, 9);
  pickHomes(state, rng);
  hideTreasures(state, raiseWarlords(state, { makeHome, guardHome, lineUp }).items);
  return state.wilds;
}

export function setupWilds(state, level) {
  state.wilds = { level };
  strengthenGuards(state);
  initWilds(state, level);
}

// Saves from before the independents had homes and populations of their own.
const OLD_KINDS = { beasts: 'wolves' };

function modernise(state, home) {
  const fresh = home.pop === undefined, tile = state.map.provinces[home.id];
  home.kind = home.dragon ? 'dragon' : OLD_KINDS[home.kind] || home.kind;
  delete home.dragon;
  const K = getIndependent(home.kind);
  if (fresh && home.cleared && !tile.ownerId) Object.assign(home, { cleared: false, taken: true });
  home.pop ??= home.cleared ? 0 : .6;
  home.look ??= K.look;
  home.name ??= tile.poi ? tile.name : K.home;
  home.since ??= 0;
  home.base ??= guardsPower(tile);
  home.next ??= state.turn + 2;
  if (fresh && K.solitary && !home.cleared && !state.warbands.some(b => b.lairId === home.id && b.commanderUnitId)) {
    (tile.garrison ??= []).unshift({ unitId: K.leader[0], count: 1 });
  }
}

export function restoreWilds(state) {
  if (!Array.isArray(state.warbands)) state.warbands = [];
  if (!state.wilds?.lairs) {
    initWilds(state);
    return;
  }
  state.wilds.stats ??= {};
  for (const key of ['spawned', 'destroyed', 'wasted', 'sitesTaken', 'fortsTaken', 'capitalsTaken', 'lairsCleared', 'feuds', 'battles']) state.wilds.stats[key] ??= 0;
  state.wilds.nextBandSeq ??= 1;
  state.wilds.grudges ??= {};
  state.wilds.feuds ??= [];
  state.wilds.prizes ??= [];
  state.wilds.nextEvent ??= state.turn + 4;
  for (const b of state.warbands) {
    b.kind = b.dragon ? 'dragon' : OLD_KINDS[b.kind] || b.kind;
    b.startPower ??= getBandPower(b);
    b.order ??= { type: 'roam', targetId: null };
    b.raids ??= getIndependent(b.kind).raids;
  }
  for (const home of state.wilds.lairs) modernise(state, home);
}

// ---------------------------------------------------------------------------
// Bands
// ---------------------------------------------------------------------------

function raiseBand(state, home, rng, tileId, { size = 1, name = null, lord = null } = {}) {
  const L = levelOf(state), K = whoIs(home), { turn } = state, seq = state.wilds.nextBandSeq++;
  const near = Math.min(1, .7 + nearestCapital(state.map.provinces[home.id], capitalTiles(state)) / 40);
  const seasoned = 1 + L.growth * turn * (K.mood === 'hostile' ? 1 : .5);
  let power = 620 * seasoned * L.size * K.size * near * (.85 + rng.next() * .3) * (.7 + .6 * (home.pop ?? .6)) * size *
    Math.min(1, .3 + .06 * turn); // early raids are a handful of thieves
  const commanderUnitId = lord?.unitId || (K.leader && turn >= K.leader[1] ? K.leader[0] : null);
  if (commanderUnitId) power = Math.max(power * .25, power - getUnitPower(commanderUnitId));
  power = Math.max(power, 40);
  const band = {
    id: `band_${seq}`, kind: K.id, ...(home.people && { people: home.people }), name: name || freshName(state, K, rng, state.map.provinces[home.id]), provinceId: tileId, lairId: home.id,
    commanderUnitId, commanderHp: commanderUnitId ? getUnitDef(commanderUnitId)?.hp || 25 : 0, squads: lineUp(K, turn, power, home.element, seq),
    alive: true, born: turn, raids: K.raids, order: { type: 'muster', targetId: null }, sighted: false,
  };
  if (K.dragon) band.dragon = true;
  if (home.element) band.element = home.element;
  band.startPower = getBandPower(band);
  state.warbands.push(band);
  state.wilds.stats.spawned++;
  return band;
}

/** Bands gather beside the home, so its guards and its raiders are fought one at a time. */
function musterSpot(W, home) {
  const { state } = W, K = getIndependent(home.kind), { provinces } = state.map;
  return [...getPassableNeighbors(state.map, home.id, K.caps), home.id].find(id => canRest(W, id, K) && !provinces[id].ownerId);
}

/** Part of a people packs up and goes to look for another place to live. */
function sendSettlers(W, home, rng, carry, ground) {
  const { state } = W, spot = musterSpot(W, home);
  if (spot === undefined) return null;
  const band = raiseBand(state, home, rng, spot, { size: .7 });
  band.carry = carry;
  band.order = { type: 'settle', targetId: ground.id };
  W.bandAt.set(spot, band);
  return band;
}

function spawnBands(W, rng) {
  const { state } = W, L = levelOf(state);
  const nations = Object.values(state.nations).filter(n => n.alive !== false).length;
  const cap = Math.round(nations * L.bands) + L.spare;
  const alive = state.warbands.filter(b => b.alive);
  let hostile = alive.filter(b => getIndependent(b.kind).mood === 'hostile' && !b.clan).length, all = alive.length;
  const homes = state.wilds.lairs.filter(l => !l.cleared);
  for (const home of rng.shuffle([...homes])) {
    const K = getIndependent(home.kind), tile = state.map.provinces[home.id];
    const clan = livingClan(state, home.clan), cost = clan ? .2 : BAND_COST;
    const gap = () => clan ? rng.int(3, 5) : Math.round((K.mood === 'hostile' ? rng.int(...L.gap) : rng.int(5, 8)) * (K.tempo || 1));
    if (tile.ownerId) {
      home.next = Math.max(home.next, state.turn + L.gap[0]);
      continue;
    }
    if (state.turn < home.next) continue;
    // A warlord always finds men, whatever else is abroad, and in time keeps two bands out at once.
    const war = enemyOf(state, home.id);
    const full = K.mood === 'hostile' && !clan && war == null ? hostile >= cap : all >= MAX_BANDS + (clan || war != null ? CLAN_SPARE : 0), out = alive.filter(b => b.lairId === home.id).length;
    if (full || home.pop < cost || (K.winter === 0 && W.winter) || out > (war != null || (clan && (state.turn >= 14 || state.turn >= clan.nextRide)) ? 1 : 0)) {
      home.next = state.turn + 1;
      continue;
    }
    if (K.spreads && !clan && war == null && home.pop >= .9 && state.turn >= 6 && homes.length < MAX_HOMES && rng.chance(.35)) {
      const ground = findHomeGround(state, K, tile, 10, rng, { of: home });
      if (ground && sendSettlers(W, home, rng, .4, ground)) {
        home.pop -= .4;
        home.next = state.turn + gap();
        all++;
        continue;
      }
    }
    // A lone lord of the hills is either at home or abroad.
    const lord = K.solitary ? tile.garrison.findIndex(g => g.unitId === K.leader[0]) : -1;
    const spot = musterSpot(W, home);
    if (spot === undefined || (K.solitary && lord < 0) || (K.solitary && clan?.special && state.turn < clan.nextRide)) continue;
    if (lord >= 0) tile.garrison.splice(lord, 1);
    const rider = clan && !K.solitary ? rideOut(state, home) : null;
    const led = Boolean(rider) || lord >= 0;
    if (lord >= 0 && clan) clan.nextRide = state.turn + RIDE_GAP;
    const band = raiseBand(state, home, rng, spot, { lord: rider, size: clan?.special && led ? 1.9 : rider ? 1.35 : war != null ? 1.25 : 1 });
    if (war != null && !led) band.war = war;
    W.bandAt.set(spot, band);
    if (clan) enlist(state, band, clan, led);
    if (band.lord) tellOfRide(W, clan, tile);
    // A nest filled to bursting swarms at whatever lies nearest.
    if (K.swarms && home.pop >= .95) band.angry = true;
    home.pop -= cost;
    home.next = state.turn + gap();
    all++;
    if (K.mood === 'hostile' && !clan) hostile++;
  }
}

function tellOfRide(W, clan, tile) {
  const { state } = W, me = state.playerNationId;
  if (clan.near !== me && !clan.special && tileSight(state, tile.id) !== VISIBLE) return;
  const meta = { nationId: me, ...(tileSight(state, tile.id) !== UNSEEN && { provinceId: tile.id }), raid: 'rides' };
  W.H.addEvent('conquest', clan.kind === 'dragon' ? `${clan.lord} is in the air.`
    : `${clan.lord} has ridden out at the head of ${isLady(clan.lord) ? 'her' : 'his'} ${clan.noun}. Kill the leader and they will break.`, meta);
}

/** On the first morning, everyone knows who their worst neighbour is and where to look for him. */
export function nameTheEnemy(state, addEvent) {
  const me = state.nations[state.playerNationId], clan = me && nearClan(state, me.id);
  if (!clan) return;
  const { provinces } = state.map, hold = provinces[clan.homeId], capital = provinces[me.capitalProvinceId];
  hearOf(state, hold.id);
  addEvent('conquest', `${clan.lord} rules the ${clan.noun} to the ${bearing(capital, hold)}, ${chebyshev(capital, hold)} tiles from ${capital.name}. ${shortName(clan)} will raid us until someone puts a stop to it.`,
    { nationId: me.id, provinceId: hold.id, raid: 'lord' });
}

/** What a great power does, as a sentence about its lord. */
function doing({ kind, lord }) {
  const { what } = greatPower(kind);
  if (/^(Burned|Cursed|Unclaimed) /.test(what)) return what;
  return `${kind === 'dragon' ? 'It' : isLady(lord) ? 'She' : 'He'} ${what[0].toLowerCase()}${what.slice(1)}`;
}

/** Word of the great threats reaches every court in the first turns, one at a time. */
function tellOfThreats(W) {
  const { state } = W, { provinces } = state.map, me = state.nations[state.playerNationId], capital = provinces[me?.capitalProvinceId];
  if (!capital || state.turn % 2 || state.turn < 2) return;
  const clan = state.wilds.clans?.filter(c => c.special)[state.turn / 2 - 1];
  if (!clan?.alive || clan.homeId == null) return;
  const hold = provinces[clan.homeId], far = chebyshev(capital, hold);
  W.H.addEvent('conquest', `Travellers speak of ${clan.lord}${clan.kind === 'dragon' ? ', a dragon that lairs' : `, who rules the ${clan.noun}`} ${far > 20 ? 'far ' : ''}to the ${bearing(capital, hold)}. No realm has beaten ${clan.kind === 'dragon' ? 'it' : isLady(clan.lord) ? 'her' : 'him'}.${greatPower(clan.kind) ? ` ${doing(clan)}` : ''}`,
    { nationId: me.id, ...(tileSight(state, hold.id) !== UNSEEN && { provinceId: hold.id }), raid: 'lord' });
}

// ---------------------------------------------------------------------------
// Populations
// ---------------------------------------------------------------------------

const tellPlayer = (W, tile, text) => {
  if (tileSight(W.state, tile.id) === VISIBLE) W.H.addEvent('conquest', text, { nationId: W.state.playerNationId, provinceId: tile.id });
};

function regrow(state, home, tile) {
  const L = levelOf(state);
  if (isWater(tile) || !home.base) return;
  const clan = livingClan(state, home.clan), target = home.base * (clan ? 1 : .6 + .6 * home.pop);
  if (clan && clan.homeId === home.id && tile.garrison?.length && tile.garrison.every(g => getUnitDef(g.unitId)?.isCommander)) {
    tile.garrison.push(...lineUp(whoIs(home), state.turn, home.base * .25, home.element, home.id));
  } else if (!tile.garrison?.length) {
    tile.garrison = lineUp(whoIs(home), state.turn, home.base * .25, home.element, home.id);
    namePlace(state, home, tile);
    if (clan) tile.people.name = clanMen(clan);
  } else if (L.guards && guardsPower(tile) < target) {
    for (const g of tile.garrison) if (!getUnitDef(g.unitId)?.isCommander) g.count += Math.ceil(g.count * .05);
  }
}

/** Everyone leaves: driven out, or following the grass. */
function abandon(W, home, rng, reach, min) {
  const { state } = W, tile = state.map.provinces[home.id];
  const ground = findHomeGround(state, getIndependent(home.kind), tile, reach, rng, { min, of: home });
  const band = ground && sendSettlers(W, home, rng, home.pop, ground);
  if (!band) return null;
  ruinHome(state, home);
  Object.assign(home, { left: true, moved: true });
  tile.garrison = [];
  tile.people = null;
  return band;
}

const TOO_FEW = .16; // below this a breeding population no longer replaces itself

function liveOn(W, rng) {
  const { state } = W, L = levelOf(state), { provinces } = state.map;
  // Old ruins are forgotten; so is a taken place once it has been taken back.
  state.wilds.lairs = state.wilds.lairs.filter(l => !(l.cleared && (l.taken || (l.left && state.turn - l.clearedAt > 12))));
  for (const home of [...state.wilds.lairs]) {
    if (!isActive(state, home)) continue;
    const K = getIndependent(home.kind), tile = provinces[home.id];
    const season = W.winter ? K.winter ?? 1 : 1, clan = livingClan(state, home.clan);
    // Left alone, a warlord gathers more men every turn.
    if (clan && state.turn <= 30) home.base *= 1.02;
    if (clan?.homeId === home.id && !lordHome(state, clan) && !lordBand(state, clan)) W.H.lordFell(clan, provinces[home.id]);
    home.pop = Math.min(1, home.pop + (K.growth * season * (home.pop + .15) * (1 - home.pop) * 2 + K.trickle) * L.breed);

    if (K.solitary && !tile.garrison.some(g => g.unitId === K.leader[0]) && !state.warbands.some(b => b.alive && b.lairId === home.id && b.commanderUnitId)) {
      ruinHome(state, home);
      tellPlayer(W, tile, `The master of ${home.name} is dead. Nothing will fly from there again.`);
      continue;
    }
    if (!clan && K.trickle < .02 && home.pop < TOO_FEW && cull(state, home, .06)) {
      tellPlayer(W, tile, `${home.name} stands empty. The last ${whoIs(home).noun} there are gone.`);
      continue;
    }
    regrow(state, home, tile);

    if (clan) continue;
    if (K.id === 'cultists' && (home.captives || 0) >= 2 && state.turn >= 18) {
      const gate = getIndependent('infernals');
      delete home.people;
      Object.assign(home, { kind: 'infernals', look: gate.look, captives: 0, pop: .7, since: state.turn, next: state.turn + 2 });
      tile.garrison = [...tile.garrison, ...lineUp(gate, state.turn, 420 * L.dens)];
      namePlace(state, home, tile);
      home.base = guardsPower(tile);
      announce(W, 'magic', 'The blood cult had captives enough. Somewhere a hell gate stands open.', tile);
    } else if (K.drifts && state.turn - home.since >= K.drifts && tile.garrison.length) {
      const band = abandon(W, home, rng, 16, 6);
      if (band) tellPlayer(W, tile, `${band.name} struck their tents and moved on.`);
    } else if (K.side === 'giant' && !K.dragon && home.pop > .6 && rng.chance(.12)) {
      // Something large has moved in up the valley.
      const weak = state.wilds.lairs.find(l => isActive(state, l) && !l.clan && !provinces[l.id].poi && chebyshev(provinces[l.id], tile) <= 5 &&
        ['wolves', 'bears', 'goblins', 'brigands', 'boars', 'harpies'].includes(l.kind));
      const band = weak && abandon(W, weak, rng, 14, 3);
      if (band) tellPlayer(W, provinces[weak.id], `${whoIs(home).name} drove ${band.name} out of their home.`);
    } else if (K.id === 'fae') {
      feelTheAxe(W, home, tile);
    }
  }
}

// As in Conquest of Elysium, independents come back, but only to places that suit them and that no realm
// holds. Taking the place stops it for good; losing it starts the clock again.
const REFILL = 7, REFILL_SPREAD = 4, REFILL_SIZE = .6;
const EXTRA_SITES = { monster_lair: ['trolls', 'spiders'], old_battlefield: ['dead'], mercenary_camp: ['brigands'] };
const SETTLERS = {};
for (const K of Object.values(INDEPENDENTS)) if (!K.solitary && !K.dragon) for (const poi of K.sites || []) (SETTLERS[poi] ??= []).push(K.id);
for (const [poi, kinds] of Object.entries(EXTRA_SITES)) SETTLERS[poi] = [...(SETTLERS[poi] || []), ...kinds];

const refillWait = tile => REFILL + tile.id * 7 % REFILL_SPREAD;

/** Who would move in here if the place were left alone: a kind of independent, or null. */
export function heirsOf(state, tile) {
  const home = state.wilds.lairs.find(l => l.id === tile.id && l.cleared && !l.moved);
  if (home) {
    if (home.kind === 'infernals') return 'cultists';
    if (!getIndependent(home.kind).solitary) return home.kind;
  }
  const kinds = home || tile.poi ? SETTLERS[tile.poi] || (home && COMMON_KINDS.filter(kind => !getIndependent(kind).solitary && isHabitat(getIndependent(kind), tile))) : null;
  return kinds?.length ? kinds[tile.id % kinds.length] : null;
}

function refill(W) {
  const { state } = W, { provinces } = state.map, L = levelOf(state), records = new Set(state.wilds.lairs.filter(l => l.cleared).map(l => l.id));
  for (const tile of provinces) {
    // A town that was sacked and left fills up again.
    if (tile.guardBase) {
      if (tile.ownerId || guardsPower(tile) >= tile.guardBase) delete tile.guardBase;
      else for (const g of tile.garrison || []) if (!getUnitDef(g.unitId)?.isCommander) g.count += Math.ceil(g.count * .08);
    }
    if (!(records.has(tile.id) || SETTLERS[tile.poi]) || tile.ownerId || tile.spire || tile.garrison?.length || (tile.structureAnchorId ?? tile.id) !== tile.id ||
      (!records.has(tile.id) && state.wilds.lairs.some(l => l.id === tile.id))) {
      if (tile.vacant) delete tile.vacant;
      continue;
    }
    tile.vacant ??= state.turn;
    if (state.turn - tile.vacant < refillWait(tile) || W.hosts.has(tile.id) || W.bandAt.has(tile.id) || nearestCapital(tile, W.capitals) < 4) continue;
    const kind = heirsOf(state, tile), K = kind && getIndependent(kind);
    if (!K || (K.winter === 0 && W.winter) || (!tile.passable && !K.caps?.sea)) continue;
    const was = state.wilds.lairs.find(l => l.id === tile.id);
    delete tile.vacant;
    const home = makeHome(state, tile, kind, { pop: .4, next: state.turn + L.gap[0], ...(was?.kind === kind && was.people && { people: was.people }) });
    Object.assign(home, { look: whoIs(home).look, ...(!tile.poi && { name: whoIs(home).home }) });
    guardHome(state, home, denPower(state, K, tile, W.capitals) * REFILL_SIZE);
    state.wilds.stats.refilled = (state.wilds.stats.refilled || 0) + 1;
    const word = `${was?.kind === kind ? 'are back' : 'have moved in'} ${tile.poi ? `at ${tile.name}` : `near ${tile.name}`}`;
    tellPlayer(W, tile, `${whoIs(home).name} ${word}. No realm was holding the place.`);
  }
}

// The fae keep count of who holds their woods.
function feelTheAxe(W, home, tile) {
  const { state } = W, woods = {};
  for (const p of state.map.provinces) if (p.ownerId && p.terrain === 'forest' && chebyshev(p, tile) <= 4) woods[p.ownerId] = (woods[p.ownerId] || 0) + 1;
  for (const [nationId, n] of Object.entries(woods)) {
    if (n >= 5 && offend(state, 'fae', nationId)) {
      W.H.addEvent('conquest', 'We hold too much of their forest. The fae have turned on us.', { nationId, provinceId: tile.id });
    }
  }
}

// ---------------------------------------------------------------------------
// World events
// ---------------------------------------------------------------------------

function announce(W, category, text, tile) {
  // Word travels, but no one says exactly where.
  const seen = tile && tileSight(W.state, tile.id) === VISIBLE;
  W.H.addEvent(category, text, seen ? { provinceId: tile.id } : {});
}

function quarter(state, tile) {
  const { width, height } = state.map, dx = tile.col / width - .5, dy = tile.row / height - .5;
  if (Math.abs(dx) > Math.abs(dy) * 1.6) return dx > 0 ? 'east' : 'west';
  if (Math.abs(dy) > Math.abs(dx) * 1.6) return dy > 0 ? 'south' : 'north';
  return `${dy > 0 ? 'south' : 'north'}-${dx > 0 ? 'east' : 'west'}`;
}

/** A tile on the rim of the known world where strangers can come in. */
function borderTile(W, K, rng) {
  const { state } = W, { width, height } = state.map;
  const rim = state.map.provinces.filter(p => Math.min(p.col, p.row, width - 1 - p.col, height - 1 - p.row) <= 2 && !p.ownerId &&
    isWater(p) === Boolean(K.caps?.sea) && nearestCapital(p, W.capitals) >= 8 && canRest(W, p.id, K, false));
  return rim.length ? rng.pick(rim) : null;
}

/** Strangers arrive with no home behind them. */
function arrive(W, kind, tile, rng, { size = 1, rootless = false, name = null } = {}) {
  const band = raiseBand(W.state, { id: tile.id, kind, pop: .8 }, rng, tile.id, { size, name });
  band.carry = .6;
  band.order = { type: 'roam', targetId: null };
  if (rootless) band.rootless = true;
  W.bandAt.set(tile.id, band);
  return band;
}

const homesOf = (state, ...kinds) => state.wilds.lairs.filter(l => kinds.includes(l.kind) && isActive(state, l));

const WORLD_EVENTS = [
  { id: 'blood_moon', from: 8, run(W) {
    const restless = homesOf(W.state, 'wolves', 'goblins', 'spiders', 'harpies', 'dead', 'trolls');
    if (restless.length < 2) return false;
    for (const home of restless) { home.pop = Math.min(1, home.pop + .25); home.next = Math.min(home.next, W.state.turn + 1); }
    announce(W, 'magic', 'A blood moon rose. Wolves, goblins and the dead are restless, and their numbers are up.');
    return true;
  } },
  { id: 'great_herd', from: 3, run(W) {
    const herds = homesOf(W.state, 'stags', 'boars');
    if (!herds.length || W.winter) return false;
    for (const home of herds) { home.pop = 1; home.next = W.state.turn; }
    for (const home of homesOf(W.state, 'wolves', 'griffins', 'bears')) home.pop = Math.min(1, home.pop + .1);
    announce(W, 'conquest', 'A fat year for game. Great herds are moving, and what hunts them follows.');
    return true;
  } },
  { id: 'horde', from: 12, run(W, rng) {
    const tile = borderTile(W, getIndependent('barbarians'), rng);
    if (!tile) return false;
    const band = arrive(W, 'barbarians', tile, rng, { size: 1.6, rootless: true });
    announce(W, 'conquest', `A barbarian horde, ${band.name}, has crossed into the known lands from the ${quarter(W.state, tile)}.`, tile);
    return true;
  } },
  { id: 'swarm', from: 9, run(W) {
    const nest = homesOf(W.state, 'ants')[0];
    if (!nest) return false;
    nest.pop = 1;
    nest.next = W.state.turn;
    announce(W, 'conquest', `The ants of the ${quarter(W.state, W.state.map.provinces[nest.id])} are swarming.`, W.state.map.provinces[nest.id]);
    return true;
  } },
  { id: 'fallen_star', from: 6, run(W, rng) {
    const { state } = W, K = getIndependent('elementals'), from = rng.pick(state.map.provinces.filter(p => p.passable && !p.ownerId));
    const ground = findHomeGround(state, K, from, 14, rng);
    if (!ground) return false;
    const home = makeHome(state, ground, 'elementals', { name: 'Star crater', pop: .8, next: state.turn + 2 });
    guardHome(state, home, denPower(state, K, ground));
    announce(W, 'magic', `A star fell in the ${quarter(state, ground)}. Something climbed out of the crater.`, ground);
    return true;
  } },
  { id: 'nomads', from: 7, run(W, rng) {
    const tile = borderTile(W, getIndependent('nomads'), rng);
    if (!tile || homesOf(W.state, 'nomads').length > 2) return false;
    arrive(W, 'nomads', tile, rng);
    announce(W, 'conquest', `Horse nomads have come in from the ${quarter(W.state, tile)} with their tents and herds, looking for grass.`, tile);
    return true;
  } },
  { id: 'reavers', from: 10, run(W, rng) {
    const tile = borderTile(W, getIndependent('pirates'), rng);
    if (!tile) return false;
    arrive(W, 'pirates', tile, rng, { size: 1.4, rootless: true });
    announce(W, 'conquest', `Fishermen saw a reaver fleet off the ${quarter(W.state, tile)} coast.`, tile);
    return true;
  } },
  { id: 'legion', from: 8, run(W, rng) {
    const posts = homesOf(W.state, 'empire');
    if (!posts.length) return false;
    const post = rng.pick(posts);
    post.pop = 1;
    post.next = W.state.turn;
    const tile = W.state.map.provinces[post.id];
    const where = tileSight(W.state, tile.id) === VISIBLE ? tile.name : `a post in the ${quarter(W.state, tile)}`;
    announce(W, 'conquest', `The Old Empire still remembers its posts. A fresh legion has reached ${where}.`, tile);
    return true;
  } },
  { id: 'dragon', from: 25, run(W, rng) {
    const { state } = W, K = getIndependent('dragon');
    if (homesOf(state, 'dragon').length) return false;
    const from = rng.pick(state.map.provinces.filter(p => p.passable && !p.ownerId && p.terrain === 'highlands'));
    const ground = from && findHomeGround(state, K, from, 16, rng);
    if (!ground) return false;
    const home = makeHome(state, ground, 'dragon', { pop: .7, next: state.turn + 4 });
    guardHome(state, home, denPower(state, K, ground) * .5);
    announce(W, 'conquest', `Shepherds in the ${quarter(state, ground)} say a dragon has taken a cave in the hills.`, ground);
    return true;
  } },
];

function worldEvents(W, rng) {
  const { state } = W;
  if (state.turn < state.wilds.nextEvent || state.warbands.length >= MAX_BANDS + CLAN_SPARE) return;
  const open = rng.shuffle(WORLD_EVENTS.filter(e => state.turn >= e.from && e.id !== state.wilds.lastEvent));
  const event = open.find(e => e.run(W, rng));
  if (event) {
    state.wilds.lastEvent = event.id;
    state.wilds.stats.events = (state.wilds.stats.events || 0) + 1;
  }
  state.wilds.nextEvent = state.turn + rng.int(6, 9) + (state.wilds.level === 'calm' ? 4 : 0);
}

/** Unburied dead do not always stay down. */
function raiseTheUnburied(W, rng) {
  const { state } = W, K = getIndependent('dead');
  if (state.turn < 5 || state.warbands.length >= MAX_BANDS + CLAN_SPARE) return;
  // They rise on anyone's land, but never inside walls, under a host or on a capital's doorstep.
  const field = state.map.provinces.filter(p => (p.corpses || 0) >= 30 && canRest(W, p.id, K) && nearestCapital(p, W.capitals) >= 4)
    .sort((a, b) => b.corpses - a.corpses || a.id - b.id)[0];
  if (!field || !rng.chance(.25)) return;
  const band = arrive(W, 'dead', field, rng, { rootless: true });
  band.squads = [{ unitId: 'shroud_skeleton', count: Math.min(45, Math.round(field.corpses * .6)) }];
  band.commanderUnitId = null;
  band.commanderHp = 0;
  band.startPower = getBandPower(band);
  field.corpses = Math.round(field.corpses * .3);
  tellPlayer(W, field, `The unburied dead at ${field.name} are on their feet again.`);
}

// ---------------------------------------------------------------------------
// The turn
// ---------------------------------------------------------------------------

export function* resolveWilds(state, H) {
  restoreWilds(state);
  // What the player sees is measured once: bands ask thousands of times as they move.
  const release = holdVision(state);
  try {
    yield* runWilds(state, H);
  } finally {
    release();
  }
}

function* runWilds(state, H) {
  const slain = state.warbands.filter(b => !b.alive);
  state.warbands = state.warbands.filter(b => b.alive);
  const rng = new SeededRNG((state.seed ^ Math.imul(state.turn + 11, 0x9E3779B1) ^ 0x3C6EF372) >>> 0);
  const W = survey(state, H);
  for (const band of slain) retire(W, band);

  // Hosts and bands left on the same ground settle it before anyone else moves.
  for (const band of [...state.warbands]) {
    const tile = state.map.provinces[band.provinceId];
    if (!W.hosts.has(tile.id)) continue;
    const bandAttacks = getBandPower(band) > (W.power.get(tile.id) || 0);
    if (!(yield* fightHosts(W, band, tile, bandAttacks)) && band.alive) fallBack(W, band);
    band.fought = state.turn;
  }
  liveOn(W, rng);
  refill(W);
  wageWars(W, rng);
  greatDeeds(W, rng, { makeHome, guardHome, lineUp, raiseBand, announce, quarter });
  for (const band of rng.shuffle([...state.warbands])) {
    if (band.alive && band.fought !== state.turn && band.born !== state.turn) yield* marchBand(W, band, rng);
    if (!band.alive) retire(W, band);
  }
  mingle(W, rng);
  worldEvents(W, rng);
  raiseTheUnburied(W, rng);
  spawnBands(W, rng);
  tellOfThreats(W);
  reportWaste(W);
  state.warbands = state.warbands.filter(b => b.alive);
}

function reportWaste({ state, H, wasted }) {
  for (const { band, nationId, tiles } of wasted.values()) {
    const main = tiles.find(t => t.poi) || tiles.at(-1);
    const names = [...new Set([main, ...tiles].map(t => t.name))], more = names.length - 3;
    const list = more > 0 ? `${names.slice(0, 3).join(', ')} and more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
    H.addEvent('conquest', `${band.name} pillaged ${list}${tiles.length > 1 ? ` (${tiles.length} tiles)` : ''}. No income there for ${levelOf(state).waste - 1} turn${levelOf(state).waste > 2 ? 's' : ''}.`,
      { nationId, provinceId: main.id });
  }
}

// Warn the player once about each dangerous band his people can actually see near his land.
export function reportSightings(state, addEvent) {
  const me = state.playerNationId, { provinces } = state.map;
  const visible = new Map(getVisibleWarbands(state).map(b => [b.id, b]));
  for (const b of state.warbands || []) b.shown = inSight(state, b.provinceId) && !b.hidden;
  if (!state.nations[me]?.alive) return;
  const close = provinces.filter(p => p.ownerId === me);
  for (const real of state.warbands || []) {
    const band = visible.get(real.id);
    if (!band || real.sighted || !band.threat) continue;
    const tile = provinces[band.provinceId];
    if (!close.some(p => chebyshev(p, tile) <= 6)) continue;
    real.sighted = true;
    addEvent('conquest', `${band.name} sighted near ${tile.name}: ${countLabel(band.count, band.estimated)} ${whoIs(band).noun}.`,
      { nationId: me, provinceId: tile.id });
  }
}

// ---------------------------------------------------------------------------
// Rewards
// ---------------------------------------------------------------------------

export function bandBounty(band) {
  const K = getIndependent(band.kind), worth = (band.startPower || 0) * K.loot;
  return { gold: (K.mood === 'hostile' ? 20 : 5) + Math.round(worth / 17) + (band.loot || 0), path: ELEMENT_GEM[band.element] || K.gem,
    gems: worth >= 800 ? Math.min(6, 1 + Math.floor(worth / 1400)) : 0 };
}

/** Called when a nation takes a home. The first to do so takes what was hoarded there. */
export function clearLair(state, tileId, nationId = null) {
  const lair = state.wilds?.lairs.find(l => l.id === tileId);
  if (!lair || lair.cleared) return null;
  ruinHome(state, lair, nationId);
  if (lair.taken) {
    state.wilds.lairs = state.wilds.lairs.filter(l => l !== lair);
    return null;
  }
  const K = getIndependent(lair.kind);
  state.wilds.stats.lairsCleared = (state.wilds.stats.lairsCleared || 0) + 1;
  return {
    lair, gold: K.dragon ? 320 : K.id === 'giants' ? 220 : Math.round(75 * K.loot), path: ELEMENT_GEM[lair.element] || K.gem,
    gems: Math.min(6, 1 + Math.floor((lair.base || 0) / 700) + (K.side === 'giant' ? 2 : 0)),
  };
}

// ---------------------------------------------------------------------------
// What the player may know
// ---------------------------------------------------------------------------

function describeOrder(state, band) {
  const { type, targetId } = band.order || {};
  const known = targetId != null && tileSight(state, targetId) !== UNSEEN;
  const name = known ? state.map.provinces[targetId].name : null;
  switch (type) {
    case 'muster': return getIndependent(band.kind).mood === 'hostile' ? 'Gathering for a raid' : 'Setting out';
    case 'sack': return `Sacking ${name || 'a settlement'}`;
    case 'siege': return `${band.order.camped ? 'Besieging' : 'Marching on'} ${name || 'a fort'}`;
    case 'harry': return `${band.order.camped ? 'Camped outside' : 'Riding for'} ${name || 'a capital'}`;
    case 'raid': return name ? `Heading for ${name}` : 'Heading out to raid';
    case 'storm': return name ? `Marching on ${name}` : 'Marching to storm a settlement';
    case 'hunt': return name ? `Hunting a host near ${name}` : 'Hunting';
    case 'stalk': return name ? `Stalking a band near ${name}` : 'Stalking another band';
    case 'feed': return 'Hunting game';
    case 'home': return 'Turning for home';
    case 'rest': return 'Resting';
    case 'graze': return getIndependent(band.kind).side === 'game' ? 'Grazing' : 'Foraging';
    case 'patrol': return 'Keeping watch over its ground';
    case 'ambush': return 'Lying in ambush';
    case 'settle': return 'Looking for a new home';
    case 'flee': return 'Running';
    default: return 'On the prowl';
  }
}

const pick = ({ what, stop }) => ({ what, stop });

/** Whose banner this is, as far as the map shows it. Those with no lord are nobody's men. */
export function clanFacts(state, clanId) {
  const clan = livingClan(state, clanId), me = state.playerNationId;
  if (!clan) return { clan: null };
  return { color: clan.color, clan: {
    id: clan.id, kind: clan.kind, lord: clan.lord, short: shortName(clan), noun: clan.noun, color: clan.color, unitId: clan.unitId, special: clan.special, power: clan.special && greatPower(clan.kind) ? { ...pick(greatPower(clan.kind)), note: deedNote(state, clan) } : null, mine: clan.near === me,
    item: clan.item, xp: clan.xp, homeId: clan.homeId != null && tileSight(state, clan.homeId) !== UNSEEN ? clan.homeId : null, truce: Math.max(0, (clan.truce?.[me] || 0) - state.turn),
  } };
}

/** Bands the player can see now, with scouts' estimates unless the map is revealed. */
export function getVisibleWarbands(state) {
  const known = knownState(state);
  return (known.warbands || []).filter(b => b.alive).map(b => {
    const K = whoIs(b);
    const home = known.wilds?.lairs?.find(l => l.id === b.lairId && tileSight(state, l.id) !== UNSEEN);
    return {
      color: K.color,
      id: b.id, name: b.name, kind: b.kind, who: b.people || b.kind, noun: K.noun, people: K.name, desc: K.desc, provinceId: b.provinceId, count: heads(b), estimated: Boolean(b.estimated),
      units: [...(b.commanderUnitId ? [{ unitId: b.commanderUnitId, count: 1 }] : []), ...b.squads.map(s => ({ unitId: s.unitId, count: s.count }))],
      ...clanFacts(state, b.clan), lord: Boolean(b.lord), power: getBandPower(b), dragon: Boolean(b.dragon), home: home?.name || null, intent: describeOrder(known, b), threat: isThreat(state, b, state.playerNationId),
    };
  });
}

const numbers = pop => pop >= .9 ? 'Overcrowded' : pop >= .6 ? 'Thriving' : pop >= .3 ? 'Steady' : 'Dwindling';

/** Whether a warlord is on this tile of his own: true, false, or null when nobody can tell. */
const inSightOf = (sight, clan, tile) => (clan && sight === VISIBLE ? Boolean(tile.garrison?.some(g => g.unitId === clan.unitId && g.count > 0)) : null);

export function getTileThreats(state, tileId) {
  const sight = tileSight(state, tileId), known = knownState(state), tile = known.map.provinces[tileId];
  const record = sight !== UNSEEN && known.wilds?.lairs?.find(l => l.id === tileId), K = record && whoIs(record);
  const active = Boolean(record) && !record.cleared && !tile.ownerId, inSight = active && sight === VISIBLE;
  const facts = clanFacts(state, sight === UNSEEN ? null : tile.clan);
  const heir = record && !active ? heirsOf(state, state.map.provinces[tileId]) : null, vacant = state.map.provinces[tileId].vacant;
  return {
    ...facts,
    lordHome: inSightOf(sight, facts.clan, tile),
    lair: record ? {
      kind: record.kind, who: record.people || record.kind, look: record.look || K.look, name: K.dragon ? K.home : record.name === tile.name ? K.home : record.name, people: K.name, group: K.group,
      desc: K.desc, habits: K.habits, mood: K.mood, active, threat: active && isThreat(state, record, state.playerNationId),
      numbers: inSight ? numbers(record.pop ?? .6) : null, cleared: !active,
      war: active ? warFacts(state, record.id) : null,
      // Who comes back to an empty place nobody holds, and when.
      owned: Boolean(tile.ownerId), heir: heir && whoIs({ kind: heir, people: heir === record.kind ? record.people : null }).name, back: heir && !tile.ownerId && sight === VISIBLE ? Math.max(1, refillWait(tile) - (state.turn - (vacant ?? state.turn))) : null,
      nextRaidIn: inSight && K.mood === 'hostile' ? Math.max(1, record.next - state.turn) : null,
    } : null,
    bands: getVisibleWarbands(state).filter(b => b.provinceId === tileId),
    blight: sight === UNSEEN || !tile.blight ? null : { kind: tile.blight, lord: blightLord(state, tileId)?.lord || null },
    pillagedTurns: sight === VISIBLE ? Math.max(0, (tile.pillagedUntil || 0) - state.turn) : 0,
  };
}
