// How the independents think: what a band wants, where it goes, whom it fights.
//
// Homes, populations and world events live in wilds.js. gameState.js resolves the
// battles and hands in the helpers (`H`) that touch nations.
import { getUnitDef } from '../data/units.js';
import { getIndependent, homelands, whoIs } from '../data/independents.js';
import { floodGrid, fortGround, tileMoveCost } from './grid.js';
import { getSeasonForTurn, getUnitPower } from './gameState.js';
import { militiaPower } from './militia.js';
import { inSight, tileSight, VISIBLE } from './vision.js';
import { hasTruce, livingClan, returnLord, settleClan } from './warlords.js';

export const DEFAULT_WILDS = 'wild';

// first: earliest raid; quiet: no threat to land around capitals before this turn;
// odds: strength over the defenders a band wants before it attacks; breed: how fast
// populations grow; dens: how strongly open homes are held.
export const WILDS_LEVELS = {
  calm: { first: 9, gap: [8, 11], quiet: 15, bands: .5, spare: 0, lairs: 1.2, size: .7, growth: .03,
    odds: 1.35, waste: 2, forts: Infinity, capitals: Infinity, guards: 0, breed: .7, dens: .8 },
  wild: { first: 2, gap: [4, 6], quiet: 3, bands: 1.4, spare: 2, lairs: 2.6, size: 1.2, growth: .05,
    odds: 1.1, waste: 3, forts: 20, capitals: 30, guards: .35, breed: 1, dens: 1 },
  savage: { first: 2, gap: [3, 5], quiet: 2, bands: 2, spare: 3, lairs: 3.2, size: 1.55, growth: .065,
    odds: 1, waste: 4, forts: 14, capitals: 22, guards: .7, breed: 1.3, dens: 1.3 },
};

// Share of its people a home sends out with a band, and gets back if the band returns whole.
export const BAND_COST = .35;
const KIN_CALL = 3; // tiles from which kin answer a call to march together
// Independents leave each other's towns alone until the kingdoms have found their feet.
const STORMS_FROM = 7, STORMS_PER_TURN = 3, WATCHED_FEUDS = 2;

export const chebyshev = (a, b) => Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row));
export const heads = band => band.squads.reduce((n, s) => n + s.count, band.commanderUnitId ? 1 : 0);
export const levelOf = state => WILDS_LEVELS[state.wilds?.level] || WILDS_LEVELS[DEFAULT_WILDS];
export const getHome = (state, id) => state.wilds.lairs.find(l => l.id === id);
export const isActive = (state, home) => Boolean(home) && !home.cleared && !state.map.provinces[home.id].ownerId;
export const isWater = tile => Boolean(tile.isSea) || tile.terrain === 'ocean';
export const isWinter = state => getSeasonForTurn(state.turn).name === 'Ash Winter';

export function capitalTiles(state) {
  return Object.values(state.nations).filter(n => n.alive !== false)
    .map(n => state.map.provinces[n.capitalProvinceId]).filter(Boolean);
}

export const nearestCapital = (tile, capitals) => capitals.reduce((d, c) => Math.min(d, chebyshev(tile, c)), 99);
export const unitsPower = units => units.reduce((sum, s) => sum + getUnitPower(s.unitId) * s.count, 0);

export function getBandPower(band) {
  return Math.round(unitsPower(band.squads) + (band.commanderUnitId ? getUnitPower(band.commanderUnitId) : 0));
}

export function bandsOn(state, tileId) {
  return (state.warbands || []).filter(b => b.alive && b.provinceId === tileId);
}

/** Whether this band attacks the nation's land and hosts on sight. */
export function isThreat(state, band, nationId) {
  if (hasTruce(state, band.clan, nationId)) return false;
  return getIndependent(band.kind).mood === 'hostile' || Boolean(band.angry) ||
    (state.wilds?.grudges?.[band.kind]?.[nationId] || 0) > state.turn;
}

/** A wronged people hunts the nation that wronged it. Returns true if the quarrel is new. */
export function offend(state, kind, nationId, turns = 12) {
  if (!nationId || getIndependent(kind).mood !== 'watchful') return false;
  const grudges = (state.wilds.grudges ??= {})[kind] ??= {};
  const fresh = (grudges[nationId] || 0) <= state.turn;
  grudges[nationId] = state.turn + turns;
  return fresh;
}

const grudgesOf = (state, kind) => Object.entries(state.wilds.grudges?.[kind] || {})
  .filter(([, until]) => until > state.turn).map(([id]) => id);

const measured = new WeakMap();
/** Steps from every tile to open water (`sea`) and to dry land (`land`), capped at 9. */
export function shoreDistances(map) {
  if (measured.has(map)) return measured.get(map);
  const spread = test => {
    const distance = new Uint8Array(map.provinces.length).fill(9);
    let ring = map.provinces.filter(test);
    for (const p of ring) distance[p.id] = 0;
    for (let d = 1; d < 9 && ring.length; d++) {
      const next = [];
      for (const p of ring) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const id = map.grid[p.row + dy]?.[p.col + dx];
        if (id === undefined || distance[id] !== 9) continue;
        distance[id] = d;
        next.push(map.provinces[id]);
      }
      ring = next;
    }
    return distance;
  };
  const shores = { sea: spread(isWater), land: spread(p => !isWater(p)) };
  measured.set(map, shores);
  return shores;
}

// ---------------------------------------------------------------------------
// The world as the bands find it this turn
// ---------------------------------------------------------------------------

function surveyHosts(state, H) {
  const hosts = new Map(), power = new Map(), danger = new Map();
  for (const a of state.armies) {
    if (!a.alive || a.hidden || a.stance === 'hide') continue;
    if (!hosts.has(a.provinceId)) hosts.set(a.provinceId, []);
    hosts.get(a.provinceId).push(a);
    power.set(a.provinceId, (power.get(a.provinceId) || 0) + H.getArmyPower(a, state.nations[a.nationId]));
  }
  // Strength of everyone who could join a fight on or beside a tile.
  const { grid, provinces } = state.map;
  for (const [id, strength] of power) {
    const t = provinces[id];
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const near = grid[t.row + dy]?.[t.col + dx];
      if (near !== undefined) danger.set(near, (danger.get(near) || 0) + strength);
    }
  }
  return { hosts, power, danger };
}

export function survey(state, H) {
  const { provinces } = state.map, capitals = capitalTiles(state);
  return {
    state, H, capitals,
    bandAt: new Map(state.warbands.filter(b => b.alive).map(b => [b.provinceId, b])),
    walls: new Set(provinces.filter(p => p.ownerId && p.fortHp > 0).map(p => p.id)),
    fortGround: fortGround(state.map),
    guards: new Map(provinces.filter(p => p.ownerId && p.militia).map(p => [p.id, militiaPower(p)])),
    owned: new Set(provinces.filter(p => p.ownerId).map(p => p.id)),
    // Early on, bands keep clear of the land around every capital.
    shunned: new Set(state.turn < levelOf(state).quiet
      ? provinces.filter(p => nearestCapital(p, capitals) <= 4).map(p => p.id) : []),
    sea: shoreDistances(state.map).sea, winter: isWinter(state), wasted: new Map(), storms: 0, clashes: 0,
    ...surveyHosts(state, H),
  };
}

/** Everything that would have to be beaten to stand on a tile: hosts and the local guard. */
const defence = (W, id) => (W.power.get(id) || 0) + (W.guards.get(id) || 0);

/** Ground a band may stop on. Hosts must be able to reach it, except out at sea. */
export function canRest(W, id, K = null, trespass = true) {
  const p = W.state.map.provinces[id];
  if (isWater(p) ? !K?.caps?.sea : !p.passable) return false;
  return !W.hosts.has(id) && !W.guards.has(id) && !W.bandAt.has(id) && !W.walls.has(id) && !W.shunned.has(id) &&
    (p.ownerId ? trespass : !p.garrison?.length) && W.sea[id] <= (K?.inland ?? 9);
}

const isCapital = (state, tile) => state.nations[tile.ownerId]?.capitalProvinceId === tile.id;

function canBesiege(state, tile, power, band) {
  const L = levelOf(state);
  return isCapital(state, tile) ? state.turn >= L.capitals && power >= 2100 : band.kind === 'giants' && band.quarry ? state.turn >= 14 && power >= 1000 : state.turn >= L.forts && power >= 1250;
}

// ---------------------------------------------------------------------------
// Pieces on the board
// ---------------------------------------------------------------------------

export function enter(W, band, id) {
  if (W.bandAt.get(band.provinceId) === band) W.bandAt.delete(band.provinceId);
  band.provinceId = id;
  W.bandAt.set(id, band);
}

/** Take a band off the map. One that comes home swells its people again, with whatever it carried. */
export function retire(W, band, cameHome = false) {
  if (band.gone) return;
  const { state } = W, home = getHome(state, band.lairId), slain = !band.alive;
  Object.assign(band, { alive: false, gone: true });
  if (W.bandAt.get(band.provinceId) === band) W.bandAt.delete(band.provinceId);
  const lost = band.lord && returnLord(state, band);
  if (lost) W.H.lordFell(lost, state.map.provinces[band.provinceId]);
  if (!isActive(state, home)) return;
  // The dead at home are missed: a people that keeps losing its bands dies out.
  if (slain && home.clan) home.pop = Math.max(.1, home.pop - .12);
  else if (slain) cull(state, home, .12);
  if (!cameHome) return;
  const back = Math.min(1, getBandPower(band) / Math.max(1, band.startPower || 1));
  home.pop = Math.min(1, home.pop + (home.clan ? .2 : BAND_COST) * back + (band.captives || 0) * .2);
  if (band.captives) home.captives = (home.captives || 0) + band.captives;
  const tile = state.map.provinces[home.id];
  if (band.commanderUnitId && getIndependent(band.kind).solitary && !tile.garrison.some(g => g.unitId === band.commanderUnitId)) {
    tile.garrison.unshift({ unitId: band.commanderUnitId, count: 1 });
  }
}

export function fallBack(W, band) {
  const { state } = W, K = getIndependent(band.kind), { provinces } = state.map;
  const home = provinces[band.lairId];
  const { cost } = floodGrid(state.map, band.provinceId, { budget: 3, caps: K.caps });
  const spot = provinces.filter(p => p.id !== band.provinceId && Number.isFinite(cost[p.id]) && canRest(W, p.id, K))
    .sort((a, b) => cost[a.id] - cost[b.id] || chebyshev(a, home) - chebyshev(b, home) || a.id - b.id)[0];
  if (spot) enter(W, band, spot.id);
  band.order = { type: 'home', targetId: band.lairId };
  band.raids = 0;
  band.hidden = false;
  return Boolean(spot);
}

function routeTo(flood, start, goal) {
  const path = [];
  for (let id = goal; id !== start; id = flood.prev[id]) {
    if (id < 0) return [];
    path.push(id);
  }
  return path.reverse();
}

export function ruinHome(state, home, nationId = null) {
  Object.assign(home, { cleared: true, clearedAt: state.turn, pop: 0 });
  if (nationId) offend(state, home.kind, nationId);
}

/** Thin out a population. The last of them leave an empty den behind. */
export function cull(state, home, part) {
  home.pop = Math.max(0, home.pop - part);
  if (home.pop > .04 || state.warbands.some(b => b.alive && b.lairId === home.id)) return false;
  ruinHome(state, home);
  home.left = true;
  Object.assign(state.map.provinces[home.id], { garrison: [], people: null });
  state.wilds.stats.extinct = (state.wilds.stats.extinct || 0) + 1;
  return true;
}

/** The band moves in: it becomes the garrison, and the place sends out bands of its own. */
export function settleSite(W, band, tile) {
  const { state } = W, K = whoIs(band);
  // A lord who still has his hold goes back there and leaves his men in charge.
  const lordStays = band.lord && !isActive(state, getHome(state, livingClan(state, band.clan)?.homeId));
  const line = [...(band.commanderUnitId && (!band.lord || lordStays) ? [{ unitId: band.commanderUnitId, count: 1 }] : []), ...band.squads];
  tile.garrison = isWater(tile) ? [] : line.filter(s => s.count > 0).map(s => ({ unitId: s.unitId, count: s.count }));
  tile.people = isWater(tile) ? null : { id: band.people || band.kind, name: band.name };
  state.wilds.lairs = state.wilds.lairs.filter(l => l.id !== tile.id);
  const home = {
    id: tile.id, kind: band.kind, ...(band.people && { people: band.people }), name: tile.poi ? tile.name : K.home, look: K.look, since: state.turn, cleared: false,
    pop: Math.max(.35, band.carry || 0), base: isWater(tile) ? 0 : getBandPower(band),
    next: state.turn + levelOf(state).gap[1] + 2, taken: Boolean(tile.poi),
  };
  if (band.element) home.element = band.element;
  state.wilds.lairs.push(home);
  delete tile.clan;
  if (band.clan) settleClan(state, band, home, tile);
  // Homeless kin gather round the new fire.
  for (const b of state.warbands) {
    if (b.alive && b !== band && b.kind === band.kind && !isActive(state, getHome(state, b.lairId))) b.lairId = tile.id;
  }
  retire(W, band);
  return home;
}

function foundHome(W, band, tile) {
  const home = settleSite(W, band, tile);
  home.taken = false;
  W.state.wilds.stats.founded = (W.state.wilds.stats.founded || 0) + 1;
  if (tileSight(W.state, tile.id) === VISIBLE) {
    W.H.addEvent('conquest', `${band.name} have settled near ${tile.name}.`, { nationId: W.state.playerNationId, provinceId: tile.id });
  }
}

// ---------------------------------------------------------------------------
// Fighting
// ---------------------------------------------------------------------------

export function* fightHosts(W, band, tile, bandAttacks) {
  const { state, H, hosts } = W;
  const byNation = new Map();
  for (const a of hosts.get(tile.id) || []) if (a.alive && a.provinceId === tile.id) {
    if (!byNation.has(a.nationId)) byNation.set(a.nationId, []);
    byNation.get(a.nationId).push(a);
  }
  if (W.guards.has(tile.id) && tile.ownerId && !byNation.has(tile.ownerId)) byNation.set(tile.ownerId, []);
  let won = true;
  band.hidden = false;
  for (const [nationId, armies] of byNation) {
    won = yield* H.fightBand({ band, nationId, armies, tile, bandAttacks });
    if (!won) break;
  }
  Object.assign(W, surveyHosts(state, H));
  if (tile.militia) W.guards.set(tile.id, militiaPower(tile));
  else W.guards.delete(tile.id);
  return won && band.alive;
}

const isLiving = kind => !['dead', 'hell', 'spirit'].includes(getIndependent(kind).side);

/** Two bands of independents meet. Returns true if the attacker holds the field. */
function clash(W, band, rival) {
  const { state, H } = W, ground = state.map.provinces[rival.provinceId], before = heads(rival);
  const staged = W.clashes < WATCHED_FEUDS && inSight(state, ground.id);
  if (staged) W.clashes++;
  state.wilds.stats.feuds = (state.wilds.stats.feuds || 0) + 1;
  band.hidden = rival.hidden = false;
  const attackerWon = H.fightRivals({ band, rival, tile: ground, staged });
  if (!staged && isLiving(rival.kind)) ground.corpses = (ground.corpses || 0) + Math.round(before * .5);
  for (const b of [band, rival]) if (!b.alive) retire(W, b);
  const loser = attackerWon ? rival : band;
  if (loser.alive && !fallBack(W, loser)) retire(W, loser);
  if (attackerWon && band.alive && getIndependent(band.kind).captors && isLiving(rival.kind)) band.captives = Math.min(3, (band.captives || 0) + 1);
  return attackerWon && band.alive;
}

export const guardsPower = tile => unitsPower(tile.garrison || []);

/** Cut every line to `part`; leaders live or die with the last of their people. */
export function thin(units, part) {
  const line = units.map(s => ({ ...s, count: getUnitDef(s.unitId)?.isCommander ? s.count : Math.round(s.count * part) })).filter(s => s.count > 0);
  return line.some(s => !getUnitDef(s.unitId)?.isCommander) ? line : [];
}

/** Independents storm a place no nation owns. Told in a line; no one was there to draw it up. */
function stormSite(W, band, tile, rng) {
  const { state, H } = W, K = getIndependent(band.kind), home = getHome(state, tile.id);
  const power = getBandPower(band), defence = Math.max(1, guardsPower(tile) * 1.15);
  const luck = .85 + rng.next() * .3, victims = tile.garrison.reduce((n, g) => n + g.count, 0);
  const told = tileSight(state, tile.id) === VISIBLE;
  const tell = text => { if (told) H.addEvent('conquest', text, { nationId: state.playerNationId, provinceId: tile.id }); };
  W.storms++;
  state.wilds.stats.storms = (state.wilds.stats.storms || 0) + 1;
  tile.corpses = (tile.corpses || 0) + Math.round(Math.min(victims, heads(band)) * .5);
  band.raids--;
  if (power * luck < defence) {
    band.squads = thin(band.squads, .4);
    tile.garrison = thin(tile.garrison, Math.max(.5, 1 - (power / defence) ** 1.5 * .5));
    tell(`${band.name} were thrown back from ${tile.name}.`);
    if (!band.squads.length || !fallBack(W, band)) retire(W, band);
    return;
  }
  band.squads = thin(band.squads, Math.max(.4, 1 - (defence / power) ** 1.5 * .6));
  if (!band.squads.length) return retire(W, band);
  if (isActive(state, home)) ruinHome(state, home);
  const war = band.war === tile.id && state.wilds.feuds.find(f => f.a === tile.id || f.b === tile.id);
  if (war) war.fell = tile.id;
  if (K.captors) band.captives = Math.min(3, (band.captives || 0) + 1);
  // A warlord's men keep whatever they take, so a lord who wins his wars grows.
  if ((K.holds && tile.poi) || (war && band.clan)) {
    tell(`${band.name} took ${tile.name}. ${K.mood === 'hostile' ? 'Raiders will come from there now.' : 'It is under their guard.'}`);
    settleSite(W, band, tile);
    return;
  }
  // Those who hid in the cellars come back up when the raiders are gone.
  if (tile.poi) tile.guardBase ??= guardsPower(tile);
  tile.garrison = tile.poi ? thin(tile.garrison, .35) : [];
  if (!tile.garrison.length) tile.people = null;
  tell(`${band.name} sacked ${tile.name} and moved on.`);
  if (canRest(W, tile.id, K)) enter(W, band, tile.id);
  band.order = { type: 'prowl', targetId: null };
}

function seize(W, band, tile) {
  const { state, H } = W, wasCapital = isCapital(state, tile), fort = tile.fortMaxHp > 0 && Boolean(tile.spire);
  H.loseSite(tile, band);
  W.owned.delete(tile.id);
  state.wilds.stats[wasCapital ? 'capitalsTaken' : fort ? 'fortsTaken' : 'sitesTaken']++;
  // What the wilds take, they use: a captured site sends out raiders of its own.
  settleSite(W, band, tile);
}

function layWaste(W, band, tile) {
  const { state } = W, L = levelOf(state);
  if (!tile.ownerId || W.walls.has(tile.id) || isCapital(state, tile) || !isThreat(state, band, tile.ownerId)) return;
  const until = state.turn + L.waste;
  if ((tile.pillagedUntil || 0) >= until) return;
  const fresh = (tile.pillagedUntil || 0) <= state.turn;
  tile.pillagedUntil = until;
  if (!fresh) return;
  state.wilds.stats.wasted++;
  const key = `${band.id}|${tile.ownerId}`, loss = W.wasted.get(key);
  if (loss) loss.tiles.push(tile);
  else W.wasted.set(key, { band, nationId: tile.ownerId, tiles: [tile] });
}

const RUINED = 8; // turns in which a second sack finishes a place

/** A band stands in an undefended place. It takes the gold at once; those who hold land take the place next turn. */
function sack(W, band, tile) {
  const { state, H } = W, K = getIndependent(band.kind), keeps = K.holds && state.turn >= levelOf(state).quiet;
  const meta = { nationId: tile.ownerId, provinceId: tile.id, raid: 'sacked' };
  if (isCapital(state, tile) || W.walls.has(tile.id)) return;
  if (!keeps && tile.sackedAt && state.turn - tile.sackedAt <= RUINED && tile.sackedAt !== state.turn) {
    if (K.captors) band.captives = Math.min(3, (band.captives || 0) + 1);
    W.wasted.delete(`${band.id}|${tile.ownerId}`);
    H.loseSite(tile, band, true);
    W.owned.delete(tile.id);
    delete tile.sackedAt;
    band.order = { type: 'prowl', targetId: null };
    return;
  }
  const gold = H.rob(tile, band), until = state.turn + levelOf(state).waste;
  layWaste(W, band, tile);
  W.wasted.delete(`${band.id}|${tile.ownerId}`);
  tile.pillagedUntil = Math.max(tile.pillagedUntil || 0, until);
  tile.sackedAt = state.turn;
  state.wilds.stats.sacked = (state.wilds.stats.sacked || 0) + 1;
  const took = gold ? ` and carried off ${gold} gold` : '';
  H.addEvent('conquest', keeps
    ? `${band.name} overran ${tile.name}${took}. Drive them out this turn or they will keep it.`
    : `${band.name} sacked ${tile.name}${took}. It is still ours but pays nothing for ${levelOf(state).waste} turns. A second sack will empty it.`, meta);
  band.order = { type: 'sack', targetId: tile.id };
}

const CAMPED = 3; // turns a warlord stays outside a capital
/** A warlord too weak to storm a capital sits outside it and lives off its people until he is driven away. */
function harry(W, band, seat) {
  const { state, H } = W, days = (band.order.days || 0) + 1, nation = state.nations[seat.ownerId];
  const gold = H.rob(seat, band, Math.min(90, Math.round(20 + Math.max(0, nation?.gold || 0) * .12)));
  layWaste(W, band, state.map.provinces[band.provinceId]);
  W.wasted.delete(`${band.id}|${seat.ownerId}`);
  state.wilds.stats.harried = (state.wilds.stats.harried || 0) + 1;
  const took = gold ? ` and took ${days > 1 ? 'another ' : ''}${gold} gold from its people` : '';
  H.addEvent('conquest', days >= CAMPED ? `${band.name} broke camp outside ${seat.name}${took}. They are going home with the spoils.`
    : `${band.name} ${days > 1 ? 'are still' : 'have made camp'} outside ${seat.name}${took}. They will stay until someone drives them off.`,
  { nationId: seat.ownerId, provinceId: band.provinceId, raid: 'sacked' });
  if (days >= CAMPED) fallBack(W, band);
  else band.order = { type: 'harry', targetId: seat.id, camped: true, days };
}

/** A fallen fort that nobody means to keep: strip it, take people, go home. */
function plunder(W, band, K, fort) {
  if (K.captors) band.captives = Math.min(3, (band.captives || 0) + 1);
  fort.pillagedUntil = W.state.turn + levelOf(W.state).waste;
  W.state.wilds.stats.wasted++;
  W.H.addEvent('conquest', `${band.name} plundered ${fort.name} from cellar to roof and left it standing open.`, { nationId: fort.ownerId, provinceId: fort.id });
  fallBack(W, band);
}

function batter(W, band, fort) {
  const { H } = W, damage = 40 + heads(band) * (getIndependent(band.kind).wallHit || 7);
  H.setFortHp(fort, Math.max(0, fort.fortHp - damage));
  H.siegedThisTurn.add(fort.id);
  if (!fort.fortHp) W.walls.delete(fort.id);
  H.addEvent('battle', fort.fortHp ? `${band.name} batter the walls of ${fort.name} (${fort.fortHp} wall HP left).`
    : `${band.name} have broken the walls of ${fort.name}!`, { nationId: fort.ownerId, provinceId: fort.id });
}

// ---------------------------------------------------------------------------
// Choosing what to do
// ---------------------------------------------------------------------------

const OTHERS_REACH = 7; // how far a warlord's men go for a realm that is not his chosen victim
const DEFAULT_WANTS = { land: 1, rich: .5, site: 3, hosts: 4, corpses: 0 };

/** Land, settlements and hosts of the kingdoms. */
function* nationTargets(W, band, K, power, flood) {
  if (K.mood === 'wary') return;
  const { state } = W, L = levelOf(state), home = state.map.provinces[band.lairId];
  const quarrels = new Set(grudgesOf(state, band.kind)), angry = K.mood === 'hostile' || Boolean(band.angry);
  const raidReach = angry ? Math.max(K.range, K.mood === 'hostile' ? 0 : 12) : quarrels.size ? Math.max(8, K.range) : 0;
  const clan = livingClan(state, band.clan), sworn = id => clan && hasTruce(state, clan.id, id);
  const quarry = band.quarry && state.nations[band.quarry]?.alive !== false ? band.quarry : null;
  const guardReach = K.sea ? K.range : Math.min(K.range, 3), wants = K.wants || DEFAULT_WANTS;
  for (const tile of state.map.provinces) {
    const cost = flood.cost[tile.id];
    if (!Number.isFinite(cost) || W.shunned.has(tile.id) || W.sea[tile.id] > (K.inland ?? 9)) continue;
    const hosts = W.power.get(tile.id) || 0, held = defence(W, tile.id);
    if (!tile.ownerId && !hosts) continue;
    if (clan && (sworn(tile.ownerId) || W.hosts.get(tile.id)?.some(a => sworn(a.nationId)))) continue;
    const foe = angry || quarrels.has(tile.ownerId) || Boolean(W.hosts.get(tile.id)?.some(a => quarrels.has(a.nationId)));
    // Those who only guard their home strike at hosts nearby, and leave owned land alone. The sea knows no borders.
    if (chebyshev(tile, home) > (foe ? (quarry && quarry === tile.ownerId ? 99 : !clan ? raidReach : clan.near && clan.near !== tile.ownerId ? Math.min(OTHERS_REACH, raidReach) : Math.max(14, raidReach)) : guardReach) || (!foe && (!hosts || (tile.ownerId && !K.sea)))) continue;
    if (!hosts && !tile.poi && (tile.pillagedUntil || 0) > state.turn) continue;
    const walled = W.walls.has(tile.id);
    if (band.lord && clan?.near === tile.ownerId && isCapital(state, tile) && !canBesiege(state, tile, power, band)) {
      if ((W.danger.get(tile.id) || 0) < power * 2.5) yield { tile, cost, worth: 9, type: 'harry' };
      continue;
    }
    if (held * (walled ? 1.4 : 1) * L.odds >= power) continue;
    if (walled && tile.id === band.provinceId) continue;
    if (walled && !(foe && canBesiege(state, tile, power, band))) continue;
    if (band.hidden && (!hosts || cost > 4)) continue;
    const rich = (tile.goldIncome || 0) * .5 + (tile.ironIncome || 0) * .4;
    let worth = (tile.ownerId ? wants.land + rich * wants.rich + (tile.poi ? wants.site : 0) : 0) + (hosts ? wants.hosts : 0) +
      Math.min(4, (tile.corpses || 0) * wants.corpses) + (tile.id === band.lairId ? 5 : 0) + (foe ? 0 : 4);
    // A warlord has one victim in mind, and troubles others only when they are on his way.
    if (quarry) worth = quarry === tile.ownerId ? worth + 6 + (walled && band.kind === 'giants' ? 8 : 0) : worth * .25;
    else if (clan?.near && state.nations[clan.near]?.alive !== false) worth = clan.near === tile.ownerId ? worth + 5 : worth * .2;
    if ((W.danger.get(tile.id) || 0) - hosts > power * 1.3) worth *= .3;
    yield { tile, cost, worth, type: walled ? 'siege' : hosts ? 'hunt' : 'raid' };
  }
}

/** In a war between independents anything goes but a warlord's own hold: every realm keeps its enemy. */
const canBurn = (W, tile, power) => livingClan(W.state, tile.clan)?.homeId !== tile.id && Boolean(tile.garrison?.length) && !W.hosts.has(tile.id) && guardsPower(tile) * 1.1 < power;

function canStorm(W, tile, power) {
  return !livingClan(W.state, tile.clan) && W.state.turn >= STORMS_FROM && W.storms < STORMS_PER_TURN && !tile.spire && Boolean(tile.garrison?.length) &&
    nearestCapital(tile, W.capitals) >= 6 && guardsPower(tile) * 1.25 < power;
}

/** Other independents: bands to fight, dens to feed on, settlements to storm. */
function* wildTargets(W, band, K, power, flood) {
  if (K.mood === 'wary') return;
  const { state } = W, { provinces } = state.map, home = provinces[band.lairId];
  const reach = Math.max(5, K.range), hostile = K.mood === 'hostile', enemy = band.war != null && getHome(state, band.war);
  if (enemy && !band.hidden && isActive(state, enemy) && Number.isFinite(flood.cost[enemy.id]) && canBurn(W, provinces[enemy.id], power)) {
    yield { tile: provinces[enemy.id], cost: flood.cost[enemy.id], worth: 14, type: 'storm', war: true };
  }
  const near = tile => Number.isFinite(flood.cost[tile.id]) && chebyshev(tile, home) <= reach && W.sea[tile.id] <= (K.inland ?? 9);
  for (const rival of state.warbands) {
    if (!rival.alive || rival === band || rival.hidden || rival.kind === band.kind || W.shunned.has(rival.provinceId)) continue;
    const R = getIndependent(rival.kind), tile = provinces[rival.provinceId];
    const atWar = enemy && rival.lairId === enemy.id && Number.isFinite(flood.cost[tile.id]);
    const intruder = !hostile && R.mood === 'hostile' && chebyshev(tile, home) <= 2;
    if (!atWar && (!(K.foes.includes(R.side) || intruder) || !near(tile)) || getBandPower(rival) * 1.1 >= power) continue;
    yield { tile, cost: flood.cost[tile.id], worth: atWar ? 10 : hostile || R.side === 'game' ? 5 : 7, type: 'stalk', rival, war: atWar };
  }
  if (band.hidden) return;
  for (const den of state.wilds.lairs) {
    if (!isActive(state, den) || den.kind === band.kind) continue;
    const R = getIndependent(den.kind), tile = provinces[den.id];
    if (!K.foes.includes(R.side) || !near(tile)) continue;
    if (R.side === 'game') yield { tile, cost: flood.cost[tile.id], worth: 4, type: 'feed', den };
    else if (canStorm(W, tile, power)) yield { tile, cost: flood.cost[tile.id], worth: hostile ? 3.5 : 5, type: 'storm' };
  }
  if (!K.foes.includes('folk') || K.side === 'beast' || K.side === 'bug') return;
  for (const tile of provinces) {
    if (!tile.poi || tile.ownerId || !tile.garrison?.length || !near(tile) || isActive(state, getHome(state, tile.id))) continue;
    if (canStorm(W, tile, power)) yield { tile, cost: flood.cost[tile.id], worth: 3 + (tile.goldIncome || 0) * .3, type: 'storm' };
  }
}

function chooseTarget(W, band, K, power, flood, rng) {
  let best = null, bestScore = 0;
  const victim = band.quarry || livingClan(W.state, band.clan)?.near, hunting = victim && W.state.nations[victim]?.alive !== false && !hasTruce(W.state, band.clan, victim);
  for (const targets of [nationTargets, wildTargets]) for (const o of targets(W, band, K, power, flood)) {
    let score = o.worth / (o.cost + 4) * (.8 + rng.next() * .4);
    // The lord himself rides for one reason only.
    if (hunting && !o.war && o.tile.ownerId !== victim) score *= band.lord ? .1 : targets === wildTargets ? .4 : 1;
    if (band.order.targetId === o.tile.id) score *= 1.6;
    if (score > bestScore) { best = o; bestScore = score; }
  }
  return best;
}

const sworn = (K, R) => K.foes.includes(R.side) || R.foes.includes(K.side);

/** The nearest thing this band has to run from, if any. */
function terror(W, band, K, power) {
  const { state } = W, { provinces } = state.map, here = provinces[band.provinceId];
  const reach = K.mood === 'wary' ? 3 : 1, nerve = power * (K.mood === 'wary' ? .8 : 2.5);
  let worst = null, near = reach + 1;
  const fear = tile => {
    const d = chebyshev(tile, here);
    if (d < near) { worst = tile; near = d; }
  };
  for (const [id, strength] of W.power) if (strength > nerve) fear(provinces[id]);
  for (const o of state.warbands) {
    if (o !== band && o.alive && !o.hidden && sworn(K, getIndependent(o.kind)) && getBandPower(o) > nerve) fear(provinces[o.provinceId]);
  }
  return worst;
}

export const isHabitat = (K, tile) => K.sea ? isWater(tile) : K.terrain.includes(tile.terrain);

/** Unclaimed country where this kind could live, nearest first. A band or home given as `of` keeps to its own people's land. */
export function findHomeGround(state, K, from, reach, rng, { gap = 5, min = 0, of = null } = {}) {
  const lands = of && !K.sea ? homelands(of) : null;
  const { grid, provinces } = state.map, { sea, land } = shoreDistances(state.map), capitals = capitalTiles(state);
  const homes = state.wilds.lairs.filter(l => isActive(state, l)).map(l => provinces[l.id]);
  const nearOwned = tile => {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (provinces[grid[tile.row + dy]?.[tile.col + dx]]?.ownerId) return true;
    return false;
  };
  let best = null, bestScore = Infinity;
  for (const p of provinces) {
    const far = chebyshev(p, from);
    if (far > reach || far < min || p.ownerId || p.poi || p.spire || p.garrison?.length || !isHabitat(K, p) || (lands && !lands.includes(p.terrain))) continue;
    if (K.sea ? land[p.id] < 2 || land[p.id] > 4 : !p.passable || sea[p.id] > (K.inland ?? 9)) continue;
    if (nearestCapital(p, capitals) < 6 || homes.some(h => chebyshev(h, p) < gap) || nearOwned(p)) continue;
    const score = far + rng.next() * 5;
    if (score < bestScore) { best = p; bestScore = score; }
  }
  return best;
}

const hides = tile => tile.terrain === 'forest' || tile.terrain === 'swamp';

function wander(W, band, K, flood, rng, away = null) {
  const { state } = W, home = state.map.provinces[band.lairId];
  const spots = state.map.provinces.filter(p => Number.isFinite(flood.cost[p.id]) && p.id !== band.provinceId && !p.ownerId &&
    chebyshev(p, home) <= K.roam && canRest(W, p.id, K, false));
  if (!spots.length) return null;
  if (away) return spots.sort((a, b) => chebyshev(b, away) - chebyshev(a, away) || flood.cost[a.id] - flood.cost[b.id] || a.id - b.id)[0];
  const cover = K.ambush ? spots.filter(hides) : [];
  return rng.pick(cover.length ? cover : spots);
}

// ---------------------------------------------------------------------------
// One band's turn
// ---------------------------------------------------------------------------

const IDLE = { wary: 'graze', watchful: 'patrol', hostile: 'roam' };

function raiseFallen(W, band, here) {
  const risen = Math.min(6, Math.floor((here.corpses || 0) / 3));
  if (risen) here.corpses -= risen * 3;
  band.squads[0].count += risen + (W.state.turn % 3 === 0 ? 1 : 0);
}

/** Sieges and sackings already under way. Returns true if that was the band's turn. */
function* pressOn(W, band, K, power, here) {
  const { state } = W, L = levelOf(state), { type, targetId } = band.order;
  if (hasTruce(state, band.clan, state.map.provinces[targetId]?.ownerId)) {
    band.order = { type: 'roam', targetId: null };
    if (here.ownerId && hasTruce(state, band.clan, here.ownerId)) { fallBack(W, band); return true; }
    return false;
  }
  if (type === 'sack' && here.ownerId && targetId === here.id) {
    if (here.poi && K.captors) band.captives = Math.min(3, (band.captives || 0) + 1);
    if (here.poi && K.holds && state.turn >= L.quiet) { seize(W, band, here); return true; }
    band.order = { type: 'roam', targetId: null };
    // Raiders with no use for walls do not sit in the ruins waiting for a relief force.
    if (here.poi) { fallBack(W, band); return true; }
  } else if (type === 'siege') {
    const fort = state.map.provinces[targetId];
    if (fort.ownerId && here.neighbors.includes(fort.id) && defence(W, fort.id) * 1.4 * L.odds < power) {
      if (W.walls.has(fort.id)) batter(W, band, fort);
      else if ((W.hosts.has(fort.id) || W.guards.has(fort.id)) && !(yield* fightHosts(W, band, fort, true))) { if (band.alive) fallBack(W, band); }
      else if (K.holds) seize(W, band, fort);
      else plunder(W, band, K, fort);
      return true;
    }
    band.order = { type: 'roam', targetId: null };
  } else if (type === 'harry' && band.order.camped) {
    const seat = state.map.provinces[targetId];
    if (seat.ownerId && here.neighbors.includes(seat.id) && !terror(W, band, K, power)) { harry(W, band, seat); return true; }
    band.order = { type: 'roam', targetId: null };
  }
  return false;
}

/** What the band sets out to do: { type, tile, rival?, den? }, or null if it is off the map. */
function decide(W, band, K, power, flood, rng, { settling, homeward }) {
  const { state } = W, { provinces } = state.map, here = provinces[band.provinceId];
  const threat = terror(W, band, K, power);
  if (threat) {
    const tile = wander(W, band, K, flood, rng, threat);
    if (tile) return { type: 'flee', tile };
  }
  const reachable = tile => Boolean(tile) && Number.isFinite(flood.cost[tile.id]);
  if (settling) {
    const free = tile => reachable(tile) && !tile.ownerId && !tile.garrison?.length && (tile.id === here.id || canRest(W, tile.id, K, false));
    const chosen = band.order.type === 'settle' ? provinces[band.order.targetId] : null;
    const tile = free(chosen) ? chosen : findHomeGround(state, K, here, 16, rng, { of: band });
    if (free(tile)) return { type: 'settle', tile };
  }
  if (homeward) {
    if (reachable(provinces[band.lairId])) return { type: 'home', tile: provinces[band.lairId] };
  } else {
    // A people with nowhere to go lives off whoever is near.
    const target = chooseTarget(W, band, K, power, flood, rng);
    if (target) return target;
  }
  return { type: IDLE[K.mood], tile: null };
}

/** Raiders from the sea who have what they came for go back to their boats. */
const setSail = (W, band, here) => Boolean(band.landed) && !here.ownerId && W.sea[here.id] <= 3 && (retire(W, band, true), true);

const STALLED = 3; // turns a band waits outside one place before it gives up
const ERRANDS = ['raid', 'hunt', 'storm', 'stalk', 'feed'];

export function* marchBand(W, band, rng) {
  const from = band.provinceId, aim = band.order.targetId;
  yield* takeTurn(W, band, rng);
  if (!band.alive) return;
  const { type, targetId } = band.order;
  band.stalled = band.provinceId === from && targetId === aim && ERRANDS.includes(type) ? (band.stalled || 0) + 1 : 0;
  if (band.stalled >= STALLED) fallBack(W, band);
}

function* takeTurn(W, band, rng) {
  const { state } = W, L = levelOf(state), { provinces } = state.map, K = getIndependent(band.kind);
  const me = state.playerNationId, seen = id => inSight(state, id);
  let here = provinces[band.provinceId];
  if (band.kind === 'dead' && band.squads[0]) raiseFallen(W, band, here);
  const power = getBandPower(band);
  if (yield* pressOn(W, band, K, power, here)) return;

  const age = state.turn - band.born, lair = provinces[band.lairId];
  // A horde without a home first takes what it came for, then looks for somewhere to live.
  const settling = band.order.type === 'settle' || (!isActive(state, getHome(state, band.lairId)) && !(band.rootless && band.raids > 0));
  const homeward = !settling && (band.raids <= 0 || age > (K.mood === 'hostile' ? 18 : 26) ||
    (K.winter === 0 && W.winter) || (band.captives || 0) >= (K.haul || 2));
  if (homeward && setSail(W, band, here)) return;
  if (homeward && !here.ownerId && chebyshev(here, lair) <= 1) return retire(W, band, true);
  if (age > (settling ? 22 : 34) && !here.ownerId) return retire(W, band);

  const stops = new Set([...W.walls, ...W.shunned]);
  for (const id of W.power.keys()) if (defence(W, id) * L.odds >= power) stops.add(id);
  // No band slips past a manned place: it is fought there or gone around.
  for (const id of W.guards.keys()) stops.add(id);
  if (band.clan) {
    for (const id of W.owned) if (hasTruce(state, band.clan, provinces[id].ownerId)) stops.add(id);
    for (const [id, hosts] of W.hosts) if (hosts.some(a => hasTruce(state, band.clan, a.nationId))) stops.add(id);
  }
  // The peaceful and the watchful do not cross borders.
  if (K.mood !== 'hostile' && !band.angry && !grudgesOf(state, band.kind).length) for (const id of W.owned) stops.add(id);
  if (K.inland !== undefined) for (const p of provinces) if (W.sea[p.id] > K.inland) stops.add(p.id);
  const budget = settling || homeward ? 44 : band.quarry ? 90 : Math.min(48, Math.max(K.range, K.roam) * 3 + 8);
  const flood = floodGrid(state.map, here.id, { budget, stops, caps: K.caps });

  const aim = decide(W, band, K, power, flood, rng, { settling, homeward }), { type } = aim;
  if (type === 'settle' && aim.tile.id === here.id) return foundHome(W, band, here);
  if (!aim.tile) {
    if (band.hidden && rng.chance(.75)) return;
    if (K.ambush && hides(here) && !here.ownerId && band.order.type !== 'muster' && rng.chance(.5)) {
      band.hidden = true;
      band.order = { type: 'ambush', targetId: null };
      return;
    }
    aim.tile = wander(W, band, K, flood, rng);
    if (!aim.tile) {
      band.order = { type: 'rest', targetId: null };
      return;
    }
  }
  const target = aim.tile;
  band.order = { type, targetId: target.id };

  // Nobody is struck from the dark: a band the player could not see while he gave his
  // orders must first show itself, and halts where his scouts can count it. Only those
  // lying in ambush by their own hollow strike unseen.
  const fair = band.shown || band.hidden;
  band.hidden = false;
  const trail = [];
  let mp = K.moves, foe = null, rival = null, tired = false, arrived = target.id === here.id;
  for (const id of routeTo(flood, here.id, target.id)) {
    const tile = provinces[id], cost = tileMoveCost(tile, K.caps);
    if (trail.length && cost > mp) { tired = true; break; }
    const strangers = W.hosts.get(id), other = W.bandAt.get(id);
    if (!fair && (tile.ownerId === me || strangers?.some(a => a.nationId === me))) break;
    if (W.walls.has(id) || (type === 'harry' && id === target.id)) break;
    if (strangers || W.guards.has(id)) { foe = tile; break; }
    if (other?.alive && other !== band && (other === aim.rival || K.foes.includes(getIndependent(other.kind).side))) { rival = other; break; }
    if (id === target.id && (type === 'storm' || type === 'feed' || type === 'home')) { arrived = true; break; }
    trail.push(id);
    mp -= cost;
    if (!fair && seen(id) && canRest(W, id, K, mayTrespass(state, band, tile))) break;
    if (W.fortGround.has(id)) break;
  }
  const eager = type === 'hunt' || type === 'raid' || K.mood === 'hostile' || band.angry;
  if (foe && (!eager || defence(W, foe.id) * L.odds >= power)) foe = null;
  if (rival && (K.mood === 'wary' || getBandPower(rival) * 1.1 >= power)) rival = null;
  // Bands never stop on top of a host, another band, held ground, or land they mean to leave in peace.
  if (!foe) while (trail.length && !canRest(W, trail.at(-1), K, mayTrespass(state, band, provinces[trail.at(-1)]))) trail.pop();
  // With no room to stop on the straight road, it goes round rather than stand about.
  if (!foe && !rival && !trail.length && !arrived && !here.neighbors.includes(target.id)) {
    const aside = sidestep(W, band, K, flood, here, target);
    if (aside) trail.push(aside);
  }
  for (const id of trail) layWaste(W, band, provinces[id]);
  if (trail.length) enter(W, band, trail.at(-1));
  here = provinces[band.provinceId];

  if (foe) {
    if (!(yield* fightHosts(W, band, foe, true))) {
      if (band.alive) fallBack(W, band);
      return;
    }
    if (canRest(W, foe.id, K, mayTrespass(state, band, foe))) enter(W, band, foe.id);
    here = provinces[band.provinceId];
    if (here.id === foe.id && here.poi && here.ownerId && isThreat(state, band, here.ownerId)) {
      band.raids--;
      sack(W, band, here);
      return;
    }
    layWaste(W, band, here);
  }
  if (rival) {
    const ground = rival.provinceId;
    if (!clash(W, band, rival)) return;
    if (canRest(W, ground, K)) enter(W, band, ground);
    band.raids -= .5;
    band.order = { type: 'prowl', targetId: null };
    feast(W, band, getIndependent(rival.kind));
    return;
  }
  if (arrived && chebyshev(here, target) <= 1) {
    if (type === 'home') return retire(W, band, true);
    if (type === 'storm') return stormSite(W, band, target, rng);
    if (type === 'feed') {
      band.raids -= .5;
      feast(W, band, getIndependent(aim.den.kind));
      cull(state, aim.den, .3);
      return;
    }
  }
  if (type === 'siege' && here.neighbors.includes(target.id)) band.order.camped = true;
  if (type === 'harry' && fair && here.neighbors.includes(target.id)) return harry(W, band, target);
  if (here.id !== target.id) return;
  if (type === 'settle') return foundHome(W, band, here);
  if (type === 'raid' || type === 'hunt') {
    band.raids--;
    if (here.ownerId && here.poi && !tired) sack(W, band, here);
    else band.order = { type: 'prowl', targetId: null };
  }
}

/** The spot nearest to where the band wants to be, by a forced march if there is no other way out. */
function sidestep(W, band, K, flood, here, target) {
  const { state } = W, { provinces } = state.map;
  let best = null, least = Infinity;
  // Straight on past a belt of guarded ground, if there is open country behind it.
  for (const id of routeTo(flood, here.id, target.id)) {
    if (provinces[id].ownerId || flood.cost[id] > K.moves * 3) break;
    if (canRest(W, id, K, false)) return id;
  }
  for (const p of provinces) {
    if (p.id === here.id || p.ownerId || !(flood.cost[p.id] <= K.moves * 2 + 2) || !canRest(W, p.id, K, false)) continue;
    const score = (flood.cost[p.id] > K.moves ? 1000 : 0) + chebyshev(p, target) * 10 + flood.cost[p.id];
    if (score < least) { best = p.id; least = score; }
  }
  return best;
}

const mayTrespass = (state, band, tile) => Boolean(tile.ownerId) && isThreat(state, band, tile.ownerId);

// Meat on the table means more mouths at home.
function feast(W, band, prey) {
  const home = getHome(W.state, band.lairId);
  if (prey.side === 'game' && isActive(W.state, home)) home.pop = Math.min(1, home.pop + .1);
}

// ---------------------------------------------------------------------------
// Neighbours who cannot stand each other, and tribes that march as one
// ---------------------------------------------------------------------------

export function mingle(W, rng) {
  const { state } = W, { provinces } = state.map;
  for (const band of state.warbands) {
    if (!band.alive || band.hidden || state.turn === band.born) continue;
    const K = getIndependent(band.kind), tile = provinces[band.provinceId];
    const near = state.warbands.filter(o => o !== band && o.alive && !o.hidden && o.born !== state.turn &&
      chebyshev(provinces[o.provinceId], tile) <= KIN_CALL);
    const kin = K.merges && near.find(o => o.kind === band.kind && !o.lord && o.clan === band.clan && (o.people || null) === (band.people || null) && getBandPower(o) <= getBandPower(band) &&
      getBandPower(o) + getBandPower(band) <= band.startPower * 2.4);
    if (kin) {
      join(W, band, kin);
      continue;
    }
    if (K.mood === 'wary') continue;
    const rival = near.find(o => chebyshev(provinces[o.provinceId], tile) <= 1 && sworn(K, getIndependent(o.kind)) && getBandPower(band) >= getBandPower(o) * 1.1);
    if (!rival || !rng.chance(.5)) continue;
    const ground = rival.provinceId;
    if (!clash(W, band, rival)) continue;
    if (canRest(W, ground, K)) enter(W, band, ground);
    feast(W, band, getIndependent(rival.kind));
  }
}

function join(W, band, kin) {
  for (const s of kin.squads) {
    const line = band.squads.find(q => q.unitId === s.unitId);
    if (line) line.count += s.count;
    else band.squads.push({ ...s });
  }
  if (!band.commanderUnitId && kin.commanderUnitId) Object.assign(band, { commanderUnitId: kin.commanderUnitId, commanderHp: kin.commanderHp });
  band.startPower = Math.max(band.startPower, getBandPower(band));
  band.raids = Math.max(band.raids, kin.raids);
  W.state.wilds.stats.merged = (W.state.wilds.stats.merged || 0) + 1;
  retire(W, kin);
}
