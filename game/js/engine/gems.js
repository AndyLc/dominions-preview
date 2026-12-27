// Battle gems carried by commanders, and mage searches for magic sites.
// The treasury (nation.gems) pays for rituals and forging; battle spells burn only what the caster carries.

import { MAGIC_PATHS, PATH_LIST, SITE_MAX_LEVEL, describeGems } from '../data/constants.js';
import { SPELLS } from '../data/spells.js';
import { getUnitDef } from '../data/units.js';
import {
  addEvent,
  getAvailableSpellsForArmy,
  getNationIncome,
  getPathsForCommander,
  isSecondaryStructureTile,
  resolveStructureAnchor,
} from './gameState.js';

export { describeGems };

const MAX_LOADOUT = 10;

const cleanCount = (n) => Math.max(0, Math.floor(Number(n) || 0));

/** Copies a gem map, dropping empty and invalid entries. */
export function cloneGems(gems) {
  const out = {};
  for (const p of PATH_LIST) {
    const n = cleanCount(gems?.[p]);
    if (n > 0) out[p] = n;
  }
  return out;
}

export function countGems(gems) {
  return PATH_LIST.reduce((sum, p) => sum + cleanCount(gems?.[p]), 0);
}

/** Pours every gem of `from` into `to` and empties `from`. Used whenever a commander or host is absorbed. */
export function pourGems(from, to) {
  for (const p of PATH_LIST) {
    const n = cleanCount(from?.[p]);
    if (n > 0) to[p] = cleanCount(to[p]) + n;
    if (from) delete from[p];
  }
}

// ---------------------------------------------------------------------------
// Carried gems
// ---------------------------------------------------------------------------

function findCommander(state, armyId, subIndex = -1) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army) return null;
  const isMain = subIndex === null || subIndex === undefined || subIndex < 0;
  const holder = isMain ? army : army.subCommanders?.[subIndex];
  if (!holder) return null;
  holder.gems ??= {};
  return {
    army,
    holder,
    unitId: isMain ? army.commanderUnitId : holder.unitId,
    name: holder.name || getUnitDef(holder.unitId)?.name || 'Commander',
  };
}

function commandersOf(army) {
  return [army, ...(army.subCommanders || [])];
}

export function hostCarriedGems(army) {
  const total = {};
  for (const c of commandersOf(army)) pourGems(cloneGems(c.gems), total);
  return total;
}

/** Gems of one path promised to rituals and forging queued for this End Turn. */
export function getReservedGems(state, nationId, path) {
  return (state.orders || []).reduce(
    (sum, o) => sum + (o.nationId === nationId && o.path === path ? o.gems || 0 : 0),
    0
  );
}

export function getAvailableGems(state, nationId, path) {
  return Math.max(0, cleanCount(state.nations[nationId]?.gems?.[path]) - getReservedGems(state, nationId, path));
}

function supplyProblem(state, army) {
  const prov = state.map.provinces[army.provinceId];
  if (prov?.ownerId === army.nationId) return null;
  return `Out of supply: ${prov?.name || 'this land'} is not yours. Gems move only on land you own.`;
}

export function transferGemsToCommander(state, armyId, subIndex, path, count = 1) {
  const c = findCommander(state, armyId, subIndex);
  if (!c) return { ok: false, reason: 'Commander not found.' };
  if (!MAGIC_PATHS[path]) return { ok: false, reason: 'Unknown gem type.' };
  const problem = supplyProblem(state, c.army);
  if (problem) return { ok: false, reason: problem };
  const want = cleanCount(count);
  if (!want) return { ok: false, reason: 'Nothing to load.' };
  const moved = Math.min(want, getAvailableGems(state, c.army.nationId, path));
  if (!moved) {
    const reserved = getReservedGems(state, c.army.nationId, path);
    const gem = MAGIC_PATHS[path].gemName;
    return { ok: false, reason: reserved ? `All ${gem} are reserved by queued orders.` : `No ${gem} in the treasury.` };
  }
  state.nations[c.army.nationId].gems[path] -= moved;
  c.holder.gems[path] = cleanCount(c.holder.gems[path]) + moved;
  return { ok: true, moved, name: c.name };
}

/** Returns gems of one path, or of every path with 'ALL'. */
export function transferGemsToTreasury(state, armyId, subIndex, path = 'ALL', count = Infinity) {
  const c = findCommander(state, armyId, subIndex);
  if (!c) return { ok: false, reason: 'Commander not found.' };
  const problem = supplyProblem(state, c.army);
  if (problem) return { ok: false, reason: problem };
  const treasury = state.nations[c.army.nationId].gems;
  let moved = 0;
  for (const p of path === 'ALL' ? PATH_LIST : [path]) {
    const have = cleanCount(c.holder.gems[p]);
    const n = Math.min(have, count === Infinity ? have : cleanCount(count));
    if (!n) continue;
    treasury[p] = cleanCount(treasury[p]) + n;
    if (have === n) delete c.holder.gems[p];
    else c.holder.gems[p] = have - n;
    moved += n;
  }
  if (!moved) return { ok: false, reason: `${c.name} carries no gems to return.` };
  return { ok: true, moved, name: c.name };
}

function gemSpellsFor(state, c, paths) {
  return getAvailableSpellsForArmy(state, c.army).filter(
    (sp) => sp.gemCost > 0 && (paths[sp.path] || 0) >= sp.pathLevel
  );
}

/** Battle spells within these path skills that burn gems, whether or not they are researched yet. */
const gemSpellsWithinSkill = (paths) =>
  SPELLS.filter((sp) => sp.kind === 'combat' && sp.gemCost > 0 && (paths[sp.path] || 0) >= sp.pathLevel);

/** A sensible battle load: about three castings in the best path, fewer in the others. */
function loadoutFor(spells, paths) {
  const byPath = new Map();
  for (const sp of spells) {
    const e = byPath.get(sp.path) || { cost: 0, tier: 0 };
    e.cost = Math.max(e.cost, sp.gemCost);
    e.tier = Math.max(e.tier, sp.tier || 0);
    byPath.set(sp.path, e);
  }
  const ranked = [...byPath].sort(
    ([p1, a], [p2, b]) => (paths[p2] || 0) - (paths[p1] || 0) || b.tier - a.tier || PATH_LIST.indexOf(p1) - PATH_LIST.indexOf(p2)
  );
  const out = {};
  let room = MAX_LOADOUT;
  ranked.forEach(([p, e], i) => {
    const n = Math.min(room, i ? Math.max(e.cost, Math.min(3, e.cost * 2)) : Math.max(e.cost, Math.min(6, e.cost * 3)));
    if (n < e.cost) return;
    out[p] = n;
    room -= n;
  });
  return out;
}

/**
 * Everything the UI and AI need about one commander's gems, or null if there is no such commander.
 * `castable` lists gem spells it can pay for now, `starved` those it lacks gems for. A mage with neither
 * gets `learnable`: the gem spells research would open to it, empty if its skill is too low for any.
 */
export function getCommanderGemInfo(state, armyId, subIndex = -1) {
  const c = findCommander(state, armyId, subIndex);
  if (!c) return null;
  const paths = getPathsForCommander(c.unitId, c.holder.items);
  const isMage = Object.values(paths).some((v) => v > 0);
  const spells = isMage ? gemSpellsFor(state, c, paths) : [];
  const affordable = (sp) => cleanCount(c.holder.gems[sp.path]) >= sp.gemCost;
  const problem = supplyProblem(state, c.army);
  return {
    name: c.name,
    paths,
    isMage,
    gems: cloneGems(c.holder.gems),
    total: countGems(c.holder.gems),
    keepStocked: Boolean(c.holder.keepStocked),
    castable: spells.filter(affordable),
    starved: spells.filter((sp) => !affordable(sp)),
    loadout: loadoutFor(spells, paths),
    learnable: isMage && !spells.length ? gemSpellsWithinSkill(paths) : [],
    inSupply: !problem,
    supplyReason: problem,
  };
}

/**
 * Tops one mage up to its recommended loadout. `keep` gems of each path stay in the treasury;
 * `tidy` first returns gems the loadout does not call for (used by the AI).
 */
export function autoloadCommanderGems(state, armyId, subIndex = -1, { keep = 0, tidy = false } = {}) {
  const info = getCommanderGemInfo(state, armyId, subIndex);
  if (!info) return { ok: false, reason: 'Commander not found.' };
  if (!info.inSupply) return { ok: false, reason: info.supplyReason };
  if (!Object.keys(info.loadout).length) {
    return { ok: false, reason: `${info.name} knows no battle spell that needs gems.` };
  }
  const { army } = findCommander(state, armyId, subIndex);
  if (tidy) {
    for (const p of PATH_LIST) {
      const extra = (info.gems[p] || 0) - (info.loadout[p] || 0);
      if (extra > 0) transferGemsToTreasury(state, armyId, subIndex, p, extra);
    }
  }
  const loaded = {};
  const short = {};
  for (const [p, target] of Object.entries(info.loadout)) {
    const need = target - (info.gems[p] || 0);
    if (need <= 0) continue;
    const n = Math.min(need, Math.max(0, getAvailableGems(state, army.nationId, p) - keep));
    if (n > 0 && transferGemsToCommander(state, armyId, subIndex, p, n).ok) loaded[p] = n;
    if (n < need) short[p] = need - n;
  }
  if (!countGems(loaded)) {
    return countGems(short)
      ? { ok: false, reason: `The treasury has none to spare: ${info.name} wants ${describeGems(short)}.`, short }
      : { ok: false, full: true, reason: `${info.name} already carries a full load.` };
  }
  return { ok: true, loaded, short, name: info.name };
}

export function setKeepStocked(state, armyId, subIndex, on) {
  const c = findCommander(state, armyId, subIndex);
  if (!c) return { ok: false, reason: 'Commander not found.' };
  c.holder.keepStocked = Boolean(on);
  return { ok: true, name: c.name, keepStocked: c.holder.keepStocked };
}

/** End of turn: refills every commander marked "keep stocked" that stands on its own land. */
export function restockKeptCommanders(state) {
  for (const army of state.armies) {
    if (!army.alive || supplyProblem(state, army)) continue;
    commandersOf(army).forEach((c, i) => {
      if (c.keepStocked) autoloadCommanderGems(state, army.id, i - 1);
    });
  }
}

/** Gives a starting commander gems for the strongest path it could burn them in, without charging the treasury. */
export function grantStartingGems(army, count = 3) {
  const paths = getPathsForCommander(army.commanderUnitId, army.items);
  const useful = new Set(gemSpellsWithinSkill(paths).map((sp) => sp.path));
  const best = PATH_LIST.filter((p) => useful.has(p)).sort((a, b) => paths[b] - paths[a])[0];
  if (best) army.gems[best] = cleanCount(army.gems[best]) + count;
}

// ---------------------------------------------------------------------------
// Battle settlement
// ---------------------------------------------------------------------------

function carriedByHosts(hosts) {
  const total = {};
  for (const a of hosts) if (a?.alive) pourGems(hostCarriedGems(a), total);
  return total;
}

/**
 * Takes the gems each caster burned off that caster. Call after the battle but before survivors are applied,
 * while commander indices still match. Returns what both sides still carried, for awardFallenGems.
 */
export function settleSpentGems(state, replay, hosts) {
  for (const side of [replay.attacker, replay.defender]) {
    for (const { armyId, subCommanderIndex, spent } of side.gemsByCommander || []) {
      const c = findCommander(state, armyId, subCommanderIndex);
      if (!c) continue;
      for (const [p, n] of Object.entries(spent)) {
        c.holder.gems[p] = Math.max(0, cleanCount(c.holder.gems[p]) - n);
        if (!c.holder.gems[p]) delete c.holder.gems[p];
      }
    }
  }
  return carriedByHosts(hosts);
}

/** Gems of the slain go to the victors: their strongest living host, else their treasury, else the ground. */
export function awardFallenGems(state, before, hosts, winnerHosts, winnerNationId, prov) {
  const after = carriedByHosts(hosts);
  const spoils = {};
  for (const p of PATH_LIST) {
    const n = (before[p] || 0) - (after[p] || 0);
    if (n > 0) spoils[p] = n;
  }
  if (!countGems(spoils)) return;
  const text = describeGems(spoils);
  const nation = state.nations[winnerNationId];
  if (!nation) {
    prov.fallenGems ??= {};
    pourGems(spoils, prov.fallenGems);
    return;
  }
  const host = winnerHosts.filter((a) => a.alive).sort((a, b) => (b.power || 0) - (a.power || 0))[0];
  if (host) {
    const skill = (c) => Object.values(getPathsForCommander(c.commanderUnitId || c.unitId, c.items)).reduce((s, v) => s + v, 0);
    const bearer = commandersOf(host).sort((a, b) => skill(b) - skill(a))[0];
    bearer.gems ??= {};
    pourGems(spoils, bearer.gems);
    addEvent(state, 'battle', `${bearer.name || host.name} took gems from the fallen at ${prov.name}: ${text}.`, {
      provinceId: prov.id, nationId: nation.id, armyId: host.id,
    });
  } else {
    pourGems(spoils, nation.gems);
    addEvent(state, 'battle', `${nation.name} recovered gems from the fallen at ${prov.name}: ${text}.`, {
      provinceId: prov.id, nationId: nation.id,
    });
  }
}

/** Gems lost with a host that is removed outside a battle pass to `nation`. */
export function seizeHostGems(army, nation) {
  for (const c of commandersOf(army)) if (c.gems) pourGems(c.gems, nation ? nation.gems : {});
}

export function claimFallenGems(state, prov, nation) {
  if (!countGems(prov.fallenGems)) return;
  const text = describeGems(prov.fallenGems);
  pourGems(prov.fallenGems, nation.gems);
  delete prov.fallenGems;
  addEvent(state, 'conquest', `${nation.name} recovered gems left on the field at ${prov.name}: ${text}.`, {
    provinceId: prov.id, nationId: nation.id,
  });
}

// ---------------------------------------------------------------------------
// Treasury summary
// ---------------------------------------------------------------------------

/** Per path: treasury, income with named sources, what commanders carry and what queued orders reserve. */
export function getNationGemBreakdown(state, nationId) {
  const income = getNationIncome(state, nationId);
  const out = {};
  for (const p of PATH_LIST) {
    out[p] = {
      treasury: cleanCount(state.nations[nationId]?.gems?.[p]),
      income: income.gems[p] || 0,
      sources: (income.gemSources || []).filter((s) => s.path === p),
      carried: [],
      reserved: (state.orders || [])
        .filter((o) => o.nationId === nationId && o.path === p && o.gems > 0)
        .map((o) => ({ label: o.label, amount: o.gems })),
    };
  }
  for (const army of state.armies) {
    if (!army.alive || army.nationId !== nationId) continue;
    commandersOf(army).forEach((c, i) => {
      for (const [p, n] of Object.entries(cloneGems(c.gems))) {
        out[p].carried.push({ label: c.name || getUnitDef(c.unitId)?.name || 'Commander', amount: n, armyId: army.id, subIndex: i - 1 });
      }
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Site searching
// ---------------------------------------------------------------------------

/** Normalizes search records. Before levels existed a searched path had revealed everything, so it counts as complete. */
export function ensureProvinceSearchMaps(prov) {
  if (!prov) return;
  if (!Array.isArray(prov.searchedBy)) prov.searchedBy = [];
  if (!prov.searchedPaths || typeof prov.searchedPaths !== 'object') prov.searchedPaths = {};
  for (const [nationId, rec] of Object.entries(prov.searchedPaths)) {
    if (rec && typeof rec === 'object' && !Array.isArray(rec)) continue;
    const paths = Array.isArray(rec) ? rec : rec ? PATH_LIST : [];
    prov.searchedPaths[nationId] = Object.fromEntries(paths.map((p) => [p, SITE_MAX_LEVEL]));
  }
}

/** Searches `prov` for `paths` ({ F: 2, ... }), records the depth and returns the newly found sites. */
export function searchProvince(prov, nationId, paths) {
  ensureProvinceSearchMaps(prov);
  const done = (prov.searchedPaths[nationId] ??= {});
  for (const [p, skill] of Object.entries(paths)) {
    if (skill > 0) done[p] = Math.max(done[p] || 0, Math.min(SITE_MAX_LEVEL, skill));
  }
  if (!prov.searchedBy.includes(nationId)) prov.searchedBy.push(nationId);
  const found = (prov.sites || []).filter(
    (s) => !s.discoveredBy.includes(nationId) && (paths[s.path] || 0) >= 1 && (s.level || 0) <= paths[s.path]
  );
  for (const s of found) s.discoveredBy.push(nationId);
  return found;
}

export function provinceNeedsSearchForPaths(prov, nationId, paths) {
  if (!prov || isSecondaryStructureTile(prov)) return false;
  ensureProvinceSearchMaps(prov);
  const done = prov.searchedPaths[nationId] || {};
  return Object.entries(paths).some(([p, skill]) => Math.min(SITE_MAX_LEVEL, skill) > (done[p] || 0));
}

/** True when no mage of the nation has searched this land yet and it could hold a site. */
export function isUnsearchedLand(prov, nationId) {
  return prov.passable !== false && !isSecondaryStructureTile(prov) && !(prov.searchedBy || []).includes(nationId);
}

export function describeSites(sites) {
  return sites.map((s) => `${s.name} (+${s.gemIncome || 1} ${MAGIC_PATHS[s.path].name} per turn)`).join(', ');
}

/** What a "Search for sites" order would do for this host now, and why it cannot be given if so. */
export function getSiteSearchStatus(state, armyId) {
  const army = state.armies.find((a) => a.id === armyId && a.alive);
  if (!army) return null;
  const prov = resolveStructureAnchor(state, army.provinceId) || state.map.provinces[army.provinceId];
  ensureProvinceSearchMaps(prov);
  const done = prov.searchedPaths[army.nationId] || {};
  const skills = {};
  for (const c of commandersOf(army)) {
    for (const [p, v] of Object.entries(getPathsForCommander(c.commanderUnitId || c.unitId, c.items))) {
      if (v > (skills[p] || 0)) skills[p] = v;
    }
  }
  const paths = PATH_LIST.filter((p) => skills[p] > 0).map((p) => {
    const skill = Math.min(SITE_MAX_LEVEL, skills[p]);
    return { path: p, skill, searched: done[p] || 0, needed: skill > (done[p] || 0) };
  });
  const owned = prov.ownerId === army.nationId;
  let reason = null;
  if (!paths.length) reason = 'Only mages can search for magic sites.';
  else if (!owned) reason = `${prov.name} is not yours. Take the land before searching it.`;
  else if (!paths.some((p) => p.needed)) {
    reason = paths.every((p) => p.searched >= SITE_MAX_LEVEL)
      ? 'These paths are fully searched here.'
      : 'Already searched as deep as this host can. A stronger mage may find more.';
  }
  return {
    hasMage: paths.length > 0,
    provinceName: prov.name,
    paths,
    searchedLevels: { ...done },
    canSearch: !reason,
    reason,
    ordered: army.stance === 'search_here' || army.stance === 'site_search',
    auto: army.stance === 'auto_search',
  };
}
