// How an army is divided for battle. Each kind of troop forms one group until the player splits it;
// extra groups have keys such as `ash_spearman#1`. A split is stored as a share of that kind of troop,
// so losses, recruits and transfers keep the proportions the player chose.

export const GROUP_SHAPES = ['line', 'block', 'column', 'wedge', 'loose'];

const FORMATION_SHAPE = { wedge: 'wedge', phalanx: 'block', guard_cmd: 'block', skirmish: 'loose' };

export const groupUnitId = (key) => key.split('#')[0];
export const formationShape = (formation) => FORMATION_SHAPE[formation] || 'line';

// Archers, riders, mages and engines keep an even line behind or beside the foot, whatever shape the foot takes.
const SUPPORT_ROLES = ['archer', 'cavalry', 'flyer', 'mage', 'siege'];

/** The shape a kind of troop takes in a formation until the player gives it one of its own. */
export function defaultShape(formation, unit) {
  return SUPPORT_ROLES.includes(unit?.role) || unit?.weapon?.range > 0 ? 'line' : formationShape(formation);
}

/** The keys of the groups split off from a kind of troop, in the order they were made. */
export function splitKeys(army, unitId) {
  return Object.keys(army.splits || {})
    .filter((key) => key.startsWith(`${unitId}#`))
    .sort((a, b) => Number(a.slice(unitId.length + 1)) - Number(b.slice(unitId.length + 1)));
}

/** @returns {{key: string, unitId: string, count: number, index: number, order?: string, place?: {x, y}, shape?: string}[]} */
export function getBattleGroups(army) {
  const totals = new Map();
  (army?.squads || []).forEach((sq, index) => {
    if (!sq || !(sq.count > 0)) return;
    const seen = totals.get(sq.unitId);
    if (seen) seen.count += sq.count;
    else totals.set(sq.unitId, { count: sq.count, index });
  });
  const groups = [];
  for (const [unitId, { count: total, index }] of totals) {
    let left = total;
    const parts = [];
    for (const key of splitKeys(army, unitId)) {
      // At least one stays behind, so the original group never disappears while its splits remain.
      const count = Math.min(left - 1, Math.round(army.splits[key] * total));
      if (count <= 0) continue;
      parts.push({ key, count });
      left -= count;
    }
    for (const { key, count } of [{ key: unitId, count: left }, ...parts]) {
      groups.push({
        key,
        unitId,
        count,
        index,
        order: army.squadOrders?.[key],
        place: army.squadPlaces?.[key],
        shape: army.squadShapes?.[key],
      });
    }
  }
  return groups;
}

/** Carries the plans for one kind of troop to another army, along with its splits. */
export function copyUnitPlan(from, to, unitId) {
  const keys = [unitId, ...splitKeys(from, unitId)];
  for (const field of ['splits', 'squadPlaces', 'squadShapes', 'squadOrders']) {
    for (const key of keys) {
      const value = from[field]?.[key];
      if (value === undefined) continue;
      to[field] = { ...to[field], [key]: typeof value === 'object' ? { ...value } : value };
    }
  }
}

/** How many squares wide and deep a group stands. `rows` gives the width of each rank from the front. */
export function shapeRanks(shape, squares) {
  if (shape === 'wedge') {
    const rows = [];
    for (let left = squares, width = 1; left > 0; width += 2) {
      rows.push(Math.min(left, width));
      left -= width;
    }
    return rows;
  }
  let width;
  if (shape === 'line') width = Math.min(72, Math.ceil(squares / (squares <= 16 ? 1 : squares <= 44 ? 2 : 3)));
  else if (shape === 'column') width = Math.ceil(Math.sqrt(squares / 3));
  else if (shape === 'loose') width = Math.ceil(Math.sqrt(squares * 2.5));
  else width = Math.ceil(Math.sqrt(squares * 1.6));
  const ranks = Math.ceil(squares / width);
  const rows = [];
  for (let left = squares, r = ranks; r > 0; r--) {
    rows.push(Math.ceil(left / r));
    left -= rows.at(-1);
  }
  return rows;
}
