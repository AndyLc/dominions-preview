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

export const starsOf = (xp) => STAR_XP.filter((need) => (xp || 0) >= need).length;
/** Everything experience adds to a fighter's figures. */
export function bonusOf(who) {
  const sum = { ...STAR_BONUS[starsOf(who?.xp)] };
  for (const [k, v] of Object.entries(HEROICS[who?.heroic]?.stats || {})) sum[k] = (sum[k] || 0) + v;
  return sum;
}
export const learns = (unitId) => !getUnitDef(unitId)?.traits?.includes('mindless');
const tenth = (n) => Math.round(n * 10) / 10;

/** The experience of a squad or commander, for copying onto another record. */
export const veteran = (x) => ({ ...(x?.xp > 0 && { xp: x.xp }), ...(x?.heroic && { heroic: x.heroic }) });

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
