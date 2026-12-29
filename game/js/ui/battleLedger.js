/**
 * The account of a battle, unit by unit: who fought, who died, who ran, and what each did to the enemy.
 */
import { describeGems, reconstructBattleReplay } from '../engine/gameState.js';
import { getUnitDef } from '../data/units.js';
import { escapeHtml, unitArt } from './format.js';

const SIDES = ['attacker', 'defender'];

/** Both sides of a battle, the player's first. Battles from older saves are fought again to count them. */
export function battleSides(battle, me) {
  const full = battle.attacker?.ledger ? battle : reconstructBattleReplay(battle);
  const sides = SIDES.map((key) => ({ ...full[key], key, won: full.winner === key })).filter((s) => s.ledger);
  return sides.length === 2 && sides[1].nationId === me && me ? sides.reverse() : sides;
}

const num = (value, look = '') => `<td class="num ${value ? look : 'nil'}">${value ? value.toLocaleString('en-US') : '–'}</td>`;

function lineHtml(row, colors) {
  const unit = getUnitDef(row.unitId), kind = unit?.name || row.unitId;
  const fate = !row.leader || row.fought > 1 ? '' : row.lost ? '<em class="is-dead">Killed</em>'
    : `<em class="${row.hp < row.maxHp ? 'is-hurt' : ''}">${row.hp} of ${row.maxHp} HP left</em>`;
  const name = row.leader && row.name ? row.name : kind;
  const under = [name === kind ? '' : escapeHtml(kind), row.summon ? 'Summoned' : '', fate, row.strays ? `${row.strays} killed by stray shots from their own side` : ''].filter(Boolean).join(' · ');
  return `<tr class="${row.leader ? 'is-leader' : ''}${row.lost && row.lost >= row.fought ? ' is-gone' : ''}">
    <th scope="row"><div><img src="${unitArt(unit, colors)}" alt="" /><span>${escapeHtml(name)}${under ? `<small>${under}</small>` : ''}</span></div></th>
    ${num(row.fought)}${num(row.lost, 'is-lost')}${num(row.fled, 'is-fled')}${num(row.kills, 'is-kills')}${num(row.damage)}</tr>`;
}

function sideHtml(side) {
  const sum = (key, all = false) => side.ledger.reduce((n, r) => n + (r.summon && !all ? 0 : r[key]), 0);
  const gems = describeGems(side.gemsSpent);
  return `<div class="ledger-side">
    <h4><i style="background:${escapeHtml(side.color)}"></i>${escapeHtml(side.nationName)}<span>${side.won ? 'Won' : 'Beaten'}${gems ? ` · spent ${escapeHtml(gems)}` : ''}</span></h4>
    <table>
      <thead><tr><th scope="col">Unit</th><th scope="col">Fought</th><th scope="col">Died</th><th scope="col">Fled</th><th scope="col">Kills</th><th scope="col">Damage</th></tr></thead>
      <tbody>${side.ledger.map((r) => lineHtml(r, { color: side.color, secondaryColor: side.secondaryColor })).join('')}</tbody>
      <tfoot><tr><th scope="row">Total</th>${num(sum('fought'))}${num(sum('lost'), 'is-lost')}${num(sum('fled'), 'is-fled')}${num(sum('kills', true), 'is-kills')}${num(sum('damage', true))}</tr></tfoot>
    </table>
  </div>`;
}

export const ledgerHtml = (battle, me) => `<div class="battle-ledger">${battleSides(battle, me).map(sideHtml).join('')}</div>`;

/** The dead of both sides in a few words. */
export function tollText(battle, me) {
  const a = battle.attacker, d = battle.defender;
  const [us, them] = d?.nationId === me ? [d, a] : [a, d];
  const lost = (s) => `${s.losses ? s.losses : 'none'} of ${s.startCount}`;
  return us?.nationId === me ? `We lost ${lost(us)}. They lost ${lost(them)}.` : `${us.nationName} lost ${lost(us)}. ${them.nationName} lost ${lost(them)}.`;
}

/** A folded account, headed by `summary`. It is drawn when first opened, by `fillOnOpen`. */
export const tollHtml = (battle, summary) =>
  `<details class="report-toll" data-battle="${escapeHtml(battle.id)}"><summary>${escapeHtml(summary)}</summary></details>`;

/** `stateOf` gives the campaign whose battles are listed under `root`. */
export function fillOnOpen(root, stateOf) {
  // `toggle` does not bubble.
  root.addEventListener('toggle', ({ target }) => {
    if (!target.dataset.battle || !target.open || target.querySelector('.battle-ledger')) return;
    const { battleHistory, playerNationId } = stateOf();
    const battle = battleHistory.find((b) => String(b.id) === target.dataset.battle);
    if (battle) target.insertAdjacentHTML('beforeend', ledgerHtml(battle, playerNationId));
  }, true);
}
