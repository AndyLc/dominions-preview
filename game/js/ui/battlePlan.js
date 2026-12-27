// The battle plan: the hosts drawn up on the real field, and a panel that groups, shapes, orders and scripts them.
// The recruit screen uses it to plan one army ahead; the battle screen uses it to draw up both sides before a fight.
import * as GameState from '../engine/gameState.js';
import { GROUP_SHAPES, defaultShape, getBattleGroups, groupUnitId, shapeRanks, splitKeys } from '../engine/battleGroups.js';
import { BattleRenderer } from '../render/battleRenderer.js';
import { MAGIC_PATHS } from '../data/constants.js';
import { getUnitDef } from '../data/units.js';
import { escapeHtml, unitArt, unitMark } from './format.js';
import { itemsAttr } from './unitCard.js';

const FORMATIONS = [
  ['line', 'Line', 'A broad, even front'],
  ['wedge', 'Wedge', 'A narrow point that breaks through the centre'],
  ['phalanx', 'Phalanx', 'Tight ranks that hold against a charge'],
  ['skirmish', 'Skirmish', 'Loose order that suffers less from arrows and blast spells'],
  ['guard_cmd', 'Guard', 'Close ranks with the commander right behind them'],
];
const SHAPE_LABELS = {
  line: ['Line', 'Wide and shallow'],
  block: ['Block', 'Tight and deep'],
  column: ['Column', 'Narrow and very deep'],
  wedge: ['Wedge', 'Point towards the enemy'],
  loose: ['Loose', 'Gaps between soldiers'],
};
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
// One press of an arrow key moves a group this far across the ground it may use.
const STEP = { x: 1 / 15, y: 1 / 20 };

const isMage = (unit) => Object.values(unit?.paths || {}).some((lv) => lv > 0);
const clamp01 = (n) => Math.min(1, Math.max(0, n));

/** A small plan of a shape as rows of soldiers, facing right like the hosts on the field. */
function shapeGlyph(shape) {
  return glyph(shapeDots(shape));
}

const glyph = (marks) => `<svg class="shape-glyph" viewBox="0 -1 27 28" width="27" height="28" aria-hidden="true">${marks}</svg>`;

function shapeDots(shape) {
  const pitch = shape === 'loose' ? 5 : 3.4;
  const rows = shapeRanks(shape, shape === 'line' ? 8 : shape === 'wedge' ? 16 : 12);
  return rows.flatMap((n, rank) => Array.from({ length: n }, (_, i) => {
    const across = (i - (n - 1) / 2) * pitch + (shape === 'loose' && rank % 2 ? pitch / 2 : 0);
    return `<rect x="${(21 - rank * pitch).toFixed(1)}" y="${(12 + across).toFixed(1)}" width="2.2" height="2.2"/>`;
  })).join('');
}

const FORMATION_GLYPHS = {
  line: shapeGlyph('line'),
  wedge: shapeGlyph('wedge'),
  phalanx: shapeGlyph('block'),
  skirmish: shapeGlyph('loose'),
  guard_cmd: glyph(`${[21, 17.6].flatMap((x) => [2, 5.4, 8.8, 12.2, 15.6, 19, 22.4].map((y) => `<rect x="${x}" y="${y}" width="2.2" height="2.2"/>`)).join('')}<circle cx="11" cy="13.3" r="3.4"/>`),
};

/** The panel and the groups on the field, for the armies the player leads into one battle. */
export class Deployment {
  /**
   * @param {HTMLElement} root where the panel is drawn
   * @param {BattleRenderer} renderer
   * @param {(edit: (state) => object) => object} commit runs a change to the plan and shows the result
   */
  constructor(root, renderer, commit) {
    Object.assign(this, { root, renderer, commit, picked: null, armies: [] });
    this._bind();
  }

  /** Shows the hosts of `replay` (a `deployOnly` battle) and the plan of `armies`, which stand on `side`. */
  show(state, armies, faction, replay, side = 'attacker') {
    const fresh = this.renderer.replay?.id !== replay.id || !this.renderer.deploy;
    Object.assign(this, { state, armies, faction, side, replay });
    if (fresh) this.renderer.loadReplay(replay);
    this.pieces = armies.flatMap((army) => this._piecesOf(army));
    if (!this.pieces.some((p) => p.id === this.picked)) {
      this.picked = (this.pieces.find((p) => !p.leader) || this.pieces[0])?.id ?? null;
    }
    this.renderer.setDeployment({
      side,
      selected: this.picked,
      labels: new Map(this.pieces.map((p) => [p.id, { name: p.name, count: p.leader ? 0 : p.count }])),
      onSelect: (id) => id && this.pick(id),
      onDrop: (id, moved, all) => this._drop(id, moved, all),
    });
    if (!fresh) this.renderer.updateDeployment(replay);
    this._draw();
  }

  pick(id) {
    if (this.picked === id) return;
    this.picked = id;
    this.renderer.deploy.selected = id;
    this._draw();
    this.root.querySelector('.plan-pick.is-on')?.scrollIntoView({ block: 'nearest' });
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  _bind() {
    const { root } = this;
    root.addEventListener('change', (e) => {
      const el = e.target;
      const piece = this._piece();
      if (!piece?.leader) return;
      const old = this._script(piece);
      if (el.matches('.doctrine-pick')) this._setDoctrine(piece, el.value, null);
      else if (el.matches('.script-pick')) {
        const script = Array.from({ length: SCRIPT_ROUNDS }, (_, i) => old[i] || null);
        script[Number(el.dataset.round)] = el.value || null;
        this._setDoctrine(piece, 'custom', script);
      }
    });
    root.addEventListener('input', (e) => {
      if (e.target.matches('.split-range')) root.querySelector('.split-count').textContent = this._splitText(Number(e.target.value));
    });
    root.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-plan]');
      if (!btn) return;
      const { plan, formation, order, shape, who } = btn.dataset;
      const piece = this._piece();
      if (plan === 'formation') this.commit((s) => GameState.setArmyFormation(s, this.armies[0].id, formation));
      else if (plan === 'reset') this.commit((s) => {
        for (const army of this.armies) GameState.clearBattlePlaces(s, army.id);
        return { ok: true };
      });
      else if (plan === 'pick') this.pick(who);
      else if (plan === 'order') this.commit((s) => GameState.setSquadOrder(s, piece.army.id, piece.who, order));
      else if (plan === 'shape') this._setShape(piece, shape);
      else if (plan === 'split') this._split(piece, Number(root.querySelector('.split-range')?.value) || 1);
      else if (plan === 'rejoin') this.commit((s) => GameState.mergeSquadGroups(s, piece.army.id, piece.unit.id));
    });
    const near = (e) => {
      if (this.renderer.deploy) this.renderer.deploy.near = e.type === 'pointerleave' ? null : e.target.closest('.plan-pick')?.dataset.who;
    };
    root.addEventListener('pointerover', near);
    root.addEventListener('pointerleave', near);
    root.addEventListener('keydown', (e) => {
      const row = e.target.closest?.('.plan-pick');
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!row || !step) return;
      e.preventDefault();
      e.stopPropagation();
      this.pick(row.dataset.who);
      const piece = this._piece();
      const [at, other] = this._wingsOf(piece).map((w) => this._placeOf(w));
      const ahead = this.side === 'attacker' ? step[0] : -step[0];
      const to = { x: at.x + ahead * STEP.x, y: at.y + step[1] * STEP.y };
      // Two wings become two groups, so moving one leaves the other where it stands.
      this.commit((s) => (other
        ? GameState.splitSquadGroup(s, piece.army.id, piece.who, Math.floor(piece.count / 2), [to, other])
        : GameState.setBattlePlace(s, piece.army.id, piece.who, to)));
      root.querySelector('.plan-pick.is-on')?.focus();
    });
  }

  // -------------------------------------------------------------------------
  // Changes to the plan
  // -------------------------------------------------------------------------

  _piece() {
    return this.pieces.find((p) => p.id === this.picked) || null;
  }

  _unitsOf(piece) {
    return this.renderer.deployUnits(piece.id);
  }

  _placeOf(units) {
    return GameState.placeFromTiles(units, this.side, this.replay[this.side].zone);
  }

  /** Riders with no plan yet wait half on each wing; those halves, or the whole group as one. */
  _wingsOf(piece) {
    const units = this._unitsOf(piece);
    const mid = this.replay[this.side].zone.midY;
    const wings = !piece.place && ['cavalry', 'flyer'].includes(piece.unit.role)
      ? [units.filter((u) => u.ty <= mid), units.filter((u) => u.ty > mid)].filter((w) => w.length) : [];
    return wings.length === 2 ? wings : [units];
  }

  _drop(id, moved, all) {
    const piece = this.pieces.find((p) => p.id === id);
    const at = this._placeOf(moved);
    if (moved.length === all.length) {
      this.commit((s) => GameState.setBattlePlace(s, piece.army.id, piece.who, at));
      return;
    }
    const rest = this._placeOf(all.filter((u) => !moved.includes(u)));
    this._splitInto(piece, piece.count * moved.length / all.length, [rest, at]);
  }

  _splitInto(piece, count, places) {
    const { army } = piece;
    this.commit((s) => {
      const made = GameState.splitSquadGroup(s, army.id, piece.who, count, places);
      if (made.ok) this.picked = `${army.id}|${made.key}`;
      return made;
    });
  }

  _split(piece, count) {
    const wings = this._wingsOf(piece);
    if (wings.length === 2) {
      this._splitInto(piece, count, wings.map((w) => this._placeOf(w)));
      return;
    }
    // The two halves stand side by side where the group stood.
    const [units] = wings;
    const { breadth } = this.replay[this.side].zone;
    const rows = units.map((u) => u.ty);
    const squares = new Set(units.map((u) => `${u.tx},${u.ty}`)).size;
    const wide = (n) => Math.max(...shapeRanks(this._shapeOf(piece), Math.max(1, Math.round(n))));
    const pitch = Math.max(1, (Math.max(...rows) - Math.min(...rows) + 1) / wide(squares));
    const share = count / piece.count;
    const [a, b] = [wide(squares * (1 - share)) * pitch, wide(squares * share) * pitch];
    const gap = 2, at = this._placeOf(units), all = (a + b + gap) / breadth;
    const top = Math.min(1 - all / 2, Math.max(all / 2, at.y)) - all / 2;
    this._splitInto(piece, count, [
      { x: at.x, y: clamp01(top + a / 2 / breadth) },
      { x: at.x, y: clamp01(top + (a + gap + b / 2) / breadth) },
    ]);
  }

  _setShape(piece, shape) {
    const wings = this._wingsOf(piece).map((w) => this._placeOf(w));
    const { id } = piece.army;
    this.commit((s) => {
      if (wings.length === 2 && piece.count > 1) {
        const made = GameState.splitSquadGroup(s, id, piece.who, Math.floor(piece.count / 2), wings);
        GameState.setSquadShape(s, id, made.key, shape);
        return GameState.setSquadShape(s, id, piece.who, shape);
      }
      return GameState.setSquadShape(s, id, piece.who, shape, wings[0]);
    });
  }

  _setDoctrine(piece, doctrine, script) {
    this.commit((s) => GameState.setCommanderDoctrine(s, piece.army.id, doctrine, script, null, piece.sub ?? -1));
  }

  // -------------------------------------------------------------------------
  // Panel
  // -------------------------------------------------------------------------

  /** Everything that can be placed: the commander, attached leaders and each group of troops. */
  _piecesOf(army) {
    const pieces = [];
    const add = (who, unit, name, rest) => unit && pieces.push({ id: `${army.id}|${who}`, who, army, unit, name, count: 1, ...rest });
    if (!GameState.isLeaderless(army)) {
      const lead = getUnitDef(army.commanderUnitId);
      add('cmd', lead, army.name || lead?.name, { leader: true, mind: army, place: army.place });
    }
    (army.subCommanders || []).forEach((sub, i) => {
      const unit = getUnitDef(sub.unitId);
      add(`sub:${i}`, unit, sub.name || unit?.name, { leader: true, mind: sub, sub: i, place: sub.place });
    });
    for (const g of getBattleGroups(army)) {
      const unit = getUnitDef(g.unitId);
      const splits = splitKeys(army, g.unitId);
      const mark = splits.length ? ` ${String.fromCharCode(65 + splits.indexOf(g.key) + 1)}` : '';
      add(g.key, unit, `${unit?.name}${mark}`, { count: g.count, place: g.place, shape: g.shape, order: g.order, splits: splits.length });
    }
    return pieces;
  }

  _shapeOf(piece) {
    return piece.shape || defaultShape(piece.army.formation, piece.unit);
  }

  /** The rounds a leader will follow; a script kept from before only counts while it is switched on. */
  _script(piece) {
    return this._doctrineOf(piece) === 'custom' ? piece.mind.customScript || [] : [];
  }

  _doctrineOf(piece) {
    return piece.mind.doctrine || piece.army.doctrine || 'balanced';
  }

  _splitText(count) {
    const { count: total } = this._piece();
    return `${total - count} and ${count}`;
  }

  _draw() {
    const list = this.root.querySelector('.plan-picks');
    const top = list?.scrollTop || 0;
    const piece = this._piece();
    const formation = this.armies[0]?.formation || 'line';
    const leaderless = this.armies.every((a) => GameState.isLeaderless(a));
    const planned = this.pieces.some((p) => p.place || p.splits);
    this.root.innerHTML = `
      <h4 class="plan-title">Whole army</h4>
      <div class="plan-formation" role="group" aria-label="Formation">
        ${FORMATIONS.filter(([f]) => !leaderless || f !== 'guard_cmd').map(([f, label, title]) => `
          <button class="shape-pick${formation === f ? ' is-on' : ''}" aria-pressed="${formation === f}" data-plan="formation"
            data-formation="${f}" type="button" title="${escapeHtml(title)}">${FORMATION_GLYPHS[f]}<span>${label}</span></button>`).join('')}
      </div>
      <div class="plan-picks muster-scroll">
        ${this.armies.map((army) => `
          ${this.armies.length > 1 ? `<h4 class="plan-host">${escapeHtml(army.name || 'Host')}</h4>` : ''}
          ${this.pieces.filter((p) => p.army === army).map((p) => this._pickHtml(p)).join('')}`).join('')}
      </div>
      ${piece ? `<div class="plan-orders muster-scroll"><h4>${escapeHtml(piece.name)}</h4>${piece.leader ? this._leaderHtml(piece) : this._groupHtml(piece)}</div>` : ''}
      <button class="btn btn-sm btn-line plan-reset" data-plan="reset" type="button"${planned ? '' : ' disabled'}>Reset groups and places</button>`;
    this.root.querySelector('.plan-picks').scrollTop = top;
  }

  _pickHtml(p) {
    const note = p.order && p.order !== 'attack' ? SQUAD_ORDER_LABELS[p.order][0] : '';
    return `
      <button class="plan-pick${p.id === this.picked ? ' is-on' : ''}" data-plan="pick" data-who="${escapeHtml(p.id)}"
        data-inspect="${escapeHtml(p.unit.id)}"${itemsAttr(p.mind?.items)} aria-pressed="${p.id === this.picked}" type="button">
        <span class="plan-pick-art"><img src="${unitArt(p.unit, this.faction)}" alt="" draggable="false" />${unitMark(p.unit)}</span>
        <span>${escapeHtml(p.name)}</span><small>${note}</small><span class="num">${p.leader ? '' : p.count}</span>
      </button>`;
  }

  _groupHtml(piece) {
    const shape = this._shapeOf(piece), order = piece.order || 'attack';
    const half = Math.floor(piece.count / 2);
    return `
      <div class="plan-shapes" role="group" aria-label="Shape">
        ${GROUP_SHAPES.map((s) => `
          <button class="shape-pick${shape === s ? ' is-on' : ''}" aria-pressed="${shape === s}" data-plan="shape" data-shape="${s}"
            type="button" title="${SHAPE_LABELS[s][1]}">${shapeGlyph(s)}<span>${SHAPE_LABELS[s][0]}</span></button>`).join('')}
      </div>
      <div class="seg-row" role="group" aria-label="Orders">
        ${GameState.SQUAD_ORDERS.map((o) => `
          <button class="seg-btn${order === o ? ' active' : ''}" aria-pressed="${order === o}" data-plan="order" data-order="${o}"
            type="button" title="${SQUAD_ORDER_LABELS[o][1]}">${SQUAD_ORDER_LABELS[o][0]}</button>`).join('')}
      </div>
      <p class="tile-note">${SQUAD_ORDER_LABELS[order][1]}.</p>
      ${piece.count > 1 ? `
        <div class="plan-split">
          <label>Split into <strong class="split-count num">${this._splitText(half)}</strong>
            <input class="split-range" type="range" min="1" max="${piece.count - 1}" value="${half}" aria-label="Soldiers in the new group" /></label>
          <button class="btn btn-sm btn-line" data-plan="split" type="button">Split</button>
        </div>` : ''}
      ${piece.splits ? `<button class="btn btn-sm btn-line" data-plan="rejoin" type="button">Rejoin all ${escapeHtml(getUnitDef(groupUnitId(piece.who)).name)} groups</button>` : ''}`;
  }

  _leaderHtml(piece) {
    if (!isMage(piece.unit)) return '<p class="tile-note">Leads from where you place them.</p>';
    const name = escapeHtml(piece.name), doctrine = this._doctrineOf(piece);
    const spells = GameState.getAvailableSpellsForArmy(this.state, {
      nationId: piece.army.nationId,
      commanderUnitId: piece.unit.id,
      items: piece.mind.items,
    }).sort((a, b) => a.name.localeCompare(b.name));
    const chosen = this._script(piece);
    const gems = (sp) => (sp.gemCost ? ` (${sp.gemCost} ${escapeHtml(MAGIC_PATHS[sp.path].name)})` : '');
    return `
      <select class="doctrine-pick" aria-label="How ${name} uses magic">
        ${DOCTRINES.map(([d, label]) => `<option value="${d}"${d === doctrine ? ' selected' : ''}>${label}</option>`).join('')}
      </select>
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

/** The planner on the recruit screen: one army on an empty field. */
export class BattlePlan {
  /** @param {(name: string, ...args) => any} call runs one of the HUD callbacks */
  constructor(root, call) {
    this.root = root;
    this.call = call;
  }

  render(state, army, faction) {
    if (!this.view) {
      this.renderer = new BattleRenderer(this.root.querySelector('canvas'), {});
      this.view = new Deployment(this.root.querySelector('.plan-side'), this.renderer, (edit) => this.call('onEditPlan', edit));
    }
    this.view.show(state, [army], faction, GameState.previewDeployment(state, army.id));
  }

  /** Stops drawing the field while it is not on screen. */
  release() {
    if (this.renderer?.replay) this.renderer.loadReplay(null);
  }
}
