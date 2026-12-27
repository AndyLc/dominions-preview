// ============================================================================
// THRONES OF ASH — Streamlined Dark-Iron Modal Manager
// Recruit (Batch 1-Click) • Magic (Research/Rituals/Forge) • Realm • Menu • Victory • Codex
// Zero Unicode Emojis — Crisp SVG Icons Only
// ============================================================================

import { tileReport } from '../engine/vision.js';
import * as GameState from '../engine/gameState.js';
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
import { getUnitDef } from '../data/units.js';
import { PEOPLES } from '../data/peoples.js';
import { INDEPENDENTS, MOOD_LABEL } from '../data/independents.js';
import { unitArt } from './format.js';
import { icon, pathIcon } from './icons.js';
import { getArmyMagePaths, getCommanderPaths } from './commandPanel.js';
import { renderManage } from './managePanel.js';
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
    this.state = state;
    this.currentType = resolvedType;
    this.context = ctx;

    if (resolvedType === 'grimoire') {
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

    this.elContainer?.classList.remove('modal-sm', 'modal-md', 'modal-lg');
    this.elTabs.innerHTML = '';
    this.elTabs.classList.add('hidden');
    this.elFooter.innerHTML = '';
    this.elFooter.classList.add('hidden');
    if (this.elBtnClose) {
      this.elBtnClose.classList.toggle('hidden', this.currentType === 'victory');
    }

    switch (this.currentType) {
      case 'manage':
        this.elContainer?.classList.add('modal-lg');
        this._setHeader('castle', 'Manage', 'Select a holding or a commander to go there');
        renderManage(this.elBody, this.state);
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
      research: 'Choose one school. Your mages study it automatically each turn. Battle spells marked with gems burn only what the caster carries.',
      rituals: 'Choose a mage and a target. Each mage can cast once per turn. Rituals spend treasury gems, not the gems mages carry.',
      forge: 'Forge with treasury gems, then equip an item from the vault.',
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
            .map((sp) => sp.gemCost > 0
              ? `${sp.name} (${sp.gemCost} ${MAGIC_PATHS[sp.path].name} gem${sp.gemCost === 1 ? '' : 's'}${sp.kind === 'combat' ? '' : ', ritual'})`
              : sp.name);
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
    const freeGems = (p) => GameState.getAvailableGems(state, player.id, p);
    const caster = mageArmies.find((a) => a.id === this.selectedCasterArmyId)
      || mageArmies.find(a => rituals.some(sp => freeGems(sp.path) >= sp.gemCost &&
        ritualCasters(a, sp).some(cmd => !cmd.actedThisTurn))) || mageArmies[0];
    this.selectedCasterArmyId = caster.id;

    const allProvs = state.map?.provinces || [];
    const targetProv = allProvs.find((p) => p.passable && p.id === this.selectedTargetProvId) || allProvs[caster.provinceId];
    this.selectedTargetProvId = targetProv?.id ?? 0;
    const hasFriendlyLand = [targetProv.id, ...targetProv.neighbors].some(id => allProvs[id]?.ownerId === player.id);

    // Non-zero gem strip
    const gemPills = PATH_LIST.filter((p) => freeGems(p) > 0)
      .map((p) => {
        const meta = MAGIC_PATHS[p];
        return `<span class="path-pill" style="--path:${escapeHtml(meta.color)}">${pathIcon(p, 12)} ${meta.name} ${freeGems(p)}</span>`;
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
        const stock = freeGems(sp.path);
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
        <div class="path-pill-row">${gemPills || '<span class="dim">No gems free in the treasury</span>'}</div>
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
        const stock = GameState.getAvailableGems(state, player.id, art.path);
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
              <span class="path-pill" style="--path:${escapeHtml(meta.color)}">${pathIcon(art.path, 12)} ${meta.name} ${art.pathLevel || 1} · ${stock} in treasury</span>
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
    // Foreign wars are only recorded where someone was there to see them.
    const battles = [...(state.battleHistory || [])].reverse()
      .filter(b => fought(b) || state.revealMap ||
        (b.provinceId != null && tileReport(state, b.provinceId).turn >= b.turn))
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
    const seed = this.state?.seed ?? this.state?.map?.seed;
    this._setHeader('menu', 'Game Menu', seed != null ? `Map Seed #${seed} · Saves, Audio & Campaign Options` : 'Saves, Audio & Campaign Options');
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
          <div class="setting-row">
            <span>Set Up Before Battles</span>
            <div class="seg-row" style="width:240px">
              ${[['always', 'All'], ['large', 'Large'], ['never', 'None']]
                .map(
                  ([value, label]) =>
                    `<button class="seg-btn${(prefs.battlePause || 'always') === value ? ' active' : ''}" data-action="set-battle-pause" data-value="${value}" type="button">${label}</button>`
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
    this._setHeader('book', 'Rules Guide', 'Controls & Campaign Basics');
    this.elBody.innerHTML = `
      <div class="card-grid-2">
        <div class="ledger-card">
          <div class="ledger-card-title">1. Left-Click Select · Right-Click March or Intercept</div>
          <div class="ledger-card-desc">
            <strong>Left-click</strong> selects a tile. Pick one of its commanders (Shift-click for several), then <strong>Right-click</strong> a tile to plot a march, or <strong>Right-click an enemy army</strong> to issue a crimson <strong>Follow &amp; Attack</strong> order. Standard marches resolve first, then pursuers track their target's new position along the shortest passable path. <strong>V</strong> turns full visibility on or off.
          </div>
        </div>
        <div class="ledger-card">
          <div class="ledger-card-title">2. Armies &amp; Recruitment</div>
          <div class="ledger-card-desc">
            Press <strong>R</strong> on a tile you hold to recruit and manage its troops. <strong>Click</strong> a unit to recruit one, <strong>Shift-click</strong> for five, <strong>right-click</strong> to take one back. The queue sits at the top; units shown grey will not arrive next turn. <strong>Repeat</strong> trains the whole list again and again. To move troops, click or box-select them, then click the army they should join. Troops need a commander to march. <strong>Manage [T]</strong> lists every holding and commander.
          </div>
        </div>
        <div class="ledger-card">
          <div class="ledger-card-title">3. Dominions 6 Commander Orders</div>
          <div class="ledger-card-desc">
            Commanders can <strong>Sneak</strong> (−1 MP stealth march), <strong>Hide</strong> (conceal from enemy pursuit + ambush bonus), <strong>Maintain Siege</strong> (+35% wall damage), <strong>Storm Castle</strong> (direct breach assault), and <strong>Construct</strong> Watchtowers, Citadels, or Temple Shrines. Priests also <strong>Preach</strong> &amp; <strong>Sanctify</strong>; Mages <strong>Study</strong>, <strong>Search</strong>, &amp; cast <strong>Rituals</strong>.
          </div>
        </div>
        <div class="ledger-card">
          <div class="ledger-card-title">4. Battles</div>
          <div class="ledger-card-desc">
            <strong>Battle plan</strong> sets where each group stands, its formation, its orders and the spells your mages cast. Split a unit into groups to post them apart. When a fight begins you can still move groups and change orders and spells before you press <strong>Start</strong>.
          </div>
        </div>
        <div class="ledger-card">
          <div class="ledger-card-title">5. End Turn (Two-Phase WeGo)</div>
          <div class="ledger-card-desc">
            Press <strong>Space</strong> to resolve turns: Phase 1 standard marches execute first, then Phase 2 reactive pursuits intercept moving enemies, followed by battles, sieges, construction, and recruitment. Capture and hold enough <strong>Ascension Thrones</strong> to win.
          </div>
        </div>
        <div class="ledger-card">
          <div class="ledger-card-title">6. Independents</div>
          <div class="ledger-card-desc">
            Every den, camp, crypt and cove on the map has a population. It grows, sends out bands, and settles new ground when it is crowded. March onto the home to end it for good; each one pays gold and gems. Raiders pillage open land and capture villages and mines left unguarded, so garrison your borders. Each people keeps to its own country and every group goes by a name of its own, so the Amazons of a deep wood and the hill clans above it field quite different troops. Not everyone wants a fight: hoburgs, stags and the fae leave you alone until you strike first or crowd their woods. They all fight each other too, and what you clear out may have been keeping something worse away.
          </div>
        </div>
        <details class="ledger-card bestiary">
          <summary class="ledger-card-title">Who lives in the wilds</summary>
          <div class="bestiary-list">${Object.values(INDEPENDENTS).map((k) => `
            <div>
              <img src="${unitArt(getUnitDef((k.leader && k.solitary ? k.leader : k.mix[0])[0]))}" alt="" loading="lazy" />
              <span><strong>${escapeHtml(k.name)}</strong> · ${MOOD_LABEL[k.mood]}<br />${escapeHtml(k.desc)}</span>
            </div>`).join('')}</div>
        </details>
        <details class="ledger-card bestiary">
          <summary class="ledger-card-title">Peoples of the free lands</summary>
          <div class="bestiary-list">${Object.values(PEOPLES).map((k) => `
            <div>
              <img src="${unitArt(getUnitDef(k.mixes[0][0][0]), k.color)}" alt="" loading="lazy" />
              <span><strong>${escapeHtml(k.name)}</strong><br />${escapeHtml(k.desc)}</span>
            </div>`).join('')}</div>
        </details>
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
      case 'locate-army':
        this.close();
        this.callbacks.onLocateArmy?.(btn.dataset.armyId);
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
      case 'set-battle-pause':
        this.callbacks.onSetBattlePause?.(btn.dataset.value);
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
