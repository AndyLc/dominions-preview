// Roads. A road makes every step cost one, through woods, hills and snow alike, and places joined to the
// capital by road pay more. A realm orders a road from any land it holds; crews lay it from the capital's
// end, a few tiles a turn, for as long as the land stays theirs.
import { MINE_POIS, SETTLEMENT_POIS } from '../data/constants.js';

export const ROAD_TRADE = 4, ROADS_PER_TURN = 3;
const PRICE = 10, ROUGH_PRICE = 15;

const ours = (p, nationId) => p.passable && p.ownerId === nationId;

/** Every tile a nation holds that is joined to its capital by unbroken road. */
export function roadNet(state, nationId) {
  const { provinces } = state.map, seat = provinces[state.nations[nationId]?.capitalProvinceId];
  if (!seat || seat.ownerId !== nationId) return new Set();
  // Roads run up to a castle's walls, not through them.
  const net = new Set(seat.structureTiles?.length ? seat.structureTiles : [seat.id]);
  for (const id of net) {
    for (const next of provinces[id].neighbors) if (provinces[next].road && ours(provinces[next], nationId)) net.add(next);
  }
  return net;
}

const TOWERS = new Set(['border_keep', 'watchtower']);
/** Towns, mines and castles have something to send down a road. Lone towers do not. */
export const paysTrade = (state, tile) => (SETTLEMENT_POIS.has(tile.poi) || MINE_POIS.has(tile.poi)) && !TOWERS.has(tile.poi) &&
  tile.id !== state.nations[tile.ownerId]?.capitalProvinceId;

/** The cheapest road from a tile to the capital, or null if our land does not reach that far. */
export function planRoad(state, tileId, nationId) {
  const { provinces } = state.map, net = roadNet(state, nationId);
  if (!net.size || net.has(tileId) || !ours(provinces[tileId], nationId)) return null;
  const cost = new Map([[tileId, 0]]), from = new Map(), open = new Set([tileId]);
  while (open.size) {
    let at = null;
    for (const id of open) if (at === null || cost.get(id) < cost.get(at)) at = id;
    open.delete(at);
    if (net.has(at)) {
      const tiles = [];
      for (let id = at; id !== undefined; id = from.get(id)) if (!provinces[id].road && !net.has(id)) tiles.push(id);
      return { tiles, turns: Math.ceil(tiles.length / ROADS_PER_TURN), gold: tiles.reduce((n, id) => n + (provinces[id].moveCost > 1 ? ROUGH_PRICE : PRICE), 0) };
    }
    const a = provinces[at];
    for (const id of a.neighbors) {
      const b = provinces[id];
      if (!ours(b, nationId) || Math.abs(a.col - b.col) > 1 || Math.abs(a.row - b.row) > 1) continue;
      const step = cost.get(at) + (b.road ? 0.01 : b.moveCost > 1 ? 1.5 : 1) + (a.col !== b.col && a.row !== b.row ? 0.2 : 0);
      if (step >= (cost.get(id) ?? Infinity)) continue;
      cost.set(id, step);
      from.set(id, at);
      open.add(id);
    }
  }
  return null;
}

/** The road being laid through or to this tile, if any. */
export const roadWork = (state, tileId, nationId) => state.roadWorks?.find((r) => r.nationId === nationId && (r.to === tileId || r.tiles.includes(tileId)));

export function startRoad(state, nationId, to, tiles) {
  (state.roadWorks ??= []).push({ nationId, to, tiles });
}

/** A turn of work on every road. Land lost to someone else is left out. */
export function layRoads(state, addEvent) {
  const { provinces } = state.map;
  for (const work of state.roadWorks || []) {
    for (let left = ROADS_PER_TURN; left > 0 && work.tiles.length;) {
      const tile = provinces[work.tiles.shift()];
      if (tile.road || !ours(tile, work.nationId)) continue;
      tile.road = true;
      tile.moveCost = 1;
      left--;
    }
    if (work.tiles.length) continue;
    const to = provinces[work.to];
    if (!roadNet(state, work.nationId).has(to.id)) continue;
    addEvent(state, 'economy', `The road to ${to.name} is finished.${paysTrade(state, to) ? ` It brings in ${ROAD_TRADE} gold a turn.` : ''}`,
      { provinceId: to.id, nationId: work.nationId, built: true });
  }
  if (state.roadWorks) state.roadWorks = state.roadWorks.filter((r) => r.tiles.length);
}
