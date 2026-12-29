/**
 * The news that opens each turn: what happened while the last one played out.
 */
import { getSeasonForTurn } from '../engine/gameState.js';
import { knownState } from '../engine/vision.js';
import { escapeHtml, ourWords } from './format.js';
import { icon, seasonIcon } from './icons.js';
import { openPrizes } from '../engine/prizes.js';
import { fillOnOpen, tollHtml, tollText } from './battleLedger.js';

const SECTIONS = [
  ['season', 'The season', 'leaf'],
  ['battles', 'Battles', 'swords'],
  ['race', 'Up for grabs', 'flag'],
  ['wilds', 'Raids and warlords', 'skull'],
  ['finds', 'Discoveries and treasure', 'gem'],
  ['court', 'At your court', 'crown'],
  ['land', 'Land', 'flag'],
  ['lore', 'Magic and learning', 'book'],
  ['works', 'Building', 'castle'],
  ['notes', 'Other news', 'scroll'],
  ['world', 'Word from abroad', 'eye'],
];
/** More rows than this in the news from abroad are folded away. */
const WORLD_ROWS = 4;

const LOOTED = /pillaged|plundered|sacked|took .* from|broke|defeated|cut off|nearly died|fallen|ice will break/;

function sectionOf(event, me, name) {
  const mine = event.nationId === me || event.foeId === me;
  if (!mine) return !event.nationId && !event.foeId && !['battle', 'system'].includes(event.category) ? 'wilds' : 'world';
  if (event.prize) return 'race';
  if (event.season) return 'season';
  if (event.raid || event.warlord) return 'wilds';
  if (event.item || event.found || event.category === 'site') return 'finds';
  if (event.built) return 'works';
  if (event.joined || event.category === 'recruit') return 'court';
  if (event.category === 'battle') return 'battles';
  if (event.category === 'conquest') return event.foeId || event.text.startsWith(name) ? 'land' : 'wilds';
  return { magic: 'lore', research: 'lore', throne: 'land', pretender: 'court' }[event.category] || 'notes';
}

/** One line for all the empty land taken in a turn, however much of it there was. */
function mergeLand(all, name) {
  const same = new Map();
  for (const e of all) same.set(e.text, [...(same.get(e.text) || []), e]);
  const rows = [...same.values()].flatMap((group) => {
    const [e] = group, seized = `seized ${e.place} from`;
    return group.length > 1 && e.text.includes(seized) ? [{ ...e, text: e.text.replace(seized, `seized ${group.length} tiles of ${e.place} from`) }] : group;
  });
  const taken = rows.filter((e) => e.nationId && e.text === `${name} seized ${e.place}!`);
  if (taken.length < 2) return rows;
  const count = new Map();
  for (const e of taken) count.set(e.place, (count.get(e.place) || 0) + 1);
  const places = [...count].map(([place, n]) => (n > 1 ? `${place} (${n})` : place));
  const list = places.length > 1 ? `${places.slice(0, -1).join(', ')} and ${places.at(-1)}` : places[0];
  return [{ ...taken[0], text: `${name} took ${taken.length} tiles: ${list}.` }, ...rows.filter((e) => !taken.includes(e))];
}

/** Everything the player learned since the last End Turn, sorted into sections. */
export function turnNews(state) {
  if (!state?.reportFrom) return [];
  const me = state.playerNationId, name = state.nations[me].name;
  const news = Object.fromEntries(SECTIONS.map(([id]) => [id, []]));
  const fresh = knownState(state).events.filter((e) => Number(e.id.slice(3)) >= state.reportFrom);
  for (const e of fresh) {
    if (e.nationId && e.nationId !== me && e.text.endsWith('no hidden sites there.')) continue;
    news[sectionOf(e, me, name)].unshift({ ...e, place: state.map.provinces[e.provinceId]?.name });
  }
  // What is still out there is worth a line each turn, until somebody has it.
  for (const p of openPrizes(state)) {
    if (news.race.some((e) => e.prize === p.id)) continue;
    const place = state.map.provinces[p.tileId].name;
    news.race.push({ id: `evt0_${p.id}`, nationId: me, provinceId: p.tileId, prize: p.id, place, text: `The ${p.name.toLowerCase()} near ${place} is still there for ${p.turns} more ${p.turns === 1 ? 'turn' : 'turns'}.` });
  }
  news.land = mergeLand(news.land, name);
  return SECTIONS.map(([id, title, look]) => ({ id, title, look, rows: news[id] })).filter((s) => s.rows.length);
}

export class TurnReport {
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.el = document.getElementById('turn-report');
    this.el.addEventListener('click', (e) => this._click(e.target.closest('[data-report]')));
    fillOnOpen(this.el, () => this.state);
  }

  get isOpen() {
    return !this.el.classList.contains('hidden');
  }

  close() {
    if (!this.isOpen) return false;
    this.el.classList.add('hidden');
    return true;
  }

  /** Shows the news. False if there is none. */
  open(state, everyTurn) {
    const news = turnNews(state);
    if (!news.length) return false;
    const { name } = state.nations[state.playerNationId];
    const fought = new Map((state.battleHistory || []).map((b) => [String(b.id), b]));
    const told = new Set();
    this.state = state;
    const season = getSeasonForTurn(state.turn);
    const row = (e, about) => {
      const bad = (e.foeId === state.playerNationId && e.nationId !== state.playerNationId) || (about !== 'world' && LOOTED.test(e.text) && !e.text.startsWith(name));
      const text = escapeHtml(ourWords(e.text, name));
      const battle = fought.get(String(e.battleId));
      // One battle can make several lines of news. The first of them carries the account.
      const tell = battle && !told.has(battle.id);
      if (tell) told.add(battle.id);
      return `<li class="${e.wound || bad ? 'bad' : ''}">
        ${e.place ? `<button class="report-line" data-report="go" data-id="${e.provinceId}" type="button">${text}</button>` : `<span class="report-line">${text}</span>`}
        ${battle ? `<button class="text-link" data-report="watch" data-id="${escapeHtml(e.battleId)}" type="button">Watch</button>` : ''}
        ${tell ? tollHtml(battle, tollText(battle, state.playerNationId)) : ''}
      </li>`;
    };
    const section = (s) => {
      const rows = s.rows.map((e) => row(e, s.id)), kept = s.id === 'world' && rows.length > WORLD_ROWS + 1 ? WORLD_ROWS : rows.length;
      return `<section class="report-${s.id}"><h3>${icon(s.look, 14)} ${s.title}</h3><ul>${rows.slice(0, kept).join('')}</ul>
        ${kept < rows.length ? `<details><summary>${rows.length - kept} more</summary><ul>${rows.slice(kept).join('')}</ul></details>` : ''}</section>`;
    };
    this.el.innerHTML = `
      <header>
        <h2>Turn ${state.turn}</h2>
        <span>${seasonIcon(season.name, 14)} ${escapeHtml(season.name)}</span>
        <button class="btn-icon-close" data-report="close" type="button" aria-label="Close">${icon('close', 14)}</button>
      </header>
      <div class="report-body">${news.map(section).join('')}</div>
      <footer>
        <button class="report-toggle" data-report="toggle" type="button" role="switch" aria-checked="${everyTurn}">
          <i class="switch-track" aria-hidden="true"></i> Show every turn</button>
        <button class="text-link" data-report="battles" type="button">All battles</button>
        <button class="btn btn-bronze" data-report="close" type="button">Continue <kbd>Space</kbd></button>
      </footer>`;
    this.el.classList.remove('hidden');
    this.el.querySelector('.report-body').scrollTop = 0;
    return true;
  }

  _click(btn) {
    if (!btn) return;
    const { report: action, id } = btn.dataset;
    if (action === 'toggle') {
      const on = btn.getAttribute('aria-checked') !== 'true';
      btn.setAttribute('aria-checked', on);
      this.callbacks.onToggle(on);
      return;
    }
    this.close();
    if (action === 'go') this.callbacks.onGo(Number(id));
    else if (action === 'watch') this.callbacks.onWatch(id);
    else if (action === 'battles') this.callbacks.onBattles();
  }
}
