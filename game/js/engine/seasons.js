/**
 * Winter. Snow slows the march, and rivers and lakes freeze hard enough to walk on until the thaw.
 * Ice never makes a tile `passable`: nobody builds on it, owns it or starts there.
 */
import { canEnterTile, connectGrid, tileAt } from './grid.js';
import { climateOf } from './land.js';

const TURNS = 3, WINTER = 3; // turns in a season, and winter's place in the year
/** Share of a host lost when the ice breaks under it. */
export const DROWNED = .3;

const seasonOf = (turn) => Math.floor((turn - 1) / TURNS) % 4;
const isIcebound = (state) => (state.globalEnchantments || []).some((g) => g.spellId === 'grip_of_winter');
const isSea = (tile) => tile.isSea || tile.terrain === 'ocean';
const isWater = (tile) => tile.isRiver || tile.terrain === 'river' || isSea(tile);

/** The warmest climate that freezes this turn, or -9 outside winter. Some winters are harder than others. */
export function frostLine(state, turn = state.turn) {
  const year = Math.floor((turn - 1) / (TURNS * 4)), hard = (Math.imul(state.seed + year * 7 + 1, 2654435761) >>> 0) % 3 === 0 ? 1 : 0;
  const winter = seasonOf(turn) === WINTER ? ((turn - 1) % TURNS ? 0 : -1) + hard : -9;
  return isIcebound(state) ? Math.max(winter, 0) : winter;
}

const waters = new WeakMap();

/**
 * How cold each river tile and lake is. A lake freezes whole. The open sea never does.
 * @returns {Map<object, number>} tile -> climate
 */
function freshWater(map) {
  let fresh = waters.get(map);
  if (fresh) return fresh;
  fresh = new Map();
  const seen = new Set(), { cols, rows } = map;
  for (const start of map.provinces) {
    if (start.passable || !isWater(start) || seen.has(start.id)) continue;
    if (!isSea(start)) {
      fresh.set(start, climateOf(map, start));
      continue;
    }
    const body = [start];
    let open = false, warmth = 0;
    seen.add(start.id);
    for (const p of body) {
      open ||= !p.col || !p.row || p.col === cols - 1 || p.row === rows - 1;
      warmth += climateOf(map, p);
      for (const [x, y] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
        const q = tileAt(map, p.col + x, p.row + y);
        if (q && isSea(q) && !seen.has(q.id)) {
          seen.add(q.id);
          body.push(q);
        }
      }
    }
    if (!open) for (const p of body) fresh.set(p, Math.round(warmth / body.length));
  }
  waters.set(map, fresh);
  return fresh;
}

/** Whether a frozen tile will be open water once this turn has played out. */
export const iceBreaks = (tile) => tile?.frozen === 'thin';

/** The nearest bank a drowning host can crawl onto, its own land first. */
function bankFor(state, tile, caps, nationId) {
  const { map } = state, held = new Set(state.armies.filter((a) => a.alive && a.nationId !== nationId).map((a) => a.provinceId));
  for (const b of state.warbands || []) if (b.alive) held.add(b.provinceId);
  for (let r = 1; r < 9; r++) {
    let best = null;
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      const p = Math.max(Math.abs(x), Math.abs(y)) === r && tileAt(map, tile.col + x, tile.row + y);
      if (!p?.passable || held.has(p.id)) continue;
      const cost = p.ownerId === nationId && nationId ? 0 : p.ownerId ? (p.fortHp > 0 || p.militia?.length ? 9 : 2) : p.garrison?.length ? 9 : 1;
      if (cost < 9 && (!best || cost < best.cost)) best = { p, cost };
    }
    if (best) return best.p;
  }
  return null;
}

const thin = (squads) => {
  let lost = 0;
  for (const s of squads) {
    const gone = Math.round(s.count * DROWNED);
    s.count -= gone;
    lost += gone;
  }
  return lost;
};

function breakIce(state, broken, addEvent) {
  for (const army of state.armies) {
    if (!army.alive || !broken.has(army.provinceId)) continue;
    const tile = state.map.provinces[army.provinceId];
    if (canEnterTile(tile, army.capabilities)) continue;
    const bank = bankFor(state, tile, army.capabilities, army.nationId), lost = thin(army.squads || []);
    army.squads = (army.squads || []).filter((s) => s.count > 0);
    army.movePath = [];
    army.targetProvinceId = null;
    if (bank) army.provinceId = bank.id;
    else army.alive = false;
    addEvent(state, 'conquest', `The ice broke under ${army.name}. ${lost ? `${lost} drowned` : 'Nobody drowned'}${bank ? `, and the rest came ashore at ${bank.name}` : ''}.`,
      { nationId: army.nationId, armyId: army.id, provinceId: (bank || tile).id });
  }
  for (const band of state.warbands || []) {
    if (!band.alive || !broken.has(band.provinceId)) continue;
    const bank = bankFor(state, state.map.provinces[band.provinceId], null, null);
    thin(band.squads);
    band.squads = band.squads.filter((s) => s.count > 0);
    if (bank && (band.squads.length || band.commanderUnitId)) band.provinceId = bank.id;
    else band.alive = false;
  }
}

/** Snow and ice for the turn that is starting. */
export function turnSeasons(state, addEvent) {
  const { map } = state, line = frostLine(state), next = frostLine(state, state.turn + 1), homes = new Set((state.wilds?.lairs || []).filter((h) => !h.cleared).map((h) => h.id));
  const before = map.provinces.some((p) => p.frozen), broken = new Set();
  let changed = false;
  if (line > -9 || before || map.provinces.some((p) => p.snow)) {
    for (const p of map.provinces) {
      if (isWater(p)) continue;
      if (climateOf(map, p) <= line) p.snow = true;
      else delete p.snow;
    }
    for (const [p, cold] of freshWater(map)) {
      const frozen = cold <= line && !homes.has(p.id);
      if (frozen !== Boolean(p.frozen)) changed = true;
      if (frozen) p.frozen = cold <= next ? 'firm' : 'thin';
      else if (p.frozen) {
        delete p.frozen;
        broken.add(p.id);
      }
    }
  }
  if (changed) connectGrid(map);
  if (broken.size) breakIce(state, broken, addEvent);
  const frozen = map.provinces.filter((p) => p.frozen), me = { nationId: state.playerNationId, season: true };
  if (!before && frozen.length) addEvent(state, 'conquest', 'Winter is here. Rivers and lakes in the cold lands have frozen and can be crossed on foot. Snow slows every march off the roads.', me);
  else if (frozen.some(iceBreaks)) addEvent(state, 'conquest', `The ice will break when this turn ends. Any host still on it will lose ${Math.round(DROWNED * 10)} men in 10.`, me);
  else if (before && !frozen.length) addEvent(state, 'conquest', 'The thaw has come. Rivers and lakes are open water again.', me);
}
