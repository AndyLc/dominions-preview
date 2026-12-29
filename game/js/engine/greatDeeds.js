// What the great powers do to the map while their lord lives. Who they are is in data/greatPowers.js.
//
// Everything they need to remember is plain data on `clan.deed`, and ground they have changed is
// marked with `tile.blight` ('fire' or 'thorn'). Saves from before this have neither.
import { getIndependent, whoIs } from '../data/independents.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { canRest, chebyshev, findHomeGround, getHome, guardsPower, isActive, isWater, nearestCapital } from './wildBands.js';
import { TRIBUTE_TURNS } from './parley.js';
import { clanMen, enlist, hasTruce, livingClan, lordHome, quarryOf, setQuarry, shortName, swear } from './warlords.js';

const RISE_REACH = 10, RISEN_MOST = 160;
const BLIGHT_REACH = { infernals: 7, fae: 8 }, BLIGHT = { infernals: 'fire', fae: 'thorn' };
const TRIBUTE_FROM = 10, QUARRY_FROM = 12;
const NESTS = 8, CAMPS = 5, POSTS = 8, RITE_TURNS = 30;

export const tributePrice = (state) => 60 + state.turn * 5;

const realms = (state) => Object.values(state.nations).filter((n) => n.alive !== false);
const landOf = (state) => {
  const land = {};
  for (const p of state.map.provinces) if (p.ownerId) land[p.ownerId] = (land[p.ownerId] || 0) + 1;
  return land;
};
const homesOf = (state, clan) => state.wilds.lairs.filter((l) => l.clan === clan.id && isActive(state, l));
const tell = (W, nationId, text, tileId, raid = 'power') => W.H.addEvent('conquest', text, { nationId, raid, ...(tileId != null && { provinceId: tileId }) });

/** Whether it is time for the next deed, `gap` turns after the last. */
function due(state, clan, gap, first = gap) {
  const deed = (clan.deed ??= {});
  deed.next ??= state.turn + first;
  if (state.turn < deed.next) return false;
  deed.next = state.turn + gap;
  return true;
}

// --- The dead -----------------------------------------------------------------

function raiseTheFallen({ W, clan, hold, home, T }) {
  const { state } = W, deed = (clan.deed ??= {}), line = hold.garrison.find((g) => g.unitId === 'shroud_skeleton');
  let risen = 0;
  for (const tile of state.map.provinces) {
    if (!(tile.corpses >= 4) || chebyshev(tile, hold) > RISE_REACH) continue;
    const taken = Math.min(40, tile.corpses);
    tile.corpses -= taken;
    risen += Math.round(taken / 2);
  }
  risen = Math.min(risen, RISEN_MOST - (line?.count || 0));
  if (risen <= 0) return;
  if (line) line.count += risen;
  else hold.garrison.push({ unitId: 'shroud_skeleton', count: risen });
  home.base = Math.max(home.base, guardsPower(hold));
  home.pop = Math.min(1, home.pop + .1);
  const before = Math.floor((deed.risen || 0) / 40);
  deed.risen = (deed.risen || 0) + risen;
  if (Math.floor(deed.risen / 40) > before) T.announce(W, 'conquest', `${clan.lord} has raised ${deed.risen} of the fallen so far. Every battle near that hold makes it stronger.`, hold);
}

// --- The dragon ---------------------------------------------------------------

function demandGold({ W, clan, hold }) {
  const { state } = W;
  if (!due(state, clan, 5, TRIBUTE_FROM) || !lordHome(state, clan)) return;
  const { deed } = clan, seat = (n) => state.map.provinces[n.capitalProvinceId];
  const order = realms(state).filter((n) => !hasTruce(state, clan.id, n.id)).sort((a, b) => chebyshev(seat(a), hold) - chebyshev(seat(b), hold) || (a.id < b.id ? -1 : 1));
  if (!order.length) return;
  // Nearest first, and everyone once before anyone twice.
  let nation = order.find((n) => !deed.asked?.includes(n.id));
  if (!nation) [nation, deed.asked] = [order[0], []];
  (deed.asked ??= []).push(nation.id);
  const gold = tributePrice(state);
  if (nation.isPlayer) {
    (nation.talks ??= []).push({ id: `talk_${nation.id}_${state.turn}_tribute`, turn: state.turn, kind: 'tribute', clanId: clan.id, tileId: clan.homeId, gold });
    tell(W, nation.id, `${clan.lord} demands ${gold} gold. If we refuse, it will burn our land.`, clan.homeId);
  } else if (nation.gold >= gold * 2) {
    nation.gold -= gold;
    clan.truce[nation.id] = state.turn + TRIBUTE_TURNS;
    W.H.addEvent('conquest', `${nation.name} paid ${clan.lord} ${gold} gold to be left alone.`, {});
  } else {
    setQuarry(state, clan, nation.id);
    W.H.addEvent('conquest', `${nation.name} would not pay ${clan.lord}. Its lands will burn for it.`, {});
  }
}

// --- Hell gates and the wildwood ----------------------------------------------

function spreadBlight({ W, clan, hold }) {
  const { state } = W, { provinces } = state.map, deed = (clan.deed ??= {}), kind = BLIGHT[clan.kind], fire = kind === 'fire';
  if (!deed.tiles) {
    deed.tiles = [hold.id];
    hold.blight = kind;
  }
  if (state.turn >= 3) for (let i = 0; i < 1 + state.turn % 2; i++) {
    let next = null, least = Infinity;
    for (const id of deed.tiles) for (const n of provinces[id].neighbors) {
      const p = provinces[n], far = Math.hypot(p.col - hold.col, p.row - hold.row) + (n * 7919 % 13) / 9;
      if (p.blight || isWater(p) || !p.passable || W.walls.has(n) || nearestCapital(p, W.capitals) < 2 || chebyshev(p, hold) > BLIGHT_REACH[clan.kind] || far >= least) continue;
      next = p;
      least = far;
    }
    if (!next) break;
    next.blight = kind;
    deed.tiles.push(next.id);
  }
  const land = {};
  for (const id of deed.tiles) {
    const p = provinces[id];
    if (!p.ownerId) continue;
    (land[p.ownerId] ??= []).push(p);
    if (fire) p.pillagedUntil = Math.max(p.pillagedUntil || 0, state.turn + 2);
  }
  deed.told ??= {};
  for (const [nationId, tiles] of Object.entries(land)) {
    if (tiles.length < (deed.told[nationId] ? deed.told[nationId] + 5 : 1)) continue;
    deed.told[nationId] = tiles.length;
    const n = tiles.length === 1 ? tiles[0].name : `${tiles.length} of our tiles`;
    tell(W, nationId, fire ? `The burned land around ${clan.lord} has reached ${n}. It pays nothing until the hell gate is closed.`
      : `${shortName(clan)}’s wildwood has grown over ${n}. Armies that stop there will lose men.`, tiles.at(-1).id);
  }
  if (fire) return;
  loseMenToTheWood(W, clan);
  const [most] = Object.entries(land).sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));
  if (most && state.turn >= QUARRY_FROM && due(state, clan, 8, 0)) setQuarry(state, clan, most[0], 8);
}

function loseMenToTheWood(W, clan) {
  const { state } = W;
  for (const [id, hosts] of W.hosts) {
    const tile = state.map.provinces[id];
    if (tile.blight !== 'thorn') continue;
    for (const army of hosts) {
      const nation = state.nations[army.nationId];
      if (!army.alive || FACTIONS_BY_ID[nation.factionId]?.id === 'thorn' || hasTruce(state, clan.id, nation.id)) continue;
      let lost = 0;
      for (const s of army.squads) {
        const part = Math.min(s.count - 1, Math.max(1, Math.round(s.count * .04)));
        if (part <= 0) continue;
        s.count -= part;
        lost += part;
      }
      if (lost) tell(W, nation.id, `${army.name} lost ${lost} ${lost === 1 ? 'soldier' : 'soldiers'} to the wildwood at ${tile.name}.`, id);
    }
  }
}

/** With the lord gone the land comes back, a third of it each turn. */
function heal(state, clan) {
  const { provinces } = state.map, tiles = clan.deed.tiles, left = Math.floor(tiles.length * .66);
  for (const id of tiles.slice(left)) delete provinces[id].blight;
  if (left) clan.deed.tiles = tiles.slice(0, left);
  else delete clan.deed.tiles;
}

// --- The horde ----------------------------------------------------------------

function moveCamp({ W, clan, hold, home, rng, T }) {
  const { state } = W, { provinces, grid } = state.map;
  if (hold.poi || !lordHome(state, clan) || !due(state, clan, 5, 6)) return;
  // He has fed on the realms beside him, so he looks to the richest one further off.
  const prey = realms(state).filter((n) => !hasTruce(state, clan.id, n.id) && chebyshev(provinces[n.capitalProvinceId], hold) >= 11).sort((a, b) => b.gold - a.gold || (a.id < b.id ? -1 : 1))[0], goal = prey && provinces[prey.capitalProvinceId];
  if (!goal) return;
  const far = Math.max(1, chebyshev(goal, hold)), step = Math.min(8, Math.max(0, far - 8));
  const toward = provinces[grid[Math.round(hold.row + (goal.row - hold.row) * step / far)]?.[Math.round(hold.col + (goal.col - hold.col) * step / far)]];
  const to = step >= 3 && toward && findHomeGround(state, getIndependent(clan.kind), toward, 6, rng, { gap: 3 });
  if (!to || to.id === hold.id) return;
  // The outlying tents go with them, and the ground they stood on is free again.
  for (const p of provinces) if (p.clan === clan.id && !state.wilds.lairs.some((l) => l.id === p.id && l.id !== hold.id)) {
    if (p !== hold) Object.assign(p, { garrison: [], people: null });
    delete p.clan;
  }
  Object.assign(to, { garrison: hold.garrison, people: hold.people, clan: clan.id });
  Object.assign(hold, { garrison: [], people: null });
  state.wilds.lairs = state.wilds.lairs.filter((l) => l === home || l.id !== to.id);
  for (const b of state.warbands) if (b.lairId === home.id) b.lairId = to.id;
  Object.assign(home, { id: to.id, since: state.turn });
  clan.homeId = to.id;
  clan.deed.prey = prey.id;
  T.announce(W, 'conquest', `${clan.lord} has struck camp and moved ${T.quarter(state, to)}, towards ${prey.name}.`, to);
}

// --- Nests, camps and garrisons that join -------------------------------------

function foundNest({ W, clan, hold, home, rng, T }) {
  const { state } = W, nests = homesOf(state, clan);
  if (!due(state, clan, 4) || nests.length >= NESTS) return;
  const from = state.map.provinces[rng.pick(nests).id] || hold;
  const ground = findHomeGround(state, getIndependent(clan.kind), from, 9, rng, { gap: 3 });
  if (!ground) return;
  const nest = T.makeHome(state, ground, clan.kind, { ...(home.people && { people: home.people }), pop: .5, next: state.turn + 4 });
  if (!home.people) delete nest.people;
  Object.assign(nest, { name: whoIs(nest).home, look: whoIs(nest).look });
  T.guardHome(state, nest, 300);
  nest.clan = ground.clan = clan.id;
  ground.people.name = clanMen(clan);
  T.announce(W, 'conquest', `${clan.lord} has founded a new nest in the ${T.quarter(state, ground)}. That makes ${nests.length + 1}.`, ground);
}

function winCamps({ W, clan, hold, T }) {
  const { state } = W, { provinces } = state.map;
  if (!due(state, clan, 6) || homesOf(state, clan).length > CAMPS) return;
  const camp = state.wilds.lairs.filter((l) => isActive(state, l) && !l.clan && ['brigands', 'goblins', 'barbarians', 'nomads'].includes(l.kind) && chebyshev(provinces[l.id], hold) <= 13)
    .sort((a, b) => chebyshev(provinces[a.id], hold) - chebyshev(provinces[b.id], hold) || a.id - b.id)[0];
  if (!camp) return;
  const tile = provinces[camp.id], who = tile.people?.name || whoIs(camp).home;
  camp.clan = tile.clan = clan.id;
  camp.next = Math.min(camp.next, state.turn + 2);
  if (tile.people) tile.people.name = clanMen(clan);
  for (const b of state.warbands) if (b.alive && b.lairId === camp.id) enlist(state, b, clan, false);
  T.announce(W, 'conquest', `${who} have sworn themselves to ${clan.lord}.`, tile);
}

function claimPost({ W, clan, hold, T }) {
  const { state } = W, { provinces } = state.map;
  if (!due(state, clan, 5) || provinces.filter((p) => p.clan === clan.id && p.poi && p.id !== hold.id).length >= POSTS) return;
  const lairs = new Set(state.wilds.lairs.filter((l) => isActive(state, l) && l.kind !== 'empire').map((l) => l.id));
  const post = provinces.filter((p) => p.poi && !p.ownerId && !p.clan && p.garrison?.length && !lairs.has(p.id) && (p.structureAnchorId == null || p.structureAnchorId === p.id) &&
    chebyshev(p, hold) <= 11 && nearestCapital(p, W.capitals) >= 5).sort((a, b) => chebyshev(a, hold) - chebyshev(b, hold) || a.id - b.id)[0];
  if (!post) return;
  post.garrison = T.lineUp(whoIs(clan), state.turn, Math.max(320, guardsPower(post) * 1.15), null, post.id);
  post.people = { id: clan.kind, name: clanMen(clan) };
  post.clan = clan.id;
  const home = getHome(state, post.id);
  if (isActive(state, home)) home.clan = clan.id;
  T.announce(W, 'conquest', `${post.name} has opened its gates to ${clan.lord} and the Old Empire.`, post);
}

// --- Raids from the sea -------------------------------------------------------

function landRaiders({ W, clan, home, rng, T }) {
  const { state } = W, { provinces } = state.map, K = getIndependent(clan.kind);
  if (!due(state, clan, 5, 7)) return;
  const beach = (tile) => tile.neighbors.map((id) => provinces[id]).find((p) => W.sea[p.id] <= 1 && canRest(W, p.id, K, true));
  const coast = provinces.filter((p) => p.ownerId && p.poi && W.sea[p.id] <= 2 && !W.hosts.has(p.id) && !W.walls.has(p.id) && !W.shunned.has(p.id) &&
    p.id !== state.nations[p.ownerId]?.capitalProvinceId && !hasTruce(state, clan.id, p.ownerId) && beach(p));
  // Every realm with a coast is as likely as any other to be next.
  const owners = [...new Set(coast.map((p) => p.ownerId))].filter((id) => id !== clan.deed.last);
  if (!owners.length) return;
  const owner = rng.pick(owners), target = rng.pick(coast.filter((p) => p.ownerId === owner)), spot = beach(target);
  const band = T.raiseBand(state, home, rng, spot.id, { size: 1.1 });
  enlist(state, band, clan, false);
  Object.assign(band, { quarry: owner, angry: true, landed: true, order: { type: 'raid', targetId: target.id } });
  W.bandAt.set(spot.id, band);
  clan.deed.last = owner;
  tell(W, owner, `Black sails off ${target.name}. ${band.name} have landed at ${spot.name}.`, spot.id);
}

// --- Marches ------------------------------------------------------------------

function judge({ W, clan, T }) {
  const { state } = W;
  if (state.turn < QUARRY_FROM || !due(state, clan, 8, 0)) return;
  const land = landOf(state), [largest] = realms(state).filter((n) => !hasTruce(state, clan.id, n.id)).sort((a, b) => (land[b.id] || 0) - (land[a.id] || 0) || (a.id < b.id ? -1 : 1));
  if (!largest) return;
  setQuarry(state, clan, largest.id, 8);
  if (clan.deed.judged === largest.id) return;
  clan.deed.judged = largest.id;
  T.announce(W, 'conquest', `${clan.lord} has weighed the realms and found ${largest.name} too large. The host is marching.`);
}

function breakWalls({ W, clan, hold, T }) {
  const { state } = W, { provinces } = state.map;
  if (state.turn < QUARRY_FROM || !due(state, clan, 7, 0)) return;
  const fort = provinces.filter((p) => p.ownerId && p.fortHp > 0 && p.id !== state.nations[p.ownerId]?.capitalProvinceId && !hasTruce(state, clan.id, p.ownerId))
    .sort((a, b) => chebyshev(a, hold) - chebyshev(b, hold) || a.id - b.id)[0];
  if (!fort) return;
  setQuarry(state, clan, fort.ownerId, 7);
  if (clan.deed.fort === fort.id) return;
  clan.deed.fort = fort.id;
  T.announce(W, 'conquest', `${clan.lord} means to pull down the walls of ${fort.name}.`, fort);
}

// --- The rite -----------------------------------------------------------------

function prepareRite({ W, clan, hold, home, T }) {
  const { state } = W, deed = (clan.deed ??= {}), before = (deed.rite ??= state.turn + RITE_TURNS) - state.turn + 1;
  if (home.captives) {
    deed.rite -= home.captives * 2;
    home.captives = 0;
  }
  const left = deed.rite - state.turn;
  if (left > 0) {
    const mark = [10, 5].find((n) => left <= n && before > n);
    if (mark) T.announce(W, 'magic', `The rite of ${clan.lord} will be finished in ${left} turns. Then a hell gate will open.`, hold);
    return;
  }
  const gate = getIndependent('infernals');
  delete home.people;
  delete clan.people;
  Object.assign(home, { kind: 'infernals', look: gate.look, captives: 0, pop: .8, since: state.turn, next: state.turn + 1 });
  Object.assign(clan, { kind: 'infernals', noun: gate.noun, deed: {} });
  hold.garrison.push(...T.lineUp(gate, state.turn, 900));
  if (hold.people) hold.people.id = 'infernals';
  home.base = guardsPower(hold);
  T.announce(W, 'magic', `The rite is done. ${clan.lord} has opened a hell gate in the ${T.quarter(state, hold)}, and the land around it is burning.`, hold);
}

const DEEDS = { dead: raiseTheFallen, dragon: demandGold, infernals: spreadBlight, fae: spreadBlight, nomads: moveCamp, goblins: foundNest, barbarians: winCamps, empire: claimPost,
  pirates: landRaiders, celestials: judge, giants: breakWalls, cultists: prepareRite };

/** One turn for every great power. `T` holds the tools of wilds.js. */
export function greatDeeds(W, rng, T) {
  const { state } = W;
  for (const clan of state.wilds.clans || []) {
    if (!clan.special) continue;
    const hold = clan.homeId != null ? state.map.provinces[clan.homeId] : null, home = hold && getHome(state, hold.id);
    if (clan.alive && home && isActive(state, home)) DEEDS[clan.kind]?.({ W, clan, hold, home, rng, T });
    else if (clan.deed?.tiles) heal(state, clan);
  }
}

/** Where a great power stands with its plans, in a line, or null. */
export function deedNote(state, clan) {
  const deed = clan.deed || {}, me = state.playerNationId, hunted = quarryOf(state, clan), soon = Math.max(1, (deed.next || 0) - state.turn);
  const turns = (n) => `${n} turn${n === 1 ? '' : 's'}`;
  const prey = hunted && (hunted === me ? 'Marching on us now.' : `Marching on ${state.nations[hunted].name} now.`);
  switch (clan.kind) {
    case 'dead': return deed.risen ? `${deed.risen} raised so far.` : null;
    case 'dragon': return hunted ? (hunted === me ? 'Burning our land now.' : `Burning the land of ${state.nations[hunted].name} now.`) : null;
    case 'infernals': case 'fae': return [deed.tiles && `${deed.tiles.length} tiles so far.`, prey].filter(Boolean).join(' ') || null;
    case 'nomads': return deed.next ? `The camp may move again in ${turns(soon)}.` : null;
    case 'goblins': { const n = homesOf(state, clan).length; return `${n} nest${n === 1 ? '' : 's'} so far.`; }
    case 'barbarians': { const n = homesOf(state, clan).length - 1; return n > 0 ? `${n} camp${n === 1 ? ' has' : 's have'} joined so far.` : null; }
    case 'empire': { const n = state.map.provinces.filter((p) => p.clan === clan.id && p.poi && p.id !== clan.homeId).length; return n ? `${n} place${n === 1 ? ' has' : 's have'} gone over so far.` : null; }
    case 'cultists': return deed.rite ? `The rite will be done in ${turns(Math.max(1, deed.rite - state.turn))}.` : null;
    default: return prey || null;
  }
}

/** Whether a living great power still holds a piece of ground under its spell. */
export const blightLord = (state, tileId) => state.wilds?.clans?.find((c) => c.deed?.tiles?.includes(tileId) && livingClan(state, c.id)) || null;
