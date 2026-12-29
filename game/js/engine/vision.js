// What the player's realm can see, what it remembers, and how well its scouts count.
//
// The engine always resolves turns against the real state. The map, the HUD and the
// player's own route planning read `knownState(state)` instead: the same shape of
// object, with unseen armies removed, unseen land as it was last reported, and
// foreign numbers replaced by scouts' estimates. Own hosts and own visible tiles
// are the same objects as in the real state, so orders show up immediately.
import { hostileStops } from './grid.js';
import { hasLore, OBSERVATORY_RANGE } from '../data/discoveries.js';
import { getUnitDef } from '../data/units.js';
import { tilesWithin } from './discovery.js';

export const UNSEEN = 0, REMEMBERED = 1, VISIBLE = 2;

const ASTRONOMY_SIGHT = 3;
const SIGHT = { land: 2, landmark: 3, fort: 5, capital: 6, host: 4, flyers: 6 };
// Facts that change as rivals plunder, build or settle, so they are kept as last seen.
const LAND_FACTS = ['goldIncome', 'ironIncome', 'population'];
// Rare enough that only the tiles that have them say so. Saves stay small.
const LAND_MARKS = { looted: false, library: false, bookRead: false, blight: undefined, building: undefined, capLevel: undefined };
const cache = new WeakMap();

function hash(...parts) {
  let h = 2166136261;
  for (const ch of parts.join('|')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  h = Math.imul(h ^ h >>> 15, 2246822507);
  h = Math.imul(h ^ h >>> 13, 3266489909);
  return ((h ^ h >>> 16) >>> 0) / 4294967296;
}

// Scouts talk in round numbers.
export function roundCount(n) {
  const step = n < 10 ? 1 : n < 40 ? 5 : n < 120 ? 10 : 25;
  return Math.max(1, Math.round(n / step) * step);
}

export function countLabel(n, estimated) {
  return estimated ? `~${roundCount(n)}` : String(n);
}

function look(map, visible, tile, radius) {
  if (!tile) return;
  const reach = (radius + .5) ** 2;
  for (let dy = -radius; dy <= radius; dy++) {
    const row = map.grid[tile.row + dy];
    if (!row) continue;
    for (let dx = -radius; dx <= radius; dx++) {
      const id = row[tile.col + dx];
      if (id !== undefined && dx * dx + dy * dy <= reach) visible[id] = 1;
    }
  }
}

function signature(state) {
  const { map, playerNationId: me } = state;
  let owned = 0, guards = 0;
  for (const p of map.provinces) {
    if (p.ownerId === me) owned = (Math.imul(owned, 31) + p.id * 4 + (p.fortHp > 0 ? 2 : 1)) | 0;
    else if (p.garrison?.length) for (const g of p.garrison) guards = (Math.imul(guards, 31) + g.count + p.id) | 0;
  }
  let hosts = '';
  for (const a of state.armies) if (a.alive !== false && a.nationId === me) hosts += `${a.id}@${a.provinceId},`;
  return `${state.turn}|${me}|${state.nations[me]?.lore?.length || 0}|${owned}|${guards}|${hosts}`;
}

function memoryOf(state) {
  const size = state.map.provinces.length;
  if (state.scouting?.lastSeen?.length !== size) {
    state.scouting = { lastSeen: Array(size).fill(0), owner: Array(size).fill(null), site: [], land: [], reports: {} };
  }
  state.scouting.site ??= [];
  state.scouting.land ??= [];
  return state.scouting;
}

// Refresh sight from the player's present holdings and hosts, and write down what
// is seen. Cheap to call repeatedly: nothing happens until something has moved.
export function updateVision(state) {
  let v = cache.get(state);
  if (v?.known === state || (v?.held && v.memory === state.scouting)) return v;
  const sig = signature(state);
  if (v?.sig === sig && v.memory === state.scouting) return v;
  const { map, playerNationId: me } = state;
  const visible = new Uint8Array(map.provinces.length);
  const capital = state.nations[me]?.capitalProvinceId;
  const hosts = [];
  const farther = hasLore(state.nations[me], 'astronomy') ? ASTRONOMY_SIGHT : 0;
  for (const p of map.provinces) if (p.ownerId === me) {
    if (p.poi === 'observatory') {
      for (const t of tilesWithin(map, p, OBSERVATORY_RANGE)) if (t.poi || t.spire) visible[t.id] = 1;
    }
    look(map, visible, p, p.id === capital ? SIGHT.capital : p.fortHp > 0 ? SIGHT.fort : p.poi ? SIGHT.landmark : SIGHT.land);
  }
  for (const a of state.armies) if (a.alive !== false && a.nationId === me) {
    const tile = map.provinces[a.provinceId];
    if (!tile) continue;
    hosts.push(tile);
    look(map, visible, tile, (a.capabilities?.flying ? SIGHT.flyers : SIGHT.host) + farther);
  }
  const memory = memoryOf(state);
  v = { sig, visible, hosts, memory, provinces: null, estimates: new Map() };
  cache.set(state, v);

  const foreign = new Map();
  for (const a of state.armies) if (a.nationId !== me && canSee(state, v, a)) {
    if (!foreign.has(a.provinceId)) foreign.set(a.provinceId, []);
    const estimate = estimateArmy(state, v, a);
    v.estimates.set(a.id, estimate);
    foreign.get(a.provinceId).push(estimate);
  }
  for (const p of map.provinces) if (visible[p.id]) writeReport(state, v, p, foreign.get(p.id));
  return v;
}

/** Writes down what the player now knows of a tile. */
function writeReport(state, v, p, hosts) {
  const { memory } = v, me = state.playerNationId;
  memory.lastSeen[p.id] = state.turn;
  memory.owner[p.id] = p.ownerId ?? null;
  memory.site[p.id] = p.poi ?? null;
  memory.land[p.id] = Object.fromEntries([...LAND_FACTS, ...Object.keys(LAND_MARKS).filter((key) => p[key])].map((key) => [key, p[key]]));
  const report = {};
  if (p.ownerId !== me) {
    if (p.garrison?.length) {
      report.garrison = estimateUnits(state, v, `g${p.id}`, p, p.garrison);
      report.people = p.people;
      if (p.clan) report.clan = p.clan;
    }
    if (p.militia?.length) report.militia = p.militia;
    if (p.fortHp > 0) report.fortHp = p.fortHp;
    if (hosts) report.hosts = hosts.map(a => ({ nationId: a.nationId, count: countUnits(a.squads) + 1 }));
  }
  if (Object.keys(report).length) memory.reports[p.id] = report;
  else delete memory.reports[p.id];
}

/** Word reaches the player of a place and the ground around it, as if a scout had been there. */
export function hearOf(state, tileId) {
  const v = updateVision(state), { col, row } = state.map.provinces[tileId];
  v.provinces = null;
  for (const p of state.map.provinces) if (Math.abs(p.col - col) <= 1 && Math.abs(p.row - row) <= 1 && !v.visible[p.id]) writeReport(state, v, p);
}

/** Keep the present sight until the returned function is called, however much moves meanwhile. */
export function holdVision(state) {
  const v = updateVision(state);
  v.held = true;
  return () => { v.held = false; };
}

const countUnits = units => units.reduce((n, u) => n + (u.count || 0), 0);

function nearestHost(v, tile) {
  let best = Infinity;
  for (const h of v.hosts) best = Math.min(best, Math.max(Math.abs(h.col - tile.col), Math.abs(h.row - tile.row)));
  return best;
}

function canSee(state, v, army) {
  if (army.alive === false) return false;
  if (army.nationId === state.playerNationId) return true;
  if (army.hidden || army.stance === 'hide') return false;
  if (!v.visible[army.provinceId]) return false;
  return army.stance !== 'sneak' || nearestHost(v, state.map.provinces[army.provinceId]) <= 1;
}

export function canSeeArmy(state, army) {
  const v = updateVision(state);
  return Boolean(army) && (v.known === state || state.revealMap ? army.alive !== false : canSee(state, v, army));
}

/** Whether the player's people really see this tile. Rules ask this; full visibility only changes the view. */
export function inSight(state, id) {
  return Boolean(updateVision(state).visible[id]);
}

export function tileSight(state, id) {
  const v = updateVision(state);
  return state.revealMap || v.visible[id] ? VISIBLE : v.memory.lastSeen[id] ? REMEMBERED : UNSEEN;
}

// One level per tile, in tile order.
export function sightLevels(state) {
  const { visible, memory } = updateVision(state);
  return memory.lastSeen.map((turn, id) => state.revealMap || visible[id] ? VISIBLE : turn ? REMEMBERED : UNSEEN);
}

export function tileReport(state, id) {
  const { memory } = updateVision(state);
  return { turn: memory.lastSeen[id], ...memory.reports[id] };
}

// The same report stands for three turns, so it can't be averaged out by waiting.
// Hosts standing next to the enemy count far better than a distant watchtower.
function estimateUnits(state, v, key, tile, units) {
  const near = nearestHost(v, tile);
  const spread = near <= 1 ? .13 : near <= 3 ? .30 : .45;
  const watch = Math.floor(state.turn / 3);
  const roll = salt => hash(state.seed, key, watch, salt);
  const total = countUnits(units);
  const overall = Math.exp((roll('all') + roll('all2') - 1) * spread);
  const seen = [];
  for (const u of units) {
    if (!(u.count > 0)) continue;
    const leader = getUnitDef(u.unitId)?.isCommander;
    // Everyone knows when a warlord is at home.
    if (!(leader && tile.clan) && units.length > 1 && u.count / total < (leader ? .5 : .15) && near > 1 && roll(`miss${u.unitId}`) < .45) continue;
    const count = leader ? u.count : roundCount(u.count * overall * Math.exp((roll(u.unitId) - .5) * spread));
    seen.push({ ...u, count });
  }
  return seen.length ? seen : units.slice(0, 1).map(u => ({ ...u, count: roundCount(u.count * overall) }));
}

function estimateArmy(state, v, army) {
  const squads = army.squads.filter(s => s.count > 0);
  const tile = state.map.provinces[army.provinceId];
  const seen = squads.length ? estimateUnits(state, v, army.id, tile, squads) : [];
  const near = nearestHost(v, tile) <= 1;
  return { ...army, squads: seen, estimated: true, subCommanders: near ? army.subCommanders : [], items: near ? army.items : {},
    totalCount: countUnits(seen) + 1 + (near ? army.subCommanders?.length || 0 : 0),
    movePath: [], plannedTurnPath: [], targetProvinceId: null, interceptArmyId: null };
}

function knownBand(state, v, band) {
  const tile = state.map.provinces[band.provinceId];
  const squads = band.squads.filter(s => s.count > 0);
  return { ...band, squads: squads.length ? estimateUnits(state, v, band.id, tile, squads) : [], estimated: true };
}

function knownTile(state, v, p) {
  const { memory, visible } = v;
  if (visible[p.id]) {
    if (p.ownerId === state.playerNationId || !p.garrison?.length) return p;
    return override(p, { garrison: memory.reports[p.id]?.garrison || [], estimated: true });
  }
  const report = memory.reports[p.id] || {};
  // Word of a claimed throne reaches every court.
  const ownerId = p.throneClaimedBy || memory.owner[p.id];
  const poi = memory.site[p.id];
  // Works raised since the last visit stay unknown.
  const changed = poi !== undefined && poi !== (p.poi ?? null);
  return override(p, {
    ...LAND_MARKS,
    ...memory.land[p.id],
    ...(changed && { poi, spire: poi === null ? null : p.spire }),
    // Nobody knows of a gate, or where it leads, before they have seen it.
    ...(p.link != null && !memory.lastSeen[p.id] && { link: null, neighbors: p.neighbors.filter((id) => id !== p.link) }),
    ownerId, garrison: report.garrison || [], people: report.people || null, clan: report.clan, treasure: null, militia: report.militia || [], fortHp: report.fortHp || 0,
    dominantNationId: ownerId, estimated: true, recruitQueue: [], recruitLoop: false, training: [],
  });
}

// A home is known once its ground has been seen since it was settled. Its fate is only
// known to those who have looked since.
function knownHomes(state, v) {
  const { visible, memory: { lastSeen } } = v;
  return state.wilds.lairs.filter(l => visible[l.id] || (lastSeen[l.id] && lastSeen[l.id] >= (l.since || 0))).map(l => {
    if (visible[l.id]) return l;
    return { ...l, pop: null, next: null, captives: 0, cleared: l.cleared && l.clearedAt <= lastSeen[l.id] };
  });
}

function override(tile, values) {
  const known = Object.create(tile);
  for (const [key, value] of Object.entries(values)) {
    Object.defineProperty(known, key, { value, writable: true, enumerable: true, configurable: true });
  }
  return known;
}

const PUBLIC_EVENTS = new Set(['system', 'throne', 'victory', 'pretender']);

export function knownState(state) {
  if (!state?.map?.provinces || !state.nations) return state;
  const v = updateVision(state);
  if (state.revealMap || v.known === state) return state;
  v.provinces ??= state.map.provinces.map(p => knownTile(state, v, p));
  v.map ??= { ...state.map, provinces: v.provinces };
  const me = state.playerNationId;
  const known = {
    ...state,
    map: v.map,
    armies: state.armies.map(a => a.nationId === me ? a : a.alive !== false && v.estimates.get(a.id)).filter(Boolean),
    warbands: (state.warbands || []).filter(b => b.alive && v.visible[b.provinceId] && (!b.hidden || nearestHost(v, state.map.provinces[b.provinceId]) <= 1)).map(b => knownBand(state, v, b)),
    ...(state.wilds?.lairs && { wilds: { ...state.wilds, lairs: knownHomes(state, v), feuds: (state.wilds.feuds || []).filter(f => f.told), prizes: (state.wilds.prizes || []).filter(q => q.told || v.visible[q.tileId]), nextEvent: null, nextPrize: null } }),
    events: state.events?.filter(e => !(e.nationId || e.foeId || e.battleId) || e.nationId === me || e.foeId === me || PUBLIC_EVENTS.has(e.category) ||
      (e.provinceId != null && v.memory.lastSeen[e.provinceId] >= e.turn)),
  };
  cache.set(known, { ...v, known });
  return known;
}

// Enemies a march would run into. The player's routes only avoid enemies they know of.
export function plannerStops(state, nationId) {
  return hostileStops(nationId === state.playerNationId ? knownState(state) : state, nationId);
}

/** The map a realm plans its marches on. The player's leaves out gates nobody has found. */
export function plannerMap(state, nationId) {
  return nationId === state.playerNationId ? knownState(state).map : state.map;
}
