// Talking to independents. Peoples near the border may join a realm for gold, or in return for a deed,
// and a warlord can be paid to look the other way for a while. A realm that says nothing loses nothing.
import { getUnitDef } from '../data/units.js';
import { getPeople, PEOPLES } from '../data/peoples.js';
import { SeededRNG } from '../rng.js';
import { chebyshev, guardsPower, isActive } from './wildBands.js';
import { hasTruce, livingClan, nearClan, setQuarry, shortName } from './warlords.js';

export const MAX_TALKS = 3;
export const TRUCE_TURNS = 8, TRIBUTE_TURNS = 10;

/** Talks held with a lord rather than with the people of a place. */
export const withLord = (talk) => talk.kind === 'truce' || talk.kind === 'tribute';
export const peaceTurns = (talk) => (talk.kind === 'tribute' ? TRIBUTE_TURNS : TRUCE_TURNS);
const FIRST = 3, GAP = [2, 4], REACH = 5, DEED_REACH = 6, STRONGEST = 1500;
const PATIENCE = { join: 8, deed: 12, truce: 4, tribute: 3 };
const FOLLOW = { join: .5, deed: .7 };

// Those who can be reasoned with. Cults, monsters, the dead and those who guard old secrets can not.
const TALKERS = new Set(['amazons', 'wild_centaurs', 'boar_druids', 'freeholders', 'deserters', 'penitents', 'horse_clans', 'hill_clans', 'hill_giants', 'kobolds',
  'fell_hunters', 'fell_clans', 'bog_folk', 'fen_lizards', 'dune_raiders', 'caravan_guard', 'scavengers', 'fisherfolk', 'hired_company', 'free_knights', 'delvers',
  'grove_wardens', 'toll_company', 'outlaws']);
const TOO_PROUD = new Set(['town', 'city']);

const roller = (state, nation, salt) => {
  let h = (state.seed || 1) ^ Math.imul(state.turn + salt, 1597334677);
  for (const c of nation.id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return new SeededRNG(h >>> 0);
};

/** Who leaves with the army once these people have joined, and who leads them. */
export function followers(tile, kind) {
  const guards = tile.garrison || [], chief = guards.find((g) => getUnitDef(g.unitId)?.isCommander);
  return {
    unitId: chief?.unitId || PEOPLES[tile.people?.id]?.lead || 'ind_captain',
    squads: guards.filter((g) => !getUnitDef(g.unitId)?.isCommander).map((g) => ({ unitId: g.unitId, count: Math.round(g.count * FOLLOW[kind]) })).filter((g) => g.count > 0),
  };
}

/** Turns before they give up waiting for an answer. */
export const talkPatience = (state, talk) => Math.max(1, PATIENCE[talk.kind] - (state.turn - talk.turn));

const priceOf = (tile) => {
  const troops = followers(tile, 'join').squads.reduce((n, s) => n + (getUnitDef(s.unitId)?.costGold || 0) * s.count, 0);
  // Settled places know what they are worth. Folk of the open land ask only to be fed.
  return Math.round((tile.poi ? 40 + troops * .7 + (tile.goldIncome || 0) * 5.5 + (tile.ironIncome || 0) * 5 : 20 + troops * .55) / 5) * 5;
};
export const trucePrice = (state) => 50 + state.turn * 4;

const isFree = (state, tile) => !tile.ownerId && tile.garrison?.length && !tile.clan && !(state.wilds?.lairs || []).some((l) => l.id === tile.id && !l.cleared);

/** The one who speaks for a talk, by name. */
export const talkerName = (state, talk) => (withLord(talk) ? livingClan(state, talk.clanId)?.lord : state.map.provinces[talk.tileId].people?.name) || 'They';

/** What they want, in a line. */
export function talkTerms(state, talk) {
  if (talk.kind === 'tribute') return `demands ${talk.gold} gold, or it will burn our land`;
  if (talk.kind === 'truce') return `will leave us alone for ${TRUCE_TURNS} turns for ${talk.gold} gold`;
  const at = state.map.provinces[talk.tileId].name;
  return talk.kind === 'join' ? `will join us and bring ${at} for ${talk.gold} gold` : `will join us and bring ${at} if we deal with ${talk.targetName}`;
}

/** An enemy of theirs that would be worth a deed: a warlord's men first, then whatever dens nearby. */
function findFoe(state, tile, rng) {
  const { provinces } = state.map;
  const spots = provinces.filter((p) => !p.ownerId && p.name !== tile.name && p.garrison?.length && chebyshev(p, tile) <= DEED_REACH && guardsPower(p) <= STRONGEST)
    .filter((p) => livingClan(state, p.clan) || (state.wilds.lairs.some((l) => l.id === p.id && isActive(state, l)) && !p.poi));
  if (!spots.length) return null;
  return rng.pick(spots.sort((a, b) => Boolean(b.clan) - Boolean(a.clan) || chebyshev(a, tile) - chebyshev(b, tile) || a.id - b.id).slice(0, 3));
}

function offerTalk(state, nation, rng) {
  const { provinces } = state.map, asked = new Set([...(nation.talks || []).map((t) => t.tileId), ...(nation.noTalk || [])]);
  const own = provinces.filter((p) => p.ownerId === nation.id && (p.poi || p.spire));
  const near = provinces.map((p) => TALKERS.has(p.people?.id) && !TOO_PROUD.has(p.poi) && !p.spire && !asked.has(p.id) && isFree(state, p) && guardsPower(p) <= STRONGEST
    ? [Math.min(...own.map((o) => chebyshev(o, p))), p] : null).filter((x) => x && x[0] <= REACH).sort((a, b) => a[0] - b[0] || a[1].id - b[1].id);
  if (!near.length) return null;
  const places = near.filter(([, p]) => p.poi).slice(0, 4), tile = rng.pick(places.length && rng.chance(.8) ? places : near.slice(0, 4))[1], foe = rng.chance(.55) && findFoe(state, tile, rng);
  return { kind: foe ? 'deed' : 'join', tileId: tile.id,
    ...(foe ? { targetId: foe.id, targetName: `the ${getPeople(foe.people?.id)?.noun || state.wilds.lairs.find((l) => l.id === foe.id)?.name.toLowerCase() || 'raiders'} at ${foe.name}`,
      clanId: foe.clan } : { gold: priceOf(tile) }) };
}

/**
 * One turn of talk at every court. `join(nation, talk)` brings a people into the realm, and
 * `tell(nation, text, meta)` reports.
 */
export function holdTalks(state, join, tell) {
  if (!state.wilds?.clans) return;
  const { provinces } = state.map;
  for (const nation of Object.values(state.nations)) {
    if (!nation.alive) continue;
    const kept = [];
    for (const talk of nation.talks || []) {
      const late = state.turn - talk.turn >= PATIENCE[talk.kind];
      if (withLord(talk)) {
        const clan = livingClan(state, talk.clanId);
        if (!clan || hasTruce(state, clan.id, nation.id)) continue;
        if (!late) kept.push(talk);
        else if (talk.kind === 'tribute') tell(nation, refuse(state, nation, talk), { provinceId: clan.homeId ?? nation.capitalProvinceId, raid: 'power' });
        continue;
      }
      const tile = provinces[talk.tileId], who = tile.people?.name;
      if (!isFree(state, tile)) continue;
      const target = talk.targetId != null && provinces[talk.targetId];
      if (target?.ownerId === nation.id) {
        if (join(nation, talk)) continue;
      }
      if (target && !target.garrison?.length) {
        tell(nation, `${who} no longer need our help with ${talk.targetName}.`, { provinceId: tile.id });
      } else if (late) {
        tell(nation, `${who} grew tired of waiting for an answer.`, { provinceId: tile.id });
      } else kept.push(talk);
    }
    nation.talks = kept;
    nation.nextTalk ??= FIRST;
    if (state.turn < nation.nextTalk || kept.length >= MAX_TALKS) continue;
    const rng = roller(state, nation, 29), clan = nation.isPlayer && nearClan(state, nation.id);
    nation.nextTalk = state.turn + rng.int(...GAP);
    // A warlord who has been fed once will ask again.
    const truce = clan && clan.kind !== 'dragon' && state.turn >= Math.max(6, clan.askAgain || 0) && !hasTruce(state, clan.id, nation.id) && rng.chance(.5);
    const talk = truce ? { kind: 'truce', clanId: clan.id, tileId: clan.homeId, gold: trucePrice(state) } : offerTalk(state, nation, rng);
    if (!talk) continue;
    if (truce) clan.askAgain = state.turn + 10;
    Object.assign(talk, { id: `talk_${nation.id}_${state.turn}`, turn: state.turn });
    nation.talks.push(talk);
    tell(nation, `${talkerName(state, talk)} ${talkTerms(state, talk)}.`, { provinceId: talk.tileId ?? nation.capitalProvinceId });
  }
}

export function closeTalk(nation, talk) {
  nation.talks = (nation.talks || []).filter((t) => t !== talk);
  if (!withLord(talk)) nation.noTalk = [...(nation.noTalk || []).slice(-20), talk.tileId];
}

/** What comes of leaving a demand unpaid, in words. */
export function refuse(state, nation, talk) {
  const clan = livingClan(state, talk.clanId);
  setQuarry(state, clan, nation.id);
  return `${clan.lord} got no gold from us. It is coming to burn our land.`;
}

export const truceText = (clan, until) => `${clan.lord} has sworn to leave us alone until turn ${until}. If we attack ${shortName(clan)} first, the peace is over.`;
