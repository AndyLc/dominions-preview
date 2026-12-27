// Strategic & Tactical AI Controller for Thrones of Ash
// Obeys the exact same Gold, Iron, Gem, Movement, Recruitment, Ritual, and Forging rules
// as the human player — competitive, faction-flavored, and zero unfair cheating.

import { SPIRE_TYPES, SCHOOL_LIST, MAX_RESEARCH_TIER } from '../data/constants.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { getUnitDef } from '../data/units.js';
import { ARTIFACTS_BY_ID } from '../data/spells.js';
import { canEnterTile, floodGrid } from './grid.js';
import { plannerStops } from './vision.js';
import { getBandPower, isThreat } from './wilds.js';

const FACTION_SCHOOL_PREFS = {
  valen: ['enchantment', 'alteration', 'construction', 'evocation', 'conjuration'],
  shroud: ['enchantment', 'conjuration', 'thaumaturgy', 'evocation', 'alteration'],
  moloch: ['blood', 'evocation', 'conjuration', 'thaumaturgy', 'construction'],
  thorn: ['conjuration', 'alteration', 'enchantment', 'evocation', 'construction'],
  solis: ['evocation', 'enchantment', 'thaumaturgy', 'alteration', 'construction'],
  khaz: ['construction', 'alteration', 'evocation', 'enchantment', 'conjuration'],
  abyss: ['thaumaturgy', 'evocation', 'conjuration', 'enchantment', 'alteration'],
  nifl: ['evocation', 'alteration', 'enchantment', 'conjuration', 'construction'],
  khem: ['enchantment', 'conjuration', 'alteration', 'evocation', 'construction'],
  krag: ['alteration', 'conjuration', 'enchantment', 'evocation', 'construction'],
  vael: ['alteration', 'evocation', 'thaumaturgy', 'conjuration', 'enchantment'],
  blight: ['conjuration', 'alteration', 'enchantment', 'evocation', 'thaumaturgy'],
  aethel: ['evocation', 'alteration', 'conjuration', 'thaumaturgy', 'construction'],
  brass: ['construction', 'evocation', 'alteration', 'enchantment', 'conjuration'],
  chalice: ['blood', 'conjuration', 'thaumaturgy', 'enchantment', 'evocation'],
  xibalba: ['blood', 'conjuration', 'evocation', 'alteration', 'enchantment'],
};

function isThroneSpire(spire) {
  return Boolean(spire && SPIRE_TYPES[spire]?.isThrone);
}

function isFortSpire(spire) {
  return Boolean(spire && (SPIRE_TYPES[spire]?.recruitBonus > 0 || spire === 'citadel' || spire === 'great_spire'));
}

function chooseBestSchool(nation, faction) {
  const prefs = FACTION_SCHOOL_PREFS[faction?.id] || SCHOOL_LIST;
  const levels = nation.research?.levels || {};

  // Phase 1: Bring top 2 preferred schools to Tier 1-2 for early combat impact
  for (const sch of prefs.slice(0, 2)) {
    if ((levels[sch] || 0) < 2) return sch;
  }
  // Phase 2: Unlock Construction 1 for artifact forging
  if ((levels.construction || 0) < 1) return 'construction';

  // Phase 3: Push primary school toward Tier 4-5, balancing secondary
  let best = prefs[0];
  let bestScore = -Infinity;
  for (let i = 0; i < prefs.length; i++) {
    const sch = prefs[i];
    const lvl = levels[sch] || 0;
    if (lvl >= MAX_RESEARCH_TIER) continue;
    const priorityBonus = (prefs.length - i) * 1.6;
    const sc = priorityBonus - lvl * 1.35;
    if (sc > bestScore) {
      bestScore = sc;
      best = sch;
    }
  }
  return best;
}

function pickDoctrineForCommander(cmdDef) {
  if (!cmdDef || !cmdDef.paths) return 'balanced';
  const paths = cmdDef.paths;
  const topPath = Object.entries(paths).sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!topPath) return 'balanced';
  if (topPath === 'F' || topPath === 'A') return 'evocation';
  if (topPath === 'D' || topPath === 'N') return 'summon';
  if (topPath === 'E' || topPath === 'W') return 'buff';
  if (topPath === 'S') return 'control';
  if (topPath === 'B') return 'balanced';
  return 'balanced';
}

function pickFormationForArmy(army) {
  let pikes = 0;
  let cav = 0;
  let total = 0;
  for (const sq of army.squads || []) {
    const ud = getUnitDef(sq.unitId);
    if (!ud) continue;
    total += sq.count;
    if (ud.role === 'pike' || (ud.weapon?.length || 0) >= 4) pikes += sq.count;
    if (ud.role === 'cavalry' || ud.role === 'monster' || ud.role === 'flyer') cav += sq.count;
  }
  if (total <= 3) return 'guard_cmd';
  if (pikes >= total * 0.35) return 'phalanx';
  if (cav >= total * 0.4) return 'wedge';
  return 'line';
}

function hasOpenSlotForArtifact(army, art) {
  const items = army?.items || {};
  switch (art?.slot) {
    case 'two_hand':
      return !items.hand1 && !items.hand2;
    case 'one_hand':
      return !items.hand1 || (!items.hand2 && ARTIFACTS_BY_ID[items.hand1]?.slot !== 'two_hand');
    case 'shield':
      return !items.hand2 && ARTIFACTS_BY_ID[items.hand1]?.slot !== 'two_hand';
    case 'head':
    case 'body':
    case 'feet':
      return !items[art.slot];
    case 'misc':
    default:
      return !items.misc1 || !items.misc2;
  }
}

function manageArtifacts(state, nation, myArmies, helpers) {
  // 1. Equip any unequipped artifacts sitting in vault onto Pretender / strongest commander
  const vault = nation.artifactVault || [];
  if (vault.length > 0 && myArmies.length > 0) {
    const sortedCmds = myArmies
      .filter((a) => a.alive && a.commanderUnitId)
      .sort(
        (a, b) =>
          (b.isPretender ? 1000 : 0) +
          helpers.getArmyPower(b, nation) -
          ((a.isPretender ? 1000 : 0) + helpers.getArmyPower(a, nation))
      );

    for (const artId of [...vault]) {
      const art = ARTIFACTS_BY_ID[artId];
      if (!art) continue;
      for (const army of sortedCmds) {
        if (hasOpenSlotForArtifact(army, art)) {
          helpers.equipArtifact(state, nation.id, army.id, artId);
          break;
        }
      }
    }
  }

  // 2. Forge a new artifact if Construction >= 1 and gems are abundant
  if ((nation.research?.levels?.construction || 0) >= 1 && (nation.artifactVault?.length || 0) < 2) {
    const avail = helpers.getAvailableArtifactsForNation(state, nation.id);
    const affordable = avail.filter((art) => {
      const fc = helpers.getArtifactForgeCost
        ? helpers.getArtifactForgeCost(state, nation.id, art.id)
        : { path: art.path, gems: typeof art.gemCost === 'number' ? art.gemCost : 3 };
      return (nation.gems?.[fc.path] || 0) >= fc.gems + 2;
    });

    if (affordable.length > 0) {
      affordable.sort((a, b) => b.tier - a.tier);
      const topArmy = myArmies.find((a) => a.isPretender) || myArmies[0];
      const needed = affordable.find((art) => topArmy && hasOpenSlotForArtifact(topArmy, art)) || affordable[0];
      if (needed) {
        helpers.forgeArtifact(state, nation.id, needed.id);
      }
    }
  }
}

// Mages burn only the gems they carry, so stock every war host (and any mage under threat) while it is in supply.
// Runs after forging and rituals, which leaves them first call on the treasury.
function loadBattleGems(state, myArmies, threatInfoByProv, helpers) {
  const strongestFirst = myArmies
    .filter((a) => a.alive && (a.isPretender || helpers.getArmyTotalCount(a) > 2 || threatInfoByProv.has(a.provinceId)))
    .sort((a, b) => helpers.getArmyPower(b) - helpers.getArmyPower(a));
  for (const army of strongestFirst) {
    for (let i = -1; i < (army.subCommanders || []).length; i++) {
      helpers.autoloadCommanderGems(state, army.id, i, { keep: 1, tidy: true });
    }
  }
}

function manageStrategicRituals(state, nation, ownedProvs, myArmies, rng, helpers) {
  const rituals = helpers.getAvailableRitualsForNation(state, nation.id);
  if (!rituals || rituals.length === 0) return;

  const alreadyActiveGlobals = new Set((state.globalEnchantments || []).map((g) => g.spellId));
  const candidates = [];

  for (const sp of rituals) {
    if (sp.kind === 'global' && alreadyActiveGlobals.has(sp.id)) continue;
    const avail = nation.gems?.[sp.path] || 0;
    const reserve = sp.kind === 'global' ? 0 : 2;
    if (avail < (sp.gemCost || 1) + reserve) continue;

    let priority = sp.tier * 10;
    if (sp.kind === 'global') priority += 50;
    else if (sp.effect === 'ritual_summon') priority += 28;
    else if (sp.effect === 'site_search_ritual') {
      const unsearched = ownedProvs.filter((p) => helpers.isUnsearchedLand(p, nation.id));
      priority += unsearched.length >= 2 ? 26 : -100;
    } else if (sp.effect === 'astral_strike' || sp.effect === 'ritual_damage') {
      priority += 22;
    } else if (sp.effect === 'teleport') {
      priority = -100;
    }
    if (priority > 0) candidates.push({ sp, priority });
  }

  if (candidates.length === 0) return;
  candidates.sort((a, b) => b.priority - a.priority);
  const chosen = candidates[0].sp;

  let targetProvId = nation.capitalProvinceId;
  if (chosen.effect === 'site_search_ritual') {
    const unsearched = ownedProvs.filter((p) => helpers.isUnsearchedLand(p, nation.id));
    if (unsearched.length > 0) targetProvId = rng.pick(unsearched).id;
  } else if (chosen.effect === 'ritual_summon') {
    const fortWithArmy = ownedProvs.find(
      (p) => isFortSpire(p.spire) && myArmies.some((a) => a.provinceId === p.id)
    );
    targetProvId = fortWithArmy ? fortWithArmy.id : nation.capitalProvinceId;
  } else if (chosen.effect === 'astral_strike' || chosen.effect === 'ritual_damage') {
    const hostileTargets = state.map.provinces
      .filter((p) => p.ownerId && p.ownerId !== nation.id)
      .sort(
        (a, b) =>
          (isThroneSpire(b.spire) ? 100 : isFortSpire(b.spire) ? 60 : 0) -
          (isThroneSpire(a.spire) ? 100 : isFortSpire(a.spire) ? 60 : 0)
      );
    if (hostileTargets.length === 0) return;
    targetProvId = hostileTargets[0].id;
  }

  helpers.castStrategicRitual(state, nation.id, chosen.id, targetProvId, null);
}

function manageRecruitmentAndCitadels(state, nation, faction, ownedProvs, myArmies, stranded, rng, helpers) {
  const forts = ownedProvs.filter((p) => isFortSpire(p.spire));

  // 1. Build a new Citadel when treasury is healthy and territory has grown
  const citCost = helpers.getCitadelCost
    ? helpers.getCitadelCost(state, nation.id)
    : { gold: 220, iron: 45 };
  const maxDesiredForts = Math.min(4, Math.max(1, Math.floor(ownedProvs.length / 7)));
  if (
    forts.length < maxDesiredForts &&
    nation.gold >= citCost.gold + 90 &&
    nation.iron >= citCost.iron + 25 &&
    state.turn >= 4
  ) {
    const candidates = ownedProvs
      .filter((p) => !p.poi)
      .sort((a, b) => Number(b.road) - Number(a.road) || b.ironIncome - a.ironIncome);
    if (candidates.length > 0) {
      helpers.buildCitadel(state, candidates[0].id, nation.id);
    }
  }

  // 2. Configure standing recruitment queues at every Citadel/Capital
  const troopDefs = (faction?.roster || []).map((id) => getUnitDef(id)).filter(Boolean);
  const cmdDefs = (faction?.commanders || []).map((id) => getUnitDef(id)).filter(Boolean);
  if (troopDefs.length === 0) return;

  const curUnique = nation.uniqueResource?.amount || 0;
  const affordableTroops = troopDefs.filter((u) => (u.costUnique || 0) <= curUnique + 4);
  const activePool = affordableTroops.length > 0 ? affordableTroops : troopDefs;

  const frontlinePool = activePool.filter((u) => u.role === 'infantry' || u.role === 'pike');
  const elitePool = activePool.filter(
    (u) =>
      u.isSacred ||
      u.role === 'cavalry' ||
      u.role === 'archer' ||
      u.role === 'monster' ||
      u.role === 'flyer' ||
      u.role === 'siege'
  );
  const mageCmds = cmdDefs.filter((u) => Object.keys(u.paths || {}).length > 0);
  const warCmds = cmdDefs.filter((u) => Object.keys(u.paths || {}).length === 0);

  const desiredCommanders = Math.min(6, 2 + Math.floor(ownedProvs.length / 3));
  let needCommander = myArmies.length < desiredCommanders || stranded.length > 0;

  // Determine strongest field army for rear-citadel rally line
  const strikeArmy = myArmies
    .filter((a) => helpers.getArmyTotalCount(a) >= 5 || a.isPretender)
    .sort((a, b) => helpers.getArmyPower(b, nation) - helpers.getArmyPower(a, nation))[0];

  for (const fort of forts) {
    const queue = fort.recruitQueue || [];
    if (queue.length === 0 || state.turn % 3 === 1) {
      while ((fort.recruitQueue || []).length > 0) {
        helpers.removeRecruitItem(state, fort.id, 0);
      }

      fort.recruitLoop = true;
      // Queue 1: Mage or War Commander if needed (one-time order — runs before repeating troops!)
      if (needCommander && (mageCmds.length > 0 || warCmds.length > 0)) {
        const cmd = mageCmds.length > 0 && rng.chance(stranded.length ? 0.3 : 0.75) ? rng.pick(mageCmds) : warCmds[0] || mageCmds[0];
        if (cmd) {
          helpers.queueRecruit(state, fort.id, cmd.id, 1, true);
          needCommander = false;
        }
      }

      // Queue 2: Reliable Frontline troops (repeating)
      const coreUnit =
        frontlinePool.length > 0
          ? frontlinePool[Math.min(frontlinePool.length - 1, Math.floor(rng.next() * frontlinePool.length))]
          : activePool[0];
      if (coreUnit) {
        const c = helpers.getUnitRecruitCost
          ? helpers.getUnitRecruitCost(state, nation.id, coreUnit.id, 1)
          : { gold: coreUnit.costGold ?? 14, unique: coreUnit.costUnique ?? 0 };
        const batch = c.unique > 0 ? Math.min(2, Math.max(1, Math.floor((curUnique + 4) / c.unique))) : c.gold <= 14 ? 5 : c.gold <= 24 ? 3 : 2;
        helpers.queueRecruit(state, fort.id, coreUnit.id, batch);
      }

      // Queue 3: Elite / Sacred / Ranged / Monster support (repeating)
      const supportUnit = elitePool.length > 0 ? rng.pick(elitePool) : coreUnit;
      if (supportUnit && supportUnit.id !== coreUnit?.id) {
        const c = helpers.getUnitRecruitCost
          ? helpers.getUnitRecruitCost(state, nation.id, supportUnit.id, 1)
          : { gold: supportUnit.costGold ?? 24, unique: supportUnit.costUnique ?? 0 };
        const batch = c.unique > 0 ? 1 : c.gold >= 45 ? 1 : c.gold >= 25 ? 2 : 3;
        helpers.queueRecruit(state, fort.id, supportUnit.id, batch);
      }
    }
  }
}

function getAdjacentEnemyThreat(state, provId, nationId, helpers) {
  const prov = state.map.provinces[provId];
  if (!prov) return { maxEnemyPow: 0, totalEnemyPow: 0, strongestEnemyProvId: null };
  let maxEnemyPow = 0;
  let totalEnemyPow = 0;
  let strongestEnemyProvId = null;
  for (const nId of prov.neighbors || []) {
    let nPow = 0;
    for (const a of state.armies) {
      if (a.alive && a.nationId !== nationId && a.provinceId === nId) {
        nPow += helpers.getArmyPower(a, state.nations[a.nationId]);
      }
    }
    if (nPow > 0) {
      totalEnemyPow += nPow;
      if (nPow > maxEnemyPow) {
        maxEnemyPow = nPow;
        strongestEnemyProvId = nId;
      }
    }
  }
  return { maxEnemyPow, totalEnemyPow, strongestEnemyProvId };
}

// Nobody moves while a nation makes its plans, so one flood per starting tile answers
// every question about distances asked during its turn.
let marches = { floods: new Map(), stops: null };

function getHopsBetween(state, fromId, toId, nationId) {
  if (fromId === toId) return 0;
  if (!canEnterTile(state.map.provinces[fromId]) || !canEnterTile(state.map.provinces[toId])) return 99;
  let flood = marches.floods.get(fromId);
  if (!flood) {
    marches.stops ??= plannerStops(state, nationId);
    marches.floods.set(fromId, flood = floodGrid(state.map, fromId, { stops: marches.stops }));
  }
  if (!Number.isFinite(flood.cost[toId])) return 99;
  let hops = 0;
  for (let id = toId; id !== fromId; id = flood.prev[id]) hops++;
  return hops;
}

function hasPath2OrPretender(army) {
  if (!army) return false;
  if (army.isPretender) return true;
  const cd = getUnitDef(army.commanderUnitId);
  for (const v of Object.values(cd?.paths || {})) {
    if (v >= 2) return true;
  }
  for (const sub of army.subCommanders || []) {
    const sd = getUnitDef(sub.unitId);
    for (const v of Object.values(sd?.paths || {})) {
      if (v >= 2) return true;
    }
  }
  return false;
}

/** Leaderless troops in at least this number are worth sending a commander for. */
const STRANDED = 8;

export function runAiTurn(state, nationId, rng, helpers) {
  const nation = state.nations[nationId];
  if (!nation || !nation.alive || nation.isPlayer) return;
  marches = { floods: new Map(), stops: null };
  const faction = FACTIONS_BY_ID[nation.factionId];

  const ownedProvs = state.map.provinces.filter((p) => p.ownerId === nationId);
  const myInitialArmies = state.armies.filter((a) => a.alive && a.nationId === nationId);

  // 0. Landless AI nations with surviving armies MUST aggressively retake a province instead of going dormant!
  if (ownedProvs.length === 0) {
    for (const army of myInitialArmies.filter(helpers.isCommanded)) {
      const curProv = state.map.provinces[army.provinceId];
      if (!curProv) continue;
      const armyPower = helpers.getArmyPower(army, nation);
      let bestId = null;
      let bestScore = -Infinity;

      // Prefer weakest adjacent province first
      for (const nId of curProv.neighbors || []) {
        const np = state.map.provinces[nId];
        if (!np || np.ownerId === nationId) continue;
        const defPow = helpers.getProvinceDefensePower(state, nId, nationId);
        const sc = Math.min(2.2, armyPower / Math.max(1, defPow)) * 100 - defPow * 0.15 + (np.ownerId ? 0 : 40);
        if (sc > bestScore) {
          bestScore = sc;
          bestId = nId;
        }
      }
      if (bestId === null) {
        // Fallback: march toward the weakest province anywhere on the map!
        const allWeak = state.map.provinces
          .filter((p) => p.passable && p.ownerId !== nationId)
          .sort(
            (a, b) =>
              helpers.getProvinceDefensePower(state, a.id, nationId) -
              helpers.getProvinceDefensePower(state, b.id, nationId)
          );
        if (allWeak.length > 0) bestId = allWeak[0].id;
      }
      if (bestId !== null) {
        helpers.setArmyStance(state, army.id, 'manual');
        helpers.setArmyMove(state, army.id, bestId);
      }
    }
    return;
  }

  // 1. Research Target
  const targetSchool = chooseBestSchool(nation, faction);
  helpers.setResearchTarget(state, nationId, targetSchool);

  const difficulty = state.difficulty || 'standard';
  const diffRatioOffset = difficulty === 'casual' ? 0.15 : difficulty === 'ruthless' ? -0.08 : 0;

  // 2. Merge splinter armies occupying the same province into cohesive War Hosts
  // NEVER swallow designated site-searching / specialist solo mages into combat stacks!
  const unsearchedOwnedCount = ownedProvs.filter((p) => helpers.isUnsearchedLand(p, nationId)).length;
  const armiesByProv = new Map();
  for (const a of myInitialArmies) {
    if (!armiesByProv.has(a.provinceId)) armiesByProv.set(a.provinceId, []);
    armiesByProv.get(a.provinceId).push(a);
  }
  let drafted = null; // a mage called up to lead troops that have nobody else
  const isProtectedSiteMage = (a) => {
    if (a.isPretender || a.id === drafted) return false;
    if (a.stance === 'auto_search' || a.stance === 'site_search') return true;
    const cd = getUnitDef(a.commanderUnitId);
    const isSoloMage = helpers.getArmyTotalCount(a) <= 2 && cd && Object.keys(cd.paths || {}).length > 0;
    if (!isSoloMage) return false;
    return unsearchedOwnedCount > 0 || a.stance === 'auto_research';
  };
  for (const [provId, list] of armiesByProv.entries()) {
    if (list.length < 2) continue;
    drafted = null;
    const idle = list.filter((a) => !helpers.isCommanded(a)).reduce((n, a) => n + helpers.getArmyTotalCount(a), 0);
    const led = list.filter(helpers.isCommanded);
    if (idle >= STRANDED && led.every(isProtectedSiteMage)) drafted = led[0]?.id ?? null;
    const protectedMageIds = new Set(list.filter(isProtectedSiteMage).map((a) => a.id));
    const mergeable = list.filter((a) => !protectedMageIds.has(a.id));
    if (mergeable.length < 2) continue;
    const combatStacks = mergeable.filter((a) => {
      const cd = getUnitDef(a.commanderUnitId);
      const isSoloMage = !a.isPretender && helpers.getArmyTotalCount(a) <= 2 && cd && Object.keys(cd.paths || {}).length > 0;
      return !isSoloMage;
    });
    // Merge if 2+ combat stacks share a province, OR mid-game (Turn 7+) when combining non-protected mages into a War Host
    if (combatStacks.length >= 2 || drafted || (state.turn >= 7 && unsearchedOwnedCount === 0 && mergeable.length >= 2)) {
      const mergeOpts = { excludeArmyIds: protectedMageIds, preserveSpecialists: !drafted };
      if (!helpers.canMergeArmiesInProvince || helpers.canMergeArmiesInProvince(state, provId, nationId, mergeOpts)) {
        helpers.mergeArmiesInProvince(state, provId, nationId, mergeOpts);
      }
    }
  }

  const everyone = state.armies.filter((a) => a.alive && a.nationId === nationId);
  const myArmies = everyone.filter(helpers.isCommanded);
  // Troops without a commander hold their ground until one arrives.
  const stranded = everyone.filter((a) => !helpers.isCommanded(a) && helpers.getArmyTotalCount(a) >= STRANDED)
    .sort((a, b) => helpers.getArmyPower(b, nation) - helpers.getArmyPower(a, nation));

  // 3. Artifacts, Strategic Rituals, Recruitment & Citadels
  manageArtifacts(state, nation, myArmies, helpers);
  manageStrategicRituals(state, nation, ownedProvs, myArmies, rng, helpers);
  manageRecruitmentAndCitadels(state, nation, faction, ownedProvs, myArmies, stranded, rng, helpers);

  // 4. Identify Proportional Garrison Needs (NEVER freeze ALL armies when one enemy is adjacent!)
  const garrisonNeededByProv = new Map(); // provId -> remaining power needed to hold
  const threatInfoByProv = new Map();
  for (const p of ownedProvs) {
    const isCritical = p.id === nation.capitalProvinceId || isThroneSpire(p.spire) || isFortSpire(p.spire);
    if (!isCritical) continue;
    const threat = getAdjacentEnemyThreat(state, p.id, nationId, helpers);
    if (threat.maxEnemyPow > 0) {
      threatInfoByProv.set(p.id, threat);
      // Need ~1.1x the adjacent enemy threat (slightly less behind intact fortress walls)
      const fortDiscount = p.fortHp > 0 ? 0.85 : 1.0;
      const needed = Math.round(threat.maxEnemyPow * 1.1 * fortDiscount);
      garrisonNeededByProv.set(p.id, needed);
    }
  }

  loadBattleGems(state, myArmies, threatInfoByProv, helpers);

  // Track which armies are locked to garrison duty (prefer smallest sufficient force, keep strong strike stacks free!)
  const garrisonArmyIds = new Set();
  for (const [provId, neededPow] of garrisonNeededByProv.entries()) {
    const locals = myArmies
      .filter((a) => a.provinceId === provId && helpers.getArmyTotalCount(a) >= 2)
      .sort((a, b) => helpers.getArmyPower(a, nation) - helpers.getArmyPower(b, nation));
    if (locals.length === 0) continue;

    // If our strongest stack here can decisively CRUSH the adjacent threat on counterattack, DON'T freeze it!
    const strongest = locals[locals.length - 1];
    const threat = threatInfoByProv.get(provId);
    if (locals.length === 1 && threat && helpers.getArmyPower(strongest, nation) >= threat.maxEnemyPow * 1.35) {
      continue; // Let it counterattack or invade instead of sitting passively!
    }

    // Reserve at most enough weaker armies to cover ~1.1x threat, ALWAYS leaving at least 1 surplus army free if locals.length >= 2!
    let covered = 0;
    const maxToLock = Math.max(1, locals.length - 1);
    for (let i = 0; i < locals.length && i < maxToLock && covered < neededPow; i++) {
      // Never lock our Pretender into passive garrison when we have other troops or can counterattack!
      if (locals[i].isPretender && locals.length > 1) continue;
      garrisonArmyIds.add(locals[i].id);
      covered += helpers.getArmyPower(locals[i], nation);
    }
  }

  // 5. Order a claim on an owned throne, or dispatch a claimant.
  const unclaimedOwnedThrones = ownedProvs.filter(
    (p) => isThroneSpire(p.spire) && p.throneClaimedBy !== nationId
  );
  const assignedArmyIds = new Set();
  for (const troops of stranded) {
    const [leader] = myArmies
      .filter((a) => !a.isPretender && !assignedArmyIds.has(a.id) && a.provinceId !== troops.provinceId && helpers.getArmyTotalCount(a) <= 2)
      .map((a) => ({ a, hops: getHopsBetween(state, a.provinceId, troops.provinceId, nationId) }))
      .filter((x) => x.hops <= 12)
      .sort((x, y) => x.hops - y.hops);
    if (!leader) continue;
    helpers.setArmyStance(state, leader.a.id, 'manual');
    helpers.setArmyMove(state, leader.a.id, troops.provinceId);
    assignedArmyIds.add(leader.a.id);
  }
  for (const tp of unclaimedOwnedThrones) {
    const standing = myArmies.find((a) => a.provinceId === tp.id);
    if (standing) {
      helpers.claimThrone(state, tp.id, standing.id);
    } else {
      // Send the nearest claimant (preferring Path 2+ mage or Pretender, else any army)
      const claimant = myArmies
        .filter((a) => !assignedArmyIds.has(a.id))
        .sort((a, b) => {
          const hopA = getHopsBetween(state, a.provinceId, tp.id, nationId) - (hasPath2OrPretender(a) ? 1.5 : 0);
          const hopB = getHopsBetween(state, b.provinceId, tp.id, nationId) - (hasPath2OrPretender(b) ? 1.5 : 0);
          return hopA - hopB;
        })[0];
      if (claimant) {
        helpers.setArmyStance(state, claimant.id, 'manual');
        helpers.setArmyMove(state, claimant.id, tp.id);
        assignedArmyIds.add(claimant.id);
      }
    }
  }

  // 6. Mid/Late-Game Coordinated Multi-Army Convergence on Heavily Guarded Thrones & Rival Capitals (Turn 8+)!
  const assignedTargets = new Set();
  const freeCombatArmies = myArmies.filter((a) => {
    if (assignedArmyIds.has(a.id) || garrisonArmyIds.has(a.id)) return false;
    const cd = getUnitDef(a.commanderUnitId);
    const isSoloMage = !a.isPretender && helpers.getArmyTotalCount(a) <= 2 && cd && Object.keys(cd.paths || {}).length > 0;
    return !isSoloMage && helpers.getArmyPower(a, nation) >= 110;
  });

  if (state.turn >= 8 && freeCombatArmies.length >= 2) {
    // Rank major objectives: enemy/unclaimed Ascension Thrones first, then rival Capitals!
    const majorObjectives = state.map.provinces
      .filter((p) => {
        if (p.ownerId === nationId) return false;
        if (isThroneSpire(p.spire)) return true;
        if (p.ownerId && state.nations[p.ownerId]?.capitalProvinceId === p.id) return true;
        return false;
      })
      .map((p) => {
        const defPow = helpers.getProvinceDefensePower(state, p.id, nationId);
        // Find our combat armies sorted by hops to this objective
        const near = freeCombatArmies
          .map((a) => ({
            army: a,
            hops: getHopsBetween(state, a.provinceId, p.id, nationId),
            pow: helpers.getArmyPower(a, nation),
          }))
          .filter((e) => e.hops <= 4)
          .sort((a, b) => a.hops - b.hops || b.pow - a.pow);

        const maxSingle = near.length > 0 ? Math.max(...near.map((e) => e.pow)) : 0;
        const combined = near.slice(0, 3).reduce((s, e) => s + e.pow, 0);
        const ownerAscending = Boolean(p.ownerId && state.nations[p.ownerId]?.ascensionCountdown !== null && state.nations[p.ownerId]?.ascensionCountdown !== undefined);
        const priority =
          (isThroneSpire(p.spire) ? 500 : 260) +
          (p.throneClaimedBy && p.throneClaimedBy !== nationId ? 150 : 0) +
          (ownerAscending && isThroneSpire(p.spire) ? 350 : 0) -
          (near[0]?.hops || 4) * 35;
        return { prov: p, defPow, near, maxSingle, combined, priority };
      })
      // Coordinate when a single army alone is NOT strong enough, OR it's a heavily guarded Throne/Capital!
      .filter((obj) => obj.near.length >= 2 && obj.combined >= Math.max(1, obj.defPow) * (1.2 + diffRatioOffset) && obj.maxSingle < obj.defPow * 1.35)
      .sort((a, b) => b.priority - a.priority);

    if (majorObjectives.length > 0) {
      const obj = majorObjectives[0];
      const strikeGroup = [];
      let sumPow = 0;
      for (const entry of obj.near) {
        if (assignedArmyIds.has(entry.army.id)) continue;
        strikeGroup.push(entry);
        sumPow += entry.pow;
        if (strikeGroup.length >= 2 && sumPow >= Math.max(1, obj.defPow) * 1.35) break;
      }

      if (strikeGroup.length >= 2 && sumPow >= Math.max(1, obj.defPow) * 1.2) {
        const allAdjacent = strikeGroup.every((e) => (state.map.provinces[e.army.provinceId]?.neighbors || []).includes(obj.prov.id));
        if (allAdjacent) {
          // Launch synchronized WeGo assault directly onto the Throne/Capital together!
          for (const e of strikeGroup) {
            helpers.setArmyStance(state, e.army.id, 'manual');
            helpers.setArmyMove(state, e.army.id, obj.prov.id);
            assignedArmyIds.add(e.army.id);
          }
          assignedTargets.add(obj.prov.id);
        } else {
          // Rally at the best friendly staging province adjacent to the objective!
          const stagingCandidates = (obj.prov.neighbors || [])
            .map((id) => state.map.provinces[id])
            .filter((p) => p && p.ownerId === nationId);
          const stagingProv =
            stagingCandidates[0] ||
            state.map.provinces[strikeGroup[0].army.provinceId];
          if (stagingProv) {
            for (const e of strikeGroup) {
              helpers.setArmyStance(state, e.army.id, 'manual');
              if (e.army.provinceId !== stagingProv.id) {
                helpers.setArmyMove(state, e.army.id, stagingProv.id);
              } else {
                helpers.clearArmyMove(state, e.army.id);
                helpers.setArmyStance(state, e.army.id, 'guard');
              }
              assignedArmyIds.add(e.army.id);
            }
          }
        }
      }
    }
  }

  // 7. Individual Army Orders (Strongest First)
  const sortedArmies = myArmies
    .slice()
    .sort((a, b) => helpers.getArmyPower(b, nation) - helpers.getArmyPower(a, nation));

  // Identify leading rival (holding Thrones or most provinces) for strategic pressure
  let leadingRivalId = null;
  let leadingRivalScore = -1;
  for (const other of Object.values(state.nations)) {
    if (!other.alive || other.id === nationId) continue;
    const oProvs = state.map.provinces.filter((p) => p.ownerId === other.id);
    const oThrones = oProvs.filter((p) => isThroneSpire(p.spire) && p.throneClaimedBy === other.id).length;
    const sc = oThrones * 10 + oProvs.length;
    if (sc > leadingRivalScore) {
      leadingRivalScore = sc;
      leadingRivalId = other.id;
    }
  }

  const home = state.map.provinces[nation.capitalProvinceId];
  const raiders = (state.warbands || [])
    .filter((b) => b.alive && !b.hidden && isThreat(state, b, nationId))
    .map((b) => ({ tile: state.map.provinces[b.provinceId], band: b }))
    .filter(({ tile }) => tile.ownerId === nationId || tile.neighbors.some((id) => state.map.provinces[id].ownerId === nationId))
    .map(({ tile, band }) => ({
      id: tile.id,
      power: getBandPower(band),
      hunters: 0,
      capital: Boolean(home) && home.ownerId === nationId && Math.max(Math.abs(home.col - tile.col), Math.abs(home.row - tile.row)) <= 6,
    }));

  for (const army of sortedArmies) {
    const curProv = state.map.provinces[army.provinceId];
    if (!curProv) continue;

    // Update formation & mage doctrine
    const cmdDef = getUnitDef(army.commanderUnitId);
    helpers.setArmyFormation(state, army.id, pickFormationForArmy(army));
    helpers.setCommanderDoctrine(
      state,
      army.id,
      pickDoctrineForCommander(cmdDef),
      army.customScript || [],
      Math.min(6, Math.max(2, Math.floor(state.turn / 3) + 2))
    );

    if (assignedArmyIds.has(army.id)) continue;

    const totalCount = helpers.getArmyTotalCount(army);
    const armyPower = helpers.getArmyPower(army, nation);
    const hasMagic = Boolean(cmdDef && Object.keys(cmdDef.paths || {}).length > 0);

    // 7a. Solo Mages -> Site Search or Arcane Research (unless needed to claim a Throne, handled above)
    if (!army.isPretender && hasMagic && totalCount <= 2) {
      if (unsearchedOwnedCount > 0) {
        helpers.setArmyStance(state, army.id, 'auto_search');
      } else if (isFortSpire(curProv.spire)) {
        helpers.setArmyStance(state, army.id, 'auto_research');
      } else {
        const fort = ownedProvs.find((p) => isFortSpire(p.spire));
        if (fort) {
          helpers.setArmyStance(state, army.id, 'manual');
          helpers.setArmyMove(state, army.id, fort.id);
        } else {
          helpers.setArmyStance(state, army.id, 'auto_research');
        }
      }
      continue;
    }

    // 7b. Hold proportional garrison if this specific army was assigned to garrison duty
    if (garrisonArmyIds.has(army.id)) {
      helpers.clearArmyMove(state, army.id);
      helpers.setArmyStance(state, army.id, 'guard');
      continue;
    }

    // 7c. Tiny freshly raised army at a Citadel: wait briefly to bulk up (unless already Turn 18+ or can grab weak neutral)
    if (!army.isPretender && armyPower < 115 && isFortSpire(curProv.spire) && state.turn < 18) {
      helpers.clearArmyMove(state, army.id);
      helpers.setArmyStance(state, army.id, 'guard');
      continue;
    }

    // Raiders of the wilds on or beside our land come first, while the host is close enough to catch them.
    if (raiders.length) {
      const reach = floodGrid(state.map, curProv.id, { budget: 9 }).cost;
      const prey = raiders
        .filter((r) => r.hunters < 2 && reach[r.id] <= (r.capital ? 9 : 6) && armyPower * (1 + r.hunters * 0.5) > r.power * 1.15)
        .sort((a, b) => b.capital - a.capital || reach[a.id] - reach[b.id] || a.id - b.id)[0];
      if (prey) {
        prey.hunters++;
        helpers.setArmyStance(state, army.id, 'manual');
        helpers.setArmyMove(state, army.id, prey.id);
        continue;
      }
    }

    // 7d. Score adjacent hostile/independent targets with CAPPED power-ratio & +500 Throne priority!
    let bestTargetId = null;
    let bestScore = -Infinity;

    for (const nId of curProv.neighbors || []) {
      const target = state.map.provinces[nId];
      if (!target || target.ownerId === nationId) continue;

      const defPower = helpers.getProvinceDefensePower(state, nId, nationId);
      const rawRatio = armyPower / Math.max(1, defPower);
      const baseMinRatio =
        isThroneSpire(target.spire)
          ? 1.1
          : state.turn <= 5 && !target.ownerId
          ? 1.08
          : state.turn >= 12
          ? 1.12
          : 1.18;
      const minRatio = Math.max(0.95, baseMinRatio + diffRatioOffset);
      if (rawRatio < minRatio) continue;

      // CAP power ratio at 2.2 so empty 0-garrison provinces NEVER outweigh Thrones or rival Capitals!
      const cappedRatio = Math.min(2.2, rawRatio);
      let score = cappedRatio * 24 + target.goldIncome * 0.14 + target.ironIncome * 0.35;

      const targetAscending = Boolean(
        target.ownerId &&
        state.nations[target.ownerId]?.ascensionCountdown !== null &&
        state.nations[target.ownerId]?.ascensionCountdown !== undefined
      );
      if (isThroneSpire(target.spire)) {
        score += 500;
        if (target.throneClaimedBy && target.throneClaimedBy !== nationId) score += 140;
        if (targetAscending) score += 350;
      }
      if (!target.ownerId) {
        score += state.turn <= 6 ? 35 : 8;
      } else {
        score += state.turn >= 5 ? 55 : 15;
        if (target.ownerId === leadingRivalId) score += 45;
        if (state.nations[target.ownerId]?.capitalProvinceId === target.id) score += 160;
      }
      if (target.spire === 'ancient_tower') score += 28;
      if (target.poi) score += 60;
      if (isFortSpire(target.spire)) score += 75;
      if (assignedTargets.has(nId) && !isThroneSpire(target.spire)) score -= 45;

      score += rng.range(-5, 5);

      if (score > bestScore) {
        bestScore = score;
        bestTargetId = nId;
      }
    }

    if (bestTargetId !== null && (state.map.provinces[bestTargetId].poi || bestScore >= 145)) {
      helpers.setArmyStance(state, army.id, 'manual');
      helpers.setArmyMove(state, army.id, bestTargetId);
      assignedTargets.add(bestTargetId);
      continue;
    }

    // Score a whole frontier with one weighted search per host, not one per candidate.
    const { cost, prev } = floodGrid(state.map, curProv.id);
    let bestRemoteId = null;
    let bestRemoteScore = -Infinity;
    for (const p of state.map.provinces) {
      if (!p.passable || p.ownerId === nationId || (!p.poi && cost[p.id] > 4)) continue;
      const defPower = helpers.getProvinceDefensePower(state, p.id, nationId);
      const rawRatio = armyPower / Math.max(1, defPower);
      const minRemoteRatio = Math.max(0.95, (isThroneSpire(p.spire) ? 1.12 : 1.15) + diffRatioOffset);
      if (rawRatio < minRemoteRatio) continue;

      const hops = cost[p.id];
      if (hops >= 90) continue;
      let blocked = false;
      for (let i = prev[p.id]; i >= 0 && i !== curProv.id; i = prev[i]) {
        if (helpers.getProvinceDefensePower(state, i, nationId) * minRemoteRatio > armyPower) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      const cappedRatio = Math.min(2.2, rawRatio);
      let sc = 140 + cappedRatio * 18 - hops * 21 + (p.poi ? 68 : 0) +
        Math.min(36, p.goldIncome * .25 + p.ironIncome);
      const pAscending = Boolean(
        p.ownerId &&
        state.nations[p.ownerId]?.ascensionCountdown !== null &&
        state.nations[p.ownerId]?.ascensionCountdown !== undefined
      );
      if (isThroneSpire(p.spire)) {
        sc += state.turn < 5 ? 30 : 260;
        if (p.throneClaimedBy && p.throneClaimedBy !== nationId) sc += 120;
        if (pAscending) sc += 350;
      } else if (p.ownerId && state.nations[p.ownerId]?.capitalProvinceId === p.id) {
        sc += 180;
      } else if (isFortSpire(p.spire)) {
        sc += 75;
      } else if (!p.ownerId) {
        sc += state.turn <= 8 ? 35 : 10;
      } else if (p.ownerId === leadingRivalId) {
        sc += 50;
      }
      if (assignedTargets.has(p.id) && !isThroneSpire(p.spire)) sc -= 40;

      if (sc > bestRemoteScore) {
        bestRemoteScore = sc;
        bestRemoteId = p.id;
      }
    }

    if (bestRemoteId !== null) {
      helpers.setArmyStance(state, army.id, 'manual');
      helpers.setArmyMove(state, army.id, bestRemoteId);
      assignedTargets.add(bestRemoteId);
    } else {
      // Otherwise march to reinforce the strongest friendly field army so armies combine into a decisive War Host!
      const strongestAlly = sortedArmies.find(
        (other) => other.id !== army.id && other.provinceId !== army.provinceId && helpers.getArmyPower(other, nation) > armyPower
      );
      if (strongestAlly) {
        helpers.setArmyStance(state, army.id, 'manual');
        helpers.setArmyMove(state, army.id, strongestAlly.provinceId);
      } else {
        helpers.clearArmyMove(state, army.id);
        helpers.setArmyStance(state, army.id, 'guard');
      }
    }
  }
}
