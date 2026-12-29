// Wanderers: people who come to a court and offer to stay for good. Who comes is chance, and it
// decides much of what a realm can do: which magic it learns first, and which soldiers it can raise.
import { FACTIONS } from '../data/factions.js';
import { LORE } from '../data/discoveries.js';
import { getUnitDef, UNITS } from '../data/units.js';
import { SeededRNG } from '../rng.js';
import { HEROICS } from './veterans.js';

/** With this many waiting, a newcomer takes the place of whoever has waited longest. */
export const MAX_OFFERS = 3;
const FIRST = 2, GAP = [3, 5], CAMP_GAP = [2, 3];
const WEIGHTS = [['mage', 38], ['band', 28], ['teacher', 20], ['hero', 14]];
const JOINS_FREE = { mage: .25, band: .2, teacher: .12, hero: .35 };
const PATIENCE = 6; // turns a rival court thinks about an offer it can't pay for

const GIVEN = {
  she: ['Maren', 'Ysolt', 'Hedda', 'Isaut', 'Sunniva', 'Morwen', 'Ragna', 'Bertrade', 'Elspet', 'Ilse', 'Aud', 'Oda'],
  he: ['Odo', 'Brand', 'Corvin', 'Ansgar', 'Wulfric', 'Garrick', 'Edric', 'Halvard', 'Perrin', 'Alaric', 'Torvald', 'Gaunt'],
};
const BYNAME = ['the Quiet', 'Half-Hand', 'of the Ford', 'Ashwalker', 'the Widowed', 'Crowfeeder', 'the Unburied', 'Saltbeard', 'the Lame', 'Nine-Toes',
  'of No House', 'Coldhearth', 'the Hanged', 'Greycloak', 'the Patient', 'Ironmouth', 'Stonebroke', 'the Younger', 'Wolf-Bit', 'the Last'];

// Who can teach each craft, and who comes with them.
const TEACHERS = {
  metalworking: ['ind_captain', 'a master smith', [['ind_heavy_inf', 3]]],
  beastcraft: ['ind_clan_chief', 'a beast tamer', [['ind_bear', 2]]],
  necromancy: ['ind_gravecaller', 'a gravecaller', [['shroud_skeleton', 5]]],
  demonology: ['ind_diabolist', 'a binder of demons', [['moloch_imp', 3]]],
  woodlore: ['ind_druid', 'a keeper of old groves', [['thorn_dryad', 2]]],
  siegecraft: ['ind_captain', 'a siege engineer', [['valen_trebuchet', 1]]],
  irrigation: ['ind_captain', 'a canal builder', [['ind_spearman', 3]]],
  trade: ['ind_captain', 'a merchant with old debts', [['ind_spearman', 4]]],
  astronomy: ['ind_stargazer', 'a stargazer', []],
  deep_roads: ['ind_captain', 'a dwarf surveyor', [['khaz_ironclad', 3]]],
  healing: ['ind_abbot', 'an abbot without an abbey', [['ind_monk', 3]]],
};
export const CAPTAINS = ['ind_captain', 'ind_outlaw_chief', 'ind_clan_chief', 'ind_amazon_queen', 'ind_centaur_chief', 'ind_giant_chief'];
export const FOLLOWERS = {
  ind_captain: ['ind_crossbowman', 'ind_heavy_inf', 'ind_spearman', 'ind_knight'], ind_outlaw_chief: ['ind_outlaw'],
  ind_clan_chief: ['ind_clansman', 'ind_barbarian'], ind_amazon_queen: ['ind_amazon', 'ind_amazon_archer'],
  ind_centaur_chief: ['ind_centaur'], ind_giant_chief: ['ind_ogre', 'ind_hill_giant'],
};

let mages = null;
/** Hired mages, and exiles from the courts of other realms. */
export function mageIds() {
  mages ??= [...new Set([...Object.keys(UNITS).filter((id) => id.startsWith('ind_')), ...FACTIONS.flatMap((f) => f.commanders || [])])]
    .filter((id) => {
      const u = getUnitDef(id);
      return u?.isCommander && !u.isPretender && Object.keys(u.paths || {}).length && u.costGold > 0 && u.costGold <= 170;
    });
  return mages;
}

const roller = (state, nation) => {
  let h = (state.seed || 1) ^ Math.imul(state.turn + 11, 2654435761);
  for (const c of nation.id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return new SeededRNG(h >>> 0);
};

function pickWeighted(rng, rows) {
  let roll = rng.next() * rows.reduce((n, [, w]) => n + w, 0);
  return (rows.find(([, w]) => (roll -= w) < 0) || rows.at(-1))[0];
}

const squadCost = (squads) => squads.reduce((n, s) => n + (getUnitDef(s.unitId)?.costGold || 0) * s.count, 0);

/** A name for someone. The unit's own description says which names fit. */
export function nameFor(rng, unitId) {
  const desc = getUnitDef(unitId)?.desc || '';
  const she = /\b(she|her|queen|woman)\b/i.test(desc) || (!/\b(he|his|him)\b/i.test(desc) && rng.chance(.5));
  return `${rng.pick(she ? GIVEN.she : GIVEN.he)} ${rng.pick(she ? BYNAME.filter((b) => b !== 'Saltbeard') : BYNAME)}`;
}

export const isShe = (name) => GIVEN.she.includes(name.split(' ')[0]);

function rollOffer(state, nation, rng) {
  const missing = Object.keys(TEACHERS).filter((id) => nation.lore && !nation.lore.includes(id));
  let kind = pickWeighted(rng, WEIGHTS);
  if (kind === 'teacher' && !missing.length) kind = 'band';
  const offer = { id: `offer_${nation.id}_${state.turn}`, turn: state.turn, kind, name: '', squads: [], xp: 0 };
  let price = 0;
  if (kind === 'mage') {
    const known = nation.research?.known || {};
    offer.unitId = pickWeighted(rng, mageIds().filter((id) => getUnitDef(id).factionId !== nation.factionId)
      .map((id) => [id, Object.keys(getUnitDef(id).paths).some((p) => !known[p]) ? 3 : 1]));
    price = getUnitDef(offer.unitId).costGold * .9;
  } else if (kind === 'teacher') {
    const own = FACTIONS.find((f) => f.id === nation.factionId)?.roster || [];
    offer.lore = pickWeighted(rng, missing.map((id) => [id, (LORE[id].units || []).some((u) => own.includes(u)) ? 2 : 1]));
    const [unitId, title, squads] = TEACHERS[offer.lore];
    Object.assign(offer, { unitId, title, squads: squads.map(([id, count]) => ({ unitId: id, count })) });
    price = getUnitDef(unitId).costGold * .6 + squadCost(offer.squads) * .6 + 90;
  } else if (kind === 'hero') {
    offer.unitId = rng.pick(CAPTAINS);
    offer.xp = 55 + rng.int(0, 60);
    offer.heroic = rng.pick(Object.keys(HEROICS));
    price = getUnitDef(offer.unitId).costGold * 1.3 + 30;
  } else {
    offer.unitId = rng.pick(CAPTAINS);
    offer.xp = 16;
    const worth = (90 + state.turn * 9) * (.8 + rng.next() * .5);
    const unitId = rng.pick(FOLLOWERS[offer.unitId]);
    offer.squads = [{ unitId, count: Math.max(2, Math.round(worth / getUnitDef(unitId).costGold)), xp: 16 }];
    price = getUnitDef(offer.unitId).costGold * .6 + squadCost(offer.squads) * .85;
  }
  offer.name = nameFor(rng, offer.unitId);
  offer.gold = rng.chance(JOINS_FREE[kind]) ? 0 : Math.round(price / 5) * 5;
  return offer;
}

/** What the visitor is, in a few words. */
export const offerTitle = (offer) => offer.title || { mage: 'a wandering mage', hero: 'a hero of old wars', band: 'the captain of a free company' }[offer.kind];

/**
 * New visitors at every court. Those who ask for nothing join at once; `join(nation, offer)` returns
 * false when the realm has nowhere to receive them.
 */
export function receiveWanderers(state, join, tell) {
  for (const nation of Object.values(state.nations)) {
    if (!nation.alive || !nation.lore) continue;
    nation.offers ??= [];
    if (!nation.isPlayer) nation.offers = nation.offers.filter((o) => state.turn - o.turn < PATIENCE);
    nation.nextOffer ??= FIRST;
    if (state.turn < nation.nextOffer) continue;
    const rng = roller(state, nation);
    const camp = state.map.provinces.some((p) => p.poi === 'mercenary_camp' && p.ownerId === nation.id);
    nation.nextOffer = state.turn + rng.int(...(camp ? CAMP_GAP : GAP));
    const offer = rollOffer(state, nation, rng);
    if (offer.gold) {
      if (nation.offers.length >= MAX_OFFERS) tell(nation, `${nation.offers.shift().name} grew tired of waiting and left ${nation.name}.`);
      nation.offers.push(offer);
      tell(nation, `${offer.name}, ${offerTitle(offer)}, offers to join ${nation.name} for ${offer.gold} gold.`);
    } else {
      join(nation, offer);
    }
  }
}
