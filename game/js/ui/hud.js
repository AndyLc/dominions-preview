// ============================================================================
// THRONES OF ASH — Ultra-Minimal Campaign HUD & Single Floating Inspector Card
// Slim 48px Top Bar • Single Bottom-Left Inspector • Indie Defenders • Zero Emojis
// ============================================================================

import * as GameState from '../engine/gameState.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { MAGIC_PATHS, PATH_LIST } from '../data/constants.js';
import { CommandPanel } from './commandPanel.js';
import { escapeHtml } from './format.js';
import { icon, pathIcon, seasonIcon, factionCrest, realmName } from './icons.js';
import { MusterScreen } from './musterScreen.js';
import { nextLevel, rowGoal, rowShare } from './researchPanel.js';
import { TilePanel } from './tilePanel.js';
import { UnitCardSlot } from './unitCard.js';

function formatDelta(n) {
  const v = Math.round(n || 0);
  if (v > 0) return `+${v}`;
  if (v < 0) return `-${Math.abs(v)}`;
  return '+0';
}

/** Two unit cards side by side are as wide as this at most, and at least. */
const WIDE_CARD = 340, NARROW_CARD = 230;

export class CampaignHUD {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.state = null;
    this.selectedProvinceId = null;
    this.selectedArmyId = null;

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
    this.elGoldPopover = document.getElementById('gold-popover');
    this.elResIron = document.getElementById('res-iron');
    if (this.elResIron?.querySelector('.metric-svg')) {
      this.elResIron.querySelector('.metric-svg').innerHTML = icon('anvil', 15);
    }
    this.elIronPopover = document.getElementById('iron-popover');
    this.elResGems = document.getElementById('res-gems');
    this.elGemsPopover = document.getElementById('gems-popover');

    this.elResearchBtn = document.getElementById('btn-research-progress');
    this.elResearchLabel = document.getElementById('research-label');
    this.elResearchBarFill = document.getElementById('research-bar-fill');

    // Two cards can be up at once: a commander's own troops on the left, whoever is on the tile on the right.
    this.armyCard = new UnitCardSlot(document.getElementById('unit-flyout-left'), () => this.state);
    this.tileCard = new UnitCardSlot(document.getElementById('unit-flyout'), () => this.state);
    this._keepArmyCardClear();
    this.elBtnCloseInspector = document.getElementById('btn-close-inspector');

    this.elChronicleStrip = document.getElementById('btn-chronicle-strip');
    this.elTickerFeed = document.getElementById('event-ticker-feed');
    this.elBattleHistoryCount = document.getElementById('battle-history-count');
    this.elBtnEndTurn = document.getElementById('btn-end-turn');
    this.elIdleArmyCount = document.getElementById('idle-army-count');
  }

  /**
   * The left card ends above the commanders in the corner. On a low window it stands beside their panel, and both
   * cards narrow if they would otherwise run into each other.
   */
  _keepArmyCardClear() {
    const left = this.armyCard.el, right = this.tileCard.el, dock = document.getElementById('host-dock');
    const place = () => {
      const stage = dock.offsetParent?.getBoundingClientRect(), from = dock.getBoundingClientRect();
      if (!stage) return;
      const room = from.height ? from.top - stage.top - 28 : stage.height - 32;
      const beside = room < 300;
      const panel = beside && dock.querySelector('.command-panel')?.getBoundingClientRect();
      const row = beside && dock.querySelector('.host-cards')?.getBoundingClientRect();
      const x = beside ? (panel || from).right - stage.left + 12 : 0;
      const edge = stage.width - parseFloat(getComputedStyle(right).right || 0);
      const each = Math.floor((edge - x - 12) / 2);
      const width = beside && each >= NARROW_CARD && each < WIDE_CARD ? `${each}px` : '';
      left.style.left = beside ? `${x}px` : '';
      left.style.width = width;
      left.style.maxHeight = beside ? (row ? `${row.top - stage.top - 28}px` : '') : `${room}px`;
      right.style.width = left.classList.contains('hidden') ? '' : width;
      // With room for one card only, the one under the pointer goes first.
      left.style.visibility = beside && each < NARROW_CARD && !right.classList.contains('hidden') ? 'hidden' : '';
    };
    const watch = new ResizeObserver(place);
    for (const el of [dock, document.getElementById('screen-campaign'), left, right]) watch.observe(el);
  }

  _bindEvents() {
    if (this.elThronesBtn) {
      this.elThronesBtn.addEventListener('click', () => this.callbacks.onOpenModal?.('pantheon', { tab: 'standings' }));
    }

    if (this.elResearchBtn) {
      this.elResearchBtn.addEventListener('click', () => this.callbacks.onOpenModal?.('grimoire', { tab: 'research' }));
    }

    if (this.elResGems) {
      this.elResGems.innerHTML = PATH_LIST.map((p) => `
        <button class="gem-cell" data-path="${p}" type="button" aria-describedby="gems-popover" style="--path:${MAGIC_PATHS[p].color}">
          ${pathIcon(p, 14)}<span class="gem-count num">0</span>
        </button>
      `).join('');
      const show = (e) => {
        const cell = e.target.closest?.('.gem-cell');
        if (!cell) return;
        this.elGemsPopover.classList.remove('hidden');
        this._renderGemLedger(cell.dataset.path);
      };
      this.elResGems.addEventListener('pointerover', show);
      this.elResGems.addEventListener('focusin', show);
      this.elResGems.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || this.elGemsPopover.classList.contains('hidden')) return;
        e.preventDefault();
        e.stopPropagation();
        this.elGemsPopover.classList.add('hidden');
      });
      this.elResGems.addEventListener('click', (e) => {
        if (e.target.closest('.gem-cell')) this.callbacks.onOpenModal?.('grimoire', { tab: 'rituals' });
      });
    }

    if (this.elBtnCloseInspector) {
      this.elBtnCloseInspector.addEventListener('click', () => {
        this.callbacks.onClearSelection?.();
      });
    }

    this.panel = new TilePanel(this);
    this.command = new CommandPanel(this);
    this.muster = new MusterScreen(this);

    if (this.elChronicleStrip) {
      this.elChronicleStrip.addEventListener('click', () => {
        this.callbacks.onOpenModal?.('pantheon', { tab: 'chronicle' });
      });
    }

    if (this.elBtnEndTurn) {
      this.elBtnEndTurn.addEventListener('click', (e) => {
        if (e.target.closest('#idle-army-count')) this.callbacks.onNextIdle?.();
        else this.callbacks.onEndTurn?.();
      });
    }
  }

  /** Runs the order named by a button in the tile sidebar or the command panel. */
  runAction(e, btn = e.target.closest('[data-action]')) {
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
      case 'cancel-move':
        this.callbacks.onCancelArmyMove?.(armyId);
        break;
      case 'build-citadel':
        this.callbacks.onBuildCitadel?.(provId);
        break;
      case 'claim-throne':
        this.callbacks.onClaimThrone?.(provId, armyId);
        break;
      case 'open-muster':
        this.callbacks.onOpenMuster?.({ armyId: btn.dataset.armyId, unitId: btn.dataset.unitId });
        break;
      case 'cast-ritual':
        this.callbacks.onOpenModal?.('grimoire', { tab: 'rituals', casterArmyId: armyId });
        break;
      case 'toggle-site-search':
        this.callbacks.onToggleSiteSearch?.(armyId);
        break;
      case 'gem-move':
      case 'gem-fill':
      case 'gem-fill-host':
      case 'gem-return':
      case 'gem-keep':
        this.callbacks.onBattleGems?.({
          armyId,
          subIndex: Number(btn.dataset.subIndex ?? -1),
          op: action.slice(4),
          path: btn.dataset.path,
          count: Number(btn.dataset.dir || 1) * (e.shiftKey ? 5 : 1),
        });
        break;
      case 'toggle-preach':
        this.callbacks.onTogglePreach?.(armyId);
        break;
      case 'sanctify-host':
        this.callbacks.onSanctifyHost?.(armyId);
        break;
      case 'consecrate-shrine':
        this.callbacks.onConsecrateShrine?.(provId, armyId);
        break;
      case 'set-stance':
        this.callbacks.onSetArmyStance?.(armyId, btn.dataset.stance);
        break;
      case 'construct-structure':
        this.callbacks.onConstructStructure?.(armyId, btn.dataset.kind, provId);
        break;
      case 'intercept-army':
        this.callbacks.onInterceptArmy?.(armyId, btn.dataset.targetArmyId);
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

  update(state, { selectedProvinceId = null, selectedArmyId = null, selectedArmyIds = [] } = {}) {
    this.state = state;
    this.selectedProvinceId = selectedProvinceId;
    this.selectedArmyId = selectedArmyId;
    this.selectedArmyIds = selectedArmyIds.length ? selectedArmyIds : selectedArmyId ? [selectedArmyId] : [];

    if (!state) return;
    this._renderTopBar();
    this._renderBottomStrip();
    this._renderInspector();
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

    // Live Muster Commitments driven by shared planMuster()
    const planTotals = GameState.planMuster
      ? GameState.planMuster(state, player.id).totals
      : null;
    const qCommit = planTotals
      ? {
          queuedGold: planTotals.nextTurnGold,
          queuedIron: planTotals.nextTurnIron,
          queuedUpkeep: planTotals.nextTurnUpkeep,
          effectiveGold: planTotals.remainingGold,
          effectiveIron: planTotals.remainingIron,
          projectedNetGold: planTotals.projectedNetGold,
        }
      : {
          queuedGold: 0,
          queuedIron: 0,
          queuedUpkeep: 0,
          effectiveGold: Math.floor(player.gold || 0),
          effectiveIron: Math.floor(player.iron || 0),
          projectedNetGold: income?.netGold ?? income?.gold ?? 0,
        };

    // Gold Readout (reflects queued gold & queued upkeep live) + Categorized Hover Ledger
    const econ = GameState.getNationEconomyBreakdown
      ? GameState.getNationEconomyBreakdown(state, player.id)
      : null;
    if (this.elResGold) {
      const valEl = this.elResGold.querySelector('.metric-val');
      const deltaEl = this.elResGold.querySelector('.metric-delta');
      const netGold = qCommit.projectedNetGold;
      if (valEl) valEl.textContent = Math.floor(qCommit.effectiveGold).toLocaleString();
      if (deltaEl) {
        deltaEl.textContent = formatDelta(netGold);
        deltaEl.classList.toggle('neg', netGold < 0);
      }
      this.elResGold.classList.toggle('has-queued', qCommit.queuedGold > 0 || qCommit.queuedUpkeep > 0);
      this.elResGold.removeAttribute('title');
    }
    if (this.elGoldPopover && econ) {
      const g = econ.gold;
      const srcRows = g.sources.length > 0
        ? g.sources.map((r) => `
            <div class="econ-row">
              <span class="econ-label">${escapeHtml(r.label)}${r.detail ? `<span class="econ-detail">${escapeHtml(r.detail)}</span>` : ''}</span>
              <span class="econ-val ${r.amount < 0 ? 'neg' : 'pos'} num">${r.amount < 0 ? '−' : '+'}${Math.abs(r.amount).toLocaleString()}</span>
            </div>
          `).join('')
        : `<div class="econ-empty">No gold income sources.</div>`;
      const drainRows = g.drains.length > 0
        ? g.drains.map((r) => `
            <div class="econ-row">
              <span class="econ-label">${escapeHtml(r.label)}${r.detail ? `<span class="econ-detail">${escapeHtml(r.detail)}</span>` : ''}</span>
              <span class="econ-val neg num">−${r.amount.toLocaleString()}</span>
            </div>
          `).join('')
        : `<div class="econ-empty">No recurring upkeep drains.</div>`;
      const hasPlanned = g.planned.length > 0 || g.queuedNewUpkeep > 0;
      const plannedRows = hasPlanned
        ? `
          <div class="econ-section">
            <div class="econ-section-title">Planned This Turn</div>
            ${g.planned.map((r) => `
              <div class="econ-row">
                <span class="econ-label">${escapeHtml(r.label)}${r.detail ? `<span class="econ-detail">${escapeHtml(r.detail)}</span>` : ''}</span>
                <span class="econ-val warn num">−${r.amount.toLocaleString()}</span>
              </div>
            `).join('')}
            ${g.queuedNewUpkeep > 0 ? `
              <div class="econ-row">
                <span class="econ-label">New Recruits Upkeep</span>
                <span class="econ-val neg num">−${g.queuedNewUpkeep.toLocaleString()}/t</span>
              </div>
            ` : ''}
          </div>
        `
        : '';
      this.elGoldPopover.innerHTML = `
        <div class="econ-head">
          <span class="gems-popover-title">Gold Ledger</span>
          <span class="econ-held num">Held ${g.current.toLocaleString()}g</span>
        </div>
        <div class="econ-section">
          <div class="econ-section-title">Income Sources <span class="num pos">+${g.gross.toLocaleString()}</span></div>
          ${srcRows}
        </div>
        <div class="econ-section">
          <div class="econ-section-title">Turn Drains <span class="num neg">${g.upkeep > 0 ? `−${g.upkeep.toLocaleString()}` : '0'}</span></div>
          ${drainRows}
        </div>
        ${plannedRows}
        <div class="econ-total">
          <span>Net Turn Income</span>
          <strong class="num ${g.net < 0 ? 'neg' : 'pos'}">${formatDelta(g.net)}/t</strong>
        </div>
        ${hasPlanned ? `
          <div class="econ-sub-total">
            <span>Projected Next Turn Treasury</span>
            <span class="num">${Math.floor(g.projectedTreasury).toLocaleString()}g</span>
          </div>
        ` : ''}
      `;
    }

    // Iron Readout (reflects queued iron live) + Categorized Hover Ledger
    if (this.elResIron) {
      const valEl = this.elResIron.querySelector('.metric-val');
      const deltaEl = this.elResIron.querySelector('.metric-delta');
      const netIron = income?.iron ?? 0;
      if (valEl) valEl.textContent = Math.floor(qCommit.effectiveIron).toLocaleString();
      if (deltaEl) {
        deltaEl.textContent = formatDelta(netIron);
        deltaEl.classList.toggle('neg', netIron < 0);
      }
      this.elResIron.classList.toggle('has-queued', qCommit.queuedIron > 0);
      this.elResIron.removeAttribute('title');
    }
    if (this.elIronPopover && econ) {
      const ir = econ.iron;
      const srcRows = ir.sources.length > 0
        ? ir.sources.map((r) => `
            <div class="econ-row">
              <span class="econ-label">${escapeHtml(r.label)}${r.detail ? `<span class="econ-detail">${escapeHtml(r.detail)}</span>` : ''}</span>
              <span class="econ-val ${r.amount < 0 ? 'neg' : 'pos'} num">${r.amount < 0 ? '−' : '+'}${Math.abs(r.amount).toLocaleString()}</span>
            </div>
          `).join('')
        : `<div class="econ-empty">No iron production yet. Capture an Iron Mine or Mountain tile.</div>`;
      const hasPlanned = ir.planned.length > 0;
      const plannedRows = hasPlanned
        ? `
          <div class="econ-section">
            <div class="econ-section-title">Planned This Turn</div>
            ${ir.planned.map((r) => `
              <div class="econ-row">
                <span class="econ-label">${escapeHtml(r.label)}${r.detail ? `<span class="econ-detail">${escapeHtml(r.detail)}</span>` : ''}</span>
                <span class="econ-val warn num">−${r.amount.toLocaleString()}</span>
              </div>
            `).join('')}
          </div>
        `
        : '';
      this.elIronPopover.innerHTML = `
        <div class="econ-head">
          <span class="gems-popover-title">Iron Ledger</span>
          <span class="econ-held num">Held ${ir.current.toLocaleString()}</span>
        </div>
        <div class="econ-section">
          <div class="econ-section-title">Production Sources <span class="num pos">+${ir.gross.toLocaleString()}</span></div>
          ${srcRows}
        </div>
        ${plannedRows}
        <div class="econ-total">
          <span>Net Iron / Turn</span>
          <strong class="num ${ir.net < 0 ? 'neg' : 'pos'}">${formatDelta(ir.net)}/t</strong>
        </div>
        ${hasPlanned ? `
          <div class="econ-sub-total">
            <span>Projected Next Turn Stockpile</span>
            <span class="num">${Math.floor(ir.projectedStockpile).toLocaleString()}</span>
          </div>
        ` : ''}
      `;
    }

    // Gem treasury, one cell per magic path
    if (this.elResGems) {
      this.gemLedger = GameState.getNationGemBreakdown(state, state.playerNationId);
      for (const cell of this.elResGems.children) {
        const p = cell.dataset.path;
        const { treasury, income: perTurn } = this.gemLedger[p];
        cell.querySelector('.gem-count').textContent = treasury > 9999 ? `${Math.floor(treasury / 1000)}k` : treasury;
        cell.classList.toggle('is-empty', treasury === 0);
        cell.setAttribute(
          'aria-label',
          `${MAGIC_PATHS[p].name} (${MAGIC_PATHS[p].gemName}): ${treasury} in treasury, ${formatDelta(perTurn)} per turn`
        );
      }
      this._renderGemLedger(this.gemLedgerPath || PATH_LIST[0]);
    }

    // Research pill: whatever is learned next
    const lore = GameState.getLore(this.state, player.id);
    const row = nextLevel(lore);
    if (this.elResearchLabel) {
      this.elResearchLabel.textContent = row ? rowGoal(row) : 'All mastered';
      this.elResearchBtn.title = row
        ? `${rowGoal(row)} in ${row.turns} turn${row.turns === 1 ? '' : 's'}. All research: +${Math.round(lore.total)} a turn [G]`
        : 'Every element and school is mastered [G]';
    }
    if (this.elResearchBarFill) this.elResearchBarFill.style.width = `${row ? rowShare(row) : 100}%`;
  }

  _renderGemLedger(path) {
    this.gemLedgerPath = path;
    const row = this.gemLedger?.[path];
    if (!row || !this.elGemsPopover) return;
    const line = (r, sign, cls) => `
      <div class="econ-row">
        <span class="econ-label">${escapeHtml(r.label)}</span>
        <span class="econ-val ${cls} num">${sign}${r.amount}</span>
      </div>`;
    const reserved = row.reserved.reduce((s, r) => s + r.amount, 0);
    const carried = row.carried.reduce((s, r) => s + r.amount, 0);
    const incomes = PATH_LIST.filter((p) => this.gemLedger[p].income > 0);
    this.elGemsPopover.innerHTML = `
      <div class="econ-head">
        <span class="gems-popover-title gem-ledger-title" style="--path:${MAGIC_PATHS[path].color}">${pathIcon(path, 14)} ${escapeHtml(MAGIC_PATHS[path].gemName)}</span>
        <span class="econ-held num">Treasury ${row.treasury}</span>
      </div>
      <div class="econ-section">
        <div class="econ-section-title">Income per turn <span class="num ${row.income ? 'pos' : ''}">+${row.income}</span></div>
        ${row.sources.map((r) => line(r, '+', 'pos')).join('') ||
          `<div class="econ-empty">No known ${escapeHtml(MAGIC_PATHS[path].name)} sites. Send a ${escapeHtml(MAGIC_PATHS[path].name)} mage to search your land.</div>`}
      </div>
      <div class="econ-section">
        <div class="econ-section-title">Carried by mages <span class="num">${carried}</span></div>
        ${row.carried.map((r) => line(r, '', '')).join('') || '<div class="econ-empty">None. Load mages from their host panel before battle.</div>'}
      </div>
      ${reserved ? `
        <div class="econ-section">
          <div class="econ-section-title">Reserved by orders <span class="num">${reserved}</span></div>
          ${row.reserved.map((r) => line(r, '−', 'warn')).join('')}
        </div>
      ` : ''}
      <div class="econ-total">
        <span>All paths per turn</span>
        <span class="gem-income-row num">${incomes.map((p) => `<span style="--path:${MAGIC_PATHS[p].color}" title="${escapeHtml(MAGIC_PATHS[p].gemName)}">${pathIcon(p, 12)}+${this.gemLedger[p].income}</span>`).join('') || 'None'}</span>
      </div>
      <div class="gem-ledger-note">Rituals and forging spend the treasury. Battle spells spend only what the caster carries.</div>
    `;
  }

  /** The player's hosts that still have nothing to do this turn. */
  idleHosts() {
    const { state } = this;
    const playerId = state.playerNationId;
    const needy = new Set(GameState.getNeedsAttention(state, playerId)
      .filter((alert) => alert.type === 'army').map((alert) => alert.armyId));
    return state.armies.filter((a) => a.alive && a.nationId === playerId && a.targetProvinceId == null &&
      GameState.isCommanded(a) && !GameState.isGarrisonArmy(a) && (needy.has(a.id) || (a.stance === 'hold' && !GameState.isStudying(state, a))));
  }

  /** Closes pinned unit cards. True if there was one. */
  unpinCards() {
    const cards = [this.armyCard, this.tileCard].filter((card) => card.pinned);
    for (const card of cards) card.clear();
    return cards.length > 0;
  }

  _renderBottomStrip() {
    const state = this.state;
    const playerId = state.playerNationId;
    const logs = state.events || [];
    const latest = logs.find(e => (!e.nationId || e.nationId === playerId) &&
      !(state.sandbox && (e.category === 'victory' || /ascension warning|ascension countdown/i.test(e.text))));
    const army = state.armies.find(a => a.id === this.selectedArmyId);

    const idle = this.idleHosts();
    this.elIdleArmyCount.classList.toggle('hidden', !idle.length);
    this.elIdleArmyCount.textContent = idle.length ? `${idle.length} idle` : '';
    this.elBtnEndTurn.title = 'Resolve Simultaneous Turn [Space]' +
      (idle.length ? `\nAwaiting orders: ${idle.map(a => a.name).join(', ')}` : '');

    if (this.elTickerFeed) {
      if (army?.interceptArmyId) {
        const q = state.armies.find((x) => x.id === army.interceptArmyId && x.alive !== false);
        this.elTickerFeed.textContent = `Follow & Attack ordered against ${q?.name || 'enemy host'}.`;
      } else if (army?.targetProvinceId != null) {
        this.elTickerFeed.textContent = 'Order ready. End Turn to march, or right-click a new destination / enemy host.';
      } else if (army?.stance === 'storm') {
        this.elTickerFeed.textContent = 'Storm Castle ordered — will directly assault enemy walls on End Turn.';
      } else if (army?.stance === 'siege') {
        this.elTickerFeed.textContent = 'Maintaining Siege (+35% siege damage to adjacent hostile fortifications).';
      } else if (army?.stance === 'hide') {
        this.elTickerFeed.textContent = 'Host Hidden — concealed from enemy pursuit and primed for ambush (+2 Att, +1 Morale).';
      } else if (army?.stance === 'search_here') {
        this.elTickerFeed.textContent = 'Site search ordered for End Turn. Right-click a tile to march instead.';
      } else if (army?.stance === 'auto_search') {
        this.elTickerFeed.textContent = 'Auto-search: this host searches your land tile by tile until you stop it.';
      } else if (army?.stance === 'preach') {
        this.elTickerFeed.textContent = 'Preaching Dominion here (+2 Dominion on End Turn).';
      } else if (army && state.turn === 1) {
        this.elTickerFeed.textContent = 'Planning · Right-click a tile to march, or right-click an enemy army to Follow & Attack.';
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
      const badgeNum = recentCount;
      if (badgeNum > 0) {
        this.elBattleHistoryCount.textContent = `${recentCount} new`;
        this.elBattleHistoryCount.classList.remove('hidden');
      } else {
        this.elBattleHistoryCount.classList.add('hidden');
      }
    }
  }

  _renderInspector() {
    const state = this.state;
    const host = state.armies.find((a) => a.id === this.selectedArmyId && a.alive !== false);
    const raw = state.map.provinces[this.selectedProvinceId ?? host?.provinceId ?? -1];
    const tile = raw ? GameState.resolveStructureAnchor(state, raw) || raw : null;
    this.panel.render(state, tile);
    this.command.render(state, tile);
    this.muster.render(state);
  }
}
