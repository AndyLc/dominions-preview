// Places that change what a realm can do. Lore is learned once and kept for good.
// Everything a site gives by itself (recruits, gems, study, roads) lasts only while it is held.

/**
 * `units` stay locked in every roster until the lore is known.
 * `basic` is the soldier a realm can raise from it when its own roster has nothing to unlock.
 * `workshop` is what a castle can build to learn it without finding the site.
 */
export const LORE = {
  metalworking: {
    name: 'Master Smithing',
    effect: 'All your troops get +1 armour.',
    workshop: 'Great Forge',
    basic: 'ind_heavy_inf',
    units: ['valen_oath_knight', 'solis_dawn_cataphract', 'khaz_rune_golem', 'nifl_ice_valkyrie', 'khem_ushabti', 'krag_iron_orc',
      'vael_arcane_golem', 'aethel_cloud_lancer', 'brass_juggernaut', 'chalice_blood_knight', 'xibalba_obsidian_guard'],
  },
  beastcraft: {
    name: 'Beast Taming',
    effect: 'Tame beasts can be raised at your castles.',
    workshop: 'Beast Pens',
    basic: 'ind_bear',
    units: ['abyss_kraken_kin', 'nifl_frost_giant', 'khem_scarab_colossus', 'krag_troll_breaker', 'blight_abomination',
      'aethel_griffin_rider', 'xibalba_feathered_serpent'],
  },
  necromancy: {
    name: 'Necromancy',
    effect: 'After a won battle, a host with a Death mage raises some of the enemy dead.',
    workshop: 'Ossuary',
    basic: 'shroud_skeleton',
    units: ['shroud_bone_giant', 'chalice_night_stalker'],
  },
  demonology: {
    name: 'Demon Binding',
    effect: 'Summoning rituals cost a quarter fewer gems.',
    workshop: 'Summoning Sanctum',
    basic: 'moloch_imp',
    units: ['moloch_horned_fiend'],
  },
  woodlore: {
    name: 'Woodlore',
    effect: 'Every forest you hold pays 2 more gold.',
    workshop: 'Grove Shrine',
    basic: 'thorn_dryad',
    units: ['thorn_treant'],
  },
  siegecraft: {
    name: 'Siege Engineering',
    effect: 'Your hosts break walls 25% faster.',
    workshop: 'Siege Yard',
    basic: 'valen_trebuchet',
    units: ['valen_trebuchet', 'khaz_siege_cannon', 'brass_mortar_team'],
  },
  irrigation: {
    name: 'Irrigation',
    effect: 'Your hamlets, villages, towns and cities pay 25% more gold.',
  },
  trade: {
    name: 'Long Trade',
    effect: 'Your hamlets, villages, towns and cities pay 6 more gold.',
  },
  astronomy: {
    name: 'Astronomy',
    effect: 'Your hosts see 3 tiles farther.',
  },
  deep_roads: {
    name: 'Deep Mining',
    effect: 'Your mines give 50% more gold and iron.',
  },
  healing: {
    name: 'Healing Arts',
    effect: 'After a won battle, a quarter of your fallen recover.',
  },
};

/** `found` is what taking the site teaches; `held` is what it gives for as long as you keep it. */
export const DISCOVERIES = {
  ancient_forge: { rarity: 'common', lore: 'metalworking', held: 'Heavy infantry can be recruited here.' },
  monster_lair: { rarity: 'common', lore: 'beastcraft', held: 'The beasts of this nest can be recruited here.' },
  old_battlefield: { rarity: 'common', lore: 'necromancy', held: 'Skeletons and gravecallers can be raised here.' },
  ancient_ruins: { rarity: 'common', spellbook: true },
  trade_post: { rarity: 'common', lore: 'trade', held: 'Soldiers of a distant realm can be hired here.' },
  mercenary_camp: { rarity: 'common', held: 'Mercenaries can be hired here, and wanderers offer to join you more often.' },
  aqueduct: { rarity: 'uncommon', lore: 'irrigation', held: 'Settlements within 6 tiles slowly grow into larger ones.' },
  observatory: { rarity: 'uncommon', lore: 'astronomy', held: 'Shows every Throne and landmark within 12 tiles.' },
  deep_gate: { rarity: 'uncommon', lore: 'deep_roads', held: 'Dwarves can be recruited here. The tunnel leads to another Deep Gate.' },
  sacred_grove: { rarity: 'uncommon', lore: 'woodlore', held: 'Druids and dryads can be recruited here.' },
  blood_altar: { rarity: 'uncommon', lore: 'demonology', held: 'Diabolists and imps can be recruited here.' },
  siege_workshop: { rarity: 'uncommon', lore: 'siegecraft', held: 'Siege engines can be built here.' },
  monastery: { rarity: 'uncommon', lore: 'healing', held: 'Monks and abbots can be recruited here.' },
  ancient_library: { rarity: 'uncommon', spellbook: true },
  leyline: { rarity: 'rare', held: 'Your mages get +1 to every element they know when they fight within 4 tiles.' },
  ancient_portal: { rarity: 'rare', held: 'Hosts can step through to the other portal.' },
};

/** Crafts a realm is born knowing. */
export const BORN_WITH = { shroud: ['necromancy'], moloch: ['demonology'] };

/** Sites joined in pairs by a road no map shows. */
export const LINKED_SITES = ['deep_gate', 'ancient_portal'];

export const LEYLINE_RANGE = 4;
export const AQUEDUCT_RANGE = 6;
export const OBSERVATORY_RANGE = 12;

/** Which beast lives in a nest, by the land around it. */
export const NEST_BEASTS = {
  plains: 'ind_boar', forest: 'ind_bear', swamp: 'ind_spider', highlands: 'ind_griffin', tundra: 'ind_bear',
  wastes: 'ind_ant', desert: 'ind_leopard', coast: 'ind_crab', ford: 'ind_crab',
};
export const nestBeast = (terrain) => NEST_BEASTS[terrain] || 'ind_bear';

const LOCKS = Object.fromEntries(Object.entries(LORE).flatMap(([id, lore]) => (lore.units || []).map((unitId) => [unitId, id])));

/** The lore a unit needs before any castle can raise it, or null. */
export const getUnitLore = (unitId) => LOCKS[unitId] || null;
export const hasLore = (nation, id) => Boolean(nation?.lore?.includes(id));
/** Realms saved before lore existed keep every unit they had. */
export const isUnitLocked = (nation, unitId) => Boolean(nation?.lore && LOCKS[unitId] && !nation.lore.includes(LOCKS[unitId]));

/** What a realm's castles can raise because of its lore, when its own roster has nothing to unlock. */
export function getLoreTroops(nation, roster) {
  return (nation?.lore || []).map((id) => LORE[id])
    .filter((lore) => lore?.basic && !lore.units.some((unitId) => roster.includes(unitId)))
    .map((lore) => lore.basic);
}

/** Workshops worth building: lore this realm lacks that would unlock part of its own roster. */
export function getWorkshopLore(nation, roster) {
  return Object.entries(LORE)
    .filter(([id, lore]) => lore.workshop && nation?.lore && !nation.lore.includes(id) && lore.units.some((unitId) => roster.includes(unitId)))
    .map(([id]) => id);
}
