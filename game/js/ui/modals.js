// ============================================================================
// THRONES OF ASH — Streamlined Dark-Iron Modal Manager
// Recruit (Batch 1-Click) • Magic (Research/Rituals/Forge) • Realm • Menu • Victory • Codex
// Zero Unicode Emojis — Crisp SVG Icons Only
// ============================================================================

import * as GameState from '../engine/gameState.js';
import { floodGrid } from '../engine/grid.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import {
  MAGIC_PATHS,
  PATH_LIST,
  RESEARCH_SCHOOLS,
  SCHOOL_LIST,
  RESEARCH_TIER_COSTS,
  MAX_RESEARCH_TIER,
  SPIRE_TYPES,
} from '../data/constants.js';
import { getUnitDef } from '../data/units.js';
import {
  SPELLS,
  ARTIFACTS,
  ARTIFACTS_BY_ID,
  EQUIPMENT_SLOTS,
  FORGE_FILTER_SLOTS,
  ITEM_SLOT_LABELS,
  normalizeEquipmentItems,
  isOffhandLockedByTwoHand,
} from '../data/spells.js';
import { getPortraitDataURL, getUnitArtDataURL } from '../render/sprites.js';
import { icon, pathIcon } from './icons.js';
import { getArmyMagePaths, getCommanderPaths } from './hud.js';
import { sound } from '../audio.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const pendingConfirmations = new WeakMap();

export function confirmAction(button, prompt) {
  const pending = pendingConfirmations.get(button);
  if (pending) {
    pending();
    return true;
  }

  const contents = [...button.childNodes];
  const restore = () => {
    clearTimeout(timer);
    pendingConfirmations.delete(button);
    button.removeEventListener('blur', restore);
    button.classList.remove('confirming');
    button.replaceChildren(...contents);
  };
  const timer = setTimeout(restore, 3000);
  pendingConfirmations.set(button, restore);
  button.addEventListener('blur', restore);
  button.classList.add('confirming');
  button.textContent = prompt;
  return false;
}

function batchName(unit, count) {
  if (unit.isCommander) return Object.keys(unit.paths || {}).length ? 'Mage' : 'Commander';
  const name = unit.name.split(' of ')[0].split(' ').at(-1);
  if (count === 1) return name;
  const irregular = { 'Man-at-Arms': 'Men-at-Arms', Wolf: 'Wolves', Boyz: 'Boyz', Ushabti: 'Ushabti', One: 'Deep Ones' };
  if (irregular[name]) return irregular[name];
  if (name.endsWith('man')) return name.slice(0, -3) + 'men';
  return name.replace(/([^aeiou])y$/, '$1ie') + 's';
}

function costText(cost, uniqueName) {
  return [cost.gold && `${cost.gold}g`, cost.iron && `${cost.iron} iron`, cost.unique && `${cost.unique} ${uniqueName}`]
    .filter(Boolean).join(' · ');
}

// Estimate the next muster in the engine's resolution order: income, then each
// citadel's one-time orders before its repeats. Battles can still change income.
function forecastMuster(state, player, income, citadels) {
  const funds = {
    gold: Math.max(0, player.gold + income.netGold),
    iron: Math.max(0, player.iron + income.iron),
    unique: Math.max(0, (player.uniqueResource?.amount || 0) + income.uniqueIncome),
  };
  for (const order of state.orders) {
    if (order.nationId !== player.id) continue;
    funds.gold -= order.gold || 0;
    funds.iron -= order.iron || 0;
  }
  const forecast = new Map();
  for (const fort of citadels) {
    const capacity = Math.round(4 * (1 + (player.scales?.prod || 0) * .15)) + (fort.spire === 'great_spire' ? 1 : 0);
    let slots = Math.max(2, Math.min(6, capacity));
    const orders = [...(fort.recruitQueue || [])].sort((a, b) => Number(a.repeat) - Number(b.repeat));
    for (const order of orders) {
      const cost = GameState.getUnitRecruitCost(state, player.id, order.unitId, order.count);
      const missing = Object.keys(funds).find(key => funds[key] < cost[key]);
      if (!slots) forecast.set(order, 'Next in line');
      else if (missing) forecast.set(order, `Waiting for ${missing === 'unique' ? player.uniqueResource.name : missing}`);
      else {
        for (const key of Object.keys(funds)) funds[key] -= cost[key];
        forecast.set(order, `Turn ${state.turn + 1}`);
        slots--;
      }
    }
  }
  return forecast;
}

function ritualCasters(army, spell) {
  return [army, ...(army.subCommanders || [])].filter(cmd =>
    (getCommanderPaths(cmd)[spell.path] || 0) >= (spell.pathLevel || 1));
}

function formatBonuses(bonuses = {}) {
  const labels = {
    att: 'attack',
    def: 'defense',
    str: 'strength',
    prot: 'armor',
    prec: 'precision',
    hp: 'HP',
    mr: 'magic resistance',
    morale: 'morale',
    regen: 'regeneration',
    fireRes: 'fire resistance',
    coldRes: 'cold resistance',
    shockRes: 'shock resistance',
    poisonRes: 'poison resistance',
    fear: 'Fear',
    awe: 'Awe',
    research: 'research',
  };
  return Object.entries(bonuses)
    .filter(([, v]) => v)
    .flatMap(([k, v]) => k === 'pathBoost'
      ? Object.entries(v).map(([path, boost]) => `+${boost} ${MAGIC_PATHS[path].name} magic`)
      : `${v > 0 ? '+' : ''}${v} ${labels[k] || k}`)
    .join(' · ');
}

export class ModalManager {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.state = null;
    this.currentType = null;
    this.context = {};
    this.activeTab = null;

    this.selectedCitadelId = null;
    this.selectedRecruitUnitId = null;
    this.recruitQty = 5;
    this.recruitRepeat = false;
    this.recruitFilter = 'all';
    this.selectedCasterArmyId = null;
    this.selectedTargetProvId = null;
    this.selectedEquipArmyId = null;
    this.forgeSlotFilter = 'all';

    this._cacheElements();
    this._bindEvents();
  }

  _cacheElements() {
    this.elBackdrop = document.getElementById('modal-backdrop');
    this.elContainer = document.getElementById('modal-container');
    this.elIcon = document.getElementById('modal-icon');
    this.elTitle = document.getElementById('modal-title');
    this.elSubtitle = document.getElementById('modal-subtitle');
    this.elTabs = document.getElementById('modal-tabs');
    this.elBtnClose = document.getElementById('btn-modal-close');
    this.elBody = document.getElementById('modal-body');
    this.elFooter = document.getElementById('modal-footer');
  }

  _bindEvents() {
    if (this.elBtnClose) {
      this.elBtnClose.addEventListener('click', () => this.close());
    }

    if (this.elBackdrop) {
      this.elBackdrop.addEventListener('click', (e) => {
        if (e.target === this.elBackdrop && this.currentType !== 'victory') {
          this.close();
        }
      });
    }

    if (this.elTabs) {
      this.elTabs.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        const tabs = [...this.elTabs.querySelectorAll('[role="tab"]')];
        const step = e.key === 'ArrowLeft' ? -1 : 1;
        e.preventDefault();
        tabs[(tabs.indexOf(e.target) + step + tabs.length) % tabs.length].click();
      });
      this.elTabs.addEventListener('click', (e) => {
        const tabBtn = e.target.closest('.modal-tab');
        if (!tabBtn) return;
        this.activeTab = tabBtn.dataset.tab;
        sound.playClick();
        this.render();
        this.elBody.scrollTop = 0;
        this.elTabs.querySelector('.active')?.focus({ preventScroll: true });
      });
    }

    if (this.elBody) {
      this.elBody.addEventListener('click', (e) => this._handleBodyClick(e));
      this.elBody.addEventListener('change', (e) => this._handleBodyChange(e));
      this.elBody.addEventListener('input', (e) => this._handleBodyInput(e));
    }

    if (this.elFooter) {
      this.elFooter.addEventListener('click', (e) => this._handleBodyClick(e));
    }
  }

  isOpen() {
    return Boolean(this.currentType && this.elBackdrop && !this.elBackdrop.classList.contains('hidden'));
  }

  open(type, state, context = {}) {
    // Normalize legacy modal names cleanly
    let resolvedType = type;
    const ctx = { ...context };
    if (type === 'armory') {
      resolvedType = 'grimoire';
      ctx.tab = 'forge';
    } else if (type === 'history') {
      resolvedType = 'pantheon';
      ctx.tab = 'chronicle';
    }

    if (!this.isOpen()) {
      this.returnFocus = document.activeElement;
      document.querySelectorAll('.screen').forEach(screen => { screen.inert = true; });
    }
    if (state !== this.state) this.selectedCitadelId = null;
    this.state = state;
    this.currentType = resolvedType;
    this.context = ctx;

    if (resolvedType === 'recruit') {
      this.activeTab = null;
      this.recruitFilter = 'all';
      const selected = state.map.provinces[ctx.provinceId];
      if (selected?.ownerId === state.playerNationId && SPIRE_TYPES[selected.spire]?.recruitBonus) {
        this.selectedCitadelId = selected.id;
      }
      const player = state.nations?.[state.playerNationId];
      const faction = player ? FACTIONS_BY_ID[player.factionId] : null;
      const allIds = [...(faction?.roster || []), ...(faction?.commanders || [])];
      if (!this.selectedRecruitUnitId || !allIds.includes(this.selectedRecruitUnitId)) {
        this.selectedRecruitUnitId = allIds[0] || null;
        if (this.selectedRecruitUnitId) {
          this.recruitQty = GameState.getRecommendedRecruitBatch(this.selectedRecruitUnitId) || 5;
        }
      }
      this.recruitRepeat = false;
    } else if (resolvedType === 'grimoire') {
      this.activeTab = ctx.tab || 'research';
      this.selectedCasterArmyId = ctx.casterArmyId || ctx.armyId || null;
      this.selectedTargetProvId = ctx.provinceId ?? null;
      this.selectedEquipArmyId = ctx.armyId || null;
      const validFilters = new Set(FORGE_FILTER_SLOTS.map((f) => f.id));
      const mappedSlot =
        ctx.slot === 'weapon' ? 'one_hand' : ctx.slot === 'armor' ? 'body' : ctx.slot === 'relic' ? 'misc' : ctx.slot;
      this.forgeSlotFilter = validFilters.has(mappedSlot) ? mappedSlot : 'all';
      this.showLockedGear = false;
    } else if (resolvedType === 'pantheon') {
      this.activeTab = ctx.tab || 'standings';
    } else {
      this.activeTab = ctx.tab || null;
    }

    // Unhide BEFORE resetting scrollTop so layout is live
    if (this.elBackdrop) this.elBackdrop.classList.remove('hidden');
    this.render();
    if (this.elBody) this.elBody.scrollTop = 0;
    const focus = resolvedType === 'victory' ? this.elBody.querySelector('button') : this.elBtnClose;
    focus?.focus({ preventScroll: true });

    this.callbacks.onModalChange?.(resolvedType);
  }

  refresh(state = this.state) {
    if (!this.isOpen()) return;
    this.state = state;
    const scrollPos = this.elBody ? this.elBody.scrollTop : 0;
    const focused = document.activeElement;
    const restoreFocus = this.elBody.contains(focused) && focused.matches('button:focus-visible');
    this.render();
    if (this.elBody) this.elBody.scrollTop = scrollPos;
    if (restoreFocus) {
      const replacement = [...this.elBody.querySelectorAll('button:enabled')].find(btn =>
        Object.entries(focused.dataset).every(([key, value]) => btn.dataset[key] === value));
      (replacement || this.elBtnClose)?.focus({ preventScroll: true });
    }
  }

  close() {
    if (!this.currentType) return;
    this.currentType = null;
    this.context = {};
    if (this.elBackdrop) this.elBackdrop.classList.add('hidden');
    document.querySelectorAll('.screen').forEach(screen => { screen.inert = false; });
    this.returnFocus?.focus({ preventScroll: true });
    this.callbacks.onModalChange?.(null);
  }

  render() {
    if (!this.currentType) return;

    this.elContainer?.classList.remove('modal-sm', 'modal-md', 'modal-lg', 'modal-muster');
    this.elTabs.innerHTML = '';
    this.elTabs.classList.add('hidden');
    this.elFooter.innerHTML = '';
    this.elFooter.classList.add('hidden');
    if (this.elBtnClose) {
      this.elBtnClose.classList.toggle('hidden', this.currentType === 'victory');
    }

    switch (this.currentType) {
      case 'recruit':
        this.elContainer?.classList.add('modal-lg', 'modal-muster');
        this._renderRecruit();
        break;
      case 'grimoire':
        this.elContainer?.classList.add('modal-lg');
        this._renderGrimoire();
        break;
      case 'pantheon':
        this.elContainer?.classList.add('modal-lg');
        this._renderPantheon();
        break;
      case 'menu':
        this.elContainer?.classList.add('modal-md');
        this._renderMenu();
        break;
      case 'victory':
        this.elContainer?.classList.add('modal-md');
        this._renderVictory();
        break;
      case 'codex':
        this.elContainer?.classList.add('modal-md');
        this._renderCodex();
        break;
      default:
        this.close();
        break;
    }
  }

  _setHeader(iconName, title, subtitle = '', tabs = null) {
    if (this.elIcon) this.elIcon.innerHTML = icon(iconName, 16);
    if (this.elTitle) this.elTitle.textContent = title;
    if (this.elSubtitle) this.elSubtitle.textContent = subtitle;

    if (tabs && tabs.length > 0 && this.elTabs) {
      this.elTabs.classList.remove('hidden');
      this.elTabs.innerHTML = tabs
        .map(
          (t) => `
          <button
            class="modal-tab${this.activeTab === t.id ? ' active' : ''}"
            data-tab="${escapeHtml(t.id)}"
            type="button"
            role="tab"
            tabindex="${this.activeTab === t.id ? 0 : -1}"
            aria-selected="${this.activeTab === t.id ? 'true' : 'false'}"
          >${escapeHtml(t.label)}</button>
        `
        )
        .join('');
    }
  }

  // ==========================================================================
  // 1. MUSTER TROOPS (Wide Dark-Glass Art-First Plate Grid + Dom 6 Detail Pane + 6-Slot Queue)
  // ==========================================================================

  _matchesRecruitFilter(u) {
    if (!u || this.recruitFilter === 'all') return true;
    if (this.recruitFilter === 'commanders') return Boolean(u.isCommander);
    if (this.recruitFilter === 'sacred') return Boolean(u.isSacred || u.sacred);
    if (u.isCommander) return false;
    const role = String(u.role || '').toLowerCase();
    if (this.recruitFilter === 'ranged') return role.includes('ranged') || role.includes('archer') || (u.range || 0) > 1;
    if (this.recruitFilter === 'cavalry') return role.includes('cav') || role.includes('rider') || role.includes('fly') || u.mounted;
    return !role.includes('ranged') && !role.includes('archer') && !role.includes('cav') && (u.range || 0) <= 1;
  }

  _renderRecruit() {
    const state = this.state;
    const player = state?.nations?.[state.playerNationId];
    if (!player) return;
    const faction = FACTIONS_BY_ID[player.factionId] || {};
    const income = GameState.getNationIncome(state, player.id);
    const unique = player.uniqueResource;

    const netGold = income.netGold ?? income.gold ?? 0;
    const netIron = income.iron ?? 0;
    this._setHeader(
      'shield',
      'Muster Troops',
      `Gold ${Math.floor(player.gold).toLocaleString()} (${netGold >= 0 ? '+' : ''}${Math.round(netGold)}/t)  ·  Iron ${Math.floor(player.iron).toLocaleString()} (${netIron >= 0 ? '+' : ''}${Math.round(netIron)}/t)${unique?.name ? `  ·  ${unique.amount} ${unique.name}` : ''}`
    );

    const provinces = state.map?.provinces || [];
    const citadels = provinces.filter(
      (p) => p.ownerId === player.id && (p.spire === 'citadel' || p.spire === 'great_spire')
    );

    if (citadels.length === 0) {
      this.elBody.innerHTML = `<div class="muted-note">You hold no Citadel or Capital Spire. Build an Iron Citadel on an empty owned tile to muster troops.</div>`;
      return;
    }

    const activeCitadel = citadels.find((c) => c.id === this.selectedCitadelId) || citadels[0];
    this.selectedCitadelId = activeCitadel.id;
    const queue = activeCitadel.recruitQueue || [];
    const full = queue.length >= 6;
    const forecast = forecastMuster(state, player, income, citadels);
    const rally = activeCitadel.rallyTargetArmyId ? `army:${activeCitadel.rallyTargetArmyId}` :
      activeCitadel.rallyTargetProvinceId != null ? `tile:${activeCitadel.rallyTargetProvinceId}` : '';
    const { cost } = floodGrid(state.map, activeCitadel.id, { friendly: player.id });
    const rallyOption = (value, label) =>
      `<option value="${escapeHtml(value)}"${value === rally ? ' selected' : ''}>${escapeHtml(label)}</option>`;
    const hosts = state.armies.filter(a => a.alive && a.nationId === player.id);
    const connected = provinces.filter(t => t.ownerId === player.id && Number.isFinite(cost[t.id]) && t !== activeCitadel);

    // Fortress tabs
    const tabsHtml = `
      <div class="muster-topbar">
        <div class="citadel-tabs">
          ${citadels
            .map((c) => {
              const qLen = (c.recruitQueue || []).length;
              const active = c.id === activeCitadel.id;
              return `
                <button class="citadel-tab${active ? ' active' : ''}" data-action="pick-citadel" data-prov-id="${c.id}" type="button" aria-pressed="${active}">
                  ${icon(c.spire === 'great_spire' ? 'crown' : 'castle', 13)}
                  <span>${escapeHtml(c.name)}</span>
                  <span class="citadel-q-count num">${qLen}/6</span>
                </button>
              `;
            })
            .join('')}
        </div>
        <div class="muster-filters" role="group" aria-label="Filter units">
          ${[
            ['all', 'All'],
            ['infantry', 'Infantry'],
            ['ranged', 'Ranged'],
            ['cavalry', 'Cavalry'],
            ['sacred', 'Sacred'],
            ['commanders', 'Leaders'],
          ]
            .map(
              ([id, label]) => `
                <button class="filter-pill${this.recruitFilter === id ? ' active' : ''}" data-action="filter-recruit" data-filter="${id}" type="button" aria-pressed="${this.recruitFilter === id}">${label}</button>
              `
            )
            .join('')}
        </div>
      </div>
    `;

    const allUnitIds = [...(faction.roster || []), ...(faction.commanders || [])];
    const filteredIds = allUnitIds.filter((uid) => this._matchesRecruitFilter(getUnitDef(uid)));
    const visibleIds = filteredIds.length > 0 ? filteredIds : allUnitIds;

    if (!this.selectedRecruitUnitId || !visibleIds.includes(this.selectedRecruitUnitId)) {
      this.selectedRecruitUnitId = visibleIds[0] || allUnitIds[0];
      if (this.selectedRecruitUnitId) {
        this.recruitQty = GameState.getRecommendedRecruitBatch(this.selectedRecruitUnitId) || 1;
      }
    }

    const selUnit = getUnitDef(this.selectedRecruitUnitId);
    if (selUnit?.isCommander) {
      this.recruitQty = 1;
    } else {
      this.recruitQty = Math.max(1, Math.min(25, this.recruitQty || 5));
    }

    // 4-Column Art-First Unit Plate Grid
    const platesHtml = visibleIds
      .map((uid) => {
        const u = getUnitDef(uid);
        if (!u) return '';
        const selected = uid === this.selectedRecruitUnitId;
        const unitCost = GameState.getUnitRecruitCost(state, player.id, uid, 1);
        const art = getUnitArtDataURL(
          u.spriteArchetype || 'infantry',
          faction.color || '#4c6b8a',
          faction.secondaryColor || '#cfb57f'
        );
        const badgeText = u.isCommander
          ? Object.keys(u.paths || {}).length
            ? 'Mage'
            : 'Leader'
          : u.isSacred || u.sacred
            ? 'Sacred'
            : '';

        return `
          <button
            class="muster-plate${selected ? ' selected' : ''}${u.isSacred || u.sacred ? ' is-sacred' : ''}"
            data-action="pick-recruit-unit"
            data-unit-id="${escapeHtml(uid)}"
            type="button"
            aria-pressed="${selected}"
            title="${escapeHtml(u.name)}"
          >
            ${badgeText ? `<span class="muster-plate-tag">${escapeHtml(badgeText)}</span>` : ''}
            <span class="muster-plate-art">
              <img src="${art}" alt="${escapeHtml(u.name)}" />
            </span>
            <span class="muster-plate-name">${escapeHtml(u.name)}</span>
            <span class="muster-plate-cost num">
              <span>${unitCost.gold}g</span>
              ${unitCost.iron > 0 ? `<span class="dim">${unitCost.iron}fe</span>` : ''}
            </span>
          </button>
        `;
      })
      .join('');

    // Right Detail Pane for Selected Unit
    let detailHtml = '<div class="muted-note">Select a unit to inspect and muster.</div>';
    if (selUnit) {
      const selArt = getUnitArtDataURL(
        selUnit.spriteArchetype || 'infantry',
        faction.color || '#4c6b8a',
        faction.secondaryColor || '#cfb57f'
      );
      const totalCost = GameState.getUnitRecruitCost(state, player.id, selUnit.id, this.recruitQty);
      const lackGold = totalCost.gold > player.gold + Math.max(0, netGold);
      const lackIron = totalCost.iron > player.iron + Math.max(0, netIron);
      const lackUnique = totalCost.unique > (unique?.amount || 0) + Math.max(0, income.uniqueIncome || 0);

      const weapon = selUnit.weapon || {};
      const rawType = weapon.type || weapon.dmgType || 'slash';
      const dmgType = String(rawType).charAt(0).toUpperCase() + String(rawType).slice(1);
      const weaponExtras = [];
      if (weapon.range > 1) weaponExtras.push(`Rng ${weapon.range}`);
      if (weapon.ammo) weaponExtras.push(`${weapon.ammo} ammo`);
      if (weapon.reload > 1) weaponExtras.push(`Reload ${weapon.reload}r`);
      if (weapon.an) weaponExtras.push('AN');
      else if (weapon.ap) weaponExtras.push('AP');
      const weaponDesc = weapon.name
        ? `${weapon.name} (${weapon.dmg || 0} ${dmgType}${weaponExtras.length ? ` · ${weaponExtras.join(' · ')}` : ''})`
        : 'Melee Armament';
      const pathTags = selUnit.paths
        ? Object.entries(selUnit.paths)
            .map(([p, lv]) => {
              const meta = MAGIC_PATHS[p] || { name: p, color: '#cfb57f' };
              return `<span class="path-pill" style="--path:${escapeHtml(meta.color)}">${pathIcon(p, 12)} ${escapeHtml(meta.name)} ${lv}</span>`;
            })
            .join('')
        : '';
      const traits = [];
      if (selUnit.isSacred || selUnit.sacred) traits.push('Sacred');
      if (selUnit.shield) traits.push(`Shield (${selUnit.shield.parry || 3} parry)`);
      if (selUnit.size && selUnit.size !== 2) traits.push(`Size ${selUnit.size}`);
      if (selUnit.flying) traits.push('Flying');
      if (selUnit.undead) traits.push('Undead');
      if (selUnit.fear) traits.push(`Fear ${selUnit.fear}`);
      if (selUnit.awe) traits.push(`Awe ${selUnit.awe}`);
      if (selUnit.regen) traits.push(`Regen ${selUnit.regen}%`);
      if (selUnit.berserk) traits.push('Berserk');
      if (selUnit.stealthy) traits.push('Stealthy');
      if (Array.isArray(selUnit.traits)) {
        for (const t of selUnit.traits) {
          if (t && !traits.includes(t)) traits.push(String(t).replace(/_/g, ' '));
        }
      }

      const qtyControlsHtml = selUnit.isCommander
        ? `<div class="muster-qty-row"><span class="field-label">Quantity</span><span class="muster-qty-fixed num">1 Commander</span></div>`
        : `
          <div class="muster-qty-row">
            <span class="field-label">Quantity</span>
            <div class="muster-stepper">
              <button class="qty-btn" data-action="muster-qty" data-delta="-1" type="button" aria-label="Decrease quantity">&minus;</button>
              <span class="qty-val num">${this.recruitQty}</span>
              <button class="qty-btn" data-action="muster-qty" data-delta="1" type="button" aria-label="Increase quantity">+</button>
              <span class="qty-sep" aria-hidden="true"></span>
              ${[1, 5, 10]
                .map(
                  (preset) => `
                    <button class="qty-preset${this.recruitQty === preset ? ' active' : ''}" data-action="muster-qty" data-set="${preset}" type="button">&times;${preset}</button>
                  `
                )
                .join('')}
            </div>
          </div>
        `;

      detailHtml = `
        <div class="muster-detail-hero">
          <div class="muster-detail-art">
            <img src="${selArt}" alt="${escapeHtml(selUnit.name)}" />
          </div>
          <div class="muster-detail-head">
            <div class="muster-detail-kicker">${escapeHtml(selUnit.isCommander ? 'Commander' : (selUnit.role || 'Infantry'))}${selUnit.isSacred || selUnit.sacred ? ' · Sacred' : ''}</div>
            <h3 class="muster-detail-name">${escapeHtml(selUnit.name)}</h3>
            <div class="muster-detail-weapon">${escapeHtml(weaponDesc)}</div>
            ${pathTags ? `<div class="path-pill-row">${pathTags}</div>` : ''}
          </div>
        </div>

        <div class="muster-stat-grid num">
          <div class="muster-stat"><span>HP</span><strong>${selUnit.hp ?? 10}</strong></div>
          <div class="muster-stat"><span>Prot</span><strong>${selUnit.prot ?? 0}</strong></div>
          <div class="muster-stat"><span>Att</span><strong>${selUnit.att ?? 10}</strong></div>
          <div class="muster-stat"><span>Def</span><strong>${selUnit.def ?? 10}</strong></div>
          <div class="muster-stat"><span>Str</span><strong>${selUnit.str ?? 10}</strong></div>
          <div class="muster-stat"><span>Mor</span><strong>${selUnit.morale ?? 10}</strong></div>
          <div class="muster-stat"><span>MR</span><strong>${selUnit.mr ?? 10}</strong></div>
          <div class="muster-stat"><span>Move</span><strong>${selUnit.move ?? 10}</strong></div>
        </div>

        ${
          traits.length > 0
            ? `<div class="muster-traits">${traits.map((t) => `<span class="muster-trait-pill">${escapeHtml(t)}</span>`).join('')}</div>`
            : ''
        }

        <div class="muster-order-box">
          ${qtyControlsHtml}

          <div class="muster-cost-row num">
            <span class="field-label">Order Cost</span>
            <span class="muster-cost-vals">
              <span class="cost-chip${lackGold ? ' over' : ''}">${icon('coin', 13)} ${totalCost.gold}g</span>
              ${totalCost.iron > 0 ? `<span class="cost-chip${lackIron ? ' over' : ''}">${icon('anvil', 13)} ${totalCost.iron} iron</span>` : ''}
              ${totalCost.unique > 0 ? `<span class="cost-chip${lackUnique ? ' over' : ''}">${totalCost.unique} ${escapeHtml(unique?.name || '')}</span>` : ''}
            </span>
          </div>

          <button
            class="muster-repeat-toggle${this.recruitRepeat ? ' active' : ''}"
            data-action="toggle-muster-repeat"
            type="button"
            aria-pressed="${this.recruitRepeat}"
          >
            ${icon('repeat', 13)}
            <span>Standing order — repeat every turn</span>
            <span class="repeat-state">${this.recruitRepeat ? 'ON' : 'OFF'}</span>
          </button>

          <button
            class="btn btn-gold muster-cta"
            data-action="muster-selected"
            data-prov-id="${activeCitadel.id}"
            data-unit-id="${escapeHtml(selUnit.id)}"
            data-count="${this.recruitQty}"
            type="button"
            ${full ? 'disabled' : ''}
          >
            <span>${full ? 'Queue Full (6 / 6)' : `Muster ${this.recruitQty} ${escapeHtml(batchName(selUnit, this.recruitQty))}`}</span>
            <span class="num">${totalCost.gold}g</span>
          </button>
        </div>
      `;
    }

    // Bottom 6 Visual Queue Slots
    const slotCells = [];
    for (let idx = 0; idx < 6; idx++) {
      const item = queue[idx];
      if (item) {
        const u = getUnitDef(item.unitId);
        const qArt = getUnitArtDataURL(
          u?.spriteArchetype || 'infantry',
          faction.color || '#4c6b8a',
          faction.secondaryColor || '#cfb57f'
        );
        const eta = forecast.get(item) || `Turn ${state.turn + 1}`;
        slotCells.push(`
          <div class="muster-slot filled" title="${escapeHtml(u?.name || item.unitId)} · ${escapeHtml(eta)}">
            <span class="muster-slot-art"><img src="${qArt}" alt="" /></span>
            <div class="muster-slot-info">
              <div class="muster-slot-top">
                <strong class="num">&times;${item.count}</strong>
                <span class="muster-slot-name">${escapeHtml(u?.name || item.unitId)}</span>
              </div>
              <div class="muster-slot-eta">${escapeHtml(eta)}</div>
            </div>
            <div class="muster-slot-btns">
              <button
                class="slot-icon-btn${item.repeat ? ' active' : ''}"
                data-action="toggle-repeat"
                data-prov-id="${activeCitadel.id}"
                data-index="${idx}"
                type="button"
                aria-label="Repeat ${escapeHtml(u?.name || '')} every turn"
                aria-pressed="${item.repeat}"
                title="${item.repeat ? 'Standing order ON — click to stop' : 'Make standing order'}"
              >${icon('repeat', 12)}</button>
              <button
                class="slot-icon-btn"
                data-action="remove-queue"
                data-prov-id="${activeCitadel.id}"
                data-index="${idx}"
                type="button"
                aria-label="Cancel ${escapeHtml(u?.name || '')} order"
                title="Cancel order"
              >${icon('close', 12)}</button>
            </div>
          </div>
        `);
      } else {
        slotCells.push(`
          <div class="muster-slot empty">
            <span class="muster-slot-empty-num num">${idx + 1}</span>
            <span class="muster-slot-empty-txt">Open Slot</span>
          </div>
        `);
      }
    }

    this.elBody.innerHTML = `
      ${tabsHtml}
      <div class="muster-layout">
        <div class="muster-catalog-col">
          <div class="muster-grid">${platesHtml}</div>
        </div>
        <aside class="muster-detail-col">${detailHtml}</aside>
      </div>
      <div class="muster-queue-strip">
        <div class="muster-queue-head">
          <span>Muster Queue · ${escapeHtml(activeCitadel.name)}</span>
          <label>Rally
            <select class="iron-select" data-control="rally" title="Troops reinforce this army or tile after battles if a friendly path exists. Commanders stay at the fort.">
              <option value="">Local garrison</option>
              <optgroup label="Follow army">${hosts.map(a => rallyOption(`army:${a.id}`, a.name)).join('')}</optgroup>
              <optgroup label="Friendly tile">${connected.map(t => rallyOption(`tile:${t.id}`, `${t.name} · ${t.col+1},${t.row+1}`)).join('')}</optgroup>
            </select>
          </label>
          <span class="dim num">${queue.length} / 6 slots · Paid on End Turn</span>
        </div>
        <div class="muster-slots-row" aria-live="polite">${slotCells.join('')}</div>
      </div>
    `;
  }

  // ==========================================================================
  // 2. MAGIC (Research | Rituals | Forge)
  // ==========================================================================

  _renderGrimoire() {
    const state = this.state;
    const player = state?.nations?.[state.playerNationId];
    if (!player) return;
    if (!['research', 'rituals', 'forge'].includes(this.activeTab)) {
      this.activeTab = 'research';
    }

    const guidance = {
      research: 'Choose one school. Your mages study it automatically each turn.',
      rituals: 'Choose a mage and a target. Each mage can cast once per turn.',
      forge: 'Forge with gems, then equip an item from the vault.',
    };
    this._setHeader('book', 'Magic', guidance[this.activeTab], [
      { id: 'research', label: 'Research' },
      { id: 'rituals', label: 'Rituals' },
      { id: 'forge', label: 'Forge' },
    ]);

    if (this.activeTab === 'research') {
      this._renderResearchTab(player);
    } else if (this.activeTab === 'rituals') {
      this._renderRitualsTab(player);
    } else {
      this._renderForgeTab(player);
    }
  }

  _renderResearchTab(player) {
    const state = this.state;
    const income = GameState.getNationIncome(state, player.id);
    const rate = Math.round(income?.research || 0);
    const activeSchool = player.research?.targetSchool || 'evocation';

    const schoolCards = SCHOOL_LIST.map((sid) => {
      const s = RESEARCH_SCHOOLS[sid];
      const lv = player.research?.levels?.[sid] || 0;
      const pts = player.research?.progress?.[sid] || 0;
      const nextCost = lv < MAX_RESEARCH_TIER ? RESEARCH_TIER_COSTS[lv + 1] || 100 : 100;
      const pct = lv >= MAX_RESEARCH_TIER ? 100 : Math.min(100, Math.round((pts / nextCost) * 100));
      const isActive = sid === activeSchool;
      const turns = Math.ceil((nextCost - pts) / Math.max(1, rate));

      // Preview next tier unlocks
      let nextUnlocks = [];
      if (lv < MAX_RESEARCH_TIER) {
        if (sid === 'construction') {
          nextUnlocks = ARTIFACTS.filter((a) => a.tier === lv + 1)
            .slice(0, 3)
            .map((a) => a.name);
        } else {
          nextUnlocks = SPELLS.filter((sp) => sp.school === sid && sp.tier === lv + 1)
            .slice(0, 3)
            .map((sp) => sp.name);
        }
      }

      return `
        <button class="school-card${isActive ? ' active' : ''}" data-action="set-research" data-school="${escapeHtml(sid)}" type="button" aria-pressed="${isActive}" ${lv >= MAX_RESEARCH_TIER ? 'disabled' : ''}>
          <div class="school-head">
            <span class="school-name">${isActive ? icon('check', 16) : ''} ${escapeHtml(s.name)} <small>Level ${lv}</small></span>
            <span class="badge ${isActive ? 'badge-bronze' : ''} num">${lv >= MAX_RESEARCH_TIER ? 'Mastered' : `${turns} turn${turns === 1 ? '' : 's'}`}</span>
          </div>
          <div class="school-desc">${escapeHtml(s.desc)}</div>
          <div class="progress-track" title="${pts} / ${nextCost} research"><div class="progress-fill" style="width:${pct}%"></div></div>
          <div class="school-unlocks">
            ${
              lv >= MAX_RESEARCH_TIER
                ? 'All levels unlocked.'
                : `Next: ${escapeHtml(nextUnlocks.join(', ') || `Level ${lv + 1}`)}`
            }
          </div>
        </button>
      `;
    }).join('');

    this.elBody.innerHTML = `
      <div class="research-banner">
        <span>Studying <strong>${escapeHtml(RESEARCH_SCHOOLS[activeSchool]?.name || activeSchool)}</strong></span>
        <span class="badge badge-arcane num">${icon('scroll', 14)} +${rate} research / turn</span>
      </div>
      <div class="school-grid">${schoolCards}</div>
    `;
  }

  _pendingMagicOrders(player, kind) {
    return this.state.orders.map((o, index) => o.nationId === player.id && o.kind === kind ? `
      <div class="control-strip"><span>End Turn · ${escapeHtml(o.label)}${o.gems ? ` · ${o.gems} ${escapeHtml(o.path)}` : ''}</span>
      <button type="button" class="btn btn-sm btn-iron" data-action="cancel-order" data-index="${index}">Cancel</button></div>` : '').join('');
  }

  _renderRitualsTab(player) {
    const state = this.state;
    const mageArmies = state.armies.filter(
      (a) => a.nationId === player.id && a.alive !== false && Object.keys(getArmyMagePaths(a)).length > 0
    );

    if (mageArmies.length === 0) {
      this.elBody.innerHTML = `<div class="muted-note">You have no living mages able to cast strategic rituals. Recruit a Mage or wait for your Pretender to awaken.</div>`;
      return;
    }

    const rituals = GameState.getAvailableRitualsForNation(state, player.id);
    const caster = mageArmies.find((a) => a.id === this.selectedCasterArmyId)
      || mageArmies.find(a => rituals.some(sp => player.gems[sp.path] >= sp.gemCost &&
        ritualCasters(a, sp).some(cmd => !cmd.actedThisTurn))) || mageArmies[0];
    this.selectedCasterArmyId = caster.id;

    const allProvs = state.map?.provinces || [];
    const targetProv = allProvs.find((p) => p.passable && p.id === this.selectedTargetProvId) || allProvs[caster.provinceId];
    this.selectedTargetProvId = targetProv?.id ?? 0;
    const hasFriendlyLand = [targetProv.id, ...targetProv.neighbors].some(id => allProvs[id]?.ownerId === player.id);

    // Non-zero gem strip
    const gemPills = PATH_LIST.filter((p) => (player.gems?.[p] || 0) > 0)
      .map((p) => {
        const meta = MAGIC_PATHS[p];
        return `<span class="path-pill" style="--path:${escapeHtml(meta.color)}">${pathIcon(p, 12)} ${meta.name} ${Math.floor(player.gems[p])}</span>`;
      })
      .join('');

    // Active global enchantments
    const globals = state.globalEnchantments || [];
    const globalsHtml =
      globals.length > 0
        ? `
          <div class="control-strip">
            <span class="insp-section-title">Active Globals</span>
            ${globals
              .map(
                (g) =>
                  `<span class="badge badge-arcane">${escapeHtml(g.name || g.spellId)} (${escapeHtml(state.nations[g.nationId]?.name || '')})</span>`
              )
              .join('')}
          </div>
        `
        : '';

    const ritualCards = rituals
      .map((sp) => {
        const eligible = ritualCasters(caster, sp);
        const stock = Math.floor(player.gems?.[sp.path] || 0);
        const cost = sp.gemCost || 1;
        const meta = MAGIC_PATHS[sp.path] || { color: '#b89558', name: sp.path };
        const ours = targetProv.ownerId === player.id;
        let reason = '';
        if (!eligible.length) reason = `Needs ${meta.name} ${sp.pathLevel}`;
        else if (eligible.every(cmd => cmd.actedThisTurn || state.orders.some(o =>
          o.kind === 'ritual' && o.army === caster.id && o.slot === caster.subCommanders.indexOf(cmd)))) reason = 'Ritual ordered';
        else if (stock < cost) reason = `Needs ${cost} ${meta.name} gem${cost === 1 ? '' : 's'}`;
        else if (sp.effect === 'ritual_summon' && !ours) reason = 'Choose your own tile';
        else if (sp.effect === 'site_search_ritual' && !hasFriendlyLand) reason = 'Choose a target near your lands';
        else if (['astral_strike', 'ritual_damage'].includes(sp.effect) && ours) reason = 'Choose a hostile tile';
        else if (sp.effect === 'teleport' && targetProv.id === caster.provinceId) reason = 'Choose another tile';
        const canCast = !reason;
        const action = sp.effect === 'teleport' && !ours ? 'Plan attack' : 'Plan ritual';
        const btnLabel = reason || `${action} · ${cost} ${meta.name} gem${cost === 1 ? '' : 's'}`;
        const desc = sp.effect === 'site_search_ritual'
          ? 'Reveal hidden magic sites in your territory at and around the target.'
          : (sp.desc || '').replace(/^(Strategic Ritual|Global Enchantment):\s*/, '');

        return `
          <div class="ledger-card">
            <div class="ledger-card-head">
              <span class="ledger-card-title">${escapeHtml(sp.name)}</span>
              <span class="path-pill" style="--path:${escapeHtml(meta.color)}">${pathIcon(sp.path, 12)} ${meta.name} ${sp.pathLevel || 1}</span>
            </div>
            <div class="ledger-card-desc">${escapeHtml(desc)}</div>
            <div class="ledger-card-foot">
              <span class="dim">${sp.kind === 'global' ? 'All territories' : escapeHtml(targetProv.name)}</span>
              <button
                class="btn btn-sm ${canCast ? 'btn-bronze' : 'btn-iron'}"
                data-action="cast-ritual"
                data-spell-id="${escapeHtml(sp.id)}"
                type="button"
                ${canCast ? '' : 'disabled'}
              >${escapeHtml(btnLabel)}</button>
            </div>
          </div>
        `;
      })
      .join('');

    this.elBody.innerHTML = `
      ${globalsHtml}
      ${this._pendingMagicOrders(player, 'ritual')}
      <div class="control-strip">
        <label>
          <span class="dim">Caster:</span>
          <select class="iron-select" data-control="ritual-caster">
            ${mageArmies
              .map((a) => {
                const paths = Object.entries(getArmyMagePaths(a))
                .map(([p, l]) => `${MAGIC_PATHS[p].name} ${l}`)
                .join(', ');
                return `<option value="${escapeHtml(a.id)}"${a.id === caster.id ? ' selected' : ''}>${escapeHtml(a.name)} (${paths})</option>`;
              })
              .join('')}
          </select>
        </label>
        <label>
          <span class="dim">Target:</span>
          <select class="iron-select" data-control="ritual-target">
            ${allProvs.filter(p => p.passable)
              .map((p) => {
                const tag = p.ownerId === player.id ? 'Ours' : p.ownerId ? state.nations[p.ownerId]?.name : 'Independent';
                return `<option value="${p.id}"${p.id === targetProv?.id ? ' selected' : ''}>${escapeHtml(p.name)} · ${p.col+1},${p.row+1} (${escapeHtml(tag)})</option>`;
              })
              .join('')}
          </select>
        </label>
        <div class="path-pill-row">${gemPills || '<span class="dim">No gems</span>'}</div>
      </div>
      <div class="card-grid-2">
        ${ritualCards || '<div class="muted-note">Study Conjuration to unlock summoning rituals, or recruit mages with new kinds of magic.</div>'}
      </div>
    `;
  }

  _renderForgeTab(player) {
    const state = this.state;
    const myArmies = state.armies.filter((a) => a.nationId === player.id && a.alive !== false);
    const eqArmy = myArmies.find((a) => a.id === this.selectedEquipArmyId) || myArmies[0] || null;
    this.selectedEquipArmyId = eqArmy?.id || null;

    const gear = GameState.plannedGear(state, player.id);
    const vault = gear?.vault ?? player.artifactVault;
    const constLv = player.research?.levels?.construction || 0;

    const formatArtifactSpecs = (art) => {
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
      const bonusStr = formatBonuses(art.bonuses);
      if (bonusStr) parts.push(bonusStr);
      return parts.join(' | ') || art.desc || '';
    };

    // Commander 7-Slot Dominions 6 Equipment & Vault Strip
    const eqItems = eqArmy ? normalizeEquipmentItems(gear?.items[eqArmy.id] ?? eqArmy.items) : null;
    const eqOffhandLocked = eqItems ? isOffhandLockedByTwoHand(eqItems) : false;
    const equipSection = eqArmy
      ? `
        <div class="section-block">
          <div class="control-strip">
            <label>
              <span class="dim">Commander:</span>
              <select class="iron-select" data-control="equip-army">
                ${myArmies
                  .map(
                    (a) =>
                      `<option value="${escapeHtml(a.id)}"${a.id === eqArmy.id ? ' selected' : ''}>${escapeHtml(a.name)}</option>`
                  )
                  .join('')}
              </select>
            </label>
            ${EQUIPMENT_SLOTS
              .map(({ id: slot, short }) => {
                const aid = eqItems?.[slot];
                const art = aid ? ARTIFACTS_BY_ID[aid] : null;
                if (slot === 'hand2' && eqOffhandLocked) {
                  return `<span class="badge">${escapeHtml(short)}: 2H Locked</span>`;
                }
                return art
                  ? `<button class="btn btn-xs btn-bronze" data-action="unequip-artifact" data-army-id="${escapeHtml(eqArmy.id)}" data-slot="${slot}" type="button" title="Click to unequip">${escapeHtml(short)}: ${escapeHtml(art.name)} &times;</button>`
                  : `<span class="badge">${escapeHtml(short)}: Empty</span>`;
              })
              .join('')}
            ${vault.length ? '' : '<span class="dim">Vault empty</span>'}
          </div>
          ${
            vault.length > 0
              ? `
                <div class="control-strip">
                  <span class="insp-section-title">Vault (${vault.length})</span>
                  ${vault
                    .map((aid) => {
                      const art = ARTIFACTS_BY_ID[aid];
                      if (!art) return '';
                      return `
                        <button
                          class="btn btn-xs btn-iron"
                          data-action="equip-artifact"
                          data-army-id="${escapeHtml(eqArmy.id)}"
                          data-artifact-id="${escapeHtml(aid)}"
                          type="button"
                          title="${escapeHtml(formatArtifactSpecs(art))}"
                        >Equip ${escapeHtml(art.name)} (${escapeHtml(ITEM_SLOT_LABELS[art.slot] || art.slot)})</button>
                      `;
                    })
                    .join('')}
                </div>
              `
              : ''
          }
        </div>
      `
      : '';

    // Filterable Forgeable Artifacts across all 7 Dominions 6 slots
    const available = GameState.getAvailableArtifactsForNation(state, player.id);
    const availableIds = new Set(available.map((a) => a.id));

    const recipes = ARTIFACTS.filter((a) => this.forgeSlotFilter === 'all' || a.slot === this.forgeSlotFilter)
      .sort((a, b) => Number(availableIds.has(b.id)) - Number(availableIds.has(a.id)) || a.tier - b.tier);
    const nextTier = recipes.find(art => art.tier > constLv)?.tier;
    const hasLaterGear = nextTier && recipes.some(art => art.tier > nextTier);
    const filtered = recipes.filter(art => this.showLockedGear || art.tier <= (nextTier ?? constLv));

    const artCards = filtered
      .map((art) => {
        const { gemCost } = GameState.getArtifactForgeCost(state, player.id, art.id);
        const stock = Math.floor(player.gems?.[art.path] || 0);
        const unlocked = availableIds.has(art.id);
        const canForge = unlocked && stock >= gemCost;
        const meta = MAGIC_PATHS[art.path] || { name: art.path, color: '#b89558' };

        let btnText = `Forge · ${gemCost} ${meta.name} gems`;
        if (constLv < art.tier) btnText = `Needs Construction ${art.tier}`;
        else if (!availableIds.has(art.id)) btnText = `Needs ${meta.name} ${art.pathLevel || 1} mage`;
        else if (stock < gemCost) btnText = `Needs ${gemCost} ${meta.name} gems`;

        return `
          <div class="ledger-card">
            <div class="ledger-card-head">
              <span class="ledger-card-title">${escapeHtml(art.name)}</span>
              <span class="badge">${escapeHtml(ITEM_SLOT_LABELS[art.slot] || art.slot)}</span>
            </div>
            <div class="ledger-card-desc">${escapeHtml(formatArtifactSpecs(art))}</div>
            <div class="ledger-card-foot">
              <span class="path-pill" style="--path:${escapeHtml(meta.color)}">${pathIcon(art.path, 12)} ${meta.name} ${art.pathLevel || 1} · ${stock} held</span>
              <button
                class="btn btn-sm ${canForge ? 'btn-bronze' : 'btn-iron'}"
                data-action="forge-artifact"
                data-artifact-id="${escapeHtml(art.id)}"
                type="button"
                ${canForge ? '' : 'disabled'}
              >${escapeHtml(btnText)}</button>
            </div>
          </div>
        `;
      })
      .join('');

    this.elBody.innerHTML = `
      ${equipSection}
      ${this._pendingMagicOrders(player, 'gear')}
      ${this._pendingMagicOrders(player, 'forge')}
      <div class="control-strip">
        <span class="insp-section-title">Construction level ${constLv}</span>
        <div class="filter-pills">
          ${FORGE_FILTER_SLOTS
            .map(
              ({ id: slot, label }) =>
                `<button class="filter-pill${this.forgeSlotFilter === slot ? ' active' : ''}" aria-pressed="${this.forgeSlotFilter === slot}" data-action="filter-forge" data-slot="${slot}" type="button">${escapeHtml(label)}</button>`
            )
            .join('')}
        </div>
        ${nextTier ? player.research.targetSchool === 'construction'
          ? '<span class="dim">Studying Construction</span>'
          : '<button type="button" class="btn btn-sm btn-bronze" data-action="set-research" data-school="construction">Research Construction</button>' : ''}
        ${hasLaterGear ? `
          <button class="btn btn-sm btn-iron" type="button" data-action="toggle-locked-gear" aria-pressed="${this.showLockedGear}">
            ${this.showLockedGear ? 'Hide later levels' : 'Show all levels'}
          </button>` : ''}
      </div>
      <div class="card-grid-2">${artCards}</div>
    `;
  }

  // ==========================================================================
  // 3. REALM (Standings & Thrones | Battle Chronicle)
  // ==========================================================================

  _renderPantheon() {
    const state = this.state;
    const player = state?.nations?.[state.playerNationId];
    if (!player) return;
    if (!['standings', 'chronicle'].includes(this.activeTab)) {
      this.activeTab = 'standings';
    }

    this._setHeader('crown', 'Realm', state.sandbox
      ? `Turn ${state.turn} · Sandbox · No victory limit`
      : `Turn ${state.turn} · Hold ${state.requiredThronePts} throne points for two turns to win.`, [
      { id: 'standings', label: 'Standings & Thrones' },
      { id: 'chronicle', label: 'Battle Chronicle' },
    ]);

    if (this.activeTab === 'standings') {
      this._renderStandingsTab(player);
    } else {
      this._renderChronicleTab(player);
    }
  }

  _renderStandingsTab(player) {
    const state = this.state;
    const provinces = state.map?.provinces || [];
    const reqPts = state.requiredThronePts || 5;
    const thronePtsByNation = {};
    for (const n of Object.values(state.nations)) {
      thronePtsByNation[n.id] = GameState.getNationIncome(state, n.id)?.thronePts || 0;
    }

    const nations = Object.values(state.nations).sort((a, b) => {
      if (Boolean(a.alive) !== Boolean(b.alive)) return a.alive ? -1 : 1;
      if (thronePtsByNation[b.id] !== thronePtsByNation[a.id]) {
        return thronePtsByNation[b.id] - thronePtsByNation[a.id];
      }
      const provA = provinces.filter((p) => p.ownerId === a.id).length;
      const provB = provinces.filter((p) => p.ownerId === b.id).length;
      return provB - provA;
    });

    const nationRows = nations
      .map((n) => {
        const provCount = provinces.filter((p) => p.ownerId === n.id).length;
        const armyCount = state.armies.filter((a) => a.nationId === n.id && a.alive !== false).length;
        const pts = thronePtsByNation[n.id] || 0;
        const isMe = n.id === player.id;
        let statusBadge = !n.alive ? '<span class="badge">Fallen</span>' : '<span class="badge">Active</span>';
        // Sandbox cleanly suppresses near-victory & countdown alerts!
        if (n.alive && !state.sandbox) {
          if (n.ascensionCountdown && n.ascensionCountdown > 0) {
            statusBadge = `<span class="badge badge-danger">Ascending (${n.ascensionCountdown}t)</span>`;
          } else if (!isMe && pts >= Math.max(1, reqPts - 1)) {
            statusBadge = `<span class="badge badge-warn">Near Victory</span>`;
          }
        }
        return `
          <tr class="${isMe ? 'is-player' : ''}">
            <td><strong>${escapeHtml(n.name)}</strong>${isMe ? ' <span class="badge badge-bronze">You</span>' : ''}</td>
            <td class="num"><strong>${pts}</strong>${state.sandbox ? '' : ` / ${reqPts}`}</td>
            <td class="num">${provCount}</td>
            <td class="num">${armyCount}</td>
            <td>${statusBadge}</td>
          </tr>
        `;
      })
      .join('');

    const thrones = provinces.filter((p) => p.spire && SPIRE_TYPES[p.spire]?.isThrone);
    const throneRows = thrones
      .map((p) => {
        const sp = SPIRE_TYPES[p.spire];
        const claimedBy = p.throneClaimedBy ? state.nations[p.throneClaimedBy]?.name : null;
        const heldBy = p.ownerId ? state.nations[p.ownerId]?.name : 'Independent';
        return `
          <tr>
            <td><strong>${escapeHtml(sp.name)}</strong></td>
            <td>${escapeHtml(p.name)}</td>
            <td class="num">${sp.ascensionPoints} ${sp.ascensionPoints === 1 ? 'pt' : 'pts'}</td>
            <td>${claimedBy ? `<span class="badge badge-bronze">Claimed: ${escapeHtml(claimedBy)}</span>` : escapeHtml(heldBy)}</td>
            <td>
              <button class="btn btn-xs btn-iron" data-action="locate-prov" data-prov-id="${p.id}" type="button">Locate</button>
            </td>
          </tr>
        `;
      })
      .join('');

    this.elBody.innerHTML = `
      <div class="section-block">
        <h3 class="section-heading">Realm standings</h3>
        <table class="iron-table">
          <thead>
            <tr><th>Realm</th><th>Throne Pts</th><th>Tiles</th><th>Armies</th><th>Status</th></tr>
          </thead>
          <tbody>${nationRows}</tbody>
        </table>
      </div>
      <div class="section-block">
        <h3 class="section-heading">Ascension Thrones</h3>
        <table class="iron-table">
          <thead>
            <tr><th>Throne</th><th>Tile</th><th>Throne Pts</th><th>Control</th><th></th></tr>
          </thead>
          <tbody>${throneRows || '<tr><td colspan="5" class="dim">No Ascension Thrones on this map.</td></tr>'}</tbody>
        </table>
      </div>
    `;
  }

  _renderChronicleTab(player) {
    const state = this.state;
    const fought = b => (b.attacker?.nationId ?? b.attackerNationId) === player.id ||
      (b.defender?.nationId ?? b.defenderNationId) === player.id;
    const battles = [...(state.battleHistory || [])].reverse()
      .sort((a, b) => b.turn - a.turn || Number(fought(b)) - Number(fought(a)));

    if (battles.length === 0) {
      this.elBody.innerHTML = `<div class="muted-note">No battles yet. Order a march to a defended tile and end the turn.</div>`;
      return;
    }

    const cards = battles
      .map((b) => {
        const attId = b.attacker?.nationId ?? b.attackerNationId;
        const defId = b.defender?.nationId ?? b.defenderNationId;
        const attName = b.attacker?.nationName || b.attackerName || 'Attacker';
        const defName = b.defender?.nationName || b.defenderName || 'Defender';
        const attStart = b.attacker?.startCount ?? b.attackerStartCount ?? '?';
        const attLeft = b.attacker?.survivedCount ?? b.attackerSurvivors ?? '?';
        const defStart = b.defender?.startCount ?? b.defenderStartCount ?? '?';
        const defLeft = b.defender?.survivedCount ?? b.defenderSurvivors ?? '?';
        const winnerNationId = b.winner === 'attacker' ? attId : b.winner === 'defender' ? defId : b.winnerNationId;
        const winnerName = b.winner === 'attacker' ? attName : b.winner === 'defender' ? defName : (b.winnerName || 'Resolved');
        const winnerIsPlayer = winnerNationId === player.id;
        const involvedPlayer = fought(b);
        const mvpName = typeof b.mvp === 'string' ? b.mvp : b.mvp?.name || b.mvpName || '';
        const rounds = b.totalRounds ?? b.rounds ?? 0;

        const outcomeBadge = involvedPlayer
          ? winnerIsPlayer
            ? '<span class="badge badge-good">Victory</span>'
            : '<span class="badge badge-danger">Defeat</span>'
          : `<span class="badge">${escapeHtml(winnerName)}</span>`;

        return `
          <div class="ledger-card">
            <div class="ledger-card-head">
              <span class="ledger-card-title">Turn ${b.turn} · ${escapeHtml(b.provinceName || 'Battle')}</span>
              ${outcomeBadge}
            </div>
            <div class="ledger-card-desc">
              ${escapeHtml(attName)} (${attStart} &rarr; ${attLeft})
              vs
              ${escapeHtml(defName)} (${defStart} &rarr; ${defLeft})
              ${mvpName ? `<br/><span class="dim">MVP: ${escapeHtml(mvpName)}</span>` : ''}
            </div>
            <div class="ledger-card-foot">
              <span class="dim">${rounds} rounds</span>
              <button class="btn btn-sm btn-bronze" data-action="watch-battle" data-battle-id="${escapeHtml(b.id)}" type="button">
                ${icon('play', 12)} <span>Watch Replay</span>
              </button>
            </div>
          </div>
        `;
      })
      .join('');

    this.elBody.innerHTML = `<div class="card-grid-2">${cards}</div>`;
  }

  // ==========================================================================
  // 4. GAME MENU (Audio, Settings, Save/Load Slots, Codex, New Campaign)
  // ==========================================================================

  _renderMenu() {
    this._setHeader('menu', 'Game Menu', 'Saves, Audio & Campaign Options');
    const prefs = this.callbacks.getPrefs?.() || { replaySpeed: 1 };
    const slots = this.callbacks.listSaveSlots?.() || [];

    const slotsHtml = slots
      .map(
        (s) => `
        <div class="slot-row">
          <div>
            <div><strong>${escapeHtml(s.label)}</strong></div>
            <div class="dim" style="font-size:11px">${s.meta ? escapeHtml(s.meta) : 'Empty slot'}</div>
          </div>
          <div class="slot-actions">
            ${
              s.canSave
                ? `<button class="btn btn-xs btn-bronze" data-action="save-slot" data-slot-key="${escapeHtml(s.key)}" ${s.exists ? 'data-confirm="Confirm Overwrite?"' : ''} type="button">Save</button>`
                : ''
            }
            ${
              s.exists
                ? `<button class="btn btn-xs btn-iron" data-action="load-slot" data-slot-key="${escapeHtml(s.key)}" type="button">Load</button>
                   <button class="btn btn-xs btn-ghost" data-action="delete-slot" data-slot-key="${escapeHtml(s.key)}" data-confirm="Confirm Delete?" type="button" title="Delete">${icon('trash', 12)}</button>`
                : ''
            }
          </div>
        </div>
      `
      )
      .join('');

    const volPct = Math.round((sound.volume ?? 0.6) * 100);

    this.elBody.innerHTML = `
      <div class="menu-grid">
        <div>
          <h3 class="section-heading">Settings &amp; Guide</h3>
          <div class="setting-row">
            <span>Sound Effects</span>
            <button class="btn btn-sm btn-iron" data-action="toggle-mute" type="button">
              ${icon(sound.muted ? 'mute' : 'volume', 14)}
              <span>${sound.muted ? 'Muted' : 'Enabled'}</span>
            </button>
          </div>
          <div class="setting-row">
            <span>Volume (${volPct}%)</span>
            <input class="iron-range" type="range" min="0" max="100" value="${volPct}" data-control="volume-slider" aria-label="Sound Volume" style="width:130px" />
          </div>
          <div class="setting-row">
            <span>Battle Replay Speed</span>
            <div class="seg-row" style="width:140px">
              ${[1, 2, 4]
                .map(
                  (spd) =>
                    `<button class="seg-btn${Number(prefs.replaySpeed || 1) === spd ? ' active' : ''}" data-action="set-pref-speed" data-speed="${spd}" type="button">${spd}x</button>`
                )
                .join('')}
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:14px">
            <button class="btn btn-bronze" data-action="launch-debug-battle" type="button">${icon('sword', 14)} <span>Epic Battle Debug (840v840)</span></button>
            <button class="btn btn-iron" data-action="open-codex" type="button">${icon('book', 14)} <span>Rules Guide</span></button>
            <button class="btn btn-iron" data-action="toggle-fullscreen" type="button">${icon('maximize', 14)} <span>Toggle Fullscreen</span></button>
            <button class="btn btn-crimson" data-action="new-campaign" data-confirm="Confirm Exit?" type="button">${icon('refresh', 14)} <span>Return to Campaign Setup</span></button>
          </div>
        </div>
        <div>
          <h3 class="section-heading">Saved Campaigns</h3>
          ${slotsHtml || '<div class="muted-note">No save slots available.</div>'}
        </div>
      </div>
    `;
  }

  // ==========================================================================
  // 5. VICTORY / DEFEAT MODAL (With Sandbox Continuation!)
  // ==========================================================================

  _renderVictory() {
    const state = this.state;
    const player = state?.nations?.[state.playerNationId];
    const winnerId = this.context.winnerId ?? state?.winnerId ?? state?.winner ?? null;
    const reason = this.context.reason ?? state?.victoryReason ?? '';
    const won = Boolean(player && !state.playerEliminated && winnerId === player.id);

    this._setHeader(won ? 'crown' : 'skull', won ? 'Ascension Achieved' : 'Defeat', player?.name);

    const provinces = state?.map?.provinces || [];
    const provCount = provinces.filter((p) => p.ownerId === player?.id).length;
    const thronePts = player ? GameState.getNationIncome(state, player.id)?.thronePts || 0 : 0;
    const stats = player?.stats || {};
    let fought = 0, wins = 0, slain = 0;
    if (stats.battlesFought == null || stats.battlesWon == null || stats.unitsSlain == null) {
      for (const b of state.battleHistory || []) {
        const attacking = (b.attacker?.nationId ?? b.attackerNationId) === player.id;
        if (!attacking && (b.defender?.nationId ?? b.defenderNationId) !== player.id) continue;
        fought++;
        if (b.winner === (attacking ? 'attacker' : 'defender') || b.winnerNationId === player.id) wins++;
        const enemy = attacking ? 'defender' : 'attacker';
        const start = b[enemy]?.startCount ?? b[`${enemy}StartCount`] ?? 0;
        const left = b[enemy]?.survivedCount ?? b[`${enemy}Survivors`] ?? start;
        slain += b[enemy]?.losses ?? Math.max(0, start - left);
      }
    }

    this.elBody.innerHTML = `
      <div class="victory-hero">
        <div class="victory-crest">${icon(won ? 'crown' : 'skull', 28)}</div>
        <h2 class="outcome-title ${won ? 'victory' : 'defeat'}">${won ? 'You Ascend the Throne of Ash' : 'Dominion Shattered'}</h2>
        <p class="outcome-sub">${escapeHtml(reason || (won ? 'The shattered pantheon kneels before your Dominion.' : 'A rival god has claimed supreme dominion over the realm.'))}</p>
        <div class="victory-stats-grid">
          <div class="outcome-stat-box"><div class="outcome-stat-label">Turns</div><div class="outcome-stat-val num">${state?.turn || 1}</div></div>
          <div class="outcome-stat-box"><div class="outcome-stat-label">Tiles</div><div class="outcome-stat-val num">${provCount}</div></div>
          <div class="outcome-stat-box"><div class="outcome-stat-label">Throne Pts</div><div class="outcome-stat-val num">${thronePts}</div></div>
          <div class="outcome-stat-box"><div class="outcome-stat-label">Battles Won</div><div class="outcome-stat-val num">${stats.battlesWon ?? wins}</div></div>
          <div class="outcome-stat-box"><div class="outcome-stat-label">Battles Fought</div><div class="outcome-stat-val num">${stats.battlesFought ?? fought}</div></div>
          <div class="outcome-stat-box"><div class="outcome-stat-label">Units Slain</div><div class="outcome-stat-val num">${stats.unitsSlain ?? slain}</div></div>
        </div>
        <div class="outcome-actions" style="margin-top:8px">
          ${state.playerEliminated ? '' : '<button class="btn btn-bronze" data-action="continue-sandbox" type="button">Continue in Sandbox</button>'}
          <button class="btn btn-crimson" data-action="new-campaign" data-confirm="Confirm Exit?" type="button">Return to Setup</button>
        </div>
      </div>
    `;
  }

  // ==========================================================================
  // 6. RULES GUIDE (CODEX)
  // ==========================================================================

  _renderCodex() {
    this._setHeader('book', 'Rules Guide', 'Your first turn');
    this.elBody.innerHTML = `
      <div class="card-grid-2">
        <div class="ledger-card">
          <div class="ledger-card-title">1. Choose a destination</div>
          <div class="ledger-card-desc">
            Click any land tile to plan a march. <strong>Shift-click</strong> to inspect first. Roads and open ground cost 1 MP, rough ground 2. Gold or red tracks end at this turn’s stop; dashes continue next turn. Armies claim empty tiles as they move and stop for battle. All orders resolve on <strong>End Turn</strong>.
          </div>
        </div>
        <div class="ledger-card">
          <div class="ledger-card-title">2. Raise reinforcements</div>
          <div class="ledger-card-desc">
            <strong>Muster [R]</strong> queues troops at your capital or citadels. Set a rally point to reinforce a host or friendly tile after battles. If the route is cut, troops stay at the fort.
          </div>
        </div>
        <div class="ledger-card">
          <div class="ledger-card-title">3. Choose your magic</div>
          <div class="ledger-card-desc">
            <strong>Magic [G]</strong> sets what your mages study each turn. Research Construction to forge gear. Search your lands for hidden sites that yield gems for rituals and gear.
          </div>
        </div>
        <div class="ledger-card">
          <div class="ledger-card-title">4. End the turn</div>
          <div class="ledger-card-desc">
            Press <strong>Space</strong> to resolve orders and watch your battles. Open <strong>Realm [P]</strong> to locate thrones. Capture enough throne points and hold them for two turns to win.
          </div>
        </div>
      </div>
    `;
  }

  // ==========================================================================
  // INTERACTION HANDLERS
  // ==========================================================================

  _handleBodyClick(e) {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.confirm && !confirmAction(btn, btn.dataset.confirm)) return;
    const action = btn.dataset.action;

    switch (action) {
      case 'cancel-order':
        this.callbacks.onCancelOrder?.(Number(btn.dataset.index));
        break;
      case 'pick-citadel':
        this.selectedCitadelId = Number(btn.dataset.provId);
        sound.playClick();
        this.refresh();
        break;
      case 'filter-recruit':
        this.recruitFilter = btn.dataset.filter || 'all';
        sound.playClick();
        this.refresh();
        break;
      case 'pick-recruit-unit': {
        const uid = btn.dataset.unitId;
        if (uid) {
          this.selectedRecruitUnitId = uid;
          const u = getUnitDef(uid);
          this.recruitQty = u?.isCommander ? 1 : (GameState.getRecommendedRecruitBatch(uid) || 5);
          sound.playClick();
          this.refresh();
        }
        break;
      }
      case 'muster-qty': {
        const u = getUnitDef(this.selectedRecruitUnitId);
        if (!u?.isCommander) {
          if (btn.dataset.set != null) {
            this.recruitQty = Math.max(1, Math.min(25, Number(btn.dataset.set) || 1));
          } else if (btn.dataset.delta != null) {
            this.recruitQty = Math.max(1, Math.min(25, (this.recruitQty || 1) + Number(btn.dataset.delta)));
          }
          sound.playClick();
          this.refresh();
        }
        break;
      }
      case 'toggle-muster-repeat':
        this.recruitRepeat = !this.recruitRepeat;
        sound.playClick();
        this.refresh();
        break;
      case 'muster-selected':
        this.callbacks.onQueueRecruit?.(
          Number(btn.dataset.provId),
          btn.dataset.unitId,
          Number(btn.dataset.count) || 1,
          this.recruitRepeat
        );
        break;
      case 'queue-unit':
        this.callbacks.onQueueRecruit?.(
          Number(btn.dataset.provId),
          btn.dataset.unitId,
          Number(btn.dataset.count) || 1,
          false
        );
        break;
      case 'toggle-repeat':
        this.callbacks.onToggleRecruitRepeat?.(Number(btn.dataset.provId), Number(btn.dataset.index));
        break;
      case 'remove-queue':
        this.callbacks.onRemoveRecruitItem?.(Number(btn.dataset.provId), Number(btn.dataset.index));
        break;
      case 'set-research':
        this.callbacks.onSetResearchTarget?.(btn.dataset.school);
        break;
      case 'cast-ritual':
        this.callbacks.onCastRitual?.(
          btn.dataset.spellId,
          this.selectedTargetProvId,
          this.selectedCasterArmyId
        );
        break;
      case 'filter-forge':
        this.forgeSlotFilter = btn.dataset.slot || 'all';
        sound.playClick();
        this.refresh();
        break;
      case 'toggle-locked-gear':
        this.showLockedGear = !this.showLockedGear;
        this.refresh();
        break;
      case 'forge-artifact':
        this.callbacks.onForgeArtifact?.(btn.dataset.artifactId);
        break;
      case 'equip-artifact':
        this.callbacks.onEquipArtifact?.(btn.dataset.armyId, btn.dataset.artifactId);
        break;
      case 'unequip-artifact':
        this.callbacks.onUnequipArtifact?.(btn.dataset.armyId, btn.dataset.slot);
        break;
      case 'locate-prov':
        this.close();
        this.callbacks.onLocateProvince?.(Number(btn.dataset.provId));
        break;
      case 'watch-battle':
        this.close();
        this.callbacks.onWatchBattleById?.(btn.dataset.battleId);
        break;
      case 'toggle-mute':
        sound.toggleMute();
        this.callbacks.onAudioChanged?.();
        this.refresh();
        break;
      case 'set-pref-speed':
        this.callbacks.onSetPrefSpeed?.(Number(btn.dataset.speed) || 1);
        this.refresh();
        break;
      case 'launch-debug-battle':
        this.close();
        this.callbacks.onLaunchDebugBattle?.();
        break;
      case 'open-codex':
        this.open('codex', this.state);
        break;
      case 'toggle-fullscreen':
        if (!document.fullscreenElement) {
          document.documentElement.requestFullscreen?.().catch(() => {});
        } else {
          document.exitFullscreen?.().catch(() => {});
        }
        break;
      case 'save-slot':
        this.callbacks.onSaveSlot?.(btn.dataset.slotKey);
        this.refresh();
        break;
      case 'load-slot':
        this.callbacks.onLoadSlot?.(btn.dataset.slotKey);
        break;
      case 'delete-slot':
        this.callbacks.onDeleteSlot?.(btn.dataset.slotKey);
        this.refresh();
        break;
      case 'continue-sandbox':
        this.close();
        this.callbacks.onContinueSandbox?.();
        break;
      case 'new-campaign':
        this.close();
        this.callbacks.onReturnToSetup?.();
        break;
      default:
        break;
    }
  }

  _handleBodyChange(e) {
    const sel = e.target.closest('select[data-control]');
    if (!sel) return;
    const ctrl = sel.dataset.control;
    if (ctrl === 'ritual-caster') this.selectedCasterArmyId = sel.value;
    else if (ctrl === 'ritual-target') this.selectedTargetProvId = Number(sel.value);
    else if (ctrl === 'equip-army') this.selectedEquipArmyId = sel.value;
    else if (ctrl === 'rally') {
      const [kind, id] = sel.value.split(':');
      this.callbacks.onSetRally?.(this.selectedCitadelId, kind === 'tile' ? Number(id) : null, kind === 'army' ? id : null);
    }
    else return;
    this.render();
    this.elBody.querySelector(`select[data-control="${ctrl}"]`)?.focus({ preventScroll: true });
  }

  _handleBodyInput(e) {
    const rng = e.target.closest('input[data-control="volume-slider"]');
    if (!rng) return;
    const pct = Math.max(0, Math.min(100, Number(rng.value) || 0));
    sound.volume = pct / 100;
    const row = rng.closest('.setting-row');
    const lbl = row?.querySelector('span');
    if (lbl) lbl.textContent = `Volume (${pct}%)`;
    this.callbacks.onAudioChanged?.();
  }
}
