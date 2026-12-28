// The recruitment screen: raise troops, line up the armies on a tile, and plan their battles.
// It opens over the map from a tile, from a commander, or with R.
import * as GameState from '../engine/gameState.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { LORE } from '../data/discoveries.js';
import { getUnitDef } from '../data/units.js';
import { BattlePlan } from './battlePlan.js';
import { armyOrderStatus, cost, escapeHtml, troopTotal, troopsIn, unitArt, unitMark } from './format.js';
import { icon } from './icons.js';
import { cardFor, itemsAttr, starsHtml, UnitCardSlot, veteranAttr } from './unitCard.js';

/** Identical troops drawn one by one before the rest of a run is given as a number. */
const RUN_SHOWN = 12;
const READY = { joined: 'Here now', due: 'Ready next turn', later: 'Not ready next turn' };
const WAITING = { capacity: 'Needs room', gold: 'Needs gold', iron: 'Needs iron', army: 'Needs an army', ready: 'Still training' };

export class MusterScreen {
  constructor(hud) {
    this.hud = hud;
    this.root = document.getElementById('muster-screen');
    this.title = document.getElementById('muster-title');
    this.els = Object.fromEntries(
      ['roster', 'card', 'army', 'hosts', 'plan', 'views', 'strip'].map((k) => [k, document.getElementById(`muster-${k}`)])
    );
    this.plan = new BattlePlan(this.els.plan, (name, ...args) => this._call(name, ...args));
    // Recruits are read on the left. Where there is room, the armies have a card of their own on the right.
    this.card = new UnitCardSlot(this.els.card, () => hud.state, { sticky: true });
    this.armyCard = new UnitCardSlot(this.els.army, () => hud.state, { sticky: true });
    this.roomy = matchMedia('(min-width: 1240px)');
    this.tileId = null;
    this.planArmyId = null;
    this._clearPicks();
    this._bind();
  }

  get isOpen() {
    return this.tileId != null;
  }

  open(tileId, { unitId = null, armyId = null } = {}) {
    this.tileId = tileId;
    this.planArmyId = null;
    this.focusArmyId = armyId;
    this.card.reset();
    this.armyCard.reset();
    if (unitId) this.card.hover(unitId, { recruiting: true });
    this.tab = getUnitDef(unitId)?.isCommander ? 'commanders' : 'troops';
    this._clearPicks();
    this.fresh = true;
    this.returnFocus = document.activeElement;
    this.root.classList.remove('hidden');
  }

  close() {
    if (!this.isOpen) return false;
    this.tileId = null;
    this._clearPicks();
    this._endDrag();
    this.plan.release();
    this.root.classList.add('hidden');
    if (this.returnFocus?.isConnected) this.returnFocus.focus({ preventScroll: true });
    return true;
  }

  /** Steps back once: puts troops down, or leaves the battle plan. True if there was something to undo. */
  drop() {
    if (this.picked.keys.size) {
      this._clearPicks();
      this._paintPicks();
      return true;
    }
    if (this.planArmyId) {
      this.planArmyId = null;
      this.rerender();
      return true;
    }
    return false;
  }

  _call(name, ...args) {
    return this.hud.callbacks[name]?.(...args);
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  _bind() {
    const { root } = this;
    document.getElementById('btn-close-muster').addEventListener('click', () => this.close());
    root.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const unit = e.target.closest('[data-order-unit]:not([aria-disabled])');
      if (unit) this._takeBack(unit, e.shiftKey ? 5 : 1);
    });
    root.addEventListener('click', (e) => this._onClick(e));
    root.addEventListener('dblclick', (e) => {
      const fig = e.target.closest('.fig');
      if (fig) this._pickKind(fig.closest('[data-host]').dataset.host, fig.parentElement.dataset.unit, true);
    });

    const inspect = (e) => {
      const el = e.target.closest?.('[data-inspect]');
      if (el) this._cardOf(el).hover(el.dataset.inspect, cardFor(el));
      else for (const card of [this.card, this.armyCard]) card.leave();
    };
    root.addEventListener('pointerover', inspect);
    this.roomy.addEventListener('change', () => this.isOpen && this.rerender());
    root.addEventListener('focusin', (e) => {
      if (!this.rendering && e.target.matches(':focus-visible')) inspect(e);
    });

    const { hosts } = this.els;
    hosts.addEventListener('pointerdown', (e) => this._onPointerDown(e));
    hosts.addEventListener('pointermove', (e) => this._onPointerMove(e));
    hosts.addEventListener('pointerup', (e) => this._onPointerUp(e));
    hosts.addEventListener('pointercancel', () => this._endDrag());
    hosts.addEventListener('keydown', (e) => {
      const name = e.target.closest?.('[data-action="pick-kind"]');
      const dir = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!name || !dir) return;
      e.preventDefault();
      e.stopPropagation();
      this._nudgeKind(name.closest('[data-host]').dataset.host, name.dataset.unitId, dir * (e.shiftKey ? 5 : 1));
    });
  }

  /** From the queue, the very order that was clicked is taken back; from a recruit's tile, the newest. */
  _takeBack({ dataset: { orderUnit, chip, count, at } }, step) {
    this._call('onTakeBackUnits', this.tileId, orderUnit, chip ? Math.min(step, Number(count)) : step, chip, chip ? Number(at) : null);
  }

  _onClick(e) {
    if (this.skipClick) {
      this.skipClick = false;
      return;
    }
    const seen = e.target.closest('[data-inspect]');
    if (seen) this._cardOf(seen).pin(seen.dataset.inspect, cardFor(seen), { toggle: false });
    const btn = e.target.closest('[data-action]');
    const lane = e.target.closest('[data-host]')?.dataset.host;
    if (!btn) {
      if (lane) this._clickHost(lane, e.target.closest('.fig'), e.shiftKey);
      return;
    }
    if (btn.getAttribute('aria-disabled')) return;
    const { action, armyId, unitId } = btn.dataset;
    const { tileId } = this;
    const step = e.shiftKey ? 5 : 1;
    switch (action) {
      case 'order':
        this._call('onOrderUnits', tileId, unitId, step);
        break;
      case 'take-back':
        this._takeBack(btn, step);
        break;
      case 'set-loop':
        this._call('onSetRecruitLoop', tileId, btn.getAttribute('aria-checked') !== 'true');
        break;
      case 'clear-queue':
        this._call('onClearRecruitQueue', tileId);
        break;
      case 'join-here':
        this._call('onSetMusterDestination', tileId, armyId);
        break;
      case 'pick-kind':
        if (this._chooses(lane)) this._pickKind(lane, unitId);
        else this._sendTo(lane);
        break;
      case 'pick-all':
        if (this._chooses(lane)) this._pickAll(lane);
        else this._sendTo(lane);
        break;
      case 'send':
        this._sendTo(btn.dataset.target);
        break;
      case 'put-down':
        this._clearPicks();
        this._paintPicks();
        break;
      case 'roster-tab':
        this.tab = btn.dataset.tab;
        this._paintTab();
        break;
      case 'view-troops':
        this.planArmyId = null;
        this.rerender();
        break;
      case 'plan-army':
        this._clearPicks();
        this.planArmyId = armyId;
        this.rerender();
        break;
      default:
        break;
    }
  }

  // ---- choosing troops -----------------------------------------------------

  /** True while a click on this lane chooses troops, false while it would receive the ones already chosen. */
  _chooses(lane) {
    return !this.picked.keys.size || this.picked.lane === lane;
  }

  /** Troops chosen to move, all from one lane, as figure keys: `unitId|n` or `sub:i|0`. */
  _clearPicks() {
    this.picked = { lane: null, keys: new Set() };
    this.rangeFrom = null;
  }

  _figs(lane) {
    return [...this.els.hosts.querySelectorAll(`[data-host="${CSS.escape(lane)}"] .fig`)];
  }

  _clickHost(lane, fig, range) {
    if (!this._chooses(lane)) {
      this._sendTo(lane);
      return;
    }
    if (!fig) return;
    const { keys } = this.picked;
    this.picked.lane = lane;
    const all = this._figs(lane);
    const at = all.indexOf(fig);
    if (range && this.rangeFrom != null) {
      const [a, b] = [Math.min(at, this.rangeFrom), Math.max(at, this.rangeFrom)];
      for (const f of all.slice(a, b + 1)) keys.add(f.dataset.key);
    } else {
      if (!keys.delete(fig.dataset.key)) keys.add(fig.dataset.key);
      this.rangeFrom = at;
    }
    this._paintPicks();
  }

  _kindFigs(lane, unitId) {
    return this._figs(lane).filter((f) => f.parentElement.dataset.unit === unitId);
  }

  _pickKind(lane, unitId, on = null) {
    const figs = this._kindFigs(lane, unitId);
    const { keys } = this.picked;
    const add = on ?? !figs.every((f) => keys.has(f.dataset.key));
    this.picked.lane = lane;
    for (const f of figs) keys[add ? 'add' : 'delete'](f.dataset.key);
    this._paintPicks();
  }

  _nudgeKind(lane, unitId, by) {
    if (!this._chooses(lane)) return;
    const figs = this._kindFigs(lane, unitId);
    const { keys } = this.picked;
    this.picked.lane = lane;
    const list = by > 0 ? figs.filter((f) => !keys.has(f.dataset.key)) : figs.filter((f) => keys.has(f.dataset.key)).reverse();
    for (const f of list.slice(0, Math.abs(by))) keys[by > 0 ? 'add' : 'delete'](f.dataset.key);
    this._paintPicks();
  }

  _pickAll(lane) {
    const troops = this._figs(lane).filter((f) => !f.classList.contains('leader'));
    const full = troops.every((f) => this.picked.keys.has(f.dataset.key));
    this.picked = { lane, keys: new Set(full ? [] : troops.map((f) => f.dataset.key)) };
    this._paintPicks();
  }

  _paintPicks() {
    const { lane, keys } = this.picked;
    const n = keys.size;
    const leaders = [...keys].some((k) => k.startsWith('sub:'));
    const targets = [];
    this.root.classList.toggle('is-holding', n > 0);
    for (const row of this.els.hosts.querySelectorAll('[data-host]')) {
      const mine = row.dataset.host === lane;
      const takes = n > 0 && !mine && !(leaders && row.dataset.host === 'garrison') && (leaders || row.dataset.host !== 'detach');
      row.classList.toggle('takes', takes);
      row.classList.toggle('source', n > 0 && mine);
      if (takes) targets.push(row.dataset.host);
      for (const f of row.querySelectorAll('.fig')) f.classList.toggle('on', mine && keys.has(f.dataset.key));
      for (const b of row.querySelectorAll('[data-action="pick-kind"]')) {
        const some = mine ? [...keys].filter((k) => k.startsWith(`${b.dataset.unitId}|`)).length : 0;
        b.querySelector('.picked-count').textContent = some ? `${some} of ` : '';
        b.classList.toggle('is-on', some > 0);
      }
    }
    this._paintSendBar(n, targets);
  }

  /** Stays in view above the armies, so every place the chosen troops can go is one click away. */
  _paintSendBar(n, targets) {
    const bar = this.els.hosts.querySelector('.send-bar');
    if (!bar) return;
    const name = (lane) => (lane === 'detach' ? 'New army' : lane === 'garrison' ? 'Garrison' : this.hosts.find((a) => a.id === lane)?.name);
    bar.innerHTML = n ? `
      <span>Move <strong class="num">${n}</strong> to</span>
      ${targets.map((lane) => `<button class="btn btn-sm btn-bronze" data-action="send" data-target="${escapeHtml(lane)}" type="button">${escapeHtml(name(lane))}</button>`).join('')}
      <button class="btn btn-sm btn-line" data-action="put-down" type="button" title="Put them back [Esc]">Cancel</button>
    ` : '<span>Click troops to choose them, or drag a box around several. Then choose where they go.</span>';
  }

  _sendTo(target) {
    const { lane, keys } = this.picked;
    if (!keys.size || target === lane) return;
    const counts = {};
    const subs = [];
    for (const key of keys) {
      const kind = key.slice(0, key.lastIndexOf('|'));
      if (kind.startsWith('sub:')) subs.push(Number(kind.slice(4)));
      else counts[kind] = (counts[kind] || 0) + 1;
    }
    if (target === 'garrison' && subs.length) {
      this._call('onRefuse', 'Leaders cannot join a garrison. Choose troops only.');
      return;
    }
    const units = Object.entries(counts).map(([unitId, count]) => ({ unitId, count }));
    const fromArmyId = lane === 'garrison' ? this.garrison.id : lane;
    this._clearPicks();
    this._call('onMoveTroops', { fromArmyId, target, units, subs });
    this._paintPicks();
  }

  // ---- dragging a box or a chosen group --------------------------------------

  _onPointerDown(e) {
    this.skipClick = false;
    const row = e.target.closest('[data-host]');
    if (e.button !== 0 || !row || e.target.closest('button')) return;
    this.drag = {
      lane: row.dataset.host,
      x: e.clientX,
      y: e.clientY,
      carry: Boolean(e.target.closest('.fig.on')),
      id: e.pointerId,
    };
    e.preventDefault();
  }

  _onPointerMove(e) {
    const { drag } = this;
    if (!drag) return;
    if (!drag.el) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      drag.el = document.createElement('div');
      drag.el.className = drag.carry ? 'carry-tag num' : 'pick-box';
      if (drag.carry) drag.el.textContent = `${this.picked.keys.size}`;
      this.root.append(drag.el);
      this.els.hosts.setPointerCapture(drag.id);
    }
    const s = drag.el.style;
    if (drag.carry) {
      s.left = `${e.clientX + 12}px`;
      s.top = `${e.clientY + 8}px`;
      const over = this._takerAt(e);
      for (const r of this.els.hosts.querySelectorAll('.takes')) r.classList.toggle('over', r === over);
      return;
    }
    s.left = `${Math.min(e.clientX, drag.x)}px`;
    s.top = `${Math.min(e.clientY, drag.y)}px`;
    s.width = `${Math.abs(e.clientX - drag.x)}px`;
    s.height = `${Math.abs(e.clientY - drag.y)}px`;
  }

  _takerAt(e) {
    return document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-host].takes');
  }

  _onPointerUp(e) {
    const { drag } = this;
    if (!drag?.el) {
      this.drag = null;
      return;
    }
    // The click that follows a drag must not also choose or send.
    this.skipClick = true;
    setTimeout(() => {
      this.skipClick = false;
    });
    const box = drag.el.getBoundingClientRect();
    this._endDrag();
    if (drag.carry) {
      const over = this._takerAt(e);
      if (over) this._sendTo(over.dataset.host);
      return;
    }
    if (this.picked.lane !== drag.lane) this._clearPicks();
    this.picked.lane = drag.lane;
    for (const f of this._figs(drag.lane)) {
      const r = f.getBoundingClientRect();
      const cx = (r.left + r.right) / 2;
      const cy = (r.top + r.bottom) / 2;
      if (cx > box.left && cx < box.right && cy > box.top && cy < box.bottom) this.picked.keys.add(f.dataset.key);
    }
    this._paintPicks();
  }

  _endDrag() {
    this.drag?.el?.remove();
    this.drag = null;
    this.els.hosts.querySelectorAll('.over').forEach((r) => r.classList.remove('over'));
  }

  /** Short windows show one kind of recruit at a time; taller ones show both and hide the tabs. */
  _paintTab() {
    this.els.roster.dataset.tab = this.tab;
    for (const b of this.els.roster.querySelectorAll('[data-action="roster-tab"]')) {
      b.classList.toggle('is-on', b.dataset.tab === this.tab);
      b.setAttribute('aria-pressed', String(b.dataset.tab === this.tab));
    }
  }

  _cardOf(el) {
    return this.roomy.matches && this.els.hosts.contains(el) ? this.armyCard : this.card;
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  rerender() {
    this.render(this.hud.state);
  }

  render(state) {
    if (!this.isOpen) return;
    const tile = state.map.provinces[this.tileId];
    const playerId = state.playerNationId;
    const foot = new Set(GameState.resolveStructureTiles(state, tile).map((t) => t.id));
    const mine = state.armies.filter((a) => a.alive !== false && a.nationId === playerId && foot.has(a.provinceId));
    this.faction = FACTIONS_BY_ID[state.nations[playerId].factionId] || {};
    this.hosts = mine.filter((a) => !GameState.isGarrisonArmy(a));
    this.garrison = mine.find((a) => GameState.isGarrisonArmy(a)) || null;
    const own = tile.ownerId === playerId;
    if (!own && !this.hosts.length) {
      this.close();
      return;
    }
    const info = own ? GameState.getTileRecruitInfo(state, tile.id, playerId) : null;
    const recruiting = Boolean(info && (info.canRecruit || tile.recruitQueue?.length || tile.training?.length));
    const planned = this.planArmyId ? [...this.hosts, this.garrison].find((a) => a?.id === this.planArmyId) : null;
    if (!planned) this.planArmyId = null;

    const scroll = ['roster', 'hosts'].map((k) => [this.els[k], this.els[k].scrollTop]);
    const focus = this._keyOf(document.activeElement);
    this.root.classList.toggle('no-recruits', !recruiting);
    this.root.classList.toggle('planning', Boolean(planned));
    this.title.textContent = tile.name;
    this.els.views.innerHTML = planned ? this._viewsHtml(planned) : '';
    this.els.roster.innerHTML = recruiting ? this._rosterHtml(state, tile, info) : '';
    this._paintTab();
    this.els.strip.innerHTML = recruiting ? this._stripHtml(state, tile) : '';
    if (planned) this.plan.render(state, planned, this.faction);
    else {
      this.plan.release();
      this.els.hosts.innerHTML = this._hostsHtml(state, own, recruiting);
    }
    for (const [el, top] of scroll) el.scrollTop = this.fresh ? 0 : top;
    this._keepPicks();
    this._paintPicks();

    for (const [card, places] of [[this.card, ['roster', 'strip', 'hosts']], [this.armyCard, ['hosts']]]) {
      const first = card.shown || card.shut ? null : places.map((k) => this.els[k].querySelector('[data-inspect]')).find(Boolean);
      if (first) card.hover(first.dataset.inspect, cardFor(first));
      else card.refresh();
    }

    this.rendering = true;
    if (this.fresh) document.getElementById('btn-close-muster').focus({ preventScroll: true });
    else if (focus) this._refocus(focus);
    if (this.fresh && this.focusArmyId) {
      this.els.hosts.querySelector(`[data-host="${CSS.escape(this.focusArmyId)}"]`)?.scrollIntoView({ block: 'nearest' });
    }
    this.rendering = false;
    this.fresh = false;
  }

  /** What finds the same control again after a re-render, or its neighbour if it is gone. */
  _keyOf(el) {
    const data = el?.dataset;
    if (!(data?.action || data?.plan) || !this.root.contains(el)) return null;
    const attr = ([k, v]) => `[data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(v)}"]`;
    const alike = attr(data.action ? ['action', data.action] : ['plan', data.plan]);
    return {
      exact: Object.entries(data).map(attr).join(''),
      alike,
      at: [...this.root.querySelectorAll(alike)].indexOf(el),
    };
  }

  _refocus({ exact, alike, at }) {
    const others = [...this.root.querySelectorAll(alike)];
    const el = this.root.querySelector(exact) || others[Math.min(at, others.length - 1)] || document.getElementById('btn-close-muster');
    el.focus({ preventScroll: true });
  }

  _keepPicks() {
    const { lane, keys } = this.picked;
    if (!keys.size) return;
    const there = new Set(this._figs(lane).map((f) => f.dataset.key));
    for (const key of keys) if (!there.has(key)) keys.delete(key);
    if (!keys.size) this._clearPicks();
  }

  // ---- armies ----------------------------------------------------------------

  _viewsHtml(planned) {
    const armies = [...this.hosts, this.garrison].filter((a) => a && (!GameState.isGarrisonArmy(a) || troopTotal(a)));
    return `
      <button class="btn btn-sm btn-line" data-action="view-troops" type="button">Back to armies</button>
      <span class="views-label">Battle plan for</span>
      ${armies.map((a) => `
        <button class="view-tab${planned === a ? ' is-on' : ''}" aria-pressed="${planned === a}" data-action="plan-army"
          data-army-id="${escapeHtml(a.id)}" type="button">${escapeHtml(GameState.isGarrisonArmy(a) ? 'Garrison' : a.name)}</button>`).join('')}
    `;
  }

  _hostsHtml(state, own, recruiting) {
    const { hosts, garrison } = this;
    const dest = recruiting ? GameState.getLocalRecruitDestination(state, this.tileId, state.playerNationId) : null;
    const joins = dest?.kind === 'army' && dest.army && !GameState.isGarrisonArmy(dest.army) ? dest.army.id : 'garrison';
    const movable = [...hosts, garrison].some((a) => a && (troopsIn(a).length || a.subCommanders?.length));
    const canFound = [...hosts, garrison].some((a) => a?.subCommanders?.length);
    return `
      ${movable ? '<div class="send-bar"></div>' : ''}
      ${hosts.map((a) => this._hostHtml(state, a, recruiting, joins)).join('')}
      ${hosts.length ? '' : '<p class="tile-note">No commander is here. Recruit one to lead troops into the field.</p>'}
      ${own ? this._garrisonHtml(recruiting, joins) : ''}
      ${canFound ? `
        <div class="host-lane new-lane" data-host="detach">
          <span>${icon('plus', 12)} New army. Choose an attached commander to lead it.</span>
        </div>` : ''}
    `;
  }

  _hostHtml(state, army, recruiting, joins) {
    const lead = GameState.getLeadUnitId(army);
    const unit = getUnitDef(lead);
    const status = armyOrderStatus(state, army);
    return this._laneHtml({
      lane: army.id,
      army,
      portrait: `<img src="${unitArt(unit, this.faction, 'knight')}" alt="" draggable="false" />`,
      inspect: lead,
      name: army.name || unit?.name,
      status: `<span class="host-status ${status.cls}">${escapeHtml(status.awaiting ? 'Awaiting orders' : status.text)}</span>`,
      joinHere: recruiting ? joins === army.id : null,
    });
  }

  _garrisonHtml(recruiting, joins) {
    return this._laneHtml({
      lane: 'garrison',
      army: this.garrison,
      portrait: `<span class="garrison-mark">${icon('castle', 26)}</span>`,
      name: 'Garrison',
      status: '<span class="host-status">Defends this place</span>',
      joinHere: recruiting ? joins === 'garrison' : null,
    });
  }

  _laneHtml({ lane, army, portrait, inspect, name, status, joinHere }) {
    const id = escapeHtml(lane);
    const total = troopTotal(army);
    const size = total > 260 ? 20 : total > 120 ? 25 : total > 50 ? 31 : 38;
    const join = joinHere == null ? '' : joinHere
      ? `<span class="joins-here">${icon('flag', 11)} Recruits join here</span>`
      : `<button class="join-btn" data-action="join-here" data-army-id="${id}" type="button">Send recruits here</button>`;
    return `
      <article class="host-lane${lane === this.focusArmyId ? ' selected' : ''}" data-host="${id}" style="--fig:${size}px">
        <div class="lane-head"${inspect ? ` data-inspect="${escapeHtml(inspect)}"${itemsAttr(army.items)}${veteranAttr(army)}` : ''}>
          ${portrait}
          <div class="lane-text">
            <strong>${escapeHtml(name)}${inspect ? starsHtml(army.xp) : ''}</strong>
            ${status}
            ${join}
          </div>
          <div class="lane-actions">
            ${total ? `<button class="btn btn-xs btn-line" data-action="pick-all" type="button">Choose all</button>` : ''}
            ${army && (total || inspect) ? `<button class="btn btn-xs btn-line" data-action="plan-army" data-army-id="${escapeHtml(army.id)}" type="button">Battle plan</button>` : ''}
          </div>
        </div>
        <div class="lane-troops">
          ${this._troopsHtml(army) || '<span class="lane-empty">No troops</span>'}
        </div>
      </article>
    `;
  }

  _troopsHtml(army) {
    if (!army) return '';
    const group = (kind, unit, label, count, who, leader = null) => `
      <div class="squad">
        <div class="squad-figs" data-unit="${escapeHtml(kind)}" data-inspect="${escapeHtml(unit.id)}"${itemsAttr(leader?.items)}${veteranAttr(who)}
          style="--art:url('${unitArt(unit, this.faction, leader ? 'mage' : 'infantry')}')">
          ${Array.from({ length: count }, (_, i) => `<i class="fig${leader ? ' leader' : ''}" data-key="${escapeHtml(kind)}|${i}"></i>`).join('')}
        </div>
        <button class="squad-name num" data-action="pick-kind" data-unit-id="${escapeHtml(kind)}" type="button"
          title="Choose all ${escapeHtml(label)}"><span class="picked-count"></span>${leader ? icon('crown', 9) : count} ${escapeHtml(label)}${starsHtml(who.xp)}</button>
      </div>`;
    const leaders = (army.subCommanders || []).map((sub, i) => {
      const unit = getUnitDef(sub.unitId);
      return unit ? group(`sub:${i}`, unit, sub.name || unit.name, 1, sub, sub) : '';
    });
    const squads = troopsIn(army).map((sq) => {
      const unit = getUnitDef(sq.unitId);
      return unit ? group(sq.unitId, unit, unit.name, sq.count, sq) : '';
    });
    return [...leaders, ...squads].join('');
  }

  // ---- recruitment -----------------------------------------------------------

  _rosterHtml(state, tile, info) {
    if (!info.canRecruit) return `<p class="tile-note">${escapeHtml(info.reason)}</p>`;
    const { totals } = GameState.planMuster(state, state.playerNationId);
    const raised = GameState.getInstantMuster(state, tile.id).units;
    const queued = {};
    for (const it of tile.recruitQueue || []) queued[it.unitId] = (queued[it.unitId] || 0) + (it.count || 1);
    // A repeating list holds troops that also joined this turn, so they are not counted twice.
    const ordered = (id) => (tile.recruitLoop
      ? Math.max(queued[id] || 0, raised[id] || 0)
      : (queued[id] || 0) + (raised[id] || 0));
    const units = info.units.map(getUnitDef).filter(Boolean)
      .sort((a, b) => GameState.getTrainTurns(a) - GameState.getTrainTurns(b));
    const kinds = [
      ['troops', 'Troops', units.filter((u) => !u.isCommander)],
      ['commanders', 'Commanders', units.filter((u) => u.isCommander)],
    ].filter(([, , list]) => list.length);
    if (!kinds.some(([kind]) => kind === this.tab)) this.tab = kinds[0]?.[0];
    return `
      <p class="recruit-help">Click for one, Shift-click for five, right-click to take one back.</p>
      <div class="roster-tabs">${kinds.map(([kind, label]) =>
        `<button class="view-tab" data-action="roster-tab" data-tab="${kind}" type="button">${label}</button>`).join('')}</div>
      ${kinds.map(([kind, label, list]) => `
        <section data-kind="${kind}"><h3>${label}</h3>
          <div class="unit-grid${kind === 'commanders' ? ' is-wide' : ''}">${list.map((u) => this._unitHtml(state, u, totals, ordered(u.id))).join('')}</div>
          ${kind === 'troops' ? this._lockedHtml(info.locked) : ''}
        </section>`).join('')}
    `;
  }

  /** Soldiers of our own that nobody here knows how to train yet. */
  _lockedHtml(locked) {
    if (!locked?.length) return '';
    return `<h3 class="locked-head">Not yet known</h3>
      <div class="unit-grid">${locked.map(({ unitId, lore }) => {
        const unit = getUnitDef(unitId);
        return `<button class="unit-tile is-locked" data-inspect="${escapeHtml(unitId)}" type="button" aria-label="${escapeHtml(unit.name)}, needs ${LORE[lore].name}">
          <span class="unit-art"><img src="${unitArt(unit, this.faction)}" alt="" draggable="false" />${unitMark(unit)}</span>
          <span class="unit-name">${escapeHtml(unit.name)}</span>
          <span class="unit-price">${LORE[lore].name}</span>
        </button>`;
      }).join('')}</div>`;
  }

  _unitHtml(state, unit, totals, ordered) {
    const id = escapeHtml(unit.id);
    const price = GameState.getUnitRecruitCost(state, state.playerNationId, unit.id, 1);
    const turns = GameState.getTrainTurns(unit);
    const short = (have, need) => (need > have ? ' is-short' : '');
    const uniqueName = state.nations[state.playerNationId].uniqueResource?.name;
    const when = turns ? `${turns} turn${turns > 1 ? 's' : ''}` : 'Now';
    return `
      <button class="unit-tile" data-action="order" data-unit-id="${id}" data-order-unit="${id}" data-inspect="${id}" type="button"
        aria-label="Recruit ${escapeHtml(unit.name)}, ${price.gold} gold, ${turns ? `ready in ${when}` : 'ready now'}${ordered ? `, ${ordered} ordered` : ''}">
        <span class="unit-when${turns ? '' : ' now'}">${when}</span>
        ${ordered ? `<span class="unit-ordered num">${ordered}</span>` : ''}
        <span class="unit-art"><img src="${unitArt(unit, this.faction)}" alt="" draggable="false" />${unitMark(unit)}</span>
        <span class="unit-name">${escapeHtml(unit.name)}</span>
        <span class="unit-price num">${cost('gold', price.gold, short(totals.remainingGold, price.gold))}${price.iron
          ? cost('iron', price.iron, short(totals.remainingIron, price.iron)) : ''}${price.unique
          ? `<span class="cost${short(totals.remainingUnique, price.unique)}" title="${escapeHtml(uniqueName)}">${icon('gem', 11)}${price.unique}</span>` : ''}</span>
      </button>
    `;
  }

  /** Everything ordered here, one figure each, in the order it was asked for. Troops not ready next turn are greyed out. */
  _stripHtml(state, tile) {
    const { reason } = GameState.forecastMuster(state, state.playerNationId, tile.id, 1);
    const plan = GameState.planMuster(state, state.playerNationId).byHub.get(tile.id);
    const soon = new Map((plan?.rows || []).map((row) => [row.index, row.trainTurns > 1 ? 0 : row.willTrainNextTurn]));
    const loop = Boolean(tile.recruitLoop);
    const training = tile.training || [];
    const orders = GameState.listMusterOrders(state, tile.id);
    let waiting = training.some((t) => t.turnsLeft > 1);
    // Paid for and in training: these can no longer be taken back.
    const parts = training.map((t) => ({ ...t, state: t.turnsLeft > 1 ? 'later' : 'due', when: t.turnsLeft > 1 ? `Ready in ${t.turnsLeft} turns` : '' }));
    for (const order of orders) {
      if (order.from === 'joined') {
        parts.push({ ...order, state: 'joined' });
        continue;
      }
      const ready = Math.min(order.count, soon.get(order.at) || 0);
      soon.set(order.at, (soon.get(order.at) || 0) - ready);
      waiting ||= ready < order.count;
      parts.push({ ...order, count: ready, state: 'due' }, { ...order, count: order.count - ready, state: 'later' });
    }
    // A run of one unit folds as a whole, whatever part of it is ready.
    const figures = [];
    let run = null;
    for (const part of parts.filter((p) => p.count > 0)) {
      if (run?.unitId !== part.unitId) run = { unitId: part.unitId, room: RUN_SHOWN };
      const shown = part.count <= run.room + 1 ? part.count : run.room;
      run.room = Math.max(0, run.room - shown);
      figures.push(this._runHtml(part, shown));
    }
    const uniqueName = state.nations[state.playerNationId].uniqueResource?.name;
    const short = training.length && !tile.recruitQueue?.length ? 'ready' : reason;
    const why = waiting && (WAITING[short] || (short === 'unique' ? `Needs ${uniqueName}` : ''));
    return `
      <span class="strip-title">Queue</span>
      <div class="strip-units">${figures.join('') || '<span class="tile-note">Nothing queued. Click a unit below to recruit it.</span>'}
        ${why ? `<span class="strip-why">${escapeHtml(why)}</span>` : ''}</div>
      <div class="strip-controls">
        <button class="loop-switch" data-action="set-loop" type="button" role="switch" aria-checked="${loop}"
          title="Train this whole list again and again">${icon('repeat', 14)}<span>Repeat</span><i class="switch-track" aria-hidden="true"></i></button>
        <button class="btn btn-xs btn-line" data-action="clear-queue" type="button"${tile.recruitQueue?.length ? '' : ' disabled'}>Clear</button>
      </div>
    `;
  }

  /** The figures of one order, `shown` of them one by one and the rest as a single figure with a number. */
  _runHtml({ unitId, count, state, when = '', from = '', at = '' }, shown) {
    const unit = getUnitDef(unitId);
    const id = escapeHtml(unitId);
    const name = escapeHtml(unit?.name || unitId);
    const ready = when || READY[state];
    const said = ready.toLowerCase();
    const art = `<img src="${unitArt(unit, this.faction)}" alt="" draggable="false" />${unitMark(unit)}`;
    // Shift-click takes back five of the run, whichever figure of it was clicked.
    const figure = (n, more = false) => `
      <button class="strip-unit ${state}" data-action="take-back" data-count="${more ? n : count}" data-order-unit="${id}" data-inspect="${id}" data-when="${ready}" data-at="${at}" type="button"
        title="${more ? `${n}${shown ? ' more' : ''} ` : ''}${name}, ${said}. ${from ? 'Click to take one back.' : 'Already in training.'}"
        aria-label="${more ? `${n}${shown ? ' more' : ''} ` : ''}${name}, ${said}, ${from ? 'take one back' : 'already in training'}"${from ? ` data-chip="${from}"` : ' aria-disabled="true"'}>
        ${art}${more ? `<span class="num">+${n}</span>` : ''}
      </button>`;
    return figure(1).repeat(shown) + (count > shown ? figure(count - shown, true) : '');
  }
}
