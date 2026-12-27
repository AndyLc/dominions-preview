// The independents: lairs that send out raiding bands, and how those bands think.
//
// Bands live in `state.warbands`, apart from the armies of nations. This module picks
// what they do; gameState.js resolves their battles through the usual battle path and
// hands in the few helpers (`H`) that touch nations.
import { SeededRNG } from '../rng.js';
import { getUnitDef } from '../data/units.js';
import { floodGrid, tileMoveCost } from './grid.js';
import { getUnitPower } from './gameState.js';
import { countLabel, knownState, tileSight, updateVision, UNSEEN, VISIBLE } from './vision.js';

export const DEFAULT_WILDS = 'wild';

// first: earliest raid; quiet: no threat to land around capitals before this turn;
// odds: strength over the defenders a band wants before it attacks.
export const WILDS_LEVELS = {
  calm: { first: 9, gap: [8, 11], quiet: 15, bands: .5, spare: 0, lairs: 1.2, size: .7, growth: .03,
    odds: 1.35, waste: 2, forts: Infinity, capitals: Infinity, guards: 0 },
  wild: { first: 4, gap: [4, 6], quiet: 9, bands: 1.4, spare: 2, lairs: 2.6, size: 1.2, growth: .05,
    odds: 1.1, waste: 3, forts: 20, capitals: 30, guards: .35 },
  savage: { first: 3, gap: [3, 5], quiet: 8, bands: 2, spare: 3, lairs: 3.2, size: 1.55, growth: .065,
    odds: 1, waste: 4, forts: 14, capitals: 22, guards: .7 },
};

// range: how far from the lair they hunt; raids: how many before they turn for home.
const KINDS = {
  beasts: { name: 'Wolf den', moves: 5, range: 8, raids: 4, size: .85, gem: 'N',
    desc: 'Packs hunt the land and small hosts near the den.' },
  brigands: { name: 'Brigand camp', moves: 4, range: 20, raids: 5, size: .95, gem: 'E',
    desc: 'Brigands go for villages, mines and rich land.' },
  dead: { name: 'Restless dead', moves: 3, range: 32, raids: 8, size: 1.1, gem: 'D',
    desc: 'The dead march on anything living, and grow as they kill.' },
  giants: { name: 'Giants\' hold', moves: 4, range: 7, raids: 2, size: 1.8, gem: 'F',
    desc: 'They sleep for long spells, then lay waste to the land nearby.' },
};

const LAIR_POIS = { monster_lair: 'beasts', sacred_grove: 'beasts', bone_barrow: 'dead', ancient_ruins: 'dead' };
const LEVEL_GEMS = { beasts: 2, brigands: 1, dead: 3, giants: 5 };
const CHAMPIONS = {
  beasts: [['thorn_dire_wolf', 5]], brigands: [['ind_heavy_inf', 4], ['ind_archer', 4]],
  dead: [['shroud_grave_guard', 5], ['shroud_wraith', 1]], giants: [['krag_troll_breaker', 3]],
};
const NAMES = {
  beasts: ['Grey Pack', 'Red-Jaw Pack', 'Winter Pack', 'Ash Pack', 'Hollow Pack', 'Black-Pine Pack', 'Marrow Pack', 'Old-Scar Pack'],
  brigands: ['Rope-Cutters', 'Crow Band', 'Broken Oath', 'Mud Riders', 'Red Hoods', 'Lean Company', 'Gallows Band', 'Knife Road Men'],
  dead: ['Barrow Dead', 'Pale Column', 'Drowned Levy', 'Grave Host', 'Silent Levy', 'Bone Tide', 'Unburied', 'Cold March'],
  giants: ['Stone-Eaters', 'Hill Kings', 'Frost Brothers', 'Hammer Kin', 'Long-Shadow Kin'],
  dragon: ['Vhargul the Cinder Wyrm', 'Old Smoke', 'Skarnath the Burner', 'Mother Ember'],
};

const chebyshev = (a, b) => Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row));
const heads = band => band.squads.reduce((n, s) => n + s.count, band.commanderUnitId ? 1 : 0);
const levelOf = state => WILDS_LEVELS[state.wilds?.level] || WILDS_LEVELS[DEFAULT_WILDS];

export function getBandPower(band) {
  let power = band.commanderUnitId ? getUnitPower(band.commanderUnitId) : 0;
  for (const s of band.squads) power += getUnitPower(s.unitId) * s.count;
  return Math.round(power);
}

export function bandsOn(state, tileId) {
  return (state.warbands || []).filter(b => b.alive && b.provinceId === tileId);
}

function capitalTiles(state) {
  return Object.values(state.nations).filter(n => n.alive !== false)
    .map(n => state.map.provinces[n.capitalProvinceId]).filter(Boolean);
}

const nearestCapital = (tile, capitals) => capitals.reduce((d, c) => Math.min(d, chebyshev(tile, c)), 99);

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

function garrisonKind(tile) {
  if (tile.garrison.some(g => g.unitId === 'ind_bandit')) return 'brigands';
  if (tile.garrison.some(g => g.unitId === 'ind_wolf')) return 'beasts';
  return null;
}

function pickLairs(state, rng) {
  const L = levelOf(state), capitals = capitalTiles(state);
  const want = Math.round(capitals.length * L.lairs);
  const lairs = [], taken = [];
  const add = (tile, kind) => {
    const lair = { id: tile.id, kind, name: tile.poi ? tile.name : KINDS[kind].name, next: 0 };
    lairs.push(lair);
    taken.push(tile);
    return lair;
  };
  const wild = state.map.provinces.filter(p => p.passable && !p.ownerId && p.garrison?.length);
  const distance = new Map(wild.map(p => [p.id, nearestCapital(p, capitals)]));
  const free = (p, gap) => taken.every(t => chebyshev(t, p) >= gap);

  // The deepest monster lair belongs to something far worse than wolves.
  const deep = wild.filter(p => p.poi === 'monster_lair' && distance.get(p.id) >= 8)
    .sort((a, b) => distance.get(b.id) - distance.get(a.id) || a.id - b.id);
  for (const p of deep.slice(0, state.wilds.level === 'savage' ? 2 : 1)) {
    const lair = add(p, 'giants');
    if (rng.chance(.5)) lair.dragon = true;
  }

  const sites = rng.shuffle(wild.filter(p => LAIR_POIS[p.poi] && distance.get(p.id) >= 5));
  const camps = rng.shuffle(wild.filter(p => (!p.poi || p.poi === 'hamlet') && !p.spire && garrisonKind(p) && distance.get(p.id) >= 6));
  const count = kind => lairs.filter(l => l.kind === kind).length;
  // Half from marked sites, the rest from camps and dens in open country.
  for (const p of sites) {
    if (lairs.length >= Math.ceil(want * .5)) break;
    if (free(p, 4)) add(p, LAIR_POIS[p.poi]);
  }
  for (const p of camps) {
    if (lairs.length >= want) break;
    const kind = garrisonKind(p);
    if (free(p, 5) && count(kind) < Math.ceil(want * (kind === 'brigands' ? .4 : .35))) add(p, kind);
  }
  return lairs;
}

function strengthenGuards(state) {
  const L = levelOf(state);
  if (!L.guards) return;
  const capitals = capitalTiles(state);
  const lairs = new Map(state.wilds.lairs.map(l => [l.id, l]));
  for (const p of state.map.provinces) {
    if (p.ownerId || !p.garrison?.length) continue;
    const far = Math.min(1, Math.max(0, nearestCapital(p, capitals) - 4) / 9);
    if (!far) continue;
    const lair = lairs.get(p.id);
    const more = 1 + L.guards * far * (p.spire ? .5 : lair ? 1.2 : p.poi ? 1 : .7);
    for (const g of p.garrison) if (!getUnitDef(g.unitId)?.isCommander) g.count = Math.round(g.count * more);
    if (lair) for (const [unitId, n] of CHAMPIONS[lair.kind]) {
      const extra = Math.round(n * far * (.6 + L.guards));
      const line = p.garrison.find(g => g.unitId === unitId);
      if (line) line.count += extra;
      else if (extra) p.garrison.push({ unitId, count: extra });
    }
  }
}

export function initWilds(state, level = DEFAULT_WILDS) {
  state.wilds = { level: WILDS_LEVELS[level] ? level : DEFAULT_WILDS, lairs: [], nextBandSeq: 1,
    stats: { spawned: 0, destroyed: 0, wasted: 0, sitesTaken: 0, fortsTaken: 0, capitalsTaken: 0, lairsCleared: 0, feuds: 0, battles: 0 } };
  state.warbands = [];
  const L = levelOf(state), rng = new SeededRNG((state.seed ^ 0x51AB1E5) >>> 0);
  state.wilds.lairs = pickLairs(state, rng);
  for (const lair of state.wilds.lairs) {
    lair.next = state.turn - 1 + L.first + rng.int(0, L.gap[1]) + (lair.kind === 'giants' ? 5 : 0);
  }
  return state.wilds;
}

export function setupWilds(state, level) {
  initWilds(state, level);
  strengthenGuards(state);
}

// Saves from before the independents stirred get lairs, but keep their old guards.
export function restoreWilds(state) {
  if (!state.wilds?.lairs) initWilds(state);
  if (!Array.isArray(state.warbands)) state.warbands = [];
  state.wilds.stats ??= {};
  state.wilds.nextBandSeq ??= 1;
}

// ---------------------------------------------------------------------------
// Raising bands
// ---------------------------------------------------------------------------

function musterBand(state, lair, rng, tileId) {
  const L = levelOf(state), turn = state.turn, tile = state.map.provinces[lair.id];
  const near = Math.min(1, .7 + nearestCapital(tile, capitalTiles(state)) / 40);
  let power = 620 * (1 + L.growth * turn) * L.size * KINDS[lair.kind].size * near * (.85 + rng.next() * .3);
  let commanderUnitId = null, mix;
  if (lair.dragon) {
    commanderUnitId = 'pretender_wyrm';
    mix = [['ind_lizard', 1]];
  } else if (lair.kind === 'beasts') {
    mix = turn < 10 ? [['ind_wolf', 1]] : [['ind_wolf', .55], ['thorn_dire_wolf', .45]];
  } else if (lair.kind === 'brigands') {
    commanderUnitId = 'ind_captain';
    mix = turn < 14 ? [['ind_bandit', .7], ['ind_archer', .3]] : [['ind_bandit', .45], ['ind_archer', .25], ['ind_heavy_inf', .3]];
  } else if (lair.kind === 'dead') {
    mix = turn < 12 ? [['shroud_skeleton', .75], ['shroud_bone_archer', .25]]
      : [['shroud_skeleton', .5], ['shroud_bone_archer', .2], ['shroud_grave_guard', .3]];
    if (turn >= 20) commanderUnitId = 'shroud_wraith';
  } else {
    mix = [[rng.chance(.5) ? 'krag_troll_breaker' : 'nifl_frost_giant', 1]];
    if (turn >= 18) commanderUnitId = 'krag_troll_chief';
  }
  if (commanderUnitId) power = Math.max(power * .25, power - getUnitPower(commanderUnitId));
  const squads = mix.map(([unitId, part]) => ({ unitId, count: Math.max(1, Math.round(power * part / getUnitPower(unitId))) }));
  const pool = NAMES[lair.dragon ? 'dragon' : lair.kind];
  const band = {
    id: `band_${state.wilds.nextBandSeq++}`, kind: lair.kind, name: rng.pick(pool), provinceId: tileId, lairId: lair.id,
    commanderUnitId, commanderHp: commanderUnitId ? getUnitDef(commanderUnitId)?.hp || 25 : 0, squads,
    alive: true, born: turn, raids: KINDS[lair.kind].raids, order: { type: 'muster', targetId: null }, sighted: false,
  };
  if (lair.dragon) band.dragon = true;
  band.startPower = getBandPower(band);
  state.warbands.push(band);
  state.wilds.stats.spawned++;
  return band;
}

function spawnBands(state, W, rng) {
  const L = levelOf(state);
  const nations = Object.values(state.nations).filter(n => n.alive).length;
  const cap = Math.round(nations * L.bands) + L.spare;
  let alive = state.warbands.length;
  for (const lair of rng.shuffle([...state.wilds.lairs])) {
    const tile = state.map.provinces[lair.id];
    const slow = lair.kind === 'giants' ? 3 : 0;
    if (tile.ownerId) {
      lair.next = Math.max(lair.next, state.turn + L.gap[0] + slow);
      continue;
    }
    if (state.turn < lair.next) continue;
    if (alive >= cap || state.warbands.some(b => b.lairId === lair.id)) {
      lair.next = state.turn + 1;
      continue;
    }
    // Bands gather beside the lair, so its guards and its raiders are fought one at a time.
    const spot = [...tile.neighbors, tile.id].find(id => canRest(W, id) && !state.map.provinces[id].ownerId);
    if (spot === undefined) continue;
    const band = musterBand(state, lair, rng, spot);
    W.bandAt.set(spot, band);
    lair.next = state.turn + rng.int(...L.gap) + slow;
    alive++;
    // Left alone, a lair fills up.
    if (L.guards && state.turn <= 45) for (const g of tile.garrison || []) {
      if (!getUnitDef(g.unitId)?.isCommander) g.count += Math.ceil(g.count * .05);
    }
  }
}

// ---------------------------------------------------------------------------
// Turn resolution
// ---------------------------------------------------------------------------

function surveyHosts(state, H) {
  const hosts = new Map(), power = new Map(), danger = new Map();
  for (const a of state.armies) {
    if (!a.alive || a.hidden || a.stance === 'hide') continue;
    if (!hosts.has(a.provinceId)) hosts.set(a.provinceId, []);
    hosts.get(a.provinceId).push(a);
    power.set(a.provinceId, (power.get(a.provinceId) || 0) + H.getArmyPower(a, state.nations[a.nationId]));
  }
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

function survey(state, H) {
  const bandAt = new Map(state.warbands.map(b => [b.provinceId, b]));
  const walls = new Set(state.map.provinces.filter(p => p.ownerId && p.fortHp > 0).map(p => p.id));
  const capitals = capitalTiles(state);
  // Early on, bands keep clear of the land around every capital.
  const shunned = new Set(state.turn < levelOf(state).quiet
    ? state.map.provinces.filter(p => nearestCapital(p, capitals) <= 4).map(p => p.id) : []);
  return { state, H, bandAt, walls, capitals, shunned, ...surveyHosts(state, H) };
}

function canRest(W, id) {
  const p = W.state.map.provinces[id];
  return p.passable && !W.hosts.has(id) && !W.bandAt.has(id) && !W.walls.has(id) && !W.shunned.has(id) && (p.ownerId || !p.garrison?.length);
}

const isCapital = (state, tile) => state.nations[tile.ownerId]?.capitalProvinceId === tile.id;

function canBesiege(state, tile, power) {
  const L = levelOf(state);
  return isCapital(state, tile) ? state.turn >= L.capitals && power >= 2100 : state.turn >= L.forts && power >= 1250;
}

function tileValue(band, tile, defenders) {
  const rich = (tile.goldIncome || 0) * .5 + (tile.ironIncome || 0) * .4;
  const home = tile.id === band.lairId ? 5 : 0;
  if (band.kind === 'beasts') return (tile.ownerId ? 3 : 0) + (tile.terrain === 'forest' ? 2 : 0) + (defenders ? 5 : 0) + home;
  if (band.kind === 'brigands') return tile.ownerId ? 1 + rich + (tile.poi ? 4 : 0) + home : 0;
  if (band.kind === 'dead') return (tile.ownerId ? 3 : 0) + (tile.poi ? 4 : 0) + Math.min(4, (tile.corpses || 0) * .1) + (defenders ? 4 : 0) + home;
  return (tile.ownerId ? 2 : 0) + rich * .5 + (tile.poi ? 7 : 0) + (defenders ? 3 : 0) + home;
}

function chooseTarget(W, band, power, flood, rng) {
  const { state } = W, L = levelOf(state), lair = state.map.provinces[band.lairId];
  const range = KINDS[band.kind].range;
  let best = null, bestScore = 0;
  for (const tile of state.map.provinces) {
    const cost = flood.cost[tile.id];
    if (!Number.isFinite(cost) || chebyshev(tile, lair) > range) continue;
    const defence = W.power.get(tile.id) || 0;
    if (!tile.ownerId && !defence) continue;
    if (!defence && !tile.poi && (tile.pillagedUntil || 0) > state.turn) continue;
    const walled = W.walls.has(tile.id);
    if (defence * (walled ? 1.4 : 1) * L.odds >= power) continue;
    if (walled && !canBesiege(state, tile, power)) continue;
    if (W.shunned.has(tile.id)) continue;
    let score = tileValue(band, tile, defence) / (cost + 4) * (.8 + rng.next() * .4);
    if ((W.danger.get(tile.id) || 0) - defence > power * 1.3) score *= .3;
    if (band.order.targetId === tile.id) score *= 1.6;
    if (score > bestScore) { best = tile; bestScore = score; }
  }
  return best;
}

function routeTo(flood, start, goal) {
  const path = [];
  for (let id = goal; id !== start; id = flood.prev[id]) {
    if (id < 0) return [];
    path.push(id);
  }
  return path.reverse();
}

function wander(W, band, rng) {
  const { state } = W, home = state.map.provinces[band.lairId];
  const spots = state.map.provinces.filter(p => p.passable && !p.ownerId && chebyshev(p, home) <= 4 && canRest(W, p.id));
  return spots.length ? rng.pick(spots) : null;
}

function layWaste(W, band, tile) {
  const { state, H } = W, L = levelOf(state);
  if (!tile.ownerId || W.walls.has(tile.id)) return;
  if (isCapital(state, tile)) return;
  const until = state.turn + L.waste;
  if ((tile.pillagedUntil || 0) >= until) return;
  const fresh = (tile.pillagedUntil || 0) <= state.turn;
  tile.pillagedUntil = until;
  if (!fresh) return;
  state.wilds.stats.wasted++;
  const loss = W.wasted.get(`${band.id}|${tile.ownerId}`);
  if (loss) loss.tiles.push(tile);
  else W.wasted.set(`${band.id}|${tile.ownerId}`, { band, nationId: tile.ownerId, tiles: [tile] });
}

function fightHosts(W, band, tile, bandAttacks) {
  const { state, H, hosts } = W;
  const byNation = new Map();
  for (const a of hosts.get(tile.id) || []) if (a.alive && a.provinceId === tile.id) {
    if (!byNation.has(a.nationId)) byNation.set(a.nationId, []);
    byNation.get(a.nationId).push(a);
  }
  let won = true;
  for (const [nationId, armies] of byNation) {
    won = H.fightBand({ band, nationId, armies, tile, bandAttacks });
    if (!won) break;
  }
  Object.assign(W, surveyHosts(state, H));
  return won && band.alive;
}

function enter(W, band, id) {
  if (W.bandAt.get(band.provinceId) === band) W.bandAt.delete(band.provinceId);
  band.provinceId = id;
  W.bandAt.set(id, band);
}

function fallBack(W, band) {
  const { state } = W, here = state.map.provinces[band.provinceId], home = state.map.provinces[band.lairId];
  const spots = here.neighbors.filter(id => canRest(W, id)).map(id => state.map.provinces[id])
    .sort((a, b) => chebyshev(a, home) - chebyshev(b, home) || a.id - b.id);
  if (spots.length) enter(W, band, spots[0].id);
  band.order = { type: 'home', targetId: band.lairId };
  band.raids = 0;
}

function seize(W, band, tile) {
  const { state, H } = W, wasCapital = isCapital(state, tile), fort = tile.fortMaxHp > 0 && Boolean(tile.spire);
  H.loseSite(tile, band);
  const line = [...band.squads];
  if (band.commanderUnitId) line.unshift({ unitId: band.commanderUnitId, count: 1 });
  tile.garrison = line.filter(s => s.count > 0).map(s => ({ unitId: s.unitId, count: s.count }));
  state.wilds.stats[wasCapital ? 'capitalsTaken' : fort ? 'fortsTaken' : 'sitesTaken']++;
  // What the wilds take, they use: a captured site sends out raiders of its own.
  if (!state.wilds.lairs.some(l => l.id === tile.id)) {
    state.wilds.lairs.push({ id: tile.id, kind: band.kind, name: tile.name, next: state.turn + levelOf(state).gap[1] + 2, cleared: true });
  }
  retire(W, band);
}

function retire(W, band) {
  band.alive = false;
  if (W.bandAt.get(band.provinceId) === band) W.bandAt.delete(band.provinceId);
}

function marchBand(W, band, rng) {
  const { state, H } = W, L = levelOf(state), { provinces } = state.map;
  const me = state.playerNationId, seen = id => tileSight(state, id) === VISIBLE;
  let here = provinces[band.provinceId], power = getBandPower(band);

  if (band.kind === 'dead') {
    // The fallen get up again.
    const risen = Math.min(6, Math.floor((here.corpses || 0) / 3));
    if (risen) here.corpses -= risen * 3;
    band.squads[0].count += risen + (state.turn % 3 === 0 ? 1 : 0);
    power = getBandPower(band);
  }

  if (band.order.type === 'sack' && here.ownerId && band.order.targetId === here.id) {
    if (here.poi && band.kind !== 'giants' && state.turn >= L.quiet) return seize(W, band, here);
    band.order = { type: 'roam', targetId: null };
  }
  if (band.order.type === 'siege') {
    const fort = provinces[band.order.targetId];
    const defence = (W.power.get(fort.id) || 0) * 1.4;
    if (fort.ownerId && here.neighbors.includes(fort.id) && defence * L.odds < power) {
      if (W.walls.has(fort.id)) return batter(W, band, fort);
      if (W.hosts.has(fort.id) && !fightHosts(W, band, fort, true)) { if (band.alive) fallBack(W, band); return; }
      return seize(W, band, fort);
    }
    band.order = { type: 'roam', targetId: null };
  }

  const age = state.turn - band.born;
  const homeward = band.raids <= 0 || age > 18;
  const lair = provinces[band.lairId];
  if (homeward && (age > 24 || here.id === lair.id || here.neighbors.includes(lair.id)) && !here.ownerId) return retire(W, band);

  const blocked = new Set([...W.walls, ...W.shunned]);
  for (const [id, strength] of W.power) if (strength * L.odds >= power) blocked.add(id);
  const flood = floodGrid(state.map, here.id, { budget: 48, stops: blocked });
  let target = homeward ? null : chooseTarget(W, band, power, flood, rng), type = 'raid';
  if (target) {
    type = W.walls.has(target.id) ? 'siege' : W.hosts.has(target.id) ? 'hunt' : 'raid';
  } else if (homeward && Number.isFinite(flood.cost[lair.id])) {
    target = lair;
    type = 'home';
  } else {
    target = wander(W, band, rng);
    type = 'roam';
  }
  if (!target || !Number.isFinite(flood.cost[target.id])) {
    band.order = { type: 'rest', targetId: null };
    return;
  }
  band.order = { type, targetId: target.id };

  // Nobody is struck from the dark: a band the player could not see while he gave his
  // orders must first show itself, and halts where his scouts can count it.
  const wasSeen = band.shown;
  const path = routeTo(flood, here.id, target.id), trail = [];
  let mp = KINDS[band.kind].moves, foe = null, tired = false;
  for (const id of path) {
    const tile = provinces[id], cost = tileMoveCost(tile);
    if (trail.length && cost > mp) { tired = true; break; }
    const strangers = W.hosts.get(id);
    const touchesPlayer = tile.ownerId === me || strangers?.some(a => a.nationId === me);
    if (!wasSeen && touchesPlayer) break;
    if (W.walls.has(id)) break;
    if (strangers) { foe = tile; break; }
    trail.push(id);
    mp -= cost;
    if (!wasSeen && seen(id)) break;
  }
  if (foe && (W.power.get(foe.id) || 0) * L.odds >= power) foe = null;
  if (!foe) while (trail.length && !canRest(W, trail.at(-1))) trail.pop();
  for (const id of trail) layWaste(W, band, provinces[id]);
  if (trail.length) {
    enter(W, band, trail.at(-1));
    here = provinces[band.provinceId];
  }
  if (foe) {
    if (!fightHosts(W, band, foe, true)) {
      if (band.alive) fallBack(W, band);
      return;
    }
    enter(W, band, foe.id);
    here = foe;
    layWaste(W, band, here);
  }
  if (here.id === target.id && (type === 'raid' || type === 'hunt')) {
    band.raids--;
    band.order = here.ownerId && here.poi && !tired ? { type: 'sack', targetId: here.id } : { type: 'prowl', targetId: null };
  } else if (type === 'siege' && here.neighbors.includes(target.id)) {
    band.order.camped = true;
  }
}

function batter(W, band, fort) {
  const { state, H } = W;
  const damage = 40 + heads(band) * (band.kind === 'giants' ? 45 : 7);
  H.setFortHp(fort, Math.max(0, fort.fortHp - damage));
  H.siegedThisTurn.add(fort.id);
  if (!fort.fortHp) W.walls.delete(fort.id);
  H.addEvent('battle', fort.fortHp ? `${band.name} batter the walls of ${fort.name} (${fort.fortHp} wall HP left).`
    : `${band.name} have broken the walls of ${fort.name}!`, { nationId: fort.ownerId, provinceId: fort.id });
}

// Wolves and brigands have no love for each other, and the dead have none for anyone.
function feud(W, rng) {
  const { state, H } = W;
  for (const band of state.warbands) {
    if (!band.alive || state.turn === band.born) continue;
    const tile = state.map.provinces[band.provinceId];
    const rival = state.warbands.find(o => o !== band && o.alive && o.kind !== band.kind && o.born !== state.turn &&
      chebyshev(state.map.provinces[o.provinceId], tile) <= 1);
    if (!rival || getBandPower(band) < getBandPower(rival) * 1.1 || !rng.chance(.4)) continue;
    state.wilds.stats.feuds++;
    const ground = state.map.provinces[rival.provinceId];
    H.fightRivals({ band, rival, tile: ground });
    for (const b of [band, rival]) if (!b.alive) retire(W, b);
    if (band.alive && !rival.alive) enter(W, band, ground.id);
    else if (band.alive) band.raids = Math.min(band.raids, 1);
  }
}

export function resolveWilds(state, H) {
  restoreWilds(state);
  state.warbands = state.warbands.filter(b => b.alive);
  updateVision(state);
  const rng = new SeededRNG((state.seed ^ Math.imul(state.turn + 11, 0x9E3779B1) ^ 0x3C6EF372) >>> 0);
  const W = survey(state, H);
  W.wasted = new Map();

  // Hosts and bands left on the same ground settle it before anyone else moves.
  for (const band of [...state.warbands]) {
    const tile = state.map.provinces[band.provinceId];
    if (!W.hosts.has(tile.id)) continue;
    const bandAttacks = getBandPower(band) > (W.power.get(tile.id) || 0);
    if (!fightHosts(W, band, tile, bandAttacks) && band.alive) fallBack(W, band);
    band.fought = state.turn;
  }
  for (const band of rng.shuffle([...state.warbands])) {
    if (band.alive && band.fought !== state.turn) marchBand(W, band, rng);
    if (!band.alive) retire(W, band);
  }
  feud(W, rng);
  spawnBands(state, W, rng);
  reportWaste(W);
  state.warbands = state.warbands.filter(b => b.alive);
}

function reportWaste({ state, H, wasted }) {
  for (const { band, nationId, tiles } of wasted.values()) {
    const main = tiles.find(t => t.poi) || tiles.at(-1);
    const rest = tiles.length - 1;
    H.addEvent('conquest', `${band.name} pillaged ${main.name}${rest ? ` and ${rest} more tile${rest > 1 ? 's' : ''}` : ''}. No income there for ${levelOf(state).waste - 1} turn${levelOf(state).waste > 2 ? 's' : ''}.`,
      { nationId, provinceId: main.id });
  }
}

// Warn the player once about each band his people can actually see near his land.
export function reportSightings(state, addEvent) {
  const me = state.playerNationId, { provinces } = state.map;
  for (const b of state.warbands || []) b.shown = tileSight(state, b.provinceId) === VISIBLE;
  if (!state.warbands?.some(b => b.shown && !b.sighted) || !state.nations[me]?.alive) return;
  const close = provinces.filter(p => p.ownerId === me);
  for (const band of getVisibleWarbands(state)) {
    const real = state.warbands.find(b => b.id === band.id);
    if (!real || real.sighted) continue;
    const tile = provinces[band.provinceId];
    if (!close.some(p => chebyshev(p, tile) <= 6)) continue;
    real.sighted = true;
    addEvent('conquest', `${band.name} sighted near ${tile.name}: ${countLabel(band.count, band.estimated)} ${headline(band)}.`,
      { nationId: me, provinceId: tile.id });
  }
}

const headline = band => ({ beasts: 'beasts', brigands: 'brigands', dead: 'dead', giants: band.dragon ? 'with a wyrm' : 'giants' })[band.kind];

// ---------------------------------------------------------------------------
// Rewards
// ---------------------------------------------------------------------------

export function bandBounty(band) {
  const worth = band.startPower * (band.kind === 'giants' ? 1.5 : 1);
  return { gold: 20 + Math.round(worth / 15), path: band.dragon ? 'F' : KINDS[band.kind].gem, gems: worth >= 800 ? Math.min(6, 1 + Math.floor(worth / 1400)) : 0 };
}

// Called when a nation takes a lair for the first time.
export function clearLair(state, tileId) {
  const lair = state.wilds?.lairs.find(l => l.id === tileId);
  if (!lair || lair.cleared) return null;
  lair.cleared = true;
  state.wilds.stats.lairsCleared = (state.wilds.stats.lairsCleared || 0) + 1;
  return { lair, gold: lair.kind === 'giants' ? 220 : 90, path: KINDS[lair.kind].gem, gems: LEVEL_GEMS[lair.kind] };
}

// ---------------------------------------------------------------------------
// What the player may know
// ---------------------------------------------------------------------------

function describeOrder(state, band) {
  const { type, targetId } = band.order || {};
  const known = targetId != null && tileSight(state, targetId) !== UNSEEN;
  const name = known ? state.map.provinces[targetId].name : null;
  switch (type) {
    case 'muster': return 'Gathering for a raid';
    case 'sack': return `Sacking ${name || 'a settlement'}`;
    case 'siege': return `${band.order.camped ? 'Besieging' : 'Marching on'} ${name || 'a fort'}`;
    case 'raid': return name ? `Heading for ${name}` : 'Heading out to raid';
    case 'hunt': return name ? `Hunting a host near ${name}` : 'Hunting';
    case 'home': return 'Turning for home';
    case 'rest': return 'Resting';
    default: return 'On the prowl';
  }
}

/** Bands the player can see now, with scouts' estimates unless the map is revealed. */
export function getVisibleWarbands(state) {
  const known = knownState(state);
  return (known.warbands || []).filter(b => b.alive).map(b => {
    const { targetId } = b.order || {};
    return {
      id: b.id, name: b.name, kind: b.kind, provinceId: b.provinceId, count: heads(b), estimated: Boolean(b.estimated),
      units: [...(b.commanderUnitId ? [{ unitId: b.commanderUnitId, count: 1 }] : []), ...b.squads.map(s => ({ unitId: s.unitId, count: s.count }))],
      power: getBandPower(b), dragon: Boolean(b.dragon), intent: describeOrder(known, b),
      targetTileId: targetId != null && tileSight(known, targetId) !== UNSEEN ? targetId : null,
    };
  });
}

export function getTileThreats(state, tileId) {
  const sight = tileSight(state, tileId), tile = state.map.provinces[tileId];
  const record = sight !== UNSEEN && state.wilds?.lairs?.find(l => l.id === tileId);
  // A place that has changed since it was last seen keeps its secret.
  const remembered = record && (sight === VISIBLE || tile.garrison?.length || tile.ownerId);
  const active = !tile.ownerId;
  return {
    lair: remembered ? {
      kind: record.kind, name: record.dragon ? 'Dragon\'s lair' : KINDS[record.kind].name, desc: KINDS[record.kind].desc, active,
      nextRaidIn: active && sight === VISIBLE ? Math.max(1, record.next - state.turn) : null,
    } : null,
    bands: getVisibleWarbands(state).filter(b => b.provinceId === tileId),
    pillagedTurns: sight === VISIBLE ? Math.max(0, (tile.pillagedUntil || 0) - state.turn) : 0,
  };
}
