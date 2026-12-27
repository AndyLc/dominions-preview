// The peoples and creatures that hold the land between the kingdoms.
//
// mood      hostile: raids and hunts. watchful: fights whoever comes near its home.
//           wary: keeps away from everyone. A wronged people turns hostile for a while.
// side      what it is, and `foes` the sides it fights on sight.
// terrain   open ground it settles; `sites` are landmarks it takes over instead.
// deep      least distance from any capital when the war begins; `per` most homes at the start.
// mix       [unit, share, from turn]; leader: [unit, from turn].
// size      strength of a band; `guard` strength of those who stay home.
// growth    how fast a population breeds; `trickle` how fast it arrives by other means.
// roam/range  how far from home it wanders, and how far it goes to hunt or raid.
// spreads   founds new homes when its own is full. holds: moves into places it takes.
// captors   takes people alive; `haul` how many before it heads home.
// local     by terrain, the peoples of peoples.js who live this way there (null: the kind itself).
import { getPeople, PEOPLES } from './peoples.js';

const wants = (land, rich, site, hosts, corpses = 0) => ({ land, rich, site, hosts, corpses });

const LIVING = ['game', 'beast', 'folk', 'empire', 'outlaw', 'green', 'dwarf', 'fae', 'reptile', 'bug', 'giant', 'heaven'];

export const INDEPENDENTS = {
  // --- Wildlife --------------------------------------------------------------
  stags: { group: 'Wildlife', name: 'Stags', noun: 'stags', home: 'Herd ground', look: 'den', side: 'game', mood: 'wary', color: '#8a7a4e',
    terrain: ['forest', 'plains'], deep: 4, per: 3, mix: [['ind_stag', 1]], size: .42, guard: .25, moves: 6, roam: 7, range: 0, raids: 99,
    growth: .2, trickle: .01, spreads: true, winter: .3, gem: 'N', loot: .5,
    habits: ['Grazes', 'Flees', 'Breeds fast'], desc: 'They run from everything. Wolves, harpies and hungry hosts all live off them.',
    names: ['Amber Herd', 'Birch Herd', 'Fog Herd', 'Low-Meadow Herd', 'White-Tail Herd', 'Quiet Herd'] },
  boars: { group: 'Wildlife', name: 'Boars', noun: 'boars', home: 'Boar wallow', look: 'den', side: 'game', mood: 'watchful', color: '#76593d',
    terrain: ['forest', 'swamp'], deep: 4, per: 2, mix: [['ind_boar', 1]], size: .5, guard: .35, moves: 4, roam: 4, range: 2, raids: 99,
    growth: .18, trickle: .01, spreads: true, winter: .5, gem: 'N', loot: .5,
    habits: ['Wanders', 'Defends its ground', 'Breeds fast'], desc: 'They root through the woods and charge whatever stands too close.',
    names: ['Mud Sounder', 'Black Sounder', 'Thicket Sounder', 'Split-Tusk Sounder'] },
  bears: { group: 'Wildlife', name: 'Cave bears', noun: 'bears', home: 'Bear cave', look: 'den', side: 'beast', mood: 'watchful', color: '#5f4938',
    foes: ['game'], terrain: ['highlands', 'tundra', 'forest'], deep: 5, per: 2, mix: [['ind_bear', 1]], size: .7, guard: .6, moves: 4, roam: 5, range: 3, raids: 99,
    growth: .07, trickle: .01, winter: 0, gem: 'N', loot: .7,
    habits: ['Wanders', 'Hunts deer', 'Sleeps through winter'], desc: 'They leave you alone if you leave them alone. In winter they sleep, and nobody visits.',
    names: ['Old Grey and kin', 'The Honey-Thieves', 'Stone-Cave Bears', 'Broken-Ear and kin'] },
  wolves: { group: 'Predators', name: 'Wolves', noun: 'wolves', home: 'Wolf den', look: 'den', side: 'beast', mood: 'hostile', color: '#6f6a62',
    foes: ['game', 'folk'], terrain: ['forest', 'tundra'], deep: 6, per: 3, mix: [['ind_wolf', 1], ['thorn_dire_wolf', .8, 10]], size: .85, guard: .9, moves: 5, roam: 5, range: 8, raids: 4,
    growth: .13, trickle: .015, merges: true, spreads: true, winter: 1.2, wants: wants(3, 0, 0, 5), gem: 'N', loot: .8,
    habits: ['Hunts deer and small hosts', 'Preys on the land near its den', 'Breeds'], desc: 'Packs live off the herds. When the herds are gone they come for your villages.',
    names: ['Grey Pack', 'Red-Jaw Pack', 'Winter Pack', 'Ash Pack', 'Hollow Pack', 'Black-Pine Pack', 'Marrow Pack', 'Old-Scar Pack'] },
  spiders: { group: 'Predators', name: 'Giant spiders', noun: 'spiders', home: 'Spider hollow', look: 'web', side: 'bug', mood: 'watchful', color: '#4c4a55',
    foes: ['game', 'beast', 'folk', 'green'], terrain: ['forest'], deep: 6, per: 2, mix: [['ind_spider', 1]], size: .8, guard: .9, moves: 4, roam: 3, range: 4, raids: 99,
    growth: .1, trickle: .01, spreads: true, ambush: true, winter: .5, gem: 'N', loot: 1,
    habits: ['Lies in ambush', 'Spreads through the woods'], desc: 'They wait unseen in the trees near the hollow. Only a host standing beside them can spot them.',
    names: ['The Quiet Brood', 'Silk-Widow Brood', 'Hollow-Tree Brood', 'Pale Brood'] },
  reptiles: { group: 'Reptiles', name: 'Marsh hydra', noun: 'marsh beasts', home: 'Hydra mire', look: 'mire', side: 'reptile', mood: 'watchful', color: '#4f6350',
    foes: ['game', 'folk', 'green'], terrain: ['swamp'], deep: 7, per: 1, mix: [['ind_hydra', .55], ['ind_lizard', .45]], size: 1.2, guard: 1.3, moves: 3, roam: 3, range: 4, raids: 99,
    growth: .04, trickle: .01, ambush: true, winter: .3, gem: 'W', loot: 1.4,
    habits: ['Lies in ambush', 'Never strays far from water'], desc: 'It lies under the black water until something large enough wades in.',
    names: ['The Mother of Heads', 'Old Seven-Throat', 'The Drowned Coil'] },

  // --- Flying ----------------------------------------------------------------
  griffins: { group: 'Flying', name: 'Griffins', noun: 'griffins', home: 'Griffin eyrie', look: 'eyrie', side: 'beast', mood: 'watchful', color: '#a5854a', caps: { flying: true },
    foes: ['game'], terrain: ['highlands', 'tundra'], deep: 6, per: 2, mix: [['ind_griffin', 1]], size: .8, guard: .9, moves: 8, roam: 9, range: 5, raids: 99,
    growth: .06, trickle: .01, edge: true, winter: .5, gem: 'A', loot: 1.2,
    habits: ['Flies over rivers and peaks', 'Hunts deer', 'Guards its nest'], desc: 'No river or mountain stops them. Come near the nest and they come down on you.',
    names: ['The High Nest', 'Sun-Wing Flight', 'Crag Flight', 'Iron-Beak Flight'] },
  harpies: { group: 'Flying', name: 'Harpies', noun: 'harpies', home: 'Harpy roost', look: 'eyrie', side: 'outlaw', mood: 'hostile', color: '#7d5a63', caps: { flying: true },
    foes: ['game', 'folk'], terrain: ['highlands', 'wastes', 'coast'], deep: 7, per: 2, mix: [['aethel_harpy', 1]], size: .7, guard: .8, moves: 9, roam: 7, range: 16, raids: 3,
    growth: .12, trickle: .01, spreads: true, edge: true, wants: wants(2, .6, 1, 2), gem: 'A', loot: .9,
    habits: ['Flies over rivers and peaks', 'Raids far-off farms', 'Never holds ground'], desc: 'Walls of water and stone mean nothing to them. They strip a farm and are gone.',
    names: ['Screech Flock', 'Carrion Flock', 'Split-Tongue Flock', 'Grey-Feather Flock'] },

  // --- Outlaws and wild peoples ----------------------------------------------
  brigands: { local: { forest: ['outlaws', 'amazons'], plains: ['highwaymen', 'deserters'], desert: ['dune_raiders'], wastes: ['scavengers', 'deserters', null], highlands: ['highwaymen', 'hill_clans', null] }, group: 'Bandits', name: 'Brigands', noun: 'brigands', home: 'Brigand camp', look: 'hideout', side: 'outlaw', mood: 'hostile', color: '#8f3a2a',
    foes: ['folk', 'empire', 'game'], terrain: ['highlands', 'wastes', 'desert', 'plains', 'forest'], sites: ['hamlet'], deep: 6, per: 3, mix: [['ind_bandit', .7], ['ind_archer', .3], ['ind_heavy_inf', .4, 14]], leader: ['ind_captain', 1], size: .95, guard: 1, moves: 4, roam: 4, range: 20, raids: 5,
    growth: .06, trickle: .025, merges: true, holds: true, wants: wants(1, 1, 4, 0), gem: 'E', loot: 1.2,
    habits: ['Raids rich land', 'Attacks free villages', 'Takes in runaways'], desc: 'They go for villages, mines and rich land, yours or anyone’s.',
    names: ['Rope-Cutters', 'Crow Band', 'Broken Oath', 'Mud Riders', 'Red Hoods', 'Lean Company', 'Gallows Band', 'Knife Road Men'] },
  barbarians: { local: { tundra: ['fell_clans', 'fell_hunters'], highlands: ['hill_clans', 'fell_clans'], wastes: ['ogres', null] }, group: 'Barbarians', name: 'Barbarians', noun: 'barbarians', home: 'War camp', look: 'warcamp', side: 'outlaw', mood: 'hostile', color: '#8a4a26', caps: { mountaineer: true },
    foes: ['folk', 'empire', 'green', 'dwarf'], terrain: ['tundra', 'highlands', 'wastes'], deep: 8, per: 1, mix: [['ind_barbarian', 1]], leader: ['nifl_jarl', 16], size: 1.25, guard: 1.1, moves: 5, roam: 4, range: 40, raids: 7,
    growth: .07, trickle: .015, merges: true, edge: true, holds: true, wants: wants(2, .6, 5, 2), gem: 'F', loot: 1.1,
    habits: ['Comes from beyond the map', 'Crosses mountains', 'Marches on settled land'], desc: 'They come over the mountains looking for something better than what they left.',
    names: ['Raven Clan', 'Bear-Shirt Clan', 'The Long March', 'Skull-Road Clan', 'Iron-Hair Clan'] },
  nomads: { local: { plains: ['horse_clans', 'wild_centaurs'], desert: ['dune_raiders', 'horse_clans'] }, group: 'Horse peoples', name: 'Horse nomads', noun: 'riders', home: 'Nomad camp', look: 'warcamp', side: 'outlaw', mood: 'hostile', color: '#a06a30',
    foes: ['folk', 'game', 'green'], terrain: ['plains', 'desert'], deep: 7, per: 1, mix: [['ind_nomad', 1]], size: 1, guard: .8, moves: 7, roam: 6, range: 14, raids: 4,
    growth: .07, trickle: .01, edge: true, drifts: 9, wants: wants(2, .8, 2, 2), gem: 'A', loot: 1.1,
    habits: ['Moves its camp every few turns', 'Raids at speed'], desc: 'The camp packs up and moves on every few turns. Catch it while you know where it is.',
    names: ['Dust Riders', 'White-Mare Horde', 'Sky-Drum Horde', 'Far-Grass Horde'] },
  goblins: { local: { highlands: ['kobolds', null], wastes: ['ratfolk', null], swamp: ['kobolds', 'ratfolk'] }, group: 'Tribes', name: 'Goblins', noun: 'goblins', home: 'Goblin camp', look: 'camp', side: 'green', mood: 'hostile', color: '#5f6b34',
    foes: ['dwarf', 'folk', 'empire', 'game', 'bug', 'reptile'], terrain: ['highlands', 'wastes', 'swamp', 'forest'], deep: 6, per: 3, mix: [['krag_goblin_archer', .45], ['krag_boyz', .55], ['krag_warg_rider', .4, 15]], leader: ['krag_goblin_shaman', 14], size: 1, guard: 1, moves: 4, roam: 5, range: 14, raids: 5,
    growth: .15, trickle: .01, spreads: true, holds: true, merges: true, wants: wants(2, .5, 4, 2), gem: 'E', loot: .8,
    habits: ['Breeds fast and founds new camps', 'Fights dwarves', 'Tribes join into hordes'], desc: 'One camp becomes three if nobody burns it. Tribes that meet march together.',
    names: ['Rat-Skull Tribe', 'Yellow-Fang Tribe', 'Broken-Pot Tribe', 'Mud-Ear Tribe', 'Snag-Knife Tribe', 'Burnt-Toe Tribe'] },
  lizardfolk: { local: { swamp: ['bog_folk', null] }, group: 'Tribes', name: 'Lizardfolk', noun: 'lizardfolk', home: 'Fen village', look: 'mire', side: 'reptile', mood: 'watchful', color: '#49705f', caps: { amphibious: true },
    foes: ['green', 'dead'], terrain: ['swamp'], deep: 5, per: 2, mix: [['ind_lizard', 1]], leader: ['ind_shaman', 1], size: .9, guard: 1, moves: 4, roam: 4, range: 4, raids: 99,
    growth: .09, trickle: .01, merges: true, spreads: true, gem: 'W', loot: 1,
    habits: ['Patrols its fens', 'Swims rivers', 'Fights intruders'], desc: 'The fen is theirs. They do not follow you out of it unless you give them cause.',
    names: ['Reed-Spear Clan', 'Still-Water Clan', 'Green-Scale Clan', 'Mist-Eye Clan'] },
  dwarves: { group: 'Underground', name: 'Free dwarves', noun: 'dwarves', home: 'Dwarf delve', look: 'delve', side: 'dwarf', mood: 'watchful', color: '#7a6a5a', caps: { mountaineer: true },
    foes: ['green', 'giant', 'bug'], terrain: ['highlands'], sites: ['deep_quarry', 'iron_mine', 'earth_cavern'], deep: 5, per: 2, mix: [['khaz_ironclad', .7], ['khaz_hammerer', .3], ['khaz_thunderer', .3, 12]], leader: ['khaz_thane', 12], size: .9, guard: 1.1, moves: 3, roam: 4, range: 6, raids: 99,
    growth: .04, trickle: .01, gem: 'E', loot: 1.5,
    habits: ['Guards its mine', 'Hunts goblins and giants'], desc: 'They want ore and quiet. Goblins get neither.',
    names: ['Deep-Seam Hold', 'Copperhand Kin', 'Lantern Watch', 'Black-Shaft Kin'] },

  // --- Free folk -------------------------------------------------------------
  hoburgs: { group: 'Small civilisations', name: 'Hoburgs', noun: 'hoburgs', home: 'Hoburg shire', look: 'shire', side: 'folk', mood: 'wary', color: '#7f8a4a',
    foes: [], terrain: ['plains', 'forest'], deep: 4, per: 3, mix: [['ind_hoburg', .65], ['ind_hoburg_slinger', .35]], size: .6, guard: .9, moves: 3, roam: 3, range: 0, raids: 99,
    growth: .09, trickle: .01, spreads: true, gem: 'N', loot: 1.2,
    habits: ['Farms', 'Founds new shires', 'Defends its burrows'], desc: 'They farm, and when a shire is full a few carts go off to start another. Everything else preys on them.',
    names: ['Barley Cartfolk', 'Under-Hill Cartfolk', 'Apple-Bough Cartfolk', 'Long-Ditch Cartfolk'] },
  empire: { group: 'Small civilisations', name: 'The Old Empire', noun: 'legionaries', home: 'Imperial post', look: 'camp', side: 'empire', mood: 'watchful', color: '#9a2f2c',
    foes: ['outlaw', 'green', 'dead', 'hell', 'beast', 'bug', 'deep'], terrain: [], sites: ['watchtower', 'border_keep'], deep: 4, per: 4, mix: [['ind_legionary', .75], ['ind_archer', .25], ['ind_knight', .25, 14]], leader: ['ind_captain', 1], size: 1.05, guard: 1, moves: 4, roam: 6, range: 9, raids: 99,
    growth: .05, trickle: .02, holds: true, gem: 'E', loot: 1.3,
    habits: ['Patrols from unclaimed towers', 'Hunts raiders and monsters', 'Retakes fallen towns'], desc: 'Every tower and keep nobody has claimed still sends out patrols. They kill monsters, and anyone who marches too close.',
    names: ['IX Cohort', 'III Cohort', 'The Gate Cohort', 'XII Cohort', 'The Lost Cohort', 'VII Cohort'] },

  // --- Fae and spirits ---------------------------------------------------------
  fae: { group: 'Fae', name: 'Fae court', noun: 'fae', home: 'Fae grove', look: 'grove', side: 'fae', mood: 'watchful', color: '#4f7d6a',
    foes: ['green', 'hell', 'dead', 'bug'], terrain: ['forest'], sites: ['sacred_grove'], deep: 5, per: 2, mix: [['thorn_dryad', .6], ['thorn_centaur', .4], ['thorn_treant', .35, 14]], size: .95, guard: 1.1, moves: 4, roam: 4, range: 6, raids: 99,
    growth: .05, trickle: .02, gem: 'N', loot: 1.4,
    habits: ['Guards its forest', 'Turns on kingdoms that take its woods'], desc: 'Claim too much forest around the grove and they will come out of it.',
    names: ['Court of Thorns', 'The Moss Court', 'Court of Owls', 'The Rowan Court'] },
  elementals: { group: 'Elementals', name: 'Elementals', noun: 'elementals', home: 'Rift', look: 'rift', side: 'spirit', mood: 'watchful', color: '#5d86a0',
    foes: [], terrain: ['wastes', 'desert', 'tundra', 'highlands'], sites: ['storm_cairn', 'fire_forge', 'tidal_shrine'], deep: 6, per: 2, mix: [['summon_earth_elem', 1]], size: 1.1, guard: 1.1, moves: 4, roam: 9, range: 2, raids: 99,
    growth: 0, trickle: .05, gem: 'E', loot: 1.6,
    habits: ['Drifts far across the land', 'Does not breed: the rift makes more'], desc: 'What comes through drifts where it likes. It attacks only what blocks its way.',
    names: ['The Loosed', 'Wandering Storm', 'The Unbound', 'Walking Slag'] },

  // --- Insects ---------------------------------------------------------------
  ants: { group: 'Insects', name: 'Giant ants', noun: 'ants', home: 'Ant nest', look: 'nest', side: 'bug', mood: 'watchful', color: '#6b3b26',
    foes: ['game', 'beast', 'folk', 'green', 'dwarf', 'reptile'], terrain: ['desert', 'plains', 'wastes', 'forest'], deep: 6, per: 2, mix: [['ind_ant', 1]], size: .9, guard: 1.1, moves: 3, roam: 4, range: 6, raids: 99,
    growth: .24, trickle: .01, spreads: true, merges: true, winter: .15, swarms: true, gem: 'E', loot: .6,
    habits: ['Breeds very fast', 'Spreads nest by nest', 'A full nest turns on everyone'], desc: 'The nest grows every turn. Once it is full the ants stop staying close to it.',
    names: ['Red Column', 'The Tide', 'Black Column', 'The Endless Line'] },

  // --- The dead --------------------------------------------------------------
  dead: { group: 'Undead', name: 'Restless dead', noun: 'dead', home: 'Open crypt', look: 'crypt', side: 'dead', mood: 'hostile', color: '#8e9186',
    foes: LIVING, terrain: ['wastes', 'swamp', 'tundra', 'plains'], sites: ['bone_barrow', 'ancient_ruins'], deep: 5, per: 3, mix: [['shroud_skeleton', .7], ['shroud_bone_archer', .25], ['shroud_grave_guard', .4, 12]], leader: ['shroud_wraith', 20], size: 1.1, guard: 1.1, moves: 3, roam: 5, range: 32, raids: 8,
    growth: 0, trickle: .06, merges: true, holds: true, wants: wants(3, 0, 4, 4, .1), gem: 'D', loot: .8,
    habits: ['Marches on anything living', 'Raises the fallen', 'Rises from battlefields'], desc: 'They march on anything living, and grow as they kill. Unburied battlefields wake more of them.',
    names: ['Barrow Dead', 'Pale Column', 'Drowned Levy', 'Grave Host', 'Silent Levy', 'Bone Tide', 'Unburied', 'Cold March'] },
  ghosts: { group: 'Ghosts', name: 'Ghosts', noun: 'ghosts', home: 'Haunted ground', look: 'crypt', side: 'dead', mood: 'watchful', color: '#7f93a3', caps: { flying: true },
    foes: ['folk', 'empire', 'heaven', 'outlaw'], terrain: ['swamp', 'wastes'], sites: ['ancient_ruins', 'ancient_tower'], deep: 6, per: 1, mix: [['shroud_wraith', 1]], size: .9, guard: 1, moves: 4, roam: 6, range: 5, raids: 99,
    growth: 0, trickle: .045, gem: 'D', loot: 1.2,
    habits: ['Passes through rivers and rock', 'Haunts the land around it'], desc: 'Rivers, walls of rock and most swords pass straight through them.',
    names: ['The Weeping', 'Lantern Dead', 'The Unforgiven', 'Hollow Choir'] },

  // --- Infernal, celestial ---------------------------------------------------
  infernals: { group: 'Infernal', name: 'Infernals', noun: 'devils', home: 'Hell gate', look: 'portal', side: 'hell', mood: 'hostile', color: '#a8321c',
    foes: LIVING, terrain: ['wastes', 'desert'], deep: 9, per: 1, mix: [['moloch_imp', .45], ['moloch_hellhound', .3], ['moloch_horned_fiend', .25]], leader: ['moloch_pit_lord', 26], size: 1.15, guard: 1.3, moves: 4, roam: 4, range: 24, raids: 4,
    growth: 0, trickle: .045, holds: false, captors: true, wants: wants(1, .3, 7, 2), gem: 'F', loot: 1.4,
    habits: ['Drags captives back to the gate', 'The gate grows with every captive'], desc: 'They take people, not land. Every captive that reaches the gate brings more of them out of it.',
    names: ['The Collectors', 'Chain-Bearers', 'The Ninth Tithe', 'Brass Heralds'] },
  cultists: { group: 'Infernal', name: 'Blood cult', noun: 'cultists', home: 'Cult altar', look: 'temple', side: 'hell', mood: 'hostile', color: '#7c2230',
    foes: ['folk', 'heaven', 'empire'], terrain: ['wastes', 'forest'], sites: ['blood_altar'], deep: 6, per: 1, mix: [['moloch_cultist', .8], ['moloch_horned_fiend', .3, 12]], leader: ['moloch_blood_priest', 8], size: .85, guard: 1.1, moves: 4, roam: 4, range: 12, raids: 3,
    growth: .03, trickle: .02, captors: true, haul: 1, wants: wants(1, .3, 6, 1), gem: 'B', loot: 1.2,
    habits: ['Steals villagers for the altar', 'Opens hell gates when strong'], desc: 'The altar needs blood. Fed well enough, it opens something worse.',
    names: ['Red Veil', 'The Thirsting', 'Hands of the Pit', 'The Ninth Bell'] },
  celestials: { group: 'Celestial', name: 'Celestial host', noun: 'seraphs', home: 'Sky temple', look: 'temple', side: 'heaven', mood: 'watchful', color: '#c9b169', caps: { flying: true },
    foes: ['dead', 'hell', 'spirit'], terrain: ['highlands', 'plains'], sites: ['star_obelisk'], deep: 7, per: 1, mix: [['summon_seraph_guard', .6], ['solis_paladin', .4]], size: 1.2, guard: 1.4, moves: 6, roam: 5, range: 16, raids: 99,
    growth: 0, trickle: .05, gem: 'S', loot: 1.6,
    habits: ['Hunts devils and the dead', 'Guards holy ground'], desc: 'They hunt the dead and the damned a long way from home. Keep off the temple and they ignore you.',
    names: ['The Seventh Choir', 'Host of the Dawn', 'The Silent Wings'] },

  // --- Giants and dragons -----------------------------------------------------
  trolls: { group: 'Giants', name: 'Trolls', noun: 'trolls', home: 'Troll cave', look: 'lair', side: 'giant', mood: 'hostile', color: '#5a6a5c', caps: { mountaineer: true },
    foes: ['game', 'folk', 'dwarf', 'beast', 'green'], terrain: ['highlands', 'swamp'], deep: 8, per: 1, mix: [['krag_troll_breaker', 1]], leader: ['krag_troll_chief', 18], size: 1.2, guard: 1.1, moves: 3, roam: 5, range: 9, raids: 3,
    growth: .04, trickle: .01, tempo: 1.4, wants: wants(2, .4, 5, 3), wallHit: 45, gem: 'E', loot: 1.3,
    habits: ['Slow', 'Drives out weaker creatures', 'Wounds close by themselves'], desc: 'Slow, hungry and hard to kill. Smaller creatures leave when trolls move in.',
    names: ['Moss-Backs', 'Bridge Kin', 'Marrow-Eaters', 'Wet-Stone Kin'] },
  giants: { local: { highlands: ['hill_giants', 'ogres'] }, group: 'Giants', name: 'Giants', noun: 'giants', home: 'Giants’ hold', look: 'lair', side: 'giant', mood: 'hostile', color: '#6d7480', caps: { mountaineer: true },
    foes: ['folk', 'dwarf', 'beast', 'green', 'empire'], terrain: ['highlands', 'tundra'], sites: ['monster_lair'], deep: 8, per: 2, mix: [['nifl_frost_giant', 1]], leader: ['nifl_jarl', 18], size: 1.8, guard: 1.2, moves: 4, roam: 4, range: 7, raids: 2,
    growth: .03, trickle: .01, tempo: 1.6, wants: wants(2, .5, 7, 3), wallHit: 45, gem: 'F', loot: 1.5,
    habits: ['Sleeps for long spells', 'Breaks walls', 'Drives out weaker creatures'], desc: 'They sleep for long spells, then lay waste to the land nearby.',
    names: ['Stone-Eaters', 'Hill Kings', 'Frost Brothers', 'Hammer Kin', 'Long-Shadow Kin'] },
  dragon: { group: 'Dragons', name: 'Dragon', noun: 'servants of the wyrm', home: 'Dragon’s lair', look: 'lair', side: 'giant', mood: 'hostile', color: '#b0481e', caps: { flying: true },
    foes: ['game', 'folk', 'dwarf', 'giant', 'green', 'beast', 'empire'], terrain: ['highlands', 'wastes'], sites: ['monster_lair'], deep: 9, per: 1, mix: [['ind_lizard', 1]], leader: ['pretender_wyrm', 1], size: 1.8, guard: 1.3, moves: 7, roam: 6, range: 12, raids: 2,
    growth: .015, trickle: 0, tempo: 1.8, solitary: true, dragon: true, wants: wants(1, .8, 7, 3), wallHit: 45, gem: 'F', loot: 1.8,
    habits: ['Flies over rivers and peaks', 'Sleeps for long spells', 'Never replaced once slain'], desc: 'There is one. Kill it and there are none.',
    names: ['Vhargul the Cinder Wyrm', 'Old Smoke', 'Skarnath the Burner', 'Mother Ember'] },

  // --- The sea ---------------------------------------------------------------
  pirates: { local: { coast: ['wreckers', null, 'shore_reavers'] }, group: 'Pirates', name: 'Reavers', noun: 'reavers', home: 'Reaver cove', look: 'cove', side: 'outlaw', mood: 'hostile', color: '#3f5f78', caps: { sea: true, amphibious: true },
    foes: ['folk', 'empire', 'deep'], terrain: ['coast'], deep: 7, per: 2, mix: [['ind_pirate', .75], ['ind_archer', .25], ['ind_heavy_inf', .3, 14]], leader: ['ind_captain', 1], size: .95, guard: 1, moves: 7, roam: 8, range: 40, inland: 3, raids: 3,
    growth: .06, trickle: .02, wants: wants(1, 1, 4, 0), gem: 'W', loot: 1.4,
    habits: ['Sails', 'Raids any coast, then leaves', 'Never goes far inland'], desc: 'They cross open sea and land where nobody is watching. A guarded coast turns them away.',
    names: ['Black-Keel Crew', 'The Salt Widows', 'Crew of the Gull', 'Drowned-Man Crew', 'Red-Oar Crew'] },
  seabeasts: { group: 'Sea creatures', name: 'Sea beasts', noun: 'sea beasts', home: 'Serpent reef', look: 'reef', side: 'deep', mood: 'watchful', color: '#3b6a6e', caps: { sea: true, shore: true },
    foes: ['outlaw'], sea: true, deep: 6, per: 2, mix: [['ind_crab', .6], ['ind_sea_serpent', .4]], size: .95, guard: 0, moves: 5, roam: 7, range: 5, inland: 1, raids: 99,
    growth: .07, trickle: .01, winter: .5, gem: 'W', loot: 1.2,
    habits: ['Swims seas and rivers', 'Attacks hosts on the shore', 'Fights reavers'], desc: 'The reef lies where no host can march. Kill what comes ashore and it empties.',
    names: ['The Long Shadow', 'Reef-Mother’s Brood', 'Old Salt-Back', 'The Cold Coil'] },
  deepfolk: { group: 'Sea creatures', name: 'Deep folk', noun: 'deep folk', home: 'Sunken city', look: 'reef', side: 'deep', mood: 'hostile', color: '#2f5560', caps: { sea: true, shore: true, amphibious: true },
    foes: ['folk', 'outlaw', 'empire'], sea: true, deep: 7, per: 1, mix: [['abyss_deep_one', 1], ['abyss_kraken_kin', .3, 22]], leader: ['abyss_tide_herald', 16], size: 1, guard: 0, moves: 5, roam: 6, range: 22, inland: 2, raids: 3,
    growth: .06, trickle: .01, wants: wants(2, .5, 5, 3), gem: 'W', loot: 1.1,
    habits: ['Swims seas and rivers', 'Comes ashore to raid'], desc: 'They walk up out of the surf, take what they came for, and walk back in.',
    names: ['The Drowned Court', 'Tide-Callers', 'The Barnacled', 'Salt Choir'] },

  // --- Ancient things --------------------------------------------------------
  guardians: { group: 'Ancient guardians', name: 'Ancient guardians', noun: 'constructs', home: 'Sealed vault', look: 'temple', side: 'spirit', mood: 'watchful', color: '#8a8170',
    foes: [], terrain: [], sites: ['ancient_library', 'ancient_tower', 'ancient_ruins'], deep: 5, per: 2, mix: [['vael_arcane_golem', .7], ['summon_gargoyle', .3]], size: .9, guard: 1.5, moves: 2, roam: 1, range: 2, raids: 99,
    growth: 0, trickle: .04, gem: 'S', loot: 1.8,
    habits: ['Never leaves', 'Attacks whoever comes close'], desc: 'Someone told them to guard this door. That was nine hundred years ago.',
    names: ['The Keepers', 'The Door-Wardens', 'The Unsleeping'] },
};

for (const [id, k] of Object.entries(INDEPENDENTS)) { k.id = id; k.foes ??= []; k.sites ??= []; k.terrain ??= []; k.caps ??= null; }

export const MOOD_LABEL = { hostile: 'Hostile', watchful: 'Defends its ground', wary: 'Peaceful' };

// Which elementals a rift lets in depends on where it opened.
export const RIFT_ELEMENTS = {
  storm_cairn: 'summon_air_elem', fire_forge: 'summon_fire_elem', tidal_shrine: 'summon_water_elem',
  wastes: 'summon_fire_elem', desert: 'summon_fire_elem', tundra: 'summon_water_elem', highlands: 'summon_earth_elem',
};
export const ELEMENT_GEM = { summon_air_elem: 'A', summon_fire_elem: 'F', summon_water_elem: 'W', summon_earth_elem: 'E' };

// Every map gets these if it has room for them; the rest fill up what is left.
export const COMMON_KINDS = ['wolves', 'stags', 'hoburgs', 'empire', 'brigands', 'goblins', 'griffins', 'pirates', 'seabeasts', 'dead', 'infernals', 'celestials'];

export const getIndependent = (id) => INDEPENDENTS[id] || INDEPENDENTS.brigands;

const blended = new Map();

/** A band's or home's own people: they behave as their kind does, under their own name and arms. */
export function whoIs({ kind, people }) {
  const K = getIndependent(kind), P = getPeople(people);
  if (!P) return K;
  const key = `${K.id}:${people}`;
  if (!blended.has(key)) {
    blended.set(key, Object.assign(Object.create(K), {
      name: P.name, noun: P.noun, home: P.home, color: P.color, desc: P.desc, mix: P.mixes[0], mixes: P.mixes,
      leader: [P.lead, K.leader?.[1] ?? 1], names: [], people: P,
    }));
  }
  return blended.get(key);
}

/** Terrain where this very people, or a kind without one, makes its home. */
export function homelands({ kind, people = null }) {
  const { terrain, local } = getIndependent(kind);
  const own = terrain.filter((t) => (local?.[t] ? local[t].includes(people) : !people));
  return own.length ? own : terrain;
}

/** Whoever holds a tile (`tile.people.id`) is either a people or a kind. */
export const describePeople = (id) => PEOPLES[id] || INDEPENDENTS[id] || null;
