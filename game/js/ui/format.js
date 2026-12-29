// Small text helpers shared by the campaign panels.
import { getUnitArtDataURL } from '../render/sprites.js';
import { icon } from './icons.js';
import * as GameState from '../engine/gameState.js';
import { tileMoveCost } from '../engine/grid.js';
import { tileSight, UNSEEN } from '../engine/vision.js';
import { UNITS } from '../data/units.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { PEOPLES } from '../data/peoples.js';
import { MAGIC_PATHS, POI_TYPES, TERRAIN_TYPES } from '../data/constants.js';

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
function unitColors(unit, banner) {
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

/** What an item adds, in a line. */
export function bonusText(bonuses = {}) {
  const labels = {
    att: 'attack',
    def: 'defence',
    str: 'strength',
    prot: 'armor',
    prec: 'precision',
    hp: 'HP',
    mr: 'magic resistance',
    morale: 'morale',
    regen: 'regeneration',
    ap: 'speed',
    fireRes: 'fire resistance',
    coldRes: 'cold resistance',
    shockRes: 'shock resistance',
    poisonRes: 'poison resistance',
    fear: 'Fear',
    awe: 'Awe',
    research: 'research',
    flying: 'flies',
    siege: 'damage to walls',
  };
  return Object.entries(bonuses)
    .filter(([, v]) => v)
    .flatMap(([k, v]) => k === 'pathBoost'
      ? Object.entries(v).map(([path, boost]) => `+${boost} ${MAGIC_PATHS[path].name} magic`)
      : v === true ? labels[k] || k : `${v > 0 ? '+' : ''}${v} ${labels[k] || k}`)
    .join(' · ');
}

/** What an item does in a fight, and what it adds. */
export function gearText(art) {
  const parts = [];
  if (art.weaponStats) {
    const ws = art.weaponStats;
    const typeStr = Array.isArray(ws.types)
      ? ws.types.map((t) => t.charAt(0).toUpperCase() + t.slice(1)).join('/')
      : (ws.type || 'slash').replace(/^\w/, (c) => c.toUpperCase());
    let wStr = `Dmg ${ws.dmg} ${typeStr}`;
    if (ws.range) wStr += ` · Rng ${ws.range}`;
    else wStr += ` · Len ${ws.length ?? 2}`;
    if (ws.an) wStr += ' · AN';
    else if (ws.ap) wStr += ' · AP';
    if (ws.aoe) wStr += ` · AoE ${ws.aoe}`;
    parts.push(wStr);
  }
  if (art.shieldStats) {
    const sh = art.shieldStats;
    parts.push(`Parry ${sh.parry} · Shield Prot ${sh.prot}${sh.enc ? ` · Enc +${sh.enc}` : ''}`);
  }
  if (art.armorStats) {
    const ar = art.armorStats;
    const aParts = [];
    if (ar.bodyProt) aParts.push(`Body Prot ${ar.bodyProt}`);
    if (ar.headProt) aParts.push(`Head Prot ${ar.headProt}`);
    if (ar.enc) aParts.push(`Enc ${ar.enc > 0 ? '+' : ''}${ar.enc}`);
    if (ar.defPenalty) aParts.push(`Def -${ar.defPenalty}`);
    if (aParts.length) parts.push(aParts.join(' · '));
  }
  const bonusStr = bonusText(art.bonuses);
  if (bonusStr) parts.push(bonusStr);
  return parts.join(' | ') || art.desc || '';
}

/** News about the player's own realm, told as he would tell it. */
export function ourWords(text, name) {
  return text
    .replaceAll(`${name}'s`, 'our')
    .replace(new RegExp(`^our`), 'Our')
    .replace(new RegExp(`(^|[.!] )${name} (\\w+)`, 'g'), (_, start, verb) =>
      `${start}We ${{ has: 'have', was: 'were' }[verb] || verb.replace(/^(forge|cast|claim|raise|learn|reach|discover|open|enter|batter)(?:e?s)$/, '$1')}`)
    .replaceAll(name, 'us');
}

export function tileDetails(tile) {
  const def = POI_TYPES[tile.poi];
  const terrain = TERRAIN_TYPES[tile.terrain] || {};
  const details = [];
  if (tile.zoneName) details.push(tile.zoneName);
  details.push(`Tile ${tile.col + 1}, ${tile.row + 1}`);
  if ((tile.structureW || 1) * (tile.structureH || 1) > 1) {
    details.push(`${tile.structureW}×${tile.structureH} Footprint`);
  }
  if (tile.frozen) {
    details.push(`Ice · ${tileMoveCost(tile)} MP`);
  } else if (tile.isRiver || terrain.isRiver) {
    details.push('Impassable River (Flying / Amphibious)');
  } else if (tile.terrain === 'peak') {
    details.push('High Peak (Flying / Mountaineer)');
  } else if (tile.isBridge || terrain.isBridge || tile.terrain === 'ford') {
    details.push(`Ford Crossing · ${tile.moveCost} MP`);
  } else if (!tile.passable && terrain.passable === false) {
    details.push('Impassable (Flying / Amphibious)');
  } else {
    details.push(`${tile.road ? 'Road · ' : tile.snow ? 'Snow · ' : ''}${tileMoveCost(tile)} MP`);
  }
  if (tile.library) details.push('Library');
  if (def?.researchBonus) details.push(`+${def.researchBonus} research`);
  return `<div class="muted-note">${details.map(escapeHtml).join(' · ')}${def ? `<br>${escapeHtml(tile.looted ? 'Treasury plundered.' : def.desc)}` : ''}</div>`;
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
