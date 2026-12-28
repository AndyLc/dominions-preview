// The groups that hold independent land: who they are, what they field and what they
// call themselves.
//
// mixes   the ways one group can be made up: [unit, share of its strength].
// lead    who commands; `seer` commands instead at a place of magic.
// names   [words, forms]. `{w}` takes a word, `{p}` the name of the region or place.
// settles true if they may hold a village or town.
//
// How a raiding band behaves is set by its kind in independents.js. A kind lists the
// peoples it can be made of under `local`, by terrain.

const T = {
  wood: ['Rowan', 'Black-Thorn', 'Green', 'Bramble', 'Hollow-Oak', 'Ivy', 'Alder', 'Yew', 'Fox-Fire', 'Mast'],
  beast: ['Boar', 'Raven', 'Elk', 'Wolf', 'Red Hound', 'Bear', 'Adder', 'Kite', 'Ram', 'Stoat'],
  grim: ['Gallows', 'Rope', 'Crow', 'Lean', 'Broken-Oath', 'Red-Hand', 'Knife', 'Empty-Purse', 'Dead-Man', 'Black-Powder'],
  moon: ['Moon', 'Red Bow', 'Bronze', 'Doe', 'Thorn', 'Long-Spear', 'Dawn', 'Silver Axe', 'Nine Arrows', 'Hawk'],
  stone: ['Grey-Stone', 'Skull-Rock', 'Bald-Hill', 'Cairn', 'Thunder', 'Big-Pot', 'Bone-Hill', 'Boulder', 'Long-Shadow', 'Split-Rock'],
  small: ['Tin-Tooth', 'Candle', 'Wet-Nose', 'Broken-Pick', 'Nine-Tail', 'Soot', 'Rust', 'Under-Root', 'Yellow-Eye', 'Pebble'],
  dune: ['Scorpion', 'White Sun', 'Salt', 'Red Wind', 'Dry Well', 'Vulture', 'Glass', 'Jackal', 'Long Noon', 'Amber'],
  bog: ['Peat', 'Black-Water', 'Leech', 'Heron', 'Will-o’-Wisp', 'Eel', 'Sedge', 'Toad', 'Drowned-Oak', 'Mist'],
  sea: ['Gull', 'Black-Keel', 'Salt', 'False-Light', 'Storm-Petrel', 'Kelp', 'Broken-Mast', 'Cold-Harbour', 'Whale', 'Tide'],
  ash: ['Cinder', 'Slag', 'Grey-Lung', 'Soot', 'Scrap', 'Bone-Cart', 'Kiln', 'Dead-Furnace', 'Rag', 'Ember'],
  holy: ['Last', 'Seventh', 'Burnt', 'Weeping', 'Barefoot', 'Iron', 'Silent', 'Thirsting', 'Bright', 'Ninth'],
  coin: ['Free', 'White', 'Iron', 'Black', 'Ragged', 'Second', 'Tin-Penny', 'Red-Sash', 'Unpaid', 'Old'],
  deep: ['Copper', 'Lantern', 'Deep-Seam', 'Black-Shaft', 'Anvil', 'Low-Gallery', 'Iron-Beard', 'Salt-Vein', 'Granite', 'Echo'],
};

export const PEOPLES = {
  // --- Forest ------------------------------------------------------------------
  amazons: { name: 'Amazons', noun: 'Amazons', home: 'Amazon camp', color: '#a8733a', settles: true, lead: 'ind_amazon_queen',
    mixes: [[['ind_amazon', .65], ['ind_amazon_archer', .35]], [['ind_amazon_archer', .7], ['ind_amazon', .3]], [['ind_amazon', .5], ['ind_leopard', .3], ['ind_amazon_archer', .2]]],
    names: [T.moon, ['{w} Sisters', 'Daughters of {p}', '{w} Daughters', 'The {w} Spears']],
    desc: 'Women of the deep woods who answer to a queen chosen by combat. Good shields, better archers.' },
  outlaws: { name: 'Greenwood outlaws', noun: 'outlaws', home: 'Outlaw camp', color: '#5c7240', lead: 'ind_outlaw_chief',
    mixes: [[['ind_outlaw', .75], ['ind_bandit', .25]], [['ind_bandit', .55], ['ind_outlaw', .45]], [['ind_outlaw', .6], ['ind_boar', .4]]],
    names: [T.wood, ['The {w} Men', '{w} Company', 'Outlaws of {p}', 'The {w} Hoods']],
    desc: 'Runaway serfs and poachers. They shoot well and stand badly.' },
  wild_centaurs: { name: 'Wild centaurs', noun: 'centaurs', home: 'Centaur ground', color: '#8a6b3f', lead: 'ind_centaur_chief',
    mixes: [[['ind_centaur', 1]], [['ind_centaur', .7], ['ind_stag', .3]]],
    names: [T.wood, ['{w} Herd', 'The {w} Hooves', 'Herd of {p}']],
    desc: 'Fast, strong and quick to take offence. Spears hold them; nothing else does.' },
  boar_druids: { name: 'Old-faith woodsmen', noun: 'woodsmen', home: 'Druid ring', color: '#6b6f45', settles: true, lead: 'ind_shaman',
    mixes: [[['ind_boar', .5], ['ind_spearman', .5]], [['ind_wolf', .45], ['ind_clansman', .55]], [['ind_bear', .5], ['ind_archer', .5]]],
    names: [T.wood, ['The {w} Ring', '{w} Kin', 'Old Faith of {p}']],
    desc: 'They kept the old gods and the old gods kept them. Their beasts come when called.' },

  // --- Plains and roads ----------------------------------------------------------
  freeholders: { name: 'Freeholders', noun: 'freeholders', home: 'Free village', color: '#8d8455', settles: true, lead: 'ind_captain',
    mixes: [[['ind_militia', .6], ['ind_archer', .4]], [['ind_spearman', .6], ['ind_militia', .4]], [['ind_militia', .5], ['ind_hoburg_slinger', .5]]],
    names: [T.coin, ['{p} Levy', 'Freemen of {p}', '{p} Watch', 'The {p} Hundred']],
    desc: 'Farmers with spears over the door. They want to be left alone and are ready to insist.' },
  highwaymen: { name: 'Highwaymen', noun: 'highwaymen', home: 'Highwaymen’s inn', color: '#6d3d3a', lead: 'ind_outlaw_chief',
    mixes: [[['ind_highwayman', .5], ['ind_bandit', .5]], [['ind_highwayman', .4], ['ind_nomad', .6]]],
    names: [T.grim, ['{w} Gentlemen', 'The {p} Toll', '{w} Riders', 'The {w} Boys']],
    desc: 'They rob coaches with stolen handgonnes. One volley, then knives.' },
  deserters: { name: 'Deserters', noun: 'deserters', home: 'Deserters’ camp', color: '#6a6660', settles: true, lead: 'ind_captain',
    mixes: [[['ind_heavy_inf', .5], ['ind_crossbowman', .5]], [['ind_legionary', .6], ['ind_archer', .4]], [['ind_town_guard', .6], ['ind_knight', .4]]],
    names: [T.coin, ['The {w} Company', '{w} Cohort', 'The {w} Banner']],
    desc: 'Soldiers of a war that stopped paying. Their armour is real and so is their drill.' },
  penitents: { name: 'Ash penitents', noun: 'penitents', home: 'Penitents’ camp', color: '#8b5a42', lead: 'ind_preacher', seer: 'ind_preacher',
    mixes: [[['ind_penitent', 1]], [['ind_penitent', .7], ['ind_militia', .3]]],
    names: [T.holy, ['The {w} March', '{w} Pilgrims of {p}', 'The {w} Penance']],
    desc: 'A great barefoot crowd that no longer minds dying. They do not break.' },
  horse_clans: { name: 'Horse clans', noun: 'riders', home: 'Horse camp', color: '#a06a30', settles: true, lead: 'ind_captain',
    mixes: [[['ind_nomad', 1]], [['ind_nomad', .65], ['ind_archer', .35]]],
    names: [T.beast, ['{w} Horde', '{w} Riders', 'Riders of {p}']],
    desc: 'Born in the saddle and seldom out of it. They circle, shoot and circle again.' },
  toll_company: { name: 'Toll company', noun: 'toll-keepers', home: 'Toll camp', color: '#72706a', lead: 'ind_captain',
    mixes: [[['ind_crossbowman', .5], ['ind_town_guard', .5]], [['ind_spearman', .6], ['ind_crossbowman', .4]], [['ind_ogre', .5], ['ind_bandit', .5]]],
    names: [T.coin, ['{w} Toll', 'Wardens of the {p} Crossing', 'The {w} Bridgemen']],
    desc: 'Nobody remembers who gave them the bridge. Everybody pays.' },

  // --- Hills ---------------------------------------------------------------------
  hill_clans: { name: 'Hill clans', noun: 'clansmen', home: 'Clan steading', color: '#4f6a5e', settles: true, lead: 'ind_clan_chief',
    mixes: [[['ind_clansman', .75], ['ind_archer', .25]], [['ind_clansman', .6], ['ind_barbarian', .4]], [['ind_clansman', .7], ['ind_bear', .3]]],
    names: [T.beast, ['Clan {w}', '{w} Clan of {p}', 'The {w} Kindred']],
    desc: 'Claymores, cattle and long memories. They charge once, all together.' },
  hill_giants: { name: 'Hill giants', noun: 'hill giants', home: 'Giants’ steading', color: '#7b6c55', lead: 'ind_giant_chief',
    mixes: [[['ind_hill_giant', 1]], [['ind_hill_giant', .7], ['ind_ogre', .3]], [['ind_hill_giant', .75], ['ind_bear', .25]]],
    names: [T.stone, ['{w} Brothers', 'The {w} Family', 'Giants of {p}']],
    desc: 'Three times a man’s height and they throw their weight about. A few are as bad as a company.' },
  ogres: { name: 'Ogres', noun: 'ogres', home: 'Ogre den', color: '#6f6450', lead: 'ind_giant_chief',
    mixes: [[['ind_ogre', 1]], [['ind_ogre', .65], ['ind_kobold', .35]], [['ind_ogre', .7], ['ind_boar', .3]]],
    names: [T.stone, ['The {w} Eaters', '{w} Pack', 'Ogres of {p}']],
    desc: 'Slow, strong and always hungry. Smaller things follow them for the scraps.' },
  kobolds: { name: 'Kobolds', noun: 'kobolds', home: 'Kobold warren', color: '#8a5f3c', lead: 'ind_shaman',
    mixes: [[['ind_kobold', .6], ['ind_kobold_slinger', .4]], [['ind_kobold', .8], ['ind_lizard', .2]], [['ind_kobold_slinger', .5], ['ind_kobold', .25], ['ind_spider', .25]]],
    names: [T.small, ['{w} Warren', 'The {w} Diggers', 'Warren under {p}']],
    desc: 'Weak one at a time, and it is never one at a time.' },

  // --- The cold --------------------------------------------------------------------
  fell_hunters: { name: 'Fell hunters', noun: 'hunters', home: 'Hunting camp', color: '#66727a', settles: true, lead: 'ind_clan_chief', seer: 'ind_shaman',
    mixes: [[['ind_fell_hunter', .6], ['ind_wolf', .4]], [['ind_fell_hunter', .5], ['ind_barbarian', .5]], [['ind_fell_hunter', .7], ['ind_bear', .3]]],
    names: [T.beast, ['{w} Trackers', 'Hunters of {p}', '{w} Lodge']],
    desc: 'They follow the elk with half-tame beasts and shoot from cover.' },
  fell_clans: { name: 'Barbarian clans', noun: 'barbarians', home: 'War camp', color: '#8a4a26', settles: true, lead: 'ind_clan_chief',
    mixes: [[['ind_barbarian', 1]], [['ind_barbarian', .6], ['ind_wolf', .4]], [['ind_barbarian', .7], ['ind_fell_hunter', .3]]],
    names: [T.beast, ['{w}-Shirts', '{w} Clan', 'The {w} March']],
    desc: 'Great axes and no armour to speak of. They come straight at you.' },
  frost_giants: { name: 'Frost giants', noun: 'frost giants', home: 'Giants’ hold', color: '#7b8b9a', lead: 'nifl_jarl',
    mixes: [[['nifl_frost_giant', 1]], [['nifl_frost_giant', .6], ['ind_wolf', .4]], [['nifl_frost_giant', .6], ['ind_barbarian', .4]]],
    names: [T.stone, ['Frost Brothers of {p}', '{w} Kin', 'The {w} Hold']],
    desc: 'They sleep under the snow and wake in a bad mood.' },

  // --- Swamp -----------------------------------------------------------------------
  bog_folk: { name: 'Bog folk', noun: 'bog folk', home: 'Stilt village', color: '#59654a', settles: true, lead: 'ind_bog_witch', seer: 'ind_bog_witch',
    mixes: [[['ind_bog_dweller', 1]], [['ind_bog_dweller', .65], ['ind_lizard', .35]], [['ind_bog_dweller', .6], ['ind_spider', .4]]],
    names: [T.bog, ['{w} Folk', 'The {w} People', 'Stilt-Folk of {p}']],
    desc: 'They live on stilts over black water and do as the witch says.' },
  fen_lizards: { name: 'Lizardfolk', noun: 'lizardfolk', home: 'Fen village', color: '#49705f', settles: true, lead: 'ind_shaman',
    mixes: [[['ind_lizard', 1]], [['ind_lizard', .75], ['ind_kobold_slinger', .25]], [['ind_lizard', .55], ['ind_hydra', .45]]],
    names: [T.bog, ['{w} Spawning', '{w} Scales', 'Reed-Spears of {p}']],
    desc: 'Scaled, patient and at home in the water. Rivers do not slow them.' },

  // --- Desert ----------------------------------------------------------------------
  dune_raiders: { name: 'Dune raiders', noun: 'raiders', home: 'Hidden well', color: '#b98a4a', settles: true, lead: 'ind_dune_emir',
    mixes: [[['ind_dune_blade', .65], ['ind_sand_chariot', .35]], [['ind_dune_blade', .7], ['ind_leopard', .3]], [['ind_dune_blade', .55], ['ind_archer', .45]]],
    names: [T.dune, ['Sons of the {w}', '{w} Tribe', 'The {w} Blades']],
    desc: 'They hold the wells, and so they hold everything. Quick blades, thin armour.' },
  caravan_guard: { name: 'Caravan guard', noun: 'caravaneers', home: 'Caravanserai', color: '#9c7b58', settles: true, lead: 'ind_dune_emir',
    mixes: [[['ind_spearman', .5], ['ind_sand_chariot', .5]], [['ind_crossbowman', .5], ['ind_dune_blade', .5]], [['ind_nomad', .6], ['ind_archer', .4]]],
    names: [T.dune, ['{w} Caravan', 'The {p} Caravan', 'Guards of the {w} Road']],
    desc: 'Hired by the merchants to keep the road open, and closed to everyone else.' },

  // --- Wastes ----------------------------------------------------------------------
  scavengers: { name: 'Ash scavengers', noun: 'scavengers', home: 'Scrap town', color: '#75685a', settles: true, lead: 'ind_ash_doctor', seer: 'ind_ash_doctor',
    mixes: [[['ind_scavenger', 1]], [['ind_scavenger', .6], ['ind_highwayman', .4]], [['ind_scavenger', .65], ['ind_ogre', .35]]],
    names: [T.ash, ['{w} Pickers', 'The {w} Town', '{w} Folk of {p}']],
    desc: 'They dig through dead cities and wear what they find.' },
  ratfolk: { name: 'Ratfolk', noun: 'ratfolk', home: 'Rat warren', color: '#685448', lead: 'ind_ash_doctor', seer: 'ind_ash_doctor',
    mixes: [[['ind_ratfolk', 1]], [['ind_ratfolk', .7], ['ind_kobold_slinger', .3]], [['ind_ratfolk', .7], ['ind_ogre', .3]]],
    names: [T.small, ['{w} Swarm', 'The {w} Gnawers', 'Clan {w}', 'Rats of {p}']],
    desc: 'Fast, filthy and numberless. They run, but they come back.' },

  // --- Coast -----------------------------------------------------------------------
  wreckers: { name: 'Shore wreckers', noun: 'wreckers', home: 'Wreckers’ beach', color: '#56707a', settles: true, lead: 'ind_captain',
    mixes: [[['ind_wrecker', .7], ['ind_bandit', .3]], [['ind_wrecker', .5], ['ind_harpooner', .5]]],
    names: [T.sea, ['{w} Wreckers', 'Lamp-Men of {p}', 'The {w} Gang']],
    desc: 'They light false lamps on the headland and sort through what comes in.' },
  shore_reavers: { name: 'Reavers', noun: 'reavers', home: 'Reaver cove', color: '#3f5f78', lead: 'ind_captain',
    mixes: [[['ind_pirate', .7], ['ind_harpooner', .3]], [['ind_pirate', .75], ['ind_archer', .25]], [['ind_pirate', .6], ['ind_highwayman', .4]]],
    names: [T.sea, ['{w} Crew', 'The {w} Oars', 'Crew of the {w}']],
    desc: 'Beached for the season and bored.' },
  fisherfolk: { name: 'Fisherfolk', noun: 'fisherfolk', home: 'Fishing village', color: '#6f8a8c', settles: true, lead: 'ind_captain',
    mixes: [[['ind_harpooner', .55], ['ind_militia', .45]], [['ind_harpooner', .6], ['ind_spearman', .4]]],
    names: [T.sea, ['{w} Boats', 'Nets of {p}', 'The {p} Fleet']],
    desc: 'Harpoons made for whales do very well against knights.' },

  // --- Towns and holds ---------------------------------------------------------------
  burghers: { name: 'Free burghers', noun: 'town guards', home: 'Free town', color: '#7d5f6f', settles: true, lead: 'ind_captain',
    mixes: [[['ind_town_guard', .6], ['ind_crossbowman', .4]], [['ind_town_guard', .45], ['ind_heavy_inf', .3], ['ind_crossbowman', .25]], [['ind_spearman', .5], ['ind_crossbowman', .5]]],
    names: [T.coin, ['{p} Town Guard', 'Guilds of {p}', 'The {p} Wall-Men']],
    desc: 'The guilds pay for good halberds and expect them to be used.' },
  free_knights: { name: 'Free knights', noun: 'knights', home: 'Knightly seat', color: '#6b7488', lead: 'ind_captain',
    mixes: [[['ind_knight', .45], ['ind_heavy_inf', .55]], [['ind_knight', .4], ['ind_town_guard', .3], ['ind_crossbowman', .3]]],
    names: [T.beast, ['Order of the {w}', 'Knights of {p}', 'The {w} Lances']],
    desc: 'Lords without a king. Their charge is the best thing on the road.' },
  hired_company: { name: 'Mercenaries', noun: 'mercenaries', home: 'Company camp', color: '#83663a', lead: 'ind_captain',
    mixes: [[['ind_heavy_inf', .55], ['ind_crossbowman', .45]], [['ind_town_guard', .5], ['ind_highwayman', .5]], [['ind_ogre', .5], ['ind_crossbowman', .5]]],
    names: [T.coin, ['The {w} Company', '{w} Lances of {p}', 'The {w} Contract']],
    desc: 'Someone paid them to stand here. You did not.' },

  // --- Strange places ----------------------------------------------------------------
  delvers: { name: 'Free dwarves', noun: 'dwarves', home: 'Dwarf delve', color: '#7a6a5a', lead: 'ind_captain', seer: 'ind_shaman',
    mixes: [[['khaz_ironclad', .65], ['khaz_hammerer', .35]], [['khaz_ironclad', .6], ['khaz_thunderer', .4]], [['khaz_hammerer', .55], ['khaz_rune_golem', .45]]],
    names: [T.deep, ['{w} Kin', '{w} Hold', 'Delvers of {p}']],
    desc: 'Mail to the knees and a wall at their back. Bring something that breaks armour.' },
  keepers: { name: 'Keepers', noun: 'keepers', home: 'Sealed hall', color: '#8a8170', lead: 'ind_shaman', seer: 'ind_shaman',
    mixes: [[['ind_spearman', .55], ['vael_arcane_golem', .45]], [['ind_archer', .5], ['vael_arcane_golem', .5]], [['ind_town_guard', .6], ['summon_gargoyle', .4]]],
    names: [T.holy, ['Keepers of {p}', 'The {w} Order', 'The {w} Vigil']],
    desc: 'They guard books nobody living can read, and the things that came with them.' },
  fire_cult: { name: 'Fire cult', noun: 'fire cultists', home: 'Fire temple', color: '#b0481e', lead: 'ind_preacher', seer: 'ind_preacher',
    mixes: [[['moloch_cinder_archer', .6], ['moloch_hellhound', .4]], [['ind_penitent', .6], ['moloch_hellhound', .4]], [['ind_penitent', .6], ['summon_fire_elem', .4]]],
    names: [T.ash, ['The {w} Choir', 'Tenders of {p}', '{w} Faithful']],
    desc: 'They feed the forge, and it is not particular.' },
  storm_callers: { name: 'Storm-callers', noun: 'storm-callers', home: 'Storm ring', color: '#6f86a0', lead: 'ind_shaman', seer: 'ind_shaman',
    mixes: [[['ind_clansman', .6], ['summon_air_elem', .4]], [['aethel_harpy', .7], ['summon_air_elem', .3]], [['ind_barbarian', .6], ['ind_griffin', .4]]],
    names: [T.beast, ['Thunder-Clan {w}', 'The {p} Storm', '{w} Callers']],
    desc: 'They climb up to the stones in bad weather and shout. Something answers.' },
  tide_priests: { name: 'Tide cult', noun: 'tide cultists', home: 'Tide shrine', color: '#3f7078', lead: 'ind_shaman', seer: 'ind_shaman',
    mixes: [[['ind_lizard', .6], ['summon_water_elem', .4]], [['abyss_deep_one', .65], ['ind_crab', .35]], [['ind_harpooner', .55], ['summon_water_elem', .45]]],
    names: [T.sea, ['{w} Choir', 'The Drowned of {p}', 'Voices of the {w}']],
    desc: 'They sing at low tide, and wait for the reply.' },
  cave_dwellers: { name: 'Cave dwellers', noun: 'cave dwellers', home: 'Deep cave', color: '#5e5a4c', lead: 'ind_shaman', seer: 'ind_shaman',
    mixes: [[['ind_kobold', .45], ['ind_spider', .55]], [['khaz_hammerer', .55], ['summon_earth_elem', .45]], [['krag_troll_breaker', .55], ['ind_kobold_slinger', .45]]],
    names: [T.small, ['The {w} Dark', '{w} Hollow', 'Things under {p}']],
    desc: 'What lives this far down has stopped looking up.' },
  barrow_dead: { name: 'Barrow dead', noun: 'dead', home: 'Open barrow', color: '#8e9186', lead: 'ind_shaman', seer: 'ind_shaman',
    mixes: [[['shroud_skeleton', .65], ['shroud_wraith', .35]], [['shroud_skeleton', .6], ['shroud_bone_archer', .4]], [['shroud_grave_guard', .7], ['shroud_wraith', .3]]],
    names: [T.holy, ['The {w} Kings', 'Sleepers of {p}', 'The {w} Dead']],
    desc: 'Buried with their weapons, which was a mistake.' },
  grove_wardens: { name: 'Grove wardens', noun: 'wardens', home: 'Sacred grove', color: '#4f7d6a', lead: 'ind_shaman', seer: 'ind_shaman',
    mixes: [[['thorn_dire_wolf', .55], ['thorn_dryad', .45]], [['ind_amazon', .5], ['thorn_treant', .5]], [['ind_centaur', .6], ['thorn_dryad', .4]]],
    names: [T.wood, ['Court of {w}', 'The {w} Wardens', 'Wardens of {p}']],
    desc: 'The grove looks after itself. These are how.' },
  altar_cult: { name: 'Blood cult', noun: 'cultists', home: 'Cult altar', color: '#7c2230', lead: 'ind_shaman', seer: 'ind_shaman',
    mixes: [[['moloch_cultist', .6], ['moloch_horned_fiend', .4]], [['moloch_cultist', .55], ['moloch_imp', .45]], [['ind_penitent', .6], ['moloch_horned_fiend', .4]]],
    names: [T.holy, ['The {w} Veil', 'Hands of {p}', 'The {w} Thirst']],
    desc: 'They pay in blood, and mostly not their own.' },
  lair_beasts: { name: 'Lair of monsters', noun: 'monsters', home: 'Monster lair', color: '#5a6a5c', lead: 'ind_giant_chief',
    mixes: [[['krag_troll_breaker', .55], ['ind_ogre', .45]], [['ind_hydra', .6], ['ind_spider', .4]], [['krag_troll_breaker', .5], ['nifl_frost_giant', .5]], [['ind_griffin', .5], ['ind_bear', .5]]],
    names: [T.stone, ['The {w} Brood', 'Terror of {p}', 'The {w} Kin']],
    desc: 'Whatever killed the last three expeditions.' },
  ruin_dwellers: { name: 'Ruin dwellers', noun: 'ruin dwellers', home: 'Dead city', color: '#7f786a', lead: 'ind_captain',
    mixes: [[['shroud_grave_guard', .6], ['shroud_bone_giant', .4]], [['summon_gargoyle', .55], ['ind_scavenger', .45]], [['ind_ratfolk', .6], ['ind_ogre', .4]]],
    names: [T.ash, ['The {w} Tenants', 'Last of {p}', 'The {w} Watch']],
    desc: 'The city fell. Not everyone left.' },
};

const LAND = {
  forest: ['amazons', 'outlaws', 'wild_centaurs', 'boar_druids'],
  plains: ['freeholders', 'highwaymen', 'deserters', 'penitents', 'horse_clans', 'wild_centaurs'],
  highlands: ['hill_clans', 'hill_giants', 'ogres', 'kobolds', 'deserters'],
  tundra: ['fell_hunters', 'fell_clans', 'frost_giants', 'hill_clans'],
  swamp: ['bog_folk', 'fen_lizards', 'kobolds', 'ratfolk'],
  desert: ['dune_raiders', 'caravan_guard', 'horse_clans', 'penitents'],
  wastes: ['scavengers', 'ratfolk', 'ogres', 'deserters', 'penitents'],
  coast: ['wreckers', 'shore_reavers', 'fisherfolk', 'amazons'],
  ford: ['toll_company', 'highwaymen', 'ogres'],
};

const PLACES = {
  hamlet: ['freeholders'], village: ['freeholders'], town: ['burghers', 'freeholders'], city: ['burghers', 'free_knights'],
  watchtower: ['toll_company', 'deserters', 'freeholders'], border_keep: ['free_knights', 'hired_company', 'deserters'],
  iron_mine: ['delvers', 'kobolds', 'hired_company'], deep_quarry: ['delvers', 'hill_giants', 'cave_dwellers'], gold_mine: ['delvers', 'hired_company', 'kobolds'],
  ancient_library: ['keepers'], star_obelisk: ['keepers', 'penitents'], fire_forge: ['fire_cult'], storm_cairn: ['storm_callers'], tidal_shrine: ['tide_priests'],
  earth_cavern: ['cave_dwellers', 'delvers'], bone_barrow: ['barrow_dead'], sacred_grove: ['grove_wardens'], blood_altar: ['altar_cult'],
  monster_lair: ['lair_beasts', 'hill_giants', 'ogres'], ancient_ruins: ['ruin_dwellers'],
  ancient_forge: ['delvers', 'kobolds', 'ogres'], old_battlefield: ['barrow_dead'], trade_post: ['caravan_guard', 'toll_company'],
  mercenary_camp: ['hired_company', 'deserters', 'free_knights'], aqueduct: ['freeholders', 'ratfolk'], observatory: ['keepers', 'storm_callers'],
  deep_gate: ['cave_dwellers', 'delvers'], siege_workshop: ['deserters', 'hired_company', 'ogres'], monastery: ['penitents', 'keepers'],
  leyline: ['storm_callers', 'grove_wardens', 'keepers'], ancient_portal: ['altar_cult', 'ruin_dwellers'],
};
const SETTLEMENTS = new Set(['hamlet', 'village', 'town', 'city', 'watchtower']);

export const getPeople = id => PEOPLES[id] || null;

/** "Gravewatch Watch" says the same thing twice. */
const echoes = (name) => {
  const words = name.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3);
  return words.some((a, i) => words.some((b, j) => i !== j && b.includes(a)));
};

/** What a group calls itself. Falls back to a numbered name only when every other is taken. */
export function nameGroup(people, rng, used, place = '') {
  const [words, forms] = people.names, from = place.replace(/^(Old|New|High|Low|Far|Outer) /, '');
  for (let i = 0; i < 40; i++) {
    const form = rng.pick(forms);
    if (form.includes('{p}') && !from) continue;
    const name = form.replace('{w}', rng.pick(words)).replace('{p}', from);
    if (!used.has(name) && !echoes(name)) { used.add(name); return name; }
  }
  const name = `${rng.pick(words)} ${people.name}`;
  let n = 2, unique = name;
  while (used.has(unique)) unique = `${name} (${n++})`;
  used.add(unique);
  return unique;
}

/** Troops of one make-up worth about `power`, never more than one kind short. */
function fieldMix(mix, power, powerOf) {
  const whole = mix.reduce((n, [, share]) => n + share, 0);
  const line = mix.map(([unitId, share]) => ({ unitId, count: Math.round(power * share / whole / powerOf(unitId)) })).filter(s => s.count > 0);
  return line.length ? line : [{ unitId: mix[0][0], count: 1 }];
}

/**
 * Gives every independent garrison to a people that suits its ground. Strength stays
 * what the map generator asked for; only who provides it changes.
 */
export function settlePeoples(map, rng, { powerOf, isCommander, poiTypes }) {
  const used = new Set(), counts = {}, zones = new Map(), settledTiles = [];
  const least = (ids) => {
    const low = Math.min(...ids.map(id => counts[id] || 0));
    const id = rng.pick(ids.filter(i => (counts[i] || 0) <= low + 1));
    counts[id] = (counts[id] || 0) + 1;
    return id;
  };
  // A region has three peoples of its own, so crossing into the next one shows.
  const locals = (tile) => {
    const key = `${tile.zoneId}:${tile.terrain}`;
    if (!zones.has(key)) {
      const all = LAND[tile.terrain] || LAND.plains, own = [];
      while (own.length < Math.min(3, all.length)) own.push(least(all.filter(id => !own.includes(id))));
      zones.set(key, own);
    }
    return zones.get(key);
  };
  // Whoever is scarcest within a few steps takes the next piece of open ground.
  const scarcest = (tile, ids) => {
    const crowd = id => settledTiles.reduce((n, t) => {
      const steps = Math.max(Math.abs(t.col - tile.col), Math.abs(t.row - tile.row));
      return t.people.id === id && steps <= 4 ? n + 1 / steps : n;
    }, 0);
    return ids.map(id => [crowd(id) + rng.next() * .2, id]).sort((a, b) => a[0] - b[0])[0][1];
  };
  const cuts = {};
  for (const tile of map.provinces) {
    if (tile.ownerId || !tile.garrison?.length) continue;
    const place = tile.poi ? tile.name : (tile.zoneName || '').split(' ')[0];
    const fixed = poiTypes[tile.poi]?.isThrone ? `Wardens of ${tile.name}` : tile.poi === 'citadel' ? `Last Garrison of ${place}` : tile.poi === 'ancient_tower' ? `Watchers of ${place}` : null;
    if (fixed) {
      tile.people = { id: tile.poi === 'citadel' ? 'free_knights' : 'keepers', name: fixed };
      continue;
    }
    const near = locals(tile), settled = near.filter(id => PEOPLES[id].settles);
    const own = SETTLEMENTS.has(tile.poi) && settled.length && rng.chance(.75);
    const id = own ? rng.pick(settled) : tile.poi ? least(PLACES[tile.poi] || near) : scarcest(tile, near);
    const people = PEOPLES[id];
    let power = 0, led = false;
    for (const g of tile.garrison) {
      if (isCommander(g.unitId)) led = g.unitId;
      else power += powerOf(g.unitId) * g.count;
    }
    // Neighbours of one people still turn out differently.
    const cut = cuts[id] = (cuts[id] ?? rng.int(0, people.mixes.length - 1)) + 1;
    let leader = led && ((poiTypes[tile.poi]?.path && people.seer) || people.lead);
    if (leader) {
      const extra = powerOf(leader) - powerOf(led);
      if (extra > power * .35) leader = null;
      else power -= Math.max(0, extra);
    }
    tile.garrison = fieldMix(people.mixes[cut % people.mixes.length], power, powerOf);
    if (leader) tile.garrison.push({ unitId: leader, count: 1 });
    tile.people = { id, name: nameGroup(people, rng, used, place) };
    settledTiles.push(tile);
  }
}
