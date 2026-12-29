// Named arms and relics that cannot be forged. Somebody already has them, and must be beaten first.
//
// worth  1: kept by strong guards. 2: carried by warlords. 3: hoarded by the worst things on the map.
// carry  who would own such a thing, by the side in independents.js; none means anyone.
const weapon = (name, dmg, type, length, more = {}) => ({ name, dmg, type, length, magic: true, ...more });

const LIST = [
  // --- Kept by guards --------------------------------------------------------
  { id: 'find_kinslayer', name: 'Kinslayer', worth: 1, slot: 'one_hand', weaponStats: weapon('Kinslayer', 13, 'slash', 2), bonuses: { att: 3 },
    desc: 'A plain sword with a bad history.' },
  { id: 'find_gravedigger', name: 'The Gravedigger', worth: 1, slot: 'two_hand', weaponStats: weapon('The Gravedigger', 19, 'slash', 3), bonuses: { str: 2 },
    desc: 'Half axe, half spade, and it has done both jobs.' },
  { id: 'find_long_nail', name: 'The Long Nail', worth: 1, slot: 'one_hand', weaponStats: weapon('The Long Nail', 12, 'pierce', 4, { ap: true }), bonuses: { def: 2 },
    desc: 'A spear hammered from a gate spike. It goes through mail.' },
  { id: 'find_heron_bow', name: 'Heron Bow', worth: 1, slot: 'two_hand', weaponStats: weapon('Heron Bow', 14, 'pierce', 1, { range: 16, ammo: 14 }), bonuses: { prec: 4 },
    desc: 'A tall marsh bow that rarely misses.' },
  { id: 'find_dented_crown', name: 'Dented Crown', worth: 1, slot: 'head', armorStats: { headProt: 15, enc: 0 }, bonuses: { morale: 3, mr: 1 },
    desc: 'It has been knocked off three kings. Men still stand up straight around it.' },
  { id: 'find_widow_mail', name: 'Widow’s Mail', worth: 1, slot: 'body', armorStats: { bodyProt: 17, enc: 1 }, bonuses: { hp: 6 },
    desc: 'Light, close-knit rings, mended where the last owner was stabbed.' },
  { id: 'find_door', name: 'The Door', worth: 1, slot: 'shield', shieldStats: { name: 'The Door', parry: 7, prot: 17, enc: 2, magic: true }, bonuses: {},
    desc: 'It really was a door once. Nothing has come through it since.' },
  { id: 'find_wolf_boots', name: 'Wolfskin Boots', worth: 1, slot: 'feet', armorStats: { enc: -1 }, bonuses: { ap: 5, coldRes: 25 },
    desc: 'Quick, quiet and warm.' },
  { id: 'find_saint_finger', name: 'Finger of a Saint', worth: 1, slot: 'misc', bonuses: { mr: 3, regen: 5 },
    desc: 'Small wounds close by themselves near it.' },
  { id: 'find_star_chart', name: 'Chart of Wrong Stars', worth: 1, slot: 'misc', bonuses: { research: 16, prec: 1 },
    desc: 'It shows a sky nobody has seen. Mages can’t stop looking at it.' },

  // --- Carried by warlords ---------------------------------------------------
  { id: 'find_hearthbreaker', name: 'Hearthbreaker', worth: 2, carry: ['outlaw', 'giant', 'green'], slot: 'two_hand', weaponStats: weapon('Hearthbreaker', 23, 'blunt', 3), bonuses: { str: 3, siege: 15 },
    desc: 'A maul used on doors, walls and the people behind them.' },
  { id: 'find_red_tally', name: 'Red Tally', worth: 2, carry: ['outlaw', 'green', 'hell'], slot: 'one_hand', weaponStats: weapon('Red Tally', 16, 'slash', 2), bonuses: { att: 3, str: 2 },
    desc: 'An axe with a notch for every kill. The haft has been replaced twice.' },
  { id: 'find_widowmaker', name: 'Nine Widows', worth: 2, carry: ['outlaw', 'folk'], slot: 'one_hand', weaponStats: weapon('Nine Widows', 15, 'slash', 2, { ap: true }), bonuses: { att: 4, def: 2 },
    desc: 'A duellist’s sword. The ninth widow had it stolen back.' },
  { id: 'find_oxhide', name: 'Hide of the Black Ox', worth: 2, carry: ['outlaw', 'giant', 'green'], slot: 'body', armorStats: { bodyProt: 18, enc: 1 }, bonuses: { hp: 14, coldRes: 30 },
    desc: 'Thick enough to stop an axe, and it still smells of the ox.' },
  { id: 'find_jaw_helm', name: 'Jaw Helm', worth: 2, carry: ['outlaw', 'giant', 'green', 'hell'], slot: 'head', armorStats: { headProt: 19, enc: 1 }, bonuses: { fear: true, str: 1 },
    desc: 'A helmet made from the jaw of something large. Enemies near it lose heart.' },
  { id: 'find_salt_anchor', name: 'Saltanchor', worth: 2, carry: ['outlaw'], slot: 'two_hand', weaponStats: weapon('Saltanchor', 22, 'blunt', 3), bonuses: { str: 2, hp: 8 },
    desc: 'A ship’s anchor with a grip. Its ship went on without it.' },
  { id: 'find_black_censer', name: 'Black Censer', worth: 2, carry: ['hell', 'dead'], slot: 'misc', bonuses: { hp: 10, regen: 8, pathBoost: { B: 1 } },
    desc: 'It burns without coal.' },
  { id: 'find_grave_lamp', name: 'Grave Lamp', worth: 2, carry: ['dead', 'hell'], slot: 'misc', bonuses: { mr: 3, coldRes: 40, pathBoost: { D: 1 } },
    desc: 'It gives light only to the dead and to those who serve them.' },

  // --- Hoarded by the worst things on the map --------------------------------
  { id: 'find_dawn_reaver', name: 'Dawnreaver', worth: 3, slot: 'one_hand', weaponStats: weapon('Dawnreaver', 19, 'slash', 3, { types: ['slash', 'fire'], ap: true }), bonuses: { att: 5, def: 3, morale: 4 },
    desc: 'A king’s sword from before the ash. Its edge glows at first light.' },
  { id: 'find_mountain_key', name: 'Key to the Mountain', worth: 3, slot: 'two_hand', weaponStats: weapon('Key to the Mountain', 27, 'blunt', 4, { ap: true }), bonuses: { str: 6, siege: 30 },
    desc: 'A giant’s hammer. Few walls last long against it.' },
  { id: 'find_scale_coat', name: 'Coat of Cinders', worth: 3, slot: 'body', armorStats: { bodyProt: 23, enc: 1 }, bonuses: { hp: 20, fireRes: 75 },
    desc: 'Shed dragon scale on chain. Fire hardly touches the wearer.' },
  { id: 'find_hollow_crown', name: 'The Hollow Crown', worth: 3, slot: 'head', armorStats: { headProt: 19, enc: 0 }, bonuses: { mr: 5, fear: true, pathBoost: { D: 1, S: 1 } },
    desc: 'The last head to wear it is still talking somewhere.' },
  { id: 'find_wing_mantle', name: 'Mantle of the Last Griffin', worth: 3, slot: 'body', armorStats: { bodyProt: 15, enc: -1 }, bonuses: { def: 5, flying: true, ap: 4 },
    desc: 'Torn from the last of its kind by a man who wanted the sky.' },
  { id: 'find_heart_stone', name: 'Heart of the Hill', worth: 3, slot: 'misc', bonuses: { hp: 25, regen: 12, prot: 3, pathBoost: { E: 1 } },
    desc: 'It beats, slowly. Wounds close fast for whoever carries it.' },

  // --- Raced for: see prizes.js ----------------------------------------------
  { id: 'find_skyfall', name: 'Skyfall', worth: 2, from: 'star', slot: 'one_hand', weaponStats: weapon('Skyfall', 16, 'slash', 2, { types: ['slash', 'fire'] }), bonuses: { att: 3, morale: 2 },
    desc: 'Beaten out of the star while it was still soft. It never quite cools.' },
  { id: 'find_star_iron', name: 'Star-Iron Plate', worth: 2, from: 'star', slot: 'body', armorStats: { bodyProt: 20, enc: 2 }, bonuses: { mr: 2, fireRes: 30 },
    desc: 'Black, pitted and warm to the touch.' },
  { id: 'find_crater_glass', name: 'Crater Glass', worth: 1, from: 'star', slot: 'misc', bonuses: { mr: 2, pathBoost: { S: 1 } },
    desc: 'Sand from the crater, fused into a lens. Mages see further through it.' },
  { id: 'find_ember_heart', name: 'Ember Heart', worth: 1, from: 'star', slot: 'misc', bonuses: { coldRes: 40, pathBoost: { F: 1 } },
    desc: 'The middle of the star. It has not gone out.' },
  { id: 'find_king_under', name: 'Blade of the King Below', worth: 2, from: 'barrow', slot: 'two_hand', weaponStats: weapon('Blade of the King Below', 21, 'slash', 3, { ap: true }), bonuses: { att: 2, fear: true },
    desc: 'Buried with a king who was not done with it.' },
  { id: 'find_barrow_shield', name: 'Barrow Shield', worth: 2, from: 'barrow', slot: 'shield', shieldStats: { name: 'Barrow Shield', parry: 8, prot: 19, enc: 2, magic: true }, bonuses: { mr: 2 },
    desc: 'It held the door of the tomb shut for four hundred years.' },
  { id: 'find_torc', name: 'Torc of Old Oaths', worth: 1, from: 'barrow', slot: 'misc', bonuses: { morale: 4, hp: 8 },
    desc: 'Twisted gold, cut from a neck that would not bend.' },
  { id: 'find_burial_mask', name: 'Burial Mask', worth: 1, from: 'barrow', slot: 'head', armorStats: { headProt: 16, enc: 0 }, bonuses: { mr: 2, fear: true },
    desc: 'The face on it is not the face of the man who wore it.' },
];

// The rest of the game reads the fields a forged item has.
const PATHS = { misc: 'S', head: 'S', body: 'E', feet: 'A', shield: 'E' };
export const TREASURES = LIST.map((t) => ({ path: PATHS[t.slot] || 'E', pathLevel: 0, gemCost: 0, tier: t.worth + 1, findOnly: true, ...t }));

/** The treasures kept or lost on a tile. */
export const lootOf = (tile) => [tile.treasure ?? []].flat();

function pickFrom(rng, used, fits) {
  const free = TREASURES.filter((t) => !used.has(t.id) && fits(t));
  if (!free.length) return null;
  const { id } = rng.pick(free);
  used.add(id);
  return id;
}

/** A treasure nobody has yet, or null. `side` is who would be carrying it. */
export const pickTreasure = (rng, used, worth, side = null) =>
  pickFrom(rng, used, (t) => !t.from && t.worth === worth && (!side || !t.carry || t.carry.includes(side)));

/** The same, from a fallen star or an open barrow. */
export const findTreasure = (rng, used, from) => pickFrom(rng, used, (t) => t.from === from);
