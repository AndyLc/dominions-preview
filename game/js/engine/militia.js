// The people of a place defend it: a small local guard on every settlement, mine and fort a realm holds.
// It costs nothing, cannot leave, and comes back slowly after it has been beaten.
import { FACTIONS } from '../data/factions.js';
import { describePeople } from '../data/independents.js';
import { getUnitLore } from '../data/discoveries.js';
import { getUnitDef } from '../data/units.js';
import { peopleTroops, isSite } from './discovery.js';
import { getUnitPower } from './gameState.js';

// Strength of a full guard in the first turns. It grows with the age of the realm, up to double.
const GUARD = { hamlet: 110, village: 170, town: 250, city: 360, farm: 90, iron_mine: 130, gold_mine: 150, mercenary_camp: 220, deep_gate: 200 };
const SITE_GUARD = 120, FORT_GUARD = 240;
const FRESH = .4, DAILY = .12, REST = 2;

const basics = new Map();
/** The plainest soldier a realm raises. */
function basicTroop(factionId) {
  if (!basics.has(factionId)) {
    const roster = FACTIONS.find((f) => f.id === factionId)?.roster || [];
    const plain = roster.map(getUnitDef).filter((u) => u && !u.isCommander && !u.isSacred && !getUnitLore(u.id) && u.role !== 'siege')
      .sort((a, b) => a.costGold - b.costGold || getUnitPower(a.id) - getUnitPower(b.id))[0];
    basics.set(factionId, plain?.id || 'ind_militia');
  }
  return basics.get(factionId);
}

export const militiaPower = (tile) => (tile.militia || []).reduce((n, s) => n + getUnitPower(s.unitId) * s.count, 0);
export const militiaCount = (tile) => (tile.militia || []).reduce((n, s) => n + s.count, 0);

/** The local guard at full strength, in the units used for armies. */
export function militiaGoal(state, tile) {
  if (!tile.ownerId || (!isSite(tile) && !tile.guardBonus) || (tile.structureAnchorId != null && tile.structureAnchorId !== tile.id)) return 0;
  const base = !isSite(tile) ? 0 : tile.spire ? FORT_GUARD : GUARD[tile.poi] || SITE_GUARD;
  return base * (1 + Math.min(1, state.turn * .03)) + (tile.guardBonus || 0);
}

function guardUnit(state, tile) {
  const local = describePeople(tile.folk)?.settles ? peopleTroops(tile.folk).find((id) => getUnitDef(id).costGold <= 24) : null;
  return local || basicTroop(state.nations[tile.ownerId]?.factionId);
}

function fill(state, tile, power, atLeast = 1) {
  const unitId = tile.militia?.[0]?.unitId || guardUnit(state, tile);
  const count = Math.max(atLeast, Math.round(power / getUnitPower(unitId)));
  if (count > militiaCount(tile)) tile.militia = [{ unitId, count }];
}

/** How many more men a building or a stronger seat adds to the guard of this tile. */
export const guardsFor = (state, tile, power) => Math.max(1, Math.round(power / getUnitPower(tile.militia?.[0]?.unitId || guardUnit(state, tile))));

/** Called when land changes hands. The new owner's guard starts small. */
export function postMilitia(state, tile, part = FRESH) {
  delete tile.militia;
  const goal = militiaGoal(state, tile);
  if (goal) fill(state, tile, goal * part);
}

/** Every guard trains up a little each turn, unless raiders have only just been through. */
export function drillMilitia(state) {
  for (const tile of state.map.provinces) {
    if (!tile.ownerId) {
      if (tile.militia) delete tile.militia;
      continue;
    }
    const goal = militiaGoal(state, tile), power = militiaPower(tile);
    if (power >= goal || (tile.routedAt && state.turn - tile.routedAt < REST)) continue;
    // A guard of a few men still gains one now and then.
    fill(state, tile, Math.min(goal, power + goal * DAILY), militiaCount(tile) + (state.turn % 3 ? 0 : 1) || 1);
  }
}

/** The guard as a host without a commander, so that it can stand beside any army. */
export function militiaHost(tile) {
  if (!militiaCount(tile)) return null;
  return { id: `guard_${tile.id}`, name: `Local guard of ${tile.name}`, isGarrison: true, commanderUnitId: null, commanderHp: 0,
    squads: tile.militia.map((s) => ({ ...s })), subCommanders: [], items: {}, gems: {}, doctrine: 'balanced', formation: 'line' };
}

/** What is left of the guard after a battle. A beaten guard scatters. */
export function settleMilitia(state, tile, summary, won) {
  if (!militiaCount(tile)) return;
  const left = (summary || []).find((s) => s.armyId === `guard_${tile.id}`)?.squads || [];
  tile.militia = won ? left.filter((s) => s.count > 0).map((s) => ({ unitId: s.unitId, count: s.count })) : [];
  if (!tile.militia.length) {
    delete tile.militia;
    tile.routedAt = state.turn;
  }
}
