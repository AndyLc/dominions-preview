// Experience, after Dominions 6. Anyone with a mind learns by living: a point a turn, more for standing
// through a battle, and one for each kill. A squad keeps the average of its people, so recruits dilute it.
import { getUnitDef } from '../data/units.js';

export const STAR_XP = [15, 50, 100, 200, 400];
const TURN_XP = 1, STOOD_XP = 4, FLED_XP = 1;

const FLAT = { att: 1, def: 1, prec: 1, morale: 1 };
const EXTRA = [{}, {}, { str: 1, hp: 1 }, { hp: 1, enc: -1 }, { str: 1, hp: 1, mr: 1 }];

/** What each number of stars adds, summed over the stars before it. */
export const STAR_BONUS = [{}];
for (const extra of EXTRA) {
  const sum = { ...STAR_BONUS.at(-1) };
  for (const add of [FLAT, extra]) for (const [k, v] of Object.entries(add)) sum[k] = (sum[k] || 0) + v;
  STAR_BONUS.push(sum);
}

const HALL_SIZE = 10;
const HALL_XP = 50;

/** Abilities given to those who enter the Hall of Fame. They keep them for life. */
export const HEROICS = {
  strength: { name: 'Heroic Strength', desc: '+4 strength.', stats: { str: 4 } },
  toughness: { name: 'Heroic Toughness', desc: '+12 hit points.', stats: { hp: 12 } },
  skill: { name: 'Heroic Skill', desc: '+4 attack.', stats: { att: 4 } },
  guard: { name: 'Heroic Guard', desc: '+4 defence.', stats: { def: 4 } },
  will: { name: 'Heroic Will', desc: '+4 magic resistance.', stats: { mr: 4 } },
  stamina: { name: 'Heroic Stamina', desc: 'Fighting tires them far less.', stats: { enc: -3 } },
};

/** Lasting wounds, for those who live through what should have killed them. */
export const WOUNDS = {
  eye: { name: 'Lost an eye', desc: '-2 attack, -3 precision.', stats: { att: -2, prec: -3 } },
  limp: { name: 'Limp', desc: '-3 defence.', stats: { def: -3 } },
  arm: { name: 'Crippled arm', desc: '-3 strength, -1 attack.', stats: { str: -3, att: -1 } },
  chest: { name: 'Chest wound', desc: 'Tires faster. +2 encumbrance.', stats: { enc: 2 } },
  head: { name: 'Cracked skull', desc: '-2 magic resistance, -1 defence.', stats: { mr: -2, def: -1 } },
  gut: { name: 'Wound that won’t close', desc: '-5 hit points.', stats: { hp: -5 } },
};
const NEAR_DEATH = .6, SCAR_CHANCE = .6, SAVED_CHANCE = .5, MEND_CHANCE = .04;

function roll(state, ...keys) {
  let h = (state.seed || 1) ^ Math.imul(state.turn + 3, 7919);
  for (const c of keys.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

const bleeds = (unitId) => !getUnitDef(unitId)?.traits?.some((t) => t === 'mindless' || t === 'undead');

/** Was a commander cut down in a battle his side won still breathing when they found him? */
export const leftForDead = (state, unitId, key) => bleeds(unitId) && roll(state, key, 'breath') < SAVED_CHANCE;

/** Called for a commander who came out of a battle alive. Returns the new wound, if there is one. */
export function takeWound(state, who, unitId, key, hp, max) {
  if (hp > max * NEAR_DEATH || !bleeds(unitId)) return null;
  const open = Object.keys(WOUNDS).filter((id) => !who.wounds?.includes(id) && (id !== 'gut' || max > 14));
  if (!open.length || (hp > 0 && roll(state, key, 'hurt') > SCAR_CHANCE)) return null;
  const id = open[Math.floor(roll(state, key, 'where') * open.length)];
  who.wounds = [...(who.wounds || []), id];
  return WOUNDS[id];
}

/** Healers at a castle slowly undo what war has done. */
export function mendWounds(state, canMend, tell) {
  for (const army of state.armies) {
    if (!army.alive || army.isGarrison) continue;
    [army, ...(army.subCommanders || [])].forEach((who, i) => {
      if (!who.wounds?.length || !canMend(army) || roll(state, army.id, i, 'mend') > MEND_CHANCE) return;
      const healed = who.wounds.at(-1);
      who.wounds = who.wounds.slice(0, -1);
      if (!who.wounds.length) delete who.wounds;
      tell(army, who, WOUNDS[healed]);
    });
  }
}

export const starsOf = (xp) => STAR_XP.filter((need) => (xp || 0) >= need).length;
/** Everything experience adds to a fighter's figures. */
export function bonusOf(who) {
  const sum = { ...STAR_BONUS[starsOf(who?.xp)] };
  for (const from of [HEROICS[who?.heroic], ...(who?.wounds || []).map((id) => WOUNDS[id])]) {
    for (const [k, v] of Object.entries(from?.stats || {})) sum[k] = (sum[k] || 0) + v;
  }
  return sum;
}
export const learns = (unitId) => !getUnitDef(unitId)?.traits?.includes('mindless');
const tenth = (n) => Math.round(n * 10) / 10;

/** The experience and wounds of a squad or commander, for copying onto another record. */
export const veteran = (x) => ({ ...(x?.xp > 0 && { xp: x.xp }), ...(x?.heroic && { heroic: x.heroic }), ...(x?.wounds?.length && { wounds: [...x.wounds] }) });

/** Adds troops to a list of squads and blends their experience. */
export function pourSquad(squads, { unitId, count, xp = 0 }) {
  if (!(count > 0)) return;
  const there = squads.find((s) => s.unitId === unitId);
  if (!there) {
    squads.push({ unitId, count, ...(xp > 0 && { xp }) });
    return;
  }
  const blend = tenth(((there.xp || 0) * there.count + xp * count) / (there.count + count));
  there.count += count;
  if (blend > 0) there.xp = blend;
  else delete there.xp;
}

export function gainXp(who, unitId, points) {
  if (learns(unitId)) who.xp = tenth((who.xp || 0) + points);
}

export const battleXp = (won, kills, count = 1) => (won ? STOOD_XP : FLED_XP) + (kills || 0) / Math.max(1, count);

/** Everyone alive is a turn wiser, and the ten most seasoned commanders enter the Hall of Fame. */
export function ageArmies(state, onHero) {
  const heroes = [];
  for (const army of state.armies) {
    if (!army.alive) continue;
    for (const sq of army.squads) gainXp(sq, sq.unitId, TURN_XP);
    if (army.isGarrison) continue;
    if (!army.isDetachment) {
      gainXp(army, army.commanderUnitId, TURN_XP);
      if (!army.isPretender) heroes.push({ army, who: army, name: army.name });
    }
    for (const sub of army.subCommanders || []) {
      gainXp(sub, sub.unitId, TURN_XP);
      heroes.push({ army, who: sub, name: sub.name });
    }
  }
  heroes.sort((a, b) => (b.who.xp || 0) - (a.who.xp || 0));
  for (const hero of heroes.slice(0, HALL_SIZE)) {
    if (hero.who.heroic || (hero.who.xp || 0) < HALL_XP) continue;
    const ids = Object.keys(HEROICS);
    let h = (state.seed || 1) ^ (state.turn * 7919);
    for (const c of `${hero.army.id}${hero.name}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    hero.who.heroic = ids[(h >>> 0) % ids.length];
    onHero(hero);
  }
}

/** Living members of the Hall, most seasoned first. */
export function getHallOfFame(state) {
  const out = [];
  for (const army of state.armies) {
    if (!army.alive) continue;
    for (const who of [army, ...(army.subCommanders || [])]) {
      if (!who.heroic) continue;
      out.push({ armyId: army.id, nationId: army.nationId, unitId: who.unitId || army.commanderUnitId, name: who.name, xp: who.xp || 0, heroic: who.heroic });
    }
  }
  return out.sort((a, b) => b.xp - a.xp).slice(0, HALL_SIZE);
}
