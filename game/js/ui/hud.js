// ============================================================================
// THRONES OF ASH — Campaign HUD: top bar, bottom strip and the panels on the map
// ============================================================================

import * as GameState from '../engine/gameState.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { MAGIC_PATHS, PATH_LIST } from '../data/constants.js';
import { LORE } from '../data/discoveries.js';
import { getUnitDef } from '../data/units.js';
import { offerTitle } from '../engine/offers.js';
import { HEROICS } from '../engine/veterans.js';
import { CommandPanel } from './commandPanel.js';
import { cost, escapeHtml, ourWords, troopsIn, unitArt } from './format.js';
import { icon, pathIcon, seasonIcon, factionCrest, realmName } from './icons.js';
import { MusterScreen } from './musterScreen.js';
import { nextLevel, rowGoal, rowShare } from './researchPanel.js';
import { followers, talkerName, peaceTurns, talkPatience, withLord } from '../engine/parley.js';
import { TilePanel } from './tilePanel.js';
import { inspectInto, UnitCardSlot, veteranAttr } from './unitCard.js';

function formatDelta(n) {
  const v = Math.round(n || 0);
  if (v > 0) return `+${v}`;
  if (v < 0) return `-${Math.abs(v)}`;
  return '+0';
}

const econRow = (r, tone = '', sign = '', per = '') => `
  <div class="econ-row">
    <span class="econ-label">${escapeHtml(r.label)}${r.detail ? `<span class="econ-detail">${escapeHtml(r.detail)}</span>` : ''}</span>
    <span class="econ-val ${tone} num">${sign}${Math.abs(r.amount).toLocaleString()}${per}</span>
  </div>`;

const incomeRow = (r) => (r.amount < 0 ? econRow(r, 'neg', '−') : econRow(r, 'pos', '+'));

const plannedRows = (ledger) => ledger.planned.map((r) => econRow(r, 'warn', '−'));

const econSection = (titleHtml, rows, emptyText = '') => `
  <div class="econ-section">
    <div class="econ-section-title">${titleHtml}</div>
    ${rows.join('') || `<div class="econ-empty">${emptyText}</div>`}
  </div>`;

/** The hover ledger of gold or iron. What it comes to next turn is only worth saying when something is planned. */
const ledgerHtml = (title, ledger, unit, sections, planned, netLabel, nextLabel, next) => `
  <div class="econ-head">
    <span class="gems-popover-title">${title}</span>
    <span class="econ-held num">Held ${ledger.current.toLocaleString()}${unit}</span>
  </div>
  ${sections.join('')}
  ${planned.length ? econSection('Planned This Turn', planned) : ''}
  <div class="econ-total">
    <span>${netLabel}</span>
    <strong class="num ${ledger.net < 0 ? 'neg' : 'pos'}">${formatDelta(ledger.net)}/t</strong>
  </div>
  ${planned.length ? `
    <div class="econ-sub-total">
      <span>${nextLabel}</span>
      <span class="num">${Math.floor(next).toLocaleString()}${unit}</span>
    </div>` : ''}`;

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
    this.elResGold.querySelector('.metric-svg').innerHTML = icon('coin', 15);
    this.elGoldPopover = document.getElementById('gold-popover');
    this.elResIron = document.getElementById('res-iron');
    this.elResIron.querySelector('.metric-svg').innerHTML = icon('anvil', 15);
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
    this.elWanderers = document.getElementById('wanderers');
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
      const court = left.classList.contains('is-guest') && this.elWanderers.getBoundingClientRect();
      if (court?.width) {
        left.style.left = `${court.right - stage.left + 12}px`;
        left.style.maxHeight = left.style.width = left.style.visibility = right.style.width = '';
        return;
      }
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
    this._placeArmyCard = place;
    const watch = new ResizeObserver(place);
    for (const el of [dock, document.getElementById('screen-campaign'), left, right]) watch.observe(el);
  }

  _bindEvents() {
    this.elThronesBtn.addEventListener('click', () => this.callbacks.onOpenModal?.('pantheon', { tab: 'standings' }));

    this.elResearchBtn.addEventListener('click', () => this.callbacks.onOpenModal?.('grimoire', { tab: 'research' }));

    this.elWanderers.addEventListener('click', (e) => this.runAction(e));
    inspectInto(this.elWanderers, this.armyCard);
    // The card of a wanderer stands beside the list, so the list and its buttons stay in reach.
    for (const [el, on] of [[this.elWanderers, true], [document.getElementById('host-dock'), false]]) {
      for (const type of ['pointerover', 'focusin', 'click']) {
        el.addEventListener(type, (e) => {
          if (!e.target.closest('[data-inspect]') || this.armyCard.el.classList.contains('is-guest') === on) return;
          this.armyCard.el.classList.toggle('is-guest', on);
          this._placeArmyCard();
        });
      }
    }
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

    this.elBtnCloseInspector.addEventListener('click', () => {
      this.callbacks.onClearSelection?.();
    });

    this.panel = new TilePanel(this);
    this.command = new CommandPanel(this);
    this.muster = new MusterScreen(this);

    this.elChronicleStrip.addEventListener('click', () => {
      this.callbacks.onOpenReport?.();
    });

    this.elBtnEndTurn.addEventListener('click', (e) => {
      if (e.target.closest('#idle-army-count')) this.callbacks.onNextIdle?.();
      else this.callbacks.onEndTurn?.();
    });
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
      case 'inspect-target':
        this.callbacks.onLocateProvince?.(provId);
        break;
      case 'cancel-move':
        this.callbacks.onCancelArmyMove?.(armyId);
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
      case 'set-stance':
        this.callbacks.onSetArmyStance?.(armyId, btn.dataset.stance);
        break;
      case 'construct-structure':
        this.callbacks.onConstructStructure?.(armyId, btn.dataset.kind, provId);
        break;
      case 'unequip-slot':
        this.callbacks.onUnequipArtifact?.(armyId, btn.dataset.slot);
        break;
      case 'accept-offer':
        this.armyCard.clear();
        this.callbacks.onAcceptOffer?.(btn.dataset.offerId);
        break;
      case 'dismiss-offer':
        this.armyCard.clear();
        this.callbacks.onDismissOffer?.(btn.dataset.offerId);
        break;
      case 'accept-talk':
        this.armyCard.clear();
        this.callbacks.onAcceptTalk?.(btn.dataset.talkId);
        break;
      case 'dismiss-talk':
        this.armyCard.clear();
        this.callbacks.onDismissTalk?.(btn.dataset.talkId);
        break;
      case 'build-work':
        this.callbacks.onBuildWork?.(provId, btn.dataset.work);
        break;
      case 'raise-capital':
        this.callbacks.onRaiseCapital?.();
        break;
      case 'fold-offers':
        this.offersFolded = !this.offersFolded;
        this._renderWanderers();
        break;
      case 'open-forge':
        this.callbacks.onOpenModal?.('grimoire', { tab: 'forge', armyId, slot: btn.dataset.slot });
        break;
    }
  }

  update(state, { selectedProvinceId, selectedArmyId, selectedArmyIds }) {
    this.state = state;
    this.selectedProvinceId = selectedProvinceId;
    this.selectedArmyId = selectedArmyId;
    this.selectedArmyIds = selectedArmyIds;

    this._renderTopBar();
    this._renderBottomStrip();
    this._renderInspector();
    this._renderWanderers();
  }

  /** Those who offer to join for a price. They wait until they are hired, sent away or crowded out by newcomers. */
  _renderWanderers() {
    const { offers = [], talks = [] } = this.state.nations[this.state.playerNationId] || {};
    const callers = offers.length + talks.length;
    this.elWanderers.classList.toggle('hidden', !callers);
    const gold = this.state.nations[this.state.playerNationId]?.gold || 0;
    const card = (o) => {
      const unit = getUnitDef(o.unitId);
      const id = escapeHtml(o.id);
      const paths = Object.entries(unit.paths || {}).map(([p, lv]) =>
        `<span class="command-path" style="--path:${MAGIC_PATHS[p]?.color}" title="${MAGIC_PATHS[p]?.name} magic ${lv}">${pathIcon(p, 12)}${lv}</span>`).join('');
      const facts = [
        ...troopsIn(o).map((s) => `with ${s.count} × ${escapeHtml(getUnitDef(s.unitId)?.name || '')}`),
        ...(o.lore ? [`<strong title="${LORE[o.lore].effect}">teaches ${LORE[o.lore].name}</strong>`] : []),
        ...(o.heroic ? [`<strong title="${HEROICS[o.heroic].desc}">${HEROICS[o.heroic].name}</strong>`] : []),
      ];
      return `
        <div class="wanderer">
          <button class="wanderer-art" data-inspect="${escapeHtml(o.unitId)}"${veteranAttr(o)} type="button" aria-label="${escapeHtml(unit.name)}, show details"><img src="${unitArt(unit)}" alt="" /></button>
          <div class="wanderer-text">
            <strong>${escapeHtml(o.name)}</strong>
            <span>${escapeHtml(unit.name)}, ${offerTitle(o)} ${paths}</span>
            ${facts.length ? `<span>${facts.join(', ')}</span>` : ''}
          </div>
          <button class="btn btn-xs btn-bronze num" data-action="accept-offer" data-offer-id="${id}" type="button" title="They stay for good"${gold < o.gold ? ' disabled' : ''}>${o.gold ? `Hire ${cost('gold', o.gold)}` : 'Take in'}</button>
          <button class="btn btn-xs btn-line" data-action="dismiss-offer" data-offer-id="${id}" type="button" title="Send away" aria-label="Send ${escapeHtml(o.name)} away">${icon('close', 11)}</button>
        </div>`;
    };
    const place = (id, text) => `<button class="text-link" data-action="inspect-target" data-prov-id="${id}" type="button">${escapeHtml(text)}</button>`;
    const talkCard = (t) => {
      const id = escapeHtml(t.id), name = talkerName(this.state, t), tile = this.state.map.provinces[t.tileId], left = talkPatience(this.state, t);
      const clan = withLord(t) ? this.state.wilds.clans.find((c) => c.id === t.clanId) : null;
      const party = clan ? null : followers(tile, t.kind), lead = clan?.unitId || party.unitId, unit = getUnitDef(lead);
      const says = clan ? `${t.kind === 'tribute' ? `Demands gold. Pay, and we are safe for ${peaceTurns(t)} turns. Refuse, and it comes to burn our land` : `Will leave us alone for ${peaceTurns(t)} turns`}${tile ? `. ${t.kind === 'tribute' ? 'Lairs' : 'Camped'} at ${place(tile.id, tile.name)}` : ''}`
        : `Will join us with ${place(tile.id, tile.name)}${t.kind === 'deed' ? ` once we take ${place(t.targetId, this.state.map.provinces[t.targetId].name)} from ${escapeHtml(t.targetName.replace(/ at .*/, ''))}` : ''}`;
      const troops = party?.squads.map((s) => `${s.count} × ${escapeHtml(getUnitDef(s.unitId)?.name || '')}`).join(', ');
      return `
        <div class="wanderer is-talk${t.kind === 'deed' ? ' is-deed' : ''}"${clan ? ` style="--people:${clan.color}"` : ''}>
          <button class="wanderer-art" data-inspect="${escapeHtml(lead)}"${clan ? ` data-banner="${clan.color}"` : ''} type="button" aria-label="${escapeHtml(unit?.name)}, show details"><img src="${unitArt(unit, clan?.color)}" alt="" /></button>
          <div class="wanderer-text">
            <strong>${escapeHtml(name)}</strong>
            <span>${says}</span>
            ${troops ? `<span>They bring ${troops}</span>` : ''}
            <span class="talk-wait">Waits ${left} more turn${left === 1 ? '' : 's'}</span>
          </div>
          ${t.kind === 'deed' ? '' : `<button class="btn btn-xs btn-bronze num" data-action="accept-talk" data-talk-id="${id}" type="button"${gold < t.gold ? ' disabled' : ''}>Pay ${cost('gold', t.gold)}</button>`}
          <button class="btn btn-xs btn-line" data-action="dismiss-talk" data-talk-id="${id}" type="button" title="Refuse" aria-label="Refuse ${escapeHtml(name)}">${icon('close', 11)}</button>
        </div>`;
    };
    this.elWanderers.innerHTML = !callers ? '' : `
      <button class="wanderers-head" data-action="fold-offers" type="button" aria-expanded="${!this.offersFolded}">${icon('flag', 12)}
        <span>${callers} visitor${callers > 1 ? 's' : ''} at your court</span></button>
      ${this.offersFolded ? '' : `<div class="wanderers-list">${talks.map(talkCard).join('')}${offers.map(card).join('')}</div>`}`;
  }

  _renderTopBar() {
    const state = this.state;
    const player = state.nations[state.playerNationId];
    if (!player) return;
    const faction = FACTIONS_BY_ID[player.factionId] || {};
    const income = GameState.getNationIncome(state, player.id);

    // Crest & Empire Name
    this.elCrest.innerHTML = factionCrest(player.factionId, 15);
    this.elCrest.style.borderColor = faction.secondaryColor || '#7b633c';
    this.elCrest.style.color = faction.secondaryColor || '#d8ba80';
    this.elEmpireName.textContent = realmName(player.factionId, player.name || 'Realm');
    this.elEmpireName.title = player.name || faction.name;

    // Turn & Season
    const season = GameState.getSeasonForTurn(state.turn);
    const shortSeason = String(season?.name || 'Spring').replace(/^(Early|Mid|Late)\s+/i, '');
    this.elSeasonIcon.innerHTML = seasonIcon(season?.name, 14);
    this.elTurnText.textContent = `Turn ${state.turn} · ${shortSeason}`;

    // Thrones Diamond Pips & Conditional Rival Warning Badge (Suppressed in Sandbox!)
    const reqPts = state.requiredThronePts || 5;
    const myThrones = income?.thronePts || 0;
    const pipTotal = Math.min(8, Math.max(1, reqPts));
    const filled = Math.min(pipTotal, Math.max(0, myThrones));
    let pipsHtml = '';
    for (let i = 0; i < pipTotal; i++) {
      pipsHtml += `<span class="throne-pip${i < filled ? ' filled' : ''}"></span>`;
    }
    this.elThronesPips.innerHTML = pipsHtml;
    this.elThronesScore.textContent = state.sandbox ? `${myThrones} · Sandbox` : `${myThrones} / ${reqPts}`;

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

    // Gold and iron less what recruits already ordered will cost, each with a ledger on hover
    const { totals } = GameState.planMuster(state, player.id);
    const { gold, iron } = GameState.getNationEconomyBreakdown(state, player.id);
    this._setReadout(this.elResGold, totals.remainingGold, totals.projectedNetGold);
    this._setReadout(this.elResIron, totals.remainingIron, income?.iron ?? 0);
    this.elGoldPopover.innerHTML = ledgerHtml('Gold Ledger', gold, 'g', [
      econSection(`Income Sources <span class="num pos">+${gold.gross.toLocaleString()}</span>`,
        gold.sources.map(incomeRow), 'No gold income sources.'),
      econSection(`Turn Drains <span class="num neg">${gold.upkeep > 0 ? `−${gold.upkeep.toLocaleString()}` : '0'}</span>`,
        gold.drains.map((r) => econRow(r, 'neg', '−')), 'No recurring upkeep drains.'),
    ], [
      ...plannedRows(gold),
      ...(gold.queuedNewUpkeep > 0 ? [econRow({ label: 'New Recruits Upkeep', amount: gold.queuedNewUpkeep }, 'neg', '−', '/t')] : []),
    ], 'Net Turn Income', 'Projected Next Turn Treasury', gold.projectedTreasury);
    this.elIronPopover.innerHTML = ledgerHtml('Iron Ledger', iron, '', [
      econSection(`Production Sources <span class="num pos">+${iron.gross.toLocaleString()}</span>`,
        iron.sources.map(incomeRow), 'No iron production yet. Capture an Iron Mine or Mountain tile.'),
    ], plannedRows(iron), 'Net Iron / Turn', 'Projected Next Turn Stockpile', iron.projectedStockpile);

    // Gem treasury, one cell per magic path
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

    // Research pill: whatever is learned next
    const lore = GameState.getLore(this.state, player.id);
    const row = nextLevel(lore);
    this.elResearchLabel.textContent = row ? rowGoal(row) : 'All mastered';
    this.elResearchBtn.title = row
      ? `${rowGoal(row)} in ${row.turns} turn${row.turns === 1 ? '' : 's'}. All research: +${Math.round(lore.total)} a turn [G]`
      : 'Every element and school is mastered [G]';
    this.elResearchBarFill.style.width = `${row ? rowShare(row) : 100}%`;
  }

  _setReadout(el, held, net) {
    el.querySelector('.metric-val').textContent = Math.floor(held).toLocaleString();
    const delta = el.querySelector('.metric-delta');
    delta.textContent = formatDelta(net);
    delta.classList.toggle('neg', net < 0);
  }

  _renderGemLedger(path) {
    this.gemLedgerPath = path;
    const row = this.gemLedger?.[path];
    if (!row) return;
    const reserved = row.reserved.reduce((s, r) => s + r.amount, 0);
    const carried = row.carried.reduce((s, r) => s + r.amount, 0);
    const incomes = PATH_LIST.filter((p) => this.gemLedger[p].income > 0);
    this.elGemsPopover.innerHTML = `
      <div class="econ-head">
        <span class="gems-popover-title gem-ledger-title" style="--path:${MAGIC_PATHS[path].color}">${pathIcon(path, 14)} ${escapeHtml(MAGIC_PATHS[path].gemName)}</span>
        <span class="econ-held num">Treasury ${row.treasury}</span>
      </div>
      ${econSection(`Income per turn <span class="num ${row.income ? 'pos' : ''}">+${row.income}</span>`,
        row.sources.map(incomeRow), `No known ${MAGIC_PATHS[path].name} sites. Send a ${MAGIC_PATHS[path].name} mage to search your land.`)}
      ${econSection(`Carried by mages <span class="num">${carried}</span>`,
        row.carried.map((r) => econRow(r)), 'None. Load mages from their host panel before battle.')}
      ${reserved ? econSection(`Reserved by orders <span class="num">${reserved}</span>`, row.reserved.map((r) => econRow(r, 'warn', '−'))) : ''}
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
    const latest = logs.find(e => (!e.nationId || e.nationId === playerId || e.foeId === playerId) &&
      !(state.sandbox && (e.category === 'victory' || /ascension warning|ascension countdown/i.test(e.text))));
    const army = state.armies.find(a => a.id === this.selectedArmyId);

    const idle = this.idleHosts();
    this.elIdleArmyCount.classList.toggle('hidden', !idle.length);
    this.elIdleArmyCount.textContent = idle.length ? `${idle.length} idle` : '';
    this.elBtnEndTurn.title = 'Resolve Simultaneous Turn [Space]' +
      (idle.length ? `\nAwaiting orders: ${idle.map(a => a.name).join(', ')}` : '');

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
      this.elTickerFeed.textContent = `${turnPrefix}${ourWords(text, state.nations[playerId].name)}`;
    }

    const battles = state.battleHistory || [];
    const recentCount = battles.filter(
      (b) =>
        b.turn === state.turn - 1 &&
        (b.attacker?.nationId === playerId || b.defender?.nationId === playerId)
    ).length;
    if (recentCount > 0) {
      this.elBattleHistoryCount.textContent = `${recentCount} new`;
      this.elBattleHistoryCount.classList.remove('hidden');
    } else {
      this.elBattleHistoryCount.classList.add('hidden');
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
