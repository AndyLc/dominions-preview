// Campaign setup: the faction gallery, the showcase, and the options drawer.

import { getStartingSquads } from '../engine/gameState.js';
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
import { escapeHtml } from './format.js';
import { factionCrest, pathIcon, realmName } from './icons.js';
import { sound } from '../audio.js';

export const SAVE_STORAGE_KEY = 'thrones_of_ash_save_v1';

const BASE_PRETENDER_POINTS = 350;
const AWAKE_BONUS = { awake: 0, dormant: 40, imprisoned: 80 };
const SCALE_COST_PER_POINT = 15;
const BLESS_COST_MULT = 12;

const DIFFICULTY_LEVEL = { Accessible: 1, Tactical: 2, Asymmetric: 3 };
const SCALE_NAMES = { skirmish: 'Skirmish', standard: 'Standard', grand: 'Grand' };

const rollSeed = () => Math.floor(100000 + Math.random() * 899999);

export class SetupView {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;

    this.selectedFactionId = FACTIONS[0].id;
    this.activeFilter = 'all';
    this.mapPreset = 'standard';
    this.aiDifficulty = 'standard';
    this.wilds = 'wild';
    this.seed = rollSeed();

    this.drawerOpen = false;
    this._cacheElements();
    this._applyRecommendedForFaction(this.selectedFactionId);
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

    this.elFilters.addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-pill');
      if (!btn) return;
      this.activeFilter = btn.dataset.filter;
      sound.playClick();
      const faction = FACTIONS_BY_ID[this.selectedFactionId];
      if (this.activeFilter !== 'all' && faction.difficulty !== this.activeFilter) {
        this.selectedFactionId = FACTIONS.find((f) => f.difficulty === this.activeFilter).id;
        this._applyRecommendedForFaction(this.selectedFactionId);
      }
      this.drawerOpen = false;
      this.render();
    });

    this.elGrid.addEventListener('click', (e) => {
      const card = e.target.closest('.faction-card');
      if (!card) return;
      const fid = card.dataset.factionId;
      if (this.selectedFactionId !== fid) {
        this.selectedFactionId = fid;
        this._applyRecommendedForFaction(fid);
      }
      this.drawerOpen = false;
      sound.playClick();
      this.render();
      this.elGrid.querySelector('.selected')?.focus({ preventScroll: true });
    });

    this.elPresetSelector.addEventListener('click', (e) => {
      const pill = e.target.closest('.scale-pill');
      if (!pill) return;
      this.mapPreset = pill.dataset.preset;
      sound.playClick();
      this._renderMapPresets();
      this.elPresetSelector.querySelector('.active')?.focus({ preventScroll: true });
    });

    this.elBtnToggleCustomize.addEventListener('click', () => {
      this.drawerOpen = !this.drawerOpen;
      sound.playClick();
      this._syncDrawer();
    });

    this.elAiDifficulty.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      this.aiDifficulty = btn.dataset.value;
      sound.playClick();
      this._syncToggle(this.elAiDifficulty, this.aiDifficulty);
    });

    this.elWilds.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      this.wilds = btn.dataset.value;
      sound.playClick();
      this._syncToggle(this.elWilds, this.wilds);
    });

    for (const btn of [this.elSeed, this.elBtnRollSeed]) {
      btn.addEventListener('click', () => {
        this.seed = rollSeed();
        sound.playClick();
        this._renderSeed();
      });
    }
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

    this.elBtnRecommended.addEventListener('click', () => {
      this._applyRecommendedForFaction(this.selectedFactionId);
      sound.playClick();
      this._renderPretenderArchitect();
    });

    this.elChassisList.addEventListener('click', (e) => {
      const card = e.target.closest('.chassis-card');
      if (!card) return;
      this.pretender.chassisId = card.dataset.chassisId;
      sound.playClick();
      this.elChassisList.querySelectorAll('.chassis-card').forEach((button) => {
        button.classList.toggle('selected', button === card);
        button.setAttribute('aria-pressed', button === card);
      });
      this._renderPointsBadge();
      this._renderHeroStage();
    });

    this.elAwakeToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      this.pretender.awakeMode = btn.dataset.value;
      sound.playClick();
      this._syncToggle(this.elAwakeToggle, this.pretender.awakeMode);
      this._renderPointsBadge();
    });

    this.elScales.addEventListener('input', (e) => {
      const slider = e.target.closest('input[data-scale-id]');
      if (!slider) return;
      const sid = slider.dataset.scaleId;
      this.pretender.scales[sid] = Number(slider.value);
      this._renderScales(false);
      this._renderPointsBadge();
    });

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

    this.elBtnStart.addEventListener('click', () => {
      sound.playWarHorn();
      this.callbacks.onStartCampaign?.(this.getConfig());
    });

    this.elBtnLoad.addEventListener('click', () => {
      sound.playClick();
      this.callbacks.onLoadCampaign?.();
    });

    this.elBtnDebugBattle.addEventListener('click', () => {
      sound.playWarHorn();
      this.callbacks.onOpenDebugBattle?.();
    });

    this.elBtnCodex.addEventListener('click', () => {
      sound.playClick();
      this.callbacks.onOpenCodex?.();
    });
  }

  _applyRecommendedForFaction(factionId) {
    const { chassisId, awakeMode, scales, blessIds } = FACTIONS_BY_ID[factionId].recommendedPretender;
    this.pretender = { chassisId, awakeMode, scales: { ...scales }, blessIds: [...blessIds] };
  }

  _buildCost() {
    let pts = PRETENDER_BY_ID[this.pretender.chassisId].pointCost;
    for (const [id, val] of Object.entries(this.pretender.scales)) {
      if (id !== 'heat') pts += val * SCALE_COST_PER_POINT;
    }
    for (const bid of this.pretender.blessIds) {
      pts += BLESS_EFFECTS.find((x) => x.id === bid).cost * BLESS_COST_MULT;
    }
    return pts;
  }

  getConfig() {
    return {
      playerFactionId: this.selectedFactionId,
      mapPreset: this.mapPreset,
      difficulty: this.aiDifficulty,
      wilds: this.wilds,
      seed: this.seed,
      pretenderChassisId: this.pretender.chassisId,
      awakening: this.pretender.awakeMode,
      scales: { ...this.pretender.scales },
      blessIds: [...this.pretender.blessIds],
    };
  }

  refreshSaveButton() {
    let hasSave = false;
    try {
      hasSave = Boolean(localStorage.getItem(SAVE_STORAGE_KEY));
    } catch (_) {
      // Storage may be blocked; then there is nothing to load.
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
    this.elShowcase.closest('.setup-showcase-pane').classList.toggle('customizing', this.drawerOpen);
    this.elBtnToggleCustomize.classList.toggle('active', this.drawerOpen);
    this.elBtnToggleCustomize.setAttribute('aria-expanded', this.drawerOpen ? 'true' : 'false');
    this.elBtnToggleCustomize.querySelector('.customize-toggle-text').textContent = this.drawerOpen ? 'Done' : 'Customize';
    this.elDrawerBody.classList.toggle('collapsed', !this.drawerOpen);
    if (this.drawerOpen) this._renderPretenderArchitect();
    else this.elDrawerBody.scrollTop = 0;
    this._renderHeroStage();
  }

  _renderFactionFilters() {
    this.elFilters.querySelectorAll('.filter-pill').forEach((btn) => {
      const active = btn.dataset.filter === this.activeFilter;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active);
    });
  }

  _renderFactionGrid() {
    this.elGrid.innerHTML = FACTIONS.filter((f) => this.activeFilter === 'all' || f.difficulty === this.activeFilter)
      .map((f) => {
        const selected = f.id === this.selectedFactionId;
        const portrait = getPortraitDataURL(getUnitDef(f.startingArmy.commanderId).spriteArchetype, f.color, f.secondaryColor);
        const sub = f.eraTag;
        const lvl = DIFFICULTY_LEVEL[f.difficulty];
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
            title="${escapeHtml(f.name)} — ${escapeHtml(f.title)}"
            style="--heraldry:${escapeHtml(f.color)};--trim:${escapeHtml(f.secondaryColor)}"
          >
            <span class="faction-row-crest" aria-hidden="true">${factionCrest(f.id, 14)}</span>
            <span class="portrait-frame faction-card-portrait">
              <img src="${portrait}" alt="" />
            </span>
            <span class="faction-card-info">
              <span class="faction-card-name">${escapeHtml(realmName(f.id, f.name))}</span>
              <span class="faction-card-sub">${escapeHtml(sub)}</span>
            </span>
            <span class="faction-diff-ticks" title="${escapeHtml(f.difficulty)}" aria-hidden="true">${ticks}</span>
          </button>
        `;
      })
      .join('');
  }

  _renderHeroStage() {
    const f = FACTIONS_BY_ID[this.selectedFactionId];
    // The commander stands on the stage until the player starts shaping the pretender.
    const chassis = this.drawerOpen ? PRETENDER_BY_ID[this.pretender.chassisId] : null;
    const heroUnit = getUnitDef(chassis ? chassis.unitId : f.startingArmy.commanderId);
    const heroArt = getUnitArtDataURL(heroUnit.spriteArchetype, f.color, f.secondaryColor);
    const heroTitle = chassis ? chassis.name : heroUnit.name;
    const heroRole = chassis ? `${chassis.title} · ${this.pretender.awakeMode}` : f.title;

    this.elScreen.style.setProperty('--faction-glow', f.color);
    this.elScreen.style.setProperty('--faction-trim', f.secondaryColor);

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
    const f = FACTIONS_BY_ID[this.selectedFactionId];

    const { commanderId } = f.startingArmy;
    const hostHtml = [{ unitId: commanderId, count: 1 }, ...getStartingSquads(f)]
      .map(({ unitId, count }) => {
        const unit = getUnitDef(unitId);
        const tag = unitId === commanderId ? 'Leader' : unit.isSacred ? 'Sacred' : unit.role;
        const art = getUnitArtDataURL(unit.spriteArchetype, f.color, f.secondaryColor);
        return `
          <div class="host-preview-card" title="${escapeHtml(unit.name)} · ${unit.hp} HP · ${unit.prot} armor">
            <div class="host-preview-art">
              <img src="${art}" alt="${escapeHtml(unit.name)}" />
              <span class="host-preview-count num">&times;${count}</span>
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
        <div class="showcase-kicker">${escapeHtml(f.eraTag)} · ${escapeHtml(TERRAIN_TYPES[f.homeTerrain].name)}</div>
        <h2 class="showcase-name">${escapeHtml(f.name)}</h2>
        <div class="showcase-sub">${escapeHtml(f.title)}</div>
      </div>
      <p class="showcase-lore">&ldquo;${escapeHtml(f.lore)}&rdquo;</p>
      <div class="showcase-passive">
        <span class="passive-label">${escapeHtml(f.passive.name)}</span>
        <span class="passive-desc">${escapeHtml(f.passive.desc)}</span>
      </div>
      <div class="starting-host-block">
        <div class="field-label">Starting Host</div>
        <div class="starting-host-grid">${hostHtml}</div>
      </div>
    `;
  }

  _renderMapPresets() {
    this.elPresetSelector.innerHTML = Object.entries(SCALE_NAMES)
      .map(([id, label]) => {
        const p = MAP_PRESETS[id];
        const active = this.mapPreset === id;
        return `
          <button
            class="scale-pill${active ? ' active' : ''}"
            data-preset="${id}"
            type="button"
            role="radio"
            tabindex="${active ? 0 : -1}"
            aria-checked="${active ? 'true' : 'false'}"
          >
            <span class="scale-pill-name">${label}</span>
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
    this._syncToggle(this.elAiDifficulty, this.aiDifficulty);
    this._syncToggle(this.elWilds, this.wilds);
    this._syncToggle(this.elAwakeToggle, this.pretender.awakeMode);
    this._renderChassisList();
    this._renderScales(true);
    this._renderBlesses();
  }

  _renderPointsBadge() {
    const budget = BASE_PRETENDER_POINTS + AWAKE_BONUS[this.pretender.awakeMode];
    const spent = this._buildCost();
    this.elPoints.textContent = `${spent} / ${budget} pts`;
    this.elPoints.title = 'Suggested build budget. You can still begin if you spend more.';
  }

  _renderSeed() {
    this.elSeed.textContent = `Seed #${this.seed}`;
    if (document.activeElement !== this.elSeedInput) {
      this.elSeedInput.value = String(this.seed);
    }
  }

  _syncToggle(group, value) {
    group.querySelectorAll('.seg-btn').forEach((btn) => {
      const active = btn.dataset.value === value;
      btn.classList.toggle('active', active);
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', active);
      btn.tabIndex = active ? 0 : -1;
    });
  }

  _renderChassisList() {
    const f = FACTIONS_BY_ID[this.selectedFactionId];
    this.elChassisList.innerHTML = PRETENDER_CHASSIS.map((c) => {
      const selected = c.id === this.pretender.chassisId;
      const portrait = getPortraitDataURL(getUnitDef(c.unitId).spriteArchetype, f.color, f.secondaryColor);
      const pathStr = Object.entries(c.paths)
        .map(([p, lv]) => `${p}${lv}`)
        .join(' ');
      return `
        <button
          class="chassis-card${selected ? ' selected' : ''}"
          data-chassis-id="${escapeHtml(c.id)}"
          aria-pressed="${selected}"
          type="button"
          title="${escapeHtml(c.desc)}"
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

  _renderScales(rebuild = true) {
    if (rebuild) {
      this.elScales.innerHTML = DOMINION_SCALES.map((s) => {
        const val = this.pretender.scales[s.id];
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
      const val = this.pretender.scales[s.id];
      const row = this.elScales.querySelector(`[data-scale-row="${s.id}"]`);
      row.classList.toggle('is-pos', val > 0);
      row.classList.toggle('is-neg', val < 0);
      row.querySelector('.scale-neg').textContent = `${s.neg} ${val < 0 ? Math.abs(val) : ''}`.trim();
      row.querySelector('.scale-pos').textContent = `${s.pos} ${val > 0 ? val : ''}`.trim();
    });
  }

  _renderBlesses() {
    this.elBlessCount.textContent = `${this.pretender.blessIds.length} / 4`;
    this.elBlessList.innerHTML = BLESS_EFFECTS.map((b) => {
      const selected = this.pretender.blessIds.includes(b.id);
      const pathColor = MAGIC_PATHS[b.path].color;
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
