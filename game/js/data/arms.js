// What each unit carries and wears: every weapon it fights with, and its armour piece by piece.
// Battles (combat.js) and the unit card (unitCard.js) both read this, so the card shows what the fight uses.

const arm = (name, dmg, type, length, more) => ({ name, dmg, type, length, range: 0, attacks: 1, ...more });
/** Part of the body: it stays when an artifact replaces the held weapon. */
const beast = (name, dmg, type, length = 0, more) => arm(name, dmg, type, length, { natural: true, ...more });

const HOOVES = beast('Warhorse Hooves', 2, 'blunt');

/** Drawn when an enemy reaches a unit whose main weapon shoots. */
const SIDEARMS = {
  valen_crossbowman: arm('Short Sword', 5, 'slash', 1),
  valen_trebuchet: arm('Crew Mallets', 5, 'blunt', 1, { attacks: 2 }),
  shroud_bone_archer: arm('Rusted Knife', 3, 'pierce', 0),
  moloch_cinder_archer: beast('Claws', 5, 'slash'),
  thorn_ward_archer: arm('Leaf Blade', 5, 'slash', 1),
  solis_solar_archer: arm('Gilded Gladius', 6, 'slash', 1),
  khaz_thunderer: arm('Hand Axe', 7, 'slash', 1),
  khaz_siege_cannon: arm('Ramrods and Hammers', 6, 'blunt', 2, { attacks: 2 }),
  abyss_star_spawn: beast('Tentacles', 4, 'blunt', 1, { attacks: 2 }),
  abyss_mind_flayer: beast('Tentacles', 9, 'pierce', 1, { attacks: 2 }),
  nifl_frost_hunter: arm('Hand Axe', 7, 'slash', 1),
  khem_chariot_archer: arm('Bronze Spear', 8, 'pierce', 4),
  krag_goblin_archer: arm('Rusty Dagger', 2, 'pierce', 0),
  vael_star_archer: arm('Starsteel Knife', 6, 'slash', 0),
  blight_slinger: arm('Filthy Shiv', 3, 'poison', 0),
  aethel_sky_archer: arm('Short Sword', 5, 'slash', 1),
  brass_musketeer: arm('Bayonet', 7, 'pierce', 3),
  brass_steam_rifleman: arm('Bayonet', 8, 'pierce', 3),
  brass_mortar_team: arm('Wrenches', 5, 'blunt', 1, { attacks: 2 }),
  brass_guild_marshal: arm("Officer's Sabre", 9, 'slash', 1),
  xibalba_skink_blowgun: arm('Flint Knife', 3, 'slash', 0),
  xibalba_feathered_serpent: beast('Crushing Coils', 14, 'blunt', 2),
  pretender_wyrm: beast('Rending Claws', 20, 'slash', 2, { attacks: 2, ap: true }),
  ind_archer: arm('Dagger', 2, 'pierce', 0),
  ind_hoburg_slinger: arm('Cudgel', 3, 'blunt', 1),
  ind_nomad: arm('Curved Sabre', 7, 'slash', 1),
};

/** Struck with once a round after the main weapon. */
const EXTRAS = {
  valen_oath_knight: [HOOVES],
  solis_dawn_cataphract: [HOOVES],
  vael_silver_guard: [HOOVES],
  chalice_blood_knight: [beast('Nightmare Hooves', 3, 'blunt')],
  ind_knight: [HOOVES],
  ind_nomad: [beast('Pony Hooves', 0, 'blunt')],
  khem_chariot_archer: [beast('Bone Hooves', 2, 'blunt')],
  thorn_centaur: [beast('Hooves', 3, 'blunt')],
  thorn_grove_warden: [beast('Hooves', 3, 'blunt')],
  krag_warg_rider: [beast('Warg Fangs', 11, 'pierce')],
  aethel_griffin_rider: [beast('Griffin Beak', 13, 'pierce', 1)],
  aethel_wing_marshal: [beast('Griffin Beak', 6, 'pierce', 1)],
  moloch_pit_lord: [arm('Molten Whip', 14, 'fire', 5)],
  moloch_horned_fiend: [beast('Horns', 3, 'pierce')],
  brass_juggernaut: [beast('Steam Jet', 15, 'fire', 1, { ap: true })],
  blight_abomination: [beast('Mutated Maw', 15, 'pierce')],
  abyss_kraken_kin: [beast('Beak', 6, 'pierce')],
  abyss_void_caller: [beast('Tentacles', 4, 'blunt', 1)],
  xibalba_obsidian_guard: [beast('Tail', 1, 'blunt', 1)],
  xibalba_feathered_serpent: [beast('Venomed Fangs', 6, 'poison')],
  pretender_wyrm: [beast('Bite', 16, 'pierce', 1), beast('Tail Sweep', 10, 'blunt', 3)],
  ind_bear: [beast('Bite', 9, 'pierce')],
  ind_boar: [beast('Trample', 1, 'blunt')],
  ind_stag: [beast('Hooves', 1, 'blunt')],
  ind_lizard: [beast('Tail', 0, 'blunt', 1)],
  ind_ant: [beast('Acid Sting', 1, 'poison')],
  ind_crab: [beast('Crushing Claw', 6, 'blunt')],
  ind_hydra: [beast('Tail', 5, 'blunt', 2)],
  ind_sea_serpent: [beast('Bite', 9, 'pierce', 1)],
  ind_griffin: [beast('Beak', 11, 'pierce', 1)],
};

/** Bodies that are their own armour. */
const HIDES = {
  wolf: 'Fur', hellhound: 'Cinder Hide', bear: 'Thick Fur', boar: 'Bristled Hide', stag: 'Hide', bat_swarm: 'Fur',
  spider: 'Chitin', ant: 'Chitin', crab: 'Shell', hydra: 'Scales', sea_serpent: 'Scales', serpent: 'Feathered Scales',
  wyrm: 'Dragon Scales', griffin: 'Feathered Hide', harpy: 'Feathers', treant: 'Bark', oak: 'Ancient Bark', golem: 'Carved Stone',
  automaton: 'Riveted Plates', colossus: 'Carved Stone', ushabti: 'Alabaster', monolith: 'Star-Stone', kraken: 'Rubbery Hide',
  horror: 'Shifting Flesh', abomination: 'Stitched Hide', troll: 'Stony Hide', demon: 'Infernal Hide', imp: 'Infernal Hide',
  pit_lord: 'Infernal Hide', bone_giant: 'Bone', skeleton: 'Bone', lich: 'Withered Flesh', mummy: 'Embalmed Flesh', wraith: 'Spectral Form',
  vampire: 'Undying Flesh', thrall: 'Dead Flesh', elemental_fire: 'Living Flame', elemental_air: 'Wind', elemental_water: 'Water',
  elemental_earth: 'Bedrock', titan: 'Titan Skin', seraph: 'Radiant Skin', deep_one: 'Slick Scales', skink: 'Scales',
  jaguar: 'Pelt', frost_giant: 'Frozen Skin', orc: 'Tough Hide', matriarch: 'Undying Flesh',
};

const ALL_HIDE = new Set([
  'hellhound', 'bear', 'boar', 'stag', 'bat_swarm', 'spider', 'ant', 'crab', 'hydra', 'sea_serpent', 'harpy', 'treant', 'oak',
  'golem', 'automaton', 'colossus', 'ushabti', 'monolith', 'kraken', 'horror', 'abomination', 'bone_giant', 'imp',
  'elemental_fire', 'elemental_air', 'elemental_water', 'elemental_earth',
]);

/** Protection of the bare skin under whatever armour these wear. */
const SKIN = { deep_one: 4, skink: 3, jaguar: 2, serpent: 6, frost_giant: 5, orc: 2, troll: 11 };

/** Exceptions to what a unit's role and figure suggest about whether it wears armour. */
const UNDRESSED = new Set(['summon_ghoul']);
const DRESSED = new Set(['krag_warg_rider', 'aethel_griffin_rider', 'nifl_frost_giant', 'summon_seraph_guard']);

const PLAIN = ['Woollens', 'Padded Jack', 'Leather Hauberk', 'Chain Shirt', 'Half Plate', 'Full Plate'];
const PLAIN_HELMS = ['Hood', 'Leather Cap', 'Kettle Helm', 'Barbute', 'Great Helm'];
/** Body armour and headgear from lightest to heaviest. */
const WARDROBE = {
  shroud: [['Grave Rags', 'Rotted Leather', 'Corroded Mail', 'Barrow Mail', 'Barrow Plate', 'Obsidian Plate'], ['Burial Cowl', 'Cracked Skullcap', 'Barrow Helm', 'Barrow Helm', 'Dread Helm']],
  moloch: [['Blood-Soaked Rags', 'Hide Harness', 'Spiked Leather', 'Brazen Scale', 'Brazen Plate', 'Hellforged Plate'], ['Cultist Mask', 'Brazen Mask', 'Brazen Mask', 'Horned Helm', 'Hellforged Crown']],
  thorn: [['Leaf Mantle', 'Barkcloth', 'Hardened Hide', 'Ironbark Scale', 'Ironbark Plate', 'Ironbark Plate'], ['Hood', 'Antler Cap', 'Ironbark Cap', 'Ironbark Helm', 'Ironbark Helm']],
  solis: [['Pilgrim Robe', 'Quilted Tabard', 'Bronze Scale', 'Gilded Scale', 'Sun Plate', 'Consecrated Plate'], ['Veil', 'Gilded Circlet', 'Bronze Helm', 'Crested Helm', 'Sun-Crowned Helm']],
  khaz: [['Smith Apron', 'Miner Leathers', 'Ring Mail', 'Dwarven Mail', 'Gromril Mail', 'Gromril Plate'], ['Cap', 'Leather Cap', 'Iron Helm', 'Dwarven Helm', 'Gromril Helm']],
  abyss: [['Kelp Wraps', 'Sharkskin', 'Shell Harness', 'Coral Scale', 'Barnacled Plate', 'Barnacled Plate'], ['Kelp Cowl', 'Shell Cap', 'Shell Helm', 'Coral Helm', 'Coral Helm']],
  nifl: [['Furs', 'Wolf Pelts', 'Reindeer Hides', 'Ring Byrnie', 'Lamellar', 'Runed Lamellar'], ['Fur Hood', 'Wolf-Head Hood', 'Spangenhelm', 'Spectacle Helm', 'Runed Helm']],
  khem: [['Burial Linen', 'Layered Linen', 'Bronze Scale', 'Bronze Scale', 'Gilded Bronze Plate', 'Gilded Bronze Plate'], ['Linen Headcloth', 'Nemes', 'Bronze Helm', 'Bronze Helm', 'Royal War Crown']],
  krag: [['Loincloth and Straps', 'Raw Hides', 'Studded Hides', 'Scavenged Mail', 'Scrap Plate', 'Boss Plate'], ['Hide Hood', 'Bone Cap', 'Pot Helm', 'Tusked Helm', 'Tusked Great Helm']],
  vael: [['Silk Robes', 'Star-Woven Coat', 'Glamour Leather', 'Starsteel Mail', 'Starsteel Plate', 'Starsteel Plate'], ['Circlet', 'Silver Circlet', 'Winged Cap', 'Winged Helm', 'Starsteel Helm']],
  blight: [['Rags', 'Patched Leather', 'Scrap Mail', 'Scrap Mail', 'Warpsteel Plate', 'Warpsteel Plate'], ['Rag Hood', 'Leather Mask', 'Scrap Helm', 'Scrap Helm', 'Warpsteel Helm']],
  aethel: [['Flight Leathers', 'Flight Leathers', 'Feathered Scale', 'Storm Mail', 'Storm Plate', 'Storm Plate'], ['Hood', 'Leather Cap', 'Winged Cap', 'Winged Helm', 'Eagle Helm']],
  brass: [['Work Coat', 'Leather Apron', 'Buff Coat', 'Steel Cuirass', 'Steam Harness', 'Steam Harness'], ['Cap', 'Goggles and Cap', 'Morion', 'Riveted Helm', 'Pressure Helm']],
  chalice: [['Velvet Coat', 'Padded Doublet', 'Black Leather', 'Crimson Mail', 'Crimson Plate', 'Crimson Plate'], ['Hood', 'Black Cowl', 'Sallet', 'Crimson Sallet', 'Bat-Winged Helm']],
  xibalba: [['Feather Mantle', 'Quilted Cotton', 'Quilted Cotton', 'Jade Scale', 'Obsidian Scale', 'Obsidian Scale'], ['Feather Crest', 'Carved Mask', 'Jade Mask', 'Jaguar Helm', 'Obsidian Helm']],
};
const ROBES = ['Robes', 'Heavy Robes', 'Warded Robes', 'Mail under Robes', 'Mail under Robes', 'Warded Plate'];
const ROBE_HELMS = ['Hood', 'Circlet', 'Warded Circlet', 'Mitre', 'Mitre'];
const ROBED = new Set(['priest', 'elf_mage', 'matriarch', 'lich', 'hierophant', 'mind_flayer', 'plague_monk', 'druid']);

const tier = (names, prot, steps) => names[Math.max(0, steps.filter((s) => prot >= s).length - 1)];
const BODY_STEPS = [1, 6, 9, 12, 15, 18];
const HEAD_STEPS = [1, 4, 7, 11, 15];

const is = (unit, trait) => Boolean(unit.traits?.includes(trait));

function hideName(unit) {
  if (is(unit, 'demon')) return 'Infernal Hide';
  return HIDES[unit.spriteArchetype] || (is(unit, 'undead') ? 'Dead Flesh' : 'Tough Skin');
}

const layered = (natural, worn) => Math.round(natural + worn - (natural * worn) / 40);

function wornUnder(total, natural) {
  let worn = Math.max(0, Math.round(((total - natural) * 40) / (40 - natural)));
  while (worn > 0 && layered(natural, worn) > total) worn--;
  return worn;
}

/** Protection by layer: the hide covers everything, body armour all but the head, headgear only the head. */
export function armourLayers(unit) {
  const total = unit.prot ?? 8;
  const headFor = (body) => Math.max(0, body >= 14 ? body - 2 : body >= 8 ? body - 3 : Math.floor(body * 0.5));
  if (unit.naturalProt !== undefined || unit.bodyProt !== undefined) {
    const natural = unit.naturalProt ?? 0;
    const body = unit.bodyProt ?? wornUnder(total, natural);
    return { natural, body, head: unit.headProt ?? headFor(body) };
  }
  const look = unit.spriteArchetype;
  const dressed = DRESSED.has(unit.id) || look === 'sky_knight';
  const bare = !dressed && (unit.isPretender || unit.role === 'monster' || unit.role === 'flyer' ||
    UNDRESSED.has(unit.id) || ALL_HIDE.has(look) || (look === 'wolf' && unit.role === 'cavalry'));
  if (bare) return { natural: total, body: 0, head: 0 };
  const dead = is(unit, 'demon') || is(unit, 'undead');
  const natural = dead ? Math.min(8, Math.floor(total * 0.45)) : Math.min(total, SKIN[look] || 0);
  const body = wornUnder(total, natural);
  return { natural, body, head: headFor(body) };
}

/**
 * Everything a unit fights with and wears.
 * `sidearm` replaces a shooting main weapon in melee; `extras` strike once each round after it.
 */
export function getArms(unit) {
  const { natural, body, head } = armourLayers(unit);
  const [bodies, helms] = unit.wardrobe || (ROBED.has(unit.spriteArchetype) && body < 18
    ? [ROBES, ROBE_HELMS] : WARDROBE[unit.factionId] || [PLAIN, PLAIN_HELMS]);
  return {
    sidearm: unit.sidearm || SIDEARMS[unit.id] || null,
    extras: unit.extras || EXTRAS[unit.id] || [],
    natural: natural ? { name: hideName(unit), prot: natural } : null,
    body: body ? { name: tier(bodies, body, BODY_STEPS), prot: body } : null,
    head: head ? { name: tier(helms, head, HEAD_STEPS), prot: head } : null,
    shield: unit.shield || null,
  };
}

/** Rough damage a unit deals in a round, for judging strength. */
export function strikeValue(unit) {
  const str = unit.str || 10;
  const main = str + (unit.weapon?.dmg || 6);
  const extra = getArms(unit).extras.reduce((sum, w) => sum + str + w.dmg, 0);
  return Math.min(2.2 * main, main * (unit.weapon?.attacks || 1) + extra);
}
