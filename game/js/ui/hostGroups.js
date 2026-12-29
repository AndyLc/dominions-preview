// Commanders picked together stay a group: picking one of them later picks them all. The group is kept on each army,
// so it lasts through marches and saves.
import { commandersOn } from './commandPanel.js';
import { resolveStructureAnchor } from '../engine/gameState.js';

const mates = (state, group) => state.armies.filter((a) => a.group === group && a.alive !== false && a.nationId === state.playerNationId);

/** A group needs two. */
function dissolveSmall(state, group) {
  const left = group ? mates(state, group) : [];
  if (left.length === 1) delete left[0].group;
}

/** Those of an army's group who stand with it, itself included. */
export function groupHere(state, army) {
  if (!army.group) return [army];
  return commandersOn(state, resolveStructureAnchor(state, army.provinceId)).filter((a) => a.group === army.group);
}

/** Makes these commanders one group. Whoever stands with them and was left out leaves it; those elsewhere stay in. */
export function groupTogether(state, armies) {
  const [lead] = armies;
  const old = new Set(armies.map((a) => a.group));
  const group = lead.group || `g${state.groupSerial = (state.groupSerial || 0) + 1}`;
  for (const a of groupHere(state, lead)) if (!armies.includes(a)) delete a.group;
  for (const a of armies) a.group = group;
  for (const g of old.add(group)) dissolveSmall(state, g);
}

export function ungroup(state, armies) {
  const old = new Set(armies.map((a) => a.group));
  for (const a of armies) delete a.group;
  for (const g of old) dissolveSmall(state, g);
}
