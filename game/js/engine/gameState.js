// Master Strategic WeGo Campaign Engine for Thrones of Ash
// Manages campaign creation, economy, weighted grid movement, standing recruitment &
// auto-reinforce rally lines, strategic rituals, artifact forging, Dominion candle spread,
// Pretender awakening/respawn, authentic Dom6 battle orchestration, and victory checks.

import { SeededRNG } from '../rng.js';
import {
  PATH_LIST,
  SCHOOL_LIST,
  RESEARCH_TIER_COSTS,
  MAX_RESEARCH_TIER,
  SPIRE_TYPES,
  POI_TYPES,
  MAP_PRESETS,
  SEASONS,
  MAGIC_PATHS,
  SITE_MAX_LEVEL,
} from '../data/constants.js';
import { FACTIONS, FACTIONS_BY_ID, PRETENDER_BY_ID } from '../data/factions.js';
import { getUnitDef } from '../data/units.js';
import { strikeValue } from '../data/arms.js';
import {
  SPELLS,
  SPELLS_BY_ID,
  ARTIFACTS,
  ARTIFACTS_BY_ID,
  createEmptyEquipment,
  normalizeEquipmentItems,
  hasAnyEquippedItem,
  isOffhandLockedByTwoHand,
} from '../data/spells.js';
import { generateMap, getProvinceIndieInfo } from './mapgen.js';
import {
  gridPath,
  hostileStops,
  turnPath,
  packGrid,
  unpackGrid,
  canEnterTile,
  tileMoveCost,
  getPassableNeighbors,
  getStructureAnchor,
  getStructureTiles,
} from './grid.js';
import { canSeeArmy, plannerStops, tileSight, updateVision, UNSEEN, VISIBLE } from './vision.js';
import { TILES_W, simulateBattle } from './combat.js';
import { GROUP_SHAPES, copyUnitPlan, getBattleGroups, groupUnitId, splitKeys } from './battleGroups.js';
import { runAiTurn } from './ai.js';
import {
  bandBounty,
  bandsOn,
  clearLair,
  getBandPower,
  isThreat,
  offend,
  reportSightings,
  resolveWilds,
  restoreWilds,
  setupWilds,
} from './wilds.js';
import { describePeople, getIndependent, whoIs } from '../data/independents.js';
import {
  autoloadCommanderGems,
  awardFallenGems,
  claimFallenGems,
  cloneGems,
  describeSites,
  ensureProvinceSearchMaps,
  getSiteSearchStatus,
  grantStartingGems,
  isUnsearchedLand,
  pourGems,
  provinceNeedsSearchForPaths,
  restockKeptCommanders,
  searchProvince,
  seizeHostGems,
  settleSpentGems,
} from './gems.js';

export { getProvinceIndieInfo };
export { getTileThreats, getVisibleWarbands } from './wilds.js';
export * from './gems.js';

const CITADEL_GOLD_COST = 220;
const CITADEL_IRON_COST = 45;
const MAX_BATTLE_HISTORY = 20;
const MAX_EVENT_LOG = 90;

const VAMPIRE_UNIT_IDS = new Set(['chalice_vampire_lord', 'chalice_blood_duchess']);

const TERRAIN_CLIMATE_HEAT = {
  tundra: -2,
  highlands: -1,
  coast: 0,
  forest: 0,
  plains: 0,
  swamp: 0,
  wastes: 2,
  desert: 2,
};

// ---------------------------------------------------------------------------
// Shared Authoritative Helpers (Exported for Engine, AI, and UI)
// ---------------------------------------------------------------------------

export function getSeasonForTurn(turn) {
  const idx = Math.floor((Math.max(1, turn || 1) - 1) / 3) % SEASONS.length;
  return SEASONS[idx] || SEASONS[0];
}

export function getCitadelCost(state, nationId) {
  const nation = state?.nations?.[nationId];
  const discounted = nation && (nation.factionId === 'valen' || nation.factionId === 'khaz');
  const mult = discounted ? 0.7 : 1.0;
  return {
    gold: Math.round(CITADEL_GOLD_COST * mult + 1e-9),
    iron: Math.round(CITADEL_IRON_COST * mult + 1e-9),
  };
}

export function getArtifactForgeCost(state, nationId, artifactId) {
  const art = typeof artifactId === 'string' ? ARTIFACTS_BY_ID[artifactId] : artifactId;
  const nation = state?.nations?.[nationId];
  const base = typeof art?.gemCost === 'number' ? art.gemCost : 3;
  const cost = nation?.factionId === 'khaz' ? Math.max(1, Math.round(base * 0.7)) : base;
  return {
    path: art?.path || 'E',
    gems: cost,
    gemCost: cost,
  };
}

/**
 * Returns the recommended recruitment batch size for epic Dominions-scale armies:
 * - Levies/militia/skeletons/swarms: 8-10
 * - Core infantry/archers/spearmen: 5-6
 * - Elite knights/sacreds/monsters: 3-4 (huge monsters: 2)
 * - Commanders/siege/colossi: 1
 */
export function getRecommendedRecruitBatch(unitDefOrId) {
  const ud = typeof unitDefOrId === 'string' ? getUnitDef(unitDefOrId) : unitDefOrId;
  if (!ud) return 5;
  if (ud.isCommander || ud.isPretender || ud.role === 'siege') return 1;
  const gold = ud.costGold ?? 12;
  const size = ud.size ?? 2;
  if (size >= 5 || gold >= 65) return 1;
  if (ud.role === 'monster') {
    return size >= 4 || gold >= 45 ? 2 : 3;
  }
  if (gold >= 28 || (ud.isSacred && gold >= 22)) return 3;
  if (ud.role === 'cavalry' && gold >= 20) return 4;
  if (gold <= 8) return 10;
  if (gold <= 11) return 8;
  if (gold <= 17) return 6;
  return 5;
}

/**
 * Returns total recruitment cost for `count` units (default `count = 1` = exact per-unit cost).
 * Iron and Unique secondary currency costs are gently scaled so large batches remain fluid.
 */
export function getUnitRecruitCost(state, nationId, unitId, count = 1) {
  const ud = typeof unitId === 'string' ? getUnitDef(unitId) : unitId;
  const nation = state?.nations?.[nationId];
  const qty = ud?.isCommander ? 1 : Math.max(1, Math.round(count || 1));
  const baseGold = ud?.costGold ?? 10;
  const unitGold = nation?.factionId === 'krag' ? Math.max(1, Math.round(baseGold * 0.8)) : baseGold;
  const rawIron = ud?.costIron ?? 0;
  const unitIron = rawIron > 0 ? Math.max(1, Math.round(rawIron * 0.75)) : 0;
  const rawUnique = ud?.costUnique ?? 0;
  const unitUnique = rawUnique > 0 ? Math.max(1, Math.floor(rawUnique * 0.65)) : 0;
  return {
    gold: unitGold * qty,
    iron: unitIron * qty,
    unique: unitUnique * qty,
  };
}

export function getUnitUpkeep(unitId, count = 1) {
  const ud = typeof unitId === 'string' ? getUnitDef(unitId) : unitId;
  if (!ud) return 0;
  const qty = ud.isCommander ? 1 : Math.max(1, Math.round(count || 1));
  return Math.round((ud.upkeep || 0) * qty);
}

export function resolveStructureAnchor(state, tileOrId) {
  const map = state?.map;
  if (!map) return null;
  if (typeof getStructureAnchor === 'function') return getStructureAnchor(map, tileOrId);
  const t = typeof tileOrId === 'number' ? map.provinces?.[tileOrId] : tileOrId;
  if (!t) return null;
  if (t.structureAnchorId != null && map.provinces?.[t.structureAnchorId]) {
    return map.provinces[t.structureAnchorId];
  }
  return t;
}

export function isSecondaryStructureTile(prov) {
  return Boolean(prov && prov.structureAnchorId != null && prov.structureAnchorId !== prov.id);
}

export function resolveStructureTiles(state, tileOrId) {
  const map = state?.map;
  if (!map) return [];
  if (typeof getStructureTiles === 'function') return getStructureTiles(map, tileOrId);
  const anchor = resolveStructureAnchor(state, tileOrId);
  if (!anchor) return [];
  if (Array.isArray(anchor.structureTiles) && anchor.structureTiles.length > 0) {
    return anchor.structureTiles.map((id) => map.provinces?.[id]).filter(Boolean);
  }
  return [anchor];
}

function unitHasTrait(unitDef, trait) {
  return Boolean(unitDef?.traits && unitDef.traits.includes(trait));
}

export function getArmyCapabilities(army) {
  if (!army) return { flying: false, amphibious: false, mountaineer: false };
  const memberIds = [
    army.commanderUnitId,
    ...(army.subCommanders || []).map((s) => s.unitId),
    ...(army.squads || []).filter((s) => (s.count || 0) > 0).map((s) => s.unitId),
  ].filter(Boolean);
  const defs = memberIds.map(getUnitDef).filter(Boolean);
  if (defs.length === 0) return { flying: false, amphibious: false, mountaineer: false };
  const flying = defs.every((u) => unitHasTrait(u, 'flying'));
  const amphibious = defs.every((u) => unitHasTrait(u, 'amphibious') || unitHasTrait(u, 'flying'));
  const mountaineer = defs.every((u) => unitHasTrait(u, 'mountaineer') || unitHasTrait(u, 'flying'));
  return { flying, amphibious, mountaineer };
}

function isPriestUnitDef(ud) {
  if (!ud) return false;
  if (ud.isPretender || ud.isSacred) return true;
  if (['priest', 'hierophant', 'druid', 'plague_monk'].includes(ud.spriteArchetype)) return true;
  return /priest|prelate|hierophant|pontiff|oracle|shaman|druid|skald|seer|prophet|cleric|bishop/i.test(
    `${ud.id || ''} ${ud.name || ''}`
  );
}

export function getCommanderProfile(army) {
  if (!army) {
    return { isPretender: false, isPriest: false, hasPriestInHost: false, isMage: false, isHero: false, roleLabel: 'Commander' };
  }
  const cd = getUnitDef(army.commanderUnitId);
  const isPretender = Boolean(cd?.isPretender || army.isPretender);
  const isPriest = isPriestUnitDef(cd);
  const hasPriestInHost = isPriest || (army.subCommanders || []).some((s) => isPriestUnitDef(getUnitDef(s.unitId)));
  const paths = getEffectiveCommanderPaths(army);
  const isMage = Object.values(paths).some((v) => v > 0);
  const roleLabel = isPretender
    ? 'Pretender God'
    : isPriest
      ? 'Priest / Cleric'
      : isMage
        ? 'Battle Mage'
        : 'Martial Hero';
  return { isPretender, isPriest, hasPriestInHost, isMage, isHero: true, roleLabel };
}

const TERRAIN_FIELD_LEVIES = {
  plains: ['ind_militia', 'ind_spearman', 'ind_highwayman'],
  forest: ['ind_archer', 'ind_wolf', 'ind_outlaw'],
  highlands: ['ind_clansman', 'ind_archer', 'ind_militia'],
  swamp: ['ind_lizard', 'ind_shaman', 'ind_bog_dweller'],
  tundra: ['ind_wolf', 'ind_barbarian', 'ind_fell_hunter'],
  wastes: ['ind_scavenger', 'ind_archer', 'ind_militia'],
  desert: ['ind_dune_blade', 'ind_archer', 'ind_spearman'],
  coast: ['ind_spearman', 'ind_harpooner', 'ind_archer'],
};

const POI_EXTRA_RECRUITS = {
  city: ['ind_heavy_inf', 'ind_knight', 'ind_archer', 'ind_spearman', 'ind_captain', 'ind_shaman'],
  town: ['ind_spearman', 'ind_archer', 'ind_heavy_inf', 'ind_captain'],
  border_keep: ['ind_heavy_inf', 'ind_spearman', 'ind_archer', 'ind_captain'],
  village: ['ind_militia', 'ind_spearman', 'ind_archer'],
  gold_mine: ['khaz_ironclad', 'ind_heavy_inf', 'ind_militia'],
  iron_mine: ['khaz_ironclad', 'ind_heavy_inf', 'ind_spearman'],
  deep_quarry: ['khaz_ironclad', 'ind_barbarian', 'ind_heavy_inf'],
  watchtower: ['ind_archer', 'ind_bandit', 'ind_spearman'],
  arcane_tower: ['ind_shaman', 'ind_archer'],
  ancient_library: ['ind_shaman', 'ind_captain'],
  elemental_shrine: ['ind_shaman', 'ind_barbarian'],
  temple_shrine: ['ind_shaman', 'ind_heavy_inf'],
  ancient_ruins: ['ind_bandit', 'ind_shaman'],
  blood_altar: ['ind_barbarian', 'ind_shaman'],
  corrupted_grove: ['ind_wolf', 'ind_lizard', 'ind_shaman'],
};

/** `nextTurn` counts who will stand here once this turn's marches are done, since that is when queued troops are raised. */
export function getTileRecruitInfo(state, provinceId, nationId = null, { nextTurn = false } = {}) {
  const rawProv = state?.map?.provinces?.[provinceId];
  if (!rawProv) return { canRecruit: false, anchorId: null, label: 'No Tile', tier: 'none', maxBatches: 0, units: [], armyPresent: false };
  const anchor = resolveStructureAnchor(state, rawProv) || rawProv;
  const ownerId = nationId || anchor.ownerId;
  if (!ownerId || anchor.ownerId !== ownerId) {
    return { canRecruit: false, anchorId: anchor.id, label: 'Unowned Tile', tier: 'none', maxBatches: 0, units: [], armyPresent: false, reason: 'Capture this tile first to recruit here.' };
  }
  const nation = state.nations?.[ownerId];
  const faction = nation ? FACTIONS_BY_ID[nation.factionId] : null;
  if (!nation || !faction) {
    return { canRecruit: false, anchorId: anchor.id, label: 'Unavailable', tier: 'none', maxBatches: 0, units: [], armyPresent: false };
  }

  const structIds = new Set(resolveStructureTiles(state, anchor).map((t) => t.id));
  const armyPresent = (state.armies || []).some((a) => a.alive && a.nationId === ownerId &&
    structIds.has((nextTurn && a.plannedTurnPath?.at(-1)) || a.provinceId));
  const prodBonus = 1 + (nation.scales?.prod || 0) * 0.15;
  const roster = faction.roster || [];
  const commanders = faction.commanders || [];
  const coreTroops = roster.filter((id) => {
    const u = getUnitDef(id);
    return u && !u.isSacred && u.role !== 'siege' && u.role !== 'monster';
  });
  const sacredTroops = roster.filter((id) => getUnitDef(id)?.isSacred);
  const priestCmds = commanders.filter((id) => isPriestUnitDef(getUnitDef(id)));
  const basicTroop = coreTroops[0] || roster[0];
  const unitSet = new Set();
  const addIds = (ids) => {
    for (const id of ids || []) {
      if (id && getUnitDef(id)) unitSet.add(id);
    }
  };

  if (isFortSpire(anchor.spire)) {
    addIds(roster);
    addIds(commanders);
    const capBonus = anchor.spire === 'great_spire' ? 1 : 0;
    const maxBatches = Math.max(2, Math.min(7, Math.round(4 * prodBonus) + capBonus + (armyPresent ? 1 : 0)));
    return {
      canRecruit: true,
      anchorId: anchor.id,
      label: anchor.spire === 'great_spire' ? 'Capital Spire Muster' : 'Citadel Muster',
      tier: 'citadel',
      maxBatches,
      units: [...unitSet],
      armyPresent,
    };
  }

  const poi = anchor.poi || anchor.spire;
  if (poi === 'city') {
    addIds(coreTroops.length ? coreTroops : roster.slice(0, 3));
    addIds(commanders.slice(0, 2));
    addIds(POI_EXTRA_RECRUITS.city);
    return {
      canRecruit: true,
      anchorId: anchor.id,
      label: 'Free City Muster',
      tier: 'city',
      maxBatches: Math.max(2, Math.round(3 * prodBonus) + (armyPresent ? 1 : 0)),
      units: [...unitSet],
      armyPresent,
    };
  }

  if (poi === 'town' || poi === 'border_keep') {
    addIds(coreTroops.slice(0, 3));
    addIds(POI_EXTRA_RECRUITS[poi]);
    return {
      canRecruit: true,
      anchorId: anchor.id,
      label: poi === 'border_keep' ? 'Border Keep Garrison' : 'Market Town Levy',
      tier: 'town',
      maxBatches: Math.max(2, Math.round(2 * prodBonus) + (armyPresent ? 1 : 0)),
      units: [...unitSet],
      armyPresent,
    };
  }

  if (poi === 'temple_shrine') {
    addIds(sacredTroops.length ? sacredTroops : coreTroops.slice(0, 2));
    addIds(priestCmds.length ? priestCmds : commanders.slice(0, 1));
    addIds(POI_EXTRA_RECRUITS.temple_shrine);
    return {
      canRecruit: true,
      anchorId: anchor.id,
      label: 'Consecrated Shrine Muster',
      tier: 'shrine',
      maxBatches: Math.max(2, Math.round(2 * prodBonus) + (armyPresent ? 1 : 0)),
      units: [...unitSet],
      armyPresent,
    };
  }

  if (poi && POI_EXTRA_RECRUITS[poi]) {
    if (basicTroop) addIds([basicTroop]);
    if (poi === 'gold_mine' || poi === 'iron_mine' || poi === 'deep_quarry') {
      addIds(coreTroops.slice(0, 2));
    }
    addIds(POI_EXTRA_RECRUITS[poi]);
    return {
      canRecruit: true,
      anchorId: anchor.id,
      label: `${POI_TYPES[poi]?.name || 'Site'} Muster`,
      tier: poi.includes('mine') || poi === 'deep_quarry' ? 'mine' : 'site',
      maxBatches: Math.max(1, Math.round(2 * prodBonus) + (armyPresent ? 1 : 0)),
      units: [...unitSet],
      armyPresent,
    };
  }

  if (isThroneSpire(anchor.spire)) {
    addIds(sacredTroops.length ? sacredTroops : coreTroops.slice(0, 2));
    addIds(commanders.slice(0, 2));
    addIds(['ind_heavy_inf', 'ind_shaman']);
    return {
      canRecruit: true,
      anchorId: anchor.id,
      label: 'Throne Guard Muster',
      tier: 'throne',
      maxBatches: Math.max(2, Math.round(2 * prodBonus) + (armyPresent ? 1 : 0)),
      units: [...unitSet],
      armyPresent,
    };
  }

  // Open owned tile: armies stationed in the region can raise regional terrain levies + basic core troops!
  if (armyPresent) {
    if (basicTroop) addIds([basicTroop]);
    addIds(TERRAIN_FIELD_LEVIES[anchor.terrain] || TERRAIN_FIELD_LEVIES.plains);
    return {
      canRecruit: true,
      anchorId: anchor.id,
      label: `Field Levy (${anchor.zoneName || anchor.terrain || 'Frontier'})`,
      tier: 'field',
      maxBatches: 2,
      units: [...unitSet],
      armyPresent: true,
    };
  }

  return {
    canRecruit: false,
    anchorId: anchor.id,
    label: 'Station an army here to raise regional levies',
    tier: 'none',
    maxBatches: 0,
    units: [],
    armyPresent: false,
    reason: 'Move an army onto this tile or capture a settlement to recruit here.',
  };
}

export function getAvailableRecruitsForTile(state, provinceId, nationId = null) {
  return getTileRecruitInfo(state, provinceId, nationId).units;
}

export function getRecruitableHubs(state, nationId, options) {
  const seen = new Set();
  const hubs = [];
  for (const p of state?.map?.provinces || []) {
    if (p.ownerId !== nationId) continue;
    const anchor = resolveStructureAnchor(state, p) || p;
    if (seen.has(anchor.id)) continue;
    const info = getTileRecruitInfo(state, anchor.id, nationId, options);
    if (!info.canRecruit) continue;
    seen.add(anchor.id);
    hubs.push({ prov: anchor, info });
  }
  const tierRank = { citadel: 0, city: 1, shrine: 2, throne: 2, town: 3, mine: 4, site: 5, field: 6 };
  hubs.sort((a, b) => {
    const aCap = a.prov.id === state.nations?.[nationId]?.capitalProvinceId ? -10 : 0;
    const bCap = b.prov.id === state.nations?.[nationId]?.capitalProvinceId ? -10 : 0;
    if (aCap !== bCap) return aCap - bCap;
    const ra = tierRank[a.info.tier] ?? 9;
    const rb = tierRank[b.info.tier] ?? 9;
    if (ra !== rb) return ra - rb;
    return (b.prov.recruitQueue?.length || 0) - (a.prov.recruitQueue?.length || 0) || a.prov.id - b.prov.id;
  });
  return hubs;
}

export const MUSTER_SLOT = 120;

export function getUnitMusterWeight(unitDefOrId) {
  const ud = typeof unitDefOrId === 'string' ? getUnitDef(unitDefOrId) : unitDefOrId;
  if (!ud) return 24;
  if (ud.isCommander || ud.isPretender || ud.role === 'siege') return MUSTER_SLOT;
  const batch = Math.max(1, getRecommendedRecruitBatch(ud));
  return Math.max(1, Math.round(MUSTER_SLOT / batch));
}

/** Turns until a unit is ready: 0 joins at once, 1 is ready next turn, elite troops and great mages take 2. */
export function getTrainTurns(unitDefOrId) {
  const ud = typeof unitDefOrId === 'string' ? getUnitDef(unitDefOrId) : unitDefOrId;
  if (!ud) return 1;
  if (ud.instantMuster) return 0;
  if (ud.trainTurns) return ud.trainTurns;
  return ud.role === 'siege' || (ud.costGold || 0) >= (ud.isCommander ? 180 : 45) ? 2 : 1;
}

/** How much of one queue entry can start this turn, given the capacity and purse still unspent. */
function allotMuster(state, nationId, item, capLeft, purse) {
  const ud = getUnitDef(item.unitId);
  const qty = ud.isCommander ? 1 : Math.max(1, Math.round(item.count || 1));
  const cost = getUnitRecruitCost(state, nationId, ud.id, 1);
  const weight = getUnitMusterWeight(ud);
  const max = { capacity: Math.floor(capLeft / weight) };
  for (const key of ['gold', 'iron', 'unique']) {
    max[key] = cost[key] > 0 ? Math.floor(Math.max(0, purse[key]) / cost[key]) : qty;
  }
  const fit = Math.max(0, Math.min(qty, ...Object.values(max)));
  let waitReason = 'ready';
  if (fit < qty) {
    waitReason = ['capacity', 'unique', 'iron', 'gold'].reduce((a, b) => (max[b] <= max[a] ? b : a));
  }
  return { ud, qty, cost, weight, fit, waitReason };
}

/**
 * Runs one turn of a tile's queue without touching the state. `purse` is spent in place.
 * On a repeating tile, an entry waiting for gold holds back those behind it, so costly troops get their turn.
 */
function stepMuster(state, nationId, queue, loop, capLeft, purse) {
  const starts = [];
  const waiting = [];
  const again = [];
  let held = false;
  for (const item of queue || []) {
    if (!item || !getUnitDef(item.unitId)) continue;
    const row = allotMuster(state, nationId, item, held ? 0 : capLeft, purse);
    if (held) row.waitReason = 'gold';
    row.item = item;
    starts.push(row);
    capLeft -= row.fit * row.weight;
    for (const key of ['gold', 'iron', 'unique']) purse[key] -= row.cost[key] * row.fit;
    if (row.fit < row.qty) waiting.push({ ...item, count: row.qty - row.fit });
    if (loop && !item.once && row.fit) again.push({ ...item, count: row.fit });
    if (loop && !item.once && row.waitReason === 'gold') held = true;
  }
  const next = [];
  for (const item of [...waiting, ...again]) {
    const tail = next.at(-1);
    if (tail && tail.unitId === item.unitId && !tail.once && !item.once && !getUnitDef(item.unitId).isCommander) {
      tail.count += item.count;
    } else {
      next.push(item);
    }
  }
  return { starts, next, capLeft };
}

function reservedByOrders(state, nationId, key) {
  return (state.orders || []).reduce((n, o) => n + (o.nationId === nationId ? o[key] || 0 : 0), 0);
}

/** What a realm can spend on training this turn: what it holds, less its standing orders. */
function musterPurse(state, nation) {
  return {
    gold: Math.max(0, Math.floor(nation.gold || 0) - reservedByOrders(state, nation.id, 'gold')),
    iron: Math.max(0, Math.floor(nation.iron || 0) - reservedByOrders(state, nation.id, 'iron')),
    unique: Math.floor(nation.uniqueResource?.amount || 0),
  };
}

/**
 * What a tile will raise over the coming turns, using the same step as the turn itself.
 * Entry 0 is the end of this turn. `waiting` is what is still queued after the last one.
 */
export function forecastMuster(state, nationId, provinceId, turns = 5) {
  const nation = state?.nations?.[nationId];
  const tile = resolveStructureAnchor(state, provinceId);
  if (!nation || !tile) return { turns: [], waiting: [], reason: null };
  const hubs = getRecruitableHubs(state, nationId, { nextTurn: true }).map(({ prov, info }) => ({
    id: prov.id,
    cap: Math.max(1, info.maxBatches || 2) * MUSTER_SLOT,
    used: getInstantMuster(state, prov.id).weight,
    queue: prov.recruitQueue || [],
    loop: Boolean(prov.recruitLoop),
    training: prov.training || [],
  }));
  const income = getNationIncome(state, nationId);
  const purse = musterPurse(state, nation);
  const net = { gold: income.netGold || 0, iron: income.iron || 0, unique: income.uniqueIncome || 0 };
  const out = [];
  let reason = null;
  for (let t = 0; t < turns; t++) {
    const arrivals = [];
    // A loss is paid before troops are raised, but a gain can only be spent the turn after.
    for (const key of ['gold', 'iron', 'unique']) purse[key] = Math.max(0, purse[key] + Math.min(0, net[key]));
    let upkeep = 0;
    for (const hub of hubs) {
      const ready = [];
      hub.training = hub.training.map((x) => ({ ...x, turnsLeft: x.turnsLeft - 1 }));
      for (const x of hub.training) if (x.turnsLeft <= 0) ready.push({ unitId: x.unitId, count: x.count, underway: true });
      hub.training = hub.training.filter((x) => x.turnsLeft > 0);
      const step = stepMuster(state, nationId, hub.queue, hub.loop, hub.cap - (t ? 0 : hub.used), purse);
      hub.queue = step.next;
      for (const { ud, fit } of step.starts) {
        if (!fit) continue;
        const wait = getTrainTurns(ud) - 1;
        if (wait > 0) hub.training.push({ unitId: ud.id, count: fit, turnsLeft: wait });
        else ready.push({ unitId: ud.id, count: fit });
      }
      for (const r of ready) upkeep += getUnitUpkeep(getUnitDef(r.unitId), 1) * r.count;
      if (hub.id !== tile.id) continue;
      if (!t) reason = step.starts.find((r) => r.fit < r.qty)?.waitReason ?? null;
      for (const r of ready) {
        const same = arrivals.find((a) => a.unitId === r.unitId && Boolean(a.underway) === Boolean(r.underway));
        if (same) same.count += r.count;
        else arrivals.push(r);
      }
    }
    out.push(arrivals);
    for (const key of ['gold', 'iron', 'unique']) purse[key] += Math.max(0, net[key]);
    // Troops raised at the end of a turn draw pay from the next one on.
    net.gold -= upkeep;
  }
  let home = hubs.find((h) => h.id === tile.id);
  if (!home) {
    home = { training: tile.training, queue: tile.recruitQueue };
    reason = 'army';
  }
  const waiting = [];
  for (const x of [...(home.training || []), ...(home.loop ? [] : home.queue || [])]) {
    const same = waiting.find((w) => w.unitId === x.unitId);
    if (same) same.count += x.count;
    else waiting.push({ unitId: x.unitId, count: x.count });
  }
  return { turns: out, waiting, reason };
}

export function getLocalRecruitDestination(state, provinceId, nationId = null) {
  const anchor = resolveStructureAnchor(state, provinceId);
  if (!anchor) return { kind: 'garrison', army: null, armyName: null, movingOut: false, label: 'Local Garrison' };
  const ownerId = nationId || anchor.ownerId;
  const structIds = new Set(resolveStructureTiles(state, anchor).map((t) => t.id));
  const candidates = (state.armies || []).filter(
    (a) =>
      a.alive &&
      a.nationId === ownerId &&
      structIds.has(a.provinceId) &&
      a.stance !== 'auto_search' &&
      a.stance !== 'auto_research'
  );
  const chosen = anchor.musterInto === 'garrison'
    ? candidates.find(isGarrisonArmy) || null
    : candidates.find((a) => a.id === anchor.musterInto);
  const localArmy = chosen !== undefined
    ? chosen
    : candidates.find((a) => !a.isPretender && a.squads.length > 0) ||
      candidates.find((a) => !a.isPretender) ||
      candidates[0] ||
      null;
  if (localArmy) {
    const movingOut = Boolean((localArmy.movePath && localArmy.movePath.length > 0) || localArmy.interceptArmyId);
    return {
      kind: 'army',
      army: localArmy,
      armyName: localArmy.name,
      movingOut,
      label: movingOut ? `${anchor.name} Garrison (${localArmy.name} marching out)` : `${localArmy.name} on this tile`,
    };
  }
  return {
    kind: 'garrison',
    army: null,
    armyName: null,
    movingOut: false,
    label: `${anchor.name} Garrison`,
  };
}

/** Everything being raised on a tile is lost when it changes hands. */
function disbandMuster(prov) {
  prov.recruitQueue = [];
  prov.recruitLoop = false;
  prov.training = [];
  prov.instantMuster = null;
  prov.musterInto = null;
}

/** Choose where troops raised on a tile go: an army id, 'garrison', or null for the default host. */
export function setMusterDestination(state, provinceId, target) {
  const prov = resolveStructureAnchor(state, provinceId);
  if (!prov) return { ok: false };
  prov.musterInto = target || null;
  return { ok: true };
}

/** Sends recruits to `armyId` unless a host still here, or the garrison, was already chosen. */
export function suggestMusterDestination(state, provinceId, armyId) {
  const prov = resolveStructureAnchor(state, provinceId);
  if (!prov) return { ok: false };
  const here = new Set(resolveStructureTiles(state, prov).map((t) => t.id));
  const chosen = prov.musterInto === 'garrison' ||
    state.armies.some((a) => a.id === prov.musterInto && a.alive && a.nationId === prov.ownerId && here.has(a.provinceId));
  return chosen ? { ok: true } : setMusterDestination(state, provinceId, armyId);
}

function placeRecruits(state, prov, nationId, unitId, count) {
  const army = getLocalRecruitDestination(state, prov.id, nationId).army || ensureGarrison(state, prov, nationId);
  addTroops(state, army, unitId, count);
  return army;
}

/** Troops already raised here this turn by `recruitNow`. They share the turn's muster capacity. */
export function getInstantMuster(state, provinceId) {
  const prov = resolveStructureAnchor(state, provinceId);
  const log = prov?.instantMuster;
  return log && log.turn === state.turn ? log : { turn: state.turn, weight: 0, units: {}, order: [] };
}

/** Orders are numbered as they are given, so troops that join at once keep their place among those that wait. */
const nextOrderSeq = (prov) => (prov.orderSeq = (prov.orderSeq || 0) + 1);

/**
 * Everything ordered on a tile, in the order it was asked for.
 * `at` is the place in the queue, or in this turn's log for troops that have already joined.
 */
export function listMusterOrders(state, provinceId) {
  const prov = resolveStructureAnchor(state, provinceId);
  if (!prov) return [];
  const log = getInstantMuster(state, prov.id);
  const queue = (prov.recruitQueue || []).map((item, at) => ({ unitId: item.unitId, count: item.count || 1, seq: item.seq || 0, from: 'queue', at }));
  // Saves from before orders were numbered only know how many of each unit joined.
  const joined = (log.order || Object.entries(log.units).map(([unitId, count]) => ({ unitId, count, seq: 0 })))
    .map((entry, at) => ({ ...entry, from: 'joined', at }));
  if (prov.recruitLoop) {
    // A repeating list holds the troops that joined as well, so they are marked where they stand.
    const left = { ...log.units };
    return queue.flatMap((entry) => {
      const here = Math.min(entry.count, left[entry.unitId] || 0);
      if (here) left[entry.unitId] -= here;
      return [{ ...entry, count: here, from: 'joined' }, { ...entry, count: entry.count - here }].filter((e) => e.count > 0);
    });
  }
  const out = [];
  for (const entry of queue) {
    while (joined.length && joined[0].seq < entry.seq) out.push(joined.shift());
    out.push(entry);
  }
  return [...out, ...joined];
}

/** Raise `instantMuster` troops at once: paid for now, on the tile now, free to march this turn. */
export function recruitNow(state, provinceId, unitId, count = 1) {
  const prov = resolveStructureAnchor(state, provinceId);
  const ud = getUnitDef(unitId);
  const nation = state.nations[prov?.ownerId];
  if (!nation || !ud) return { ok: false, reason: 'No owned recruitment tile here' };
  if (!ud.instantMuster) return { ok: false, reason: `${ud.name} takes a turn to train` };
  const info = getTileRecruitInfo(state, prov.id, nation.id);
  if (!info.canRecruit || !info.units.includes(unitId)) {
    return { ok: false, reason: info.reason || `${ud.name} cannot be recruited at ${prov.name}` };
  }
  const log = getInstantMuster(state, prov.id);
  const weight = getUnitMusterWeight(ud);
  const capLeft = Math.max(1, info.maxBatches || 2) * MUSTER_SLOT - log.weight;
  const cost = getUnitRecruitCost(state, nation.id, unitId, 1);
  const reserved = (key) => reservedByOrders(state, nation.id, key);
  const limits = [
    [Math.floor(capLeft / weight), `${prov.name} has mustered all it can this turn`],
    [cost.gold ? Math.floor((nation.gold - reserved('gold')) / cost.gold) : Infinity, `Not enough gold for ${ud.name} (${cost.gold})`],
    [cost.iron ? Math.floor((nation.iron - reserved('iron')) / cost.iron) : Infinity, `Not enough iron for ${ud.name} (${cost.iron})`],
    [cost.unique ? Math.floor((nation.uniqueResource?.amount || 0) / cost.unique) : Infinity, `Not enough ${nation.uniqueResource?.name || 'resources'} for ${ud.name}`],
  ];
  const blocked = limits.find(([n]) => n < 1);
  if (blocked) return { ok: false, reason: blocked[1] };
  const n = Math.min(Math.max(1, Math.round(count)), ...limits.map(([max]) => max));

  nation.gold -= cost.gold * n;
  nation.iron -= cost.iron * n;
  if (cost.unique) nation.uniqueResource.amount -= cost.unique * n;
  log.weight += weight * n;
  log.units[unitId] = (log.units[unitId] || 0) + n;
  if (log.order) {
    const last = log.order.at(-1);
    if (last?.unitId === unitId && last.seq === prov.orderSeq) last.count += n;
    else log.order.push({ unitId, count: n, seq: nextOrderSeq(prov) });
  }
  prov.instantMuster = log;
  const army = placeRecruits(state, prov, nation.id, unitId, n);
  return { ok: true, count: n, armyId: army.id, armyName: army.name };
}

/** Send back troops raised this turn by `recruitNow`, with a full refund, while they are still on the tile. */
export function undoRecruitNow(state, provinceId, unitId, count = 1, at = null) {
  const prov = resolveStructureAnchor(state, provinceId);
  const log = getInstantMuster(state, provinceId);
  const nation = state.nations[prov?.ownerId];
  const hosts = nation ? state.armies.filter((a) => a.alive && a.nationId === nation.id && a.provinceId === prov.id) : [];
  const favourite = nation && getLocalRecruitDestination(state, prov.id, nation.id).army;
  hosts.sort((a, b) => Number(b === favourite) - Number(a === favourite));
  const here = hosts.reduce((n, a) => n + (a.squads.find((s) => s.unitId === unitId)?.count || 0), 0);
  const n = Math.min(Math.max(1, Math.round(count)), log.units[unitId] || 0, here);
  if (n < 1) return { ok: false, reason: 'Those troops were not raised here this turn' };

  let left = n;
  for (const army of hosts) {
    const squad = army.squads.find((s) => s.unitId === unitId);
    if (!squad || !left) continue;
    const take = Math.min(squad.count, left);
    squad.count -= take;
    left -= take;
    army.squads = army.squads.filter((s) => s.count > 0);
    dissolveIfEmpty(state, army, nation);
  }
  const cost = getUnitRecruitCost(state, nation.id, unitId, 1);
  nation.gold += cost.gold * n;
  nation.iron += cost.iron * n;
  if (cost.unique) nation.uniqueResource.amount += cost.unique * n;
  log.weight = Math.max(0, log.weight - getUnitMusterWeight(unitId) * n);
  log.units[unitId] -= n;
  if (!log.units[unitId]) delete log.units[unitId];
  if (log.order) {
    let drop = n;
    for (const entry of [log.order[at], ...[...log.order].reverse()]) {
      if (entry?.unitId !== unitId) continue;
      const cut = Math.min(drop, entry.count);
      entry.count -= cut;
      drop -= cut;
    }
    log.order = log.order.filter((entry) => entry.count > 0);
  }
  return { ok: true, count: n };
}

/**
 * Pure recruitment projection shared between the Military Requisition Ledger UI
 * and turn-end execution (`processRecruitmentAndRallies`), guaranteeing exact parity.
 */
export function planMuster(state, nationId) {
  const nation = state?.nations?.[nationId];
  const byHub = new Map();
  const purse = nation ? musterPurse(state, nation) : null;
  const income = nation ? getNationIncome(state, nationId) : null;
  if (purse) {
    // Losses are paid before troops are raised.
    purse.gold = Math.max(0, purse.gold + Math.min(0, income.netGold || 0));
    purse.iron = Math.max(0, purse.iron + Math.min(0, income.iron || 0));
    purse.unique = Math.max(0, purse.unique + Math.min(0, income.uniqueIncome || 0));
  }
  const orderGold = nation ? reservedByOrders(state, nationId, 'gold') : 0;
  const orderIron = nation ? reservedByOrders(state, nationId, 'iron') : 0;

  let nextTurnGold = 0;
  let nextTurnIron = 0;
  let nextTurnUnique = 0;
  let nextTurnUpkeep = 0;
  let nextTurnTroops = 0;
  let queuedGold = 0;
  let queuedIron = 0;
  let queuedUnique = 0;
  let queuedUpkeep = 0;
  let queuedTroops = 0;
  let queuedEntries = 0;

  const hubs = nation ? getRecruitableHubs(state, nationId, { nextTurn: true }) : [];
  for (const { prov, info } of hubs) {
    const slotsTotal = Math.max(1, info.maxBatches || 2);
    const capTotal = slotsTotal * MUSTER_SLOT;
    const step = stepMuster(state, nationId, prov.recruitQueue, Boolean(prov.recruitLoop),
      Math.max(0, capTotal - getInstantMuster(state, prov.id).weight), purse);
    const capLeft = step.capLeft;

    let hubNextGold = 0;
    let hubNextIron = 0;
    let hubNextUnique = 0;
    let hubNextUpkeep = 0;
    let hubNextTroops = 0;
    let hubQueuedGold = 0;
    let hubQueuedIron = 0;
    let hubQueuedUnique = 0;
    let hubQueuedUpkeep = 0;
    let hubQueuedTroops = 0;

    const rows = step.starts.map(({ item, ud, qty, cost, weight, fit, waitReason }) => {
      const upkeep1 = getUnitUpkeep(ud, 1);
      hubQueuedGold += cost.gold * qty;
      hubQueuedIron += cost.iron * qty;
      hubQueuedUnique += cost.unique * qty;
      hubQueuedUpkeep += upkeep1 * qty;
      hubQueuedTroops += qty;
      hubNextGold += cost.gold * fit;
      hubNextIron += cost.iron * fit;
      hubNextUnique += cost.unique * fit;
      hubNextUpkeep += upkeep1 * fit;
      hubNextTroops += fit;
      queuedEntries += 1;
      return {
        index: prov.recruitQueue.indexOf(item),
        unitId: ud.id,
        unit: ud,
        count: qty,
        trainTurns: getTrainTurns(ud),
        willTrainNextTurn: fit,
        remainingAfterTurn: qty - fit,
        waitReason: fit && fit < qty ? `partial:${waitReason}` : waitReason,
        unitGold: cost.gold,
        unitIron: cost.iron,
        unitUnique: cost.unique,
        unitUpkeep: upkeep1,
        totalGold: cost.gold * qty,
        totalIron: cost.iron * qty,
        totalUnique: cost.unique * qty,
        totalUpkeep: upkeep1 * qty,
        nextGold: cost.gold * fit,
        nextIron: cost.iron * fit,
        nextUnique: cost.unique * fit,
        nextUpkeep: upkeep1 * fit,
        weight,
      };
    });

    const capUsed = capTotal - capLeft;
    byHub.set(prov.id, {
      hubId: prov.id,
      capUsed,
      capTotal,
      slotsUsed: +(capUsed / MUSTER_SLOT).toFixed(2),
      slotsTotal,
      nextTurnGold: hubNextGold,
      nextTurnIron: hubNextIron,
      nextTurnUnique: hubNextUnique,
      nextTurnUpkeep: hubNextUpkeep,
      nextTurnTroops: hubNextTroops,
      queuedGold: hubQueuedGold,
      queuedIron: hubQueuedIron,
      queuedUnique: hubQueuedUnique,
      queuedUpkeep: hubQueuedUpkeep,
      queuedTroops: hubQueuedTroops,
      loop: Boolean(prov.recruitLoop),
      training: prov.training || [],
      destination: getLocalRecruitDestination(state, prov.id, nationId),
      rows,
    });

    nextTurnGold += hubNextGold;
    nextTurnIron += hubNextIron;
    nextTurnUnique += hubNextUnique;
    nextTurnUpkeep += hubNextUpkeep;
    nextTurnTroops += hubNextTroops;
    queuedGold += hubQueuedGold;
    queuedIron += hubQueuedIron;
    queuedUnique += hubQueuedUnique;
    queuedUpkeep += hubQueuedUpkeep;
    queuedTroops += hubQueuedTroops;
  }

  const curGold = Math.floor(nation?.gold || 0);
  const curIron = Math.floor(nation?.iron || 0);
  const curUnique = Math.floor(nation?.uniqueResource?.amount || 0);
  const baseNetGold = Math.round(income?.netGold ?? income?.gold ?? 0);

  return {
    byHub,
    totals: {
      curGold,
      curIron,
      curUnique,
      orderGold,
      orderIron,
      nextTurnGold,
      nextTurnIron,
      nextTurnUnique,
      nextTurnUpkeep,
      nextTurnTroops,
      queuedGold,
      queuedIron,
      queuedUnique,
      queuedUpkeep,
      queuedTroops,
      queuedEntries,
      remainingGold: curGold - orderGold - nextTurnGold,
      remainingIron: curIron - orderIron - nextTurnIron,
      remainingUnique: curUnique - nextTurnUnique,
      remainingAllQueuedGold: curGold - orderGold - queuedGold,
      remainingAllQueuedIron: curIron - orderIron - queuedIron,
      baseNetGold,
      projectedNetGold: baseNetGold - nextTurnUpkeep,
      projectedAllNetGold: baseNetGold - queuedUpkeep,
      baseUpkeep: Math.round(income?.upkeep || 0),
    },
  };
}

export function getQueuedEconomyCommitments(state, nationId) {
  const plan = planMuster(state, nationId);
  const t = plan.totals;
  const totalGold = t.queuedGold + t.orderGold;
  const totalIron = t.queuedIron + t.orderIron;
  return {
    recruitGold: t.queuedGold,
    recruitIron: t.queuedIron,
    recruitUnique: t.queuedUnique,
    recruitUpkeep: t.queuedUpkeep,
    nextTurnGold: t.nextTurnGold,
    nextTurnIron: t.nextTurnIron,
    nextTurnUpkeep: t.nextTurnUpkeep,
    orderGold: t.orderGold,
    orderIron: t.orderIron,
    totalGold,
    totalIron,
    totalUpkeep: t.queuedUpkeep,
    queuedGold: totalGold,
    queuedIron: totalIron,
    queuedUpkeep: t.queuedUpkeep,
    queuedEntries: t.queuedEntries,
    queuedHeadcount: t.queuedTroops,
    effectiveGold: t.curGold - totalGold,
    effectiveIron: t.curIron - totalIron,
    remainingAfterNextTurnGold: t.remainingGold,
    remainingAfterNextTurnIron: t.remainingIron,
    projectedNetGold: t.projectedAllNetGold,
  };
}

function isLocalSearch(stance) {
  return stance === 'search_here' || stance === 'site_search';
}

function isProtectedSpecialistArmy(army) {
  if (!army || army.isPretender) return false;
  if (army.stance === 'auto_search' || isLocalSearch(army.stance) || army.stance === 'auto_research') {
    const cd = getUnitDef(army.commanderUnitId);
    const hasMagic = Boolean(cd && Object.keys(cd.paths || {}).length > 0);
    if (hasMagic && getArmyTotalCount(army) <= 2) return true;
  }
  return false;
}

export function canMergeArmiesInProvince(state, provinceId, nationId, options = {}) {
  if (!state || !nationId) return false;
  const excludeSet = options?.excludeArmyIds
    ? new Set(options.excludeArmyIds)
    : null;
  const preserveSpecialists = Boolean(options?.preserveSpecialists);
  const locals = (state.armies || []).filter((a) => {
    if (!a.alive || a.provinceId !== provinceId || a.nationId !== nationId) return false;
    if (excludeSet && excludeSet.has(a.id)) return false;
    if (preserveSpecialists && isProtectedSpecialistArmy(a)) return false;
    return true;
  });
  if (locals.length < 2) return false;
  const nonPretenders = locals.filter((a) => !a.isPretender);
  return nonPretenders.length >= 1 && (locals.some((a) => a.isPretender) || nonPretenders.length >= 2);
}

export function reconstructBattleReplay(battleRecord) {
  if (!battleRecord) return null;
  if (Array.isArray(battleRecord.frames) && battleRecord.frames.length > 0) {
    return battleRecord;
  }
  const ri = battleRecord.replayInput;
  if (!ri || !ri.attackerSpec || !ri.defenderSpec) {
    return battleRecord;
  }
  const rebuilt = simulateBattle(ri.attackerSpec, ri.defenderSpec, ri.context || {}, ri.seed ?? 1);
  return {
    ...battleRecord,
    ...rebuilt,
    id: battleRecord.id || rebuilt.id,
    turn: battleRecord.turn ?? rebuilt.turn,
    provinceId: battleRecord.provinceId ?? rebuilt.provinceId,
    provinceName: battleRecord.provinceName || rebuilt.provinceName,
    replayInput: ri,
    framesStripped: false,
  };
}

// ---------------------------------------------------------------------------
// Internal Utilities
// ---------------------------------------------------------------------------

function makeZeroGems() {
  const g = {};
  for (const p of PATH_LIST) g[p] = 0;
  return g;
}

function isThroneSpire(spire) {
  return Boolean(spire && SPIRE_TYPES[spire]?.isThrone);
}

function isFortSpire(spire) {
  return Boolean(spire && (SPIRE_TYPES[spire]?.recruitBonus > 0 || spire === 'citadel' || spire === 'great_spire'));
}

export function getSpireMaxFortHp(spire, factionOrNation = null) {
  const sp = spire ? SPIRE_TYPES[spire] : null;
  const base = sp?.fortLevel ? sp.fortLevel * 100 : 0;
  if (base <= 0) return 0;
  const factionId = typeof factionOrNation === 'string'
    ? factionOrNation
    : factionOrNation?.factionId || factionOrNation?.id || null;
  if (factionId === 'khaz' && isFortSpire(spire)) {
    return Math.round(base * 1.4);
  }
  return base;
}

function syncProvinceFortFields(prov, fortHp, fortMaxHp = null) {
  if (!prov) return;
  const nextHp = Math.max(0, Math.round(fortHp || 0));
  prov.fortHp = nextHp;
  prov.wallHp = nextHp;
  if (fortMaxHp !== null && fortMaxHp !== undefined) {
    const nextMax = Math.max(0, Math.round(fortMaxHp));
    prov.fortMaxHp = nextMax;
    prov.maxWallHp = nextMax;
  } else if (typeof prov.fortMaxHp === 'number') {
    prov.maxWallHp = prov.fortMaxHp;
  }
}

export function getCommanderMaxHp(unitId, items = null) {
  const cd = getUnitDef(unitId);
  const base = cd?.hp || 30;
  const artB = getArtifactBonusesForItems(items);
  return base + (artB.hp || 0);
}

function computeProvinceClimateHeat(state, prov, season) {
  const tHeat = TERRAIN_CLIMATE_HEAT[prov?.terrain] ?? 0;
  const sHeat = season?.coldShift || 0;
  const domNation = prov?.dominantNationId ? state.nations?.[prov.dominantNationId] : null;
  const domHeat = domNation?.scales?.heat || 0;
  const globals = new Set(getAllActiveGlobals(state));
  const gHeat = (globals.has('grip_of_winter') ? -2 : 0) + (globals.has('eternal_pyre') ? 1 : 0);
  return Math.max(-4, Math.min(4, tHeat + sHeat + domHeat + gHeat));
}

function applyReanimatedUnits(state, replay, winningArmies) {
  if (!replay?.reanimatedUnits || replay.reanimatedUnits.length === 0) return;
  const aliveWinners = (winningArmies || []).filter((a) => a && a.alive);
  if (aliveWinners.length === 0) return;
  const host = aliveWinners[0];
  for (const ru of replay.reanimatedUnits) {
    if (!ru || (ru.count || 0) <= 0) continue;
    const ex = host.squads.find((s) => s.unitId === ru.unitId);
    if (ex) ex.count += ru.count;
    else host.squads.push({ unitId: ru.unitId, count: ru.count });
  }
  syncArmyDerivedFields(state, host);
}

export function addEvent(state, category, text, meta = {}) {
  const id = `ev_${state.nextEventSeq++}`;
  state.events.unshift({
    id,
    turn: state.turn,
    category,
    text,
    ...meta,
  });
  if (state.events.length > MAX_EVENT_LOG) {
    state.events.length = MAX_EVENT_LOG;
  }
}

function getArtifactBonusesForItems(items) {
  const total = { att: 0, def: 0, prot: 0, str: 0, hp: 0, mr: 0, research: 0, siege: 0, pathBoost: {} };
  if (!items) return total;
  const ids = Array.isArray(items) ? items : Object.values(items);
  for (const id of ids) {
    const art = ARTIFACTS_BY_ID[id];
    if (!art?.bonuses) continue;
    const b = art.bonuses;
    if (b.att) total.att += b.att;
    if (b.def) total.def += b.def;
    if (b.prot) total.prot += b.prot;
    if (b.str) total.str += b.str;
    if (b.hp) total.hp += b.hp;
    if (b.mr) total.mr += b.mr;
    if (b.research) total.research += b.research;
    if (b.siege) total.siege += b.siege;
    if (b.pathBoost) {
      for (const [p, lvl] of Object.entries(b.pathBoost)) {
        total.pathBoost[p] = (total.pathBoost[p] || 0) + lvl;
      }
    }
  }
  return total;
}

function getArtifactBonusesForArmy(army) {
  return getArtifactBonusesForItems(army?.items);
}

export function getPathsForCommander(unitId, items) {
  const cmdDef = getUnitDef(unitId);
  const paths = { ...(cmdDef?.paths || {}) };
  const artB = getArtifactBonusesForItems(items);
  for (const [p, lvl] of Object.entries(artB.pathBoost)) {
    paths[p] = (paths[p] || 0) + lvl;
  }
  return paths;
}

function getEffectiveCommanderPaths(army) {
  const paths = getPathsForCommander(army?.commanderUnitId, army?.items);
  for (const sub of army?.subCommanders || []) {
    const subPaths = getPathsForCommander(sub.unitId, sub.items);
    for (const [p, lvl] of Object.entries(subPaths)) {
      if (lvl > (paths[p] || 0)) paths[p] = lvl;
    }
  }
  return paths;
}

function getNationMaxPaths(state, nationId) {
  const maxPaths = makeZeroGems();
  for (const army of state.armies) {
    if (!army.alive || army.nationId !== nationId) continue;
    const pMap = getEffectiveCommanderPaths(army);
    for (const [p, lvl] of Object.entries(pMap)) {
      if (lvl > (maxPaths[p] || 0)) maxPaths[p] = lvl;
    }
  }
  return maxPaths;
}

function getNationGlobalBless(state, nationId) {
  const combined = {};
  for (const p of state.map.provinces) {
    if (isSecondaryStructureTile(p)) continue;
    if (p.ownerId === nationId && p.throneClaimedBy === nationId && isThroneSpire(p.spire)) {
      const gb = SPIRE_TYPES[p.spire]?.globalBless;
      if (!gb) continue;
      for (const [k, v] of Object.entries(gb)) {
        if (typeof v === 'boolean') combined[k] = combined[k] || v;
        else combined[k] = (combined[k] || 0) + v;
      }
    }
  }
  return combined;
}

function getNationActiveGlobals(state, nationId) {
  return Array.from(
    new Set(
      (state.globalEnchantments || [])
        .filter((g) => g.nationId === nationId)
        .map((g) => g.spellId)
    )
  );
}

function getAllActiveGlobals(state) {
  return Array.from(new Set((state.globalEnchantments || []).map((g) => g.spellId)));
}

// ---------------------------------------------------------------------------
// Army Power & Count Calculations
// ---------------------------------------------------------------------------

export function getArmyTotalCount(army) {
  if (!army) return 0;
  let total = army.commanderUnitId && !isLeaderless(army) ? 1 : 0;
  total += (army.subCommanders || []).length;
  for (const sq of army.squads || []) {
    total += Math.max(0, sq.count || 0);
  }
  return total;
}

function getSingleUnitPower(unitDef, isBlessed = false) {
  if (!unitDef) return 12;
  const pathSum = Object.values(unitDef.paths || {}).reduce((s, v) => s + v, 0);
  let pow =
    (unitDef.hp || 10) * 0.55 +
    (unitDef.prot || 6) * 0.85 +
    (unitDef.att || 9) * 0.9 +
    (unitDef.def || 9) * 0.75 +
    strikeValue(unitDef) * 0.65 +
    pathSum * 14;
  if (unitDef.isPretender) pow *= 1.35;
  if (isBlessed) pow *= 1.2;
  if (unitDef.traits?.includes('ethereal')) pow *= 1.25;
  if (unitDef.traits?.includes('regen')) pow *= 1.15;
  if (unitDef.traits?.includes('flying')) pow *= 1.1;
  return pow;
}

export function getUnitPower(unitId) {
  return getSingleUnitPower(getUnitDef(unitId), false);
}

export function getArmyPower(army, nation = null) {
  if (!army || !army.alive) return 0;
  const blessCount = nation?.blessIds?.length || 0;
  let total = 0;

  if (army.commanderUnitId && !isLeaderless(army)) {
    const cd = getUnitDef(army.commanderUnitId);
    const blessed = Boolean(blessCount > 0 && (cd?.isSacred || cd?.traits?.includes('sacred')));
    total += getSingleUnitPower(cd, blessed);
    const artB = getArtifactBonusesForArmy(army);
    total += artB.att * 3 + artB.def * 3 + artB.prot * 3 + artB.hp * 0.6 + artB.str * 3;
    for (const lvl of Object.values(artB.pathBoost)) total += lvl * 18;
  }

  for (const sub of army.subCommanders || []) {
    const sd = getUnitDef(sub.unitId);
    if (!sd) continue;
    const blessed = Boolean(blessCount > 0 && (sd.isSacred || sd.traits?.includes('sacred')));
    total += getSingleUnitPower(sd, blessed);
    const artB = getArtifactBonusesForItems(sub.items);
    total += artB.att * 3 + artB.def * 3 + artB.prot * 3 + artB.hp * 0.6 + artB.str * 3;
    for (const lvl of Object.values(artB.pathBoost)) total += lvl * 18;
  }

  for (const sq of army.squads || []) {
    if (!sq || sq.count <= 0) continue;
    const ud = getUnitDef(sq.unitId);
    const blessed = Boolean(blessCount > 0 && (ud?.isSacred || ud?.traits?.includes('sacred')));
    total += getSingleUnitPower(ud, blessed) * sq.count;
  }

  return Math.round(total);
}

function syncArmyDerivedFields(state, army) {
  const nation = state.nations[army.nationId];
  if (!Array.isArray(army.subCommanders)) army.subCommanders = [];
  if (!Array.isArray(army.squads)) army.squads = [];
  army.totalCount = getArmyTotalCount(army);
  army.power = getArmyPower(army, nation);
  army.capabilities = getArmyCapabilities(army);
  army.hidden = army.stance === 'hide';
  army.movePoints = getArmyMapMove(army);
  if (army.interceptArmyId) {
    const quarry = state.armies?.find((e) => e.id === army.interceptArmyId && e.alive && !e.hidden && e.stance !== 'hide');
    if (quarry && quarry.nationId !== army.nationId) {
      const p = gridPath(state.map, army.provinceId, quarry.provinceId, {
        stops: plannerStops(state, army.nationId),
        caps: army.capabilities,
      }) || gridPath(state.map, army.provinceId, quarry.provinceId, { caps: army.capabilities });
      army.movePath = p || [];
      army.targetProvinceId = quarry.provinceId;
    } else {
      army.interceptArmyId = null;
      army.movePath = [];
      army.targetProvinceId = null;
    }
  }
  army.plannedTurnPath = army.movePath?.length ? turnPath(state.map, army, plannerStops(state, army.nationId)) : [];
  const cd = getUnitDef(army.commanderUnitId);
  if (cd) {
    army.spriteArchetype = cd.spriteArchetype || army.spriteArchetype || 'knight';
    army.isPretender = Boolean(cd.isPretender);
  }
  const cmdMax = getCommanderMaxHp(army.commanderUnitId, army.items);
  army.commanderMaxHp = cmdMax;
  if (typeof army.commanderHp === 'number' && army.commanderHp > 0) {
    army.commanderHp = Math.min(cmdMax, Math.max(1, Math.round(army.commanderHp)));
  } else {
    army.commanderHp = cmdMax;
  }
  for (const sub of army.subCommanders) {
    const subMax = getCommanderMaxHp(sub.unitId, sub.items);
    sub.maxHp = subMax;
    if (typeof sub.hp === 'number' && sub.hp > 0) {
      sub.hp = Math.min(subMax, Math.max(1, Math.round(sub.hp)));
    } else {
      sub.hp = subMax;
    }
  }
}

export function getProvinceDefensePower(state, provinceId, attackerNationId = null) {
  const rawProv = state.map.provinces[provinceId];
  if (!rawProv) return 0;
  const prov = resolveStructureAnchor(state, rawProv) || rawProv;
  const structIds = new Set(resolveStructureTiles(state, prov).map((t) => t.id));

  let power = 0;

  // Standing friendly armies inside the province (or any tile of the multi-tile structure)
  if (prov.ownerId && prov.ownerId !== attackerNationId) {
    const defNation = state.nations[prov.ownerId];
    for (const a of state.armies) {
      if (a.alive && structIds.has(a.provinceId) && a.nationId === prov.ownerId) {
        power += getArmyPower(a, defNation);
      }
    }
    if (prov.fortHp > 0) {
      power = Math.round(power * 1.15 + Math.min(80, prov.fortHp * 0.25));
    }
  } else if (!prov.ownerId) {
    // Independent garrison (held on structure anchor)
    for (const g of prov.garrison || []) {
      const ud = getUnitDef(g.unitId);
      power += getSingleUnitPower(ud, false) * (g.count || 0);
    }
  }
  if (attackerNationId) for (const band of bandsOn(state, prov.id)) power += getBandPower(band);

  return Math.round(power);
}

// ---------------------------------------------------------------------------
// Movement uses the slowest member of the host, including attached commanders.
export function findProvincePath(state, startId, goalId, nationId = null, friendlyOnly = false, caps = null) {
  return gridPath(state.map, startId, goalId, {
    friendly: friendlyOnly ? nationId : null,
    stops: nationId && !friendlyOnly ? plannerStops(state, nationId) : null,
    caps,
  });
}

function getArmyMapMove(army) {
  if (army?.stance === 'hide') return 0;
  const members = [army.commanderUnitId, ...army.subCommanders.map(s => s.unitId),
    ...army.squads.filter(s => s.count > 0).map(s => s.unitId)].map(getUnitDef).filter(Boolean);
  const base = members.length ? Math.min(...members.map(getUnitSteps)) : 5;
  if (army?.stance === 'sneak' && !(members.length && members.every(u => u.traits?.includes('stealth')))) return Math.max(2, base - 1);
  return base;
}

/** Movement a unit has on the map each turn. A host goes at the pace of its slowest member. */
export function getUnitSteps(unit) {
  if (unit.traits?.includes('flying')) return 7;
  if (unit.role === 'cavalry' || (unit.mapMove ?? 2) >= 3) return 6;
  return (unit.mapMove ?? 2) <= 1 || unit.role === 'siege' ? 4 : 5;
}

// ---------------------------------------------------------------------------
// Faction Unique Resource Income (All 16 Factions)
// ---------------------------------------------------------------------------

export function computeFactionUniqueIncome(state, nationId) {
  const nation = state?.nations?.[nationId];
  if (!nation || !nation.alive) return 0;

  const owned = (state.map?.provinces || []).filter((p) => p.ownerId === nationId);
  const myArmies = (state.armies || []).filter((a) => a.alive && a.nationId === nationId);
  let forts = 0;
  let thrones = 0;
  let domProvs = 0;
  let discoveredSites = 0;
  let forests = 0;
  let highlands = 0;
  let tundra = 0;
  let deserts = 0;
  let swampsWastes = 0;
  let coasts = 0;
  let corpseProvs = 0;
  let towers = 0;

  for (const p of state.map?.provinces || []) {
    if (p.dominantNationId === nationId) domProvs++;
    if (p.ownerId !== nationId) continue;
    if (!isSecondaryStructureTile(p)) {
      if (isFortSpire(p.spire)) forts++;
      if (isThroneSpire(p.spire) && p.throneClaimedBy === nationId) thrones++;
      if (p.spire === 'ancient_tower') towers++;
    }
    if (p.terrain === 'forest') forests++;
    if (p.terrain === 'highlands') highlands++;
    if (p.terrain === 'tundra') tundra++;
    if (p.terrain === 'desert') deserts++;
    if (p.terrain === 'swamp' || p.terrain === 'wastes') swampsWastes++;
    if (p.terrain === 'coast') coasts++;
    if ((p.corpses || 0) >= 4) corpseProvs++;
    for (const s of p.sites || []) {
      if (Array.isArray(s.discoveredBy) && s.discoveredBy.includes(nationId)) discoveredSites++;
    }
  }

  let mages = 0;
  let warHosts = 0;
  for (const a of myArmies) {
    if (Object.keys(getEffectiveCommanderPaths(a)).length > 0) mages++;
    if ((a.subCommanders || []).length > 0) mages += a.subCommanders.length;
    if (getArmyTotalCount(a) >= 6) warHosts++;
  }

  const fId = nation.factionId;
  let income = 2; // Reliable base passive generation per turn

  switch (fId) {
    case 'valen':
      income += forts + thrones * 2 + Math.floor(owned.length / 4);
      break;
    case 'shroud':
      income += corpseProvs + Math.floor(domProvs / 2) + Math.floor(discoveredSites / 2);
      break;
    case 'moloch':
      income += forts + Math.floor(owned.length / 2);
      break;
    case 'thorn':
      income += forests * 2 + Math.floor(discoveredSites / 2) + Math.floor(owned.length / 4);
      break;
    case 'solis':
      income += forts * 2 + thrones * 2 + Math.floor(domProvs / 2);
      break;
    case 'khaz':
      income += highlands * 2 + forts * 2 + Math.floor(discoveredSites / 2);
      break;
    case 'abyss':
      income += discoveredSites + Math.min(4, mages);
      break;
    case 'nifl':
      income += (tundra + highlands) * 2 + forts;
      break;
    case 'khem':
      income += deserts + Math.floor(domProvs / 2) + (forts + towers) * 2;
      break;
    case 'krag':
      income += Math.min(5, warHosts) + Math.floor(owned.length / 3);
      break;
    case 'vael':
      income += discoveredSites + forests + coasts;
      break;
    case 'blight':
      income += swampsWastes * 2 + Math.floor(discoveredSites / 2) + Math.floor(owned.length / 4);
      break;
    case 'aethel':
      income += (highlands + coasts) * 2 + Math.floor(discoveredSites / 2);
      break;
    case 'brass':
      income += forts * 2 + discoveredSites;
      break;
    case 'chalice':
      income += forts + Math.floor(owned.length / 2);
      break;
    case 'xibalba':
      income += forests + swampsWastes + forts;
      break;
    default:
      income += forts + Math.floor(owned.length / 3);
      break;
  }

  return Math.max(2, Math.round(income));
}

// ---------------------------------------------------------------------------
// Economy, Research, Spells, Rituals & Artifacts Queries
// ---------------------------------------------------------------------------

const SETTLEMENT_POIS = new Set([
  'great_spire', 'citadel', 'city', 'town', 'village', 'hamlet', 'border_keep', 'watchtower',
]);
const MINE_POIS = new Set(['iron_mine', 'gold_mine', 'deep_quarry']);

export function isGarrisonArmy(army) {
  if (!army) return false;
  return Boolean(army.isGarrison || (army.commanderUnitId === 'ind_captain' && /garrison$/i.test(army.name || '')));
}

/** Garrisons and split-off companies carry a captain only as a placeholder: nobody real leads or fights for them. */
export function isLeaderless(army) {
  return Boolean(army) && army.commanderUnitId === 'ind_captain' &&
    (isGarrisonArmy(army) || Boolean(army.isDetachment)) && !hasAnyEquippedItem(army.items);
}

/** Troops only march, scout or take field orders under a commander. Without one they can only hold their ground. */
export function isCommanded(army) {
  return Boolean(army) && (!isLeaderless(army) || (army.subCommanders || []).length > 0);
}

const NO_COMMANDER = 'These troops have no commander. Send one to lead them.';
const NEEDS_LEADER = 'A new army needs a commander to lead it.';

/** The unit that stands for a host on the map and in lists: its commander, or its largest troop if it has none. */
export function getLeadUnitId(army) {
  if (!isLeaderless(army)) return army?.commanderUnitId ?? null;
  const [first] = [...(army.squads || [])].sort((a, b) => b.count - a.count);
  return first?.unitId ?? army.subCommanders?.[0]?.unitId ?? army.commanderUnitId;
}

/** Ends a leaderless host once its last troops leave. Gear planned for it goes back to the vault. */
function dissolveIfEmpty(state, army, gemHeir) {
  if (!disbandsWhenEmpty(army)) {
    syncArmyDerivedFields(state, army);
    return false;
  }
  const draft = plannedGear(state, army.nationId);
  if (draft?.items[army.id]) {
    draft.vault.push(...Object.values(draft.items[army.id]).filter(Boolean));
    delete draft.items[army.id];
    if (!Object.keys(draft.items).length) state.orders.splice(state.orders.indexOf(draft), 1);
  }
  pourGems(army.gems, (gemHeir.gems ??= {}));
  army.alive = false;
  return true;
}

/** Garrisons and leaderless troops disband once emptied. */
function disbandsWhenEmpty(army) {
  return (isGarrisonArmy(army) || army.isDetachment) && !army.isPretender &&
    army.squads.length === 0 && (army.subCommanders || []).length === 0 &&
    !Object.values(army.items || {}).some(Boolean);
}

export function findTileGarrisonArmy(state, provinceId, nationId) {
  if (!state || provinceId == null || !nationId) return null;
  const prov = state.map?.provinces?.[provinceId];
  const tileIds = prov ? new Set(resolveStructureTiles(state, prov).map((t) => t.id)) : new Set([provinceId]);
  return (state.armies || []).find(
    (a) => a.alive && a.nationId === nationId && tileIds.has(a.provinceId) && isGarrisonArmy(a)
  ) || null;
}

/** The garrison of a tile, raised empty if there is none yet. */
function ensureGarrison(state, prov, nationId) {
  return findTileGarrisonArmy(state, prov.id, nationId) || createArmy(state, {
    nationId,
    provinceId: prov.id,
    commanderUnitId: 'ind_captain',
    squads: [],
    stance: 'guard',
    name: `${prov.name} Garrison`,
    isGarrison: true,
  });
}

function addTroops(state, army, unitId, count) {
  const squad = army.squads.find((s) => s.unitId === unitId);
  if (squad) squad.count += count;
  else army.squads.push({ unitId, count });
  syncArmyDerivedFields(state, army);
}

/** Drop every order a host was given: without a commander there is nobody to carry them out. */
function haltTroops(army) {
  Object.assign(army, { stance: 'guard', hidden: false, interceptArmyId: null, targetProvinceId: null, movePath: [], plannedTurnPath: [] });
}

/** Troops whose commander is gone stop where they are. On friendly ground they become the tile's garrison. */
function settleLeaderless(state) {
  for (const army of state.armies) {
    if (!army.alive || isCommanded(army)) continue;
    haltTroops(army);
    const tile = state.map.provinces[army.provinceId];
    if (tile?.ownerId !== army.nationId) continue;
    const garrison = state.armies.find((a) => a !== army && a.alive && a.nationId === army.nationId && a.provinceId === tile.id && isGarrisonArmy(a));
    if (!garrison) {
      army.isDetachment = false;
      army.isGarrison = true;
      army.name = `${tile.name} Garrison`;
      continue;
    }
    for (const sq of army.squads) addTroops(state, garrison, sq.unitId, sq.count);
    pourGems(army.gems, (garrison.gems ??= {}));
    army.squads = [];
    army.alive = false;
  }
}

function computeNationEconomy(state, nationId) {
  const nation = state.nations[nationId];
  if (!nation) {
    return {
      income: {
        gold: 0, iron: 0, upkeep: 0, netGold: 0, research: 0,
        uniqueIncome: 0, gems: makeZeroGems(), dominionProvinces: 0, thronePts: 0,
      },
      goldSources: [],
      goldDrains: [],
      ironSources: [],
      ironDrains: [],
      modLabels: { gold: [], iron: [] },
    };
  }

  const season = getSeasonForTurn(state.turn);
  const scales = nation.scales || {};
  const orderMod = 1 + (scales.order || 0) * 0.1;
  const prodMod = 1 + (scales.prod || 0) * 0.15;
  const growthMod = 1 + (scales.growth || 0) * 0.05;
  const magicMod = 1 + (scales.magic || 0) * 0.12;
  const misfortuneGoldMod = (scales.luck || 0) < 0 ? 1 + (scales.luck || 0) * 0.03 : 1.0;

  const activeGlobals = new Set(getNationActiveGlobals(state, nationId));
  const worldGlobals = new Set(getAllActiveGlobals(state));
  const gripOfWinterEnemy =
    worldGlobals.has('grip_of_winter') &&
    !activeGlobals.has('grip_of_winter') &&
    nation.factionId !== 'nifl' &&
    nation.factionId !== 'shroud';

  const goldModTags = [];
  if (season.goldMod !== 1) goldModTags.push(`${season.name} ${season.goldMod > 1 ? '+' : ''}${Math.round((season.goldMod - 1) * 100)}%`);
  if (scales.order) goldModTags.push(`Order ${scales.order > 0 ? '+' : ''}${Math.round(scales.order * 10)}%`);
  if (scales.growth) goldModTags.push(`Growth ${scales.growth > 0 ? '+' : ''}${Math.round(scales.growth * 5)}%`);
  if ((scales.luck || 0) < 0) goldModTags.push(`Misfortune ${Math.round(scales.luck * 3)}%`);
  if (nation.factionId === 'valen') goldModTags.push('Valen +15%');
  if (nation.factionId === 'brass') goldModTags.push('Brass +20%');
  if (activeGlobals.has('mother_oak')) goldModTags.push('Mother Oak +15%');
  if (gripOfWinterEnemy) goldModTags.push('Grip of Winter -10%');

  const ironModTags = [];
  if (scales.prod) ironModTags.push(`Production ${scales.prod > 0 ? '+' : ''}${Math.round(scales.prod * 15)}%`);
  if (nation.factionId === 'khaz') ironModTags.push('Khaz +30%');
  if (nation.factionId === 'brass') ironModTags.push('Brass +20%');
  if (activeGlobals.has('forge_of_the_ancients')) ironModTags.push('Forge +35%');

  let gold = 0;
  let iron = 0;
  const perTile = {};
  let research = 8; // Base throne-room sages
  let dominionProvinces = 0;
  let thronePts = 0;
  const gems = makeZeroGems();
  const gemSources = [];
  const addGems = (path, amount, label, provinceId = null) => {
    gems[path] = (gems[path] || 0) + amount;
    gemSources.push({ path, amount, label, provinceId });
  };

  // Categorized base accumulators
  let goldBaseSettlements = 0, goldSettlementCount = 0;
  let goldBaseLandmarks = 0, goldLandmarkCount = 0;
  let goldBaseRural = 0, goldRuralCount = 0;
  let goldModDelta = 0, domGoldTiles = 0;
  let goldThrones = 0;

  let ironBaseMines = 0, ironMineCount = 0;
  let ironBaseSettlements = 0, ironSettlementCount = 0;
  let ironBaseRural = 0, ironRuralCount = 0;
  let ironModDelta = 0;
  let goldPillaged = 0, ironPillaged = 0, pillagedCount = 0;
  let ironThrones = 0;
  let ironGlobalsFlat = 0;

  for (const p of state.map.provinces) {
    if (p.dominantNationId === nationId) dominionProvinces++;
    if (p.ownerId !== nationId) continue;

    const baseG = p.goldIncome || 0;
    const baseI = p.ironIncome || 0;
    let provGold = baseG * season.goldMod * orderMod * growthMod * misfortuneGoldMod;
    let provIron = baseI * prodMod;

    if (p.dominantNationId === nationId) {
      domGoldTiles++;
      provGold *= 1.1;
      if (nation.factionId === 'khem') provGold *= 1.15;
    }
    if (nation.factionId === 'valen') provGold *= 1.15;
    if (nation.factionId === 'brass') {
      provGold *= 1.2;
      provIron *= 1.2;
    }
    if (nation.factionId === 'khaz') provIron *= 1.3;
    if (activeGlobals.has('mother_oak')) provGold *= 1.15;
    if (gripOfWinterEnemy) provGold *= 0.9;
    if (activeGlobals.has('forge_of_the_ancients')) provIron *= 1.35;

    if (p.poi && SETTLEMENT_POIS.has(p.poi)) {
      goldBaseSettlements += baseG;
      goldSettlementCount++;
      if (baseI > 0) { ironBaseSettlements += baseI; ironSettlementCount++; }
    } else if (p.poi && MINE_POIS.has(p.poi)) {
      goldBaseLandmarks += baseG;
      goldLandmarkCount++;
      ironBaseMines += baseI;
      ironMineCount++;
    } else if (p.poi) {
      goldBaseLandmarks += baseG;
      goldLandmarkCount++;
      if (baseI > 0) { ironBaseRural += baseI; ironRuralCount++; }
    } else {
      goldBaseRural += baseG;
      goldRuralCount++;
      if (baseI > 0) { ironBaseRural += baseI; ironRuralCount++; }
    }

    goldModDelta += provGold - baseG;
    ironModDelta += provIron - baseI;
    if (p.pillagedUntil > state.turn) {
      goldPillaged -= provGold;
      ironPillaged -= provIron;
      pillagedCount++;
      provGold = provIron = 0;
    }
    gold += provGold;
    iron += provIron;
    const tileYield = (perTile[p.id] = { gold: provGold, iron: provIron });

    if (!isSecondaryStructureTile(p)) {
      research += POI_TYPES[p.poi]?.researchBonus || 0;
      if (p.spire) {
        const spDef = SPIRE_TYPES[p.spire];
        if (isFortSpire(p.spire)) {
          research += 3;
          if (nation.factionId === 'moloch') {
            addGems('B', 2, `${p.name} altars`, p.id);
            addGems('F', 1, `${p.name} altars`, p.id);
          } else if (nation.factionId === 'xibalba') {
            for (const path of ['S', 'F', 'B']) addGems(path, 1, `${p.name} temples`, p.id);
          }
        }
        if (spDef?.isThrone && p.throneClaimedBy === nationId) {
          thronePts += spDef.ascensionPoints || 1;
          if (nation.factionId === 'xibalba') {
            for (const path of ['S', 'F', 'B']) addGems(path, 1, spDef.name, p.id);
          }
          for (const [path, amt] of Object.entries(spDef.gemYield || {})) addGems(path, amt, spDef.name, p.id);
          if (spDef.globalBless?.goldBonus) {
            gold += spDef.globalBless.goldBonus;
            goldThrones += spDef.globalBless.goldBonus;
            tileYield.gold += spDef.globalBless.goldBonus;
          }
          if (spDef.globalBless?.ironBonus) {
            iron += spDef.globalBless.ironBonus;
            ironThrones += spDef.globalBless.ironBonus;
            tileYield.iron += spDef.globalBless.ironBonus;
          }
          if (spDef.globalBless?.researchBonus) research += spDef.globalBless.researchBonus;
        }
      }
    }

    for (const site of p.sites || []) {
      if (Array.isArray(site.discoveredBy) && site.discoveredBy.includes(nationId)) {
        addGems(site.path, site.gemIncome || 1, site.name === p.name ? site.name : `${site.name}, ${p.name}`, p.id);
      }
    }
  }

  if (domGoldTiles > 0) goldModTags.push(`Dominion +10% (${domGoldTiles})`);

  // Global Enchantment passive gem & resource yields
  for (const [spellId, path] of Object.entries({
    mother_oak: 'N', eternal_pyre: 'F', utterdark: 'D', astral_nexus: 'S', grip_of_winter: 'W', forge_of_the_ancients: 'E',
  })) {
    if (activeGlobals.has(spellId)) addGems(path, 6, SPELLS_BY_ID[spellId]?.name || 'Global enchantment');
  }
  if (activeGlobals.has('astral_nexus')) research += 50;
  if (activeGlobals.has('forge_of_the_ancients')) {
    iron += 50;
    ironGlobalsFlat += 50;
  }

  // Army upkeep (split cleanly by Field Commanders, Field Squads, and Tile Garrisons) & Mage research output
  let fieldCmdUpkeep = 0, fieldCmdCount = 0;
  let fieldTroopUpkeep = 0, fieldTroopCount = 0;
  let garrisonUpkeep = 0, garrisonTroopCount = 0, garrisonCount = 0;

  for (const army of state.armies) {
    if (!army.alive || army.nationId !== nationId) continue;
    const prov = state.map.provinces[army.provinceId];
    const researching =
      army.stance === 'auto_research' ||
      (army.stance === 'auto_search' && army.targetProvinceId == null) ||
      (army.targetProvinceId == null && isFortSpire(prov?.spire));

    const cmdDef = getUnitDef(army.commanderUnitId);
    const mainPaths = getPathsForCommander(army.commanderUnitId, army.items);
    const mainPathSum = Object.values(mainPaths).reduce((s, v) => s + v, 0);
    const mainArtB = getArtifactBonusesForArmy(army);
    const isGar = isGarrisonArmy(army);
    if (isGar) garrisonCount++;

    if (mainPathSum > 0 || mainArtB.research > 0) {
      research += mainPathSum * (researching ? 5.5 : 2.5) + mainArtB.research;
    }

    for (const sub of army.subCommanders || []) {
      const sd = getUnitDef(sub.unitId);
      const subPaths = getPathsForCommander(sub.unitId, sub.items);
      const subPathSum = Object.values(subPaths).reduce((s, v) => s + v, 0);
      const subArtB = getArtifactBonusesForItems(sub.items);
      if (subPathSum > 0 || subArtB.research > 0) {
        research += subPathSum * (researching ? 5.5 : 2.5) + subArtB.research;
      }
      if (sd && !sd.isPretender && !sd.traits?.includes('undead')) {
        const u = sd.upkeep ?? 3;
        if (isGar) garrisonUpkeep += u;
        else { fieldCmdUpkeep += u; fieldCmdCount++; }
      }
    }

    for (const sq of army.squads || []) {
      const ud = getUnitDef(sq.unitId);
      if (!ud) continue;
      if (ud.traits?.includes('undead') || ud.traits?.includes('mindless')) continue;
      const cnt = sq.count || 0;
      const u = (ud.upkeep ?? Math.ceil((ud.costGold || 10) * 0.08)) * cnt;
      if (isGar) {
        garrisonUpkeep += u;
        garrisonTroopCount += cnt;
      } else {
        fieldTroopUpkeep += u;
        fieldTroopCount += cnt;
      }
    }
    if (cmdDef && !isLeaderless(army) && !cmdDef.isPretender && !cmdDef.traits?.includes('undead')) {
      const u = cmdDef.upkeep ?? 3;
      if (isGar) garrisonUpkeep += u;
      else { fieldCmdUpkeep += u; fieldCmdCount++; }
    }
  }

  const upkeep = fieldCmdUpkeep + fieldTroopUpkeep + garrisonUpkeep;

  if (nation.factionId === 'vael') {
    research *= 1.25;
  } else if (nation.factionId === 'abyss' || nation.factionId === 'aethel') {
    research *= 1.15;
  }
  research = Math.round(research * magicMod);

  let diffGoldDelta = 0, diffIronDelta = 0;
  if (!nation.isPlayer) {
    const diffMult = state.difficulty === 'casual' ? 0.8 : state.difficulty === 'ruthless' ? 1.25 : 1.0;
    diffGoldDelta = gold * (diffMult - 1);
    diffIronDelta = iron * (diffMult - 1);
    gold *= diffMult;
    iron *= diffMult;
  }

  const roundedGold = Math.round(gold);
  const roundedIron = Math.round(iron);
  const roundedUpkeep = Math.round(upkeep);
  const uniqueIncome = computeFactionUniqueIncome(state, nationId);

  // Build integer-reconciled source lists so displayed items sum EXACTLY to roundedGold / roundedIron
  const reconcile = (items, targetTotal) => {
    const list = items.filter((it) => it.amount !== 0 || it.keepIfZero);
    if (!list.length) return [];
    const sum = list.reduce((s, it) => s + it.amount, 0);
    const diff = targetTotal - sum;
    if (diff !== 0) {
      const modItem = list.find((it) => it.isModifier) || list[0];
      modItem.amount += diff;
    }
    return list.filter((it) => it.amount !== 0);
  };

  const goldSources = reconcile([
    { key: 'settlements', label: 'Citadels & Settlements', detail: `${goldSettlementCount} site${goldSettlementCount === 1 ? '' : 's'}`, amount: Math.round(goldBaseSettlements) },
    { key: 'landmarks', label: 'Mines & Landmarks', detail: `${goldLandmarkCount} site${goldLandmarkCount === 1 ? '' : 's'}`, amount: Math.round(goldBaseLandmarks) },
    { key: 'rural', label: 'Rural Territories', detail: `${goldRuralCount} tile${goldRuralCount === 1 ? '' : 's'}`, amount: Math.round(goldBaseRural) },
    { key: 'modifiers', label: 'Dominion, Scales & Season', detail: goldModTags.slice(0, 3).join(' · ') || 'Base rate', amount: Math.round(goldModDelta + diffGoldDelta), isModifier: true },
    { key: 'thrones', label: 'Ascension Thrones', detail: 'Throne blessing', amount: Math.round(goldThrones) },
    { key: 'pillaged', label: 'Pillaged Land', detail: `${pillagedCount} tile${pillagedCount === 1 ? '' : 's'}`, amount: Math.round(goldPillaged) },
  ], roundedGold);

  const goldDrains = reconcile([
    { key: 'troops', label: 'Field Troops Upkeep', detail: `${fieldTroopCount} troop${fieldTroopCount === 1 ? '' : 's'}`, amount: Math.round(fieldTroopUpkeep) },
    { key: 'commanders', label: 'Commanders Upkeep', detail: `${fieldCmdCount} cmdr${fieldCmdCount === 1 ? '' : 's'}`, amount: Math.round(fieldCmdUpkeep) },
    { key: 'garrisons', label: 'Tile Garrisons Upkeep', detail: `${garrisonCount} post${garrisonCount === 1 ? '' : 's'} · ${garrisonTroopCount} troops`, amount: Math.round(garrisonUpkeep) },
  ], roundedUpkeep);

  const ironSources = reconcile([
    { key: 'mines', label: 'Mines & Quarries', detail: `${ironMineCount} site${ironMineCount === 1 ? '' : 's'}`, amount: Math.round(ironBaseMines) },
    { key: 'settlements', label: 'Citadels & Settlements', detail: `${ironSettlementCount} site${ironSettlementCount === 1 ? '' : 's'}`, amount: Math.round(ironBaseSettlements) },
    { key: 'rural', label: 'Highlands & Territory', detail: `${ironRuralCount} tile${ironRuralCount === 1 ? '' : 's'}`, amount: Math.round(ironBaseRural) },
    { key: 'modifiers', label: 'Production & Faction Modifiers', detail: ironModTags.slice(0, 3).join(' · ') || 'Base rate', amount: Math.round(ironModDelta + diffIronDelta), isModifier: true },
    { key: 'thrones', label: 'Ascension Thrones', detail: 'Throne blessing', amount: Math.round(ironThrones) },
    { key: 'pillaged', label: 'Pillaged Land', detail: `${pillagedCount} tile${pillagedCount === 1 ? '' : 's'}`, amount: Math.round(ironPillaged) },
    { key: 'globals', label: 'Global Enchantments', detail: 'Forge of the Ancients', amount: Math.round(ironGlobalsFlat) },
  ], roundedIron);

  return {
    income: {
      gold: roundedGold,
      iron: roundedIron,
      upkeep: roundedUpkeep,
      netGold: roundedGold - roundedUpkeep,
      research,
      uniqueIncome,
      gems,
      gemSources,
      dominionProvinces,
      thronePts,
    },
    goldSources,
    goldDrains,
    ironSources,
    perTile,
  };
}

export function getNationIncome(state, nationId) {
  return computeNationEconomy(state, nationId).income;
}

/** What each owned tile really yields per turn, after every modifier: `{ tileId: { gold, iron } }`. */
export function getTileIncomes(state, nationId) {
  return computeNationEconomy(state, nationId).perTile || {};
}

export function getNationEconomyBreakdown(state, nationId) {
  const { income, goldSources, goldDrains, ironSources } = computeNationEconomy(state, nationId);
  const nation = state.nations?.[nationId];
  const plan = nation ? planMuster(state, nationId) : null;
  const t = plan?.totals || {};

  const goldPlanned = [];
  if ((t.nextTurnGold || 0) > 0) {
    goldPlanned.push({
      key: 'recruit',
      label: 'Queued Recruitment',
      detail: t.queuedGold > t.nextTurnGold ? `Next turn (${t.queuedGold} total queued)` : 'Trains on End Turn',
      amount: Math.round(t.nextTurnGold),
    });
  }
  if ((t.orderGold || 0) > 0) {
    goldPlanned.push({
      key: 'orders',
      label: 'Construction & Orders',
      detail: 'Planned this turn',
      amount: Math.round(t.orderGold),
    });
  }

  const ironPlanned = [];
  if ((t.nextTurnIron || 0) > 0) {
    ironPlanned.push({
      key: 'recruit',
      label: 'Queued Recruitment',
      detail: t.queuedIron > t.nextTurnIron ? `Next turn (${t.queuedIron} total queued)` : 'Trains on End Turn',
      amount: Math.round(t.nextTurnIron),
    });
  }
  if ((t.orderIron || 0) > 0) {
    ironPlanned.push({
      key: 'orders',
      label: 'Construction & Orders',
      detail: 'Planned this turn',
      amount: Math.round(t.orderIron),
    });
  }

  const plannedGoldTotal = goldPlanned.reduce((s, r) => s + r.amount, 0);
  const plannedIronTotal = ironPlanned.reduce((s, r) => s + r.amount, 0);
  const curGold = Math.floor(nation?.gold || 0);
  const curIron = Math.floor(nation?.iron || 0);

  return {
    income,
    gold: {
      current: curGold,
      gross: income.gold,
      upkeep: income.upkeep,
      net: income.netGold,
      plannedSpend: plannedGoldTotal,
      queuedNewUpkeep: Math.round(t.nextTurnUpkeep || 0),
      projectedTreasury: curGold - plannedGoldTotal + income.netGold - Math.round(t.nextTurnUpkeep || 0),
      sources: goldSources,
      drains: goldDrains,
      planned: goldPlanned,
    },
    iron: {
      current: curIron,
      gross: income.iron,
      net: income.iron,
      plannedSpend: plannedIronTotal,
      projectedStockpile: curIron - plannedIronTotal + income.iron,
      sources: ironSources,
      planned: ironPlanned,
    },
  };
}

export function getAvailableSpellsForArmy(state, army) {
  if (!army) return [];
  const nation = state.nations[army.nationId];
  const faction = nation ? FACTIONS_BY_ID[nation.factionId] : null;
  const levels = nation?.research?.levels || {};
  const nationalSet = new Set(faction?.nationalSpells || []);
  const paths = getEffectiveCommanderPaths(army);

  return SPELLS.filter((sp) => {
    if (sp.kind !== 'combat') return false;
    if ((paths[sp.path] || 0) < sp.pathLevel) return false;
    if (sp.tier === 0) return true;
    if (nationalSet.has(sp.id) && sp.tier <= 2) return true;
    return (levels[sp.school] || 0) >= sp.tier;
  });
}

export function getAvailableRitualsForNation(state, nationId) {
  const nation = state.nations[nationId];
  if (!nation || !nation.alive) return [];
  const faction = FACTIONS_BY_ID[nation.factionId];
  const levels = nation.research?.levels || {};
  const nationalSet = new Set(faction?.nationalSpells || []);
  const maxPaths = getNationMaxPaths(state, nationId);

  return SPELLS.filter((sp) => {
    if (sp.kind !== 'ritual' && sp.kind !== 'global') return false;
    if ((maxPaths[sp.path] || 0) < sp.pathLevel) return false;
    if (sp.tier === 0) return true;
    if (nationalSet.has(sp.id) && sp.tier <= 2) return true;
    return (levels[sp.school] || 0) >= sp.tier;
  });
}

export function getAvailableArtifactsForNation(state, nationId) {
  const nation = state.nations[nationId];
  if (!nation || !nation.alive) return [];
  const constLvl = nation.research?.levels?.construction || 0;
  const maxPaths = getNationMaxPaths(state, nationId);

  return ARTIFACTS.filter((art) => {
    if (constLvl < art.tier) return false;
    if (art.path && art.pathLevel) {
      if ((maxPaths[art.path] || 0) < art.pathLevel) return false;
    }
    return true;
  });
}

// ---------------------------------------------------------------------------
// Army Creation Helper
// ---------------------------------------------------------------------------

function createArmy(
  state,
  {
    nationId,
    provinceId,
    commanderUnitId,
    squads = [],
    subCommanders = [],
    name = null,
    formation = 'line',
    stance = 'manual',
    doctrine = 'balanced',
    customScript = [],
    gemBudget = 3,
    items = null,
    gems = null,
    keepStocked = false,
    actedThisTurn = false,
    isGarrison = false,
    isDetachment = false,
  }
) {
  const nation = state.nations[nationId];
  const cd = getUnitDef(commanderUnitId);
  const id = `army_${state.nextArmySeq++}`;
  const isPretender = Boolean(cd?.isPretender);
  const displayName =
    name ||
    (isPretender && nation?.pretender?.name ? nation.pretender.name : cd ? `${cd.name}` : 'Field Host');

  const normalizedItems = normalizeEquipmentItems(items);

  const army = {
    id,
    name: displayName,
    nationId,
    provinceId,
    targetProvinceId: null,
    interceptArmyId: null,
    hidden: stance === 'hide',
    isGarrison: Boolean(isGarrison),
    isDetachment: Boolean(isDetachment),
    movePath: [],
    stance,
    formation,
    commanderUnitId,
    commanderHp: getCommanderMaxHp(commanderUnitId, normalizedItems),
    isPretender,
    spriteArchetype: cd?.spriteArchetype || 'knight',
    doctrine: doctrine || 'balanced',
    customScript: Array.isArray(customScript) ? customScript.slice(0, 5) : [],
    gemBudget: typeof gemBudget === 'number' ? gemBudget : 3,
    items: normalizedItems,
    gems: cloneGems(gems),
    keepStocked: Boolean(keepStocked),
    subCommanders: Array.isArray(subCommanders)
      ? subCommanders.map((s) => ({
          ...s,
          items: normalizeEquipmentItems(s.items),
          gems: cloneGems(s.gems),
          customScript: Array.isArray(s.customScript) ? s.customScript.slice(0, 5) : [],
          actedThisTurn: Boolean(s.actedThisTurn),
        }))
      : [],
    squads: squads.map((s) => ({ unitId: s.unitId, count: s.count })).filter((s) => s.count > 0),
    actedThisTurn: Boolean(actedThisTurn),
    autoExpandBlockedNotified: false,
    alive: true,
    totalCount: 0,
    power: 0,
  };

  syncArmyDerivedFields(state, army);
  state.armies.push(army);
  return army;
}

// ---------------------------------------------------------------------------
// Campaign Creation
// ---------------------------------------------------------------------------

function newBattleStats() {
  return { battlesFought: 0, battlesWon: 0, battlesLost: 0, unitsSlain: 0 };
}

function tallyBattle(stats, battle, side) {
  stats.battlesFought++;
  if (battle.winner === side) stats.battlesWon++;
  else stats.battlesLost++;
  stats.unitsSlain += battle[side === 'attacker' ? 'defender' : 'attacker']?.losses || 0;
}

function recordBattle(state, replay) {
  state.battleHistory.push(replay);
  for (const side of ['attacker', 'defender']) {
    const nation = state.nations[replay[side].nationId];
    if (nation) tallyBattle(nation.stats, replay, side);
  }
}

export function createCampaign(config = {}) {
  const seed = ((config.seed ?? Date.now()) >>> 0) || 0xA54C0DE;
  const rng = new SeededRNG(seed);

  const presetKey = config.mapPreset || config.preset;
  const mapPreset = MAP_PRESETS[presetKey] ? presetKey : 'standard';
  const preset = MAP_PRESETS[mapPreset];

  const playerFactionId = FACTIONS_BY_ID[config.playerFactionId] ? config.playerFactionId : FACTIONS[0].id;
  const aiCount = Math.max(1, Math.min(FACTIONS.length - 1, config.aiCount ?? preset.aiCount));

  // Select distinct rival factions deterministically
  const rivalPool = rng.shuffle(FACTIONS.filter((f) => f.id !== playerFactionId));
  const aiFactions = rivalPool.slice(0, aiCount);
  const allFactions = [FACTIONS_BY_ID[playerFactionId], ...aiFactions];

  const nationIds = allFactions.map((f) => f.id);
  const factionMap = {};
  for (const f of allFactions) factionMap[f.id] = f;

  const map = generateMap(mapPreset, nationIds, factionMap, seed);

  const chassisList = Object.values(PRETENDER_BY_ID);
  const playerChassis = PRETENDER_BY_ID[config.pretenderChassisId] || chassisList[0];
  const playerAwakening = ['awake', 'dormant', 'imprisoned'].includes(config.awakening)
    ? config.awakening
    : 'awake';

  const nations = {};
  for (let i = 0; i < allFactions.length; i++) {
    const f = allFactions[i];
    const isPlayer = i === 0;
    const capProv = map.provinces.find((p) => p.ownerId === f.id && p.spire === 'great_spire') || map.provinces[i];

    const rec = f.recommendedPretender || {};
    const chassis = isPlayer
      ? playerChassis
      : (PRETENDER_BY_ID[rec.chassisId] || rng.pick(chassisList));
    const awakening = isPlayer
      ? playerAwakening
      : (rec.awakeMode || rng.pick(['awake', 'awake', 'dormant']));
    const awakeTurn = awakening === 'awake' ? 1 : awakening === 'dormant' ? 6 : 12;

    const scales = isPlayer
      ? {
          order: config.scales?.order ?? rec.scales?.order ?? 1,
          prod: config.scales?.prod ?? rec.scales?.prod ?? 1,
          heat: config.scales?.heat ?? rec.scales?.heat ?? 0,
          growth: config.scales?.growth ?? rec.scales?.growth ?? 1,
          luck: config.scales?.luck ?? rec.scales?.luck ?? 0,
          magic: config.scales?.magic ?? rec.scales?.magic ?? 1,
        }
      : {
          order: rec.scales?.order ?? 1,
          prod: rec.scales?.prod ?? 1,
          heat: rec.scales?.heat ?? f.preferredHeat ?? 0,
          growth: rec.scales?.growth ?? 0,
          luck: rec.scales?.luck ?? 0,
          magic: rec.scales?.magic ?? 1,
        };

    const defaultBless = ['solar_weapons', 'fortitude', 'regeneration', 'swiftness', 'undying', 'ethereal_ward', 'blood_surge', 'frost_ward'];
    const blessIds = isPlayer
      ? Array.isArray(config.blessIds)
        ? config.blessIds.slice(0, 4)
        : (rec.blessIds || ['fortitude', 'regeneration'])
      : (Array.isArray(rec.blessIds) && rec.blessIds.length > 0
          ? rec.blessIds.slice(0, 2)
          : [rng.pick(defaultBless), rng.pick(defaultBless)].filter((v, idx, arr) => arr.indexOf(v) === idx));

    const startGems = makeZeroGems();
    for (const [p, amt] of Object.entries(f.startingGems || {})) {
      startGems[p] = (startGems[p] || 0) + amt;
    }
    const primaryPaths = f.startingPaths || Object.keys(f.startingGems || {});
    if (awakening === 'imprisoned') {
      for (const p of primaryPaths) startGems[p] = (startGems[p] || 0) + 6;
    } else if (awakening === 'dormant') {
      for (const p of primaryPaths) startGems[p] = (startGems[p] || 0) + 3;
    }

    const researchLevels = {};
    const researchProgress = {};
    for (const s of SCHOOL_LIST) {
      researchLevels[s] = 0;
      researchProgress[s] = 0;
    }

    nations[f.id] = {
      id: f.id,
      factionId: f.id,
      name: f.name,
      subtitle: f.title || f.eraTag || '',
      isPlayer,
      alive: true,
      stats: newBattleStats(),
      color: f.color,
      secondaryColor: f.secondaryColor,
      emblem: f.sigil || '⚔',
      capitalProvinceId: capProv.id,
      gold: 520,
      iron: 180,
      gems: startGems,
      scales,
      blessIds,
      dominionStrength: 5 + (awakening === 'imprisoned' ? 2 : awakening === 'dormant' ? 1 : 0),
      uniqueResource: {
        id: f.uniqueResource?.id || 'renown',
        name: f.uniqueResource?.name || 'Renown',
        icon: f.uniqueResource?.icon || '★',
        amount: Math.round((f.uniqueResource?.start ?? 20) * 1.4),
      },
      research: {
        targetSchool: 'evocation',
        levels: researchLevels,
        progress: researchProgress,
      },
      pretender: {
        chassisId: chassis.id,
        unitId: chassis.unitId,
        name: isPlayer && config.pretenderName ? config.pretenderName : `${chassis.name} of ${f.name.split(' ').pop()}`,
        awakening,
        awakeTurn,
        awake: awakening === 'awake',
        alive: true,
        respawnTurn: null,
        armyId: null,
      },
      artifactVault: [],
      pendingVampireRespawns: [],
      ascensionCountdown: null,
    };
  }

  // Ensure every province has searchedPaths & synchronized fort/wall HP (anchor tiles only for multi-tile structures!)
  for (const p of map.provinces) {
    ensureProvinceSearchMaps(p);
    if (p.spire && !isSecondaryStructureTile(p)) {
      const ownerNation = p.ownerId ? nations[p.ownerId] : null;
      const maxFort = getSpireMaxFortHp(p.spire, ownerNation);
      syncProvinceFortFields(p, maxFort, maxFort);
    } else if (isSecondaryStructureTile(p)) {
      syncProvinceFortFields(p, 0, 0);
    } else {
      syncProvinceFortFields(p, p.fortHp || 0, p.fortMaxHp || 0);
    }
  }

  // Compute Throne victory threshold smoothly (~50-55% of map Throne points for a 20-45 turn pace)
  let totalThronePts = 0;
  for (const p of map.provinces) {
    if (!isSecondaryStructureTile(p) && isThroneSpire(p.spire)) {
      totalThronePts += SPIRE_TYPES[p.spire]?.ascensionPoints || 1;
    }
  }
  const scaledTarget = Math.max(4, Math.round(totalThronePts * 0.52));
  const requiredThronePts = totalThronePts > 0 ? Math.max(1, Math.min(totalThronePts, scaledTarget)) : 4;
  const difficulty = ['casual', 'standard', 'ruthless'].includes(config.difficulty)
    ? config.difficulty
    : 'standard';

  const state = {
    version: 3,
    phase: 'planning',
    orders: [],
    seed,
    rngCounter: 1,
    turn: 1,
    seasonIndex: 0,
    mapPreset,
    difficulty,
    playerNationId: playerFactionId,
    requiredThronePts,
    totalThronePts,
    ascensionAlert: null,
    sandbox: false,
    autoClaimThrones: true,
    playerEliminated: false,
    gameOver: false,
    winner: null,
    winnerId: null,
    victoryReason: null,
    map,
    nations,
    armies: [],
    globalEnchantments: [],
    battleHistory: [],
    events: [],
    nextArmySeq: 1,
    nextBattleSeq: 1,
    nextEventSeq: 1,
  };

  // Spawn Turn-1 starting forces for every nation using authentic faction startingArmy!
  for (const f of allFactions) {
    const nation = state.nations[f.id];
    const troopDefs = (f.roster || []).map((id) => getUnitDef(id)).filter(Boolean);
    const cmdDefs = (f.commanders || []).map((id) => getUnitDef(id)).filter(Boolean);

    const startCmdId = f.startingArmy?.commanderId || cmdDefs[0]?.id || 'ind_captain';
    const startSquads = Array.isArray(f.startingArmy?.squads) && f.startingArmy.squads.length > 0
      ? f.startingArmy.squads.map((s) => ({ unitId: s.unitId, count: Math.max(2, Math.round(s.count * 1.85)) }))
      : troopDefs.slice(0, 2).map((u, idx) => ({ unitId: u.id, count: idx === 0 ? 22 : 12 }));

    // 1. Primary Expeditionary Army (epic starting war host ready to conquer neighbors on Turn 1!)
    createArmy(state, {
      nationId: f.id,
      provinceId: nation.capitalProvinceId,
      commanderUnitId: startCmdId,
      squads: startSquads,
      name: `1st Host of ${f.name.split(' ').pop()}`,
    });

    // 2. Starting Mage Commander (for Turn-1 Site Searching, Research, or battle magic!)
    const mageCmd =
      cmdDefs.find((u) => u.id !== startCmdId && Object.keys(u.paths || {}).length > 0) ||
      cmdDefs.find((u) => Object.keys(u.paths || {}).length > 0) ||
      cmdDefs[0];
    if (mageCmd) {
      const mage = createArmy(state, {
        nationId: f.id,
        provinceId: nation.capitalProvinceId,
        commanderUnitId: mageCmd.id,
        squads: [],
        name: `${mageCmd.name}`,
        stance: nation.isPlayer ? 'manual' : 'auto_search',
      });
      grantStartingGems(mage);
    }

    // 3. Awake Pretender God (if Awakening = Awake)
    const sacredUnit =
      (f.sacredUnitIds || []).map((id) => getUnitDef(id)).find((u) => u && !u.isCommander) ||
      troopDefs[0];
    if (nation.pretender.awake) {
      const pretSquads = sacredUnit ? [{ unitId: sacredUnit.id, count: (sacredUnit.costGold || 25) >= 45 ? 5 : 8 }] : [];
      const pretArmy = createArmy(state, {
        nationId: f.id,
        provinceId: nation.capitalProvinceId,
        commanderUnitId: nation.pretender.unitId,
        squads: pretSquads,
        name: nation.pretender.name,
      });
      grantStartingGems(pretArmy);
      nation.pretender.armyId = pretArmy.id;
    }
  }

  addEvent(
    state,
    'system',
    `The Age of Ash dawns! Claim ${requiredThronePts} Ascension Throne points or conquer the realm to ascend as the Pantokrator.`
  );

  setupWilds(state, config.wilds);
  updateVision(state);
  return state;
}

// ---------------------------------------------------------------------------
// Player / AI Order Mutations
// ---------------------------------------------------------------------------

/** `once` keeps an entry from coming round again on a repeating tile. */
export function queueRecruit(state, provinceId, unitId, count = 1, once = false) {
  const rawProv = state.map.provinces[provinceId];
  const prov = resolveStructureAnchor(state, rawProv) || rawProv;
  const ud = getUnitDef(unitId);
  if (!prov?.ownerId || !ud) return { ok: false, reason: 'No owned recruitment tile here' };
  const info = getTileRecruitInfo(state, prov.id, prov.ownerId);
  if (!info.canRecruit) {
    return { ok: false, reason: info.reason || 'Station an army or capture a settlement here to recruit' };
  }
  const nation = state.nations[prov.ownerId];
  if (nation?.isPlayer && !info.units.includes(unitId)) {
    return { ok: false, reason: `${ud.name} cannot be recruited at ${prov.name}` };
  }
  const safeCount = ud.isCommander ? 1 : Math.max(1, Math.min(999, Math.round(count)));
  if (!Array.isArray(prov.recruitQueue)) prov.recruitQueue = [];
  // Merge consecutive identical non-commander entries so repeated +1 / Shift+5 clicks keep the ledger tidy
  const tail = prov.recruitQueue[prov.recruitQueue.length - 1];
  const between = tail && getInstantMuster(state, prov.id).order?.some((o) => o.unitId !== unitId && o.seq > (tail.seq || 0));
  if (!ud.isCommander && tail && !between && tail.unitId === unitId && Boolean(tail.once) === Boolean(once)) {
    tail.count = Math.min(999, (tail.count || 1) + safeCount);
  } else {
    prov.recruitQueue.push({ unitId, count: safeCount, seq: nextOrderSeq(prov), ...(once && { once: true }) });
  }
  return { ok: true, anchorId: prov.id };
}

export function adjustRecruitItem(state, provinceId, index, delta) {
  const prov = resolveStructureAnchor(state, provinceId);
  const item = prov?.recruitQueue?.[index];
  if (!item) return { ok: false };
  const ud = getUnitDef(item.unitId);
  if (ud?.isCommander) {
    if (delta < 0) {
      prov.recruitQueue.splice(index, 1);
      return { ok: true, removed: true };
    }
    return { ok: true, count: 1 };
  }
  const next = Math.round((item.count || 1) + delta);
  if (next <= 0) {
    prov.recruitQueue.splice(index, 1);
    return { ok: true, removed: true };
  }
  item.count = Math.min(999, next);
  return { ok: true, count: item.count };
}

export function removeUnitsFromRecruitQueue(state, provinceId, unitId, count = 1) {
  const prov = resolveStructureAnchor(state, provinceId);
  if (!prov || !Array.isArray(prov.recruitQueue)) return { ok: false };
  let rem = Math.max(1, Math.round(count || 1));
  let changed = false;
  for (let i = prov.recruitQueue.length - 1; i >= 0 && rem > 0; i--) {
    const item = prov.recruitQueue[i];
    if (!item || item.unitId !== unitId) continue;
    const cur = Math.max(1, Math.round(item.count || 1));
    if (cur <= rem) {
      rem -= cur;
      prov.recruitQueue.splice(i, 1);
    } else {
      item.count = cur - rem;
      rem = 0;
    }
    changed = true;
  }
  return { ok: changed };
}

export function clearRecruitQueue(state, provinceId) {
  const prov = resolveStructureAnchor(state, provinceId);
  if (!prov) return { ok: false };
  prov.recruitQueue = [];
  return { ok: true };
}

/** A repeating tile sends every trained entry to the back of its queue, so it keeps raising the same mix. */
export function setRecruitLoop(state, provinceId, on) {
  const prov = resolveStructureAnchor(state, provinceId);
  if (!prov) return { ok: false };
  if (Boolean(prov.recruitLoop) === Boolean(on)) return { ok: true, loop: Boolean(on) };
  // Troops that already joined this turn are part of the mix too, and keep their place in it.
  const orders = listMusterOrders(state, prov.id).filter((o) => on || o.from === 'queue');
  const queue = prov.recruitQueue || [];
  prov.recruitQueue = orders.map((o) => (o.from === 'queue' ? { ...queue[o.at], count: o.count } : { unitId: o.unitId, count: o.count, seq: o.seq }));
  prov.recruitLoop = Boolean(on);
  return { ok: true, loop: prov.recruitLoop };
}

/** Order troops on a tile. Those that need no training join now while money and room last; the rest queue. */
export function orderUnits(state, provinceId, unitId, count = 1) {
  const prov = resolveStructureAnchor(state, provinceId);
  const ud = getUnitDef(unitId);
  if (!prov || !ud) return { ok: false, reason: 'No owned recruitment tile here' };
  const n = ud.isCommander ? 1 : Math.max(1, Math.round(count));
  const now = ud.instantMuster ? recruitNow(state, prov.id, unitId, n) : { ok: false };
  const joined = now.ok ? now.count : 0;
  const queue = prov.recruitLoop ? n : n - joined;
  const res = queue ? queueRecruit(state, prov.id, unitId, queue) : { ok: true };
  if (!res.ok && !joined) return res;
  return { ok: true, joined, queued: res.ok ? queue : 0, armyName: now.armyName, reason: now.reason };
}

/**
 * Undo `orderUnits`: queued troops first, then those that joined this turn.
 * `from` limits it to the 'queue' or to those that 'joined', and `at` to one entry of `listMusterOrders`.
 */
export function takeBackUnits(state, provinceId, unitId, count = 1, from = null, at = null) {
  const prov = resolveStructureAnchor(state, provinceId);
  if (!prov) return { ok: false };
  if (at != null && from === 'joined' && !prov.recruitLoop) return undoRecruitNow(state, prov.id, unitId, count, at);
  if (at != null && prov.recruitQueue?.[at]?.unitId === unitId) {
    const done = adjustRecruitItem(state, prov.id, at, -count);
    if (from === 'joined') undoRecruitNow(state, prov.id, unitId, count);
    return done;
  }
  const queued = (prov.recruitQueue || []).reduce((n, i) => n + (i.unitId === unitId ? i.count || 1 : 0), 0);
  // On a repeating list, troops that joined at once are also on the list, so both go.
  const drop = from === 'joined' && !prov.recruitLoop ? 0 : Math.min(queued, count);
  if (drop) removeUnitsFromRecruitQueue(state, prov.id, unitId, drop);
  const rest = from === 'queue' ? 0 : prov.recruitLoop ? count : count - drop;
  const undone = rest && getInstantMuster(state, prov.id).units[unitId]
    ? undoRecruitNow(state, prov.id, unitId, rest) : { ok: false };
  return { ok: Boolean(drop || undone.ok) };
}

export function removeRecruitItem(state, provinceId, index) {
  const prov = resolveStructureAnchor(state, provinceId);
  if (!prov?.recruitQueue?.[index]) return { ok: false };
  prov.recruitQueue.splice(index, 1);
  return { ok: true };
}

export function setRallyPoint(state, provinceId) {
  const prov = resolveStructureAnchor(state, provinceId);
  if (prov) {
    prov.rallyTargetProvinceId = null;
    prov.rallyTargetArmyId = null;
  }
  return { ok: false, reason: 'Rally lines removed — recruits muster directly to their recruitment tile or local garrison.' };
}

function cancelAutomatedMarch(state, army) {
  if (army.nationId !== state.playerNationId) return;
  if (army.stance === 'auto_expand' || army.stance === 'auto_search' || isLocalSearch(army.stance) || army.stance === 'preach') {
    army.stance = 'manual';
  }
}

export function setArmyIntercept(state, armyId, targetArmyId) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  const target = state.armies.find((a) => a.id === targetArmyId && a.alive);
  if (!army || !target) return { ok: false, reason: 'Host not found' };
  if (!isCommanded(army)) return { ok: false, reason: NO_COMMANDER };
  if (target.nationId === army.nationId) return { ok: false, reason: 'Cannot pursue a friendly host' };
  if (target.hidden || target.stance === 'hide') return { ok: false, reason: 'Enemy host is hidden and cannot be tracked' };
  if (army.nationId === state.playerNationId && !canSeeArmy(state, target)) return { ok: false, reason: 'Your scouts cannot see this host' };
  const caps = army.capabilities || getArmyCapabilities(army);
  const stops = plannerStops(state, army.nationId);
  const path = gridPath(state.map, army.provinceId, target.provinceId, { stops, caps }) ||
    gridPath(state.map, army.provinceId, target.provinceId, { caps });
  if (!path || path.length === 0) {
    return { ok: false, reason: 'No passable pursuit route to this enemy host.' };
  }
  cancelAutomatedMarch(state, army);
  dropStationaryOrders(state, army);
  army.interceptArmyId = target.id;
  army.hidden = false;
  army.movePath = path;
  army.targetProvinceId = target.provinceId;
  army.plannedTurnPath = turnPath(state.map, army, stops);
  army.autoExpandBlockedNotified = false;
  if (army.stance !== 'sneak') army.stance = 'manual';
  syncArmyDerivedFields(state, army);
  return { ok: true, targetName: target.name, path: path.slice() };
}

export function setArmyMove(state, armyId, targetProvinceId) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army) return { ok: false, reason: 'Army not found' };
  if (targetProvinceId === null || targetProvinceId === undefined || targetProvinceId === army.provinceId) {
    return clearArmyMove(state, armyId);
  }
  if (!isCommanded(army)) return { ok: false, reason: NO_COMMANDER };
  const caps = army.capabilities || getArmyCapabilities(army);
  const destTile = state.map.provinces[targetProvinceId];
  if (!destTile) return { ok: false, reason: 'Destination tile not found.' };
  if (typeof canEnterTile === 'function' && !canEnterTile(destTile, caps)) {
    if (army.nationId === state.playerNationId && tileSight(state, destTile.id) === UNSEEN) {
      return { ok: false, reason: 'No known way into that unexplored land.' };
    }
    if (destTile.terrain === 'river' || destTile.terrain === 'water') {
      return { ok: false, reason: `Impassable ${destTile.terrain === 'river' ? 'River' : 'Water'} — cross at a Stone Bridge or use Amphibious / Flying troops.` };
    }
    if (destTile.terrain === 'peak') {
      return { ok: false, reason: 'Impassable Mountain Peaks — march through a pass or use Mountaineer / Flying troops.' };
    }
    return { ok: false, reason: 'This terrain cannot be crossed by this host.' };
  }
  const stops = plannerStops(state, army.nationId);
  // A reachable highlighted destination takes priority over a cheaper route
  // that ends this turn in an intervening battle.
  const path = gridPath(state.map, army.provinceId, targetProvinceId, { stops, budget: army.movePoints, caps }) ??
    gridPath(state.map, army.provinceId, targetProvinceId, { stops, caps });
  if (!path || path.length === 0) return { ok: false, reason: 'No passable route — blocked by rivers, peaks, or impassable terrain.' };
  cancelAutomatedMarch(state, army);
  dropStationaryOrders(state, army);
  army.interceptArmyId = null;
  army.hidden = false;
  army.movePath = path;
  army.targetProvinceId = targetProvinceId;
  army.plannedTurnPath = turnPath(state.map, army, stops);
  army.autoExpandBlockedNotified = false;
  if (army.stance !== 'sneak') {
    army.stance = 'manual';
  }
  syncArmyDerivedFields(state, army);
  return { ok: true, path: path.slice(), plannedTurnPath: army.plannedTurnPath.slice() };
}

export function clearArmyMove(state, armyId) {
  const army = state.armies.find((a) => a.id === armyId);
  if (!army) return { ok: false };
  cancelAutomatedMarch(state, army);
  army.interceptArmyId = null;
  army.targetProvinceId = null;
  army.movePath = [];
  army.plannedTurnPath = [];
  return { ok: true, path: [] };
}

export function getAdjacentHostileFort(state, army) {
  if (!army || !army.alive) return null;
  const prov = state.map.provinces[army.provinceId];
  if (!prov) return null;
  const checked = new Set();
  for (const nId of prov.neighbors || []) {
    const nProv = resolveStructureAnchor(state, nId);
    if (!nProv || checked.has(nProv.id)) continue;
    checked.add(nProv.id);
    if (nProv.ownerId && nProv.ownerId !== army.nationId && (nProv.fortHp > 0 || isFortSpire(nProv.spire))) {
      return nProv;
    }
  }
  return null;
}

export function setArmyStance(state, armyId, stance) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army) return { ok: false };
  if (!isCommanded(army) && !['hold', 'guard', 'manual'].includes(stance)) return { ok: false, reason: NO_COMMANDER };
  if (stance === 'auto_search' || isLocalSearch(stance)) {
    const paths = getEffectiveCommanderPaths(army);
    const hasMagic = Object.values(paths).some((v) => v > 0);
    if (!hasMagic) {
      return { ok: false, message: 'Non-magical commanders cannot search for Magic Sites', reason: 'Non-mage cannot search' };
    }
    if (isLocalSearch(stance)) {
      const search = getSiteSearchStatus(state, armyId);
      if (!search.canSearch) return { ok: false, reason: search.reason };
    }
  }
  if (stance === 'preach') {
    const prof = getCommanderProfile(army);
    if (!prof.hasPriestInHost) {
      return { ok: false, reason: 'Only Priests, Sacred Clerics, or Pretender Gods can preach Dominion.' };
    }
  }
  if (stance === 'auto_research') {
    const paths = getEffectiveCommanderPaths(army);
    if (!Object.values(paths).some((v) => v > 0)) {
      return { ok: false, reason: 'Only Mages can perform Arcane Study.' };
    }
  }
  if (stance === 'siege' || stance === 'storm') {
    const fort = getAdjacentHostileFort(state, army);
    if (!fort) {
      return { ok: false, reason: `Move adjacent to a hostile fortified castle to ${stance === 'storm' ? 'Storm its walls' : 'Maintain Siege'}.` };
    }
    army.interceptArmyId = null;
    army.hidden = false;
    army.stance = stance;
    army.targetProvinceId = fort.id;
    army.movePath = [fort.id];
    army.plannedTurnPath = [fort.id];
    syncArmyDerivedFields(state, army);
    return { ok: true, fortName: fort.name };
  }
  army.stance = stance;
  army.hidden = stance === 'hide';
  army.autoExpandBlockedNotified = false;
  if (stance === 'hide' || stance === 'guard' || stance === 'auto_research' || stance === 'preach' || isLocalSearch(stance) || stance === 'hold') {
    army.interceptArmyId = null;
    army.targetProvinceId = null;
    army.movePath = [];
    army.plannedTurnPath = [];
  }
  syncArmyDerivedFields(state, army);
  return { ok: true };
}

export function setArmyFormation(state, armyId, formation) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army) return { ok: false };
  army.formation = formation;
  return { ok: true };
}

/** Battle orders a troop type can be given; anything else means it simply attacks. */
export const SQUAD_ORDERS = ['attack', 'hold', 'guard', 'rear'];

export function setSquadOrder(state, armyId, unitId, order) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army || !SQUAD_ORDERS.includes(order)) return { ok: false };
  const orders = { ...(army.squadOrders || {}) };
  if (order === 'attack') delete orders[unitId];
  else orders[unitId] = order;
  army.squadOrders = orders;
  return { ok: true };
}

/**
 * Where a troop type, or a leader, starts a battle: x from 0 (rear) to 1 (front), y from 0 to 1 across the line.
 * `who` is a unit id, 'cmd' for the commander or 'sub:<index>' for an attached leader. A null place means the default.
 */
export function setBattlePlace(state, armyId, who, place) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army) return { ok: false };
  const at = place && { x: clampUnit(place.x), y: clampUnit(place.y) };
  const leader = who === 'cmd' ? army : who.startsWith('sub:') ? army.subCommanders?.[Number(who.slice(4))] : null;
  if (leader) {
    if (at) leader.place = at;
    else delete leader.place;
    return { ok: true };
  }
  setPlanField(army, 'squadPlaces', who, at);
  return { ok: true };
}

function setPlanField(army, field, key, value) {
  const next = { ...(army[field] || {}) };
  if (value) next[key] = value;
  else delete next[key];
  army[field] = next;
}

/** The ground a group covers changes with its shape, so its place is fixed at the same time. */
export function setSquadShape(state, armyId, key, shape, place = null) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army || !GROUP_SHAPES.includes(shape)) return { ok: false };
  setPlanField(army, 'squadShapes', key, shape);
  if (place) setBattlePlace(state, armyId, key, place);
  return { ok: true };
}

/**
 * Splits `count` soldiers off a battle group into a new one with the same order and shape.
 * `places` gives where the remaining and the new group stand.
 */
export function splitSquadGroup(state, armyId, key, count, places = []) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  const groups = getBattleGroups(army);
  const group = groups.find((g) => g.key === key);
  if (!group || group.count < 2) return { ok: false, reason: 'A group needs at least two soldiers to split.' };
  const { unitId } = group;
  const taken = Math.max(1, Math.min(group.count - 1, Math.round(count) || 0));
  const total = groups.reduce((n, g) => (g.unitId === unitId ? n + g.count : n), 0);
  let n = 1;
  while (army.splits?.[`${unitId}#${n}`] !== undefined) n++;
  const newKey = `${unitId}#${n}`;
  army.splits = { ...(army.splits || {}), [newKey]: taken / total };
  if (key !== unitId) army.splits[key] = (group.count - taken) / total;
  for (const [field, value] of [['squadOrders', group.order], ['squadShapes', group.shape]]) {
    if (value) setPlanField(army, field, newKey, value);
  }
  if (places[0]) setBattlePlace(state, armyId, key, places[0]);
  if (places[1]) setBattlePlace(state, armyId, newKey, places[1]);
  return { ok: true, key: newKey };
}

/** Folds every split of a kind of troop back into one group. */
export function mergeSquadGroups(state, armyId, unitId) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army) return { ok: false };
  for (const key of splitKeys(army, unitId)) {
    for (const field of ['splits', 'squadPlaces', 'squadShapes', 'squadOrders']) setPlanField(army, field, key, null);
  }
  return { ok: true };
}

export function clearBattlePlaces(state, armyId) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army) return { ok: false };
  army.squadPlaces = {};
  army.squadShapes = {};
  army.splits = {};
  army.squadOrders = Object.fromEntries(Object.entries(army.squadOrders || {}).filter(([key]) => key === groupUnitId(key)));
  delete army.place;
  for (const sub of army.subCommanders || []) delete sub.place;
  return { ok: true };
}

const clampUnit = (n) => Math.max(0, Math.min(1, Number(n) || 0));

export function setCommanderDoctrine(state, armyId, doctrine, customScript = null, gemBudget = null, subIndex = -1) {
  const host = state.armies.find((a) => a.id === armyId && a.alive);
  const army = subIndex >= 0 ? host?.subCommanders?.[subIndex] : host;
  if (!army) return { ok: false };
  if (doctrine) army.doctrine = doctrine;
  if (Array.isArray(customScript)) army.customScript = customScript.slice(0, 5);
  if (typeof gemBudget === 'number') army.gemBudget = Math.max(0, Math.min(20, Math.round(gemBudget)));
  return { ok: true };
}

export function mergeArmiesInProvince(state, provinceId, nationId, options = {}) {
  if (!canMergeArmiesInProvince(state, provinceId, nationId, options)) {
    return { ok: false, reason: 'Need at least 2 mergeable armies on this tile' };
  }
  const excludeSet = options?.excludeArmyIds ? new Set(options.excludeArmyIds) : null;
  const preserveSpecialists = Boolean(options?.preserveSpecialists);
  const locals = state.armies.filter((a) => {
    if (!a.alive || a.provinceId !== provinceId || a.nationId !== nationId) return false;
    if (excludeSet && excludeSet.has(a.id)) return false;
    if (preserveSpecialists && isProtectedSpecialistArmy(a)) return false;
    return true;
  });

  const rank = a => a.isPretender ? Infinity : a.id === options.preferredArmyId ? Number.MAX_SAFE_INTEGER :
    isLeaderless(a) ? a.power - 1e6 : a.power;
  locals.sort((a, b) => rank(b) - rank(a));
  const host = locals[0];
  if (state.phase === 'planning' && nationId === state.playerNationId) {
    return queueOrder(state, {
      kind: 'merge', nationId, tile: provinceId, army: host.id, participants: locals.map(a => a.id),
      source: options.preferredArmyId ?? host.id, label: `Merge troops · ${state.map.provinces[provinceId].name}`,
    });
  }
  if (!Array.isArray(host.subCommanders)) host.subCommanders = [];

  const squadMap = new Map();
  for (const sq of host.squads || []) {
    squadMap.set(sq.unitId, (squadMap.get(sq.unitId) || 0) + sq.count);
  }

  let mergedCount = 0;
  for (let i = 1; i < locals.length; i++) {
    const other = locals[i];
    if (other.isPretender) continue; // Never absorb a Pretender into another host

    for (const sq of other.squads || []) {
      if (!squadMap.has(sq.unitId)) copyUnitPlan(other, host, sq.unitId);
      squadMap.set(sq.unitId, (squadMap.get(sq.unitId) || 0) + sq.count);
    }

    // Absorb any attached sub-commanders from the secondary host
    for (const sub of other.subCommanders || []) {
      host.subCommanders.push({
        ...sub,
        items: normalizeEquipmentItems(sub.items),
        gems: cloneGems(sub.gems),
        customScript: Array.isArray(sub.customScript) ? sub.customScript.slice(0, 5) : [],
        actedThisTurn: Boolean(sub.actedThisTurn),
      });
    }

    // Attach the secondary commander as an active sub-commander unless it has none
    const cd = getUnitDef(other.commanderUnitId);
    if (!isLeaderless(other) && other.commanderUnitId) {
      host.subCommanders.push({
        unitId: other.commanderUnitId,
        name: other.name || cd?.name || 'Commander',
        hp: other.commanderHp || getCommanderMaxHp(other.commanderUnitId, other.items),
        maxHp: getCommanderMaxHp(other.commanderUnitId, other.items),
        items: normalizeEquipmentItems(other.items),
        gems: cloneGems(other.gems),
        keepStocked: Boolean(other.keepStocked),
        doctrine: other.doctrine || 'balanced',
        customScript: Array.isArray(other.customScript) ? other.customScript.slice(0, 5) : [],
        gemBudget: typeof other.gemBudget === 'number' ? other.gemBudget : 3,
        actedThisTurn: Boolean(other.actedThisTurn),
        ...(other.place && { place: { ...other.place } }),
      });
    } else {
      pourGems(other.gems, (host.gems ??= {}));
    }

    // Remap any standing rally lines targeting the merged army onto the new combined War Host!
    for (const p of state.map.provinces) {
      if (p.rallyTargetArmyId === other.id) {
        p.rallyTargetArmyId = host.id;
        p.rallyTargetProvinceId = host.provinceId;
      }
    }

    other.squads = [];
    other.subCommanders = [];
    other.gems = {};
    other.alive = false;
    mergedCount++;
  }

  if (mergedCount === 0) {
    return { ok: false, reason: 'No secondary armies could be merged' };
  }

  host.squads = [];
  for (const [unitId, count] of squadMap.entries()) {
    if (count > 0) host.squads.push({ unitId, count });
  }
  state.armies = state.armies.filter((a) => a.alive);
  syncArmyDerivedFields(state, host);
  return { ok: true, hostArmyId: host.id, mergedCount };
}

export function splitArmy(state, armyId, squadTransfers = [], subCommanderIndex = null) {
  const source = state.armies.find((a) => a.id === armyId && a.alive);
  if (!source) return { ok: false, reason: 'Army not found', error: 'Army not found' };
  const nation = state.nations[source.nationId];

  const hasSubTransfer =
    Number.isInteger(subCommanderIndex) &&
    subCommanderIndex >= 0 &&
    subCommanderIndex < (source.subCommanders || []).length;

  if (!hasSubTransfer) return { ok: false, reason: NEEDS_LEADER, error: NEEDS_LEADER };

  // Preview transferred squads BEFORE mutating source so failed splits leave state untouched!
  const transferList = Array.isArray(squadTransfers) ? squadTransfers : [];
  const plannedMoves = []; // { sqIdx, unitId, amt }

  for (const tr of transferList) {
    const sqIdx = source.squads.findIndex((s) => s.unitId === tr.unitId);
    if (sqIdx === -1) continue;
    const sq = source.squads[sqIdx];
    if (!sq || sq.count <= 0) continue;
    const amt = Math.min(sq.count, Math.max(0, Math.round(tr.count || 0)));
    if (amt > 0) plannedMoves.push({ sqIdx, unitId: sq.unitId, amt });
  }

  if (state.phase === 'planning' && nation.id === state.playerNationId) {
    return queueOrder(state, {
      kind: 'split', nationId: nation.id, army: source.id, participants: [source.id],
      transfers: transferList.map(({unitId, count}) => ({unitId, count})), subCommanderIndex,
      label: `Split · ${source.name}`,
    });
  }

  const transferred = [];
  for (const pm of plannedMoves) {
    const sq = source.squads[pm.sqIdx];
    if (!sq) continue;
    const actual = Math.min(sq.count, pm.amt);
    if (actual > 0) {
      sq.count -= actual;
      transferred.push({ unitId: pm.unitId, count: actual });
    }
  }
  source.squads = source.squads.filter((s) => s.count > 0);

  const [sub] = source.subCommanders.splice(subCommanderIndex, 1);
  syncArmyDerivedFields(state, source);
  const newArmy = createArmy(state, {
    nationId: source.nationId,
    provinceId: source.provinceId,
    commanderUnitId: sub.unitId,
    squads: transferred,
    formation: source.formation,
    name: sub.name || getUnitDef(sub.unitId)?.name || 'Detachment',
    doctrine: sub.doctrine || source.doctrine || 'balanced',
    customScript: Array.isArray(sub.customScript) ? sub.customScript.slice(0, 5) : [],
    gemBudget: typeof sub.gemBudget === 'number' ? sub.gemBudget : 3,
    items: normalizeEquipmentItems(sub.items),
    gems: sub.gems,
    keepStocked: sub.keepStocked,
    actedThisTurn: Boolean(sub.actedThisTurn),
  });
  if (typeof sub.hp === 'number' && sub.hp > 0) {
    newArmy.commanderHp = Math.min(getCommanderMaxHp(newArmy.commanderUnitId, newArmy.items), Math.round(sub.hp));
  }
  syncArmyDerivedFields(state, newArmy);

  return { ok: true, newArmyId: newArmy.id, costGold: 0 };
}

/**
 * Instant, free (0 Gold) troop transfer between two co-located friendly armies/commanders
 * (including tile garrison hosts) during planning.
 */
export function transferTroopsBetweenArmies(state, fromArmyId, toArmyId, unitId, count = 1) {
  if (!state || !fromArmyId || !toArmyId || fromArmyId === toArmyId) {
    return { ok: false, reason: 'Select a different destination commander or garrison.' };
  }
  const from = state.armies.find((a) => a.id === fromArmyId && a.alive);
  const to = state.armies.find((a) => a.id === toArmyId && a.alive);
  if (!from || !to) return { ok: false, reason: 'Army not found.' };
  if (from.nationId !== to.nationId) return { ok: false, reason: 'Can only transfer between allied hosts.' };

  const fromProv = state.map.provinces[from.provinceId];
  const structIds = fromProv ? new Set(resolveStructureTiles(state, fromProv).map((t) => t.id)) : new Set([from.provinceId]);
  if (!structIds.has(to.provinceId)) {
    return { ok: false, reason: 'Hosts must be stationed on the same tile to transfer troops.' };
  }

  let movedTotal = 0;
  if (unitId === 'ALL') {
    for (const sq of from.squads || []) {
      if (!sq || sq.count <= 0) continue;
      const existing = to.squads.find((s) => s.unitId === sq.unitId);
      if (existing) existing.count += sq.count;
      else to.squads.push({ unitId: sq.unitId, count: sq.count });
      movedTotal += sq.count;
    }
    from.squads = [];
  } else {
    const sqIdx = (from.squads || []).findIndex((s) => s.unitId === unitId && s.count > 0);
    if (sqIdx === -1) return { ok: false, reason: 'Squad not found in source host.' };
    const sq = from.squads[sqIdx];
    const req = count === 'all' || count === Infinity ? sq.count : Math.max(1, Math.round(Number(count) || 1));
    const amt = Math.min(sq.count, req);
    if (amt <= 0) return { ok: false, reason: 'No troops to transfer.' };
    sq.count -= amt;
    if (sq.count <= 0) from.squads.splice(sqIdx, 1);
    const existing = to.squads.find((s) => s.unitId === unitId);
    if (existing) existing.count += amt;
    else to.squads.push({ unitId, count: amt });
    movedTotal = amt;
  }

  if (movedTotal <= 0) return { ok: false, reason: 'No troops to transfer.' };

  // Clean up an empty garrison host so no empty host lingers on the tile
  const sourceDissolved = dissolveIfEmpty(state, from, to);
  syncArmyDerivedFields(state, to);

  return { ok: true, moved: movedTotal, fromArmyId: from.id, toArmyId: to.id, sourceDissolved };
}

/**
 * Instant, free (0 Gold) transfer of an attached sub-commander between co-located hosts.
 */
export function transferSubCommanderBetweenArmies(state, fromArmyId, toArmyId, subCommanderIndex) {
  if (!state || !fromArmyId || !toArmyId || fromArmyId === toArmyId) {
    return { ok: false, reason: 'Select a different destination commander.' };
  }
  const from = state.armies.find((a) => a.id === fromArmyId && a.alive);
  const to = state.armies.find((a) => a.id === toArmyId && a.alive);
  if (!from || !to || from.nationId !== to.nationId) return { ok: false, reason: 'Invalid armies.' };
  const fromProv = state.map.provinces[from.provinceId];
  const structIds = fromProv ? new Set(resolveStructureTiles(state, fromProv).map((t) => t.id)) : new Set([from.provinceId]);
  if (!structIds.has(to.provinceId)) return { ok: false, reason: 'Commanders must be on the same tile.' };
  if (isLeaderless(to)) return { ok: false, reason: 'A commander can only join another commander.' };
  if (!Number.isInteger(subCommanderIndex) || subCommanderIndex < 0 || subCommanderIndex >= (from.subCommanders || []).length) {
    return { ok: false, reason: 'Sub-commander not found.' };
  }
  const [sub] = from.subCommanders.splice(subCommanderIndex, 1);
  to.subCommanders.push(sub);
  if (!dissolveIfEmpty(state, from, to) && !isCommanded(from)) haltTroops(from);
  syncArmyDerivedFields(state, to);
  return { ok: true, name: sub.name || getUnitDef(sub.unitId)?.name || 'Commander' };
}

/**
 * Instant, free (0 Gold) transfer of troops from a friendly commander into the owned tile's Garrison.
 * Reuses an existing garrison on the tile or establishes one immediately.
 */
export function transferTroopsToGarrison(state, fromArmyId, unitId, count = 1) {
  const from = state.armies.find((a) => a.id === fromArmyId && a.alive);
  if (!from) return { ok: false, reason: 'Army not found.' };
  const prov = state.map.provinces[from.provinceId];
  if (!prov || prov.ownerId !== from.nationId) {
    return { ok: false, reason: 'You can only garrison troops on territory you own.' };
  }
  if (isGarrisonArmy(from)) {
    return { ok: false, reason: 'Already part of the tile garrison.' };
  }

  const standing = findTileGarrisonArmy(state, prov.id, from.nationId);
  const moving = (from.squads || []).some((s) => (unitId === 'ALL' || s.unitId === unitId) && s.count > 0);
  if (!standing && !moving) return { ok: false, reason: 'No troops to garrison.' };
  const garrison = standing || ensureGarrison(state, prov, from.nationId);
  const created = !standing;

  const res = transferTroopsBetweenArmies(state, from.id, garrison.id, unitId, count);
  if (!res.ok && created) {
    garrison.alive = false;
  }
  return { ...res, garrisonArmy: garrison, garrisonId: garrison.id, created };
}

/** Gives an attached commander an army of their own on the same tile, with the chosen troops. */
export function detachTroopsFree(state, fromArmyId, squadTransfers = [], subCommanderIndex = null) {
  const source = state.armies.find((a) => a.id === fromArmyId && a.alive);
  if (!source) return { ok: false, reason: 'Army not found.' };

  const hasSubTransfer =
    Number.isInteger(subCommanderIndex) &&
    subCommanderIndex >= 0 &&
    subCommanderIndex < (source.subCommanders || []).length;
  if (!hasSubTransfer) return { ok: false, reason: NEEDS_LEADER };

  const transferList = Array.isArray(squadTransfers) ? squadTransfers : [];
  const plannedMoves = [];

  for (const tr of transferList) {
    const sqIdx = source.squads.findIndex((s) => s.unitId === tr.unitId);
    if (sqIdx === -1) continue;
    const sq = source.squads[sqIdx];
    if (!sq || sq.count <= 0) continue;
    const req = tr.count === 'all' || tr.count === Infinity ? sq.count : Math.max(0, Math.round(Number(tr.count) || 0));
    const amt = Math.min(sq.count, req);
    if (amt > 0) plannedMoves.push({ sqIdx, unitId: sq.unitId, amt });
  }

  const transferred = [];
  for (const pm of plannedMoves) {
    const sq = source.squads[pm.sqIdx];
    if (!sq) continue;
    const actual = Math.min(sq.count, pm.amt);
    if (actual > 0) {
      sq.count -= actual;
      transferred.push({ unitId: pm.unitId, count: actual });
    }
  }
  source.squads = source.squads.filter((s) => s.count > 0);

  const [sub] = source.subCommanders.splice(subCommanderIndex, 1);
  const newArmy = createArmy(state, {
    nationId: source.nationId,
    provinceId: source.provinceId,
    commanderUnitId: sub.unitId,
    squads: transferred,
    formation: source.formation,
    name: sub.name || getUnitDef(sub.unitId)?.name || 'Detachment',
    doctrine: sub.doctrine || source.doctrine || 'balanced',
    customScript: Array.isArray(sub.customScript) ? sub.customScript.slice(0, 5) : [],
    gemBudget: typeof sub.gemBudget === 'number' ? sub.gemBudget : 3,
    items: normalizeEquipmentItems(sub.items),
    gems: sub.gems,
    keepStocked: sub.keepStocked,
    actedThisTurn: Boolean(sub.actedThisTurn),
  });
  if (typeof sub.hp === 'number' && sub.hp > 0) {
    newArmy.commanderHp = Math.min(getCommanderMaxHp(newArmy.commanderUnitId, newArmy.items), Math.round(sub.hp));
  }
  if (sub.place) newArmy.place = { ...sub.place };

  for (const { unitId } of transferred) copyUnitPlan(source, newArmy, unitId);

  const sourceDissolved = dissolveIfEmpty(state, source, newArmy);
  syncArmyDerivedFields(state, newArmy);

  return { ok: true, newArmy, newArmyId: newArmy.id, costGold: 0, sourceDissolved };
}

/** Work that keeps a host where it stands, so it and a march cancel each other. */
const STATIONARY_ORDERS = new Set(['construct', 'build_shrine']);

function dropStationaryOrders(state, army) {
  if (state.phase !== 'planning') return;
  state.orders = state.orders.filter((o) => o.army !== army.id || !STATIONARY_ORDERS.has(o.kind));
}

function queueOrder(state, order) {
  const nation = state.nations[order.nationId];
  const others = state.orders.filter(item => item.nationId === nation.id);
  const reserved = key => others.reduce((sum, item) => sum + (item[key] || 0), 0);
  if (order.gold && (nation.gold < reserved('gold') + order.gold || nation.iron < reserved('iron') + (order.iron || 0))) {
    return { ok: false, reason: 'Treasury reserved for other orders.' };
  }
  if (order.path) {
    const gems = others.reduce((n, item) => n + (item.path === order.path ? item.gems : 0), 0);
    if (nation.gems[order.path] < gems + order.gems) return { ok: false, reason: 'Gems reserved for other orders.' };
  }
  if (order.participants && others.some(o => o.participants?.some(id => order.participants.includes(id)))) {
    return { ok: false, reason: 'Cancel the existing split or merge first.' };
  }
  if (others.some(item => (
    (order.kind === 'construct' && (item.kind === 'construct' || item.kind === 'build' || item.kind === 'build_shrine') && (item.tile === order.tile || item.army === order.army)) ||
    (item.kind === order.kind && (
      (order.kind === 'build' || order.kind === 'claim' || order.kind === 'build_shrine') ? item.tile === order.tile :
      (order.kind === 'sanctify_host') ? item.army === order.army :
      order.kind === 'ritual' && item.spell === order.spell && SPELLS_BY_ID[order.spell].kind === 'global'
    ))
  ))) return { ok: false, reason: 'Already ordered for this turn.' };
  state.orders.push(order);
  if (STATIONARY_ORDERS.has(order.kind)) clearArmyMove(state, order.army);
  return { ok: true, queued: true, message: `${order.label} planned for End Turn` };
}

export function cancelOrder(state, index) {
  if (state.phase !== 'planning' || state.orders[index]?.nationId !== state.playerNationId) return false;
  state.orders.splice(index, 1);
  return true;
}

function* resolveOrders(state, turnReport, turnBattles, siegedThisTurn) {
  // Equip before forging anything new or reorganizing the commanders involved.
  const orders = state.orders.splice(0);
  for (const o of orders) {
    if (o.kind !== 'gear') continue;
    state.nations[o.nationId].artifactVault = o.vault;
    for (const army of state.armies) if (o.items[army.id]) applyGear(state, army, o.items[army.id]);
  }
  for (const o of orders) {
    if (o.kind === 'gear') continue;
    let res;
    if (o.kind === 'split') {
      res = splitArmy(state, o.army, o.transfers, o.subCommanderIndex);
    } else if (o.kind === 'merge') {
      const source = state.armies.find(a => a.id === o.source);
      res = mergeArmiesInProvince(state, o.tile, o.nationId, {
        preferredArmyId: o.army, excludeArmyIds: state.armies.filter(a => !o.participants.includes(a.id)).map(a => a.id),
      });
      if (res.ok && source?.targetProvinceId != null && res.hostArmyId !== source.id) {
        setArmyMove(state, res.hostArmyId, source.targetProvinceId);
      }
    } else if (o.kind === 'claim') {
      res = claimThrone(state, o.tile, o.army);
      if (res.ok) turnReport.throneEvents.push({ nationId: o.nationId, provinceId: o.tile, thronePts: res.thronePts });
    } else if (o.kind === 'build') res = buildCitadel(state, o.tile, o.nationId);
    else if (o.kind === 'construct') res = constructStructure(state, o.army, o.structureKind, o.tile);
    else if (o.kind === 'build_shrine') res = consecrateShrine(state, o.tile, o.army);
    else if (o.kind === 'sanctify_host') res = sanctifyHost(state, o.army);
    else if (o.kind === 'forge') res = forgeArtifact(state, o.nationId, o.artifact);
    else if (o.kind === 'ritual') {
      res = yield* castRitual(state, o.nationId, o.spell, o.tile, o.army, { turnReport, siegedThisTurn });
      if (res.battle) turnBattles.push(res.battle);
    }
    if (!res?.ok) addEvent(state, 'system', `${o.label} failed: ${res?.reason || 'Invalid order'}`, { nationId: o.nationId });
  }
}

const SHRINE_GOLD_COST = 120;
const SANCTIFY_GOLD_COST = 25;

export function sanctifyHost(state, armyId) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army) return { ok: false, reason: 'Army not found' };
  const nation = state.nations[army.nationId];
  const prof = getCommanderProfile(army);
  if (!prof.hasPriestInHost) return { ok: false, reason: 'Requires a Priest, Cleric, or Pretender in this host.' };
  if ((nation?.gold || 0) < SANCTIFY_GOLD_COST) return { ok: false, reason: `Requires ${SANCTIFY_GOLD_COST} Gold.` };

  if (state.phase === 'planning') {
    return queueOrder(state, {
      kind: 'sanctify_host',
      nationId: army.nationId,
      army: army.id,
      tile: army.provinceId,
      gold: SANCTIFY_GOLD_COST,
      label: `Sanctify Host · ${army.name}`,
    });
  }

  nation.gold = Math.max(0, nation.gold - SANCTIFY_GOLD_COST);
  army.commanderHp = army.commanderMaxHp || getCommanderMaxHp(army.commanderUnitId, army.items);
  for (const sub of army.subCommanders || []) {
    sub.hp = sub.maxHp || getCommanderMaxHp(sub.unitId, sub.items);
  }
  army.sanctifiedTurns = 2;
  const prov = state.map.provinces[army.provinceId];
  if (prov) {
    prov.corpses = 0;
    const maxDom = (nation.dominionStrength || 5) + 1;
    prov.dominion[nation.id] = Math.min(maxDom, (prov.dominion[nation.id] || 0) + 1);
  }
  addEvent(
    state,
    'magic',
    `${army.name} consecrates the host (+1 Att, +2 Morale, +1 MR & Bless for 2 turns, wounds healed, corpses purged)!`,
    { provinceId: army.provinceId, nationId: nation.id, armyId: army.id }
  );
  return { ok: true };
}

export function consecrateShrine(state, provinceId, armyId) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army) return { ok: false, reason: 'Army not found' };
  const prov = state.map.provinces[provinceId ?? army.provinceId];
  const nation = state.nations[army.nationId];
  const prof = getCommanderProfile(army);
  if (!prof.hasPriestInHost) return { ok: false, reason: 'Requires a Priest, Cleric, or Pretender to consecrate a shrine.' };
  if (!prov || prov.ownerId !== army.nationId) return { ok: false, reason: 'Stand on an owned tile to consecrate a shrine.' };
  if (prov.poi || prov.spire) return { ok: false, reason: 'Consecrate a shrine on an open owned tile.' };
  if ((nation?.gold || 0) < SHRINE_GOLD_COST) return { ok: false, reason: `Requires ${SHRINE_GOLD_COST} Gold.` };

  if (state.phase === 'planning') {
    return queueOrder(state, {
      kind: 'build_shrine',
      nationId: army.nationId,
      army: army.id,
      tile: prov.id,
      gold: SHRINE_GOLD_COST,
      label: `Consecrate Shrine · ${prov.name}`,
    });
  }

  nation.gold = Math.max(0, nation.gold - SHRINE_GOLD_COST);
  prov.poi = 'temple_shrine';
  prov.goldIncome = (prov.goldIncome || 0) + (POI_TYPES.temple_shrine?.goldBonus || 18);
  prov.dominion[nation.id] = Math.min((nation.dominionStrength || 5) + 1, (prov.dominion[nation.id] || 0) + 2);
  addEvent(
    state,
    'magic',
    `${army.name} consecrates a Sacred Shrine in ${prov.name} (+18g/t, +1 Dominion candle/t, sacred muster unlocked)!`,
    { provinceId: prov.id, nationId: nation.id, armyId: army.id }
  );
  return { ok: true };
}

export const CONSTRUCTION_OPTIONS = [
  {
    id: 'watchtower',
    name: 'Watchtower',
    gold: 80,
    iron: 15,
    desc: '1×1 stone frontier lookout (+150 Wall HP, +6g/t, secures chokepoints)',
  },
  {
    id: 'citadel',
    name: 'Fortress Citadel',
    gold: 220,
    iron: 50,
    desc: 'Fortified castle (450 Wall HP, full national roster & commanders, +35g/t, +10i/t)',
  },
  {
    id: 'temple_shrine',
    name: 'Temple Shrine',
    gold: 120,
    iron: 0,
    desc: 'Consecrated shrine (+18g/t, +1 Dominion candle/t, sacred muster)',
  },
];

/** A building's name, description and what it costs this commander. */
export function getConstructionQuote(state, army, kind) {
  const option = CONSTRUCTION_OPTIONS.find((c) => c.id === kind);
  if (!option) return null;
  if (kind === 'citadel') return { ...option, ...getCitadelCost(state, army.nationId) };
  if (kind === 'temple_shrine') return { ...option, gold: getCommanderProfile(army).hasPriestInHost ? 120 : 150 };
  return option;
}

export function constructStructure(state, armyId, structureKind = 'citadel', provinceId = null) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army || (isLeaderless(army) && !army.subCommanders?.length)) {
    return { ok: false, reason: 'Requires an active Commander to supervise construction.' };
  }
  const nation = state.nations[army.nationId];
  const tileId = provinceId ?? army.provinceId;
  const prov = state.map.provinces[tileId];
  if (!prov || !nation) return { ok: false, reason: 'Invalid construction site.' };
  if (prov.ownerId !== nation.id) return { ok: false, reason: 'Commander must stand on an owned tile to construct.' };
  if (!prov.passable || prov.isBridge || prov.terrain === 'river' || prov.terrain === 'water' || prov.terrain === 'peak') {
    return { ok: false, reason: 'Cannot construct on bridges, rivers, water, or impassable peaks.' };
  }

  const prof = getCommanderProfile(army);
  const opt = CONSTRUCTION_OPTIONS.find((c) => c.id === structureKind);
  if (!opt) return { ok: false, reason: 'Unknown structure type.' };

  if (structureKind === 'citadel') {
    if (isFortSpire(prov.spire) || isThroneSpire(prov.spire)) {
      return { ok: false, reason: 'A fortress or Throne already stands on this tile.' };
    }
    const { gold: gCost, iron: iCost } = getCitadelCost(state, nation.id);
    if (nation.gold < gCost || nation.iron < iCost) {
      return { ok: false, reason: `Requires ${gCost} Gold & ${iCost} Iron.` };
    }
    if (state.phase === 'planning') {
      return queueOrder(state, {
        kind: 'construct',
        structureKind: 'citadel',
        nationId: nation.id,
        army: army.id,
        tile: prov.id,
        gold: gCost,
        iron: iCost,
        label: `Construct Citadel · ${prov.name}`,
      });
    }
    nation.gold -= gCost;
    nation.iron -= iCost;
    const citadelDef = SPIRE_TYPES.citadel;
    prov.poi = prov.spire = 'citadel';
    prov.isStructureAnchor = true;
    prov.structureW = prov.structureW || 1;
    prov.structureH = prov.structureH || 1;
    prov.structureTiles = prov.structureTiles?.length ? prov.structureTiles : [prov.id];
    const maxFort = getSpireMaxFortHp('citadel', nation);
    syncProvinceFortFields(prov, maxFort, maxFort);
    prov.goldIncome = (prov.goldIncome || 0) + (citadelDef?.goldBonus || 35);
    prov.ironIncome = (prov.ironIncome || 0) + (citadelDef?.ironBonus || 10);
    prov.siegeTurns = 0;
    addEvent(
      state,
      'economy',
      `${army.name} raises a Fortress Citadel in ${prov.name} (${maxFort} Wall HP, +${citadelDef?.goldBonus || 35}g, +${citadelDef?.ironBonus || 10}i).`,
      { provinceId: prov.id, nationId: nation.id, armyId: army.id }
    );
    return { ok: true, maxWallHp: maxFort };
  }

  if (structureKind === 'watchtower') {
    if (prov.poi || prov.spire) return { ok: false, reason: 'Construct a Watchtower on an open owned tile.' };
    if (nation.gold < opt.gold || nation.iron < opt.iron) {
      return { ok: false, reason: `Requires ${opt.gold} Gold & ${opt.iron} Iron.` };
    }
    if (state.phase === 'planning') {
      return queueOrder(state, {
        kind: 'construct',
        structureKind: 'watchtower',
        nationId: nation.id,
        army: army.id,
        tile: prov.id,
        gold: opt.gold,
        iron: opt.iron,
        label: `Construct Watchtower · ${prov.name}`,
      });
    }
    nation.gold -= opt.gold;
    nation.iron -= opt.iron;
    prov.poi = 'watchtower';
    prov.isStructureAnchor = true;
    prov.structureW = prov.structureW || 1;
    prov.structureH = prov.structureH || 1;
    prov.structureTiles = prov.structureTiles?.length ? prov.structureTiles : [prov.id];
    syncProvinceFortFields(prov, 150, 150);
    prov.goldIncome = (prov.goldIncome || 0) + 6;
    prov.siegeTurns = 0;
    addEvent(
      state,
      'economy',
      `${army.name} erects a stone Watchtower in ${prov.name} (150 Wall HP, +6g/t).`,
      { provinceId: prov.id, nationId: nation.id, armyId: army.id }
    );
    return { ok: true, maxWallHp: 150 };
  }

  if (structureKind === 'temple_shrine') {
    if (prov.poi || prov.spire) return { ok: false, reason: 'Construct a Temple Shrine on an open owned tile.' };
    const goldCost = prof.hasPriestInHost ? 120 : 150;
    if (nation.gold < goldCost) {
      return { ok: false, reason: `Requires ${goldCost} Gold.` };
    }
    if (state.phase === 'planning') {
      return queueOrder(state, {
        kind: 'construct',
        structureKind: 'temple_shrine',
        nationId: nation.id,
        army: army.id,
        tile: prov.id,
        gold: goldCost,
        iron: 0,
        label: `Construct Temple Shrine · ${prov.name}`,
      });
    }
    nation.gold -= goldCost;
    prov.poi = 'temple_shrine';
    prov.isStructureAnchor = true;
    prov.structureW = prov.structureW || 1;
    prov.structureH = prov.structureH || 1;
    prov.structureTiles = prov.structureTiles?.length ? prov.structureTiles : [prov.id];
    prov.goldIncome = (prov.goldIncome || 0) + (POI_TYPES.temple_shrine?.goldBonus || 18);
    prov.dominion[nation.id] = Math.min((nation.dominionStrength || 5) + 1, (prov.dominion[nation.id] || 0) + 2);
    addEvent(
      state,
      'magic',
      `${army.name} raises a Consecrated Temple Shrine in ${prov.name} (+18g/t, +1 Dominion candle/t, sacred muster unlocked)!`,
      { provinceId: prov.id, nationId: nation.id, armyId: army.id }
    );
    return { ok: true };
  }

  return { ok: false, reason: 'Unsupported structure.' };
}

export function buildCitadel(state, provinceId, nationId) {
  const nation = state.nations[nationId];
  const localCmd = state.armies.find((a) => a.alive && isCommanded(a) && a.nationId === nationId && a.provinceId === provinceId);
  if (nation?.isPlayer) {
    if (!localCmd) return { ok: false, reason: 'Move a Commander onto this tile to construct a Fortress Citadel.' };
    return constructStructure(state, localCmd.id, 'citadel', provinceId);
  }
  const prov = state.map.provinces[provinceId];
  if (!prov || !nation || prov.ownerId !== nationId) return { ok: false, reason: 'Tile not owned' };
  if (prov.poi || prov.spire) return { ok: false, reason: 'Build on an empty owned tile.' };
  const { gold: gCost, iron: iCost } = getCitadelCost(state, nationId);
  if (nation.gold < gCost || nation.iron < iCost) {
    return { ok: false, reason: `Requires ${gCost} Gold & ${iCost} Iron` };
  }
  nation.gold -= gCost;
  nation.iron -= iCost;
  const citadelDef = SPIRE_TYPES.citadel;
  prov.poi = prov.spire = 'citadel';
  const maxFort = getSpireMaxFortHp('citadel', nation);
  syncProvinceFortFields(prov, maxFort, maxFort);
  prov.goldIncome = (prov.goldIncome || 0) + (citadelDef?.goldBonus || 35);
  prov.ironIncome = (prov.ironIncome || 0) + (citadelDef?.ironBonus || 10);
  prov.siegeTurns = 0;

  addEvent(state, 'economy', `${nation.name} raises a Citadel in ${prov.name} (${maxFort} Wall HP, +${citadelDef?.goldBonus || 35}g, +${citadelDef?.ironBonus || 10}i).`, { provinceId, nationId });
  return { ok: true, maxWallHp: maxFort };
}

export function claimThrone(state, provinceId, armyId = null) {
  const rawProv = state.map.provinces[provinceId];
  const prov = resolveStructureAnchor(state, rawProv) || rawProv;
  if (!prov || !isThroneSpire(prov.spire)) return { ok: false, reason: 'No Ascension Throne here' };
  const structIds = new Set(resolveStructureTiles(state, prov).map((t) => t.id));

  const claimantArmy = armyId
    ? state.armies.find((a) => a.id === armyId && a.alive && isCommanded(a) && structIds.has(a.provinceId))
    : state.armies.find((a) => a.alive && isCommanded(a) && structIds.has(a.provinceId) && a.nationId === prov.ownerId);

  if (!claimantArmy || claimantArmy.nationId !== prov.ownerId) {
    return { ok: false, reason: 'Requires a commander on the owned Throne tile' };
  }
  if (prov.throneClaimedBy === claimantArmy.nationId) {
    return { ok: false, reason: 'Throne already claimed' };
  }

  const nation = state.nations[claimantArmy.nationId];
  const spDef = SPIRE_TYPES[prov.spire];
  if (state.phase === 'planning') return queueOrder(state, {
    kind: 'claim', nationId: nation.id, army: claimantArmy.id, tile: provinceId, label: `Claim ${spDef.name}`,
  });
  for (const st of resolveStructureTiles(state, prov)) {
    st.throneClaimedBy = nation.id;
    st.dominion[nation.id] = Math.max(st.dominion[nation.id] || 0, 5);
    st.dominantNationId = nation.id;
  }

  const pts = spDef.ascensionPoints || 1;
  addEvent(
    state,
    'throne',
    `${nation.name} claims the ${spDef.name} in ${prov.name}! (+${pts} Ascension Pt${pts > 1 ? 's' : ''})`,
    { provinceId, nationId: nation.id }
  );
  return { ok: true, thronePts: pts };
}

function findUnactedRitualSlot(state, army, spell) {
  if (!army || !army.alive || !spell) return null;
  const reserved = slot => state.orders.some(o => o.kind === 'ritual' && o.army === army.id && o.slot === slot);
  if (!army.actedThisTurn && !reserved(-1)) {
    const leaderPaths = getPathsForCommander(army.commanderUnitId, army.items);
    if ((leaderPaths[spell.path] || 0) >= spell.pathLevel) {
      return { kind: 'leader', army };
    }
  }
  for (const sub of army.subCommanders || []) {
    if (sub.actedThisTurn || reserved(army.subCommanders.indexOf(sub))) continue;
    const subPaths = getPathsForCommander(sub.unitId, sub.items);
    if ((subPaths[spell.path] || 0) >= spell.pathLevel) {
      return { kind: 'sub', army, sub };
    }
  }
  return null;
}

function findEligibleRitualCaster(state, nationId, spell, casterArmyId = null) {
  if (casterArmyId) {
    const chosen = state.armies.find((a) => a.id === casterArmyId && a.alive && a.nationId === nationId);
    if (!chosen) return { ok: false, reason: 'Selected caster army not found' };
    const slot = findUnactedRitualSlot(state, chosen, spell);
    if (slot) return { ok: true, caster: chosen, slot };
    const paths = getEffectiveCommanderPaths(chosen);
    if ((paths[spell.path] || 0) < spell.pathLevel) {
      return { ok: false, reason: `${chosen.name} lacks ${spell.path}${spell.pathLevel} magic to cast ${spell.name}` };
    }
    return { ok: false, reason: `${chosen.name} has already cast a strategic ritual this turn` };
  }

  // Auto-select an eligible un-acted individual commander (leader or attached sub-commander)
  const candidates = [];
  for (const a of state.armies) {
    if (!a.alive || a.nationId !== nationId) continue;
    const slot = findUnactedRitualSlot(state, a, spell);
    if (slot) candidates.push({ army: a, slot });
  }
  if (candidates.length === 0) {
    const anyWithPath = state.armies.some((a) => {
      if (!a.alive || a.nationId !== nationId) return false;
      return (getEffectiveCommanderPaths(a)[spell.path] || 0) >= spell.pathLevel;
    });
    return {
      ok: false,
      reason: anyWithPath
        ? 'All capable mages have already cast a strategic ritual this turn'
        : `No living mage meets ${spell.path}${spell.pathLevel} requirement`,
    };
  }
  // Prefer dedicated mages (smaller hosts) for non-teleport rituals, stronger hosts for teleport
  candidates.sort((a, b) =>
    spell.effect === 'teleport'
      ? b.army.power - a.army.power
      : (a.army.isPretender ? 10000 : a.army.totalCount) - (b.army.isPretender ? 10000 : b.army.totalCount)
  );
  return { ok: true, caster: candidates[0].army, slot: candidates[0].slot };
}

export function castStrategicRitual(...args) {
  return drain(castRitual(...args));
}

function* castRitual(state, nationId, spellId, targetProvinceId, casterArmyId = null, resolution = {}) {
  const nation = state.nations[nationId];
  const spell = SPELLS_BY_ID[spellId];
  if (!nation || !nation.alive || !spell) return { ok: false, reason: 'Invalid ritual' };
  if (spell.kind !== 'ritual' && spell.kind !== 'global') return { ok: false, reason: 'Not a strategic ritual' };

  const available = getAvailableRitualsForNation(state, nationId);
  if (!available.some((s) => s.id === spellId)) return { ok: false, reason: 'Ritual requirements not met' };

  if (
    spell.kind === 'global' &&
    (state.globalEnchantments || []).some((g) => g.spellId === spell.id && g.nationId === nationId)
  ) {
    return { ok: false, reason: `${spell.name} is already active under your dominion` };
  }

  const casterCheck = findEligibleRitualCaster(state, nationId, spell, casterArmyId);
  if (!casterCheck.ok) return { ok: false, reason: casterCheck.reason, message: casterCheck.reason };
  const casterArmy = casterCheck.caster;
  const casterSlot = casterCheck.slot;

  const cost = spell.gemCost || 1;
  if ((nation.gems[spell.path] || 0) < cost) {
    return { ok: false, reason: `Need ${cost} ${spell.path} gems` };
  }

  const prov = state.map.provinces[targetProvinceId ?? nation.capitalProvinceId];
  if (!prov?.passable) return { ok: false, reason: 'Invalid target tile' };
  if (state.phase === 'planning') return queueOrder(state, {
    kind: 'ritual', nationId, spell: spellId, tile: prov.id, army: casterArmy.id,
    slot: casterSlot.kind === 'leader' ? -1 : casterArmy.subCommanders.indexOf(casterSlot.sub),
    label: `${spell.name} · ${prov.name}`, path: spell.path, gems: cost,
  });

  nation.gems[spell.path] -= cost;
  if (casterSlot?.kind === 'sub' && casterSlot.sub) {
    casterSlot.sub.actedThisTurn = true;
  } else {
    casterArmy.actedThisTurn = true;
  }

  // 1. Global Enchantment
  if (spell.kind === 'global') {
    state.globalEnchantments = (state.globalEnchantments || []).filter((g) => g.spellId !== spell.id);
    state.globalEnchantments.push({
      spellId: spell.id,
      name: spell.name,
      nationId,
      nationName: nation.name,
      path: spell.path,
      turnCast: state.turn,
    });
    const msg = `${nation.name} weaves the Global Enchantment: ${spell.name}!`;
    addEvent(state, 'magic', msg, { nationId, spellId });
    return { ok: true, message: msg };
  }

  // 2. Strategic Summon Ritual
  if (spell.effect === 'ritual_summon' && spell.summonUnitId) {
    const spawnProv = prov.ownerId === nationId ? prov : state.map.provinces[nation.capitalProvinceId];
    const ud = getUnitDef(spell.summonUnitId);
    const count = spell.summonCount || 4;
    const hostArmy =
      (casterArmy.provinceId === spawnProv.id ? casterArmy : null) ||
      state.armies.find(
        (a) =>
          a.alive &&
          a.nationId === nationId &&
          a.provinceId === spawnProv.id &&
          a.stance !== 'auto_search' &&
          a.stance !== 'auto_research'
      ) ||
      ensureGarrison(state, spawnProv, nationId);
    addTroops(state, hostArmy, spell.summonUnitId, count);
    const msg = `${nation.name} casts ${spell.name}, summoning ${count}× ${ud?.name || spell.summonUnitId} in ${spawnProv.name}!`;
    addEvent(state, 'magic', msg, { provinceId: spawnProv.id, nationId });
    return { ok: true, message: msg };
  }

  // 3. Arcane Site Search Ritual (searches target + all owned neighbors for ALL paths!)
  if (spell.effect === 'site_search_ritual') {
    const toSearch = [prov.id, ...(prov.neighbors || [])]
      .map((id) => state.map.provinces[id])
      .filter((p) => p && p.ownerId === nationId);
    const everyPath = Object.fromEntries(PATH_LIST.map((p) => [p, SITE_MAX_LEVEL]));
    const sites = toSearch.flatMap((p) => searchProvince(p, nationId, everyPath));
    const found = sites.length;
    const msg = `${nation.name} casts ${spell.name} around ${prov.name}: ${found ? `found ${describeSites(sites)}` : 'no hidden sites there'}.`;
    addEvent(state, 'magic', msg, { provinceId: prov.id, nationId });
    return { ok: true, found, message: msg };
  }

  // 4. Astral arrivals precede ordinary marches during resolution.
  if (spell.effect === 'teleport') {
    const originProvId = casterArmy.provinceId;
    casterArmy.targetProvinceId = null;
    casterArmy.movePath = [];
    casterArmy.plannedTurnPath = [];

    if (prov.ownerId === nationId) {
      casterArmy.provinceId = prov.id;
      const msg = `${casterArmy.name} steps through an Astral Gateway directly into ${prov.name}!`;
      addEvent(state, 'magic', msg, { provinceId: prov.id, nationId });
      return { ok: true, message: msg, battle: null };
    }

    // Hostile or neutral destination: trigger an immediate contested arrival battle!
    const teleSeed = (state.seed ^ (state.turn * 2654435761) ^ (prov.id * 9973) ^ (state.rngCounter++ * 1597334677)) >>> 0;
    const assault = yield* resolveProvinceAssault(
      state,
      prov.id,
      nationId,
      [{ army: casterArmy, originProvId }],
      teleSeed,
      resolution.turnReport,
      new Set(),
      resolution.siegedThisTurn
    );
    state.armies = state.armies.filter((a) => a.alive);
    if (state.battleHistory.length > MAX_BATTLE_HISTORY) {
      state.battleHistory = state.battleHistory.slice(-MAX_BATTLE_HISTORY);
    }
    const outcomeText = assault.captured
      ? `${casterArmy.name} teleported into ${prov.name} and seized it in battle!`
      : assault.battle
      ? `${casterArmy.name} teleported into ${prov.name} and clashed with its defenders!`
      : `${casterArmy.name} teleported to assault the walls of ${prov.name}!`;
    addEvent(state, 'magic', outcomeText, { provinceId: prov.id, nationId, battleId: assault.battle?.id });
    return { ok: true, message: outcomeText, battle: assault.battle || null };
  }

  // 5. Offensive Strategic Strike Ritual (Astral Bombardment / Infernal Tempest)
  if (spell.effect === 'astral_strike' || spell.effect === 'ritual_damage') {
    const targetArmies = state.armies.filter((a) => a.alive && a.provinceId === prov.id && a.nationId !== nationId);
    let casualties = 0;
    for (const a of targetArmies) {
      for (const sq of a.squads) {
        const lost = Math.min(sq.count, Math.max(1, Math.round(sq.count * 0.25)));
        sq.count -= lost;
        casualties += lost;
      }
      a.squads = a.squads.filter((s) => s.count > 0);
      syncArmyDerivedFields(state, a);
    }
    if (!prov.ownerId && Array.isArray(prov.garrison)) {
      for (const g of prov.garrison) {
        const lost = Math.min(g.count, Math.max(1, Math.round(g.count * 0.3)));
        g.count -= lost;
        casualties += lost;
      }
      prov.garrison = prov.garrison.filter((g) => g.count > 0);
    }
    let wallDmg = 0;
    if ((spell.id === 'infernal_tempest' || spell.effect === 'ritual_damage') && prov.fortHp > 0) {
      wallDmg = Math.min(prov.fortHp, 95);
      syncProvinceFortFields(prov, Math.max(0, prov.fortHp - wallDmg));
    }
    prov.corpses = (prov.corpses || 0) + casualties;
    const msg = `${nation.name} unleashes ${spell.name} upon ${prov.name}, slaying ${casualties} defenders${wallDmg > 0 ? ` and shattering ${wallDmg} wall HP` : ''}!`;
    addEvent(state, 'magic', msg, { provinceId: prov.id, nationId });
    return { ok: true, casualties, wallDmg, message: msg };
  }

  return { ok: true, message: `${spell.name} cast` };
}

export function forgeArtifact(state, nationId, artifactId) {
  const nation = state.nations[nationId];
  const art = ARTIFACTS_BY_ID[artifactId];
  if (!nation || !art) return { ok: false, reason: 'Artifact not found' };
  const avail = getAvailableArtifactsForNation(state, nationId);
  if (!avail.some((a) => a.id === artifactId)) return { ok: false, reason: 'Requirements not met' };

  const { path, gems: gemCost } = getArtifactForgeCost(state, nationId, artifactId);
  if ((nation.gems[path] || 0) < gemCost) {
    return { ok: false, reason: `Need ${gemCost} ${path} gems` };
  }
  if (state.phase === 'planning') return queueOrder(state, {
    kind: 'forge', nationId, artifact: artifactId, label: `Forge ${art.name}`, path, gems: gemCost,
  });
  nation.gems[path] -= gemCost;

  nation.artifactVault.push(artifactId);
  addEvent(state, 'magic', `${nation.name} forges ${art.name}!`, { nationId, artifactId });
  return { ok: true };
}

export function plannedGear(state, nationId) {
  return state.orders.find(o => o.kind === 'gear' && o.nationId === nationId);
}

function applyGear(state, army, items) {
  const hp = army.commanderHp || getCommanderMaxHp(army.commanderUnitId, army.items);
  army.items = items;
  army.commanderHp = Math.max(1, Math.min(getCommanderMaxHp(army.commanderUnitId, items), hp));
  syncArmyDerivedFields(state, army);
}

function updateGear(state, nation, army, items, vault) {
  // One shared draft allows transferring an item between two commanders without
  // duplicating it, changing campaign stats, or healing wounds during planning.
  if (state.phase === 'planning' && nation.id === state.playerNationId) {
    let order = plannedGear(state, nation.id);
    if (!order) {
      order = { kind: 'gear', nationId: nation.id, items: {}, label: 'Commander gear' };
      state.orders.push(order);
    }
    order.vault = vault;
    order.items[army.id] = items;
    return { ok: true, queued: true, message: 'Gear changes planned for End Turn' };
  }
  nation.artifactVault = vault;
  applyGear(state, army, items);
  return { ok: true };
}

export function equipArtifact(state, nationId, armyId, artifactId, preferredSlot = null) {
  const nation = state.nations[nationId];
  const army = state.armies.find((a) => a.id === armyId && a.alive && a.nationId === nationId);
  const art = ARTIFACTS_BY_ID[artifactId];
  if (!nation || !army || !art) return { ok: false };
  if (isLeaderless(army)) return { ok: false, reason: 'This company has no commander to carry it.' };

  const draft = plannedGear(state, nationId);
  const vault = (draft?.vault ?? nation.artifactVault).slice();
  const idx = vault.indexOf(artifactId);
  if (idx === -1) return { ok: false, reason: 'Not in artifact vault' };

  vault.splice(idx, 1);
  const items = normalizeEquipmentItems(draft?.items[army.id] ?? army.items);

  const returnToVault = (slotKey) => {
    if (items[slotKey]) {
      vault.push(items[slotKey]);
      items[slotKey] = null;
    }
  };

  let targetSlot = preferredSlot;
  switch (art.slot) {
    case 'two_hand':
      returnToVault('hand1');
      returnToVault('hand2');
      targetSlot = 'hand1';
      break;
    case 'one_hand':
      if (targetSlot !== 'hand1' && targetSlot !== 'hand2') {
        if (!items.hand1) targetSlot = 'hand1';
        else if (!items.hand2 && !isOffhandLockedByTwoHand(items)) targetSlot = 'hand2';
        else targetSlot = 'hand1';
      }
      if (targetSlot === 'hand2' && isOffhandLockedByTwoHand(items)) {
        returnToVault('hand1');
      }
      returnToVault(targetSlot);
      break;
    case 'shield':
      if (isOffhandLockedByTwoHand(items)) returnToVault('hand1');
      returnToVault('hand2');
      targetSlot = 'hand2';
      break;
    case 'head':
    case 'body':
    case 'feet':
      targetSlot = art.slot;
      returnToVault(targetSlot);
      break;
    case 'misc':
    default:
      if (targetSlot !== 'misc1' && targetSlot !== 'misc2') {
        targetSlot = !items.misc1 ? 'misc1' : !items.misc2 ? 'misc2' : 'misc1';
      }
      returnToVault(targetSlot);
      break;
  }

  items[targetSlot] = artifactId;
  return { ...updateGear(state, nation, army, items, vault), slot: targetSlot };
}

export function unequipArtifact(state, nationId, armyId, slot) {
  const nation = state.nations[nationId];
  const army = state.armies.find((a) => a.id === armyId && a.alive && a.nationId === nationId);
  if (!nation || !army) return { ok: false };
  const draft = plannedGear(state, nationId);
  const items = normalizeEquipmentItems(draft?.items[army.id] ?? army.items);
  if (!items[slot]) return { ok: false };
  const vault = [...(draft?.vault ?? nation.artifactVault), items[slot]];
  items[slot] = null;
  return updateGear(state, nation, army, items, vault);
}

export function setResearchTarget(state, nationId, schoolId) {
  const nation = state.nations[nationId];
  if (!nation || !SCHOOL_LIST.includes(schoolId)) return { ok: false };
  nation.research.targetSchool = schoolId;
  return { ok: true };
}

export function getNeedsAttention(state, nationId) {
  const nation = state.nations[nationId];
  if (!nation || !nation.alive) return [];
  const alerts = [];

  // 1. Owned unclaimed Ascension Throne with an army present!
  for (const p of state.map.provinces) {
    if (isSecondaryStructureTile(p)) continue;
    if (p.ownerId === nationId && isThroneSpire(p.spire) && p.throneClaimedBy !== nationId) {
      const structIds = new Set(resolveStructureTiles(state, p).map((t) => t.id));
      const hasArmy = state.armies.some((a) => a.alive && a.nationId === nationId && structIds.has(a.provinceId));
      alerts.push({
        type: 'throne',
        severity: 'high',
        label: hasArmy ? `Claim ${SPIRE_TYPES[p.spire].name} in ${p.name}!` : `Send commander to claim Throne in ${p.name}`,
        provinceId: p.id,
      });
    }
  }

  // 2. Idle manual armies
  for (const a of state.armies) {
    if (!a.alive || a.nationId !== nationId) continue;
    if (a.stance === 'manual' && a.targetProvinceId === null && a.totalCount > 0 && isCommanded(a)) {
      alerts.push({
        type: 'army',
        severity: 'medium',
        label: `${a.name} awaiting orders in ${state.map.provinces[a.provinceId]?.name || 'the field'}`,
        armyId: a.id,
        provinceId: a.provinceId,
      });
    }
  }

  // 3. Forts with empty recruitment queue while gold >= 80
  if (nation.gold >= 80) {
    for (const p of state.map.provinces) {
      if (p.ownerId === nationId && isFortSpire(p.spire) && (!p.recruitQueue || p.recruitQueue.length === 0)) {
        alerts.push({
          type: 'recruit',
          severity: 'low',
          label: `No recruitment queued at ${p.name}`,
          provinceId: p.id,
        });
      }
    }
  }

  // 4. Unequipped artifacts in vault
  if ((nation.artifactVault || []).length > 0) {
    alerts.push({
      type: 'artifact',
      severity: 'low',
      label: `${nation.artifactVault.length} forged artifact(s) ready to equip`,
    });
  }

  return alerts;
}

// ---------------------------------------------------------------------------
// Internal Turn Resolution Helpers
// ---------------------------------------------------------------------------

function buildBattleSideSpec(state, nationId, armies, unitsOverride = null, province = null) {
  if (!nationId) {
    return {
      nationId: null,
      nationName: province?.people?.name || 'Independent Garrison',
      factionId: null,
      color: describePeople(province?.people?.id)?.color || '#6b6457',
      secondaryColor: '#c9b998',
      armies: [],
      unitsOverride: (unitsOverride || []).map((u) => ({ unitId: u.unitId, count: u.count })),
      formation: 'line',
      blessIds: [],
      globalBless: {},
      activeGlobals: [],
      researchLevels: {},
      scales: {},
      inFriendlyDominion: false,
      guardStance: false,
      sanctifiedHost: false,
      drilledHost: false,
    };
  }

  const nation = state.nations[nationId];
  const primaryArmy = armies[0] || null;
  return {
    nationId: nation.id,
    nationName: nation.name,
    factionId: nation.factionId,
    color: nation.color,
    secondaryColor: nation.secondaryColor,
    armies: armies.map((a) => (isLeaderless(a) ? { ...a, commanderUnitId: null } : a)),
    unitsOverride: null,
    formation: primaryArmy?.formation || 'line',
    blessIds: [...(nation.blessIds || [])],
    globalBless: getNationGlobalBless(state, nationId),
    activeGlobals: getNationActiveGlobals(state, nationId),
    researchLevels: { ...(nation.research?.levels || {}) },
    scales: { ...(nation.scales || {}) },
    inFriendlyDominion: Boolean(
      province &&
      province.dominantNationId === nationId &&
      (province.dominion?.[nationId] || 0) > 0
    ),
    guardStance: armies.some((a) => a.stance === 'guard'),
    sanctifiedHost: armies.some((a) => (a.sanctifiedTurns || 0) > 0),
    drilledHost: armies.some((a) => (a.drilledTurns || 0) > 0 || a.hidden || a.stance === 'hide'),
  };
}

/** One host drawn up for battle with no enemy, exactly as the battle itself would place it. */
export function previewDeployment(state, armyId) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army) return null;
  const province = state.map.provinces[army.provinceId];
  return simulateBattle(
    buildBattleSideSpec(state, army.nationId, [army], null, province),
    { armies: [] },
    { deployOnly: true, battleId: `plan_${armyId}`, provinceId: province.id, provinceName: province.name, terrain: province.terrain, turn: state.turn },
    1
  );
}

/** Where the group starting on these squares stands, as the 0-1 place `setBattlePlace` takes. */
export function placeFromTiles(units, side, zone) {
  const file = (u) => (side === 'attacker' ? u.tx : TILES_W - 1 - u.tx);
  const rows = units.map((u) => u.ty);
  const front = Math.max(...units.map(file));
  const round = (n) => Math.round(clampUnit(n) * 1e4) / 1e4;
  return {
    x: round(1 - (zone.frontX + 6 - front) / zone.depth),
    y: round(((Math.min(...rows) + Math.max(...rows)) / 2 - zone.midY) / zone.breadth + 0.5),
  };
}

/**
 * Fights one battle. If the player is in it, first yields a request so that the UI can let him
 * arrange his line against the enemy he actually faces; his edits to `armies` count when it resumes,
 * and the finished replay is then left on `request.replay`.
 */
function* stageBattle(state, sides, ctx, seed) {
  const me = state.playerNationId;
  const specs = sides();
  const side = specs[0].nationId === me ? 0 : specs[1].nationId === me ? 1 : -1;
  let request = null;
  if (side >= 0) {
    const ids = specs[side].armies.map((a) => a.id);
    request = {
      ctx,
      side: side ? 'defender' : 'attacker',
      armies: ids.map((id) => state.armies.find((a) => a.id === id)).filter(Boolean),
      enemy: specs[1 - side],
      preview: () => simulateBattle(...sides(), { ...ctx, deployOnly: true }, seed),
      replay: null,
    };
    yield request;
  }
  const [atk, def] = request ? sides() : specs;
  const replay = simulateBattle(atk, def, ctx, seed);
  attachReplayMetadata(replay, atk, def, ctx, seed);
  if (request) request.replay = replay;
  return replay;
}

function drain(steps) {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

function cloneReplaySpec(spec) {
  if (!spec) return null;
  return {
    nationId: spec.nationId ?? null,
    nationName: spec.nationName || 'Independent Garrison',
    factionId: spec.factionId ?? null,
    color: spec.color || '#6b6457',
    secondaryColor: spec.secondaryColor || '#c9b998',
    formation: spec.formation || 'line',
    blessIds: [...(spec.blessIds || [])],
    globalBless: { ...(spec.globalBless || {}) },
    activeGlobals: [...(spec.activeGlobals || [])],
    researchLevels: { ...(spec.researchLevels || {}) },
    scales: { ...(spec.scales || {}) },
    inFriendlyDominion: Boolean(spec.inFriendlyDominion),
    guardStance: Boolean(spec.guardStance),
    sanctifiedHost: Boolean(spec.sanctifiedHost),
    drilledHost: Boolean(spec.drilledHost),
    unitsOverride: Array.isArray(spec.unitsOverride)
      ? spec.unitsOverride.map((u) => ({ unitId: u.unitId, count: u.count }))
      : null,
    armies: (spec.armies || []).map((a) => ({
      id: a.id,
      name: a.name,
      commanderUnitId: a.commanderUnitId,
      commanderHp: a.commanderHp,
      isPretender: Boolean(a.isPretender),
      formation: a.formation || 'line',
      doctrine: a.doctrine || 'balanced',
      customScript: Array.isArray(a.customScript) ? a.customScript.slice(0, 5) : [],
      gemBudget: typeof a.gemBudget === 'number' ? a.gemBudget : 3,
      items: normalizeEquipmentItems(a.items),
      gems: cloneGems(a.gems),
      subCommanders: (a.subCommanders || []).map((s) => ({
        unitId: s.unitId,
        name: s.name,
        hp: s.hp,
        maxHp: s.maxHp,
        items: normalizeEquipmentItems(s.items),
        gems: cloneGems(s.gems),
        doctrine: s.doctrine || 'balanced',
        customScript: Array.isArray(s.customScript) ? s.customScript.slice(0, 5) : [],
        gemBudget: typeof s.gemBudget === 'number' ? s.gemBudget : 3,
        ...(s.place && { place: { ...s.place } }),
      })),
      ...(a.place && { place: { ...a.place } }),
      squadPlaces: { ...(a.squadPlaces || {}) },
      squads: (a.squads || []).map((sq) => ({ unitId: sq.unitId, count: sq.count })),
      squadOrders: { ...(a.squadOrders || {}) },
      squadShapes: { ...(a.squadShapes || {}) },
      splits: { ...(a.splits || {}) },
    })),
  };
}

function deepCloneSurvivorSummary(summary) {
  if (!summary) return { attacker: [], defender: [], defenderGarrison: [] };
  const cloneSide = (arr) =>
    (arr || []).map((entry) => ({
      armyId: entry.armyId,
      commanderAlive: Boolean(entry.commanderAlive),
      commanderHp: entry.commanderHp || 0,
      subCommanders: (entry.subCommanders || []).map((sc) => ({ ...sc })),
      squads: (entry.squads || []).map((sq) => ({ unitId: sq.unitId, count: sq.count })),
    }));
  return {
    attacker: cloneSide(summary.attacker),
    defender: cloneSide(summary.defender),
    defenderGarrison: (summary.defenderGarrison || []).map((g) => ({ unitId: g.unitId, count: g.count })),
  };
}

function attachReplayMetadata(replay, atkSpec, defSpec, context, seed) {
  replay.survivorSummary = deepCloneSurvivorSummary(replay.survivorSummary);
  replay.replayInput = {
    attackerSpec: cloneReplaySpec(atkSpec),
    defenderSpec: cloneReplaySpec(defSpec),
    context: {
      battleId: context.battleId,
      turn: context.turn,
      provinceId: context.provinceId,
      provinceName: context.provinceName,
      terrain: context.terrain,
      spire: context.spire ?? null,
      coldShift: context.coldShift || 0,
      climateHeat: typeof context.climateHeat === 'number' ? context.climateHeat : undefined,
      dominantScaleHeat: typeof context.dominantScaleHeat === 'number' ? context.dominantScaleHeat : undefined,
      defenderFortBonus: context.defenderFortBonus || 0,
      isSiege: Boolean(context.isSiege),
      isMeeting: Boolean(context.isMeeting),
      activeGlobalIds: Array.isArray(context.activeGlobalIds) ? [...context.activeGlobalIds] : [],
    },
    seed,
  };
  return replay;
}

function provinceHasHostileArmies(state, provinceId, nationId, departedArmyIds = null) {
  return (state.armies || []).some(
    (a) =>
      a.alive &&
      a.provinceId === provinceId &&
      a.nationId !== nationId &&
      (!departedArmyIds || !departedArmyIds.has(a.id))
  );
}

function findSafeRetreatProvince(state, nationId, battleProvId, preferredProvId = null, options = {}) {
  if (!nationId) return null;
  const allowPreferredAsBattleProv = Boolean(options?.allowPreferredAsBattleProv);
  const departedArmyIds = options?.departedArmyIds || null;

  // Prefer returning to the army's own owned origin province when still friendly & uncontested
  if (
    preferredProvId !== null &&
    preferredProvId !== undefined &&
    (allowPreferredAsBattleProv || preferredProvId !== battleProvId)
  ) {
    const pref = state.map.provinces[preferredProvId];
    if (pref && pref.ownerId === nationId && !provinceHasHostileArmies(state, preferredProvId, nationId, departedArmyIds)) {
      return preferredProvId;
    }
  }

  const anchorProv = state.map.provinces[battleProvId] || (preferredProvId !== null && preferredProvId !== undefined ? state.map.provinces[preferredProvId] : null);
  const nation = state.nations[nationId];
  const scoreProv = (p) =>
    (provinceHasHostileArmies(state, p.id, nationId, departedArmyIds) ? -100 : 0) +
    (p.id === preferredProvId ? 35 : 0) +
    (p.id === nation?.capitalProvinceId ? 20 : 0) +
    (isFortSpire(p.spire) ? 10 : 0);

  if (anchorProv) {
    const friendlyNeighbors = (anchorProv.neighbors || [])
      .map((id) => state.map.provinces[id])
      .filter((p) => p && p.ownerId === nationId && (allowPreferredAsBattleProv || p.id !== battleProvId));
    if (friendlyNeighbors.length > 0) {
      friendlyNeighbors.sort((a, b) => scoreProv(b) - scoreProv(a));
      return friendlyNeighbors[0].id;
    }
  }

  // Fallback to preferred origin if still owned by this nation (even if contested) rather than deleting survivors!
  if (
    preferredProvId !== null &&
    preferredProvId !== undefined &&
    (allowPreferredAsBattleProv || preferredProvId !== battleProvId)
  ) {
    const pref = state.map.provinces[preferredProvId];
    if (pref && pref.ownerId === nationId) return preferredProvId;
  }

  return null;
}

function scheduleVampireRespawnIfEligible(state, nation, unitId, name, items) {
  if (!nation || nation.factionId !== 'chalice' || !VAMPIRE_UNIT_IDS.has(unitId)) return;
  if (!Array.isArray(nation.pendingVampireRespawns)) nation.pendingVampireRespawns = [];
  nation.pendingVampireRespawns.push({
    unitId,
    name: name || getUnitDef(unitId)?.name || 'Vampire Lord',
    items: normalizeEquipmentItems(items),
    respawnTurn: state.turn + 2,
  });
  addEvent(
    state,
    'magic',
    `${name || getUnitDef(unitId)?.name || 'Vampire Lord'} dissolves into crimson mist and will reform at the Capital Spire in 2 turns!`,
    { nationId: nation.id }
  );
}

function applyBattleSurvivors(
  state,
  sideSummaries,
  nationId,
  battleWon,
  preferredRetreatOrMap,
  battleProvId = null,
  turnReport = null,
  departedArmyIds = null,
  retreatOptions = {}
) {
  const nation = nationId ? state.nations[nationId] : null;

  for (const sum of sideSummaries || []) {
    const army = state.armies.find((a) => a.id === sum.armyId);
    if (!army) continue;

    army.squads = (sum.squads || [])
      .filter((s) => s.count > 0)
      .map((s) => ({ unitId: s.unitId, count: s.count }));
    const hasTroops = army.squads.length > 0;

    // Reconcile surviving vs fallen attached sub-commanders
    const prevSubs = Array.isArray(army.subCommanders) ? army.subCommanders : [];
    const survivingSubByIdx = new Map();
    for (const sc of sum.subCommanders || []) {
      if (sc && sc.subCommanderIndex !== undefined && sc.hp > 0) {
        survivingSubByIdx.set(sc.subCommanderIndex, sc);
      }
    }
    const nextSubs = [];
    for (let idx = 0; idx < prevSubs.length; idx++) {
      const prev = prevSubs[idx];
      const surv = survivingSubByIdx.get(idx);
      if (surv) {
        const subMax = getCommanderMaxHp(prev.unitId, prev.items);
        nextSubs.push({
          ...prev,
          maxHp: subMax,
          hp: Math.max(1, Math.min(subMax, Math.round(surv.hp))),
        });
      } else {
        scheduleVampireRespawnIfEligible(state, nation, prev.unitId, prev.name, prev.items);
      }
    }
    army.subCommanders = nextSubs;

    let hasLivingCommander = Boolean(sum.commanderAlive);
    if (sum.commanderAlive) {
      const cmdMax = getCommanderMaxHp(army.commanderUnitId, army.items);
      army.commanderHp = Math.max(1, Math.min(cmdMax, Math.round(sum.commanderHp)));
    } else if (isLeaderless(army)) {
      army.alive = hasTroops || nextSubs.length > 0;
    } else {
      // Primary Commander fell in battle!
      if (army.isPretender && nation) {
        nation.pretender.alive = false;
        nation.pretender.awake = false;
        nation.pretender.respawnTurn = state.turn + 4;
        nation.pretender.armyId = null;
        const msg = `${nation.pretender.name} has fallen in battle! Priests begin the 4-turn Call of Awakening.`;
        addEvent(state, 'pretender', msg, { nationId });
        if (turnReport) turnReport.pretenderEvents.push({ nationId, text: msg });
      } else {
        scheduleVampireRespawnIfEligible(state, nation, army.commanderUnitId, army.name, army.items);
      }

      if (army.subCommanders.length > 0) {
        // Promote the strongest surviving attached sub-commander to lead the War Host!
        army.subCommanders.sort((a, b) => {
          const pA = Object.values(getPathsForCommander(a.unitId, a.items)).reduce((s, v) => s + v, 0);
          const pB = Object.values(getPathsForCommander(b.unitId, b.items)).reduce((s, v) => s + v, 0);
          return pB - pA || (b.hp || 0) - (a.hp || 0);
        });
        const promoted = army.subCommanders.shift();
        army.commanderUnitId = promoted.unitId;
        army.isPretender = false;
        army.items = normalizeEquipmentItems(promoted.items);
        army.gems = cloneGems(promoted.gems);
        army.keepStocked = Boolean(promoted.keepStocked);
        const promMax = getCommanderMaxHp(promoted.unitId, army.items);
        army.commanderHp = Math.max(1, Math.min(promMax, promoted.hp || promMax));
        army.name = promoted.name || getUnitDef(promoted.unitId)?.name || 'War Commander';
        army.doctrine = promoted.doctrine || army.doctrine || 'balanced';
        army.customScript = Array.isArray(promoted.customScript) ? promoted.customScript.slice(0, 5) : [];
        army.gemBudget = typeof promoted.gemBudget === 'number' ? promoted.gemBudget : (army.gemBudget ?? 3);
        army.actedThisTurn = Boolean(promoted.actedThisTurn);
        army.place = promoted.place;
        hasLivingCommander = true;
      } else if (hasTroops) {
        // The troops outlive their commander, but can only hold or fall back until another takes them.
        army.commanderUnitId = 'ind_captain';
        army.isPretender = false;
        army.isDetachment = true;
        army.items = createEmptyEquipment();
        army.gems = {};
        army.keepStocked = false;
        army.commanderHp = getUnitDef('ind_captain').hp;
        army.name = 'Leaderless Troops';
        army.actedThisTurn = false;
        delete army.place;
        haltTroops(army);
      } else {
        army.alive = false;
        army.squads = [];
        army.subCommanders = [];
      }
    }

    if (army.alive) {
      if (!battleWon) {
        const prefProv =
          preferredRetreatOrMap instanceof Map
            ? preferredRetreatOrMap.get(army.id) ?? null
            : preferredRetreatOrMap;
        const safeRetreat = findSafeRetreatProvince(state, nationId, battleProvId ?? army.provinceId, prefProv, {
          ...retreatOptions,
          departedArmyIds,
        });

        if (safeRetreat !== null) {
          army.provinceId = safeRetreat;
          army.targetProvinceId = null;
          army.movePath = [];
          if (departedArmyIds) departedArmyIds.delete(army.id);
        } else {
          // Cut off with NO adjacent friendly retreat! Suffer heavy rout losses and flee if any owned province remains
          for (const sq of army.squads) {
            sq.count = Math.floor(sq.count * 0.4);
          }
          army.squads = army.squads.filter((s) => s.count > 0);
          const allowPref = Boolean(retreatOptions?.allowPreferredAsBattleProv);
          const ownedProvs = state.map.provinces.filter(
            (p) => p.ownerId === nationId && (p.id !== battleProvId || (allowPref && p.id === prefProv))
          );
          if (ownedProvs.length > 0 && (army.isPretender || army.squads.length > 0 || army.subCommanders.length > 0 || hasLivingCommander)) {
            const fromProv = state.map.provinces[battleProvId ?? army.provinceId];
            ownedProvs.sort(
              (a, b) =>
                (a.id === prefProv ? -1e6 : 0) - (b.id === prefProv ? -1e6 : 0) ||
                Math.hypot(a.x - (fromProv?.x || 0), a.y - (fromProv?.y || 0)) -
                Math.hypot(b.x - (fromProv?.x || 0), b.y - (fromProv?.y || 0))
            );
            army.provinceId = ownedProvs[0].id;
            army.targetProvinceId = null;
            army.movePath = [];
            if (departedArmyIds) departedArmyIds.delete(army.id);
            addEvent(
              state,
              'battle',
              `${army.name} was cut off from retreat and suffered heavy rout losses fleeing to ${ownedProvs[0].name}!`,
              { provinceId: ownedProvs[0].id, nationId }
            );
          } else {
            // Completely surrounded with nowhere to flee — eliminated!
            if (army.isPretender && nation) {
              nation.pretender.alive = false;
              nation.pretender.awake = false;
              nation.pretender.respawnTurn = state.turn + 4;
              nation.pretender.armyId = null;
              const msg = `${nation.pretender.name} was cut off and banished! Priests begin the 4-turn Call of Awakening.`;
              addEvent(state, 'pretender', msg, { nationId });
              if (turnReport) turnReport.pretenderEvents.push({ nationId, text: msg });
            } else {
              scheduleVampireRespawnIfEligible(state, nation, army.commanderUnitId, army.name, army.items);
            }
            for (const sub of army.subCommanders) {
              scheduleVampireRespawnIfEligible(state, nation, sub.unitId, sub.name, sub.items);
            }
            army.alive = false;
            army.squads = [];
            army.subCommanders = [];
          }
        }
      }
      if (army.alive) {
        syncArmyDerivedFields(state, army);
      }
    }
  }
}

function awardFactionVictoryRewards(nation, corpsesCreated, capturedProv) {
  if (!nation || !nation.uniqueResource) return;
  const fId = nation.factionId;
  if (fId === 'valen') nation.uniqueResource.amount += 5;
  else if (fId === 'nifl') nation.uniqueResource.amount += 5;
  else if (fId === 'krag') {
    nation.uniqueResource.amount += 5;
  } else if (fId === 'moloch' || fId === 'chalice' || fId === 'xibalba') {
    nation.gems.B = (nation.gems.B || 0) + 1;
    nation.uniqueResource.amount += 4;
  } else if (fId === 'blight') {
    nation.uniqueResource.amount += 3;
  } else if (fId === 'shroud') {
    nation.uniqueResource.amount += Math.max(1, Math.floor((corpsesCreated || 0) / 4));
  }
}

function computeArmySiegePower(armies) {
  let siege = 0;
  for (const a of armies) {
    if (!a.alive) continue;
    let hostSiege = a.isPretender ? 150 : 35;
    hostSiege += (a.subCommanders || []).length * 20;
    const artB = getArtifactBonusesForArmy(a);
    hostSiege += artB.siege * 10;
    for (const sq of a.squads || []) {
      const ud = getUnitDef(sq.unitId);
      if (!ud) continue;
      hostSiege += ud.traits?.includes('siege') ? 75 * sq.count : 14 * sq.count;
    }
    if (a.stance === 'siege') hostSiege = Math.round(hostSiege * 1.35);
    siege += hostSiege;
  }
  return Math.max(60, siege);
}

function occupyTile(state, tile, nation) {
  const anchor = resolveStructureAnchor(state, tile) || tile;
  const structTiles = resolveStructureTiles(state, anchor);
  for (const st of structTiles) {
    st.ownerId = nation.id;
    st.people = null;
    if (st.throneClaimedBy && st.throneClaimedBy !== nation.id) {
      st.throneClaimedBy = null;
    }
    for (const site of st.sites || []) {
      if (site.landmark && !site.discoveredBy.includes(nation.id)) site.discoveredBy.push(nation.id);
    }
    claimFallenGems(state, st, nation);
  }
  const lair = clearLair(state, anchor.id, nation.id);
  if (lair) {
    nation.gold += lair.gold;
    nation.gems[lair.path] = (nation.gems[lair.path] || 0) + lair.gems;
    addEvent(state, 'conquest', `${nation.name} cleared the ${whoIs(lair.lair).home.toLowerCase()} at ${anchor.name}: +${lair.gold} gold, +${lair.gems} ${MAGIC_PATHS[lair.path].gemName}. No more ${whoIs(lair.lair).noun} will come from it.`,
      { nationId: nation.id, provinceId: anchor.id });
  }
  const loot = POI_TYPES[anchor.poi]?.loot;
  if (!loot || anchor.looted) return;
  anchor.looted = true;
  nation.gold += loot.gold;
  nation.gems[loot.path] += loot.gems;
  addEvent(state, 'conquest', `${nation.name} plundered ${anchor.name}: +${loot.gold} gold, +${loot.gems} ${MAGIC_PATHS[loot.path].gemName}.`,
    { nationId: nation.id, provinceId: anchor.id });
}

function* resolveProvinceAssault(
  state,
  provId,
  atkNationId,
  atkEntries,
  baseSeed,
  turnReport = null,
  departedArmyIds = new Set(),
  siegedThisTurn = new Set()
) {
  const rawProv = state.map.provinces[provId];
  const prov = resolveStructureAnchor(state, rawProv) || rawProv;
  const structTiles = resolveStructureTiles(state, prov);
  const structIds = new Set(structTiles.map((t) => t.id));
  const atkNation = state.nations[atkNationId];
  const liveEntries = (atkEntries || []).filter((e) => e.army && e.army.alive);
  if (!prov || !atkNation || liveEntries.length === 0) {
    return { captured: false, battle: null };
  }

  const season = getSeasonForTurn(state.turn);
  const atkArmies = liveEntries.map((e) => e.army);
  const originMap = new Map(liveEntries.map((e) => [e.army.id, e.entryProvId ?? e.originProvId]));
  const originFallback = liveEntries[0].entryProvId ?? liveEntries[0].originProvId;

  const defNationId = prov.ownerId;
  // Simultaneous WeGo: ONLY armies that stayed in the structure/tile (NOT in departedArmyIds!) defend it!
  const defArmies = defNationId
    ? state.armies.filter(
        (a) => a.alive && structIds.has(a.provinceId) && a.nationId === defNationId && !departedArmyIds.has(a.id)
      )
    : [];
  const hasIndGarrison = !defNationId && Array.isArray(prov.garrison) && prov.garrison.length > 0;

  // Unopposed capture / siege (no defending armies and no independent garrison)
  if (defArmies.length === 0 && !hasIndGarrison) {
    let breached = true;
    const isStorm = atkArmies.some((a) => a.stance === 'storm');
    if (prov.fortHp > 0 && defNationId && !isStorm) {
      const siegeDmg = computeArmySiegePower(atkArmies);
      syncProvinceFortFields(prov, Math.max(0, prov.fortHp - siegeDmg));
      siegedThisTurn.add(provId);
      if (prov.fortHp > 0) {
        breached = false;
        prov.siegeTurns = (prov.siegeTurns || 0) + 1;
        // Persist siege orders automatically & clear departed status so returning besiegers defend their staging province!
        for (const a of atkArmies) {
          const stageProv = findSafeRetreatProvince(state, atkNationId, provId, originMap.get(a.id) ?? originFallback, {
            departedArmyIds,
          });
          if (stageProv !== null) a.provinceId = stageProv;
          departedArmyIds.delete(a.id);
          a.targetProvinceId = provId;
          a.movePath = [provId];
        }
        addEvent(
          state,
          'battle',
          `${atkNation.name} batters the walls of ${prov.name} (${prov.fortHp} wall HP remaining)!`,
          { provinceId: provId, nationId: atkNation.id }
        );
      }
    }

    if (breached) {
      const prevOwner = prov.ownerId;
      occupyTile(state, prov, atkNation);
      prov.siegeTurns = 0;
      if (prov.spire && isFortSpire(prov.spire)) {
        const newMax = getSpireMaxFortHp(prov.spire, atkNation);
        syncProvinceFortFields(prov, Math.round(newMax * 0.6), newMax);
      }
      disbandMuster(prov);
      prov.rallyTargetProvinceId = null;
      prov.rallyTargetArmyId = null;
      if (prov.throneClaimedBy && prov.throneClaimedBy !== atkNation.id) {
        prov.throneClaimedBy = null;
      }
      for (const a of atkArmies) {
        a.provinceId = provId;
        departedArmyIds.delete(a.id);
        if (a.targetProvinceId === provId) {
          a.targetProvinceId = null;
          a.movePath = [];
        }
      }
      let plunderNote = '';
      if (atkNation.factionId === 'krag' && prov.poi) {
        atkNation.gold += 120;
        plunderNote = ' (+120 Gold plunder!)';
      }
      if (turnReport) {
        turnReport.gainedProvinces.push({ nationId: atkNation.id, provinceId: provId, name: prov.name });
        if (prevOwner) turnReport.lostProvinces.push({ nationId: prevOwner, provinceId: provId, name: prov.name });
      }
      addEvent(
        state,
        'conquest',
        `${atkNation.name} seized ${prov.name}${prevOwner ? ` from ${state.nations[prevOwner]?.name || prevOwner}` : ''}!${plunderNote}`,
        { provinceId: provId, nationId: atkNation.id }
      );
      return { captured: true, battle: null };
    }
    return { captured: false, battle: null };
  }

  // Full Dominions 6 Tactical Battle!
  const sides = () => [
    buildBattleSideSpec(state, atkNationId, atkArmies, null, prov),
    defNationId ? buildBattleSideSpec(state, defNationId, defArmies, null, prov) : buildBattleSideSpec(state, null, [], prov.garrison, prov),
  ];

  const bSeed = (baseSeed ^ (provId * 16127) ^ (state.nextBattleSeq * 4099)) >>> 0;
  const ctx = {
    battleId: `battle_${state.nextBattleSeq++}`,
    turn: state.turn,
    provinceId: provId,
    provinceName: prov.name,
    terrain: prov.terrain,
    spire: prov.spire,
    coldShift: season.coldShift,
    climateHeat: computeProvinceClimateHeat(state, prov, season),
    defenderFortBonus: prov.fortHp > 0 ? 2 : 0,
    isSiege: Boolean(prov.fortHp > 0 && defNationId),
    isMeeting: false,
    activeGlobalIds: getAllActiveGlobals(state),
  };

  const replay = yield* stageBattle(state, sides, ctx, bSeed);

  const hosts = [...atkArmies, ...defArmies];
  const carried = settleSpentGems(state, replay, hosts);
  prov.corpses = (prov.corpses || 0) + replay.corpsesCreated;

  const atkWon = replay.winner === 'attacker';
  const permAtkSurvivors = replay.permanentSurvivors?.attacker ?? replay.attacker.survivedCount;
  applyBattleSurvivors(state, replay.survivorSummary.attacker, atkNationId, atkWon, originMap, provId, turnReport, departedArmyIds);

  if (defNationId) {
    applyBattleSurvivors(state, replay.survivorSummary.defender, defNationId, !atkWon, null, provId, turnReport, departedArmyIds);
  } else {
    prov.garrison = atkWon ? [] : (replay.survivorSummary.defenderGarrison || []).map((g) => ({ ...g }));
  }
  awardFallenGems(state, carried, hosts, atkWon ? atkArmies : defArmies, atkWon ? atkNationId : defNationId, prov);

  // Pale Shroud Post-Battle Necromantic Reanimation!
  applyReanimatedUnits(state, replay, atkWon ? atkArmies : defArmies);

  let captured = false;

  if (atkWon) {
    const survivingAtk = atkArmies.filter((a) => a.alive);
    awardFactionVictoryRewards(atkNation, replay.corpsesCreated, prov);

    // Require at least 1 PERMANENT (non-summoned) surviving unit to occupy or breach a fortress!
    if (permAtkSurvivors <= 0 || survivingAtk.length === 0) {
      addEvent(
        state,
        'battle',
        `${atkNation.name}'s summoned spirits slew the defenders of ${prov.name} before fading, leaving no permanent troops to hold it!`,
        { provinceId: provId, battleId: replay.id, nationId: atkNation.id }
      );
    } else {
      let fortBreached = true;
      const isStorm = survivingAtk.some((a) => a.stance === 'storm');
      if (prov.fortHp > 0 && defNationId && !isStorm) {
        const siegeDmg = computeArmySiegePower(survivingAtk);
        syncProvinceFortFields(prov, Math.max(0, prov.fortHp - siegeDmg));
        siegedThisTurn.add(provId);
        if (prov.fortHp > 0) {
          fortBreached = false;
          prov.siegeTurns = (prov.siegeTurns || 0) + 1;
          for (const a of survivingAtk) {
            const stageProv = findSafeRetreatProvince(state, atkNationId, provId, originMap.get(a.id) ?? originFallback, {
              departedArmyIds,
            });
            if (stageProv !== null) a.provinceId = stageProv;
            departedArmyIds.delete(a.id);
            a.targetProvinceId = provId; // Automatically persist siege next turn!
            a.movePath = [provId];
          }
          addEvent(
            state,
            'battle',
            `${atkNation.name} crushed the defenders of ${prov.name} and damaged the walls (${prov.fortHp} HP left)!`,
            { provinceId: provId, battleId: replay.id, nationId: atkNation.id }
          );
        }
      } else if (isStorm && prov.fortHp > 0 && defNationId) {
        syncProvinceFortFields(prov, 0);
        for (const a of survivingAtk) {
          if (a.stance === 'storm') a.stance = 'manual';
        }
        addEvent(
          state,
          'battle',
          `${atkNation.name} stormed the breached walls of ${prov.name}!`,
          { provinceId: provId, battleId: replay.id, nationId: atkNation.id }
        );
      }

      if (fortBreached) {
        const prevOwner = prov.ownerId;
        occupyTile(state, prov, atkNation);
        prov.siegeTurns = 0;
        if (prov.spire && isFortSpire(prov.spire)) {
          const newMax = getSpireMaxFortHp(prov.spire, atkNation);
          syncProvinceFortFields(prov, Math.round(newMax * 0.6), newMax);
        }
        disbandMuster(prov);
        prov.rallyTargetProvinceId = null;
        prov.rallyTargetArmyId = null;
        if (prov.throneClaimedBy && prov.throneClaimedBy !== atkNation.id) {
          prov.throneClaimedBy = null;
        }
        for (const a of survivingAtk) {
          a.provinceId = provId;
          departedArmyIds.delete(a.id);
          if (a.targetProvinceId === provId) {
            a.targetProvinceId = null;
            a.movePath = [];
          }
        }
        let plunderNote = '';
        if (atkNation.factionId === 'krag' && prov.poi) {
          atkNation.gold += 120;
          plunderNote = ' (+120 Gold plunder!)';
        }
        if (turnReport) {
          turnReport.gainedProvinces.push({ nationId: atkNation.id, provinceId: provId, name: prov.name });
          if (prevOwner) turnReport.lostProvinces.push({ nationId: prevOwner, provinceId: provId, name: prov.name });
        }
        addEvent(
          state,
          'battle',
          `${atkNation.name} conquered ${prov.name}${prevOwner ? ` from ${state.nations[prevOwner]?.name || prevOwner}` : ''}! (${replay.attacker.survivedCount} survived, ${replay.defender.losses} foes slain)${plunderNote}`,
          { provinceId: provId, battleId: replay.id, nationId: atkNation.id }
        );
        captured = true;
      }
    }
  } else {
    if (defNationId && state.nations[defNationId]) {
      awardFactionVictoryRewards(state.nations[defNationId], replay.corpsesCreated, null);
    }
    addEvent(
      state,
      'battle',
      `${replay.defender.nationName} repelled ${atkNation.name}'s assault on ${prov.name}!`,
      { provinceId: provId, battleId: replay.id, nationId: defNationId }
    );
  }

  recordBattle(state, replay);
  return { captured, battle: replay };
}

// ---------------------------------------------------------------------------
// Warbands of the independents (their choices are made in wilds.js)
// ---------------------------------------------------------------------------

function bandSideSpec(state, band) {
  return {
    ...buildBattleSideSpec(state, null, []),
    nationName: band.name,
    color: whoIs(band).color,
    unitsOverride: null,
    armies: [{
      id: band.id,
      name: band.commanderUnitId === 'pretender_wyrm' ? band.name : getUnitDef(band.commanderUnitId)?.name || band.name,
      commanderUnitId: band.commanderUnitId,
      commanderHp: band.commanderHp,
      squads: band.squads.map((s) => ({ ...s })),
      subCommanders: [],
      items: createEmptyEquipment(),
      gems: {},
      doctrine: 'balanced',
      formation: 'line',
    }],
  };
}

function settleBandLosses(band, summary, won) {
  const sum = (summary || []).find((s) => s.armyId === band.id);
  const before = getBandPower(band);
  band.squads = (sum?.squads || []).filter((s) => s.count > 0).map((s) => ({ unitId: s.unitId, count: s.count }));
  if (sum?.commanderAlive) band.commanderHp = Math.max(1, Math.round(sum.commanderHp));
  else band.commanderUnitId = null;
  const left = band.squads.length || band.commanderUnitId ? getBandPower(band) : 0;
  // A beaten band with little left scatters into the hills.
  if (!left || (!won && left < Math.max(180, Math.min(before, band.startPower) * 0.35))) band.alive = false;
  if (!band.squads.length) band.squads = [{ unitId: 'ind_wolf', count: 0 }];
}

function bandBattleContext(state, tile, extra) {
  const season = getSeasonForTurn(state.turn);
  return {
    battleId: `battle_${state.nextBattleSeq++}`,
    turn: state.turn,
    provinceId: tile.id,
    provinceName: tile.name,
    terrain: tile.terrain,
    spire: tile.spire,
    coldShift: season.coldShift,
    climateHeat: computeProvinceClimateHeat(state, tile, season),
    defenderFortBonus: 0,
    isSiege: false,
    isMeeting: true,
    activeGlobalIds: getAllActiveGlobals(state),
    ...extra,
  };
}

/** One battle between a warband and one nation's hosts on a tile. Returns whether the band won. */
function* fightBand(state, { band, nationId, armies, tile, bandAttacks, origins = null, departed = new Set(), turnReport, turnBattles }) {
  const nation = state.nations[nationId];
  // Striking first at a people that kept to itself makes an enemy of all of them.
  const wronged = !bandAttacks && !isThreat(state, band, nationId) && offend(state, band.kind, nationId);
  const sides = () => {
    const pair = [bandSideSpec(state, band), buildBattleSideSpec(state, nationId, armies, null, tile)];
    return bandAttacks ? pair : pair.reverse();
  };
  const walled = bandAttacks && tile.ownerId === nationId && tile.fortMaxHp > 0;
  const ctx = bandBattleContext(state, tile, walled ? { defenderFortBonus: tile.fortHp > 0 ? 2 : 1, isMeeting: false } : {});
  const seed = (state.seed ^ Math.imul(state.turn, 40503) ^ (tile.id * 16127) ^ (state.nextBattleSeq * 4099)) >>> 0;
  const replay = yield* stageBattle(state, sides, ctx, seed);

  const carried = settleSpentGems(state, replay, armies);
  tile.corpses = (tile.corpses || 0) + replay.corpsesCreated;
  const bandWon = (replay.winner === 'attacker') === Boolean(bandAttacks);
  const [bandSide, hostSide] = bandAttacks ? ['attacker', 'defender'] : ['defender', 'attacker'];
  settleBandLosses(band, replay.survivorSummary[bandSide], bandWon);
  applyBattleSurvivors(state, replay.survivorSummary[hostSide], nationId, !bandWon, origins, tile.id, turnReport, departed,
    { allowPreferredAsBattleProv: Boolean(origins) });
  awardFallenGems(state, carried, armies, bandWon ? [] : armies, bandWon ? null : nationId, tile);

  const meta = { provinceId: tile.id, battleId: replay.id, nationId };
  if (bandWon) {
    addEvent(state, 'battle', `${band.name} defeated ${nation.name} at ${tile.name}.`, meta);
  } else {
    applyReanimatedUnits(state, replay, armies);
    awardFactionVictoryRewards(nation, replay.corpsesCreated, null);
    let spoils = '';
    if (!band.alive) {
      const bounty = bandBounty(band);
      nation.gold += bounty.gold;
      nation.gems[bounty.path] = (nation.gems[bounty.path] || 0) + bounty.gems;
      spoils = ` Spoils: +${bounty.gold} gold${bounty.gems ? `, +${bounty.gems} ${MAGIC_PATHS[bounty.path].gemName}` : ''}.`;
      state.wilds.stats.destroyed++;
    }
    addEvent(state, 'battle', `${nation.name} ${band.alive ? 'drove off' : 'destroyed'} ${band.name} at ${tile.name}.${spoils}`, meta);
  }
  if (wronged) {
    addEvent(state, 'conquest', `${nation.name} struck first. ${whoIs(band).name} will not forget it.`, meta);
  }
  state.wilds.stats.battles++;
  turnBattles.push(replay);
  recordBattle(state, replay);
  return bandWon;
}

// Two bands at each other's throats. Fought out in full only where the player can watch.
// Returns whether `band`, the attacker, won.
function fightRivals(state, { band, rival, tile, staged, turnBattles }) {
  if (!staged) {
    const strength = getBandPower(band), other = getBandPower(rival);
    const seed = (state.seed ^ Math.imul(state.turn, 52711) ^ Math.imul(rival.provinceId + 1, 9973) ^ band.id.length * 7919 ^ Math.round(other)) >>> 0;
    const won = strength * (0.8 + (Math.imul(seed, 2654435761) >>> 0) / 4294967296 * 0.4) > other;
    const [winner, loser] = won ? [band, rival] : [rival, band];
    const odds = won ? other / strength : strength / other;
    const left = Math.max(0.35, 1 - Math.min(1, odds) ** 1.5 * 0.6);
    const before = getBandPower(loser);
    for (const s of winner.squads) s.count = Math.max(1, Math.round(s.count * left));
    for (const s of loser.squads) s.count = Math.round(s.count * 0.25 * odds);
    loser.squads = loser.squads.filter((s) => s.count > 0);
    if (loser.commanderUnitId && odds < 0.9) loser.commanderUnitId = null;
    if (!loser.squads.length || getBandPower(loser) < Math.max(120, before * 0.15)) loser.alive = false;
    return won;
  }
  const atk = bandSideSpec(state, band), def = bandSideSpec(state, rival);
  const ctx = bandBattleContext(state, tile);
  const seed = (state.seed ^ Math.imul(state.turn, 52711) ^ (tile.id * 9973) ^ (state.nextBattleSeq * 7919)) >>> 0;
  const replay = simulateBattle(atk, def, ctx, seed);
  attachReplayMetadata(replay, atk, def, ctx, seed);
  const won = replay.winner === 'attacker';
  tile.corpses = (tile.corpses || 0) + replay.corpsesCreated;
  settleBandLosses(band, replay.survivorSummary.attacker, won);
  settleBandLosses(rival, replay.survivorSummary.defender, !won);
  addEvent(state, 'battle', `${band.name} fell upon ${rival.name} near ${tile.name}. ${won ? band.name : rival.name} hold the field.`,
    { provinceId: tile.id, battleId: replay.id, nationId: state.playerNationId });
  turnBattles.push(replay);
  recordBattle(state, replay);
  return won;
}

// Hosts that march onto a band's ground fight it before anything else there.
function* meetWarbands(state, plannedMoves, remaining, turnReport, turnBattles) {
  if (!state.warbands?.length) return plannedMoves;
  const departed = new Set(plannedMoves.map((mv) => mv.army.id));
  const beaten = new Set();
  for (const band of state.warbands) {
    const tile = state.map.provinces[band.provinceId];
    const nations = [...new Set(plannedMoves.filter((mv) => mv.destProvId === tile.id).map((mv) => mv.army.nationId))];
    for (const nationId of nations) {
      const moves = plannedMoves.filter((mv) => mv.destProvId === tile.id && mv.army.nationId === nationId && mv.army.alive && !beaten.has(mv.army.id));
      if (!band.alive || !moves.length) continue;
      const armies = moves.map((mv) => mv.army);
      for (const a of armies) remaining.delete(a.id);
      const bandWon = yield* fightBand(state, {
        band, nationId, armies, tile, bandAttacks: false, departed, turnReport, turnBattles,
        origins: new Map(moves.map((mv) => [mv.army.id, mv.originProvId])),
      });
      for (const a of armies) if (bandWon || !a.alive) {
        beaten.add(a.id);
        a.movePath = [];
        a.targetProvinceId = null;
      }
      if (band.alive && !bandWon) {
        // Driven off its ground: back toward the lair, away from hosts.
        const home = state.map.provinces[band.lairId];
        const free = tile.neighbors.map((id) => state.map.provinces[id])
          .filter((p) => canEnterTile(p, getIndependent(band.kind).caps) && !(p.ownerId && p.fortHp > 0) && (p.ownerId || !p.garrison?.length) && !state.armies.some((a) => a.alive && a.provinceId === p.id) && !bandsOn(state, p.id).length)
          .sort((a, b) => Math.hypot(a.col - home.col, a.row - home.row) - Math.hypot(b.col - home.col, b.row - home.row) || a.id - b.id)[0];
        if (free) {
          band.provinceId = free.id;
          band.raids = 0;
        } else band.alive = false;
      }
    }
  }
  return plannedMoves.filter((mv) => !beaten.has(mv.army.id));
}

function wildsHelpers(state, turnReport, turnBattles, siegedThisTurn) {
  return {
    siegedThisTurn,
    getArmyPower,
    addEvent: (category, text, meta) => addEvent(state, category, text, meta),
    fightBand: (args) => fightBand(state, { ...args, turnReport, turnBattles }),
    fightRivals: (args) => fightRivals(state, { ...args, turnBattles }),
    setFortHp: (tile, hp) => syncProvinceFortFields(tile, hp),
    loseSite(tile, band) {
      const nationId = tile.ownerId;
      tile.ownerId = null;
      tile.throneClaimedBy = null;
      tile.recruitQueue = [];
      tile.instantMuster = null;
      tile.musterInto = null;
      tile.rallyTargetProvinceId = null;
      tile.rallyTargetArmyId = null;
      tile.siegeTurns = 0;
      if (tile.spire && isFortSpire(tile.spire)) {
        const max = getSpireMaxFortHp(tile.spire, null);
        syncProvinceFortFields(tile, Math.round(max * 0.4), max);
      }
      turnReport.lostProvinces.push({ nationId, provinceId: tile.id, name: tile.name });
      addEvent(state, 'conquest', `${band.name} took ${tile.name} from ${state.nations[nationId]?.name || 'its owner'}. Raiders will come from there until it is retaken.`,
        { provinceId: tile.id, nationId });
    },
  };
}

function processAutomatedStances(state, rng) {
  const claimedExpandTargets = new Map(); // nationId -> Set<provId>

  for (const army of state.armies) {
    if (!army.alive) continue;
    const nation = state.nations[army.nationId];
    if (!nation || !nation.alive) continue;
    const curProv = state.map.provinces[army.provinceId];
    if (!curProv) continue;

    if (army.stance === 'preach') {
      const prof = getCommanderProfile(army);
      if (!prof.hasPriestInHost) {
        army.stance = 'hold';
        continue;
      }
      const maxDom = (nation.dominionStrength || 5) + 2;
      const before = curProv.dominion[nation.id] || 0;
      curProv.dominion[nation.id] = Math.min(maxDom, before + 2);
      // Push back rival dominion candles on this tile
      for (const otherId of Object.keys(curProv.dominion || {})) {
        if (otherId !== nation.id && curProv.dominion[otherId] > 0) {
          curProv.dominion[otherId] = Math.max(0, curProv.dominion[otherId] - 1);
        }
      }
      // Radiate +1 Dominion candle to up to 2 neighboring tiles
      const neigh = (curProv.neighbors || []).slice(0, 4);
      let spreadCount = 0;
      for (const nId of neigh) {
        const np = state.map.provinces[nId];
        if (!np) continue;
        const nCur = np.dominion[nation.id] || 0;
        if (nCur < (nation.dominionStrength || 5)) {
          np.dominion[nation.id] = nCur + 1;
          spreadCount++;
          if (spreadCount >= 2) break;
        }
      }
      // Also accelerates dormant or fallen Pretender awakening by 1 turn!
      let awakeNote = '';
      if (nation.pretender && !nation.pretender.awake) {
        if (!nation.pretender.alive && nation.pretender.respawnTurn > state.turn + 1) {
          nation.pretender.respawnTurn -= 1;
          awakeNote = ' (Pretender recall hastened by 1 turn!)';
        } else if (nation.pretender.alive && nation.pretender.awakeTurn > state.turn + 1) {
          nation.pretender.awakeTurn -= 1;
          awakeNote = ' (Pretender awakening hastened by 1 turn!)';
        }
      }
      if (nation.isPlayer) {
        addEvent(
          state,
          'magic',
          `${army.name} preaches in ${curProv.name} (+2 Dominion here${spreadCount > 0 ? `, +1 to ${spreadCount} adjacent tile${spreadCount > 1 ? 's' : ''}` : ''}).${awakeNote}`,
          { provinceId: curProv.id, nationId: nation.id, armyId: army.id }
        );
      }
    } else if (army.stance === 'auto_expand' && army.targetProvinceId === null) {
      const caps = army.capabilities || getArmyCapabilities(army);
      const myPow = getArmyPower(army, nation);
      if (!claimedExpandTargets.has(nation.id)) claimedExpandTargets.set(nation.id, new Set());
      const claimed = claimedExpandTargets.get(nation.id);

      const minRatioFor = (p) => {
        if (!p.ownerId && !isFortSpire(p.spire) && (p.fortHp || 0) <= 0) return 1.25;
        return 1.55;
      };

      // 1. Prefer immediately adjacent safely conquerable provinces (fanning out via claimed set!)
      let bestId = null;
      let bestScore = -Infinity;
      for (const nId of curProv.neighbors || []) {
        const np = state.map.provinces[nId];
        if (!np || np.ownerId === nation.id) continue;
        if (typeof canEnterTile === 'function' && !canEnterTile(np, caps)) continue;
        const defPow = getProvinceDefensePower(state, nId, nation.id);
        const ratio = myPow / Math.max(1, defPow);
        if (ratio >= minRatioFor(np)) {
          const cappedRatio = Math.min(2.4, ratio);
          let sc =
            cappedRatio * 20 + (np.poi ? 38 : 0) +
            (np.ownerId ? 0 : 18) +
            (isThroneSpire(np.spire) && ratio >= 1.6 ? 26 : 0) -
            (claimed.has(nId) ? 28 : 0);
          if (sc > bestScore) {
            bestScore = sc;
            bestId = nId;
          }
        }
      }

      // 2. No adjacent safe target -> BFS across FRIENDLY roads to a frontier bordering a safely conquerable target!
      let bestPath = null;
      if (bestId === null) {
        let bestFarScore = -Infinity;
        for (const p of state.map.provinces) {
          if (p.ownerId === nation.id) continue;
          if (typeof canEnterTile === 'function' ? !canEnterTile(p, caps) : !p.passable) continue;
          const defPow = getProvinceDefensePower(state, p.id, nation.id);
          const ratio = myPow / Math.max(1, defPow);
          if (ratio < minRatioFor(p)) continue;

          // Find shortest safe friendly path to an owned province adjacent to target p
          const friendlyStaging = (p.neighbors || []).filter(
            (nId) => state.map.provinces[nId]?.ownerId === nation.id
          );
          let shortestPath = null;
          for (const stageId of friendlyStaging) {
            const pathToStage =
              stageId === curProv.id ? [] : findProvincePath(state, curProv.id, stageId, nation.id, true, caps);
            if (pathToStage === null) continue;
            const fullPath = [...pathToStage, p.id];
            if (!shortestPath || fullPath.length < shortestPath.length) {
              shortestPath = fullPath;
            }
          }
          if (!shortestPath || shortestPath.length === 0) continue;

          const sc =
            100 -
            shortestPath.length * 18 + (p.poi ? 38 : 0) +
            Math.min(2.2, ratio) * 12 +
            (p.ownerId ? 0 : 14) +
            (isThroneSpire(p.spire) && ratio >= 1.6 ? 22 : 0) -
            (claimed.has(p.id) ? 25 : 0);
          if (sc > bestFarScore) {
            bestFarScore = sc;
            bestId = p.id;
            bestPath = shortestPath;
          }
        }
      }

      if (bestId !== null) {
        claimed.add(bestId);
        army.autoExpandBlockedNotified = false;
        army.movePath = bestPath || [bestId];
        army.targetProvinceId = army.movePath.at(-1);
      } else if (!army.autoExpandBlockedNotified && nation.isPlayer) {
        army.autoExpandBlockedNotified = true;
        addEvent(
          state,
          'system',
          `${army.name} (Auto-Expand) finds no safely conquerable targets nearby — reinforce or issue manual orders.`,
          { provinceId: curProv.id, nationId: nation.id, armyId: army.id }
        );
      }
    } else if (army.stance === 'auto_search' || isLocalSearch(army.stance)) {
      const localOnly = isLocalSearch(army.stance);
      if (localOnly) {
        army.stance = 'hold';
        army.movePath = [];
        army.targetProvinceId = null;
      }
      const paths = getEffectiveCommanderPaths(army);

      // Non-mages CANNOT search Magic Sites!
      if (!Object.values(paths).some((v) => v > 0)) {
        if (!localOnly) army.stance = 'manual';
        if (nation.isPlayer) {
          addEvent(state, 'system', `${army.name} has no magic paths and cannot search for Magic Sites.`, {
            provinceId: curProv.id,
            nationId: nation.id,
            armyId: army.id,
          });
        }
        continue;
      }

      // A mage finds only sites of its own paths, and none deeper than its skill.
      const searchTile = resolveStructureAnchor(state, curProv) || curProv;
      if (searchTile.ownerId === nation.id && provinceNeedsSearchForPaths(searchTile, nation.id, paths)) {
        const found = searchProvince(searchTile, nation.id, paths);
        const depth = PATH_LIST.filter((p) => paths[p] > 0)
          .map((p) => `${MAGIC_PATHS[p].name} to ${Math.min(SITE_MAX_LEVEL, paths[p])}`)
          .join(', ');
        if (found.length || (localOnly && nation.isPlayer)) {
          addEvent(
            state,
            'site',
            `${army.name} searched ${searchTile.name} (${depth}) and found ${found.length ? describeSites(found) : 'no hidden sites'}.`,
            { provinceId: searchTile.id, nationId: nation.id, armyId: army.id }
          );
        }
      } else if (localOnly && nation.isPlayer) {
        addEvent(state, 'site', `${army.name} could search no deeper in ${searchTile.name}.`, {
          provinceId: searchTile.id,
          nationId: nation.id,
        });
      }

      if (localOnly) continue;
      // March strictly across friendly roads toward the nearest reachable unsearched friendly province!
      if (army.targetProvinceId === null) {
        let bestPath = null;
        for (const p of state.map.provinces) {
          if (p.ownerId !== nation.id || p.id === curProv.id) continue;
          if (!provinceNeedsSearchForPaths(p, nation.id, paths)) continue;
          const safePath = findProvincePath(state, curProv.id, p.id, nation.id, true);
          if (safePath && safePath.length > 0 && (!bestPath || safePath.length < bestPath.length)) {
            bestPath = safePath;
          }
        }
        if (bestPath) {
          army.movePath = bestPath;
          army.targetProvinceId = bestPath.at(-1);
        }
        // If all reachable friendly provinces are searched this deep, keep stance='auto_search'
        // so the mage studies passively for RP and automatically resumes when new provinces are conquered!
      }
    }
  }
}

/** `purses` is what each realm could spend when the turn began, so training never outruns what the player was shown. */
function processRecruitmentAndRallies(state, turnReport = null, purses = {}) {
  for (const nation of Object.values(state.nations || {})) {
    if (!nation || !nation.alive) continue;
    const held = { gold: nation.gold, iron: nation.iron, unique: nation.uniqueResource?.amount || 0 };
    const purse = purses[nation.id] || held;
    for (const key of ['gold', 'iron', 'unique']) purse[key] = Math.min(purse[key], held[key]);

    for (const { prov, info } of getRecruitableHubs(state, nation.id)) {
      // Clear any stale legacy rally pointers
      prov.rallyTargetProvinceId = null;
      prov.rallyTargetArmyId = null;

      const ready = [];
      const underway = [];
      for (const x of prov.training || []) {
        const left = x.turnsLeft - 1;
        if (left > 0) underway.push({ ...x, turnsLeft: left });
        else ready.push({ ud: getUnitDef(x.unitId), count: x.count });
      }

      if (prov.recruitQueue?.length) {
        const before = { ...purse };
        const capacity = Math.max(1, info.maxBatches || 2) * MUSTER_SLOT - getInstantMuster(state, prov.id).weight;
        const step = stepMuster(state, nation.id, prov.recruitQueue, Boolean(prov.recruitLoop), Math.max(0, capacity), purse);
        prov.recruitQueue = step.next;
        nation.gold = Math.max(0, nation.gold - (before.gold - purse.gold));
        nation.iron = Math.max(0, nation.iron - (before.iron - purse.iron));
        if (nation.uniqueResource) {
          nation.uniqueResource.amount = Math.max(0, (nation.uniqueResource.amount || 0) - (before.unique - purse.unique));
        }
        for (const { ud, fit, qty, cost, waitReason } of step.starts) {
          if (fit) {
            const wait = getTrainTurns(ud) - 1;
            if (wait > 0) underway.push({ unitId: ud.id, count: fit, turnsLeft: wait });
            else ready.push({ ud, count: fit });
          } else if (qty && waitReason !== 'capacity') {
            const names = { gold: 'g', iron: 'i', unique: ` ${nation.uniqueResource?.name || 'Unique'}` };
            const shortfall = Object.keys(names)
              .filter((key) => cost[key] > purse[key])
              .map((key) => `${Math.ceil(cost[key] - purse[key])}${names[key]}`)
              .join(', ');
            if (shortfall) {
              turnReport?.stalledQueues.push({
                nationId: nation.id,
                provinceId: prov.id,
                provinceName: prov.name,
                unitId: ud.id,
                unitName: ud.name,
                shortfall,
                reason: `Short ${shortfall}`,
              });
            }
          }
        }
      }
      prov.training = underway;

      for (const { ud, count } of ready) {
        if (!ud) continue;
        turnReport?.newlyRecruited.push({
          nationId: nation.id,
          provinceId: prov.id,
          unitId: ud.id,
          name: ud.name,
          count,
        });
        if (!ud.isCommander) {
          placeRecruits(state, prov, nation.id, ud.id, count);
          continue;
        }
        for (let i = 0; i < count; i++) {
          createArmy(state, { nationId: nation.id, provinceId: prov.id, commanderUnitId: ud.id, squads: [] });
        }
      }
    }
  }
}

function spreadDominionCandles(state, rng) {
  for (const nation of Object.values(state.nations)) {
    if (!nation.alive) continue;
    const cap = state.map.provinces[nation.capitalProvinceId];

    // Sources of Dominion projection: Capital (strong), Citadels, Claimed Thrones, Awake Pretender
    const sources = [];
    if (cap && cap.ownerId === nation.id) sources.push({ prov: cap, str: 2 });
    for (const p of state.map.provinces) {
      if (p.ownerId !== nation.id || isSecondaryStructureTile(p)) continue;
      if (p.spire === 'citadel' || p.poi === 'temple_shrine' || (isThroneSpire(p.spire) && p.throneClaimedBy === nation.id)) {
        sources.push({ prov: p, str: 1 });
      }
    }
    if (nation.pretender?.awake && nation.pretender.armyId) {
      const pArmy = state.armies.find((a) => a.id === nation.pretender.armyId && a.alive);
      if (pArmy) {
        const pp = state.map.provinces[pArmy.provinceId];
        if (pp) sources.push({ prov: pp, str: 2 });
      }
    }

    for (const src of sources) {
      const maxDom = nation.dominionStrength || 5;
      const cur = src.prov.dominion[nation.id] || 0;
      if (cur < maxDom) {
        src.prov.dominion[nation.id] = Math.min(maxDom, cur + 1);
      }
      // Spread candle into one neighbor per source
      if ((src.prov.neighbors || []).length > 0 && rng.chance(0.55)) {
        const targetProv = state.map.provinces[rng.pick(src.prov.neighbors)];
        if (targetProv) {
          const nCur = targetProv.dominion[nation.id] || 0;
          if (nCur < maxDom - 1) {
            targetProv.dominion[nation.id] = nCur + 1;
          }
        }
      }
    }
  }

  // Recompute dominantNationId for every province
  for (const p of state.map.provinces) {
    let bestId = null;
    let bestVal = 0;
    for (const [nId, val] of Object.entries(p.dominion || {})) {
      if (val > bestVal && state.nations[nId]?.alive) {
        bestVal = val;
        bestId = nId;
      }
    }
    p.dominantNationId = bestVal > 0 ? bestId : null;
  }
}

function findBestOwnedSpawnProvince(state, nation) {
  const capProv = state.map.provinces[nation.capitalProvinceId];
  if (capProv && capProv.ownerId === nation.id) return capProv;
  const ownedFort = state.map.provinces.find((p) => p.ownerId === nation.id && isFortSpire(p.spire));
  if (ownedFort) return ownedFort;
  return state.map.provinces.find((p) => p.ownerId === nation.id) || null;
}

function processPretenderAwakeningAndRespawn(state, turnReport = null) {
  for (const nation of Object.values(state.nations)) {
    if (!nation.alive) continue;
    const pret = nation.pretender;
    const spawnProv = findBestOwnedSpawnProvince(state, nation);

    if (pret) {
      // Scheduled Dormant / Imprisoned Awakening — ONLY flip awake=true if a valid spawn province exists!
      if (!pret.awake && pret.alive && state.turn >= pret.awakeTurn && spawnProv) {
        pret.awake = true;
        const pretArmy = createArmy(state, {
          nationId: nation.id,
          provinceId: spawnProv.id,
          commanderUnitId: pret.unitId,
          squads: [],
          name: pret.name,
        });
        pret.armyId = pretArmy.id;
        const msg = `${pret.name} AWAKENS in ${spawnProv.name} to lead ${nation.name}!`;
        addEvent(state, 'pretender', msg, { provinceId: spawnProv.id, nationId: nation.id });
        if (turnReport) turnReport.pretenderEvents.push({ nationId: nation.id, text: msg });
      }

      // Fallen Pretender Respawn via Priests' Call of Awakening — delay safely if landless!
      if (!pret.alive && pret.respawnTurn && state.turn >= pret.respawnTurn && spawnProv) {
        pret.alive = true;
        pret.awake = true;
        pret.respawnTurn = null;
        const pretArmy = createArmy(state, {
          nationId: nation.id,
          provinceId: spawnProv.id,
          commanderUnitId: pret.unitId,
          squads: [],
          name: pret.name,
        });
        pret.armyId = pretArmy.id;
        const msg = `${pret.name} has been recalled from the Void in ${spawnProv.name}!`;
        addEvent(state, 'pretender', msg, { provinceId: spawnProv.id, nationId: nation.id });
        if (turnReport) turnReport.pretenderEvents.push({ nationId: nation.id, text: msg });
      }
    }

    // Chalice Vampire Lords & Blood Duchesses reform cleanly at Capital / Citadel Spire!
    if (Array.isArray(nation.pendingVampireRespawns) && nation.pendingVampireRespawns.length > 0 && spawnProv) {
      const stillPending = [];
      for (const vp of nation.pendingVampireRespawns) {
        if (state.turn >= vp.respawnTurn) {
          const vampArmy = createArmy(state, {
            nationId: nation.id,
            provinceId: spawnProv.id,
            commanderUnitId: vp.unitId,
            squads: [],
            name: vp.name,
          });
          if (vp.items) {
            vampArmy.items = { ...vp.items };
            syncArmyDerivedFields(state, vampArmy);
          }
          addEvent(state, 'magic', `${vp.name} reforms from crimson mist in ${spawnProv.name}!`, {
            provinceId: spawnProv.id,
            nationId: nation.id,
          });
        } else {
          stillPending.push(vp);
        }
      }
      nation.pendingVampireRespawns = stillPending;
    }
  }
}

function processAutoClaimThrones(state, turnReport = null) {
  if (state.autoClaimThrones === false) return;
  for (const prov of state.map.provinces) {
    if (isSecondaryStructureTile(prov)) continue;
    if (!prov.ownerId || !isThroneSpire(prov.spire) || prov.throneClaimedBy === prov.ownerId) continue;
    const res = claimThrone(state, prov.id);
    if (res.ok && turnReport) {
      turnReport.throneEvents.push({
        nationId: prov.ownerId,
        provinceId: prov.id,
        provinceName: prov.name,
        thronePts: res.thronePts,
      });
    }
  }
}

function applyGlobalEnchantmentTurnEffects(state) {
  for (const g of state.globalEnchantments || []) {
    const nation = state.nations[g.nationId];
    if (!nation || !nation.alive) continue;
    if (g.spellId === 'utterdark') {
      // Utterdark raises 2 skeletons per turn at caster's capital/citadel
      const spawnProv = findBestOwnedSpawnProvince(state, nation);
      if (spawnProv) {
        const host = state.armies.find(
          (a) =>
            a.alive &&
            a.nationId === nation.id &&
            a.provinceId === spawnProv.id &&
            a.stance !== 'auto_search' &&
            a.stance !== 'auto_research'
        );
        addTroops(state, host || ensureGarrison(state, spawnProv, nation.id), 'shroud_skeleton', 2);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Master Simultaneous WeGo Turn Resolution
// ---------------------------------------------------------------------------

function* resolveMarchStep(state, plannedMoves, remaining, turnSeed, turnReport, turnBattles, siegedThisTurn) {
  updateVision(state);
  plannedMoves = yield* meetWarbands(state, plannedMoves, remaining, turnReport, turnBattles);
  const departedArmyIds = new Set(plannedMoves.map(mv => mv.army.id));
  // Apply peaceful friendly arrivals first; queue hostile arrivals for simultaneous battle resolution
  const incomingByProv = new Map(); // provId -> Map<nationId, Array<{ army, originProvId, entryProvId }>>

  for (const mv of plannedMoves) {
    const destProv = state.map.provinces[mv.destProvId];
    if (!destProv) continue;
    if (destProv.ownerId === mv.army.nationId) {
      mv.army.provinceId = mv.destProvId;
      // Army arrived safely at friendly destination and CAN defend destProv if attacked this turn
      departedArmyIds.delete(mv.army.id);
    } else {
      if (!incomingByProv.has(mv.destProvId)) incomingByProv.set(mv.destProvId, new Map());
      const byNation = incomingByProv.get(mv.destProvId);
      if (!byNation.has(mv.army.nationId)) byNation.set(mv.army.nationId, []);
      byNation.get(mv.army.nationId).push({
        army: mv.army,
        originProvId: mv.originProvId,
        entryProvId: mv.entryProvId,
      });
    }
  }

  // --- STEP 3.5: Crossed Marches (Simultaneous Open-Field Meeting Engagements!) ---
  // Matches on entryProvId -> destProvId so both 1-step (X->Y vs Y->X) and multi-step
  // marches (W->X->Y vs Z->Y->X) crossing opposite directions along the same border edge always clash!
  const season = getSeasonForTurn(state.turn);
  const processedPairs = new Set();

  for (const [destY, nationsToY] of incomingByProv.entries()) {
    for (const nationA of [...nationsToY.keys()]) {
      // Group live entries by border-crossing province X (entryProvId)
      const originsX = new Set(
        (nationsToY.get(nationA) || []).filter((e) => e.army.alive).map((e) => e.entryProvId)
      );
      for (const originX of originsX) {
        const edgeKey = originX < destY ? `${originX}:${destY}` : `${destY}:${originX}`;

        const nationsToX = incomingByProv.get(originX);
        if (!nationsToX) continue;

        // Find an opposing nation crossing Y -> X simultaneously along the same border edge!
        for (const nationB of [...nationsToX.keys()]) {
          if (nationB === nationA) continue;
          const pairNations = nationA < nationB ? `${nationA}:${nationB}` : `${nationB}:${nationA}`;
          const pairKey = `${edgeKey}|${pairNations}`;
          if (processedPairs.has(pairKey)) continue;

          const liveEntriesA = nationsToY.get(nationA) || [];
          const liveEntriesB = nationsToX.get(nationB) || [];
          const crossingA = liveEntriesA.filter((e) => e.army.alive && e.entryProvId === originX);
          const crossingB = liveEntriesB.filter((e) => e.army.alive && e.entryProvId === destY);
          if (crossingA.length === 0 || crossingB.length === 0) continue;

          for (const e of [...crossingA, ...crossingB]) remaining.delete(e.army.id);
          processedPairs.add(pairKey);
          const provX = state.map.provinces[originX];
          const provY = state.map.provinces[destY];
          const sides = () => [
            buildBattleSideSpec(state, nationA, crossingA.map((e) => e.army), null, provX),
            buildBattleSideSpec(state, nationB, crossingB.map((e) => e.army), null, provY),
          ];
          const bSeed = (turnSeed ^ (originX * 7919) ^ (destY * 9973) ^ (state.nextBattleSeq * 3571)) >>> 0;
          const ctx = {
            battleId: `battle_${state.nextBattleSeq++}`,
            turn: state.turn,
            provinceId: originX,
            provinceName: `${provX?.name || 'Border'} – ${provY?.name || 'Road'}`,
            terrain: provX?.terrain || 'plains',
            spire: null,
            coldShift: season.coldShift,
            climateHeat: computeProvinceClimateHeat(state, provX, season),
            defenderFortBonus: 0,
            isSiege: false,
            isMeeting: true,
            activeGlobalIds: getAllActiveGlobals(state),
          };

          const replay = yield* stageBattle(state, sides, ctx, bSeed);
          const hostsA = crossingA.map((e) => e.army);
          const hostsB = crossingB.map((e) => e.army);
          const carried = settleSpentGems(state, replay, [...hostsA, ...hostsB]);
          if (provX) provX.corpses = (provX.corpses || 0) + Math.ceil(replay.corpsesCreated / 2);
          if (provY) provY.corpses = (provY.corpses || 0) + Math.floor(replay.corpsesCreated / 2);

          const aWon = replay.winner === 'attacker';
          const originMapA = new Map(crossingA.map((e) => [e.army.id, originX]));
          const originMapB = new Map(crossingB.map((e) => [e.army.id, destY]));
          // Pass opponent destination as battleProvId + allowPreferredAsBattleProv so losing column returns to its own origin!
          applyBattleSurvivors(
            state,
            replay.survivorSummary.attacker,
            nationA,
            aWon,
            originMapA,
            destY,
            turnReport,
            departedArmyIds,
            { allowPreferredAsBattleProv: true }
          );
          applyBattleSurvivors(
            state,
            replay.survivorSummary.defender,
            nationB,
            !aWon,
            originMapB,
            originX,
            turnReport,
            departedArmyIds,
            { allowPreferredAsBattleProv: true }
          );
          awardFallenGems(state, carried, [...hostsA, ...hostsB], aWon ? hostsA : hostsB, aWon ? nationA : nationB, provX);

          // Pale Shroud / necromantic post-battle reanimation applies in meeting engagements too!
          applyReanimatedUnits(
            state,
            replay,
            aWon ? crossingA.map((e) => e.army) : crossingB.map((e) => e.army)
          );

          // Losing column falls back to its origin province and permanently cancels its forward assault!
          if (aWon) {
            awardFactionVictoryRewards(state.nations[nationA], replay.corpsesCreated, null);
            const fallenB = new Set(crossingB.map((e) => e.army.id));
            nationsToX.set(
              nationB,
              (nationsToX.get(nationB) || []).filter((e) => !fallenB.has(e.army.id))
            );
            for (const e of crossingB) {
              if (e.army.alive) {
                departedArmyIds.delete(e.army.id);
              }
            }
          } else {
            awardFactionVictoryRewards(state.nations[nationB], replay.corpsesCreated, null);
            const fallenA = new Set(crossingA.map((e) => e.army.id));
            nationsToY.set(
              nationA,
              (nationsToY.get(nationA) || []).filter((e) => !fallenA.has(e.army.id))
            );
            for (const e of crossingA) {
              if (e.army.alive) {
                departedArmyIds.delete(e.army.id);
              }
            }
          }

          addEvent(
            state,
            'battle',
            `Meeting Engagement! ${state.nations[nationA]?.name} and ${state.nations[nationB]?.name} clashed on the road between ${provX?.name} and ${provY?.name}!`,
            { provinceId: aWon ? destY : originX, battleId: replay.id, nationId: aWon ? nationA : nationB }
          );
          turnBattles.push(replay);
          recordBattle(state, replay);
          if (!aWon) break;
        }
      }
    }
  }

  // --- STEP 4: Resolve Battles & Sieges in All Contested Provinces ---

  for (const [provId, attackersByNation] of incomingByProv.entries()) {
    const prov = state.map.provinces[provId];
    if (!prov) continue;

    // 4a. If multiple rival nations attack the same province on the same turn, clash to determine the challenger!
    const challengerIds = [...attackersByNation.keys()].filter(
      (nId) => (attackersByNation.get(nId) || []).some((e) => e.army.alive)
    );
    if (challengerIds.length === 0) continue;

    // Even friendly reinforcements stop when they participate in a defence.
    const defenders = state.armies.filter(a => a.alive && a.provinceId === provId && !departedArmyIds.has(a.id));
    if (challengerIds.length > 1 || defenders.length || prov.garrison.length || (prov.ownerId && prov.fortHp)) {
      for (const a of defenders) remaining.delete(a.id);
      for (const entries of attackersByNation.values()) for (const e of entries) remaining.delete(e.army.id);
    }
    let activeAttackerNationId = challengerIds[0];

    for (let i = 1; i < challengerIds.length; i++) {
      const rivalId = challengerIds[i];
      const groupA = attackersByNation.get(activeAttackerNationId).filter((e) => e.army.alive);
      const groupB = attackersByNation.get(rivalId).filter((e) => e.army.alive);
      if (groupA.length === 0) {
        activeAttackerNationId = rivalId;
        continue;
      }
      if (groupB.length === 0) continue;

      const challengerId = activeAttackerNationId;
      const sides = () => [
        buildBattleSideSpec(state, challengerId, groupA.map((e) => e.army), null, prov),
        buildBattleSideSpec(state, rivalId, groupB.map((e) => e.army), null, prov),
      ];
      const bSeed = (turnSeed ^ (provId * 9973) ^ (state.nextBattleSeq * 7919)) >>> 0;
      const ctx = {
        battleId: `battle_${state.nextBattleSeq++}`,
        turn: state.turn,
        provinceId: provId,
        provinceName: prov.name,
        terrain: prov.terrain,
        spire: prov.spire,
        coldShift: season.coldShift,
        climateHeat: computeProvinceClimateHeat(state, prov, season),
        defenderFortBonus: 0,
        isSiege: false,
        isMeeting: true,
        activeGlobalIds: getAllActiveGlobals(state),
      };

      const replay = yield* stageBattle(state, sides, ctx, bSeed);

      const hostsA = groupA.map((e) => e.army);
      const hostsB = groupB.map((e) => e.army);
      const carried = settleSpentGems(state, replay, [...hostsA, ...hostsB]);
      prov.corpses = (prov.corpses || 0) + replay.corpsesCreated;

      const aWon = replay.winner === 'attacker';
      const originMapA = new Map(groupA.map((e) => [e.army.id, e.entryProvId ?? e.originProvId]));
      const originMapB = new Map(groupB.map((e) => [e.army.id, e.entryProvId ?? e.originProvId]));
      applyBattleSurvivors(
        state,
        replay.survivorSummary.attacker,
        activeAttackerNationId,
        aWon,
        originMapA,
        provId,
        turnReport,
        departedArmyIds,
        { allowPreferredAsBattleProv: true }
      );
      applyBattleSurvivors(
        state,
        replay.survivorSummary.defender,
        rivalId,
        !aWon,
        originMapB,
        provId,
        turnReport,
        departedArmyIds,
        { allowPreferredAsBattleProv: true }
      );
      awardFallenGems(
        state, carried, [...hostsA, ...hostsB], aWon ? hostsA : hostsB, aWon ? activeAttackerNationId : rivalId, state.map.provinces[provId]
      );
      applyReanimatedUnits(
        state,
        replay,
        aWon ? groupA.map((e) => e.army) : groupB.map((e) => e.army)
      );

      if (aWon) {
        attackersByNation.delete(rivalId);
        for (const e of groupB) {
          if (e.army.alive) departedArmyIds.delete(e.army.id);
        }
      } else {
        attackersByNation.delete(activeAttackerNationId);
        for (const e of groupA) {
          if (e.army.alive) departedArmyIds.delete(e.army.id);
        }
        activeAttackerNationId = rivalId;
      }

      turnBattles.push(replay);
      recordBattle(state, replay);
    }

    // 4b. Winning challenger assaults province defender (independent garrison or owner's stationed armies)
    const atkEntries = (attackersByNation.get(activeAttackerNationId) || []).filter((e) => e.army.alive);
    if (atkEntries.length === 0) continue;

    const assault = yield* resolveProvinceAssault(
      state,
      provId,
      activeAttackerNationId,
      atkEntries,
      turnSeed,
      turnReport,
      departedArmyIds,
      siegedThisTurn
    );
    if (assault.battle) turnBattles.push(assault.battle);
  }
}

export function resolveTurn(state) {
  return drain(resolveTurnSteps(state));
}

/** The whole turn, pausing before each battle the player fights. See `stageBattle` for what it yields. */
export function* resolveTurnSteps(state) {
  const activeWinner = state.winnerId || state.winner || null;
  if (activeWinner && !state.sandbox) {
    state.winnerId = activeWinner;
    state.winner = activeWinner;
    return {
      turn: state.turn,
      battles: [],
      events: [],
      turnReport: {
        gainedProvinces: [],
        lostProvinces: [],
        completedResearch: [],
        newlyRecruited: [],
        stalledQueues: [],
        throneEvents: [],
        pretenderEvents: [],
      },
      winner: activeWinner,
      winnerId: activeWinner,
      victoryReason: state.victoryReason,
    };
  }

  const turnSeed = (state.seed ^ (state.turn * 2654435761) ^ (state.rngCounter++ * 1597334677)) >>> 0;
  const rng = new SeededRNG(turnSeed);
  const turnBattles = [];
  const startEventSeq = state.nextEventSeq;
  const turnReport = {
    gainedProvinces: [],
    lostProvinces: [],
    completedResearch: [],
    newlyRecruited: [],
    stalledQueues: [],
    throneEvents: [],
    pretenderEvents: [],
  };

  const aiQueueRecruit = (st, provinceId, unitId, count = 1, once = false) => {
    const ud = getUnitDef(unitId);
    if (!ud || ud.isCommander) return queueRecruit(st, provinceId, unitId, 1, once);
    const prov = st.map.provinces[provinceId];
    const nation = prov?.ownerId ? st.nations[prov.ownerId] : null;
    const recBatch = getRecommendedRecruitBatch(ud);
    let targetCount = Math.max(count, recBatch);
    if (nation) {
      const unitCost = getUnitRecruitCost(st, nation.id, ud.id, 1);
      if (unitCost.unique > 0) {
        const maxU = Math.max(1, Math.floor(((nation.uniqueResource?.amount || 0) + 6) / unitCost.unique));
        targetCount = Math.min(targetCount, Math.max(count, Math.min(recBatch, maxU)));
      }
    }
    return queueRecruit(st, provinceId, unitId, targetCount, once);
  };

  const aiHelpers = {
    isCommanded,
    getArmyPower,
    getArmyTotalCount,
    getProvinceDefensePower,
    getAvailableRitualsForNation,
    getAvailableArtifactsForNation,
    getCitadelCost,
    getUnitRecruitCost,
    getRecommendedRecruitBatch,
    getArtifactForgeCost,
    canMergeArmiesInProvince,
    findProvincePath,
    queueRecruit: aiQueueRecruit,
    removeRecruitItem,
    setRallyPoint,
    setArmyMove,
    clearArmyMove,
    setArmyStance,
    setArmyFormation,
    setCommanderDoctrine,
    mergeArmiesInProvince,
    buildCitadel,
    claimThrone,
    castStrategicRitual,
    forgeArtifact,
    equipArtifact,
    setResearchTarget,
    autoloadCommanderGems,
    isUnsearchedLand,
  };

  // --- STEP 1: AI Strategic Decisions ---
  for (const nation of Object.values(state.nations)) {
    if (!nation.alive || nation.isPlayer) continue;
    runAiTurn(state, nation.id, rng, aiHelpers);
  }

  const purses = Object.fromEntries(Object.values(state.nations).map((n) => [n.id, musterPurse(state, n)]));
  state.phase = 'resolving';
  const siegedThisTurn = new Set();
  yield* resolveOrders(state, turnReport, turnBattles, siegedThisTurn);
  processAutomatedStances(state, rng);

  // PHASE 1 — Standard Movement: all non-intercepting armies resolve their planned routes first.
  const remaining = new Map(state.armies.map(a => [a.id, a.movePoints]));
  for (let step = 0; remaining.size; step++) {
    const plannedMoves = [];
    for (const army of state.armies) {
      if (army.interceptArmyId || army.stance === 'hide' || !isCommanded(army)) continue;
      const mp = remaining.get(army.id);
      if (!army.alive || !mp || !army.movePath.length) continue;
      const originProvId = army.provinceId;
      const next = state.map.provinces[army.movePath[0]];
      const caps = army.capabilities || getArmyCapabilities(army);
      const enterable = next && (typeof canEnterTile === 'function' ? canEnterTile(next, caps) : next.passable);
      if (!enterable || !getPassableNeighbors(state.map, originProvId, caps).includes(next.id)) {
        clearArmyMove(state, army.id);
        continue;
      }
      const stepCost = typeof tileMoveCost === 'function' ? tileMoveCost(next, caps) : (next.moveCost || 1);
      if (step && stepCost > mp) continue;
      remaining.set(army.id, Math.max(0, mp - stepCost));
      army.movePath.shift();
      army.targetProvinceId = army.movePath.at(-1) ?? null;
      plannedMoves.push({ army, originProvId, entryProvId: originProvId, destProvId: next.id });
    }
    if (!plannedMoves.length) break;
    yield* resolveMarchStep(state, plannedMoves, remaining, turnSeed, turnReport, turnBattles, siegedThisTurn);
  }

  // PHASE 2 — Reactive Pursuit / Follow & Attack:
  // Armies ordered to pursue an enemy host now path along the shortest route to the quarry's
  // post-Phase-1 position so enemy armies cannot simply slip past without engagement!
  const pursuers = state.armies.filter((a) => a.alive && a.interceptArmyId && isCommanded(a));
  if (pursuers.length > 0) {
    const pursueMp = new Map(pursuers.map((a) => [a.id, remaining.get(a.id) ?? a.movePoints]));
    for (let step = 0; step < 12; step++) {
      const plannedPursuits = [], stopsOf = {};
      for (const army of pursuers) {
        if (!army.alive || !army.interceptArmyId) continue;
        const mp = pursueMp.get(army.id) || 0;
        if (mp <= 0) continue;
        const quarry = state.armies.find((e) => e.id === army.interceptArmyId);
        if (!quarry || !quarry.alive || quarry.hidden || quarry.stance === 'hide') {
          if (state.nations[army.nationId]?.isPlayer && step === 0) {
            addEvent(
              state,
              'system',
              `${army.name} lost sight of ${quarry?.name || 'its quarry'} and halted pursuit.`,
              { provinceId: army.provinceId, nationId: army.nationId, armyId: army.id }
            );
          }
          army.interceptArmyId = null;
          army.movePath = [];
          army.targetProvinceId = null;
          continue;
        }
        if (army.provinceId === quarry.provinceId) continue;
        const caps = army.capabilities || getArmyCapabilities(army);
        const path = gridPath(state.map, army.provinceId, quarry.provinceId, {
          stops: (stopsOf[army.nationId] ??= hostileStops(state, army.nationId)),
          caps,
        }) || gridPath(state.map, army.provinceId, quarry.provinceId, { caps });
        if (!path || path.length === 0) {
          army.interceptArmyId = null;
          continue;
        }
        const originProvId = army.provinceId;
        const next = state.map.provinces[path[0]];
        if (!next || !getPassableNeighbors(state.map, originProvId, caps).includes(next.id)) continue;
        const stepCost = typeof tileMoveCost === 'function' ? tileMoveCost(next, caps) : (next.moveCost || 1);
        if (step > 0 && stepCost > mp) continue;
        pursueMp.set(army.id, Math.max(0, mp - stepCost));
        plannedPursuits.push({ army, originProvId, entryProvId: originProvId, destProvId: next.id });
      }
      if (!plannedPursuits.length) break;
      yield* resolveMarchStep(state, plannedPursuits, pursueMp, (turnSeed ^ 0x9E3779B9) >>> 0, turnReport, turnBattles, siegedThisTurn);
    }

    // Clear pursuit order if quarry was destroyed during interception
    for (const army of pursuers) {
      if (!army.alive || !army.interceptArmyId) continue;
      const quarry = state.armies.find((e) => e.id === army.interceptArmyId && e.alive && !e.hidden && e.stance !== 'hide');
      if (!quarry) {
        army.interceptArmyId = null;
        army.movePath = [];
        army.targetProvinceId = null;
      }
    }
  }

  const season = getSeasonForTurn(state.turn);
  const departedArmyIds = new Set();
  // --- STEP 4.5: Post-Movement Hostile Coexistence Sweep ---
  // Guarantees no two hostile living armies (e.g., returned besiegers or routed columns vs late invaders)
  // can EVER remain coexisting in the same province without resolving combat!
  departedArmyIds.clear();
  const maxSweepPasses = Math.max(8, state.map.provinces.length * 2);
  for (let pass = 0; pass < maxSweepPasses; pass++) {
    let resolvedAny = false;
    for (const prov of state.map.provinces) {
      const present = state.armies.filter((a) => a.alive && a.provinceId === prov.id);
      if (present.length === 0) continue;

      const byNation = new Map();
      for (const a of present) {
        if (!byNation.has(a.nationId)) byNation.set(a.nationId, []);
        byNation.get(a.nationId).push(a);
      }

      if (byNation.size >= 2) {
        const nationIds = [...byNation.keys()];
        // If the province owner is present, pit an intruder against the owner; otherwise clash the first two nations
        const intruderId = nationIds.find((id) => id !== prov.ownerId) || nationIds[0];
        const intruderArmies = byNation.get(intruderId);
        const defId =
          prov.ownerId && byNation.has(prov.ownerId) && prov.ownerId !== intruderId
            ? prov.ownerId
            : nationIds.find((id) => id !== intruderId);

        if (prov.ownerId === defId) {
          const entries = intruderArmies.map((a) => ({ army: a, originProvId: null }));
          const assault = yield* resolveProvinceAssault(
            state,
            prov.id,
            intruderId,
            entries,
            (turnSeed ^ (pass * 2749)) >>> 0,
            turnReport,
            departedArmyIds,
            siegedThisTurn
          );
          if (assault.battle) turnBattles.push(assault.battle);
          // If besiegers won the field battle vs walls but had nowhere else to bounce, relocate or rout cleanly
          for (const a of intruderArmies) {
            if (a.alive && a.provinceId === prov.id && prov.ownerId !== intruderId) {
              const retreat = findSafeRetreatProvince(state, intruderId, prov.id, null);
              if (retreat !== null) {
                a.provinceId = retreat;
              } else {
                const anyOwned = state.map.provinces.find((p) => p.ownerId === intruderId && p.id !== prov.id);
                if (anyOwned) a.provinceId = anyOwned.id;
                else {
                  seizeHostGems(a, state.nations[prov.ownerId] || state.nations[a.nationId]);
                  a.alive = false;
                }
              }
            }
          }
        } else {
          // Two foreign armies coexisting in a third-party/neutral province: direct field battle
          const defArmies = byNation.get(defId);
          const sides = () => [
            buildBattleSideSpec(state, intruderId, intruderArmies, null, prov),
            buildBattleSideSpec(state, defId, defArmies, null, prov),
          ];
          const bSeed = (turnSeed ^ (prov.id * 11939) ^ (state.nextBattleSeq * 5381) ^ pass) >>> 0;
          const ctx = {
            battleId: `battle_${state.nextBattleSeq++}`,
            turn: state.turn,
            provinceId: prov.id,
            provinceName: prov.name,
            terrain: prov.terrain,
            spire: prov.spire,
            coldShift: season.coldShift,
            climateHeat: computeProvinceClimateHeat(state, prov, season),
            defenderFortBonus: 0,
            isSiege: false,
            isMeeting: true,
            activeGlobalIds: getAllActiveGlobals(state),
          };
          const replay = yield* stageBattle(state, sides, ctx, bSeed);
          const hosts = [...intruderArmies, ...defArmies];
          const carried = settleSpentGems(state, replay, hosts);
          prov.corpses = (prov.corpses || 0) + replay.corpsesCreated;
          const aWon = replay.winner === 'attacker';
          applyBattleSurvivors(state, replay.survivorSummary.attacker, intruderId, aWon, null, prov.id, turnReport, departedArmyIds);
          applyBattleSurvivors(state, replay.survivorSummary.defender, defId, !aWon, null, prov.id, turnReport, departedArmyIds);
          awardFallenGems(state, carried, hosts, aWon ? intruderArmies : defArmies, aWon ? intruderId : defId, prov);
          applyReanimatedUnits(state, replay, aWon ? intruderArmies : defArmies);
          turnBattles.push(replay);
          recordBattle(state, replay);
        }
        resolvedAny = true;
        break;
      } else if (byNation.size === 1) {
        const [soloNationId, soloArmies] = [...byNation.entries()][0];
        if (prov.ownerId !== soloNationId) {
          const entries = soloArmies.map((a) => ({ army: a, originProvId: null }));
          const assault = yield* resolveProvinceAssault(
            state,
            prov.id,
            soloNationId,
            entries,
            (turnSeed ^ (pass * 3187)) >>> 0,
            turnReport,
            departedArmyIds,
            siegedThisTurn
          );
          if (assault.battle) turnBattles.push(assault.battle);
          // Prevent any infinite siege-bounce loop if walls held and intruder still sits inside prov
          for (const a of soloArmies) {
            if (a.alive && a.provinceId === prov.id && prov.ownerId !== soloNationId) {
              const retreat = findSafeRetreatProvince(state, soloNationId, prov.id, null);
              if (retreat !== null) {
                a.provinceId = retreat;
              } else {
                const anyOwned = state.map.provinces.find((p) => p.ownerId === soloNationId && p.id !== prov.id);
                if (anyOwned) a.provinceId = anyOwned.id;
                else {
                  seizeHostGems(a, state.nations[prov.ownerId] || state.nations[a.nationId]);
                  a.alive = false;
                }
              }
            }
          }
          resolvedAny = true;
          break;
        }
      }
    }
    if (!resolvedAny) break;
  }

  yield* resolveWilds(state, wildsHelpers(state, turnReport, turnBattles, siegedThisTurn));
  settleLeaderless(state);

  // Lifetime stats are independent of the bounded replay history.
  state.armies = state.armies.filter((a) => a.alive);
  if (state.battleHistory.length > MAX_BATTLE_HISTORY) {
    state.battleHistory = state.battleHistory.slice(-MAX_BATTLE_HISTORY);
  }

  // --- STEP 5: Economy, Unique Resources, Research Overflow, Gems, Globals & Healing ---
  for (const nation of Object.values(state.nations)) {
    if (!nation.alive) continue;
    const owned = state.map.provinces.filter((p) => p.ownerId === nation.id);
    const hasArmies = state.armies.some((a) => a.alive && a.nationId === nation.id);

    // Elimination Check
    if (owned.length === 0 && !hasArmies) {
      nation.alive = false;
      addEvent(state, 'system', `${nation.name} has been wiped from the Ashlands!`, { nationId: nation.id });
      continue;
    }

    // Reassign capital if original capital fell
    const curCap = state.map.provinces[nation.capitalProvinceId];
    if ((!curCap || curCap.ownerId !== nation.id) && owned.length > 0) {
      const nextFort = owned.find((p) => isFortSpire(p.spire)) || owned[0];
      nation.capitalProvinceId = nextFort.id;
    }

    const inc = getNationIncome(state, nation.id);
    nation.gold = Math.max(0, nation.gold + inc.netGold);
    nation.iron = Math.max(0, nation.iron + inc.iron);
    if (nation.uniqueResource) {
      nation.uniqueResource.amount = Math.max(0, (nation.uniqueResource.amount || 0) + (inc.uniqueIncome || 0));
    }
    for (const p of PATH_LIST) {
      nation.gems[p] = (nation.gems[p] || 0) + (inc.gems[p] || 0);
    }

    // Natural fort wall repair ONLY on structure anchors & when NOT battered this turn
    for (const p of owned) {
      if (!isSecondaryStructureTile(p) && isFortSpire(p.spire) && !siegedThisTurn.has(p.id) && p.siegeTurns === 0) {
        const maxHp = getSpireMaxFortHp(p.spire, nation);
        if (p.fortHp < maxHp) syncProvinceFortFields(p, Math.min(maxHp, p.fortHp + 35), maxHp);
      }
      if (!siegedThisTurn.has(p.id) && p.siegeTurns > 0) {
        p.siegeTurns = Math.max(0, p.siegeTurns - 1);
      }
    }

    // Luck / Misfortune Scale Events (real consequences for negative Luck & windfalls for positive Luck!)
    const luckScale = nation.scales?.luck || 0;
    if (luckScale < 0 && owned.length > 0) {
      const misLevel = Math.abs(luckScale);
      const misChance = Math.min(0.6, misLevel * 0.16);
      if (rng.chance(misChance)) {
        const targetProv = rng.pick(owned);
        const roll = rng.next();
        if (roll < 0.45) {
          const loss = Math.min(nation.gold, 25 + misLevel * 18);
          nation.gold = Math.max(0, nation.gold - loss);
          addEvent(
            state,
            'economy',
            `Misfortune in ${targetProv.name}: Tax embezzlement costs ${nation.name} ${loss} Gold!`,
            { provinceId: targetProv.id, nationId: nation.id }
          );
        } else if (roll < 0.8) {
          const ironLoss = Math.min(nation.iron, 6 + misLevel * 5);
          nation.iron = Math.max(0, nation.iron - ironLoss);
          addEvent(
            state,
            'economy',
            `Misfortune in ${targetProv.name}: Mine collapse & unrest cost ${nation.name} ${ironLoss} Iron!`,
            { provinceId: targetProv.id, nationId: nation.id }
          );
        } else {
          const goldLoss = Math.min(nation.gold, 15 + misLevel * 12);
          nation.gold = Math.max(0, nation.gold - goldLoss);
          if (targetProv.fortHp > 20) syncProvinceFortFields(targetProv, Math.max(20, targetProv.fortHp - 15));
          addEvent(
            state,
            'economy',
            `Misfortune in ${targetProv.name}: Blight & decay cost ${nation.name} ${goldLoss} Gold!`,
            { provinceId: targetProv.id, nationId: nation.id }
          );
        }
      }
    } else if (luckScale > 0 && owned.length > 0) {
      const luckChance = Math.min(0.45, luckScale * 0.14);
      if (rng.chance(luckChance)) {
        const targetProv = rng.pick(owned);
        if (rng.chance(0.65)) {
          const bonus = 25 + luckScale * 18;
          nation.gold += bonus;
          addEvent(
            state,
            'economy',
            `Fortune smiles on ${targetProv.name}: ${nation.name} discovers a ${bonus} Gold windfall!`,
            { provinceId: targetProv.id, nationId: nation.id }
          );
        } else {
          const pKey = rng.pick(PATH_LIST);
          nation.gems[pKey] = (nation.gems[pKey] || 0) + 1;
          addEvent(
            state,
            'site',
            `Fortune smiles on ${targetProv.name}: ${nation.name} unearths +1 ${pKey.toUpperCase()} gem!`,
            { provinceId: targetProv.id, nationId: nation.id }
          );
        }
      }
    }

    // Advance Magic Research with Tier-5 Auto-Switch & Surplus RP Overflow!
    let remainingRp = inc.research;
    let safety = 0;
    while (remainingRp > 0 && safety++ < 12) {
      let targetSchool = nation.research.targetSchool || 'evocation';
      let curTier = nation.research.levels[targetSchool] || 0;

      if (curTier >= MAX_RESEARCH_TIER) {
        // Switch automatically to the lowest unfinished school!
        const unfinished = SCHOOL_LIST
          .filter((s) => (nation.research.levels[s] || 0) < MAX_RESEARCH_TIER)
          .sort((a, b) => (nation.research.levels[a] || 0) - (nation.research.levels[b] || 0));
        if (unfinished.length === 0) break;
        targetSchool = unfinished[0];
        nation.research.targetSchool = targetSchool;
        curTier = nation.research.levels[targetSchool] || 0;
      }

      nation.research.progress[targetSchool] = (nation.research.progress[targetSchool] || 0) + remainingRp;
      remainingRp = 0;

      const needed = RESEARCH_TIER_COSTS[curTier + 1];
      if (nation.research.progress[targetSchool] >= needed) {
        const surplus = nation.research.progress[targetSchool] - needed;
        nation.research.progress[targetSchool] = 0;
        nation.research.levels[targetSchool] = curTier + 1;
        addEvent(
          state,
          'research',
          `${nation.name} mastered ${targetSchool.toUpperCase()} Tier ${curTier + 1}!`,
          { nationId: nation.id }
        );
        turnReport.completedResearch.push({
          nationId: nation.id,
          school: targetSchool,
          tier: curTier + 1,
        });
        if (nation.research.levels[targetSchool] >= MAX_RESEARCH_TIER) {
          // Carry surplus RP into the next lowest unfinished school!
          const unfinished = SCHOOL_LIST
            .filter((s) => (nation.research.levels[s] || 0) < MAX_RESEARCH_TIER)
            .sort((a, b) => (nation.research.levels[a] || 0) - (nation.research.levels[b] || 0));
          if (unfinished.length > 0) {
            nation.research.targetSchool = unfinished[0];
            remainingRp = surplus;
          }
        } else {
          remainingRp = surplus;
        }
      }
    }

    // Passive Healing for resting armies & attached sub-commanders + reset per-turn ritual flag
    for (const a of state.armies) {
      if (!a.alive || a.nationId !== nation.id) continue;
      a.actedThisTurn = false;
      if ((a.sanctifiedTurns || 0) > 0) a.sanctifiedTurns -= 1;
      if ((a.drilledTurns || 0) > 0) a.drilledTurns -= 1;
      const cmdMax = getCommanderMaxHp(a.commanderUnitId, a.items);
      a.commanderMaxHp = cmdMax;
      if (a.commanderHp < cmdMax) {
        a.commanderHp = Math.min(cmdMax, a.commanderHp + Math.ceil(cmdMax * 0.35));
      } else if (a.commanderHp > cmdMax) {
        a.commanderHp = cmdMax;
      }
      for (const sub of a.subCommanders || []) {
        sub.actedThisTurn = false;
        const maxHp = getCommanderMaxHp(sub.unitId, sub.items);
        sub.maxHp = maxHp;
        if (sub.hp < maxHp) {
          sub.hp = Math.min(maxHp, sub.hp + Math.ceil(maxHp * 0.35));
        } else if (sub.hp > maxHp) {
          sub.hp = maxHp;
        }
      }
    }
  }

  restockKeptCommanders(state);
  applyGlobalEnchantmentTurnEffects(state);
  spreadDominionCandles(state, rng);

  // --- STEP 6: Standing Recruitment & Auto-Reinforce Rally Lines ---
  processRecruitmentAndRallies(state, turnReport, purses);

  // --- STEP 7: Advance Turn & Season, Awaken/Respawn Pretenders & Auto-Claim Thrones ---
  state.turn += 1;
  state.seasonIndex = Math.floor((state.turn - 1) / 3) % SEASONS.length;
  processPretenderAwakeningAndRespawn(state, turnReport);
  processAutoClaimThrones(state, turnReport);

  // --- STEP 8: Victory & Defeat Conditions (2-Turn Ascension Countdown; Skipped in Sandbox Mode!) ---
  if (!state.sandbox) {
    const totalProvinces = state.map.provinces.filter(p => p.passable).length;
    const aliveNations = Object.values(state.nations).filter((n) => n.alive);
    let topAscensionAlert = null;

    state.playerEliminated = !state.nations[state.playerNationId].alive;
    if (state.playerEliminated) {
      let mostLand = -1;
      state.winnerId = 'eliminated';
      for (const rival of aliveNations) {
        const land = state.map.provinces.filter((p) => p.ownerId === rival.id).length;
        if (land > mostLand) {
          mostLand = land;
          state.winnerId = rival.id;
        }
      }
      state.victoryReason = 'Your realm has been vanquished.';
    }

    for (const nation of aliveNations) {
      if (state.playerEliminated) break;
      const ownedCount = state.map.provinces.filter((p) => p.ownerId === nation.id).length;
      let thronePts = 0;
      for (const p of state.map.provinces) {
        if (!isSecondaryStructureTile(p) && p.ownerId === nation.id && p.throneClaimedBy === nation.id && isThroneSpire(p.spire)) {
          thronePts += SPIRE_TYPES[p.spire]?.ascensionPoints || 1;
        }
      }

      if (thronePts >= state.requiredThronePts) {
        if (nation.ascensionCountdown === null || nation.ascensionCountdown === undefined) {
          nation.ascensionCountdown = 2;
          addEvent(
            state,
            'throne',
            `ASCENSION WARNING! ${nation.name} holds ${thronePts}/${state.requiredThronePts} Throne points — Ascension Victory in 2 turns unless rivals reclaim a Throne!`,
            { nationId: nation.id }
          );
          turnReport.throneEvents.push({
            nationId: nation.id,
            countdown: 2,
            thronePts,
            requiredThronePts: state.requiredThronePts,
          });
        } else {
          nation.ascensionCountdown = Math.max(0, nation.ascensionCountdown - 1);
          if (nation.ascensionCountdown === 0) {
            state.winnerId = nation.id;
            state.winner = nation.id;
            state.victoryReason = `Ascension Victory! ${nation.name} held ${thronePts}/${state.requiredThronePts} Ascension Throne points and ascended as the Pantokrator!`;
            break;
          } else {
            addEvent(
              state,
              'throne',
              `FINAL ASCENSION WARNING! ${nation.name} will ascend as Pantokrator in ${nation.ascensionCountdown} turn!`,
              { nationId: nation.id }
            );
            turnReport.throneEvents.push({
              nationId: nation.id,
              countdown: nation.ascensionCountdown,
              thronePts,
              requiredThronePts: state.requiredThronePts,
            });
          }
        }

        if (!topAscensionAlert || nation.ascensionCountdown < topAscensionAlert.turnsLeft) {
          topAscensionAlert = {
            nationId: nation.id,
            nationName: nation.name,
            turnsLeft: nation.ascensionCountdown,
            thronePts,
            requiredThronePts: state.requiredThronePts,
          };
        }
      } else if (nation.ascensionCountdown !== null && nation.ascensionCountdown !== undefined) {
        nation.ascensionCountdown = null;
        addEvent(
          state,
          'throne',
          `${nation.name}'s Ascension ritual was broken — their Ascension Countdown has reset!`,
          { nationId: nation.id }
        );
      }

      if (aliveNations.length === 1 || ownedCount >= Math.ceil(totalProvinces * 0.7)) {
        state.winnerId = nation.id;
        state.winner = nation.id;
        state.victoryReason = `Conquest Victory! ${nation.name} dominated ${ownedCount}/${totalProvinces} tiles across the Ashlands!`;
        break;
      }
    }

    state.gameOver = Boolean(state.winnerId);
    state.ascensionAlert = state.winnerId ? null : topAscensionAlert;

    if (state.winnerId) {
      state.winner = state.winnerId;
      addEvent(state, 'victory', state.victoryReason, { nationId: state.winnerId });
    }
  } else {
    state.gameOver = false;
    state.ascensionAlert = null;
    for (const nation of Object.values(state.nations || {})) {
      if (nation) nation.ascensionCountdown = null;
    }
  }

  state.phase = 'planning';
  updateVision(state);
  reportSightings(state, (category, text, meta) => addEvent(state, category, text, meta));
  for (const army of state.armies) syncArmyDerivedFields(state, army);
  const turnEvents = state.events.filter((e) => {
    const seq = parseInt(String(e.id).replace('ev_', ''), 10);
    return seq >= startEventSeq;
  });

  return {
    turn: state.turn,
    battles: turnBattles,
    events: turnEvents,
    turnReport,
    winner: state.winnerId,
    winnerId: state.winnerId,
    victoryReason: state.victoryReason,
  };
}

// ---------------------------------------------------------------------------
// JSON Serialization / Deserialization (Compact Deterministic Saves!)
// ---------------------------------------------------------------------------

function compactBattleLogs(logs) {
  if (!Array.isArray(logs)) return [];
  const important = [];
  const secondary = [];
  for (const l of logs) {
    const entry = l.detail
      ? { round: l.round, category: l.category, text: l.text, detail: l.detail }
      : { round: l.round, category: l.category, text: l.text };
    if (l.category === 'system' || l.category === 'spell' || l.category === 'morale' || l.category === 'throne') {
      important.push(entry);
    } else {
      secondary.push(entry);
    }
  }
  const picked = important.slice(0, 14);
  const remainingSlots = Math.max(0, 18 - picked.length);
  return [...picked, ...secondary.slice(0, remainingSlots)];
}

function compactSideSpec(spec) {
  if (!spec) return spec;
  const out = {
    nationId: spec.nationId,
    nationName: spec.nationName,
    factionId: spec.factionId,
    color: spec.color,
    secondaryColor: spec.secondaryColor,
    formation: spec.formation || 'line',
    inFriendlyDominion: Boolean(spec.inFriendlyDominion),
    guardStance: Boolean(spec.guardStance),
    sanctifiedHost: Boolean(spec.sanctifiedHost),
    drilledHost: Boolean(spec.drilledHost),
  };
  if (spec.blessIds?.length) out.blessIds = [...spec.blessIds];
  if (spec.globalBless && Object.keys(spec.globalBless).length) out.globalBless = { ...spec.globalBless };
  if (spec.activeGlobals?.length) out.activeGlobals = [...spec.activeGlobals];
  if (spec.researchLevels && Object.keys(spec.researchLevels).length) out.researchLevels = { ...spec.researchLevels };
  if (spec.scales && Object.keys(spec.scales).length) out.scales = { ...spec.scales };
  if (spec.unitsOverride?.length) {
    out.unitsOverride = spec.unitsOverride.map((u) => ({ unitId: u.unitId, count: u.count }));
  } else if (spec.armies?.length) {
    out.armies = spec.armies.map((a) => {
      const ca = {
        id: a.id,
        name: a.name,
        commanderUnitId: a.commanderUnitId,
        commanderHp: a.commanderHp,
        formation: a.formation || 'line',
        doctrine: a.doctrine || 'balanced',
        gemBudget: typeof a.gemBudget === 'number' ? a.gemBudget : 3,
        squads: (a.squads || []).map((sq) => ({ unitId: sq.unitId, count: sq.count })),
      };
      if (a.isPretender) ca.isPretender = true;
      for (const field of ['squadOrders', 'squadPlaces', 'squadShapes', 'splits']) {
        if (a[field] && Object.keys(a[field]).length) ca[field] = { ...a[field] };
      }
      if (a.place) ca.place = { ...a.place };
      if (a.customScript?.length) ca.customScript = [...a.customScript];
      if (hasAnyEquippedItem(a.items)) ca.items = normalizeEquipmentItems(a.items);
      ca.gems = cloneGems(a.gems);
      if (a.subCommanders?.length) {
        ca.subCommanders = a.subCommanders.map((s) => ({
          unitId: s.unitId,
          name: s.name,
          hp: s.hp,
          maxHp: s.maxHp,
          doctrine: s.doctrine || 'balanced',
          gemBudget: typeof s.gemBudget === 'number' ? s.gemBudget : 3,
          gems: cloneGems(s.gems),
          ...(s.customScript?.length ? { customScript: [...s.customScript] } : {}),
          ...(s.place ? { place: { ...s.place } } : {}),
          ...(hasAnyEquippedItem(s.items) ? { items: normalizeEquipmentItems(s.items) } : {}),
        }));
      }
      return ca;
    });
  }
  return out;
}

function compactReplayInput(ri) {
  if (!ri) return ri;
  return {
    attackerSpec: compactSideSpec(ri.attackerSpec),
    defenderSpec: compactSideSpec(ri.defenderSpec),
    context: ri.context,
    seed: ri.seed,
  };
}

export function serializeState(state) {
  // Strip heavy tactical frames & transient survivorSummary from ALL battles during serialization —
  // every battle preserves its compact deterministic replayInput so reconstructBattleReplay()
  // rebuilds 100% of frames & full logs bit-identically while keeping saves compact!
  const hist = (state.battleHistory || []).slice(-MAX_BATTLE_HISTORY);
  const compactHistory = hist.map((b) => {
    const { frames, unitLogs, unitMeta, survivorSummary, replayInput, ...rest } = b;
    return {
      ...rest,
      allLogs: compactBattleLogs(b.allLogs),
      replayInput: compactReplayInput(replayInput),
      frames: [],
      framesStripped: true,
    };
  });
  return JSON.stringify({
    ...state,
    map: packGrid(state.map),
    winner: state.winnerId || state.winner || null,
    winnerId: state.winnerId || state.winner || null,
    sandbox: Boolean(state.sandbox),
    battleHistory: compactHistory,
  });
}

export function deserializeState(json) {
  const parsed = typeof json === 'string' ? JSON.parse(json) : json;
  if (!parsed || !parsed.map || !parsed.nations) {
    throw new Error('Invalid Thrones of Ash save state');
  }
  if (!parsed.map.isGrid) throw new Error('This save predates the tile map. Start a new campaign.');
  if (parsed.map.cells) parsed.map = unpackGrid(parsed.map);
  parsed.orders ??= [];
  parsed.phase = 'planning';
  if (typeof parsed.sandbox !== 'boolean') parsed.sandbox = false;
  if (typeof parsed.autoClaimThrones !== 'boolean') parsed.autoClaimThrones = true;
  if (!parsed.difficulty) parsed.difficulty = 'standard';
  if (parsed.ascensionAlert === undefined) parsed.ascensionAlert = null;
  const resolvedWinner = parsed.winnerId || parsed.winner || null;
  parsed.winnerId = resolvedWinner;
  parsed.winner = resolvedWinner;
  parsed.gameOver = Boolean(resolvedWinner && !parsed.sandbox);
  parsed.playerEliminated ??= parsed.nations[parsed.playerNationId]?.alive === false;

  for (const n of Object.values(parsed.nations || {})) {
    if (!n.stats) {
      // Only retained battles can be recovered from pre-statistics saves.
      n.stats = newBattleStats();
      for (const battle of parsed.battleHistory || []) {
        if (battle.attacker?.nationId === n.id) tallyBattle(n.stats, battle, 'attacker');
        else if (battle.defender?.nationId === n.id) tallyBattle(n.stats, battle, 'defender');
      }
    } else {
      n.stats = { ...newBattleStats(), ...n.stats };
    }
    if (!Array.isArray(n.pendingVampireRespawns)) n.pendingVampireRespawns = [];
    if (n.ascensionCountdown === undefined) n.ascensionCountdown = null;
  }
  for (const p of parsed.map.provinces || []) {
    ensureProvinceSearchMaps(p);
    if (p.recruitQueue?.some((item) => item.repeat)) {
      // Older saves repeated single entries, not the tile.
      p.recruitLoop = true;
      for (const item of p.recruitQueue) {
        if (!item.repeat) item.once = true;
        delete item.repeat;
      }
    }
    if (isSecondaryStructureTile(p)) {
      syncProvinceFortFields(p, 0, 0);
    } else if (p.spire && isFortSpire(p.spire)) {
      const ownerNation = p.ownerId ? parsed.nations[p.ownerId] : null;
      const maxHp = p.fortMaxHp || p.maxWallHp || getSpireMaxFortHp(p.spire, ownerNation);
      syncProvinceFortFields(p, p.fortHp ?? p.wallHp ?? 0, maxHp);
    } else {
      syncProvinceFortFields(p, p.fortHp ?? 0, p.fortMaxHp ?? 0);
    }
  }
  for (const army of parsed.armies || []) {
    army.items = normalizeEquipmentItems(army.items);
    army.gems = cloneGems(army.gems);
    if (!Array.isArray(army.subCommanders)) army.subCommanders = [];
    if (typeof army.actedThisTurn !== 'boolean') army.actedThisTurn = false;
    for (const sub of army.subCommanders) {
      sub.items = normalizeEquipmentItems(sub.items);
      sub.gems = cloneGems(sub.gems);
      if (typeof sub.actedThisTurn !== 'boolean') sub.actedThisTurn = false;
    }
    syncArmyDerivedFields(parsed, army);
  }
  restoreWilds(parsed);
  updateVision(parsed);
  return parsed;
}
