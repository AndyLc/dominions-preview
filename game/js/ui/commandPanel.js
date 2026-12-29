// Bottom-left command panel: the commanders on the selected tile, and the orders of the one picked.
import * as GameState from '../engine/gameState.js';
import { equip } from '../data/equip.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { MAGIC_PATHS, PATH_LIST, SPIRE_TYPES, POI_TYPES } from '../data/constants.js';
import { getUnitDef } from '../data/units.js';
import {
  ARTIFACTS_BY_ID,
  EQUIPMENT_SLOTS,
  normalizeEquipmentItems,
  isOffhandLockedByTwoHand,
} from '../data/spells.js';
import { marchTurns } from '../engine/grid.js';
import { getLore, loreName, researchPlace } from '../engine/research.js';
import { bonusOf, HEROICS, WOUNDS } from '../engine/veterans.js';
import { armyOrderStatus, cost, escapeHtml, goalName, troopsIn, unitArt, unitMark } from './format.js';
import { icon, pathIcon } from './icons.js';
import { points } from './researchPanel.js';
import { inspectInto, itemsAttr, starsHtml, veteranAttr } from './unitCard.js';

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

/** The player's commanders on a tile, strongest host first. */
export function commandersOn(state, tile) {
  if (!tile) return [];
  const player = state.nations[state.playerNationId];
  const foot = new Set(GameState.resolveStructureTiles(state, tile).map((t) => t.id));
  return state.armies
    .filter((a) => a.alive !== false && a.nationId === player.id && foot.has(a.provinceId) && !GameState.isGarrisonArmy(a))
    .sort((a, b) => GameState.getArmyPower(b, player) - GameState.getArmyPower(a, player));
}

const isHeroOrder = (order, army) => (order.army === army.id || order.armyId === army.id) &&
  ['sanctify_host', 'build_shrine', 'construct'].includes(order.kind);

const FOCUS_KEYS = ['action', 'armyId', 'tab', 'path', 'dir', 'subIndex', 'slot', 'key'];

export class CommandPanel {
  constructor(hud) {
    this.hud = hud;
    this.root = document.getElementById('host-dock');
    this.tab = null;
    this.root.addEventListener('click', (e) => this._onClick(e));
    inspectInto(this.root, hud.armyCard);
  }

  _onClick(e) {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const { action, armyId } = btn.dataset;
    switch (action) {
      case 'pick-army':
        this.hud.callbacks.onSelectArmy?.(armyId, null, { toggle: e.ctrlKey || e.metaKey || e.shiftKey, collapse: true });
        break;
      case 'group-halt':
        this.hud.callbacks.onHaltGroup?.();
        break;
      case 'group-split':
        this.hud.callbacks.onUngroup?.();
        break;
      case 'command-tab':
        this.tab = this.tab === btn.dataset.tab ? null : btn.dataset.tab;
        this.rerender();
        break;
      case 'gem-more':
        this.gemPathsOpen = this.gemPathsOpen === btn.dataset.key ? null : btn.dataset.key;
        this.rerender();
        break;
      default:
        if (action === 'construct-structure') this.tab = null;
        this.hud.runAction(e, btn);
    }
  }

  rerender() {
    this.render(this.state, this.tile);
  }

  render(state, tile) {
    this.state = state;
    this.tile = tile;
    const hosts = commandersOn(state, tile);
    const picked = hosts.filter((a) => this.hud.selectedArmyIds.includes(a.id));
    this.root.classList.toggle('hidden', !hosts.length);
    if (!hosts.length) {
      this.root.innerHTML = '';
      // A pinned card stays up, to compare with whoever is on the new tile.
      this.hud.armyCard.leave();
      return;
    }
    const army = picked.length === 1 ? picked[0] : null;
    const key = `${army?.id}|${state.turn}`;
    if (key !== this.shownKey) {
      this.shownKey = key;
      this.hud.armyCard.clear();
      this.tab = null;
      this.gemPathsOpen = null;
    }
    const at = `${key}|${this.tab}`;
    const scroll = at === this.scrollKey ? this.root.querySelector('.command-body')?.scrollTop || 0 : 0;
    this.scrollKey = at;
    const focus = this._selectorFor(document.activeElement);
    const listScroll = tile?.id === this.listTile ? this.root.querySelector('.host-cards')?.scrollTop || 0 : 0;
    this.listTile = tile?.id;
    const groups = [...new Set(hosts.map((a) => a.group).filter((g, i, all) => g && all.indexOf(g) !== i))];
    this.root.innerHTML = `
      ${army ? this._panelHtml(state, tile, army) : picked.length ? this._groupHtml(state, picked) : ''}
      ${army && hosts.length === 1 ? '' : `<div class="host-cards" role="group" aria-label="Commanders here">${hosts.map((a, i) => this._cardHtml(state, a, i, picked, groups.indexOf(a.group) + 1)).join('')}</div>`}
    `;
    const body = this.root.querySelector('.command-body');
    if (body) body.scrollTop = scroll;
    const list = this.root.querySelector('.host-cards');
    if (list) {
      list.scrollTop = listScroll;
      const last = this.hud.selectedArmyId;
      if (last !== this.shownArmy) list.querySelector(`[data-army-id="${CSS.escape(String(last))}"]`)?.scrollIntoView({ block: 'nearest' });
    }
    this.shownArmy = this.hud.selectedArmyId;
    if (focus) this.root.querySelector(focus)?.focus({ preventScroll: true });
  }

  /** A selector that finds the same control again after a re-render. */
  _selectorFor(el) {
    if (!el?.dataset?.action || !this.root.contains(el)) return null;
    return FOCUS_KEYS.filter((k) => el.dataset[k] != null)
      .map((k) => `[data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(el.dataset[k])}"]`)
      .join('');
  }

  _faction(state) {
    return FACTIONS_BY_ID[state.nations[state.playerNationId].factionId] || {};
  }

  /** `group` is the number shown on commanders who are picked together, 0 for none. */
  _cardHtml(state, army, index, picked, group) {
    const unit = getUnitDef(GameState.getLeadUnitId(army));
    const selected = picked.includes(army);
    const status = armyOrderStatus(state, army);
    const key = index < 9 ? ` [${index + 1}]` : '';
    const text = status.awaiting ? 'Awaiting orders' : status.text;
    return `
      <button class="host-card${selected ? ' selected' : ''}" data-action="pick-army" data-army-id="${escapeHtml(army.id)}" type="button"
        aria-pressed="${selected}" title="${escapeHtml(`${army.name}${key}\n${text}${group ? `\nGroup ${group}. Click again to pick only this one.` : ''}\nShift-click to add or remove`)}">
        <span class="host-card-art"><img src="${unitArt(unit, this._faction(state), 'knight')}" alt="" />${group ? `<span class="host-card-group num" aria-label="Group ${group}">${group}</span>` : ''}</span>
        <span class="host-card-body">
          <span class="host-card-top">
            <span class="host-card-name">${escapeHtml(army.name || unit?.name)}</span>
            <span class="host-card-count num">${GameState.getArmyTotalCount(army)}</span>
          </span>
          <span class="host-status ${status.cls}">${escapeHtml(text)}</span>
        </span>
      </button>
    `;
  }

  _groupHtml(state, picked) {
    const troops = picked.reduce((n, a) => n + GameState.getArmyTotalCount(a), 0);
    const moving = picked.some((a) => a.movePath?.length || a.targetProvinceId != null || a.interceptArmyId);
    return `
      <section class="command-panel is-group" aria-label="Selected commanders">
        <strong>${picked.length} commanders, <span class="num">${troops}</span> strong</strong>
        <span class="group-acts">
          ${moving ? '<button class="btn btn-xs btn-line" data-action="group-halt" type="button">Cancel marches</button>' : ''}
          <button class="btn btn-xs btn-line" data-action="group-split" type="button" title="They will be picked one by one again">Ungroup</button>
        </span>
        <span class="tile-note">Right-click the map to march them together. Click a commander to give him orders alone.</span>
      </section>
    `;
  }

  _panelHtml(state, tile, army) {
    const leaderless = GameState.isLeaderless(army);
    const led = GameState.isCommanded(army);
    const unit = getUnitDef(GameState.getLeadUnitId(army)) || {};
    const profile = GameState.getCommanderProfile(army);
    const sound = GameState.getCommanderMaxHp(army.commanderUnitId, army.items), hardened = bonusOf(army).hp || 0;
    const maxHp = sound + hardened, hp = hardened + Math.max(1, Math.min(sound, Math.round(army.commanderHp ?? sound)));
    const drawers = {
      construct: !led ? '' : this._constructHtml(state, army, tile),
      gems: this._battleGemsHtml(army),
      sites: this._siteSearchHtml(army),
      gear: leaderless ? '' : this._gearHtml(state, army, unit),
    };
    if (!drawers[this.tab]) this.tab = null;
    const canRecruit = tile.ownerId === state.playerNationId &&
      GameState.getTileRecruitInfo(state, tile.id, state.playerNationId).canRecruit;
    return `
      <section class="command-panel" aria-label="Orders for ${escapeHtml(army.name)}">
        <header class="command-head">
          <button class="command-art" data-inspect="${escapeHtml(unit.id)}"${itemsAttr(this._gearOf(state, army))}${leaderless ? '' : veteranAttr(army)} type="button" aria-label="${escapeHtml(unit.name)}, show details"><img src="${unitArt(unit, this._faction(state), 'knight')}" alt="" /></button>
          <div class="command-id">
            <h3>${escapeHtml(army.name || unit.name)}${leaderless ? '' : starsHtml(army.xp)}</h3>
            <div class="command-facts num">
              ${leaderless ? `<span${led ? '' : ' class="is-hurt"'}>No commander</span>` : `<span>${escapeHtml(profile.roleLabel || 'Commander')}</span>
              <span class="${hp < maxHp ? 'is-hurt' : ''}">${hp}/${maxHp} HP</span>${HEROICS[army.heroic] ? `<span class="is-heroic" title="Hall of Fame. ${HEROICS[army.heroic].desc}">${HEROICS[army.heroic].name}</span>` : ''}${(army.wounds || []).map((id) => `<span class="is-hurt" title="${WOUNDS[id].desc} An old wound. Time spent at a castle may heal it.">${WOUNDS[id].name}</span>`).join('')}`}
              ${this._traitsHtml(state, army)}
            </div>
          </div>
          <button class="btn btn-bronze btn-xs" data-action="open-muster" data-army-id="${escapeHtml(army.id)}" type="button"
            title="${canRecruit ? 'Recruit, move troops and plan battles' : 'Move troops and plan battles'} [R]">${canRecruit ? 'Recruit' : 'Troops'}</button>
        </header>
        ${this._compositionHtml(state, army)}
        ${led ? this._orderCueHtml(state, army) + this._actionsHtml(state, army, tile, profile, drawers)
          : '<div class="order-cue is-idle"><span>Troops only march under a commander. Bring one here and give them these troops.</span></div>'}
        ${this.tab ? `<div class="command-body">${drawers[this.tab]}</div>` : ''}
      </section>
    `;
  }

  _traitsHtml(state, army) {
    const caps = GameState.getArmyCapabilities(army);
    const out = Object.entries(getArmyMagePaths(army)).filter(([, lv]) => lv > 0).map(([p, lv]) =>
      `<span class="command-path" style="--path:${MAGIC_PATHS[p]?.color}" title="${escapeHtml(MAGIC_PATHS[p]?.name)} magic ${lv}">${pathIcon(p, 12)}${lv}</span>`);
    if (caps.flying) out.push('<span title="Crosses rivers, peaks and water">Flying</span>');
    if (caps.amphibious) out.push('<span title="Crosses rivers and water">Amphibious</span>');
    if (caps.mountaineer) out.push('<span title="Crosses high peaks">Mountaineer</span>');
    const { mages, scale } = getLore(state, army.nationId);
    const rate = mages.reduce((n, m) => n + (m.armyId === army.id ? m.amount + m.study * scale : 0), 0);
    if (rate) out.push(`<span title="Added to your realm's research each turn, whatever the orders">+${points(rate)} research</span>`);
    if (army.sanctifiedTurns > 0) out.push(`<span title="+1 Attack, +2 Morale, +1 Magic resist in battle">Sanctified, ${army.sanctifiedTurns} turns</span>`);
    return out.join('');
  }

  _compositionHtml(state, army) {
    const faction = this._faction(state);
    const cell = (unit, count, label, who, fallback, items) => `
      <button class="comp-cell" data-inspect="${escapeHtml(unit.id)}"${itemsAttr(items)}${veteranAttr(who)} type="button" aria-label="${escapeHtml(label)}">
        <img src="${unitArt(unit, faction, fallback)}" alt="" />${count ? unitMark(unit) : ''}${count ? `<span class="num">${count}</span>` : icon('crown', 9)}${starsHtml(who.xp)}
      </button>`;
    const cells = (army.subCommanders || []).map((s) => {
      const unit = getUnitDef(s.unitId);
      return unit ? cell(unit, 0, `${s.name || unit.name}, attached leader`, s, 'mage', s.items) : '';
    });
    for (const sq of troopsIn(army)) {
      const unit = getUnitDef(sq.unitId);
      if (unit) cells.push(cell(unit, sq.count, `${sq.count} ${unit.name}`, sq));
    }
    return `<div class="comp-row">${cells.join('') || '<span class="tile-note">No troops. This commander travels alone.</span>'}</div>`;
  }

  /** What this host will do on End Turn, with a way to take it back. */
  _orderCueHtml(state, army) {
    const id = escapeHtml(army.id);
    const cue = (text, action, attrs = '', label = 'Cancel') => `
      <div class="order-cue">
        <span role="status">${text}</span>
        <button class="btn btn-xs btn-line" data-action="${action}" data-army-id="${id}" ${attrs} type="button">${label}</button>
      </div>`;
    const stance = (text, label = 'Stop') => cue(text, 'set-stance', 'data-stance="manual"', label);

    const at = (state.orders || []).findIndex((o) => isHeroOrder(o, army));
    if (at >= 0) {
      const { kind, structureKind } = state.orders[at];
      const text = kind === 'construct'
        ? `Building a ${GameState.getConstructionQuote(state, army, structureKind)?.name || 'structure'}`
        : kind === 'build_shrine' ? 'Consecrating a shrine' : 'Sanctifying the host';
      const work = cue(escapeHtml(text), 'cancel-order', `data-index="${at}"`);
      return kind === 'sanctify_host' && (army.interceptArmyId || army.movePath?.length) ? work + this._marchCueHtml(state, army, cue) : work;
    }
    const troops = (state.orders || []).findIndex((o) => o.participants?.includes(army.id));
    if (troops >= 0) {
      return cue(`${state.orders[troops].kind === 'split' ? 'Splitting' : 'Merging'} on End Turn`, 'cancel-order', `data-index="${troops}"`);
    }
    if (army.interceptArmyId) {
      const pursuit = this._marchCueHtml(state, army, cue);
      if (pursuit) return pursuit;
    }

    const fort = GameState.getAdjacentHostileFort(state, army);
    if (fort && army.stance === 'storm') return stance(`Storming <strong>${escapeHtml(fort.name)}</strong>`, 'Cancel');
    if (fort && army.stance === 'siege') return stance(`Besieging <strong>${escapeHtml(fort.name)}</strong>`);
    if (army.stance === 'hide') return stance('Hidden, ready to ambush', 'Reveal');
    if (army.stance === 'search_here') return cue('Searching this tile for magic sites', 'toggle-site-search');
    if (army.stance === 'auto_search') return stance('Searching your land, tile by tile');
    if (army.stance === 'preach') return cue('Preaching here', 'toggle-preach', '', 'Stop');

    const march = this._marchCueHtml(state, army, cue);
    if (march) return march;
    if (GameState.isStudying(state, army)) {
      const place = researchPlace(state, army.provinceId, army.nationId);
      return `<div class="order-cue is-study"><span>Studying at ${escapeHtml(place.name)}</span></div>`;
    }
    return '<div class="order-cue is-idle"><span>Right-click the map to march or attack</span></div>';
  }

  _marchCueHtml(state, army, cue) {
    const quarry = army.interceptArmyId && state.armies.find((x) => x.id === army.interceptArmyId && x.alive !== false);
    if (quarry) return cue(`Follow and attack <strong>${escapeHtml(quarry.name)}</strong>`, 'cancel-move');
    const goal = state.map.provinces[army.movePath?.at(-1) ?? army.targetProvinceId];
    if (goal) {
      const turns = marchTurns(state.map, army);
      return cue(`${army.stance === 'sneak' ? 'Sneaking' : 'Marching'} to
        <button class="inspect-order" data-action="inspect-target" data-prov-id="${goal.id}" type="button" title="Show this tile">${escapeHtml(goalName(state, goal.id))}</button>${turns > 1 ? `, ${turns} turns` : ''}`, 'cancel-move');
    }
    return '';
  }

  /** One compact strip of orders. The last few open a drawer under it. */
  _actionsHtml(state, army, tile, profile, drawers) {
    const playerId = state.playerNationId;
    const id = escapeHtml(army.id);
    const busy = state.orders.some((o) => isHeroOrder(o, army));
    const button = (action, art, label, title, { on = false, off = false, key = false, attrs = '' } = {}) => `
      <button class="act-btn${on ? ' is-on' : ''}${key ? ' is-key' : ''}" data-action="${action}" data-army-id="${id}" ${attrs} type="button"
        aria-pressed="${on}" title="${escapeHtml(title)}"${off ? ' disabled' : ''}>${icon(art, 13)}<span>${label}</span></button>`;
    const stance = (name, art, label, title, key = false) => {
      const on = army.stance === name;
      return button('set-stance', art, label, title, { on, key, attrs: `data-stance="${on ? 'manual' : name}"` });
    };
    const drawer = (tab, art, label, title, off = false) => drawers[tab] &&
      button('command-tab', art, label, title, { on: this.tab === tab, off, attrs: `data-tab="${tab}"` });

    const fort = GameState.getAdjacentHostileFort(state, army);
    const anchor = GameState.resolveStructureAnchor(state, tile);
    const priest = profile.isPriest || profile.hasPriestInHost || profile.isPretender;
    const mage = profile.isMage || Object.values(getArmyMagePaths(army)).some((level) => level > 0);
    const gold = GameState.planMuster(state, playerId).totals.remainingGold;
    const claimable = anchor?.ownerId === playerId && anchor.throneClaimedBy !== playerId &&
      (SPIRE_TYPES[anchor.spire] || POI_TYPES[anchor.poi])?.isThrone;
    const claim = state.orders.findIndex((o) => o.kind === 'claim' && o.tile === anchor?.id);

    return `<div class="act-strip">${[
      claimable && (claim >= 0
        ? button('cancel-order', 'crown', 'Claiming', 'Cancel the claim', { on: true, attrs: `data-index="${claim}"` })
        : button('claim-throne', 'crown', 'Claim throne', 'Claim this throne on End Turn', { key: true, attrs: `data-prov-id="${anchor.id}"` })),
      fort && stance('storm', 'swords', 'Storm', `Assault ${fort.name} on End Turn without waiting for a breach`, true),
      fort && stance('siege', 'castle', 'Siege', `Keep breaking the walls of ${fort.name}, 35% faster`, true),
      stance('sneak', 'eye', 'Sneak', 'March unseen, with 1 less move unless every unit is stealthy'),
      stance('hide', 'shield', 'Hide', 'Stay out of sight. +2 Attack and +1 Morale when ambushing'),
      drawer('construct', 'castle', 'Build', 'Build a watchtower, citadel or shrine on open land, or a Library or workshop in a castle', busy),
      priest && button('toggle-preach', 'sparkle', 'Preach', 'Spread 2 Dominion here each turn', { on: army.stance === 'preach' }),
      priest && button('sanctify-host', 'crown', 'Sanctify', '25 gold. Heals commanders and blesses the host for 2 turns', { off: busy || gold < 25 }),
      mage && button('cast-ritual', 'sparkle', 'Ritual', 'Cast a ritual spell'),
      drawer('sites', 'eye', 'Sites', 'Search for magic sites'),
      drawer('gems', 'gem', 'Gems', 'Gems carried into battle'),
      drawer('gear', 'anvil', 'Gear', 'Equipment and stats'),
    ].filter(Boolean).join('')}</div>`;
  }

  /** What this commander can raise here: buildings on open land, a Library in a castle. */
  _constructHtml(state, army, tile) {
    if (tile.ownerId !== state.playerNationId) return '';
    const castle = GameState.resolveStructureAnchor(state, tile) || tile;
    const kinds = !tile.poi && tile.structureAnchorId == null ? ['watchtower', 'citadel', 'temple_shrine']
      : !GameState.isFortSpire(castle.spire) ? [] : [...(castle.library ? [] : ['library']),
        ...GameState.getConstructionOptions(state.nations[army.nationId]).map((o) => o.id).filter((id) => id.startsWith('lore_'))];
    if (!kinds.length) return '';
    const { remainingGold, remainingIron } = GameState.planMuster(state, state.playerNationId).totals;
    const price = (kind, need, have) => (need ? cost(kind, need, need > have ? ' is-short' : '') : '');
    return `<div class="construct-list">${kinds.map((kind) => {
      const opt = GameState.getConstructionQuote(state, army, kind);
      if (!opt) return '';
      return `
        <button class="construct-opt-btn" data-action="construct-structure" data-army-id="${escapeHtml(army.id)}"
          data-prov-id="${tile.id}" data-kind="${kind}" type="button"${remainingGold >= opt.gold && remainingIron >= opt.iron ? '' : ' disabled'}>
          <span class="construct-opt-top"><strong>${escapeHtml(opt.name)}</strong>
            <span class="num">${price('gold', opt.gold, remainingGold)} ${price('iron', opt.iron, remainingIron)}</span></span>
          <span class="construct-opt-desc">${escapeHtml(opt.desc)}</span>
        </button>`;
    }).join('')}</div>`;
  }

  /** What the commander will carry once this turn's gear changes are made. */
  _gearOf(state, army) {
    return normalizeEquipmentItems(GameState.plannedGear(state, state.playerNationId)?.items[army.id] ?? army.items);
  }

  _gearHtml(state, army, cmdDef) {
    const playerId = state.playerNationId;
    const gear = GameState.plannedGear(state, playerId);
    const items = this._gearOf(state, army);
    const offhandLocked = isOffhandLockedByTwoHand(items);
    const statLabels = { prot: 'Armor', mr: 'Magic resist', morale: 'Morale', att: 'Attack', def: 'Defence', str: 'Strength', enc: 'Encumbrance' };
    const { unit, arms } = equip(cmdDef, items);
    const fit = { ...unit, def: (unit.def ?? 10) + (arms.shield?.parry || 0) };
    const stats = Object.entries(statLabels).map(([key, label]) =>
      `<div class="stat-cell"><span>${label}</span><strong>${fit[key] ?? (key === 'prot' ? 0 : key === 'enc' ? 2 : 10)}</strong></div>`).join('');
    const gearRows = EQUIPMENT_SLOTS
      .map(({ id: slot, label, filter }) => {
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
                : `<button class="btn btn-ghost btn-xs" data-action="open-forge" data-army-id="${escapeHtml(army.id)}" data-slot="${filter}" type="button">Equip</button>`
            }
          </div>
        `;
      })
      .join('');
    const cancel = gear?.items[army.id]
      ? `<button type="button" class="btn btn-line btn-sm" data-action="cancel-order" data-index="${state.orders.indexOf(gear)}">Cancel all gear changes</button>`
      : '';

    return `
      <div class="gear-cols">
        <div class="gear-list">${gearRows}</div>
        <div class="stats-grid num">${stats}</div>
      </div>
      ${cancel}
    `;
  }

  _siteSearchHtml(army) {
    const s = GameState.getSiteSearchStatus(this.state, army.id);
    if (!s?.hasMage) return '';
    const id = escapeHtml(army.id);
    const pathName = (p) => escapeHtml(MAGIC_PATHS[p].name);
    const rows = s.paths.map(({ path, skill, searched, needed }) => `
      <span class="path-pill${needed ? '' : ' is-done'}" style="--path:${MAGIC_PATHS[path].color}"
        title="Finds ${pathName(path)} sites up to level ${skill}">
        ${pathIcon(path, 12)} ${pathName(path)} ${skill}<span class="dim">${searched ? `searched to ${searched}` : 'unsearched'}</span>
      </span>`).join('');
    const others = PATH_LIST.filter((p) => s.searchedLevels[p] > 0 && !s.paths.some((q) => q.path === p));
    const plan = s.paths.filter((p) => p.needed).map((p) => `${pathName(p.path)} to ${p.skill}`).join(', ');
    return `
      <div class="insp-section site-search">
        <div class="insp-section-head">
          <span class="insp-section-title">Magic Sites</span>
          <span class="insp-section-note">${escapeHtml(s.provinceName)}</span>
        </div>
        <div class="path-pill-row">${rows}</div>
        <div class="hero-actions-grid">
          <button class="btn ${s.ordered ? 'btn-gold' : 'btn-iron'} btn-sm" data-action="toggle-site-search" data-army-id="${id}" type="button"
            ${s.canSearch || s.ordered ? '' : 'disabled'} title="${escapeHtml(s.reason || 'Takes this turn. Resolves on End Turn.')}">
            ${icon('eye', 13)} <span>${s.ordered ? 'Cancel search' : 'Search for sites'}</span>
          </button>
          <button class="btn ${s.auto ? 'btn-gold' : 'btn-iron'} btn-sm" data-action="set-stance" data-army-id="${id}" data-stance="${s.auto ? 'manual' : 'auto_search'}" type="button"
            title="Searches here, then walks to the nearest land you own that this host can still search, turn after turn">
            ${icon('arrowRight', 13)} <span>${s.auto ? 'Stop auto-search' : 'Auto-search'}</span>
          </button>
        </div>
        <div class="gem-note">${s.canSearch
          ? `${s.ordered ? 'On End Turn searches' : 'Would search'} ${plan}. Sites deeper than a mage's skill stay hidden.`
          : escapeHtml(s.reason)}${others.length ? ` Also searched here: ${others.map((p) => `${pathName(p)} to ${s.searchedLevels[p]}`).join(', ')}.` : ''}</div>
      </div>
    `;
  }

  _battleGemsHtml(army) {
    const state = this.state;
    const id = escapeHtml(army.id);
    const holders = [-1, ...(army.subCommanders || []).map((_, i) => i)]
      .map((i) => ({ i, info: GameState.getCommanderGemInfo(state, army.id, i) }))
      .filter(({ info }) => info && (info.isMage || info.total > 0));
    if (!holders.length) return '';
    const supply = holders[0].info;
    const names = (spells) => {
      const list = spells.slice().sort((a, b) => b.gemCost - a.gemCost || (b.tier || 0) - (a.tier || 0));
      const shown = list.slice(0, 3).map((sp) => `${escapeHtml(sp.name)} (${sp.gemCost} ${escapeHtml(MAGIC_PATHS[sp.path].name)})`).join(', ');
      return shown + (list.length > 3 ? ` and ${list.length - 3} more` : '');
    };
    const full = (spells) => escapeHtml(spells.map((sp) => `${sp.name}: ${sp.gemCost} ${MAGIC_PATHS[sp.path].gemName}`).join('\n'));

    const cards = holders.map(({ i, info }) => {
      const key = `${army.id}:${i}`;
      const open = this.gemPathsOpen === key;
      const relevant = (p) => info.paths[p] > 0 || info.gems[p] > 0;
      const cells = PATH_LIST.filter((p) => open || relevant(p))
        .sort((a, b) => Number(relevant(b)) - Number(relevant(a)))
        .map((p) => {
          const n = info.gems[p] || 0;
          const free = GameState.getAvailableGems(state, army.nationId, p);
          const gem = escapeHtml(MAGIC_PATHS[p].gemName);
          const btn = (dir, enabled, text) => `
            <button class="gem-step" data-action="gem-move" data-army-id="${id}" data-sub-index="${i}" data-path="${p}" data-dir="${dir}" type="button"
              ${enabled && info.inSupply ? '' : 'disabled'} aria-label="${text} ${gem}" title="${text} ${gem} (Shift: 5)">${dir > 0 ? '+' : '−'}</button>`;
          return `
            <span class="gem-slot${n ? '' : ' is-empty'}" style="--path:${MAGIC_PATHS[p].color}" title="${gem}: ${n} carried, ${free} free in the treasury">
              ${btn(-1, n > 0, 'Return')}<span class="gem-slot-val num">${pathIcon(p, 13)}${n}</span>${btn(1, free > 0, 'Load')}
            </span>`;
        }).join('');
      let status;
      if (!info.castable.length && !info.starved.length) {
        if (!info.isMage) {
          status = '<div class="gem-note">Cannot use gems. Return them or hand them to a mage.</div>';
        } else if (info.learnable.length) {
          const next = info.learnable.slice().sort((a, b) => a.tier - b.tier)[0];
          const { levels } = state.nations[army.nationId].research;
          const missing = [next.path, next.school].filter((key) => (levels[key] || 0) < next.tier).map((key) => `${loreName(key)} ${next.tier}`);
          status = `<div class="gem-note">Knows no gem spell yet. ${escapeHtml(missing.join(' and '))} teaches it ${names([next])}.</div>`;
        } else {
          status = '<div class="gem-note">Its magic is too weak for any gem spell. It casts minor spells for free.</div>';
        }
      } else {
        status = `
          ${info.castable.length ? `<div class="gem-note" title="${full(info.castable)}"><strong>Can cast</strong> ${names(info.castable)}</div>` : ''}
          ${info.starved.length ? `<div class="gem-note is-warn" title="${full(info.starved)}"><strong>${info.total ? 'Too few gems' : 'No gems'}:</strong> cannot cast ${names(info.starved)}</div>` : ''}`;
      }
      const hasLoadout = Object.keys(info.loadout).length > 0;
      return `
        <div class="gem-card">
          <div class="gem-card-head">
            <span class="roster-name">${escapeHtml(info.name)}</span>
            ${hasLoadout ? `
              <button class="btn btn-xs ${info.keepStocked ? 'btn-bronze' : 'btn-line'}" data-action="gem-keep" data-army-id="${id}" data-sub-index="${i}" type="button"
                aria-pressed="${info.keepStocked}" title="Refill this mage at the end of every turn it stands on land you own">Keep stocked${info.keepStocked ? ': on' : ''}</button>
            ` : ''}
          </div>
          <div class="gem-slots">
            ${cells}
            <button class="gem-more" data-action="gem-more" data-key="${escapeHtml(key)}" type="button" aria-expanded="${open}">${open ? 'Fewer' : 'Other gems'}</button>
          </div>
          ${status}
          <div class="gem-card-actions">
            <button class="btn btn-xs btn-bronze" data-action="gem-fill" data-army-id="${id}" data-sub-index="${i}" type="button"
              ${info.inSupply && hasLoadout ? '' : 'disabled'}
              title="${escapeHtml(hasLoadout ? `Tops up to ${GameState.describeGems(info.loadout)}` : 'No gem spells known')}">Load for battle</button>
            <button class="btn btn-xs btn-line" data-action="gem-return" data-army-id="${id}" data-sub-index="${i}" type="button"
              ${info.inSupply && info.total ? '' : 'disabled'}>Return all</button>
          </div>
        </div>`;
    }).join('');

    return `
      <div class="insp-section battle-gems">
        <div class="insp-section-head">
          <span class="insp-section-title">Battle Gems</span>
          ${holders.length > 1 && supply.inSupply
            ? `<button class="btn btn-xs btn-bronze" data-action="gem-fill-host" data-army-id="${id}" type="button">Load every mage</button>`
            : ''}
        </div>
        ${supply.inSupply ? '' : `<div class="gem-note is-warn">${escapeHtml(supply.supplyReason)}</div>`}
        ${cards}
      </div>
    `;
  }
}
