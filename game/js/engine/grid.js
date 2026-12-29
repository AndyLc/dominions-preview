import { packTable, unpackTable } from './pack.js';

// Row-major ids are stable across saves. All movement (including overlays and AI)
// follows this graph, never a straight line between screen-space markers.
export function tileAt(map, col, row) {
  return map.provinces[map.grid[row]?.[col]];
}

export function getStructureAnchor(map, tileOrId) {
  const tile = typeof tileOrId === 'object' ? tileOrId : map.provinces[tileOrId];
  return tile?.structureAnchorId == null ? tile : map.provinces[tile.structureAnchorId];
}

export function getStructureTiles(map, tileOrId) {
  const tile = getStructureAnchor(map, tileOrId);
  if (!tile) return [];
  return tile.structureTiles?.length ? tile.structureTiles.map(id => map.provinces[id]) : [tile];
}

export function structureCenter(tile, size) {
  return { x: tile.x + ((tile.structureW || 1) - 1) * size / 2,
    y: tile.y + ((tile.structureH || 1) - 1) * size / 2 };
}

export function tileCorners(tile, size) {
  const x = tile.col * size, y = tile.row * size;
  return [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }];
}

// Bits 0–3 follow the top/right/bottom/left edges. Bits 4–7 fill the
// inside elbows where both adjacent tiles belong to us but the diagonal doesn't.
export function frontierMask(map, tile) {
  const owner = tile.ownerId;
  if (!owner || !tile.passable) return 0;
  const same = (dx, dy) => {
    const other = tileAt(map, tile.col + dx, tile.row + dy);
    return other?.passable && other.ownerId === owner;
  };
  const n = same(0,-1), e = same(1,0), s = same(0,1), w = same(-1,0);
  let mask = (n ? 0 : 1) | (e ? 0 : 2) | (s ? 0 : 4) | (w ? 0 : 8);
  if (n && e && !same(1,-1)) mask |= 16;
  if (e && s && !same(1,1)) mask |= 32;
  if (s && w && !same(-1,1)) mask |= 64;
  if (w && n && !same(-1,-1)) mask |= 128;
  return mask;
}

export function canEnterTile(tile, caps = null) {
  if (!tile) return false;
  if (tile.frozen) return true;
  if (tile.isSea || tile.terrain === 'ocean') return Boolean(caps?.sea);
  if (tile.passable) return true;
  if (tile.isRiver || tile.terrain === 'river') return Boolean(caps?.flying || caps?.amphibious || caps?.sea);
  if (tile.terrain === 'peak') return Boolean(caps?.flying || caps?.mountaineer);
  return false;
}

export function tileMoveCost(tile, caps = null) {
  if (tile.frozen) return caps?.flying || caps?.amphibious || caps?.sea ? 1 : 2;
  if (tile.isRiver || tile.terrain === 'river' || tile.isSea || tile.terrain === 'ocean') return 1;
  if (tile.terrain === 'peak') return caps?.flying ? 2 : 3;
  return caps?.flying ? 1 : (tile.moveCost || 1) + (tile.snow && !tile.road ? 1 : 0);
}

// The same corner check drives the static ground graph, special movement and
// the eight crossing indicators. Path searches only allocate the ID list.
function neighbors(map, tileId, caps, details) {
  const p = map.provinces[tileId], result = [];
  if (!p) return result;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const q = tileAt(map, p.col + dx, p.row + dy);
    if (!q) continue;
    const allowed = canEnterTile(q, caps);
    const corner = dx && dy && !caps?.flying && (!canEnterTile(tileAt(map, q.col, p.row), caps) ||
      !canEnterTile(tileAt(map, p.col, q.row), caps));
    const passable = allowed && !corner;
    if (!details) {
      if (passable) result.push(q.id);
      continue;
    }
    const reason = !allowed ? (q.isRiver ? 'river' : q.isSea ? 'ocean' : q.terrain) : corner ? 'corner' : null;
    const special = !passable ? null : q.frozen ? 'ice' : q.isBridge || q.terrain === 'ford' ? 'bridge' :
      !q.passable ? (caps?.flying ? 'flying' : q.terrain === 'peak' ? 'mountaineer' : 'amphibious') :
      caps?.flying && dx && dy && (!tileAt(map, q.col, p.row)?.passable || !tileAt(map, p.col, q.row)?.passable) ? 'flying' : null;
    result.push({ id: q.id, dx, dy, passable, reason, special });
  }
  // Portals and tunnels join two far tiles as if they were neighbours.
  if (!details && p.link != null && canEnterTile(map.provinces[p.link], caps)) result.push(p.link);
  return result;
}

// Each way of moving has one lasting graph, rebuilt by connectGrid when ice forms or breaks.
// Keyed by the tiles: the player's fogged map shares the real one's grid but not its terrain.
const graphs = new WeakMap();

export function getPassableNeighbors(map, tileId, caps = null) {
  let byCaps = graphs.get(map.provinces);
  if (!byCaps) graphs.set(map.provinces, byCaps = new Map());
  const key = caps ? (caps.flying ? 1 : 0) | (caps.amphibious ? 2 : 0) | (caps.sea ? 4 : 0) | (caps.mountaineer ? 8 : 0) : 0;
  let lists = byCaps.get(key);
  if (!lists) byCaps.set(key, lists = []);
  return lists[tileId] ??= neighbors(map, tileId, caps, false);
}

export function getNeighborCrossability(map, tileId, caps = null) {
  return neighbors(map, tileId, caps, true);
}

export function connectGrid(map) {
  graphs.delete(map.provinces);
  for (const p of map.provinces) p.neighbors = canEnterTile(p) ? getPassableNeighbors(map, p.id) : [];
}

// Bucketed Dijkstra: small integer step costs, with stable tie-breaking in
// favour of unobstructed routes when two paths cost the same number of MP.
export function floodGrid(map, start, { goal, friendly, stops, budget = Infinity, caps = null } = {}) {
  const tiles = map.provinces;
  const cost = new Float64Array(tiles.length).fill(Infinity);
  const prev = new Int32Array(tiles.length).fill(-1);
  const risks = new Uint16Array(tiles.length);
  const length = new Float64Array(tiles.length);
  const buckets = [[start]];
  cost[start] = 0;
  for (let d = 0; d < buckets.length; d++) {
    for (const id of buckets[d] || []) {
      if (cost[id] !== d) continue;
      if (id === goal) return { cost, prev };
      const blocked = id !== start && stops?.has(id);
      if (blocked && budget !== Infinity) continue;
      const risk = risks[id] + (blocked ? 1 : 0);
      for (const next of caps ? getPassableNeighbors(map, id, caps) : tiles[id].neighbors) {
        const p = tiles[next];
        if (friendly && p.ownerId !== friendly) continue;
        const alt = d + tileMoveCost(p, caps);
        if ((alt > budget && d > 0) || alt > cost[next]) continue;
        const span = length[id] + (p.col !== tiles[id].col && p.row !== tiles[id].row ? Math.SQRT2 : 1);
        if (alt === cost[next] && (risks[next] < risk || (risks[next] === risk && length[next] <= span))) continue;
        if (cost[next] !== alt) (buckets[alt] ??= []).push(next);
        cost[next] = alt;
        risks[next] = risk;
        length[next] = span;
        prev[next] = id;
      }
    }
  }
  return { cost, prev };
}

export function gridPath(map, start, goal, options = {}) {
  if (!canEnterTile(map.provinces[start], options.caps) || !canEnterTile(map.provinces[goal], options.caps)) return null;
  const { prev, cost } = floodGrid(map, start, { ...options, goal });
  if (!Number.isFinite(cost[goal])) return null;
  const path = [];
  for (let id = goal; id !== start; id = prev[id]) path.push(id);
  return path.reverse();
}

export function hostileStops(state, nationId) {
  const ids = new Set();
  for (const p of state.map.provinces) {
    if (p.ownerId !== nationId && (p.garrison.length || (p.ownerId && (p.fortHp || p.militia?.length)))) {
      for (const id of p.structureTiles || [p.id]) ids.add(id);
    }
  }
  for (const a of state.armies) if (a.alive && a.nationId !== nationId) {
    for (const id of state.map.provinces[a.provinceId]?.structureTiles || [a.provinceId]) ids.add(id);
  }
  for (const band of state.warbands || []) if (band.alive) ids.add(band.provinceId);
  for (const id of fortGround(state.map, nationId)) ids.add(id);
  return ids;
}

/** A fort holds the ground around it: nobody marches past a rival's walls in one turn. */
export function fortGround(map, nationId = null) {
  const ids = new Set();
  for (const p of map.provinces) {
    if (!p.ownerId || p.ownerId === nationId || !p.fortHp) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const q = tileAt(map, p.col + dx, p.row + dy);
      if (q?.passable) ids.add(q.id);
    }
  }
  return ids;
}

/** How many turns this host needs to walk its path, or 0 if it has none. */
export function marchTurns(map, army, stops, caps = null) {
  let left = (army.movePath || []).slice();
  let provinceId = army.provinceId;
  let turns = 0;
  while (left.length) {
    const leg = turnPath(map, { ...army, provinceId, movePath: left }, stops, caps);
    turns++;
    if (!leg.length) break;
    provinceId = leg.at(-1);
    left = left.slice(leg.length);
  }
  return turns;
}

export function turnPath(map, army, stops, caps = null) {
  caps ??= army.capabilities;
  const path = [];
  let mp = army.movePoints;
  for (const id of army.movePath) {
    if (caps && !getPassableNeighbors(map, path.at(-1) ?? army.provinceId, caps).includes(id)) break;
    const cost = tileMoveCost(map.provinces[id], caps);
    if (path.length && cost > mp) break;
    path.push(id);
    mp -= cost;
    if (stops?.has(id)) break;
  }
  return path;
}

// Coordinates, adjacency and grid lookup are derived, not saved.
export function packGrid({ grid, provinces, ...settings }) {
  return { ...settings, tiles: packTable(provinces.map(({ id, col, row, x, y, neighbors, ...tile }) => tile)) };
}

export function unpackGrid({ tiles, fields, cells, ...map }) {
  const { cols, rows, tileSize } = map;
  map.grid = Array.from({ length: rows }, () => []);
  // Older saves list every value of every tile.
  const saved = tiles ? unpackTable(tiles) : cells.map((cell) => Object.fromEntries(fields.map((k, i) => [k, cell[i]])));
  map.provinces = saved.map((tile, id) => {
    const col = id % cols, row = Math.floor(id / cols);
    map.grid[row].push(id);
    return { id, col, row, x: (col + .5) * tileSize, y: (row + .5) * tileSize, ...tile };
  });
  connectGrid(map);
  return map;
}
