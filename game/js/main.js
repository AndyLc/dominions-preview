// ============================================================================
// THRONES OF ASH — Application Controller (Minimalist UX & Direct Map Control)
// Wires SetupView, MapRenderer, BattleRenderer, CampaignHUD, ModalManager & Audio
// ============================================================================

import * as GameState from './engine/gameState.js';
import { buildEpicDebugBattle, EPIC_DEBUG_PRESETS } from './engine/debugBattles.js';
import { MapRenderer } from './render/mapRenderer.js';
import { BattleRenderer } from './render/battleRenderer.js';
import { preloadSprites, getPortraitDataURL } from './render/sprites.js';
import { getUnitDef } from './data/units.js';
import { SetupView, SAVE_STORAGE_KEY } from './ui/setupView.js';
import { CampaignHUD, getTroopMergeOptions, isSoloMageArmy } from './ui/hud.js';
import { ModalManager, confirmAction } from './ui/modals.js';
import { icon, realmName } from './ui/icons.js';
import { TERRAIN_TYPES, MAGIC_PATHS } from './data/constants.js';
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
    this.inspectedUnitId = null;
    this.inspectedUnitName = '';
    this.battleLogUnitOnly = true;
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
    this.elBtnMapRotLeft = document.getElementById('btn-map-rot-left');
    this.elBtnMapRotRight = document.getElementById('btn-map-rot-right');
    this.elBtnMapTouchOrbit = document.getElementById('btn-map-touch-orbit');
    this.elBtnZoomCenter = document.getElementById('btn-zoom-center');
    this.elBtnMapTilt = document.getElementById('btn-map-tilt');

    this.elNavButtons = Array.from(document.querySelectorAll('#top-bar .nav-btn[data-modal]'));

    // Battle Theater elements
    this.elBattleCanvas = document.getElementById('battle-canvas');
    this.elBtnBattleZoomIn = document.getElementById('btn-battle-zoom-in');
    this.elBtnBattleZoomOut = document.getElementById('btn-battle-zoom-out');
    this.elBtnBattleRotLeft = document.getElementById('btn-battle-rot-left');
    this.elBtnBattleRotRight = document.getElementById('btn-battle-rot-right');
    this.elBtnBattleTouchOrbit = document.getElementById('btn-battle-touch-orbit');
    this.elBtnBattleCamReset = document.getElementById('btn-battle-cam-reset');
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
    this.elBattleInspectedHint = document.getElementById('battle-inspected-hint');
    this.elBtnBattleClearUnit = document.getElementById('btn-battle-clear-unit');
    this.elBattleInspected = document.getElementById('battle-inspected-body');
    this.elBattleLogFilters = document.getElementById('battle-log-filters');
    this.elBattleLogUnitBar = document.getElementById('battle-log-unit-bar');
    this.elBtnBattleLogUnitOnly = document.getElementById('btn-battle-log-unit-only');
    this.elBtnBattleLogUnitClear = document.getElementById('btn-battle-log-unit-clear');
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
    this.elBattleSpeedBtns = Array.from(document.querySelectorAll('#battle-controls .speed-btn'));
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
      onCancelOrder: index => this._cancelOrder(index),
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
      onCancelOrder: index => this._cancelOrder(index),
      onQueueRecruit: (provId, unitId, count, repeat = false) =>
        this._queueRecruit(provId, unitId, count, repeat),
      onToggleRecruitRepeat: (provId, idx) => this._toggleRecruitRepeat(provId, idx),
      onRemoveRecruitItem: (provId, idx) => this._removeRecruitItem(provId, idx),
      onSetRally: (from, tile, army) => {
        const res = GameState.setRallyPoint(this.state, from, tile, army);
        if (!res.ok) this.toast(res.reason, 'error');
      },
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
      onSelectedUnitLive: (live) => this._onBattleSelectedUnitLive(live),
      onComplete: () => this._onBattleComplete(),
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

    // Helper: tap steps once, press-and-hold smoothly repeats camera rotation/zoom
    const bindHoldButton = (el, onTap, onStep) => {
      if (!el) return;
      let timer = null;
      let raf = null;
      let held = false;
      const stop = () => {
        if (timer) { clearTimeout(timer); timer = null; }
        if (raf) { cancelAnimationFrame(raf); raf = null; }
      };
      el.addEventListener('pointerdown', (e) => {
        if (e.button && e.button !== 0) return;
        held = false;
        let lastTs = performance.now();
        timer = setTimeout(() => {
          held = true;
          lastTs = performance.now();
          const tick = (ts) => {
            const dt = Math.min(0.05, (ts - lastTs) / 1000);
            lastTs = ts;
            onStep(dt);
            raf = requestAnimationFrame(tick);
          };
          raf = requestAnimationFrame(tick);
        }, 210);
      });
      el.addEventListener('pointerup', stop);
      el.addEventListener('pointercancel', stop);
      el.addEventListener('pointerleave', stop);
      el.addEventListener('click', () => {
        if (held) { held = false; return; }
        sound.playClick();
        onTap();
      });
    };

    // Map camera pill controls
    this.elBtnZoomIn?.addEventListener('click', () => {
      sound.playClick();
      this.mapRenderer?.zoomBy?.(1.25);
    });
    this.elBtnZoomOut?.addEventListener('click', () => {
      sound.playClick();
      this.mapRenderer?.zoomBy?.(1 / 1.25);
    });
    bindHoldButton(
      this.elBtnMapRotLeft,
      () => this.mapRenderer?.rotateBy?.(-12),
      (dt) => this.mapRenderer?.rotateBy?.(-52 * dt),
    );
    bindHoldButton(
      this.elBtnMapRotRight,
      () => this.mapRenderer?.rotateBy?.(12),
      (dt) => this.mapRenderer?.rotateBy?.(52 * dt),
    );
    this.elBtnMapTouchOrbit?.addEventListener('click', () => {
      sound.playClick();
      const next = !this.mapRenderer?.getTouchOrbit?.();
      this.mapRenderer?.setTouchOrbit?.(next);
      this.elBtnMapTouchOrbit.classList.toggle('active', next);
      this.elBtnMapTouchOrbit.setAttribute('aria-pressed', next ? 'true' : 'false');
    });
    this.elBtnZoomCenter?.addEventListener('click', () => {
      sound.playClick();
      this._centerOnCapital();
    });
    this.elBtnMapTilt?.addEventListener('click', () => {
      sound.playClick();
      this._toggleMapTilt();
    });

    // Battle camera pill controls (mobile & desktop quick access)
    this.elBtnBattleZoomIn?.addEventListener('click', () => {
      sound.playClick();
      this.battleRenderer?.zoomBy?.(1.22);
    });
    this.elBtnBattleZoomOut?.addEventListener('click', () => {
      sound.playClick();
      this.battleRenderer?.zoomBy?.(1 / 1.22);
    });
    bindHoldButton(
      this.elBtnBattleRotLeft,
      () => this.battleRenderer?.rotateBy?.(Math.PI / 10),
      (dt) => this.battleRenderer?.rotateBy?.(1.35 * dt),
    );
    bindHoldButton(
      this.elBtnBattleRotRight,
      () => this.battleRenderer?.rotateBy?.(-Math.PI / 10),
      (dt) => this.battleRenderer?.rotateBy?.(-1.35 * dt),
    );
    this.elBtnBattleTouchOrbit?.addEventListener('click', () => {
      sound.playClick();
      const next = !this.battleRenderer?.getTouchOrbit?.();
      this.battleRenderer?.setTouchOrbit?.(next);
      this.elBtnBattleTouchOrbit.classList.toggle('active', next);
      this.elBtnBattleTouchOrbit.setAttribute('aria-pressed', next ? 'true' : 'false');
    });
    this.elBtnBattleCamReset?.addEventListener('click', () => {
      sound.playClick();
      this.battleRenderer?.resetCamera?.();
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

    if (this.elBattleScrubber) {
      let scrubberPointerActive = false;
      this.elBattleScrubber.addEventListener('pointerdown', () => {
        scrubberPointerActive = true;
      });
      this.elBattleScrubber.addEventListener('input', () => {
        const r = Number(this.elBattleScrubber.value) || 0;
        this.battlePlaying = false;
        this.battleRenderer.pause();
        this.battleRenderer?.seekRound?.(r);
        this._syncBattlePlayButton();
      });
      const releaseScrubberFocus = () => {
        if (!scrubberPointerActive) return;
        scrubberPointerActive = false;
        this.elBattleScrubber.blur();
      };
      this.elBattleScrubber.addEventListener('pointerup', releaseScrubberFocus);
      this.elBattleScrubber.addEventListener('change', releaseScrubberFocus);
      window.addEventListener('pointerup', releaseScrubberFocus);
      this.elBattleScrubber.addEventListener('keydown', (e) => {
        const k = e.key.toLowerCase();
        if (['w', 'a', 's', 'd', 'q', 'e', 'r', 'f', 'z', 'x', 'c'].includes(k)) {
          this.elBattleScrubber.blur();
        }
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

    const clearInspected = () => {
      sound.playClick();
      this.battleRenderer?.clearSelection?.();
      this._onBattleSelectUnit(null);
    };
    this.elBtnBattleClearUnit?.addEventListener('click', clearInspected);
    this.elBtnBattleLogUnitClear?.addEventListener('click', clearInspected);
    this.elBtnBattleLogUnitOnly?.addEventListener('click', () => {
      sound.playClick();
      this.battleLogUnitOnly = !this.battleLogUnitOnly;
      this._syncBattleUnitFilterBar();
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
    if (origin && origin.id !== provId) {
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

  _cancelOrder(index) {
    if (GameState.cancelOrder(this.state, index)) this._refreshUI();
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
    sound.playIronClank();
    this._refreshUI();
    this.toast(res.message, 'good');
  }

  _splitArmy(armyId) {
    if (!this.state || armyId !== this.selectedArmyId) return;
    const res = GameState.splitArmy(this.state, armyId);
    if (!res.ok) {
      this.toast(res.reason || 'Could not split this army.', 'error');
      return;
    }
    sound.playIronClank();
    this._refreshUI();
    this.toast(res.message, 'good');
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
    this.toast(nextStance === 'search_here' ? 'Search ordered for this tile' : 'Site search cancelled');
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
    this.toast(res.message, 'good');
  }

  _claimThrone(provId, armyId) {
    if (!this.state) return;
    const res = GameState.claimThrone(this.state, provId, armyId);
    if (res && res.ok === false) {
      this.toast(res.reason || res.error || 'Cannot claim Throne.', 'error');
      return;
    }
    sound.playClick();
    this._refreshUI();
    this.toast(res.message, 'good');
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
    sound.playClick();
    this._refreshUI();
    this.toast(res.message, 'good');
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
    this.toast(res.message, 'good');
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
    this.toast(res.message);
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
    this.toast(res.message);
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
        ? 'You have lost your last tile and have no armies left.'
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
        ? ` · Full-Map Debug ${replay.debugPresetIndex + 1}/${replay.debugPresetCount}`
        : battleCount > 1
          ? ` · Battle ${this.battleNumber}/${battleCount}`
          : '';
      this.elBattleMeta.textContent = `${isDebug ? 'Sandbox' : `Turn ${replay.turn || this.state?.turn || 1}`} · ${terrainName}${position}`;
    }
    if (this.elBattleAttName) {
      this.elBattleAttName.textContent = realmName(replay.attacker?.factionId, replay.attacker?.nationName || replay.attackerName || 'Attacker');
    }
    if (this.elBattleDefName) {
      this.elBattleDefName.textContent = realmName(replay.defender?.factionId, replay.defender?.nationName || replay.defenderName || 'Defender');
    }
    if (this.elBattleAttSwatch) {
      this.elBattleAttSwatch.style.background = replay.attacker?.color || replay.attackerColor || '#4c6b8a';
    }
    if (this.elBattleDefSwatch) {
      this.elBattleDefSwatch.style.background = replay.defender?.color || replay.defenderColor || '#7c2320';
    }

    this._setScreen('battle');
    this.elBattleLog.replaceChildren();
    this.elBtnBattleSkip.disabled = false;

    const totalRounds = Math.max(0, (replay.frames?.length || 1) - 1);
    this.elBtnBattlePlay.disabled = !totalRounds;
    this.elBtnBattlePrev.disabled = true;
    this.elBtnBattleNext.disabled = !totalRounds;
    this.elBattleAttCount.textContent = `(${replay.attacker?.startCount ?? 0})`;
    this.elBattleDefCount.textContent = `(${replay.defender?.startCount ?? 0})`;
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
      this.elBattleAttCount.textContent = `(${frame?.attackerAlive ?? counts.attAlive - counts.attSummons})`;
      this.elBattleDefCount.textContent = `(${frame?.defenderAlive ?? counts.defAlive - counts.defSummons})`;
    }
    // Manual seeking settles immediately; autoplay still animates the last round.
    if (!this.battlePlaying && roundIdx === totalRounds - 1) this._onBattleComplete();
  }

  _refreshBattleSidebar(frame = this.currentBattle?.frames?.[this.battleRound]) {
    if (this.inspectedUnitId != null) {
      const found = frame?.units?.find((u) => u.id === this.inspectedUnitId);
      if (found) {
        this._onBattleSelectUnit(found, { fromRoundTick: true });
      } else {
        this._renderBattleLog();
      }
    } else {
      this._renderBattleLog();
    }
  }

  _syncBattleUnitFilterBar() {
    const hasUnit = this.inspectedUnitId != null;
    this.elBtnBattleClearUnit?.classList.toggle('hidden', !hasUnit);
    this.elBattleInspectedHint?.classList.toggle('hidden', hasUnit);
    if (!this.elBattleLogUnitBar || !this.elBtnBattleLogUnitOnly) return;
    this.elBattleLogUnitBar.classList.toggle('hidden', !hasUnit);
    if (!hasUnit) return;
    const label = this.inspectedUnitName || 'Selected Unit';
    this.elBtnBattleLogUnitOnly.classList.toggle('active', this.battleLogUnitOnly);
    this.elBtnBattleLogUnitOnly.setAttribute('aria-pressed', this.battleLogUnitOnly ? 'true' : 'false');
    this.elBtnBattleLogUnitOnly.innerHTML = this.battleLogUnitOnly
      ? `<span>Filtered: <strong>${escapeHtml(label)}</strong></span><span class="dim">Show all</span>`
      : `<span>Showing all logs</span><span class="dim">Filter: ${escapeHtml(label)}</span>`;
  }

  _onBattleSelectUnit(unit, { fromRoundTick = false } = {}) {
    if (!this.elBattleInspected) return;
    const prevId = this.inspectedUnitId;
    this.inspectedUnitId = unit?.id ?? null;
    if (!unit) {
      this.inspectedUnitName = '';
      this.battleLogUnitOnly = true;
      this.elBattleInspected.innerHTML = `<div class="muted-note">Click a combatant to inspect their unit card, live stats, and modifiers.</div>`;
      this._syncBattleUnitFilterBar();
      this._renderBattleLog();
      return;
    }
    this.inspectedUnitName = unit.name || unit.unitId || 'Combatant';
    if (!fromRoundTick && unit.id !== prevId) {
      this.battleLogUnitOnly = true;
    }
    if (!fromRoundTick && this.elBattleSidebar.classList.contains('collapsed')) {
      this.elBattleSidebar.classList.remove('collapsed');
      this.elBtnToggleBattleSidebar.setAttribute('aria-pressed', 'true');
    }

    const battle = this.currentBattle;
    const sideInfo = unit.side === 'attacker' ? battle?.attacker : battle?.defender;
    const meta = battle?.unitMeta?.[unit.id] || null;
    const def = unit.unitId ? getUnitDef(unit.unitId) : null;
    const base = meta?.base || {
      maxHp: def?.hp ?? unit.maxHp ?? 10,
      att: def?.att ?? 10,
      def: def?.def ?? 10,
      str: def?.str ?? 10,
      prot: def?.prot ?? 8,
      mr: def?.mr ?? 10,
      morale: def?.morale ?? 10,
      prec: def?.prec ?? 10,
      ap: def?.ap ?? 11,
      dmg: def?.weapon?.dmg ?? 8,
    };

    const live = this.battleRenderer?.getLiveUnitState?.(unit.id);
    const maxHp = Math.max(1, Math.round(unit.maxHp ?? base.maxHp ?? 10));
    const liveHp = live ? Math.max(0, Math.round(live.hp)) : Math.max(0, Math.round(unit.hp ?? 0));
    const liveDead = live ? live.fallen : (unit.hp <= 0 || unit.alive === false);
    const status = liveDead ? 'Slain' : unit.routing || unit.routed ? 'Routed' :
      unit.unconscious ? 'Unconscious' : unit.alive === false ? 'Fled' : 'Fighting';
    const hpPct = Math.max(0, Math.min(100, Math.round((liveHp / maxHp) * 100)));
    const fatVal = Math.max(0, Math.round(unit.fatigue ?? 0));
    const fatPct = Math.max(0, Math.min(100, fatVal));
    const fatClass = fatVal >= 100 ? 'fat-ko' : fatVal >= 75 ? 'fat-high' : fatVal >= 45 ? 'fat-mid' : '';

    const sideColor = sideInfo?.color || (unit.side === 'attacker' ? '#b83c3c' : '#4c6b8a');
    const sideAccent = sideInfo?.secondaryColor || '#d4aa58';
    const portraitUrl = getPortraitDataURL(
      unit.spriteArchetype || meta?.spriteArchetype || def?.spriteArchetype || 'knight',
      sideColor,
      sideAccent
    );

    const roleRaw = unit.isPretender ? 'Pretender' : unit.isCommander ? 'Commander' : unit.isSummon ? 'Summon' : (unit.role || def?.role || 'Troop');
    const roleLabel = roleRaw.charAt(0).toUpperCase() + roleRaw.slice(1);
    const headTag = (meta?.headCount || 1) > 1 ? ` ×${meta.headCount}` : '';
    const nationLabel = sideInfo?.nationName || (unit.side === 'attacker' ? 'Attacker' : 'Defender');

    const fmtStat = (label, fullLabel, currVal, baseVal) => {
      const c = Math.round(currVal ?? baseVal ?? 0);
      const b = Math.round(baseVal ?? c);
      const d = c - b;
      const cls = d > 0 ? 'pos' : d < 0 ? 'neg' : '';
      const deltaHtml = d !== 0 ? `<em class="stat-delta ${cls}">${d > 0 ? '+' : ''}${d}</em>` : '';
      const tip = d !== 0
        ? `${fullLabel}: ${c} (base ${b}, ${d > 0 ? '+' : ''}${d})`
        : `${fullLabel}: ${c} (base ${b})`;
      return `<div class="buc-stat ${cls}" title="${escapeHtml(tip)}"><span>${label}</span><strong class="${cls}">${c}${deltaHtml}</strong></div>`;
    };

    const maxHpDelta = maxHp - Math.round(base.maxHp ?? maxHp);
    const maxHpDeltaHtml = maxHpDelta !== 0
      ? `<em class="stat-delta ${maxHpDelta > 0 ? 'pos' : 'neg'}">${maxHpDelta > 0 ? '+' : ''}${maxHpDelta}</em>`
      : '';

    const statCellsHtml = [
      fmtStat('ATT', 'Attack Skill', unit.att ?? base.att, base.att),
      fmtStat('DEF', 'Defense Skill', unit.def ?? base.def, base.def),
      fmtStat('STR', 'Strength', unit.str ?? base.str, base.str),
      fmtStat('PROT', 'Armor Protection', unit.prot ?? base.prot, base.prot),
      fmtStat('MR', 'Magic Resistance', unit.mr ?? base.mr, base.mr),
      fmtStat('MOR', 'Morale', unit.morale ?? base.morale, base.morale),
      fmtStat('PREC', 'Precision', unit.prec ?? base.prec, base.prec),
      fmtStat('AP', 'Action Points / Speed', unit.ap ?? base.ap, base.ap),
      `<div class="buc-stat" title="Kills: ${Math.round(unit.kills ?? 0)}${unit.damageDealt ? ` · Damage dealt: ${Math.round(unit.damageDealt)}` : ''}"><span>KILLS</span><strong>${Math.round(unit.kills ?? 0)}</strong></div>`,
    ].join('');

    // Weapon & Shield details
    const w = meta?.weapon || def?.weapon || null;
    let gearHtml = '';
    if (w) {
      const wDmg = Math.round(unit.dmg ?? w.dmg ?? base.dmg ?? 8);
      const wBaseDmg = Math.round(w.baseDmg ?? base.dmg ?? wDmg);
      const wDelta = wDmg - wBaseDmg;
      const wDeltaHtml = wDelta !== 0
        ? ` <em class="stat-delta ${wDelta > 0 ? 'pos' : 'neg'}">${wDelta > 0 ? '+' : ''}${wDelta}</em>`
        : '';
      const wTags = [];
      if (w.type) wTags.push(w.type);
      if (w.ap) wTags.push('AP');
      if (w.an) wTags.push('AN');
      if (w.magic) wTags.push('Magic');
      if (w.range > 0) wTags.push(`Rng ${w.range}`);
      if (w.aoe > 0) wTags.push(`AoE ${w.aoe}`);
      if ((w.attacks || 1) > 1) wTags.push(`${w.attacks}×`);
      let ammoReloadHtml = '';
      if (w.range > 0 && unit.ammo != null) {
        ammoReloadHtml += `<span class="buc-tag">Ammo ${unit.ammo}/${w.maxAmmo || w.ammo}</span>`;
      }
      if (w.reload > 0) {
        ammoReloadHtml += unit.reloadCd > 0
          ? `<span class="buc-tag buc-tag-warn">Reload ${unit.reloadCd}r</span>`
          : `<span class="buc-tag buc-tag-good">Loaded</span>`;
      }
      gearHtml += `
        <div class="buc-gear-row">
          <span class="buc-gear-name">${escapeHtml(w.name || 'Weapon')}</span>
          <span class="buc-gear-val num"><strong>${wDmg}</strong>${wDeltaHtml} <span class="dim">${escapeHtml(wTags.join(' · '))}</span></span>
        </div>
        ${ammoReloadHtml ? `<div class="buc-tag-row">${ammoReloadHtml}</div>` : ''}
      `;
    }
    if (meta?.shield) {
      gearHtml += `
        <div class="buc-gear-row">
          <span class="buc-gear-name">${escapeHtml(meta.shield.name)}</span>
          <span class="buc-gear-val num dim">Prot ${meta.shield.prot} · Parry ${meta.shield.parry}</span>
        </div>
      `;
    }
    if (meta?.items?.length) {
      gearHtml += `
        <div class="buc-gear-row">
          <span class="buc-gear-name dim">Gear</span>
          <span class="buc-gear-val">${escapeHtml(meta.items.join(', '))}</span>
        </div>
      `;
    }

    // Magic paths & Resistances
    const extraBadges = [];
    const pathsObj = meta?.paths || def?.paths || {};
    const basePathsObj = meta?.basePaths || def?.paths || {};
    const commBoost = unit.communionBoost || 0;
    for (const [pKey, lvl] of Object.entries(pathsObj)) {
      if (!lvl) continue;
      const effLvl = lvl + commBoost;
      const baseLvl = basePathsObj[pKey] || 0;
      const pDelta = effLvl - baseLvl;
      const pCol = MAGIC_PATHS[pKey]?.color || '#d4aa58';
      const pDeltaStr = pDelta !== 0 ? ` <em class="stat-delta ${pDelta > 0 ? 'pos' : 'neg'}">${pDelta > 0 ? '+' : ''}${pDelta}</em>` : '';
      extraBadges.push(`<span class="buc-path-pill" style="border-color:${pCol}55;color:${pCol}">${pKey}${effLvl}${pDeltaStr}</span>`);
    }
    if (unit.regenPct > 0) extraBadges.push(`<span class="buc-res-pill">Regen ${unit.regenPct}%</span>`);
    if (unit.fireRes > 0) extraBadges.push(`<span class="buc-res-pill">Fire ${unit.fireRes}%</span>`);
    if (unit.coldRes > 0) extraBadges.push(`<span class="buc-res-pill">Cold ${unit.coldRes}%</span>`);
    if (unit.shockRes > 0) extraBadges.push(`<span class="buc-res-pill">Shock ${unit.shockRes}%</span>`);
    if (unit.poisonRes > 0) extraBadges.push(`<span class="buc-res-pill">Poison ${unit.poisonRes}%</span>`);

    // Active augmentations & decreases
    const mods = Array.isArray(unit.mods) ? unit.mods : [];
    const modsHtml = mods.length
      ? `<div class="buc-mods">${mods.map((m) => {
          const isNeg = String(m).startsWith('-');
          const clean = String(m).replace(/^[+-]/, '');
          return `<span class="buc-mod ${isNeg ? 'buc-mod-neg' : 'buc-mod-pos'}">${isNeg ? '▼' : '▲'} ${escapeHtml(clean)}</span>`;
        }).join('')}</div>`
      : '';

    this.elBattleInspected.innerHTML = `
      <div class="buc-card">
        <div class="buc-head">
          <img class="buc-portrait" src="${portraitUrl}" alt="" style="border-color:${sideColor}" />
          <div class="buc-title-col">
            <div class="buc-name-row">
              <strong class="buc-name">${escapeHtml(this.inspectedUnitName)}${headTag}</strong>
              <span data-live-status class="badge ${status === 'Fighting' ? 'badge-good' : status === 'Unconscious' ? 'badge-warn' : 'badge-danger'}">${status}</span>
            </div>
            <div class="buc-sub">
              <span class="buc-side-dot" style="background:${sideColor}"></span>
              <span>${escapeHtml(nationLabel)}</span>
              <span class="dim">· ${escapeHtml(roleLabel)}</span>
            </div>
          </div>
        </div>

        <div class="buc-bars num">
          <div class="buc-bar-row">
            <span class="buc-bar-label">HP</span>
            <div class="buc-bar-track"><div data-live-hp-fill class="buc-bar-fill hp-fill" style="width:${hpPct}%"></div></div>
            <strong class="buc-bar-val"><span data-live-hp>${liveHp}/${maxHp}</span>${maxHpDeltaHtml}</strong>
          </div>
          <div class="buc-bar-row">
            <span class="buc-bar-label">FAT</span>
            <div class="buc-bar-track"><div class="buc-bar-fill fat-fill ${fatClass}" style="width:${fatPct}%"></div></div>
            <strong class="buc-bar-val ${fatClass}">${fatVal}${fatVal >= 100 ? ' KO' : ''}</strong>
          </div>
        </div>

        <div class="buc-stats-grid num">${statCellsHtml}</div>
        ${gearHtml ? `<div class="buc-gear">${gearHtml}</div>` : ''}
        ${extraBadges.length ? `<div class="buc-extra-row num">${extraBadges.join('')}</div>` : ''}
        ${modsHtml}
      </div>
    `;
    this._syncBattleUnitFilterBar();
    this._renderBattleLog();
  }

  _onBattleSelectedUnitLive(live) {
    if (!live || live.id !== this.inspectedUnitId || !this.elBattleInspected) return;
    const maxHp = Math.max(1, Math.round(live.maxHp));
    const curHp = Math.max(0, Math.round(live.hp));
    const hpEl = this.elBattleInspected.querySelector('[data-live-hp]');
    if (hpEl) {
      const nextText = `${curHp}/${maxHp}`;
      if (hpEl.textContent !== nextText) hpEl.textContent = nextText;
    }
    const fillEl = this.elBattleInspected.querySelector('[data-live-hp-fill]');
    if (fillEl) {
      const nextW = `${Math.max(0, Math.min(100, Math.round((curHp / maxHp) * 100)))}%`;
      if (fillEl.style.width !== nextW) fillEl.style.width = nextW;
    }
    if (live.fallen) {
      const stEl = this.elBattleInspected.querySelector('[data-live-status]');
      if (stEl && stEl.textContent !== 'Slain') {
        stEl.textContent = 'Slain';
        stEl.className = 'badge badge-danger';
      }
    }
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
      b.winner === 'attacker' ? attName : b.winner === 'defender' ? defName : b.winnerName || '';
    const mvpName = typeof b.mvp === 'string' ? b.mvp : b.mvp?.name || b.mvpName || '';
    const totalRounds = b.totalRounds ?? b.rounds ?? 0;
    const isPlayerVictory = winnerNationId === playerId;
    const hasNext = this.battleQueue.length > 0;
    const survivorLabel = (side, left, start) => {
      let note = '';
      if (left > 0 && b.winner && b.winner !== side) {
        const routed = b.frames?.at(-1)?.units?.some(u => u.side === side && !u.isSummon &&
          u.hp > 0 && (u.routing || u.routed || u.fled || u.alive === false));
        note = routed ? ' (routed)' : ' (retreated)';
      }
      return `${left} / ${start} left${note}`;
    };
    this.elBattleAttCount.textContent = `(${attLeft})`;
    this.elBattleDefCount.textContent = `(${defLeft})`;

    if (isPlayerVictory) sound.playVictoryFanfare();

    this.elBattleOutcome.innerHTML = `
      <div class="outcome-card">
        <h2 class="outcome-title ${isPlayerVictory ? 'victory' : 'defeat'}">${isPlayerVictory ? 'Victory' : winnerName ? `${escapeHtml(winnerName)} Prevails` : 'Defeat'}</h2>
        <div class="outcome-sub">${escapeHtml(b.provinceName || 'Battlefield')} · ${totalRounds} rounds${mvpName ? ` · MVP: ${escapeHtml(mvpName)}` : ''}</div>
        <div class="outcome-stats">
          <div class="outcome-stat-box">
            <div class="outcome-stat-label">${escapeHtml(attName)}</div>
            <div class="outcome-stat-val num">${survivorLabel('attacker', attLeft, attStart)}</div>
          </div>
          <div class="outcome-stat-box">
            <div class="outcome-stat-label">${escapeHtml(defName)}</div>
            <div class="outcome-stat-val num">${survivorLabel('defender', defLeft, defStart)}</div>
          </div>
        </div>
        <div class="outcome-actions">
          ${b.frames?.length > 1 ? `<button class="btn btn-iron" id="btn-outcome-replay" type="button">${icon('refresh', 13)} <span>Replay</span></button>` : ''}
          ${this.debugBattleMode ? `<button class="btn btn-bronze" id="btn-outcome-next-epic" type="button">${icon('sword', 13)} <span>Next Epic Clash</span></button>` : ''}
          <button class="btn btn-crimson" id="btn-outcome-continue" type="button">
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
    const filterByUnit = this.inspectedUnitId != null && this.battleLogUnitOnly;
    let entries;
    if (filterByUnit) {
      const unitMap = this.currentBattle.unitLogs;
      if (unitMap && Array.isArray(unitMap[this.inspectedUnitId])) {
        entries = unitMap[this.inspectedUnitId];
      } else if (unitMap) {
        entries = [];
      } else {
        // Fallback for older compact logs without unitLogs map
        const all = this.currentBattle.allLogs || this.currentBattle.log || [];
        entries = all.filter((entry) =>
          (Array.isArray(entry.unitIds) && entry.unitIds.includes(this.inspectedUnitId)) ||
          (this.inspectedUnitName && typeof entry.text === 'string' && entry.text.includes(this.inspectedUnitName)),
        );
      }
    } else {
      entries = this.currentBattle.allLogs || this.currentBattle.log || [];
    }

    const filtered = entries.filter((entry) => {
      if (entry.round > this.battleRound) return false;
      if (this.battleLogFilter === 'all') return true;
      const cat = entry.category || entry.cat || entry.type || '';
      if (this.battleLogFilter === 'spell') return cat === 'spell' || cat === 'magic';
      if (this.battleLogFilter === 'morale') return cat === 'morale' || cat === 'rout';
      return true;
    });

    const emptyMsg = filterByUnit
      ? `No logged events yet for ${escapeHtml(this.inspectedUnitName || 'this unit')} through Round ${this.battleRound}.`
      : 'No log entries for this filter.';

    this.elBattleLog.innerHTML =
      filtered.length > 0
        ? filtered
            .slice(-180)
            .map((entry) => {
              const cat = entry.category || entry.cat || entry.type || 'combat';
              const text = typeof entry === 'string' ? entry : entry.text || entry.msg || '';
              const rnd = entry.round != null ? `<span class="battle-log-round">R${entry.round}</span>` : '';
              return `<div class="battle-log-entry cat-${escapeHtml(cat)}" title="${escapeHtml(entry.detail || '')}">${rnd}${escapeHtml(text)}</div>`;
            })
            .join('')
        : `<div class="muted-note">${emptyMsg}</div>`;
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
      const saved = JSON.parse(raw);
      if (!saved?.map?.isGrid) {
        this.toast('This save predates the tile map. Start a new campaign.', 'error');
        return;
      }
      const loaded = GameState.deserializeState(saved);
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
