// Procedural Dark-Fantasy Realm Map Generator for Thrones of Ash
// Generates Lloyd-relaxed, strictly-clipped Voronoi provinces on an organic continent,
// connected road graph, balanced starting capitals, contested Ascension Thrones,
// hidden Magic Sites, and distance-scaled independent garrisons.

import { SeededRNG } from '../rng.js';
import { MAP_PRESETS, TERRAIN_TYPES, SPIRE_TYPES } from '../data/constants.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { getUnitDef } from '../data/units.js';

// ---------------------------------------------------------------------------
// Atmospheric Dark-Fantasy Province & Magic Site Names (120 unique names)
// ---------------------------------------------------------------------------

const PROVINCE_NAMES = [
  'Ashenford', 'Cinderhollow', 'Dreadmoor', 'Ironspire', 'Blackbarrow',
  'Frostwatch', 'Gloomfen', 'Sunscar', 'Oakhaven', 'Bloodvale',
  'Rimegate', 'Skullcrag', "Vael's Reach", 'Wraithfen', 'Marrowkeep',
  'Thornspire', 'Shattered Basin', 'Ashveil', 'Blighthollow', 'Cinderpeak',
  'Coldharbor', "Crow's Rest", 'Darkwater', 'Duskhold', 'Emberfall',
  'Fallowmere', 'Gravewatch', 'Greycrag', 'Grimstead', 'Harrowdale',
  'Hollowfen', 'Ironcrag', 'Misthaven', 'Mournstead', 'Nightspire',
  'Palewatch', 'Pyrehold', 'Ravenmoor', 'Redmarsh', 'Rimestone',
  'Rotwood', 'Ruinford', 'Saltcrag', 'Scarhaven', 'Shadowfen',
  'Sootvale', 'Spirefall', 'Starfall', 'Stonebarrow', 'Stormwatch',
  'Sunken Vale', 'Tarnhold', 'Torchwood', 'Umbervale', 'Veilmoor',
  'Vesperhold', 'Weeping Fen', 'Whitecrag', 'Witherwood', 'Wyrmscar',
  'Yewbarrow', 'Bleakford', 'Barrowdowns', 'Dunwatch', 'Frostmire',
  'Cragspire', 'Bonefield', 'Oathmark', 'Ashbarrow', 'Dreadspire',
  // Expanded dark-fantasy realm provinces (50 additional unique names)
  'Aldergrave', 'Anvilreach', 'Baneward', 'Basalt Crossing', 'Bitterfen',
  'Blackhearth', 'Blighted Reach', 'Brimstone Vale', 'Broken Crown', 'Cairnwatch',
  'Charred Hollow', 'Cinderbridge', 'Corpsewood', 'Cragmoor', 'Crimson Ford',
  'Daggerfall', 'Deadwater', 'Deepforge', 'Dirgehold', 'Drakenscar',
  'Dreadgate', 'Dunbarrow', 'Ebonspire', 'Eldergloom', 'Fenmarch',
  'Flamecrag', 'Gallowsmere', 'Gloomwatch', 'Gnarlwood', 'Gravehollow',
  'Grimhaven', 'Harrowgate', 'Hexmire', 'Highbarrow', 'Hoarfrost',
  'Ironmarch', 'Kraghold', 'Lamentation', 'Mirewatch', 'Moonscar',
  'Mournwood', 'Netherford', 'Oathbreaker', 'Obsidian Crag', 'Palebarrow',
  'Plaguefen', 'Rimehaven', 'Ruinspire', 'Sablehold', 'Shroudvale',
];

const SITE_NAMES_BY_PATH = {
  F: ['Cinder Forge', 'Smoldering Caldera', 'Pyre of First Ash', 'Brimstone Vent', 'Solar Brazier', 'Obsidian Furnace'],
  A: ['Stormspire Cairn', 'Tempest Aerie', 'Howling Crag', 'Lightning Monolith', 'Wind-Carved Arch', 'Gale Pillar'],
  W: ['Sunken Grotto', 'Glacial Font', 'Abyssal Well', 'Tide-Carved Vault', 'Rime Spring', 'Weeping Cistern'],
  E: ['Ironroot Cavern', 'Basalt Vein', 'Runed Quarry', 'Deep-Forge Hollow', 'Amber Fault', 'Gromril Seam'],
  S: ['Starfall Crater', 'Astral Menhir', 'Celestial Orrery', 'Silver Obelisk', 'Void Rift', 'Veil Observatory'],
  D: ['Barrow Mound', 'Ossuary Crypt', 'Wraith-Crowned Tumulus', 'Ashen Catacomb', 'Shroud Well', 'Silent Necropolis'],
  N: ['Blood-Root Grove', 'Whispering Glade', 'Heartwood Circle', 'Briar Sanctum', 'Verdant Hollow', 'Feral Cairn'],
  B: ['Crimson Altar', 'Sacrificial Pit', 'Sanguine Font', 'Flayed Obelisk', 'Blood-Moon Cairn', 'Chalice Vault'],
};

const THRONE_KEYS = [
  'throne_fire',
  'throne_death',
  'throne_stars',
  'throne_iron',
  'throne_frost',
  'throne_blood',
  'throne_verdant',
];

const ALL_TERRAINS = Object.keys(TERRAIN_TYPES);

// ---------------------------------------------------------------------------
// 2D Computational Geometry: Organic Concave Continent & Exact Clipped Voronoi
// ---------------------------------------------------------------------------

function cross2D(o, a, b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function pointInPolygon(x, y, poly) {
  if (!poly || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointToSegmentDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function distToPolygonBoundary(px, py, poly) {
  let minD = Infinity;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const d = pointToSegmentDist(px, py, a.x, a.y, b.x, b.y);
    if (d < minD) minD = d;
  }
  return minD;
}

function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Generates an organic CONCAVE dark-fantasy continent perimeter with multi-octave
 * angular radial noise, dramatic coastal bays, jutting peninsulas, and subtle fjord crags.
 * Star-shaped around (cx, cy) so it is guaranteed simple (non-self-intersecting) while
 * cleanly breaking the smooth convex-hull egg shape.
 */
function buildContinentBoundary(width, height, rng) {
  const cx = width * 0.5;
  const cy = height * 0.5;
  const rx = width * 0.5 - 48;
  const ry = height * 0.5 - 48;

  const p1 = rng.range(0, Math.PI * 2);
  const p2 = rng.range(0, Math.PI * 2);
  const p3 = rng.range(0, Math.PI * 2);
  const p4 = rng.range(0, Math.PI * 2);
  const p5 = rng.range(0, Math.PI * 2);

  // Carve 3-5 distinct deep coastal bays & bold jutting peninsulas at well-separated azimuths
  const bayCount = rng.int(3, 5);
  const baseAngle = rng.range(0, Math.PI * 2);
  const bays = [];
  for (let b = 0; b < bayCount; b++) {
    const angle = baseAngle + (b / bayCount) * Math.PI * 2 + rng.range(-0.28, 0.28);
    bays.push({
      angle,
      depth: rng.range(0.24, 0.35),
      width: rng.range(0.26, 0.40),
    });
  }

  const peninsulas = [];
  for (let p = 0; p < bayCount; p++) {
    const angle = baseAngle + ((p + 0.5) / bayCount) * Math.PI * 2 + rng.range(-0.22, 0.22);
    peninsulas.push({
      angle,
      reach: rng.range(0.09, 0.16),
      width: rng.range(0.28, 0.44),
    });
  }

  const pts = [];
  const samples = 156;
  for (let i = 0; i < samples; i++) {
    const a = (i / samples) * Math.PI * 2;
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);

    // Sculpted dark-fantasy continent silhouette with multi-octave angular harmonics
    const sqBlend = 1 / Math.pow(Math.pow(Math.abs(cosA), 2.8) + Math.pow(Math.abs(sinA), 2.8), 1 / 2.8);
    let r = (0.81 + 0.08 * Math.min(1.15, sqBlend)) * (
      1 +
      0.085 * Math.cos(2 * a + p1) +
      0.068 * Math.sin(3 * a + p2) +
      0.046 * Math.cos(5 * a + p3) +
      0.028 * Math.sin(7 * a + p4) +
      0.018 * Math.cos(11 * a + p5)
    );

    // Apply dramatic concave bays & fjords
    for (const bay of bays) {
      const da = angleDiff(a, bay.angle);
      r -= bay.depth * Math.exp(-(da * da) / (2 * bay.width * bay.width));
    }
    // Apply rugged peninsulas
    for (const pen of peninsulas) {
      const da = angleDiff(a, pen.angle);
      r += pen.reach * Math.exp(-(da * da) / (2 * pen.width * pen.width));
    }

    // Gentle fjord crag jitter along coastal segments
    r += rng.range(-0.016, 0.016);
    r = Math.max(0.46, Math.min(1.01, r));

    const x = Math.max(30, Math.min(width - 30, cx + cosA * rx * r));
    const y = Math.max(30, Math.min(height - 30, cy + sinA * ry * r));
    pts.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
  }
  return pts;
}

/**
 * Clips a polygon (convex or simple concave) against the half-plane:
 * (p - mid) . normal <= 0   (keeps the side closer to site A than site B).
 */
function clipPolygonHalfPlane(poly, ax, ay, bx, by) {
  if (!poly || poly.length < 3) return [];
  const mx = (ax + bx) * 0.5;
  const my = (ay + by) * 0.5;
  const nx = bx - ax;
  const ny = by - ay;

  const out = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const curr = poly[i];
    const next = poly[(i + 1) % n];
    const dCurr = (curr.x - mx) * nx + (curr.y - my) * ny;
    const dNext = (next.x - mx) * nx + (next.y - my) * ny;
    const currIn = dCurr <= 1e-6;
    const nextIn = dNext <= 1e-6;

    if (currIn && nextIn) {
      out.push(next);
    } else if (currIn && !nextIn) {
      const t = dCurr / (dCurr - dNext);
      out.push({ x: curr.x + t * (next.x - curr.x), y: curr.y + t * (next.y - curr.y) });
    } else if (!currIn && nextIn) {
      const t = dCurr / (dCurr - dNext);
      out.push({ x: curr.x + t * (next.x - curr.x), y: curr.y + t * (next.y - curr.y) });
      out.push(next);
    }
  }
  return out;
}

function cleanPolygon(poly) {
  if (!poly || poly.length < 3) return poly || [];
  const cleaned = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.75) {
      cleaned.push({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
    }
  }
  if (cleaned.length > 2) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= 0.75) {
      cleaned.pop();
    }
  }
  return cleaned;
}

function computeVoronoiCells(sites, boundaryPoly) {
  const cells = new Array(sites.length);
  for (let i = 0; i < sites.length; i++) {
    let poly = boundaryPoly.slice();
    const si = sites[i];
    // Sort other sites by distance for faster early clipping
    const order = [];
    for (let j = 0; j < sites.length; j++) {
      if (i === j) continue;
      const dx = sites[j].x - si.x;
      const dy = sites[j].y - si.y;
      order.push({ j, d2: dx * dx + dy * dy });
    }
    order.sort((a, b) => a.d2 - b.d2);
    for (let k = 0; k < order.length; k++) {
      const sj = sites[order[k].j];
      poly = clipPolygonHalfPlane(poly, si.x, si.y, sj.x, sj.y);
      if (poly.length < 3) break;
    }
    cells[i] = cleanPolygon(poly);
  }
  return cells;
}

function polygonCentroid(poly, fallback) {
  if (!poly || poly.length < 3) return fallback;
  let area2 = 0;
  let cx = 0;
  let cy = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p0 = poly[i];
    const p1 = poly[(i + 1) % n];
    const c = p0.x * p1.y - p1.x * p0.y;
    area2 += c;
    cx += (p0.x + p1.x) * c;
    cy += (p0.y + p1.y) * c;
  }
  if (Math.abs(area2) < 1e-4) return fallback;
  return { x: cx / (3 * area2), y: cy / (3 * area2) };
}

/**
 * Checks whether two clipped Voronoi polygons share an actual border edge
 * (at least 2 vertices matching within epsilon, separated by > minEdgeLen).
 */
function sharedVoronoiEdgeLength(polyA, polyB) {
  if (!polyA || !polyB || polyA.length < 3 || polyB.length < 3) return 0;
  const matches = [];
  const eps = 2.4;
  for (let i = 0; i < polyA.length; i++) {
    const a = polyA[i];
    for (let j = 0; j < polyB.length; j++) {
      const b = polyB[j];
      if (Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps) {
        matches.push(a);
        break;
      }
    }
  }
  if (matches.length < 2) return 0;
  let maxDist = 0;
  for (let i = 0; i < matches.length; i++) {
    for (let j = i + 1; j < matches.length; j++) {
      const d = Math.hypot(matches[i].x - matches[j].x, matches[i].y - matches[j].y);
      if (d > maxDist) maxDist = d;
    }
  }
  return maxDist;
}

function touchesContinentHull(poly, boundaryPoly) {
  const eps = 4.0;
  for (const p of poly) {
    if (distToPolygonBoundary(p.x, p.y, boundaryPoly) <= eps) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Scenic River Generation Along Voronoi Province Borders
// ---------------------------------------------------------------------------

/**
 * Generates 2-4 scenic rivers flowing along Voronoi province borders from
 * interior highlands/mountains down to the organic coastline.
 */
function generateRivers(cells, terrains, boundaryPoly, presetId, rng) {
  const eps = 3.2;
  const nodes = []; // { id, x, y, provs: Set, adj: Set, isCoast, elevation, coastHops }

  const findOrCreateNode = (x, y, provId) => {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (Math.abs(n.x - x) <= eps && Math.abs(n.y - y) <= eps) {
        n.provs.add(provId);
        return n.id;
      }
    }
    const id = nodes.length;
    const coastDist = distToPolygonBoundary(x, y, boundaryPoly);
    nodes.push({
      id,
      x,
      y,
      provs: new Set([provId]),
      adj: new Set(),
      isCoast: coastDist <= 4.5,
      coastDist,
      elevation: coastDist,
      coastHops: Infinity,
    });
    return id;
  };

  // Track which node pairs form shared interior borders (seen in >=2 cells)
  const edgeCellCount = new Map();
  for (let pIdx = 0; pIdx < cells.length; pIdx++) {
    const poly = cells[pIdx];
    if (!poly || poly.length < 3) continue;
    const ids = poly.map((pt) => findOrCreateNode(pt.x, pt.y, pIdx));
    for (let i = 0; i < ids.length; i++) {
      const a = ids[i];
      const b = ids[(i + 1) % ids.length];
      if (a === b) continue;
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      edgeCellCount.set(key, (edgeCellCount.get(key) || 0) + 1);
    }
  }

  // Only connect edges that are genuine province borders (shared by >= 2 provinces)
  for (const [key, cnt] of edgeCellCount.entries()) {
    if (cnt >= 2) {
      const [aStr, bStr] = key.split('_');
      const a = Number(aStr);
      const b = Number(bStr);
      nodes[a].adj.add(b);
      nodes[b].adj.add(a);
    }
  }

  // Compute node elevations (coastal = 0, higher for interior + highlands/mountains)
  const bfsQueue = [];
  for (const n of nodes) {
    if (n.isCoast) {
      n.elevation = 0;
      n.coastHops = 0;
      bfsQueue.push(n.id);
    } else {
      let terrainBonus = 0;
      for (const pid of n.provs) {
        const t = terrains[pid];
        if (t === 'highlands') terrainBonus = Math.max(terrainBonus, 95);
        else if (t === 'tundra' || t === 'wastes') terrainBonus = Math.max(terrainBonus, 50);
        else if (t === 'forest') terrainBonus = Math.max(terrainBonus, 20);
      }
      n.elevation = n.coastDist + terrainBonus;
    }
  }

  // Multi-source BFS from coast along province borders so rivers always reach the sea
  while (bfsQueue.length > 0) {
    const u = bfsQueue.shift();
    const nextHops = nodes[u].coastHops + 1;
    for (const v of nodes[u].adj) {
      if (nextHops < nodes[v].coastHops) {
        nodes[v].coastHops = nextHops;
        bfsQueue.push(v);
      }
    }
  }

  const targetRivers = presetId === 'grand' ? 6 : presetId === 'skirmish' ? 3 : 4;
  const candidates = nodes
    .filter((n) => !n.isCoast && Number.isFinite(n.coastHops) && n.coastHops >= 2 && n.adj.size >= 2)
    .sort((a, b) => (b.elevation + b.coastHops * 35) - (a.elevation + a.coastHops * 35));

  const fallbackCandidates = nodes
    .filter((n) => !n.isCoast && Number.isFinite(n.coastHops) && n.coastHops >= 1 && n.adj.size >= 1)
    .sort((a, b) => (b.elevation + b.coastHops * 35) - (a.elevation + a.coastHops * 35));

  const sourcePool = candidates.length >= targetRivers ? candidates : [...candidates, ...fallbackCandidates];
  const chosenSources = [];
  const usedEdges = new Set();
  const rivers = [];

  for (const minSpacing of [260, 160, 80, 0]) {
    for (const src of sourcePool) {
      if (rivers.length >= targetRivers) break;
      if (chosenSources.some((s) => s.id === src.id || Math.hypot(s.x - src.x, s.y - src.y) < minSpacing)) {
        continue;
      }

      const pathIds = [src.id];
      const visited = new Set([src.id]);
      let cur = src;
      let steps = 0;

      while (!cur.isCoast && steps < 28) {
        steps++;
        const nextOptions = [...cur.adj]
          .map((id) => nodes[id])
          .filter((nb) => !visited.has(nb.id) && Number.isFinite(nb.coastHops));
        if (nextOptions.length === 0) break;

        // Strongly prefer moving closer to the coast (strictly lower coastHops), with slight elevation meander
        nextOptions.sort((a, b) => {
          const hopDiff = a.coastHops - b.coastHops;
          if (hopDiff !== 0) return hopDiff;
          const aUsed = usedEdges.has(cur.id < a.id ? `${cur.id}_${a.id}` : `${a.id}_${cur.id}`) ? 1 : 0;
          const bUsed = usedEdges.has(cur.id < b.id ? `${cur.id}_${b.id}` : `${b.id}_${cur.id}`) ? 1 : 0;
          if (aUsed !== bUsed) return aUsed - bUsed;
          return a.elevation - b.elevation;
        });

        const bestHop = nextOptions[0].coastHops;
        const topTier = nextOptions.filter((nb) => nb.coastHops <= bestHop);
        const chosen = topTier.length > 1 && rng.chance(0.35) ? topTier[1] : topTier[0];

        const eKey = cur.id < chosen.id ? `${cur.id}_${chosen.id}` : `${chosen.id}_${cur.id}`;
        usedEdges.add(eKey);
        visited.add(chosen.id);
        pathIds.push(chosen.id);
        cur = chosen;
      }

      if (pathIds.length >= 2 && cur.isCoast) {
        chosenSources.push(src);
        // Subdivide each border segment gently so rivers look scenic while following borders
        const polyPts = [];
        for (let i = 0; i < pathIds.length - 1; i++) {
          const a = nodes[pathIds[i]];
          const b = nodes[pathIds[i + 1]];
          if (i === 0) polyPts.push({ x: Math.round(a.x * 10) / 10, y: Math.round(a.y * 10) / 10 });
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.hypot(dx, dy) || 1;
          const nx = -dy / len;
          const ny = dx / len;
          const sway1 = rng.range(-1, 1) * Math.min(5.5, len * 0.08);
          const sway2 = -sway1 * rng.range(0.4, 0.9);
          polyPts.push({
            x: Math.round((a.x + dx * 0.34 + nx * sway1) * 10) / 10,
            y: Math.round((a.y + dy * 0.34 + ny * sway1) * 10) / 10,
          });
          polyPts.push({
            x: Math.round((a.x + dx * 0.68 + nx * sway2) * 10) / 10,
            y: Math.round((a.y + dy * 0.68 + ny * sway2) * 10) / 10,
          });
          polyPts.push({ x: Math.round(b.x * 10) / 10, y: Math.round(b.y * 10) / 10 });
        }
        rivers.push(polyPts);
      }
    }
    if (rivers.length >= targetRivers) break;
  }

  return rivers;
}

// ---------------------------------------------------------------------------
// Graph Utilities (Connectivity & BFS Distances)
// ---------------------------------------------------------------------------

function isGraphConnected(n, adj) {
  if (n <= 1) return true;
  const visited = new Uint8Array(n);
  const queue = [0];
  visited[0] = 1;
  let count = 1;
  while (queue.length > 0) {
    const u = queue.shift();
    for (const v of adj[u]) {
      if (!visited[v]) {
        visited[v] = 1;
        count++;
        queue.push(v);
      }
    }
  }
  return count === n;
}

function bfsDistancesFrom(startIds, n, adj) {
  const dist = new Array(n).fill(Infinity);
  const queue = [];
  for (const s of startIds) {
    dist[s] = 0;
    queue.push(s);
  }
  while (queue.length > 0) {
    const u = queue.shift();
    const dNext = dist[u] + 1;
    for (const v of adj[u]) {
      if (dNext < dist[v]) {
        dist[v] = dNext;
        queue.push(v);
      }
    }
  }
  return dist;
}

// ---------------------------------------------------------------------------
// Independent Garrison & Indie Region Metadata
// ---------------------------------------------------------------------------

const INDIE_SHORT_LABELS = {
  ind_militia: 'Militia',
  ind_spearman: 'Spearmen',
  ind_archer: 'Archers',
  ind_heavy_inf: 'Heavy Inf.',
  ind_knight: 'Knights',
  ind_bandit: 'Bandits',
  ind_barbarian: 'Barbarians',
  ind_wolf: 'Wolves',
  ind_lizard: 'Lizards',
  ind_shaman: 'Shamans',
  ind_captain: 'Captains',
  ind_throne_warden: 'Throne Guard',
  ind_throne_colossus: 'Throne Guard',
  ind_throne_archmage: 'Throne Guard',
};

const THRONE_INDIE_IDS = new Set([
  'ind_throne_warden',
  'ind_throne_colossus',
  'ind_throne_archmage',
]);

function computeIndieUnitPower(unitDef) {
  if (!unitDef) return 12;
  const weapon = unitDef.weapon || { dmg: 8, attacks: 1 };
  const pathSum = Object.values(unitDef.paths || {}).reduce((s, v) => s + v, 0);
  let pow =
    (unitDef.hp || 10) * 0.55 +
    (unitDef.prot || 6) * 0.85 +
    (unitDef.att || 9) * 0.9 +
    (unitDef.def || 9) * 0.75 +
    ((unitDef.str || 10) + (weapon.dmg || 6)) * 0.65 * Math.min(2.2, weapon.attacks || 1) +
    pathSum * 14;
  if (unitDef.isPretender) pow *= 1.35;
  if (unitDef.traits?.includes('ethereal')) pow *= 1.25;
  if (unitDef.traits?.includes('regen')) pow *= 1.15;
  if (unitDef.traits?.includes('flying')) pow *= 1.1;
  return pow;
}

function getShortUnitName(unitId, unitDef) {
  if (INDIE_SHORT_LABELS[unitId]) return INDIE_SHORT_LABELS[unitId];
  const raw = unitDef?.name || unitId || 'Defenders';
  const words = raw.trim().split(/\s+/);
  return words[words.length - 1] || raw;
}

/**
 * Dynamically inspects a province's independent garrison and returns structured
 * map-badge & tactical threat metadata (always up-to-date after combat/save/load).
 */
export function getProvinceIndieInfo(prov) {
  const empty = {
    hasIndies: false,
    totalCount: 0,
    leadUnitId: null,
    leadArchetype: 'militia',
    leadName: '',
    shortLabel: '',
    threatLevel: 'weak',
    power: 0,
    units: [],
  };

  if (!prov || prov.ownerId || !Array.isArray(prov.garrison) || prov.garrison.length === 0) {
    return empty;
  }

  // Count the same deployable entries as combat, including every commander.
  const merged = new Map();
  for (const entry of prov.garrison) {
    if (!entry || !entry.unitId) continue;
    const cnt = Math.round(entry.count);
    if (!Number.isFinite(cnt) || cnt <= 0 || !getUnitDef(entry.unitId)) continue;
    merged.set(entry.unitId, (merged.get(entry.unitId) || 0) + cnt);
  }
  if (merged.size === 0) return empty;

  let totalCount = 0;
  let totalPower = 0;
  let hasThroneGuard = false;
  const units = [];

  for (const [unitId, count] of merged.entries()) {
    const ud = getUnitDef(unitId);
    const unitPow = computeIndieUnitPower(ud);
    const squadPow = unitPow * count;
    totalCount += count;
    totalPower += squadPow;
    if (THRONE_INDIE_IDS.has(unitId)) hasThroneGuard = true;

    units.push({
      unitId,
      name: ud?.name || unitId,
      shortName: getShortUnitName(unitId, ud),
      archetype: ud?.spriteArchetype || 'militia',
      count,
      isCommander: Boolean(ud?.isCommander),
      _squadPow: squadPow,
      _unitPow: unitPow,
    });
  }

  // Pick signature lead unit: prioritize Throne units if present, else highest combat-weight non-commander squad
  const nonCommanders = units.filter((u) => !u.isCommander);
  const throneUnits = units.filter((u) => THRONE_INDIE_IDS.has(u.unitId));
  let leadPool = nonCommanders.length > 0 ? nonCommanders : units;
  if (throneUnits.length > 0) {
    const nonCmdThrone = throneUnits.filter((u) => !u.isCommander);
    leadPool = nonCmdThrone.length > 0 ? nonCmdThrone : throneUnits;
  }

  leadPool.sort((a, b) => {
    // Knights, Barbarians, Lizards, Wolves, Throne Wardens take visual badge precedence when significant
    const aSig = a.unitId === 'ind_knight' || a.unitId === 'ind_throne_colossus' || a.unitId === 'ind_throne_warden' ? 1.25 : 1.0;
    const bSig = b.unitId === 'ind_knight' || b.unitId === 'ind_throne_colossus' || b.unitId === 'ind_throne_warden' ? 1.25 : 1.0;
    return (b._squadPow * bSig) - (a._squadPow * aSig) || b.count - a.count;
  });

  const lead = leadPool[0] || units[0];
  const power = Math.round(totalPower);

  let threatLevel = 'weak';
  if (hasThroneGuard || power >= 1850) threatLevel = 'elite';
  else if (power >= 1150) threatLevel = 'strong';
  else if (power >= 720) threatLevel = 'moderate';

  // Sort public units list: commanders first, then strongest/largest squads
  const publicUnits = units
    .slice()
    .sort((a, b) => Number(b.isCommander) - Number(a.isCommander) || b._squadPow - a._squadPow)
    .map(({ _squadPow, _unitPow, ...rest }) => rest);

  return {
    hasIndies: true,
    totalCount,
    leadUnitId: lead.unitId,
    leadArchetype: lead.archetype,
    leadName: lead.name,
    shortLabel: hasThroneGuard ? 'Throne Guard' : lead.shortName,
    threatLevel,
    power,
    units: publicUnits,
  };
}

function buildIndependentGarrison(terrain, distFromCap, spireKey, rng) {
  // Epic Ascension Throne Guardian Hosts (32-52 troops)
  if (spireKey && SPIRE_TYPES[spireKey]?.isThrone) {
    const pts = SPIRE_TYPES[spireKey].ascensionPoints || 1;
    if (pts >= 2) {
      return [
        { unitId: 'ind_throne_archmage', count: 2 },
        { unitId: 'ind_throne_colossus', count: 2 },
        { unitId: 'ind_throne_warden', count: rng.int(14, 17) },
        { unitId: 'ind_heavy_inf', count: rng.int(14, 18) },
        { unitId: 'ind_archer', count: rng.int(10, 13) },
      ];
    }
    return [
      { unitId: 'ind_throne_archmage', count: 1 },
      { unitId: 'ind_throne_colossus', count: 1 },
      { unitId: 'ind_throne_warden', count: rng.int(10, 13) },
      { unitId: 'ind_heavy_inf', count: rng.int(12, 15) },
      { unitId: 'ind_archer', count: rng.int(8, 11) },
    ];
  }

  // Neutral Iron Citadels (24-34 veteran defenders)
  if (spireKey === 'citadel') {
    return [
      { unitId: 'ind_captain', count: 1 },
      { unitId: 'ind_heavy_inf', count: rng.int(11, 15) },
      { unitId: 'ind_archer', count: rng.int(8, 11) },
      { unitId: 'ind_knight', count: rng.int(4, 7) },
    ];
  }

  // Neutral Arcane Watchspires / Towers (22-32 troops)
  if (spireKey === 'ancient_tower') {
    return [
      { unitId: 'ind_shaman', count: 1 },
      { unitId: 'ind_heavy_inf', count: rng.int(8, 12) },
      { unitId: 'ind_spearman', count: rng.int(7, 10) },
      { unitId: 'ind_archer', count: rng.int(6, 9) },
    ];
  }

  // Ring 1 (adjacent to capitals — inviting early expansion: 10-22 troops)
  if (distFromCap <= 1) {
    const roll = rng.next();
    if (terrain === 'forest' && roll < 0.6) {
      return roll < 0.35
        ? [{ unitId: 'ind_wolf', count: rng.int(10, 16) }]
        : [
            { unitId: 'ind_wolf', count: rng.int(8, 11) },
            { unitId: 'ind_archer', count: rng.int(3, 5) },
          ];
    }
    if (terrain === 'swamp' && roll < 0.65) {
      return [{ unitId: 'ind_lizard', count: rng.int(10, 16) }];
    }
    if ((terrain === 'wastes' || terrain === 'highlands' || terrain === 'desert') && roll < 0.5) {
      return [
        { unitId: 'ind_bandit', count: rng.int(9, 13) },
        { unitId: 'ind_archer', count: rng.int(3, 5) },
      ];
    }
    if (roll < 0.38) {
      return [
        { unitId: 'ind_militia', count: rng.int(11, 16) },
        { unitId: 'ind_archer', count: rng.int(3, 6) },
      ];
    }
    if (roll < 0.68) {
      return [
        { unitId: 'ind_spearman', count: rng.int(8, 12) },
        { unitId: 'ind_archer', count: rng.int(4, 6) },
      ];
    }
    return [
      { unitId: 'ind_bandit', count: rng.int(9, 13) },
      { unitId: 'ind_militia', count: rng.int(3, 5) },
    ];
  }

  // Ring 2 (mid-frontier: 10-28 troops with rich regional variety)
  if (distFromCap === 2) {
    const roll = rng.next();
    if (terrain === 'swamp') {
      return [
        { unitId: 'ind_shaman', count: 1 },
        { unitId: 'ind_lizard', count: rng.int(15, 23) },
      ];
    }
    if (terrain === 'highlands' || terrain === 'tundra' || terrain === 'wastes') {
      return [
        { unitId: 'ind_shaman', count: 1 },
        { unitId: 'ind_barbarian', count: rng.int(13, 21) },
      ];
    }
    if (terrain === 'forest') {
      return roll < 0.55
        ? [
            { unitId: 'ind_shaman', count: 1 },
            { unitId: 'ind_wolf', count: rng.int(10, 14) },
            { unitId: 'ind_archer', count: rng.int(6, 9) },
          ]
        : [
            { unitId: 'ind_shaman', count: 1 },
            { unitId: 'ind_barbarian', count: rng.int(13, 19) },
          ];
    }
    if (roll < 0.36) {
      return [
        { unitId: 'ind_captain', count: 1 },
        { unitId: 'ind_spearman', count: rng.int(11, 17) },
        { unitId: 'ind_archer', count: rng.int(6, 10) },
      ];
    }
    if (roll < 0.68) {
      return [
        { unitId: 'ind_captain', count: 1 },
        { unitId: 'ind_heavy_inf', count: rng.int(13, 19) },
      ];
    }
    return [
      { unitId: 'ind_captain', count: 1 },
      { unitId: 'ind_knight', count: rng.int(5, 8) },
      { unitId: 'ind_archer', count: rng.int(4, 7) },
    ];
  }

  // Ring 3+ (veteran independent strongholds: 14-34 troops)
  const roll = rng.next();
  if (terrain === 'highlands' || terrain === 'wastes' || terrain === 'tundra') {
    return [
      { unitId: 'ind_captain', count: 1 },
      { unitId: 'ind_barbarian', count: rng.int(12, 16) },
      { unitId: 'ind_heavy_inf', count: rng.int(6, 9) },
      { unitId: 'ind_archer', count: rng.int(5, 8) },
    ];
  }
  if (terrain === 'swamp') {
    return [
      { unitId: 'ind_shaman', count: 2 },
      { unitId: 'ind_lizard', count: rng.int(16, 22) },
      { unitId: 'ind_archer', count: rng.int(5, 8) },
    ];
  }
  if (roll < 0.55) {
    return [
      { unitId: 'ind_captain', count: 1 },
      { unitId: 'ind_heavy_inf', count: rng.int(13, 20) },
      { unitId: 'ind_archer', count: rng.int(8, 13) },
    ];
  }
  return [
    { unitId: 'ind_captain', count: 1 },
    { unitId: 'ind_knight', count: rng.int(6, 9) },
    { unitId: 'ind_heavy_inf', count: rng.int(7, 12) },
  ];
}

function createMagicSite(idCounter, path, rng, discoveredBy = [], minYield = 1, maxYield = 2) {
  const pool = SITE_NAMES_BY_PATH[path] || SITE_NAMES_BY_PATH.S;
  const name = rng.pick(pool);
  return {
    id: `site_${idCounter}`,
    name,
    path,
    gemIncome: rng.int(minYield, maxYield),
    discoveredBy: discoveredBy.slice(),
  };
}

// ---------------------------------------------------------------------------
// Main Map Generation Entry Point
// ---------------------------------------------------------------------------

/**
 * Generates a complete strategic realm map.
 * Supports both:
 *   generateMap(presetId, nationIds, factionMap, seed)
 *   generateMap(presetId, factionsInGame, seed)
 */
export function generateMap(presetId = 'standard', nationIdsOrFactions = [], factionMapOrSeed = FACTIONS_BY_ID, seedArg) {
  let nationIds = [];
  let factionMap = FACTIONS_BY_ID;
  let seed = seedArg;

  if (Array.isArray(nationIdsOrFactions) && nationIdsOrFactions.length > 0 && typeof nationIdsOrFactions[0] === 'object') {
    // 3-arg signature: (presetId, factionsInGame, seed)
    nationIds = nationIdsOrFactions.map((f) => f.id);
    factionMap = {};
    for (const f of nationIdsOrFactions) factionMap[f.id] = f;
    seed = typeof factionMapOrSeed === 'number' ? factionMapOrSeed : seedArg;
  } else {
    nationIds = Array.isArray(nationIdsOrFactions) ? nationIdsOrFactions.slice() : [];
    if (typeof factionMapOrSeed === 'number') {
      seed = factionMapOrSeed;
      factionMap = FACTIONS_BY_ID;
    } else if (factionMapOrSeed && typeof factionMapOrSeed === 'object') {
      factionMap = factionMapOrSeed;
    }
  }

  const finalSeed = ((seed ?? Date.now()) >>> 0) || 0xA54E7091;
  const rng = new SeededRNG(finalSeed);
  const preset = MAP_PRESETS[presetId] || MAP_PRESETS.standard;
  const { width, height } = preset;
  const count = preset.provinces;
  const padX = Math.max(110, Math.round(width * 0.045));
  const padY = Math.max(110, Math.round(height * 0.05));

  // 1. Build organic CONCAVE continental landmass boundary (bays, peninsulas, fjords)
  const boundaryPoly = buildContinentBoundary(width, height, rng);

  // 2. Distribute province centers using jittered grid + min-spacing inside landmass
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const aspect = innerW / innerH;
  const cols = Math.max(3, Math.round(Math.sqrt(count * aspect)));
  const rows = Math.max(3, Math.ceil(count / cols));
  const cellW = innerW / cols;
  const cellH = innerH / rows;
  const minDist = Math.min(cellW, cellH) * 0.52;

  const candidates = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = padX + (c + 0.5 + rng.range(-0.34, 0.34)) * cellW;
      const y = padY + (r + 0.5 + rng.range(-0.34, 0.34)) * cellH;
      if (pointInPolygon(x, y, boundaryPoly) && distToPolygonBoundary(x, y, boundaryPoly) >= 24) {
        candidates.push({ x, y });
      }
    }
  }

  let sites = rng.shuffle(candidates).slice(0, count);
  let safety = 0;
  while (sites.length < count && safety < 4000) {
    safety++;
    const x = rng.range(padX * 0.72, width - padX * 0.72);
    const y = rng.range(padY * 0.72, height - padY * 0.72);
    if (!pointInPolygon(x, y, boundaryPoly) || distToPolygonBoundary(x, y, boundaryPoly) < 20) continue;
    let ok = true;
    for (const s of sites) {
      if (Math.hypot(s.x - x, s.y - y) < minDist * 0.78) {
        ok = false;
        break;
      }
    }
    if (ok) sites.push({ x, y });
  }
  while (sites.length < count) {
    const x = rng.range(padX, width - padX);
    const y = rng.range(padY, height - padY);
    if (pointInPolygon(x, y, boundaryPoly)) sites.push({ x, y });
  }

  // 3. Run 4 iterations of Lloyd relaxation for spacious, well-proportioned Voronoi cells
  let cells = [];
  for (let iter = 0; iter < 4; iter++) {
    cells = computeVoronoiCells(sites, boundaryPoly);
    for (let i = 0; i < sites.length; i++) {
      const c = polygonCentroid(cells[i], sites[i]);
      const nextX = Math.max(padX * 0.7, Math.min(width - padX * 0.7, c.x));
      const nextY = Math.max(padY * 0.7, Math.min(height - padY * 0.7, c.y));
      if (pointInPolygon(nextX, nextY, boundaryPoly) && distToPolygonBoundary(nextX, nextY, boundaryPoly) >= 14) {
        sites[i] = { x: nextX, y: nextY };
      } else {
        const blendX = sites[i].x * 0.6 + nextX * 0.4;
        const blendY = sites[i].y * 0.6 + nextY * 0.4;
        if (pointInPolygon(blendX, blendY, boundaryPoly)) {
          sites[i] = { x: blendX, y: blendY };
        }
      }
    }
  }
  cells = computeVoronoiCells(sites, boundaryPoly);

  // Align province anchor centers neatly inside their clipped polygons
  for (let i = 0; i < sites.length; i++) {
    const c = polygonCentroid(cells[i], sites[i]);
    if (pointInPolygon(c.x, c.y, cells[i])) {
      sites[i] = { x: Math.round(c.x), y: Math.round(c.y) };
    } else {
      sites[i] = { x: Math.round(sites[i].x), y: Math.round(sites[i].y) };
    }
  }

  // 4. Build Voronoi adjacency graph
  const adj = Array.from({ length: count }, () => new Set());
  const rawEdges = [];
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const sharedLen = sharedVoronoiEdgeLength(cells[i], cells[j]);
      if (sharedLen >= 8) {
        adj[i].add(j);
        adj[j].add(i);
        rawEdges.push({
          a: i,
          b: j,
          dist: Math.hypot(sites[i].x - sites[j].x, sites[i].y - sites[j].y),
          sharedLen,
        });
      }
    }
  }

  // Ensure 100% connected graph before pruning
  while (!isGraphConnected(count, adj)) {
    const visited = new Uint8Array(count);
    const q = [0];
    visited[0] = 1;
    while (q.length) {
      const u = q.shift();
      for (const v of adj[u]) {
        if (!visited[v]) {
          visited[v] = 1;
          q.push(v);
        }
      }
    }
    let bestU = -1;
    let bestV = -1;
    let bestD = Infinity;
    for (let u = 0; u < count; u++) {
      if (!visited[u]) continue;
      for (let v = 0; v < count; v++) {
        if (visited[v]) continue;
        const d = Math.hypot(sites[u].x - sites[v].x, sites[u].y - sites[v].y);
        if (d < bestD) {
          bestD = d;
          bestU = u;
          bestV = v;
        }
      }
    }
    if (bestU !== -1 && bestV !== -1) {
      adj[bestU].add(bestV);
      adj[bestV].add(bestU);
      rawEdges.push({ a: bestU, b: bestV, dist: bestD, sharedLen: 20 });
    } else {
      break;
    }
  }

  // Cap extreme long/glancing edges to create crisp tactical chokepoints while keeping connectivity
  const avgDist = rawEdges.length > 0 ? rawEdges.reduce((s, e) => s + e.dist, 0) / rawEdges.length : 260;
  rawEdges.sort((a, b) => b.dist - a.dist);
  for (const e of rawEdges) {
    if (e.dist > avgDist * 1.48 || e.sharedLen < 18) {
      if (adj[e.a].size >= 4 && adj[e.b].size >= 4) {
        adj[e.a].delete(e.b);
        adj[e.b].delete(e.a);
        if (!isGraphConnected(count, adj)) {
          adj[e.a].add(e.b);
          adj[e.b].add(e.a);
        }
      }
    }
  }

  // Build final sorted edges list
  const edges = [];
  for (let i = 0; i < count; i++) {
    for (const j of adj[i]) {
      if (i < j) edges.push({ from: i, to: j });
    }
  }

  // 5. Place Starting Capitals at generous spacing (prefer >= 3-4 graph hops apart!)
  const cx = width * 0.5;
  const cy = height * 0.5;
  const isCoastal = cells.map((poly) => touchesContinentHull(poly, boundaryPoly));
  const distFromCenter = sites.map((s) => Math.hypot((s.x - cx) / (width * 0.5), (s.y - cy) / (height * 0.5)));

  const capitalProvIds = [];
  const capitalSet = new Set();

  if (nationIds.length > 0) {
    // Pick first capital firmly on outer rim so every nation gets a rich expansion frontier
    const outerIndices = [];
    for (let i = 0; i < count; i++) {
      if (distFromCenter[i] >= 0.58) outerIndices.push(i);
    }
    const fallbackOuter = [];
    if (outerIndices.length === 0) {
      for (let i = 0; i < count; i++) {
        if (distFromCenter[i] >= 0.42) fallbackOuter.push(i);
      }
    }
    const firstPool = outerIndices.length > 0 ? outerIndices : (fallbackOuter.length > 0 ? fallbackOuter : [0]);
    const firstCap = rng.pick(firstPool);
    capitalProvIds.push(firstCap);
    capitalSet.add(firstCap);

    // Greedy farthest-point sampling using true graph-hop distances + Euclidean spread
    for (let k = 1; k < nationIds.length; k++) {
      const hopsFromPlaced = bfsDistancesFrom(capitalProvIds, count, adj);
      let bestIdx = -1;
      let bestScore = -Infinity;
      for (let i = 0; i < count; i++) {
        if (capitalSet.has(i)) continue;
        let minCapDist = Infinity;
        for (const cId of capitalProvIds) {
          const d = Math.hypot(sites[i].x - sites[cId].x, sites[i].y - sites[cId].y);
          if (d < minCapDist) minCapDist = d;
        }
        const minHop = hopsFromPlaced[i];
        // Heavily penalize <= 2 hops so nations never collide on Turn 2-3; reward >= 3-4 hops!
        let hopScore = 0;
        if (minHop <= 1) hopScore = -12000;
        else if (minHop === 2) hopScore = -5500;
        else if (minHop === 3) hopScore = 500;
        else hopScore = 1000 + Math.min(4, minHop - 4) * 220;

        const score = hopScore + minCapDist * 1.1 + distFromCenter[i] * 240;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      if (bestIdx !== -1) {
        capitalProvIds.push(bestIdx);
        capitalSet.add(bestIdx);
      }
    }
  }

  // Compute graph distance from capitals to every province
  const capGraphDist = capitalProvIds.length > 0
    ? bfsDistancesFrom(capitalProvIds, count, adj)
    : new Array(count).fill(2);

  // 6. Place Ascension Thrones near contested center / mid-ring (cycle 7 known THRONE_KEYS cleanly for up to 9+ thrones)
  const throneCount = Math.min(preset.throneCount || 5, Math.max(1, count - capitalProvIds.length - 4));
  const shuffledThronePool = rng.shuffle(THRONE_KEYS);
  const chosenThroneKeys = [];
  for (let t = 0; t < throneCount; t++) {
    chosenThroneKeys.push(shuffledThronePool[t % shuffledThronePool.length]);
  }
  const throneAssignments = new Map(); // provId -> throneKey
  const throneSet = new Set();

  for (let t = 0; t < throneCount; t++) {
    let bestIdx = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < count; i++) {
      if (capitalSet.has(i) || throneSet.has(i)) continue;

      // Measure balance across all capitals
      let minCapD = Infinity;
      let maxCapD = 0;
      for (const cId of capitalProvIds) {
        const d = Math.hypot(sites[i].x - sites[cId].x, sites[i].y - sites[cId].y);
        if (d < minCapD) minCapD = d;
        if (d > maxCapD) maxCapD = d;
      }

      let minThroneD = Infinity;
      let adjToThrone = false;
      for (const tId of throneSet) {
        const d = Math.hypot(sites[i].x - sites[tId].x, sites[i].y - sites[tId].y);
        if (d < minThroneD) minThroneD = d;
        if (adj[i].has(tId)) adjToThrone = true;
      }

      const centerBonus = (1 - Math.min(1, distFromCenter[i])) * 260;
      const capAdjPenalty = capGraphDist[i] <= 1 ? -950 : capGraphDist[i] === 2 ? -90 : 120;
      const throneSpread = throneSet.size > 0 ? Math.min(480, minThroneD * 0.72) : 0;
      const balanceBonus = -Math.abs(maxCapD - minCapD) * 0.16 + Math.min(360, minCapD * 0.35);
      const score = centerBonus + balanceBonus + throneSpread + capAdjPenalty - (adjToThrone ? 520 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx !== -1) {
      throneSet.add(bestIdx);
      throneAssignments.set(bestIdx, chosenThroneKeys[t]);
    }
  }

  // 7. Place neutral Ancient Towers (4-7) & Iron Citadels (3-5) scaled proportionally for larger realms
  const towerTarget = presetId === 'grand' ? 7 : presetId === 'skirmish' ? 4 : 6;
  const citadelTarget = presetId === 'grand' ? 5 : presetId === 'skirmish' ? 3 : 4;
  const spireAssignments = new Map(throneAssignments); // provId -> spireKey

  const strategicPool = [];
  for (let i = 0; i < count; i++) {
    if (capitalSet.has(i) || spireAssignments.has(i)) continue;
    strategicPool.push(i);
  }
  const shuffledStrategic = rng.shuffle(strategicPool).sort((a, b) => adj[b].size - adj[a].size);

  let placedCitadels = 0;
  for (const allowAdj of [false, true]) {
    for (const idx of shuffledStrategic) {
      if (placedCitadels >= citadelTarget) break;
      if (spireAssignments.has(idx) || capGraphDist[idx] < 2) continue;
      if (!allowAdj) {
        let tooClose = false;
        for (const sId of spireAssignments.keys()) {
          if (adj[idx].has(sId)) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;
      }
      spireAssignments.set(idx, 'citadel');
      placedCitadels++;
    }
  }

  let placedTowers = 0;
  for (const allowAdj of [false, true]) {
    for (const idx of shuffledStrategic) {
      if (placedTowers >= towerTarget) break;
      if (spireAssignments.has(idx)) continue;
      if (!allowAdj) {
        let tooClose = false;
        for (const sId of spireAssignments.keys()) {
          if (adj[idx].has(sId)) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;
      }
      spireAssignments.set(idx, 'ancient_tower');
      placedTowers++;
    }
  }

  // 8. Assign Terrain Types (Capitals get faction homeTerrain; others get organic biome clusters)
  const terrains = new Array(count).fill(null);
  const capitalOwnerByProv = new Map();
  for (let k = 0; k < nationIds.length; k++) {
    const provId = capitalProvIds[k];
    const nationId = nationIds[k];
    const faction = factionMap[nationId] || FACTIONS_BY_ID[nationId];
    capitalOwnerByProv.set(provId, nationId);
    terrains[provId] = faction?.homeTerrain || 'plains';
  }

  // Seed non-capital terrains with regional geographic flavor
  for (let i = 0; i < count; i++) {
    if (terrains[i]) continue;
    const ny = sites[i].y / height; // 0 = north, 1 = south

    // 32% chance to echo an adjacent capital's homeland terrain for cohesive borders
    let inherited = null;
    for (const nb of adj[i]) {
      if (capitalSet.has(nb) && rng.chance(0.35)) {
        inherited = terrains[nb];
        break;
      }
    }
    if (inherited) {
      terrains[i] = inherited;
      continue;
    }

    if (isCoastal[i] && rng.chance(0.42)) {
      terrains[i] = 'coast';
    } else if (ny < 0.28 && rng.chance(0.55)) {
      terrains[i] = rng.chance(0.65) ? 'tundra' : 'highlands';
    } else if (ny > 0.74 && rng.chance(0.5)) {
      terrains[i] = rng.chance(0.55) ? 'desert' : 'wastes';
    } else {
      const midPool = ['plains', 'forest', 'highlands', 'swamp', 'wastes', 'plains', 'forest'];
      terrains[i] = rng.pick(midPool);
    }
  }

  // Ensure every terrain type has presence on medium/grand maps where space allows
  const presentTerrains = new Set(terrains);
  for (const tKey of ALL_TERRAINS) {
    if (!presentTerrains.has(tKey)) {
      const swapCandidate = rng.pick(
        Array.from({ length: count }, (_, idx) => idx).filter((idx) => !capitalSet.has(idx))
      );
      if (swapCandidate !== null && swapCandidate !== undefined) {
        terrains[swapCandidate] = tKey;
        presentTerrains.add(tKey);
      }
    }
  }

  // 9. Assemble Final Provinces with Names, Economy, Sites, Dominion, & Garrisons
  const names = rng.shuffle(PROVINCE_NAMES);
  let siteCounter = 1;
  const provinces = [];

  for (let i = 0; i < count; i++) {
    const ownerId = capitalOwnerByProv.get(i) || null;
    const isCap = ownerId !== null;
    const spire = isCap ? 'great_spire' : (spireAssignments.get(i) || null);
    const spireDef = spire ? SPIRE_TYPES[spire] : null;
    const terrain = terrains[i] || 'plains';
    const tDef = TERRAIN_TYPES[terrain] || TERRAIN_TYPES.plains;

    const baseFortMaxHp = spireDef ? spireDef.fortLevel * 100 : 0;
    const isKhazCap = isCap && (factionMap[ownerId]?.id === 'khaz' || ownerId === 'khaz');
    const fortMaxHp = isKhazCap && baseFortMaxHp > 0 ? Math.round(baseFortMaxHp * 1.4) : baseFortMaxHp;
    const baseGold = Math.round(tDef.goldBase * rng.range(0.88, 1.18)) + (spireDef?.goldBonus || 0);
    const baseIron = Math.round(tDef.ironBase * rng.range(0.88, 1.18)) + (spireDef?.ironBonus || 0);
    const population =
      3200 +
      rng.int(0, 4800) +
      (spire === 'great_spire' ? 4500 : spire === 'citadel' ? 2200 : spireDef?.isThrone ? 1500 : 0);

    // Seed Magic Sites
    const sitesList = [];
    if (isCap) {
      const faction = factionMap[ownerId] || FACTIONS_BY_ID[ownerId];
      const primaryPath = faction?.startingPaths?.[0] || tDef.gemBias[0] || 'E';
      sitesList.push(createMagicSite(siteCounter++, primaryPath, rng, [ownerId], 1, 2));
    } else if (rng.chance(0.68)) {
      const siteCount = rng.chance(0.28) ? 2 : 1;
      const bias = tDef.gemBias || ['E', 'F', 'A'];
      for (let s = 0; s < siteCount; s++) {
        const path = rng.chance(0.78) ? rng.pick(bias) : rng.pick(['F', 'A', 'W', 'E', 'S', 'D', 'N', 'B']);
        sitesList.push(createMagicSite(siteCounter++, path, rng, [], 1, 2));
      }
    }

    // Build Garrison
    const garrison = isCap ? [] : buildIndependentGarrison(terrain, capGraphDist[i], spire, rng);

    const dominion = {};
    if (isCap) dominion[ownerId] = 5;

    const searchedPaths = {};
    if (isCap) {
      const faction = factionMap[ownerId] || FACTIONS_BY_ID[ownerId];
      searchedPaths[ownerId] = [...new Set(faction?.startingPaths || ['E'])];
    }

    provinces.push({
      id: i,
      name: names[i % names.length] + (i >= names.length ? ` ${Math.floor(i / names.length) + 1}` : ''),
      x: sites[i].x,
      y: sites[i].y,
      polygon: cells[i],
      terrain,
      neighbors: Array.from(adj[i]).sort((a, b) => a - b),
      ownerId,
      spire,
      throneClaimedBy: null,
      fortHp: fortMaxHp,
      fortMaxHp,
      wallHp: fortMaxHp,
      maxWallHp: fortMaxHp,
      siegeTurns: 0,
      population,
      goldIncome: baseGold,
      ironIncome: baseIron,
      dominion,
      dominantNationId: isCap ? ownerId : null,
      sites: sitesList,
      searchedBy: isCap ? [ownerId] : [],
      searchedPaths,
      garrison,
      recruitQueue: [],
      rallyTargetProvinceId: null,
      rallyTargetArmyId: null,
      corpses: 0,
    });
  }

  // 10. Generate 2-4 scenic rivers along province borders from highlands toward the coast
  const rivers = generateRivers(cells, terrains, boundaryPoly, presetId, rng);

  return {
    width,
    height,
    provinces,
    edges,
    rivers,
    boundaryPoly,
    seed: finalSeed,
  };
}
