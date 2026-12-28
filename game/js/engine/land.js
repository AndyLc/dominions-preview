// The land itself: climate and soil, and the buildings a realm raises on it.
import { FACTIONS_BY_ID } from '../data/factions.js';
import { POI_TYPES } from '../data/constants.js';
import { capitalLevel, CAPITAL_LEVELS, getWork, TOP_CAPITAL, WORKS } from '../data/buildings.js';
import { tileAt } from './grid.js';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const TERRAIN_HEAT = { tundra: -1.6, highlands: -.8, wastes: .8, desert: 1.4, swamp: .4 };
const TERRAIN_SOIL = { plains: 3, ford: 3, coast: 2, forest: 2, swamp: 1, highlands: 1, tundra: 1 };
const ROCK = { highlands: 1, wastes: .75, tundra: .65, desert: .5 };
const WILD = { forest: 1.3, tundra: 1, swamp: .9, highlands: .9 };
const SETTLEMENTS = new Set(['hamlet', 'village', 'town', 'city']);
const MINES = new Set(['iron_mine', 'gold_mine', 'deep_quarry']);
const GROWS = { hamlet: 'village', village: 'town' };
const FIELD_CROWD = 900, FARM_GROWTH = 1.03;

/** A steady 0..1 for a tile, so that land never changes and nothing has to be saved. */
const grain = (tile, salt) => {
  let h = Math.imul(tile.id + 1, 2654435761) ^ Math.imul(salt, 1597334677);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};

/** -3 frozen to +3 scorched. The north is cold and the south is hot. */
export function climateOf(map, tile) {
  const south = tile.row / Math.max(1, map.rows - 1) - .5;
  return clamp(Math.round(south * 3.4 + (TERRAIN_HEAT[tile.terrain] || 0) + grain(tile, 1) * .6 - .3), -3, 3);
}

/** 0 barren to 4 rich. Rivers and fords water the land beside them. */
export function soilOf(map, tile) {
  const wet = [[0, -1], [1, 0], [0, 1], [-1, 0]].some(([x, y]) => ['river', 'ford'].includes(tileAt(map, tile.col + x, tile.row + y)?.terrain));
  const luck = grain(tile, 2);
  return clamp((TERRAIN_SOIL[tile.terrain] || 0) + (wet ? 1 : 0) + (luck < .22 ? -1 : luck > .8 ? 1 : 0), 0, 4);
}

/** How many people open land feeds, against the number the map rolled for it. */
export const feeds = (map, tile) => (.4 + .35 * soilOf(map, tile)) * (1 - .14 * Math.abs(climateOf(map, tile)));

const crowd = (tile) => Math.sqrt((tile.population || 0) / 1000);

/** What a building gives here each turn, before the realm's own bonuses: `{ gold, iron, gems, path, guard, muster }`. */
export function workYield(state, tile, id, nationId = tile.ownerId) {
  const { map } = state;
  const faction = FACTIONS_BY_ID[state.nations[nationId]?.factionId];
  const work = getWork(id, faction?.id);
  if (!work) return null;
  const out = { gold: 0, iron: 0 };
  switch (id) {
    case 'farm': {
      const home = tile.terrain === faction?.homeTerrain ? 1 : 0;
      const fit = Math.max(0, 1 - .2 * Math.max(0, Math.abs(climateOf(map, tile) - (faction?.preferredHeat || 0)) - 1));
      const crop = 16 * (Math.min(3500, tile.population || 0) / 1000) ** .65 * Math.min(4, soilOf(map, tile) + home) / 3 * fit;
      // Townsfolk trade more than they till, so big places gain less from fields.
      out.gold = Math.min(22, Math.round(crop > 14 ? 14 + (crop - 14) * .3 : crop));
      break;
    }
    case 'pit':
      out.iron = Math.round((MINES.has(tile.poi) ? 13 : 8 * (ROCK[tile.terrain] || 0)) * (.7 + .6 * grain(tile, 3)));
      break;
    case 'lodge':
      out.gold = Math.round(5 * (WILD[tile.terrain] || 0) * (tile.population > 600 ? .4 : 1));
      break;
    case 'market': {
      if (tile.population < 1000) break;
      const near = map.provinces.filter((p) => p !== tile && p.ownerId === nationId && SETTLEMENTS.has(p.poi) &&
        Math.max(Math.abs(p.col - tile.col), Math.abs(p.row - tile.row)) <= 6).length;
      out.gold = Math.round(11 * crowd(tile) + 2 * Math.min(5, near));
      break;
    }
    case 'rite':
      if (work.fits(tile, climateOf(map, tile))) Object.assign(out, { gems: work.gems, path: work.path });
      break;
    default:
  }
  if (work.guard) out.guard = work.guard;
  if (work.muster) out.muster = work.muster;
  return out;
}

const isGround = (tile) => tile.passable && !tile.isBridge && !['river', 'water', 'ocean', 'ford', 'peak'].includes(tile.terrain);
const worthwhile = (id, y) => Boolean(y && (id === 'farm' || id === 'lodge' || id === 'market' ? y.gold >= 4 : id === 'pit' ? y.iron >= 3 : id === 'rite' ? y.gems : true));

/** A palisade is raised once and looks after itself, so a realm can have any number of them. */
export const takesRoom = (id) => id !== 'palisade';

/** How many buildings a realm can keep: two for each level of its capital, one for each other castle or settlement. */
export function workRoom(state, nationId) {
  const capital = state.nations[nationId]?.capitalProvinceId;
  let room = 0, used = 0;
  for (const p of state.map.provinces) {
    if (p.ownerId !== nationId) continue;
    if (p.building && takesRoom(p.building)) used++;
    if (p.id === capital) room += 2 * capitalLevel(p).level;
    else if (SETTLEMENTS.has(p.poi) || p.poi === 'citadel') room++;
  }
  used += state.orders.filter((o) => o.kind === 'work' && o.nationId === nationId && takesRoom(o.work)).length;
  return { room, used };
}

/** Everything this realm could raise on a tile: `{ ...work, yields, reason }`, with a reason when it cannot. */
export function worksFor(state, tile, nationId = tile.ownerId) {
  const factionId = state.nations[nationId]?.factionId;
  const recruits = SETTLEMENTS.has(tile.poi) || Boolean(tile.poi || tile.folk);
  return Object.keys(WORKS).map((id) => getWork(id, factionId)).filter(Boolean).map((work) => {
    const yields = workYield(state, tile, work.id, nationId);
    const fits = worthwhile(work.id, yields) && (work.id !== 'yard' || recruits);
    return { ...work, yields, reason: fits ? '' : `Needs: ${work.needs.toLowerCase()}` };
  });
}

/** Whether anything at all may be raised on this tile. */
export const canHoldWork = (state, tile) => isGround(tile) && !tile.spire && (tile.structureAnchorId == null || tile.structureAnchorId === tile.id) && !tile.building &&
  !(state.wilds?.lairs || []).some((l) => l.id === tile.id && !l.cleared);

const valueOf = (y) => y.gold + y.iron * 1.3 + (y.gems || 0) * 9 + (y.muster || 0) * 12;
const PAYBACK = 15; // turns over which the price of a building is counted

/** The best places in the realm for new buildings, best return first. One entry for each tile. */
export function bestWorks(state, nationId, limit = 5) {
  const ordered = new Set(state.orders.filter((o) => o.kind === 'work').map((o) => o.tile));
  const out = [];
  for (const tile of state.map.provinces) {
    if (tile.ownerId !== nationId || ordered.has(tile.id) || !canHoldWork(state, tile)) continue;
    const best = worksFor(state, tile, nationId).filter((w) => !w.reason && valueOf(w.yields) > 0)
      .map((work) => ({ tile, work, score: valueOf(work.yields) - (work.gold + work.iron) / PAYBACK }))
      .sort((a, b) => b.score - a.score)[0];
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.score - a.score || a.tile.id - b.tile.id).slice(0, limit);
}

/** The next level of a capital with its price, or null at the top. */
export function nextCapital(tile) {
  const { level } = capitalLevel(tile);
  return level < TOP_CAPITAL ? CAPITAL_LEVELS[level] : null;
}

/** Farms feed people. Fields fill up, hamlets grow into villages and villages into towns. */
export function growFarms(state, addEvent) {
  for (const p of state.map.provinces) {
    if (p.building !== 'farm' || !p.ownerId || p.pillagedUntil > state.turn) continue;
    const next = POI_TYPES[GROWS[p.poi]];
    if (!next && p.population >= (SETTLEMENTS.has(p.poi) ? 9000 : FIELD_CROWD)) continue;
    p.population = Math.round(p.population * FARM_GROWTH);
    if (!next || p.population < next.population) continue;
    const from = POI_TYPES[p.poi];
    p.poi = next.id;
    p.goldIncome += next.goldBonus - from.goldBonus;
    p.ironIncome += next.ironBonus - from.ironBonus;
    addEvent(state, 'economy', `Well fed, ${p.name} has grown into a ${next.name.toLowerCase()}.`, { nationId: p.ownerId, provinceId: p.id });
  }
}
