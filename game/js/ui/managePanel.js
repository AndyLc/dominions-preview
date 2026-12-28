// The realm at a glance: every holding with its income and training, and every commander.
import { capitalTitle } from '../data/buildings.js';
import * as GameState from '../engine/gameState.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { MAGIC_PATHS, POI_TYPES } from '../data/constants.js';
import { getUnitDef } from '../data/units.js';
import { getPoiPortrait } from '../render/poiPortraits.js';
import { getUnitArtDataURL } from '../render/sprites.js';
import { armyOrderStatus, escapeHtml } from './format.js';
import { icon, pathIcon } from './icons.js';

const signed = (n) => (n < 0 ? `−${Math.abs(n)}` : `+${n}`);
const money = (kind, n) => (n
  ? `<span class="cost cost-${kind}">${icon(kind === 'iron' ? 'anvil' : 'coin', 12)}${signed(n)}</span>`
  : '<span class="dim">–</span>');

function gemsOf(tile, nationId) {
  const gems = {};
  const poi = POI_TYPES[tile.poi];
  if (poi?.gemYield && (!poi.isThrone || tile.throneClaimedBy === nationId)) Object.assign(gems, poi.gemYield);
  for (const s of tile.sites || []) {
    if (s.discoveredBy?.includes(nationId)) gems[s.path] = (gems[s.path] || 0) + (s.gemIncome || 1);
  }
  return Object.entries(gems)
    .map(([p, n]) => `<span class="cost" style="color:${MAGIC_PATHS[p]?.color}" title="${MAGIC_PATHS[p]?.name} gems">${pathIcon(p, 12)}+${n}</span>`)
    .join('');
}

function trainingOf(hub, tile) {
  const counts = new Map();
  for (const it of [...(tile.training || []), ...(hub?.rows || [])]) {
    counts.set(it.unitId, (counts.get(it.unitId) || 0) + it.count);
  }
  if (!counts.size) return '<span class="dim">Nothing in training</span>';
  return (tile.recruitLoop ? `<span title="This list repeats">${icon('repeat', 11)}</span>` : '') +
    [...counts].map(([id, n]) => `<span>${n} ${escapeHtml(getUnitDef(id)?.name || id)}</span>`).join('');
}

/** Fills `body` with the overview. Rows carry `locate-prov` and `locate-army` actions. */
export function renderManage(body, state) {
  const me = state.playerNationId;
  const player = state.nations[me];
  const faction = FACTIONS_BY_ID[player.factionId] || {};
  const incomes = GameState.getTileIncomes(state, me);
  const plan = GameState.planMuster(state, me);
  const gold = (t) => Math.round(incomes[t.id]?.gold || 0);
  const iron = (t) => Math.round(incomes[t.id]?.iron || 0);

  const owned = state.map.provinces.filter((p) => p.ownerId === me);
  const holdings = owned
    .filter((p) => POI_TYPES[p.poi] && (p.structureAnchorId == null || p.structureAnchorId === p.id))
    .sort((a, b) => (b.id === player.capitalProvinceId) - (a.id === player.capitalProvinceId) || gold(b) - gold(a) || iron(b) - iron(a));
  const open = owned.filter((p) => !POI_TYPES[p.poi]);
  // Round only the sum, or the fractions lost on each tile add up.
  const sum = (tiles, key) => tiles.reduce((n, t) => n + (incomes[t.id]?.[key] || 0), 0);
  const income = GameState.getNationIncome(state, me);
  const otherGold = Math.round(income.gold - sum(owned, 'gold'));
  const otherIron = Math.round(income.iron - sum(owned, 'iron'));
  const newUpkeep = Math.round(plan.totals.nextTurnUpkeep || 0);
  const ledgerRow = (label, note, values, cls = '') => `
    <div class="manage-row manage-open${cls}">
      <span class="manage-name"><strong>${label}</strong>${note ? `<span>${note}</span>` : ''}</span>
      <span class="manage-income num">${values}</span>
    </div>`;

  const mine = state.armies.filter((a) => a.alive !== false && a.nationId === me);
  const hosts = mine
    .filter((a) => !GameState.isGarrisonArmy(a))
    .map((army) => ({ army, status: armyOrderStatus(state, army), troops: GameState.getArmyTotalCount(army) }))
    .sort((a, b) => Boolean(b.status.awaiting) - Boolean(a.status.awaiting) || b.troops - a.troops);

  const holdingRow = (tile) => {
    const poi = POI_TYPES[tile.poi];
    const guard = mine.find((a) => GameState.isGarrisonArmy(a) && a.provinceId === tile.id);
    const guards = (guard?.squads || []).reduce((n, s) => n + s.count, 0);
    const gems = gemsOf(tile, me);
    return `
      <button class="manage-row" data-action="locate-prov" data-prov-id="${tile.id}" type="button">
        <span class="manage-art" data-portrait="${tile.id}"></span>
        <span class="manage-name"><strong>${escapeHtml(tile.name)}</strong><span>${escapeHtml(tile.id === player.capitalProvinceId ? capitalTitle(tile) : poi.name)}</span></span>
        <span class="manage-income num">${money('gold', gold(tile))}${money('iron', iron(tile))}${gems}</span>
        <span class="manage-guard num" title="Troops in the garrison">${icon('shield', 12)}${guards}</span>
        <span class="manage-training num">${trainingOf(plan.byHub.get(tile.id), tile)}</span>
      </button>
    `;
  };

  const hostRow = ({ army, status, troops }) => {
    const unit = getUnitDef(GameState.getLeadUnitId(army));
    return `
      <button class="manage-row manage-host" data-action="locate-army" data-army-id="${escapeHtml(army.id)}" type="button">
        <img src="${getUnitArtDataURL(unit?.spriteArchetype || 'knight', faction.color, faction.secondaryColor)}" alt="" />
        <span class="manage-name"><strong>${escapeHtml(army.name)}</strong><span>${escapeHtml(state.map.provinces[army.provinceId]?.name || '')}</span></span>
        <span class="host-status ${status.cls}">${status.awaiting ? 'Awaiting orders' : escapeHtml(status.text)}</span>
        <span class="manage-guard num" title="Host size">${icon('swords', 12)}${troops}</span>
      </button>
    `;
  };

  body.innerHTML = `
    <div class="manage-grid">
      <section>
        <header class="manage-head"><h3>Holdings</h3><span class="num">${holdings.length}</span></header>
        ${holdings.map(holdingRow).join('') || '<p class="manage-empty">You hold no towns or castles.</p>'}
        ${open.length ? ledgerRow('Open land', `${open.length} tiles`, money('gold', Math.round(sum(open, 'gold'))) + money('iron', Math.round(sum(open, 'iron')))) : ''}
        ${otherGold || otherIron ? ledgerRow('Enchantments', '', money('gold', otherGold) + money('iron', otherIron)) : ''}
        ${ledgerRow('Upkeep', newUpkeep ? `${newUpkeep} of it for troops in training` : 'Troops and commanders', money('gold', -(income.upkeep + newUpkeep)))}
        ${ledgerRow('Each turn', '', money('gold', Math.round(plan.totals.projectedNetGold)) + money('iron', income.iron), ' manage-total')}
      </section>
      <section>
        <header class="manage-head"><h3>Commanders</h3><span class="num">${hosts.length}</span></header>
        ${hosts.map(hostRow).join('') || '<p class="manage-empty">You have no commanders in the field.</p>'}
      </section>
    </div>
  `;
  for (const slot of body.querySelectorAll('[data-portrait]')) {
    const canvas = getPoiPortrait(state.map.provinces[Number(slot.dataset.portrait)], {
      ownerColor: faction.color,
      secondaryColor: faction.secondaryColor,
      width: 72,
      height: 48,
    });
    if (canvas) slot.append(canvas);
  }
}
