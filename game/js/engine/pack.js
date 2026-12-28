// Saves keep long lists as columns: each distinct value once, then how they run down the
// list. A map is mostly long stretches of the same thing, so this stays small.

/** `runs` alternates an index into `values` (-1 where there is none) and how often it repeats. */
export function packColumn(list) {
  const values = [], runs = [], known = new Map();
  for (const value of list) {
    let index = -1;
    if (value !== undefined) {
      const key = value && typeof value === 'object' ? `\0${JSON.stringify(value)}` : value;
      index = known.get(key) ?? values.push(value) - 1;
      known.set(key, index);
    }
    if (runs.at(-2) === index) runs[runs.length - 1]++;
    else runs.push(index, 1);
  }
  return { values, runs };
}

export function unpackColumn({ values, runs }) {
  const list = [];
  for (let r = 0; r < runs.length; r += 2) {
    const value = values[runs[r]];
    for (let n = 0; n < runs[r + 1]; n++) list.push(value && typeof value === 'object' ? structuredClone(value) : value);
  }
  return list;
}

export function packTable(rows) {
  const fields = new Set(rows.flatMap(Object.keys));
  return Object.fromEntries([...fields].map((field) => [field, packColumn(rows.map((row) => row[field]))]));
}

export function unpackTable(table) {
  const rows = [];
  for (const [field, column] of Object.entries(table)) {
    unpackColumn(column).forEach((value, i) => {
      rows[i] ??= {};
      if (value !== undefined) rows[i][field] = value;
    });
  }
  return rows;
}

/** A copy without nulls, falses and empty strings, lists or objects, for readers that treat those as absent. */
export function dropEmpty(value) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(dropEmpty);
  return Object.fromEntries(Object.entries(value)
    .map(([key, v]) => [key, dropEmpty(v)])
    .filter(([, v]) => v === 0 || (v && (typeof v !== 'object' || Object.keys(v).length))));
}
