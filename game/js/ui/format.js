// Small text helpers shared by the campaign panels.
import { getUnitArtDataURL } from '../render/sprites.js';
import { icon } from './icons.js';
import * as GameState from '../engine/gameState.js';
import { tileSight, UNSEEN } from '../engine/vision.js';
import { UNITS } from '../data/units.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { PEOPLES } from '../data/peoples.js';
import { POI_TYPES, TERRAIN_TYPES } from '../data/constants.js';

export const troopsIn = (army) => (army?.squads || []).filter((s) => s.count > 0);

export const troopTotal = (army) => troopsIn(army).reduce((n, s) => n + s.count, 0);

export const cost = (kind, value, extra = '') =>
  `<span class="cost cost-${kind}${extra}">${icon(kind === 'iron' ? 'anvil' : 'coin', 11)}${value}</span>`;

/** Free folk have no banner of their own, so each unit wears the colour of the first people that fields it. */
const FOLK_COLOR = {};
for (const people of Object.values(PEOPLES)) {
  for (const id of [...people.mixes.flat().map(([unitId]) => unitId), ...[people.lead, people.seer].flat()]) {
    if (id) FOLK_COLOR[id] ??= people.color;
  }
}

/** Reads a banner back from markup: a colour, or the id of a faction. */
export const bannerOf = (value) => (value?.startsWith('#') ? value : FACTIONS_BY_ID[value] || null);

/** `banner` is a faction, or the bare colour of a people. */
export function unitColors(unit, banner) {
  const flag = typeof banner === 'string' ? { color: banner } : banner || FACTIONS_BY_ID[unit?.factionId];
  return [flag?.color || FOLK_COLOR[unit?.id] || '#4c6b8a', flag?.secondaryColor || '#cfb57f'];
}

export function unitArt(unit, banner, fallback = 'infantry') {
  return getUnitArtDataURL(unit?.spriteArchetype || fallback, ...unitColors(unit, banner));
}

const ROLE_ICONS = { cavalry: 'horseshoe', pike: 'sword', archer: 'target', flyer: 'arrowUp', mage: 'star', monster: 'skull' };

/** Several units of one faction can share a figure. This mark tells them apart wherever the name is not shown. */
export function unitMark(unit) {
  if (!unit) return '';
  const kin = Object.values(UNITS).filter((u) => u.factionId === unit.factionId && u.spriteArchetype === unit.spriteArchetype);
  if (kin.length < 2) return '';
  const role = (u) => (u.isCommander ? 'crown' : ROLE_ICONS[u.role] || 'shield');
  const twins = kin.filter((u) => role(u) === role(unit)).sort((a, b) => (a.costGold || 0) - (b.costGold || 0));
  const rank = twins.indexOf(unit);
  return `<span class="unit-mark" aria-hidden="true">${icon(role(unit), 10)}${rank > 0 ? '+' : ''}</span>`;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function tileDetails(tile, state = null) {
  const def = POI_TYPES[tile.poi];
  const terrain = TERRAIN_TYPES[tile.terrain] || {};
  const details = [];
  if (tile.zoneName) details.push(tile.zoneName);
  details.push(`Tile ${tile.col + 1}, ${tile.row + 1}`);
  if ((tile.structureW || 1) * (tile.structureH || 1) > 1) {
    details.push(`${tile.structureW}×${tile.structureH} Footprint`);
  }
  if (tile.isRiver || terrain.isRiver) {
    details.push('Impassable River (Flying / Amphibious)');
  } else if (terrain.requiresMountaineer || tile.terrain === 'peak' || tile.terrain === 'mountain') {
    details.push('High Peak (Flying / Mountaineer)');
  } else if (tile.isBridge || terrain.isBridge || tile.terrain === 'ford') {
    details.push(`Ford Crossing · ${tile.moveCost} MP`);
  } else if (!tile.passable && terrain.passable === false) {
    details.push('Impassable (Flying / Amphibious)');
  } else {
    details.push(`${tile.road ? 'Road · ' : ''}${tile.moveCost} MP`);
  }
  if (tile.library) details.push('Library');
  if (def?.researchBonus) details.push(`+${def.researchBonus} research`);
  if (def?.population) details.push(`${tile.population.toLocaleString()} people`);
  return `<div class="muted-note">${details.map(escapeHtml).join(' · ')}${def ? `<br>${escapeHtml(tile.looted ? 'Treasury plundered.' : def.desc)}` : ''}</div>`;
}

export function roleLabel(u) {
  if (!u) return 'Troop';
  if (u.isCommander) return u.paths && Object.keys(u.paths).length ? 'Mage' : 'Commander';
  if (u.role) {
    const r = String(u.role).replace(/_/g, ' ');
    return r.charAt(0).toUpperCase() + r.slice(1);
  }
  if ((u.range || 0) > 1) return 'Ranged';
  if ((u.prot || 0) >= 14) return 'Heavy';
  return 'Infantry';
}

const marchGoal = (army) => army.movePath?.at(-1) ?? army.targetProvinceId ?? null;

const knownTileName = (state, id) =>
  (tileSight(state, id) === UNSEEN ? 'unexplored land' : state.map?.provinces?.[id]?.name || '');

/** Names a march's goal. Open tiles share their region's name, so two goals in one region also get coordinates. */
export function goalName(state, id) {
  const name = knownTileName(state, id);
  const shared = state.armies.some((a) => {
    const other = a.alive !== false && a.nationId === state.playerNationId ? marchGoal(a) : null;
    return other != null && other !== id && knownTileName(state, other) === name;
  });
  const tile = state.map.provinces[id];
  return shared ? `${name} (${tile.col + 1}, ${tile.row + 1})` : name;
}

/** What a host is doing this turn, as one short line. `awaiting` hosts have no order yet. */
export function armyOrderStatus(state, army) {
  const quarry = army.interceptArmyId && state.armies.find((x) => x.id === army.interceptArmyId && x.alive !== false);
  if (quarry) return { text: `Pursuing ${quarry.name}`, cls: 'pursuing' };
  const order = (state.orders || []).find(
    (o) => (o.army === army.id || o.armyId === army.id) && ['sanctify_host', 'build_shrine', 'construct'].includes(o.kind)
  );
  if (order) {
    const text = order.kind === 'construct'
      ? `Building ${GameState.getConstructionQuote(state, army, order.structureKind)?.name || 'Structure'}`
      : order.kind === 'build_shrine' ? 'Building Shrine' : 'Sanctifying';
    return { text, cls: 'searching' };
  }
  const dest = marchGoal(army);
  if (dest != null) return { text: `${army.stance === 'sneak' ? 'Sneak ' : ''}→ ${goalName(state, dest)}`, cls: 'ordered' };
  const stance = {
    storm: ['Storming Fort', 'pursuing'],
    siege: ['Besieging', 'ordered'],
    hide: ['Hidden', 'searching'],
    sneak: ['Sneaking', 'searching'],
    search_here: ['Searching', 'searching'],
    auto_search: ['Auto-searching', 'searching'],
    preach: ['Preaching', 'searching'],
  }[army.stance];
  if (stance) return { text: stance[0], cls: stance[1] };
  if (GameState.isStudying(state, army)) return { text: 'Studying', cls: 'searching' };
  return { text: knownTileName(state, army.provinceId) || 'Idle', cls: 'idle', awaiting: true };
}
