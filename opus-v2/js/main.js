// ============================================================================
// THRONES OF ASH — Application Controller (Minimalist UX & Direct Map Control)
// Wires SetupView, MapRenderer, BattleRenderer, CampaignHUD, ModalManager & Audio
// ============================================================================

import * as GameState from './engine/gameState.js';
import { buildEpicDebugBattle, EPIC_DEBUG_PRESETS } from './engine/debugBattles.js';
import { MapRenderer } from './render/mapRenderer.js';
import { BattleRenderer } from './render/battleRenderer.js';
import { getPortraitDataURL, preloadSprites } from './render/sprites.js';
import { SetupView, SAVE_STORAGE_KEY } from './ui/setupView.js';
import { CampaignHUD, getTroopMergeOptions, isSoloMageArmy } from './ui/hud.js';
import { ModalManager, confirmAction } from './ui/modals.js';
import { factionCrest, icon, realmName } from './ui/icons.js';
import { TERRAIN_TYPES } from './data/constants.js';
import { sound } from './audio.js';

const PREFS_STORAGE_KEY = 'thrones_of_ash_prefs_v1';
const SAVE_SLOT_KEYS = [
  { key: SAVE_STORAGE_KEY, label: 'Autosave', canSave: true },
  { key: 'thrones_of_ash_slot_1', label: 'Slot 1', canSave: true },
  { key: 'thrones_of_ash_slot_2', label: 'Slot 2', canSave: true },
  { key: 'thrones_of_ash_slot_3', label: 'Slot 3', canSave: true },
];

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

class ThronesOfAshApp {
  constructor() {
    this.state = null;
    this.screen = 'setup'; // 'setup' | 'campaign' | 'battle'
    this.selectedProvinceId = null;
    this.selectedArmyId = null;
    this.moveModeArmyId = null;
    this.mapTiltEnabled = false;

    this.battleQueue = [];
    this.currentBattle = null;
    this.battleLogFilter = 'all';
    this.battlePlaying = true;
    this.debugBattleMode = false;
    this.debugBattleReturnScreen = 'setup';
    this.debugBattlePresetIdx = 0;
    this.debugBattleRunCount = 0;

    this.prefs = this._loadPrefs();
    this._applyAudioPrefs();

    this._cacheElements();
    this._initModules();
    this._bindGlobalEvents();
    this._exposeAppApi();
  }

  _loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_STORAGE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        return {
          muted: Boolean(p.muted),
          volume: typeof p.volume === 'number' ? p.volume : 0.6,
          replaySpeed: [1, 2, 4].includes(Number(p.replaySpeed)) ? Number(p.replaySpeed) : 1,
        };
      }
    } catch (_) {
      // ignore storage errors
    }
    return { muted: false, volume: 0.6, replaySpeed: 1 };
  }

  _savePrefs() {
    try {
      this.prefs.muted = Boolean(sound.muted);
      this.prefs.volume = typeof sound.volume === 'number' ? sound.volume : 0.6;
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(this.prefs));
    } catch (_) {
      // ignore storage errors
    }
  }

  _applyAudioPrefs() {
    sound.muted = Boolean(this.prefs.muted);
    sound.volume = typeof this.prefs.volume === 'number' ? this.prefs.volume : 0.6;
  }

  _cacheElements() {
    this.elScreenSetup = document.getElementById('screen-setup');
    this.elScreenCampaign = document.getElementById('screen-campaign');
    this.elScreenBattle = document.getElementById('screen-battle');
    this.elToastContainer = document.getElementById('toast-container');

    this.elMapCanvas = document.getElementById('map-canvas');
    this.elBtnZoomIn = document.getElementById('btn-zoom-in');
    this.elBtnZoomOut = document.getElementById('btn-zoom-out');
    this.elBtnZoomCenter = document.getElementById('btn-zoom-center');
    this.elBtnMapTilt = document.getElementById('btn-map-tilt');

    this.elNavButtons = Array.from(document.querySelectorAll('#top-bar .nav-btn[data-modal]'));

    // Battle Theater elements
    this.elBattleCanvas = document.getElementById('battle-canvas');
    this.elBattleProvName = document.getElementById('battle-province-name');
    this.elBattleMeta = document.getElementById('battle-context-meta');
    this.elBattleAttSwatch = document.getElementById('battle-att-swatch');
    this.elBattleAttName = document.getElementById('battle-att-name');
    this.elBattleAttCount = document.getElementById('battle-att-count');
    this.elBattleDefSwatch = document.getElementById('battle-def-swatch');
    this.elBattleDefName = document.getElementById('battle-def-name');
    this.elBattleDefCount = document.getElementById('battle-def-count');
    this.elBattleOutcome = document.getElementById('battle-outcome-overlay');
    this.elBattleSidebar = document.getElementById('battle-sidebar');
    this.elBattleInspected = document.getElementById('battle-inspected-body');
    this.elBattleLogFilters = document.getElementById('battle-log-filters');
    this.elBattleLog = document.getElementById('battle-log');
    this.elBattleSummary = document.getElementById('battle-summary');

    this.elBtnBattleNextEpic = document.getElementById('btn-battle-next-epic');
    this.elBtnBattleSkip = document.getElementById('btn-battle-skip');
    this.elBtnBattleClose = document.getElementById('btn-battle-close');
    this.elBattleCloseLabel = document.getElementById('battle-close-label');
    this.elBtnBattlePrev = document.getElementById('btn-battle-prev');
    this.elBtnBattlePlay = document.getElementById('btn-battle-play');
    this.elBattlePlayIcon = document.getElementById('battle-play-icon');
    this.elBattlePlayLabel = document.getElementById('battle-play-label');
    this.elBtnBattleNext = document.getElementById('btn-battle-next');
    this.elBattleRoundLabel = document.getElementById('battle-round-label');
    this.elBattleRoundTotal = document.getElementById('battle-round-total');
    this.elBattleScrubber = document.getElementById('battle-scrubber');
    this.elBtnToggleBattleSidebar = document.getElementById('btn-toggle-battle-sidebar');
    this.elBattleSpeedBtns = Array.from(document.querySelectorAll('#battle-controls .speed-btn[data-speed]'));
    this.elBattleCameraBtns = Array.from(document.querySelectorAll('#battle-camera .speed-btn'));
    this.elBtnBattleGrid = document.getElementById('btn-battle-grid');
    this.elBattleBalance = document.getElementById('battle-balance');
    this.elBattleTimeline = document.getElementById('battle-timeline');
  }

  _initModules() {
    this.setupView = new SetupView({
      onStartCampaign: (cfg) => this._handleStartCampaignRequest(cfg),
      onLoadCampaign: () => this._loadCampaignFromSlot(SAVE_STORAGE_KEY),
      onOpenDebugBattle: () => this.launchEpicDebugBattle(),
      onOpenCodex: () => this.modals.open('codex', this.state),
    });

    this.hud = new CampaignHUD({
      onOpenModal: (type, ctx) => this.openModal(type, ctx),
      onClearSelection: () => this._clearSelection(),
      onSelectProvince: (provId) => this.selectProvince(provId),
      onSelectArmy: (armyId, provId) => this.selectArmy(armyId, provId),
      onOrderArmyMove: (armyId, targetProvId) => this._orderArmyMove(armyId, targetProvId, true),
      onCancelArmyMove: (armyId) => this._cancelArmyMove(armyId),
      onBuildCitadel: (provId) => this._buildCitadel(provId),
      onClaimThrone: (provId, armyId) => this._claimThrone(provId, armyId),
      onSetArmyTactic: (armyId, tactic) => this._setArmyTactic(armyId, tactic),
      onMergeArmies: (provId) => this._mergeArmies(provId),
      onSplitArmy: (armyId) => this._splitArmy(armyId),
      onToggleSiteSearch: (armyId) => this._toggleSiteSearch(armyId),
      onUnequipArtifact: (armyId, slot) => this._unequipArtifact(armyId, slot),
      onEndTurn: () => this.endTurn(),
    });

    this.modals = new ModalManager({
      onModalChange: (type) => this._syncNavActive(type),
      onQueueRecruit: (provId, unitId, count, repeat = false) =>
        this._queueRecruit(provId, unitId, count, repeat),
      onToggleRecruitRepeat: (provId, idx) => this._toggleRecruitRepeat(provId, idx),
      onRemoveRecruitItem: (provId, idx) => this._removeRecruitItem(provId, idx),
      onSetResearchTarget: (schoolId) => this._setResearchTarget(schoolId),
      onCastRitual: (spellId, targetProvId, casterArmyId) =>
        this._castRitual(spellId, targetProvId, casterArmyId),
      onForgeArtifact: (artifactId) => this._forgeArtifact(artifactId),
      onEquipArtifact: (armyId, artifactId) => this._equipArtifact(armyId, artifactId),
      onUnequipArtifact: (armyId, slot) => this._unequipArtifact(armyId, slot),
      onLocateProvince: (provId) => {
        this.selectProvince(provId);
        this._centerMap(provId);
      },
      onWatchBattleById: (battleId) => this._watchBattleById(battleId),
      onAudioChanged: () => this._savePrefs(),
      getPrefs: () => this.prefs,
      onSetPrefSpeed: (spd) => {
        this.prefs.replaySpeed = spd;
        this._savePrefs();
      },
      listSaveSlots: () => this._listSaveSlots(),
      onSaveSlot: (key) => this._saveCampaignToSlot(key),
      onLoadSlot: (key) => {
        this.modals.close();
        this._loadCampaignFromSlot(key);
      },
      onDeleteSlot: (key) => this._deleteSaveSlot(key),
      onLaunchDebugBattle: () => this.launchEpicDebugBattle(),
      onContinueSandbox: () => this._continueInSandbox(),
      onReturnToSetup: () => this._returnToSetup(),
    });

    this.mapRenderer = new MapRenderer(this.elMapCanvas, {
      onHoverProvince: () => {},
      onSelectProvince: (provId) => this._onMapSelectProvince(provId),
      onIssueMove: (armyId, provId) => this._onMapSelectProvince(provId, armyId),
      onSelectArmy: (armyId, provId) => this._onMapSelectArmy(armyId, provId),
      onRightClickProvince: (provId) => this._onMapRightClickProvince(provId),
    });

    this.battleRenderer = new BattleRenderer(this.elBattleCanvas, {
      onFrameChange: (roundIdx, totalRounds, frame) =>
        this._onBattleFrameChange(roundIdx, totalRounds, frame),
      onSelectUnit: (unit) => this._onBattleSelectUnit(unit),
      onComplete: () => this._onBattleComplete(),
      onPlaybackChange: (playing) => {
        this.battlePlaying = playing;
        this._syncBattlePlayButton();
      },
      onCameraPreset: (name) => {
        for (const btn of this.elBattleCameraBtns) {
          btn.classList.toggle('active', btn.dataset.preset === name);
          btn.setAttribute('aria-pressed', String(btn.dataset.preset === name));
        }
      },
      onGridChange: (shown) => {
        this.elBtnBattleGrid?.classList.toggle('active', shown);
        this.elBtnBattleGrid?.setAttribute('aria-pressed', String(shown));
      },
    });
  }

  _bindGlobalEvents() {
    // Top bar 4 action buttons
    this.elNavButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const modal = btn.dataset.modal;
        if (!modal) return;
        sound.playClick();
        if (this.modals.isOpen() && this.modals.currentType === modal) {
          this.modals.close();
        } else {
          this.openModal(modal);
        }
      });
    });

    // Map camera pill controls
    this.elBtnZoomIn?.addEventListener('click', () => {
      sound.playClick();
      this.mapRenderer?.zoomBy?.(1.25);
    });
    this.elBtnZoomOut?.addEventListener('click', () => {
      sound.playClick();
      this.mapRenderer?.zoomBy?.(1 / 1.25);
    });
    this.elBtnZoomCenter?.addEventListener('click', () => {
      sound.playClick();
      this._centerOnCapital();
    });
    this.elBtnMapTilt?.addEventListener('click', () => {
      sound.playClick();
      this._toggleMapTilt();
    });

    // Battle theater controls
    this.elBtnBattleNextEpic?.addEventListener('click', () => {
      sound.playWarHorn();
      this.launchEpicDebugBattle((this.debugBattlePresetIdx + 1) % EPIC_DEBUG_PRESETS.length);
    });
    this.elBtnBattleClose?.addEventListener('click', () => {
      sound.playClick();
      this.battleQueue = [];
      this.closeBattle();
    });
    this.elBtnBattleSkip?.addEventListener('click', () => {
      sound.playClick();
      this.battleRenderer?.jumpToEnd?.();
    });
    this.elBtnBattlePrev?.addEventListener('click', () => this._stepBattle(-1));
    this.elBtnBattlePlay?.addEventListener('click', () => this._toggleBattlePlay());
    this.elBtnBattleNext?.addEventListener('click', () => this._stepBattle(1));

    this.elBattleSpeedBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const spd = Number(btn.dataset.speed) || 1;
        this.prefs.replaySpeed = spd;
        this._savePrefs();
        this.battleRenderer?.setSpeed?.(spd);
        this._syncBattleSpeedButtons(spd);
      });
    });

    this.elBattleCameraBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.playClick();
        this.battleRenderer?.setPreset(btn.dataset.preset);
      });
    });
    this.elBtnBattleGrid?.addEventListener('click', () => {
      sound.playClick();
      this.battleRenderer?.setShowGrid(!this.battleRenderer.showGrid);
    });

    if (this.elBattleScrubber) {
      this.elBattleScrubber.addEventListener('input', () => {
        const r = Number(this.elBattleScrubber.value) || 0;
        this.battlePlaying = false;
        this.battleRenderer.pause();
        this.battleRenderer?.seekRound?.(r);
        this._syncBattlePlayButton();
      });
    }

    this.elBtnToggleBattleSidebar?.addEventListener('click', () => {
      sound.playClick();
      const collapsed = this.elBattleSidebar.classList.toggle('collapsed');
      this.elBtnToggleBattleSidebar.setAttribute('aria-pressed', collapsed ? 'false' : 'true');
      if (!collapsed) this._refreshBattleSidebar();
    });

    this.elBattleLogFilters?.addEventListener('click', (e) => {
      const btn = e.target.closest('.mini-filter');
      if (!btn) return;
      this.battleLogFilter = btn.dataset.cat || 'all';
      this.elBattleLogFilters.querySelectorAll('.mini-filter').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      this._renderBattleLog();
    });

    // Global keyboard shortcuts
    window.addEventListener('keydown', (e) => this._handleKeydown(e));
  }

  _handleKeydown(e) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const space = e.code === 'Space' || e.key === ' ';
    if (space && document.activeElement?.closest('button, a, input, select, textarea, [role="button"], [contenteditable]')) return;
    const confirming = e.key === 'Enter' && document.activeElement?.classList.contains('confirming');
    if (e.repeat && (space || confirming || e.key === 'Escape' || e.key === 'F10')) {
      e.preventDefault();
      return;
    }

    // Block F10 while Victory modal is open
    if (e.key === 'F10') {
      e.preventDefault();
      if (this.modals.isOpen() && this.modals.currentType === 'victory') return;
      if (this.screen === 'campaign') {
        if (this.modals.isOpen() && this.modals.currentType === 'menu') this.modals.close();
        else this.openModal('menu');
      }
      return;
    }

    if (e.key === 'Escape') {
      if (this.modals.isOpen()) {
        if (this.modals.currentType !== 'victory') this.modals.close();
        return;
      }
      if (this.screen === 'battle') {
        this.battleQueue = [];
        this.closeBattle();
        return;
      }
      if (this.screen === 'campaign') {
        if (this.selectedArmyId || this.selectedProvinceId !== null) {
          this._clearSelection();
        } else {
          this.openModal('menu');
        }
      }
      return;
    }

    if (this.modals.isOpen()) return;

    if (this.screen === 'battle') {
      if (space) {
        e.preventDefault();
        if (this.elBattleOutcome.classList.contains('hidden')) this._toggleBattlePlay();
        else this.closeBattle();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        this._stepBattle(e.key === 'ArrowLeft' ? -1 : 1);
      }
      return;
    }

    if (this.screen !== 'campaign' || !this.state) return;

    if (space) {
      e.preventDefault();
      this.endTurn();
    } else if (e.key === 'r' || e.key === 'R') {
      this.openModal('recruit');
    } else if (e.key === 'g' || e.key === 'G') {
      this.openModal('grimoire');
    } else if (e.key === 'f' || e.key === 'F') {
      this.openModal('grimoire', { tab: 'forge' });
    } else if (e.key === 'h' || e.key === 'H') {
      this.openModal('codex');
    } else if (e.key === 'p' || e.key === 'P') {
      this.openModal('pantheon', { tab: 'standings' });
    } else if (e.key === 'b' || e.key === 'B') {
      this.openModal('pantheon', { tab: 'chronicle' });
    } else if (e.key === 'c' || e.key === 'C') {
      this._centerOnCapital();
    } else if (e.key === 'm' || e.key === 'M') {
      sound.toggleMute();
      this._savePrefs();
      this.toast(sound.muted ? 'Audio muted' : 'Audio enabled');
    } else if (e.key === '+' || e.key === '=') {
      this.mapRenderer?.zoomBy?.(1.2);
    } else if (e.key === '-' || e.key === '_') {
      this.mapRenderer?.zoomBy?.(1 / 1.2);
    }
  }

  // ==========================================================================
  // SCREEN TRANSITIONS & CAMPAIGN LIFECYCLE
  // ==========================================================================

  _setScreen(next) {
    this.screen = next;
    this.elToastContainer.replaceChildren();
    this.elScreenSetup?.classList.toggle('hidden', next !== 'setup');
    this.elScreenSetup?.classList.toggle('active', next === 'setup');
    this.elScreenCampaign?.classList.toggle('hidden', next !== 'campaign');
    this.elScreenCampaign?.classList.toggle('active', next === 'campaign');
    this.elScreenBattle?.classList.toggle('hidden', next !== 'battle');
    this.elScreenBattle?.classList.toggle('active', next === 'battle');

    if (next === 'campaign') {
      requestAnimationFrame(() => this.mapRenderer?.resize?.());
    } else if (next === 'battle') {
      requestAnimationFrame(() => this.battleRenderer?.resize?.());
    }
  }

  _handleStartCampaignRequest(cfg) {
    let hasSave = false;
    try {
      hasSave = Boolean(localStorage.getItem(SAVE_STORAGE_KEY));
    } catch (_) {
      hasSave = false;
    }
    if (hasSave && this.screen === 'setup' &&
        !confirmAction(this.setupView.elBtnStart, 'Replace Autosave?')) return;
    this._startCampaign(cfg);
  }

  _startCampaign(cfg) {
    this.state = GameState.createCampaign(cfg);
    this.battleQueue = [];
    this.currentBattle = null;
    this._setScreen('campaign');

    this.mapRenderer?.resize?.();
    this.mapRenderer?.setState?.(this.state);
    this.mapRenderer?.setLens?.('political');

    const player = this.state.nations[this.state.playerNationId];
    const startArmy = this.state.armies.find(
      (a) => a.nationId === this.state.playerNationId && a.alive !== false
    );
    const capId = player?.capitalProvinceId ?? startArmy?.provinceId ?? 0;

    if (startArmy) {
      this.selectArmy(startArmy.id, startArmy.provinceId);
    } else {
      this.selectProvince(capId);
    }

    this._centerMap(capId);
    this._saveCampaignToSlot(SAVE_STORAGE_KEY, true);
  }

  startQuickCampaign(factionId = null) {
    if (factionId) {
      this.setupView.selectedFactionId = factionId;
      this.setupView._applyRecommendedForFaction(factionId, true);
    }
    this._startCampaign(this.setupView.getConfig());
  }

  _returnToSetup() {
    this.modals.close();
    this.battleRenderer?.pause?.();
    this._setScreen('setup');
    this.setupView.drawerOpen = false;
    this.setupView.render();
  }

  // ==========================================================================
  // DIRECT, EFFORTLESS MAP SELECTION & ALWAYS-ACTIVE MOVE MODE
  // ==========================================================================

  _syncMoveMode() {
    if (!this.state || !this.selectedArmyId) {
      this.moveModeArmyId = null;
      this.mapRenderer?.setMoveMode?.(null);
      return;
    }
    const army = this.state.armies.find(
      (a) => a.id === this.selectedArmyId && a.nationId === this.state.playerNationId && a.alive !== false
    );
    this.moveModeArmyId = army ? army.id : null;
    this.mapRenderer?.setMoveMode?.(this.moveModeArmyId);
  }

  _clearSelection() {
    this.selectedArmyId = null;
    this.selectedProvinceId = null;
    this._syncMoveMode();
    this.mapRenderer?.setSelectedArmy?.(null);
    this.mapRenderer?.setSelectedProvince?.(null);
    this._refreshUI();
  }

  selectProvince(provId) {
    if (!this.state) return;
    if (provId === null || provId === undefined) {
      this._clearSelection();
      return;
    }
    this.selectedArmyId = null;
    this.selectedProvinceId = provId;
    this._syncMoveMode();
    this.mapRenderer?.setSelectedArmy?.(null);
    this.mapRenderer?.setSelectedProvince?.(provId);
    this._refreshUI();
  }

  selectArmy(armyId, provId = null) {
    if (!this.state) return;
    const army = this.state.armies.find((a) => a.id === armyId && a.alive !== false);
    if (!army) {
      this._clearSelection();
      return;
    }
    if (army.nationId !== this.state.playerNationId) {
      this.selectProvince(army.provinceId);
      return;
    }
    this.selectedArmyId = army.id;
    this.selectedProvinceId = army.provinceId;
    this._syncMoveMode();
    this.mapRenderer?.setSelectedProvince?.(this.selectedProvinceId);
    this.mapRenderer?.setSelectedArmy?.(army.id);
    this._refreshUI();
  }

  setMoveMode(armyId) {
    if (!this.state) return;
    if (armyId) {
      this.selectArmy(armyId);
    } else {
      this.moveModeArmyId = null;
      this.mapRenderer?.setMoveMode?.(null);
    }
  }

  _onMapSelectArmy(armyId, provId) {
    if (!this.state) return;
    const army = this.state.armies.find((a) => a.id === armyId && a.alive !== false);
    if (!army) return;
    sound.playClick();
    if (army.nationId === this.state.playerNationId) {
      this.selectArmy(army.id, provId ?? army.provinceId);
    } else {
      this.selectProvince(provId ?? army.provinceId);
    }
  }

  _onMapSelectProvince(provId, movingArmyId = null) {
    if (!this.state) return;
    if (provId === null || provId === undefined) {
      this._clearSelection();
      return;
    }

    const army = movingArmyId && this.state.armies.find(a => a.id === movingArmyId &&
      a.nationId === this.state.playerNationId && a.alive);
    const origin = army && this.state.map.provinces[army.provinceId];
    if (origin?.neighbors.includes(provId)) {
      this._orderArmyMove(army.id, provId);
      return;
    }
    sound.playClick();
    this.selectProvince(provId);
  }

  _onMapRightClickProvince(provId) {
    if (!this.state || provId === null || provId === undefined) return;
    const playerId = this.state.playerNationId;
    const activeArmy = this.selectedArmyId
      ? this.state.armies.find(
          (a) => a.id === this.selectedArmyId && a.nationId === playerId && a.alive !== false
        )
      : null;

    if (!activeArmy) {
      this.selectProvince(provId);
      return;
    }

    if (provId === activeArmy.provinceId) {
      if (activeArmy.targetProvinceId != null) this._cancelArmyMove(activeArmy.id);
      else this.selectProvince(provId);
      return;
    }

    // Right-click ANY province auto-paths single-turn or multi-turn march immediately!
    this._orderArmyMove(activeArmy.id, provId);
  }

  _toggleMapTilt() {
    this.mapTiltEnabled = !this.mapTiltEnabled;
    this.mapRenderer.setTilted(this.mapTiltEnabled);
    if (this.elBtnMapTilt) {
      this.elBtnMapTilt.setAttribute('aria-pressed', this.mapTiltEnabled ? 'true' : 'false');
      this.elBtnMapTilt.classList.toggle('active', this.mapTiltEnabled);
    }
  }

  _centerOnCapital() {
    if (!this.state) return;
    const player = this.state.nations[this.state.playerNationId];
    const provinces = this.state.map?.provinces || [];
    const capId =
      player?.capitalProvinceId ??
      provinces.find((p) => p.ownerId === this.state.playerNationId)?.id ??
      0;
    this._centerMap(capId);
  }

  _syncInspectorInsets() {
    const card = this.hud?.elInspectorCard;
    const right = !card || card.classList.contains('collapsed') ? 0 : (card.offsetWidth || 328) + 20;
    this.mapRenderer?.setDrawerInsets?.({ left: 0, right });
  }

  _centerMap(provId) {
    this._syncInspectorInsets();
    this.mapRenderer?.centerOnProvince?.(provId);
    this.mapTiltEnabled = false;
    this.elBtnMapTilt.setAttribute('aria-pressed', 'false');
    this.elBtnMapTilt.classList.remove('active');
  }

  // ==========================================================================
  // STRATEGIC ORDERS & ENGINE MUTATIONS
  // ==========================================================================

  _orderArmyMove(armyId, targetProvId, keepInspector = false) {
    if (!this.state) return;
    const res = GameState.setArmyMove(this.state, armyId, targetProvId);
    if (res && res.ok === false) {
      this.toast(res.reason || res.error || 'Cannot march there.', 'error');
      return;
    }

    sound.playIronClank();
    if (keepInspector) this.selectProvince(targetProvId);
    else this.selectArmy(armyId);
  }

  _cancelArmyMove(armyId) {
    if (!this.state) return;
    GameState.clearArmyMove(this.state, armyId);
    sound.playClick();
    this._refreshUI();
    this.toast('March order cancelled');
  }

  _setArmyTactic(armyId, tactic) {
    if (!this.state) return;
    let formation = 'line';
    let doctrine = 'balanced';
    if (tactic === 'aggressive') {
      formation = 'wedge';
      doctrine = 'evocation';
    } else if (tactic === 'defensive') {
      formation = 'phalanx';
      doctrine = 'buff';
    }
    GameState.setArmyFormation(this.state, armyId, formation);
    GameState.setCommanderDoctrine(this.state, armyId, doctrine);
    sound.playClick();
    this._refreshUI();
  }

  _mergeArmies(provId) {
    if (!this.state) return;
    const army = this.state.armies.find(a => a.id === this.selectedArmyId && a.alive);
    if (!army || army.provinceId !== provId || army.nationId !== this.state.playerNationId) return;
    if (isSoloMageArmy(army)) {
      this.toast('Solo mages stay separate to preserve arcane research.');
      return;
    }
    const destination = army.movePath?.at(-1) ?? army.targetProvinceId;
    const opts = getTroopMergeOptions(this.state, army);
    if (!GameState.canMergeArmiesInProvince(this.state, provId, army.nationId, opts)) {
      this.toast('No other combat troops here to merge.');
      return;
    }
    const res = GameState.mergeArmiesInProvince(
      this.state, provId, army.nationId, opts
    );
    if (res && res.ok === false) {
      this.toast(res.reason || res.error || 'Could not merge armies.', 'error');
      return;
    }
    if (destination != null && res.hostArmyId !== army.id) {
      GameState.setArmyMove(this.state, res.hostArmyId, destination);
    }
    sound.playIronClank();
    this.selectArmy(res.hostArmyId);
    this.toast('Combat troops merged', 'good');
  }

  _splitArmy(armyId) {
    if (!this.state || armyId !== this.selectedArmyId) return;
    const res = GameState.splitArmy(this.state, armyId);
    if (!res.ok) {
      this.toast(res.reason || 'Could not split this army.', 'error');
      return;
    }
    sound.playIronClank();
    this.selectArmy(res.newArmyId);
    this.toast(`Field Captain commissioned for ${res.costGold} gold`, 'good');
  }

  _toggleSiteSearch(armyId) {
    if (!this.state) return;
    const army = this.state.armies.find((a) => a.id === armyId);
    if (!army) return;
    const nextStance = army.stance === 'search_here' ? 'hold' : 'search_here';
    const res = GameState.setArmyStance(this.state, armyId, nextStance);
    if (res && res.ok === false) {
      this.toast(res.reason || res.error || 'Cannot toggle site search.', 'error');
      return;
    }
    sound.playClick();
    this._refreshUI();
    this.toast(nextStance === 'search_here' ? 'Search ordered for this province' : 'Site search cancelled');
  }

  _buildCitadel(provId) {
    if (!this.state) return;
    const res = GameState.buildCitadel(this.state, provId, this.state.playerNationId);
    if (res && res.ok === false) {
      this.toast(res.reason || res.error || 'Cannot build Citadel here.', 'error');
      return;
    }
    sound.playIronClank();
    this._refreshUI();
    this.toast('Iron Citadel constructed', 'good');
  }

  _claimThrone(provId, armyId) {
    if (!this.state) return;
    const res = GameState.claimThrone(this.state, provId, armyId);
    if (res && res.ok === false) {
      this.toast(res.reason || res.error || 'Cannot claim Throne.', 'error');
      return;
    }
    sound.playVictoryFanfare();
    this._refreshUI();
    this.toast('Ascension Throne claimed!', 'good');
  }

  _queueRecruit(provId, unitId, count, repeat = false) {
    if (!this.state) return;
    const res = GameState.queueRecruit(this.state, provId, unitId, count, Boolean(repeat));
    if (res && res.ok === false) {
      this.toast(res.reason || res.error || 'Cannot recruit unit.', 'error');
      return;
    }
    sound.playIronClank();
    this._refreshUI();
  }

  _toggleRecruitRepeat(provId, idx) {
    if (!this.state) return;
    GameState.toggleRecruitRepeat(this.state, provId, idx);
    sound.playClick();
    this._refreshUI();
  }

  _removeRecruitItem(provId, idx) {
    if (!this.state) return;
    GameState.removeRecruitItem(this.state, provId, idx);
    sound.playClick();
    this._refreshUI();
  }

  _setResearchTarget(schoolId) {
    if (!this.state) return;
    GameState.setResearchTarget(this.state, this.state.playerNationId, schoolId);
    sound.playClick();
    this._refreshUI();
  }

  _castRitual(spellId, targetProvId, casterArmyId) {
    if (!this.state) return;
    const res = GameState.castStrategicRitual(
      this.state,
      this.state.playerNationId,
      spellId,
      targetProvId,
      casterArmyId
    );
    if (res && res.ok === false) {
      this.toast(res.reason || res.error || 'Ritual failed.', 'error');
      return;
    }
    sound.playSpellCast?.(res?.path || 'S');
    this._syncSelectionAfterMovement();
    if (res?.battle) {
      this.openBattle(res.battle);
      return;
    }
    this.toast(res?.message || 'Ritual cast!', 'good');
  }

  _forgeArtifact(artifactId) {
    if (!this.state) return;
    const res = GameState.forgeArtifact(this.state, this.state.playerNationId, artifactId);
    if (res && res.ok === false) {
      this.toast(res.reason || res.error || 'Cannot forge artifact.', 'error');
      return;
    }
    sound.playIronClank();
    this._refreshUI();
    this.toast('Artifact forged and placed in Vault', 'good');
  }

  _equipArtifact(armyId, artifactId) {
    if (!this.state) return;
    const res = GameState.equipArtifact(this.state, this.state.playerNationId, armyId, artifactId);
    if (res && res.ok === false) {
      this.toast(res.reason || res.error || 'Cannot equip artifact.', 'error');
      return;
    }
    sound.playClick();
    this._refreshUI();
    this.toast('Artifact equipped');
  }

  _unequipArtifact(armyId, slot) {
    if (!this.state) return;
    const res = GameState.unequipArtifact(this.state, this.state.playerNationId, armyId, slot);
    if (res && res.ok === false) {
      this.toast(res.reason || res.error || 'Cannot unequip.', 'error');
      return;
    }
    sound.playClick();
    this._refreshUI();
    this.toast('Artifact returned to Vault');
  }

  // ==========================================================================
  // TURN RESOLUTION
  // ==========================================================================

  _syncSelectionAfterMovement() {
    this.mapRenderer?.setState?.(this.state);
    const army = this.state.armies.find(a => a.id === this.selectedArmyId && a.alive);
    if (army) this.selectArmy(army.id);
    else this.selectProvince(this.selectedProvinceId);
  }

  endTurn() {
    if (!this.state || this.screen !== 'campaign' || this.modals.currentType === 'victory') return;
    sound.playWarHorn();
    const report = GameState.resolveTurn(this.state);
    this._syncSelectionAfterMovement();
    this._saveCampaignToSlot(SAVE_STORAGE_KEY, true);
    if (this._checkPostTurnVictory()) return;

    // Queue player battles for the 2.5D Battle Theater
    const playerId = this.state.playerNationId;
    const turnBattles = (report?.battles || []).filter((b) => {
      const attId = b.attacker?.nationId ?? b.attackerNationId;
      const defId = b.defender?.nationId ?? b.defenderNationId;
      return attId === playerId || defId === playerId;
    });

    this.battleQueue = turnBattles.slice(1);
    if (turnBattles.length) this.openBattle(turnBattles[0], turnBattles.length);
  }

  _checkPostTurnVictory() {
    if (!this.state) return false;
    const winnerId = this.state.winnerId ?? this.state.winner;
    if (!this.state.playerEliminated && (this.state.sandbox || winnerId == null)) return false;
    this.modals.open('victory', this.state, {
      winnerId,
      reason: this.state.playerEliminated
        ? 'You have lost your last province and have no armies left.'
        : this.state.victoryReason || '',
    });
    return true;
  }

  _continueInSandbox() {
    if (!this.state) return;
    this.state.sandbox = true;
    this.state.gameOver = false;
    this.state.winner = null;
    this.state.winnerId = null;
    this.state.victoryReason = null;
    this.state.ascensionAlert = null;
    for (const n of Object.values(this.state.nations)) {
      n.ascensionCountdown = null;
    }
    this._saveCampaignToSlot(SAVE_STORAGE_KEY, true);
    this._refreshUI();
    this.toast('Sandbox mode enabled — continue conquering freely!');
  }

  // ==========================================================================
  // FULL-BLEED 2.5D BATTLE THEATER
  // ==========================================================================

  _watchBattleById(battleId) {
    if (!this.state) return;
    const rec = (this.state.battleHistory || []).find((b) => String(b.id) === String(battleId));
    if (!rec) {
      this.toast('Battle record not found.', 'error');
      return;
    }
    this.battleQueue = [];
    this.openBattle(rec);
  }

  launchEpicDebugBattle(presetIndex = null) {
    if (this.screen !== 'battle') {
      this.debugBattleReturnScreen = this.screen === 'campaign' && this.state ? 'campaign' : 'setup';
    }
    const idx =
      presetIndex != null
        ? ((presetIndex % EPIC_DEBUG_PRESETS.length) + EPIC_DEBUG_PRESETS.length) % EPIC_DEBUG_PRESETS.length
        : this.debugBattlePresetIdx % EPIC_DEBUG_PRESETS.length;
    this.debugBattlePresetIdx = idx;
    this.debugBattleMode = true;
    this.battleQueue = [];
    const replay = buildEpicDebugBattle(idx, this.debugBattleRunCount++);
    this.openBattle(replay, 1);
  }

  openBattle(battleRecord, battleCount = 1) {
    if (!battleRecord) return;
    const isDebug = Boolean(battleRecord.isDebugSandbox);
    this.debugBattleMode = isDebug;
    const replay =
      battleRecord.frames && battleRecord.frames.length > 0
        ? battleRecord
        : GameState.reconstructBattleReplay
          ? GameState.reconstructBattleReplay(battleRecord)
          : battleRecord;

    this.currentBattle = replay;
    this.battleCount = battleCount;
    this.battleNumber = battleCount - this.battleQueue.length;
    this.battleLogFilter = 'all';
    this.elBattleLogFilters.querySelectorAll('.mini-filter').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.cat === 'all');
    });
    this.battleRound = 0;
    this.inspectedUnitId = null;
    this.battlePlaying = true;
    this.modals.close();

    // Start each replay with the Battle Log collapsed.
    this.elBattleSidebar?.classList.add('collapsed');
    this.elBtnToggleBattleSidebar?.setAttribute('aria-pressed', 'false');
    this.elBattleOutcome?.classList.add('hidden');
    this.elBattleSummary?.classList.add('hidden');
    this._onBattleSelectUnit(null);
    this.elBtnBattleNextEpic?.classList.toggle('hidden', !isDebug);

    // Header title & sides
    const remaining = this.battleQueue.length;
    const backLabel = isDebug && this.debugBattleReturnScreen === 'setup' ? 'Return to Setup' : 'Return to Map';
    this.elBattleCloseLabel.textContent = remaining ? `Skip Remaining (${remaining})` : backLabel;
    this.elBtnBattleClose.title = remaining
      ? `Return to Map and skip ${remaining} more battle${remaining === 1 ? '' : 's'} [Esc]`
      : `${backLabel} [Esc]`;
    const terrainName = TERRAIN_TYPES[replay.terrain]?.name || replay.terrain || 'Field';
    if (this.elBattleProvName) {
      this.elBattleProvName.textContent = `Battle of ${replay.provinceName || 'Ashen Fields'}`;
    }
    if (this.elBattleMeta) {
      const position = isDebug
        ? ''
        : battleCount > 1
          ? ` · Battle ${this.battleNumber}/${battleCount}`
          : '';
      this.elBattleMeta.textContent = `${isDebug ? `Sandbox ${replay.debugPresetIndex + 1}/${replay.debugPresetCount}` : `Turn ${replay.turn || this.state?.turn || 1}`} · ${terrainName}${position}`;
    }
    if (this.elBattleAttName) {
      this.elBattleAttName.textContent = realmName(replay.attacker?.factionId, replay.attacker?.nationName || replay.attackerName || 'Attacker');
    }
    if (this.elBattleDefName) {
      this.elBattleDefName.textContent = realmName(replay.defender?.factionId, replay.defender?.nationName || replay.defenderName || 'Defender');
    }
    this.elBattleAttSwatch.innerHTML = factionCrest(replay.attacker?.factionId, 15);
    this.elBattleDefSwatch.innerHTML = factionCrest(replay.defender?.factionId, 15);

    this._setScreen('battle');
    this.elBattleLog.replaceChildren();
    this.elBtnBattleSkip.disabled = false;

    const totalRounds = Math.max(0, (replay.frames?.length || 1) - 1);
    this.elBtnBattlePlay.disabled = !totalRounds;
    this.elBtnBattlePrev.disabled = true;
    this.elBtnBattleNext.disabled = !totalRounds;
    this._setBattleStrength(replay.attacker?.startCount ?? 0, replay.defender?.startCount ?? 0);
    if (this.elBattleScrubber) {
      this.elBattleScrubber.disabled = !totalRounds;
      this.elBattleScrubber.min = '0';
      this.elBattleScrubber.max = String(totalRounds);
      this.elBattleScrubber.value = '0';
    }
    if (this.elBattleRoundTotal) this.elBattleRoundTotal.textContent = `/ ${totalRounds}`;
    if (this.elBattleRoundLabel) this.elBattleRoundLabel.textContent = 'Round 0';

    const spd = this.prefs.replaySpeed || 1;
    this._syncBattleSpeedButtons(spd);
    this.battleRenderer.resize();
    this.battleRenderer.setShowGrid(false);
    this.battleRenderer.loadReplay(replay);
    this.battleRenderer.setSpeed(spd);
    // The scoreboard and timeline wear the same cloth as the standards on the field.
    const cloth = this.battleRenderer.getLiveries();
    this.elScreenBattle.style.setProperty('--attacker', cloth.attacker);
    this.elScreenBattle.style.setProperty('--defender', cloth.defender);
    this._renderBattleTimeline(totalRounds);
    if ((replay.frames?.length || 0) < 2) {
      this._onBattleComplete();
      return;
    }
    this.battleRenderer.play();
    this._syncBattlePlayButton();
  }

  closeBattle() {
    this.battleRenderer?.pause?.();
    this.battlePlaying = false;
    this.elBattleOutcome?.classList.add('hidden');

    if (this.battleQueue.length > 0) {
      const next = this.battleQueue.shift();
      this.openBattle(next, this.battleCount);
      return;
    }

    this.currentBattle = null;
    this.battleRenderer.loadReplay(null);
    this.elBtnBattleNextEpic?.classList.add('hidden');
    if (this.debugBattleMode) {
      const returnTo = this.debugBattleReturnScreen === 'campaign' && this.state ? 'campaign' : 'setup';
      this.debugBattleMode = false;
      this._setScreen(returnTo);
      if (returnTo === 'campaign') this._refreshUI();
      else this.setupView.render();
      return;
    }
    this._setScreen('campaign');
    this._refreshUI();
    this._checkPostTurnVictory();
  }

  _toggleBattlePlay() {
    if (!(this.currentBattle?.frames?.length > 1)) return;
    this.battlePlaying = !this.battlePlaying;
    if (this.battlePlaying) this.battleRenderer.play();
    else this.battleRenderer.pause();
    this._syncBattlePlayButton();
  }

  _stepBattle(delta) {
    if (!(this.currentBattle?.frames?.length > 1)) return;
    this.battlePlaying = false;
    if (delta < 0) this.battleRenderer.stepBackward();
    else this.battleRenderer.stepForward();
    this._syncBattlePlayButton();
  }

  _syncBattlePlayButton() {
    if (this.elBattlePlayIcon) {
      this.elBattlePlayIcon.innerHTML = icon(this.battlePlaying ? 'pause' : 'play', 13);
    }
    if (this.elBattlePlayLabel) {
      this.elBattlePlayLabel.textContent = this.battlePlaying ? 'Pause' : 'Play';
    }
  }

  _syncBattleSpeedButtons(spd) {
    this.elBattleSpeedBtns.forEach((b) => {
      const active = Number(b.dataset.speed) === Number(spd);
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', active);
    });
  }

  _onBattleFrameChange(roundIdx, totalRounds, frame) {
    this.battleRound = roundIdx;
    if (roundIdx < totalRounds - 1) {
      this.elBattleOutcome.classList.add('hidden');
      this.elBtnBattleSkip.disabled = false;
    }
    this.elBtnBattlePrev.disabled = roundIdx === 0;
    this.elBtnBattleNext.disabled = roundIdx >= totalRounds - 1;
    if (!this.elBattleSidebar.classList.contains('collapsed')) this._refreshBattleSidebar(frame);
    if (this.elBattleRoundLabel) this.elBattleRoundLabel.textContent = `Round ${roundIdx}`;
    if (this.elBattleRoundTotal) this.elBattleRoundTotal.textContent = `/ ${Math.max(0, totalRounds - 1)}`;
    if (this.elBattleScrubber) {
      this.elBattleScrubber.max = String(Math.max(1, totalRounds - 1));
      this.elBattleScrubber.value = String(roundIdx);
    }

    // The frame's base counts exclude temporary summons; old replays may only have totals.
    if (this.elBattleOutcome.classList.contains('hidden')) {
      const counts = this.battleRenderer.getForceCounts(roundIdx);
      this._setBattleStrength(frame?.attackerAlive ?? counts.attAlive - counts.attSummons,
        frame?.defenderAlive ?? counts.defAlive - counts.defSummons);
    }
    // Manual seeking settles immediately; autoplay still animates the last round.
    if (!this.battlePlaying && roundIdx === totalRounds - 1) this._onBattleComplete();
  }

  _setBattleStrength(attackers, defenders) {
    this.elBattleAttCount.textContent = attackers;
    this.elBattleDefCount.textContent = defenders;
    const [att, def] = this.elBattleBalance.children;
    att.style.flexGrow = Math.max(0, attackers);
    def.style.flexGrow = Math.max(0, defenders);
  }

  // Turning points are notched along the scrubber, so a replay can be read at a glance.
  _renderBattleTimeline(totalRounds) {
    this.elBattleTimeline.innerHTML = this.battleRenderer.getTurningPoints()
      .map(({ round, side, leader }) =>
        `<i class="${leader ? 'is-leader' : ''}" style="left:${(round / Math.max(1, totalRounds) * 100).toFixed(2)}%;--realm:var(--${side})"></i>`)
      .join('');
  }

  _refreshBattleSidebar(frame = this.currentBattle?.frames?.[this.battleRound]) {
    this._renderBattleLog();
    if (this.inspectedUnitId != null) {
      this._onBattleSelectUnit(frame?.units?.find(u => u.id === this.inspectedUnitId));
    }
  }

  _onBattleSelectUnit(unit) {
    if (!this.elBattleInspected) return;
    this.inspectedUnitId = unit?.id ?? null;
    if (!unit) {
      this.elBattleInspected.innerHTML = `<div class="muted-note">Select a combatant on the field.</div>`;
      return;
    }
    if (this.elBattleSidebar.classList.contains('collapsed')) {
      this.elBattleSidebar.classList.remove('collapsed');
      this.elBtnToggleBattleSidebar.setAttribute('aria-pressed', 'true');
      this._renderBattleLog();
    }
    const status = unit.hp <= 0 ? 'Slain' : unit.routing || unit.routed ? 'Routed' :
      unit.unconscious ? 'Unconscious' : unit.alive === false ? 'Fled' : 'Fighting';
    const realm = this.currentBattle?.[unit.side];
    const portrait = getPortraitDataURL(unit.spriteArchetype, realm?.color, realm?.secondaryColor);
    const meter = (label, value, max, kind) => `<div class="combatant-meter ${kind}"><span>${label}</span>
      <i><em style="width:${Math.max(0, Math.min(100, value / Math.max(1, max) * 100))}%"></em></i>
      <b class="num">${value}<small>/${max}</small></b></div>`;
    this.elBattleInspected.innerHTML = `
      <div class="combatant-card">
        <span class="portrait-frame combatant-portrait"><img src="${portrait}" alt="" /></span>
        <div class="combatant-facts">
          <strong class="combatant-name">${escapeHtml(unit.name || unit.unitId)}</strong>
          <span class="combatant-status${status === 'Fighting' ? '' : ' is-grave'}">${status}${unit.blessed ? ' · Blessed' : ''}</span>
          ${meter('Health', Math.max(0, Math.round(unit.hp ?? 0)), Math.round(unit.maxHp ?? 10), 'is-health')}
          ${meter('Fatigue', Math.round(unit.fatigue ?? 0), 100, 'is-fatigue')}
          <div class="combatant-meter"><span>Morale</span><b class="num">${Math.round(unit.morale ?? 10)}</b></div>
        </div>
      </div>
    `;
  }

  _onBattleComplete() {
    if (!this.currentBattle || !this.elBattleOutcome.classList.contains('hidden')) return;
    this.battlePlaying = false;
    this.elBtnBattleSkip.disabled = true;
    this._syncBattlePlayButton();

    const b = this.currentBattle;
    const playerId = this.state?.playerNationId;
    const attName = b.attacker?.nationName || b.attackerName || 'Attacker';
    const defName = b.defender?.nationName || b.defenderName || 'Defender';
    const attStart = b.attacker?.startCount ?? b.attackerStartCount ?? 0;
    const attLeft = b.attacker?.survivedCount ?? b.attackerSurvivors ?? 0;
    const defStart = b.defender?.startCount ?? b.defenderStartCount ?? 0;
    const defLeft = b.defender?.survivedCount ?? b.defenderSurvivors ?? 0;
    const winnerNationId =
      b.winner === 'attacker'
        ? b.attacker?.nationId
        : b.winner === 'defender'
          ? b.defender?.nationId
          : b.winnerNationId;
    const winnerName =
      b.winner === 'attacker' ? realmName(b.attacker?.factionId, attName)
        : b.winner === 'defender' ? realmName(b.defender?.factionId, defName) : b.winnerName || '';
    const mvpName = typeof b.mvp === 'string' ? b.mvp : b.mvp?.name || b.mvpName || '';
    const totalRounds = b.totalRounds ?? b.rounds ?? 0;
    const isPlayerVictory = winnerNationId === playerId;
    const hasNext = this.battleQueue.length > 0;
    const survivorLabel = (side, left, start) => {
      let note = 'held the field';
      if (left > 0 && b.winner && b.winner !== side) {
        const routed = b.frames?.at(-1)?.units?.some(u => u.side === side && !u.isSummon &&
          u.hp > 0 && (u.routing || u.routed || u.fled || u.alive === false));
        note = routed ? 'routed' : 'retreated';
      } else if (!left) note = 'annihilated';
      return `<div class="outcome-stat-val num">${left} <small>of ${start}</small></div>
        <div class="outcome-stat-note">${note}</div>`;
    };
    this._setBattleStrength(attLeft, defLeft);

    if (isPlayerVictory) sound.playVictoryFanfare();

    this.elBattleOutcome.innerHTML = `
      <div class="outcome-card">
        <h2 class="outcome-title ${isPlayerVictory ? 'victory' : 'defeat'}">${isPlayerVictory ? 'Victory' : winnerName ? `${escapeHtml(winnerName)} Prevails` : 'Defeat'}</h2>
        <div class="outcome-sub">${escapeHtml(b.provinceName || 'Battlefield')} · ${totalRounds} rounds${mvpName ? ` · MVP: ${escapeHtml(mvpName)}` : ''}</div>
        <div class="outcome-stats">
          <div class="outcome-stat-box">
            <div class="outcome-stat-label">${escapeHtml(attName)}</div>
            ${survivorLabel('attacker', attLeft, attStart)}
          </div>
          <div class="outcome-stat-box">
            <div class="outcome-stat-label">${escapeHtml(defName)}</div>
            ${survivorLabel('defender', defLeft, defStart)}
          </div>
        </div>
        <div class="outcome-actions">
          ${b.frames?.length > 1 ? `<button class="btn btn-iron" id="btn-outcome-replay" type="button">Replay</button>` : ''}
          ${this.debugBattleMode ? `<button class="btn btn-iron" id="btn-outcome-next-epic" type="button">Next clash</button>` : ''}
          <button class="btn btn-gold" id="btn-outcome-continue" type="button">
            <span>${hasNext ? `Next Battle (${this.battleNumber + 1}/${this.battleCount})` : this.debugBattleMode && this.debugBattleReturnScreen === 'setup' ? 'Return to Setup' : 'Return to Map'}</span>
          </button>
        </div>
      </div>
    `;
    this.elBattleOutcome.classList.remove('hidden');

    document.getElementById('btn-outcome-replay')?.addEventListener('click', () => {
      this.elBattleOutcome.classList.add('hidden');
      this.elBtnBattleSkip.disabled = false;
      this.battleRenderer?.seekRound?.(0);
      this.battlePlaying = true;
      this.battleRenderer?.play?.();
      this._syncBattlePlayButton();
    });
    document.getElementById('btn-outcome-next-epic')?.addEventListener('click', () => {
      sound.playWarHorn();
      this.launchEpicDebugBattle((this.debugBattlePresetIdx + 1) % EPIC_DEBUG_PRESETS.length);
    });
    const primary = document.getElementById('btn-outcome-continue');
    primary.addEventListener('click', () => this.closeBattle());
    primary.focus({ preventScroll: true });
  }

  _renderBattleLog() {
    if (!this.elBattleLog || !this.currentBattle) return;
    const entries = this.currentBattle.allLogs || this.currentBattle.log || [];
    const filtered = entries.filter((entry) => {
      if (entry.round > this.battleRound) return false;
      if (this.battleLogFilter === 'all') return true;
      const cat = entry.category || entry.cat || entry.type || '';
      if (this.battleLogFilter === 'spell') return cat === 'spell' || cat === 'magic';
      if (this.battleLogFilter === 'morale') return cat === 'morale' || cat === 'rout';
      return true;
    });

    // A breaking regiment files one entry per soldier; the chronicle tells it once, with a tally.
    const tallies = new Map();
    for (const entry of filtered.slice(-900)) {
      const key = `${entry.round}|${typeof entry === 'string' ? entry : entry.text || entry.msg || ''}`;
      const seen = tallies.get(key);
      if (seen) seen.count++;
      else tallies.set(key, { entry, count: 1 });
    }

    this.elBattleLog.innerHTML =
      tallies.size > 0
        ? [...tallies.values()]
            .slice(-180)
            .map(({ entry, count }) => {
              const cat = entry.category || entry.cat || entry.type || 'combat';
              const text = typeof entry === 'string' ? entry : entry.text || entry.msg || '';
              const rnd = entry.round != null ? `<span class="battle-log-round">R${entry.round}</span>` : '';
              return `<div class="battle-log-entry cat-${escapeHtml(cat)}" title="${escapeHtml(entry.detail || '')}">${rnd}<span>${escapeHtml(text)}</span>${count > 1 ? `<b class="battle-log-tally num">×${count}</b>` : ''}</div>`;
            })
            .join('')
        : `<div class="muted-note">No log entries for this filter.</div>`;
    this.elBattleLog.scrollTop = this.elBattleLog.scrollHeight;
  }

  // ==========================================================================
  // SAVE / LOAD SLOTS
  // ==========================================================================

  _listSaveSlots() {
    return SAVE_SLOT_KEYS.map((slot) => {
      let raw = null;
      try {
        raw = localStorage.getItem(slot.key);
      } catch (_) {
        raw = null;
      }
      let meta = '';
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          const n = parsed.nations?.[parsed.playerNationId];
          meta = `${n?.name || 'Realm'} · Turn ${parsed.turn || 1}`;
        } catch (_) {
          meta = 'Saved campaign';
        }
      }
      return {
        ...slot,
        exists: Boolean(raw),
        meta,
      };
    });
  }

  _saveCampaignToSlot(key, silent = false) {
    if (!this.state) return;
    try {
      const json = GameState.serializeState(this.state);
      localStorage.setItem(key, json);
      this.setupView.refreshSaveButton();
      if (!silent) this.toast('Campaign saved', 'good');
    } catch (err) {
      this.toast(silent ? 'Autosave failed. Check browser storage.' : 'Failed to save campaign.', 'error');
    }
  }

  _loadCampaignFromSlot(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) {
        this.toast('Save slot is empty.', 'error');
        return;
      }
      const loaded = GameState.deserializeState(raw);
      if (!loaded) {
        this.toast('Saved campaign could not be loaded.', 'error');
        return;
      }
      this.state = loaded;
      this.battleQueue = [];
      this.currentBattle = null;
      this._setScreen('campaign');
      this.mapRenderer?.resize?.();
      this.mapRenderer?.setState?.(this.state);
      this.mapRenderer?.setLens?.('political');

      const player = this.state.nations[this.state.playerNationId];
      const capId = player?.capitalProvinceId ?? 0;
      const army = this.state.armies.find(a => this.state.turn === 1 && a.alive &&
        a.nationId === player.id && a.provinceId === capId);
      if (army) this.selectArmy(army.id);
      else this.selectProvince(capId);
      this._centerMap(capId);
      this.toast(`Loaded Turn ${this.state.turn}`, 'good');
      this._checkPostTurnVictory();
    } catch (_) {
      this.toast('Failed to load save.', 'error');
    }
  }

  _deleteSaveSlot(key) {
    try {
      localStorage.removeItem(key);
      this.setupView.refreshSaveButton();
      this.toast('Save slot deleted');
    } catch (_) {
      // ignore
    }
  }

  // ==========================================================================
  // UI SYNC, MODALS, TOASTS & TEST HOOK API
  // ==========================================================================

  openModal(type, ctx = {}) {
    if (this.modals.currentType === 'victory') return;
    if (type === 'recruit') {
      const prov = this.state?.map.provinces[this.selectedProvinceId];
      if (prov?.ownerId === this.state?.playerNationId) ctx = { provinceId: prov.id, ...ctx };
    } else if (type === 'grimoire' || type === 'armory') {
      ctx = { armyId: this.selectedArmyId, provinceId: this.selectedProvinceId, ...ctx };
    }
    this.elToastContainer.replaceChildren();
    this.modals.open(type, this.state, ctx);
  }

  closeModal() {
    this.modals.close();
    const active = document.activeElement;
    if (active && active instanceof HTMLElement && active.closest('#top-bar, .nav-btn')) {
      active.blur();
    }
  }

  _syncNavActive(modalType) {
    this.elNavButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.modal === modalType);
    });
  }

  _refreshUI() {
    if (!this.state) return;
    this.hud.update(this.state, {
      selectedProvinceId: this.selectedProvinceId,
      selectedArmyId: this.selectedArmyId,
    });
    this._syncInspectorInsets();
    if (this.modals.isOpen()) {
      this.modals.refresh(this.state);
    }
  }

  toast(message, variant = 'info') {
    if (!this.elToastContainer) return;
    const el = document.createElement('div');
    el.className = `toast toast-${variant}`;
    el.textContent = message;
    this.elToastContainer.replaceChildren(el);
    setTimeout(() => {
      el.classList.add('fade-out');
      setTimeout(() => el.remove(), 220);
    }, 2400);
  }

  _exposeAppApi() {
    window.__THRONES_APP__ = {
      getState: () => this.state,
      getScreen: () => this.screen,
      getSelectedProvinceId: () => this.selectedProvinceId,
      getSelectedArmyId: () => this.selectedArmyId,
      openModal: (type, ctx) => this.openModal(type, ctx),
      closeModal: () => this.closeModal(),
      openBattle: (rec) => this.openBattle(rec),
      launchEpicDebugBattle: (presetIdx) => this.launchEpicDebugBattle(presetIdx),
      closeBattle: () => this.closeBattle(),
      endTurn: () => this.endTurn(),
      selectProvince: (provId) => this.selectProvince(provId),
      selectArmy: (armyId, provId) => this.selectArmy(armyId, provId),
      setMoveMode: (armyId) => this.setMoveMode(armyId),
      getProvinceScreenPos: (provId) => {
        const prov = this.state?.map?.provinces?.find((p) => p.id === provId);
        if (!prov || !this.mapRenderer) return null;
        return this.mapRenderer._project(prov.x, prov.y, 0);
      },
      getBattleRenderer: () => this.battleRenderer,
      getMapRenderer: () => this.mapRenderer,
      startQuickCampaign: (factionId) => this.startQuickCampaign(factionId),
    };
  }
}

// The deferred module runs after parsing; wait for decoded art before SetupView renders.
try {
  await preloadSprites();
} catch (error) {
  console.warn('Sprite artwork unavailable; using silhouettes.', error);
}
const app = new ThronesOfAshApp();
const debugParam = new URLSearchParams(window.location.search).get('debug');
if (debugParam === 'battle' || debugParam === '1') {
  app.launchEpicDebugBattle(0);
}
