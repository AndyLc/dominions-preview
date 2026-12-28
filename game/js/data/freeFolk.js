// Troops and leaders of the peoples in peoples.js. Merged into UNITS by units.js.

// hp, prot, mr, morale, str, att, def, prec, enc, size, mapMove, ap
const STATS = ['hp', 'prot', 'mr', 'morale', 'str', 'att', 'def', 'prec', 'enc', 'size', 'mapMove', 'ap'];
const hit = (name, dmg, type, length, more) => ({ name, dmg, type, length, range: 0, ...more });
const shot = (name, dmg, type, range, ammo, more) => ({ name, dmg, type, length: 1, range, ammo, ...more });
const blade = (name, dmg, type, length, more) => ({ name, dmg, type, length, range: 0, attacks: 1, ...more });
const body = (name, dmg, type, length = 0, more) => blade(name, dmg, type, length, { natural: true, ...more });
const shield = (name, parry, prot) => ({ name, parry, prot });

const RAGS = [['Sackcloth', 'Quilted Rags', 'Boiled Leather', 'Scavenged Mail', 'Scrap Plate', 'Scrap Plate'], ['Rag Hood', 'Leather Cap', 'Dented Pot', 'Scrap Helm', 'Scrap Helm']];
const CLAN = [['Plaid', 'Sheepskin Jack', 'Studded Leather', 'Ring Byrnie', 'Scale Coat', 'Scale Coat'], ['Wool Bonnet', 'Leather Cap', 'Nasal Helm', 'Nasal Helm', 'Boar-Crest Helm']];
const AMAZON = [['Doeskin Tunic', 'Layered Linen', 'Bronze-Studded Hide', 'Bronze Scale', 'Bronze Cuirass', 'Bronze Cuirass'], ['Headband', 'Boiled Leather Cap', 'Bronze Cap', 'Crested Helm', 'Crested Helm']];
const DUNE = [['Dune Robes', 'Padded Kaftan', 'Lacquered Leather', 'Mail Coat', 'Mirror Plate', 'Mirror Plate'], ['Headscarf', 'Wound Turban', 'Turban Helm', 'Turban Helm', 'Veiled Helm']];
const SEA = [['Oilskins', 'Tarred Canvas', 'Sealskin Jack', 'Salt-Stained Mail', 'Salvaged Plate', 'Salvaged Plate'], ['Wool Cap', 'Sou’wester', 'Iron Cap', 'Kettle Helm', 'Kettle Helm']];
const GIANT = [['Ox Hides', 'Ox Hides', 'Layered Hides', 'Mammoth Hides', 'Beaten Iron Plates', 'Beaten Iron Plates'], ['Fur Hood', 'Ox-Skull Cap', 'Cauldron Helm', 'Cauldron Helm', 'Cauldron Helm']];

const ROWS = [
  // --- Forest ----------------------------------------------------------------
  ['ind_outlaw', 'Greenwood Outlaw', 'archer', 'archer', [11, 6, 10, 10, 11, 9, 10, 11, 2, 2, 2, 12], [12, 2, 1], shot('Poacher’s Longbow', 10, 'pierce', 12, 12, { precMod: -1 }),
    { traits: ['stealth'], sidearm: blade('Hatchet', 5, 'slash', 1), desc: 'Hanged in his absence twice. He knows every path in the wood and shoots from none of them.' }],
  ['ind_outlaw_chief', 'Outlaw Captain', 'commander', 'archer', [17, 9, 11, 13, 12, 12, 13, 13, 2, 2, 2, 13], [70, 6, 3], shot('Yew Warbow', 12, 'pierce', 13, 14),
    { traits: ['stealth'], sidearm: blade('Stolen Longsword', 7, 'slash', 2), desc: 'Someone was going to lead them. She could count, and the rest could not.' }],
  ['ind_amazon', 'Amazon Spear-Sister', 'infantry', 'dryad', [12, 9, 11, 13, 11, 12, 12, 11, 2, 2, 2, 13], [14, 5, 1], hit('Leaf-Bladed Spear', 8, 'pierce', 4),
    { shield: shield('Crescent Shield', 4, 12), extras: [], naturalProt: 0, wardrobe: AMAZON, desc: 'No man has walked out of their woods with a map of them.' }],
  ['ind_amazon_archer', 'Amazon Huntress', 'archer', 'elf_archer', [11, 6, 11, 12, 10, 10, 11, 13, 2, 2, 2, 14], [15, 2, 1], shot('Recurve Bow', 10, 'pierce', 12, 14),
    { traits: ['stealth'], sidearm: blade('Bronze Knife', 4, 'slash', 0), wardrobe: AMAZON, desc: 'She has followed you since the ford.' }],
  ['ind_amazon_queen', 'Amazon War-Queen', 'commander', 'elf_blade', [22, 13, 13, 15, 13, 15, 15, 12, 2, 2, 2, 14], [95, 12, 3], hit('Double-Headed Axe', 11, 'slash', 2, { ap: true }),
    { traits: ['stealth'], shield: shield('Bronze Crescent Shield', 5, 14), wardrobe: AMAZON, desc: 'Chosen each spring by combat. She has been chosen nine times.' }],
  ['ind_centaur', 'Wild Centaur', 'cavalry', 'centaur', [22, 8, 11, 12, 14, 12, 12, 11, 3, 3, 3, 20], [24, 3, 2], hit('Ash Lance', 9, 'pierce', 4),
    { extras: [body('Hooves', 3, 'blunt')], naturalProt: 3, wardrobe: CLAN, desc: 'They tolerate deer. They do not tolerate fences.' }],
  ['ind_centaur_chief', 'Centaur Herd-Lord', 'commander', 'centaur', [32, 12, 12, 14, 16, 14, 13, 12, 3, 3, 3, 21], [105, 8, 4], hit('Antler Glaive', 13, 'slash', 4, { ap: true }),
    { extras: [body('Hooves', 5, 'blunt')], naturalProt: 4, wardrobe: CLAN, desc: 'He settles disputes at a gallop.' }],

  // --- Hills and mountains -----------------------------------------------------
  ['ind_clansman', 'Hill Clansman', 'infantry', 'skald', [13, 8, 10, 12, 13, 11, 10, 9, 2, 2, 2, 13], [12, 4, 1], hit('Claymore', 11, 'slash', 3),
    { traits: ['mountaineer'], wardrobe: CLAN, desc: 'His grandfather’s feud, his father’s sword, his own bad temper.' }],
  ['ind_clan_chief', 'Clan Chief', 'commander', 'skald', [21, 12, 11, 14, 14, 14, 13, 10, 3, 2, 2, 12], [80, 10, 3], hit('Heirloom Claymore', 13, 'slash', 3, { ap: true }),
    { traits: ['mountaineer'], wardrobe: CLAN, desc: 'He owns forty cows and the pass, and will die for either.' }],
  ['ind_hill_giant', 'Hill Giant', 'monster', 'berserker', [48, 11, 11, 13, 21, 10, 8, 8, 4, 4, 2, 13], [42, 6, 4], hit('Uprooted Pine', 12, 'blunt', 4, { ap: true }),
    { traits: ['trample', 'mountaineer', 'siege'], naturalProt: 6, wardrobe: GIANT, desc: 'He is not angry. You are standing on his dinner.' }],
  ['ind_giant_chief', 'Hill Giant Chief', 'commander', 'troll', [66, 14, 12, 15, 23, 12, 10, 9, 4, 4, 2, 13], [150, 20, 5], hit('Mill-Beam Maul', 15, 'blunt', 4, { ap: true }),
    { traits: ['fear', 'trample', 'mountaineer', 'siege'], naturalProt: 7, wardrobe: GIANT, desc: 'The necklace is made of door knockers.' }],
  ['ind_ogre', 'Ogre', 'monster', 'abomination', [36, 9, 9, 11, 18, 9, 7, 7, 4, 3, 2, 12], [28, 4, 3], hit('Studded Tree-Limb', 11, 'blunt', 3),
    { traits: ['siege'], extras: [body('Bite', 3, 'pierce')], naturalProt: 6, wardrobe: GIANT, desc: 'It will eat the horse first if you let it.' }],
  ['ind_kobold', 'Kobold Digger', 'infantry', 'skink', [8, 6, 10, 9, 8, 9, 11, 9, 2, 1, 2, 12], [6, 2, 1], hit('Miner’s Pick', 6, 'pierce', 1, { ap: true }),
    { traits: ['stealth', 'mountaineer'], instant: true, wardrobe: RAGS, desc: 'Knee-high, sharp-toothed and never alone.' }],
  ['ind_kobold_slinger', 'Kobold Slinger', 'archer', 'skink', [7, 4, 10, 8, 7, 7, 11, 10, 2, 1, 2, 12], [6, 0, 1], shot('Hide Sling', 5, 'blunt', 10, 16, { precMod: -1 }),
    { traits: ['stealth', 'mountaineer'], instant: true, sidearm: blade('Bone Knife', 2, 'pierce', 0), wardrobe: RAGS, desc: 'The stones are small. There are a great many of them.' }],

  // --- Plains and roads --------------------------------------------------------
  ['ind_highwayman', 'Highwayman', 'archer', 'musketeer', [12, 7, 10, 10, 11, 10, 11, 11, 3, 2, 2, 12], [17, 7, 2], shot('Stolen Handgonne', 14, 'pierce', 9, 8, { ap: true, reload: 3, precMod: -2 }),
    { traits: ['stealth'], sidearm: blade('Cutlass', 6, 'slash', 1), desc: 'One shot for the coachman, and the blade for whoever argues.' }],
  ['ind_crossbowman', 'Hired Crossbow', 'archer', 'crossbow', [11, 10, 10, 11, 11, 9, 9, 11, 3, 2, 2, 10], [14, 8, 2], shot('Heavy Crossbow', 14, 'pierce', 12, 10, { ap: true, reload: 2 }),
    { sidearm: blade('Short Sword', 5, 'slash', 1), desc: 'Paid by the month. The month is nearly up.' }],
  ['ind_town_guard', 'Town Guard', 'infantry', 'halberd', [12, 12, 10, 11, 11, 11, 10, 9, 3, 2, 2, 10], [13, 9, 1], hit('Halberd', 11, 'slash', 4),
    { desc: 'He has held this gate in worse weather than you.' }],
  ['ind_penitent', 'Ash Penitent', 'infantry', 'militia', [11, 3, 12, 16, 11, 10, 7, 8, 3, 2, 2, 11], [7, 1, 1], hit('Spiked Flail', 9, 'blunt', 2, { attacks: 1 }),
    { instant: true, traits: ['berserk'], wardrobe: RAGS, desc: 'He whips himself on the march and saves the last of it for you.' }],
  ['ind_preacher', 'Ash Preacher', 'priest', 'priest', [14, 6, 14, 16, 11, 10, 10, 10, 2, 2, 2, 11], [90, 2, 3], hit('Iron-Shod Staff', 6, 'blunt', 3),
    { paths: { F: 1 }, traits: ['fire_res'], desc: 'She says the world has already burned and we are what is left in the grate.' }],

  // --- Desert ------------------------------------------------------------------
  ['ind_dune_blade', 'Dune Blade', 'infantry', 'vampire', [12, 8, 11, 12, 12, 13, 12, 10, 2, 2, 2, 14], [15, 6, 1], hit('Curved Greatsword', 11, 'slash', 3),
    { naturalProt: 0, wardrobe: DUNE, desc: 'He rests by day under the sand. You may already have walked over him.', traits: ['stealth'] }],
  ['ind_sand_chariot', 'Sand Chariot', 'cavalry', 'chariot', [26, 12, 10, 12, 13, 11, 11, 11, 3, 3, 3, 19], [32, 12, 3], shot('Horn Bow', 8, 'pierce', 10, 16, { precMod: -1 }),
    { traits: ['trample'], sidearm: blade('Long Spear', 6, 'pierce', 4), extras: [body('Hooves', 2, 'blunt')], wardrobe: DUNE, desc: 'Two horses, two men and knives on the wheels.' }],
  ['ind_dune_emir', 'Dune Emir', 'commander', 'knight', [20, 13, 12, 14, 13, 14, 14, 12, 3, 3, 3, 20], [100, 14, 4], hit('Damascened Sabre', 11, 'slash', 2, { ap: true }),
    { shield: shield('Embossed Buckler', 4, 14), extras: [body('Warhorse Hooves', 2, 'blunt')], wardrobe: DUNE, desc: 'The wells are his. Everything else out here only belongs to whoever is standing on it.' }],
  ['ind_leopard', 'Hunting Leopard', 'cavalry', 'jaguar', [15, 4, 9, 11, 13, 13, 13, 8, 2, 2, 3, 20], [14, 0, 1], hit('Raking Claws', 5, 'slash', 0, { attacks: 2, natural: true }),
    { traits: ['stealth'], extras: [body('Bite', 5, 'pierce')], naturalProt: 4, bodyProt: 0, headProt: 0, desc: 'Raised in a tent, fed by hand, and loosed at the first line that wavers.' }],

  // --- Swamp ---------------------------------------------------------------------
  ['ind_bog_dweller', 'Bog Dweller', 'infantry', 'thrall', [14, 5, 10, 11, 12, 10, 8, 8, 3, 2, 2, 10], [9, 1, 1], hit('Eel Spear', 9, 'pierce', 4),
    { traits: ['amphibious', 'poison_res'], instant: true, wardrobe: RAGS, desc: 'They buried their dead in the peat, and the peat gave them back quieter.' }],
  ['ind_bog_witch', 'Bog Witch', 'mage', 'plague_monk', [13, 4, 14, 12, 9, 8, 10, 12, 2, 2, 2, 11], [105, 0, 3], shot('Marsh Fire', 9, 'poison', 9, 14, { magic: true, an: true }),
    { paths: { N: 1, D: 1 }, traits: ['poison_res', 'amphibious'], desc: 'Bring her a name and a lock of hair. She will say what it costs afterwards.' }],

  // --- Coast ---------------------------------------------------------------------
  ['ind_wrecker', 'Shore Wrecker', 'infantry', 'halberd', [12, 7, 9, 10, 12, 10, 9, 9, 3, 2, 2, 11], [10, 4, 1], hit('Boathook', 9, 'pierce', 5),
    { traits: ['amphibious'], wardrobe: SEA, desc: 'He lights the lamp on the wrong headland and waits.' }],
  ['ind_harpooner', 'Harpooner', 'archer', 'spearman', [13, 6, 10, 11, 13, 10, 9, 11, 2, 2, 2, 11], [12, 4, 1], shot('Whale Harpoon', 9, 'pierce', 7, 4, { ap: true }),
    { traits: ['amphibious'], sidearm: blade('Flensing Knife', 6, 'slash', 1), shield: shield('Hatch Cover', 3, 11), wardrobe: SEA, desc: 'Anything can be landed with enough rope.' }],

  // --- Wastes --------------------------------------------------------------------
  ['ind_scavenger', 'Ash Scavenger', 'infantry', 'thrall', [10, 7, 10, 9, 10, 9, 9, 10, 2, 2, 2, 12], [7, 3, 1], hit('Ploughshare Glaive', 9, 'slash', 3),
    { traits: ['fire_res', 'stealth'], instant: true, wardrobe: RAGS, desc: 'Everything he wears belonged to someone who does not need it now.' }],
  ['ind_ratfolk', 'Ratfolk Gnawer', 'infantry', 'ratman', [9, 6, 10, 8, 9, 10, 11, 9, 2, 1, 2, 15], [7, 2, 1], hit('Rusted Blade', 6, 'slash', 1),
    { traits: ['stealth', 'poison_res'], extras: [body('Bite', 2, 'pierce')], instant: true, wardrobe: RAGS, desc: 'If you see one, the granary is already lost.' }],
  ['ind_ash_doctor', 'Ash Doctor', 'mage', 'alchemist', [13, 6, 13, 12, 10, 9, 10, 12, 2, 2, 2, 11], [105, 4, 3], shot('Flask of Quickfire', 11, 'fire', 8, 10, { aoe: 1 }),
    { paths: { F: 1, E: 1 }, traits: ['fire_res', 'poison_res'], sidearm: blade('Bone Saw', 4, 'slash', 0), desc: 'He can cure the cough. He is also the reason for it.' }],

  // --- The cold ------------------------------------------------------------------
  ['ind_fell_hunter', 'Fell Hunter', 'archer', 'archer', [13, 8, 10, 12, 13, 10, 10, 11, 2, 2, 2, 12], [13, 3, 1], shot('Elk-Horn Bow', 9, 'pierce', 11, 12),
    { traits: ['cold_res', 'mountaineer', 'stealth'], sidearm: blade('Skinning Axe', 7, 'slash', 1), wardrobe: CLAN, desc: 'He tracks elk for three days at a time. You are louder than elk.' }],

  // --- Old places ------------------------------------------------------------------
  ['ind_stargazer', 'Stargazer', 'mage', 'elf_mage', [11, 4, 15, 11, 8, 8, 10, 13, 2, 2, 2, 11], [125, 0, 4], shot('Falling Light', 10, 'magic', 10, 14, { magic: true }),
    { paths: { S: 2, A: 1 }, traits: [], sidearm: blade('Brass Dividers', 3, 'pierce', 0), desc: 'She has charted your death to within a week. She is polite about it.' }],
  ['ind_abbot', 'Mountain Abbot', 'priest', 'priest', [14, 7, 15, 15, 10, 9, 11, 11, 2, 2, 2, 11], [105, 0, 3], hit('Iron Crozier', 7, 'blunt', 2),
    { paths: { N: 1, S: 1 }, traits: ['priest'], desc: 'He buried the last three armies to come up this road. He kept the good boots.' }],
  ['ind_monk', 'Warrior Monk', 'infantry', 'plague_monk', [12, 6, 13, 14, 11, 12, 13, 10, 2, 2, 2, 13], [14, 0, 1], hit('Ironwood Staff', 7, 'blunt', 3, { attacks: 2 }),
    { traits: [], desc: 'Forty years of silence, then this.' }],
  ['ind_gravecaller', 'Gravecaller', 'mage', 'matriarch', [12, 5, 14, 12, 9, 8, 10, 11, 2, 2, 2, 11], [115, 0, 4], shot('Grave Chill', 9, 'cold', 9, 14, { magic: true }),
    { paths: { D: 2 }, traits: ['cold_res'], sidearm: blade('Burial Spade', 5, 'slash', 1), desc: 'She knows every man in this field by name. They answer.' }],
  ['ind_diabolist', 'Diabolist', 'mage', 'priest', [12, 5, 14, 13, 9, 9, 10, 12, 2, 2, 2, 11], [120, 0, 4], shot('Hellbrand', 11, 'fire', 9, 14, { magic: true }),
    { paths: { B: 2, F: 1 }, traits: ['fire_res'], sidearm: blade('Flensing Knife', 5, 'pierce', 0), desc: 'He drew the circle himself. Most of the blood was someone else’s.' }],
  ['ind_druid', 'Old Druid', 'mage', 'druid', [14, 7, 14, 13, 10, 9, 10, 11, 2, 2, 2, 12], [110, 0, 3], shot('Thorn Lash', 9, 'pierce', 8, 14, { magic: true }),
    { paths: { N: 2 }, traits: ['poison_res'], sidearm: blade('Bronze Sickle', 5, 'slash', 0), desc: 'The oaks remember who cut their brothers. He translates.' }],
  ['ind_hedge_witch', 'Hedge Witch', 'mage', 'matriarch', [12, 4, 13, 11, 9, 8, 10, 11, 2, 2, 2, 11], [90, 0, 3], shot('Cold Spite', 9, 'cold', 9, 14, { magic: true }),
    { paths: { W: 1, N: 1 }, traits: [], sidearm: blade('Paring Knife', 3, 'pierce', 0), desc: 'Three villages burned her house down. She is running out of patience.' }],
  ['ind_storm_exile', 'Storm Exile', 'mage', 'skald', [14, 7, 13, 13, 12, 11, 11, 11, 2, 2, 2, 12], [115, 0, 3], shot('Skyfire', 11, 'shock', 10, 12, { magic: true }),
    { paths: { A: 2 }, traits: ['shock_res'], sidearm: blade('Long Seax', 7, 'slash', 1), desc: 'Lightning killed everyone on the ship but him. The others’ kin want a word.' }],
];

export const FREE_FOLK_UNITS = Object.fromEntries(ROWS.map(([id, name, role, spriteArchetype, stats, [costGold, costIron, upkeep], weapon, more]) => {
  const { instant, ...rest } = more;
  return [id, {
    id, name, factionId: 'independent', role, isCommander: ['commander', 'mage', 'priest'].includes(role), spriteArchetype, costGold, costIron, upkeep,
    ...Object.fromEntries(STATS.map((key, i) => [key, stats[i]])), weapon, traits: [], ...(instant ? { instantMuster: true } : {}), ...rest,
  }];
}));
