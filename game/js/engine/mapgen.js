// Seeded terrain, kingdoms, landmarks and independent warbands.
import { SeededRNG } from '../rng.js';
import { TERRAIN_TYPES, SPIRE_TYPES, POI_TYPES, POI_FOOTPRINTS, TILE_SIZE, SITE_MAX_LEVEL } from '../data/constants.js';
import { connectGrid, gridPath, tileAt, getStructureTiles } from './grid.js';
import { getUnitDef } from '../data/units.js';
import { getSingleUnitPower, getUnitPower } from './gameState.js';
import { settlePeoples } from '../data/peoples.js';
import { BORN_WITH, DISCOVERIES, getUnitLore, LINKED_SITES } from '../data/discoveries.js';
import { feeds, soilOf } from './land.js';
import { describePeople } from '../data/independents.js';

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
    name: '',
    people: '',
    peopleDesc: '',
    color: '#706451',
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
    const unitPow = getSingleUnitPower(ud);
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

  const folk = describePeople(prov.people?.id);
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
    .map(({ _squadPow, ...rest }) => rest);

  return {
    hasIndies: true,
    totalCount,
    name: prov.people?.name || '',
    people: folk?.name || '',
    peopleDesc: folk?.desc || '',
    color: folk?.color || empty.color,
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

  return regionalGuard(terrain, distFromCap, spireKey, rng);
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

// Hashed rather than rolled so the level never shifts the rest of the map's random stream.
function hiddenSiteLevel(tileId, salt) {
  let h = Math.imul(tileId + 1, 2654435761) ^ Math.imul(salt + 7, 1597334677);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  const roll = ((h ^ (h >>> 13)) >>> 0) % 100;
  return roll < 30 ? 0 : roll < 60 ? 1 : roll < 82 ? 2 : roll < 95 ? 3 : SITE_MAX_LEVEL;
}

// ---------------------------------------------------------------------------
// Main Map Generation Entry Point
// ---------------------------------------------------------------------------

function evaluateMapInterest(map, capitals, preset) {
  const land = map.provinces.filter(p => !p.isSea);
  const passable = land.filter(p => p.passable);
  const riverTiles = land.filter(p => p.isRiver || p.isBridge).length;
  const bridgeCount = passable.filter(p => p.isBridge).length;
  const peakTiles = land.filter(p => p.terrain === 'peak').length;
  const chokepoints = passable.filter(p => p.isBridge || (p.neighbors.length >= 2 && p.neighbors.length <= 5)).length;
  const biomes = new Set(passable.map(p => p.terrain));
  const riverCount = (map.rivers || []).length;

  let defendedCapitals = 0;
  for (const c of capitals) {
    let hasBarrier = false;
    for (let dy = -7; dy <= 7 && !hasBarrier; dy++) {
      for (let dx = -7; dx <= 7 && !hasBarrier; dx++) {
        if (Math.hypot(dx, dy) < 2.2) continue;
        const q = tileAt(map, c.col + dx, c.row + dy);
        if (q && (q.isRiver || q.terrain === 'peak' || q.isSea)) hasBarrier = true;
      }
    }
    if (hasBarrier) defendedCapitals++;
  }

  const minRivers = preset.cols >= 70 ? 5 : preset.cols >= 60 ? 4 : 3;
  const minBridges = preset.cols >= 70 ? 7 : preset.cols >= 60 ? 5 : 4;
  const minRiverTiles = Math.max(24, Math.round(land.length * 0.032));
  const minPeakTiles = Math.max(40, Math.round(land.length * 0.055));
  const minChokes = Math.max(14, Math.round(passable.length * 0.025));

  const passed =
    riverCount >= minRivers &&
    riverTiles >= minRiverTiles &&
    bridgeCount >= minBridges &&
    peakTiles >= minPeakTiles &&
    chokepoints >= minChokes &&
    biomes.size >= 5 &&
    defendedCapitals >= Math.max(1, Math.ceil(capitals.length * 0.75));

  const score =
    Math.min(riverCount, minRivers + 3) * 18 +
    Math.min(bridgeCount, minBridges + 5) * 9 +
    Math.min(riverTiles / Math.max(1, land.length), 0.12) * 320 +
    Math.min(peakTiles / Math.max(1, land.length), 0.18) * 200 +
    Math.min(chokepoints, minChokes * 2) * 0.8 +
    biomes.size * 10 +
    defendedCapitals * 16;

  return {
    passed,
    score,
    metrics: {
      seed: map.seed,
      riverCount,
      riverTiles,
      bridgeCount,
      peakTiles,
      chokepoints,
      biomes: biomes.size,
      defendedCapitals,
    },
  };
}

/** Generates a complete strategic realm map. */
export function generateMap(preset, nationIds, factionMap, finalSeed) {
  let bestMap = null;
  let bestScore = -Infinity;
  let bestMetrics = null;

  for (let attempt = 0; attempt < 8; attempt++) {
    const attemptSeed = ((finalSeed + Math.imul(attempt, 0x9e3779b1)) >>> 0) || 1;
    const rng = new SeededRNG(attemptSeed);
    try {
      const { map, capitals } = buildGrid(preset, nationIds, factionMap, finalSeed, rng);
      const evalRes = evaluateMapInterest(map, capitals, preset);
      if (evalRes.passed) {
        map.interestMetrics = evalRes.metrics;
        return map;
      }
      if (evalRes.score > bestScore) {
        bestScore = evalRes.score;
        bestMap = map;
        bestMetrics = evalRes.metrics;
      }
    } catch (_) {
      // Try next deterministic attempt offset if terrain prevented settling all nations
    }
  }

  if (bestMap) {
    bestMap.interestMetrics = bestMetrics;
    return bestMap;
  }
  const fallbackRng = new SeededRNG(finalSeed);
  const { map, capitals } = buildGrid(preset, nationIds, factionMap, finalSeed, fallbackRng);
  map.interestMetrics = evaluateMapInterest(map, capitals, preset).metrics;
  return map;
}

// How strong each kind of place is. settlePeoples hands the ground to a fitting people of the same strength.
const GUARDS = {
  hamlet: ['ind_militia', 'ind_bandit'], village: ['ind_militia', 'ind_archer'],
  town: ['ind_spearman', 'ind_archer'], city: ['ind_heavy_inf', 'ind_knight'],
  watchtower: ['ind_archer', 'ind_spearman'], border_keep: ['ind_heavy_inf', 'ind_archer'],
  iron_mine: ['khaz_ironclad', 'khaz_hammerer'], deep_quarry: ['khaz_hammerer', 'khaz_rune_golem'],
  gold_mine: ['khaz_ironclad', 'khaz_rune_golem'], ancient_library: ['ind_spearman', 'vael_arcane_golem'],
  fire_forge: ['moloch_cinder_archer', 'moloch_hellhound'], storm_cairn: ['ind_barbarian', 'summon_air_elem'],
  tidal_shrine: ['ind_lizard', 'summon_water_elem'], earth_cavern: ['khaz_hammerer', 'summon_earth_elem'],
  star_obelisk: ['ind_archer', 'vael_arcane_golem'], bone_barrow: ['shroud_skeleton', 'shroud_wraith'],
  sacred_grove: ['thorn_dire_wolf', 'thorn_dryad'], blood_altar: ['moloch_cultist', 'moloch_horned_fiend'],
  monster_lair: ['krag_troll_breaker', 'nifl_frost_giant'], ancient_ruins: ['shroud_grave_guard', 'shroud_bone_giant'],
  ancient_forge: ['khaz_ironclad', 'ind_ogre'], old_battlefield: ['shroud_skeleton', 'shroud_grave_guard'],
  trade_post: ['ind_spearman', 'ind_archer'], mercenary_camp: ['ind_heavy_inf', 'ind_crossbowman'],
  aqueduct: ['ind_spearman', 'ind_militia'], observatory: ['ind_archer', 'ind_heavy_inf'], deep_gate: ['khaz_ironclad', 'khaz_hammerer'],
  siege_workshop: ['ind_heavy_inf', 'ind_archer'], monastery: ['ind_spearman', 'ind_militia'],
  leyline: ['summon_air_elem', 'ind_barbarian'], ancient_portal: ['moloch_cultist', 'summon_air_elem'],
  forest: ['ind_archer', 'ind_wolf'], swamp: ['ind_lizard', 'ind_wolf'],
  highlands: ['ind_barbarian', 'ind_bandit'], tundra: ['ind_barbarian', 'ind_wolf'],
  wastes: ['ind_bandit', 'moloch_imp'], desert: ['ind_bandit', 'ind_archer'],
  coast: ['ind_spearman', 'ind_bandit'], plains: ['ind_bandit', 'ind_militia'],
  ford: ['ind_spearman', 'ind_archer'],
};

function regionalGuard(terrain, distance, poi, rng) {
  const [first, second] = GUARDS[poi || terrain];
  const elite = ['city', 'border_keep', 'monster_lair', 'ancient_ruins', 'leyline', 'ancient_portal'].includes(poi);
  // Neighbours are uneven: at the same distance one can be half as strong as the next.
  const strength = (rng.int(5, 8) + Math.min(7, Math.max(0, distance - 2) * 2) + (poi ? 3 : 0) + (elite ? 5 : 0)) * (.85 + 1.15 * rng.next() ** 1.4);
  const defenders = [first, second].map((unitId, i) => ({
    unitId, count: Math.max(1, Math.ceil(strength * (i ? .48 : 1) * Math.min(1, 22 / getUnitDef(unitId).hp))),
  }));
  if (elite || distance >= 4 || POI_TYPES[poi]?.path) {
    defenders.push({ unitId: POI_TYPES[poi]?.path ? 'ind_shaman' : 'ind_captain', count: 1 });
  }
  return defenders;
}

const elevation = { ocean: -34, river: -11, ford: 14, peak: 142, highlands: 55, plains: 23, coast: 16, forest: 32, desert: 22, swamp: 12, wastes: 45, tundra: 41 };

function bridge(map, tile, axis) {
  Object.assign(tile, { terrain: 'ford', isBridge: true, isRiver: false, bridgeAxis: axis, passable: true, road: true });
  const step = axis === 'x' ? 1 : map.cols;
  for (const sign of [-1, 1]) map.provinces[tile.id + sign * step].road = true;
}

// Prevent ugly 2x2 water/river puddles when carving branching rivers.
function wouldFormRiverBlob(map, tile, pathSet) {
  const isWater = (c, r) => {
    const t = tileAt(map, c, r);
    return Boolean(t && (t.isRiver || t.isBridge || pathSet.has(t.id)));
  };
  const { col, row } = tile;
  for (let dy = -1; dy <= 0; dy++) {
    for (let dx = -1; dx <= 0; dx++) {
      let count = 0;
      for (let oy = 0; oy <= 1; oy++) {
        for (let ox = 0; ox <= 1; ox++) {
          const c = col + dx + ox, r = row + dy + oy;
          if ((c === col && r === row) || isWater(c, r)) count++;
        }
      }
      if (count >= 4) return true;
    }
  }
  return false;
}

// Follow the fall line toward oceans, inland lakes, or main river trunks.
// Cardinal segments form continuous impassable barriers; straight segments get strategic bridges.
function carveRivers(map, rng) {
  const { cols, rows, provinces } = map;
  const mainCourses = [
    { dx: -1, dy: 0, lat: .26, lon: .34 },
    { dx: -1, dy: 0, lat: .72, lon: .34 },
    { dx: 1, dy: 0, lat: .30, lon: .66 },
    { dx: 1, dy: 0, lat: .70, lon: .66 },
    { dx: 0, dy: -1, lat: .30, lon: .50 },
    { dx: 0, dy: 1, lat: .72, lon: .50 },
  ];
  if (cols >= 60) {
    mainCourses.push({ dx: -1, dy: 0, lat: .50, lon: .42 });
    mainCourses.push({ dx: 1, dy: 0, lat: .50, lon: .58 });
  }
  map.rivers = [];

  const traceCourse = (course, allowTributary) => {
    const { dx, dy, lat, lon } = course;
    const isHoriz = dx !== 0;
    const sources = provinces.filter(t => {
      if (!t.passable || t.isBridge || t.isRiver) return false;
      const inBand = isHoriz
        ? Math.abs(t.row - rows * lat) < rows * .20 && Math.abs(t.col - cols * lon) < cols * .22
        : Math.abs(t.col - cols * lon) < cols * .22 && Math.abs(t.row - rows * lat) < rows * .20;
      if (!inBand) return false;
      // A spring within sight of the shore looks like a river that missed the sea.
      for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) {
        if (tileAt(map, t.col + x, t.row + y)?.terrain === 'ocean') return false;
      }
      if (t.terrain === 'highlands') return true;
      return [1, -1, cols, -cols].some(d => {
        const n = provinces[t.id + d];
        return n && (n.terrain === 'peak' || n.terrain === 'highlands');
      });
    });

    const pool = rng.shuffle(sources).slice(0, 32);
    let best = null, quality = -Infinity;
    for (const source of pool) {
      for (let trial = 0; trial < 4; trial++) {
        const path = [source];
        const pathSet = new Set([source.id]);
        const crossings = [];
        let turn = rng.int(2, 4);
        let bend = rng.chance(.5) ? -1 : 1;
        let endedInWater = false;
        let mergedIntoRiver = false;

        for (let guard = 0; guard < Math.max(cols, rows) * 2; guard++) {
          const p = path.at(-1);
          const next = tileAt(map, p.col + dx, p.row + dy);
          if (!next) break;
          if (next.terrain === 'ocean') { endedInWater = true; break; }
          if (next.isRiver || next.isBridge) {
            if (allowTributary && path.length >= 5) { mergedIntoRiver = true; }
            break;
          }
          if (!next.passable || pathSet.has(next.id) || wouldFormRiverBlob(map, next, pathSet)) break;
          path.push(next);
          pathSet.add(next.id);

          if (--turn > 0) continue;
          const length = rng.chance(.42) ? rng.int(2, 3) : 1;
          const sx = isHoriz ? 0 : bend;
          const sy = isHoriz ? bend : 0;
          for (let j = 1; j <= length; j++) {
            const cur = path.at(-1);
            const side = tileAt(map, cur.col + sx, cur.row + sy);
            if (!side || side.terrain === 'ocean') { if (side?.terrain === 'ocean') endedInWater = true; break; }
            if (side.isRiver || side.isBridge) { if (allowTributary && path.length >= 5) mergedIntoRiver = true; break; }
            if (!side.passable || pathSet.has(side.id) || wouldFormRiverBlob(map, side, pathSet)) break;
            const ahead = tileAt(map, side.col + dx, side.row + dy);
            if (!ahead || (!ahead.passable && ahead.terrain !== 'ocean' && !(allowTributary && ahead.isRiver))) break;
            path.push(side);
            pathSet.add(side.id);
          }
          if (endedInWater || mergedIntoRiver) break;
          turn = rng.int(2, 5);
          if (rng.chance(.62)) bend *= -1;
        }

        const minLen = allowTributary ? 5 : 7;
        if (path.length < minLen || (!endedInWater && !mergedIntoRiver)) continue;
        // Avoid running parallel directly adjacent to an existing river except at the confluence tip
        let badTouch = false;
        for (let i = 0; i < path.length - (mergedIntoRiver ? 1 : 0); i++) {
          const t = path[i];
          if ([-cols, cols, -1, 1].some(d => provinces[t.id + d]?.isRiver || provinces[t.id + d]?.isBridge)) {
            badTouch = true;
            break;
          }
        }
        if (badTouch) continue;

        for (let i = 2; i < path.length - 1; i++) {
          const p = path[i];
          const prev = path[i - 1], nxt = path[i + 1];
          const step = prev.row === nxt.row ? cols : prev.col === nxt.col ? 1 : 0;
          if (!step || !provinces[p.id - step]?.passable || !provinces[p.id + step]?.passable) continue;
          const since = i - (crossings.at(-1) ?? -1);
          if (since >= 5 && (since >= 7 || rng.chance(.62))) crossings.push(i);
        }
        if (!crossings.length) {
          // Ensure at least one crossing on any straight run if available
          for (let i = 2; i < path.length - 1; i++) {
            const p = path[i];
            const prev = path[i - 1], nxt = path[i + 1];
            const step = prev.row === nxt.row ? cols : prev.col === nxt.col ? 1 : 0;
            if (step && provinces[p.id - step]?.passable && provinces[p.id + step]?.passable) {
              crossings.push(i);
              break;
            }
          }
        }
        if (!crossings.length) continue;
        const maxGap = crossings.reduce((m, at, i) => Math.max(m, at - (crossings[i - 1] ?? 0)), path.length - crossings.at(-1));
        if (maxGap > 10) continue;

        const score = path.length * .42 + crossings.length * 2.2 -
          Math.abs(source.row - rows * lat) * .6 - Math.abs(source.col - cols * lon) * .4 +
          (mergedIntoRiver ? 2.5 : 0);
        if (score > quality) { best = { path, crossings }; quality = score; }
      }
    }
    if (!best) return false;
    const { path, crossings } = best;
    map.rivers.push(path.map(t => t.id));
    for (const [i, p] of path.entries()) {
      const prev = path[i - 1] || path[i + 1];
      if (crossings.includes(i)) bridge(map, p, prev && prev.row === p.row ? 'y' : 'x');
      else Object.assign(p, { terrain: 'river', passable: false, isRiver: true, road: false });
    }
    return true;
  };

  for (const c of mainCourses) traceCourse(c, false);

  // Carve 2–4 tributary branches flowing into existing river valleys for realistic watersheds
  const tribCourses = rng.shuffle([
    { dx: 0, dy: 1, lat: .22, lon: .24 },
    { dx: 0, dy: -1, lat: .78, lon: .26 },
    { dx: 0, dy: 1, lat: .22, lon: .74 },
    { dx: 0, dy: -1, lat: .78, lon: .74 },
    { dx: 1, dy: 0, lat: .48, lon: .34 },
    { dx: -1, dy: 0, lat: .52, lon: .66 },
  ]);
  let tribsAdded = 0;
  const maxTribs = cols >= 60 ? 4 : 2;
  for (const tc of tribCourses) {
    if (tribsAdded >= maxTribs) break;
    if (traceCourse(tc, true)) tribsAdded++;
  }
}

function connectMainland(map) {
  const {provinces, cols} = map;
  // Repair a severed valley by opening a saddle rather than flooding a whole
  // region. Only isolated, unbridgeable coastal rocks are lost to the sea.
  for (;;) {
    connectGrid(map);
    const unseen = new Set(provinces.filter(p => p.passable).map(p => p.id));
    const components = [];
    while (unseen.size) {
      const group = [unseen.values().next().value];
      unseen.delete(group[0]);
      for (const id of group) for (const n of provinces[id].neighbors) if (unseen.delete(n)) group.push(n);
      components.push(group);
    }
    if (components.length <= 1) return;
    const mainland = new Set(components.sort((a,b) => b.length - a.length)[0]);
    const gap = provinces.find(p => p.terrain === 'peak' && [1,cols].some(step => {
      const a = provinces[p.id-step], b = provinces[p.id+step];
      return a?.passable && b?.passable && mainland.has(a.id) !== mainland.has(b.id);
    }));
    if (gap) {
      Object.assign(gap, {terrain:'highlands', passable:true, road:true});
      continue;
    }
    // Also allow bridging a river tile that separates two sizable land regions
    const riverGap = provinces.find(p => p.isRiver && [1, cols].some(step => {
      const a = provinces[p.id - step], b = provinces[p.id + step];
      return a?.passable && b?.passable && mainland.has(a.id) !== mainland.has(b.id);
    }));
    if (riverGap) {
      const horizBanks = provinces[riverGap.id - 1]?.passable && provinces[riverGap.id + 1]?.passable &&
        mainland.has(riverGap.id - 1) !== mainland.has(riverGap.id + 1);
      bridge(map, riverGap, horizBanks ? 'x' : 'y');
      continue;
    }
    for (const group of components.slice(1)) for (const id of group) {
      const p = provinces[id];
      if (p.isBridge) {
        Object.assign(p, {terrain:'river', isRiver:true, isBridge:false, bridgeAxis:null});
      } else p.terrain = 'ocean';
      p.passable = p.road = false;
    }
  }
}

function sculpt(map, rng) {
  const { cols, rows, provinces } = map;
  const phases = Array.from({ length: 12 }, () => rng.range(0, 2 * Math.PI));
  // Primary central inland lake + optional secondary fjord/basin on larger maps
  const lakes = [
    { x: rng.range(.41, .59) * cols, y: rng.range(.38, .62) * rows, r: rng.range(.055, .072) },
  ];
  if (cols >= 60) {
    const east = rng.chance(.5);
    lakes.push({
      x: (east ? rng.range(.72, .81) : rng.range(.19, .28)) * cols,
      y: rng.range(.35, .65) * rows,
      r: rng.range(.040, .052),
    });
  }
  const westSpineBase = rng.range(.25, .31);
  const eastSpineBase = rng.range(.69, .75);
  const crossSpurY = rng.range(.42, .58);
  const saddleStep = Math.max(7, Math.round(rows / 4.5));

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const u = (col + .5) / cols, v = (row + .5) / rows;
      const x = (u - .5) * 2.12, y = (v - .5) * 2.18;
      const a = Math.atan2(y, x);
      const rim = 1 + .088 * Math.sin(5 * a + phases[0]) + .062 * Math.sin(9 * a + phases[1]) +
        .051 * Math.cos(13 * a + phases[2]) + rng.range(-.035, .035);
      const inLake = lakes.some(l =>
        Math.hypot((col - l.x) / cols, 1.18 * (row - l.y) / rows) <
        l.r * (1 + .18 * Math.sin(4 * Math.atan2(row - l.y, col - l.x) + phases[8]))
      );
      const sea = !col || !row || col === cols - 1 || row === rows - 1 || inLake ||
        (Math.abs(x) ** 2.42 + Math.abs(y) ** 2.42) ** (1 / 2.42) > rim;

      // Two curved continental ranges + central cross-spurs forming natural defensive basins & passes
      const westRidge = Math.abs(col - cols * westSpineBase -
        2.6 * Math.sin(row * .26 + phases[3]) - 1.3 * Math.cos(row * .13 + phases[9]) + y * 1.9);
      const eastRidge = Math.abs(col - cols * eastSpineBase -
        2.6 * Math.sin(row * .25 + phases[4]) + 1.3 * Math.cos(row * .14 + phases[10]) - y * 1.9);
      const centerSpur = (u > .33 && u < .67)
        ? Math.abs(row - rows * crossSpurY - 2.3 * Math.sin(col * .24 + phases[11]))
        : 99;
      const ridge = Math.min(westRidge, eastRidge);
      const isEast = eastRidge < westRidge;
      const saddle = (row + Math.floor(phases[isEast ? 4 : 3] * 2)) % saddleStep;
      const spurPass = (col + Math.floor(phases[11] * 2)) % 9;

      const mainPeak = ridge < .98 + .32 * Math.sin(row * .61 + phases[8]) && saddle > 1 && !(saddle === 2 && isEast);
      const spurPeak = centerSpur < .82 && spurPass > 2 && Math.abs(u - .5) > .05;
      const peak = mainPeak || spurPeak;
      const highlandBand = ridge < 2.55 || centerSpur < 2.15;

      const wet =
        Math.sin(col * .48 + phases[5]) +
        Math.cos(row * .54 + phases[6]) +
        .55 * Math.sin((col - row) * .29 + phases[9]) +
        rng.range(-.36, .36);
      const cold = v + .09 * Math.sin(col * .44 + phases[7]);
      const terrain = sea ? 'ocean' : peak ? 'peak' : highlandBand ? 'highlands' :
        cold < .22 ? 'tundra' : cold > .70 && wet < .48 ? (wet < -.62 ? 'wastes' : 'desert') :
        wet > 1.35 ? 'swamp' : wet > .18 ? 'forest' : wet < -1.35 ? 'wastes' : 'plains';
      const isPassRoad = !sea && !peak && ((ridge < 2.1 && saddle <= 1) || (centerSpur < 1.8 && spurPass <= 1));
      provinces.push({
        id: row * cols + col, col, row, x: (col + .5) * TILE_SIZE, y: (row + .5) * TILE_SIZE,
        terrain, passable: !sea && !peak, road: isPassRoad, ownerId: null, poi: null, spire: null,
        isRiver: false, isBridge: false,
        throneClaimedBy: null, siegeTurns: 0, population: 0, goldIncome: 0, ironIncome: 0,
        dominion: {}, dominantNationId: null, sites: [], searchedBy: [], searchedPaths: {},
        garrison: [], recruitQueue: [], corpses: 0,
      });
    }
  }
  carveRivers(map, rng);
  connectMainland(map);
  for (const p of provinces) {
    p.isSea = p.terrain === 'ocean';
    if (!p.passable || p.isBridge || p.terrain === 'highlands') continue;
    if ([1, -1, cols, -cols].some(d => provinces[p.id + d]?.terrain === 'ocean') && rng.chance(.68)) p.terrain = 'coast';
  }
}

function distances(land, sources, tiles) {
  const hops = new Int32Array(tiles.length).fill(-1);
  const queue = sources.map(p => p.id);
  for (const id of queue) hops[id] = 0;
  for (const id of queue) {
    for (const n of tiles[id].neighbors) {
      if (hops[n] !== -1) continue;
      hops[n] = hops[id] + 1;
      queue.push(n);
    }
  }
  for (const p of land) if (hops[p.id] < 0) hops[p.id] = 4;
  return hops;
}

const distance = (p, q) => Math.hypot(p.col - q.col, p.row - q.row);

function highest(pool, score) {
  let pick = null, top = -Infinity;
  for (const p of pool) {
    const value = score(p);
    if (value > top) { top = value; pick = p; }
  }
  return pick;
}

function footprint(map, p, type) {
  const { w, h } = POI_FOOTPRINTS[type];
  const tiles = [];
  for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) {
    const tile = tileAt(map, p.col + dx, p.row + dy);
    if (!tile?.passable || tile.isBridge || tile.poi || tile.ownerId || tile.homeOf) return null;
    tiles.push(tile);
  }
  return tiles;
}

function place(map, anchor, type) {
  const { w, h } = POI_FOOTPRINTS[type];
  const tiles = footprint(map, anchor, type);
  const structureTiles = tiles.map(t => t.id);
  for (const p of tiles) Object.assign(p, {
    poi:type, spire:SPIRE_TYPES[type]?.id || null, structureAnchorId:anchor.id,
    isStructureAnchor:p === anchor, structureW:w, structureH:h, structureTiles,
  });
}

// The three places next to every capital, and what holding each one takes.
const HOME_SITES = { easy: [575, 715], fair: [940, 1090], hard: [1060, 1230] };

// Tiles between a capital and its nearest rival: close enough to meet early, far enough to settle first.
const RIVAL_GAP = [11.6, 15];
const spacing = (gap, ideal) => gap < ideal ? (gap - ideal) * 2 : (ideal - gap) * .8;

function settle(map, land, ids, factions, rng) {
  const capitals = [], homeSites = [], candidates = rng.shuffle(land);

  const opening = p => {
    for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const base = tileAt(map, p.col, p.row);
      const via = tileAt(map, p.col + dx, p.row + dy);
      const step2 = tileAt(map, p.col + 2 * dx, p.row + 2 * dy);
      const end = tileAt(map, p.col + 3 * dx, p.row + 3 * dy);
      if (base && via && step2 && end &&
          base.neighbors.includes(via.id) && via.neighbors.includes(step2.id) && step2.neighbors.includes(end.id) &&
          !via.isBridge && !via.ownerId && !via.homeOf && !via.poi &&
          !step2.isBridge && !step2.ownerId && !step2.homeOf && !step2.poi &&
          !end.isBridge && !end.ownerId && !end.homeOf && !end.poi) return { via, step2, end };
    }
    return null;
  };

  // The land within two steps of the capital. A realm starts with the inner ring and wins the rest.
  const ring = p => {
    const seen = new Set([p.id]);
    const free = [];
    const frontier = [{ tile: p, hop: 0 }];
    for (let i = 0; i < frontier.length; i++) {
      const { tile, hop } = frontier[i];
      if (hop >= 2) continue;
      for (const nId of tile.neighbors) {
        if (seen.has(nId)) continue;
        seen.add(nId);
        const q = map.provinces[nId];
        if (!q?.passable || q.isBridge || q.ownerId || q.homeOf || q.poi) continue;
        if (distance(p, q) > 2.35) continue;
        free.push(q);
        frontier.push({ tile: q, hop: hop + 1 });
      }
    }
    return free;
  };

  const findMineAnchor = (p, nearby) => {
    // Prefer a hop-2 tile (distance >= 1.8) so the epic 3D capital & iron mine have scenic breathing room
    const spaced = nearby.filter(t => !t.poi && distance(p, t) >= 1.8 && footprint(map, t, 'iron_mine'));
    const fallback = nearby.filter(t => !t.poi && footprint(map, t, 'iron_mine'));
    const list = spaced.length ? spaced : fallback;
    return list.length ? rng.pick(list) : null;
  };

  const defenseScore = p => {
    let barriers = 0;
    for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
      const dist = Math.hypot(dx, dy);
      if (dist < 2.6 || dist > 6.5) continue;
      const q = tileAt(map, p.col + dx, p.row + dy);
      if (q && (q.isRiver || q.terrain === 'peak' || q.isSea)) barriers++;
    }
    return Math.min(6, barriers * .35);
  };

  for (const owner of ids) {
    const gap = rng.range(...RIVAL_GAP);
    const capital = highest(candidates, p => {
      if (!footprint(map, p, 'great_spire')) return -Infinity;
      const nearby = ring(p);
      if (nearby.length < 9) return -Infinity;
      const hasOpen = Boolean(opening(p));
      const hasMine = Boolean(findMineAnchor(p, nearby));
      const separation = capitals.length ? spacing(Math.min(...capitals.map(c => distance(p, c))), gap) :
        -Math.abs(distance(p, { col: map.cols * .5, row: map.rows * .5 }) - map.rows * .30);
      return separation + .45 * Math.min(nearby.length, 16) + defenseScore(p) + (hasOpen ? 2.5 : -6) + (hasMine ? 3 : -8);
    });
    if (!capital) throw new Error('Not enough space for another kingdom');
    capitals.push(capital);
    const home = factions[owner]?.homeTerrain || 'plains';
    place(map, capital, 'great_spire');
    const op = opening(capital);
    if (op) {
      place(map, op.end, 'village');
      homeSites.push([op.end, 'fair']);
      op.end.homeOf = owner;
      op.via.road = op.step2.road = op.end.road = true;
    }
    const nearby = rng.shuffle(ring(capital));
    const mine = findMineAnchor(capital, nearby);
    if (mine) {
      place(map, mine, 'iron_mine');
      homeSites.push([mine, 'hard']);
    }
    const village = highest(nearby, q => {
      if (q.poi) return -Infinity;
      const dCap = distance(q, capital);
      const dMine = mine ? distance(q, mine) : 4;
      return (dCap >= 1.8 ? 4 : -2) + Math.min(dMine, 4) * 1.4;
    });
    if (village) {
      place(map, village, 'hamlet');
      homeSites.push([village, 'easy']);
    }
    for (const q of [capital, ...nearby]) {
      const inner = Math.max(Math.abs(q.col - capital.col), Math.abs(q.row - capital.row)) <= 1;
      if (q === capital || (inner && !q.poi)) q.ownerId = owner;
      else q.homeOf = owner;
      if (q.poi) q.road = true;
      if (rng.chance(.28)) q.terrain = home;
      if (q.poi === 'great_spire') q.terrain = home;
    }
  }
  return { capitals, homeSites };
}

const preferences = {
  iron_mine: 'highlands', gold_mine: 'highlands', deep_quarry: 'highlands', earth_cavern: 'highlands',
  tidal_shrine: 'coast', sacred_grove: 'forest', fire_forge: 'wastes', storm_cairn: 'tundra',
  bone_barrow: 'swamp', monster_lair: 'highlands', town: 'plains', city: 'plains',
  ancient_forge: 'highlands', old_battlefield: 'plains', trade_post: 'plains', aqueduct: 'plains', observatory: 'highlands',
  deep_gate: 'highlands', siege_workshop: 'plains', monastery: 'highlands', leyline: 'tundra', ancient_portal: 'wastes', mercenary_camp: 'plains',
};
const RARITY_CARDS = { common: 3, uncommon: 1, rare: 0 };

/** The place teaching the craft of a sacred troop, for a realm that can raise none of its own yet. */
function neededSite(faction, rng) {
  const known = BORN_WITH[faction?.id] || [];
  const crafts = (faction?.roster || []).filter(id => getUnitDef(id)?.traits?.includes('sacred')).map(getUnitLore);
  if (!crafts.length || crafts.some(id => !id || known.includes(id))) return null;
  const craft = rng.pick(crafts);
  return Object.keys(DISCOVERIES).find(k => DISCOVERIES[k].lore === craft && !LINKED_SITES.includes(k)) || null;
}

function placeLandmarks(map, land, { capitals, homeSites }, factions, preset, rng) {
  const tiles = map.provinces;
  const hops = distances(land, capitals, tiles);
  const pool = rng.shuffle(land.filter(p => !p.ownerId && !p.homeOf && !p.isBridge));
  const thrones = [], keys = rng.shuffle(THRONE_KEYS);
  for (let i = 0; i < preset.throneCount; i++) {
    const type = keys[i % keys.length];
    const throne = highest(pool, p => !footprint(map,p,type) ? -Infinity :
      Math.min(8, hops[p.id]) + Math.min(9, ...thrones.map(t => distance(t, p))) * 1.4 -
      .24 * Math.hypot(p.col - map.cols / 2, p.row - map.rows / 2));
    place(map,throne,type);
    thrones.push(throne);
  }
  // A rare place is on some maps and missing from others.
  const absent = Object.keys(DISCOVERIES).filter(k => DISCOVERIES[k].rarity === 'rare' && rng.chance(.4));
  const types = Object.keys(GUARDS).filter(k => !TERRAIN_TYPES[k] && !absent.includes(k)).concat('citadel', 'ancient_tower');
  // Every realm has two discoveries within reach, a common and an uncommon one, so no two openings are alike.
  const ofRarity = rarity => rng.shuffle(Object.keys(DISCOVERIES).filter(k => DISCOVERIES[k].rarity === rarity && !LINKED_SITES.includes(k)));
  const near = ofRarity('common'), odd = ofRarity('uncommon');
  capitals.forEach((capital, i) => {
    const common = near[i % near.length], needed = neededSite(factions[capital.ownerId], rng);
    for (const [type, ideal] of [[common, 5], [needed && needed !== common ? needed : odd[i % odd.length], 6]]) {
      const p = highest(pool, t => {
        const d = distance(capital, t);
        if (d < 3.5 || d > 7.5 || !footprint(map, t, type) || t.neighbors.some(n => tiles[n].poi)) return -Infinity;
        return -Math.abs(d - ideal) * .6 + (preferences[type] === t.terrain ? 1 : 0) - (hops[t.id] < d - 1.5 ? 4 : 0) + rng.next();
      });
      if (p) place(map, p, type);
    }
  });
  // Linked sites come in exactly one pair each, placed while there is still room for both.
  const single = types.filter(k => !LINKED_SITES.includes(k));
  const pairs = LINKED_SITES.filter(k => !absent.includes(k));
  const cards = rng.shuffle([...single.flatMap(k => Array(RARITY_CARDS[DISCOVERIES[k]?.rarity] ?? 1).fill(k)),
    'hamlet', 'hamlet', 'village', 'village', 'town', 'iron_mine', 'citadel']);
  const deck = [...pairs, ...pairs, ...rng.shuffle(single)];
  const count = Math.max(single.length + pairs.length * 2, Math.round(pool.length * .07) - capitals.length);
  const linked = {};
  for (let i = 0; i < count; i++) {
    const type = deck[i] || cards[(i - deck.length) % cards.length];
    const isMajor = ['citadel', 'city', 'town', 'border_keep', 'gold_mine', 'iron_mine', 'deep_quarry'].includes(type);
    const p = highest(pool, t => {
      if (!footprint(map,t,type)) return -Infinity;
      const occupied = t.neighbors.filter(n => tiles[n].poi).length;
      if (occupied > 0) return -Infinity;
      let nearbyMajor = 0;
      if (isMajor) {
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          if (!dx && !dy) continue;
          const q = tileAt(map, t.col + dx, t.row + dy);
          if (q?.poi) nearbyMajor++;
        }
      }
      const pass = type === 'border_keep' || type === 'watchtower';
      return -nearbyMajor * 3.2 + (preferences[type] === t.terrain ? 3 : 0) +
        (pass ? (8 - t.neighbors.length) * .7 + (t.road ? 4 : 0) : 0) +
        (POI_TYPES[type]?.loot ? Math.min(hops[t.id], 5) : 0) + (linked[type] ? Math.min(30, distance(linked[type], t)) * .5 : 0) + rng.next();
    });
    if (!p) continue;
    place(map,p,type);
    if (!LINKED_SITES.includes(type)) continue;
    const other = linked[type];
    if (other) { p.link = other.id; other.link = p.id; delete linked[type]; }
    else linked[type] = p;
  }
  for (const p of land) p.moveCost = p.road ? 1 : TERRAIN_TYPES[p.terrain].moveCost;
  for (const c of capitals) {
    const link = highest(pool.filter(p => p.isStructureAnchor && hops[p.id] > 3), p => -distance(c, p) + (p.poi === 'citadel' ? 1 : 0));
    if (!link) continue;
    for (const id of gridPath(map, c.id, link.id)) Object.assign(tiles[id], { road: true, moveCost: 1 });
  }
  const wild = pool.filter(p => !p.poi);
  const risk = new Map(wild.map(p => [p.id, rng.next() + (8 - p.neighbors.length) * .055 - (p.road ? .4 : 0)]));
  wild.sort((p, q) => risk.get(q.id) - risk.get(p.id));
  for (const p of [...pool.filter(p => p.isStructureAnchor), ...wild.slice(0, Math.round(wild.length * .18))]) {
    p.garrison = buildIndependentGarrison(p.terrain, hops[p.id], p.poi, rng);
  }
  for (const [p, guard] of homeSites) {
    p.garrison = [{ unitId: 'ind_militia', count: Math.round(rng.int(...HOME_SITES[guard]) / getUnitPower('ind_militia')) }];
    if (guard === 'hard') p.garrison.push({ unitId: 'ind_captain', count: 1 });
  }
  for (const p of land) delete p.homeOf;
  connectGrid(map);
}

const REGION_SUFFIX = {
  forest:'Woods', highlands:'March', tundra:'Fells', plains:'Vale', swamp:'Fens',
  desert:'Sands', wastes:'Barrens', coast:'Strand', peak:'Crags', river:'Basin', ford:'Ford',
};

function partitionZones(map, rng) {
  const land = map.provinces.filter(p => !p.isSea);
  const seeds = rng.shuffle(land.filter(p => p.passable && p.isStructureAnchor !== false));
  const count = Math.min(34, Math.max(18, Math.round(land.length / 55)));
  const nearest = new Float64Array(map.provinces.length).fill(Infinity);
  const names = rng.shuffle(PROVINCE_NAMES.filter(name => !name.includes(' ')));
  const zones = map.zones = [];
  // Grow adjacent cells from spaced seeds in round-robin order. Treat each
  // footprint as one parcel so a town cannot straddle two named regions.
  const claim = (zone, tile) => {
    for (const p of getStructureTiles(map,tile)) {
      p.zoneId = zone.id;
      zone.tileIds.push(p.id);
    }
  };
  for (let id = 0; id < count; id++) {
    const seed = id ? highest(seeds,p => nearest[p.id]) : seeds[0];
    for (const p of seeds) nearest[p.id] = Math.min(nearest[p.id], distance(p,seed));
    const zone = {id, tileIds:[]};
    claim(zone,seed);
    zones.push(zone);
  }
  const cardinal = [1,-1,map.cols,-map.cols];
  for (let pass = 0; pass < 3; pass++) {
    const heads = new Uint16Array(count);
    let growing = true;
    while (growing) {
      growing = false;
      for (const zone of zones) while (heads[zone.id] < zone.tileIds.length) {
        const id = zone.tileIds[heads[zone.id]];
        const step = cardinal.find(d => {
          const t = map.provinces[id+d];
          return !t.isSea && t.zoneId == null;
        });
        if (!step) { heads[zone.id]++; continue; }
        claim(zone,map.provinces[id+step]);
        growing = true;
        break;
      }
    }
    if (pass === 2) break;
    // Pull coastal seeds towards their own interior before regrowing, so
    // peninsulas do not become tiny regions while inland regions sprawl.
    for (const t of land) t.zoneId = null;
    for (const zone of zones) {
      const tiles = zone.tileIds.map(id => map.provinces[id]);
      const center = {
        col: tiles.reduce((sum,t) => sum + t.col, 0) / tiles.length,
        row: tiles.reduce((sum,t) => sum + t.row, 0) / tiles.length,
      };
      const seed = highest(tiles, t => t.passable && t.isStructureAnchor !== false ? -distance(t,center) : -Infinity);
      zone.tileIds.length = 0;
      claim(zone,seed);
    }
  }
  // A solitary offshore peak may have no cardinal mainland neighbour.
  for (const p of land) if (p.zoneId == null) claim(highest(zones,z => -distance(p,map.provinces[z.tileIds[0]])),p);
  for (const zone of zones) {
    const tiles = zone.tileIds.map(id => map.provinces[id]);
    const freq = {};
    let x = 0, y = 0;
    for (const t of tiles) {
      x += t.x; y += t.y;
      freq[t.terrain] = (freq[t.terrain] || 0) + 1;
    }
    zone.terrain = highest(Object.keys(freq), k => freq[k]);
    zone.name = `${names[zone.id]} ${REGION_SUFFIX[zone.terrain]}`;
    zone.centerX = x / tiles.length;
    zone.centerY = y / tiles.length;
    for (const t of tiles) t.zoneName = zone.name;
    delete zone.tileIds;
  }
}

function buildGrid(preset, nationIds, factions, seed, rng) {
  const { cols, rows } = preset;
  const map = {
    isGrid: true, cols, rows, seed, tileSize: TILE_SIZE, width: cols * TILE_SIZE, height: rows * TILE_SIZE,
    grid: Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => r * cols + c)),
    provinces: [],
  };
  sculpt(map, rng);
  const land = map.provinces.filter(p => p.passable);
  const homes = settle(map, land, nationIds, factions, rng);
  const { capitals } = homes;
  placeLandmarks(map, land, homes, factions, preset, rng);
  partitionZones(map,rng);
  const names = rng.shuffle(PROVINCE_NAMES);
  const prefixes = ['', 'Old ', 'New ', 'High ', 'Low ', 'Far ', 'Outer '];
  let index = 0, site = 1;
  for (const p of map.provinces) {
    const biome = TERRAIN_TYPES[p.terrain];
    p.elevation = elevation[p.terrain];
    if (p.isStructureAnchor && p.structureTiles.length > 1) {
      const cells = getStructureTiles(map,p);
      p.elevation = Math.round(cells.reduce((sum,t) => sum + elevation[t.terrain],0) / cells.length);
    }
    const def = POI_TYPES[p.poi];
    p.fortHp = p.fortMaxHp = p.isStructureAnchor ? (def?.fortLevel || 0) * 100 : 0;
    if (!p.passable) {
      p.name = biome.name;
      p.moveCost = null;
      continue;
    }
    const capital = p.spire === 'great_spire';
    if (p.ownerId) {
      p.dominantNationId = p.ownerId;
      p.dominion[p.ownerId] = capital ? 5 : 2;
    }
    if (p.isStructureAnchor === false) {
      const anchor = map.provinces[p.structureAnchorId];
      p.name = anchor.name;
      p.elevation = anchor.elevation;
      continue;
    }
    p.name = p.poi ? prefixes[Math.floor(index / names.length)] + names[index++ % names.length] : p.zoneName;
    p.population = (def?.population || (p.spire ? 3600 : 0)) + rng.int(90, 450);
    p.population = Math.round(def?.population ? p.population * (.7 + .15 * soilOf(map, p)) : p.spire ? p.population : p.population * feeds(map, p));
    p.goldIncome = biome.goldBase * (p.poi ? 1 : .5) + (def?.goldBonus || 0);
    p.ironIncome = biome.ironBase + (def?.ironBonus || 0);
    if (capital) {
      const paths = factions[p.ownerId]?.startingPaths || biome.gemBias;
      p.searchedBy.push(p.ownerId);
      p.searchedPaths[p.ownerId] = Object.fromEntries(paths.map((path) => [path, SITE_MAX_LEVEL]));
      p.sites.push(createMagicSite(site++, paths[0], rng, [p.ownerId]));
    } else if (def?.path && !def.isThrone) {
      p.sites.push({ id: `site_${site++}`, name: def.name, path: def.path, gemIncome: def.gemYield[def.path], landmark: true, discoveredBy: [] });
    } else if (rng.chance(.21)) {
      const hidden = createMagicSite(site++, rng.pick(biome.gemBias), rng);
      hidden.level = hiddenSiteLevel(p.id, hidden.gemIncome);
      if (hidden.level >= 3) hidden.gemIncome++;
      p.sites.push(hidden);
    }
  }
  settlePeoples(map, new SeededRNG((seed ^ 0x5F0C1A) >>> 0), {
    powerOf: getUnitPower, isCommander: id => Boolean(getUnitDef(id)?.isCommander), poiTypes: POI_TYPES,
  });
  return { map, capitals };
}
