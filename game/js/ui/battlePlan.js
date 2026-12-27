// The battle plan of one army: where each unit stands, what it does, and what its mages cast.
import * as GameState from '../engine/gameState.js';
import { defaultBattlePlaces } from '../engine/combat.js';
import { MAGIC_PATHS } from '../data/constants.js';
import { getUnitDef } from '../data/units.js';
import { escapeHtml, troopsIn, unitArt, unitMark } from './format.js';
import { icon } from './icons.js';

const FORMATIONS = [
  ['line', 'Line', 'A broad, even front'],
  ['wedge', 'Wedge', 'A narrow point that breaks through the centre'],
  ['phalanx', 'Phalanx', 'Tight ranks that hold against a charge'],
  ['skirmish', 'Skirmish', 'Loose order that suffers less from arrows and blast spells'],
  ['guard_cmd', 'Guard', 'Troops ring the commander'],
];
const SQUAD_ORDER_LABELS = {
  attack: ['Attack', 'Advance on the nearest enemy'],
  hold: ['Hold', 'Stand until the enemy closes in'],
  guard: ['Guard', 'Stay by the commander'],
  rear: ['Rear', 'Stay behind the line'],
};
const DOCTRINES = [
  ['balanced', 'Choose freely'],
  ['evocation', 'Attack spells first'],
  ['buff', 'Protect our troops first'],
  ['summon', 'Summon first'],
  ['control', 'Curse and hinder first'],
  ['communion', 'Join magic with other mages'],
  ['custom', 'Follow a script'],
];
const SCRIPT_ROUNDS = 5;
const COLUMNS = 14;
const ROWS = 10;
const BLOCK_FIGURES = 15;
// Places nearer than this along the field would overlap when drawn.
const BLOCK_WIDTH = 0.16;

const snap = (v, steps) => Math.round(Math.min(1, Math.max(0, v)) * steps) / steps;
const isMage = (unit) => Object.values(unit?.paths || {}).some((lv) => lv > 0);

export class BattlePlan {
  /** @param {(name: string, ...args) => any} call runs one of the HUD callbacks */
  constructor(root, call) {
    this.root = root;
    this.call = call;
    this.who = null;
    this._bind();
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  _bind() {
    const { root } = this;
    root.addEventListener('change', (e) => {
      const el = e.target;
      const leader = this._leader();
      if (!leader) return;
      const old = this._script(leader);
      if (el.matches('.doctrine-pick')) this._setDoctrine(el.value, null);
      else if (el.matches('.script-pick')) {
        const script = Array.from({ length: SCRIPT_ROUNDS }, (_, i) => old[i] || null);
        script[Number(el.dataset.round)] = el.value || null;
        this._setDoctrine('custom', script);
      }
    });
    root.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-plan]');
      if (!btn) return;
      const { armyId } = this;
      if (btn.dataset.plan === 'formation') this.call('onSetFormation', armyId, btn.dataset.formation);
      else if (btn.dataset.plan === 'order') this.call('onSetSquadOrder', armyId, this.who, btn.dataset.order);
      else if (btn.dataset.plan === 'reset') this.call('onClearBattlePlaces', armyId);
      else if (btn.dataset.plan === 'pick') this._select(btn.dataset.who);
    });
    // A unit can stand in two wings; pointing at either one, or at its name, lights up all of it.
    root.addEventListener('pointerover', (e) => {
      const who = e.target.closest('[data-who]')?.dataset.who;
      for (const el of root.querySelectorAll('[data-who]')) el.classList.toggle('is-near', el.dataset.who === who);
    });
    root.addEventListener('pointerdown', (e) => {
      const field = e.target.closest('.plan-field');
      if (!field || e.button !== 0) return;
      const block = e.target.closest('.plan-block');
      if (block) this._select(block.dataset.who);
      this.drag = { field, x: e.clientX, y: e.clientY, onBlock: Boolean(block), moved: false };
      field.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    root.addEventListener('pointermove', (e) => {
      const { drag } = this;
      if (!drag?.onBlock) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
      drag.moved = true;
      const blocks = [...drag.field.querySelectorAll('.plan-block.is-on')];
      const at = this._placeAt(drag.field, e);
      blocks.forEach((b, i) => {
        b.style.left = `${at.x * 100}%`;
        b.style.top = `${at.y * 100}%`;
        b.classList.toggle('hidden', i > 0);
      });
    });
    root.addEventListener('pointerup', (e) => {
      const { drag } = this;
      this.drag = null;
      if (!drag || !this.who || (drag.onBlock && !drag.moved)) return;
      this.call('onSetBattlePlace', this.armyId, this.who, this._placeAt(drag.field, e));
    });
    root.addEventListener('pointercancel', () => {
      this.drag = null;
    });
    root.addEventListener('keydown', (e) => {
      const block = e.target.closest?.('.plan-block');
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!block) return;
      if (e.key === 'Enter' || e.key === ' ') this._select(block.dataset.who);
      else if (step) {
        this._select(block.dataset.who);
        const at = this._places(this._pieces().find((p) => p.who === this.who))[0];
        this.call('onSetBattlePlace', this.armyId, this.who, {
          x: snap(at.x + step[0] / COLUMNS, COLUMNS),
          y: snap(at.y + step[1] / ROWS, ROWS),
        });
        this.root.querySelector(`.plan-block[data-who="${CSS.escape(this.who)}"]`)?.focus();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    });
  }

  _placeAt(field, e) {
    const inner = field.querySelector('.plan-ground').getBoundingClientRect();
    return {
      x: snap((e.clientX - inner.left) / inner.width, COLUMNS),
      y: snap((e.clientY - inner.top) / inner.height, ROWS),
    };
  }

  _select(who) {
    if (this.who === who) return;
    this.who = who;
    for (const el of this.root.querySelectorAll('[data-who]')) el.classList.toggle('is-on', el.dataset.who === who);
    this.root.querySelector('.plan-side').innerHTML = this._sideHtml();
  }

  _subIndex() {
    return this.who?.startsWith('sub:') ? Number(this.who.slice(4)) : -1;
  }

  _leader() {
    if (this.who === 'cmd') return this.army;
    return this.army?.subCommanders?.[this._subIndex()] || null;
  }

  /** The rounds a leader will follow; a script kept from before only counts while it is switched on. */
  _script(leader) {
    return (leader.doctrine || this.army.doctrine) === 'custom' ? leader.customScript || [] : [];
  }

  _setDoctrine(doctrine, script) {
    this.call('onSetDoctrine', this.armyId, this._subIndex(), doctrine, script);
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  /** Everything the plan can place: the commander, attached leaders and each kind of troop. */
  _pieces() {
    const { army } = this;
    const pieces = [];
    const lead = getUnitDef(army.commanderUnitId);
    if (lead && !GameState.isLeaderless(army)) pieces.push({ who: 'cmd', unit: lead, name: army.name || lead.name, count: 1, place: army.place, leader: true });
    (army.subCommanders || []).forEach((sub, i) => {
      const unit = getUnitDef(sub.unitId);
      if (unit) pieces.push({ who: `sub:${i}`, unit, name: sub.name || unit.name, count: 1, place: sub.place, leader: true });
    });
    for (const sq of troopsIn(army)) {
      const unit = getUnitDef(sq.unitId);
      if (unit) pieces.push({ who: sq.unitId, unit, name: unit.name, count: sq.count, place: army.squadPlaces?.[sq.unitId] });
    }
    return pieces;
  }

  _places(piece) {
    return piece.place ? [piece.place] : defaultBattlePlaces(piece.unit, this.army.formation || 'line');
  }

  render(state, army, faction) {
    if (this.armyId !== army.id) this.who = null;
    this.state = state;
    this.army = army;
    this.armyId = army.id;
    this.faction = faction;
    this.leaderless = GameState.isLeaderless(army);
    const pieces = this._pieces();
    if (!pieces.some((p) => p.who === this.who)) {
      this.who = (pieces.find((p) => isMage(p.unit)) || pieces.find((p) => !p.leader) || pieces[0])?.who || null;
    }
    const formation = army.formation || 'line';
    const planned = pieces.some((p) => p.place);
    this.root.innerHTML = `
      <div class="plan-main">
        <div class="plan-top">
          <span class="plan-label">Formation</span>
          <div class="seg-row" role="group" aria-label="Formation">
            ${FORMATIONS.filter(([f]) => !this.leaderless || f !== 'guard_cmd').map(([f, label, title]) => `
              <button class="seg-btn${formation === f ? ' active' : ''}" aria-pressed="${formation === f}" data-plan="formation"
                data-formation="${f}" type="button" title="${escapeHtml(title)}">${label}</button>`).join('')}
          </div>
          <button class="btn btn-sm btn-line" data-plan="reset" type="button"${planned ? '' : ' disabled'}>Reset places</button>
        </div>
        <div class="plan-field">
          <span class="plan-edge rear">Rear</span>
          <div class="plan-ground" style="--cols:${COLUMNS};--rows:${ROWS}">${this._blocksHtml(pieces)}</div>
          <span class="plan-edge foe">Enemy ${icon('arrowRight', 12)}</span>
        </div>
        <p class="plan-hint">Pick a unit, then click the ground where it should stand. You can also drag it.</p>
      </div>
      <aside class="plan-side muster-scroll">${this._sideHtml()}</aside>
    `;
  }

  _blocksHtml(pieces) {
    // Pieces with no plan of their own share one line, so those close together are fanned out here to stay readable.
    const spots = pieces.flatMap((piece) => this._places(piece).map((at) => ({ piece, at: { ...at } })));
    const columns = [];
    for (const s of spots.filter((x) => !x.piece.place && x.at.y === 0.5).sort((a, b) => a.at.x - b.at.x)) {
      const last = columns.at(-1);
      if (last && s.at.x - last.at(-1).at.x < BLOCK_WIDTH) last.push(s);
      else columns.push([s]);
    }
    for (const list of columns) {
      const pitch = Math.min(0.22, 0.84 / list.length);
      list.forEach((s, i) => {
        s.at.y = 0.5 + (i - (list.length - 1) / 2) * pitch;
      });
    }
    return spots.map(({ piece, at }, i) => {
      const wings = this._places(piece).length;
      const second = spots[i - 1]?.piece === piece;
      const share = second ? Math.floor(piece.count / wings) : Math.ceil(piece.count / wings);
      if (!share) return '';
      const shown = Math.min(BLOCK_FIGURES, Math.max(1, Math.ceil(share / (share > 45 ? 5 : share > 15 ? 3 : 1))));
      const ranks = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(shown))));
      return `
        <div class="plan-block${piece.leader ? ' leader' : ''}${piece.who === this.who ? ' is-on' : ''}${piece.place ? ' placed' : ''}"
          data-who="${escapeHtml(piece.who)}" data-inspect="${escapeHtml(piece.unit.id)}" role="button" tabindex="0"
          aria-label="${piece.leader ? '' : `${piece.count} `}${escapeHtml(piece.name)}"
          style="left:${at.x * 100}%;top:${at.y * 100}%;--ranks:${ranks};--art:url('${unitArt(piece.unit, this.faction)}')">
          <span class="plan-figs">${'<i></i>'.repeat(shown)}</span>
          <span class="plan-tag num">${piece.leader ? icon('crown', 9) : wings > 1 ? `${share} of ${piece.count}` : share}</span>
        </div>`;
    }).join('');
  }

  _sideHtml() {
    const pieces = this._pieces();
    const piece = pieces.find((p) => p.who === this.who);
    return `
      <div class="plan-picks">
        ${pieces.map((p) => `
          <button class="plan-pick${p.who === this.who ? ' is-on' : ''}" data-plan="pick" data-who="${escapeHtml(p.who)}"
            data-inspect="${escapeHtml(p.unit.id)}" type="button">
            <span class="plan-pick-art"><img src="${unitArt(p.unit, this.faction)}" alt="" draggable="false" />${unitMark(p.unit)}</span>
            <span>${escapeHtml(p.name)}</span><span class="num">${p.leader ? '' : p.count}</span>
          </button>`).join('')}
      </div>
      ${piece ? `<div class="plan-orders"><h4>${escapeHtml(piece.name)}</h4>${piece.leader ? this._leaderHtml(piece) : this._ordersHtml(piece)}</div>` : ''}
    `;
  }

  _ordersHtml(piece) {
    const now = this.army.squadOrders?.[piece.who] || 'attack';
    return GameState.SQUAD_ORDERS.map((o) => `
      <button class="order-pick${now === o ? ' is-on' : ''}" aria-pressed="${now === o}" data-plan="order" data-order="${o}" type="button">
        <strong>${SQUAD_ORDER_LABELS[o][0]}</strong><span>${SQUAD_ORDER_LABELS[o][1]}</span>
      </button>`).join('');
  }

  _leaderHtml(piece) {
    if (!isMage(piece.unit)) return '<p class="tile-note">Leads from where you place them.</p>';
    const who = this._leader();
    const doctrine = who.doctrine || this.army.doctrine || 'balanced';
    const name = escapeHtml(piece.name);
    const head = `
      <select class="doctrine-pick" aria-label="How ${name} uses magic">
        ${DOCTRINES.map(([d, label]) => `<option value="${d}"${d === doctrine ? ' selected' : ''}>${label}</option>`).join('')}
      </select>`;
    const spells = GameState.getAvailableSpellsForArmy(this.state, {
      nationId: this.army.nationId,
      commanderUnitId: piece.unit.id,
      items: who.items,
    }).sort((a, b) => a.name.localeCompare(b.name));
    const chosen = this._script(who);
    const gems = (sp) => (sp.gemCost ? ` (${sp.gemCost} ${escapeHtml(MAGIC_PATHS[sp.path].name)})` : '');
    return `${head}
      <h5 class="script-title">Spells by round</h5>
      <div class="script-rounds">
        ${Array.from({ length: SCRIPT_ROUNDS }, (_, i) => `
          <label><span class="num">${i + 1}</span>
            <select class="script-pick" data-round="${i}" aria-label="${name}, round ${i + 1}">
              <option value="">Any spell</option>
              ${spells.map((sp) => `<option value="${escapeHtml(sp.id)}"${chosen[i] === sp.id ? ' selected' : ''}>${escapeHtml(sp.name)}${gems(sp)}</option>`).join('')}
            </select>
          </label>`).join('')}
      </div>
      <p class="tile-note">After round 5 they choose freely. Brackets show gems the mage must carry.</p>`;
  }
}
