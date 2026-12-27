// A commander together with the magic items they carry, by the same rules a battle uses (combat.js).
import { getArms } from './arms.js';
import { ARTIFACTS_BY_ID, normalizeEquipmentItems } from './spells.js';

const layered = (hide, worn) => Math.round(hide + worn - (hide * worn) / 40);
const FIGURES = ['att', 'def', 'prot', 'str', 'mr', 'prec', 'ap', 'hp'];
const AMOUNTS = { fireRes: 'fire resistance', coldRes: 'cold resistance', shockRes: 'shock resistance', poisonRes: 'poison resistance', regen: 'regeneration' };
const PLAIN = { att: 10, def: 10, prot: 0, str: 10, mr: 10, prec: 10, ap: 11, hp: 10, morale: 10, enc: 2 };

/**
 * `{ unit, arms, items, gives }`: the unit's figures, arms and armour with `items` on, and what else those lend
 * in battle, as [name, meaning].
 */
export function equip(unit, items) {
  const arms = { ...getArms(unit) };
  const worn = Object.entries(normalizeEquipmentItems(items)).map(([slot, id]) => [slot, ARTIFACTS_BY_ID[id]]).filter(([, art]) => art);
  if (!worn.length) return { unit, arms, items: [], gives: [] };
  const u = { ...PLAIN, ...unit, traits: [...(unit.traits || [])], paths: { ...unit.paths } };
  const amounts = {};
  let flies = false;

  for (const [slot, art] of worn) {
    const gives = art.bonuses || {};
    for (const key of FIGURES) u[key] += gives[key] || 0;
    if (u.morale < 40) u.morale += gives.morale || 0;
    for (const trait of ['fear', 'awe']) if (gives[trait]) u.traits.push(trait);
    for (const key of Object.keys(AMOUNTS)) if (gives[key]) amounts[key] = (amounts[key] || 0) + gives[key];
    flies ||= Boolean(gives.flying) && !u.traits.includes('flying');
    for (const [p, level] of Object.entries(gives.pathBoost || {})) u.paths[p] = (u.paths[p] || 0) + level;

    if (art.weaponStats) {
      const w = { dmg: 10, type: 'slash', length: 2, range: 0, attacks: 1, ...art.weaponStats, magic: art.weaponStats.magic !== false };
      if (slot === 'hand2') {
        arms.offhand = w;
        arms.shield = null;
      } else {
        u.weapon = w;
        if (!(w.range > 0)) arms.sidearm = null;
        arms.extras = arms.extras.filter((x) => x.natural);
        if (art.slot === 'two_hand') arms.shield = null;
      }
    }
    if (art.shieldStats && slot === 'hand2') {
      const { name = art.name, parry = 4, prot = 14, enc = 0 } = art.shieldStats;
      arms.shield = { name, parry, prot };
      u.enc = Math.max(1, u.enc + enc);
    }
    if (art.armorStats) {
      const { bodyProt = 0, headProt = 0, enc = 0, defPenalty = 0 } = art.armorStats;
      const hide = arms.natural?.prot || 0, before = arms.body?.prot || 0;
      if (bodyProt > before) {
        u.prot += layered(hide, bodyProt) - layered(hide, before);
        arms.body = { name: art.name, prot: bodyProt };
      }
      if (headProt > (arms.head?.prot || 0)) arms.head = { name: art.name, prot: headProt };
      u.enc = Math.max(1, u.enc + enc);
      if (defPenalty) u.def = Math.max(1, u.def - defPenalty);
    }
  }
  const lent = Object.entries(amounts).map(([key, n]) => [`+${n}% ${AMOUNTS[key]}`, 'From magic items.']);
  if (flies) lent.unshift(['Flies in battle', 'From magic items. The host still marches on foot.']);
  return { unit: u, arms, items: worn.map(([, { name, desc }]) => ({ name, desc })), gives: lent };
}
