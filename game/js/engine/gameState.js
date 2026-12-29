// Master Strategic WeGo Campaign Engine for Thrones of Ash
// Manages campaign creation, economy, weighted grid movement, standing recruitment &
// auto-reinforce rally lines, strategic rituals, artifact forging, Dominion candle spread,
// Pretender awakening/respawn, authentic Dom6 battle orchestration, and victory checks.

import { SeededRNG } from '../rng.js';
import {
  PATH_LIST,
  SPIRE_TYPES,
  POI_TYPES,
  MAP_PRESETS,
  SEASONS,
  MAGIC_PATHS,
  SITE_MAX_LEVEL,
  MINE_POIS, SETTLEMENT_POIS,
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
  wearing,
} from '../data/spells.js';
import { generateMap, getProvinceIndieInfo } from './mapgen.js';
import {
  gridPath,
  fortGround,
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
import { dropEmpty, packColumn, packTable, unpackColumn, unpackTable } from './pack.js';
import { canSeeArmy, plannerMap, plannerStops, tileSight, updateVision, UNSEEN } from './vision.js';
import { TERRAIN_BASE_HEAT, TILES_W, simulateBattle } from './combat.js';
import { GROUP_SHAPES, copyUnitPlan, getBattleGroups, groupUnitId, splitKeys } from './battleGroups.js';
import { runAiTurn } from './ai.js';
import {
  advanceResearch,
  learnFromTeachers,
  upgradeReplayResearch,
  discoverPaths,
  getLore,
  isStudying,
  nationKnowsSpell,
  newResearch,
  setResearchFocus,
  upgradeResearch,
} from './research.js';
import {
  bandBounty,
  bandsOn,
  clearLair,
  getBandPower,
  isThreat,
  nameTheEnemy,
  offend,
  reportSightings,
  resolveWilds,
  restoreWilds,
  setupWilds,
} from './wilds.js';
import { describePeople, getIndependent, whoIs } from '../data/independents.js';
import { BORN_WITH, getLoreTroops, getUnitLore, getWorkshopLore, hasLore, isUnitLocked, LORE } from '../data/discoveries.js';
import { claimHinterland, growSettlements, learnFromSite, learnLore, onLeyline, peopleTroops, raisedDead, siteTroops, unlockedBy } from './discovery.js';
import { capitalLevel, getWork, TOP_CAPITAL } from '../data/buildings.js';
import { lootOf } from '../data/treasures.js';
import { iceBreaks, turnSeasons } from './seasons.js';
import { layRoads, paysTrade, planRoad, ROAD_TRADE, roadNet, roadWork, startRoad } from './roads.js';
import { canHoldWork, growFarms, nextCapital, takesRoom, workRoom, worksFor, workYield } from './land.js';
import { drillMilitia, militiaHost, militiaPower, postMilitia, settleMilitia } from './militia.js';
import { offerTitle, receiveWanderers } from './offers.js';
import { runPrizes } from './prizes.js';
import { closeTalk, followers, holdTalks, peaceTurns, refuse, truceText, withLord } from './parley.js';
import { ageArmies, battleXp, gainXp, HEROICS, leftForDead, mendWounds, pourSquad, takeWound, veteran } from './veterans.js';
import { breakClan, breakTruce, getClan, isLady, livingClan, lordHome, lordKit, shortName } from './warlords.js';
import {
  awardFallenGems,
  claimFallenGems,
  cloneGems,
  describeSites,
  ensureProvinceSearchMaps,
  getSiteSearchStatus,
  grantStartingGems,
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
export { getLore, isStudying, nationKnowsSpell, setResearchFocus } from './research.js';

const CITADEL_GOLD_COST = 220;
const CITADEL_IRON_COST = 45;
const MAX_BATTLE_HISTORY = 20;
const MAX_EVENT_LOG = 160;

const VAMPIRE_UNIT_IDS = new Set(['chalice_vampire_lord', 'chalice_blood_duchess']);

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
  return state?.map ? getStructureAnchor(state.map, tileOrId) : null;
}

export function isSecondaryStructureTile(prov) {
  return Boolean(prov && prov.structureAnchorId != null && prov.structureAnchorId !== prov.id);
}

export function resolveStructureTiles(state, tileOrId) {
  return state?.map ? getStructureTiles(state.map, tileOrId) : [];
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
    return { isPretender: false, isPriest: false, hasPriestInHost: false, isMage: false, roleLabel: 'Commander' };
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
  return { isPretender, isPriest, hasPriestInHost, isMage, roleLabel };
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
  hamlet: ['ind_militia'],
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
  const none = (reason) => ({ canRecruit: false, units: [], reason });
  if (!rawProv) return none();
  const anchor = resolveStructureAnchor(state, rawProv) || rawProv;
  const ownerId = nationId || anchor.ownerId;
  if (!ownerId || anchor.ownerId !== ownerId) {
    return none('Capture this tile first to recruit here.');
  }
  const nation = state.nations?.[ownerId];
  const faction = nation ? FACTIONS_BY_ID[nation.factionId] : null;
  if (!nation || !faction) return none();

  const structIds = new Set(resolveStructureTiles(state, anchor).map((t) => t.id));
  const armyPresent = (state.armies || []).some((a) => a.alive && a.nationId === ownerId &&
    structIds.has((nextTurn && a.plannedTurnPath?.at(-1)) || a.provinceId));
  const prodBonus = 1 + (nation.scales?.prod || 0) * 0.15;
  const roster = faction.roster || [];
  const commanders = faction.commanders || [];
  const locked = roster.filter((id) => isUnitLocked(nation, id)).map((unitId) => ({ unitId, lore: getUnitLore(unitId) }));
  const open = roster.filter((id) => !isUnitLocked(nation, id));
  const coreTroops = open.filter((id) => {
    const u = getUnitDef(id);
    return u && !u.isSacred && u.role !== 'siege' && u.role !== 'monster';
  });
  const sacredTroops = open.filter((id) => getUnitDef(id)?.isSacred);
  const priestCmds = commanders.filter((id) => isPriestUnitDef(getUnitDef(id)));
  const basicTroop = coreTroops[0] || open[0];
  const extra = armyPresent ? 1 : 0;
  const muster = (tier, maxBatches, ...ids) => ({
    canRecruit: true,
    tier,
    maxBatches: maxBatches + (getWork(anchor.building)?.muster || 0),
    units: [...new Set(ids.flat().filter((id) => id && getUnitDef(id) && !isUnitLocked(nation, id)))],
  });

  // The people who live here serve in place of nameless levies. Hired leaders stay.
  const folk = anchor.folk ? peopleTroops(anchor.folk) : [];

  if (isFortSpire(anchor.spire)) {
    const capBonus = anchor.spire === 'great_spire' ? capitalLevel(anchor).muster : 0;
    return {
      ...muster('citadel', Math.max(2, Math.min(7, Math.round(4 * prodBonus) + capBonus + extra)),
        open, getLoreTroops(nation, roster), folk, commanders),
      locked,
    };
  }

  const poi = anchor.poi || anchor.spire;
  const local = (ids) => (folk.length ? [...folk, ...ids.filter((id) => !id.startsWith('ind_') || getUnitDef(id)?.isCommander)] : ids);
  const small = Math.round(2 * prodBonus) + extra;
  const sacred = sacredTroops.length ? sacredTroops : coreTroops.slice(0, 2);
  if (poi === 'city') {
    return muster('city', Math.max(2, Math.round(3 * prodBonus) + extra),
      coreTroops.length ? coreTroops : open.slice(0, 3), commanders.slice(0, 2), local(POI_EXTRA_RECRUITS.city));
  }
  if (poi === 'town' || poi === 'border_keep') {
    return muster('town', Math.max(2, small), coreTroops.slice(0, 3), local(POI_EXTRA_RECRUITS[poi]));
  }
  if (poi === 'temple_shrine') {
    return muster('shrine', Math.max(2, small), sacred, priestCmds.length ? priestCmds : commanders.slice(0, 1), local(POI_EXTRA_RECRUITS.temple_shrine));
  }
  const special = siteTroops(anchor, faction.id);
  if (special) return muster('site', Math.max(1, small), special, folk);
  if (poi && POI_EXTRA_RECRUITS[poi]) {
    const isMine = poi.includes('mine') || poi === 'deep_quarry';
    return muster(isMine ? 'mine' : 'site', Math.max(1, small), basicTroop, isMine ? coreTroops.slice(0, 2) : [], local(POI_EXTRA_RECRUITS[poi]));
  }
  if (isThroneSpire(anchor.spire)) {
    return muster('throne', Math.max(2, small), sacred, commanders.slice(0, 2), local(['ind_heavy_inf', 'ind_shaman']));
  }
  if (folk.length) return muster('site', Math.max(1, small), folk, armyPresent ? basicTroop : []);

  // Open owned tile: armies stationed in the region can raise regional terrain levies + basic core troops!
  if (armyPresent) {
    return muster('field', 2, basicTroop, TERRAIN_FIELD_LEVIES[anchor.terrain] || TERRAIN_FIELD_LEVIES.plains);
  }
  return none('Move an army onto this tile or capture a settlement to recruit here.');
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
 * `joined` says how many of each entry were raised at once this turn; those are done until the list comes round.
 */
function stepMuster(state, nationId, queue, loop, capLeft, purse, joined = []) {
  const starts = [];
  const waiting = [];
  const again = [];
  let held = false;
  for (const [i, item] of (queue || []).entries()) {
    if (!item || !getUnitDef(item.unitId)) continue;
    const done = joined[i] || 0;
    if (done && done >= (item.count || 1)) {
      again.push({ ...item });
      continue;
    }
    const row = allotMuster(state, nationId, done ? { ...item, count: item.count - done } : item, held ? 0 : capLeft, purse);
    if (held) row.waitReason = 'gold';
    row.item = item;
    starts.push(row);
    capLeft -= row.fit * row.weight;
    for (const key of ['gold', 'iron', 'unique']) purse[key] -= row.cost[key] * row.fit;
    if (row.fit < row.qty) waiting.push({ ...item, count: row.qty - row.fit });
    if (loop && !item.once && row.fit + done) again.push({ ...item, count: row.fit + done });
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
  return { starts, next };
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
    joined: joinedInQueue(state, prov),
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
      const step = stepMuster(state, nationId, hub.queue, hub.loop, hub.cap - (t ? 0 : hub.used), purse, t ? [] : hub.joined);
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
  if (!anchor) return { kind: 'garrison', army: null };
  const ownerId = nationId || anchor.ownerId;
  const structIds = new Set(resolveStructureTiles(state, anchor).map((t) => t.id));
  const candidates = (state.armies || []).filter(
    (a) =>
      a.alive &&
      a.nationId === ownerId &&
      structIds.has(a.provinceId) &&
      a.stance !== 'auto_search' &&
      !isSettledMage(a)
  );
  const chosen = anchor.musterInto === 'garrison'
    ? candidates.find(isGarrisonArmy) || null
    : candidates.find((a) => a.id === anchor.musterInto);
  const army = chosen !== undefined
    ? chosen
    : candidates.find((a) => !a.isPretender && a.squads.length > 0) ||
      candidates.find((a) => !a.isPretender) ||
      candidates[0] ||
      null;
  return { kind: army ? 'army' : 'garrison', army };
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

/** On a repeating tile, how many troops of each queue entry have already joined this turn. */
function joinedInQueue(state, prov) {
  const queue = prov?.recruitQueue || [];
  const out = queue.map(() => 0);
  const { units, order } = getInstantMuster(state, prov?.id);
  if (!prov?.recruitLoop) return out;
  const left = { ...units };
  const take = (i, most) => {
    const n = Math.min((queue[i].count || 1) - out[i], left[queue[i].unitId] || 0, most);
    if (n <= 0) return;
    out[i] += n;
    left[queue[i].unitId] -= n;
  };
  // The entry they were ordered with, then the newest ones: older entries were raised in earlier turns.
  for (const o of order || []) {
    const i = queue.findIndex((item) => item.seq === o.seq && item.unitId === o.unitId);
    if (i >= 0) take(i, o.count);
  }
  for (let i = queue.length - 1; i >= 0; i--) take(i, Infinity);
  return out;
}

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
    const done = joinedInQueue(state, prov);
    return queue.flatMap((entry) => {
      const here = done[entry.at];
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
  const before = new Map(state.armies.filter((a) => a.alive && a.provinceId === prov.id)
    .map((a) => [a.id, { ...a.squads.find((s) => s.unitId === unitId) }]));
  const army = placeRecruits(state, prov, nation.id, unitId, n);
  const { count: had, xp } = before.get(army.id) || {};
  if (xp && !log.veterans?.[unitId]) (log.veterans ??= {})[unitId] = { armyId: army.id, count: had, xp };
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
    const take = Math.min(squad.count, left), rest = squad.count - take;
    // The recruits thinned out what the veterans knew, so sending them back restores it.
    const was = log.veterans?.[unitId];
    if (was?.armyId === army.id && rest) {
      squad.xp = rest === was.count ? was.xp : Math.min(was.xp, Math.round((squad.xp || 0) * squad.count / rest * 10) / 10);
    }
    squad.count = rest;
    left -= take;
    army.squads = army.squads.filter((s) => s.count > 0);
    dissolveIfEmpty(state, army, nation);
  }
  const cost = getUnitRecruitCost(state, nation.id, unitId, 1);
  nation.gold += cost.gold * n;
  nation.iron += cost.iron * n;
  if (cost.unique) nation.uniqueResource.amount += cost.unique * n;
  log.weight = Math.max(0, log.weight - getUnitMusterWeight(unitId) * n);
  strikeFromLog(log, unitId, n, at);
  return { ok: true, count: n };
}

function strikeFromLog(log, unitId, n, at = null) {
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
}

/**
 * Pure recruitment projection shared between the Military Requisition Ledger UI
 * and turn-end execution (`processRecruitmentAndRallies`), guaranteeing exact parity.
 */
export function planMuster(state, nationId) {
  const nation = state.nations[nationId];
  const byHub = new Map();
  const income = getNationIncome(state, nationId);
  const purse = musterPurse(state, nation);
  // Losses are paid before troops are raised.
  purse.gold = Math.max(0, purse.gold + Math.min(0, income.netGold));
  purse.iron = Math.max(0, purse.iron + Math.min(0, income.iron));
  purse.unique = Math.max(0, purse.unique + Math.min(0, income.uniqueIncome));

  let nextTurnGold = 0;
  let nextTurnIron = 0;
  let nextTurnUnique = 0;
  let nextTurnUpkeep = 0;
  let nextTurnTroops = 0;
  let queuedGold = 0;
  let queuedIron = 0;
  for (const { prov, info } of getRecruitableHubs(state, nationId, { nextTurn: true })) {
    const capLeft = Math.max(1, info.maxBatches || 2) * MUSTER_SLOT - getInstantMuster(state, prov.id).weight;
    const { starts } = stepMuster(state, nationId, prov.recruitQueue, Boolean(prov.recruitLoop),
      Math.max(0, capLeft), purse, joinedInQueue(state, prov));
    const rows = starts.map(({ item, ud, qty, cost, fit }) => {
      queuedGold += cost.gold * qty;
      queuedIron += cost.iron * qty;
      nextTurnGold += cost.gold * fit;
      nextTurnIron += cost.iron * fit;
      nextTurnUnique += cost.unique * fit;
      nextTurnUpkeep += getUnitUpkeep(ud, 1) * fit;
      nextTurnTroops += fit;
      return {
        index: prov.recruitQueue.indexOf(item),
        unitId: ud.id,
        count: qty,
        trainTurns: getTrainTurns(ud),
        willTrainNextTurn: fit,
      };
    });
    byHub.set(prov.id, { rows });
  }

  const orderGold = reservedByOrders(state, nationId, 'gold');
  const orderIron = reservedByOrders(state, nationId, 'iron');
  return {
    byHub,
    totals: {
      orderGold,
      orderIron,
      nextTurnGold,
      nextTurnIron,
      nextTurnUpkeep,
      nextTurnTroops,
      queuedGold,
      queuedIron,
      remainingGold: Math.floor(nation.gold || 0) - orderGold - nextTurnGold,
      remainingIron: Math.floor(nation.iron || 0) - orderIron - nextTurnIron,
      remainingUnique: Math.floor(nation.uniqueResource?.amount || 0) - nextTurnUnique,
      projectedNetGold: Math.round(income.netGold) - nextTurnUpkeep,
    },
  };
}

function isLocalSearch(stance) {
  return stance === 'search_here' || stance === 'site_search';
}

/** A mage travelling without troops. */
export function isLoneMage(army) {
  return Boolean(army) && !army.isPretender && getArmyTotalCount(army) <= 2 &&
    Object.keys(getUnitDef(army.commanderUnitId)?.paths || {}).length > 0;
}

/** Told to stay where it is, so nothing should be put under its command unasked. */
const isSettledMage = (army) => army.stance === 'hold' && isLoneMage(army);

function isProtectedSpecialistArmy(army) {
  return isLoneMage(army) && (['auto_search', 'hold'].includes(army.stance) || isLocalSearch(army.stance));
}

function mergeableArmies(state, provinceId, nationId, { excludeArmyIds = [], preserveSpecialists = false } = {}) {
  const excluded = new Set(excludeArmyIds);
  const locals = state.armies.filter((a) => a.alive && a.provinceId === provinceId && a.nationId === nationId &&
    !excluded.has(a.id) && !(preserveSpecialists && isProtectedSpecialistArmy(a)));
  return locals.length > 1 && locals.some((a) => !a.isPretender) ? locals : [];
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

export function isThroneSpire(spire) {
  return Boolean(spire && SPIRE_TYPES[spire]?.isThrone);
}

export function isFortSpire(spire) {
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

/** Full wall strength of a fort. A young capital has lower walls. */
const wallsOf = (tile, nation) => Math.round(getSpireMaxFortHp(tile.spire, nation) * (tile.spire === 'great_spire' ? capitalLevel(tile).walls : 1));

function syncProvinceFortFields(prov, fortHp, fortMaxHp = null) {
  if (!prov) return;
  prov.fortHp = Math.max(0, Math.round(fortHp || 0));
  if (fortMaxHp != null) prov.fortMaxHp = Math.max(0, Math.round(fortMaxHp));
}

export function getCommanderMaxHp(unitId, items = null) {
  const cd = getUnitDef(unitId);
  const base = cd?.hp || 30;
  const artB = getArtifactBonusesForItems(items);
  return base + (artB.hp || 0);
}

function computeProvinceClimateHeat(state, prov, season) {
  const tHeat = TERRAIN_BASE_HEAT[prov?.terrain] ?? 0;
  const sHeat = season?.coldShift || 0;
  const domNation = prov?.dominantNationId ? state.nations?.[prov.dominantNationId] : null;
  const domHeat = domNation?.scales?.heat || 0;
  const globals = new Set(getAllActiveGlobals(state));
  const gHeat = (globals.has('grip_of_winter') ? -2 : 0) + (globals.has('eternal_pyre') ? 1 : 0);
  return Math.max(-4, Math.min(4, tHeat + sHeat + domHeat + gHeat));
}

/** A necromancer among the victors raises some of the enemy dead. */
function raiseTheFallen(state, replay, winners) {
  const host = (winners || []).find((a) => a?.alive && a.nationId && hasLore(state.nations[a.nationId], 'necromancy') &&
    [a, ...(a.subCommanders || [])].some((c) => getPathsForCommander(c.commanderUnitId || c.unitId, c.items).D));
  const count = host && raisedDead(replay?.[replay.winner === 'attacker' ? 'defender' : 'attacker']?.losses);
  if (!count) return;
  addTroops(state, host, 'shroud_skeleton', count);
  addEvent(state, 'magic', `${host.name} raises ${count} of the dead after the battle.`,
    { nationId: host.nationId, provinceId: host.provinceId, armyId: host.id });
}

function applyReanimatedUnits(state, replay, winningArmies) {
  raiseTheFallen(state, replay, winningArmies);
  if (!replay?.reanimatedUnits || replay.reanimatedUnits.length === 0) return;
  const aliveWinners = (winningArmies || []).filter((a) => a && a.alive);
  if (aliveWinners.length === 0) return;
  const host = aliveWinners[0];
  for (const ru of replay.reanimatedUnits) {
    if (!ru || (ru.count || 0) <= 0) continue;
    pourSquad(host.squads, ru);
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

export function getArtifactBonusesForItems(items) {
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
  const combined = hasLore(state.nations[nationId], 'metalworking') ? { prot: 1 } : {};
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

export function getNationActiveGlobals(state, nationId) {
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

export function getSingleUnitPower(unitDef, isBlessed = false) {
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
      const map = plannerMap(state, army.nationId);
      const p = gridPath(map, army.provinceId, quarry.provinceId, {
        stops: plannerStops(state, army.nationId),
        caps: army.capabilities,
      }) || gridPath(map, army.provinceId, quarry.provinceId, { caps: army.capabilities });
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
    power += militiaPower(prov);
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
  return gridPath(plannerMap(state, nationId), startId, goalId, {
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

const FARM_POIS = new Set(['hamlet', 'village', 'town', 'city']);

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

function addTroops(state, army, unitId, count, xp = 0) {
  pourSquad(army.squads, { unitId, count, xp });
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
    for (const sq of army.squads) addTroops(state, garrison, sq.unitId, sq.count, sq.xp);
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
    };
  }

  const season = getSeasonForTurn(state.turn);
  const scales = nation.scales || {};
  const orderMod = 1 + (scales.order || 0) * 0.1;
  const prodMod = 1 + (scales.prod || 0) * 0.15;
  const growthMod = 1 + (scales.growth || 0) * 0.05;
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
  if (hasLore(nation, 'irrigation')) goldModTags.push('Irrigation +25% in settlements');
  if (hasLore(nation, 'trade')) goldModTags.push('Long Trade +6 per settlement');
  if (hasLore(nation, 'woodlore')) goldModTags.push('Woodlore +2 per forest');
  if (hasLore(nation, 'deep_roads')) ironModTags.push('Deep Mining +50% in mines');

  let gold = 0;
  let iron = 0;
  const perTile = {};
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
  let goldBuilt = 0, ironBuilt = 0, builtCount = 0;
  let goldModDelta = 0, domGoldTiles = 0;
  let goldThrones = 0;
  const joined = roadNet(state, nationId);
  let goldRoads = 0, roadCount = 0;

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

    const work = p.building ? workYield(state, p, p.building, nationId) : null;
    const baseG = p.goldIncome || 0;
    const baseI = p.ironIncome || 0;
    if (work) {
      builtCount++;
      goldBuilt += work.gold;
      ironBuilt += work.iron;
      if (work.gems && !(p.pillagedUntil > state.turn)) addGems(work.path, work.gems, `${getWork(p.building, nation.factionId).name}, ${p.name}`, p.id);
    }
    let provGold = (baseG + (work?.gold || 0)) * season.goldMod * orderMod * growthMod * misfortuneGoldMod;
    let provIron = (baseI + (work?.iron || 0)) * prodMod;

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
    if (FARM_POIS.has(p.poi)) {
      if (hasLore(nation, 'irrigation')) provGold *= 1.25;
      if (hasLore(nation, 'trade')) provGold += 6;
    }
    if (MINE_POIS.has(p.poi) && hasLore(nation, 'deep_roads')) {
      provGold *= 1.5;
      provIron *= 1.5;
    }
    if (p.terrain === 'forest' && hasLore(nation, 'woodlore')) provGold += 2;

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

    goldModDelta += provGold - baseG - (work?.gold || 0);
    ironModDelta += provIron - baseI - (work?.iron || 0);
    if (p.pillagedUntil > state.turn) {
      goldPillaged -= provGold;
      ironPillaged -= provIron;
      pillagedCount++;
      provGold = provIron = 0;
    }
    if (joined.has(p.id) && paysTrade(state, p) && !isSecondaryStructureTile(p) && !(p.pillagedUntil > state.turn)) {
      roadCount++;
      goldRoads += ROAD_TRADE;
      provGold += ROAD_TRADE;
    }
    gold += provGold;
    iron += provIron;
    const tileYield = (perTile[p.id] = { gold: provGold, iron: provIron });

    if (!isSecondaryStructureTile(p)) {
      // Shrines pay through their magic site. Other places have none and pay directly.
      const { gemYield, path: sitePath } = (!p.spire && POI_TYPES[p.poi]) || {};
      if (gemYield && !sitePath && !p.sites?.some((s) => s.landmark)) {
        for (const [path, amount] of Object.entries(gemYield)) addGems(path, amount, p.name, p.id);
      }
      if (p.spire) {
        const spDef = SPIRE_TYPES[p.spire];
        if (isFortSpire(p.spire)) {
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
  if (activeGlobals.has('forge_of_the_ancients')) {
    iron += 50;
    ironGlobalsFlat += 50;
  }

  // Army upkeep (split cleanly by Field Commanders, Field Squads, and Tile Garrisons)
  let fieldCmdUpkeep = 0, fieldCmdCount = 0;
  let fieldTroopUpkeep = 0, fieldTroopCount = 0;
  let garrisonUpkeep = 0, garrisonTroopCount = 0, garrisonCount = 0;

  for (const army of state.armies) {
    if (!army.alive || army.nationId !== nationId) continue;
    const cmdDef = getUnitDef(army.commanderUnitId);
    const isGar = isGarrisonArmy(army);
    if (isGar) garrisonCount++;

    for (const sub of army.subCommanders || []) {
      const sd = getUnitDef(sub.unitId);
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
    const list = items.filter((it) => it.amount !== 0);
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
    { key: 'buildings', label: 'Buildings', detail: `${builtCount} built`, amount: Math.round(goldBuilt) },
    { key: 'roads', label: 'Road Trade', detail: `${roadCount} place${roadCount === 1 ? '' : 's'} joined to the capital`, amount: goldRoads },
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
    { key: 'buildings', label: 'Buildings', detail: `${builtCount} built`, amount: Math.round(ironBuilt) },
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
      research: Math.round(getLore(state, nationId).total),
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
  const nation = state.nations[nationId];
  const t = planMuster(state, nationId).totals;
  const planned = (kind) => {
    const training = t[`nextTurn${kind}`];
    const queued = t[`queued${kind}`];
    return [
      {
        key: 'recruit',
        label: 'Queued Recruitment',
        detail: queued > training ? `Next turn (${queued} total queued)` : 'Trains on End Turn',
        amount: Math.round(training),
      },
      { key: 'orders', label: 'Construction & Orders', detail: 'Planned this turn', amount: Math.round(t[`order${kind}`]) },
    ].filter((r) => r.amount > 0);
  };
  const total = (rows) => rows.reduce((s, r) => s + r.amount, 0);
  const goldPlanned = planned('Gold');
  const ironPlanned = planned('Iron');
  const curGold = Math.floor(nation.gold || 0);
  const curIron = Math.floor(nation.iron || 0);
  const queuedNewUpkeep = Math.round(t.nextTurnUpkeep);

  return {
    income,
    gold: {
      current: curGold,
      gross: income.gold,
      upkeep: income.upkeep,
      net: income.netGold,
      queuedNewUpkeep,
      projectedTreasury: curGold - total(goldPlanned) + income.netGold - queuedNewUpkeep,
      sources: goldSources,
      drains: goldDrains,
      planned: goldPlanned,
    },
    iron: {
      current: curIron,
      gross: income.iron,
      net: income.iron,
      projectedStockpile: curIron - total(ironPlanned) + income.iron,
      sources: ironSources,
      planned: ironPlanned,
    },
  };
}

export function getAvailableSpellsForArmy(state, army) {
  if (!army) return [];
  const nation = state.nations[army.nationId];
  const paths = getEffectiveCommanderPaths(army);
  return SPELLS.filter((sp) => sp.kind === 'combat' && (paths[sp.path] || 0) >= sp.pathLevel && nationKnowsSpell(nation, sp));
}

export function getAvailableRitualsForNation(state, nationId) {
  const nation = state.nations[nationId];
  if (!nation || !nation.alive) return [];
  const maxPaths = getNationMaxPaths(state, nationId);
  return SPELLS.filter((sp) => sp.kind !== 'combat' && (maxPaths[sp.path] || 0) >= sp.pathLevel && nationKnowsSpell(nation, sp));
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
    experience = null,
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
    squads: [],
    ...veteran(experience),
    actedThisTurn: Boolean(actedThisTurn),
    autoExpandBlockedNotified: false,
    alive: true,
    totalCount: 0,
    power: 0,
  };
  for (const s of squads) if (s.count > 0) pourSquad(army.squads, s);

  syncArmyDerivedFields(state, army);
  state.armies.push(army);
  return army;
}

/** Wanderers gather at the capital, or at another castle if it is lost. */
function getWandererHall(state, nationId) {
  const nation = state.nations[nationId];
  const capital = state.map.provinces[nation.capitalProvinceId];
  if (capital?.ownerId === nationId) return capital;
  return state.map.provinces.find((p) => p.ownerId === nationId && isFortSpire(p.spire) && !isSecondaryStructureTile(p)) || null;
}

function welcomeWanderer(state, nation, offer) {
  const hall = getWandererHall(state, nation.id);
  if (!hall) return false;
  const army = createArmy(state, {
    nationId: nation.id, provinceId: hall.id, commanderUnitId: offer.unitId, squads: offer.squads, name: offer.name,
    experience: { xp: offer.xp, heroic: offer.heroic },
  });
  grantStartingGems(army);
  addEvent(state, 'recruit', `${offer.name}, ${offerTitle(offer)}, joins ${nation.name} at ${hall.name}${offer.gold ? '' : ' and asks for no pay'}.`,
    { nationId: nation.id, provinceId: hall.id });
  if (offer.lore) learnLore(state, nation, offer.lore, offer.name, hall.id, addEvent);
  learnFromTeachers(state, nation.id);
  return army;
}

/** Pays a wanderer. They join at once and stay for good. */
export function acceptOffer(state, nationId, offerId) {
  const nation = state.nations[nationId];
  const offer = nation?.offers?.find((o) => o.id === offerId);
  if (!offer) return { ok: false, reason: 'They have moved on.' };
  const spare = Math.max(0, Math.floor(nation.gold - reservedByOrders(state, nationId, 'gold')));
  if (spare < offer.gold) return { ok: false, reason: `They ask for ${offer.gold} gold. You have ${spare} to spare.` };
  const army = welcomeWanderer(state, nation, offer);
  if (!army) return { ok: false, reason: 'You hold no castle to receive them.' };
  nation.gold -= offer.gold;
  nation.offers = nation.offers.filter((o) => o !== offer);
  return { ok: true, army };
}

/** A people comes over to a realm of its own will: the land is held, and part of the guard marches as a host. */
function bringIn(state, nation, talk) {
  const tile = state.map.provinces[talk.tileId], { name } = tile.people, { unitId, squads } = followers(tile, talk.kind);
  tile.garrison = [];
  occupyTile(state, tile, nation);
  const army = createArmy(state, { nationId: nation.id, provinceId: tile.id, commanderUnitId: unitId, squads, name });
  grantStartingGems(army);
  closeTalk(nation, talk);
  addEvent(state, 'conquest', `${name} joined ${nation.name}. ${tile.name} is ours, and ${squads.reduce((n, s) => n + s.count, 0)} of them march with us.`.replace('is ours', nation.isPlayer ? 'is ours' : 'is theirs').replace('with us', nation.isPlayer ? 'with us' : 'with them'),
    { nationId: nation.id, provinceId: tile.id, armyId: army.id, joined: true });
  return army;
}

/** Pays what a people or a warlord asks. */
export function acceptTalk(state, nationId, talkId) {
  const nation = state.nations[nationId], talk = nation?.talks?.find((t) => t.id === talkId);
  if (!talk || talk.kind === 'deed') return { ok: false, reason: 'They have moved on.' };
  const spare = Math.max(0, Math.floor(nation.gold - reservedByOrders(state, nationId, 'gold')));
  if (spare < talk.gold) return { ok: false, reason: `They ask for ${talk.gold} gold. You have ${spare} to spare.` };
  if (withLord(talk)) {
    const clan = getClan(state, talk.clanId);
    if (!clan?.alive) return { ok: false, reason: 'They have moved on.' };
    nation.gold -= talk.gold;
    clan.truce[nationId] = state.turn + peaceTurns(talk);
    closeTalk(nation, talk);
    addEvent(state, 'conquest', truceText(clan, clan.truce[nationId]), { nationId, provinceId: clan.homeId });
    return { ok: true };
  }
  const tile = state.map.provinces[talk.tileId];
  if (tile.ownerId || !tile.garrison?.length) return { ok: false, reason: 'They have moved on.' };
  nation.gold -= talk.gold;
  return { ok: true, army: bringIn(state, nation, talk) };
}

export function dismissTalk(state, nationId, talkId) {
  const nation = state.nations[nationId], talk = nation?.talks?.find((t) => t.id === talkId);
  if (!talk) return;
  closeTalk(nation, talk);
  const clan = talk.kind === 'tribute' && getClan(state, talk.clanId);
  if (clan?.alive) addEvent(state, 'conquest', refuse(state, nation, talk), { nationId, provinceId: clan.homeId ?? nation.capitalProvinceId, raid: 'power' });
}

export function dismissOffer(state, nationId, offerId) {
  const nation = state.nations[nationId];
  if (nation?.offers) nation.offers = nation.offers.filter((o) => o.id !== offerId);
}

// ---------------------------------------------------------------------------
// Campaign Creation
// ---------------------------------------------------------------------------

const START_POWER = 640;

/** A realm begins with a dozen or so of its commonest soldiers, or fewer if they are large. */
export function getStartingSquads(faction) {
  const listed = faction.startingArmy?.squads || [];
  const total = listed.reduce((n, s) => n + s.count * getUnitPower(s.unitId), 0) || 1;
  return listed.map((s) => ({ unitId: s.unitId, count: Math.max(1, Math.round((s.count * START_POWER) / total)) }));
}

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

  const map = generateMap(preset, nationIds, factionMap, seed);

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

    capProv.library = true;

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
      capitalProvinceId: capProv.id,
      gold: 150,
      iron: 80,
      lore: [...(BORN_WITH[f.id] || [])],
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
      research: newResearch(),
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

  // Every realm starts from a small hold and builds it up.
  for (const nation of Object.values(nations)) {
    const seat = map.provinces[nation.capitalProvinceId], { goldBonus, ironBonus } = SPIRE_TYPES.great_spire;
    seat.capLevel = 1;
    seat.goldIncome += capitalLevel(seat).goldBonus - goldBonus;
    seat.ironIncome += capitalLevel(seat).ironBonus - ironBonus;
    seat.guardBonus = capitalLevel(seat).guard;
  }

  // Ensure every province has searchedPaths & synchronized fort/wall HP (anchor tiles only for multi-tile structures!)
  for (const p of map.provinces) {
    ensureProvinceSearchMaps(p);
    if (p.spire && !isSecondaryStructureTile(p)) {
      const ownerNation = p.ownerId ? nations[p.ownerId] : null;
      const maxFort = wallsOf(p, ownerNation);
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
    mapPreset,
    difficulty,
    playerNationId: playerFactionId,
    requiredThronePts,
    totalThronePts,
    ascensionAlert: null,
    sandbox: false,
    autoClaimThrones: true,
    playerEliminated: false,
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
    const startSquads = getStartingSquads(f);

    // 1. The one host the realm begins with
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
      const pretSquads = sacredUnit ? [{ unitId: sacredUnit.id, count: (sacredUnit.costGold || 25) >= 45 ? 1 : 2 }] : [];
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

  for (const p of map.provinces) postMilitia(state, p, 1);
  setupWilds(state, config.wilds);
  for (const id of Object.keys(state.nations)) discoverPaths(state, id);
  updateVision(state);
  state.reportFrom = state.nextEventSeq;
  nameTheEnemy(state, (...args) => addEvent(state, ...args));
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
  const loop = Boolean(prov.recruitLoop);
  if (at != null && from === 'joined' && !loop) return undoRecruitNow(state, prov.id, unitId, count, at);
  // On a repeating list, troops that joined at once are also on the list, so both go.
  const undoJoined = (n) => {
    const log = getInstantMuster(state, prov.id);
    const most = Math.min(n, log.units[unitId] || 0);
    if (!most) return { ok: false };
    const undone = undoRecruitNow(state, prov.id, unitId, most);
    const gone = most - (undone.ok ? undone.count : 0);
    if (!gone || !loop) return undone;
    strikeFromLog(log, unitId, gone);
    return { ok: true, reason: `${getUnitDef(unitId).name} will not be raised again, but those already here have left and cannot be sent home` };
  };
  if (at != null && prov.recruitQueue?.[at]?.unitId === unitId) {
    const undone = from === 'joined' ? undoJoined(Math.min(count, prov.recruitQueue[at].count || 1)) : null;
    return { ...adjustRecruitItem(state, prov.id, at, -count), reason: undone?.reason };
  }
  const queued = (prov.recruitQueue || []).reduce((n, i) => n + (i.unitId === unitId ? i.count || 1 : 0), 0);
  const drop = from === 'joined' && !loop ? 0 : Math.min(queued, count);
  const waiting = loop ? Math.max(0, queued - (getInstantMuster(state, prov.id).units[unitId] || 0)) : drop;
  const undone = from === 'queue' ? { ok: false } : undoJoined(count - Math.min(waiting, count));
  if (drop) removeUnitsFromRecruitQueue(state, prov.id, unitId, drop);
  return { ok: Boolean(drop || undone.ok), reason: undone.reason };
}

export function removeRecruitItem(state, provinceId, index) {
  const prov = resolveStructureAnchor(state, provinceId);
  if (!prov?.recruitQueue?.[index]) return { ok: false };
  prov.recruitQueue.splice(index, 1);
  return { ok: true };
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
  const map = plannerMap(state, army.nationId);
  const path = gridPath(map, army.provinceId, target.provinceId, { stops, caps }) ||
    gridPath(map, army.provinceId, target.provinceId, { caps });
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
  return { ok: true, path: path.slice() };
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
  if (!canEnterTile(destTile, caps)) {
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
  const map = plannerMap(state, army.nationId);
  const path = gridPath(map, army.provinceId, targetProvinceId, { stops, budget: army.movePoints, caps }) ??
    gridPath(map, army.provinceId, targetProvinceId, { stops, caps });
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
    return { ok: true };
  }
  army.stance = stance;
  army.hidden = stance === 'hide';
  army.autoExpandBlockedNotified = false;
  if (stance === 'hide' || stance === 'guard' || stance === 'preach' || isLocalSearch(stance) || stance === 'hold') {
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
  const locals = mergeableArmies(state, provinceId, nationId, options);
  if (!locals.length) return { ok: false, reason: 'Need at least 2 mergeable armies on this tile' };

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

  for (let i = 1; i < locals.length; i++) {
    const other = locals[i];
    if (other.isPretender) continue; // Never absorb a Pretender into another host

    for (const sq of other.squads || []) {
      if (!host.squads.some((s) => s.unitId === sq.unitId)) copyUnitPlan(other, host, sq.unitId);
      pourSquad(host.squads, sq);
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
        ...veteran(other),
      });
    } else {
      pourGems(other.gems, (host.gems ??= {}));
    }

    other.squads = [];
    other.subCommanders = [];
    other.gems = {};
    other.alive = false;
  }

  state.armies = state.armies.filter((a) => a.alive);
  syncArmyDerivedFields(state, host);
  return { ok: true, hostArmyId: host.id };
}

const hasSubCommander = (army, index) => Number.isInteger(index) && index >= 0 && index < army.subCommanders.length;

/** Gives an attached commander an army of their own on the same tile, with the chosen troops. */
function detachSubCommander(state, source, transfers, subCommanderIndex) {
  const squads = [];
  for (const { unitId, count } of transfers) {
    const sq = source.squads.find((s) => s.unitId === unitId);
    if (!sq) continue;
    const amt = Math.min(sq.count, count === 'all' ? Infinity : Math.max(0, Math.round(Number(count) || 0)));
    if (amt <= 0) continue;
    sq.count -= amt;
    squads.push({ unitId, count: amt, ...veteran(sq) });
  }
  source.squads = source.squads.filter((s) => s.count > 0);

  const [sub] = source.subCommanders.splice(subCommanderIndex, 1);
  const newArmy = createArmy(state, {
    nationId: source.nationId,
    provinceId: source.provinceId,
    commanderUnitId: sub.unitId,
    squads,
    formation: source.formation,
    name: sub.name || getUnitDef(sub.unitId)?.name || 'Detachment',
    doctrine: sub.doctrine || source.doctrine || 'balanced',
    customScript: Array.isArray(sub.customScript) ? sub.customScript.slice(0, 5) : [],
    gemBudget: typeof sub.gemBudget === 'number' ? sub.gemBudget : 3,
    items: normalizeEquipmentItems(sub.items),
    gems: sub.gems,
    keepStocked: sub.keepStocked,
    actedThisTurn: Boolean(sub.actedThisTurn),
    experience: sub,
  });
  if (typeof sub.hp === 'number' && sub.hp > 0) {
    newArmy.commanderHp = Math.min(getCommanderMaxHp(newArmy.commanderUnitId, newArmy.items), Math.round(sub.hp));
  }
  if (sub.place) newArmy.place = { ...sub.place };
  for (const { unitId } of squads) copyUnitPlan(source, newArmy, unitId);
  return newArmy;
}

export function splitArmy(state, armyId, squadTransfers = [], subCommanderIndex = null) {
  const source = state.armies.find((a) => a.id === armyId && a.alive);
  if (!source) return { ok: false, reason: 'Army not found' };
  if (!hasSubCommander(source, subCommanderIndex)) return { ok: false, reason: NEEDS_LEADER };

  if (state.phase === 'planning' && source.nationId === state.playerNationId) {
    return queueOrder(state, {
      kind: 'split', nationId: source.nationId, army: source.id, participants: [source.id],
      transfers: squadTransfers.map(({unitId, count}) => ({unitId, count})), subCommanderIndex,
      label: `Split · ${source.name}`,
    });
  }

  const newArmy = detachSubCommander(state, source, squadTransfers, subCommanderIndex);
  syncArmyDerivedFields(state, source);
  syncArmyDerivedFields(state, newArmy);
  return { ok: true, newArmyId: newArmy.id };
}

const onSameTile = (state, a, b) => resolveStructureTiles(state, a.provinceId).some((t) => t.id === b.provinceId);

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

  if (!onSameTile(state, from, to)) {
    return { ok: false, reason: 'Hosts must be stationed on the same tile to transfer troops.' };
  }

  let movedTotal = 0;
  if (unitId === 'ALL') {
    for (const sq of from.squads || []) {
      if (!sq || sq.count <= 0) continue;
      pourSquad(to.squads, sq);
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
    pourSquad(to.squads, { unitId, count: amt, xp: sq.xp });
    movedTotal = amt;
  }

  if (movedTotal <= 0) return { ok: false, reason: 'No troops to transfer.' };

  // Clean up an empty garrison host so no empty host lingers on the tile
  dissolveIfEmpty(state, from, to);
  syncArmyDerivedFields(state, to);

  return { ok: true };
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
  if (!onSameTile(state, from, to)) return { ok: false, reason: 'Commanders must be on the same tile.' };
  if (isLeaderless(to)) return { ok: false, reason: 'A commander can only join another commander.' };
  if (!hasSubCommander(from, subCommanderIndex)) return { ok: false, reason: 'Sub-commander not found.' };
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

  const res = transferTroopsBetweenArmies(state, from.id, garrison.id, unitId, count);
  if (!res.ok && !standing) garrison.alive = false;
  return { ...res, garrisonArmy: garrison };
}

/** Splits a host at once, during planning. */
export function detachTroopsFree(state, fromArmyId, squadTransfers = [], subCommanderIndex = null) {
  const source = state.armies.find((a) => a.id === fromArmyId && a.alive);
  if (!source) return { ok: false, reason: 'Army not found.' };
  if (!hasSubCommander(source, subCommanderIndex)) return { ok: false, reason: NEEDS_LEADER };

  const newArmy = detachSubCommander(state, source, squadTransfers, subCommanderIndex);
  dissolveIfEmpty(state, source, newArmy);
  syncArmyDerivedFields(state, newArmy);
  return { ok: true, newArmy, newArmyId: newArmy.id };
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
      (['build', 'claim', 'build_shrine', 'work', 'capital', 'road'].includes(order.kind)) ? item.tile === order.tile :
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

function* resolveOrders(state, turnBattles, siegedThisTurn) {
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
    } else if (o.kind === 'claim') res = claimThrone(state, o.tile, o.army);
    else if (o.kind === 'build') res = buildCitadel(state, o.tile, o.nationId);
    else if (o.kind === 'construct') res = constructStructure(state, o.army, o.structureKind, o.tile);
    else if (o.kind === 'work') res = buildWork(state, o.tile, o.work, o.nationId);
    else if (o.kind === 'road') res = buildRoad(state, o.tile, o.nationId);
    else if (o.kind === 'capital') res = raiseCapital(state, o.nationId);
    else if (o.kind === 'build_shrine') res = consecrateShrine(state, o.tile, o.army);
    else if (o.kind === 'sanctify_host') res = sanctifyHost(state, o.army);
    else if (o.kind === 'forge') res = forgeArtifact(state, o.nationId, o.artifact);
    else if (o.kind === 'ritual') {
      res = yield* castRitual(state, o.nationId, o.spell, o.tile, o.army, siegedThisTurn);
      if (res.battle) turnBattles.push(res.battle);
    }
    if (!res?.ok && state.nations[o.nationId]?.isPlayer) addEvent(state, 'system', `${o.label} failed: ${res?.reason || 'Invalid order'}`, { nationId: o.nationId });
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
  raiseShrine(prov, nation);
  addEvent(
    state,
    'magic',
    `${army.name} consecrates a Sacred Shrine in ${prov.name} (+18g/t, +1 Dominion candle/t, sacred muster unlocked)!`,
    { provinceId: prov.id, nationId: nation.id, armyId: army.id }
  );
  return { ok: true };
}

const CONSTRUCTION_OPTIONS = [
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
  {
    id: 'library',
    name: 'Library',
    gold: 160,
    iron: 20,
    castle: true,
    desc: 'Mages in this castle study at 2.5 times the pace instead of 1.5. Whoever takes the castle keeps it.',
  },
];

const workshopOption = (id, faction) => ({
  id: `lore_${id}`,
  name: LORE[id].workshop,
  gold: 260,
  iron: 60,
  castle: true,
  desc: `Trains ${unlockedBy(faction, id).map((u) => getUnitDef(u).name).join(', ')}. ${LORE[id].effect} The right place on the map teaches this for free.`,
});

/** Everything a realm can build, with the workshops that teach the lore its own soldiers need. */
export function getConstructionOptions(nation) {
  const faction = FACTIONS_BY_ID[nation?.factionId];
  return [...CONSTRUCTION_OPTIONS, ...getWorkshopLore(nation, faction?.roster || []).map((id) => workshopOption(id, faction))];
}

/** A building's name, description and what it costs this commander. */
export function getConstructionQuote(state, army, kind) {
  const option = getConstructionOptions(state.nations[army.nationId]).find((c) => c.id === kind);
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

  const opt = getConstructionQuote(state, army, structureKind);
  if (!opt) return { ok: false, reason: 'Unknown structure type.' };

  const castle = opt.castle ? resolveStructureAnchor(state, prov) : null;
  if (castle) {
    if (!isFortSpire(castle.spire)) return { ok: false, reason: `A ${opt.name} needs a castle around it.` };
    if (structureKind === 'library' && castle.library) return { ok: false, reason: 'This castle already has a Library.' };
  } else if (structureKind === 'citadel') {
    if (isFortSpire(prov.spire) || isThroneSpire(prov.spire)) {
      return { ok: false, reason: 'A fortress or Throne already stands on this tile.' };
    }
  } else if (prov.poi || prov.spire) {
    return { ok: false, reason: `Construct a ${opt.name} on an open owned tile.` };
  }
  const { gold, iron } = opt;
  if (nation.gold < gold || nation.iron < iron) {
    return { ok: false, reason: `Requires ${gold} Gold${iron ? ` & ${iron} Iron` : ''}.` };
  }
  if (state.phase === 'planning') {
    return queueOrder(state, {
      kind: 'construct',
      structureKind,
      nationId: nation.id,
      army: army.id,
      tile: prov.id,
      gold,
      iron,
      label: castle ? `${opt.name}, ${castle.name}` : `Construct ${structureKind === 'citadel' ? 'Citadel' : opt.name} · ${prov.name}`,
    });
  }
  nation.gold -= gold;
  nation.iron -= iron;
  const meta = { provinceId: prov.id, nationId: nation.id, armyId: army.id };

  if (castle && structureKind !== 'library') {
    learnLore(state, nation, structureKind.slice(5), `the ${opt.name} at ${castle.name}`, castle.id, addEvent);
    return { ok: true };
  }
  if (castle) {
    castle.library = true;
    addEvent(state, 'economy', `${army.name} opens a Library at ${castle.name}. Mages study faster there.`,
      { ...meta, provinceId: castle.id });
    return { ok: true };
  }

  prov.isStructureAnchor = true;
  prov.structureW = prov.structureW || 1;
  prov.structureH = prov.structureH || 1;
  prov.structureTiles = prov.structureTiles?.length ? prov.structureTiles : [prov.id];
  if (structureKind === 'citadel') {
    addEvent(state, 'economy', `${army.name} raises a Fortress Citadel in ${prov.name} (${raiseCitadel(prov, nation)}).`, meta);
  } else if (structureKind === 'watchtower') {
    prov.poi = 'watchtower';
    syncProvinceFortFields(prov, 150, 150);
    prov.goldIncome = (prov.goldIncome || 0) + 6;
    prov.siegeTurns = 0;
    addEvent(state, 'economy', `${army.name} erects a stone Watchtower in ${prov.name} (150 Wall HP, +6g/t).`, meta);
  } else {
    raiseShrine(prov, nation);
    addEvent(
      state,
      'magic',
      `${army.name} raises a Consecrated Temple Shrine in ${prov.name} (+18g/t, +1 Dominion candle/t, sacred muster unlocked)!`,
      meta
    );
  }
  return { ok: true };
}

/** Raise a farm, market or other building on held land. The people who live there do the work, so no commander is needed. */
export function buildWork(state, provinceId, workId, nationId = state.playerNationId) {
  const tile = state.map.provinces[provinceId], nation = state.nations[nationId];
  if (!tile || !nation || tile.ownerId !== nationId) return { ok: false, reason: 'You do not hold this land.' };
  if (!canHoldWork(state, tile)) return { ok: false, reason: tile.building ? 'This land already has a building.' : 'Nothing can be built here.' };
  const work = worksFor(state, tile, nationId).find((w) => w.id === workId);
  if (!work || work.reason) return { ok: false, reason: work?.reason || 'Unknown building.' };
  const { room, used } = workRoom(state, nationId);
  if (used >= room && takesRoom(workId)) return { ok: false, reason: 'Your people can keep no more buildings. Take settlements or raise your capital.' };
  if (nation.gold < work.gold || nation.iron < work.iron) return { ok: false, reason: `Requires ${work.gold} Gold${work.iron ? ` & ${work.iron} Iron` : ''}.` };
  if (state.phase === 'planning') {
    return queueOrder(state, { kind: 'work', work: workId, nationId, tile: tile.id, gold: work.gold, iron: work.iron, label: `${work.name}, ${tile.name}` });
  }
  nation.gold -= work.gold;
  nation.iron -= work.iron;
  tile.building = workId;
  if (work.guard) tile.guardBonus = (tile.guardBonus || 0) + work.guard;
  addEvent(state, 'economy', `${work.name} built at ${tile.name}.`, { provinceId: tile.id, nationId, built: true });
  return { ok: true };
}

/** Order a road from the capital to land that is held. Crews lay it over the next turns. */
export function buildRoad(state, provinceId, nationId = state.playerNationId) {
  const tile = state.map.provinces[provinceId], nation = state.nations[nationId];
  if (!tile || !nation || tile.ownerId !== nationId) return { ok: false, reason: 'You do not hold this land.' };
  if (roadWork(state, provinceId, nationId)) return { ok: false, reason: 'Crews are already at work on this road.' };
  const road = planRoad(state, provinceId, nationId);
  if (!road) return { ok: false, reason: 'No way to your capital through your own land.' };
  if (nation.gold < road.gold) return { ok: false, reason: `Requires ${road.gold} Gold.` };
  if (state.phase === 'planning') {
    return queueOrder(state, { kind: 'road', nationId, tile: tile.id, gold: road.gold, label: `Road to ${tile.name}` });
  }
  nation.gold -= road.gold;
  startRoad(state, nationId, tile.id, road.tiles);
  return { ok: true };
}

function razeWork(tile) {
  const guard = getWork(tile.building)?.guard;
  if (guard) tile.guardBonus = Math.max(0, (tile.guardBonus || 0) - guard) || undefined;
  if (!tile.guardBonus) delete tile.guardBonus;
  delete tile.building;
}

/** Whether a nation holds its capital and can pay for its next level now, after what it has already ordered. */
export function canRaiseCapital(state, nationId = state?.playerNationId) {
  const tile = state?.map?.provinces?.[state.nations?.[nationId]?.capitalProvinceId], next = tile && nextCapital(tile);
  if (!next || tile.ownerId !== nationId || state.orders?.some((o) => o.kind === 'capital' && o.nationId === nationId)) return false;
  const { remainingGold, remainingIron } = planMuster(state, nationId).totals;
  return remainingGold >= next.gold && remainingIron >= next.iron;
}

/** The next step for a capital: more income, more recruits, higher walls and room for two more buildings. */
export function raiseCapital(state, nationId = state.playerNationId) {
  const nation = state.nations[nationId], tile = state.map.provinces[nation?.capitalProvinceId];
  if (!tile || tile.ownerId !== nationId) return { ok: false, reason: 'You do not hold your capital.' };
  const next = nextCapital(tile), now = capitalLevel(tile);
  if (!next) return { ok: false, reason: 'Your capital is already at its greatest.' };
  if (nation.gold < next.gold || nation.iron < next.iron) return { ok: false, reason: `Requires ${next.gold} Gold & ${next.iron} Iron.` };
  if (state.phase === 'planning') {
    return queueOrder(state, { kind: 'capital', nationId, tile: tile.id, gold: next.gold, iron: next.iron, label: `${next.name}, ${tile.name}` });
  }
  nation.gold -= next.gold;
  nation.iron -= next.iron;
  tile.capLevel = next.level;
  tile.goldIncome += next.goldBonus - now.goldBonus;
  tile.ironIncome += next.ironBonus - now.ironBonus;
  tile.guardBonus = (tile.guardBonus || 0) + next.guard - now.guard;
  const walls = wallsOf(tile, nation);
  syncProvinceFortFields(tile, tile.fortHp + walls - tile.fortMaxHp, walls);
  addEvent(state, 'economy', `${tile.name} is now a ${next.name}. It pays more, musters more and has higher walls.`, { provinceId: tile.id, nationId, built: true });
  return { ok: true };
}

/** Turns the tile into a citadel. Returns what it gives, for the event log. */
function raiseCitadel(prov, nation) {
  const { goldBonus, ironBonus } = SPIRE_TYPES.citadel;
  prov.poi = prov.spire = 'citadel';
  const maxFort = getSpireMaxFortHp('citadel', nation);
  syncProvinceFortFields(prov, maxFort, maxFort);
  prov.goldIncome = (prov.goldIncome || 0) + goldBonus;
  prov.ironIncome = (prov.ironIncome || 0) + ironBonus;
  prov.siegeTurns = 0;
  return `${maxFort} Wall HP, +${goldBonus}g, +${ironBonus}i`;
}

function raiseShrine(prov, nation) {
  prov.poi = 'temple_shrine';
  prov.goldIncome = (prov.goldIncome || 0) + POI_TYPES.temple_shrine.goldBonus;
  prov.dominion[nation.id] = Math.min((nation.dominionStrength || 5) + 1, (prov.dominion[nation.id] || 0) + 2);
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
  addEvent(state, 'economy', `${nation.name} raises a Citadel in ${prov.name} (${raiseCitadel(prov, nation)}).`, { provinceId, nationId });
  return { ok: true };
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
  return { ok: true };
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

/** Gems a ritual takes from this realm's store. */
export function getRitualCost(nation, spell) {
  const cost = spell.gemCost || 1;
  return spell.effect === 'ritual_summon' && hasLore(nation, 'demonology') ? Math.max(1, Math.round(cost * 0.75)) : cost;
}

function* castRitual(state, nationId, spellId, targetProvinceId, casterArmyId = null, siegedThisTurn) {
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

  const cost = getRitualCost(nation, spell);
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
          !isSettledMage(a)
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
    const msg = `${nation.name} casts ${spell.name} around ${prov.name}: ${sites.length ? `found ${describeSites(sites)}` : 'no hidden sites there'}.`;
    addEvent(state, 'magic', msg, { provinceId: prov.id, nationId });
    return { ok: true, message: msg };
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
      new Set(),
      siegedThisTurn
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
        // As with armies, whoever leads them survives.
        if (getUnitDef(g.unitId)?.isCommander) continue;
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
    return { ok: true, message: msg };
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
        label: hasArmy ? `Claim ${SPIRE_TYPES[p.spire].name} in ${p.name}!` : `Send commander to claim Throne in ${p.name}`,
        provinceId: p.id,
      });
    }
  }

  // 2. Idle manual armies
  for (const a of state.armies) {
    if (!a.alive || a.nationId !== nationId) continue;
    if (a.stance === 'manual' && a.targetProvinceId === null && a.totalCount > 0 && isCommanded(a) && !isStudying(state, a)) {
      alerts.push({
        type: 'army',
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
      label: `${nation.artifactVault.length} artifact(s) nobody is wearing`,
    });
  }

  return alerts;
}

// ---------------------------------------------------------------------------
// Internal Turn Resolution Helpers
// ---------------------------------------------------------------------------

/** A nation's side of a battle. The local guard of `guardTile` stands with it. */
function buildBattleSideSpec(state, nationId, armies, unitsOverride = null, province = null, guardTile = null) {
  if (!nationId) {
    return {
      nationId: null,
      nationName: province?.people?.name || 'Independent Garrison',
      factionId: null,
      color: livingClan(state, province?.clan)?.color || describePeople(province?.people?.id)?.color || '#6b6457',
      secondaryColor: '#c9b998',
      armies: [],
      unitsOverride: (unitsOverride || []).map((u) => {
        const lord = u.count === 1 && getUnitDef(u.unitId)?.isCommander && livingClan(state, province?.clan)?.homeId === province.id && lordKit(state, province.clan, u.unitId);
        return { unitId: u.unitId, count: u.count, ...(lord && { items: wearing(lord.item), experience: { xp: lord.xp } }) };
      }),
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
    armies: [...armies.map((a) => (isLeaderless(a) ? { ...a, commanderUnitId: null } : a)), ...(guardTile?.ownerId === nationId ? [militiaHost(guardTile)].filter(Boolean) : [])],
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
    ...(province && onLeyline(state, province, nationId) && { leyline: true }),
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
  // A local guard fights its own battle; there is nothing for the player to arrange.
  if (side >= 0 && specs[side].armies.some((a) => state.armies.some((b) => b.id === a.id))) {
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
    ...(spec.leyline && { leyline: true }),
    unitsOverride: Array.isArray(spec.unitsOverride)
      ? spec.unitsOverride.map((u) => ({ unitId: u.unitId, count: u.count, ...(u.items && { items: normalizeEquipmentItems(u.items) }), ...(u.experience && { experience: { ...u.experience } }) }))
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
        ...veteran(s),
      })),
      ...(a.place && { place: { ...a.place } }),
      squadPlaces: { ...(a.squadPlaces || {}) },
      squads: (a.squads || []).map((sq) => ({ unitId: sq.unitId, count: sq.count, ...veteran(sq) })),
      ...veteran(a),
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
      squads: (entry.squads || []).map((sq) => ({ ...sq })),
      ...(entry.commanderKills && { commanderKills: entry.commanderKills }),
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

function provinceHasHostileArmies(state, provinceId, nationId, departedArmyIds) {
  return state.armies.some(
    (a) => a.alive && a.provinceId === provinceId && a.nationId !== nationId && !departedArmyIds?.has(a.id)
  );
}

function findSafeRetreatProvince(state, nationId, battleProvId, preferredProvId, { allowPreferredAsBattleProv = false, departedArmyIds } = {}) {
  if (!nationId) return null;

  // Prefer returning to the army's own owned origin province when still friendly & uncontested
  const origin = allowPreferredAsBattleProv || preferredProvId !== battleProvId ? state.map.provinces[preferredProvId] : null;
  const ownsOrigin = origin?.ownerId === nationId;
  if (ownsOrigin && !provinceHasHostileArmies(state, origin.id, nationId, departedArmyIds)) return origin.id;

  const nation = state.nations[nationId];
  const scoreProv = (p) =>
    (provinceHasHostileArmies(state, p.id, nationId, departedArmyIds) ? -100 : 0) +
    (p.id === preferredProvId ? 35 : 0) +
    (p.id === nation?.capitalProvinceId ? 20 : 0) +
    (isFortSpire(p.spire) ? 10 : 0);
  const friendlyNeighbors = state.map.provinces[battleProvId].neighbors
    .map((id) => state.map.provinces[id])
    .filter((p) => p.ownerId === nationId)
    .sort((a, b) => scoreProv(b) - scoreProv(a));
  if (friendlyNeighbors.length > 0) return friendlyNeighbors[0].id;

  // Fallback to preferred origin if still owned by this nation (even if contested) rather than deleting survivors!
  return ownsOrigin ? origin.id : null;
}

const risesAgain = (nation, unitId) => nation?.factionId === 'chalice' && VAMPIRE_UNIT_IDS.has(unitId);

function scheduleVampireRespawnIfEligible(state, nation, unitId, { name, items, wounds, ...who }) {
  if (!risesAgain(nation, unitId)) return;
  if (!Array.isArray(nation.pendingVampireRespawns)) nation.pendingVampireRespawns = [];
  nation.pendingVampireRespawns.push({
    unitId,
    name: name || getUnitDef(unitId)?.name || 'Vampire Lord',
    items: normalizeEquipmentItems(items),
    ...veteran(who),
    respawnTurn: state.turn + 2,
  });
  addEvent(
    state,
    'magic',
    `${name || getUnitDef(unitId)?.name || 'Vampire Lord'} dissolves into crimson mist and will reform at your capital in 2 turns!`,
    { nationId: nation.id }
  );
}

/** Named treasures outlive whoever carried them: comrades or killers pick them up, or they lie where he fell. */
function passTreasures(state, fallen, tile, nationId) {
  const nation = state.nations[nationId];
  for (const { id, name } of fallen) {
    const item = ARTIFACTS_BY_ID[id];
    if (nation) nation.artifactVault.push(id);
    else tile.treasure = [...lootOf(tile), id];
    addEvent(state, 'magic', nation ? `${nation.name} took up ${item.name}, which ${name} carried.` : `${item.name} was lost with ${name} at ${tile.name}. Whoever takes the place will find it.`,
      { nationId: nation?.id ?? tile.ownerId, provinceId: tile.id, item: id });
  }
}

/** Hosts without a named captain are called by their own name, which would read oddly for one wounded man. */
const captainOf = (name) => (/^(the |\d)/i.test(name) ? `the captain of the ${name.replace(/^the /i, '')}` : name);
const treasuresOf = (items, name) => Object.values(normalizeEquipmentItems(items)).filter((id) => ARTIFACTS_BY_ID[id]?.findOnly).map((id) => ({ id, name: captainOf(name) }));

/** Settles the hosts of one side after a battle. Returns the treasures of its fallen commanders. */
function applyBattleSurvivors(
  state,
  sideSummaries,
  nationId,
  battleWon,
  originMap,
  battleProvId,
  departedArmyIds,
  { allowPreferredAsBattleProv = false } = {}
) {
  const nation = nationId ? state.nations[nationId] : null;
  const pretenderFalls = (how) => {
    Object.assign(nation.pretender, { alive: false, awake: false, respawnTurn: state.turn + 4, armyId: null });
    addEvent(state, 'pretender', `${nation.pretender.name} ${how}! Priests begin the 4-turn Call of Awakening.`, { nationId });
  };

  const fallen = [];
  const scar = (army, who, unitId, key, saved = false) => {
    const wound = takeWound(state, who, unitId, `${army.id}|${key}`, saved ? 0 : who === army ? army.commanderHp : who.hp, getCommanderMaxHp(unitId, who.items));
    if (!nation || !(wound || saved)) return;
    const how = saved ? 'was left for dead, but was found still breathing' : 'nearly died and came back marked';
    addEvent(state, 'battle', `${captainOf(who.name).replace(/^the /, 'The ')} ${how}.${wound ? ` ${wound.name}: ${wound.desc.toLowerCase().replace(/\.$/, '')}.` : ''}`,
      { nationId, armyId: army.id, provinceId: battleProvId, wound: true });
  };
  const saved = (army, unitId, key) => battleWon && nation && !risesAgain(nation, unitId) && leftForDead(state, unitId, `${army.id}|${key}`);

  for (const sum of sideSummaries || []) {
    const army = state.armies.find((a) => a.id === sum.armyId);
    if (!army) continue;

    // The living learn from the fight, and healers save some of the fallen after a victory.
    const heals = battleWon && hasLore(nation, 'healing');
    army.squads = army.squads.map((was) => {
      const { count = 0, kills = 0 } = sum.squads?.find((s) => s.unitId === was.unitId) || {};
      const squad = { unitId: was.unitId, count: count + (heals ? Math.floor(Math.max(0, was.count - count) * 0.25) : 0), ...veteran(was) };
      gainXp(squad, was.unitId, battleXp(battleWon, kills, squad.count));
      return squad;
    }).filter((s) => s.count > 0);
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
        const sub = { ...prev, maxHp: subMax, hp: Math.max(1, Math.min(subMax, Math.round(surv.hp))) };
        gainXp(sub, sub.unitId, battleXp(battleWon, surv.kills));
        scar(army, sub, sub.unitId, `${idx}${sub.name}`);
        nextSubs.push(sub);
      } else if (saved(army, prev.unitId, `${idx}${prev.name}`)) {
        const sub = { ...prev, hp: 1 };
        scar(army, sub, sub.unitId, `${idx}${sub.name}`, true);
        nextSubs.push(sub);
      } else {
        if (!risesAgain(nation, prev.unitId)) fallen.push(...treasuresOf(prev.items, prev.name));
        scheduleVampireRespawnIfEligible(state, nation, prev.unitId, prev);
      }
    }
    army.subCommanders = nextSubs;

    const dragged = !sum.commanderAlive && !army.isPretender && !isLeaderless(army) && saved(army, army.commanderUnitId, army.name);
    let hasLivingCommander = Boolean(sum.commanderAlive) || dragged;
    if (dragged) {
      army.commanderHp = 1;
      scar(army, army, army.commanderUnitId, army.name, true);
    } else if (sum.commanderAlive) {
      const cmdMax = getCommanderMaxHp(army.commanderUnitId, army.items);
      army.commanderHp = Math.max(1, Math.min(cmdMax, Math.round(sum.commanderHp)));
      if (!isLeaderless(army)) {
        gainXp(army, army.commanderUnitId, battleXp(battleWon, sum.commanderKills));
        if (!army.isPretender) scar(army, army, army.commanderUnitId, army.name);
      }
    } else if (isLeaderless(army)) {
      army.alive = hasTroops || nextSubs.length > 0;
    } else {
      // Primary Commander fell in battle!
      if (army.isPretender || !risesAgain(nation, army.commanderUnitId)) fallen.push(...treasuresOf(army.items, army.name));
      if (army.isPretender && nation) {
        pretenderFalls('has fallen in battle');
      } else {
        scheduleVampireRespawnIfEligible(state, nation, army.commanderUnitId, army);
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
        army.xp = promoted.xp;
        army.heroic = promoted.heroic;
        army.wounds = promoted.wounds;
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
        delete army.xp;
        delete army.heroic;
        delete army.wounds;
        haltTroops(army);
      } else {
        army.alive = false;
        army.squads = [];
        army.subCommanders = [];
      }
    }

    if (army.alive) {
      if (!battleWon) {
        const prefProv = originMap?.get(army.id) ?? null;
        const safeRetreat = findSafeRetreatProvince(state, nationId, battleProvId, prefProv, {
          allowPreferredAsBattleProv,
          departedArmyIds,
        });

        if (safeRetreat !== null) {
          army.provinceId = safeRetreat;
          army.targetProvinceId = null;
          army.movePath = [];
          departedArmyIds.delete(army.id);
        } else {
          // Cut off with NO adjacent friendly retreat! Suffer heavy rout losses and flee if any owned province remains
          for (const sq of army.squads) {
            sq.count = Math.floor(sq.count * 0.4);
          }
          army.squads = army.squads.filter((s) => s.count > 0);
          const ownedProvs = state.map.provinces.filter(
            (p) => p.ownerId === nationId && (p.id !== battleProvId || (allowPreferredAsBattleProv && p.id === prefProv))
          );
          if (ownedProvs.length > 0 && (army.isPretender || army.squads.length > 0 || army.subCommanders.length > 0 || hasLivingCommander)) {
            const fromProv = state.map.provinces[battleProvId];
            ownedProvs.sort(
              (a, b) =>
                (a.id === prefProv ? -1e6 : 0) - (b.id === prefProv ? -1e6 : 0) ||
                Math.hypot(a.x - fromProv.x, a.y - fromProv.y) -
                Math.hypot(b.x - fromProv.x, b.y - fromProv.y)
            );
            army.provinceId = ownedProvs[0].id;
            army.targetProvinceId = null;
            army.movePath = [];
            departedArmyIds.delete(army.id);
            addEvent(
              state,
              'battle',
              `${army.name} was cut off from retreat and suffered heavy rout losses fleeing to ${ownedProvs[0].name}!`,
              { provinceId: ownedProvs[0].id, nationId }
            );
          } else {
            // Completely surrounded with nowhere to flee — eliminated!
            if (army.isPretender && nation) {
              pretenderFalls('was cut off and banished');
            } else {
              scheduleVampireRespawnIfEligible(state, nation, army.commanderUnitId, army);
            }
            if (army.isPretender || !risesAgain(nation, army.commanderUnitId)) fallen.push(...treasuresOf(army.items, army.name));
            for (const sub of army.subCommanders) {
              if (!risesAgain(nation, sub.unitId)) fallen.push(...treasuresOf(sub.items, sub.name));
              scheduleVampireRespawnIfEligible(state, nation, sub.unitId, sub);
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
  return fallen;
}

function awardFactionVictoryRewards(nation, corpsesCreated) {
  if (!nation || !nation.uniqueResource) return;
  const fId = nation.factionId;
  if (fId === 'valen' || fId === 'nifl' || fId === 'krag') {
    nation.uniqueResource.amount += 5;
  } else if (fId === 'moloch' || fId === 'chalice' || fId === 'xibalba') {
    nation.gems.B = (nation.gems.B || 0) + 1;
    nation.uniqueResource.amount += 4;
  } else if (fId === 'blight') {
    nation.uniqueResource.amount += 3;
  } else if (fId === 'shroud') {
    nation.uniqueResource.amount += Math.max(1, Math.floor(corpsesCreated / 4));
  }
}

function computeArmySiegePower(armies, nation = null) {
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
  return Math.max(60, Math.round(siege * (hasLore(nation, 'siegecraft') ? 1.25 : 1)));
}

function occupyTile(state, tile, nation) {
  const anchor = resolveStructureAnchor(state, tile) || tile;
  const structTiles = resolveStructureTiles(state, anchor);
  const loserId = anchor.ownerId;
  if (anchor.people && (anchor.poi || anchor.spire)) anchor.folk = anchor.people.id;
  for (const st of structTiles) {
    st.ownerId = nation.id;
    st.people = null;
    delete st.clan;
    if (st.building === 'rite') razeWork(st);
    if (st.throneClaimedBy && st.throneClaimedBy !== nation.id) {
      st.throneClaimedBy = null;
    }
    for (const site of st.sites || []) {
      if (site.landmark && !site.discoveredBy.includes(nation.id)) site.discoveredBy.push(nation.id);
    }
    claimFallenGems(state, st, nation);
  }
  postMilitia(state, anchor);
  // A warlord who was away when his hold fell must find another.
  for (const clan of state.wilds?.clans || []) if (clan.alive && clan.homeId === anchor.id) {
    clan.homeId = null;
    if (nation.isPlayer) addEvent(state, 'conquest', `${clan.lord} was not at home. ${isLady(clan.lord) ? 'She has nowhere to go back to, but she is' : 'He has nowhere to go back to, but he is'} still out there.`, { nationId: nation.id, provinceId: anchor.id, raid: 'rides' });
  }
  const loot = structTiles.flatMap((st) => lootOf(st).map((id) => ARTIFACTS_BY_ID[id]).filter(Boolean));
  for (const st of structTiles) delete st.treasure;
  for (const item of loot) {
    nation.artifactVault.push(item.id);
    addEvent(state, 'magic', `${nation.name} found ${item.name} at ${anchor.name}. ${item.desc}`, { nationId: nation.id, provinceId: anchor.id, item: item.id });
  }
  const lair = clearLair(state, anchor.id, nation.id);
  if (lair) {
    anchor.folk ??= lair.lair.people || lair.lair.kind;
    nation.gold += lair.gold;
    nation.gems[lair.path] = (nation.gems[lair.path] || 0) + lair.gems;
    addEvent(state, 'conquest', `${nation.name} cleared the ${whoIs(lair.lair).home.toLowerCase()} at ${anchor.name}: +${lair.gold} gold, +${lair.gems} ${MAGIC_PATHS[lair.path].gemName}. Hold the land and no ${whoIs(lair.lair).noun} can come back.`,
      { nationId: nation.id, provinceId: anchor.id });
  }
  learnFromSite(state, anchor, nation, addEvent);
  for (const t of claimHinterland(state, anchor, nation, loserId)) {
    disbandMuster(t);
    if (t.building === 'rite') razeWork(t);
  }
  const hoard = POI_TYPES[anchor.poi]?.loot;
  if (!hoard || anchor.looted) return;
  anchor.looted = true;
  nation.gold += hoard.gold;
  nation.gems[hoard.path] += hoard.gems;
  addEvent(state, 'conquest', `${nation.name} plundered ${anchor.name}: +${hoard.gold} gold, +${hoard.gems} ${MAGIC_PATHS[hoard.path].gemName}.`,
    { nationId: nation.id, provinceId: anchor.id });
}

function battleContext(state, tile, extra) {
  const season = getSeasonForTurn(state.turn);
  return {
    battleId: `battle_${state.nextBattleSeq++}`,
    turn: state.turn,
    provinceId: tile.id,
    provinceName: tile.name,
    terrain: tile.frozen ? 'tundra' : tile.terrain,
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

/**
 * Two nations' hosts meet in the open. Sides are `{ nationId, entries, tile }`; the tiles differ only
 * when the hosts cross on the road between them. Returns the replay.
 */
function* fieldBattle(state, a, b, seed, departedArmyIds, turnBattles, extra) {
  for (const side of [a, b]) side.armies = side.entries.map((e) => e.army);
  const sides = () => [a, b].map((side) => buildBattleSideSpec(state, side.nationId, side.armies, null, side.tile));
  const replay = yield* stageBattle(state, sides, battleContext(state, a.tile, extra), seed);

  const hosts = [...a.armies, ...b.armies];
  const carried = settleSpentGems(state, replay, hosts);
  a.tile.corpses = (a.tile.corpses || 0) + Math.ceil(replay.corpsesCreated / 2);
  b.tile.corpses = (b.tile.corpses || 0) + Math.floor(replay.corpsesCreated / 2);

  const winner = replay.winner === 'attacker' ? a : b;
  // Losers fall back to where they came from, even if the fight was on that very tile.
  const settle = (side, foe, summary) => applyBattleSurvivors(
    state, summary, side.nationId, side === winner,
    new Map(side.entries.map((e) => [e.army.id, e.entryProvId ?? e.originProvId])),
    foe.tile.id, departedArmyIds, { allowPreferredAsBattleProv: true }
  );
  const fallen = [...settle(a, b, replay.survivorSummary.attacker), ...settle(b, a, replay.survivorSummary.defender)];
  passTreasures(state, fallen, a.tile, winner.nationId);
  awardFallenGems(state, carried, hosts, winner.armies, winner.nationId, a.tile);
  applyReanimatedUnits(state, replay, winner.armies);
  turnBattles.push(replay);
  recordBattle(state, replay);
  return replay;
}

function* resolveProvinceAssault(state, provId, atkNationId, atkEntries, baseSeed, departedArmyIds, siegedThisTurn) {
  const prov = resolveStructureAnchor(state, provId);
  const structIds = new Set(resolveStructureTiles(state, prov).map((t) => t.id));
  const atkNation = state.nations[atkNationId];
  const atkArmies = atkEntries.map((e) => e.army);
  const originMap = new Map(atkEntries.map((e) => [e.army.id, e.entryProvId ?? e.originProvId]));

  const defNationId = prov.ownerId;
  // Simultaneous WeGo: ONLY armies that stayed in the structure/tile (NOT in departedArmyIds!) defend it!
  const defArmies = defNationId
    ? state.armies.filter(
        (a) => a.alive && structIds.has(a.provinceId) && a.nationId === defNationId && !departedArmyIds.has(a.id)
      )
    : [];

  // Unless stormed, standing walls must be battered down before anyone can enter.
  const wallsHold = (armies) => {
    if (!(prov.fortHp > 0) || !defNationId || armies.some((a) => a.stance === 'storm')) return false;
    syncProvinceFortFields(prov, Math.max(0, prov.fortHp - computeArmySiegePower(armies, atkNation)));
    siegedThisTurn.add(provId);
    if (prov.fortHp <= 0) return false;
    prov.siegeTurns = (prov.siegeTurns || 0) + 1;
    // Persist siege orders automatically & clear departed status so returning besiegers defend their staging province!
    for (const a of armies) {
      const stageProv = findSafeRetreatProvince(state, atkNationId, provId, originMap.get(a.id), { departedArmyIds });
      if (stageProv !== null) a.provinceId = stageProv;
      departedArmyIds.delete(a.id);
      a.targetProvinceId = provId;
      a.movePath = [provId];
    }
    return true;
  };

  /** Moves the victors in. Returns a note on any plunder. */
  const capture = (armies) => {
    occupyTile(state, prov, atkNation);
    prov.siegeTurns = 0;
    if (prov.spire && isFortSpire(prov.spire)) {
      const newMax = wallsOf(prov, atkNation);
      syncProvinceFortFields(prov, Math.round(newMax * 0.6), newMax);
    }
    disbandMuster(prov);
    for (const a of armies) {
      a.provinceId = provId;
      departedArmyIds.delete(a.id);
      if (a.targetProvinceId === provId) {
        a.targetProvinceId = null;
        a.movePath = [];
      }
    }
    if (atkNation.factionId !== 'krag' || !prov.poi) return '';
    atkNation.gold += 40;
    return ' (+40 Gold plunder!)';
  };

  // Unopposed capture / siege (no defending armies and no independent garrison)
  if (defArmies.length === 0 && (defNationId || !prov.garrison?.length)) {
    if (wallsHold(atkArmies)) {
      addEvent(
        state,
        'battle',
        `${atkNation.name} batters the walls of ${prov.name} (${prov.fortHp} wall HP remaining)!`,
        { provinceId: provId, nationId: atkNation.id, ...(defNationId && { foeId: defNationId }) }
      );
      return { captured: false, battle: null };
    }
  }
  const guarded = Boolean(defNationId) && militiaPower(prov) > 0;
  const lord = !defNationId && livingClan(state, prov.clan);
  const facesLord = lord && lord.homeId === prov.id && lordHome(state, lord);
  if (lord && prov.garrison?.length) breakOath(state, lord, atkNation, prov);
  if (defArmies.length === 0 && !guarded && (defNationId || !prov.garrison?.length)) {
    const plunderNote = capture(atkArmies);
    addEvent(
      state,
      'conquest',
      `${atkNation.name} seized ${prov.name}${defNationId ? ` from ${state.nations[defNationId]?.name || defNationId}` : ''}!${plunderNote}`,
      { provinceId: provId, nationId: atkNation.id, ...(defNationId && { foeId: defNationId }) }
    );
    return { captured: true, battle: null };
  }

  // Full Dominions 6 Tactical Battle!
  const sides = () => [
    buildBattleSideSpec(state, atkNationId, atkArmies, null, prov),
    defNationId ? buildBattleSideSpec(state, defNationId, defArmies, null, prov, prov) : buildBattleSideSpec(state, null, [], prov.garrison, prov),
  ];

  const bSeed = (baseSeed ^ (provId * 16127) ^ (state.nextBattleSeq * 4099)) >>> 0;
  const ctx = battleContext(state, prov, {
    provinceId: provId,
    defenderFortBonus: prov.fortHp > 0 ? 2 : 0,
    isSiege: Boolean(prov.fortHp > 0 && defNationId),
    isMeeting: false,
  });

  const replay = yield* stageBattle(state, sides, ctx, bSeed);

  const hosts = [...atkArmies, ...defArmies];
  const carried = settleSpentGems(state, replay, hosts);
  prov.corpses = (prov.corpses || 0) + replay.corpsesCreated;

  const atkWon = replay.winner === 'attacker';
  const fallen = applyBattleSurvivors(state, replay.survivorSummary.attacker, atkNationId, atkWon, originMap, provId, departedArmyIds);

  if (defNationId) {
    fallen.push(...applyBattleSurvivors(state, replay.survivorSummary.defender, defNationId, !atkWon, null, provId, departedArmyIds));
    settleMilitia(state, prov, replay.survivorSummary.defender, !atkWon);
  } else {
    prov.garrison = atkWon ? [] : (replay.survivorSummary.defenderGarrison || []).map((g) => ({ ...g }));
  }
  passTreasures(state, fallen, prov, atkWon ? atkNationId : defNationId);
  if (facesLord && (atkWon || !lordHome(state, lord))) lordFell(state, lord, atkNationId, prov, { battleId: replay.id }, atkWon);
  awardFallenGems(state, carried, hosts, atkWon ? atkArmies : defArmies, atkWon ? atkNationId : defNationId, prov);

  // Pale Shroud Post-Battle Necromantic Reanimation!
  applyReanimatedUnits(state, replay, atkWon ? atkArmies : defArmies);

  awardFactionVictoryRewards(state.nations[atkWon ? atkNationId : defNationId], replay.corpsesCreated);
  const meta = { provinceId: provId, battleId: replay.id, nationId: atkNation.id, ...(defNationId && { foeId: defNationId }) };
  const survivingAtk = atkArmies.filter((a) => a.alive);
  let captured = false;

  if (!atkWon) {
    addEvent(
      state,
      'battle',
      `${replay.defender.nationName} repelled ${atkNation.name}'s assault on ${prov.name}!`,
      { ...meta, nationId: defNationId, foeId: atkNation.id }
    );
  } else if (replay.permanentSurvivors.attacker <= 0 || survivingAtk.length === 0) {
    // Require at least 1 PERMANENT (non-summoned) surviving unit to occupy or breach a fortress!
    addEvent(
      state,
      'battle',
      `${atkNation.name}'s summoned spirits slew the defenders of ${prov.name} before fading, leaving no permanent troops to hold it!`,
      meta
    );
  } else if (wallsHold(survivingAtk)) {
    addEvent(
      state,
      'battle',
      `${atkNation.name} crushed the defenders of ${prov.name} and damaged the walls (${prov.fortHp} HP left)!`,
      meta
    );
  } else {
    const stormers = survivingAtk.filter((a) => a.stance === 'storm');
    if (stormers.length && prov.fortHp > 0 && defNationId) {
      syncProvinceFortFields(prov, 0);
      for (const a of stormers) a.stance = 'manual';
      addEvent(state, 'battle', `${atkNation.name} stormed the breached walls of ${prov.name}!`, meta);
    }
    const loser = defNationId ? state.nations[defNationId]?.name || defNationId : prov.people?.name;
    const plunderNote = capture(survivingAtk);
    addEvent(
      state,
      'battle',
      `${atkNation.name} conquered ${prov.name}${loser ? ` from ${loser}` : ''}! (${replay.attacker.survivedCount} survived, ${replay.defender.losses} slain)${plunderNote}`,
      meta
    );
    captured = true;
  }

  recordBattle(state, replay);
  return { captured, battle: replay };
}

// ---------------------------------------------------------------------------
// Warbands of the independents (their choices are made in wilds.js)
// ---------------------------------------------------------------------------

/** Striking at a lord who swore peace ends it. */
function breakOath(state, clan, nation, tile) {
  if (!breakTruce(state, clan.id, nation.id)) return;
  addEvent(state, 'conquest', `${nation.name} broke the peace with ${clan.lord}.`, { nationId: nation.id, provinceId: tile.id });
}

/**
 * A warlord is dead. `won` says whether his killers hold the field, and so whether they get what he carried.
 * Some of the men he leaves behind will follow whoever beat him.
 */
function lordFell(state, clan, slayerId, tile, meta = {}, won = false) {
  if (!clan?.alive) return;
  const slayer = state.nations[slayerId], { near, people, unitId, noun, lord } = clan;
  const item = ARTIFACTS_BY_ID[breakClan(state, clan, slayer?.id)];
  const short = shortName(clan);
  let prize = '';
  if (item && slayer && won) {
    slayer.artifactVault.push(item.id);
    prize = ` ${short} carried ${item.name}, and it is ours now.`;
  } else if (item) tile.treasure = [...lootOf(tile), item.id];
  if (slayer) {
    const gold = clan.special ? 150 : 70;
    slayer.gold += gold;
    addEvent(state, 'conquest', `${lord} is dead, killed by ${slayer.name} at ${tile.name}. +${gold} gold.${prize} The ${noun} have no leader and their bands are breaking up.`,
      { ...meta, nationId: slayer.id, provinceId: tile.id, warlord: 'slain', ...(prize && { item: item.id }) });
    if (people && slayer.lore) {
      const troops = peopleTroops(people).find((id) => !getUnitDef(id)?.isCommander);
      if (troops) (slayer.offers ??= []).push({ id: `offer_${slayer.id}_${clan.id}`, turn: state.turn, kind: 'band', gold: 0, xp: 16, unitId,
        name: `${short}’s heir`, title: `who would rather serve than starve`, squads: [{ unitId: troops, count: Math.max(3, Math.round(170 / Math.max(12, getUnitDef(troops).costGold || 20))), xp: 16 }] });
    }
  }
  if (near && near !== slayer?.id && state.nations[near]?.isPlayer) {
    addEvent(state, 'conquest', `${lord} is dead${slayer ? `, killed by ${slayer.name}` : ''}. The ${noun} will not trouble us as one people again.`, { nationId: near, warlord: 'slain' });
  }
}

function bandSideSpec(state, band) {
  const clan = livingClan(state, band.clan), kit = band.lord && lordKit(state, band.clan, band.commanderUnitId);
  return {
    ...buildBattleSideSpec(state, null, []),
    nationName: band.name,
    color: clan?.color || whoIs(band).color,
    unitsOverride: null,
    armies: [{
      id: band.id,
      name: kit ? kit.name : band.commanderUnitId === 'pretender_wyrm' ? band.name : getUnitDef(band.commanderUnitId)?.name || band.name,
      commanderUnitId: band.commanderUnitId,
      commanderHp: band.commanderHp,
      squads: band.squads.map((s) => ({ ...s })),
      subCommanders: [],
      items: kit ? wearing(kit.item) : createEmptyEquipment(),
      ...(kit && { xp: kit.xp }),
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

/** One battle between a warband and one nation's hosts on a tile. Returns whether the band won. */
function* fightBand(state, { band, nationId, armies, tile, bandAttacks, origins = null, departed = new Set(), turnBattles }) {
  const nation = state.nations[nationId];
  // Striking first at a people that kept to itself makes an enemy of all of them.
  const clan = livingClan(state, band.clan);
  if (clan && !bandAttacks) breakOath(state, clan, nation, tile);
  const wronged = !bandAttacks && !isThreat(state, band, nationId) && offend(state, band.kind, nationId);
  const sides = () => {
    const pair = [bandSideSpec(state, band), buildBattleSideSpec(state, nationId, armies, null, tile, tile)];
    return bandAttacks ? pair : pair.reverse();
  };
  const walled = bandAttacks && tile.ownerId === nationId && tile.fortMaxHp > 0;
  const ctx = battleContext(state, tile, walled ? { defenderFortBonus: tile.fortHp > 0 ? 2 : 1, isMeeting: false } : {});
  const seed = (state.seed ^ Math.imul(state.turn, 40503) ^ (tile.id * 16127) ^ (state.nextBattleSeq * 4099)) >>> 0;
  const replay = yield* stageBattle(state, sides, ctx, seed);

  const carried = settleSpentGems(state, replay, armies);
  tile.corpses = (tile.corpses || 0) + replay.corpsesCreated;
  const bandWon = (replay.winner === 'attacker') === Boolean(bandAttacks);
  const [bandSide, hostSide] = bandAttacks ? ['attacker', 'defender'] : ['defender', 'attacker'];
  settleBandLosses(band, replay.survivorSummary[bandSide], bandWon);
  const fallen = applyBattleSurvivors(state, replay.survivorSummary[hostSide], nationId, !bandWon, origins, tile.id, departed,
    { allowPreferredAsBattleProv: Boolean(origins) });
  passTreasures(state, fallen, tile, bandWon ? null : nationId);
  const guardOnly = !armies.length;
  if (tile.ownerId === nationId) settleMilitia(state, tile, replay.survivorSummary[hostSide], !bandWon);
  awardFallenGems(state, carried, armies, bandWon ? [] : armies, bandWon ? null : nationId, tile);

  const meta = { provinceId: tile.id, battleId: replay.id, nationId };
  if (bandWon) {
    addEvent(state, 'battle', guardOnly ? `${band.name} broke the local guard at ${tile.name}.` : `${band.name} defeated ${nation.name} at ${tile.name}.`, meta);
  } else {
    applyReanimatedUnits(state, replay, armies);
    awardFactionVictoryRewards(nation, replay.corpsesCreated);
    let spoils = '';
    if (!band.alive) {
      const bounty = bandBounty(band);
      nation.gold += bounty.gold;
      nation.gems[bounty.path] = (nation.gems[bounty.path] || 0) + bounty.gems;
      spoils = ` Spoils: +${bounty.gold} gold${bounty.gems ? `, +${bounty.gems} ${MAGIC_PATHS[bounty.path].gemName}` : ''}.`;
      state.wilds.stats.destroyed++;
    }
    addEvent(state, 'battle', `${guardOnly ? `The local guard of ${tile.name}` : nation.name} ${band.alive ? 'drove off' : 'destroyed'} ${band.name}${guardOnly ? '' : ` at ${tile.name}`}.${spoils}`, meta);
  }
  if (band.lord && !band.commanderUnitId) lordFell(state, clan, nationId, tile, { battleId: replay.id }, !bandWon);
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
  const ctx = battleContext(state, tile);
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
function* meetWarbands(state, plannedMoves, remaining, turnBattles) {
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
        band, nationId, armies, tile, bandAttacks: false, departed, turnBattles,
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
          .filter((p) => canEnterTile(p, getIndependent(band.kind).caps) && !p.frozen && !(p.ownerId && p.fortHp > 0) && (p.ownerId || !p.garrison?.length) && !state.armies.some((a) => a.alive && a.provinceId === p.id) && !bandsOn(state, p.id).length)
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

function wildsHelpers(state, turnBattles, siegedThisTurn) {
  return {
    siegedThisTurn,
    getArmyPower,
    addEvent: (category, text, meta) => addEvent(state, category, text, meta),
    fightBand: (args) => fightBand(state, { ...args, turnBattles }),
    fightRivals(args) {
      const won = fightRivals(state, { ...args, turnBattles });
      for (const b of [args.band, args.rival]) if (b.lord && !b.commanderUnitId) lordFell(state, livingClan(state, b.clan), null, args.tile);
      return won;
    },
    lordFell: (clan, tile) => lordFell(state, clan, null, tile),
    setFortHp: (tile, hp) => syncProvinceFortFields(tile, hp),
    loseSite(tile, band, abandoned = false) {
      const nationId = tile.ownerId;
      tile.ownerId = null;
      delete tile.militia;
      if (tile.building) razeWork(tile);
      tile.throneClaimedBy = null;
      disbandMuster(tile);
      tile.siegeTurns = 0;
      if (tile.spire && isFortSpire(tile.spire)) {
        const max = wallsOf(tile, null);
        syncProvinceFortFields(tile, Math.round(max * 0.4), max);
      }
      addEvent(state, 'conquest', abandoned
        ? `${band.name} sacked ${tile.name} a second time. Its people have fled and ${state.nations[nationId]?.name || 'its owner'} has lost it.`
        : `${band.name} took ${tile.name} from ${state.nations[nationId]?.name || 'its owner'}. Raiders will come from there until it is retaken.`,
      { provinceId: tile.id, nationId, raid: 'lost' });
    },
    /** Raiders carry off what they can. Returns the gold taken. */
    rob(tile, band, most = null) {
      const nation = state.nations[tile.ownerId];
      const taken = Math.min(Math.max(0, Math.floor(nation?.gold || 0)), most ?? Math.round(12 + (tile.goldIncome || 0) * 1.2 + (tile.ironIncome || 0) * .6));
      if (nation) nation.gold -= taken;
      if (most == null) tile.population = Math.round((tile.population || 0) * .85);
      band.loot = (band.loot || 0) + taken;
      return taken;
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
        if (!np || np.ownerId === nation.id || np.frozen) continue;
        if (!canEnterTile(np, caps)) continue;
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
          if (p.ownerId === nation.id || p.frozen) continue;
          if (!canEnterTile(p, caps)) continue;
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
        // so the mage resumes when new provinces are conquered.
      }
    }
  }
}

/** `purses` is what each realm could spend when the turn began, so training never outruns what the player was shown. */
function processRecruitmentAndRallies(state, purses) {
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
        const step = stepMuster(state, nation.id, prov.recruitQueue, Boolean(prov.recruitLoop), Math.max(0, capacity), purse, joinedInQueue(state, prov));
        prov.recruitQueue = step.next;
        nation.gold = Math.max(0, nation.gold - (before.gold - purse.gold));
        nation.iron = Math.max(0, nation.iron - (before.iron - purse.iron));
        if (nation.uniqueResource) {
          nation.uniqueResource.amount = Math.max(0, (nation.uniqueResource.amount || 0) - (before.unique - purse.unique));
        }
        for (const { ud, fit } of step.starts) {
          if (!fit) continue;
          const wait = getTrainTurns(ud) - 1;
          if (wait > 0) underway.push({ unitId: ud.id, count: fit, turnsLeft: wait });
          else ready.push({ ud, count: fit });
        }
      }
      prov.training = underway;

      for (const { ud, count } of ready) {
        if (!ud) continue;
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

function processPretenderAwakeningAndRespawn(state) {
  for (const nation of Object.values(state.nations)) {
    if (!nation.alive) continue;
    const pret = nation.pretender;
    const spawnProv = findBestOwnedSpawnProvince(state, nation);

    if (pret && spawnProv) {
      const raise = (msg) => {
        pret.awake = true;
        pret.armyId = createArmy(state, {
          nationId: nation.id,
          provinceId: spawnProv.id,
          commanderUnitId: pret.unitId,
          name: pret.name,
        }).id;
        addEvent(state, 'pretender', msg, { provinceId: spawnProv.id, nationId: nation.id });
      };
      // Scheduled Dormant / Imprisoned Awakening
      if (!pret.awake && pret.alive && state.turn >= pret.awakeTurn) {
        raise(`${pret.name} awakens in ${spawnProv.name} to lead ${nation.name}!`);
      }
      // Fallen Pretender Respawn via Priests' Call of Awakening
      if (!pret.alive && pret.respawnTurn && state.turn >= pret.respawnTurn) {
        pret.alive = true;
        pret.respawnTurn = null;
        raise(`${pret.name} has been recalled from the Void in ${spawnProv.name}!`);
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
            experience: vp,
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

function processAutoClaimThrones(state) {
  if (state.autoClaimThrones === false) return;
  for (const prov of state.map.provinces) {
    if (isSecondaryStructureTile(prov)) continue;
    if (!prov.ownerId || !isThroneSpire(prov.spire) || prov.throneClaimedBy === prov.ownerId) continue;
    claimThrone(state, prov.id);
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
            !isSettledMage(a)
        );
        addTroops(state, host || ensureGarrison(state, spawnProv, nation.id), 'shroud_skeleton', 2);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Master Simultaneous WeGo Turn Resolution
// ---------------------------------------------------------------------------

function* resolveMarchStep(state, plannedMoves, remaining, turnSeed, turnBattles, siegedThisTurn) {
  updateVision(state);
  plannedMoves = yield* meetWarbands(state, plannedMoves, remaining, turnBattles);
  const departedArmyIds = new Set(plannedMoves.map(mv => mv.army.id));
  // Apply peaceful friendly arrivals first; queue hostile arrivals for simultaneous battle resolution
  const incomingByProv = new Map(); // provId -> Map<nationId, Array<{ army, originProvId, entryProvId }>>

  for (const mv of plannedMoves) {
    const destProv = state.map.provinces[mv.destProvId];
    if (!destProv) continue;
    // Nobody owns ice. Hosts that meet on it are fought by the sweep after the march.
    const onIce = !destProv.passable && !destProv.ownerId;
    if (destProv.ownerId === mv.army.nationId || onIce) {
      if (onIce && state.armies.some((a) => a.alive && a.provinceId === destProv.id && a.nationId !== mv.army.nationId)) remaining.delete(mv.army.id);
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
          const bSeed = (turnSeed ^ (originX * 7919) ^ (destY * 9973) ^ (state.nextBattleSeq * 3571)) >>> 0;
          const replay = yield* fieldBattle(
            state,
            { nationId: nationA, entries: crossingA, tile: provX },
            { nationId: nationB, entries: crossingB, tile: provY },
            bSeed, departedArmyIds, turnBattles, { provinceName: `${provX.name} – ${provY.name}`, spire: null }
          );
          const aWon = replay.winner === 'attacker';
          awardFactionVictoryRewards(state.nations[aWon ? nationA : nationB], replay.corpsesCreated);

          // Losing column falls back to its origin province and permanently cancels its forward assault!
          if (aWon) nationsToX.set(nationB, liveEntriesB.filter((e) => !crossingB.includes(e)));
          else nationsToY.set(nationA, liveEntriesA.filter((e) => !crossingA.includes(e)));

          addEvent(
            state,
            'battle',
            `Meeting Engagement! ${state.nations[nationA]?.name} and ${state.nations[nationB]?.name} clashed on the road between ${provX.name} and ${provY.name}!`,
            { provinceId: aWon ? destY : originX, battleId: replay.id, nationId: aWon ? nationA : nationB }
          );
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
    if (challengerIds.length > 1 || defenders.length || prov.garrison.length || (prov.ownerId && (prov.fortHp || (prov.militia?.length && prov.ownerId !== challengerIds[0])))) {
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

      const bSeed = (turnSeed ^ (provId * 9973) ^ (state.nextBattleSeq * 7919)) >>> 0;
      const replay = yield* fieldBattle(
        state,
        { nationId: activeAttackerNationId, entries: groupA, tile: prov },
        { nationId: rivalId, entries: groupB, tile: prov },
        bSeed, departedArmyIds, turnBattles
      );
      if (replay.winner === 'attacker') attackersByNation.delete(rivalId);
      else {
        attackersByNation.delete(activeAttackerNationId);
        activeAttackerNationId = rivalId;
      }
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
      departedArmyIds,
      siegedThisTurn
    );
    if (assault.battle) turnBattles.push(assault.battle);
  }
}

export function resolveTurn(state) {
  return drain(resolveTurnSteps(state));
}

/** Rivals know when the thaw is due, and march their hosts to the bank in time. */
function leaveThinIce(state) {
  const { provinces } = state.map;
  for (const army of state.armies) {
    if (!army.alive || state.nations[army.nationId].isPlayer || !iceBreaks(provinces[army.provinceId])) continue;
    if (army.movePath.length && !provinces[army.movePath[0]].frozen) continue;
    const bank = provinces[army.provinceId].neighbors.map((id) => provinces[id])
      .filter((p) => !p.frozen && (p.ownerId === army.nationId || (!p.ownerId && !p.garrison?.length))).sort((a, b) => (b.ownerId ? 1 : 0) - (a.ownerId ? 1 : 0))[0];
    if (bank) setArmyMove(state, army.id, bank.id);
  }
}

/** The whole turn, pausing before each battle the player fights. See `stageBattle` for what it yields. */
export function* resolveTurnSteps(state) {
  const activeWinner = state.winnerId || state.winner || null;
  if (activeWinner && !state.sandbox) {
    state.winnerId = activeWinner;
    state.winner = activeWinner;
    return { battles: [] };
  }

  state.reportFrom = state.nextEventSeq;
  const turnSeed = (state.seed ^ (state.turn * 2654435761) ^ (state.rngCounter++ * 1597334677)) >>> 0;
  const rng = new SeededRNG(turnSeed);
  const turnBattles = [];

  // --- STEP 1: AI Strategic Decisions ---
  for (const nation of Object.values(state.nations)) {
    if (!nation.alive || nation.isPlayer) continue;
    runAiTurn(state, nation.id, rng);
  }

  const purses = Object.fromEntries(Object.values(state.nations).map((n) => [n.id, musterPurse(state, n)]));
  state.phase = 'resolving';
  const siegedThisTurn = new Set();
  yield* resolveOrders(state, turnBattles, siegedThisTurn);
  processAutomatedStances(state, rng);
  leaveThinIce(state);

  // PHASE 1 — Standard Movement: all non-intercepting armies resolve their planned routes first.
  const remaining = new Map(state.armies.map(a => [a.id, a.movePoints]));
  const held = Object.fromEntries(Object.keys(state.nations).map((id) => [id, fortGround(state.map, id)]));
  const haltByForts = (moves, points) => {
    for (const { army, destProvId } of moves) if (held[army.nationId]?.has(destProvId)) points.set(army.id, 0);
  };
  for (let step = 0; remaining.size; step++) {
    const plannedMoves = [];
    for (const army of state.armies) {
      if (army.interceptArmyId || army.stance === 'hide' || !isCommanded(army)) continue;
      const mp = remaining.get(army.id);
      if (!army.alive || !mp || !army.movePath.length) continue;
      const originProvId = army.provinceId;
      const next = state.map.provinces[army.movePath[0]];
      const caps = army.capabilities || getArmyCapabilities(army);
      const thinIce = !state.nations[army.nationId].isPlayer && !canEnterTile({ ...next, frozen: false }, caps) && iceBreaks(next);
      if (thinIce || !canEnterTile(next, caps) || !getPassableNeighbors(state.map, originProvId, caps).includes(next.id)) {
        clearArmyMove(state, army.id);
        continue;
      }
      const stepCost = tileMoveCost(next, caps);
      if (step && stepCost > mp) continue;
      remaining.set(army.id, Math.max(0, mp - stepCost));
      army.movePath.shift();
      army.targetProvinceId = army.movePath.at(-1) ?? null;
      plannedMoves.push({ army, originProvId, entryProvId: originProvId, destProvId: next.id });
    }
    if (!plannedMoves.length) break;
    haltByForts(plannedMoves, remaining);
    yield* resolveMarchStep(state, plannedMoves, remaining, turnSeed, turnBattles, siegedThisTurn);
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
        const stepCost = tileMoveCost(next, caps);
        if (step > 0 && stepCost > mp) continue;
        pursueMp.set(army.id, Math.max(0, mp - stepCost));
        plannedPursuits.push({ army, originProvId, entryProvId: originProvId, destProvId: next.id });
      }
      if (!plannedPursuits.length) break;
      haltByForts(plannedPursuits, pursueMp);
      yield* resolveMarchStep(state, plannedPursuits, pursueMp, (turnSeed ^ 0x9E3779B9) >>> 0, turnBattles, siegedThisTurn);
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

  const departedArmyIds = new Set();
  // --- STEP 4.5: Post-Movement Hostile Coexistence Sweep ---
  // Guarantees no two hostile living armies (e.g., returned besiegers or routed columns vs late invaders)
  // can EVER remain coexisting in the same province without resolving combat!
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

      const nationIds = [...byNation.keys()];
      const intruderId = nationIds.find((id) => id !== prov.ownerId);
      if (!intruderId || (nationIds.length === 1 && !prov.passable && !prov.ownerId)) continue;
      const intruders = byNation.get(intruderId).map((a) => ({ army: a, originProvId: null }));

      // Pit an intruder against the province or its owner; two foreign hosts settle it between themselves first
      if (nationIds.length === 1 || byNation.has(prov.ownerId)) {
        const assault = yield* resolveProvinceAssault(
          state,
          prov.id,
          intruderId,
          intruders,
          (turnSeed ^ (pass * (nationIds.length === 1 ? 3187 : 2749))) >>> 0,
          departedArmyIds,
          siegedThisTurn
        );
        if (assault.battle) turnBattles.push(assault.battle);
        // Intruders left at the foot of walls that held must go elsewhere, or the sweep would never end
        for (const { army: a } of intruders) {
          if (!a.alive || a.provinceId !== prov.id || prov.ownerId === intruderId) continue;
          const refuge = findSafeRetreatProvince(state, intruderId, prov.id) ??
            state.map.provinces.find((p) => p.ownerId === intruderId && p.id !== prov.id)?.id;
          if (refuge != null) a.provinceId = refuge;
          else {
            seizeHostGems(a, state.nations[prov.ownerId] || state.nations[a.nationId]);
            a.alive = false;
          }
        }
      } else {
        const defId = nationIds.find((id) => id !== intruderId);
        const defenders = byNation.get(defId).map((a) => ({ army: a, originProvId: null }));
        const bSeed = (turnSeed ^ (prov.id * 11939) ^ (state.nextBattleSeq * 5381) ^ pass) >>> 0;
        yield* fieldBattle(
          state,
          { nationId: intruderId, entries: intruders, tile: prov },
          { nationId: defId, entries: defenders, tile: prov },
          bSeed, departedArmyIds, turnBattles
        );
      }
      resolvedAny = true;
      break;
    }
    if (!resolvedAny) break;
  }

  yield* resolveWilds(state, wildsHelpers(state, turnBattles, siegedThisTurn));
  settleLeaderless(state);

  // Lifetime stats are independent of the bounded replay history.
  state.armies = state.armies.filter((a) => a.alive);
  if (state.battleHistory.length > MAX_BATTLE_HISTORY) {
    state.battleHistory = state.battleHistory.slice(-MAX_BATTLE_HISTORY);
  }

  growSettlements(state, addEvent);
  growFarms(state, addEvent);
  drillMilitia(state);
  mendWounds(state, (army) => {
    const tile = state.map.provinces[army.provinceId];
    return tile?.ownerId === army.nationId && (tile.poi === 'monastery' || isFortSpire(tile.spire));
  }, (army, who, wound) => addEvent(state, 'recruit', `${who.name} has recovered at ${state.map.provinces[army.provinceId].name}. (${wound.name})`, { nationId: army.nationId, armyId: army.id, provinceId: army.provinceId }));
  ageArmies(state, ({ army, who, name }) => {
    if (army.nationId !== state.playerNationId) return;
    const { name: gift, desc } = HEROICS[who.heroic];
    addEvent(state, 'conquest', `${name} enters the Hall of Fame with ${gift}. ${desc}`,
      { nationId: army.nationId, armyId: army.id, provinceId: army.provinceId });
  });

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
      nextFort.capLevel ??= 1;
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
        const maxHp = wallsOf(p, nation);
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

    advanceResearch(state, nation.id);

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
  processRecruitmentAndRallies(state, purses);

  // --- STEP 7: Advance Turn & Season, Awaken/Respawn Pretenders & Auto-Claim Thrones ---
  state.turn += 1;
  layRoads(state, addEvent);
  turnSeasons(state, addEvent);
  processPretenderAwakeningAndRespawn(state);
  processAutoClaimThrones(state);
  receiveWanderers(state, (nation, offer) => welcomeWanderer(state, nation, offer),
    (nation, text) => addEvent(state, 'recruit', text, { nationId: nation.id, provinceId: nation.capitalProvinceId, offer: true }));
  holdTalks(state, (nation, talk) => bringIn(state, nation, talk),
    (nation, text, meta) => addEvent(state, 'recruit', text, { nationId: nation.id, offer: true, ...meta }));
  runPrizes(state, (nation, offer) => welcomeWanderer(state, nation, offer),
    (text, prize, winner) => addEvent(state, 'conquest', text, { nationId: winner?.id || state.playerNationId, foeId: state.playerNationId, provinceId: prize.tileId, prize: prize.id }));
  // Whoever has just joined can teach their element from the start.
  for (const nation of Object.values(state.nations)) {
    if (nation.alive) learnFromTeachers(state, nation.id);
  }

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

    state.ascensionAlert = state.winnerId ? null : topAscensionAlert;

    if (state.winnerId) {
      state.winner = state.winnerId;
      addEvent(state, 'victory', state.victoryReason, { nationId: state.winnerId });
    }
  } else {
    state.ascensionAlert = null;
    for (const nation of Object.values(state.nations || {})) {
      if (nation) nation.ascensionCountdown = null;
    }
  }

  state.phase = 'planning';
  updateVision(state);
  reportSightings(state, (category, text, meta) => addEvent(state, category, text, meta));
  for (const army of state.armies) syncArmyDerivedFields(state, army);
  return { battles: turnBattles };
}

// ---------------------------------------------------------------------------
// Saves
// ---------------------------------------------------------------------------

export function serializeState(state) {
  return JSON.stringify({
    ...state,
    map: packGrid(state.map),
    armies: packTable(state.armies),
    scouting: state.scouting && Object.fromEntries(Object.entries(state.scouting)
      .map(([key, v]) => [key, Array.isArray(v) ? packColumn(v) : v])),
    winner: state.winnerId || state.winner || null,
    winnerId: state.winnerId || state.winner || null,
    sandbox: Boolean(state.sandbox),
    // Watching a battle again fights it anew from its replayInput, so what it showed is not kept.
    battleHistory: state.battleHistory.slice(-MAX_BATTLE_HISTORY)
      .map(({ frames, allLogs, unitLogs, unitMeta, survivorSummary, ...battle }) => dropEmpty(battle)),
  });
}

export function deserializeState(json) {
  const parsed = typeof json === 'string' ? JSON.parse(json) : json;
  if (!parsed || !parsed.map || !parsed.nations) {
    throw new Error('Invalid Thrones of Ash save state');
  }
  if (!parsed.map.isGrid) throw new Error('This save predates the tile map. Start a new campaign.');
  if (!parsed.map.provinces) parsed.map = unpackGrid(parsed.map);
  if (!Array.isArray(parsed.armies)) parsed.armies = unpackTable(parsed.armies);
  for (const [key, column] of Object.entries(parsed.scouting || {})) if (column.runs) parsed.scouting[key] = unpackColumn(column);
  parsed.orders ??= [];
  parsed.phase = 'planning';
  if (typeof parsed.sandbox !== 'boolean') parsed.sandbox = false;
  if (typeof parsed.autoClaimThrones !== 'boolean') parsed.autoClaimThrones = true;
  if (!parsed.difficulty) parsed.difficulty = 'standard';
  if (parsed.ascensionAlert === undefined) parsed.ascensionAlert = null;
  const resolvedWinner = parsed.winnerId || parsed.winner || null;
  parsed.winnerId = resolvedWinner;
  parsed.winner = resolvedWinner;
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
    // Capitals had no levels once, and were as great as they could be.
    const seat = parsed.map.provinces[n.capitalProvinceId];
    if (seat) seat.capLevel ??= TOP_CAPITAL;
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
      const maxHp = p.fortMaxHp || wallsOf(p, ownerNation);
      syncProvinceFortFields(p, p.fortHp ?? 0, maxHp);
    } else {
      syncProvinceFortFields(p, p.fortHp ?? 0, p.fortMaxHp ?? 0);
    }
  }
  for (const army of parsed.armies || []) {
    army.items = normalizeEquipmentItems(army.items);
    army.gems = cloneGems(army.gems);
    if (army.stance === 'auto_research') army.stance = 'hold';
    if (!Array.isArray(army.subCommanders)) army.subCommanders = [];
    if (typeof army.actedThisTurn !== 'boolean') army.actedThisTurn = false;
    for (const sub of army.subCommanders) {
      sub.items = normalizeEquipmentItems(sub.items);
      sub.gems = cloneGems(sub.gems);
      if (typeof sub.actedThisTurn !== 'boolean') sub.actedThisTurn = false;
    }
    syncArmyDerivedFields(parsed, army);
  }
  for (const n of Object.values(parsed.nations)) upgradeResearch(parsed, n);
  for (const { replayInput } of parsed.battleHistory || []) {
    upgradeReplayResearch(replayInput?.attackerSpec);
    upgradeReplayResearch(replayInput?.defenderSpec);
  }
  restoreWilds(parsed);
  updateVision(parsed);
  return parsed;
}
