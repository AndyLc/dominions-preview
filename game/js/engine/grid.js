// Row-major ids are stable across saves. All movement (including overlays and AI)
// follows this graph, never a straight line between screen-space markers.
export function tileAt(map, col, row) {
  return map.provinces[map.grid[row]?.[col]];
}

export function tileCorners(tile, size) {
  const x = tile.col * size, y = tile.row * size;
  return [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }];
}

export function connectGrid(map) {
  for (const p of map.provinces) {
    p.neighbors = [];
    if (!p.passable) continue;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const q = tileAt(map, p.col + dx, p.row + dy);
        if (!q?.passable) continue;
        if (dx && dy && (!tileAt(map, p.col + dx, p.row)?.passable ||
            !tileAt(map, p.col, p.row + dy)?.passable)) continue;
        p.neighbors.push(q.id);
      }
    }
  }
}

// Bucketed Dijkstra: small integer step costs, with stable tie-breaking in
// favour of unobstructed routes when two paths cost the same number of MP.
export function floodGrid(map, start, { goal, friendly, stops, budget = Infinity } = {}) {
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
      for (const next of tiles[id].neighbors) {
        const p = tiles[next];
        if (friendly && p.ownerId !== friendly) continue;
        const alt = d + p.moveCost;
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
  if (!map.provinces[start]?.passable || !map.provinces[goal]?.passable) return null;
  const { prev, cost } = floodGrid(map, start, { ...options, goal });
  if (!Number.isFinite(cost[goal])) return null;
  const path = [];
  for (let id = goal; id !== start; id = prev[id]) path.push(id);
  return path.reverse();
}

export function hostileStops(state, nationId) {
  const ids = new Set();
  for (const p of state.map.provinces) {
    if (p.ownerId !== nationId && (p.garrison.length || (p.ownerId && p.fortHp))) ids.add(p.id);
  }
  for (const a of state.armies) if (a.alive && a.nationId !== nationId) ids.add(a.provinceId);
  return ids;
}

export function turnPath(map, army, stops) {
  const path = [];
  let mp = army.movePoints;
  for (const id of army.movePath) {
    const cost = map.provinces[id].moveCost;
    if (path.length && cost > mp) break;
    path.push(id);
    mp -= cost;
    if (stops.has(id)) break;
  }
  return path;
}

// Store per-tile values with a single shared header. Coordinates, adjacency and
// grid lookup are derived, not saved. No dependence on a particular map seed algorithm.
export function packGrid(map) {
  const { grid, provinces, ...settings } = map;
  const derived = new Set(['id', 'col', 'row', 'x', 'y', 'neighbors', 'wallHp', 'maxWallHp']);
  const fields = [...new Set(provinces.flatMap(Object.keys))].filter(k => !derived.has(k));
  return { ...settings, fields, cells: provinces.map(p => fields.map(k => p[k])) };
}

export function unpackGrid({ fields, cells, ...map }) {
  const { cols, rows, tileSize } = map;
  map.grid = Array.from({ length: rows }, () => []);
  map.provinces = cells.map((cell, id) => {
    const col = id % cols, row = Math.floor(id / cols);
    map.grid[row].push(id);
    const tile = { id, col, row, x: (col + .5) * tileSize, y: (row + .5) * tileSize };
    fields.forEach((k, i) => { tile[k] = cell[i]; });
    return tile;
  });
  connectGrid(map);
  return map;
}
