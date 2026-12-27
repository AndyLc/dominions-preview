// ============================================================================
// THRONES OF ASH — Debug / Sandbox Full-Map Epic Battle Builder
// Generates full-map 840 vs 840 clashes on demand
// without modifying any active campaign state or saves.
// ============================================================================

import { PATH_LIST, SCHOOL_LIST } from '../data/constants.js';
import { FACTIONS_BY_ID, PRETENDER_BY_ID } from '../data/factions.js';
import { getUnitDef } from '../data/units.js';
import { MAX_ENTITIES_PER_SIDE, simulateBattle } from './combat.js';

export const EPIC_DEBUG_PRESETS = [
  {
    id: 'rookvale',
    provinceName: 'Rookvale',
    terrain: 'plains',
    spire: 'citadel',
    attackerFactionId: 'valen',
    defenderFactionId: 'shroud',
    attackerFormation: 'line',
    defenderFormation: 'line',
    seed: 9101,
  },
  {
    id: 'blighted_fen',
    provinceName: 'Blighted Fen',
    terrain: 'swamp',
    spire: 'throne_death',
    attackerFactionId: 'moloch',
    defenderFactionId: 'shroud',
    attackerFormation: 'wedge',
    defenderFormation: 'line',
    seed: 9202,
  },
  {
    id: 'frost_wastes',
    provinceName: 'Glacial Crown',
    terrain: 'tundra',
    spire: 'throne_frost',
    attackerFactionId: 'nifl',
    defenderFactionId: 'solis',
    attackerFormation: 'wedge',
    defenderFormation: 'phalanx',
    seed: 9303,
  },
  {
    id: 'obsidian_crags',
    provinceName: 'Ashen Caldera',
    terrain: 'wastes',
    spire: 'throne_fire',
    attackerFactionId: 'khaz',
    defenderFactionId: 'abyss',
    attackerFormation: 'phalanx',
    defenderFormation: 'line',
    seed: 9404,
  },
  {
    id: 'sunken_sands',
    provinceName: 'Crimson Ziggurat',
    terrain: 'desert',
    spire: 'throne_blood',
    attackerFactionId: 'khem',
    defenderFactionId: 'brass',
    attackerFormation: 'line',
    defenderFormation: 'line',
    seed: 9505,
  },
  {
    id: 'world_root',
    provinceName: 'World-Root Glade',
    terrain: 'forest',
    spire: 'throne_verdant',
    attackerFactionId: 'thorn',
    defenderFactionId: 'chalice',
    attackerFormation: 'skirmish',
    defenderFormation: 'wedge',
    seed: 9606,
  },
];

const FULL_RESEARCH = Object.fromEntries([...PATH_LIST, ...SCHOOL_LIST].map((key) => [key, 5]));

function classifyUnit(u) {
  if (u.role === 'siege') return 'siege';
  if (u.role === 'cavalry' || u.role === 'flyer') return 'flank';
  if (u.weapon?.range > 0 || u.role === 'archer') return 'ranged';
  if (u.size >= 4) return 'vanguard';
  return 'front';
}

function buildFullMapHost(factionId, sideKey, formation) {
  const faction = FACTIONS_BY_ID[factionId] || Object.values(FACTIONS_BY_ID)[0];
  const rosterDefs = (faction.roster || []).map((id) => getUnitDef(id)).filter(Boolean);
  const cmdDefs = (faction.commanders || []).map((id) => getUnitDef(id)).filter(Boolean);

  const buckets = { vanguard: [], front: [], ranged: [], flank: [], siege: [] };
  for (const u of rosterDefs) {
    if (u.isCommander) continue;
    const cat = classifyUnit(u);
    if (buckets[cat]) buckets[cat].push(u);
    else buckets.front.push(u);
  }
  // Reinforce gaps in national rosters with mercenaries, not extra infantry.
  const reinforcements = {
    vanguard: faction.id === 'moloch' ? 'summon_pit_fiend' : 'ind_throne_colossus',
    flank: 'ind_knight',
    ranged: 'ind_archer',
    siege: sideKey === 'atk' ? 'valen_trebuchet' : 'khaz_siege_cannon',
  };
  for (const [role, id] of Object.entries(reinforcements)) {
    if (!buckets[role].length) buckets[role].push(getUnitDef(id));
  }
  const mages = cmdDefs.filter(c => c.role === 'mage' && c.paths);
  const leadCmd = cmdDefs.find(c => c.role === 'commander') || cmdDefs[0];

  const recChassisId = faction.recommendedPretender?.chassisId || 'titan';
  const chassis = PRETENDER_BY_ID[recChassisId];
  const pretenderDef = chassis?.unitId ? getUnitDef(chassis.unitId) : null;

  const unitsOverride = [];
  const push = (unitDef, count, extra = {}) => {
    if (!unitDef || count <= 0) return;
    unitsOverride.push({ unitId: unitDef.id, count, ...extra });
  };

  if (pretenderDef) {
    push(pretenderDef, 1, {
      isCommander: true,
      doctrine: 'balanced',
      gemBudget: 24,
      items: sideKey === 'atk'
        ? {
            hand1: 'soulslayer_blade',
            hand2: 'aegis_star_throne',
            head: 'crown_eternal_flame',
            body: 'armor_colossus',
            feet: 'stormstride_greaves',
            misc1: 'chalice_vitae',
            misc2: 'girdle_of_might',
          }
        : {
            hand1: 'world_breaker_axe',
            hand2: null,
            head: 'helm_abyssal_gaze',
            body: 'glacial_sovereign_plate',
            feet: 'obsidian_war_greaves',
            misc1: 'heart_of_moloch',
            misc2: 'eye_of_tempest',
          },
    });
  }
  const doctrines = ['evocation', 'summon', 'buff', 'balanced', 'control'];
  for (let i = 0; i < 24; i++) {
    const m = i < 18 ? mages[i % mages.length] : getUnitDef(i % 2 === 0 ? 'aethel_storm_caller' : 'ind_throne_archmage');
    push(m, 1, {
      isCommander: true,
      doctrine: doctrines[i % doctrines.length],
      gemBudget: 22,
      items: i < 4 ? { hand1: 'scepter_void', head: 'starlight_diadem', misc1: 'tome_high_arcana' } : undefined,
    });
  }
  for (let i = 0; i < 6; i++) {
    push(leadCmd, 1, {
      isCommander: true,
      doctrine: 'buff',
      gemBudget: 6,
      items: i % 2 === 0
        ? { hand1: 'flame_blade', hand2: 'frost_brand', head: 'iron_skullcap', body: 'dwarven_plate', feet: 'winged_sandals' }
        : { hand1: 'sunforged_greatsword', body: 'dragonscale_mail', misc1: 'girdle_of_might' },
    });
  }

  let remaining = MAX_ENTITIES_PER_SIDE - unitsOverride.length;

  const allocateBucket = (list, quota) => {
    if (!list.length || quota <= 0 || remaining <= 0) return;
    const actual = Math.min(quota, remaining);
    const perType = Math.max(1, Math.floor(actual / list.length));
    let left = actual;
    list.forEach((u, idx) => {
      const n = idx === list.length - 1 ? left : Math.min(left, perType);
      push(u, n);
      left -= n;
    });
    remaining -= actual;
  };

  allocateBucket(buckets.vanguard, 72);
  allocateBucket(buckets.flank, 152);
  allocateBucket(buckets.siege, 36);
  allocateBucket(buckets.ranged, 176);
  if (buckets.front.length) {
    allocateBucket(buckets.front, remaining);
  } else {
    allocateBucket(rosterDefs.filter((u) => !u.isCommander), remaining);
  }

  return {
    nationId: `debug_${sideKey}_${faction.id}`,
    nationName: faction.name,
    factionId: faction.id,
    color: faction.color,
    secondaryColor: faction.secondaryColor || '#d4b170',
    formation: formation || 'line',
    researchLevels: { ...FULL_RESEARCH },
    blessIds: (faction.recommendedPretender?.blessIds || []).slice(0, 4),
    dominionStrength: 6,
    unitsOverride,
  };
}

export function buildEpicDebugBattle(presetIndex = 0, seedOffset = 0) {
  const count = EPIC_DEBUG_PRESETS.length;
  const idx = ((presetIndex % count) + count) % count;
  const preset = EPIC_DEBUG_PRESETS[idx];
  const seed = preset.seed + (seedOffset || 0);

  const attackerSpec = buildFullMapHost(preset.attackerFactionId, 'atk', preset.attackerFormation);
  const defenderSpec = buildFullMapHost(preset.defenderFactionId, 'def', preset.defenderFormation);
  const gems = { F: 320, A: 320, W: 320, E: 320, S: 320, D: 320, N: 320, B: 320 };

  const replay = simulateBattle(
    attackerSpec,
    defenderSpec,
    {
      battleId: `debug_epic_${preset.id}_${seed}`,
      turn: 1,
      provinceId: 0,
      provinceName: preset.provinceName,
      terrain: preset.terrain,
      spire: preset.spire,
      attackerGemVault: { ...gems },
      defenderGemVault: { ...gems },
    },
    seed
  );

  replay.isDebugSandbox = true;
  replay.debugPresetIndex = idx;
  replay.debugPresetCount = count;
  return replay;
}
