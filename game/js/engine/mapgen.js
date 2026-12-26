// Seeded terrain, kingdoms, landmarks and independent warbands.
import { SeededRNG } from '../rng.js';
import { MAP_PRESETS, TERRAIN_TYPES, SPIRE_TYPES, POI_TYPES, TILE_SIZE } from '../data/constants.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { connectGrid, gridPath } from './grid.js';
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
  return buildGrid(preset, nationIds, factionMap, finalSeed, rng);
}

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
  forest: ['ind_wolf', 'ind_archer'], swamp: ['ind_lizard', 'ind_wolf'],
  highlands: ['ind_barbarian', 'ind_bandit'], tundra: ['ind_wolf', 'ind_barbarian'],
  wastes: ['ind_bandit', 'moloch_imp'], desert: ['ind_bandit', 'ind_archer'],
  coast: ['ind_spearman', 'ind_bandit'], plains: ['ind_bandit', 'ind_militia'],
};

function regionalGuard(terrain, distance, poi, rng) {
  const [first, second] = GUARDS[poi || terrain];
  const elite = ['city', 'border_keep', 'monster_lair', 'ancient_ruins'].includes(poi);
  const strength = rng.int(5, 8) + Math.min(7, Math.max(0, distance - 2) * 2) + (poi ? 3 : 0) + (elite ? 6 : 0);
  const defenders = [first, second].map((unitId, i) => ({
    unitId, count: Math.max(1, Math.ceil(strength * (i ? .48 : 1) * Math.min(1, 22 / getUnitDef(unitId).hp))),
  }));
  if (elite || distance >= 4 || POI_TYPES[poi]?.path) {
    defenders.push({ unitId: POI_TYPES[poi]?.path ? 'ind_shaman' : 'ind_captain', count: 1 });
  }
  return defenders;
}

const elevation = { ocean: -34, peak: 126, highlands: 62, plains: 23, coast: 16, forest: 32, desert: 22, swamp: 12, wastes: 45, tundra: 41 };

function sculpt(map, rng) {
  const { cols, rows, provinces } = map;
  const phases = Array.from({ length: 8 }, () => rng.range(0, 2 * Math.PI));
  const lakeX = rng.range(.39, .61) * cols, lakeY = rng.range(.37, .63) * rows;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const u = (col + .5) / cols, v = (row + .5) / rows;
      const x = (u - .5) * 2.12, y = (v - .5) * 2.18;
      const a = Math.atan2(y, x);
      const rim = 1 + .084 * Math.sin(5 * a + phases[0]) + .057 * Math.sin(9 * a + phases[1]) +
        .047 * Math.cos(13 * a + phases[2]) + rng.range(-.04, .04);
      const lake = Math.hypot((col - lakeX) / cols, 1.2 * (row - lakeY) / rows) < .058;
      const sea = !col || !row || col === cols - 1 || row === rows - 1 || lake ||
        (Math.abs(x) ** 2.45 + Math.abs(y) ** 2.45) ** (1 / 2.45) > rim;
      const ridge = Math.min(...[.31, .68].map((c, i) => Math.abs(col - cols * c -
        1.5 * Math.sin(row * .49 + phases[3 + i]) - (i ? 1 : -1) * y * 2)));
      const peak = ridge < .62 && (row + Math.floor(phases[3])) % 5 !== 0 && rng.chance(.91);
      const wet = Math.sin(col * .73 + phases[5]) + Math.cos(row * .84 + phases[6]) + rng.range(-.43, .43);
      const cold = v + .08 * Math.sin(col * .65 + phases[7]);
      const terrain = sea ? 'ocean' : peak ? 'peak' : ridge < 1.38 ? 'highlands' :
        cold < .235 ? 'tundra' : cold > .69 && wet < .45 ? (wet < -.68 ? 'wastes' : 'desert') :
        wet > 1.44 ? 'swamp' : wet > .25 ? 'forest' : wet < -1.48 ? 'wastes' : 'plains';
      provinces.push({
        id: row * cols + col, col, row, x: (col + .5) * TILE_SIZE, y: (row + .5) * TILE_SIZE,
        terrain, passable: !sea && !peak, road: false, ownerId: null, poi: null, spire: null,
        throneClaimedBy: null, siegeTurns: 0, population: 0, goldIncome: 0, ironIncome: 0,
        dominion: {}, dominantNationId: null, sites: [], searchedBy: [], searchedPaths: {},
        garrison: [], recruitQueue: [], rallyTargetProvinceId: null, rallyTargetArmyId: null, corpses: 0,
      });
    }
  }
  connectGrid(map);
  // Keep one traversable mainland. A severed spit sinks rather than trapping a kingdom.
  const unseen = new Set(provinces.filter(p => p.passable).map(p => p.id));
  const components = [];
  while (unseen.size) {
    const group = [unseen.values().next().value];
    unseen.delete(group[0]);
    for (const id of group) for (const n of provinces[id].neighbors) if (unseen.delete(n)) group.push(n);
    components.push(group);
  }
  for (const group of components.sort((a, b) => b.length - a.length).slice(1)) {
    for (const id of group) Object.assign(provinces[id], { passable: false, terrain: 'ocean', neighbors: [] });
  }
  for (const p of provinces) {
    p.isSea = p.terrain === 'ocean';
    if (!p.passable || p.terrain === 'highlands') continue;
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

function settle(map, land, ids, factions, rng) {
  const tiles = map.provinces, capitals = [];
  const candidates = rng.shuffle(land);
  for (const owner of ids) {
    const capital = highest(candidates, p => {
      if (p.ownerId || p.neighbors.filter(i => !tiles[i].ownerId).length < 4) return -Infinity;
      const separation = capitals.length ? Math.min(...capitals.map(c => distance(p, c))) :
        -Math.abs(distance(p, { col: map.cols * .5, row: map.rows * .5 }) - map.rows * .31);
      return separation + .52 * p.neighbors.length;
    });
    if (!capital) throw new Error('Not enough space for another kingdom');
    capitals.push(capital);
    const home = factions[owner]?.homeTerrain || 'plains';
    Object.assign(capital, { poi: 'great_spire', terrain: home, ownerId: owner, road: true });
    const nearby = rng.shuffle(capital.neighbors.map(i => tiles[i]).filter(q => !q.ownerId))
      .sort((a, b) => distance(a, capital) - distance(b, capital));
    for (const [i, q] of nearby.slice(0, ids.length > 10 ? 4 : 6).entries()) {
      q.ownerId = owner;
      if (i < 2) {
        q.poi = i ? 'iron_mine' : 'village';
        q.road = true;
      }
      if (rng.chance(.28)) q.terrain = home;
    }
  }
  return capitals;
}

const preferences = {
  iron_mine: 'highlands', gold_mine: 'highlands', deep_quarry: 'highlands', earth_cavern: 'highlands',
  tidal_shrine: 'coast', sacred_grove: 'forest', fire_forge: 'wastes', storm_cairn: 'tundra',
  bone_barrow: 'swamp', monster_lair: 'highlands', town: 'plains', city: 'plains',
};

function placeLandmarks(map, land, capitals, preset, rng) {
  const tiles = map.provinces;
  const hops = distances(land, capitals, tiles);
  const pool = rng.shuffle(land.filter(p => !p.ownerId));
  const thrones = [], keys = rng.shuffle(THRONE_KEYS);
  for (let i = 0; i < preset.throneCount; i++) {
    const throne = highest(pool, p => p.poi ? -Infinity :
      Math.min(5, hops[p.id]) + Math.min(6, ...thrones.map(t => distance(t, p))) * 1.4 -
      .24 * Math.hypot(p.col - map.cols / 2, p.row - map.rows / 2));
    throne.poi = keys[i % keys.length];
    thrones.push(throne);
  }
  // Each kingdom opens onto a winnable, guarded objective within one march.
  for (const c of capitals) {
    const choices = pool.filter(p => !p.poi && hops[p.id] === 2 &&
      p.neighbors.some(n => tiles[n].ownerId === c.ownerId && c.neighbors.includes(n)));
    const outpost = highest(choices, p => -distance(c, p) - p.neighbors.filter(n => tiles[n].poi).length);
    if (outpost) {
      outpost.poi = rng.pick(['hamlet', 'village', 'hamlet']);
      outpost.road = true;
      const approach = outpost.neighbors.find(n => tiles[n].ownerId === c.ownerId && c.neighbors.includes(n));
      tiles[approach].road = true;
    }
  }
  const types = Object.keys(GUARDS).filter(k => !TERRAIN_TYPES[k]).concat('citadel', 'ancient_tower');
  const deck = [...rng.shuffle(types), ...rng.shuffle([...types, 'hamlet', 'village', 'town', 'iron_mine', 'citadel'])];
  const count = Math.max(types.length, Math.round(pool.length * .18));
  for (let i = 0; i < count; i++) {
    const type = deck[i % deck.length];
    const p = highest(pool, t => {
      if (t.poi) return -Infinity;
      const occupied = t.neighbors.filter(n => tiles[n].poi).length;
      const pass = type === 'border_keep' || type === 'watchtower';
      return -occupied * 2.4 + (preferences[type] === t.terrain ? 3 : 0) +
        (pass ? (8 - t.neighbors.length) * .7 : 0) + (POI_TYPES[type]?.loot ? Math.min(hops[t.id], 5) : 0) + rng.next();
    });
    p.poi = type;
  }
  for (const p of land) p.moveCost = p.road ? 1 : TERRAIN_TYPES[p.terrain].moveCost;
  for (const c of capitals) {
    const link = highest(pool.filter(p => p.poi && hops[p.id] > 2), p => -distance(c, p) + (p.poi === 'citadel' ? 1 : 0));
    if (!link) continue;
    for (const id of gridPath(map, c.id, link.id)) Object.assign(tiles[id], { road: true, moveCost: 1 });
  }
  const wild = pool.filter(p => !p.poi);
  const risk = new Map(wild.map(p => [p.id, rng.next() + (8 - p.neighbors.length) * .055 - (p.road ? .4 : 0)]));
  wild.sort((p, q) => risk.get(q.id) - risk.get(p.id));
  for (const p of [...pool.filter(p => p.poi), ...wild.slice(0, Math.round(wild.length * .3))]) {
    p.garrison = buildIndependentGarrison(p.terrain, hops[p.id], p.poi, rng);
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
  const capitals = settle(map, land, nationIds, factions, rng);
  placeLandmarks(map, land, capitals, preset, rng);
  const names = rng.shuffle(PROVINCE_NAMES);
  const prefixes = ['', 'Old ', 'New ', 'High ', 'Low ', 'Far ', 'Outer '];
  let index = 0, site = 1;
  for (const p of map.provinces) {
    const biome = TERRAIN_TYPES[p.terrain];
    p.elevation = elevation[p.terrain];
    p.spire = SPIRE_TYPES[p.poi]?.id || null;
    const def = POI_TYPES[p.poi];
    p.fortHp = p.wallHp = p.fortMaxHp = p.maxWallHp = (def?.fortLevel || 0) * 100;
    if (!p.passable) {
      p.name = biome.name;
      p.moveCost = null;
      continue;
    }
    p.name = prefixes[Math.floor(index / names.length)] + names[index % names.length];
    index++;
    p.population = (def?.population || (p.spire ? 3600 : 0)) + rng.int(90, 450);
    p.goldIncome = biome.goldBase + (def?.goldBonus || 0);
    p.ironIncome = biome.ironBase + (def?.ironBonus || 0);
    const capital = p.spire === 'great_spire';
    if (p.ownerId) {
      p.dominantNationId = p.ownerId;
      p.dominion[p.ownerId] = capital ? 5 : 2;
    }
    if (capital) {
      const paths = factions[p.ownerId]?.startingPaths || biome.gemBias;
      p.searchedBy.push(p.ownerId);
      p.searchedPaths[p.ownerId] = [...paths];
      p.sites.push(createMagicSite(site++, paths[0], rng, [p.ownerId]));
    } else if (def?.path && !def.isThrone) {
      p.sites.push({ id: `site_${site++}`, name: def.name, path: def.path, gemIncome: def.gemYield[def.path], landmark: true, discoveredBy: [] });
    } else if (rng.chance(.21)) {
      p.sites.push(createMagicSite(site++, rng.pick(biome.gemBias), rng));
    }
  }
  return map;
}
