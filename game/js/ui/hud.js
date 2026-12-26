// ============================================================================
// THRONES OF ASH — Ultra-Minimal Campaign HUD & Single Floating Inspector Card
// Slim 48px Top Bar • Single Bottom-Left Inspector • Indie Defenders • Zero Emojis
// ============================================================================

import * as GameState from '../engine/gameState.js';
import { estimateBattleOdds } from '../engine/combat.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import {
  MAGIC_PATHS,
  PATH_LIST,
  RESEARCH_SCHOOLS,
  RESEARCH_TIER_COSTS,
  MAX_RESEARCH_TIER,
  TERRAIN_TYPES,
  SPIRE_TYPES,
  POI_TYPES,
} from '../data/constants.js';
import { getUnitDef } from '../data/units.js';
import {
  ARTIFACTS_BY_ID,
  EQUIPMENT_SLOTS,
  normalizeEquipmentItems,
  isOffhandLockedByTwoHand,
} from '../data/spells.js';
import { getPortraitDataURL, getUnitArtDataURL, getSpireArtDataURL } from '../render/sprites.js';
import { icon, pathIcon, seasonIcon, factionCrest, realmName } from './icons.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDelta(n) {
  const v = Math.round(n || 0);
  if (v > 0) return `+${v}`;
  if (v < 0) return `-${Math.abs(v)}`;
  return '+0';
}

export function getCommanderPaths(commander) {
  const unit = getUnitDef(commander.commanderUnitId || commander.unitId);
  const out = { ...unit?.paths };
  for (const id of Object.values(commander.items || {})) {
    const boosts = ARTIFACTS_BY_ID[id]?.bonuses?.pathBoost;
    for (const [path, level] of Object.entries(boosts || {})) {
      out[path] = (out[path] || 0) + level;
    }
  }
  return out;
}

export function getArmyMagePaths(army) {
  const out = getCommanderPaths(army);
  for (const sub of army.subCommanders || []) {
    for (const [path, level] of Object.entries(getCommanderPaths(sub))) {
      out[path] = Math.max(out[path] || 0, level);
    }
  }
  return out;
}

export function isSoloMageArmy(army) {
  if (!army) return false;
  const mage = Object.values(getArmyMagePaths(army)).some(level => level > 0);
  return mage && GameState.getArmyTotalCount(army) <= 1;
}

export function getTroopMergeOptions(state, selected) {
  const destination = selected.movePath?.at(-1) ?? selected.targetProvinceId;
  const excludeArmyIds = state.armies.filter(a => {
    if (!a.alive || a.id === selected.id || a.provinceId !== selected.provinceId ||
        a.nationId !== selected.nationId) return false;
    if (['search_here', 'auto_search', 'site_search', 'auto_research'].includes(a.stance)) return true;
    if (a.targetProvinceId != null && (a.movePath?.at(-1) ?? a.targetProvinceId) !== destination) return true;
    const mage = Object.values(getArmyMagePaths(a)).some(level => level > 0);
    // Never pull a stationary mage into a marching host, even if it has an escort.
    return mage && (GameState.getArmyTotalCount(a) <= 1 ||
      (a.targetProvinceId == null && selected.targetProvinceId != null));
  }).map(a => a.id);
  return { preferredArmyId: selected.id, excludeArmyIds };
}

function tileDetails(tile) {
  const def = POI_TYPES[tile.poi];
  const details = [`Tile ${tile.col + 1}, ${tile.row + 1}`, `${tile.road ? 'Road · ' : ''}${tile.moveCost} MP`];
  if (def?.researchBonus) details.push(`+${def.researchBonus} research`);
  if (def?.population) details.push(`${tile.population.toLocaleString()} people`);
  return `<div class="muted-note">${details.join(' · ')}${def ? `<br>${escapeHtml(tile.looted ? 'Treasury plundered.' : def.desc)}` : ''}</div>`;
}

function canRecruitInProvince(prov) {
  return prov && (prov.spire === 'citadel' || prov.spire === 'great_spire');
}

function computeThreatTier(defPower, totalCount) {
  if (totalCount <= 0 || defPower <= 0) return { label: 'Undefended', cls: 'badge-good' };
  if (defPower < 260) return { label: 'Light', cls: 'badge-good' };
  if (defPower < 540) return { label: 'Moderate', cls: 'badge-bronze' };
  if (defPower < 920) return { label: 'Strong', cls: 'badge-warn' };
  return { label: 'Elite', cls: 'badge-danger' };
}

function mapOddsToBadge(odds) {
  const cls = { Even: 'badge-bronze', Risky: 'badge-warn', Deadly: 'badge-danger' };
  const labels = { Favored: 'Strongly favored', Likely: 'Favored', Free: 'Strongly favored' };
  return { label: labels[odds.short] || odds.short, cls: cls[odds.short] || 'badge-good' };
}

function roleLabel(u) {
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

function indieThreat(info) {
  if (!info.totalCount) return { label: 'Undefended', cls: 'badge-good' };
  const cls = { weak: 'badge-good', moderate: 'badge-bronze', strong: 'badge-warn', elite: 'badge-danger' };
  const level = info.threatLevel;
  return { label: level === 'weak' ? 'Light' : level[0].toUpperCase() + level.slice(1), cls: cls[level] };
}

function getActiveTactic(army) {
  const f = army.formation || 'line';
  const d = army.doctrine || 'balanced';
  if (f === 'wedge' || d === 'evocation') return 'aggressive';
  if (f === 'phalanx' || f === 'guard_cmd' || d === 'buff') return 'defensive';
  return 'balanced';
}

export class CampaignHUD {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.state = null;
    this.selectedProvinceId = null;
    this.selectedArmyId = null;
    this.lastArmyId = null;
    this.gearOpen = false;

    this._cacheElements();
    this._bindEvents();
  }

  _cacheElements() {
    this.elCrest = document.getElementById('empire-crest');
    this.elEmpireName = document.getElementById('empire-name');
    this.elSeasonIcon = document.getElementById('season-icon');
    this.elTurnText = document.getElementById('turn-text');
    this.elThronesBtn = document.getElementById('thrones-tracker');
    this.elThronesPips = document.getElementById('thrones-pips');
    this.elThronesScore = document.getElementById('thrones-score');
    this.elRivalAlert = document.getElementById('rival-throne-alert');

    this.elResGold = document.getElementById('res-gold');
    if (this.elResGold?.querySelector('.metric-svg')) {
      this.elResGold.querySelector('.metric-svg').innerHTML = icon('coin', 15);
    }
    this.elResIron = document.getElementById('res-iron');
    if (this.elResIron?.querySelector('.metric-svg')) {
      this.elResIron.querySelector('.metric-svg').innerHTML = icon('anvil', 15);
    }
    this.elResGemsBtn = document.getElementById('res-gems');
    this.elGemsTotalText = document.getElementById('gems-total-text');
    this.elGemsPopover = document.getElementById('gems-popover');

    this.elResearchBtn = document.getElementById('btn-research-progress');
    this.elResearchLabel = document.getElementById('research-label');
    this.elResearchBarFill = document.getElementById('research-bar-fill');

    this.elHostDock = document.getElementById('host-dock');

    this.elInspectorCard = document.getElementById('inspector-card');
    this.elInspectorHero = document.getElementById('inspector-hero');
    this.elInspectorHeroArt = document.getElementById('inspector-hero-art');
    this.elInspectorTitle = document.getElementById('inspector-title');
    this.elInspectorSubtitle = document.getElementById('inspector-subtitle');
    this.elInspectorModeTabs = document.getElementById('inspector-mode-tabs');
    this.elBtnCloseInspector = document.getElementById('btn-close-inspector');
    this.elInspectorBody = document.getElementById('inspector-body');

    this.elChronicleStrip = document.getElementById('btn-chronicle-strip');
    this.elTickerFeed = document.getElementById('event-ticker-feed');
    this.elBattleHistoryCount = document.getElementById('battle-history-count');
    this.elBtnEndTurn = document.getElementById('btn-end-turn');
    this.elIdleArmyCount = document.getElementById('idle-army-count');
  }

  _bindEvents() {
    if (this.elThronesBtn) {
      this.elThronesBtn.addEventListener('click', () => this.callbacks.onOpenModal?.('pantheon', { tab: 'standings' }));
    }

    if (this.elResearchBtn) {
      this.elResearchBtn.addEventListener('click', () => this.callbacks.onOpenModal?.('grimoire', { tab: 'research' }));
    }

    if (this.elResGemsBtn) {
      this.elResGemsBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || (e.key === 'Escape' && !this.elGemsPopover.classList.contains('hidden'))) {
          e.preventDefault();
          if (!e.repeat) this.elGemsPopover.classList.toggle('hidden');
        }
      });
      this.elResGemsBtn.addEventListener('blur', () => this.elGemsPopover.classList.remove('hidden'));
      this.elResGemsBtn.addEventListener('click', () => {
        this.callbacks.onOpenModal?.('grimoire', { tab: 'rituals' });
      });
    }

    if (this.elBtnCloseInspector) {
      this.elBtnCloseInspector.addEventListener('click', () => {
        this.callbacks.onClearSelection?.();
      });
    }

    if (this.elInspectorModeTabs) {
      this.elInspectorModeTabs.addEventListener('click', (e) => {
        const btn = e.target.closest('.mode-tab-btn');
        if (!btn) return;
        if (btn.dataset.mode === 'province') this.callbacks.onSelectProvince?.(this.selectedProvinceId);
        else this.callbacks.onSelectArmy?.(this.lastArmyId);
      });
    }

    if (this.elInspectorBody) {
      this.elInspectorBody.addEventListener('click', (e) => this._handleInspectorClick(e));
    }

    if (this.elChronicleStrip) {
      this.elChronicleStrip.addEventListener('click', () => {
        this.callbacks.onOpenModal?.('pantheon', { tab: 'chronicle' });
      });
    }

    if (this.elHostDock) {
      this.elHostDock.addEventListener('click', (e) => {
        const card = e.target.closest('.host-card');
        if (!card) return;
        const armyId = card.dataset.armyId;
        const provId = card.dataset.provId != null ? Number(card.dataset.provId) : null;
        if (armyId) this.callbacks.onSelectArmy?.(armyId, provId);
      });
    }

    if (this.elBtnEndTurn) {
      this.elBtnEndTurn.addEventListener('click', () => this.callbacks.onEndTurn?.());
    }
  }

  _handleInspectorClick(e) {
    const btn = e.target.closest('[data-action]');
    if (!btn || !this.state) return;

    const action = btn.dataset.action;
    const provId = btn.dataset.provId != null ? Number(btn.dataset.provId) : this.selectedProvinceId;
    const armyId = btn.dataset.armyId || this.selectedArmyId;

    switch (action) {
      case 'cancel-order':
        this.callbacks.onCancelOrder?.(Number(btn.dataset.index));
        break;
      case 'select-army':
        this.callbacks.onSelectArmy?.(armyId, provId);
        break;
      case 'inspect-target':
        this.callbacks.onSelectProvince?.(provId);
        break;
      case 'march-here':
        this.callbacks.onOrderArmyMove?.(armyId, provId);
        break;
      case 'cancel-move':
        this.callbacks.onCancelArmyMove?.(armyId);
        break;
      case 'recruit-prov':
        this.callbacks.onOpenModal?.('recruit', { provinceId: provId });
        break;
      case 'build-citadel':
        this.callbacks.onBuildCitadel?.(provId);
        break;
      case 'claim-throne':
        this.callbacks.onClaimThrone?.(provId, armyId);
        break;
      case 'set-tactic':
        this.callbacks.onSetArmyTactic?.(armyId, btn.dataset.tactic);
        break;
      case 'cast-ritual':
        this.callbacks.onOpenModal?.('grimoire', { tab: 'rituals', casterArmyId: armyId });
        break;
      case 'merge-armies':
        this.callbacks.onMergeArmies?.(provId);
        break;
      case 'split-army':
        this.callbacks.onSplitArmy?.(armyId);
        break;
      case 'toggle-site-search':
        this.callbacks.onToggleSiteSearch?.(armyId);
        break;
      case 'toggle-stats-drawer':
        this.gearOpen = !this.gearOpen;
        this._renderInspector();
        this.elInspectorBody.scrollTop = 0;
        this.elInspectorBody.querySelector('[data-action="toggle-stats-drawer"]')?.focus({ preventScroll: true });
        break;
      case 'unequip-slot':
        this.callbacks.onUnequipArtifact?.(armyId, btn.dataset.slot);
        break;
      case 'open-forge':
        this.callbacks.onOpenModal?.('grimoire', { tab: 'forge', armyId, slot: btn.dataset.slot });
        break;
      default:
        break;
    }
  }

  update(state, { selectedProvinceId = null, selectedArmyId = null } = {}) {
    if (this.state !== state) {
      this.lastArmyId = null;
      this.gearOpen = false;
    }
    this.state = state;
    const prevArmy = this.selectedArmyId;
    const prevProv = this.selectedProvinceId;
    if (prevArmy !== selectedArmyId || prevProv !== selectedProvinceId) this.gearOpen = false;
    this.selectedProvinceId = selectedProvinceId;
    this.selectedArmyId = selectedArmyId;

    if (selectedArmyId) this.lastArmyId = selectedArmyId;

    if (!state) return;
    this._renderTopBar();
    this._renderHostDock();
    this._renderBottomStrip();
    this._renderInspector();
    if (prevArmy !== selectedArmyId || prevProv !== selectedProvinceId) this.elInspectorBody.scrollTop = 0;
  }

  _renderHostDock() {
    if (!this.elHostDock || !this.state) return;
    const state = this.state;
    const playerId = state.playerNationId;
    const player = state.nations[playerId];
    if (!player) return;
    const faction = FACTIONS_BY_ID[player.factionId] || {};
    const provinces = state.map?.provinces || [];
    const provById = new Map(provinces.map((p) => [p.id, p]));

    const myArmies = state.armies
      .filter((a) => a.alive !== false && a.nationId === playerId)
      .sort((a, b) => GameState.getArmyPower(b, player) - GameState.getArmyPower(a, player));

    if (myArmies.length === 0) {
      this.elHostDock.innerHTML = '';
      this.elHostDock.classList.add('hidden');
      return;
    }
    this.elHostDock.classList.remove('hidden');

    const visible = myArmies.slice(0, 6);
    this.elHostDock.innerHTML = visible
      .map((a) => {
        const cmd = getUnitDef(a.commanderUnitId);
        const art = getUnitArtDataURL(
          cmd?.spriteArchetype || 'knight',
          faction.color || '#4c6b8a',
          faction.secondaryColor || '#cfb57f'
        );
        const cnt = GameState.getArmyTotalCount(a);
        const selected = a.id === this.selectedArmyId;
        const destId =
          Array.isArray(a.movePath) && a.movePath.length > 0
            ? a.movePath[a.movePath.length - 1]
            : a.targetProvinceId;
        const destProv = destId != null ? provById.get(destId) : null;
        const curProv = provById.get(a.provinceId);
        let statusHtml;
        if (destProv) {
          statusHtml = `<span class="host-status ordered">&rarr; ${escapeHtml(destProv.name)}</span>`;
        } else if (a.stance === 'search_here') {
          statusHtml = `<span class="host-status searching">Searching</span>`;
        } else {
          statusHtml = `<span class="host-status idle">${escapeHtml(curProv?.name || 'Idle')}</span>`;
        }
        return `
          <button
            class="host-card${selected ? ' selected' : ''}${!destProv && a.stance !== 'search_here' ? ' awaiting' : ''}"
            data-army-id="${escapeHtml(a.id)}"
            data-prov-id="${a.provinceId}"
            type="button"
            aria-pressed="${selected}"
            title="${escapeHtml(a.name)} · ${cnt} troops in ${escapeHtml(curProv?.name || '')}"
          >
            <span class="host-card-art">
              <img src="${art}" alt="" />
            </span>
            <span class="host-card-body">
              <span class="host-card-top">
                <span class="host-card-name">${escapeHtml(a.name)}</span>
                <span class="host-card-count num">${cnt}</span>
              </span>
              ${statusHtml}
            </span>
          </button>
        `;
      })
      .join('');
  }

  _renderTopBar() {
    const state = this.state;
    const player = state.nations[state.playerNationId];
    if (!player) return;
    const faction = FACTIONS_BY_ID[player.factionId] || {};
    const income = GameState.getNationIncome(state, player.id);

    // Crest & Empire Name
    if (this.elCrest) {
      this.elCrest.innerHTML = factionCrest(player.factionId, 15);
      this.elCrest.style.borderColor = faction.secondaryColor || '#7b633c';
      this.elCrest.style.color = faction.secondaryColor || '#d8ba80';
    }
    if (this.elEmpireName) {
      this.elEmpireName.textContent = realmName(player.factionId, player.name || 'Realm');
      this.elEmpireName.title = player.name || faction.name;
    }

    // Turn & Season
    const season = GameState.getSeasonForTurn(state.turn);
    const shortSeason = String(season?.name || 'Spring').replace(/^(Early|Mid|Late)\s+/i, '');
    if (this.elSeasonIcon) {
      this.elSeasonIcon.innerHTML = seasonIcon(season?.name, 14);
    }
    if (this.elTurnText) {
      this.elTurnText.textContent = `Turn ${state.turn} · ${shortSeason}`;
    }

    // Thrones Diamond Pips & Conditional Rival Warning Badge (Suppressed in Sandbox!)
    const reqPts = state.requiredThronePts || 5;
    const myThrones = income?.thronePts || 0;
    if (this.elThronesPips) {
      const pipTotal = Math.min(8, Math.max(1, reqPts));
      const filled = Math.min(pipTotal, Math.max(0, myThrones));
      let pipsHtml = '';
      for (let i = 0; i < pipTotal; i++) {
        pipsHtml += `<span class="throne-pip${i < filled ? ' filled' : ''}"></span>`;
      }
      this.elThronesPips.innerHTML = pipsHtml;
    }
    if (this.elThronesScore) {
      this.elThronesScore.textContent = state.sandbox ? `${myThrones} · Sandbox` : `${myThrones} / ${reqPts}`;
    }

    if (this.elRivalAlert) {
      let warningText = '';
      if (!state.sandbox) {
        let bestCountdown = null;
        let nearRival = null;
        let nearRivalPts = 0;
        for (const n of Object.values(state.nations)) {
          if (n.id === player.id || !n.alive) continue;
          const nPts = GameState.getNationIncome(state, n.id)?.thronePts || 0;
          if (n.ascensionCountdown && n.ascensionCountdown > 0) {
            if (!bestCountdown || n.ascensionCountdown < bestCountdown.ascensionCountdown) {
              bestCountdown = n;
            }
          } else if (nPts >= Math.max(1, reqPts - 1)) {
            if (!nearRival || nPts > nearRivalPts) {
              nearRival = n;
              nearRivalPts = nPts;
            }
          }
        }
        if (bestCountdown) {
          warningText = `${realmName(bestCountdown.factionId, bestCountdown.name)}: ${bestCountdown.ascensionCountdown}t`;
        } else if (nearRival) {
          warningText = `${realmName(nearRival.factionId, nearRival.name)} ${nearRivalPts}/${reqPts}`;
        }
      }
      if (warningText) {
        this.elRivalAlert.innerHTML = `${icon('warning', 12)}<span>${escapeHtml(warningText)}</span>`;
        this.elRivalAlert.classList.remove('hidden');
      } else {
        this.elRivalAlert.replaceChildren();
        this.elRivalAlert.classList.add('hidden');
      }
    }

    // Gold Readout
    if (this.elResGold) {
      const valEl = this.elResGold.querySelector('.metric-val');
      const deltaEl = this.elResGold.querySelector('.metric-delta');
      const netGold = income?.netGold ?? income?.gold ?? 0;
      if (valEl) valEl.textContent = Math.floor(player.gold || 0).toLocaleString();
      if (deltaEl) {
        deltaEl.textContent = formatDelta(netGold);
        deltaEl.classList.toggle('neg', netGold < 0);
      }
    }

    // Iron Readout
    if (this.elResIron) {
      const valEl = this.elResIron.querySelector('.metric-val');
      const deltaEl = this.elResIron.querySelector('.metric-delta');
      const netIron = income?.iron ?? 0;
      if (valEl) valEl.textContent = Math.floor(player.iron || 0).toLocaleString();
      if (deltaEl) {
        deltaEl.textContent = formatDelta(netIron);
        deltaEl.classList.toggle('neg', netIron < 0);
      }
    }

    // Gems Readout + Non-Zero Popover
    const gems = player.gems || {};
    const gemInc = income?.gems || {};
    let totalGems = 0;
    const nonZeroPaths = [];
    for (const p of PATH_LIST) {
      const stock = Math.floor(gems[p] || 0);
      const inc = Math.floor(gemInc[p] || 0);
      totalGems += stock;
      if (stock > 0 || inc > 0) {
        nonZeroPaths.push({ p, stock, inc });
      }
    }
    if (this.elGemsTotalText) {
      this.elGemsTotalText.textContent = `${totalGems}`;
    }
    if (this.elGemsPopover) {
      if (nonZeroPaths.length === 0) {
        this.elGemsPopover.innerHTML = `
          <div class="gems-popover-title">Magic Gems</div>
          <div class="gems-popover-empty">No gems stockpiled yet. Send mages to explore sites or claim Ascension Thrones.</div>
        `;
      } else {
        this.elGemsPopover.innerHTML = `
          <div class="gems-popover-title">Active Magic Paths</div>
          <div class="gems-popover-list">
            ${nonZeroPaths
              .map(({ p, stock, inc }) => {
                const meta = MAGIC_PATHS[p] || { name: p, color: '#b89558' };
                return `
                  <div class="gems-popover-row">
                    <span class="gems-popover-left">
                      <span style="color:${escapeHtml(meta.color)};display:inline-flex">${pathIcon(p, 13)}</span>
                      <span>${escapeHtml(meta.name)}</span>
                    </span>
                    <span class="gems-popover-right num">
                      <strong>${stock}</strong>
                      ${inc > 0 ? `<span class="dim">+${inc}/t</span>` : ''}
                    </span>
                  </div>
                `;
              })
              .join('')}
          </div>
        `;
      }
    }

    // Research Pill
    const schoolId = player.research?.targetSchool || 'evocation';
    const school = RESEARCH_SCHOOLS[schoolId] || { name: schoolId };
    const curLevel = player.research?.levels?.[schoolId] || 0;
    const curPts = player.research?.progress?.[schoolId] || 0;
    const nextCost =
      curLevel < MAX_RESEARCH_TIER ? RESEARCH_TIER_COSTS[curLevel + 1] || 100 : 100;
    const pct = curLevel >= MAX_RESEARCH_TIER ? 100 : Math.min(100, Math.round((curPts / nextCost) * 100));

    if (this.elResearchLabel) {
      this.elResearchLabel.textContent = `${school.name} Lv.${curLevel}`;
      this.elResearchBtn.title = `${school.name} research: ${curLevel === MAX_RESEARCH_TIER ? 'Mastered' : `${curPts} / ${nextCost} points`} · Magic [G]`;
    }
    if (this.elResearchBarFill) {
      this.elResearchBarFill.style.width = `${pct}%`;
    }
  }

  _renderBottomStrip() {
    const state = this.state;
    const playerId = state.playerNationId;
    const logs = state.events || [];
    const latest = logs.find(e => (!e.nationId || e.nationId === playerId) &&
      !(state.sandbox && (e.category === 'victory' || /ascension warning|ascension countdown/i.test(e.text))));
    const army = state.armies.find(a => a.id === this.selectedArmyId);

    const idleIds = new Set(GameState.getNeedsAttention(state, playerId)
      .filter(alert => alert.type === 'army').map(alert => alert.armyId));
    const idle = state.armies.filter(a => a.alive && a.nationId === playerId && a.targetProvinceId == null &&
      (idleIds.has(a.id) || a.stance === 'hold') && a.squads?.some(s => s.count > 0));
    this.elIdleArmyCount.classList.toggle('hidden', !idle.length);
    this.elIdleArmyCount.textContent = idle.length ? `${idle.length} idle` : '';
    this.elBtnEndTurn.title = 'Resolve Simultaneous Turn [Space]' +
      (idle.length ? `\nAwaiting orders: ${idle.map(a => a.name).join(', ')}` : '');

    if (this.elTickerFeed) {
      if (army?.targetProvinceId != null) {
        this.elTickerFeed.textContent = 'Order ready. End Turn to move, or choose a different destination.';
      } else if (army?.stance === 'search_here') {
        this.elTickerFeed.textContent = 'Search ordered. A march order will cancel this search.';
      } else if (army && state.turn === 1) {
        this.elTickerFeed.textContent = 'Planning · Click any land tile to plot a march. Shift-click to inspect.';
      } else if (state.turn === 1 || !latest) {
        this.elTickerFeed.textContent = state.sandbox ? 'Sandbox · Play without a victory limit.' :
          `Hold ${state.requiredThronePts} throne points for two turns to win. Open Realm to find the thrones.`;
      } else {
        const text = typeof latest === 'string' ? latest : latest.text || latest.message || '';
        const turnPrefix = latest.turn ? `Turn ${latest.turn} · ` : '';
        this.elTickerFeed.textContent = `${turnPrefix}${text}`;
      }
    }

    if (this.elBattleHistoryCount) {
      const battles = state.battleHistory || [];
      const recentCount = battles.filter(
        (b) =>
          b.turn === state.turn - 1 &&
          (b.attacker?.nationId === playerId || b.defender?.nationId === playerId)
      ).length;
      const badgeNum = recentCount > 0 ? recentCount : battles.length;
      if (badgeNum > 0) {
        this.elBattleHistoryCount.textContent = recentCount > 0 ? `${recentCount} new` : `${battles.length}`;
        this.elBattleHistoryCount.classList.remove('hidden');
      } else {
        this.elBattleHistoryCount.classList.add('hidden');
      }
    }
  }

  _renderInspector() {
    if (!this.elInspectorCard || !this.state) return;

    const state = this.state;
    const provinces = state.map?.provinces || [];
    const playerId = state.playerNationId;
    const selectedArmy = this.selectedArmyId
      ? state.armies.find((a) => a.id === this.selectedArmyId && a.alive !== false)
      : null;
    const isPlayerArmy = Boolean(selectedArmy && selectedArmy.nationId === playerId);

    const provId =
      this.selectedProvinceId !== null && this.selectedProvinceId !== undefined
        ? this.selectedProvinceId
        : selectedArmy
          ? selectedArmy.provinceId
          : null;
    const prov = provId !== null ? provinces.find((p) => p.id === provId) : null;

    if (!prov && !isPlayerArmy) {
      this.elInspectorCard.classList.add('collapsed');
      return;
    }

    this.elInspectorCard.classList.remove('collapsed');

    const lastArmyHere = state.armies.some(a => a.id === this.lastArmyId &&
      a.provinceId === provId && a.nationId === playerId && a.alive);
    if (this.elInspectorModeTabs) {
      if (lastArmyHere && prov) {
        this.elInspectorModeTabs.classList.remove('hidden');
        this.elInspectorModeTabs.innerHTML = `
          <button class="mode-tab-btn${isPlayerArmy ? ' active' : ''}" data-mode="army" aria-pressed="${isPlayerArmy}" type="button">Army</button>
          <button class="mode-tab-btn${!isPlayerArmy ? ' active' : ''}" data-mode="province" aria-pressed="${!isPlayerArmy}" type="button">Tile</button>
        `;
      } else {
        this.elInspectorModeTabs.classList.add('hidden');
        this.elInspectorModeTabs.innerHTML = '';
      }
    }

    if (isPlayerArmy) {
      this._renderArmyInspector(selectedArmy, prov);
    } else if (prov) {
      if (prov.ownerId === playerId) {
        this._renderOwnedProvinceInspector(prov);
      } else {
        this._renderNeutralOrRivalProvinceInspector(prov);
      }
    }
  }

  _setInspectorHero({ imgSrc, alt = '', tint = '#bfa570', tag = '', isSpire = false, symbol = 'compass' } = {}) {
    if (!this.elInspectorHero || !this.elInspectorHeroArt) return;
    this.elInspectorHero.style.setProperty('--hero-tint', tint || '#bfa570');
    this.elInspectorHeroArt.innerHTML = `
      ${imgSrc ? `<img class="inspector-hero-img${isSpire ? ' is-spire' : ''}" src="${imgSrc}" alt="${escapeHtml(alt)}" />` : icon(symbol, 48)}
      ${tag ? `<span class="inspector-hero-tag">${escapeHtml(tag)}</span>` : ''}
    `;
  }

  _findPlayerArmyForTile(targetProvId) {
    const state = this.state;
    const playerId = state.playerNationId;
    const provinces = state.map?.provinces || [];
    const targetProv = provinces.find((p) => p.id === targetProvId);
    if (!targetProv) return null;
    const candidates = state.armies.filter(
      (a) => a.nationId === playerId && a.alive !== false
    );
    if (candidates.length === 0) return null;
    const selected = candidates.find(a => a.id === this.lastArmyId);
    if (selected) return selected;
    const ordered = candidates.find(a => a.targetProvinceId === targetProvId);
    if (ordered) return ordered;
    const playerNation = state.nations[playerId];
    candidates.sort(
      (a, b) => GameState.getArmyPower(b, playerNation) - GameState.getArmyPower(a, playerNation)
    );
    return candidates[0];
  }

  _renderNeutralOrRivalProvinceInspector(prov) {
    const state = this.state;
    const playerId = state.playerNationId;
    const terrain = TERRAIN_TYPES[prov.terrain] || { name: prov.terrain || 'Plains' };
    const spire = POI_TYPES[prov.poi];
    const owner = prov.ownerId ? state.nations[prov.ownerId] : null;
    const ownerBadge = owner
      ? `<span class="badge badge-crimson">${escapeHtml(owner.name)}</span>`
      : `<span class="badge">Independent</span>`;
    const ownerFac = owner ? FACTIONS_BY_ID[owner.factionId] || {} : null;
    const indie = GameState.getProvinceIndieInfo(prov);
    const spireArt = prov.poi
      ? getSpireArtDataURL(prov.poi, ownerFac?.color || null, ownerFac?.secondaryColor || '#bfa570')
      : indie.hasIndies ? getUnitArtDataURL(indie.leadArchetype, '#5d5449', '#bfa570') : null;
    this._setInspectorHero({
      imgSrc: spireArt,
      alt: prov.name,
      tint: ownerFac?.color || (spire?.isThrone ? '#bfa570' : '#555d62'),
      tag: spire ? (spire.isThrone ? `${spire.name} · +${spire.ascensionPoints} pts` : spire.name) : terrain.name,
      isSpire: Boolean(spire),
      symbol: owner ? 'flag' : 'compass',
    });

    if (this.elInspectorTitle) this.elInspectorTitle.textContent = prov.name;
    if (this.elInspectorSubtitle) {
      this.elInspectorSubtitle.innerHTML = `<span>${escapeHtml(terrain.name)}</span>${ownerBadge}`;
    }

    // 4-Column Hairline Stat Strip + Magic Sites
    const discoveredSites = (prov.sites || []).filter(
      (s) => s.landmark || s.discoveredBy?.includes(playerId)
    );
    const goldBase = Math.round(prov.goldIncome ?? terrain.goldBase ?? 0);
    const ironBase = Math.round(prov.ironIncome ?? terrain.ironBase ?? 0);
    const defCount = !owner
      ? indie.totalCount
      : state.armies
          .filter((a) => a.provinceId === prov.id && a.alive !== false && a.nationId === owner.id)
          .reduce((s, a) => s + GameState.getArmyTotalCount(a), 0);

    const yieldsHtml = `
      <div class="insp-stat-strip num">
        <div class="insp-stat-cell"><span>Gold</span><strong>+${goldBase}</strong></div>
        <div class="insp-stat-cell"><span>Iron</span><strong>+${ironBase}</strong></div>
        <div class="insp-stat-cell"><span>Walls</span><strong>${prov.fortHp > 0 ? prov.fortHp : '&mdash;'}</strong></div>
        <div class="insp-stat-cell"><span>Host</span><strong>${defCount}</strong></div>
      </div>
      ${
        discoveredSites.length > 0
          ? `<div class="yield-row">${discoveredSites
              .map((s) => {
                const pColor = MAGIC_PATHS[s.path]?.color || '#cfb57f';
                return `<span class="yield-chip">${pathIcon(s.path, 12)} <strong style="color:${escapeHtml(pColor)}">${escapeHtml(s.name)}</strong> +${s.gemIncome || 1}/t</span>`;
              })
              .join('')}</div>`
          : ''
      }
    `;

    // Defenders (Indie Garrison OR Rival Armies)
    const adjArmy = this._findPlayerArmyForTile(prov.id);
    const playerNation = state.nations[playerId];
    const defPower = GameState.getProvinceDefensePower(state, prov.id, playerId);

    let oddsBadge = null;
    if (adjArmy) {
      const attPower = GameState.getArmyPower(adjArmy, playerNation);
      oddsBadge = mapOddsToBadge(estimateBattleOdds(attPower, defPower));
    }

    let defendersHtml = '';
    if (!owner) {
      const badge = indieThreat(indie);

      const listRows =
        indie.units.length > 0
          ? indie.units
              .map((u) => {
                const unit = getUnitDef(u.unitId);
                const art = getUnitArtDataURL(u.archetype, '#5d5449', '#bfa570');
                return `
                  <div class="indie-row">
                    <span class="unit-art-thumb">
                      <img src="${art}" alt="${escapeHtml(u.name)}" />
                    </span>
                    <div class="indie-info">
                      <div class="indie-name">${escapeHtml(u.name)}</div>
                      <div class="indie-role">${escapeHtml(roleLabel(unit))} · ${unit.hp} HP · ${unit.prot} prot</div>
                    </div>
                    <span class="unit-count-pill num">&times;${u.count}</span>
                  </div>
                `;
              })
              .join('')
          : `<div class="muted-note">No independent defenders spotted.</div>`;

      defendersHtml = `
        <div class="insp-section">
          <div class="insp-section-head">
            <span class="insp-section-title">Defenders (${indie.totalCount})</span>
            <span class="badge ${badge.cls}">${escapeHtml(badge.label)}</span>
          </div>
          <div class="indie-list">${listRows}</div>
        </div>
      `;
    } else {
      // Rival nation armies stationed here
      const rivalArmies = state.armies.filter((a) => a.provinceId === prov.id && a.alive !== false && a.nationId === owner.id);
      let totalRivalTroops = 0;
      const armyRows = rivalArmies
        .map((a) => {
          const cnt = GameState.getArmyTotalCount(a);
          totalRivalTroops += cnt;
          const cmd = getUnitDef(a.commanderUnitId);
          const art = getUnitArtDataURL(
            cmd?.spriteArchetype || 'knight',
            ownerFac?.color || '#7e2521',
            ownerFac?.secondaryColor || '#bfa570'
          );
          return `
            <div class="indie-row">
              <span class="unit-art-thumb">
                <img src="${art}" alt="${escapeHtml(a.name)}" />
              </span>
              <div class="indie-info">
                <div class="indie-name">${escapeHtml(a.name)}</div>
                <div class="indie-role">${escapeHtml(cmd?.name || 'Commander')}</div>
              </div>
              <span class="unit-count-pill num">${cnt}</span>
            </div>
          `;
        })
        .join('');

      const badge = !totalRivalTroops && prov.fortHp > 0
        ? { label: 'Fortified', cls: 'badge-bronze' }
        : computeThreatTier(defPower, totalRivalTroops);

      defendersHtml = `
        <div class="insp-section">
          <div class="insp-section-head">
            <span class="insp-section-title">Enemy troops (${totalRivalTroops})</span>
            <span class="badge ${badge.cls}">${escapeHtml(badge.label)}</span>
          </div>
          ${prov.fortHp > 0 ? `<span class="dim">Fort walls · ${prov.fortHp} HP</span>` : ''}
          <div class="indie-list">
            ${armyRows || '<div class="muted-note">No enemy armies stationed here.</div>'}
          </div>
        </div>
      `;
    }

    const ordered = adjArmy?.targetProvinceId === prov.id;
    const actionHtml = adjArmy
      ? `
        <div class="attack-context">
          <span>${escapeHtml(adjArmy.name)} · ${GameState.getArmyTotalCount(adjArmy)}</span>
          <span class="badge ${oddsBadge.cls}" title="Estimated odds for your army">${escapeHtml(oddsBadge.label)}</span>
        </div>
        <div class="insp-actions">
          <button
            class="btn ${ordered ? 'btn-iron' : 'btn-crimson'}"
            data-action="${ordered ? 'cancel-move' : 'march-here'}"
            data-army-id="${escapeHtml(adjArmy.id)}"
            data-prov-id="${prov.id}"
            type="button"
          >
            ${icon(ordered ? 'close' : 'swords', 16)}
            <span>${ordered ? 'Cancel March' : defPower ? 'Plan Attack' : 'Plan March'}</span>
          </button>
        </div>
      `
      : '<div class="muted-note">Recruit an army to plan a route.</div>';

    this.elInspectorBody.innerHTML = `${yieldsHtml}${tileDetails(prov)}${defendersHtml}${actionHtml}`;
  }

  _renderOwnedProvinceInspector(prov) {
    const state = this.state;
    const playerId = state.playerNationId;
    const player = state.nations[playerId];
    const faction = FACTIONS_BY_ID[player.factionId] || {};
    const terrain = TERRAIN_TYPES[prov.terrain] || { name: prov.terrain || 'Plains' };
    const spire = POI_TYPES[prov.poi];

    const spireArt = prov.poi && getSpireArtDataURL(
      prov.poi,
      faction.color || '#4c6b8a',
      faction.secondaryColor || '#cfb57f'
    );
    this._setInspectorHero({
      imgSrc: spireArt,
      alt: prov.name,
      symbol: 'flag',
      tint: faction.color || '#bfa570',
      tag: spire ? (spire.isThrone ? `${spire.name} · +${spire.ascensionPoints} pts` : spire.name) : terrain.name,
      isSpire: true,
    });

    if (this.elInspectorTitle) this.elInspectorTitle.textContent = prov.name;
    if (this.elInspectorSubtitle) {
      this.elInspectorSubtitle.innerHTML = `
        <span>${escapeHtml(terrain.name)}</span>
        ${spire ? `<span class="badge badge-bronze">${escapeHtml(spire.name)}</span>` : '<span class="badge">Your territory</span>'}
      `;
    }

    // 4-Column Hairline Stat Strip + Non-zero Gem income
    const goldYield = Math.round(prov.goldIncome ?? terrain.goldBase ?? 0);
    const ironYield = Math.round(prov.ironIncome || 0);
    const gemChips = [];
    const gemMap = {};
    if (spire?.gemYield && prov.throneClaimedBy === playerId) {
      for (const [p, v] of Object.entries(spire.gemYield)) {
        gemMap[p] = (gemMap[p] || 0) + v;
      }
    }
    for (const s of prov.sites || []) {
      if (Array.isArray(s.discoveredBy) && s.discoveredBy.includes(playerId)) {
        gemMap[s.path] = (gemMap[s.path] || 0) + (s.gemIncome || 1);
      }
    }
    for (const [p, v] of Object.entries(gemMap)) {
      if (v > 0) {
        const pColor = MAGIC_PATHS[p]?.color || '#cfb57f';
        gemChips.push(
          `<span class="yield-chip gem-yield" title="${escapeHtml(MAGIC_PATHS[p]?.name || p)} gems per turn" style="--path:${escapeHtml(pColor)}">${pathIcon(p, 12)} <strong>+${v}/t</strong></span>`
        );
      }
    }

    // Stationed Friendly Armies
    const stationed = state.armies.filter(
      (a) => a.provinceId === prov.id && a.nationId === playerId && a.alive !== false
    );
    const stationedTroops = stationed.reduce((s, a) => s + GameState.getArmyTotalCount(a), 0);

    const yieldsHtml = `
      <div class="insp-stat-strip num">
        <div class="insp-stat-cell"><span>Gold</span><strong>+${goldYield}</strong></div>
        <div class="insp-stat-cell"><span>Iron</span><strong>+${ironYield}</strong></div>
        <div class="insp-stat-cell"><span>Walls</span><strong>${prov.fortHp > 0 ? prov.fortHp : '&mdash;'}</strong></div>
        <div class="insp-stat-cell"><span>Garrison</span><strong>${stationedTroops}</strong></div>
      </div>
      ${gemChips.length > 0 ? `<div class="yield-row">${gemChips.join('')}</div>` : ''}
    `;

    const stationedHtml = `
      <div class="insp-section">
        <div class="insp-section-head">
          <span class="insp-section-title">Stationed Armies (${stationed.length})</span>
        </div>
        <div class="stationed-list">
          ${
            stationed.length > 0
              ? stationed
                  .map((a) => {
                    const cmd = getUnitDef(a.commanderUnitId);
                    const cnt = GameState.getArmyTotalCount(a);
                    const art = getUnitArtDataURL(
                      cmd?.spriteArchetype || 'knight',
                      faction.color || '#4c6b8a',
                      faction.secondaryColor || '#cfb57f'
                    );
                    const provinces = state.map?.provinces || [];
                    const targetProv =
                      a.targetProvinceId != null ? provinces.find((p) => p.id === a.targetProvinceId) : null;
                    return `
                      <button
                        class="stationed-card"
                        data-action="select-army"
                        data-army-id="${escapeHtml(a.id)}"
                        data-prov-id="${prov.id}"
                        type="button"
                      >
                        <span class="unit-art-thumb">
                          <img src="${art}" alt="${escapeHtml(a.name)}" />
                        </span>
                        <span class="roster-info">
                          <span class="roster-name">${escapeHtml(a.name)}</span>
                          <span class="roster-meta">${targetProv ? `Marching &rarr; ${escapeHtml(targetProv.name)}` :
                            a.stance === 'search_here' ? 'Searching site on End Turn' :
                            `${escapeHtml(a.name === cmd?.name ? roleLabel(cmd) : cmd?.name || 'Commander')}`}</span>
                        </span>
                        <span class="unit-count-pill num">${cnt}</span>
                        ${icon('chevron', 13)}
                      </button>
                    `;
                  })
                  .join('')
              : `<div class="muted-note">No armies stationed here.</div>`
          }
        </div>
      </div>
    `;

    // Actions (Antique Gold for Muster, Crimson for Claim Throne)
    const buttons = [];
    if (canRecruitInProvince(prov)) {
      const qLen = (prov.recruitQueue || []).length;
      buttons.push(`
        <button class="btn btn-gold" data-action="recruit-prov" data-prov-id="${prov.id}" type="button">
          ${icon('shield', 14)}
          <span>Muster Troops${qLen > 0 ? ` (${qLen})` : ''}</span>
        </button>
      `);
    } else if (!prov.poi) {
      const cost = GameState.getCitadelCost(state, playerId);
      const canAfford = player.gold >= cost.gold && player.iron >= cost.iron;
      buttons.push(`
        <button
          class="btn btn-line"
          data-action="build-citadel"
          data-prov-id="${prov.id}"
          type="button"
          title="Available: ${player.gold} gold, ${player.iron} iron"
          ${canAfford ? '' : 'disabled'}
        >
          ${icon('castle', 14)}
          <span>Build Citadel · ${cost.gold}g, ${cost.iron} iron</span>
        </button>
      `);
    }

    if (spire?.isThrone && prov.throneClaimedBy !== playerId && stationed.length > 0) {
      buttons.push(`
        <button
          class="btn btn-crimson"
          data-action="claim-throne"
          data-prov-id="${prov.id}"
          data-army-id="${escapeHtml(stationed[0].id)}"
          type="button"
        >
          ${icon('crown', 14)}
          <span>Claim Throne</span>
        </button>
      `);
    }

    const pending = state.orders.findIndex(o => o.tile === prov.id && (o.kind === 'claim' || o.kind === 'build'));
    if (pending !== -1) buttons.splice(0, buttons.length, `<button type="button" class="btn btn-line" data-action="cancel-order" data-index="${pending}">Cancel ${state.orders[pending].kind === 'claim' ? 'Claim' : 'Construction'}</button>`);
    const actionsHtml = buttons.length > 0 ? `<div class="insp-actions">${buttons.join('')}</div>` : '';
    this.elInspectorBody.innerHTML = `${yieldsHtml}${tileDetails(prov)}${stationedHtml}${actionsHtml}`;
  }

  _renderArmyInspector(army, prov) {
    const state = this.state;
    const playerId = state.playerNationId;
    const player = state.nations[playerId];
    const faction = FACTIONS_BY_ID[player.factionId] || {};
    const cmdDef = getUnitDef(army.commanderUnitId) || {};
    const totalTroops = GameState.getArmyTotalCount(army);
    const maxHp = GameState.getCommanderMaxHp
      ? GameState.getCommanderMaxHp(army.commanderUnitId, army.items)
      : cmdDef.hp || 20;
    const curHp = Math.max(1, Math.min(maxHp, Math.round(army.commanderHp ?? maxHp)));
    const hpPct = Math.round((curHp / Math.max(1, maxHp)) * 100);
    const cmdArt = getUnitArtDataURL(
      cmdDef.spriteArchetype || 'knight',
      faction.color || '#4c6b8a',
      faction.secondaryColor || '#cfb57f'
    );
    const armyPower = Math.round(GameState.getArmyPower(army, player));
    const tactic = getActiveTactic(army);

    this._setInspectorHero({
      imgSrc: cmdArt,
      alt: army.name || cmdDef.name || 'Army',
      tint: faction.color || '#bfa570',
      tag: army.isPretender ? 'Pretender God' : cmdDef.name || 'Commander',
      isSpire: false,
    });

    if (this.elInspectorTitle) this.elInspectorTitle.textContent = army.name || cmdDef.name || 'Army';
    if (this.elInspectorSubtitle) {
      const loc = prov ? `in ${escapeHtml(prov.name)}` : '';
      const pretBadge = army.isPretender ? `<span class="badge badge-bronze">${icon('crown', 11)} Pretender</span>` : '';
      this.elInspectorSubtitle.innerHTML = `<span>${escapeHtml(cmdDef.name || 'Commander')} ${loc}</span>${pretBadge}`;
    }

    // Magic Paths (ONLY if mage)
    const paths = getArmyMagePaths(army);
    const pathPillsHtml = Object.entries(paths)
      .map(([p, lv]) => {
        const meta = MAGIC_PATHS[p] || { color: '#cfb57f' };
        return `<span class="path-pill" style="--path:${escapeHtml(meta.color)}">${pathIcon(p, 12)} ${meta.name} ${lv}</span>`;
      })
      .join('');

    const heroHtml = `
      <div class="insp-stat-strip num">
        <div class="insp-stat-cell"><span>Host</span><strong>${totalTroops}</strong></div>
        <div class="insp-stat-cell"><span>Power</span><strong>${armyPower}</strong></div>
        <div class="insp-stat-cell"><span>Leader</span><strong>${curHp}/${maxHp}</strong></div>
        <div class="insp-stat-cell"><span>Tactic</span><strong style="text-transform:capitalize">${escapeHtml(tactic)}</strong></div>
      </div>
      ${pathPillsHtml ? `<div class="path-pill-row">${pathPillsHtml}</div>` : ''}
    `;

    // Clear 1-line Movement Cue
    const provinces = state.map?.provinces || [];
    const targetProv =
      army.targetProvinceId != null ? provinces.find((p) => p.id === army.targetProvinceId) : null;
    const finalDestId =
      Array.isArray(army.movePath) && army.movePath.length > 0
        ? army.movePath[army.movePath.length - 1]
        : army.targetProvinceId;
    const finalProv = finalDestId != null ? provinces.find((p) => p.id === finalDestId) : targetProv;
    const stop = provinces[army.plannedTurnPath?.at(-1)];

    const isSearching = army.stance === 'search_here';
    const marchCueHtml = isSearching
      ? `
        <div class="march-cue active search-cue">
          <span role="status">Searching this tile on End Turn</span>
          <button class="btn btn-xs btn-line" data-action="toggle-site-search" data-army-id="${escapeHtml(army.id)}" type="button">Cancel</button>
        </div>
      `
      : targetProv
      ? `
        <div class="march-cue active">
          <span>${army.movePoints} MP · Plan &rarr; <button class="inspect-order" data-action="inspect-target" data-prov-id="${finalProv.id}" type="button" title="Inspect destination">${escapeHtml(finalProv.name)}</button>${stop && stop !== finalProv ? `<br>Turn end: ${escapeHtml(stop.name)}` : ' · End Turn'}</span>
          <button class="btn btn-xs btn-line" data-action="cancel-move" data-army-id="${escapeHtml(army.id)}" type="button">Cancel</button>
        </div>
      `
      : `
        <div class="march-cue">
          ${icon('arrowRight', 15)}
          <span>${army.movePoints} MP · Click a tile to plan. March on End Turn.</span>
        </div>
      `;

    // Troop Roster (transparent full-figure unit artwork)
    const rosterRows = [];
    for (const sub of army.subCommanders || []) {
      const u = getUnitDef(sub.unitId);
      if (!u) continue;
      const art = getUnitArtDataURL(u.spriteArchetype || 'mage', faction.color, faction.secondaryColor);
      rosterRows.push(`
        <div class="roster-row">
          <span class="unit-art-thumb"><img src="${art}" alt="${escapeHtml(u.name)}" /></span>
          <div class="roster-info">
            <div class="roster-name">${escapeHtml(sub.name || u.name)}</div>
            <div class="roster-meta">Attached ${escapeHtml(roleLabel(u))}</div>
          </div>
          <span class="unit-count-pill num">&times;1</span>
        </div>
      `);
    }
    for (const sq of army.squads || []) {
      if (!sq || (sq.count || 0) <= 0) continue;
      const u = getUnitDef(sq.unitId);
      if (!u) continue;
      const art = getUnitArtDataURL(u.spriteArchetype || 'infantry', faction.color, faction.secondaryColor);
      rosterRows.push(`
        <div class="roster-row">
          <span class="unit-art-thumb"><img src="${art}" alt="${escapeHtml(u.name)}" /></span>
          <div class="roster-info">
            <div class="roster-name">${escapeHtml(u.name)}</div>
            <div class="roster-meta">${escapeHtml(roleLabel(u))} · ${u.hp} HP · ${u.prot} prot</div>
          </div>
          <span class="unit-count-pill num">&times;${sq.count}</span>
        </div>
      `);
    }

    const rosterHtml = `
      <div class="insp-section">
        <div class="insp-section-head">
          <span class="insp-section-title">Troop Roster</span>
        </div>
        <div class="roster-list">
          ${rosterRows.join('') || '<div class="muted-note">Commander marching solo.</div>'}
        </div>
      </div>
    `;

    // Simple Tactics (3 clean buttons: Balanced | Aggressive | Defensive)
    const tacticsHtml = `
      <div class="insp-section">
        <span class="insp-section-title">Tactics</span>
        <div class="seg-row" role="group" aria-label="Army Tactics">
          ${['balanced', 'aggressive', 'defensive'].map(id => `
            <button class="seg-btn${tactic === id ? ' active' : ''}" aria-pressed="${tactic === id}"
              data-action="set-tactic" data-army-id="${escapeHtml(army.id)}" data-tactic="${id}"
              type="button">${id[0].toUpperCase() + id.slice(1)}</button>`).join('')}
        </div>
      </div>
    `;

    // Contextual Buttons (ONLY shown when relevant!)
    const magePaths = Object.keys(paths).filter(path => paths[path] > 0);
    const mage = magePaths.length > 0;
    const canMerge = prov && !isSearching && !isSoloMageArmy(army) && GameState.canMergeArmiesInProvince(
      state, prov.id, playerId, getTroopMergeOptions(state, army)
    );
    const squads = (army.squads || []).filter(s => s.count > 0);
    const canSplit = squads.length >= 2 || squads[0]?.count >= 12;
    const searched = prov?.searchedPaths?.[playerId] || [];
    const provUnsearched = prov?.ownerId === playerId && magePaths.some(path => !searched.includes(path));
    const spire = prov?.spire ? SPIRE_TYPES[prov.spire] : null;
    const canClaimHere = Boolean(
      prov && prov.ownerId === playerId && spire?.isThrone && prov.throneClaimedBy !== playerId
    );

    const ctxBtns = [];
    const pendingClaim = state.orders.findIndex(o => o.kind === 'claim' && o.tile === prov.id);
    const pendingTroops = state.orders.findIndex(o => o.participants?.includes(army.id));
    if (pendingClaim !== -1) {
      ctxBtns.push(`<button type="button" class="btn btn-line" data-action="cancel-order" data-index="${pendingClaim}">Cancel Claim</button>`);
    } else if (canClaimHere) {
      ctxBtns.push(`
        <button class="btn btn-crimson btn-sm" data-action="claim-throne" data-prov-id="${prov.id}" data-army-id="${escapeHtml(army.id)}" type="button">
          ${icon('crown', 13)} <span>Claim Throne</span>
        </button>
      `);
    }
    if (mage) {
      ctxBtns.push(`
        <button class="btn btn-bronze btn-sm" data-action="cast-ritual" data-army-id="${escapeHtml(army.id)}" type="button">
          ${icon('sparkle', 13)} <span>Cast Ritual</span>
        </button>
      `);
    }
    if (pendingTroops !== -1) {
      const label = state.orders[pendingTroops].kind === 'split' ? 'Split' : 'Merge';
      ctxBtns.push(`<button type="button" class="btn btn-line" data-action="cancel-order" data-index="${pendingTroops}">Cancel ${label} · End Turn</button>`);
    } else if (canMerge) {
      ctxBtns.push(`
        <button class="btn btn-iron btn-sm" data-action="merge-armies" data-prov-id="${prov.id}" type="button"
          title="Combine non-researching combat squads here; keeps solo researching mages free">
          ${icon('merge', 13)} <span>Merge Troops</span>
        </button>
      `);
    }
    if (canSplit && pendingTroops === -1) {
      ctxBtns.push(`
        <button class="btn btn-iron btn-sm" data-action="split-army" data-army-id="${escapeHtml(army.id)}" type="button"
          title="Detach half the troops here on End Turn, before marching, for 50 gold" ${player.gold < 50 ? 'disabled' : ''}>
          <span>Split</span> <span class="num">${icon('coin', 12)} 50</span>
        </button>
      `);
    }
    if (provUnsearched && !isSearching) {
      ctxBtns.push(`
        <button class="btn btn-iron btn-sm" data-action="toggle-site-search" data-army-id="${escapeHtml(army.id)}" type="button"
          title="Search only this tile on End Turn${targetProv ? '; replaces the current march order' : ''}">
          ${icon('eye', 13)} <span>Search Site Here</span>
        </button>
      `);
    }

    const gear = GameState.plannedGear(state, playerId);
    if (gear?.items[army.id]) {
      ctxBtns.push(`<button type="button" class="btn btn-line" data-action="cancel-order" data-index="${state.orders.indexOf(gear)}">Cancel all gear changes</button>`);
    }
    const ctxHtml = ctxBtns.length > 0 ? `<div class="insp-actions">${ctxBtns.join('')}</div>` : '';

    // Collapsible "Unit Stats & Gear" Drawer (closed by default!)
    const expanded = this.gearOpen;
    const items = normalizeEquipmentItems(gear?.items[army.id] ?? army.items);
    const offhandLocked = isOffhandLockedByTwoHand(items);
    const statLabels = { prot: 'Armor', mr: 'Magic resist', morale: 'Morale', att: 'Attack', def: 'Defense', str: 'Strength', enc: 'Encumbrance' };
    const equippedArts = Object.values(items).map((id) => ARTIFACTS_BY_ID[id]).filter(Boolean);
    const stats = Object.entries(statLabels).map(([key, label]) => {
      const base = cmdDef[key] ?? (key === 'prot' ? 0 : key === 'enc' ? 2 : 10);
      let total = equippedArts.reduce((n, art) => n + (art.bonuses?.[key] || 0), base);
      if (key === 'prot') {
        for (const art of equippedArts) {
          if (art.armorStats?.bodyProt && art.armorStats.bodyProt > base) {
            total += art.armorStats.bodyProt - base;
          }
        }
      } else if (key === 'enc') {
        for (const art of equippedArts) {
          total += (art.armorStats?.enc || 0) + (art.shieldStats?.enc || 0);
        }
        total = Math.max(1, total);
      } else if (key === 'def') {
        for (const art of equippedArts) {
          if (art.armorStats?.defPenalty) total = Math.max(1, total - art.armorStats.defPenalty);
        }
      }
      return `<div class="stat-cell"><span>${label}</span><strong>${total}</strong></div>`;
    }).join('');
    const forgeFilterFor = (slotId) =>
      slotId === 'hand1' ? 'one_hand' : slotId === 'hand2' ? 'shield' : slotId.startsWith('misc') ? 'misc' : slotId;
    const gearRows = EQUIPMENT_SLOTS
      .map(({ id: slot, label }) => {
        const artId = items[slot];
        const art = artId ? ARTIFACTS_BY_ID[artId] : null;
        if (slot === 'hand2' && offhandLocked) {
          return `
            <div class="gear-slot-row">
              <span><span class="dim">${label}:</span> <span class="dim">Occupied (2H)</span></span>
              <span class="dim" style="font-size:11px">2H</span>
            </div>
          `;
        }
        return `
          <div class="gear-slot-row">
            <span><span class="dim">${label}:</span> ${art ? escapeHtml(art.name) : '<span class="dim">Empty</span>'}</span>
            ${
              art
                ? `<button class="btn btn-ghost btn-xs" data-action="unequip-slot" data-army-id="${escapeHtml(army.id)}" data-slot="${slot}" type="button">Unequip</button>`
                : `<button class="btn btn-ghost btn-xs" data-action="open-forge" data-army-id="${escapeHtml(army.id)}" data-slot="${forgeFilterFor(slot)}" type="button">Equip</button>`
            }
          </div>
        `;
      })
      .join('');

    const statsDrawerHtml = `
      <div class="stats-drawer">
        <button
          class="stats-drawer-toggle"
          data-action="toggle-stats-drawer"
          data-army-id="${escapeHtml(army.id)}"
          type="button"
          aria-expanded="${expanded ? 'true' : 'false'}"
        >
          <span>${expanded ? 'Back to troop roster' : 'Tactics &amp; Commander Gear'}</span>
          ${icon(expanded ? 'chevronUp' : 'chevron', 13)}
        </button>
        ${
          expanded
            ? `
              <div class="stats-drawer-body">
                ${tacticsHtml}
                <div class="stats-grid num">${stats}</div>
                <div class="gear-list">${gearRows}</div>
              </div>
            `
            : ''
        }
      </div>
    `;

    this.elInspectorBody.innerHTML = `${heroHtml}${marchCueHtml}${expanded ? '' : rosterHtml + ctxHtml}${statsDrawerHtml}`;
  }
}
