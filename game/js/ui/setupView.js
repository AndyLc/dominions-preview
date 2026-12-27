// ============================================================================
// THRONES OF ASH — Screen 1: Effortless 1-Click Campaign Setup
// Clean 16-Faction Gallery + Showcase + Map Scale + Collapsible Pretender Drawer
// ============================================================================

import { FACTIONS, FACTIONS_BY_ID, PRETENDER_CHASSIS, PRETENDER_BY_ID } from '../data/factions.js';
import {
  MAP_PRESETS,
  DOMINION_SCALES,
  BLESS_EFFECTS,
  TERRAIN_TYPES,
  MAGIC_PATHS,
} from '../data/constants.js';
import { getUnitDef } from '../data/units.js';
import { getPortraitDataURL, getUnitArtDataURL } from '../render/sprites.js';
import { factionCrest, icon, pathIcon, realmName } from './icons.js';
import { sound } from '../audio.js';

export const SAVE_STORAGE_KEY = 'thrones_of_ash_save_v1';

const BASE_PRETENDER_POINTS = 350;
const AWAKE_BONUS = { awake: 0, dormant: 40, imprisoned: 80 };
const SCALE_COST_PER_POINT = 15;
const BLESS_COST_MULT = 12;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getFactionPortrait(faction) {
  const cmdId = faction.startingArmy?.commanderId || faction.commanders?.[0] || faction.roster?.[0];
  const unit = cmdId ? getUnitDef(cmdId) : null;
  const archetype = unit?.spriteArchetype || 'knight';
  return getPortraitDataURL(archetype, faction.color, faction.secondaryColor || '#b89558');
}

function getChassisPortrait(chassis, faction) {
  const unit = chassis?.unitId ? getUnitDef(chassis.unitId) : null;
  const archetype = unit?.spriteArchetype || 'titan';
  return getPortraitDataURL(archetype, faction?.color || '#4c6b8a', faction?.secondaryColor || '#b89558');
}

function getFactionHeroUnit(faction, chassisId = null, customizing = false) {
  if (customizing && chassisId && PRETENDER_BY_ID[chassisId]?.unitId) {
    const pUnit = getUnitDef(PRETENDER_BY_ID[chassisId].unitId);
    if (pUnit) return pUnit;
  }
  const cmdId = faction.startingArmy?.commanderId || faction.commanders?.[0] || faction.roster?.[0];
  return cmdId ? getUnitDef(cmdId) : null;
}

function difficultyLevel(diff) {
  if (diff === 'Accessible') return 1;
  if (diff === 'Tactical') return 2;
  return 3;
}

function getShortScaleName(id, fallback) {
  if (id === 'skirmish') return 'Skirmish';
  if (id === 'standard') return 'Standard';
  if (id === 'grand') return 'Grand';
  return fallback;
}

export class SetupView {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;

    this.selectedFactionId = FACTIONS[0]?.id || 'valen';
    this.activeFilter = 'all';
    this.mapPreset = 'standard';
    this.aiDifficulty = 'standard';
    this.wilds = 'wild';
    this.seed = Math.floor(100000 + Math.random() * 899999);

    this.pretender = {
      chassisId: PRETENDER_CHASSIS[0]?.id || 'titan',
      awakeMode: 'awake',
      scales: { order: 0, prod: 0, heat: 0, growth: 0, luck: 0, magic: 0 },
      blessIds: [],
    };

    this.drawerOpen = false;
    this._cacheElements();
    this._applyRecommendedForFaction(this.selectedFactionId, true);
    this._bindEvents();
    this.render();
  }

  _cacheElements() {
    this.elScreen = document.getElementById('screen-setup');
    this.elGrid = document.getElementById('faction-grid');
    this.elFilters = document.getElementById('faction-filters');
    this.elHeroStage = document.getElementById('faction-hero-stage');
    this.elShowcase = document.getElementById('faction-showcase');
    this.elPresetSelector = document.getElementById('map-preset-selector');
    this.elBtnStart = document.getElementById('btn-start-campaign');
    this.elBtnLoad = document.getElementById('btn-load-campaign');
    this.elBtnDebugBattle = document.getElementById('btn-setup-debug-battle');
    this.elBtnCodex = document.getElementById('btn-setup-codex');

    this.elBtnToggleCustomize = document.getElementById('btn-toggle-customize');
    this.elDrawerBody = document.getElementById('pretender-drawer-body');
    this.elPoints = document.getElementById('pretender-points');
    this.elSeed = document.getElementById('seed-display');
    this.elSeedInput = document.getElementById('seed-input');
    this.elBtnRollSeed = document.getElementById('btn-roll-seed');
    this.elBtnRecommended = document.getElementById('btn-apply-recommended');
    this.elAiDifficulty = document.getElementById('ai-difficulty-toggle');
    this.elWilds = document.getElementById('wilds-toggle');
    this.elChassisList = document.getElementById('pretender-chassis-list');
    this.elAwakeToggle = document.getElementById('pretender-awake-toggle');
    this.elScales = document.getElementById('pretender-scales');
    this.elBlessList = document.getElementById('pretender-bless-list');
    this.elBlessCount = document.getElementById('bless-count-label');
  }

  _bindEvents() {
    for (const group of [this.elPresetSelector, this.elAiDifficulty, this.elWilds, this.elAwakeToggle]) {
      group.addEventListener('keydown', (e) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
        const choices = [...group.querySelectorAll('[role="radio"]')];
        const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
        e.preventDefault();
        choices[(choices.indexOf(e.target) + step + choices.length) % choices.length].click();
        group.querySelector('[aria-checked="true"]')?.focus();
      });
    }

    if (this.elFilters) {
      this.elFilters.addEventListener('click', (e) => {
        const btn = e.target.closest('.filter-pill');
        if (!btn) return;
        this.activeFilter = btn.dataset.filter || 'all';
        sound.playClick();
        const faction = FACTIONS_BY_ID[this.selectedFactionId];
        if (this.activeFilter !== 'all' && faction.difficulty !== this.activeFilter) {
          this.selectedFactionId = FACTIONS.find((f) => f.difficulty === this.activeFilter).id;
          this._applyRecommendedForFaction(this.selectedFactionId, true);
        }
        this.drawerOpen = false;
        this.render();
      });
    }

    if (this.elGrid) {
      this.elGrid.addEventListener('click', (e) => {
        const card = e.target.closest('.faction-card');
        if (!card) return;
        const fid = card.dataset.factionId;
        if (!fid || !FACTIONS_BY_ID[fid]) return;
        if (this.selectedFactionId !== fid) {
          this.selectedFactionId = fid;
          this._applyRecommendedForFaction(fid, true);
        }
        this.drawerOpen = false;
        sound.playClick();
        this.render();
        this.elGrid.querySelector('.selected')?.focus({ preventScroll: true });
      });
    }

    if (this.elPresetSelector) {
      this.elPresetSelector.addEventListener('click', (e) => {
        const pill = e.target.closest('.scale-pill');
        if (!pill) return;
        const pid = pill.dataset.preset;
        if (!MAP_PRESETS[pid]) return;
        this.mapPreset = pid;
        sound.playClick();
        this._renderMapPresets();
        this.elPresetSelector.querySelector('.active')?.focus({ preventScroll: true });
      });
    }

    if (this.elBtnToggleCustomize) {
      this.elBtnToggleCustomize.addEventListener('click', () => {
        this.drawerOpen = !this.drawerOpen;
        sound.playClick();
        this._syncDrawer();
      });
    }

    if (this.elAiDifficulty) {
      this.elAiDifficulty.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        this.aiDifficulty = btn.dataset.difficulty || 'standard';
        sound.playClick();
        this._renderAiDifficulty();
      });
    }

    this.elWilds.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      this.wilds = btn.dataset.wilds;
      sound.playClick();
      this._renderWilds();
    });

    if (this.elSeed) {
      this.elSeed.addEventListener('click', () => {
        this.seed = Math.floor(100000 + Math.random() * 899999);
        sound.playClick();
        this._renderSeed();
      });
    }
    if (this.elBtnRollSeed) {
      this.elBtnRollSeed.addEventListener('click', () => {
        this.seed = Math.floor(100000 + Math.random() * 899999);
        sound.playClick();
        this._renderSeed();
      });
    }
    if (this.elSeedInput) {
      this.elSeedInput.addEventListener('change', () => {
        const raw = String(this.elSeedInput.value || '').trim();
        let parsed = Number.parseInt(raw, 10);
        if (!Number.isFinite(parsed) || String(parsed) !== raw) {
          // Hash arbitrary text seeds deterministically into a positive 32-bit integer
          let h = 2166136261 >>> 0;
          for (let i = 0; i < raw.length; i++) {
            h ^= raw.charCodeAt(i);
            h = Math.imul(h, 16777619) >>> 0;
          }
          parsed = (h % 899999) + 100000;
        }
        this.seed = Math.abs(parsed) || 100001;
        this._renderSeed();
      });
    }

    if (this.elBtnRecommended) {
      this.elBtnRecommended.addEventListener('click', () => {
        this._applyRecommendedForFaction(this.selectedFactionId, true);
        sound.playClick();
        this._renderPretenderArchitect();
      });
    }

    if (this.elChassisList) {
      this.elChassisList.addEventListener('click', (e) => {
        const card = e.target.closest('.chassis-card');
        if (!card) return;
        const cid = card.dataset.chassisId;
        if (!PRETENDER_BY_ID[cid]) return;
        this.pretender.chassisId = cid;
        sound.playClick();
        this.elChassisList.querySelectorAll('.chassis-card').forEach((button) => {
          button.classList.toggle('selected', button === card);
          button.setAttribute('aria-pressed', button === card);
        });
        this._renderPointsBadge();
        this._renderHeroStage();
      });
    }

    if (this.elAwakeToggle) {
      this.elAwakeToggle.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        const mode = btn.dataset.awake;
        if (!AWAKE_BONUS.hasOwnProperty(mode)) return;
        this.pretender.awakeMode = mode;
        sound.playClick();
        this._renderAwakeToggle();
        this._renderPointsBadge();
      });
    }

    if (this.elScales) {
      this.elScales.addEventListener('input', (e) => {
        const slider = e.target.closest('input[data-scale-id]');
        if (!slider) return;
        const sid = slider.dataset.scaleId;
        this.pretender.scales[sid] = Math.max(-3, Math.min(3, parseInt(slider.value, 10) || 0));
        this._renderScales(false);
        this._renderPointsBadge();
      });
    }

    if (this.elBlessList) {
      this.elBlessList.addEventListener('click', (e) => {
        const chip = e.target.closest('.bless-chip');
        if (!chip) return;
        const bid = chip.dataset.blessId;
        const list = this.pretender.blessIds;
        const idx = list.indexOf(bid);
        if (idx >= 0) {
          list.splice(idx, 1);
        } else if (list.length < 4) {
          list.push(bid);
        } else {
          return;
        }
        sound.playClick();
        this._renderBlesses();
        this.elBlessList.querySelector(`[data-bless-id="${bid}"]`)?.focus({ preventScroll: true });
        this._renderPointsBadge();
      });
    }

    if (this.elBtnStart) {
      this.elBtnStart.addEventListener('click', () => {
        sound.playWarHorn();
        this.callbacks.onStartCampaign?.(this.getConfig());
      });
    }

    if (this.elBtnLoad) {
      this.elBtnLoad.addEventListener('click', () => {
        sound.playClick();
        this.callbacks.onLoadCampaign?.();
      });
    }

    if (this.elBtnDebugBattle) {
      this.elBtnDebugBattle.addEventListener('click', () => {
        sound.playWarHorn();
        this.callbacks.onOpenDebugBattle?.();
      });
    }

    if (this.elBtnCodex) {
      this.elBtnCodex.addEventListener('click', () => {
        sound.playClick();
        this.callbacks.onOpenCodex?.();
      });
    }
  }

  _applyRecommendedForFaction(factionId, silent = false) {
    const f = FACTIONS_BY_ID[factionId];
    if (!f) return;
    const rec = f.recommendedPretender || {};
    this.pretender = {
      chassisId: PRETENDER_BY_ID[rec.chassisId] ? rec.chassisId : PRETENDER_CHASSIS[0].id,
      awakeMode: AWAKE_BONUS.hasOwnProperty(rec.awakeMode) ? rec.awakeMode : 'awake',
      scales: {
        order: rec.scales?.order ?? 0,
        prod: rec.scales?.prod ?? 0,
        heat: rec.scales?.heat ?? (f.preferredHeat || 0),
        growth: rec.scales?.growth ?? 0,
        luck: rec.scales?.luck ?? 0,
        magic: rec.scales?.magic ?? 0,
      },
      blessIds: Array.isArray(rec.blessIds) ? rec.blessIds.slice(0, 4) : [],
    };
    if (!silent) {
      this._renderPretenderArchitect();
    }
  }

  _buildCost() {
    const chassis = PRETENDER_BY_ID[this.pretender.chassisId] || PRETENDER_CHASSIS[0];
    let pts = chassis.pointCost;

    for (const s of DOMINION_SCALES) {
      const val = this.pretender.scales[s.id] || 0;
      if (s.id !== 'heat') {
        pts += val * SCALE_COST_PER_POINT;
      }
    }

    for (const bid of this.pretender.blessIds) {
      const b = BLESS_EFFECTS.find((x) => x.id === bid);
      if (b) pts += (b.cost || 2) * BLESS_COST_MULT;
    }

    return pts;
  }

  getConfig() {
    return {
      playerFactionId: this.selectedFactionId,
      factionId: this.selectedFactionId,
      mapPreset: this.mapPreset,
      difficulty: this.aiDifficulty,
      aiDifficulty: this.aiDifficulty,
      wilds: this.wilds,
      seed: this.seed,
      pretenderChassisId: this.pretender.chassisId,
      awakening: this.pretender.awakeMode,
      scales: { ...this.pretender.scales },
      blessIds: [...this.pretender.blessIds],
      pretender: {
        chassisId: this.pretender.chassisId,
        awakeMode: this.pretender.awakeMode,
        scales: { ...this.pretender.scales },
        blessIds: [...this.pretender.blessIds],
      },
    };
  }

  refreshSaveButton() {
    if (!this.elBtnLoad) return;
    let hasSave = false;
    try {
      hasSave = Boolean(localStorage.getItem(SAVE_STORAGE_KEY));
    } catch (_) {
      hasSave = false;
    }
    this.elBtnLoad.classList.toggle('hidden', !hasSave);
  }

  render() {
    this.refreshSaveButton();
    this._renderFactionFilters();
    this._renderFactionGrid();
    this._renderShowcase();
    this._renderMapPresets();
    this._renderSeed();
    this._syncDrawer();
  }

  _syncDrawer() {
    const pane = this.elShowcase?.closest('.setup-showcase-pane');
    if (pane) pane.classList.toggle('customizing', this.drawerOpen);
    if (this.elBtnToggleCustomize) {
      this.elBtnToggleCustomize.classList.toggle('active', this.drawerOpen);
      this.elBtnToggleCustomize.setAttribute('aria-expanded', this.drawerOpen ? 'true' : 'false');
      const txt = this.elBtnToggleCustomize.querySelector('.customize-toggle-text');
      if (txt) txt.textContent = this.drawerOpen ? 'Done' : 'Customize';
    }
    if (this.elDrawerBody) {
      this.elDrawerBody.classList.toggle('collapsed', !this.drawerOpen);
      if (this.drawerOpen) this._renderPretenderArchitect();
      else this.elDrawerBody.scrollTop = 0;
    }
    this._renderHeroStage();
  }

  _renderFactionFilters() {
    if (!this.elFilters) return;
    this.elFilters.querySelectorAll('.filter-pill').forEach((btn) => {
      const active = (btn.dataset.filter || 'all') === this.activeFilter;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active);
    });
  }

  _renderFactionGrid() {
    if (!this.elGrid) return;
    const filtered = FACTIONS.filter((f) => {
      if (this.activeFilter === 'all') return true;
      return f.difficulty === this.activeFilter;
    });

    this.elGrid.innerHTML = filtered
      .map((f) => {
        const selected = f.id === this.selectedFactionId;
        const portrait = getFactionPortrait(f);
        const sub = f.eraTag || f.title || '';
        const lvl = difficultyLevel(f.difficulty);
        const ticks = [1, 2, 3]
          .map((i) => `<span class="diff-tick${i <= lvl ? ' lit' : ''}"></span>`)
          .join('');
        return `
          <button
            class="faction-card${selected ? ' selected' : ''}"
            data-faction-id="${escapeHtml(f.id)}"
            type="button"
            aria-label="${escapeHtml(f.name)} · ${escapeHtml(sub)}"
            aria-pressed="${selected}"
            title="${escapeHtml(f.name)} — ${escapeHtml(f.title || sub)}"
            style="--heraldry:${escapeHtml(f.color)};--trim:${escapeHtml(f.secondaryColor || '#bfa570')}"
          >
            <span class="faction-row-crest" aria-hidden="true">${factionCrest(f.id, 14)}</span>
            <span class="portrait-frame faction-card-portrait">
              <img src="${portrait}" alt="" />
            </span>
            <span class="faction-card-info">
              <span class="faction-card-name">${escapeHtml(realmName(f.id, f.name))}</span>
              <span class="faction-card-sub">${escapeHtml(sub)}</span>
            </span>
            <span class="faction-diff-ticks" title="${escapeHtml(f.difficulty || 'Standard')}" aria-hidden="true">${ticks}</span>
          </button>
        `;
      })
      .join('');
  }

  _renderHeroStage() {
    if (!this.elHeroStage) return;
    const f = FACTIONS_BY_ID[this.selectedFactionId] || FACTIONS[0];
    if (!f) return;

    const heroUnit = getFactionHeroUnit(f, this.pretender.chassisId, this.drawerOpen);
    const heroArt = getUnitArtDataURL(
      heroUnit?.spriteArchetype || 'knight',
      f.color,
      f.secondaryColor || '#cfb57f'
    );
    const chassis = PRETENDER_BY_ID[this.pretender.chassisId];
    const heroTitle = this.drawerOpen && chassis ? chassis.name : heroUnit?.name || f.name;
    const heroRole = this.drawerOpen && chassis
      ? `${chassis.title || 'Pretender God'} · ${this.pretender.awakeMode}`
      : `${f.title || f.eraTag || 'Sovereign Realm'}`;

    this.elScreen?.style.setProperty('--faction-glow', f.color || '#7e2521');
    this.elScreen?.style.setProperty('--faction-trim', f.secondaryColor || '#cfb57f');

    this.elHeroStage.innerHTML = `
      <div class="hero-stage-halo" aria-hidden="true"></div>
      <div class="hero-stage-pedestal" aria-hidden="true"></div>
      <div class="hero-figure-wrap">
        <img class="hero-figure-img" src="${heroArt}" alt="${escapeHtml(heroTitle)}" />
      </div>
      <div class="hero-stage-caption">
        <span class="hero-stage-crest" aria-hidden="true">${factionCrest(f.id, 16)}</span>
        <span class="hero-stage-name">${escapeHtml(heroTitle)}</span>
        <span class="hero-stage-sep" aria-hidden="true">·</span>
        <span class="hero-stage-role">${escapeHtml(heroRole)}</span>
      </div>
    `;
  }

  _renderShowcase() {
    if (!this.elShowcase) return;
    const f = FACTIONS_BY_ID[this.selectedFactionId] || FACTIONS[0];
    if (!f) return;

    this._renderHeroStage();

    const terrain = TERRAIN_TYPES[f.homeTerrain]?.name || f.homeTerrain || '';
    const lore = f.lore || `${f.title}. Muster the hosts of ${f.name} and claim the Ascension Thrones.`;
    const passiveName = f.passive?.name || 'Realm Heritage';
    const passiveDesc = f.passive?.desc || '';

    // Build 4-card Starting Host preview (Commander + up to 3 starting squads)
    const hostEntries = [];
    const cmdId = f.startingArmy?.commanderId || f.commanders?.[0];
    if (cmdId && getUnitDef(cmdId)) {
      hostEntries.push({ unit: getUnitDef(cmdId), count: 1, tag: 'Leader' });
    }
    for (const sq of f.startingArmy?.squads || []) {
      const u = getUnitDef(sq.unitId);
      if (u && hostEntries.length < 4) {
        hostEntries.push({ unit: u, count: sq.count || 1, tag: u.isSacred ? 'Sacred' : u.role || 'Troop' });
      }
    }
    if (hostEntries.length < 4) {
      for (const uid of f.roster || []) {
        if (hostEntries.length >= 4) break;
        if (hostEntries.some((h) => h.unit.id === uid)) continue;
        const u = getUnitDef(uid);
        if (u) hostEntries.push({ unit: u, count: null, tag: u.isSacred ? 'Sacred' : u.role || 'Roster' });
      }
    }

    const hostHtml = hostEntries
      .map(({ unit, count, tag }) => {
        const art = getUnitArtDataURL(unit.spriteArchetype || 'infantry', f.color, f.secondaryColor || '#cfb57f');
        return `
          <div class="host-preview-card" title="${escapeHtml(unit.name)} · ${unit.hp} HP · ${unit.prot} armor">
            <div class="host-preview-art">
              <img src="${art}" alt="${escapeHtml(unit.name)}" />
              ${count ? `<span class="host-preview-count num">&times;${count}</span>` : ''}
            </div>
            <div class="host-preview-name">${escapeHtml(unit.name)}</div>
            <div class="host-preview-tag">${escapeHtml(tag)}</div>
          </div>
        `;
      })
      .join('');

    this.elShowcase.style.setProperty('--heraldry', f.color);
    this.elShowcase.innerHTML = `
      <div class="showcase-headings">
        <div class="showcase-kicker">${escapeHtml(f.eraTag || f.difficulty || 'Realm')} · ${escapeHtml(terrain)}</div>
        <h2 class="showcase-name">${escapeHtml(f.name)}</h2>
        <div class="showcase-sub">${escapeHtml(f.title || '')}</div>
      </div>
      <p class="showcase-lore">&ldquo;${escapeHtml(lore)}&rdquo;</p>
      <div class="showcase-passive">
        <span class="passive-label">${escapeHtml(passiveName)}</span>
        <span class="passive-desc">${escapeHtml(passiveDesc)}</span>
      </div>
      <div class="starting-host-block">
        <div class="field-label">Starting Host</div>
        <div class="starting-host-grid">${hostHtml}</div>
      </div>
    `;
  }

  _renderMapPresets() {
    if (!this.elPresetSelector) return;
    const order = ['skirmish', 'standard', 'grand'];
    this.elPresetSelector.innerHTML = order
      .map((id) => {
        const p = MAP_PRESETS[id];
        if (!p) return '';
        const active = this.mapPreset === id;
        const label = getShortScaleName(id, p.name);
        return `
          <button
            class="scale-pill${active ? ' active' : ''}"
            data-preset="${escapeHtml(id)}"
            type="button"
            role="radio"
            tabindex="${active ? 0 : -1}"
            aria-checked="${active ? 'true' : 'false'}"
          >
            <span class="scale-pill-name">${escapeHtml(label)}</span>
            <span class="scale-pill-meta">${p.cols} × ${p.rows} tiles</span>
            <span class="scale-pill-rivals">${p.aiCount} rivals · ${p.throneCount} thrones</span>
          </button>
        `;
      })
      .join('');
  }

  _renderPretenderArchitect() {
    this._renderPointsBadge();
    this._renderSeed();
    this._renderAiDifficulty();
    this._renderWilds();
    this._renderChassisList();
    this._renderAwakeToggle();
    this._renderScales(true);
    this._renderBlesses();
  }

  _renderPointsBadge() {
    if (!this.elPoints) return;
    const budget = BASE_PRETENDER_POINTS + AWAKE_BONUS[this.pretender.awakeMode];
    const spent = this._buildCost();
    this.elPoints.textContent = `${spent} / ${budget} pts`;
    this.elPoints.title = 'Suggested build budget. You can still begin if you spend more.';
  }

  _renderSeed() {
    if (this.elSeed) this.elSeed.textContent = `Seed #${this.seed}`;
    if (this.elSeedInput && document.activeElement !== this.elSeedInput) {
      this.elSeedInput.value = String(this.seed);
    }
  }

  _renderAiDifficulty() {
    if (!this.elAiDifficulty) return;
    this.elAiDifficulty.querySelectorAll('.seg-btn').forEach((btn) => {
      const active = btn.dataset.difficulty === this.aiDifficulty;
      btn.classList.toggle('active', active);
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', active);
      btn.tabIndex = active ? 0 : -1;
    });
  }

  _renderWilds() {
    this.elWilds.querySelectorAll('.seg-btn').forEach((btn) => {
      const active = btn.dataset.wilds === this.wilds;
      btn.classList.toggle('active', active);
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', active);
      btn.tabIndex = active ? 0 : -1;
    });
  }

  _renderChassisList() {
    if (!this.elChassisList) return;
    const f = FACTIONS_BY_ID[this.selectedFactionId] || FACTIONS[0];
    this.elChassisList.innerHTML = PRETENDER_CHASSIS.map((c) => {
      const selected = c.id === this.pretender.chassisId;
      const portrait = getChassisPortrait(c, f);
      const pathStr = Object.entries(c.paths || {})
        .map(([p, lv]) => `${p}${lv}`)
        .join(' ');
      return `
        <button
          class="chassis-card${selected ? ' selected' : ''}"
          data-chassis-id="${escapeHtml(c.id)}"
          aria-pressed="${selected}"
          type="button"
          title="${escapeHtml(c.desc || '')}"
        >
          <span class="portrait-frame chassis-card-portrait">
            <img src="${portrait}" alt="${escapeHtml(c.name)}" />
          </span>
          <span class="chassis-card-text">
            <span class="chassis-name">${escapeHtml(c.name)}</span>
            <span class="chassis-meta">${escapeHtml(pathStr)} · ${c.pointCost} pts</span>
          </span>
        </button>
      `;
    }).join('');
  }

  _renderAwakeToggle() {
    if (!this.elAwakeToggle) return;
    this.elAwakeToggle.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.awake === this.pretender.awakeMode);
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', btn.dataset.awake === this.pretender.awakeMode);
      btn.tabIndex = btn.dataset.awake === this.pretender.awakeMode ? 0 : -1;
    });
  }

  _renderScales(rebuild = true) {
    if (!this.elScales) return;
    if (rebuild) {
      this.elScales.innerHTML = DOMINION_SCALES.map((s) => {
        const val = this.pretender.scales[s.id] || 0;
        const cls = val > 0 ? ' is-pos' : val < 0 ? ' is-neg' : '';
        return `
          <div class="scale-row${cls}" data-scale-row="${escapeHtml(s.id)}" title="${escapeHtml(s.desc)}">
            <span class="scale-neg">${escapeHtml(s.neg)} ${val < 0 ? Math.abs(val) : ''}</span>
            <input class="iron-range" type="range" min="-3" max="3" step="1" value="${val}" data-scale-id="${escapeHtml(s.id)}" aria-label="${escapeHtml(s.pos)} vs ${escapeHtml(s.neg)}" />
            <span class="scale-pos">${escapeHtml(s.pos)} ${val > 0 ? val : ''}</span>
          </div>
        `;
      }).join('');
      return;
    }

    DOMINION_SCALES.forEach((s) => {
      const val = this.pretender.scales[s.id] || 0;
      const row = this.elScales.querySelector(`[data-scale-row="${s.id}"]`);
      if (!row) return;
      row.classList.toggle('is-pos', val > 0);
      row.classList.toggle('is-neg', val < 0);
      const negEl = row.querySelector('.scale-neg');
      const posEl = row.querySelector('.scale-pos');
      if (negEl) negEl.textContent = `${s.neg} ${val < 0 ? Math.abs(val) : ''}`.trim();
      if (posEl) posEl.textContent = `${s.pos} ${val > 0 ? val : ''}`.trim();
    });
  }

  _renderBlesses() {
    if (!this.elBlessList) return;
    if (this.elBlessCount) {
      this.elBlessCount.textContent = `${this.pretender.blessIds.length} / 4`;
    }
    this.elBlessList.innerHTML = BLESS_EFFECTS.map((b) => {
      const selected = this.pretender.blessIds.includes(b.id);
      const pathColor = MAGIC_PATHS[b.path]?.color || '#b89558';
      return `
        <button
          class="bless-chip${selected ? ' selected' : ''}"
          data-bless-id="${escapeHtml(b.id)}"
          aria-pressed="${selected}"
          ${!selected && this.pretender.blessIds.length >= 4 ? 'disabled' : ''}
          type="button"
          title="${escapeHtml(b.desc)}"
        >
          <span style="color:${escapeHtml(pathColor)};display:inline-flex">${pathIcon(b.path, 13)}</span>
          <span class="bless-chip-name">${escapeHtml(b.name)}</span>
          <span class="bless-chip-cost num">${b.cost * BLESS_COST_MULT}</span>
        </button>
      `;
    }).join('');
  }
}
