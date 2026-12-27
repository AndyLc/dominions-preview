// The unit card: everything about one unit, with an explanation behind every figure on it.
// The same card is used on the map, over the recruiting screen and for enemies.
import * as GameState from '../engine/gameState.js';
import { getArms } from '../data/arms.js';
import { MAGIC_PATHS } from '../data/constants.js';
import { getUnitDef } from '../data/units.js';
import { icon, pathIcon } from './icons.js';
import { bannerOf, cost, escapeHtml, unitArt } from './format.js';

const HOVER_REST_MS = 90;

const DAMAGE = {
  slash: 'Slashing: a quarter more damage once it is through the armour.',
  pierce: 'Piercing: ignores part of the armour it meets.',
  blunt: 'Blunt: a quarter more damage on a blow to the head.',
  fire: 'Fire damage, reduced by fire resistance.',
  cold: 'Cold damage, reduced by cold resistance.',
  shock: 'Lightning damage, reduced by shock resistance.',
  poison: 'Poison damage, reduced by poison resistance.',
  magic: 'Pure magic damage.',
};

const TRAITS = {
  flying: ['Flying', 'Crosses rivers and peaks, ignores ground effects in battle and can strike behind the enemy line.'],
  amphibious: ['Amphibious', 'Crosses rivers and water. The whole host must be able to.'],
  mountaineer: ['Mountaineer', 'Crosses high peaks. The whole host must be able to.'],
  stealth: ['Stealthy', 'A host made up only of stealthy units sneaks at full speed.'],
  sacred: ['Sacred', 'Receives your god’s blessing in battle.'],
  undead: ['Undead', 'Leaves no corpse. Holy weapons and light hurt it more.'],
  demon: ['Demon', 'Holy weapons and light hurt it more. Leaves no corpse.'],
  mindless: ['Mindless', 'Feels no fear and never routs. Undead of this kind crumble once their leaders are gone.'],
  ethereal: ['Ethereal', 'Three in four blows without magic pass straight through.'],
  glamour: ['Glamour', 'Two in five blows strike an image instead.'],
  fear: ['Fear', 'Nearby enemy squads lose morale every round.'],
  awe: ['Awe', 'Attackers must pass a morale test before each blow, or lose it.'],
  regen: ['Regeneration', 'Heals a tenth of its hit points every round.'],
  berserk: ['Berserker', 'Goes berserk once wounded, and fights on harder than before.'],
  trample: ['Trample', 'Crushes smaller enemies around its target.'],
  life_drain: ['Life drain', 'Heals a third of the damage it deals.'],
  siege: ['Siege expert', 'Breaks down walls about five times as fast as an ordinary soldier.'],
  fire_res: ['Fire resistance', 'Takes about half damage from fire.'],
  cold_res: ['Cold resistance', 'Takes about half damage from cold.'],
  shock_res: ['Shock resistance', 'Takes about half damage from lightning.'],
  poison_res: ['Poison resistance', 'Takes about a third of the damage from poison.'],
};

const ROLES = { flyer: 'Flyer', archer: 'Archers', pike: 'Spears', infantry: 'Infantry', cavalry: 'Cavalry', siege: 'Siege engine', monster: 'Monster', mage: 'Mage', priest: 'Priest' };

const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const signed = (n) => `${n > 0 ? '+' : ''}${n}`;
const tip = (title, text) => `data-uc-tip="${escapeHtml(text)}" data-uc-title="${escapeHtml(title)}"`;
/** Skin or hide lies under worn armour, and the two add up to a little less than their sum. */
const layered = (hide, worn) => Math.round(hide + worn - (hide * worn) / 40);

/** Runs like cavalry, but nobody is riding it. */
const isBeast = (unit) => {
  const { body, natural } = getArms(unit);
  return Boolean(natural) && !body;
};

export function unitKind(unit) {
  if (unit.isPretender) return 'Pretender god';
  if (unit.isCommander) return unit.paths && Object.values(unit.paths).some(Boolean) ? 'Mage commander' : 'Commander';
  if (unit.role === 'cavalry' && isBeast(unit)) return 'Beast';
  return ROLES[unit.role] || cap(unit.role || 'Soldier');
}

function trainsIn(unit) {
  const turns = GameState.getTrainTurns(unit);
  if (!turns) return 'Joins at once, free to march this turn';
  return turns === 1 ? 'Ready next turn' : `Takes ${turns} turns to train`;
}

/** Every weapon the unit fights with, the main one first. */
function weaponsOf(unit, arms) {
  const main = { ...(unit.weapon || { name: 'Fists', dmg: 0, type: 'blunt', length: 0 }) };
  const shoots = (main.range || 0) > 0;
  return [
    { ...main, use: shoots ? 'Fires from a distance.' : 'Main weapon.' },
    ...(arms.sidearm ? [{ ...arms.sidearm, use: 'Drawn when the enemy closes in.' }] : []),
    ...arms.extras.map((w) => ({ ...w, use: 'Strikes once a round after the main weapon.' })),
  ];
}

function weaponRow(unit, w, focus) {
  const shoots = (w.range || 0) > 0;
  const total = (w.dmg || 0) + (shoots ? 0 : unit.str || 10);
  const attacks = w.attacks || 1;
  const facts = [
    w.use,
    shoots ? `Damage ${total}; strength does not add to it.` : `Damage ${total}: strength ${unit.str || 10} and ${w.dmg || 0} from the weapon.`,
    DAMAGE[w.type] || '',
    w.an ? 'Ignores armour altogether.' : w.ap ? 'Armour counts for half.' : '',
    w.magic ? 'Counts as magic, so it harms ethereal foes.' : '',
    attacks > 1 ? `${attacks} attacks each round.` : '',
    shoots ? `Range ${w.range}${w.ammo ? `, ${w.ammo} shots` : ''}.` : `Length ${w.length ?? 0}. The longer weapon can hold off an attacker with a shorter one.`,
    (w.reload || 0) > 1 ? `Fires every ${w.reload} rounds.` : '',
    w.precMod ? `${signed(w.precMod)} precision.` : '',
    w.aoe ? `Strikes an area of ${w.aoe}.` : '',
  ].filter(Boolean).join(' ');
  const flags = [w.an ? 'ignores armour' : w.ap ? 'pierces armour' : '', w.magic ? 'magic' : ''].filter(Boolean);
  return `
    <li class="uc-row" ${tip(w.name, facts)}${focus}>
      <span class="uc-row-icon">${icon(shoots ? 'target' : 'sword', 13)}</span>
      <span class="uc-row-name">${escapeHtml(w.name)}${flags.length ? `<small>${flags.join(', ')}</small>` : ''}</span>
      <span class="uc-row-figs num">
        <span class="uc-fig-type">${cap(w.type || 'slash')}</span>
        <span>${shoots ? `Range ${w.range}` : `Length ${w.length ?? 0}`}</span>
        <b>${total}${attacks > 1 ? `<i>×${attacks}</i>` : ''}</b>
      </span>
    </li>`;
}

function armourRows(unit, arms, focus) {
  const row = (glyph, piece, where, figs, text) => piece ? `
    <li class="uc-row" ${tip(piece.name, text)}${focus}>
      <span class="uc-row-icon">${icon(glyph, 13)}</span>
      <span class="uc-row-name">${escapeHtml(piece.name)}</span>
      <span class="uc-row-figs num"><span class="uc-fig-type">${where}</span>${figs}</span>
    </li>` : '';
  const { head, body, natural, shield } = arms;
  return [
    row('helmet', head, 'Head', `<b>${head?.prot}</b>`, `Protects the head for ${head?.prot}. One blow in ten lands there; long weapons and tall enemies reach it more often.`),
    row('cuirass', body, 'Body', `<b>${body?.prot}</b>`, `Protects the chest, arms and legs for ${body?.prot}.`),
    row('leaf', natural, 'Hide', `<b>${natural?.prot}</b>`, `Natural protection of ${natural?.prot} over the whole body, under anything it wears.`),
    row('shield', shield, 'Shield', `<span>Parry ${shield?.parry ?? 3}</span><b>${shield?.prot ?? 12}</b>`,
      `Adds ${shield?.parry ?? 3} to defence in melee and twice that against missiles. A blow caught on the shield meets ${shield?.prot ?? 12} more protection. Heavy blows can break it.`),
  ].join('');
}

function statCells(unit, arms) {
  const hide = arms.natural?.prot || 0;
  const body = layered(hide, arms.body?.prot || 0);
  const head = layered(hide, arms.head?.prot || 0);
  const parry = arms.shield?.parry || 0;
  const steps = GameState.getUnitSteps(unit);
  const brave = (unit.morale ?? 10) >= 40;
  return [
    ['HP', unit.hp, 'Hit points', 'Damage it can take before it dies.'],
    ['Prot', unit.prot ?? 0, 'Protection', `Taken off the damage of every blow. Body ${body}, head ${head}.`],
    ['Def', (unit.def ?? 10) + parry, 'Defence', `Skill at avoiding melee blows${parry ? `: ${unit.def ?? 10} and ${parry} from the shield` : ''}. Falls by 1 for each extra attacker and with fatigue.`],
    ['MR', unit.mr ?? 10, 'Magic resistance', 'Resists hostile spells. Ordinary folk have 10.'],
    ['Str', unit.str ?? 10, 'Strength', 'Added to the damage of every melee weapon.'],
    ['Att', unit.att ?? 10, 'Attack', 'Skill at landing melee blows, set against the enemy’s defence.'],
    ['Prec', unit.prec ?? 10, 'Precision', 'Skill with missiles and aimed spells.'],
    ['Morale', brave ? '–' : unit.morale ?? 10, 'Morale', brave ? 'Knows no fear and never routs.' : 'Courage. Squads with low morale break and run sooner.'],
    ['Enc', unit.enc ?? 2, 'Encumbrance', 'Fatigue gained with every attack. Tired units hit and guard worse, and at 100 they collapse.'],
    ['Speed', unit.ap ?? 10, 'Combat speed', 'How far it moves in a round of battle.'],
    ['Steps', steps, 'Map movement', `Tiles of open ground it can cross in a turn. A host moves at the pace of its slowest unit.`],
    ['Size', unit.size ?? 2, 'Size', 'A man is 2. Large units take more room in the line, so fewer of them fight side by side.'],
  ];
}

function traitsOf(unit) {
  const ids = new Set(unit.traits || []);
  if (unit.isSacred) ids.add('sacred');
  return [...ids].filter((id) => TRAITS[id]).map((id) => TRAITS[id]);
}

/**
 * `banner` colours the figure for units that are not the player's: a faction or a people's colour.
 * `pinned` adds a close button and lets the keyboard reach each figure.
 */
export function unitCardHtml(state, uid, { recruiting = false, banner = null, pinned = false } = {}) {
  const player = state?.nations?.[state.playerNationId];
  const u = uid ? getUnitDef(uid) : null;
  if (!u || !player) return '';
  const arms = getArms(u);
  const focus = pinned ? ' tabindex="0"' : '';
  const own = u.factionId === player.factionId;
  const price = recruiting ? GameState.getUnitRecruitCost(state, player.id, u.id, 1) : null;
  const paths = Object.entries(u.paths || {}).filter(([, level]) => level > 0);
  const traits = traitsOf(u);
  const upkeep = recruiting || own ? GameState.getUnitUpkeep(u, 1) : 0;

  return `
    <header class="uc-head">
      <img class="uc-art" src="${unitArt(u, banner)}" alt="" />
      <div class="uc-id">
        <h3>${escapeHtml(u.name)}</h3>
        <p>${escapeHtml(unitKind(u))}${upkeep ? `, <span class="num">${upkeep}</span> gold upkeep` : ''}</p>
        ${price ? `<p class="uc-price num">${cost('gold', price.gold)}${price.iron ? cost('iron', price.iron) : ''}${price.unique ? `<span class="cost">${price.unique} ${escapeHtml(player.uniqueResource?.name || '')}</span>` : ''}
          <span class="uc-when">${trainsIn(u)}</span></p>` : ''}
      </div>
      ${pinned ? `<button class="uc-close" data-uc-close type="button" aria-label="Close the card of ${escapeHtml(u.name)}">${icon('close', 13)}</button>` : ''}
    </header>
    ${u.desc ? `<p class="uc-desc">${escapeHtml(u.desc)}</p>` : ''}
    <ul class="uc-stats num">
      ${statCells(u, arms).map(([label, value, title, text]) => `<li ${tip(title, text)}${focus}><span>${label}</span><b>${value}</b></li>`).join('')}
    </ul>
    <ul class="uc-gear" aria-label="Weapons">${weaponsOf(u, arms).map((w) => weaponRow(u, w, focus)).join('')}</ul>
    ${arms.head || arms.body || arms.natural || arms.shield ? `<ul class="uc-gear" aria-label="Armour">${armourRows(u, arms, focus)}</ul>` : ''}
    ${paths.length || traits.length ? `<ul class="uc-traits">
      ${paths.map(([p, level]) => `<li class="uc-path num" ${tip(`${MAGIC_PATHS[p]?.name || p} magic, level ${level}`, 'Casts spells of this path up to its level. Gems can raise it for a battle.')}${focus}>${pathIcon(p, 13)}${level}</li>`).join('')}
      ${traits.map(([name, text]) => `<li ${tip(name, text)}${focus}>${name}</li>`).join('')}
    </ul>` : ''}`;
}

/** What an element with `data-inspect` asks its card to show. */
export const cardFor = (el) => ({
  recruiting: Boolean(el.dataset.orderUnit) || el.dataset.action === 'open-muster',
  banner: bannerOf(el.dataset.banner),
});

/** Units inside `root` show their card on hover and keyboard focus, and pin it on a click. */
export function inspectInto(root, slot) {
  const over = (e) => {
    const el = e.target.closest?.('[data-inspect]');
    if (el) slot.hover(el.dataset.inspect, cardFor(el));
    else slot.leave();
  };
  root.addEventListener('pointerover', over);
  root.addEventListener('pointerleave', () => slot.leave());
  root.addEventListener('focusin', (e) => {
    if (e.target.matches(':focus-visible')) over(e);
  });
  root.addEventListener('focusout', () => slot.leave());
  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-inspect]');
    if (el && !el.dataset.action) slot.pin(el.dataset.inspect, cardFor(el));
  });
}

// ---------------------------------------------------------------------------
// Explanations
// ---------------------------------------------------------------------------

let tipEl = null;

function showTip(target) {
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'uc-tip';
    tipEl.setAttribute('role', 'tooltip');
    tipEl.id = 'uc-tip';
    document.body.append(tipEl);
  }
  tipEl.innerHTML = `<strong>${escapeHtml(target.dataset.ucTitle)}</strong>${escapeHtml(target.dataset.ucTip)}`;
  tipEl.classList.add('is-on');
  target.setAttribute('aria-describedby', 'uc-tip');
  const card = (target.closest('.unit-card') || target).getBoundingClientRect();
  const row = target.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = tipEl;
  // Beside the card, toward the middle of the screen, so it covers neither the card nor the panel it came from.
  const right = card.left + card.right < innerWidth && card.right + 8 + w <= innerWidth;
  tipEl.style.left = `${Math.max(8, right ? card.right + 8 : card.left - 8 - w)}px`;
  tipEl.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, row.top + row.height / 2 - h / 2))}px`;
}

const hideTip = () => tipEl?.classList.remove('is-on');

/**
 * A place on screen that holds one unit card. Hovering a unit shows its card for as long as the
 * pointer stays; pinning keeps the card so its figures can be read one by one.
 */
export class UnitCardSlot {
  /** `sticky` leaves the last card up when the pointer moves away. */
  constructor(el, getState, { sticky = false } = {}) {
    this.el = el;
    this.getState = getState;
    this.sticky = sticky;
    this.pinned = null;
    this.shown = null;
    this.timer = 0;
    el.classList.add('unit-card');
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-uc-close]')) this.clear();
    });
    for (const [on, off] of [['pointerover', 'pointerout'], ['focusin', 'focusout']]) {
      el.addEventListener(on, (e) => {
        const target = e.target.closest?.('[data-uc-tip]');
        if (target) showTip(target);
        else hideTip();
      });
      el.addEventListener(off, hideTip);
    }
  }

  /** The first card opens at once; passing over other units on the way elsewhere does not flick through them. */
  hover(unitId, opts = {}) {
    if (!getUnitDef(unitId)) return;
    clearTimeout(this.timer);
    const card = { unitId, ...opts };
    if (this.shown) this.timer = setTimeout(() => this._paint(card), HOVER_REST_MS);
    else this._paint(card);
  }

  leave() {
    clearTimeout(this.timer);
    if (!this.shown || (this.sticky && !this.pinned)) return;
    this.timer = setTimeout(() => this._paint(this.pinned), HOVER_REST_MS);
  }

  /** Pinning the same unit again lets go of it. */
  pin(unitId, opts = {}, { toggle = true } = {}) {
    if (!getUnitDef(unitId)) return;
    clearTimeout(this.timer);
    const same = this.pinned?.unitId === unitId;
    if (same && toggle) {
      this.pinned = null;
      this._paint(this.shown);
      return;
    }
    this.pinned = { unitId, ...opts };
    this._paint(this.pinned);
  }

  clear() {
    clearTimeout(this.timer);
    const had = Boolean(this.pinned);
    this.pinned = null;
    this._paint(this.sticky ? this.shown : null);
    return had;
  }

  /** Empties the place, for a new tile. */
  reset() {
    clearTimeout(this.timer);
    this.pinned = null;
    this._paint(null);
  }

  /** Costs can change while the card is up. */
  refresh() {
    if (this.shown) this._paint(this.shown, true);
  }

  _paint(card, force = false) {
    const pinned = Boolean(card && this.pinned?.unitId === card.unitId);
    const key = card ? `${card.unitId}|${Boolean(card.recruiting)}|${JSON.stringify(card.banner?.id ?? card.banner ?? null)}|${pinned}` : '';
    this.shown = card;
    this.el.classList.toggle('hidden', !card);
    this.el.classList.toggle('is-pinned', pinned);
    if (key === this.key && !force) return;
    const html = card ? unitCardHtml(this.getState(), card.unitId, { ...card, pinned }) : '';
    if (html === this.html) return;
    hideTip();
    this.key = key;
    this.html = html;
    this.el.innerHTML = html;
  }
}
