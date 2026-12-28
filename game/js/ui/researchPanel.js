// The Research tab: how far each element and school has come, who is teaching it, and what it unlocks.
import * as GameState from '../engine/gameState.js';
import { LORE_LIST, isPathLore, loreName } from '../engine/research.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { DISCOVERIES, LORE } from '../data/discoveries.js';
import { unlockedBy } from '../engine/discovery.js';
import { MAGIC_PATHS, MAX_RESEARCH_TIER, PATH_SCHOOLS, POI_TYPES, RESEARCH_PLACES, RESEARCH_SCHOOLS } from '../data/constants.js';
import { ARTIFACTS, SPELLS } from '../data/spells.js';
import { getUnitDef } from '../data/units.js';
import { escapeHtml, unitArt } from './format.js';
import { icon, pathIcon } from './icons.js';

const SCHOOL_ICONS = {
  conjuration: 'sparkle', alteration: 'refresh', evocation: 'target', construction: 'anvil', enchantment: 'scroll', thaumaturgy: 'eye',
};
const KINDS = { combat: 'Battle spell', ritual: 'Ritual', global: 'World enchantment' };

/** Rates carry fractions; one decimal is enough, and none when there is nothing after the point. */
export const points = (n) => String(Math.round(n * 10) / 10);
const turnsText = (n) => `${n} turn${n === 1 ? '' : 's'}`;
const mark = (key, size) => (isPathLore(key)
  ? `<span class="lore-mark" style="color:${MAGIC_PATHS[key].color}">${pathIcon(key, size)}</span>`
  : `<span class="lore-mark">${icon(SCHOOL_ICONS[key], size)}</span>`);

/** The level that will be reached first, for the top bar. */
export function nextLevel(lore) {
  return Object.values(lore.rows).filter((row) => row.turns != null)
    .reduce((a, b) => (a && (a.turns < b.turns || (a.turns === b.turns && a.rate >= b.rate)) ? a : b), null);
}

export const rowGoal = (row) => (row.known ? `${loreName(row.key)} ${row.level + 1}` : `Discover ${loreName(row.key)}`);
export const rowShare = (row) => (row.cost ? Math.min(100, Math.round((row.progress / row.cost) * 100)) : 100);

const bar = (row) => `<span class="progress-track"><span class="progress-fill" style="width:${rowShare(row)}%"></span></span>`;

function loreRow(row, selected) {
  const when = !row.cost ? 'Mastered' : row.turns != null ? turnsText(row.turns) : row.known ? 'No teacher' : 'Undiscovered';
  return `
    <button class="lore-row${row.known ? '' : ' is-unknown'}${row.priority ? ' is-priority' : ''}${selected ? ' active' : ''}" data-action="select-lore" data-lore="${row.key}" type="button" aria-pressed="${selected}">
      ${mark(row.key, 18)}
      <span class="lore-name">${escapeHtml(loreName(row.key))}${row.priority ? '<small>Priority</small>' : ''}</span>
      <span class="lore-level num" aria-label="Level ${row.level} of ${MAX_RESEARCH_TIER}">${row.level}<small>/${MAX_RESEARCH_TIER}</small></span>
      <span class="lore-rate num">${row.rate ? `+${points(row.rate)}` : ''}</span>
      <span class="lore-when num">${when}</span>
      ${bar(row)}
    </button>`;
}

function placeText(state, mage) {
  const { place } = mage;
  const at = place.tile?.name || state.map.provinces[mage.tileId]?.name || '';
  return place.name === at ? at : `${place.name}, ${at}`;
}

/** A shrine speeds up one element, and with it what that element adds to its schools. */
function speedText({ place, paths }, key) {
  if (place.mult > 1) return `<span class="lore-speed num" title="Studies go faster here">×${place.mult}</span>`;
  const p = place.path;
  if (!paths[p] || (key && key !== p && !PATH_SCHOOLS[p].includes(key))) return '';
  return `<span class="lore-speed num" title="${MAGIC_PATHS[p].name} studies go faster here">${MAGIC_PATHS[p].name} ×${RESEARCH_PLACES.shrine}</span>`;
}

/** `key` limits the row to the elements that feed that element or school. */
function mageRow(state, faction, { mage, amount }, key) {
  const paths = Object.entries(mage.paths).filter(([p]) => !key || p === key || PATH_SCHOOLS[p].includes(key))
    .map(([p, level]) => `<span style="color:${MAGIC_PATHS[p].color}" title="${MAGIC_PATHS[p].name} ${level}">${pathIcon(p, 12)}${level}</span>`).join('');
  return `
    <button class="lore-mage" data-action="locate-army" data-army-id="${escapeHtml(mage.armyId)}" data-mage="${mage.index}" type="button" title="Show on the map">
      <img src="${unitArt(getUnitDef(mage.unitId), faction)}" alt="" />
      <span class="lore-who"><strong>${escapeHtml(mage.name)}</strong><span>${escapeHtml(placeText(state, mage))} ${speedText(mage, key)}</span></span>
      <span class="lore-paths num">${paths}</span>
      <span class="lore-amount num">+${points(amount)}</span>
    </button>`;
}

/** The two strongest teachers, with the rest folded away so that the spells stay in view. */
function teachers(state, faction, row) {
  const html = row.from.map((entry) => mageRow(state, faction, entry, row.key));
  const shown = html.length > 3 ? 2 : html.length;
  const rest = row.from.slice(shown).reduce((n, { amount }) => n + amount, 0);
  return html.slice(0, shown).join('') + (rest ? `
    <details class="lore-more"><summary>Show ${html.length - shown} more mages<span class="lore-amount num">+${points(rest)}</span></summary>${html.slice(shown).join('')}</details>` : '');
}

const flatRow = ({ label, amount, tileId }) => `
  <${tileId == null ? 'div' : `button data-action="locate-prov" data-prov-id="${tileId}" type="button" title="Show on the map"`} class="lore-flat">
    <span>${escapeHtml(label)}</span><span class="lore-amount num">+${points(amount)}</span>
  </${tileId == null ? 'div' : 'button'}>`;

/** What the priority brings in, split into the court's work and what mages have left over from mastered magic. */
function priorityRows(lore, row) {
  const spare = row.priority * lore.spare / (lore.court + lore.spare);
  return flatRow({ label: 'Court and buildings, as the priority', amount: row.priority - spare }) +
    (spare > 0.05 ? flatRow({ label: 'Mages who have mastered their own magic', amount: spare }) : '');
}

/** Crafts are learned from places, people and workshops, never by study. */
function craftsHtml(nation, faction) {
  if (!nation.lore) return '';
  const where = (id) => Object.keys(DISCOVERIES).filter((poi) => DISCOVERIES[poi].lore === id).map((poi) => POI_TYPES[poi].name).join(', ');
  const row = (id) => {
    const known = nation.lore.includes(id);
    const units = unlockedBy(faction, id).map((u) => getUnitDef(u)?.name).filter(Boolean);
    return `<li class="craft${known ? ' is-known' : ''}"><strong>${known ? icon('check', 11) : ''}${LORE[id].name}</strong>
      <p>${LORE[id].effect}${units.length ? ` ${known ? 'Unlocked' : 'Unlocks'} ${units.map(escapeHtml).join(', ')}.` : ''}${known ? '' : ` <span class="dim">Found at: ${where(id)}.</span>`}</p></li>`;
  };
  const ids = Object.keys(LORE).sort((a, b) => nation.lore.includes(b) - nation.lore.includes(a));
  return `<h4>Crafts <span class="lore-amount num">${nation.lore.length} of ${ids.length}</span></h4>
    <p class="lore-lead">Learned from places you take and people who join you, and kept for good. A castle can also build a workshop for the crafts your own soldiers need.</p>
    <ul class="crafts">${ids.map(row).join('')}</ul>`;
}

function overview(state, lore, faction) {
  const targets = [lore.focus.path, lore.focus.school].filter(Boolean).map((key) => `<strong>${escapeHtml(loreName(key))}</strong>`).join(' and ');
  const mages = lore.mages.filter((m) => m.amount > 0).sort((a, b) => b.amount - a.amount);
  return `
    <header class="lore-head"><h3>Who is studying</h3><span class="lore-amount num">+${points(lore.total)} a turn</span></header>
    <p class="lore-lead">Every mage adds to the magic it knows, wherever it stands and whatever its orders. Castles, archives and shrines speed it up, a castle with a Library most of all.${
      lore.scale !== 1 ? ` Your realm studies at ×${Math.round(lore.scale * 100) / 100}.` : ''}</p>
    ${mages.map((mage) => mageRow(state, faction, { mage, amount: mage.amount })).join('') || '<p class="manage-empty">You have no mages. Recruit one to study magic.</p>'}
    <h4>Court and buildings <span class="lore-amount num">+${points(lore.court)}</span></h4>
    <p class="lore-lead">All of these go to the priority${targets ? `, now ${targets}` : ''}. Select any element or school to change it.${
      lore.spare > 0.05 ? ` So do the ${points(lore.spare)} points above that your mages would have added to magic you have mastered.` : ''}</p>
    ${lore.flat.map(flatRow).join('')}
    ${craftsHtml(state.nations[state.playerNationId], faction)}`;
}

/** One thing a spell needs: met or missing. */
const need = (ok, html, title) => `<span class="lore-need${ok ? ' is-met' : ''}" title="${escapeHtml(title)}">${ok ? icon('check', 11) : ''}${html}</span>`;

function spellRow(nation, lore, spell, key) {
  const { levels } = nation.research;
  const path = MAGIC_PATHS[spell.path];
  const known = GameState.nationKnowsSpell(nation, spell);
  const national = known && spell.tier > 0 && ((levels[spell.path] || 0) < spell.tier || (levels[spell.school] || 0) < spell.tier);
  const casters = lore.mages.filter((m) => (m.paths[spell.path] || 0) >= spell.pathLevel);
  const other = isPathLore(key) ? spell.school : spell.path;
  const names = [...new Set(casters.map((m) => m.name))];
  return `
    <li class="lore-spell${known ? ' is-known' : ''}">
      <div><strong>${escapeHtml(spell.name)}</strong> <small>${KINDS[spell.kind] || ''}${spell.gemCost ? `, ${spell.gemCost} ${path.name} gem${spell.gemCost === 1 ? '' : 's'}` : ''}</small></div>
      <div class="lore-needs num">
        ${national ? need(true, 'National spell', 'Your mages are taught this from the start')
          : spell.tier ? need((levels[other] || 0) >= spell.tier, `Research ${escapeHtml(loreName(other))} ${spell.tier}`, `${loreName(other)} must also reach level ${spell.tier}`) : ''}
        ${need(casters.length, `Caster ${path.name} ${spell.pathLevel}`, names.length ? `Can cast it: ${names.join(', ')}` : `None of your mages has ${path.name} ${spell.pathLevel}`)}
      </div>
      <p>${escapeHtml(spell.desc)}</p>
    </li>`;
}

const itemRow = (item, level, cost, mages) => `
  <li class="lore-spell${level >= item.tier ? ' is-known' : ''}"><div><strong>${escapeHtml(item.name)}</strong> <small>Magic item, ${cost} ${MAGIC_PATHS[item.path].name} gem${cost === 1 ? '' : 's'}</small></div>
    <div class="lore-needs num">${need(mages.some((m) => (m.paths[item.path] || 0) >= (item.pathLevel || 1)), `Mage ${MAGIC_PATHS[item.path].name} ${item.pathLevel || 1}`, 'Needed to forge it')}</div><p>${escapeHtml(item.desc || '')}</p></li>`;

function unlocks(state, nation, lore, row) {
  const tiers = Array.from({ length: MAX_RESEARCH_TIER + 1 }, (_, tier) => [
    ...SPELLS.filter((s) => s.tier === tier && s[isPathLore(row.key) ? 'path' : 'school'] === row.key)
      .sort((a, b) => lore.rows[b.path].known - lore.rows[a.path].known).map((s) => spellRow(nation, lore, s, row.key)),
    ...(row.key === 'construction' ? ARTIFACTS.filter((a) => a.tier === tier).map((a) => itemRow(a, row.level, GameState.getArtifactForgeCost(state, nation.id, a.id).gemCost, lore.mages)) : []),
  ]);
  return tiers.map((list, tier) => (list.length ? `
    <h4>${tier ? `${escapeHtml(loreName(row.key))} ${tier}` : 'Known from the start'}${tier > row.level ? '' : icon('check', 12)}</h4>
    <ul>${list.join('')}</ul>` : '')).join('');
}

function detail(state, nation, lore, row, faction) {
  const name = escapeHtml(loreName(row.key));
  const pinned = Object.values(nation.research.focus).includes(row.key) && Boolean(row.priority);
  const goal = !row.cost ? 'Every level is known.'
    : `${points(row.progress)} of ${row.cost} toward ${row.known ? escapeHtml(rowGoal(row)) : `discovering ${name}`}${row.turns != null ? `, ${turnsText(row.turns)} left` : ''}`;
  const priority = !row.cost ? '' : `
    <button class="btn btn-sm ${pinned ? 'btn-iron' : 'btn-bronze'}" data-action="set-research" data-lore="${row.key}" type="button"
      title="${pinned ? 'Your scholars pick what your mages can use most' : `Court and building research goes to one element and one school`}">${pinned ? 'Let scholars choose' : row.priority ? 'Keep as priority' : 'Make priority'}</button>`;
  return `
    <button class="lore-back" data-action="select-lore" data-lore="" type="button">${icon('chevron', 12)}Mages and crafts</button>
    <header class="lore-head">${mark(row.key, 22)}<h3>${name}</h3><span class="lore-tier num">Level ${row.level}</span>${priority}</header>
    <p class="lore-lead">${escapeHtml((MAGIC_PATHS[row.key] || RESEARCH_SCHOOLS[row.key]).desc || '')}</p>
    ${bar(row)}
    <p class="lore-goal num"><span>${goal}</span>${row.rate ? `<span class="lore-amount">+${points(row.rate)} a turn</span>` : ''}</p>
    ${row.known ? '' : row.priority
      ? `<p class="lore-unknown is-underway">Your court is working out ${name} by experiment. A mage, a magic site or a shrine of ${name} would reveal it at once.</p>`
      : `<p class="lore-unknown">No one can teach your realm ${name} yet. A mage, a magic site or a shrine of ${name} reveals it. Failing that, make it the priority and your court works it out by experiment.</p>`}
    ${row.cost && (row.known || row.priority) ? `
      <h4>Contributing${row.from.length > 3 ? `, ${row.from.length} mages` : ''}</h4>
      ${row.priority ? priorityRows(lore, row) : ''}
      ${teachers(state, faction, row)}
      ${row.rate ? '' : `<p class="manage-empty">None of your mages teaches this. ${isPathLore(row.key) ? `Recruit one with ${name} magic` : 'Recruit other kinds of mage'}, or make it the priority.</p>`}` : ''}
    <div class="lore-unlocks">${unlocks(state, nation, lore, row)}</div>`;
}

/** Fills `body` with the tab. `selected` is an element or school key, or null for the overview. */
export function renderResearch(body, state, selected) {
  const nation = state.nations[state.playerNationId];
  const faction = FACTIONS_BY_ID[nation.factionId] || {};
  const lore = GameState.getLore(state, nation.id);
  const rows = (list) => list.map((key) => loreRow(lore.rows[key], key === selected)).join('');
  body.innerHTML = `
    <div class="lore-grid">
      <nav class="lore-list" aria-label="Elements and schools">
        <h3>Elements</h3>${rows(LORE_LIST.filter(isPathLore))}
        <h3>Schools</h3>${rows(LORE_LIST.filter((key) => !isPathLore(key)))}
      </nav>
      <section class="lore-detail">${selected ? detail(state, nation, lore, lore.rows[selected], faction) : overview(state, lore, faction)}</section>
    </div>`;
}
