// The unit card: everything about one unit, with an explanation behind every figure on it.
// The same card is used on the map, over the recruiting screen and for enemies.
import * as GameState from '../engine/gameState.js';
import { getArms } from '../data/arms.js';
import { MAGIC_PATHS, RESEARCH_PLACES } from '../data/constants.js';
import { getUnitLore, isUnitLocked, LORE } from '../data/discoveries.js';
import { equip } from '../data/equip.js';
import { studyRate } from '../engine/research.js';
import { bonusOf, HEROICS, STAR_XP, starsOf, WOUNDS } from '../engine/veterans.js';
import { getUnitDef } from '../data/units.js';
import { icon, pathIcon } from './icons.js';
import { bannerOf, cost, escapeHtml, unitArt } from './format.js';

const HOVER_REST_MS = 90;
const TIP_WIDTH = 260;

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

function trainsIn(turns) {
  if (!turns) return '';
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
    ...(arms.offhand ? [{ ...arms.offhand, use: 'Held in the other hand. Strikes after the main weapon.' }] : []),
  ];
}

/** How a figure stands against what it was before the fight. */
function shift(now, before) {
  const by = Math.round(now - before);
  return Number.isFinite(by) && by ? `<em class="${by > 0 ? 'is-up' : 'is-down'}">${signed(by)}</em>` : '';
}

const strikeOf = (unit, w) => Math.round((w.dmg || 0) + ((w.range || 0) > 0 ? 0 : unit.str ?? 10));

/** `was` is what the same weapon did before the fight, `state` how a shooter stands right now. */
function weaponRow(unit, w, focus, was, state) {
  const shoots = (w.range || 0) > 0;
  const total = strikeOf(unit, w);
  const attacks = w.attacks || 1;
  const facts = [
    w.use,
    shoots ? `Damage ${total}; strength does not add to it.` : `Damage ${total}: strength ${unit.str ?? 10} and ${w.dmg || 0} from the weapon.`,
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
      <span class="uc-row-name">${escapeHtml(w.name)}${flags.length ? `<small>${flags.join(', ')}</small>` : ''}${state ? `<small class="num">${escapeHtml(state)}</small>` : ''}</span>
      <span class="uc-row-figs num">
        <span class="uc-fig-type">${cap(w.type || 'slash')}</span>
        <span>${shoots ? `Range ${w.range}` : `Length ${w.length ?? 0}`}</span>
        <b>${total}${attacks > 1 ? `<i>×${attacks}</i>` : ''}${was == null ? '' : shift(total, was)}</b>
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
  // The map goes by the unit itself, whatever it carries.
  const steps = GameState.getUnitSteps(getUnitDef(unit.id) || unit);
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
    ['Speed', unit.ap ?? 11, 'Combat speed', 'How far it moves in a round of battle.'],
    ['Steps', steps, 'Map movement', `Tiles of open ground it can cross in a turn. A host moves at the pace of its slowest unit.`],
    ['Size', unit.size ?? 2, 'Size', 'A man is 2. Large units take more room in the line, so fewer of them fight side by side.'],
  ];
}

/** The traits of a unit as [name, meaning]. */
function traitsOf(unit) {
  const ids = new Set(unit.traits || []);
  if (unit.isSacred) ids.add('sacred');
  return [...ids].filter((id) => TRAITS[id]).map((id) => TRAITS[id]);
}

/** What sets this unit apart, how fast it can be raised first. Each tag is [name, meaning, class]. */
function tagsOf(unit, recruiting) {
  const turns = GameState.getTrainTurns(unit);
  return [
    ...(turns ? [] : [['Same-turn recruit', 'Joins the moment you recruit it and can march and fight this turn.', 'uc-now']]),
    ...(turns > 1 && !recruiting ? [[`${turns} turns to train`, 'Leaves the castle that many turns after it is paid for.']] : []),
    ...(unit.isCommander && GameState.getCommanderProfile({ commanderUnitId: unit.id }).isPriest
      ? [['Priest', 'Can preach your dominion, sanctify a host and raise shrines for less.']] : []),
    ...traitsOf(unit),
  ];
}

const BONUS_NAMES = { att: 'attack', def: 'defence', prec: 'precision', morale: 'morale', str: 'strength', hp: 'hit points', mr: 'magic resistance', enc: 'encumbrance' };
const starLabel = (n) => `${n} star${n > 1 ? 's' : ''}`;

/** The figures of a fighter who has lived through some fights. */
function seasoned(unit, who) {
  const out = { ...unit };
  for (const [key, v] of Object.entries(bonusOf(who))) {
    if (key !== 'morale' || (unit.morale || 0) < 40) out[key] = Math.max(0, (unit[key] || 0) + v);
  }
  return out;
}

function veteranTags({ xp, heroic, wounds = [] }) {
  const stars = starsOf(xp);
  const gains = Object.entries(bonusOf({ xp })).map(([key, v]) => `${v > 0 ? '+' : '−'}${Math.abs(v)} ${BONUS_NAMES[key]}`).join(', ');
  return [
    ...(xp && !stars ? [[`${xp} experience`, `The first star comes at ${STAR_XP[0]}. Troops learn a little every turn and more in battle.`, '']] : []),
    ...(stars ? [[`${starLabel(stars)}`, `${xp} experience: ${gains}. Troops learn a little every turn and more in battle. New recruits lower the average.`, 'uc-star']] : []),
    ...(HEROICS[heroic] ? [[HEROICS[heroic].name, `Hall of Fame. ${HEROICS[heroic].desc}`, 'uc-star']] : []),
    ...wounds.map((id) => [WOUNDS[id].name, `${WOUNDS[id].desc} An old wound. Time spent at a castle may heal it.`, 'uc-need']),
  ];
}

const tagHtml = ([name, text, cls], focus) => `<li${cls ? ` class="${cls}"` : ''} ${tip(name, text)}${focus}>${escapeHtml(name)}</li>`;
const itemHtml = ({ name, desc }, focus) => `<li class="uc-item" ${tip(name, desc)}${focus}>${icon('gem', 11)}${escapeHtml(name)}</li>`;
const pathHtml = (p, level, focus, was = level) => `<li class="uc-path num" ${tip(`${MAGIC_PATHS[p]?.name || p} magic, level ${level}`, 'Casts spells of this element up to its level. Gems can raise it for a battle.')}${focus}><span style="color:${MAGIC_PATHS[p]?.color}">${pathIcon(p, 13)}</span>${level}${shift(level, was)}</li>`;

/**
 * Figures, weapons and armour. `before` is `{ unit, arms }` from ahead of the fight, to show what has changed;
 * `skip` leaves out figures by label, `more` adds [label, value, title, meaning], `shooting` is how a shooter stands.
 */
function figuresHtml(unit, arms, { focus = '', before = null, skip = [], more = [], shooting = '' } = {}) {
  const was = before && new Map(statCells(before.unit, before.arms).map(([label, value]) => [label, value]));
  const cells = [...statCells(unit, arms).filter(([label]) => !skip.includes(label)), ...more];
  const weapons = weaponsOf(unit, arms);
  return `
    <ul class="uc-stats num">
      ${cells.map(([label, value, title, text]) => `<li ${tip(title, text)}${focus}><span>${label}</span><b>${value}${was?.has(label) ? shift(value, was.get(label)) : ''}</b></li>`).join('')}
    </ul>
    <ul class="uc-gear" aria-label="Weapons">${weapons.map((w, i) =>
      weaponRow(unit, w, focus, !i && before ? strikeOf(before.unit, before.unit.weapon || w) : null, i ? '' : shooting)).join('')}</ul>
    ${arms.head || arms.body || arms.natural || arms.shield ? `<ul class="uc-gear" aria-label="Armour">${armourRows(unit, arms, focus)}</ul>` : ''}`;
}

/** The body of the card for a fighter in the middle of a battle. `boost` is what a communion adds to its magic. */
export function fighterHtml({ unit, arms, before, items = [], boost = 0, resists = [], more = [], shooting = '' }) {
  const paths = Object.entries(unit.paths || {}).filter(([, level]) => level > 0);
  const tags = [
    ...paths.map(([p, level]) => pathHtml(p, level + boost, '', before.unit.paths?.[p] || 0)),
    ...[...traitsOf(unit), ...resists].map((t) => tagHtml(t, '')),
    ...items.map((it) => itemHtml(it, '')),
  ].join('');
  return `${tags ? `<ul class="uc-traits" aria-label="Attributes">${tags}</ul>` : ''}
    ${figuresHtml(unit, arms, { before, more, shooting, skip: ['HP', 'Steps'] })}`;
}

/**
 * `banner` colours the figure for units that are not the player's: a faction or a people's colour.
 * `when` says how far along this very order is, for units already in the queue.
 * `items` is what a commander carries, and counts in every figure.
 * `pinned` adds a close button and lets the keyboard reach each figure.
 */
function unitCardHtml(state, uid, { recruiting = false, when = '', banner = null, items = null, xp = 0, heroic = '', wounds = [], pinned = false } = {}) {
  const player = state?.nations?.[state.playerNationId];
  const u = uid ? getUnitDef(uid) : null;
  if (!u || !player) return '';
  const fit = equip(u, items);
  fit.unit = seasoned(fit.unit, { xp, heroic, wounds });
  const lore = u.factionId === player.factionId && isUnitLocked(player, u.id) ? LORE[getUnitLore(u.id)] : null;
  const focus = pinned ? ' tabindex="0"' : '';
  const own = u.factionId === player.factionId;
  const price = recruiting ? GameState.getUnitRecruitCost(state, player.id, u.id, 1) : null;
  const paths = Object.entries(fit.unit.paths || {}).filter(([, level]) => level > 0);
  const tags = [
    ...(lore ? [[`Needs ${lore.name}`, `Find a place that teaches it, hire someone who knows it, or build a ${lore.workshop} in a castle.`, 'uc-need']] : []),
    ...veteranTags({ xp, heroic, wounds }), ...tagsOf(fit.unit, recruiting), ...fit.gives,
  ];
  const study = studyRate(fit.unit.paths);
  const ready = when || trainsIn(GameState.getTrainTurns(u));
  const upkeep = recruiting || own ? GameState.getUnitUpkeep(u, 1) : 0;

  return `
    <header class="uc-head">
      <img class="uc-art" src="${unitArt(u, banner)}" alt="" />
      <div class="uc-id">
        <h3>${escapeHtml(u.name)}</h3>
        <p>${escapeHtml(unitKind(u))}${upkeep ? `, <span class="num">${upkeep}</span> gold upkeep` : ''}</p>
        ${price ? `<p class="uc-price num">${cost('gold', price.gold)}${price.iron ? cost('iron', price.iron) : ''}${price.unique ? `<span class="cost">${price.unique} ${escapeHtml(player.uniqueResource?.name || '')}</span>` : ''}
          ${ready ? `<span class="uc-when">${escapeHtml(ready)}</span>` : ''}</p>` : ''}
      </div>
      ${pinned ? `<button class="uc-close" data-uc-close type="button" aria-label="Close the card of ${escapeHtml(u.name)}">${icon('close', 13)}</button>` : ''}
    </header>
    ${paths.length || tags.length || fit.items.length ? `<ul class="uc-traits" aria-label="Attributes">
      ${paths.map(([p, level]) => pathHtml(p, level, focus)).join('')}
      ${paths.length ? `<li class="num" ${tip(`Base research ${study}`, `Adds this much to its elements and their schools every turn. ×${RESEARCH_PLACES.castle.mult} in a castle, ×${RESEARCH_PLACES.archive.mult} at an archive, ×${RESEARCH_PLACES.library.mult} in a castle with a Library.`)}${focus}>Base research ${study}</li>` : ''}
      ${tags.map((t) => tagHtml(t, focus)).join('')}
      ${fit.items.map((it) => itemHtml(it, focus)).join('')}
    </ul>` : ''}
    ${u.desc ? `<p class="uc-desc">${escapeHtml(u.desc)}</p>` : ''}
    ${figuresHtml(fit.unit, fit.arms, { focus })}`;
}

/** What an element with `data-inspect` asks its card to show. */
export const cardFor = (el) => ({
  recruiting: Boolean(el.dataset.orderUnit) || el.dataset.action === 'open-muster',
  when: el.dataset.when || '',
  banner: bannerOf(el.dataset.banner),
  items: el.dataset.items ? JSON.parse(el.dataset.items) : null,
  xp: Number(el.dataset.xp || 0),
  heroic: el.dataset.heroic || '',
  wounds: (el.dataset.wounds || '').split(' ').filter((id) => WOUNDS[id]),
});

/** Tells the card of a `data-inspect` element what this very commander carries. */
export const itemsAttr = (items) => {
  const worn = Object.entries(items || {}).filter(([, id]) => id);
  return worn.length ? ` data-items="${escapeHtml(JSON.stringify(Object.fromEntries(worn)))}"` : '';
};

/** The same for its experience. */
export const veteranAttr = (who) => `${who?.xp >= 1 ? ` data-xp="${Math.floor(who.xp)}"` : ''}${who?.heroic ? ` data-heroic="${escapeHtml(who.heroic)}"` : ''}${who?.wounds?.length ? ` data-wounds="${escapeHtml(who.wounds.join(' '))}"` : ''}`;

export function starsHtml(xp) {
  const n = starsOf(xp);
  return n ? `<span class="stars" title="${starLabel(n)} of experience">${icon('star', 9).repeat(n)}</span>` : '';
}

/** One unit type under one banner with the same items on it is one card. */
const whose = (card) => card && `${card.unitId}|${JSON.stringify([card.banner?.id ?? card.banner ?? null, card.items || null, card.xp || 0, card.heroic || '', card.wounds || []])}`;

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
  const own = target.closest('.unit-card') || target;
  const card = own.getBoundingClientRect();
  const row = target.getBoundingClientRect();
  // Beside the card, toward the middle of the screen, in the space the other card leaves.
  let [from, to] = [0, innerWidth];
  for (const other of document.querySelectorAll('.unit-card:not(.hidden)')) {
    const box = other.getBoundingClientRect();
    if (other === own || !box.width) continue;
    if (box.left >= card.right) to = Math.min(to, box.left);
    else if (box.right <= card.left) from = Math.max(from, box.right);
  }
  const [before, after] = [card.left - from - 16, to - card.right - 16];
  const middle = card.left + card.right < innerWidth;
  const right = Math.min(before, after) < TIP_WIDTH ? after > before : middle;
  tipEl.style.maxWidth = `${Math.min(TIP_WIDTH, Math.max(140, right ? after : before))}px`;
  const { offsetWidth: w, offsetHeight: h } = tipEl;
  tipEl.style.left = `${Math.max(8, right ? card.right + 8 : card.left - 8 - w)}px`;
  tipEl.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, row.top + row.height / 2 - h / 2))}px`;
}

const hideTip = () => tipEl?.classList.remove('is-on');

/** Explains the figures inside `el` on hover and keyboard focus. */
export function bindTips(el) {
  for (const [on, off] of [['pointerover', 'pointerout'], ['focusin', 'focusout']]) {
    el.addEventListener(on, (e) => {
      const target = e.target.closest?.('[data-uc-tip]');
      if (target) showTip(target);
      else hideTip();
    });
    el.addEventListener(off, hideTip);
  }
}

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
    /** The player closed the card, so nothing opens here until they point at a unit. */
    this.shut = false;
    this.timer = 0;
    el.classList.add('unit-card');
    el.addEventListener('click', (e) => {
      if (!e.target.closest('[data-uc-close]')) return;
      this.reset();
      this.shut = true;
    });
    bindTips(el);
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
    const same = Boolean(this.pinned) && whose(this.pinned) === whose({ unitId, ...opts });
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
    this.shut = false;
    this._paint(null);
  }

  /** Costs can change while the card is up. */
  refresh() {
    if (this.shown) this._paint(this.shown, true);
  }

  _paint(card, force = false) {
    const pinned = Boolean(card && this.pinned) && whose(this.pinned) === whose(card);
    const key = card ? `${whose(card)}|${Boolean(card.recruiting)}|${card.when || ''}|${pinned}` : '';
    this.shown = card;
    if (card) this.shut = false;
    this.el.classList.toggle('hidden', !card);
    this.el.classList.toggle('is-pinned', pinned);
    if (key === this.key && !force) return;
    const html = card ? unitCardHtml(this.getState(), card.unitId, { ...card, pinned }) : '';
    if (html === this.html) return;
    hideTip();
    this.key = key;
    this.html = html;
    this.el.innerHTML = html;
    if (this.unitId !== card?.unitId) this.el.scrollTop = 0;
    this.unitId = card?.unitId;
  }
}
