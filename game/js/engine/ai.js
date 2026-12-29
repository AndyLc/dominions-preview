// Strategic & Tactical AI Controller for Thrones of Ash
// Obeys the exact same Gold, Iron, Gem, Movement, Recruitment, Ritual, and Forging rules
// as the human player — competitive, faction-flavored, and zero unfair cheating.

import { FACTIONS_BY_ID } from '../data/factions.js';
import { getUnitDef } from '../data/units.js';
import { ARTIFACTS_BY_ID } from '../data/spells.js';
import { DISCOVERIES, getLoreTroops, isUnitLocked, LORE } from '../data/discoveries.js';
import {
  acceptOffer, acceptTalk, buildCitadel, buildRoad, buildWork, raiseCapital, castStrategicRitual, claimThrone, clearArmyMove, constructStructure,
  equipArtifact, forgeArtifact, getArmyPower, getArmyTotalCount, getArtifactForgeCost,
  getAvailableArtifactsForNation, getAvailableRitualsForNation, getCitadelCost, getConstructionOptions,
  getProvinceDefensePower,
  getRecommendedRecruitBatch, getRitualCost, getTileRecruitInfo, getUnitRecruitCost, isCommanded, isFortSpire, isThroneSpire,
  mergeArmiesInProvince, queueRecruit, removeRecruitItem, setArmyFormation, setArmyMove, setArmyStance,
  setCommanderDoctrine,
} from './gameState.js';
import { bestWorks, canHoldWork, nextCapital, workRoom } from './land.js';
import { paysTrade, planRoad, roadNet } from './roads.js';
import { autoloadCommanderGems, isUnsearchedLand } from './gems.js';
import { canEnterTile, floodGrid } from './grid.js';
import { plannerStops } from './vision.js';
import { getBandPower, isThreat } from './wilds.js';

const PATH_DOCTRINE = { F: 'evocation', A: 'evocation', D: 'summon', N: 'summon', E: 'buff', W: 'buff', S: 'control' };

function pickDoctrineForCommander(cmdDef) {
  const topPath = Object.entries(cmdDef?.paths || {}).sort((a, b) => b[1] - a[1])[0]?.[0];
  return PATH_DOCTRINE[topPath] || 'balanced';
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

function manageArtifacts(state, nation, myArmies) {
  // 1. Equip any unequipped artifacts sitting in vault onto Pretender / strongest commander
  const vault = nation.artifactVault || [];
  if (vault.length > 0 && myArmies.length > 0) {
    const sortedCmds = myArmies
      .filter((a) => a.alive && a.commanderUnitId)
      .sort(
        (a, b) =>
          (b.isPretender ? 1000 : 0) +
          getArmyPower(b, nation) -
          ((a.isPretender ? 1000 : 0) + getArmyPower(a, nation))
      );

    for (const artId of [...vault]) {
      const art = ARTIFACTS_BY_ID[artId];
      if (!art) continue;
      for (const army of sortedCmds) {
        if (hasOpenSlotForArtifact(army, art)) {
          equipArtifact(state, nation.id, army.id, artId);
          break;
        }
      }
    }
  }

  // 2. Forge a new artifact if Construction >= 1 and gems are abundant
  if ((nation.research?.levels?.construction || 0) >= 1 && (nation.artifactVault?.length || 0) < 2) {
    const avail = getAvailableArtifactsForNation(state, nation.id);
    const affordable = avail.filter((art) => {
      const fc = getArtifactForgeCost(state, nation.id, art.id);
      return (nation.gems?.[fc.path] || 0) >= fc.gems + 2;
    });

    if (affordable.length > 0) {
      affordable.sort((a, b) => b.tier - a.tier);
      const topArmy = myArmies.find((a) => a.isPretender) || myArmies[0];
      const needed = affordable.find((art) => topArmy && hasOpenSlotForArtifact(topArmy, art)) || affordable[0];
      if (needed) {
        forgeArtifact(state, nation.id, needed.id);
      }
    }
  }
}

// Mages burn only the gems they carry, so stock every war host (and any mage under threat) while it is in supply.
// Runs after forging and rituals, which leaves them first call on the treasury.
function loadBattleGems(state, myArmies, threatByProv) {
  const strongestFirst = myArmies
    .filter((a) => a.alive && (a.isPretender || getArmyTotalCount(a) > 2 || threatByProv.has(a.provinceId)))
    .sort((a, b) => getArmyPower(b) - getArmyPower(a));
  for (const army of strongestFirst) {
    for (let i = -1; i < (army.subCommanders || []).length; i++) {
      autoloadCommanderGems(state, army.id, i, { keep: 1, tidy: true });
    }
  }
}

function manageStrategicRituals(state, nation, ownedProvs, myArmies, rng) {
  const rituals = getAvailableRitualsForNation(state, nation.id);
  if (!rituals || rituals.length === 0) return;

  const alreadyActiveGlobals = new Set((state.globalEnchantments || []).map((g) => g.spellId));
  const candidates = [];

  for (const sp of rituals) {
    if (sp.kind === 'global' && alreadyActiveGlobals.has(sp.id)) continue;
    const avail = nation.gems?.[sp.path] || 0;
    const reserve = sp.kind === 'global' ? 0 : 2;
    if (avail < getRitualCost(nation, sp) + reserve) continue;

    let priority = sp.tier * 10;
    if (sp.kind === 'global') priority += 50;
    else if (sp.effect === 'ritual_summon') priority += 28;
    else if (sp.effect === 'site_search_ritual') {
      const unsearched = ownedProvs.filter((p) => isUnsearchedLand(p, nation.id));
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
    const unsearched = ownedProvs.filter((p) => isUnsearchedLand(p, nation.id));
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

  castStrategicRitual(state, nation.id, chosen.id, targetProvId, null);
}

/** Queues at least `count`, or the usual batch if the nation can pay for it. */
function queueTroops(state, nation, fort, unit, count) {
  const { unique } = getUnitRecruitCost(state, nation.id, unit.id, 1);
  const limit = unique > 0 ? Math.max(1, Math.floor(((nation.uniqueResource?.amount || 0) + 6) / unique)) : Infinity;
  queueRecruit(state, fort.id, unit.id, Math.max(count, Math.min(getRecommendedRecruitBatch(unit), limit)));
}

function manageRecruitmentAndCitadels(state, nation, faction, ownedProvs, myArmies, stranded, rng) {
  const forts = ownedProvs.filter((p) => isFortSpire(p.spire));

  // 1. Build a new Citadel when treasury is healthy and territory has grown
  const citCost = getCitadelCost(state, nation.id);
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
      buildCitadel(state, candidates[0].id, nation.id);
    }
  }

  // 2. Configure standing recruitment queues at every Citadel/Capital
  const roster = faction?.roster || [];
  const troopDefs = [...roster.filter((id) => !isUnitLocked(nation, id)), ...getLoreTroops(nation, roster)].map((id) => getUnitDef(id)).filter(Boolean);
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

  for (const fort of forts) {
    const queue = fort.recruitQueue || [];
    if (queue.length === 0 || state.turn % 3 === 1) {
      while ((fort.recruitQueue || []).length > 0) {
        removeRecruitItem(state, fort.id, 0);
      }

      fort.recruitLoop = true;
      // Queue 1: Mage or War Commander if needed (one-time order — runs before repeating troops!)
      if (needCommander && (mageCmds.length > 0 || warCmds.length > 0)) {
        const cmd = mageCmds.length > 0 && rng.chance(stranded.length ? 0.3 : 0.75) ? rng.pick(mageCmds) : warCmds[0] || mageCmds[0];
        if (cmd) {
          queueRecruit(state, fort.id, cmd.id, 1, true);
          needCommander = false;
        }
      }

      // Queue 2: Reliable Frontline troops (repeating)
      const coreUnit =
        frontlinePool.length > 0
          ? frontlinePool[Math.min(frontlinePool.length - 1, Math.floor(rng.next() * frontlinePool.length))]
          : activePool[0];
      if (coreUnit) {
        const c = getUnitRecruitCost(state, nation.id, coreUnit.id, 1);
        const batch = c.unique > 0 ? Math.min(2, Math.max(1, Math.floor((curUnique + 4) / c.unique))) : c.gold <= 14 ? 5 : c.gold <= 24 ? 3 : 2;
        queueTroops(state, nation, fort, coreUnit, batch);
      }

      // Queue 3: Elite / Sacred / Ranged / Monster support (repeating)
      const supportUnit = elitePool.length > 0 ? rng.pick(elitePool) : coreUnit;
      if (supportUnit && supportUnit.id !== coreUnit?.id) {
        const c = getUnitRecruitCost(state, nation.id, supportUnit.id, 1);
        const batch = c.unique > 0 ? 1 : c.gold >= 45 ? 1 : c.gold >= 25 ? 2 : 3;
        queueTroops(state, nation, fort, supportUnit, batch);
      }
    }
  }
}

/** Hosts standing on a held site take on the people who live there. */
function recruitLocals(state, nation, armies, rng) {
  for (const army of armies) {
    if (nation.gold < LOCALS_FUND) return;
    const tile = state.map.provinces[army.provinceId];
    if (!isCommanded(army) || tile?.ownerId !== nation.id || isFortSpire(tile.spire) || tile.recruitQueue?.length) continue;
    const { canRecruit, units } = getTileRecruitInfo(state, tile.id, nation.id);
    const troops = canRecruit ? units.map(getUnitDef).filter((u) => !u.isCommander && !(u.costUnique > 0)) : [];
    if (!troops.length) continue;
    const pick = rng.pick(troops.slice(0, 3));
    queueRecruit(state, tile.id, pick.id, getRecommendedRecruitBatch(pick), true);
  }
}

/** A workshop for soldiers this realm knows how to raise but not how to arm. */
function buildWorkshop(state, nation, forts, armies) {
  if (state.turn < 6 || nation.gold < WORKSHOP_FUND) return;
  const shop = getConstructionOptions(nation).find((c) => c.id.startsWith('lore_'));
  if (!shop) return;
  for (const fort of forts) {
    const builder = armies.find((a) => a.provinceId === fort.id && isCommanded(a));
    if (builder && constructStructure(state, builder.id, shop.id, fort.id).ok) return;
  }
}

/** Power of the strongest enemy force standing on any one tile beside this one. */
function getAdjacentEnemyThreat(state, prov, nationId) {
  return Math.max(0, ...prov.neighbors.map((nId) => state.armies
    .filter((a) => a.alive && a.nationId !== nationId && a.provinceId === nId)
    .reduce((sum, a) => sum + getArmyPower(a, state.nations[a.nationId]), 0)));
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
  return army.isPretender || [army.commanderUnitId, ...(army.subCommanders || []).map((sub) => sub.unitId)]
    .some((id) => Object.values(getUnitDef(id)?.paths || {}).some((v) => v >= 2));
}

const isSoloMage = (army) =>
  !army.isPretender && getArmyTotalCount(army) <= 2 && Object.keys(getUnitDef(army.commanderUnitId)?.paths || {}).length > 0;

/** How much more a site is worth for teaching something this realm doesn't know. */
function newKnowledge(nation, tile) {
  const found = DISCOVERIES[tile.poi];
  return found && ((found.lore && nation.lore && !nation.lore.includes(found.lore)) || (found.spellbook && !tile.bookRead)) ? 60 : 0;
}

/** The visitor this court wants most among those it can pay. One it could do without must leave gold for soldiers. */
function pickOffer(nation, roster) {
  const worth = (o) => {
    if (o.lore) return (LORE[o.lore].units || []).some((id) => roster.includes(id)) ? 3 : 1;
    return o.kind === 'mage' && Object.keys(getUnitDef(o.unitId)?.paths || {}).some((p) => !nation.research?.known?.[p]) ? 2 : 1;
  };
  return (nation.offers || []).map((o) => ({ o, worth: worth(o) }))
    .filter((c) => nation.gold >= c.o.gold + (c.worth > 1 ? 30 : 120))
    .sort((a, b) => b.worth - a.worth || a.o.gold - b.o.gold)[0]?.o;
}

const isAscending = (nation) => nation?.ascensionCountdown != null;

/** Leaderless troops in at least this number are worth sending a commander for. */
const STRANDED = 8;
/** Peasants and clansmen run before an army does, so guards fall to a slightly weaker host. */
const GUARD_RATIO = 0.95;
const LOCALS_FUND = 130;
const WORKSHOP_FUND = 340;
const LIBRARY_FUND = 310; // a Library, with enough left to go on mustering

/** Raise the capital and put buildings where the land pays best. Early on, troops come first. */
function manageLand(state, nation) {
  if (state.turn < 3) return;
  const seat = state.map.provinces[nation.capitalProvinceId], spare = 70 + Math.min(130, state.turn * 8);
  const next = seat?.ownerId === nation.id && nextCapital(seat);
  if (next && nation.gold >= next.gold + spare && nation.iron >= next.iron) raiseCapital(state, nation.id);
  // Places that raiders have been through, or that pay well, get a wall of stakes.
  if (state.turn >= 7 && nation.gold >= 60 + spare * 1.5 && nation.iron >= 10) {
    const rich = state.map.provinces.filter((p) => p.ownerId === nation.id && p.poi && p.id !== seat?.id && canHoldWork(state, p) && !['hamlet', 'village', 'town'].includes(p.poi))
      .sort((a, b) => (b.sackedAt || 0) - (a.sackedAt || 0) || (b.goldIncome + b.ironIncome) - (a.goldIncome + a.ironIncome) || a.id - b.id)[0];
    if (rich) buildWork(state, rich.id, 'palisade', nation.id);
  }
  // A road to a place that will pay for it, one at a time and only from money to spare.
  if (state.turn >= 6 && nation.gold >= 40 + spare * 1.4 && !state.roadWorks?.some((r) => r.nationId === nation.id)) {
    const net = roadNet(state, nation.id);
    const roads = state.map.provinces.filter((p) => p.ownerId === nation.id && !net.has(p.id) && paysTrade(state, p))
      .map((tile) => ({ tile, road: planRoad(state, tile.id, nation.id) })).filter((r) => r.road && r.road.gold <= 90 && nation.gold >= r.road.gold + spare).sort((a, b) => a.road.gold - b.road.gold || a.tile.id - b.tile.id);
    if (roads.length) buildRoad(state, roads[0].tile.id, nation.id);
  }
  const { room, used } = workRoom(state, nation.id);
  if (used >= room) return;
  const best = bestWorks(state, nation.id, 1)[0];
  if (best && nation.gold >= best.work.gold + spare * .6 && nation.iron >= best.work.iron) buildWork(state, best.tile.id, best.work.id, nation.id);
}

export function runAiTurn(state, nationId, rng) {
  const nation = state.nations[nationId];
  if (!nation || !nation.alive || nation.isPlayer) return;
  marches = { floods: new Map(), stops: null };
  const faction = FACTIONS_BY_ID[nation.factionId];

  const ownedProvs = state.map.provinces.filter((p) => p.ownerId === nationId);
  const offer = pickOffer(nation, faction?.roster || []);
  if (offer) acceptOffer(state, nationId, offer.id);
  const talk = nation.talks?.find((t) => t.kind === 'join' && nation.gold >= t.gold + 40);
  if (talk) acceptTalk(state, nationId, talk.id);
  const myInitialArmies = state.armies.filter((a) => a.alive && a.nationId === nationId);

  // 0. Landless AI nations with surviving armies MUST aggressively retake a province instead of going dormant!
  if (ownedProvs.length === 0) {
    for (const army of myInitialArmies.filter(isCommanded)) {
      const curProv = state.map.provinces[army.provinceId];
      if (!curProv) continue;
      const armyPower = getArmyPower(army, nation);
      let bestId = null;
      let bestScore = -Infinity;

      // Prefer weakest adjacent province first
      for (const nId of curProv.neighbors || []) {
        const np = state.map.provinces[nId];
        if (!np || np.ownerId === nationId || np.frozen) continue;
        const defPow = getProvinceDefensePower(state, nId, nationId);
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
              getProvinceDefensePower(state, a.id, nationId) -
              getProvinceDefensePower(state, b.id, nationId)
          );
        if (allWeak.length > 0) bestId = allWeak[0].id;
      }
      if (bestId !== null) {
        setArmyStance(state, army.id, 'manual');
        setArmyMove(state, army.id, bestId);
      }
    }
    return;
  }

  const difficulty = state.difficulty || 'standard';
  const diffRatioOffset = difficulty === 'casual' ? 0.15 : difficulty === 'ruthless' ? -0.08 : 0;

  // 1. Merge splinter armies occupying the same province into cohesive War Hosts
  // NEVER swallow designated site-searching / specialist solo mages into combat stacks!
  const unsearchedOwnedCount = ownedProvs.filter((p) => isUnsearchedLand(p, nationId)).length;
  const armiesByProv = new Map();
  for (const a of myInitialArmies) {
    if (!armiesByProv.has(a.provinceId)) armiesByProv.set(a.provinceId, []);
    armiesByProv.get(a.provinceId).push(a);
  }
  let drafted = null; // a mage called up to lead troops that have nobody else
  const isProtectedSiteMage = (a) => {
    if (a.isPretender || a.id === drafted) return false;
    if (a.stance === 'auto_search' || a.stance === 'site_search') return true;
    return isSoloMage(a) && (unsearchedOwnedCount > 0 || a.stance === 'hold');
  };
  for (const [provId, list] of armiesByProv.entries()) {
    if (list.length < 2) continue;
    drafted = null;
    const idle = list.filter((a) => !isCommanded(a)).reduce((n, a) => n + getArmyTotalCount(a), 0);
    const led = list.filter(isCommanded);
    if (idle >= STRANDED && led.every(isProtectedSiteMage)) drafted = led[0]?.id ?? null;
    const protectedMageIds = new Set(list.filter(isProtectedSiteMage).map((a) => a.id));
    const mergeable = list.filter((a) => !protectedMageIds.has(a.id));
    if (mergeable.length < 2) continue;
    const combatStacks = mergeable.filter((a) => !isSoloMage(a));
    // Merge if 2+ combat stacks share a province, OR mid-game (Turn 7+) when combining non-protected mages into a War Host
    if (combatStacks.length >= 2 || drafted || (state.turn >= 7 && unsearchedOwnedCount === 0 && mergeable.length >= 2)) {
      const mergeOpts = { excludeArmyIds: protectedMageIds, preserveSpecialists: !drafted };
      mergeArmiesInProvince(state, provId, nationId, mergeOpts);
    }
  }

  const everyone = state.armies.filter((a) => a.alive && a.nationId === nationId);
  const myArmies = everyone.filter(isCommanded);
  // Troops without a commander hold their ground until one arrives.
  const stranded = everyone.filter((a) => !isCommanded(a) && getArmyTotalCount(a) >= STRANDED)
    .sort((a, b) => getArmyPower(b, nation) - getArmyPower(a, nation));

  // 3. Artifacts, Strategic Rituals, Recruitment & Citadels
  manageArtifacts(state, nation, myArmies);
  manageStrategicRituals(state, nation, ownedProvs, myArmies, rng);
  manageLand(state, nation);
  buildWorkshop(state, nation, ownedProvs.filter((p) => isFortSpire(p.spire)), myArmies);
  manageRecruitmentAndCitadels(state, nation, faction, ownedProvs, myArmies, stranded, rng);
  recruitLocals(state, nation, myArmies, rng);

  // 4. Identify Proportional Garrison Needs (NEVER freeze ALL armies when one enemy is adjacent!)
  const threatByProv = new Map(); // provId -> strongest adjacent enemy power
  for (const p of ownedProvs) {
    if (p.id !== nation.capitalProvinceId && !isThroneSpire(p.spire) && !isFortSpire(p.spire)) continue;
    const threat = getAdjacentEnemyThreat(state, p, nationId);
    if (threat > 0) threatByProv.set(p.id, threat);
  }

  loadBattleGems(state, myArmies, threatByProv);

  // Track which armies are locked to garrison duty (prefer smallest sufficient force, keep strong strike stacks free!)
  const garrisonArmyIds = new Set();
  for (const [provId, threat] of threatByProv) {
    // Need ~1.1x the adjacent enemy threat (slightly less behind intact fortress walls)
    const neededPow = Math.round(threat * 1.1 * (state.map.provinces[provId].fortHp > 0 ? 0.85 : 1.0));
    const locals = myArmies
      .filter((a) => a.provinceId === provId && getArmyTotalCount(a) >= 2)
      .sort((a, b) => getArmyPower(a, nation) - getArmyPower(b, nation));
    if (locals.length === 0) continue;

    // If our strongest stack here can decisively CRUSH the adjacent threat on counterattack, DON'T freeze it!
    const strongest = locals[locals.length - 1];
    if (locals.length === 1 && getArmyPower(strongest, nation) >= threat * 1.35) {
      continue; // Let it counterattack or invade instead of sitting passively!
    }

    // Reserve at most enough weaker armies to cover ~1.1x threat, ALWAYS leaving at least 1 surplus army free if locals.length >= 2!
    let covered = 0;
    const maxToLock = Math.max(1, locals.length - 1);
    for (let i = 0; i < locals.length && i < maxToLock && covered < neededPow; i++) {
      // Never lock our Pretender into passive garrison when we have other troops or can counterattack!
      if (locals[i].isPretender && locals.length > 1) continue;
      garrisonArmyIds.add(locals[i].id);
      covered += getArmyPower(locals[i], nation);
    }
  }

  // 5. Order a claim on an owned throne, or dispatch a claimant.
  const unclaimedOwnedThrones = ownedProvs.filter(
    (p) => isThroneSpire(p.spire) && p.throneClaimedBy !== nationId
  );
  const assignedArmyIds = new Set();
  for (const troops of stranded) {
    const [leader] = myArmies
      .filter((a) => !a.isPretender && !assignedArmyIds.has(a.id) && a.provinceId !== troops.provinceId && getArmyTotalCount(a) <= 2)
      .map((a) => ({ a, hops: getHopsBetween(state, a.provinceId, troops.provinceId, nationId) }))
      .filter((x) => x.hops <= 12)
      .sort((x, y) => x.hops - y.hops);
    if (!leader) continue;
    setArmyStance(state, leader.a.id, 'manual');
    setArmyMove(state, leader.a.id, troops.provinceId);
    assignedArmyIds.add(leader.a.id);
  }
  for (const tp of unclaimedOwnedThrones) {
    const standing = myArmies.find((a) => a.provinceId === tp.id);
    if (standing) {
      claimThrone(state, tp.id, standing.id);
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
        setArmyStance(state, claimant.id, 'manual');
        setArmyMove(state, claimant.id, tp.id);
        assignedArmyIds.add(claimant.id);
      }
    }
  }

  // 6. Mid/Late-Game Coordinated Multi-Army Convergence on Heavily Guarded Thrones & Rival Capitals (Turn 8+)!
  const assignedTargets = new Set(), prizes = new Set((state.wilds?.prizes || []).map((p) => p.tileId));
  const freeCombatArmies = myArmies.filter((a) =>
    !assignedArmyIds.has(a.id) && !garrisonArmyIds.has(a.id) && !isSoloMage(a) && getArmyPower(a, nation) >= 110);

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
        const defPow = getProvinceDefensePower(state, p.id, nationId);
        // Find our combat armies sorted by hops to this objective
        const near = freeCombatArmies
          .map((a) => ({
            army: a,
            hops: getHopsBetween(state, a.provinceId, p.id, nationId),
            pow: getArmyPower(a, nation),
          }))
          .filter((e) => e.hops <= 4)
          .sort((a, b) => a.hops - b.hops || b.pow - a.pow);

        const maxSingle = near.length > 0 ? Math.max(...near.map((e) => e.pow)) : 0;
        const combined = near.slice(0, 3).reduce((s, e) => s + e.pow, 0);
        const priority =
          (isThroneSpire(p.spire) ? 500 : 260) +
          (p.throneClaimedBy && p.throneClaimedBy !== nationId ? 150 : 0) +
          (isThroneSpire(p.spire) && isAscending(state.nations[p.ownerId]) ? 350 : 0) -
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
            setArmyStance(state, e.army.id, 'manual');
            setArmyMove(state, e.army.id, obj.prov.id);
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
              setArmyStance(state, e.army.id, 'manual');
              if (e.army.provinceId !== stagingProv.id) {
                setArmyMove(state, e.army.id, stagingProv.id);
              } else {
                clearArmyMove(state, e.army.id);
                setArmyStance(state, e.army.id, 'guard');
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
    .sort((a, b) => getArmyPower(b, nation) - getArmyPower(a, nation));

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

  // Half the lone mages search for sites, and the rest study.
  const scholars = sortedArmies.filter(isSoloMage)
    .sort((a, b) => (b.stance === 'auto_search') - (a.stance === 'auto_search'));
  const searchers = new Set(scholars.slice(0, Math.ceil(scholars.length / 2)).map((a) => a.id));

  for (const army of sortedArmies) {
    const curProv = state.map.provinces[army.provinceId];
    if (!curProv) continue;

    // Update formation & mage doctrine
    const cmdDef = getUnitDef(army.commanderUnitId);
    setArmyFormation(state, army.id, pickFormationForArmy(army));
    setCommanderDoctrine(
      state,
      army.id,
      pickDoctrineForCommander(cmdDef),
      army.customScript || [],
      Math.min(6, Math.max(2, Math.floor(state.turn / 3) + 2))
    );

    if (assignedArmyIds.has(army.id)) continue;

    const armyPower = getArmyPower(army, nation);

    // 7a. Solo mages search for magic sites, then settle where they study best
    if (isSoloMage(army)) {
      const canBuild = isFortSpire(curProv.spire) && curProv.ownerId === nationId && !curProv.library &&
        state.turn >= 8 && nation.gold >= LIBRARY_FUND;
      if (canBuild && constructStructure(state, army.id, 'library', curProv.id)?.ok !== false) continue;
      if (unsearchedOwnedCount > 0 && searchers.has(army.id)) {
        setArmyStance(state, army.id, 'auto_search');
        continue;
      }
      const away = (p) => Math.abs(p.x - curProv.x) + Math.abs(p.y - curProv.y);
      const study = ownedProvs.filter((p) => isFortSpire(p.spire))
        .sort((a, b) => Boolean(b.library) - Boolean(a.library) || away(a) - away(b))[0];
      if (!study || study.id === curProv.id) {
        setArmyStance(state, army.id, 'hold');
      } else {
        setArmyStance(state, army.id, 'manual');
        setArmyMove(state, army.id, study.id);
      }
      continue;
    }

    // 7b. Hold proportional garrison if this specific army was assigned to garrison duty
    if (garrisonArmyIds.has(army.id)) {
      clearArmyMove(state, army.id);
      setArmyStance(state, army.id, 'guard');
      continue;
    }

    // 7c. Tiny freshly raised army at a Citadel: wait briefly to bulk up (unless already Turn 18+ or can grab weak neutral)
    if (!army.isPretender && armyPower < 115 && isFortSpire(curProv.spire) && state.turn < 18) {
      clearArmyMove(state, army.id);
      setArmyStance(state, army.id, 'guard');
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
        setArmyStance(state, army.id, 'manual');
        setArmyMove(state, army.id, prey.id);
        continue;
      }
    }

    // 7d. Score adjacent hostile/independent targets with CAPPED power-ratio & +500 Throne priority!
    let bestTargetId = null;
    let bestScore = -Infinity;

    for (const nId of curProv.neighbors || []) {
      const target = state.map.provinces[nId];
      if (!target || target.ownerId === nationId || target.frozen) continue;

      const defPower = getProvinceDefensePower(state, nId, nationId);
      const rawRatio = armyPower / Math.max(1, defPower);
      const baseMinRatio =
        isThroneSpire(target.spire)
          ? 1.1
          : !target.ownerId
          ? GUARD_RATIO
          : state.turn >= 12
          ? 1.12
          : 1.18;
      const minRatio = Math.max(0.85, baseMinRatio + diffRatioOffset);
      if (rawRatio < minRatio) continue;

      // CAP power ratio at 2.2 so empty 0-garrison provinces NEVER outweigh Thrones or rival Capitals!
      const cappedRatio = Math.min(2.2, rawRatio);
      let score = cappedRatio * 24 + target.goldIncome * 0.14 + target.ironIncome * 0.35;

      if (isThroneSpire(target.spire)) {
        score += 500;
        if (target.throneClaimedBy && target.throneClaimedBy !== nationId) score += 140;
        if (isAscending(state.nations[target.ownerId])) score += 350;
      }
      if (!target.ownerId) {
        score += state.turn <= 6 ? 35 : 8;
      } else {
        score += state.turn >= 5 ? 55 : 15;
        if (target.ownerId === leadingRivalId) score += 45;
        if (state.nations[target.ownerId]?.capitalProvinceId === target.id) score += 160;
      }
      if (target.spire === 'ancient_tower') score += 28;
      if (target.poi) score += 60 + newKnowledge(nation, target);
      if (prizes.has(nId)) score += 45;
      if (isFortSpire(target.spire)) score += 75;
      if (assignedTargets.has(nId) && !isThroneSpire(target.spire)) score -= 45;

      score += rng.range(-5, 5);

      if (score > bestScore) {
        bestScore = score;
        bestTargetId = nId;
      }
    }

    if (bestTargetId !== null && (state.map.provinces[bestTargetId].poi || prizes.has(bestTargetId) || bestScore >= 145)) {
      setArmyStance(state, army.id, 'manual');
      setArmyMove(state, army.id, bestTargetId);
      assignedTargets.add(bestTargetId);
      continue;
    }

    // Score a whole frontier with one weighted search per host, not one per candidate.
    const { cost, prev } = floodGrid(state.map, curProv.id);
    let bestRemoteId = null;
    let bestRemoteScore = -Infinity;
    for (const p of state.map.provinces) {
      if (!p.passable || p.ownerId === nationId || (!p.poi && cost[p.id] > (prizes.has(p.id) ? 7 : 4))) continue;
      const defPower = getProvinceDefensePower(state, p.id, nationId);
      const rawRatio = armyPower / Math.max(1, defPower);
      const minRemoteRatio = Math.max(0.85, (isThroneSpire(p.spire) ? 1.12 : p.ownerId ? 1.15 : GUARD_RATIO) + diffRatioOffset);
      if (rawRatio < minRemoteRatio) continue;

      const hops = cost[p.id];
      if (hops >= 90) continue;
      let blocked = false;
      for (let i = prev[p.id]; i >= 0 && i !== curProv.id; i = prev[i]) {
        if (getProvinceDefensePower(state, i, nationId) * minRemoteRatio > armyPower) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      const cappedRatio = Math.min(2.2, rawRatio);
      let sc = 140 + cappedRatio * 18 - hops * 21 + (p.poi ? 68 + newKnowledge(nation, p) : 0) +
        Math.min(36, p.goldIncome * .25 + p.ironIncome) + (prizes.has(p.id) ? 70 : 0);
      if (isThroneSpire(p.spire)) {
        sc += state.turn < 5 ? 30 : 260;
        if (p.throneClaimedBy && p.throneClaimedBy !== nationId) sc += 120;
        if (isAscending(state.nations[p.ownerId])) sc += 350;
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
      setArmyStance(state, army.id, 'manual');
      setArmyMove(state, army.id, bestRemoteId);
      assignedTargets.add(bestRemoteId);
    } else {
      // Otherwise march to reinforce the strongest friendly field army so armies combine into a decisive War Host!
      const strongestAlly = sortedArmies.find(
        (other) => other.id !== army.id && other.provinceId !== army.provinceId && getArmyPower(other, nation) > armyPower
      );
      if (strongestAlly) {
        setArmyStance(state, army.id, 'manual');
        setArmyMove(state, army.id, strongestAlly.provinceId);
      } else {
        clearArmyMove(state, army.id);
        setArmyStance(state, army.id, 'guard');
      }
    }
  }
}
