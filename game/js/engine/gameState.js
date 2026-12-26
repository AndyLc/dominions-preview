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
} from '../data/constants.js';
import { FACTIONS, FACTIONS_BY_ID, PRETENDER_BY_ID } from '../data/factions.js';
import { getUnitDef } from '../data/units.js';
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
import { gridPath, hostileStops, turnPath, packGrid, unpackGrid } from './grid.js';
import { simulateBattle } from './combat.js';
import { runAiTurn } from './ai.js';

export { getProvinceIndieInfo };

const CITADEL_GOLD_COST = 220;
const CITADEL_IRON_COST = 45;
const FIELD_CAPTAIN_COMMISSION_GOLD = 50;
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

function addEvent(state, category, text, meta = {}) {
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

function getPathsForCommander(unitId, items) {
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

function ensureProvinceSearchMaps(prov) {
  if (!prov) return;
  if (!Array.isArray(prov.searchedBy)) prov.searchedBy = [];
  if (!prov.searchedPaths || typeof prov.searchedPaths !== 'object') {
    prov.searchedPaths = {};
  }
}

function provinceNeedsSearchForPaths(prov, nationId, pathKeys) {
  if (!prov || !pathKeys || pathKeys.length === 0) return false;
  ensureProvinceSearchMaps(prov);
  const done = prov.searchedPaths[nationId] || [];
  return pathKeys.some((p) => !done.includes(p));
}

// ---------------------------------------------------------------------------
// Army Power & Count Calculations
// ---------------------------------------------------------------------------

export function getArmyTotalCount(army) {
  if (!army) return 0;
  let total = army.commanderUnitId ? 1 : 0;
  total += (army.subCommanders || []).length;
  for (const sq of army.squads || []) {
    total += Math.max(0, sq.count || 0);
  }
  return total;
}

function getSingleUnitPower(unitDef, isBlessed = false) {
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
  if (isBlessed) pow *= 1.2;
  if (unitDef.traits?.includes('ethereal')) pow *= 1.25;
  if (unitDef.traits?.includes('regen')) pow *= 1.15;
  if (unitDef.traits?.includes('flying')) pow *= 1.1;
  return pow;
}

export function getArmyPower(army, nation = null) {
  if (!army || !army.alive) return 0;
  const blessCount = nation?.blessIds?.length || 0;
  let total = 0;

  if (army.commanderUnitId) {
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
  army.movePoints = getArmyMapMove(army);
  army.plannedTurnPath = army.movePath?.length ? turnPath(state.map, army, hostileStops(state, army.nationId)) : [];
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
  const prov = state.map.provinces[provinceId];
  if (!prov) return 0;

  let power = 0;

  // Standing friendly armies inside the province (if owned by someone other than attacker)
  if (prov.ownerId && prov.ownerId !== attackerNationId) {
    const defNation = state.nations[prov.ownerId];
    for (const a of state.armies) {
      if (a.alive && a.provinceId === provinceId && a.nationId === prov.ownerId) {
        power += getArmyPower(a, defNation);
      }
    }
    if (prov.fortHp > 0) {
      power = Math.round(power * 1.15 + Math.min(80, prov.fortHp * 0.25));
    }
  } else if (!prov.ownerId) {
    // Independent garrison
    for (const g of prov.garrison || []) {
      const ud = getUnitDef(g.unitId);
      power += getSingleUnitPower(ud, false) * (g.count || 0);
    }
  }

  return Math.round(power);
}

// ---------------------------------------------------------------------------
// Movement uses the slowest member of the host, including attached commanders.
export function findProvincePath(state, startId, goalId, nationId = null, friendlyOnly = false) {
  return gridPath(state.map, startId, goalId, {
    friendly: friendlyOnly ? nationId : null,
    stops: nationId && !friendlyOnly ? hostileStops(state, nationId) : null,
  });
}

function getArmyMapMove(army) {
  const members = [army.commanderUnitId, ...army.subCommanders.map(s => s.unitId),
    ...army.squads.filter(s => s.count > 0).map(s => s.unitId)].map(getUnitDef);
  const flies = unit => unit?.traits?.includes('flying');
  if (members.every(flies)) return 5;
  return members.every(u => flies(u) || u?.role === 'cavalry' || u?.mapMove >= 3) ? 4 : 3;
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
    if (isFortSpire(p.spire)) forts++;
    if (isThroneSpire(p.spire) && p.throneClaimedBy === nationId) thrones++;
    if (p.spire === 'ancient_tower') towers++;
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

export function getNationIncome(state, nationId) {
  const nation = state.nations[nationId];
  if (!nation) {
    return {
      gold: 0,
      iron: 0,
      upkeep: 0,
      netGold: 0,
      research: 0,
      uniqueIncome: 0,
      gems: makeZeroGems(),
      dominionProvinces: 0,
      thronePts: 0,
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

  let gold = 0;
  let iron = 0;
  let research = 8; // Base throne-room sages
  let dominionProvinces = 0;
  let thronePts = 0;
  const gems = makeZeroGems();

  for (const p of state.map.provinces) {
    if (p.dominantNationId === nationId) dominionProvinces++;
    if (p.ownerId !== nationId) continue;

    let provGold = p.goldIncome * season.goldMod * orderMod * growthMod * misfortuneGoldMod;
    let provIron = p.ironIncome * prodMod;

    if (p.dominantNationId === nationId) {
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

    gold += provGold;
    iron += provIron;

    research += POI_TYPES[p.poi]?.researchBonus || 0;
    // Spire bonuses & Faction Shrine / Altar Gem Passives
    if (p.spire) {
      const spDef = SPIRE_TYPES[p.spire];
      if (isFortSpire(p.spire)) {
        research += 3;
        if (nation.factionId === 'moloch') {
          gems.B = (gems.B || 0) + 2;
          gems.F = (gems.F || 0) + 1;
        } else if (nation.factionId === 'xibalba') {
          gems.S = (gems.S || 0) + 1;
          gems.F = (gems.F || 0) + 1;
          gems.B = (gems.B || 0) + 1;
        }
      }
      if (spDef?.isThrone && p.throneClaimedBy === nationId) {
        thronePts += spDef.ascensionPoints || 1;
        if (nation.factionId === 'xibalba') {
          gems.S = (gems.S || 0) + 1;
          gems.F = (gems.F || 0) + 1;
          gems.B = (gems.B || 0) + 1;
        }
        if (spDef.gemYield) {
          for (const [path, amt] of Object.entries(spDef.gemYield)) {
            gems[path] = (gems[path] || 0) + amt;
          }
        }
        if (spDef.globalBless?.goldBonus) gold += spDef.globalBless.goldBonus;
        if (spDef.globalBless?.ironBonus) iron += spDef.globalBless.ironBonus;
        if (spDef.globalBless?.researchBonus) research += spDef.globalBless.researchBonus;
      }
    }

    // Discovered Magic Sites
    for (const site of p.sites || []) {
      if (Array.isArray(site.discoveredBy) && site.discoveredBy.includes(nationId)) {
        gems[site.path] = (gems[site.path] || 0) + (site.gemIncome || 1);
      }
    }
  }

  // Global Enchantment passive gem & resource yields
  if (activeGlobals.has('mother_oak')) gems.N += 6;
  if (activeGlobals.has('eternal_pyre')) gems.F += 6;
  if (activeGlobals.has('utterdark')) gems.D += 6;
  if (activeGlobals.has('astral_nexus')) {
    gems.S += 6;
    research += 50;
  }
  if (activeGlobals.has('grip_of_winter')) gems.W += 6;
  if (activeGlobals.has('forge_of_the_ancients')) {
    gems.E += 6;
    iron += 50;
  }

  // Army upkeep & Mage research output (including attached sub-commanders!)
  let upkeep = 0;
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
        upkeep += sd.upkeep ?? 3;
      }
    }

    for (const sq of army.squads || []) {
      const ud = getUnitDef(sq.unitId);
      if (!ud) continue;
      if (ud.traits?.includes('undead') || ud.traits?.includes('mindless')) continue;
      upkeep += (ud.upkeep ?? Math.ceil((ud.costGold || 10) * 0.08)) * (sq.count || 0);
    }
    if (cmdDef && !cmdDef.isPretender && !cmdDef.traits?.includes('undead')) {
      upkeep += cmdDef.upkeep ?? 3;
    }
  }

  if (nation.factionId === 'vael') {
    research *= 1.25;
  } else if (nation.factionId === 'abyss' || nation.factionId === 'aethel') {
    research *= 1.15;
  }
  research = Math.round(research * magicMod);

  if (!nation.isPlayer) {
    const diffMult = state.difficulty === 'casual' ? 0.8 : state.difficulty === 'ruthless' ? 1.25 : 1.0;
    gold *= diffMult;
    iron *= diffMult;
  }

  const roundedGold = Math.round(gold);
  const roundedIron = Math.round(iron);
  const roundedUpkeep = Math.round(upkeep);
  const uniqueIncome = computeFactionUniqueIncome(state, nationId);

  return {
    gold: roundedGold,
    iron: roundedIron,
    upkeep: roundedUpkeep,
    netGold: roundedGold - roundedUpkeep,
    research,
    uniqueIncome,
    gems,
    dominionProvinces,
    thronePts,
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
    actedThisTurn = false,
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
    subCommanders: Array.isArray(subCommanders)
      ? subCommanders.map((s) => ({
          ...s,
          items: normalizeEquipmentItems(s.items),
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

  const map = generateMap(mapPreset, nationIds, factionMap, seed ^ 0x51F3A1);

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

  // Ensure every province has searchedPaths & synchronized fort/wall HP (including Khaz-Vorn +40%!)
  for (const p of map.provinces) {
    ensureProvinceSearchMaps(p);
    if (p.spire) {
      const ownerNation = p.ownerId ? nations[p.ownerId] : null;
      const maxFort = getSpireMaxFortHp(p.spire, ownerNation);
      syncProvinceFortFields(p, maxFort, maxFort);
    } else {
      syncProvinceFortFields(p, p.fortHp || 0, p.fortMaxHp || 0);
    }
  }

  // Compute Throne victory threshold smoothly (~50-55% of map Throne points for a 20-45 turn pace)
  let totalThronePts = 0;
  for (const p of map.provinces) {
    if (isThroneSpire(p.spire)) {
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
      createArmy(state, {
        nationId: f.id,
        provinceId: nation.capitalProvinceId,
        commanderUnitId: mageCmd.id,
        squads: [],
        name: `${mageCmd.name}`,
        stance: nation.isPlayer ? 'manual' : 'auto_search',
      });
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
      nation.pretender.armyId = pretArmy.id;
    }
  }

  addEvent(
    state,
    'system',
    `The Age of Ash dawns! Claim ${requiredThronePts} Ascension Throne points or conquer the realm to ascend as the Pantokrator.`
  );

  return state;
}

// ---------------------------------------------------------------------------
// Player / AI Order Mutations
// ---------------------------------------------------------------------------

export function queueRecruit(state, provinceId, unitId, count = 1, repeat = false) {
  const prov = state.map.provinces[provinceId];
  const ud = getUnitDef(unitId);
  if (!prov?.ownerId || !ud || !isFortSpire(prov.spire)) return { ok: false, reason: 'No owned recruitment fortress here' };
  const safeCount = ud.isCommander ? 1 : Math.max(1, Math.min(30, Math.round(count)));
  if (!Array.isArray(prov.recruitQueue)) prov.recruitQueue = [];
  if (prov.recruitQueue.length >= 6) return { ok: false, reason: 'Queue full (max 6 entries)' };
  prov.recruitQueue.push({ unitId, count: safeCount, repeat: Boolean(repeat) });
  return { ok: true };
}

export function toggleRecruitRepeat(state, provinceId, index) {
  const prov = state.map.provinces[provinceId];
  if (!prov?.recruitQueue?.[index]) return { ok: false };
  prov.recruitQueue[index].repeat = !prov.recruitQueue[index].repeat;
  return { ok: true, repeat: prov.recruitQueue[index].repeat };
}

export function removeRecruitItem(state, provinceId, index) {
  const prov = state.map.provinces[provinceId];
  if (!prov?.recruitQueue?.[index]) return { ok: false };
  prov.recruitQueue.splice(index, 1);
  return { ok: true };
}

export function setRallyPoint(state, provinceId, targetProvinceId = null, targetArmyId = null) {
  const prov = state.map.provinces[provinceId];
  if (!prov?.ownerId || !isFortSpire(prov.spire)) return { ok: false, reason: 'Choose an owned recruiting fortress.' };

  // Clearing rally point is always valid
  if ((targetProvinceId === null || targetProvinceId === undefined) && !targetArmyId) {
    prov.rallyTargetProvinceId = null;
    prov.rallyTargetArmyId = null;
    return { ok: true, message: 'Rally line cleared' };
  }

  const ownerId = prov.ownerId;
  let resolvedProvId = targetProvinceId ?? null;

  if (targetArmyId) {
    const army = state.armies.find((a) => a.id === targetArmyId && a.alive && a.nationId === ownerId);
    if (!army) {
      return { ok: false, message: 'Target army not found or not owned', reason: 'Target army not found' };
    }
    resolvedProvId = army.provinceId;
  }

  const targetProv = resolvedProvId !== null ? state.map.provinces[resolvedProvId] : null;
  if (!targetProv) {
    return { ok: false, message: 'Target tile not found', reason: 'Target tile not found' };
  }
  if (targetProv.ownerId !== ownerId) {
    return {
      ok: false,
      message: `Cannot set rally point to hostile or neutral tile ${targetProv.name}`,
      reason: 'Cannot rally to a hostile or neutral tile',
    };
  }
  if (resolvedProvId !== provinceId) {
    const path = findProvincePath(state, provinceId, resolvedProvId, ownerId, true);
    if (!path || path.length === 0) {
      return {
        ok: false,
        message: `${targetProv.name} is unreachable via friendly tiles`,
        reason: 'Target tile unreachable through friendly territory',
      };
    }
  }

  prov.rallyTargetProvinceId = resolvedProvId;
  prov.rallyTargetArmyId = targetArmyId ?? null;
  return { ok: true, message: `Rally line set to ${targetProv.name}` };
}

function cancelAutomatedMarch(state, army) {
  if (army.nationId !== state.playerNationId) return;
  if (army.stance === 'auto_expand' || army.stance === 'auto_search' || isLocalSearch(army.stance)) {
    army.stance = 'hold';
  }
}

export function setArmyMove(state, armyId, targetProvinceId) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army) return { ok: false, reason: 'Army not found' };
  if (targetProvinceId === null || targetProvinceId === undefined || targetProvinceId === army.provinceId) {
    return clearArmyMove(state, armyId);
  }
  const stops = hostileStops(state, army.nationId);
  // A reachable highlighted destination takes priority over a cheaper route
  // that ends this turn in an intervening battle.
  const path = gridPath(state.map, army.provinceId, targetProvinceId, { stops, budget: army.movePoints }) ??
    gridPath(state.map, army.provinceId, targetProvinceId, { stops });
  if (!path || path.length === 0) return { ok: false, reason: 'No passable route to this tile.' };
  cancelAutomatedMarch(state, army);
  army.movePath = path;
  army.targetProvinceId = targetProvinceId;
  army.plannedTurnPath = turnPath(state.map, army, stops);
  army.autoExpandBlockedNotified = false;
  if (army.stance === 'guard' || army.stance === 'auto_research') {
    army.stance = 'manual';
  }
  return { ok: true, path: path.slice(), plannedTurnPath: army.plannedTurnPath.slice() };
}

export function clearArmyMove(state, armyId) {
  const army = state.armies.find((a) => a.id === armyId);
  if (!army) return { ok: false };
  cancelAutomatedMarch(state, army);
  army.targetProvinceId = null;
  army.movePath = [];
  army.plannedTurnPath = [];
  return { ok: true, path: [] };
}

export function setArmyStance(state, armyId, stance) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army) return { ok: false };
  if (stance === 'auto_search' || isLocalSearch(stance)) {
    const paths = getEffectiveCommanderPaths(army);
    const hasMagic = Object.values(paths).some((v) => v > 0);
    if (!hasMagic) {
      return { ok: false, message: 'Non-magical commanders cannot search for Magic Sites', reason: 'Non-mage cannot search' };
    }
    if (isLocalSearch(stance) && state.map.provinces[army.provinceId]?.ownerId !== army.nationId) {
      return { ok: false, reason: 'Search requires a friendly tile' };
    }
  }
  army.stance = stance;
  army.autoExpandBlockedNotified = false;
  if (stance === 'guard' || stance === 'auto_research' || isLocalSearch(stance) || stance === 'hold') {
    army.targetProvinceId = null;
    army.movePath = [];
    army.plannedTurnPath = [];
  }
  return { ok: true };
}

export function setArmyFormation(state, armyId, formation) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army) return { ok: false };
  army.formation = formation;
  return { ok: true };
}

export function setCommanderDoctrine(state, armyId, doctrine, customScript = null, gemBudget = null) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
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

  const rank = a => a.isPretender ? Infinity : a.id === options.preferredArmyId ? Number.MAX_SAFE_INTEGER : a.power;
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
      squadMap.set(sq.unitId, (squadMap.get(sq.unitId) || 0) + sq.count);
    }

    // Absorb any attached sub-commanders from the secondary host
    for (const sub of other.subCommanders || []) {
      host.subCommanders.push({
        ...sub,
        items: normalizeEquipmentItems(sub.items),
        customScript: Array.isArray(sub.customScript) ? sub.customScript.slice(0, 5) : [],
        actedThisTurn: Boolean(sub.actedThisTurn),
      });
    }

    // Attach the secondary commander as an active sub-commander unless it's a bare generic Field Captain
    const cd = getUnitDef(other.commanderUnitId);
    const hasItems = hasAnyEquippedItem(other.items);
    const isGenericCaptain = other.commanderUnitId === 'ind_captain' && !hasItems;
    if (!isGenericCaptain && other.commanderUnitId) {
      host.subCommanders.push({
        unitId: other.commanderUnitId,
        name: other.name || cd?.name || 'Commander',
        hp: other.commanderHp || getCommanderMaxHp(other.commanderUnitId, other.items),
        maxHp: getCommanderMaxHp(other.commanderUnitId, other.items),
        items: normalizeEquipmentItems(other.items),
        doctrine: other.doctrine || 'balanced',
        customScript: Array.isArray(other.customScript) ? other.customScript.slice(0, 5) : [],
        gemBudget: typeof other.gemBudget === 'number' ? other.gemBudget : 3,
        actedThisTurn: Boolean(other.actedThisTurn),
      });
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

  // Commissioning a fresh Field Captain costs 50 Gold (transferring an existing attached sub-commander is free!)
  if (!hasSubTransfer && nation && nation.gold < FIELD_CAPTAIN_COMMISSION_GOLD) {
    const err = `Need ${FIELD_CAPTAIN_COMMISSION_GOLD} Gold to commission a new Field Captain (or transfer an attached commander).`;
    return { ok: false, reason: err, error: err };
  }

  // Preview transferred squads BEFORE mutating source so failed splits leave state untouched!
  const transferList = Array.isArray(squadTransfers) ? squadTransfers : [];
  const plannedMoves = []; // { sqIdx, unitId, amt }

  if (transferList.length === 0) {
    // Default half-split for effortless UX!
    source.squads.forEach((sq, idx) => {
      if (sq.count >= 2) {
        const half = Math.floor(sq.count / 2);
        plannedMoves.push({ sqIdx: idx, unitId: sq.unitId, amt: half });
      }
    });
    // If all squads were size 1 and there are >= 2 squads, move half the squads over
    if (plannedMoves.length === 0 && source.squads.length >= 2) {
      const moveCount = Math.floor(source.squads.length / 2);
      for (let i = source.squads.length - moveCount; i < source.squads.length; i++) {
        const sq = source.squads[i];
        if (sq && sq.count > 0) plannedMoves.push({ sqIdx: i, unitId: sq.unitId, amt: sq.count });
      }
    }
  } else {
    for (const tr of transferList) {
      const sqIdx = source.squads.findIndex((s) => s.unitId === tr.unitId);
      if (sqIdx === -1) continue;
      const sq = source.squads[sqIdx];
      if (!sq || sq.count <= 0) continue;
      const amt = Math.min(sq.count, Math.max(0, Math.round(tr.count || 0)));
      if (amt > 0) plannedMoves.push({ sqIdx, unitId: sq.unitId, amt });
    }
  }

  if (!hasSubTransfer && plannedMoves.length === 0) {
    return { ok: false, reason: 'No troops to split', error: 'No troops to split' };
  }

  if (state.phase === 'planning' && nation.id === state.playerNationId) {
    return queueOrder(state, {
      kind: 'split', nationId: nation.id, army: source.id, participants: [source.id],
      transfers: transferList.map(({unitId, count}) => ({unitId, count})), subCommanderIndex,
      gold: hasSubTransfer ? 0 : FIELD_CAPTAIN_COMMISSION_GOLD, label: `Split · ${source.name}`,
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

  let newArmy;
  let costGold = 0;

  if (hasSubTransfer) {
    const [sub] = source.subCommanders.splice(subCommanderIndex, 1);
    syncArmyDerivedFields(state, source);
    newArmy = createArmy(state, {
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
      actedThisTurn: Boolean(sub.actedThisTurn),
    });
    if (typeof sub.hp === 'number' && sub.hp > 0) {
      newArmy.commanderHp = Math.min(getCommanderMaxHp(newArmy.commanderUnitId, newArmy.items), Math.round(sub.hp));
    }
    syncArmyDerivedFields(state, newArmy);
  } else {
    // Split detachments ALWAYS receive a non-magical Field Captain (0 magic paths) & deduct commissioning Gold
    costGold = FIELD_CAPTAIN_COMMISSION_GOLD;
    if (nation) nation.gold = Math.max(0, nation.gold - costGold);
    syncArmyDerivedFields(state, source);
    newArmy = createArmy(state, {
      nationId: source.nationId,
      provinceId: source.provinceId,
      commanderUnitId: 'ind_captain',
      squads: transferred,
      formation: source.formation,
      name: 'Field Captain Detachment',
    });
  }

  return { ok: true, newArmyId: newArmy.id, costGold };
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
  if (others.some(item => item.kind === order.kind && (
    (order.kind === 'build' || order.kind === 'claim') ? item.tile === order.tile :
    order.kind === 'ritual' && item.spell === order.spell && SPELLS_BY_ID[order.spell].kind === 'global'
  ))) return { ok: false, reason: 'Already ordered for this turn.' };
  state.orders.push(order);
  return { ok: true, queued: true, message: `${order.label} planned for End Turn` };
}

export function cancelOrder(state, index) {
  if (state.phase !== 'planning' || state.orders[index]?.nationId !== state.playerNationId) return false;
  state.orders.splice(index, 1);
  return true;
}

function resolveOrders(state, turnReport, turnBattles, siegedThisTurn) {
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
    else if (o.kind === 'forge') res = forgeArtifact(state, o.nationId, o.artifact);
    else if (o.kind === 'ritual') {
      res = castStrategicRitual(state, o.nationId, o.spell, o.tile, o.army, { turnReport, siegedThisTurn });
      if (res.battle) turnBattles.push(res.battle);
    }
    if (!res?.ok) addEvent(state, 'system', `${o.label} failed: ${res?.reason || 'Invalid order'}`, { nationId: o.nationId });
  }
}

export function buildCitadel(state, provinceId, nationId) {
  const prov = state.map.provinces[provinceId];
  const nation = state.nations[nationId];
  if (!prov || !nation || prov.ownerId !== nationId) return { ok: false, reason: 'Tile not owned' };
  if (prov.poi || prov.spire) return { ok: false, reason: 'Build on an empty owned tile.' };
  const { gold: gCost, iron: iCost } = getCitadelCost(state, nationId);
  if (nation.gold < gCost || nation.iron < iCost) {
    return { ok: false, reason: `Requires ${gCost} Gold & ${iCost} Iron` };
  }

  if (state.phase === 'planning') return queueOrder(state, {
    kind: 'build', nationId, tile: provinceId, gold: gCost, iron: iCost, label: `Citadel · ${prov.name}`,
  });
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
  const prov = state.map.provinces[provinceId];
  if (!prov || !isThroneSpire(prov.spire)) return { ok: false, reason: 'No Ascension Throne here' };

  const claimantArmy = armyId
    ? state.armies.find((a) => a.id === armyId && a.alive && a.provinceId === provinceId)
    : state.armies.find((a) => a.alive && a.provinceId === provinceId && a.nationId === prov.ownerId);

  if (!claimantArmy || claimantArmy.nationId !== prov.ownerId) {
    return { ok: false, reason: 'Requires an army on the owned Throne tile' };
  }
  if (prov.throneClaimedBy === claimantArmy.nationId) {
    return { ok: false, reason: 'Throne already claimed' };
  }

  const nation = state.nations[claimantArmy.nationId];
  const spDef = SPIRE_TYPES[prov.spire];
  if (state.phase === 'planning') return queueOrder(state, {
    kind: 'claim', nationId: nation.id, army: claimantArmy.id, tile: provinceId, label: `Claim ${spDef.name}`,
  });
  prov.throneClaimedBy = nation.id;
  prov.dominion[nation.id] = Math.max(prov.dominion[nation.id] || 0, 5);
  prov.dominantNationId = nation.id;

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

export function castStrategicRitual(state, nationId, spellId, targetProvinceId, casterArmyId = null, resolution = {}) {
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
      state.armies.find((a) => a.alive && a.nationId === nationId && a.provinceId === spawnProv.id);

    if (hostArmy) {
      const existing = hostArmy.squads.find((s) => s.unitId === spell.summonUnitId);
      if (existing) existing.count += count;
      else hostArmy.squads.push({ unitId: spell.summonUnitId, count });
      syncArmyDerivedFields(state, hostArmy);
    } else {
      createArmy(state, {
        nationId,
        provinceId: spawnProv.id,
        commanderUnitId: 'ind_captain',
        squads: [{ unitId: spell.summonUnitId, count }],
        name: `${ud?.name || 'Summoned'} Host`,
      });
    }
    const msg = `${nation.name} casts ${spell.name}, summoning ${count}× ${ud?.name || spell.summonUnitId} in ${spawnProv.name}!`;
    addEvent(state, 'magic', msg, { provinceId: spawnProv.id, nationId });
    return { ok: true, message: msg };
  }

  // 3. Arcane Site Search Ritual (searches target + all owned neighbors for ALL paths!)
  if (spell.effect === 'site_search_ritual') {
    const toSearch = [prov.id, ...(prov.neighbors || [])]
      .map((id) => state.map.provinces[id])
      .filter((p) => p && p.ownerId === nationId);
    let found = 0;
    for (const p of toSearch) {
      ensureProvinceSearchMaps(p);
      if (!p.searchedBy.includes(nationId)) p.searchedBy.push(nationId);
      p.searchedPaths[nationId] = [...PATH_LIST];
      for (const s of p.sites || []) {
        if (!s.discoveredBy.includes(nationId)) {
          s.discoveredBy.push(nationId);
          found++;
        }
      }
    }
    const msg = `${nation.name} casts ${spell.name} around ${prov.name}, unveiling ${found} Magic Site(s)!`;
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
    const assault = resolveProvinceAssault(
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
    if (p.ownerId === nationId && isThroneSpire(p.spire) && p.throneClaimedBy !== nationId) {
      const hasArmy = state.armies.some((a) => a.alive && a.nationId === nationId && a.provinceId === p.id);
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
    if (a.stance === 'manual' && a.targetProvinceId === null && a.totalCount > 0) {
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
      nationName: 'Independent Garrison',
      factionId: null,
      color: '#6b6457',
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
    armies,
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
  };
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
      subCommanders: (a.subCommanders || []).map((s) => ({
        unitId: s.unitId,
        name: s.name,
        hp: s.hp,
        maxHp: s.maxHp,
        items: normalizeEquipmentItems(s.items),
        doctrine: s.doctrine || 'balanced',
        customScript: Array.isArray(s.customScript) ? s.customScript.slice(0, 5) : [],
        gemBudget: typeof s.gemBudget === 'number' ? s.gemBudget : 3,
      })),
      squads: (a.squads || []).map((sq) => ({ unitId: sq.unitId, count: sq.count })),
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
      attackerGemVault: { ...(context.attackerGemVault || {}) },
      defenderGemVault: { ...(context.defenderGemVault || {}) },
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
        const promMax = getCommanderMaxHp(promoted.unitId, army.items);
        army.commanderHp = Math.max(1, Math.min(promMax, promoted.hp || promMax));
        army.name = promoted.name || getUnitDef(promoted.unitId)?.name || 'War Commander';
        army.doctrine = promoted.doctrine || army.doctrine || 'balanced';
        army.customScript = Array.isArray(promoted.customScript) ? promoted.customScript.slice(0, 5) : [];
        army.gemBudget = typeof promoted.gemBudget === 'number' ? promoted.gemBudget : (army.gemBudget ?? 3);
        army.actedThisTurn = Boolean(promoted.actedThisTurn);
        hasLivingCommander = true;
      } else if (hasTroops && battleWon) {
        // Surviving victorious host promotes a non-magical Field Captain rather than vanishing
        army.commanderUnitId = 'ind_captain';
        army.isPretender = false;
        army.items = createEmptyEquipment();
        army.commanderHp = getUnitDef('ind_captain')?.hp || 25;
        army.name = 'Field Captain';
        army.actedThisTurn = false;
        hasLivingCommander = true;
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

function deductGemsSpent(nation, gemsSpent) {
  if (!nation || !gemsSpent) return;
  for (const [p, amt] of Object.entries(gemsSpent)) {
    nation.gems[p] = Math.max(0, (nation.gems[p] || 0) - amt);
  }
}

function computeArmySiegePower(armies) {
  let siege = 0;
  for (const a of armies) {
    if (!a.alive) continue;
    siege += a.isPretender ? 150 : 35;
    siege += (a.subCommanders || []).length * 20;
    const artB = getArtifactBonusesForArmy(a);
    siege += artB.siege * 10;
    for (const sq of a.squads || []) {
      const ud = getUnitDef(sq.unitId);
      if (!ud) continue;
      siege += ud.traits?.includes('siege') ? 75 * sq.count : 14 * sq.count;
    }
  }
  return Math.max(60, siege);
}

function occupyTile(state, tile, nation) {
  tile.ownerId = nation.id;
  for (const site of tile.sites) {
    if (site.landmark && !site.discoveredBy.includes(nation.id)) site.discoveredBy.push(nation.id);
  }
  const loot = POI_TYPES[tile.poi]?.loot;
  if (!loot || tile.looted) return;
  tile.looted = true;
  nation.gold += loot.gold;
  nation.gems[loot.path] += loot.gems;
  addEvent(state, 'conquest', `${nation.name} plundered ${tile.name}: +${loot.gold} gold, +${loot.gems} ${loot.path} gems.`,
    { nationId: nation.id, provinceId: tile.id });
}

function resolveProvinceAssault(
  state,
  provId,
  atkNationId,
  atkEntries,
  baseSeed,
  turnReport = null,
  departedArmyIds = new Set(),
  siegedThisTurn = new Set()
) {
  const prov = state.map.provinces[provId];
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
  // Simultaneous WeGo: ONLY armies that stayed in provId (NOT in departedArmyIds!) defend it!
  const defArmies = defNationId
    ? state.armies.filter(
        (a) => a.alive && a.provinceId === provId && a.nationId === defNationId && !departedArmyIds.has(a.id)
      )
    : [];
  const hasIndGarrison = !defNationId && Array.isArray(prov.garrison) && prov.garrison.length > 0;

  // Unopposed capture / siege (no defending armies and no independent garrison)
  if (defArmies.length === 0 && !hasIndGarrison) {
    let breached = true;
    if (prov.fortHp > 0 && defNationId) {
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
      prov.recruitQueue = [];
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
  const atkSpec = buildBattleSideSpec(state, atkNationId, atkArmies, null, prov);
  const defSpec = defNationId
    ? buildBattleSideSpec(state, defNationId, defArmies, null, prov)
    : buildBattleSideSpec(state, null, [], prov.garrison, prov);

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
    attackerGemVault: { ...(atkNation?.gems || {}) },
    defenderGemVault: { ...(defNationId ? state.nations[defNationId]?.gems || {} : {}) },
  };

  const replay = simulateBattle(atkSpec, defSpec, ctx, bSeed);
  attachReplayMetadata(replay, atkSpec, defSpec, ctx, bSeed);

  deductGemsSpent(atkNation, replay.attacker.gemsSpent);
  if (defNationId) deductGemsSpent(state.nations[defNationId], replay.defender.gemsSpent);
  prov.corpses = (prov.corpses || 0) + replay.corpsesCreated;

  const atkWon = replay.winner === 'attacker';
  const permAtkSurvivors = replay.permanentSurvivors?.attacker ?? replay.attacker.survivedCount;
  applyBattleSurvivors(state, replay.survivorSummary.attacker, atkNationId, atkWon, originMap, provId, turnReport, departedArmyIds);

  if (defNationId) {
    applyBattleSurvivors(state, replay.survivorSummary.defender, defNationId, !atkWon, null, provId, turnReport, departedArmyIds);
  } else {
    prov.garrison = atkWon ? [] : (replay.survivorSummary.defenderGarrison || []).map((g) => ({ ...g }));
  }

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
      if (prov.fortHp > 0 && defNationId) {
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
      }

      if (fortBreached) {
        const prevOwner = prov.ownerId;
        occupyTile(state, prov, atkNation);
        prov.siegeTurns = 0;
        if (prov.spire && isFortSpire(prov.spire)) {
          const newMax = getSpireMaxFortHp(prov.spire, atkNation);
          syncProvinceFortFields(prov, Math.round(newMax * 0.6), newMax);
        }
        prov.recruitQueue = [];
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

function processAutomatedStances(state, rng) {
  const claimedExpandTargets = new Map(); // nationId -> Set<provId>

  for (const army of state.armies) {
    if (!army.alive) continue;
    const nation = state.nations[army.nationId];
    if (!nation || !nation.alive) continue;
    const curProv = state.map.provinces[army.provinceId];
    if (!curProv) continue;

    if (army.stance === 'auto_expand' && army.targetProvinceId === null) {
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
          if (!p.passable || p.ownerId === nation.id) continue;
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
              stageId === curProv.id ? [] : findProvincePath(state, curProv.id, stageId, nation.id, true);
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
      const myPathKeys = Object.keys(paths).filter((k) => paths[k] > 0);

      // Non-mages CANNOT search Magic Sites!
      if (myPathKeys.length === 0) {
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

      // Search current friendly province ONLY for the magic paths this commander actually possesses!
      if (curProv.ownerId === nation.id && provinceNeedsSearchForPaths(curProv, nation.id, myPathKeys)) {
        ensureProvinceSearchMaps(curProv);
        const done = curProv.searchedPaths[nation.id] || [];
        for (const pKey of myPathKeys) {
          if (!done.includes(pKey)) done.push(pKey);
        }
        curProv.searchedPaths[nation.id] = done;
        if (!curProv.searchedBy.includes(nation.id)) {
          curProv.searchedBy.push(nation.id);
        }

        let foundCount = 0;
        for (const site of curProv.sites || []) {
          if (!site.discoveredBy.includes(nation.id) && (paths[site.path] || 0) >= 1) {
            site.discoveredBy.push(nation.id);
            foundCount++;
          }
        }
        if (foundCount > 0) {
          addEvent(state, 'site', `${army.name} discovered ${foundCount} hidden Magic Site(s) in ${curProv.name}!`, {
            provinceId: curProv.id,
            nationId: nation.id,
          });
        } else if (localOnly && nation.isPlayer) {
          addEvent(state, 'site', `${army.name} searched ${curProv.name} and found no hidden Magic Sites.`, {
            provinceId: curProv.id,
            nationId: nation.id,
          });
        }
      } else if (localOnly && nation.isPlayer) {
        addEvent(state, 'site', `${army.name} found no unsearched magic paths left in ${curProv.name}.`, {
          provinceId: curProv.id,
          nationId: nation.id,
        });
      }

      if (localOnly) continue;
      // March strictly across friendly roads toward the nearest reachable unsearched friendly province!
      if (army.targetProvinceId === null) {
        let bestPath = null;
        for (const p of state.map.provinces) {
          if (p.ownerId !== nation.id || p.id === curProv.id) continue;
          if (!provinceNeedsSearchForPaths(p, nation.id, myPathKeys)) continue;
          const safePath = findProvincePath(state, curProv.id, p.id, nation.id, true);
          if (safePath && safePath.length > 0 && (!bestPath || safePath.length < bestPath.length)) {
            bestPath = safePath;
          }
        }
        if (bestPath) {
          army.movePath = bestPath;
          army.targetProvinceId = bestPath.at(-1);
        }
        // If all reachable friendly provinces are searched for myPathKeys, keep stance='auto_search'
        // so the mage studies passively for RP and automatically resumes when new provinces are conquered!
      }
    }
  }
}

function processRecruitmentAndRallies(state, turnReport = null) {
  for (const prov of state.map.provinces) {
    if (!prov.ownerId || !isFortSpire(prov.spire)) continue;
    const nation = state.nations[prov.ownerId];
    if (!nation || !nation.alive) continue;
    if (!Array.isArray(prov.recruitQueue) || prov.recruitQueue.length === 0) continue;

    // Validate standing rally army; if dead/missing, fall back cleanly to target province or clear with alert
    if (prov.rallyTargetArmyId) {
      const targetArmy = state.armies.find(
        (a) => a.id === prov.rallyTargetArmyId && a.alive && a.nationId === nation.id
      );
      if (!targetArmy) {
        const fallbackProv =
          prov.rallyTargetProvinceId !== null && prov.rallyTargetProvinceId !== undefined
            ? state.map.provinces[prov.rallyTargetProvinceId]
            : null;
        const canFallback =
          fallbackProv &&
          fallbackProv.ownerId === nation.id &&
          findProvincePath(state, prov.id, fallbackProv.id, nation.id, true) !== null;
        prov.rallyTargetArmyId = null;
        if (canFallback) {
          if (nation.isPlayer) {
            addEvent(
              state,
              'economy',
              `Rally target host fell — ${prov.name} reinforcements will rally to ${fallbackProv.name} instead.`,
              { provinceId: prov.id, nationId: nation.id }
            );
          }
        } else {
          prov.rallyTargetProvinceId = null;
          if (nation.isPlayer) {
            addEvent(
              state,
              'economy',
              `Rally target host fell — ${prov.name} rally line cleared to local garrison.`,
              { provinceId: prov.id, nationId: nation.id }
            );
          }
        }
      }
    }

    // Order queue so one-time items (!repeat) ALWAYS run before repeating items, preventing commander starvation!
    const oneTimeItems = [];
    const repeatingItems = [];
    for (const item of prov.recruitQueue) {
      if (!item || !getUnitDef(item.unitId)) continue;
      if (item.repeat) repeatingItems.push(item);
      else oneTimeItems.push(item);
    }

    const ordered = [...oneTimeItems, ...repeatingItems];
    const unexecutedOneTime = [];
    const unexecutedRepeat = [];
    const executedRepeatRotated = [];
    let batchesProcessed = 0;
    const capBonus = prov.spire === 'great_spire' ? 1 : 0;
    const maxBatches = Math.max(2, Math.min(6, Math.round(4 * (1 + (nation.scales?.prod || 0) * 0.15)) + capBonus));

    for (const item of ordered) {
      const ud = getUnitDef(item.unitId);
      if (!ud) continue;

      if (batchesProcessed >= maxBatches) {
        if (item.repeat) unexecutedRepeat.push(item);
        else unexecutedOneTime.push(item);
        continue;
      }

      const qty = ud.isCommander ? 1 : Math.max(1, item.count || 1);
      const cost = getUnitRecruitCost(state, nation.id, ud.id, qty);
      const curUnique = nation.uniqueResource?.amount || 0;

      if (nation.gold >= cost.gold && nation.iron >= cost.iron && curUnique >= cost.unique) {
        nation.gold -= cost.gold;
        nation.iron -= cost.iron;
        if (cost.unique > 0 && nation.uniqueResource) {
          nation.uniqueResource.amount = Math.max(0, nation.uniqueResource.amount - cost.unique);
        }
        batchesProcessed++;

        if (turnReport) {
          turnReport.newlyRecruited.push({
            nationId: nation.id,
            provinceId: prov.id,
            unitId: ud.id,
            name: ud.name,
            count: qty,
          });
        }

        if (ud.isCommander) {
          createArmy(state, {
            nationId: nation.id,
            provinceId: prov.id,
            commanderUnitId: ud.id,
            squads: [],
          });
        } else {
          let delivered = false;
          if (prov.rallyTargetArmyId) {
            const targetArmy = state.armies.find(
              (a) => a.id === prov.rallyTargetArmyId && a.alive && a.nationId === nation.id
            );
            if (targetArmy) {
              const targetProv = state.map.provinces[targetArmy.provinceId];
              if (targetProv && targetProv.ownerId === nation.id) {
                const safePath = findProvincePath(state, prov.id, targetProv.id, nation.id, true);
                if (safePath !== null) {
                  const sq = targetArmy.squads.find((s) => s.unitId === ud.id);
                  if (sq) sq.count += qty;
                  else targetArmy.squads.push({ unitId: ud.id, count: qty });
                  syncArmyDerivedFields(state, targetArmy);
                  delivered = true;
                }
              }
            }
          }

          if (!delivered && prov.rallyTargetProvinceId !== null && prov.rallyTargetProvinceId !== undefined) {
            const targetProv = state.map.provinces[prov.rallyTargetProvinceId];
            if (targetProv && targetProv.ownerId === nation.id) {
              const safePath = findProvincePath(state, prov.id, targetProv.id, nation.id, true);
              if (safePath !== null) {
                let targetArmy = state.armies.find(
                  (a) =>
                    a.alive &&
                    a.nationId === nation.id &&
                    a.provinceId === targetProv.id &&
                    a.stance !== 'auto_search' &&
                    a.stance !== 'auto_research'
                );
                if (targetArmy) {
                  const sq = targetArmy.squads.find((s) => s.unitId === ud.id);
                  if (sq) sq.count += qty;
                  else targetArmy.squads.push({ unitId: ud.id, count: qty });
                  syncArmyDerivedFields(state, targetArmy);
                } else {
                  createArmy(state, {
                    nationId: nation.id,
                    provinceId: targetProv.id,
                    commanderUnitId: 'ind_captain',
                    squads: [{ unitId: ud.id, count: qty }],
                    name: `${targetProv.name} Reinforcements`,
                  });
                }
                delivered = true;
              }
            }
          }

          if (!delivered) {
            // NEVER dump troops onto an auto_search or auto_research solo mage!
            const localCandidates = state.armies.filter(
              (a) =>
                a.alive &&
                a.nationId === nation.id &&
                a.provinceId === prov.id &&
                a.stance !== 'auto_search' &&
                a.stance !== 'auto_research'
            );
            const localArmy =
              localCandidates.find((a) => !a.isPretender && a.squads.length > 0) ||
              localCandidates.find((a) => !a.isPretender) ||
              localCandidates[0] ||
              null;

            if (localArmy) {
              const sq = localArmy.squads.find((s) => s.unitId === ud.id);
              if (sq) sq.count += qty;
              else localArmy.squads.push({ unitId: ud.id, count: qty });
              syncArmyDerivedFields(state, localArmy);
            } else {
              createArmy(state, {
                nationId: nation.id,
                provinceId: prov.id,
                commanderUnitId: 'ind_captain',
                squads: [{ unitId: ud.id, count: qty }],
                name: `${prov.name} Garrison`,
              });
            }
          }
        }

        // Rotate processed repeating orders to the back so subsequent items get fair turns!
        if (item.repeat) {
          executedRepeatRotated.push(item);
        }
      } else {
        if (turnReport) {
          const shortfall = [];
          if (nation.gold < cost.gold) shortfall.push(`${cost.gold - nation.gold}g`);
          if (nation.iron < cost.iron) shortfall.push(`${cost.iron - nation.iron}i`);
          if (curUnique < cost.unique) {
            shortfall.push(`${cost.unique - curUnique} ${nation.uniqueResource?.name || 'Unique'}`);
          }
          const shortfallStr = shortfall.join(', ');
          turnReport.stalledQueues.push({
            nationId: nation.id,
            provinceId: prov.id,
            provinceName: prov.name,
            unitId: ud.id,
            unitName: ud.name,
            shortfall: shortfallStr,
            reason: `Short ${shortfallStr}`,
          });
        }
        if (item.repeat) unexecutedRepeat.push(item);
        else unexecutedOneTime.push(item);
      }
    }

    prov.recruitQueue = [...unexecutedOneTime, ...unexecutedRepeat, ...executedRepeatRotated];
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
      if (p.ownerId !== nation.id) continue;
      if (p.spire === 'citadel' || (isThroneSpire(p.spire) && p.throneClaimedBy === nation.id)) {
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
        if (host) {
          const ex = host.squads.find((s) => s.unitId === 'shroud_skeleton');
          if (ex) ex.count += 2;
          else host.squads.push({ unitId: 'shroud_skeleton', count: 2 });
          syncArmyDerivedFields(state, host);
        } else {
          createArmy(state, {
            nationId: nation.id,
            provinceId: spawnProv.id,
            commanderUnitId: 'ind_captain',
            squads: [{ unitId: 'shroud_skeleton', count: 2 }],
            name: 'Utterdark Risen',
          });
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Master Simultaneous WeGo Turn Resolution
// ---------------------------------------------------------------------------

function resolveMarchStep(state, plannedMoves, remaining, turnSeed, turnReport, turnBattles, siegedThisTurn) {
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
          const specA = buildBattleSideSpec(state, nationA, crossingA.map((e) => e.army), null, provX);
          const specB = buildBattleSideSpec(state, nationB, crossingB.map((e) => e.army), null, provY);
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
            attackerGemVault: { ...(state.nations[nationA]?.gems || {}) },
            defenderGemVault: { ...(state.nations[nationB]?.gems || {}) },
          };

          const replay = simulateBattle(specA, specB, ctx, bSeed);
          attachReplayMetadata(replay, specA, specB, ctx, bSeed);
          deductGemsSpent(state.nations[nationA], replay.attacker.gemsSpent);
          deductGemsSpent(state.nations[nationB], replay.defender.gemsSpent);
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

      const specA = buildBattleSideSpec(state, activeAttackerNationId, groupA.map((e) => e.army), null, prov);
      const specB = buildBattleSideSpec(state, rivalId, groupB.map((e) => e.army), null, prov);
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
        attackerGemVault: { ...(state.nations[activeAttackerNationId]?.gems || {}) },
        defenderGemVault: { ...(state.nations[rivalId]?.gems || {}) },
      };

      const replay = simulateBattle(specA, specB, ctx, bSeed);
      attachReplayMetadata(replay, specA, specB, ctx, bSeed);

      deductGemsSpent(state.nations[activeAttackerNationId], replay.attacker.gemsSpent);
      deductGemsSpent(state.nations[rivalId], replay.defender.gemsSpent);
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

    const assault = resolveProvinceAssault(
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

  const aiQueueRecruit = (st, provinceId, unitId, count = 1, repeat = false) => {
    const ud = getUnitDef(unitId);
    if (!ud || ud.isCommander) return queueRecruit(st, provinceId, unitId, 1, repeat);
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
    return queueRecruit(st, provinceId, unitId, targetCount, repeat);
  };

  const aiHelpers = {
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
  };

  // --- STEP 1: AI Strategic Decisions ---
  for (const nation of Object.values(state.nations)) {
    if (!nation.alive || nation.isPlayer) continue;
    runAiTurn(state, nation.id, rng, aiHelpers);
  }

  state.phase = 'resolving';
  const siegedThisTurn = new Set();
  resolveOrders(state, turnReport, turnBattles, siegedThisTurn);
  processAutomatedStances(state, rng);

  // Snapshot every departure before applying *any* arrival on each grid step.
  // A march can claim several undefended tiles, but a battle exhausts its MP.
  const remaining = new Map(state.armies.map(a => [a.id, a.movePoints]));
  for (let step = 0; remaining.size; step++) {
    const plannedMoves = [];
    for (const army of state.armies) {
      const mp = remaining.get(army.id);
      if (!army.alive || !mp || !army.movePath.length) continue;
      const originProvId = army.provinceId;
      const next = state.map.provinces[army.movePath[0]];
      if (!next?.passable || !state.map.provinces[originProvId].neighbors.includes(next.id)) {
        clearArmyMove(state, army.id);
        continue;
      }
      if (step && next.moveCost > mp) continue;
      remaining.set(army.id, Math.max(0, mp - next.moveCost));
      army.movePath.shift();
      army.targetProvinceId = army.movePath.at(-1) ?? null;
      plannedMoves.push({ army, originProvId, entryProvId: originProvId, destProvId: next.id });
    }
    if (!plannedMoves.length) break;
    resolveMarchStep(state, plannedMoves, remaining, turnSeed, turnReport, turnBattles, siegedThisTurn);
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
          const assault = resolveProvinceAssault(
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
                else a.alive = false;
              }
            }
          }
        } else {
          // Two foreign armies coexisting in a third-party/neutral province: direct field battle
          const defArmies = byNation.get(defId);
          const specA = buildBattleSideSpec(state, intruderId, intruderArmies, null, prov);
          const specB = buildBattleSideSpec(state, defId, defArmies, null, prov);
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
            attackerGemVault: { ...(state.nations[intruderId]?.gems || {}) },
            defenderGemVault: { ...(state.nations[defId]?.gems || {}) },
          };
          const replay = simulateBattle(specA, specB, ctx, bSeed);
          attachReplayMetadata(replay, specA, specB, ctx, bSeed);
          deductGemsSpent(state.nations[intruderId], replay.attacker.gemsSpent);
          deductGemsSpent(state.nations[defId], replay.defender.gemsSpent);
          prov.corpses = (prov.corpses || 0) + replay.corpsesCreated;
          const aWon = replay.winner === 'attacker';
          applyBattleSurvivors(state, replay.survivorSummary.attacker, intruderId, aWon, null, prov.id, turnReport, departedArmyIds);
          applyBattleSurvivors(state, replay.survivorSummary.defender, defId, !aWon, null, prov.id, turnReport, departedArmyIds);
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
          const assault = resolveProvinceAssault(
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
                else a.alive = false;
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

    // Natural fort wall repair ONLY when NOT battered this turn and not under siege
    for (const p of owned) {
      if (isFortSpire(p.spire) && !siegedThisTurn.has(p.id) && p.siegeTurns === 0) {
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

  applyGlobalEnchantmentTurnEffects(state);
  spreadDominionCandles(state, rng);

  // --- STEP 6: Standing Recruitment & Auto-Reinforce Rally Lines ---
  processRecruitmentAndRallies(state, turnReport);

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
        if (p.ownerId === nation.id && p.throneClaimedBy === nation.id && isThroneSpire(p.spire)) {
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
      if (a.customScript?.length) ca.customScript = [...a.customScript];
      if (hasAnyEquippedItem(a.items)) ca.items = normalizeEquipmentItems(a.items);
      if (a.subCommanders?.length) {
        ca.subCommanders = a.subCommanders.map((s) => ({
          unitId: s.unitId,
          name: s.name,
          hp: s.hp,
          maxHp: s.maxHp,
          doctrine: s.doctrine || 'balanced',
          gemBudget: typeof s.gemBudget === 'number' ? s.gemBudget : 3,
          ...(s.customScript?.length ? { customScript: [...s.customScript] } : {}),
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
    if (p.spire && isFortSpire(p.spire)) {
      const ownerNation = p.ownerId ? parsed.nations[p.ownerId] : null;
      const maxHp = p.fortMaxHp || p.maxWallHp || getSpireMaxFortHp(p.spire, ownerNation);
      syncProvinceFortFields(p, p.fortHp ?? p.wallHp ?? 0, maxHp);
    } else {
      syncProvinceFortFields(p, p.fortHp ?? 0, p.fortMaxHp ?? 0);
    }
  }
  for (const army of parsed.armies || []) {
    army.items = normalizeEquipmentItems(army.items);
    if (!Array.isArray(army.subCommanders)) army.subCommanders = [];
    if (typeof army.actedThisTurn !== 'boolean') army.actedThisTurn = false;
    for (const sub of army.subCommanders) {
      sub.items = normalizeEquipmentItems(sub.items);
      if (typeof sub.actedThisTurn !== 'boolean') sub.actedThisTurn = false;
    }
    syncArmyDerivedFields(parsed, army);
  }
  return parsed;
}
