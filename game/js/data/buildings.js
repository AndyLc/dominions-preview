// What a realm can build on its land. How much a building gives depends on the people, climate and soil of the tile.
// `rite` is the one building only this realm knows. Farms are worked differently by each people.

export const HEAT_NAMES = ['Frozen', 'Cold', 'Cool', 'Mild', 'Warm', 'Hot', 'Scorched'];
export const SOIL_NAMES = ['Barren', 'Poor', 'Fair', 'Good', 'Rich'];
export const heatName = (heat) => HEAT_NAMES[heat + 3];
export const soilName = (soil) => SOIL_NAMES[soil];

export const WORKS = {
  farm: { name: 'Farm', gold: 80, iron: 0, icon: 'wheat', needs: 'People, good soil and a climate they are used to' },
  pit: { name: 'Ore Pit', gold: 90, iron: 0, icon: 'pick', needs: 'Highlands, wastes, tundra or a mine' },
  lodge: { name: 'Hunting Lodge', gold: 55, iron: 0, icon: 'bow', needs: 'Forest, swamp, tundra or highlands with few people' },
  market: { name: 'Market', gold: 120, iron: 0, icon: 'coin', needs: 'At least 1,000 people. Better near your other settlements' },
  palisade: { name: 'Palisade', gold: 60, iron: 10, icon: 'shield', needs: '', guard: 260 },
  yard: { name: 'Drill Yard', gold: 100, iron: 20, icon: 'helmet', needs: 'A settlement or other place that recruits', guard: 60, muster: 1 },
  rite: { gold: 150, iron: 10, icon: 'flame', gems: 2 },
};

const FARMS = {
  valen: 'Manor Farm', shroud: 'Pale Fields', moloch: 'Bond Fields', thorn: 'Forest Garden', solis: 'Sun Terraces', khaz: 'Terrace Farm',
  abyss: 'Kelp Beds', nifl: 'Reindeer Pens', khem: 'Canal Fields', krag: 'Boar Pens', vael: 'High Pasture', blight: 'Fungus Beds',
  aethel: 'Fishery', brass: 'Steam Mill', chalice: 'Vineyard', xibalba: 'Maize Terraces',
};

const on = (...terrains) => (tile) => terrains.includes(tile.terrain);
const RITES = {
  valen: { name: 'Relic Chapel', path: 'S', needs: 'At least 600 people', fits: (t) => t.population >= 600 },
  shroud: { name: 'Bone Yard', path: 'D', needs: 'Swamp or tundra', fits: on('swamp', 'tundra') },
  moloch: { name: 'Blood Pit', path: 'B', needs: 'At least 600 people', fits: (t) => t.population >= 600 },
  thorn: { name: 'Moot Grove', path: 'N', needs: 'Forest', fits: on('forest') },
  solis: { name: 'Sun Mirror', path: 'F', needs: 'A warm or hot climate', fits: (t, heat) => heat >= 1 },
  khaz: { name: 'Rune Adit', path: 'E', needs: 'Highlands', fits: on('highlands') },
  abyss: { name: 'Drowned Altar', path: 'W', needs: 'Coast', fits: on('coast') },
  nifl: { name: 'Rime Hall', path: 'W', needs: 'A cool or cold climate', fits: (t, heat) => heat <= -1 },
  khem: { name: 'House of the Dead', path: 'D', needs: 'Desert', fits: on('desert') },
  krag: { name: 'Totem Field', path: 'N', needs: 'Plains', fits: on('plains') },
  vael: { name: 'Sky Mast', path: 'A', needs: 'Highlands', fits: on('highlands') },
  blight: { name: 'Rot Garden', path: 'N', needs: 'Swamp', fits: on('swamp') },
  aethel: { name: 'Storm Harp', path: 'A', needs: 'Coast', fits: on('coast') },
  brass: { name: 'Boiler Works', path: 'F', needs: 'Highlands or wastes', fits: on('highlands', 'wastes') },
  chalice: { name: 'Rose Cloister', path: 'B', needs: 'Forest', fits: on('forest') },
  xibalba: { name: 'Star Court', path: 'B', needs: 'Swamp or a hot climate', fits: (t, heat) => t.terrain === 'swamp' || heat >= 2 },
};

/** A building as this realm knows it. */
export function getWork(id, factionId) {
  const work = WORKS[id];
  if (!work) return null;
  if (id === 'farm') return { id, ...work, name: FARMS[factionId] || work.name };
  if (id === 'rite') return RITES[factionId] ? { id, ...work, ...RITES[factionId] } : null;
  return { id, ...work };
}

/** The seat of a realm starts small. Each level costs more and gives more. */
export const CAPITAL_LEVELS = [
  { level: 1, name: 'Founding Hold', goldBonus: 48, ironBonus: 10, walls: .7, muster: -1, guard: 0 },
  { level: 2, name: 'Walled Seat', goldBonus: 70, ironBonus: 14, walls: .85, muster: 0, guard: 120, gold: 160, iron: 30 },
  { level: 3, name: 'High Seat', goldBonus: 95, ironBonus: 18, walls: 1, muster: 1, guard: 260, gold: 340, iron: 80 },
];
export const TOP_CAPITAL = CAPITAL_LEVELS.length;
/** Saves from before capitals had levels keep the full one. */
export const capitalLevel = (tile) => CAPITAL_LEVELS[(tile?.capLevel || TOP_CAPITAL) - 1];
export const capitalTitle = (tile) => `${capitalLevel(tile).name}, level ${capitalLevel(tile).level} of ${TOP_CAPITAL}`;
