// Things worth racing for. Every few turns something turns up on open ground between two realms: a
// caravan without guards, a fallen star, an old barrow. The first host to stand there keeps it.
//
// Each is plain data in `state.wilds.prizes`: { id, kind, tileId, from, until, told, name?, item?, ... }.
import { SeededRNG } from '../rng.js';
import { getUnitDef } from '../data/units.js';
import { getIndependent } from '../data/independents.js';
import { findTreasure, lootOf } from '../data/treasures.js';
import { ARTIFACTS_BY_ID } from '../data/spells.js';
import { MAGIC_PATHS } from '../data/constants.js';
import { CAPTAINS, FOLLOWERS, mageIds, nameFor } from './offers.js';
import { floodGrid } from './grid.js';
import { capitalTiles, chebyshev, isWater } from './wildBands.js';
import { bearing } from './warlords.js';
import { lineUp } from './wilds.js';
import { hearOf, tileSight, VISIBLE } from './vision.js';

const FIRST = 4, LASTS = 7, TURNS_BETWEEN = 24; // that many turns between prizes, shared out over the realms
const NEAR = 5, FAR = 11, FAIR = 3; // tiles from the capital it is meant for, and how much further off the next realm may be
const HEARD = 18;
const WEIGHTS = [['caravan', 3], ['star', 3], ['barrow', 3], ['company', 2], ['mage', 2]];

export const PRIZES = {
  caravan: { name: 'Lost caravan', short: 'Caravan', keep: 'the goods' },
  star: { name: 'Fallen star', short: 'Fallen star', keep: 'what is in the crater' },
  barrow: { name: 'Open barrow', short: 'Barrow', keep: 'what lies in it' },
  company: { name: 'Masterless company', short: 'Company', keep: 'their oath' },
  mage: { name: 'Hunted mage', short: 'Mage', keep: 'the mage’s service' },
};

const pathsOf = (unitId) => Object.entries(getUnitDef(unitId).paths || {}).map(([p, n]) => `${MAGIC_PATHS[p].name} ${n}`).join(', ');

/** What is to be had, in a few words. */
export function prizeWorth(prize) {
  const item = ARTIFACTS_BY_ID[prize.item]?.name;
  return {
    caravan: () => `${prize.gold} gold and ${prize.iron} iron`,
    star: () => `${prize.gems} ${MAGIC_PATHS[prize.path].gemName}${item ? ` and ${item}` : ''}`,
    barrow: () => `${item || `${prize.gold} gold`}, if you beat the dead who guard it`,
    company: () => `${prize.name} with ${prize.squads[0].count} troops (${getUnitDef(prize.squads[0].unitId).name})`,
    mage: () => `${prize.name}, ${getUnitDef(prize.unitId).name} (${pathsOf(prize.unitId)})`,
  }[prize.kind]();
}

const SEEN = {
  caravan: (at) => `A rich caravan has lost its guards near ${at}`,
  star: (at) => `A star has fallen near ${at}`,
  barrow: (at) => `An old king’s barrow has broken open near ${at}`,
  company: (at) => `A free company has lost its paymaster near ${at}`,
  mage: (at) => `A mage is hiding from hunters near ${at}`,
};
const LOST = {
  caravan: 'has been picked clean', star: 'has gone cold', barrow: 'has fallen in again', company: 'has gone home', mage: 'has slipped away',
};

function usedTreasures(state) {
  const used = new Set((state.wilds.prizes || []).map((p) => p.item));
  for (const n of Object.values(state.nations)) for (const id of n.artifactVault || []) used.add(id);
  for (const a of state.armies) for (const who of [a, ...(a.subCommanders || [])]) for (const id of Object.values(who.items || {})) used.add(id);
  for (const p of state.map.provinces) for (const id of lootOf(p)) used.add(id);
  for (const c of state.wilds.clans || []) used.add(c.item);
  return used;
}

/** Open ground about as far from a second realm as from the one it is meant for. */
function findGround(state, rng, seat, capitals) {
  const { map } = state, { cost } = floodGrid(map, seat.id, { budget: FAR * 2 });
  const taken = new Set([...state.warbands.filter((b) => b.alive).map((b) => b.provinceId), ...state.armies.filter((a) => a.alive).map((a) => a.provinceId)]);
  const others = capitals.filter((c) => c !== seat), spots = [];
  for (const p of map.provinces) {
    if (!Number.isFinite(cost[p.id]) || !p.passable || p.ownerId || p.poi || p.spire || p.garrison?.length || p.clan || p.blight || p.frozen || isWater(p) || taken.has(p.id) || p.treasure) continue;
    const far = chebyshev(p, seat), next = Math.min(...others.map((c) => chebyshev(p, c)));
    if (far < NEAR || far > FAR || next < NEAR || Math.abs(next - far) > FAIR || state.wilds.prizes.some((q) => chebyshev(map.provinces[q.tileId], p) < 4)) continue;
    spots.push(p);
  }
  return spots.length ? rng.pick(spots) : null;
}

function fill(state, prize, rng, tile) {
  const { turn } = state, kind = prize.kind;
  if (kind === 'caravan') Object.assign(prize, { gold: 150 + turn * 8, iron: 30 + turn * 2 });
  else if (kind === 'star') Object.assign(prize, { path: rng.chance(.6) ? 'S' : 'F', gems: 9 + Math.floor(turn / 4), item: rng.chance(.5) ? findTreasure(rng, usedTreasures(state), 'star') : null });
  else if (kind === 'barrow') {
    const item = findTreasure(rng, usedTreasures(state), 'barrow');
    Object.assign(prize, { item, gold: 120 + turn * 8 });
    if (item) tile.treasure = item;
    tile.garrison = lineUp(getIndependent('dead'), turn, Math.min(1100, 330 + turn * 24));
    tile.people = { id: 'dead', name: 'The Barrow Guard' };
  } else if (kind === 'company') {
    const unitId = rng.pick(CAPTAINS), follower = rng.pick(FOLLOWERS[unitId]);
    Object.assign(prize, { unitId, name: nameFor(rng, unitId), squads: [{ unitId: follower, count: Math.max(3, Math.round((110 + turn * 9) / getUnitDef(follower).costGold)), xp: 16 }] });
  } else {
    const unitId = rng.pick(mageIds());
    Object.assign(prize, { unitId, name: nameFor(rng, unitId), squads: [] });
  }
}

function drop(state, rng, tell) {
  const W = state.wilds, capitals = capitalTiles(state), living = Object.values(state.nations).filter((n) => n.alive);
  W.nextPrize = state.turn + Math.max(1, Math.round(TURNS_BETWEEN / Math.max(1, living.length)) + rng.int(-1, 1));
  W.prizeSeq = (W.prizeSeq || 0) + 1;
  // Every other one is within the player's reach. The rest are for whoever is lucky.
  const home = state.map.provinces[state.nations[state.playerNationId]?.capitalProvinceId], mine = capitals.includes(home) && W.prizeSeq % 2;
  const seat = mine ? home : capitals.length && rng.pick(capitals), tile = seat && findGround(state, rng, seat, capitals);
  if (!tile) return;
  let roll = rng.next() * WEIGHTS.reduce((n, [, w]) => n + w, 0);
  const [kind] = WEIGHTS.find(([, w]) => (roll -= w) < 0) || WEIGHTS[0];
  const prize = { id: `prize_${W.prizeSeq}`, kind, tileId: tile.id, from: state.turn, until: state.turn + LASTS, told: Boolean(home) && chebyshev(tile, home) <= HEARD };
  fill(state, prize, rng, tile);
  W.prizes.push(prize);
  if (!prize.told) return;
  hearOf(state, tile.id);
  tell(`${SEEN[kind](tile.name)}, ${chebyshev(tile, home)} tiles to the ${bearing(home, tile)}. The first host to stop there keeps ${PRIZES[kind].keep}: ${prizeWorth(prize)}. It will be gone in ${LASTS} turns.`, prize);
}

function pay(state, nation, prize, welcome) {
  if (prize.kind === 'company' || prize.kind === 'mage') {
    return Boolean(welcome(nation, { kind: prize.kind === 'mage' ? 'mage' : 'band', unitId: prize.unitId, name: prize.name, squads: prize.squads, xp: prize.kind === 'mage' ? 0 : 16, gold: 0 }));
  }
  if (prize.kind !== 'barrow' || !prize.item) nation.gold += prize.gold || 0;
  if (prize.iron) nation.iron = (nation.iron || 0) + prize.iron;
  if (prize.gems) nation.gems[prize.path] = (nation.gems[prize.path] || 0) + prize.gems;
  if (prize.kind === 'star' && prize.item) nation.artifactVault.push(prize.item);
  return true;
}

/**
 * One turn: whoever stands on a prize takes it, what nobody took is lost, and now and then something new turns up.
 * `welcome(nation, offer)` brings a newcomer to court. `tell(text, prize)` is news for the player.
 */
export function runPrizes(state, welcome, tell) {
  const W = state.wilds;
  if (!W?.lairs) return;
  W.prizes ??= [];
  const rng = new SeededRNG((state.seed ^ Math.imul(state.turn + 11, 0x9E3779B1)) >>> 0), { provinces } = state.map;
  for (const prize of [...W.prizes]) {
    const tile = provinces[prize.tileId], place = `the ${PRIZES[prize.kind].name.toLowerCase()} near ${tile.name}`, guarded = tile.garrison?.length && !tile.ownerId;
    const host = !guarded && state.armies.find((a) => a.alive && !a.isGarrison && a.provinceId === tile.id && state.nations[a.nationId]?.alive);
    // Whoever beat the dead has the barrow, even if the host has gone on.
    const nation = host ? state.nations[host.nationId] : !guarded && prize.kind === 'barrow' && tile.ownerId ? state.nations[tile.ownerId] : null;
    const robber = !guarded && state.warbands.find((b) => b.alive && !b.hidden && b.provinceId === tile.id && getIndependent(b.kind).mood === 'hostile');
    let text = null;
    prize.told ||= tileSight(state, tile.id) === VISIBLE;
    if (nation && pay(state, nation, prize, welcome)) {
      text = `${nation.name} reached ${place} first: ${prizeWorth(prize).replace(', if you beat the dead who guard it', '')}.`;
      nation.prizes = (nation.prizes || 0) + 1;
    } else if (robber || (prize.kind === 'barrow' && !guarded && !tile.ownerId)) {
      if (robber) robber.loot = (robber.loot || 0) + (prize.gold || 60);
      text = `${robber ? robber.name : 'Raiders'} got to ${place} before any realm did.`;
    } else if (state.turn >= prize.until) text = `Nobody came in time. ${place[0].toUpperCase()}${place.slice(1)} ${LOST[prize.kind]}.`;
    if (!text) continue;
    if (prize.kind === 'barrow' && !tile.ownerId) {
      Object.assign(tile, { garrison: [], people: null });
      delete tile.treasure;
    }
    W.prizes = W.prizes.filter((p) => p !== prize);
    if (prize.told) tell(text, prize, nation);
  }
  if (state.turn >= (W.nextPrize ?? FIRST)) drop(state, rng, tell);
}

/** The prizes the player has heard of. `state` is what the player knows. */
export const openPrizes = (state) => (state.wilds?.prizes || []).filter((p) => p.told).map((p) => ({ ...p, turns: Math.max(1, p.until - state.turn), ...PRIZES[p.kind] }));
