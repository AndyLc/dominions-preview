// Parts of the tile panel about the land itself: its climate, soil and people, what is built on it,
// the capital's next level, and the warlord whose men hold it.
import * as GameState from '../engine/gameState.js';
import { climateOf, bestWorks, canHoldWork, nextCapital, soilOf, takesRoom, workRoom, worksFor, workYield } from '../engine/land.js';
import { paysTrade, planRoad, ROAD_TRADE, ROADS_PER_TURN, roadWork } from '../engine/roads.js';
import { capitalLevel, getWork, heatName, soilName } from '../data/buildings.js';
import { ARTIFACTS_BY_ID, wearing } from '../data/spells.js';
import { MAGIC_PATHS } from '../data/constants.js';
import { bearing, isLady } from '../engine/warlords.js';
import { getUnitDef } from '../data/units.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { guardsFor } from '../engine/militia.js';
import { itemsAttr, veteranAttr } from './unitCard.js';
import { cost, escapeHtml, gearText, unitArt } from './format.js';
import { icon, pathIcon } from './icons.js';

/** A road here from the capital, or word of the one being laid. */
export function roadHtml(state, tile, own) {
  const me = state.playerNationId;
  if (!own || state.orders.some((o) => o.tile === tile.id && o.kind === 'road')) return '';
  const work = roadWork(state, tile.id, me);
  if (work) return `<p class="tile-note">A road is being laid to ${escapeHtml(state.map.provinces[work.to].name)}. ${turns(Math.ceil(work.tiles.length / ROADS_PER_TURN))} to go.</p>`;
  const road = planRoad(state, tile.id, me);
  if (!road?.tiles.length) return '';
  const trade = paysTrade(state, tile) ? `${cost('gold', `+${ROAD_TRADE}`)} each turn. ` : '';
  return `<section class="tile-section works"><div class="construct-list">${optionHtml(state, { action: 'build-road', data: ` data-prov-id="${tile.id}"`, name: 'Road to the capital', mark: 'arrowRight',
    desc: `${trade}Armies cross woods, hills and snow as fast as open land. Takes ${turns(road.turns)}.`, want: { gold: road.gold, iron: 0 } })}</div></section>`;
}

const turns = (n) => `${n} turn${n === 1 ? '' : 's'}`;
const isLand = (tile) => tile.passable !== false || tile.terrain === 'peak';

/** What a building gives each turn, as short chips. */
function yieldsHtml(y, state, tile) {
  const out = [];
  if (y.gold) out.push(`<span title="Gold each turn">${cost('gold', `+${y.gold}`)}</span>`);
  if (y.iron) out.push(`<span title="Iron each turn">${cost('iron', `+${y.iron}`)}</span>`);
  if (y.gems) out.push(`<span class="cost" style="color:${MAGIC_PATHS[y.path].color}" title="${MAGIC_PATHS[y.path].name} gems each turn">${pathIcon(y.path, 12)}+${y.gems}</span>`);
  if (y.muster) out.push(`<span class="cost" title="More troops can be trained here each turn">${icon('helmet', 11)}+${y.muster}</span>`);
  if (y.guard) out.push(`<span class="cost" title="More local guards, who gather over a few turns">${icon('shield', 11)}+${guardsFor(state, tile, y.guard)} guards</span>`);
  if (y.grows) out.push('<span title="Fields feed more people each turn. Hamlets grow into villages, and villages into towns.">feeds more people</span>');
  return out.join(' ');
}

const priceHtml = (state, want) => {
  const have = GameState.planMuster(state, state.playerNationId).totals;
  const part = (kind, need, own) => (need ? cost(kind, need, need > own ? ' is-short' : '') : '');
  return { html: `${part('gold', want.gold, have.remainingGold)} ${part('iron', want.iron, have.remainingIron)}`, ok: have.remainingGold >= want.gold && have.remainingIron >= want.iron,
    short: [['gold', want.gold - have.remainingGold], ['iron', want.iron - have.remainingIron]].filter(([, n]) => n > 0).map(([kind, n]) => `${Math.ceil(n)} more ${kind}`).join(' and ') };
};

const optionHtml = (state, { action, data = '', name, mark, desc, want, full = false }) => {
  const price = priceHtml(state, want);
  return `
    <button class="construct-opt-btn" data-action="${action}"${data} type="button"${price.ok && !full ? '' : ' disabled'}>
      <span class="construct-opt-top"><strong>${icon(mark, 13)} ${escapeHtml(name)}</strong><span class="num">${price.html}</span></span>
      <span class="construct-opt-desc num">${desc}</span>
    </button>`;
};

/** Climate, soil and people of a tile in one line. */
export function landFactsHtml(state, tile) {
  if (!isLand(tile)) return '';
  const heat = climateOf(state.map, tile), off = heat - (FACTIONS_BY_ID[state.nations[state.playerNationId].factionId]?.preferredHeat || 0);
  const suits = Math.abs(off) <= 1 ? '<small class="is-good">suits us</small>' : `<small>${off > 0 ? 'hotter' : 'colder'} than we like</small>`;
  const fact = (label, value, hint) => `<div title="${hint}"><dt>${label}</dt><dd>${value}</dd></div>`;
  return `<dl class="land-facts num">
    ${fact('Climate', `${heatName(heat)} ${suits}`, 'Farms do best in the climate a people is used to')}
    ${fact('Soil', soilName(soilOf(state.map, tile)), 'Better soil feeds more people and makes better farms')}
    ${fact('People', (tile.population || 0).toLocaleString(), 'More people make farms and markets pay more')}
  </dl>`;
}

/** What stands here, or what could be built here. */
export function worksHtml(state, tile, own) {
  if (tile.building) {
    const work = getWork(tile.building, state.nations[tile.ownerId]?.factionId);
    if (!work) return '';
    return `<section class="tile-section works"><div class="work-here">${icon(work.icon, 15)}<strong>${escapeHtml(work.name)}</strong><span class="tile-yields num">${yieldsHtml(workYield(state, tile, work.id), state, tile)}</span></div></section>`;
  }
  if (!own || !canHoldWork(state, tile)) return '';
  const order = state.orders.find((o) => o.tile === tile.id && ['work', 'construct', 'build'].includes(o.kind));
  if (order) {
    const work = order.kind === 'work' && getWork(order.work, state.nations[tile.ownerId].factionId);
    return work ? `<section class="tile-section works"><div class="work-here is-ordered">${icon(work.icon, 15)}<strong>${escapeHtml(work.name)}</strong><span>ready next turn</span></div></section>` : '';
  }
  const { room, used } = workRoom(state, state.playerNationId);
  const list = worksFor(state, tile), good = list.filter((w) => !w.reason), bad = list.filter((w) => w.reason);
  const full = used >= room;
  return `
    <section class="tile-section works">
      <div class="holding-line num"><strong>Build here</strong><span title="Two for each level of your capital, and one for each other settlement or castle">${used} of ${room} buildings</span></div>
      ${full ? '<p class="tile-note">Your people can keep no more buildings, only palisades. Take settlements or raise your capital.</p>' : ''}
      <div class="construct-list">${good.map((w) => optionHtml(state, { action: 'build-work', data: ` data-work="${w.id}" data-prov-id="${tile.id}"`, name: w.name, mark: w.icon, desc: yieldsHtml({ ...w.yields, grows: w.id === 'farm' }, state, tile), want: w, full: full && takesRoom(w.id) })).join('')}</div>
      ${bad.length ? `<details class="works-bad"><summary>${bad.length} more cannot be built here</summary><ul>${bad.map((w) => `<li><strong>${escapeHtml(w.name)}.</strong> ${escapeHtml(w.needs)}</li>`).join('')}</ul></details>` : ''}
    </section>`;
}

const isCapital = (state, tile) => tile.id === state.nations[state.playerNationId].capitalProvinceId;

/** The capital's level and the way to raise it, first of all in its panel. */
export function capitalHtml(state, tile) {
  if (!isCapital(state, tile)) return '';
  const now = capitalLevel(tile), next = nextCapital(tile);
  const pips = `<span class="seat-pips" aria-hidden="true">${[1, 2, 3].map((n) => `<i${n <= now.level ? ' class="is-on"' : ''}></i>`).join('')}</span>`;
  const head = `<div class="holding-line num"><strong>${now.name}</strong><span>${pips} Level ${now.level} of 3</span></div>`;
  if (!next) return `<section class="tile-section seat">${head}<p class="tile-note">Your capital is at its greatest.</p></section>`;
  if (state.orders.some((o) => o.kind === 'capital')) return `<section class="tile-section seat">${head}<p class="tile-note">Rising to ${next.name}. Ready next turn.</p></section>`;
  const price = priceHtml(state, next);
  return `
    <section class="tile-section seat">
      ${head}
      <button class="btn btn-bronze" data-action="raise-capital" type="button"${price.ok ? '' : ' disabled'}>${icon('arrowUp', 14)} <span>Upgrade to ${next.name}</span><span class="num">${price.html}</span></button>
      ${price.ok ? '' : `<p class="seat-short num">You need ${price.short}.</p>`}
      <p class="seat-gains num"><span title="Gold each turn">${cost('gold', `+${next.goldBonus - now.goldBonus}`)}</span> <span title="Iron each turn">${cost('iron', `+${next.ironBonus - now.ironBonus}`)}</span> <span class="cost" title="More troops can be trained here each turn">${icon('helmet', 11)}+${next.muster - now.muster}</span> Higher walls, more guards, two more buildings</p>
    </section>`;
}

/** The best places left to build, listed at the capital. */
export function bestWorksHtml(state, tile) {
  if (!isCapital(state, tile)) return '';
  const best = bestWorks(state, state.playerNationId, 4), { room, used } = workRoom(state, state.playerNationId);
  return `
    <section class="tile-section works">
      <div class="holding-line num"><strong>Best places to build</strong><span title="Two for each level of your capital, and one for each other settlement or castle">${used} of ${room} buildings</span></div>
      ${best.length ? `<ul class="best-works">${best.map(({ tile: at, work }) => `
        <li><button class="best-work" data-action="inspect-target" data-prov-id="${at.id}" type="button">${icon(work.icon, 13)}<span>${escapeHtml(work.name)}, ${escapeHtml(at.name)} <small>${bearing(tile, at)}</small></span><span class="num">${yieldsHtml(work.yields, state, at)}</span></button></li>`).join('')}</ul>`
        : '<p class="tile-note">Nothing you hold is worth building on. Take more land.</p>'}
    </section>`;
}

/** Those who live here and take up arms when it is attacked. */
export function militiaHtml(tile) {
  const guards = (tile.militia || []).filter((g) => g.count > 0);
  if (!guards.length) return '';
  return `
    <div class="holding-line num" title="They fight when this place is attacked. They cannot march."><span>Local guard of ${guards.reduce((n, g) => n + g.count, 0)}</span></div>
    <div class="recruit-bar">${guards.map((g) => {
      const unit = getUnitDef(g.unitId);
      return unit ? `<button class="recruit-chip has-count" data-inspect="${escapeHtml(g.unitId)}" type="button" aria-label="${g.count} ${escapeHtml(unit.name)}"><img src="${unitArt(unit)}" alt="" /><span class="num">${g.count}</span></button>` : '';
    }).join('')}</div>`;
}

/** The named thing the guards here keep, for whoever beats them. */
export function treasureHtml(id, keeper = 'The guards here keep') {
  const art = ARTIFACTS_BY_ID[id];
  if (!art) return '';
  const gives = gearText(art);
  return `<div class="treasure-line">${icon('sparkle', 14)}<span>${keeper} <strong>${escapeHtml(art.name)}</strong>. ${escapeHtml(art.desc)}${gives ? ` <span class="num">(${gives})</span>` : ''}</span></div>`;
}

/** What a great power has done to a tile, in a line. */
export const blightText = ({ kind, lord }) => kind === 'fire' ? (lord ? `Burned land. It pays nothing while ${lord} lives.` : 'Burned land. It is healing now.')
  : lord ? `Wildwood of ${lord}. Armies that end a turn here lose men.` : 'Wildwood. It is dying back now.';

/** What a warlord wears, for his card. */
export const lordGear = (clan) => (clan.item ? wearing(clan.item) : null);

/** The warlord whose men are on this tile. `here` says whether he is with them, if that can be told. */
export function clanHtml(state, { clan, here = null }, tile) {
  if (!clan) return '';
  const unit = getUnitDef(clan.unitId), alone = clan.kind === 'dragon';
  const [He, his, him] = alone ? ['It', 'its', 'it'] : isLady(clan.lord) ? ['She', 'her', 'her'] : ['He', 'his', 'him'];
  const hold = alone ? 'lair' : 'hold';
  const where = clan.homeId === tile.id ? `This is ${his} ${hold}.`
    : clan.homeId == null ? `Nobody knows where ${his} ${hold} is.`
      : `${his[0].toUpperCase()}${his.slice(1)} ${hold} is at <button class="text-link" data-action="inspect-target" data-prov-id="${clan.homeId}" type="button">${escapeHtml(state.map.provinces[clan.homeId].name)}</button>.`;
  const atHome = clan.homeId === tile.id;
  const presence = here === null || (here && alone) ? '' : here ? `${He} is here in person.` : `${He} is not here${atHome ? ` now, but out with ${his} men` : ''}.`;
  const aim = clan.truce ? `Sworn to leave you alone for ${turns(clan.truce)}. Attack ${his} men and the peace is over.`
    : clan.mine ? 'Wants your land, and will march on it.' : clan.power ? `One of the great powers. ${clan.power.what}` : clan.special ? 'Feared by every realm.' : 'A warlord with an eye on a neighbour of yours.';
  return `
    <section class="clan-card" style="--people:${clan.color}">
      <button class="wanderer-art" data-inspect="${escapeHtml(clan.unitId)}" data-banner="${clan.color}"${itemsAttr(lordGear(clan))}${veteranAttr(clan)} type="button" aria-label="${escapeHtml(unit?.name)}, show details"><img src="${unitArt(unit, clan.color)}" alt="" /></button>
      <div>
        <h3>${escapeHtml(clan.lord)}</h3>
        ${presence ? `<p class="clan-here${here && !clan.truce ? ' is-near' : ''}">${presence}</p>` : ''}
        <p${clan.truce ? ' class="is-good"' : ''}>${aim}</p>
        ${clan.power?.note ? `<p class="clan-deed">${escapeHtml(clan.power.note)}</p>` : ''}
        <p>${where}</p>
        ${treasureHtml(clan.item, alone ? 'It guards' : `${He} carries`)}
        ${clan.power ? `<p>${escapeHtml(clan.power.stop)}</p>` : alone ? '' : `<p>Kill ${him} and ${his} ${escapeHtml(clan.noun)} scatter. Some may offer to follow you.</p>`}
      </div>
    </section>`;
}
