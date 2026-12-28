// Passive research: every living mage teaches its realm the magic it knows, and where it stands sets the pace.
// Progress runs along two kinds of lore: the eight elements (paths) and the schools of spellcraft.

import {
  EXPERIMENT_COST,
  FACTION_RESEARCH,
  MAGIC_PATHS,
  MAX_RESEARCH_TIER,
  PATH_LIST,
  PATH_SCHOOLS,
  POI_TYPES,
  RESEARCH_PLACES,
  RESEARCH_PER_LEVEL,
  RESEARCH_SCHOOLS,
  RESEARCH_TIER_COSTS,
  SCHOOL_LIST,
  SPIRE_TYPES,
} from '../data/constants.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { SPELLS, knowsSpell } from '../data/spells.js';
import { getUnitDef } from '../data/units.js';
import { starsOf } from './veterans.js';
import {
  addEvent,
  getArtifactBonusesForItems,
  getNationActiveGlobals,
  getPathsForCommander,
  isFortSpire,
  isLoneMage,
  isSecondaryStructureTile,
  resolveStructureAnchor,
} from './gameState.js';

export const LORE_LIST = [...PATH_LIST, ...SCHOOL_LIST];
export const loreName = (key) => (MAGIC_PATHS[key] || RESEARCH_SCHOOLS[key])?.name || key;
export const isPathLore = (key) => key in MAGIC_PATHS;

export function newResearch() {
  const zero = () => Object.fromEntries(LORE_LIST.map((key) => [key, 0]));
  return { levels: zero(), progress: zero(), known: {}, focus: { path: null, school: null } };
}

export function nationKnowsSpell(nation, spell) {
  return knowsSpell(nation?.research?.levels, FACTIONS_BY_ID[nation?.factionId]?.nationalSpells, spell);
}

/** How well a tile suits study: `mult` for everything, `path` doubled again on a shrine of that element. */
export function researchPlace(state, tileId, nationId) {
  const here = state.map.provinces[tileId];
  const tile = resolveStructureAnchor(state, here) || here;
  if (!tile || tile.ownerId !== nationId) return { ...RESEARCH_PLACES.field, tile: here };
  const poi = POI_TYPES[tile.poi];
  if (tile.library && isFortSpire(tile.spire)) return { ...RESEARCH_PLACES.library, tile };
  if (poi?.researchBonus) return { ...RESEARCH_PLACES.archive, name: poi.name, tile };
  if (isFortSpire(tile.spire)) return { ...RESEARCH_PLACES.castle, tile };
  if (poi?.path) return { ...RESEARCH_PLACES.field, name: poi.name, path: poi.path, tile };
  return { ...RESEARCH_PLACES.field, tile };
}

const realmScale = (nation) => (1 + (nation.scales?.magic || 0) * 0.08) * (FACTION_RESEARCH[nation.factionId] || 1);
const pathRate = (place, path, level) => level * RESEARCH_PER_LEVEL * place.mult * (place.path === path ? RESEARCH_PLACES.shrine : 1);

/** Points a turn from someone with these `paths`, at `place`: each level counts for its element and again for its schools. */
export function studyRate(paths, place = RESEARCH_PLACES.field, nation = null) {
  return Object.entries(paths || {}).reduce((n, [p, level]) => n + pathRate(place, p, level) * 2, 0) * (nation ? realmScale(nation) : 1);
}

/** A mage alone somewhere good for study has work to do and needs no orders. */
export function isStudying(state, army) {
  if (!isLoneMage(army) || army.targetProvinceId != null) return false;
  const place = researchPlace(state, army.provinceId, army.nationId);
  return place.mult > 1 || Boolean(getPathsForCommander(army.commanderUnitId, army.items)[place.path]);
}

function listMages(state, nationId) {
  const mages = [];
  for (const army of state.armies) {
    if (!army.alive || army.nationId !== nationId) continue;
    const add = (unitId, items, index, xp) => {
      const paths = Object.entries(getPathsForCommander(unitId, items)).filter(([, level]) => level > 0);
      // Years of study count: a mage adds a point for each star.
      const study = getArtifactBonusesForItems(items).research + (paths.length ? starsOf(xp) : 0);
      if (paths.length || study) {
        mages.push({
          armyId: army.id, index, unitId, tileId: army.provinceId, study,
          name: (index < 0 && army.commanderName) || getUnitDef(unitId)?.name || army.name,
          paths: Object.fromEntries(paths),
        });
      }
    };
    add(army.commanderUnitId, army.items, -1, army.xp);
    (army.subCommanders || []).forEach((sub, i) => add(sub.unitId, sub.items, i, sub.xp));
  }
  return mages;
}

/** Elements this realm has a teacher for: a mage, a magic site or a shrine it holds. */
function taughtPaths(state, nationId, mages) {
  const taught = new Map();
  for (const m of mages) for (const p of Object.keys(m.paths)) if (!taught.has(p)) taught.set(p, m.name);
  for (const tile of state.map.provinces) {
    if (tile.ownerId !== nationId || isSecondaryStructureTile(tile)) continue;
    const poi = POI_TYPES[tile.poi];
    if (poi?.path && !taught.has(poi.path)) taught.set(poi.path, tile.name);
    for (const site of tile.sites || []) {
      if (site.discoveredBy?.includes(nationId) && !taught.has(site.path)) taught.set(site.path, site.name);
    }
  }
  return taught;
}

/** Marks newly taught elements as discovered. Returns [path, teacher] for each. */
export function discoverPaths(state, nationId) {
  const { known } = state.nations[nationId].research;
  const found = [...taughtPaths(state, nationId, listMages(state, nationId))].filter(([p]) => !known[p]);
  for (const [p] of found) known[p] = true;
  return found;
}

function defaultFocus(research, mages) {
  const { levels, known } = research;
  const open = (key) => (levels[key] || 0) < MAX_RESEARCH_TIER;
  const sum = {};
  const best = {};
  for (const m of mages) {
    for (const [p, level] of Object.entries(m.paths)) {
      sum[p] = (sum[p] || 0) + level;
      best[p] = Math.max(best[p] || 0, level);
    }
  }
  const top = (list, score) => list.filter(open).reduce((a, b) => (a == null || score(b) > score(a) ? b : a), null);
  const path = top(PATH_LIST.filter((p) => known[p]), (p) => ((sum[p] || 0) + 0.1) / (1 + (levels[p] || 0)))
    // Nothing known is left to learn, so the court starts experimenting.
    ?? PATH_LIST.find((p) => !known[p]) ?? null;
  const school = top(SCHOOL_LIST, (s) => {
    const level = levels[s] || 0;
    const useful = SPELLS.filter((sp) => sp.school === s && sp.tier > level && sp.tier <= level + 2 &&
      (best[sp.path] || 0) >= sp.pathLevel).length;
    return (useful + (s === 'construction' ? 2 : 0.1)) / (1 + level);
  });
  return { path, school };
}

/** Flat research from buildings, thrones, items and globals. It all goes to the realm's priority. */
function flatSources(state, nation, mages) {
  const out = [{ label: 'Court scholars', amount: RESEARCH_PLACES.court }];
  let forts = 0;
  for (const tile of state.map.provinces) {
    if (tile.ownerId !== nation.id || isSecondaryStructureTile(tile)) continue;
    const poi = POI_TYPES[tile.poi];
    if (poi?.researchBonus) out.push({ label: tile.name === poi.name ? poi.name : `${poi.name}, ${tile.name}`, amount: poi.researchBonus, tileId: tile.id });
    if (isFortSpire(tile.spire)) forts++;
    const throne = SPIRE_TYPES[tile.spire];
    if (throne?.isThrone && tile.throneClaimedBy === nation.id && throne.globalBless?.researchBonus) {
      out.push({ label: throne.name, amount: throne.globalBless.researchBonus, tileId: tile.id });
    }
  }
  if (forts) out.push({ label: `${forts} castle${forts === 1 ? '' : 's'}`, amount: forts * RESEARCH_PLACES.fort });
  if (getNationActiveGlobals(state, nation.id).includes('astral_nexus')) out.push({ label: 'Astral Nexus', amount: 50 });
  const study = mages.reduce((n, m) => n + m.study, 0);
  if (study) out.push({ label: 'Magic items', amount: study });
  return out;
}

/**
 * This turn's research, before it is spent.
 * `rows[key]`: { level, progress, cost, rate, turns, known, priority, from: [{ mage, amount }] };
 * `mages`: everyone who teaches, with where and how fast; `flat`: court and building sources, `court` in all;
 * `spare`: what mages would have put into lore already mastered. The priority gets `court` and `spare`.
 */
export function getLore(state, nationId) {
  const nation = state.nations[nationId];
  const research = nation.research;
  const scale = realmScale(nation);
  const mages = listMages(state, nationId);
  const auto = defaultFocus(research, mages);
  const open = (key) => key && (research.levels[key] || 0) < MAX_RESEARCH_TIER;
  const focus = {
    path: open(research.focus?.path) ? research.focus.path : auto.path,
    school: open(research.focus?.school) ? research.focus.school : auto.school,
  };
  const rows = Object.fromEntries(LORE_LIST.map((key) => {
    const level = research.levels[key] || 0;
    const known = !isPathLore(key) || Boolean(research.known[key]);
    const cost = !known ? EXPERIMENT_COST : level >= MAX_RESEARCH_TIER ? 0 : RESEARCH_TIER_COSTS[level + 1];
    return [key, { key, level, known, cost, progress: research.progress[key] || 0, rate: 0, priority: 0, turns: null, from: [] }];
  }));

  let spare = 0;
  const give = (mage, key, amount) => {
    if (!open(key) || !rows[key].known) { spare += amount; return; }
    rows[key].rate += amount;
    rows[key].from.push({ mage, amount });
  };
  for (const m of mages) {
    const place = researchPlace(state, m.tileId, nationId);
    m.place = place;
    m.amount = studyRate(m.paths, place, nation);
    for (const [p, level] of Object.entries(m.paths)) {
      const amount = pathRate(place, p, level) * scale;
      give(m, p, amount);
      for (const s of PATH_SCHOOLS[p]) give(m, s, amount / PATH_SCHOOLS[p].length);
    }
  }
  // One mage can feed a school through several of its elements.
  for (const row of Object.values(rows)) {
    const merged = new Map();
    for (const { mage, amount } of row.from) merged.set(mage, (merged.get(mage) || 0) + amount);
    row.from = [...merged].map(([mage, amount]) => ({ mage, amount })).sort((a, b) => b.amount - a.amount);
  }

  const flat = flatSources(state, nation, mages).map((s) => ({ ...s, amount: s.amount * scale }));
  const court = flat.reduce((n, s) => n + s.amount, 0);
  const targets = [focus.path, focus.school].filter(Boolean);
  for (const key of targets) {
    rows[key].priority = (court + spare) / targets.length;
    rows[key].rate += rows[key].priority;
  }
  for (const row of Object.values(rows)) {
    if (row.cost && row.rate > 0) row.turns = Math.max(1, Math.ceil((row.cost - row.progress) / row.rate - 1e-6));
  }
  const total = Object.values(rows).reduce((n, row) => n + row.rate, 0);
  return { total, rows, mages, flat, court, spare, focus, auto, scale };
}

/** Pins the realm's flat research to one element and one school. `null` hands the choice back. */
export function setResearchFocus(state, nationId, key) {
  const research = state.nations[nationId]?.research;
  if (!research || !LORE_LIST.includes(key) || (research.levels[key] || 0) >= MAX_RESEARCH_TIER) return { ok: false };
  const slot = isPathLore(key) ? 'path' : 'school';
  research.focus[slot] = research.focus[slot] === key ? null : key;
  return { ok: true };
}

function announce(state, nation, text) {
  if (nation.isPlayer) addEvent(state, 'research', text, { nationId: nation.id, provinceId: nation.capitalProvinceId });
}

/** Discovers the elements the realm now has a teacher for, and tells the player. */
export function learnFromTeachers(state, nationId) {
  const nation = state.nations[nationId];
  for (const [p, teacher] of discoverPaths(state, nationId)) {
    announce(state, nation, `${nation.name} discovers ${loreName(p)} magic from ${teacher}.`);
  }
}

/** End of turn: discovers elements, then pays every row its rate. */
export function advanceResearch(state, nationId) {
  const nation = state.nations[nationId];
  const { levels, progress, known } = nation.research;
  // Only the player is told, so nobody else needs the list.
  const spells = () => (nation.isPlayer ? SPELLS : []);
  const isKnown = (spell) => nationKnowsSpell(nation, spell);
  learnFromTeachers(state, nationId);
  for (const row of Object.values(getLore(state, nationId).rows)) {
    // Points banked before an element was discovered can already be enough for its next level.
    if (row.rate <= 0 && !(row.cost && row.progress >= row.cost)) continue;
    let points = row.progress + row.rate;
    if (!row.known) {
      if (points >= row.cost) {
        known[row.key] = true;
        points -= row.cost;
        announce(state, nation, `${nation.name} discovers ${loreName(row.key)} magic by experiment.`);
      }
    }
    while (known[row.key] || !isPathLore(row.key)) {
      const level = levels[row.key] || 0;
      if (level >= MAX_RESEARCH_TIER || points < RESEARCH_TIER_COSTS[level + 1]) break;
      points -= RESEARCH_TIER_COSTS[level + 1];
      const before = new Set(spells().filter(isKnown));
      levels[row.key] = level + 1;
      const learned = spells().filter((s) => isKnown(s) && !before.has(s)).map((s) => s.name);
      announce(state, nation, `${nation.name} reaches ${loreName(row.key)} ${level + 1}.${learned.length ? ` New spells: ${learned.join(', ')}.` : ''}`);
    }
    progress[row.key] = levels[row.key] >= MAX_RESEARCH_TIER ? 0 : Math.round(points * 10) / 10;
  }
}

/** Saves from before elements had their own progress knew only schools. */
export function upgradeResearch(state, nation) {
  const old = nation.research || {};
  if (old.known && old.focus) return;
  const fresh = newResearch();
  for (const s of SCHOOL_LIST) {
    fresh.levels[s] = old.levels?.[s] || 0;
    fresh.progress[s] = old.progress?.[s] || 0;
  }
  // Blood was a school of its own. What was learned there counts for the schools its spells are in now.
  const blood = old.levels?.blood || 0;
  if (blood) {
    fresh.known.B = true;
    for (const { path, school } of SPELLS) if (path === 'B') fresh.levels[school] = Math.max(fresh.levels[school], blood);
  }
  nation.research = fresh;
  discoverPaths(state, nation.id);
  const best = Math.max(0, ...Object.values(old.levels || {}));
  for (const p of Object.keys(fresh.known)) fresh.levels[p] = best;
}

/** Battles saved before elements had levels were fought without that bar, so their replays need it out of the way. */
export function upgradeReplayResearch(spec) {
  const levels = spec?.researchLevels;
  if (!levels || !Object.keys(levels).length || PATH_LIST.some((p) => p in levels)) return;
  for (const p of PATH_LIST) levels[p] = MAX_RESEARCH_TIER;
}
