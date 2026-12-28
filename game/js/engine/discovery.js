// What a realm gains by taking places: lore, spellbooks, the land around them and the people living there.
import { FACTIONS } from '../data/factions.js';
import { MAGIC_PATHS, PATH_LIST, POI_TYPES } from '../data/constants.js';
import { AQUEDUCT_RANGE, DISCOVERIES, getUnitLore, hasLore, LEYLINE_RANGE, LORE, nestBeast } from '../data/discoveries.js';
import { describePeople } from '../data/independents.js';
import { getUnitDef } from '../data/units.js';
import { SeededRNG } from '../rng.js';
import { tileAt } from './grid.js';

const SPELLBOOK_POINTS = 60;
const GROWTH = { hamlet: 'village', village: 'town' };
const GROWTH_TURNS = 8;
const WIDE_SITES = new Set(['city', 'town', 'border_keep']);

export const isSite = (tile) => Boolean(tile.poi || tile.spire || tile.folk);

export function tilesWithin(map, tile, radius) {
  const out = [];
  for (let row = tile.row - radius; row <= tile.row + radius; row++) {
    for (let col = tile.col - radius; col <= tile.col + radius; col++) {
      const t = tileAt(map, col, row);
      if (t && t !== tile) out.push(t);
    }
  }
  return out;
}

const gap = (a, b) => Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row));

// ---------------------------------------------------------------------------
// Lore
// ---------------------------------------------------------------------------

/** Units of this realm's own castles that a piece of lore opens up. */
export function unlockedBy(faction, loreId) {
  const own = (faction?.roster || []).filter((id) => getUnitLore(id) === loreId);
  return own.length ? own : [LORE[loreId]?.basic].filter(Boolean);
}

/** Saves from before lore existed have no `lore` list and keep every unit they had. */
export function learnLore(state, nation, id, source, provinceId, addEvent) {
  if (!nation.lore || !LORE[id] || hasLore(nation, id)) return false;
  nation.lore.push(id);
  const units = unlockedBy(FACTIONS.find((f) => f.id === nation.factionId), id).map((u) => getUnitDef(u).name);
  addEvent(state, 'research', `${nation.name} learns ${LORE[id].name} from ${source}. ${LORE[id].effect}${units.length ? ` Castles can now raise ${units.join(' and ')}.` : ''}`,
    { nationId: nation.id, provinceId, found: true });
  return true;
}

/** A book of magic: an element this realm does not know, or a head start in one it does. */
function readSpellbook(state, tile, nation, addEvent) {
  const { known, progress } = nation.research;
  const rng = new SeededRNG((state.seed ^ Math.imul(tile.id + 1, 2654435761)) >>> 0);
  const unknown = PATH_LIST.filter((p) => !known[p]);
  const path = rng.pick(unknown.length ? unknown : PATH_LIST);
  known[path] = true;
  progress[path] = (progress[path] || 0) + SPELLBOOK_POINTS;
  addEvent(state, 'research', unknown.length
    ? `A spellbook found at ${tile.name} opens ${MAGIC_PATHS[path].name} magic to ${nation.name}.`
    : `Books found at ${tile.name} advance ${MAGIC_PATHS[path].name} magic.`, { nationId: nation.id, provinceId: tile.id, found: true });
}

/** Called each time a nation takes a site. */
export function learnFromSite(state, tile, nation, addEvent) {
  const found = DISCOVERIES[tile.poi];
  if (!found) return;
  if (found.lore) learnLore(state, nation, found.lore, tile.name, tile.id, addEvent);
  if (found.spellbook && !tile.bookRead && nation.research?.known) {
    tile.bookRead = true;
    readSpellbook(state, tile, nation, addEvent);
  }
}

// ---------------------------------------------------------------------------
// Land around a site
// ---------------------------------------------------------------------------

/** Unguarded open land goes with the site it lies next to. Returns the tiles that changed hands. */
export function claimHinterland(state, tile, nation, loserId = null) {
  if (!isSite(tile)) return [];
  const { map } = state;
  const radius = tile.spire || WIDE_SITES.has(tile.poi) ? 2 : 1;
  const held = new Set([
    ...state.armies.filter((a) => a.alive && a.nationId !== nation.id),
    ...(state.warbands || []).filter((b) => b.alive),
  ].map((x) => x.provinceId));
  const homes = new Set((state.wilds?.lairs || []).filter((l) => !l.cleared).map((l) => l.id));
  const taken = [];
  for (const t of tilesWithin(map, tile, radius)) {
    if (!t.passable || t.structureAnchorId != null || isSite(t) || t.garrison?.length || t.militia?.length || held.has(t.id) || homes.has(t.id)) continue;
    if (t.ownerId === nation.id || (t.ownerId && t.ownerId !== loserId)) continue;
    // A loser keeps the fields beside another of its places.
    if (t.ownerId && tilesWithin(map, t, 1).some((n) => n !== tile && n.ownerId === loserId && isSite(n))) continue;
    t.ownerId = nation.id;
    t.people = null;
    taken.push(t);
  }
  return taken;
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

const troopsOf = new Map();

/** The two commonest kinds of soldier among a people. */
export function peopleTroops(peopleId) {
  if (!troopsOf.has(peopleId)) {
    const who = describePeople(peopleId);
    const share = new Map();
    for (const mix of who?.mixes || (who?.mix ? [who.mix] : [])) {
      for (const [unitId, part] of mix) share.set(unitId, (share.get(unitId) || 0) + part);
    }
    troopsOf.set(peopleId, [...share]
      .filter(([id]) => {
        const u = getUnitDef(id);
        return u && !u.isCommander && u.costGold > 0 && u.costGold <= 160;
      })
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([id]) => id));
  }
  return troopsOf.get(peopleId);
}

/** Who a caravanserai brings: two soldiers of another realm, always the same at one place. */
function foreignTroops(tile, factionId) {
  const others = FACTIONS.filter((f) => f.id !== factionId);
  const picks = others[(tile.id * 31 + 7) % others.length].roster.filter((id) => {
    const u = getUnitDef(id);
    return u && !u.isSacred && u.role !== 'siege' && u.role !== 'monster' && !getUnitLore(id);
  });
  return [picks[1], picks[2] || picks[0]].filter(Boolean);
}

/** What can be raised at a discovery because of what it is. Null when the place has no soldiers of its own. */
export function siteTroops(tile, factionId) {
  switch (tile.poi) {
    case 'ancient_forge': return ['ind_heavy_inf', 'khaz_ironclad'];
    case 'monster_lair': return [nestBeast(tile.terrain)];
    case 'old_battlefield': return ['shroud_skeleton', 'ind_gravecaller'];
    case 'trade_post': return foreignTroops(tile, factionId);
    case 'mercenary_camp': return ['ind_crossbowman', 'ind_knight', 'ind_heavy_inf', 'ind_captain'];
    case 'observatory': return ['ind_stargazer'];
    case 'deep_gate': return ['khaz_ironclad', 'khaz_hammerer'];
    case 'sacred_grove': return ['ind_druid', 'thorn_dryad'];
    case 'blood_altar': return ['ind_diabolist', 'moloch_imp'];
    case 'siege_workshop': return ['valen_trebuchet'];
    case 'monastery': return ['ind_monk', 'ind_abbot'];
    default: return null;
  }
}

// ---------------------------------------------------------------------------
// Effects of holding a place
// ---------------------------------------------------------------------------

/** Whether this realm holds a leyline close enough to strengthen its mages on `tile`. */
export function onLeyline(state, tile, nationId) {
  return state.map.provinces.some((p) => p.poi === 'leyline' && p.ownerId === nationId && gap(p, tile) <= LEYLINE_RANGE);
}

/** A held aqueduct waters its neighbours: hamlets become villages, and villages become towns. */
export function growSettlements(state, addEvent) {
  const wells = state.map.provinces.filter((p) => p.poi === 'aqueduct' && p.ownerId);
  if (!wells.length) return;
  for (const p of state.map.provinces) {
    const next = GROWTH[p.poi];
    if (!next || !p.ownerId || !wells.some((w) => w.ownerId === p.ownerId && gap(w, p) <= AQUEDUCT_RANGE)) continue;
    p.watered = (p.watered || 0) + 1;
    if (p.watered < GROWTH_TURNS) continue;
    const from = POI_TYPES[p.poi], to = POI_TYPES[next];
    p.watered = 0;
    p.poi = next;
    p.goldIncome += to.goldBonus - from.goldBonus;
    p.ironIncome += to.ironBonus - from.ironBonus;
    p.population = Math.max(p.population || 0, to.population || 0);
    addEvent(state, 'economy', `Watered fields: ${p.name} has grown into a ${to.name.toLowerCase()}.`, { nationId: p.ownerId, provinceId: p.id });
  }
}

/** Dead enemies a won battle gives a necromancer. */
export const raisedDead = (losses) => Math.min(12, Math.floor((losses || 0) * 0.2));
