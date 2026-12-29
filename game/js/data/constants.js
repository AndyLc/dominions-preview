// Core Constants for Thrones of Ash (Dominions 6 & Conquest of Elysium inspired)

export const MAGIC_PATHS = {
  F: { id: 'F', name: 'Fire', color: '#e85d2a', glow: '#ff9044', icon: '🔥', gemName: 'Fire Gems' },
  A: { id: 'A', name: 'Air', color: '#7cc4e8', glow: '#b6e6ff', icon: '⚡', gemName: 'Air Gems' },
  W: { id: 'W', name: 'Water', color: '#3b82c4', glow: '#6eb8f5', icon: '❄', gemName: 'Water Gems' },
  E: { id: 'E', name: 'Earth', color: '#b88b4a', glow: '#e0b872', icon: '◆', gemName: 'Earth Gems' },
  S: { id: 'S', name: 'Astral', color: '#a87be8', glow: '#d2b0ff', icon: '✦', gemName: 'Astral Pearls' },
  D: { id: 'D', name: 'Death', color: '#7d8a74', glow: '#a9c79b', icon: '☠', gemName: 'Death Gems' },
  N: { id: 'N', name: 'Nature', color: '#58a852', glow: '#89db7f', icon: '✿', gemName: 'Nature Gems' },
  B: { id: 'B', name: 'Blood', color: '#c42b3b', glow: '#ff5265', icon: '🩸', gemName: 'Blood Slaves' },
};

export const PATH_LIST = ['F', 'A', 'W', 'E', 'S', 'D', 'N', 'B'];

// Hidden magic sites run from level 0 (any mage of the path) to this level.
export const SITE_MAX_LEVEL = 4;

/** "3 Fire, 1 Air" for a gem map such as { F: 3, A: 1 }. */
export function describeGems(gems) {
  return PATH_LIST.filter((p) => gems?.[p] > 0).map((p) => `${gems[p]} ${MAGIC_PATHS[p].name}`).join(', ');
}

export const RESEARCH_SCHOOLS = {
  conjuration: {
    id: 'conjuration',
    name: 'Conjuration',
    desc: 'Summon elementals, undead hordes, demons, and ancient beasts.',
  },
  alteration: {
    id: 'alteration',
    name: 'Alteration',
    desc: 'Armor hardening, fog, ethereal form, and battlefield transmutations.',
  },
  evocation: {
    id: 'evocation',
    name: 'Evocation',
    desc: 'Devastating elemental blasts, chain lightning, meteors, and banefire.',
  },
  construction: {
    id: 'construction',
    name: 'Construction',
    desc: 'Forge powerful weapons, armor, and arcane artifacts for your champions.',
  },
  enchantment: {
    id: 'enchantment',
    name: 'Enchantment',
    desc: 'Army-wide buffs, necrotic raising, healing, and global enchantments.',
  },
  thaumaturgy: {
    id: 'thaumaturgy',
    name: 'Thaumaturgy',
    desc: 'Mind blasts, soul slaying, fear, communions, and astral teleportation.',
  },
};

export const SCHOOL_LIST = Object.keys(RESEARCH_SCHOOLS);

// Points to reach each level of an element or a school.
export const RESEARCH_TIER_COSTS = [0, 12, 40, 100, 200, 340];
/** Cost to discover an element nobody can teach. */
export const EXPERIMENT_COST = 60;
/** What a mage gives per turn for each magic level: this much to the element, and as much again to its schools. */
export const RESEARCH_PER_LEVEL = 2;
/** The schools each element teaches. */
export const PATH_SCHOOLS = {
  F: ['evocation', 'conjuration'],
  A: ['evocation', 'alteration'],
  W: ['evocation', 'alteration'],
  E: ['construction', 'alteration'],
  S: ['thaumaturgy', 'enchantment'],
  D: ['enchantment', 'conjuration', 'thaumaturgy'],
  N: ['conjuration', 'enchantment'],
  B: ['conjuration', 'evocation'],
};
/** How fast mages study by where they stand, plus the flat research of a court and of each castle. */
export const RESEARCH_PLACES = {
  field: { id: 'field', name: 'In the field', mult: 1 },
  castle: { id: 'castle', name: 'Castle', mult: 1.5 },
  archive: { id: 'archive', name: 'Archive', mult: 2 },
  library: { id: 'library', name: 'Library', mult: 2.5 },
  shrine: 2,
  court: 8,
  fort: 3,
};
export const FACTION_RESEARCH = { vael: 1.12, abyss: 1.08, aethel: 1.08 };
export const MAX_RESEARCH_TIER = 5;

export const TERRAIN_TYPES = {
  plains: {
    id: 'plains',
    name: 'Ashen Plains',
    goldBase: 2,
    ironBase: 1,
    defenseBonus: 0,
    moveCost: 1,
    gemBias: ['E', 'F', 'A'],
  },
  forest: {
    id: 'forest',
    name: 'Gnarled Woods',
    goldBase: 1,
    ironBase: 1,
    defenseBonus: 1,
    moveCost: 2,
    gemBias: ['N', 'W', 'A'],
  },
  highlands: {
    id: 'highlands',
    name: 'Iron Crags',
    goldBase: 1,
    ironBase: 3,
    defenseBonus: 2,
    moveCost: 2,
    gemBias: ['E', 'A', 'F'],
  },
  swamp: {
    id: 'swamp',
    name: 'Blighted Fen',
    goldBase: 1,
    ironBase: 1,
    defenseBonus: 1,
    moveCost: 2,
    gemBias: ['D', 'W', 'N'],
  },
  wastes: {
    id: 'wastes',
    name: 'Cinder Wastes',
    goldBase: 1,
    ironBase: 2,
    defenseBonus: 1,
    moveCost: 2,
    gemBias: ['F', 'D', 'B'],
  },
  tundra: {
    id: 'tundra',
    name: 'Rime Wastes',
    goldBase: 1,
    ironBase: 1,
    defenseBonus: 1,
    moveCost: 2,
    gemBias: ['W', 'A', 'D'],
  },
  desert: {
    id: 'desert',
    name: 'Sun-Bleached Dunes',
    goldBase: 1,
    ironBase: 1,
    defenseBonus: 0,
    moveCost: 1,
    gemBias: ['F', 'S', 'D'],
  },
  coast: {
    id: 'coast',
    name: 'Storm Coast',
    goldBase: 2,
    ironBase: 1,
    defenseBonus: 0,
    moveCost: 1,
    gemBias: ['W', 'A', 'S'],
  },
  ocean: { id: 'ocean', name: 'Sunless Sea', passable: false },
  peak: { id: 'peak', name: 'Jagged Peaks', passable: false },
  river: { id: 'river', name: 'Deep River', passable: false, isRiver: true,
    moveCost: 1, defenseBonus: 0, goldBase: 2, ironBase: 0, gemBias: ['W', 'A', 'N'] },
  ford: { id: 'ford', name: 'Bridge & Ford', passable: true, isBridge: true,
    moveCost: 1, defenseBonus: 1, goldBase: 2, ironBase: 1, gemBias: ['W', 'E', 'A'] },
};

export const SPIRE_TYPES = {
  citadel: {
    id: 'citadel',
    name: 'Iron Citadel',
    fortLevel: 2,
    ascensionPoints: 0,
    recruitBonus: 1,
    goldBonus: 35,
    ironBonus: 10,
    color: '#c8a25e',
    desc: 'Fortified recruiting stronghold with standing auto-reinforce queues.',
  },
  great_spire: {
    id: 'great_spire',
    name: 'Capital Spire',
    fortLevel: 3,
    ascensionPoints: 0,
    recruitBonus: 2,
    goldBonus: 95,
    ironBonus: 18,
    color: '#e3bd72',
    desc: 'A towering spire, and the seat of its ruler.',
  },
  throne_fire: {
    id: 'throne_fire',
    name: 'Spire of Eternal Flame',
    isThrone: true,
    fortLevel: 2,
    ascensionPoints: 2,
    path: 'F',
    gemYield: { F: 3 },
    globalBless: { attack: 1, fireRes: 25 },
    color: '#e85d2a',
    desc: 'Ascension Throne (2 pts). Grants +3 Fire Gems/turn, +1 Attack & 25% Fire Resist empire-wide.',
  },
  throne_death: {
    id: 'throne_death',
    name: 'Ossuary Monolith',
    isThrone: true,
    fortLevel: 2,
    ascensionPoints: 2,
    path: 'D',
    gemYield: { D: 3 },
    globalBless: { fear: 2, morale: 1 },
    color: '#88b37e',
    desc: 'Ascension Throne (2 pts). Grants +3 Death Gems/turn and +1 Morale to all armies.',
  },
  throne_stars: {
    id: 'throne_stars',
    name: 'Astral Obelisk',
    isThrone: true,
    fortLevel: 2,
    ascensionPoints: 2,
    path: 'S',
    gemYield: { S: 3 },
    globalBless: { mr: 2, researchBonus: 20 },
    color: '#b084f5',
    desc: 'Ascension Throne (2 pts). Grants +3 Astral Pearls/turn, +2 MR & +20 Research/turn.',
  },
  throne_iron: {
    id: 'throne_iron',
    name: 'Throne of the Forge',
    isThrone: true,
    fortLevel: 3,
    ascensionPoints: 2,
    path: 'E',
    gemYield: { E: 3 },
    globalBless: { prot: 2, ironBonus: 25 },
    color: '#cfa15a',
    desc: 'Ascension Throne (2 pts). Grants +3 Earth Gems/turn, +2 Armor Protection & +25 Iron/turn.',
  },
  throne_frost: {
    id: 'throne_frost',
    name: 'Glacial Crown',
    isThrone: true,
    fortLevel: 2,
    ascensionPoints: 1,
    path: 'W',
    gemYield: { W: 2, A: 1 },
    globalBless: { defense: 1, coldRes: 30 },
    color: '#5faee8',
    desc: 'Ascension Throne (1 pt). Grants +2 Water & +1 Air Gems/turn, +1 Defence & 30% Cold Resist.',
  },
  throne_blood: {
    id: 'throne_blood',
    name: 'Crimson Ziggurat',
    isThrone: true,
    fortLevel: 2,
    ascensionPoints: 2,
    path: 'B',
    gemYield: { B: 3 },
    globalBless: { sacredStrength: 2, sacredHp: 3 },
    color: '#d9384a',
    desc: 'Ascension Throne (2 pts). Grants +3 Blood Slaves/turn, +2 Strength & +3 HP to blessed troops.',
  },
  throne_verdant: {
    id: 'throne_verdant',
    name: 'World-Root Spire',
    isThrone: true,
    fortLevel: 2,
    ascensionPoints: 1,
    path: 'N',
    gemYield: { N: 3 },
    globalBless: { regen: 5, goldBonus: 35 },
    color: '#5fb85a',
    desc: 'Ascension Throne (1 pt). Grants +3 Nature Gems/turn, +35 Gold/turn & 5% Battle Regeneration.',
  },
  ancient_tower: {
    id: 'ancient_tower',
    name: 'Arcane Watchspire',
    fortLevel: 1,
    ascensionPoints: 0,
    recruitBonus: 0,
    goldBonus: 20,
    ironBonus: 5,
    researchBonus: 12,
    path: 'S',
    gemYield: { S: 1 },
    color: '#7c9eb8',
    desc: 'Ancient stone spire granting +12 Research/turn and tactical defense.',
  },
  watchtower: {
    id: 'watchtower', name: 'Watchtower', fortLevel: 1, goldBonus: 22, ironBonus: 4,
    color: '#c8b685', desc: 'Stone sentry tower guarding a pass. Its walls shelter the defending host.',
  },
  border_keep: {
    id: 'border_keep', name: 'Border Keep', fortLevel: 2, goldBonus: 28, ironBonus: 8,
    color: '#bab6a4', desc: 'A walled redoubt. Invaders must breach its double rampart.',
  },
};

function landmark(id, name, goldBonus, ironBonus, desc, extras = {}) {
  return { id, name, goldBonus, ironBonus, desc, ...extras };
}

function shrine(id, name, path, desc) {
  return landmark(id, name, 14, 2, desc, { path, color: MAGIC_PATHS[path].color, gemYield: { [path]: 2 } });
}

export const POI_TYPES = {
  ...SPIRE_TYPES,
  hamlet: landmark('hamlet', 'Hamlet', 28, 2, 'A handful of farms pay grain tithes to their liege.', { population: 1100 }),
  village: landmark('village', 'Village', 46, 4, 'Crofts and a bustling market sustain the war chest.', { population: 2400 }),
  town: landmark('town', 'Market Town', 70, 7, 'Merchants pay a toll at the town gates.', { population: 5300 }),
  city: landmark('city', 'Free City', 106, 10, 'A wealthy guild city with a seasoned militia.', { population: 9400 }),
  iron_mine: landmark('iron_mine', 'Iron Mine', 18, 24, 'Deep iron veins supply the kingdom’s armouries.'),
  deep_quarry: landmark('deep_quarry', 'Deep Quarry', 30, 17, 'Stonecutters and ore haulers supply your citadels.'),
  gold_mine: landmark('gold_mine', 'Gold Mine', 86, 6, 'Rich seams beneath the rock fund a standing army.'),
  ancient_library: landmark('ancient_library', 'Ancient Library', 15, 1, 'Scribes decipher star charts and forgotten grimoires.', { researchBonus: 19, gemYield: { S: 1 } }),
  temple_shrine: landmark('temple_shrine', 'Consecrated Shrine', 18, 0, 'A sacred shrine erected by a priest; spreads Dominion (+1/t) and permits sacred recruitment.'),
  fire_forge: shrine('fire_forge', 'Undying Flame', 'F', 'An undying flame beneath the old foundry.'),
  storm_cairn: shrine('storm_cairn', 'Storm Cairn', 'A', 'Forked lightning strikes these stones each solstice.'),
  tidal_shrine: shrine('tidal_shrine', 'Tidal Shrine', 'W', 'A stone font that rises and falls with the sea.'),
  earth_cavern: shrine('earth_cavern', 'Earth Cavern', 'E', 'Crystals bloom in the deep halls.'),
  star_obelisk: shrine('star_obelisk', 'Star Obelisk', 'S', 'A fallen star caught in a spire of glass.'),
  bone_barrow: shrine('bone_barrow', 'Bone Barrow', 'D', 'The unquiet dead guard this ancient burial mound.'),
  sacred_grove: shrine('sacred_grove', 'Sacred Grove', 'N', 'The roots of the elder trees drink from a living spring.'),
  blood_altar: shrine('blood_altar', 'Summoning Circle', 'B', 'A forbidden cult keeps the red stone wet, and something keeps answering.'),
  ancient_ruins: landmark('ancient_ruins', 'Ancient Ruins', 9, 2, 'Grave goods and scorched books under fallen vaults.', { loot: { gold: 90, path: 'S', gems: 3 } }),
  monster_lair: landmark('monster_lair', 'Giant Beast Nest', 12, 4, 'Cracked bones, claw marks as deep as an arm, and young that could be raised to the bridle.', { loot: { gold: 110, path: 'N', gems: 3 } }),
  ancient_forge: landmark('ancient_forge', 'Ancient Forge', 16, 16, 'A dwarven hall long fallen in. The great anvils still stand.'),
  old_battlefield: landmark('old_battlefield', 'Old Battlefield', 6, 6, 'Two hosts died here and nobody buried them. They do not lie still.', { path: 'D', color: MAGIC_PATHS.D.color, gemYield: { D: 2 } }),
  trade_post: landmark('trade_post', 'Caravanserai', 38, 4, 'Caravans from beyond the map water their beasts here.'),
  mercenary_camp: landmark('mercenary_camp', 'Mercenary Camp', 14, 4, 'Free companies wait here for whoever pays next.'),
  aqueduct: landmark('aqueduct', 'Forgotten Aqueduct', 20, 2, 'Broken arches that once watered a whole province.'),
  observatory: landmark('observatory', 'Ancient Observatory', 8, 2, 'A bronze dome on a bare peak. The lenses are whole.', { path: 'S', color: MAGIC_PATHS.S.color, researchBonus: 6, gemYield: { S: 1 } }),
  deep_gate: landmark('deep_gate', 'Deep Gate', 14, 14, 'Doors in the living rock. Someone below still oils the hinges.'),
  siege_workshop: landmark('siege_workshop', 'Siege Workshop', 10, 16, 'Half-built engines rot under torn canvas beside the ruined wall.'),
  monastery: landmark('monastery', 'Ancient Monastery', 18, 1, 'The brothers kept copying books and setting bones through every war.', { researchBonus: 12 }),
  leyline: landmark('leyline', 'Ancient Leyline', 5, 1, 'The ground hums. Compasses turn. Mages weep.', { gemYield: { F: 1, A: 1, W: 1, E: 1 } }),
  ancient_portal: landmark('ancient_portal', 'Ancient Portal', 5, 1, 'A ring of black stone with another sky inside it.', { gemYield: { S: 1 } }),
};

// All POIs occupy a single 1x1 tactical tile to prevent multi-tile movement exploits,
// while preserving epic 3D landmark visual scale in landmarks.js.
export const POI_FOOTPRINTS = Object.fromEntries(Object.keys(POI_TYPES).map(id => [id, { w: 1, h: 1 }]));

export const TILE_SIZE = 64;

export const MAP_PRESETS = {
  skirmish: {
    id: 'skirmish',
    name: 'Skirmish (Quick)',
    cols: 48, rows: 34,
    aiCount: 6,
    throneCount: 5,
  },
  standard: {
    id: 'standard',
    name: 'Standard Realm',
    cols: 58, rows: 40,
    aiCount: 9,
    throneCount: 7,
  },
  grand: {
    id: 'grand',
    name: 'Grand Pantheon',
    cols: 68, rows: 46,
    aiCount: 12,
    throneCount: 9,
  },
};

export const DOMINION_SCALES = [
  { id: 'order', neg: 'Turmoil', pos: 'Order', desc: 'Order boosts Gold (+10%/pt); Turmoil raises recruitment luck & chaos.' },
  { id: 'prod', neg: 'Sloth', pos: 'Production', desc: 'Production boosts Iron & Recruitment capacity (+15%/pt).' },
  { id: 'heat', neg: 'Cold', pos: 'Heat', desc: 'Matches your faction climate; harsh mismatch adds fatigue in battle.' },
  { id: 'growth', neg: 'Death', pos: 'Growth', desc: 'Growth boosts Gold & healing; Death empowers Undead & yields Corpses.' },
  { id: 'luck', neg: 'Misfortune', pos: 'Luck', desc: 'Luck boosts Gold (+3%/pt) & windfalls; Misfortune triggers losses & unrest.' },
  { id: 'magic', neg: 'Drain', pos: 'Magic', desc: 'Magic boosts Research (+8%/pt) & reduces spell fatigue; Drain raises MR.' },
];

export const BLESS_EFFECTS = [
  { id: 'solar_weapons', name: 'Solar Weapons', path: 'F', cost: 2, desc: 'Sacred units deal +4 Armor-Piercing Fire damage on melee strikes.' },
  { id: 'fortitude', name: 'Hard Skin', path: 'E', cost: 2, desc: 'Sacred units gain +4 Natural Protection and +2 Strength.' },
  { id: 'swiftness', name: 'Quickness', path: 'A', cost: 3, desc: 'Sacred units gain +3 Attack, +3 Defence, and strike faster.' },
  { id: 'regeneration', name: 'Blood of the Hydra', path: 'N', cost: 3, desc: 'Sacred units regenerate 10% max HP every combat round.' },
  { id: 'undying', name: 'Undying Will', path: 'D', cost: 2, desc: 'Sacred units gain +6 HP, Fear aura, and never rout easily (+4 Morale).' },
  { id: 'ethereal_ward', name: 'Astral Aegis', path: 'S', cost: 3, desc: 'Sacred units gain +4 Magic Resistance and 40% Ethereal evasion.' },
  { id: 'blood_surge', name: 'Blood Vengeance', path: 'B', cost: 3, desc: 'Sacred units gain +3 Strength, +2 Attack & reflect 30% melee damage.' },
  { id: 'frost_ward', name: 'Rime Armor', path: 'W', cost: 2, desc: 'Sacred units gain +3 Defence, Cold Immunity & chill attackers (-2 Att).' },
];

export const ARMY_STANCES = {
  manual: { id: 'manual', name: 'Move', icon: '⚔', desc: 'Standard march, intercept pursuit, and field battle orders.' },
  sneak: { id: 'sneak', name: 'Sneak', icon: '🕶', desc: 'Stealth march (−1 MP): evades enemy pursuit locks and avoids garrison patrols.' },
  hide: { id: 'hide', name: 'Hide', icon: '🌑', desc: 'Conceals host on this tile: immune to pursuit targeting and ambushes intruders (+2 Att, +1 Morale).' },
  siege: { id: 'siege', name: 'Maintain Siege', icon: '🧱', desc: 'Sustains siege lines against adjacent hostile walls (+35% sapper wall damage/turn).' },
  storm: { id: 'storm', name: 'Storm Castle', icon: '🔥', desc: 'Launches an immediate all-out assault against an adjacent enemy fortification.' },
  preach: { id: 'preach', name: 'Preach', icon: '☀', desc: 'Priest preaches your faith to spread Dominion candles here each turn.' },
  auto_search: { id: 'auto_search', name: 'Site Search', icon: '✦', desc: 'Mage roams friendly territory discovering hidden Magic Sites & gems.' },
  auto_expand: { id: 'auto_expand', name: 'Auto-Expand', icon: '🏴', desc: 'Automatically marches into weaker independent or rival territories.' },
  guard: { id: 'guard', name: 'Hold Ground', icon: '🛡', desc: 'Holds current position ready to defend (+1 Defence).' },
};

export const SEASONS = [
  { name: 'Early Spring', icon: '🌱', goldMod: 1.0, coldShift: 0 },
  { name: 'High Summer', icon: '☀', goldMod: 1.1, coldShift: 1 },
  { name: 'Crimson Autumn', icon: '🍂', goldMod: 1.05, coldShift: 0 },
  { name: 'Ash Winter', icon: '❄', goldMod: 0.9, coldShift: -1 },
];

export const SETTLEMENT_POIS = new Set([
  'great_spire', 'citadel', 'city', 'town', 'village', 'hamlet', 'border_keep', 'watchtower',
]);
export const MINE_POIS = new Set(['iron_mine', 'gold_mine', 'deep_quarry']);
