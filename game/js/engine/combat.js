// Authentic Dominions 6 Tactical Combat Engine for Thrones of Ash
// Implements open-ended 2d6 DRN combat math, weapon-length Repel checks,
// Attack vs Defence + Shield Parry + Harassment penalties, AP/AN armor & exhaustion bypass,
// Ethereal/Glamour evasion, DRN Spell Penetration vs MR, Communions, Summons,
// Formations, Pretender Blesses, Faction Passives, Morale & Rout, and full replay frames.

import { SeededRNG } from '../rng.js';
import { MAGIC_PATHS, TERRAIN_TYPES } from '../data/constants.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { getUnitDef } from '../data/units.js';
import { SPELLS, SPELLS_BY_ID, ARTIFACTS_BY_ID, normalizeEquipmentItems } from '../data/spells.js';

const MAX_ROUNDS = 220;
export const MAX_ENTITIES_PER_SIDE = 840;
const MAX_SUMMONS_PER_SIDE = 140;
export const TILE_SIZE = 4;
export const TILES_W = 288;
export const TILES_H = 128;
export const SQUARE_CAPACITY = 6;
export const FIELD_W = TILES_W * TILE_SIZE;
export const FIELD_H = TILES_H * TILE_SIZE;
// Unit definitions and spells use the original distance unit (paces); preserve exact tile ranges.
const CELLS_PER_PACE = TILE_SIZE * (5 / 6);

// ---------------------------------------------------------------------------
// Public Odds Estimator (for Map Hover & Movement Arrow Badges)
// ---------------------------------------------------------------------------

function computeQuickPower(val) {
  if (typeof val === 'number') return val;
  if (!val || typeof val !== 'object') return 0;
  if (typeof val.power === 'number' && val.power > 0) return val.power;
  let total = 0;
  if (val.commanderUnitId) {
    const cd = getUnitDef(val.commanderUnitId);
    total += cd ? (cd.isPretender ? 260 : 45) : 35;
  }
  if (Array.isArray(val.squads)) {
    for (const sq of val.squads) {
      const ud = getUnitDef(sq.unitId);
      const unitPow = ud ? (ud.hp * 0.6 + ud.prot * 0.7 + ud.att * 0.8 + (ud.weapon?.dmg || 8) * 0.9) : 14;
      total += unitPow * (sq.count || 0);
    }
  }
  return Math.round(total);
}

export function estimateBattleOdds(attackerPowerOrArmy, defenderPowerOrSpec) {
  const atk = computeQuickPower(attackerPowerOrArmy);
  const def = computeQuickPower(defenderPowerOrSpec);
  if (def <= 0) {
    return { label: 'Unopposed', short: 'Free', color: '#78cf72', ratio: 9.9 };
  }
  const ratio = atk / Math.max(1, def);
  if (ratio >= 1.85) return { label: 'Decisive Victory', short: 'Favored', color: '#6dd169', ratio };
  if (ratio >= 1.25) return { label: 'Favorable', short: 'Likely', color: '#b4d468', ratio };
  if (ratio >= 0.85) return { label: 'Even Clash', short: 'Even', color: '#e3bd64', ratio };
  if (ratio >= 0.55) return { label: 'Risky Assault', short: 'Risky', color: '#e87e42', ratio };
  return { label: 'Perilous', short: 'Deadly', color: '#e04848', ratio };
}

// ---------------------------------------------------------------------------
// Helpers: Artifacts, Paths, Known Combat Spells, Traits, Resistances
// ---------------------------------------------------------------------------

function extractArtifactList(items) {
  const norm = normalizeEquipmentItems(items);
  return Object.values(norm).map((id) => ARTIFACTS_BY_ID[id]).filter(Boolean);
}

/**
 * Exact Dominions 6 Natural + Worn Armor Layering Formula:
 *   Total Prot = round(n + a - (n * a) / 40)
 */
export function combineNaturalAndArmorProt(naturalProt, armorProt) {
  const n = Math.max(0, Number(naturalProt) || 0);
  const a = Math.max(0, Number(armorProt) || 0);
  return Math.round(n + a - (n * a) / 40);
}

/**
 * Exact Dominions 6 Anatomical Hit Location + Size Reach:
 * Base weights: Torso 50%, Arms 20%, Legs 20%, Head 10%.
 * If attacker size >= defender size + 2: Head 20%, Legs 10% (Torso 50%, Arms 20%).
 * Reach check (melee only):
 *   Head  requires atkSize + weaponLength >= defSize
 *   Torso requires atkSize + weaponLength >= defSize - 1
 *   Arms  requires atkSize + weaponLength >= defSize - 2
 *   Legs  always reachable
 */
export function rollHitLocation(atkSize, weaponLength, defSize, rng, isRanged = false) {
  const reach = (atkSize || 2) + (weaponLength || 0);
  const tallBonus = !isRanged && (atkSize || 2) >= (defSize || 2) + 2;
  const zones = [
    { id: 'torso', w: 50, ok: isRanged || reach >= (defSize || 2) - 1 },
    { id: 'arms',  w: 20, ok: isRanged || reach >= (defSize || 2) - 2 },
    { id: 'legs',  w: tallBonus ? 10 : 20, ok: true },
    { id: 'head',  w: tallBonus ? 20 : 10, ok: isRanged || reach >= (defSize || 2) },
  ];
  let total = 0;
  for (const z of zones) {
    if (z.ok) total += z.w;
  }
  if (total <= 0) return 'legs';
  let roll = rng.next() * total;
  for (const z of zones) {
    if (!z.ok) continue;
    roll -= z.w;
    if (roll <= 0) return z.id;
  }
  return 'torso';
}

/**
 * Resolves a weapon's active damage type for this swing.
 * Dual-type weapons (weapon.types array) pick one type with equal chance per strike (Dom 6).
 */
export function resolveWeaponDamageType(weapon, rng) {
  if (Array.isArray(weapon?.types) && weapon.types.length > 0) {
    return weapon.types[rng.int(0, weapon.types.length - 1)];
  }
  return weapon?.type || 'slash';
}

/**
 * Exact Dominions 6 Ranged Precision & Discrete Tile-Scatter Formula:
 * - Precision > 10 doubles: score = prec <= 10 ? max(1, prec) : 10 + (prec - 10) * 2
 * - Precision >= 75: always direct hit (deviation = 0)
 * - Wild-shot variance: 2% score/3, 4% score/2
 * - Direct hit guaranteed when (score / 2 - 2) >= tileDistance
 * - Otherwise maxDev = floor((rand(0..score-1) + floor(tileDist * 1.25)) / score),
 *   deviation = rand(0..min(8, maxDev)), random-walked 1 Chebyshev step per deviation.
 */
export function computeDom6Scatter(atkTx, atkTy, tgtTx, tgtTy, effPrec, rng, tilesW = TILES_W, tilesH = TILES_H) {
  const tileDist = Math.hypot(tgtTx - atkTx, tgtTy - atkTy);
  if (effPrec >= 75 || tileDist <= 0.01) {
    return { tx: tgtTx, ty: tgtTy, deviation: 0, tileDist };
  }
  let score = effPrec <= 10 ? Math.max(1, Math.floor(effPrec)) : Math.floor(10 + (effPrec - 10) * 2);
  const wild = rng.next();
  if (wild < 0.02) score = Math.max(1, Math.floor(score / 3));
  else if (wild < 0.06) score = Math.max(1, Math.floor(score / 2));

  if (score / 2 - 2 >= tileDist) {
    return { tx: tgtTx, ty: tgtTy, deviation: 0, tileDist };
  }
  const jitter = rng.int(0, Math.max(0, score - 1));
  const maxDev = Math.floor((jitter + Math.floor(tileDist * 1.25)) / Math.max(1, score));
  const deviation = maxDev > 0 ? rng.int(0, Math.min(8, maxDev)) : 0;
  let tx = tgtTx;
  let ty = tgtTy;
  for (let s = 0; s < deviation; s++) {
    tx = clamp(tx + rng.int(-1, 1), 0, tilesW - 1);
    ty = clamp(ty + rng.int(-1, 1), 0, tilesH - 1);
  }
  return { tx, ty, deviation, tileDist };
}

function getLocationProtection(def, hitLoc) {
  const worn = hitLoc === 'head' ? def.headProt : def.bodyProt;
  const layered = combineNaturalAndArmorProt(def.naturalProt, worn);
  const bonusProt = def.prot - def.baseProt;
  return Math.max(0, layered + bonusProt - def.protPenalty);
}

function applyShieldBreakage(def, dmgRoll, dmgType, effects, round, logs, logCounterRef) {
  if (!def.shield || def.shield.magic) return false;
  const mult = dmgType === 'slash' ? 1.5 : dmgType === 'blunt' ? 1.25 : 1.0;
  const breakForce = dmgRoll * mult;
  const shProt = Math.max(4, def.shield.prot || 10);
  if (breakForce >= shProt * 4) {
    const shName = def.shield.name || 'Shield';
    def.shield = null;
    effects.push({ type: 'shield', x1: def.x, y1: def.y, x2: def.x, y2: def.y, text: 'SHATTER!' });
    if (logCounterRef && logCounterRef.count < 7) {
      logCounterRef.count++;
      logs.push({
        round,
        category: 'melee',
        text: `${def.name}'s ${shName} SHATTERS under the blow!`,
        detail: `BreakForce ${Math.round(breakForce)} >= 4×ShieldProt (${shProt * 4})`,
      });
    }
    return true;
  }
  if (breakForce >= shProt * 2.5 && def.shield.prot > 2) {
    def.shield.prot = Math.max(2, def.shield.prot - 2);
  }
  return false;
}

function getKnownCombatSpells(sideSpec) {
  const researchLevels = sideSpec.researchLevels || {};
  const faction = FACTIONS_BY_ID[sideSpec.factionId];
  const nationalSet = new Set(faction?.nationalSpells || []);
  const explicitSet = Array.isArray(sideSpec.knownSpellIds) ? new Set(sideSpec.knownSpellIds) : null;

  return SPELLS.filter((sp) => {
    if (sp.kind !== 'combat') return false;
    if (explicitSet && explicitSet.has(sp.id)) return true;
    if (sp.tier === 0) return true;
    if (nationalSet.has(sp.id) && sp.tier <= 2) return true;
    const lvl = researchLevels[sp.school] || 0;
    return lvl >= sp.tier;
  });
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Range, splash, accuracy and aura checks all measure paces; only positions
// and displacement are in cells, so they scale together on the larger grid.
function distanceSqInPaces(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return (dx * dx + dy * dy) * (1 / (CELLS_PER_PACE * CELLS_PER_PACE));
}

function dist2D(a, b) {
  return Math.sqrt(distanceSqInPaces(a, b));
}

function getElementalResistance(unit, dmgType) {
  if (!dmgType) return 0;
  if (dmgType === 'fire') {
    if (unit.traits.has('fire_immune') || (unit.fireRes || 0) >= 100) return 100;
    return clamp((unit.traits.has('fire_res') ? 55 : 0) + (unit.fireRes || 0), 0, 90);
  }
  if (dmgType === 'cold') {
    if (unit.traits.has('cold_immune') || (unit.coldRes || 0) >= 100) return 100;
    return clamp((unit.traits.has('cold_res') ? 55 : 0) + (unit.coldRes || 0), 0, 90);
  }
  if (dmgType === 'shock') {
    if (unit.traits.has('shock_immune') || (unit.shockRes || 0) >= 100) return 100;
    return clamp((unit.traits.has('shock_res') ? 55 : 0) + (unit.shockRes || 0), 0, 90);
  }
  if (dmgType === 'poison') {
    if (unit.traits.has('poison_immune') || (unit.poisonRes || 0) >= 100) return 100;
    return clamp((unit.traits.has('poison_res') ? 65 : 0) + (unit.poisonRes || 0), 0, 95);
  }
  return 0;
}

/**
 * Unified Dominions 6 Protection DRN roll used consistently by melee, ranged, and spells.
 * - Armor Negating (AN) ignores protection completely (protRoll = 0).
 * - Armor Piercing (AP) halves effective protection (-50%).
 * - Pierce damage cuts effective protection by -15% (combined with AP: -65%, i.e. 35% remaining).
 * - Exhausted defender (fatigue >= 50) rolling 2-3 on DRN suffers an armor-defeating strike (halves prot).
 * - Natural protection DRN still rolls even when effective armor reaches 0 (Dom6 rules).
 */
export function computeProtRoll(baseProt, drnProtTotal, { an = false, ap = false, pierce = false, defenderFatigue = 0 } = {}) {
  let effProt = Math.max(0, Math.floor(baseProt || 0));
  if (an) {
    return { effProt: 0, protRoll: 0 };
  }
  if (ap && pierce) {
    effProt = Math.floor(effProt * 0.35);
  } else if (ap) {
    effProt = Math.floor(effProt * 0.5);
  } else if (pierce) {
    effProt = Math.floor(effProt * 0.85);
  }
  if (defenderFatigue >= 50 && drnProtTotal <= 3 && effProt > 0) {
    effProt = Math.floor(effProt / 2);
  }
  const protRoll = effProt + drnProtTotal;
  return { effProt, protRoll };
}

/**
 * Applies fatigue immediately and triggers Dom6 unconsciousness at >= 100
 * right when incurred (not deferred past passive recovery).
 */
function applyFatigue(unit, amount, effects = null) {
  if (!unit || !unit.alive || amount <= 0) return;
  unit.fatigue += amount;
  if (unit.fatigue >= 100 && !unit.unconscious) {
    unit.unconscious = true;
    unit.koThisRound = true;
    if (effects) {
      effects.push({ type: 'hit', x1: unit.x, y1: unit.y, x2: unit.x, y2: unit.y, color: '#9ab4e8', text: 'KO!' });
    }
  }
}

function getBuffKeyForSpell(spell) {
  if (!spell) return null;
  switch (spell.id) {
    case 'arrow_fend': return 'arrow_fend';
    case 'fog_warriors': return 'fog_warriors';
    case 'liquid_body': return 'liquid_body';
    case 'mirror_image': return 'mirror_image';
    case 'antimagic': return 'antimagic';
    case 'frost_armor': return 'frost_armor';
    case 'divine_blessing': return 'bless';
    case 'wind_guide': return 'wind_guide';
    case 'quickness': return 'quickness';
    default:
      if (spell.effect === 'prot_buff') return 'prot_buff';
      if (spell.effect === 'att_buff') return 'att_buff';
      if (spell.effect === 'regen_buff') return 'regen_buff';
      if (spell.effect === 'fire_shield') return 'fire_shield';
      if (spell.effect === 'blood_vengeance') return 'blood_vengeance';
      return spell.id;
  }
}

// ---------------------------------------------------------------------------
// Combatant Instantiation & Bonus Application
// ---------------------------------------------------------------------------

function setUnitHeading(u, dx, dy) {
  const len = Math.hypot(dx, dy);
  if (len > 1e-4) {
    u.dirX = Math.round((dx / len) * 1000) / 1000;
    u.dirY = Math.round((dy / len) * 1000) / 1000;
  }
  if (dx > 0.001) u.facing = 1;
  else if (dx < -0.001) u.facing = -1;
}

function createCombatant(opts) {
  const {
    id,
    side,
    unitDef,
    headCount,
    armyId,
    squadIndex,
    squadKey,
    isCommander,
    subCommanderIndex = -1,
    currentHp,
    items,
    doctrine,
    customScript,
    gemBudget,
    sideSpec,
    opponentSpec,
    context,
    animSeed,
    isSummon = false,
    hasPretenderInBattle = false,
  } = opts;

  const faction = FACTIONS_BY_ID[sideSpec.factionId];
  const traits = new Set(unitDef.traits || []);
  const sacredSet = new Set(faction?.sacredUnitIds || []);
  const isSacred = Boolean(unitDef.isSacred || traits.has('sacred') || sacredSet.has(unitDef.id));
  const blessSet = new Set(sideSpec.blessIds || []);
  const blessEligible = Boolean(sideSpec.inFriendlyDominion || hasPretenderInBattle || unitDef.isPretender);
  const blessed = isSacred && blessSet.size > 0 && blessEligible;

  const artList = isCommander ? extractArtifactList(items) : [];
  const artifactHpBonus = artList.reduce((sum, art) => sum + (art?.bonuses?.hp || 0), 0);

  const unitMaxHp = unitDef.hp || 12;
  const scaledMaxHp = Math.round(unitMaxHp * headCount);
  const campaignMaxHp = scaledMaxHp + artifactHpBonus;
  const startHp = isCommander && typeof currentHp === 'number' && currentHp > 0
    ? Math.min(campaignMaxHp, currentHp)
    : campaignMaxHp;

  const weapon = {
    name: unitDef.weapon?.name || 'Iron Blade',
    dmg: unitDef.weapon?.dmg ?? 8,
    type: unitDef.weapon?.type || 'slash',
    types: Array.isArray(unitDef.weapon?.types) ? [...unitDef.weapon.types] : null,
    length: unitDef.weapon?.length ?? 2,
    range: unitDef.weapon?.range ?? 0,
    ammo: unitDef.weapon?.ammo ?? (unitDef.weapon?.range > 0 ? 12 : 0),
    precMod: unitDef.weapon?.precMod ?? 0,
    ap: Boolean(unitDef.weapon?.ap),
    an: Boolean(unitDef.weapon?.an),
    magic: Boolean(unitDef.weapon?.magic),
    aoe: unitDef.weapon?.aoe ?? 0,
    attacks: unitDef.weapon?.attacks ?? 1,
  };

  const shield = unitDef.shield ? { ...unitDef.shield } : null;
  const paths = { ...(unitDef.paths || {}) };

  // Dominions 6 Natural vs Worn Body/Head Protection Split
  const rawProt = unitDef.prot ?? 8;
  const isNaturalArmored = Boolean(unitDef.isPretender || unitDef.role === 'monster' || unitDef.role === 'flyer');
  let naturalProt = unitDef.naturalProt;
  let bodyProt = unitDef.bodyProt;
  let headProt = unitDef.headProt;
  if (naturalProt === undefined && bodyProt === undefined) {
    if (isNaturalArmored) {
      naturalProt = rawProt;
      bodyProt = 0;
      headProt = 0;
    } else if (traits.has('demon') || traits.has('undead')) {
      naturalProt = Math.min(8, Math.floor(rawProt * 0.45));
      // Solve n + a - n*a/40 ≈ rawProt so worn + natural matches unitDef.prot
      bodyProt = naturalProt < 40
        ? Math.max(0, Math.round(((rawProt - naturalProt) * 40) / (40 - naturalProt)))
        : 0;
      headProt = Math.max(0, bodyProt >= 14 ? bodyProt - 2 : bodyProt >= 8 ? bodyProt - 3 : Math.floor(bodyProt * 0.5));
    } else {
      naturalProt = 0;
      bodyProt = rawProt;
      headProt = Math.max(0, bodyProt >= 14 ? bodyProt - 2 : bodyProt >= 8 ? bodyProt - 3 : Math.floor(bodyProt * 0.5));
    }
  } else {
    naturalProt = naturalProt ?? 0;
    bodyProt = bodyProt ?? Math.max(0, rawProt - naturalProt);
    headProt = headProt ?? Math.max(0, bodyProt >= 14 ? bodyProt - 2 : Math.floor(bodyProt * 0.7));
  }
  const baseProt = combineNaturalAndArmorProt(naturalProt, bodyProt);

  const u = {
    id,
    side,
    unitId: unitDef.id,
    name: unitDef.name,
    spriteArchetype: unitDef.spriteArchetype || 'knight',
    role: unitDef.role || 'infantry',
    isCommander: Boolean(isCommander),
    subCommanderIndex,
    isPretender: Boolean(unitDef.isPretender),
    isSummon,
    armyId: armyId || null,
    squadIndex: squadIndex ?? -1,
    squadKey: squadKey || `${side}_${armyId || 'gar'}_${isCommander ? `cmd_${id}` : `${unitDef.id}_${squadIndex ?? 0}`}`,
    headCount,
    unitBaseMaxHp: unitMaxHp,
    tx: -1,
    ty: -1,
    sectorIndex: -1,
    sectorSlot: -1,
    previousTile: -1,
    finalFrame: null,
    x: 0,
    y: 0,
    hp: startHp,
    maxHp: campaignMaxHp,
    campaignMaxHp,
    tempBattleHpBonus: 0,
    preferredHeat: faction?.preferredHeat ?? 0,
    naturalProt,
    bodyProt,
    headProt,
    baseProt,
    prot: baseProt,
    protPenalty: 0,
    mr: unitDef.mr ?? 10,
    morale: unitDef.morale ?? 10,
    str: unitDef.str ?? 10,
    att: unitDef.att ?? 10,
    def: unitDef.def ?? 10,
    prec: unitDef.prec ?? 10,
    enc: unitDef.enc ?? 2,
    size: unitDef.size ?? 2,
    ap: unitDef.ap ?? 11,
    fatigue: 0,
    ammo: weapon.ammo,
    weapon,
    offhandWeapon: null,
    shield,
    paths,
    hasMagic: false,
    traits,
    blessed,
    routing: false,
    fled: false,
    alive: true,
    unconscious: false,
    koThisRound: false,
    facing: side === 'attacker' ? 1 : -1,
    dirX: side === 'attacker' ? 1 : -1,
    dirY: 0,
    action: 'idle',
    animSeed,

    // Active non-stacking buffs & secondary protections
    activeBuffs: new Set(),
    buffValues: {},
    arrowFend: false,
    liquidBody: false,
    fogWarriors: false,
    fearImmune: Boolean(unitDef.isPretender || traits.has('mindless') || (unitDef.morale ?? 10) >= 40),
    stunTurns: 0,

    // Tactical runtime modifiers
    formation: sideSpec.formation || 'line',
    regenPct: traits.has('regen') ? 10 : 0,
    fireRes: 0,
    coldRes: 0,
    shockRes: 0,
    poisonRes: 0,
    solarWeapons: false,
    etherealWard: 0,
    bloodReflect: 0,
    frostWard: false,
    fireShieldPower: 0,
    halfFatigue: false,
    berserkActive: false,
    webTurns: 0,
    webImmuneTurns: 0,
    chillPenalty: 0,
    inCommunion: false,
    communionRole: null, // 'master' | 'slave'
    communionBoost: 0,
    penBonus: 0,
    spellDmgMult: 1.0,
    shockSpellDmgMult: 1.0,
    vsUndeadDemonMult: 1.0,
    ambushBonus: false,
    aoeDmgMult: sideSpec.formation === 'skirmish' ? 0.6 : 1.0,
    attacksTakenThisRound: 0,
    repelUsesThisRound: 0,
    roundStartHp: startHp,

    // Spellcasting config
    doctrine: doctrine || 'balanced',
    customScript: Array.isArray(customScript) ? customScript.slice(0, 5) : [],
    gemBudgetRemaining: typeof gemBudget === 'number' ? gemBudget : 3,

    // Stats for MVP
    damageDealt: 0,
    kills: 0,
  };

  // --- 1. Pretender Bless Effects (Sacred units) ---
  if (blessed) {
    u.activeBuffs.add('bless');
    if (blessSet.has('solar_weapons')) {
      u.solarWeapons = true;
      u.weapon.magic = true;
    }
    if (blessSet.has('fortitude')) {
      u.prot += 4;
      u.str += 2;
    }
    if (blessSet.has('swiftness')) {
      u.att += 3;
      u.def += 3;
      u.ap += 4;
    }
    if (blessSet.has('regeneration')) {
      u.regenPct += 10;
    }
    if (blessSet.has('undying')) {
      const hpAdd = 6 * headCount;
      u.maxHp += hpAdd;
      u.hp += hpAdd;
      u.tempBattleHpBonus += hpAdd;
      u.morale += 4;
      u.traits.add('fear');
    }
    if (blessSet.has('ethereal_ward')) {
      u.mr += 4;
      u.etherealWard = Math.max(u.etherealWard, 0.4);
    }
    if (blessSet.has('blood_surge')) {
      u.str += 3;
      u.att += 2;
      u.bloodReflect = Math.max(u.bloodReflect, 0.3);
    }
    if (blessSet.has('frost_ward')) {
      u.def += 3;
      u.traits.add('cold_immune');
      u.traits.add('cold_res');
      u.coldRes = Math.max(u.coldRes, 100);
      u.frostWard = true;
    }
  }

  // --- 2. Throne Global Bless ---
  const gb = sideSpec.globalBless || {};
  if (gb.attack) u.att += gb.attack;
  if (gb.defense) u.def += gb.defense;
  if (gb.prot) u.prot += gb.prot;
  if (gb.strength) u.str += gb.strength;
  if (gb.hp) {
    const add = gb.hp * headCount;
    u.maxHp += add;
    u.hp += add;
    u.tempBattleHpBonus += add;
  }
  // Sacred-only Throne blessings (e.g., Crimson Ziggurat) apply ONLY to blessed/sacred troops in friendly Dominion / with Pretender
  if (blessed) {
    if (gb.sacredStrength) u.str += gb.sacredStrength;
    if (gb.sacredHp) {
      const add = gb.sacredHp * headCount;
      u.maxHp += add;
      u.hp += add;
      u.tempBattleHpBonus += add;
    }
  }
  if (gb.mr) u.mr += gb.mr;
  if (gb.morale && u.morale < 40) u.morale += gb.morale;
  if (gb.regen) u.regenPct += gb.regen;
  if (gb.fireRes) u.fireRes += gb.fireRes;
  if (gb.coldRes) u.coldRes += gb.coldRes;
  if (gb.fear) u.traits.add('fear');

  // --- 3. Active Global Enchantments ---
  const globals = new Set(sideSpec.activeGlobals || []);
  const worldGlobals = new Set(context.activeGlobalIds || []);
  if (globals.has('eternal_pyre') || globals.has('global_fire_shield') || worldGlobals.has('eternal_pyre')) {
    if (globals.has('eternal_pyre') || globals.has('global_fire_shield')) {
      u.fireShieldPower = Math.max(u.fireShieldPower, 6);
    }
  }
  if (globals.has('mother_oak') || globals.has('global_growth')) {
    u.regenPct += 5;
  }
  if (globals.has('grip_of_winter') || worldGlobals.has('grip_of_winter')) {
    if (!u.traits.has('cold_immune') && !u.traits.has('cold_res') && sideSpec.factionId !== 'nifl') {
      u.chillPenalty = Math.max(u.chillPenalty, 1);
    }
  }

  // --- 4. Faction Passives (ALL 16 factions wired in combat) ---
  switch (sideSpec.factionId) {
    case 'valen':
      u.prot += 1;
      if (u.morale < 40) u.morale += 1;
      break;
    case 'shroud':
      // Undead synergy: necromantic coherence grants undead +1 Att, +1 Prot, and fearless resilience
      if (u.traits.has('undead')) {
        u.att += 1;
        u.prot += 1;
        u.fearImmune = true;
      }
      break;
    case 'moloch':
      u.spellDmgMult = 1.2;
      if (u.weapon.type === 'fire' || u.traits.has('demon')) {
        u.weapon.dmg += 2;
      }
      break;
    case 'thorn':
      if (context.terrain === 'forest') {
        u.att += 2;
        u.def += 2;
      }
      if (sideSpec.inFriendlyDominion || context.terrain === 'forest') {
        u.regenPct += 5;
      }
      break;
    case 'solis':
      // Solar fanatics: immune to fear, sacred fire aura & anti-undead/demon zeal
      u.fearImmune = true;
      u.fireShieldPower = Math.max(u.fireShieldPower, isSacred ? 6 : 3);
      if (isSacred) {
        u.vsUndeadDemonMult = 1.25;
        if (u.morale < 40) u.morale += 3;
      }
      break;
    case 'khaz':
      u.prot += 2;
      break;
    case 'abyss':
      u.mr += 2;
      break;
    case 'nifl':
      // Jotun true Cold Immunity & berserk fury
      u.traits.add('cold_immune');
      u.traits.add('cold_res');
      u.coldRes = Math.max(u.coldRes, 100);
      if (!u.traits.has('mindless') && u.weapon.range === 0 && u.role !== 'mage') {
        u.traits.add('berserk');
      }
      if ((context.coldShift || 0) < 0 || (sideSpec.scales?.heat || 0) < 0 || context.terrain === 'tundra') {
        u.att += 2;
      }
      break;
    case 'khem':
      if (u.traits.has('undead')) {
        u.traits.add('mindless');
        u.morale = 50;
        u.fearImmune = true;
        u.halfFatigue = true;
      }
      break;
    case 'krag':
      // Trollish regeneration across warband (+5% baseline, +10% if already regen)
      u.regenPct += u.traits.has('regen') ? 5 : 5;
      break;
    case 'vael':
      // Glamour mist defense & precision
      if (u.traits.has('glamour') || isSacred || u.role === 'mage') {
        u.traits.add('glamour');
        u.def += 2;
        u.prec += 2;
      } else {
        u.etherealWard = Math.max(u.etherealWard, 0.25);
      }
      break;
    case 'blight':
      u.traits.add('poison_res');
      u.poisonRes += 25;
      break;
    case 'aethel':
      // Shock mastery & windborne speed
      u.shockRes += 35;
      u.shockSpellDmgMult = 1.2;
      u.ap += 2;
      break;
    case 'brass':
      if (u.traits.has('mindless')) {
        u.halfFatigue = true;
        u.morale = 50;
        u.fearImmune = true;
      }
      if (u.weapon.range > 0 && (u.spriteArchetype === 'musketeer' || u.role === 'siege' || u.role === 'archer')) {
        u.weapon.ap = true;
      }
      break;
    case 'chalice':
      // Crimson bloodline life drain on vampires and noble elites
      if (u.spriteArchetype === 'vampire' || isSacred || u.isCommander) {
        u.traits.add('life_drain');
      }
      break;
    case 'xibalba':
      // Obsidian venom & jungle ambush mastery
      if (u.traits.has('stealth') || u.unitId === 'xibalba_jaguar_warrior' || u.unitId === 'xibalba_jaguar_chief') {
        u.prec += 2;
        u.ambushBonus = true;
      }
      if (u.weapon.type === 'poison') {
        u.weapon.dmg += 2;
      }
      break;
    default:
      break;
  }

  // Opponent battlefield passives (Abyssal dread, Blightmoor poison miasma aura)
  if (opponentSpec.factionId === 'abyss' && !u.traits.has('mindless') && !u.fearImmune && u.morale < 40) {
    u.morale = Math.max(5, u.morale - 1);
  }
  if (opponentSpec.factionId === 'blight' && !u.traits.has('poison_res')) {
    u.protPenalty += 2;
    u.blightPoisonAura = true;
  }

  // --- 5. Terrain, Fortification & Guard Stance ---
  if (side === 'defender') {
    const tDef = TERRAIN_TYPES[context.terrain];
    if (tDef?.defenseBonus) u.def += tDef.defenseBonus;
    if (context.defenderFortBonus) {
      u.def += Math.min(2, context.defenderFortBonus);
      u.prot += Math.min(2, context.defenderFortBonus);
    }
  }
  if (sideSpec.guardStance) {
    u.def += 1;
  }
  if (sideSpec.formation === 'phalanx') {
    u.def += 1;
  } else if (sideSpec.formation === 'skirmish') {
    u.ap += 2;
  }

  // Scales magic/drain adjustments
  const magicScale = sideSpec.scales?.magic || 0;
  if (magicScale < 0) {
    u.mr += Math.abs(magicScale);
  }

  // --- 6. Dominions 6 7-Slot Commander Equipment (weapons, off-hand dual wield, shields, head/body armor & encumbrance) ---
  if (isCommander) {
    const eqSlots = normalizeEquipmentItems(items);
    const applyWeaponStats = (ws, isOffhand = false) => {
      const built = {
        name: ws.name || 'Forged Weapon',
        dmg: ws.dmg ?? 10,
        type: ws.type || 'slash',
        types: Array.isArray(ws.types) ? [...ws.types] : null,
        length: ws.length ?? 2,
        range: ws.range ?? 0,
        ammo: ws.ammo ?? (ws.range > 0 ? 12 : 0),
        precMod: ws.precMod ?? 0,
        ap: Boolean(ws.ap),
        an: Boolean(ws.an),
        magic: ws.magic !== false,
        aoe: ws.aoe ?? 0,
        attacks: ws.attacks ?? 1,
      };
      if (isOffhand) {
        u.offhandWeapon = built;
      } else {
        u.weapon = built;
        u.ammo = built.ammo;
      }
    };

    for (const [slotKey, artId] of Object.entries(eqSlots)) {
      if (!artId) continue;
      const art = ARTIFACTS_BY_ID[artId];
      if (!art) continue;
      const b = art.bonuses || {};
      if (b.att) u.att += b.att;
      if (b.def) u.def += b.def;
      if (b.prot) u.prot += b.prot;
      if (b.str) u.str += b.str;
      if (b.mr) u.mr += b.mr;
      if (b.morale && u.morale < 40) u.morale += b.morale;
      if (b.prec) u.prec += b.prec;
      if (b.ap) u.ap += b.ap;
      if (b.regen) u.regenPct += b.regen;
      if (b.fireRes) u.fireRes += b.fireRes;
      if (b.coldRes) u.coldRes += b.coldRes;
      if (b.shockRes) u.shockRes += b.shockRes;
      if (b.poisonRes) u.poisonRes += b.poisonRes;
      if (b.penBonus) u.penBonus += b.penBonus;
      if (b.flying) u.traits.add('flying');
      if (b.fear) u.traits.add('fear');
      if (b.awe) u.traits.add('awe');
      if (b.arrowFend) u.arrowFend = true;
      if (b.fireShield) u.fireShieldPower = Math.max(u.fireShieldPower, b.fireShield);
      if (b.pathBoost) {
        for (const [p, lvl] of Object.entries(b.pathBoost)) {
          u.paths[p] = (u.paths[p] || 0) + lvl;
        }
      }

      // Real Dominions 6 weapon/off-hand/shield/armor equipment replacements & layering
      if (art.weaponStats) {
        if (slotKey === 'hand2') {
          applyWeaponStats(art.weaponStats, true);
          u.shield = null; // Dual-wielding occupies off-hand
        } else {
          applyWeaponStats(art.weaponStats, false);
          if (art.slot === 'two_hand') u.shield = null;
        }
      }
      if (art.shieldStats && slotKey === 'hand2') {
        u.shield = {
          name: art.shieldStats.name || art.name,
          parry: art.shieldStats.parry ?? 4,
          prot: art.shieldStats.prot ?? 14,
          enc: art.shieldStats.enc ?? 1,
          magic: art.shieldStats.magic !== false,
        };
        if (art.shieldStats.enc) u.enc = Math.max(1, u.enc + art.shieldStats.enc);
      }
      if (art.armorStats) {
        const a = art.armorStats;
        const oldBase = combineNaturalAndArmorProt(u.naturalProt, u.bodyProt);
        if (a.bodyProt) u.bodyProt = Math.max(u.bodyProt, a.bodyProt);
        if (a.headProt) u.headProt = Math.max(u.headProt, a.headProt);
        const newBase = combineNaturalAndArmorProt(u.naturalProt, u.bodyProt);
        if (newBase !== oldBase) {
          u.prot += (newBase - oldBase);
          u.baseProt = newBase;
        }
        if (a.enc) u.enc = Math.max(1, u.enc + a.enc);
        if (a.defPenalty) u.def = Math.max(1, u.def - a.defPenalty);
      }

      // Special artifact secondary effects
      if (art.id === 'glacial_sovereign_plate' || art.id === 'glacial_plate') {
        u.frostWard = true;
        u.traits.add('cold_immune');
        u.traits.add('cold_res');
        u.coldRes = Math.max(u.coldRes, 100);
      }
      if (art.id === 'scepter_void' || art.id === 'tome_high_arcana') {
        u.penBonus += 2;
      }
    }
  }

  // Ensure multi-soldier grouped units keep proportional offensive throughput
  if (headCount > 1) {
    u.att += Math.min(2, headCount - 1);
    u.weapon.attacks = Math.min(3, (u.weapon.attacks || 1) + (headCount >= 3 ? 1 : 0));
    u.str += Math.min(3, Math.floor(headCount * 0.8));
  }

  u.hasMagic = Object.keys(u.paths).length > 0;
  u.move = unitDef.move ?? u.ap;
  u.backline = u.role === 'mage' || u.role === 'archer' || u.role === 'siege';
  return u;
}

// One authoritative grid for deployment, marching, retreats and conjurations.
// Slot offsets never reach a square's boundary; even the densest file is distinct.
const SLOTS = [
  [],
  [0, 0],
  [-0.82, -0.74, 0.82, 0.74],
  [-0.88, -0.78, 0.88, -0.66, 0, 0.86],
  [-0.96, -0.94, 0.94, -0.84, -0.94, 0.84, 0.96, 0.94],
  [-1.08, -0.96, 0, -1.04, 1.08, -0.96, -0.72, 0.86, 0.72, 0.96],
  [-1.08, -0.96, 0, -1.06, 1.08, -0.96, -1.08, 0.96, 0, 1.06, 1.08, 0.96],
];

function syncUnitWorldPos(u, tileOcc, slot) {
  const offsets = SLOTS[tileOcc.length];
  u.x = (u.tx + .5) * TILE_SIZE + offsets[2 * slot];
  u.y = (u.ty + .5) * TILE_SIZE + offsets[2 * slot + 1];
}

function syncTile(tileOcc) {
  for (let i = 0; i < tileOcc.length; i++) syncUnitWorldPos(tileOcc[i], tileOcc, i);
}

const SECTOR_TILES = 8;
const SECTOR_W = TILES_W / SECTOR_TILES;
const SECTOR_SIZE = TILE_SIZE * SECTOR_TILES;
const DIRECTIONS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const STEP_OFFSETS = [0, 1, -1, 2, -2];
const enemySide = side => side === 'attacker' ? 'defender' : 'attacker';

class Battlefield {
  constructor() {
    this.tileGrid = Array.from({ length: TILES_W * TILES_H }, () => []);
    this.used = new Uint8Array(this.tileGrid.length);
    this.sectors = { attacker: [], defender: [] };
    this.occupied = { attacker: [], defender: [] };
  }

  canEnterTile(u, tx, ty, size = u.size) {
    if (!Number.isInteger(tx) || !Number.isInteger(ty) || tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return false;
    const key = ty * TILES_W + tx;
    const occ = this.tileGrid[key];
    return !occ.length || (occ[0].side === u.side && this.used[key] + size <= SQUARE_CAPACITY);
  }

  // Keeping sector membership separate avoids re-indexing within a sector.
  changeSector(u, next) {
    if (u.sectorIndex === next) return;
    const buckets = this.sectors[u.side], active = this.occupied[u.side];
    if (u.sectorIndex >= 0) {
      const old = buckets[u.sectorIndex];
      const last = old.units.pop();
      if (last !== u) {
        old.units[u.sectorSlot] = last;
        last.sectorSlot = u.sectorSlot;
      }
      if (!old.units.length) active.splice(active.indexOf(old), 1);
    }
    u.sectorIndex = next;
    if (next < 0) return;
    const bucket = buckets[next] ??= {
      x: (next % SECTOR_W + .5) * SECTOR_SIZE,
      y: (Math.floor(next / SECTOR_W) + .5) * SECTOR_SIZE,
      units: [],
    };
    if (!bucket.units.length) active.push(bucket);
    u.sectorSlot = bucket.units.push(u) - 1;
  }

  leaveTile(u) {
    const key = u.ty * TILES_W + u.tx;
    const occ = this.tileGrid[key];
    occ.splice(occ.indexOf(u), 1);
    this.used[key] -= Math.min(u.size, SQUARE_CAPACITY);
    syncTile(occ);
    u.previousTile = key;
  }

  remove(u, fled = false) {
    if (fled) u.fled = true;
    else u.alive = false;
    this.leaveTile(u);
    this.changeSector(u, -1);
  }

  tryEnter(u, tx, ty) {
    if (!this.canEnterTile(u, tx, ty)) return false;
    if (u.tx >= 0) this.leaveTile(u);
    u.tx = tx;
    u.ty = ty;
    const key = ty * TILES_W + tx;
    this.tileGrid[key].push(u);
    this.used[key] += Math.min(u.size, SQUARE_CAPACITY);
    syncTile(this.tileGrid[key]);
    this.changeSector(u, Math.floor(ty / SECTOR_TILES) * SECTOR_W + Math.floor(tx / SECTOR_TILES));
    return true;
  }

  findNearestFreeTile(caster, baseTx, baseTy, unitSize) {
    const x = clamp(baseTx, 0, TILES_W - 1), y = clamp(baseTy, 0, TILES_H - 1);
    for (let r = 0; r < Math.max(TILES_W, TILES_H); r++) {
      for (let dy = -r; dy <= r; dy++) {
        const step = Math.abs(dy) === r ? 1 : 2 * r;
        for (let dx = -r; dx <= r; dx += step) {
          if (this.canEnterTile(caster, x + dx, y + dy, unitSize)) return [x + dx, y + dy];
        }
      }
    }
    throw Error('No free tactical square');
  }

  placeOnFreeTile(u, desiredTx, desiredTy, caster = u) {
    const [tx, ty] = this.findNearestFreeTile(caster, desiredTx, desiredTy, u.size);
    this.tryEnter(u, tx, ty);
  }

  findNearestEnemy(u, backlineOnly = false, laneWeight = 1) {
    const buckets = this.occupied[enemySide(u.side)];
    let target = null, best = Infinity;
    // Start at the closest sector so the distance bound prunes distant ranks.
    let first = 0, closest = Infinity;
    for (let i = 0; i < buckets.length; i++) {
      const dx = buckets[i].x - u.x, dy = buckets[i].y - u.y;
      const d = dx * dx + dy * dy * laneWeight;
      if (d < closest) { first = i; closest = d; }
    }
    for (let i = 0; i < buckets.length; i++) {
      const bucket = buckets[i === 0 ? first : i === first ? 0 : i];
      const dx = Math.max(0, Math.abs(bucket.x - u.x) - SECTOR_SIZE / 2);
      const dy = Math.max(0, Math.abs(bucket.y - u.y) - SECTOR_SIZE / 2);
      if (dx * dx + dy * dy * laneWeight >= best) continue;
      for (const e of bucket.units) {
        if (e.routing || (backlineOnly && !e.backline)) continue;
        const x = e.x - u.x, y = e.y - u.y;
        const d = x * x + y * y * laneWeight;
        if (d < best) { best = d; target = e; }
      }
    }
    return target;
  }

  inRadius(center, side, paces, includeRouting = false, result = []) {
    const radius = paces * CELLS_PER_PACE, r2 = radius * radius;
    result.length = 0;
    for (const bucket of this.occupied[side]) {
      if (Math.abs(bucket.x - center.x) > radius + SECTOR_SIZE / 2 ||
          Math.abs(bucket.y - center.y) > radius + SECTOR_SIZE / 2) continue;
      for (const e of bucket.units) {
        if (!includeRouting && e.routing) continue;
        const dx = e.x - center.x, dy = e.y - center.y;
        if (dx * dx + dy * dy <= r2) result.push(e);
      }
    }
    return result;
  }

  adjacentEnemy(u) {
    let target = null, best = Infinity;
    for (let ty = Math.max(0, u.ty - 1); ty <= Math.min(TILES_H - 1, u.ty + 1); ty++) {
      for (let tx = Math.max(0, u.tx - 1); tx <= Math.min(TILES_W - 1, u.tx + 1); tx++) {
        const occ = this.tileGrid[ty * TILES_W + tx];
        if (!occ.length || occ[0].side === u.side) continue;
        for (const e of occ) {
          if (e.routing) continue;
          const d = distanceSqInPaces(u, e);
          if (d < best) { best = d; target = e; }
        }
      }
    }
    return target;
  }

  advance(u, targetX, targetY, rangeSq = 0, target = null) {
    // Authentic Dominions 6 marching cadence:
    // Heavy infantry (AP 8-10) = 1 tile/round, Standard/Swift infantry (AP 11-16) = 2 tiles/round,
    // Cavalry (AP 17-22) = 3 tiles/round, Swift flyers/hasted (AP 23+) = 4 tiles/round.
    const steps = clamp(Math.floor((u.move + 1) / 6), 1, 4);
    for (let step = 0; step < steps; step++) {
      const dx = targetX - u.tx, dy = u.routing ? 0 : targetY - u.ty;
      if (u.routing) {
        if (!dx) break;
      } else if (Math.max(Math.abs(dx), Math.abs(dy)) <= 1 ||
          (rangeSq && distanceSqInPaces(u, target) <= rangeSq) || this.adjacentEnemy(u)) break;
      const heading = Math.atan2(dy, dx) * (4 / Math.PI);
      const direct = Math.round(heading);
      const turn = heading === direct ? ((u.animSeed & 1) ? 1 : -1) : Math.sign(heading - direct);
      let moved = false;
      for (const offset of STEP_OFFSETS) {
        const dir = DIRECTIONS[(direct + offset * turn) & 7];
        const tx = u.tx + dir[0], ty = u.ty + dir[1];
        if (offset && ty * TILES_W + tx === u.previousTile) continue;
        if (!this.tryEnter(u, tx, ty)) continue;
        moved = true;
        setUnitHeading(u, dir[0], dir[1]);
        u.action = 'walk';
        break;
      }
      if (!moved) break;
    }
  }

  retreat(u) {
    const edge = u.side === 'attacker' ? 0 : TILES_W - 1;
    setUnitHeading(u, edge ? 1 : -1, 0);
    this.advance(u, edge, u.ty);
    if (u.tx === edge) this.remove(u, true);
  }
}

// ---------------------------------------------------------------------------
// Formation Deployment Layout (mirrored around the central valley)
// ---------------------------------------------------------------------------

function deploySide(field, combatants, side, formation, hostSize) {
  const isAtk = side === 'attacker';

  const front = [];
  const flank = [];
  const vanguard = [];
  const ranged = [];
  const siege = [];
  const casters = [];

  for (const u of combatants) {
    if (u.side !== side) continue;
    if ((u.isPretender && u.weapon.range === 0 && u.hp >= 180) ||
        (u.role === 'monster' && u.size >= 4 && !u.weapon.range)) {
      vanguard.push(u);
    } else if (u.role === 'mage' || (u.isCommander && u.hasMagic && u.weapon.range > 0)) {
      casters.push(u);
    } else if (u.role === 'siege') {
      siege.push(u);
    } else if (u.role === 'flyer' || u.role === 'cavalry') {
      flank.push(u);
    } else if (u.role === 'archer' || (u.weapon.range > 0 && !u.isCommander)) {
      ranged.push(u);
    } else if (u.isCommander) {
      casters.push(u);
    } else {
      front.push(u);
    }
  }

  // Longer weapons lead the infantry behind the monster vanguard.
  front.sort((a, b) => (b.weapon.length || 0) - (a.weapon.length || 0));

  const midY = (TILES_H - 1) / 2;
  const guard = formation === 'guard_cmd';
  const dense = formation === 'phalanx';
  const loose = formation === 'skirmish';
  // Small hosts begin partway through the march, not in a miniature arena.
  // Calibrated for steady 1-3 tile/round Dom 6 marching across the 288×128 plain.
  const scale = clamp((hostSize - 80) / 620, 0, 1);
  const marchers = front.length ? front : vanguard;
  const stride = marchers.length ? clamp(Math.floor((marchers[0].move + 1) / 6), 1, 3) : 2;
  const approach = Math.round((1 - scale) * (24 - stride * 3));
  const frontX = 118 + approach - (guard ? 3 : 0);
  const files = flank.length ? Math.round(26 + 28 * scale) : Math.round(38 + 38 * scale);
  const denseW = Math.round(20 + 22 * scale);
  const looseW = Math.round(18 + 20 * scale);

  const deploy = (list, x, center, width, perTile, pitch = 1, gap = 1) => {
    if (!list.length) return;
    const squares = [];
    let load = 0, square;
    for (const u of list) {
      if (!square || square.length === perTile || load + u.size > SQUARE_CAPACITY) {
        square = [];
        squares.push(square);
        load = 0;
      }
      square.push(u);
      load += u.size;
    }
    const ranks = Math.ceil(squares.length / width);
    const wedge = formation === 'wedge' && (list === front || list === vanguard);
    let next = 0;
    for (let rank = 0; rank < ranks; rank++) {
      const rows = Math.ceil((squares.length - next) / (ranks - rank));
      const lanes = Math.floor((rows - 1) / 6);
      for (let row = 0; row < rows; row++) {
        const offset = (row - (rows - 1) / 2) * pitch + Math.floor(row / 6) - lanes / 2;
        const ty = Math.round(center + offset);
        const tx = Math.max(1, x - rank * gap - (wedge ? Math.round(Math.abs(offset) * .4) : 0));
        for (const u of squares[next++]) field.placeOnFreeTile(u, isAtk ? tx : TILES_W - 1 - tx, ty);
      }
    }
  };
  deploy(vanguard, frontX, midY, Math.round(18 + 18 * scale), 1, 1.25, 1);
  deploy(front, frontX - (vanguard.length ? 3 : 0), midY, dense ? denseW : loose ? looseW : files,
    loose ? 1 : 3, loose ? 1.3 : 1, loose ? 2 : 1);
  const station = (epic, small) => Math.round(epic * scale + (frontX - small) * (1 - scale));
  deploy(ranged, station(96, 8), midY, Math.round(24 + 24 * scale), loose ? 1 : 3, 1.15, 1);
  deploy(siege, station(76, 14), midY, Math.round(18 + 16 * scale), 1, 1.6, 1);
  deploy(casters, guard ? station(100, 6) : station(62, 11), midY, Math.round(19 + 16 * scale), 1, 1.4, 1);
  for (let wing = 0; wing < 2; wing++) {
    const riders = flank.filter((_, idx) => idx % 2 === wing);
    const wingY = midY + (wing ? 1 : -1) * (11 + 32 * scale);
    deploy(riders, frontX - 2, wingY, Math.round(11 + 12 * scale), 2, 1, 1);
  }
}

// ---------------------------------------------------------------------------
// Roster Materialization (with Smooth Entity Cap for Massive Armies)
// ---------------------------------------------------------------------------

function buildSideUnits(sideSpec, opponentSpec, side, context, rng, idPrefix) {
  const rawEntries = []; // { unitDef, count, isCommander, subCommanderIndex, armyId, squadIndex, currentHp, items, doctrine, customScript, gemBudget }

  if (Array.isArray(sideSpec.unitsOverride) && sideSpec.unitsOverride.length > 0) {
    sideSpec.unitsOverride.forEach((entry, idx) => {
      const ud = getUnitDef(entry?.unitId);
      const count = Math.round(entry?.count);
      if (!ud || !Number.isFinite(count) || count <= 0) return;
      rawEntries.push({
        unitDef: ud,
        count,
        isCommander: Boolean(entry.isCommander || ud.isCommander),
        subCommanderIndex: -1,
        armyId: entry.armyId || null,
        squadIndex: idx,
        currentHp: entry.currentHp,
        items: entry.items || entry.artifacts,
        doctrine: entry.doctrine,
        customScript: entry.customScript,
        gemBudget: entry.gemBudget,
      });
    });
  } else if (Array.isArray(sideSpec.armies)) {
    for (const army of sideSpec.armies) {
      if (!army) continue;
      if (army.commanderUnitId) {
        const cd = getUnitDef(army.commanderUnitId);
        if (cd) {
          rawEntries.push({
            unitDef: cd,
            count: 1,
            isCommander: true,
            subCommanderIndex: -1,
            armyId: army.id,
            squadIndex: -1,
            currentHp: army.commanderHp,
            items: army.items,
            doctrine: army.doctrine,
            customScript: army.customScript,
            gemBudget: army.gemBudget,
          });
        }
      }
      // Support War Host sub-commanders (merged mages/officers marching in one unified host)
      if (Array.isArray(army.subCommanders)) {
        army.subCommanders.forEach((sub, subIdx) => {
          if (!sub || !sub.unitId) return;
          const scd = getUnitDef(sub.unitId);
          if (!scd) return;
          rawEntries.push({
            unitDef: scd,
            count: 1,
            isCommander: true,
            subCommanderIndex: subIdx,
            armyId: army.id,
            squadIndex: -1,
            currentHp: sub.hp,
            items: sub.items,
            doctrine: sub.doctrine || army.doctrine,
            customScript: sub.customScript || army.customScript,
            gemBudget: sub.gemBudget ?? army.gemBudget,
          });
        });
      }
      if (Array.isArray(army.squads)) {
        army.squads.forEach((sq, sIdx) => {
          if (!sq || sq.count <= 0) return;
          const ud = getUnitDef(sq.unitId);
          if (!ud) return;
          rawEntries.push({
            unitDef: ud,
            count: sq.count,
            isCommander: false,
            subCommanderIndex: -1,
            armyId: army.id,
            squadIndex: sIdx,
          });
        });
      }
    }
  }

  // Compute total soldiers and determine scaling for non-commanders if huge army
  const commanders = [];
  const reserveCommanders = [];
  for (const entry of rawEntries) {
    if (!entry.isCommander) continue;
    // A garrison entry can represent several independent commanders.
    for (let i = 0; i < entry.count; i++) {
      if (commanders.length < MAX_ENTITIES_PER_SIDE) commanders.push(entry);
      else reserveCommanders.push(entry);
    }
  }

  // Coalesce identical (armyId, unitId) troop squads before applying the entity cap.
  const coalescedMap = new Map();
  const troopEntries = [];
  for (const e of rawEntries) {
    if (e.isCommander) continue;
    const key = `${e.armyId || 'gar'}::${e.unitDef.id}`;
    const existing = coalescedMap.get(key);
    if (existing) {
      existing.count += e.count;
    } else {
      const copy = { ...e };
      coalescedMap.set(key, copy);
      troopEntries.push(copy);
    }
  }

  const hasPretenderInBattle =
    rawEntries.some((e) => Boolean(e.unitDef?.isPretender)) ||
    Boolean(Array.isArray(sideSpec.armies) && sideSpec.armies.some((a) => Boolean(a?.isPretender)));
  const troopBudget = Math.max(0, MAX_ENTITIES_PER_SIDE - commanders.length);
  let reserveTroops = [];
  if (troopEntries.length > troopBudget) {
    troopEntries.sort((a, b) => b.count - a.count);
    reserveTroops = troopEntries.splice(troopBudget);
  }
  const totalTroops = troopEntries.reduce((s, e) => s + e.count, 0);
  const reserveTroopCount = reserveTroops.reduce((s, e) => s + e.count, 0);
  const fraction = troopBudget > 0 && totalTroops > troopBudget ? troopBudget / totalTroops : 1;
  let allocated = 0;
  for (const squad of troopEntries) {
    squad.slots = Math.max(1, Math.round(squad.count * fraction));
    allocated += squad.slots;
  }
  while (allocated > troopBudget && troopEntries.length > 0) {
    const largest = troopEntries.reduce((a, b) => a.slots >= b.slots ? a : b);
    largest.slots--;
    allocated--;
  }
  while (allocated < Math.min(totalTroops, troopBudget) && troopEntries.length > 0) {
    const next = troopEntries.reduce((a, b) => a.count * fraction - a.slots >= b.count * fraction - b.slots ? a : b);
    next.slots++;
    allocated++;
  }

  const combatants = [];
  let seq = 1;

  for (const cmd of commanders) {
    combatants.push(
      createCombatant({
        id: `${idPrefix}_cmd_${seq++}`,
        side,
        unitDef: cmd.unitDef,
        headCount: 1,
        armyId: cmd.armyId,
        squadIndex: -1,
        squadKey: `${side}_${cmd.armyId || 'gar'}_cmd_${seq}`,
        isCommander: true,
        subCommanderIndex: cmd.subCommanderIndex,
        currentHp: cmd.currentHp,
        items: cmd.items,
        doctrine: cmd.doctrine,
        customScript: cmd.customScript,
        gemBudget: cmd.gemBudget,
        sideSpec,
        opponentSpec,
        context,
        animSeed: rng.int(1, 9999),
        hasPretenderInBattle,
      })
    );
  }

  for (const sq of troopEntries) {
    const sKey = `${side}_${sq.armyId || 'gar'}_${sq.unitDef.id}_${sq.squadIndex}`;
    const baseHeads = Math.floor(sq.count / sq.slots);
    const extra = sq.count % sq.slots;
    for (let i = 0; i < sq.slots; i++) {
      combatants.push(
        createCombatant({
          id: `${idPrefix}_${seq++}`,
          side,
          unitDef: sq.unitDef,
          headCount: baseHeads + (i < extra ? 1 : 0),
          armyId: sq.armyId,
          squadIndex: sq.squadIndex,
          squadKey: sKey,
          isCommander: false,
          sideSpec,
          opponentSpec,
          context,
          animSeed: rng.int(1, 9999),
          hasPretenderInBattle,
        })
      );
    }
  }

  return {
    combatants,
    startCount: commanders.length + totalTroops + reserveCommanders.length + reserveTroopCount,
    deployedStartCount: commanders.length + totalTroops,
    startCommanders: commanders.length,
    reserves: { commanders: reserveCommanders, troops: reserveTroops },
  };
}

// ---------------------------------------------------------------------------
// Spellcasting Selection & Execution (Dom6 Range, Non-Stacking Buffs, MR, Summon Cap)
// ---------------------------------------------------------------------------

function getEffectivePathLevel(caster, path) {
  const base = caster.paths?.[path] || 0;
  if (base <= 0) return 0;
  return base + (caster.communionBoost || 0);
}

function getSpellMaxRange(spell) {
  if (!spell || !spell.range || spell.range <= 0) return Infinity;
  return spell.range * 2.5 + 2.5;
}

function getBuffCoverageRatio(caster, spell, allies, field) {
  const buffKey = getBuffKeyForSpell(spell);
  if (!buffKey || !allies || allies.length === 0) return 0;
  const radius = Math.max(1.8, (spell.aoe || 0) * 1.45) + 5;
  const candidates = spell.aoe >= 8 ? allies : field.inRadius(caster, caster.side, radius, true);
  let already = 0;
  for (const a of candidates) {
    if (a.activeBuffs.has(buffKey)) already++;
  }
  return candidates.length ? already / candidates.length : 1;
}

function chooseSpellForCaster(caster, round, knownSpells, gemVault, allies, enemies, sideSummonCount, field) {
  const scriptedId = caster.doctrine === 'custom' && round <= 5 ? caster.customScript[round - 1] : null;
  const doc = caster.doctrine === 'custom' ? 'balanced' : caster.doctrine;
  let bestScore = -Infinity;
  let bestSpell = null;
  let woundedAlly;
  let nearestSq;

  for (const sp of knownSpells) {
    const pLvl = getEffectivePathLevel(caster, sp.path);
    if (pLvl < sp.pathLevel) continue;
    if (sp.gemCost > 0) {
      const availGems = gemVault[sp.path] || 0;
      if (availGems < sp.gemCost || caster.gemBudgetRemaining < sp.gemCost) continue;
    }

    // Strict summon cap enforcement
    if (sp.category === 'summon' || sp.effect === 'raise_dead' || sp.effect === 'summon') {
      if (sideSummonCount >= MAX_SUMMONS_PER_SIDE) continue;
    }

    // Authentic Communion requires at least 2 friendly conscious mages (master + slave)
    if (sp.effect === 'commune' || sp.category === 'communion') {
      if (caster.inCommunion || !allies.some((a) => a !== caster && a.hasMagic && !a.unconscious && !a.routing)) continue;
      if (doc === 'communion') return sp;
    }

    // Skip buffs when nearly all nearby allies already have this exact buff
    const coverage = sp.category === 'buff' ? getBuffCoverageRatio(caster, sp, allies, field) : 0;
    if (coverage >= 0.85) continue;

    // Range validation for targeted offensive/debuff/control spells!
    if (sp.category === 'evocation' || sp.category === 'debuff' || sp.category === 'control') {
      const maxRangeSq = getSpellMaxRange(sp) ** 2;
      if (nearestSq == null) {
        const nearest = field.findNearestEnemy(caster);
        nearestSq = nearest ? distanceSqInPaces(caster, nearest) : Infinity;
      }
      if (nearestSq > maxRangeSq) continue;
      if ((sp.id === 'earthquake' || sp.effect === 'web') &&
          !enemies.some((e) => distanceSqInPaces(caster, e) <= maxRangeSq &&
            (sp.id !== 'earthquake' || !e.traits.has('flying')) &&
            (sp.effect !== 'web' || (e.webTurns === 0 && e.webImmuneTurns === 0)))) continue;
    }

    // Range validation for heals
    if (sp.category === 'heal') {
      const maxR = getSpellMaxRange(sp);
      const woundedInRange = allies.some(
        (a) => a.alive && !a.fled && a.hp < a.maxHp * 0.85 && (sp.range <= 0 || dist2D(caster, a) <= maxR)
      );
      if (!woundedInRange) continue;
      woundedAlly ??= allies.some((a) => a.hp < a.maxHp * 0.65);
    }

    if (scriptedId === sp.id) return sp;
    let score = 10 + sp.tier * 6 + sp.power * 0.35;
    if (sp.gemCost > 0 && round <= 2) score += 3;

    if (doc === 'evocation') {
      if (sp.category === 'evocation') score += 28;
      else if (sp.category === 'debuff') score += 8;
      else score -= 8;
    } else if (doc === 'buff') {
      if (sp.category === 'buff') score += round <= 4 ? 32 : 14;
      else if (sp.category === 'heal' && woundedAlly) score += 24;
      else score -= 4;
    } else if (doc === 'summon') {
      if (sp.category === 'summon') score += 34;
      else if (sp.category === 'buff') score += 8;
    } else if (doc === 'control') {
      if (sp.category === 'debuff' || sp.category === 'control') score += 30;
      else if (sp.category === 'evocation') score += 10;
    } else {
      // Balanced / Smart Tactical AI
      if (round <= 2 && sp.category === 'buff') score += 22;
      if (round === 1 && sp.category === 'communion') score += 26;
      if (sp.category === 'heal' && woundedAlly) score += 20;
      if (sp.category === 'summon' && allies.length < enemies.length) score += 18;
      if (round >= 2 && sp.category === 'evocation') score += 18;
      if (sp.category === 'debuff' || sp.category === 'control') score += 12;
    }

    // Deprioritize buffs when >60% of nearby allies already have that buff
    if (sp.category === 'buff') {
      if (coverage > 0.6) score -= 42;
      else if (coverage > 0.35) score -= 14;
      if (round > 4) score -= 10;
    }
    if (sp.category === 'heal' && !woundedAlly) score -= 25;
    if (score > bestScore) {
      bestScore = score;
      bestSpell = sp;
    }
  }
  return bestSpell;
}

function executeSpell({
  field,
  caster,
  spell,
  round,
  allies,
  enemies,
  allCombatants,
  gemVault,
  gemsSpentTracker,
  sideSpec,
  opponentSpec,
  context,
  rng,
  effects,
  logs,
  summonCounterRef,
  sideSummonCount,
}) {
  // Dead / KO / Routing caster guard right at execution time
  if (!caster || !caster.alive || caster.fled || caster.unconscious || caster.routing) {
    return false;
  }

  // Range guard for targeted offensive/debuff/control spells before paying cost!
  let enemiesInRange = enemies;
  if (spell.category === 'evocation' || spell.category === 'debuff' || spell.category === 'control') {
    enemiesInRange = spell.range > 0
      ? field.inRadius(caster, enemySide(caster.side), getSpellMaxRange(spell)) : enemies;
    if (spell.id === 'earthquake') {
      enemiesInRange = enemiesInRange.filter((e) => !e.traits.has('flying'));
    }
    if (enemiesInRange.length === 0) return false;
  }

  // Communion guard: strictly requires >=2 conscious friendly mages
  if (spell.effect === 'commune' || spell.category === 'communion') {
    const consciousMages = allies.filter(
      (a) => a.alive && !a.fled && !a.unconscious && !a.routing && a.hasMagic
    );
    if (consciousMages.length < 2) return false;
  }

  // Strict summon cap guard before paying cost
  if (spell.category === 'summon' && sideSummonCount >= MAX_SUMMONS_PER_SIDE) return false;

  const pathLvl = getEffectivePathLevel(caster, spell.path);
  const magicScale = sideSpec.scales?.magic || 0;
  const pathDiscount = Math.max(0.5, 1 - 0.14 * Math.max(0, pathLvl - spell.pathLevel));
  const scaleMod = clamp(1 - magicScale * 0.08, 0.72, 1.3);
  const baseFatigueCost = Math.max(5, Math.round(spell.fatigue * pathDiscount * scaleMod));

  // Distribute fatigue across conscious Communion slaves if caster is a Master
  const activeSlaves =
    caster.inCommunion && caster.communionRole === 'master'
      ? allies.filter((a) => a.alive && !a.fled && !a.unconscious && !a.routing && a.id !== caster.id && a.communionRole === 'slave')
      : [];

  if (activeSlaves.length > 0) {
    const sharedPortion = Math.round(baseFatigueCost * 0.35);
    const masterFatigue = Math.max(4, baseFatigueCost - sharedPortion);
    const perSlaveFatigue = Math.max(2, Math.ceil(sharedPortion / activeSlaves.length));
    applyFatigue(caster, masterFatigue, effects);
    for (const sl of activeSlaves) {
      applyFatigue(sl, perSlaveFatigue, effects);
    }
  } else {
    applyFatigue(caster, baseFatigueCost, effects);
  }
  caster.action = 'cast';

  if (spell.gemCost > 0) {
    gemVault[spell.path] = Math.max(0, (gemVault[spell.path] || 0) - spell.gemCost);
    caster.gemBudgetRemaining = Math.max(0, caster.gemBudgetRemaining - spell.gemCost);
    gemsSpentTracker[spell.path] = (gemsSpentTracker[spell.path] || 0) + spell.gemCost;
  }

  const pColor = MAGIC_PATHS[spell.path]?.glow || '#e8c468';
  const aoeRadius = Math.max(2.0, (spell.aoe || 0) * 1.55);

  // --- COMMUNION (requires >= 2 friendly conscious mages: 1 master + 1+ slaves) ---
  if (spell.effect === 'commune' || spell.category === 'communion') {
    const mages = allies.filter(
      (a) => a.alive && !a.fled && !a.unconscious && !a.routing && a.hasMagic
    );
    const boost = Math.max(1, spell.power || 1);
    caster.inCommunion = true;
    caster.communionRole = 'master';
    caster.communionBoost = Math.max(caster.communionBoost || 0, boost);

    const slaves = mages.filter((m) => m.id !== caster.id);
    for (const s of slaves) {
      s.inCommunion = true;
      if (!s.communionRole) s.communionRole = 'slave';
    }

    effects.push({
      type: 'spell',
      x1: caster.x,
      y1: caster.y,
      x2: caster.x,
      y2: caster.y,
      color: pColor,
      path: spell.path,
      aoe: 3,
    });
    logs.push({
      round,
      category: 'spell',
      text: `${caster.name} opens ${spell.name} with ${slaves.length} slave mage(s)!`,
      detail: `Master +${boost} Path; 35% casting fatigue shared across ${slaves.length} slave(s)`,
    });
    return true;
  }

  // --- SUMMON / RAISE DEAD (strict MAX_SUMMONS_PER_SIDE cap) ---
  if (spell.category === 'summon' && spell.summonUnitId) {
    const sumDef = getUnitDef(spell.summonUnitId);
    if (!sumDef) return false;
    const remaining = MAX_SUMMONS_PER_SIDE - sideSummonCount;
    const spawnCount = Math.min(spell.summonCount || 1, remaining);
    if (spawnCount <= 0) return false;

    const dir = caster.side === 'attacker' ? 1 : -1;
    const spawnBaseX = caster.tx + dir * rng.int(3, 6);
    const spawnBaseY = caster.ty + rng.int(-3, 3);

    for (let i = 0; i < spawnCount; i++) {
      const summoned = createCombatant({
        id: `sum_${caster.side}_${summonCounterRef.next++}`,
        side: caster.side,
        unitDef: sumDef,
        headCount: 1,
        armyId: null,
        squadIndex: -1,
        squadKey: `sum_${caster.side}_${sumDef.id}`,
        isCommander: false,
        sideSpec,
        opponentSpec,
        context,
        animSeed: rng.int(1, 9999),
        isSummon: true,
      });
      field.placeOnFreeTile(summoned, spawnBaseX + rng.int(-1, 1), spawnBaseY + rng.int(-2, 2), caster);
      allCombatants.push(summoned);
      effects.push({
        type: 'summon',
        x1: caster.x,
        y1: caster.y,
        x2: summoned.x,
        y2: summoned.y,
        color: pColor,
        path: spell.path,
      });
    }
    logs.push({
      round,
      category: 'spell',
      text: `${caster.name} casts ${spell.name}, conjuring ${spawnCount}× ${sumDef.name}!`,
    });
    return true;
  }

  // --- BUFFS (Strictly Non-Stacking via u.activeBuffs & u.buffValues) ---
  if (spell.category === 'buff') {
    const buffKey = getBuffKeyForSpell(spell);
    const targets = spell.aoe >= 8 ? allies : field.inRadius(caster, caster.side, aoeRadius + 5, true);
    const affected = targets.length > 0 ? targets : [caster];
    let newlyBuffed = 0;

    for (const t of affected) {
      const prevVal = t.buffValues[buffKey] || 0;
      const hadBuff = t.activeBuffs.has(buffKey);

      if (spell.id === 'arrow_fend') {
        if (!hadBuff) {
          t.activeBuffs.add('arrow_fend');
          t.arrowFend = true;
          t.def += Math.max(2, Math.floor(spell.power * 0.4));
          t.buffValues.arrow_fend = spell.power;
          newlyBuffed++;
        }
      } else if (spell.id === 'fog_warriors') {
        if (!hadBuff) {
          t.activeBuffs.add('fog_warriors');
          t.fogWarriors = true;
          t.traits.add('glamour');
          t.buffValues.fog_warriors = spell.power;
          newlyBuffed++;
        }
      } else if (spell.id === 'liquid_body') {
        if (!hadBuff) {
          t.activeBuffs.add('liquid_body');
          t.liquidBody = true;
          t.buffValues.liquid_body = spell.power;
          newlyBuffed++;
        }
      } else if (spell.id === 'mirror_image') {
        if (!hadBuff) {
          t.activeBuffs.add('mirror_image');
          t.def += spell.power;
          t.traits.add('glamour');
          t.buffValues.mirror_image = spell.power;
          newlyBuffed++;
        }
      } else if (spell.id === 'antimagic') {
        if (spell.power > prevVal) {
          t.mr += spell.power - prevVal;
          t.buffValues.antimagic = spell.power;
          t.activeBuffs.add('antimagic');
          newlyBuffed++;
        }
      } else if (spell.id === 'frost_armor') {
        if (!hadBuff) {
          t.activeBuffs.add('frost_armor');
          t.frostWard = true;
          t.coldRes += 35;
          const prevProt = t.buffValues.prot_buff || 0;
          if (spell.power > prevProt) {
            t.prot += spell.power - prevProt;
            t.buffValues.prot_buff = spell.power;
            t.activeBuffs.add('prot_buff');
          }
          t.buffValues.frost_armor = spell.power;
          newlyBuffed++;
        }
      } else if (spell.effect === 'prot_buff') {
        if (spell.power > prevVal) {
          t.prot += spell.power - prevVal;
          t.buffValues[buffKey] = spell.power;
          t.activeBuffs.add(buffKey);
          newlyBuffed++;
        }
      } else if (spell.effect === 'att_buff') {
        if (spell.id === 'wind_guide') {
          if (!hadBuff) {
            t.prec += spell.power;
            t.att += Math.ceil(spell.power * 0.5);
            t.buffValues[buffKey] = spell.power;
            t.activeBuffs.add(buffKey);
            newlyBuffed++;
          }
        } else {
          const gain = spell.power;
          if (gain > prevVal) {
            const delta = gain - prevVal;
            t.att += delta;
            t.str += delta;
            if (spell.id === 'divine_blessing' && !hadBuff && t.morale < 40) {
              t.morale += 2;
            }
            t.buffValues[buffKey] = gain;
            t.activeBuffs.add(buffKey);
            newlyBuffed++;
          }
        }
      } else if (spell.effect === 'regen_buff') {
        if (spell.power > prevVal) {
          t.regenPct = Math.max(t.regenPct, spell.power);
          t.buffValues[buffKey] = spell.power;
          t.activeBuffs.add(buffKey);
          newlyBuffed++;
        }
      } else if (spell.effect === 'fire_shield') {
        if (spell.power > prevVal) {
          t.fireShieldPower = Math.max(t.fireShieldPower, spell.power);
          t.buffValues[buffKey] = spell.power;
          t.activeBuffs.add(buffKey);
          newlyBuffed++;
        }
      } else if (spell.effect === 'blood_vengeance') {
        if (!hadBuff) {
          t.bloodReflect = Math.max(t.bloodReflect, 0.35);
          t.buffValues[buffKey] = 35;
          t.activeBuffs.add(buffKey);
          newlyBuffed++;
        }
      }
    }

    if (affected[0] && affected[0].id !== caster.id) {
      setUnitHeading(caster, affected[0].x - caster.x, affected[0].y - caster.y);
    }
    effects.push({
      type: 'spell',
      x1: caster.x,
      y1: caster.y,
      x2: affected[0].x,
      y2: affected[0].y,
      color: pColor,
      path: spell.path,
      aoe: Math.min(4, spell.aoe || 2),
    });
    const buffDetail =
      newlyBuffed === 0
        ? 'Refreshed active enchantment'
        : spell.effect === 'att_buff'
        ? spell.id === 'wind_guide'
          ? `+${spell.power} PREC, +${Math.ceil(spell.power * 0.5)} ATT`
          : `+${spell.power} STR, +${spell.power} ATT`
        : spell.effect === 'prot_buff'
        ? `+${spell.power} PROT`
        : undefined;
    logs.push({
      round,
      category: 'spell',
      text: `${caster.name} casts ${spell.name}, empowering ${newlyBuffed > 0 ? newlyBuffed : affected.length} allies.`,
      detail: buffDetail,
    });
    return true;
  }

  // --- HEAL ---
  if (spell.category === 'heal') {
    const maxR = getSpellMaxRange(spell);
    const inRangeAllies = spell.range <= 0 ? allies : field.inRadius(caster, caster.side, maxR, true);
    const wounded = inRangeAllies
      .filter((a) => a.hp < a.maxHp)
      .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp);
    const anchor = wounded[0] || caster;
    const targets = spell.aoe >= 8 ? allies : field.inRadius(anchor, caster.side, aoeRadius + 2, true);
    let totalHealed = 0;
    for (const t of targets) {
      const healAmt = Math.min(t.maxHp - t.hp, spell.power + pathLvl * 2);
      if (healAmt > 0) {
        t.hp += healAmt;
        totalHealed += healAmt;
      }
      if (spell.id === 'relief') {
        t.fatigue = Math.max(0, t.fatigue - 28);
      }
    }
    effects.push({
      type: 'heal',
      x1: caster.x,
      y1: caster.y,
      x2: anchor.x,
      y2: anchor.y,
      color: pColor,
      text: totalHealed > 0 ? `+${totalHealed} HP` : 'RESTORE',
    });
    logs.push({
      round,
      category: 'spell',
      text: `${caster.name} casts ${spell.name}, restoring ${totalHealed} HP across ${targets.length} unit(s).`,
    });
    return true;
  }

  // --- OFFENSIVE EVOCATION / DEBUFF / CONTROL ---
  if (enemiesInRange.length === 0) return false;

  // Choose priority target strictly from enemiesInRange
  let primaryTarget = enemiesInRange[0];
  if ((spell.aoe || 0) <= 1) {
    let bestVal = -1;
    for (let i = 0; i < enemiesInRange.length; i++) {
      const e = enemiesInRange[i];
      const v = e.isPretender ? 500 : e.isCommander ? 180 : e.maxHp;
      if (v > bestVal) {
        bestVal = v;
        primaryTarget = e;
      }
    }
  } else if (spell.aoe < 10) {
    const nearby = [];
    const step = enemiesInRange.length > 32 ? Math.ceil(enemiesInRange.length / 32) : 1;
    let bestScore = -1;
    for (let i = 0; i < enemiesInRange.length; i += step) {
      const e = enemiesInRange[i];
      field.inRadius(e, e.side, aoeRadius, false, nearby);
      let neighbors = nearby.length;
      if (spell.id === 'earthquake') {
        for (const o of nearby) if (o.traits.has('flying')) neighbors--;
      }
      if (neighbors > bestScore) {
        bestScore = neighbors;
        primaryTarget = e;
      }
    }
  }

  let hitTargets;
  if ((spell.aoe || 0) <= 0) {
    hitTargets = [primaryTarget];
  } else if (spell.aoe >= 10) {
    hitTargets = enemies.filter((e) => e.alive && !e.fled);
  } else {
    hitTargets = field.inRadius(primaryTarget, primaryTarget.side, aoeRadius);
  }

  // Earthquake only affects grounded units (skips flying units)
  if (spell.id === 'earthquake') {
    hitTargets = hitTargets.filter((e) => !e.traits.has('flying'));
  }
  if (hitTargets.length === 0) return false;

  setUnitHeading(caster, primaryTarget.x - caster.x, primaryTarget.y - caster.y);
  effects.push({
    type: 'spell',
    x1: caster.x,
    y1: caster.y,
    x2: primaryTarget.x,
    y2: primaryTarget.y,
    color: pColor,
    path: spell.path,
    aoe: Math.max(1, Math.min(5, spell.aoe || 1)),
  });

  let totalDmg = 0;
  let totalKills = 0;
  let resistedCount = 0;
  let sampleDetail = '';

  let dmgMult = 1.0;
  if ((spell.path === 'F' || spell.path === 'B') && sideSpec.factionId === 'moloch') {
    dmgMult *= caster.spellDmgMult;
  }
  if ((spell.path === 'A' || spell.dmgType === 'shock') && sideSpec.factionId === 'aethel') {
    dmgMult *= caster.shockSpellDmgMult || 1.2;
  }

  for (const t of hitTargets) {
    if (!t.alive) continue;

    // Authentic Dominions 6 Penetration vs MR:
    // 10 + max(0, casterPathLevel - spell.pathLevel) + penBonus + drnPen >= targetMr + drnMr (caster wins ties)
    if (spell.mrNegates) {
      const drnPen = rng.drn(true);
      const drnMr = rng.drn(true);
      const excessPath = Math.max(0, pathLvl - (spell.pathLevel || 0));
      const penBase = 10 + excessPath + (caster.penBonus || 0);
      const penRoll = penBase + drnPen.total;
      const mrRoll = t.mr + drnMr.total;
      if (!sampleDetail) {
        sampleDetail = `Pen ${penBase}+DRN(${drnPen.total})=${penRoll} vs MR ${t.mr}+DRN(${drnMr.total})=${mrRoll}`;
      }
      if (penRoll < mrRoll) {
        resistedCount++;
        continue;
      }
    }

    // Control / Debuff effects
    if (spell.effect === 'soul_slay') {
      const dmg = Math.max(t.hp, 120);
      t.hp = 0;
      field.remove(t);
      totalDmg += dmg;
      totalKills++;
      caster.damageDealt += dmg;
      caster.kills++;
      effects.push({ type: 'hit', x1: t.x, y1: t.y, x2: t.x, y2: t.y, color: pColor, text: 'SOUL SLAY!' });
      effects.push({ type: 'death', x1: t.x, y1: t.y, x2: t.x, y2: t.y });
      continue;
    }

    if (spell.effect === 'web') {
      if (t.webTurns === 0 && t.webImmuneTurns === 0) {
        const dur = Math.min(3, Math.max(1, spell.power - 2));
        t.webTurns = dur;
        t.webImmuneTurns = dur + 3;
        t.def = Math.max(2, t.def - 3);
      }
      continue;
    }

    if (spell.effect === 'fear_debuff') {
      if (spell.id === 'blood_rain') {
        // Dominions 6 Blood Rain: causes exhaustion and a -2 morale malus rather than instant AoE routs
        applyFatigue(t, 16, effects);
        if (!t.traits.has('mindless') && !t.fearImmune && t.morale < 40 && !t.bloodRainDebuffed) {
          t.morale = Math.max(4, t.morale - 2);
          t.bloodRainDebuffed = true;
        }
        continue;
      }
      if (!t.traits.has('mindless') && !t.fearImmune && t.morale < 40 && !t.fearCooldown) {
        const leaderBonus = enemies.some((e) => e.alive && !e.routing && !e.unconscious && (e.isCommander || e.isPretender)) ? 2 : 0;
        const mRoll = t.morale + leaderBonus + rng.drn();
        const dc = 8 + Math.min(4, Math.ceil(spell.power * 0.5)) + rng.drn();
        t.fearCooldown = 3;
        if (mRoll < dc) {
          t.routing = true;
          effects.push({ type: 'rout', x1: t.x, y1: t.y, x2: t.x, y2: t.y, text: 'TERROR!' });
        }
      }
      continue;
    }

    if (spell.effect === 'fatigue_debuff') {
      const fatSkip = spell.id === 'rigor_mortis' && t.traits.has('undead');
      if (!fatSkip) {
        const res = getElementalResistance(t, spell.dmgType);
        const fatGain = Math.round((14 + spell.power * 0.9) * (1 - res / 100));
        applyFatigue(t, fatGain, effects);
        if (spell.id === 'shatter_armor') {
          t.protPenalty += 4;
        }
      }
      if (spell.dmgType && spell.power >= 10 && !fatSkip) {
        const res = getElementalResistance(t, spell.dmgType);
        const drnD = rng.drn(true);
        const drnP = rng.drn(true);
        const { protRoll } = computeProtRoll(Math.max(0, t.prot - t.protPenalty), drnP.total, {
          an: Boolean(spell.an),
          ap: Boolean(spell.ap),
          defenderFatigue: t.fatigue,
        });
        let raw = Math.round(Math.max(0, spell.power + drnD.total - protRoll) * (1 - res / 100) * t.aoeDmgMult);
        if (raw > 0) {
          t.hp -= raw;
          totalDmg += raw;
          caster.damageDealt += raw;
          if (t.hp <= 0) {
            t.hp = 0;
            field.remove(t);
            totalKills++;
            caster.kills++;
            effects.push({ type: 'death', x1: t.x, y1: t.y, x2: t.x, y2: t.y });
          }
        }
      }
      continue;
    }

    // Evocation / Life Drain damage using unified computeProtRoll
    let power = spell.power + pathLvl * 2;
    if (spell.id === 'solar_brilliance' && (t.traits.has('undead') || t.traits.has('demon'))) {
      power = Math.round(power * 1.75);
    }
    const drnDmg = rng.drn(true);
    const drnProt = rng.drn(true);
    const { protRoll } = computeProtRoll(Math.max(0, t.prot - t.protPenalty), drnProt.total, {
      an: Boolean(spell.an),
      ap: Boolean(spell.ap),
      defenderFatigue: t.fatigue,
    });

    const rawRoll = Math.round((power + drnDmg.total) * dmgMult);
    let dmg = Math.max(0, rawRoll - protRoll);

    const res = getElementalResistance(t, spell.dmgType);
    dmg = Math.round(dmg * (1 - res / 100));
    if ((spell.aoe || 0) >= 2) {
      dmg = Math.round(dmg * t.aoeDmgMult);
    }

    // Secondary Evocation Spell Effects!
    if (spell.id === 'cold_blast') {
      const cRes = getElementalResistance(t, 'cold');
      if (cRes < 85) {
        t.chillPenalty = Math.max(t.chillPenalty, 2);
        applyFatigue(t, Math.round(14 * (1 - cRes / 100)), effects);
      }
    } else if (spell.id === 'thunder_strike' || spell.id === 'battle_storm') {
      const sRes = getElementalResistance(t, 'shock');
      if (sRes < 85) {
        applyFatigue(t, Math.round(16 * (1 - sRes / 100)), effects);
        if (rng.chance(0.45 * (1 - sRes / 100))) {
          t.stunTurns = Math.max(t.stunTurns, 1);
        }
      }
    }

    if (dmg > 0) {
      t.hp -= dmg;
      totalDmg += dmg;
      caster.damageDealt += dmg;
      if (hitTargets.length <= 5 || t === primaryTarget) {
        effects.push({ type: 'hit', x1: t.x, y1: t.y, x2: t.x, y2: t.y, color: pColor, text: `-${dmg}` });
      }
      if (spell.effect === 'life_drain') {
        const heal = Math.min(caster.maxHp - caster.hp, Math.round(dmg * 0.45));
        if (heal > 0) caster.hp += heal;
      }
      if (t.hp <= 0) {
        t.hp = 0;
        field.remove(t);
        totalKills++;
        caster.kills++;
        effects.push({ type: 'death', x1: t.x, y1: t.y, x2: t.x, y2: t.y });
      }
    }
  }

  let msg = `${caster.name} casts ${spell.name} on ${primaryTarget.name}`;
  if (hitTargets.length > 1) msg += ` (+${hitTargets.length - 1} in AoE)`;
  if (totalDmg > 0) msg += ` ⇒ ${totalDmg} DMG`;
  if (totalKills > 0) msg += `, ${totalKills} SLAIN!`;
  if (resistedCount > 0) msg += ` (${resistedCount} resisted MR)`;
  if (spell.effect === 'web') msg += ` (entangled!)`;
  if (spell.effect === 'fatigue_debuff' && totalDmg === 0) msg += ` (sapped stamina!)`;

  logs.push({
    round,
    category: 'spell',
    text: msg,
    detail: sampleDetail || undefined,
  });
  return true;
}

// ---------------------------------------------------------------------------
// Ranged & Siege Resolution
// ---------------------------------------------------------------------------

function missileReach(unit) {
  // Batteries can open from the rear; bows join as the lines advance.
  return unit.weapon.range * (unit.role === 'siege' ? 4.3 : 2.4);
}

function resolveRangedAttack(atk, target, field, round, context, rng, effects, logs, logCounterRef) {
  if (!atk || !atk.alive || atk.fled || atk.unconscious || atk.routing || !target || !target.alive) return;
  const w = atk.weapon;
  atk.ammo = Math.max(0, atk.ammo - 1);
  atk.action = 'ranged';
  setUnitHeading(atk, target.x - atk.x, target.y - atk.y);
  applyFatigue(atk, Math.max(1, Math.floor(atk.enc * (atk.halfFatigue ? 0.25 : 0.5))), effects);

  // Exact Dominions 6 Ranged Precision & Discrete Tile-Scatter
  const effPrec = atk.prec + (w.precMod || 0) - Math.floor(atk.fatigue / 20);
  const scatter = computeDom6Scatter(atk.tx, atk.ty, target.tx, target.ty, effPrec, rng, TILES_W, TILES_H);
  const landCenter = {
    x: (scatter.tx + 0.5) * TILE_SIZE,
    y: (scatter.ty + 0.5) * TILE_SIZE,
  };
  const activeType = resolveWeaponDamageType(w, rng);
  const isMagicProj = activeType === 'magic' || activeType === 'fire' || activeType === 'cold' || activeType === 'shock';

  // Determine struck unit(s) in the actual landing square (size-weighted selection, stray friendly fire on scatter!)
  let hitTargets = [];
  if (w.aoe > 0) {
    const enemyHits = field.inRadius(landCenter, target.side, w.aoe * 1.45);
    if (scatter.deviation > 0) {
      const strayAllies = field.inRadius(landCenter, atk.side, Math.max(1, w.aoe * 0.85));
      hitTargets = enemyHits.concat(strayAllies);
    } else {
      hitTargets = enemyHits;
    }
  } else {
    const occ = field.tileGrid[scatter.ty * TILES_W + scatter.tx];
    // Direct aim hits enemy units in the target tile; scattered shots can hit ANY living unit in the landing tile
    const candidates = occ.filter((u) => u.alive && !u.fled && (scatter.deviation > 0 || u.side !== atk.side));
    if (candidates.length > 0) {
      let totalSize = 0;
      for (const c of candidates) totalSize += Math.max(1, c.size || 2);
      let pick = rng.next() * totalSize;
      let chosen = candidates[candidates.length - 1];
      for (const c of candidates) {
        pick -= Math.max(1, c.size || 2);
        if (pick <= 0) { chosen = c; break; }
      }
      hitTargets = [chosen];
    }
  }

  const visualEnd = hitTargets.length === 1 ? hitTargets[0] : landCenter;
  effects.push({
    type: isMagicProj ? 'spell' : 'arrow',
    x1: atk.x,
    y1: atk.y,
    x2: visualEnd.x,
    y2: visualEnd.y,
    color: isMagicProj ? (activeType === 'fire' ? '#ff9044' : activeType === 'cold' ? '#6eb8f5' : '#d2b0ff') : '#dfd0b0',
    path: activeType === 'fire' ? 'F' : activeType === 'cold' ? 'W' : activeType === 'shock' ? 'A' : 'S',
    aoe: w.aoe || 0,
  });

  if (hitTargets.length === 0) return;

  for (const def of hitTargets) {
    if (!def.alive) continue;

    // Ethereal / Glamour / Fog Warriors check
    if (!w.magic) {
      if (def.traits.has('ethereal') && rng.chance(0.75)) continue;
      if ((def.traits.has('glamour') || def.fogWarriors || def.etherealWard > 0) && rng.chance(0.4)) continue;
    }

    // Authentic Dominions 6 Ranged Defense: Melee Def is NOT used; Shield Parry is DOUBLED (+8 for Arrow Fend)
    let shieldHit = false;
    if (w.aoe === 0 && !def.unconscious && (def.shield || (def.arrowFend && !w.magic))) {
      const drnMA = rng.drn(true);
      const drnMD = rng.drn(true);
      const missileAtt = 10 + (w.magic ? 2 : 0) + Math.floor((effPrec - 10) * 0.5) + drnMA.total;
      const baseMissileDef = 10 - Math.floor(def.fatigue / 20) + drnMD.total;
      const fendBonus = def.arrowFend && !w.magic ? 8 : 0;
      const shieldMissileParry = def.shield ? def.shield.parry * 2 : 0;

      if (fendBonus > 0 && missileAtt <= baseMissileDef + fendBonus) {
        effects.push({ type: 'shield', x1: def.x, y1: def.y, x2: def.x, y2: def.y, text: 'FEND!' });
        continue;
      }
      if (def.shield && missileAtt <= baseMissileDef + fendBonus + shieldMissileParry) {
        shieldHit = true;
      }
    }

    // Anatomical Hit Location (missiles reach all zones) + Natural/Worn Armor Layering + Slash/Pierce/Blunt
    const hitLoc = rollHitLocation(atk.size, 0, def.size, rng, true);
    const drnDmg = rng.drn(true);
    const drnProt = rng.drn(true);
    const fortCover = def.side === 'defender' && context.defenderFortBonus ? 2 : 0;
    const locProt = getLocationProtection(def, hitLoc);
    const baseProt = locProt + fortCover + (shieldHit && def.shield ? def.shield.prot : 0);
    const { effProt, protRoll } = computeProtRoll(baseProt, drnProt.total, {
      an: Boolean(w.an),
      ap: Boolean(w.ap),
      pierce: activeType === 'pierce',
      defenderFatigue: def.fatigue,
    });

    // Blunt adds +25% damage on Head hits BEFORE protection is subtracted
    let dmgBase = w.dmg;
    if (activeType === 'blunt' && hitLoc === 'head') {
      dmgBase = Math.round(dmgBase * 1.25);
    }
    const dmgRoll = dmgBase + drnDmg.total;

    if (shieldHit) {
      applyShieldBreakage(def, dmgRoll, activeType, effects, round, logs, logCounterRef);
    }

    let hpDmg = Math.max(0, dmgRoll - protRoll);

    // Slash adds +25% damage AFTER protection is subtracted
    if (hpDmg > 0 && activeType === 'slash') {
      hpDmg = Math.round(hpDmg * 1.25);
    }

    // Dominions 6 Critical Hit (dmgRoll >= 3x effProt, min 12)
    let isCrit = false;
    if (hpDmg > 0 && (dmgRoll >= Math.max(12, effProt * 3) || drnDmg.total >= 14)) {
      isCrit = true;
      hpDmg = Math.round(hpDmg * (hitLoc === 'head' ? 1.35 : 1.25));
    }

    const res = getElementalResistance(def, activeType);
    hpDmg = Math.round(hpDmg * (1 - res / 100));
    if (w.aoe > 0) hpDmg = Math.round(hpDmg * def.aoeDmgMult);
    if (!w.magic && (def.fogWarriors || def.liquidBody)) {
      hpDmg = Math.floor(hpDmg * 0.5);
    }

    if (hpDmg <= 0) {
      if (shieldHit) {
        effects.push({ type: 'shield', x1: def.x, y1: def.y, x2: def.x, y2: def.y, text: 'SHIELD!' });
      }
      continue;
    }

    if (activeType === 'blunt' && hitLoc === 'head') {
      applyFatigue(def, 6, effects);
    }

    def.hp -= hpDmg;
    if (def.side !== atk.side) atk.damageDealt += hpDmg;
    effects.push({
      type: 'hit',
      x1: def.x,
      y1: def.y,
      x2: def.x,
      y2: def.y,
      color: isCrit ? '#ff3b30' : '#ff8a68',
      text: isCrit ? `CRIT -${hpDmg}` : `-${hpDmg}`,
    });

    if (def.hp <= 0) {
      def.hp = 0;
      field.remove(def);
      if (def.side !== atk.side) atk.kills++;
      effects.push({ type: 'death', x1: def.x, y1: def.y, x2: def.x, y2: def.y });
    }

    if (logCounterRef.count < 3 && (hpDmg >= 8 || !def.alive || w.aoe > 0 || isCrit)) {
      logCounterRef.count++;
      const strayTag = def.side === atk.side ? ' [STRAY FIRE!]' : '';
      const locTag = hitLoc === 'head' ? ' [HEAD]' : '';
      logs.push({
        round,
        category: 'ranged',
        text: `${atk.name} hits ${def.name} with ${w.name}${locTag}${strayTag} ⇒ ${hpDmg} DMG${!def.alive ? ' [SLAIN]' : ''}`,
        detail: `${activeType.toUpperCase()} Dmg ${dmgBase}+DRN(${drnDmg.total})=${dmgRoll} vs Prot ${protRoll} (Dev ${scatter.deviation})`,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Authentic Dominions 6 Melee Clash Resolution
// ---------------------------------------------------------------------------

function resolveMeleeStrike(atk, def, field, round, rng, effects, logs, meleeLogCounterRef, weaponOverride = null, attPenalty = 0) {
  if (!atk.alive || !def.alive || atk.unconscious || atk.routing) return;
  const w = weaponOverride || atk.weapon;
  const activeType = resolveWeaponDamageType(w, rng);
  atk.action = 'attack';
  setUnitHeading(atk, def.x - atk.x, def.y - atk.y);

  // 1. Awe check (non-mindless, non-fearImmune attackers hesitate before divine/monstrous Awe)
  if (def.traits.has('awe') && !atk.traits.has('mindless') && !atk.fearImmune && atk.morale < 40) {
    const aweAtk = atk.morale + rng.drn();
    const aweDc = 13 + rng.drn();
    if (aweAtk < aweDc) {
      return;
    }
  }

  // 2. Authentic Dominions 6 Weapon-Length Repel Check!
  if (
    def.weapon.length > w.length &&
    !def.unconscious &&
    !def.routing &&
    def.repelUsesThisRound < 2
  ) {
    def.repelUsesThisRound++;
    const drnRA = rng.drn(true);
    const drnRD = rng.drn(true);
    const repelAtt = def.att + drnRA.total - Math.floor(def.fatigue / 20);
    const repelDef = atk.def + drnRD.total - Math.floor(atk.fatigue / 10);

    if (repelAtt > repelDef) {
      const lengthGap = def.weapon.length - w.length;
      const margin = repelAtt - repelDef;
      const phalanxBonus = def.formation === 'phalanx' ? 2 : 0;
      const drnM1 = rng.drn(true);
      const drnM2 = rng.drn(true);
      const atkMoraleRoll = (atk.traits.has('mindless') ? 16 : atk.morale) + drnM1.total - lengthGap;
      const repelTarget = 10 + drnM2.total + Math.floor(margin / 2) + phalanxBonus;

      if (atkMoraleRoll < repelTarget) {
        applyFatigue(atk, Math.max(1, Math.floor(atk.enc * 0.5)), effects);
        effects.push({
          type: 'repel',
          x1: def.x,
          y1: def.y,
          x2: atk.x,
          y2: atk.y,
          text: 'REPEL!',
        });
        if (meleeLogCounterRef.count < 7) {
          meleeLogCounterRef.count++;
          logs.push({
            round,
            category: 'melee',
            text: `${def.name} repels ${atk.name} with ${def.weapon.name}!`,
            detail: `Len ${def.weapon.length} vs ${w.length}, Repel ${repelAtt} vs ${repelDef}`,
          });
        }
        return;
      } else {
        // Authentic Dom6: pushing past a winning repel inflicts 1 HP chip damage!
        atk.hp -= 1;
        def.damageDealt += 1;
        effects.push({ type: 'hit', x1: atk.x, y1: atk.y, x2: atk.x, y2: atk.y, color: '#e6c57a', text: '-1' });
        if (atk.hp <= 0) {
          atk.hp = 0;
          field.remove(atk);
          def.kills++;
          effects.push({ type: 'death', x1: atk.x, y1: atk.y, x2: atk.x, y2: atk.y });
          return;
        }
      }
    }
  }

  // Pay attack fatigue immediately (can trigger KO at >= 100!)
  applyFatigue(atk, Math.max(1, Math.round(atk.enc * (atk.halfFatigue ? 0.5 : 1))), effects);

  // 3. Ethereal / Glamour / Fog Warriors Evasion Check
  if (!w.magic && !atk.solarWeapons) {
    if (def.traits.has('ethereal') && rng.chance(0.75)) {
      return;
    }
    if ((def.traits.has('glamour') || def.fogWarriors || def.etherealWard > 0) && rng.chance(0.4)) {
      return;
    }
  }

  // 4. Attack vs Defence + Shield Parry + Harassment Penalty (-1 Def per extra attacker beyond first, capped at -5)
  const harassment = Math.min(5, def.attacksTakenThisRound);
  def.attacksTakenThisRound++;

  const wedgeBonus = atk.formation === 'wedge' && round <= 4 ? 2 : 0;
  const ambushBonus = atk.ambushBonus && round <= 3 ? 2 : 0;
  const chillMod = atk.chillPenalty || 0;
  atk.chillPenalty = 0;

  const drnA = rng.drn(true);
  const drnD = rng.drn(true);
  const atkSkill = atk.att + wedgeBonus + ambushBonus - chillMod - attPenalty - Math.floor(atk.fatigue / 20);
  const defSkill = def.unconscious
    ? 0
    : Math.max(0, def.def - Math.floor(def.fatigue / 10) - harassment);

  const attRoll = atkSkill + drnA.total;
  const baseDef = defSkill + drnD.total;
  const shieldParry = !def.unconscious && def.shield ? def.shield.parry : 0;
  const totalDef = baseDef + shieldParry;

  effects.push({
    type: 'slash',
    x1: atk.x,
    y1: atk.y,
    x2: def.x,
    y2: def.y,
    color: atk.solarWeapons ? '#ff9d42' : '#e6dcc8',
  });

  if (attRoll <= baseDef) {
    if (shieldParry > 0 && attRoll > baseDef - 2 && rng.chance(0.35)) {
      effects.push({ type: 'shield', x1: def.x, y1: def.y, x2: def.x, y2: def.y, text: 'PARRY!' });
    }
    return;
  }

  const cleanHit = attRoll > totalDef;
  const shieldHit = !cleanHit && shieldParry > 0;

  // 5. Anatomical Hit Location + Layered Natural/Worn Protection + Exact Slash/Pierce/Blunt + Criticals & Shield Breakage
  const hitLoc = rollHitLocation(atk.size, w.length, def.size, rng, false);
  const drnDmg = rng.drn(true);
  const drnProt = rng.drn(true);

  let dmgBase = atk.str + w.dmg;
  if (atk.vsUndeadDemonMult > 1 && (def.traits.has('undead') || def.traits.has('demon'))) {
    dmgBase = Math.round(dmgBase * atk.vsUndeadDemonMult);
  }
  // Blunt adds +25% damage on Head hits BEFORE protection is subtracted (Dom 6 manual)
  if (activeType === 'blunt' && hitLoc === 'head') {
    dmgBase = Math.round(dmgBase * 1.25);
  }
  const dmgRoll = dmgBase + drnDmg.total;

  if (shieldHit) {
    applyShieldBreakage(def, dmgRoll, activeType, effects, round, logs, meleeLogCounterRef);
  }

  const armorProt = getLocationProtection(def, hitLoc);
  const baseProt = armorProt + (shieldHit && def.shield ? def.shield.prot : 0);
  const { effProt, protRoll } = computeProtRoll(baseProt, drnProt.total, {
    an: Boolean(w.an),
    ap: Boolean(w.ap),
    pierce: activeType === 'pierce',
    defenderFatigue: def.fatigue,
  });

  let hpDmg = Math.max(0, dmgRoll - protRoll);

  // Slash adds +25% damage AFTER protection is subtracted (Dom 6 manual)
  if (hpDmg > 0 && activeType === 'slash') {
    hpDmg = Math.round(hpDmg * 1.25);
  }

  // Dominions 6 Critical Hit (dmgRoll >= 3x effProt, min 12, or exploding DRN >= 14)
  let isCrit = false;
  let decapitated = false;
  if (hpDmg > 0 && (dmgRoll >= Math.max(12, effProt * 3) || (cleanHit && drnDmg.total >= 14))) {
    isCrit = true;
    hpDmg = Math.round(hpDmg * (hitLoc === 'head' ? 1.35 : 1.25));
  }

  // Elemental weapon resistance
  const res = getElementalResistance(def, activeType);
  if (res > 0) hpDmg = Math.round(hpDmg * (1 - res / 100));

  // Fog Warriors / Liquid Body halve mundane (non-magic) damage
  if (!w.magic && !atk.solarWeapons && (def.fogWarriors || def.liquidBody)) {
    hpDmg = Math.floor(hpDmg * 0.5);
  }

  // Solar Weapons Bless (+4 AP Fire bonus damage!)
  if (atk.solarWeapons) {
    const fireRes = getElementalResistance(def, 'fire');
    const solarBonus = Math.max(0, Math.round((4 + rng.d6() - Math.floor(armorProt * 0.35)) * (1 - fireRes / 100)));
    hpDmg += solarBonus;
  }

  if (hpDmg <= 0) {
    if (shieldHit) {
      effects.push({ type: 'shield', x1: def.x, y1: def.y, x2: def.x, y2: def.y, text: 'SHIELD!' });
    }
    return;
  }

  // Anatomical Severe Wound Effects (Dom 6 Decapitation / Limb Sever / Head Concussion)
  const severeThreshold = Math.max(6, Math.ceil((def.unitBaseMaxHp || def.maxHp) * 0.5));
  if (activeType === 'slash' && hitLoc === 'head' && hpDmg >= severeThreshold) {
    if (!def.isPretender && !def.traits.has('undead') && !def.traits.has('mindless') && def.headCount === 1) {
      decapitated = true;
      hpDmg = Math.max(hpDmg, def.hp);
    } else {
      hpDmg = Math.round(hpDmg * 1.4);
      isCrit = true;
    }
  } else if (activeType === 'slash' && (hitLoc === 'arms' || hitLoc === 'legs') && hpDmg >= severeThreshold) {
    def.att = Math.max(1, def.att - 2);
    def.def = Math.max(1, def.def - 2);
  } else if (activeType === 'blunt' && hitLoc === 'head') {
    applyFatigue(def, 6, effects);
  }

  def.hp -= hpDmg;
  atk.damageDealt += hpDmg;

  effects.push({
    type: 'hit',
    x1: def.x,
    y1: def.y,
    x2: def.x,
    y2: def.y,
    color: decapitated ? '#ff2a2a' : isCrit ? '#ff4040' : cleanHit ? '#ff6452' : '#f0a654',
    text: decapitated ? 'DECAP!' : isCrit ? `CRIT -${hpDmg}` : `-${hpDmg}`,
  });

  // Life Drain (Chalice Vampires / Matriarch / Blood Devils)
  if (atk.traits.has('life_drain') && !def.traits.has('undead') && !def.traits.has('mindless')) {
    const drain = Math.max(1, Math.round(hpDmg * 0.35));
    atk.hp = Math.min(atk.maxHp, atk.hp + drain);
  }

  // Retaliation: Blood Surge / Blood Vengeance / Fire Shield / Frost Ward (Glacial Plate / Frost Armor)
  if (def.bloodReflect > 0 && hpDmg >= 3) {
    const refl = Math.max(1, Math.round(hpDmg * def.bloodReflect));
    atk.hp -= refl;
    if (atk.hp <= 0) {
      atk.hp = 0;
      field.remove(atk);
      def.kills++;
      effects.push({ type: 'death', x1: atk.x, y1: atk.y, x2: atk.x, y2: atk.y });
    }
  }
  if (def.fireShieldPower > 0 && atk.alive) {
    const fRes = getElementalResistance(atk, 'fire');
    const drnBurn = rng.drn(true);
    const drnP = rng.drn(true);
    const { protRoll: atkPR } = computeProtRoll(Math.max(0, atk.prot - atk.protPenalty), drnP.total, {
      defenderFatigue: atk.fatigue,
    });
    const burn = Math.max(0, Math.round((def.fireShieldPower + drnBurn.total - atkPR) * (1 - fRes / 100)));
    if (burn > 0) {
      atk.hp -= burn;
      if (atk.hp <= 0) {
        atk.hp = 0;
        field.remove(atk);
        def.kills++;
        effects.push({ type: 'death', x1: atk.x, y1: atk.y, x2: atk.x, y2: atk.y });
      }
    }
  }
  if (def.frostWard && atk.alive && !atk.traits.has('cold_immune') && !atk.traits.has('cold_res') && (atk.coldRes || 0) < 100) {
    atk.chillPenalty = Math.max(atk.chillPenalty, 2);
    applyFatigue(atk, 5, effects);
  }

  // Death check
  const killed = def.hp <= 0;
  if (killed) {
    def.hp = 0;
    field.remove(def);
    atk.kills++;
    effects.push({ type: 'death', x1: def.x, y1: def.y, x2: def.x, y2: def.y });
  }

  // Crisp Dom6 mathematical combat log line with clean text & detail separation!
  if (meleeLogCounterRef.count < 7 && (killed || isCrit || hpDmg >= 10 || atk.isCommander || def.isCommander || atk.isPretender || def.isPretender)) {
    meleeLogCounterRef.count++;
    const tag = decapitated ? 'DECAP' : isCrit ? 'CRIT' : cleanHit ? 'CLEAN' : 'SHIELD';
    const locTag = hitLoc === 'head' ? ' [HEAD]' : '';
    logs.push({
      round,
      category: 'melee',
      text: `${atk.name} strikes ${def.name} (${w.name}${locTag}) [${tag}] ⇒ ${hpDmg} DMG!${killed ? ' [SLAIN]' : ''}`,
      detail: `${activeType.toUpperCase()} Att ${atkSkill}+DRN(${drnA.total})=${attRoll} vs Def ${defSkill}+DRN(${drnD.total})=${baseDef} | Dmg ${dmgBase}+DRN(${drnDmg.total})=${dmgRoll} vs ${hitLoc} Prot ${effProt}+DRN(${drnProt.total})=${protRoll}`,
    });
  }

  // Trample / Melee AoE Cleave splash against smaller nearby targets
  if ((w.aoe > 0 || (atk.traits.has('trample') && def.size < atk.size)) && atk.alive) {
    const nearby = field.inRadius(def, def.side, 2.3)
      .filter((e) => e !== def)
      .slice(0, 2);
    for (const splashTarget of nearby) {
      const drnSP = rng.drn(true);
      const { protRoll: sProt } = computeProtRoll(Math.max(0, splashTarget.prot - splashTarget.protPenalty), drnSP.total, {
        defenderFatigue: splashTarget.fatigue,
      });
      const sDmg = Math.max(0, Math.round((dmgBase * 0.65 + rng.drn()) - sProt));
      if (sDmg > 0) {
        splashTarget.hp -= sDmg;
        atk.damageDealt += sDmg;
        if (splashTarget.hp <= 0) {
          splashTarget.hp = 0;
          field.remove(splashTarget);
          atk.kills++;
          effects.push({ type: 'death', x1: splashTarget.x, y1: splashTarget.y, x2: splashTarget.x, y2: splashTarget.y });
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Frame Snapshot Serialization (Matches BattleRenderer Schema 100%)
// ---------------------------------------------------------------------------

function compactFrameEffects(effects) {
  if (!effects || effects.length <= 72) return effects;
  const kept = [];
  let minorCount = 0;
  for (let i = 0; i < effects.length; i++) {
    const ef = effects[i];
    if (
      ef.type === 'spell' ||
      ef.type === 'summon' ||
      ef.type === 'rout' ||
      ef.type === 'death' ||
      ef.type === 'repel' ||
      ef.type === 'heal'
    ) {
      kept.push(ef);
    } else if (minorCount < 56) {
      kept.push(ef);
      minorCount++;
    }
  }
  return kept;
}

function snapshotFrame(round, combatants, effects, logs) {
  let attackerAlive = 0;
  let defenderAlive = 0;
  let attackerSummonsAlive = 0;
  let defenderSummonsAlive = 0;
  const n = combatants.length;
  const units = new Array(n);
  for (let i = 0; i < n; i++) {
    const u = combatants[i];
    const isActive = u.alive && !u.fled;
    if (!isActive && u.finalFrame) {
      units[i] = u.finalFrame;
      continue;
    }
    if (isActive) {
      const heads = u.headCount || 1;
      if (u.side === 'attacker') {
        if (u.isSummon) attackerSummonsAlive += heads;
        else attackerAlive += heads;
      } else {
        if (u.isSummon) defenderSummonsAlive += heads;
        else defenderAlive += heads;
      }
    }
    units[i] = {
      id: u.id,
      side: u.side,
      unitId: u.unitId,
      name: u.name,
      spriteArchetype: u.spriteArchetype,
      role: u.role,
      isCommander: u.isCommander,
      isPretender: u.isPretender,
      isSummon: Boolean(u.isSummon),
      tx: u.tx,
      ty: u.ty,
      size: u.size,
      x: u.x,
      y: u.y,
      hp: u.hp > 0 ? Math.round(u.hp) : 0,
      maxHp: Math.round(u.maxHp),
      fatigue: Math.round(u.fatigue),
      morale: u.morale,
      routing: u.routing,
      alive: u.alive,
      dead: !u.alive,
      fled: u.fled,
      status: !u.alive ? 'dead' : u.fled ? 'routed' : u.routing ? 'routing' : 'active',
      unconscious: u.unconscious,
      blessed: u.blessed,
      ethereal: u.traits.has('ethereal'),
      facing: u.facing,
      dirX: u.dirX,
      dirY: u.dirY,
      action: u.alive ? u.action : 'dead',
      animSeed: u.animSeed,
    };
    if (!isActive) u.finalFrame = units[i];
  }
  return {
    round,
    attackerAlive,
    defenderAlive,
    attackerSummonsAlive,
    defenderSummonsAlive,
    attackerTotalAlive: attackerAlive + attackerSummonsAlive,
    defenderTotalAlive: defenderAlive + defenderSummonsAlive,
    units,
    effects: compactFrameEffects(effects),
    logs,
  };
}

// ---------------------------------------------------------------------------
// Survivor Summary Mapper (Maps Combatants Back to Strategic Armies)
// ---------------------------------------------------------------------------

function buildSideSurvivorSummary(side, sideSpec, combatants, sideWon, rng, builtInfo = null) {
  const byArmy = new Map();
  const initArmy = (armyId) => {
    if (!byArmy.has(armyId)) {
      byArmy.set(armyId, {
        armyId,
        commanderAlive: false,
        commanderHp: 0,
        commanderUnitId: null,
        subCommanders: [], // surviving sub-commanders: { subCommanderIndex, unitId, hp }
        squadCounts: new Map(), // unitId -> surviving count
      });
    }
    return byArmy.get(armyId);
  };

  if (Array.isArray(sideSpec.armies)) {
    for (const a of sideSpec.armies) {
      if (a?.id) {
        const entry = initArmy(a.id);
        entry.commanderUnitId = a.commanderUnitId || null;
      }
    }
  }

  let survivedCount = 0;
  const nonArmyCounts = new Map();

  for (const u of combatants) {
    if (u.side !== side || u.isSummon || !u.alive) continue;

    // Routing units from the losing side suffer 25% pursuit casualties
    let survivingHeads = 0;
    if (u.headCount === 1) {
      if (!sideWon && u.routing && !u.isPretender && rng.chance(0.25)) {
        survivingHeads = 0;
      } else {
        survivingHeads = 1;
      }
    } else {
      const hpFrac = clamp(u.hp / Math.max(1, u.maxHp), 0.1, 1);
      survivingHeads = Math.max(1, Math.min(u.headCount, Math.ceil(u.headCount * hpFrac)));
      if (!sideWon && u.routing) {
        survivingHeads = Math.max(0, Math.floor(survivingHeads * 0.75));
      }
    }

    if (survivingHeads <= 0) continue;
    survivedCount += survivingHeads;

    if (u.armyId) {
      const entry = initArmy(u.armyId);
      if (u.isCommander) {
        const persistedHp = Math.max(
          1,
          Math.min(u.campaignMaxHp || u.maxHp, Math.round(u.hp - (u.tempBattleHpBonus || 0)))
        );
        if (u.subCommanderIndex >= 0) {
          entry.subCommanders.push({
            subCommanderIndex: u.subCommanderIndex,
            unitId: u.unitId,
            hp: persistedHp,
          });
        } else {
          entry.commanderAlive = true;
          entry.commanderHp = persistedHp;
        }
      } else {
        entry.squadCounts.set(u.unitId, (entry.squadCounts.get(u.unitId) || 0) + survivingHeads);
      }
    } else {
      nonArmyCounts.set(u.unitId, (nonArmyCounts.get(u.unitId) || 0) + survivingHeads);
    }
  }

  // Account for tactical reserve troops/commanders beyond MAX_ENTITIES_PER_SIDE
  // proportionally to deployed survival (100% conservation when 0 deployed casualties).
  const reserves = builtInfo?.reserves;
  if (reserves && (reserves.troops?.length || reserves.commanders?.length)) {
    const deployedStart = Math.max(1, builtInfo.deployedStartCount || 1);
    const survivalFrac = clamp(survivedCount / deployedStart, 0, 1);
    for (const cmd of reserves.commanders || []) {
      const alive = survivalFrac >= 1 || (sideWon && survivalFrac > 0) || rng.chance(survivalFrac);
      if (!alive) continue;
      survivedCount += 1;
      const hp = Math.max(1, cmd.currentHp || cmd.unitDef?.hp || 10);
      if (cmd.armyId) {
        const entry = initArmy(cmd.armyId);
        if (cmd.subCommanderIndex >= 0) {
          entry.subCommanders.push({
            subCommanderIndex: cmd.subCommanderIndex,
            unitId: cmd.unitDef.id,
            hp,
          });
        } else {
          entry.commanderAlive = true;
          entry.commanderHp = hp;
        }
      } else {
        nonArmyCounts.set(cmd.unitDef.id, (nonArmyCounts.get(cmd.unitDef.id) || 0) + 1);
      }
    }
    for (const sq of reserves.troops || []) {
      const kept = survivalFrac >= 1 ? sq.count : Math.round(sq.count * survivalFrac);
      if (kept <= 0) continue;
      survivedCount += kept;
      if (sq.armyId) {
        const entry = initArmy(sq.armyId);
        entry.squadCounts.set(sq.unitDef.id, (entry.squadCounts.get(sq.unitDef.id) || 0) + kept);
      } else {
        nonArmyCounts.set(sq.unitDef.id, (nonArmyCounts.get(sq.unitDef.id) || 0) + kept);
      }
    }
  }

  const armySummaries = [];
  for (const entry of byArmy.values()) {
    const squads = [];
    for (const [unitId, count] of entry.squadCounts.entries()) {
      if (count > 0) squads.push({ unitId, count });
    }
    armySummaries.push({
      armyId: entry.armyId,
      commanderAlive: entry.commanderAlive,
      commanderHp: entry.commanderHp,
      commanderUnitId: entry.commanderUnitId,
      subCommanders: entry.subCommanders.sort((a, b) => a.subCommanderIndex - b.subCommanderIndex),
      squads,
    });
  }

  const garrisonSurvivors = [];
  for (const [unitId, count] of nonArmyCounts.entries()) {
    if (count > 0) garrisonSurvivors.push({ unitId, count });
  }

  return { survivedCount, armySummaries, garrisonSurvivors };
}

// ---------------------------------------------------------------------------
// Main Entry Point: simulateBattle
// ---------------------------------------------------------------------------

const TERRAIN_BASE_HEAT = {
  tundra: -2,
  highlands: -1,
  coast: 0,
  forest: 0,
  plains: 0,
  swamp: 0,
  wastes: 2,
  desert: 2,
};

function computeBattleClimateHeat(context, attackerSpec, defenderSpec) {
  if (typeof context.climateHeat === 'number' && Number.isFinite(context.climateHeat)) {
    return clamp(context.climateHeat, -4, 4);
  }
  const terrainHeat = TERRAIN_BASE_HEAT[context.terrain] ?? 0;
  const seasonShift = context.coldShift || 0;
  let domScaleHeat = 0;
  if (typeof context.dominantScaleHeat === 'number') {
    domScaleHeat = context.dominantScaleHeat;
  } else if (defenderSpec.inFriendlyDominion) {
    domScaleHeat = defenderSpec.scales?.heat || 0;
  } else if (attackerSpec.inFriendlyDominion) {
    domScaleHeat = attackerSpec.scales?.heat || 0;
  }
  const worldGlobals = new Set([
    ...(context.activeGlobalIds || []),
    ...(attackerSpec.activeGlobals || []),
    ...(defenderSpec.activeGlobals || []),
  ]);
  const globalHeat = (worldGlobals.has('grip_of_winter') ? -2 : 0) + (worldGlobals.has('eternal_pyre') ? 1 : 0);
  return clamp(terrainHeat + seasonShift + domScaleHeat + globalHeat, -4, 4);
}

export function simulateBattle(attackerSpec, defenderSpec, context = {}, seed = Date.now()) {
  const rng = new SeededRNG((seed >>> 0) || 0xB4771E);
  const battleClimateHeat = computeBattleClimateHeat(context, attackerSpec, defenderSpec);

  const atkBuilt = buildSideUnits(attackerSpec, defenderSpec, 'attacker', context, rng, 'atk');
  const defBuilt = buildSideUnits(defenderSpec, attackerSpec, 'defender', context, rng, 'def');

  const combatants = [...atkBuilt.combatants, ...defBuilt.combatants];
  const field = new Battlefield();
  const hostSize = Math.max(atkBuilt.combatants.length, defBuilt.combatants.length);
  deploySide(field, atkBuilt.combatants, 'attacker', attackerSpec.formation || 'line', hostSize);
  deploySide(field, defBuilt.combatants, 'defender', defenderSpec.formation || 'line', hostSize);

  // Permanent starting HP (never inflated by temporary summons) & per-squad starting HP
  const atkStartHp = atkBuilt.combatants.reduce((s, u) => s + u.maxHp, 0) || 1;
  const defStartHp = defBuilt.combatants.reduce((s, u) => s + u.maxHp, 0) || 1;
  const squadStartHp = new Map();
  const squadMoraleTier = new Map();
  for (const u of combatants) {
    if (!u.isSummon) {
      squadStartHp.set(u.squadKey, (squadStartHp.get(u.squadKey) || 0) + u.maxHp);
      squadMoraleTier.set(u.squadKey, 0);
    }
  }
  const cmdShockApplied = { attacker: false, defender: false };

  const atkKnownSpells = getKnownCombatSpells(attackerSpec);
  const defKnownSpells = getKnownCombatSpells(defenderSpec);

  const atkGemVault = { ...(context.attackerGemVault || {}) };
  const defGemVault = { ...(context.defenderGemVault || {}) };
  const atkGemsSpent = {};
  const defGemsSpent = {};

  const frames = [];
  const allLogs = [];
  const summonCounterRef = { next: 1 };

  // Frame 0: Opening Deployment
  const openingLog = {
    round: 0,
    category: 'system',
    text: `Battle of ${context.provinceName || 'the Ashlands'}: ${attackerSpec.nationName || 'Attackers'} (${atkBuilt.startCount}) assault ${defenderSpec.nationName || 'Defenders'} (${defBuilt.startCount})!`,
  };
  allLogs.push(openingLog);
  frames.push(snapshotFrame(0, combatants, [], [openingLog]));

  let roundsExecuted = 0;
  // Main Round-by-Round Loop
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    if (!atkBuilt.combatants.length || !defBuilt.combatants.length) break;
    roundsExecuted = round;
    const effects = [];
    const logs = [];

    // --- PHASE 1: Status, Fatigue KO BEFORE Recovery, Regeneration & Berserk ---
    for (const u of combatants) {
      if (!u.alive || u.fled) continue;
      u.action = 'idle';
      u.attacksTakenThisRound = 0;
      u.repelUsesThisRound = 0;
      u.roundStartHp = u.hp;
      if (u.webTurns > 0) u.webTurns--;
      if (u.webImmuneTurns > 0) u.webImmuneTurns--;
      if (u.stunTurns > 0) u.stunTurns--;

      // 1a. Check fatigue >= 200 overflow and >= 100 unconsciousness BEFORE passive recovery!
      if (u.fatigue >= 200) {
        const overDmg = Math.max(1, Math.floor((u.fatigue - 190) / 10));
        u.hp -= overDmg;
        if (u.hp <= 0) {
          u.hp = 0;
          field.remove(u);
          effects.push({ type: 'death', x1: u.x, y1: u.y, x2: u.x, y2: u.y });
          continue;
        }
      }

      const wasUnconscious = u.unconscious;
      const hitThreshold = u.fatigue >= 100;
      if (hitThreshold && !u.unconscious) {
        u.unconscious = true;
        u.koThisRound = true;
      }

      // 1b. Passive fatigue recovery: if newly knocked KO at >= 100, STAY unconscious for at least this full round
      if (u.unconscious) {
        u.fatigue = Math.max(0, u.fatigue - 12);
        if (wasUnconscious && !u.koThisRound && u.fatigue < 100) {
          u.unconscious = false;
        }
        u.koThisRound = false;
      } else {
        u.fatigue = Math.max(0, u.fatigue - 3);
      }

      // Blightmoor toxic battlefield miasma aura (slow poison attrition on non-resistant foes)
      if (u.blightPoisonAura && round >= 3 && round % 3 === 0 && !u.traits.has('undead') && !u.traits.has('mindless')) {
        const pRes = getElementalResistance(u, 'poison');
        if (pRes < 80) {
          u.hp = Math.max(1, u.hp - 1);
          applyFatigue(u, 3, effects);
        }
      }

      // Climate Heat/Cold mismatch fatigue (extreme Cold <= -2 or Heat >= +2 drains unresistant living units)
      if (
        Math.abs(battleClimateHeat) >= 2 &&
        !u.traits.has('undead') &&
        !u.traits.has('mindless')
      ) {
        const diff = battleClimateHeat - (u.preferredHeat ?? 0);
        if (battleClimateHeat <= -2 && diff <= -2) {
          if (!u.traits.has('cold_immune') && getElementalResistance(u, 'cold') < 50) {
            applyFatigue(u, Math.abs(diff) >= 4 ? 2 : 1, effects);
          }
        } else if (battleClimateHeat >= 2 && diff >= 2) {
          if (!u.traits.has('fire_immune') && getElementalResistance(u, 'fire') < 50) {
            applyFatigue(u, Math.abs(diff) >= 4 ? 2 : 1, effects);
          }
        }
      }

      // Regeneration tick
      if (u.regenPct > 0 && u.hp < u.maxHp) {
        const heal = Math.max(1, Math.round((u.maxHp * u.regenPct) / 100));
        u.hp = Math.min(u.maxHp, u.hp + heal);
        if (heal >= 4 && (u.isCommander || u.isPretender || u.maxHp >= 40)) {
          effects.push({ type: 'heal', x1: u.x, y1: u.y, x2: u.x, y2: u.y, color: '#7ce886', text: `+${heal}` });
        }
      }

      // Berserk trigger when wounded
      if (u.traits.has('berserk') && !u.berserkActive && u.hp < u.maxHp * 0.85) {
        u.berserkActive = true;
        u.str += 3;
        u.att += 3;
        u.def = Math.max(2, u.def - 2);
        if (u.morale < 40) u.morale += 5;
        logs.push({ round, category: 'morale', text: `${u.name} erupts into BERSERK fury (+3 Str, +3 Att)!` });
      }
    }

    // --- PHASE 2: Spellcasting Phase (Mages & Pretenders, with dead/KO/rout guard!) ---
    const casters = [];
    for (let i = 0; i < combatants.length; i++) {
      const u = combatants[i];
      if (u.hasMagic && u.alive && !u.fled && !u.unconscious && !u.routing && u.stunTurns === 0 && u.fatigue < 90) {
        casters.push(u);
      }
    }
    const castThisRound = new Set();
    let castingSide = null;
    const allies = [];
    let enemies = [];
    let sideSummonCount = 0;

    for (const caster of casters) {
      // Re-check alive/conscious/non-routing RIGHT before casting (earlier spells can kill/KO/rout!)
      if (!caster.alive || caster.fled || caster.unconscious || caster.routing || caster.stunTurns > 0 || caster.fatigue >= 90) {
        continue;
      }
      const isAtk = caster.side === 'attacker';
      // Consecutive mages share target lists until a spell changes the roster.
      if (castingSide !== caster.side) {
        castingSide = caster.side;
        allies.length = enemies.length = sideSummonCount = 0;
        for (const u of combatants) {
          if (!u.alive || u.fled) continue;
          if (u.side === castingSide) {
            allies.push(u);
            if (u.isSummon) sideSummonCount++;
          } else if (!u.routing) {
            enemies.push(u);
          }
        }
      }
      if (enemies.length === 0) continue;

      const spell = chooseSpellForCaster(
        caster,
        round,
        isAtk ? atkKnownSpells : defKnownSpells,
        isAtk ? atkGemVault : defGemVault,
        allies,
        enemies,
        sideSummonCount,
        field
      );
      if (!spell) continue;

      const beforeCast = combatants.length;
      const kills = caster.kills;
      const didCast = executeSpell({
        field,
        caster,
        spell,
        round,
        allies,
        enemies,
        allCombatants: combatants,
        gemVault: isAtk ? atkGemVault : defGemVault,
        gemsSpentTracker: isAtk ? atkGemsSpent : defGemsSpent,
        sideSpec: isAtk ? attackerSpec : defenderSpec,
        opponentSpec: isAtk ? defenderSpec : attackerSpec,
        context,
        rng,
        effects,
        logs,
        summonCounterRef,
        sideSummonCount,
      });
      if (didCast) castThisRound.add(caster.id);
      for (let i = beforeCast; i < combatants.length; i++) {
        allies.push(combatants[i]);
        sideSummonCount++;
      }
      if (caster.kills !== kills || spell.effect === 'fear_debuff') {
        enemies = enemies.filter((u) => u.alive && !u.routing);
      }
    }

    // --- PHASE 3: Each successful step claims space before the next unit moves. ---
    const livingAtk = [];
    const livingDef = [];
    let backlineAtk = false, backlineDef = false;
    for (let i = 0; i < combatants.length; i++) {
      const u = combatants[i];
      if (!u.alive || u.routing || u.fled) continue;
      if (u.side === 'attacker') {
        livingAtk.push(u);
        if (u.backline) backlineAtk = true;
      } else {
        livingDef.push(u);
        if (u.backline) backlineDef = true;
      }
    }

    for (let i = 0; i < combatants.length; i++) {
      const u = combatants[i];
      if (!u.alive || u.fled || u.unconscious || u.stunTurns > 0) continue;

      if (u.routing) {
        field.retreat(u);
        continue;
      }

      if (u.webTurns > 0 || castThisRound.has(u.id)) continue;

      const enemies = u.side === 'attacker' ? livingDef : livingAtk;
      if (enemies.length === 0) continue;

      const flank = u.traits.has('flying') && !u.weapon.range &&
        (u.side === 'attacker' ? backlineDef : backlineAtk);
      // A distant cavalry wing should not pull both infantry lines off the road.
      const holdLane = !flank && u.role !== 'cavalry' && !u.weapon.range &&
        (u.side === 'attacker' ? u.tx < TILES_W / 2 - 6 : u.tx >= TILES_W / 2 + 6);
      const target = field.findNearestEnemy(u, flank, holdLane ? 9 : 1);
      if (!target) continue;
      setUnitHeading(u, target.x - u.x, target.y - u.y);
      const rangeSq = u.weapon.range && u.ammo ? (missileReach(u) * .85) ** 2 : 0;
      field.advance(u, target.tx, target.ty, rangeSq, target);
    }

    // --- PHASE 4: Ranged & Siege Volleys (with dead/KO/rout guard!) ---
    const rangedLogRef = { count: 0 };
    const rangedShooters = [];
    for (let i = 0; i < combatants.length; i++) {
      const u = combatants[i];
      if (u.alive && !u.fled && !u.unconscious && !u.routing && u.stunTurns === 0 && !castThisRound.has(u.id) && u.weapon.range > 0 && u.ammo > 0) {
        rangedShooters.push(u);
      }
    }

    for (let sIdx = 0; sIdx < rangedShooters.length; sIdx++) {
      const shooter = rangedShooters[sIdx];
      // Re-check alive/conscious/non-routing RIGHT before firing
      if (!shooter.alive || shooter.fled || shooter.unconscious || shooter.routing || shooter.stunTurns > 0 || shooter.ammo <= 0) {
        continue;
      }
      const maxReach = missileReach(shooter);
      if (shooter.size < 4 && !shooter.isPretender && field.adjacentEnemy(shooter)) continue;
      const nearest = field.findNearestEnemy(shooter);
      if (!nearest || distanceSqInPaces(shooter, nearest) > maxReach * maxReach) continue;

      // Loose along the shooter's lane rather than focusing every volley
      // on the first roster entry in the much larger firing envelope.
      const target = rng.chance(0.65) ? nearest : rng.pick(field.inRadius(shooter, nearest.side, maxReach));
      resolveRangedAttack(shooter, target, field, round, context, rng, effects, logs, rangedLogRef);
    }

    // --- PHASE 5: Melee Clash (Sorted by AP / Swiftness, squared distance!) ---
    const meleeLogRef = { count: 0 };
    const meleeOrder = [];
    for (let i = 0; i < combatants.length; i++) {
      const u = combatants[i];
      if (u.alive && !u.fled && !u.unconscious && !u.routing && u.stunTurns === 0 && !castThisRound.has(u.id) && u.action !== 'ranged') {
        meleeOrder.push(u);
      }
    }
    meleeOrder.sort((a, b) => b.ap - a.ap);

    for (let mIdx = 0; mIdx < meleeOrder.length; mIdx++) {
      const atk = meleeOrder[mIdx];
      if (!atk.alive || atk.fled || atk.unconscious || atk.routing || atk.stunTurns > 0) continue;
      const enemies = atk.side === 'attacker' ? livingDef : livingAtk;
      if (enemies.length === 0) continue;

      let target = field.adjacentEnemy(atk);
      if (!target) continue;

      const numAttacks = Math.max(1, atk.weapon.attacks || 1);
      for (let swing = 0; swing < numAttacks; swing++) {
        if (!atk.alive || atk.unconscious || atk.routing || !target.alive) break;
        resolveMeleeStrike(atk, target, field, round, rng, effects, logs, meleeLogRef);
        if (!target.alive && swing + 1 < numAttacks) {
          target = field.adjacentEnemy(atk);
          if (!target) break;
        }
      }
      // Dominions 6 Dual-Wield Off-Hand Strike (-2 Attack penalty)
      if (atk.offhandWeapon && atk.alive && !atk.unconscious && !atk.routing) {
        if (!target || !target.alive) target = field.adjacentEnemy(atk);
        if (target && target.alive) {
          resolveMeleeStrike(atk, target, field, round, rng, effects, logs, meleeLogRef, atk.offhandWeapon, 2);
        }
      }
    }

    // --- PHASE 6: Squad Morale, Commander Death Shock (-4), & Leaderless Undead Crumble ---
    for (const side of ['attacker', 'defender']) {
      const sideUnits = [];
      const permanentUnits = [];
      const enemies = [];
      const fearEnemies = [];
      for (let i = 0; i < combatants.length; i++) {
        const u = combatants[i];
        if (!u.alive || u.fled) continue;
        if (u.side === side) {
          sideUnits.push(u);
          if (!u.isSummon) permanentUnits.push(u);
        } else if (!u.routing) {
          enemies.push(u);
          if (u.traits.has('fear')) fearEnemies.push(u);
        }
      }
      const sideStartHp = side === 'attacker' ? atkStartHp : defStartHp;
      const startCmdCount = side === 'attacker' ? atkBuilt.startCommanders : defBuilt.startCommanders;

      // Exclude temporary summoned units when calculating permanent surviving HP ratio!
      let permAliveHp = 0;
      const squadCurHp = new Map();
      const livingCommanders = [];
      const activeLeaders = [];
      for (let i = 0; i < permanentUnits.length; i++) {
        const u = permanentUnits[i];
        permAliveHp += u.hp;
        squadCurHp.set(u.squadKey, (squadCurHp.get(u.squadKey) || 0) + u.hp);
        if (u.isCommander || u.isPretender) {
          livingCommanders.push(u);
          if (!u.routing && !u.unconscious) activeLeaders.push(u);
        }
      }
      const aliveRatio = permAliveHp / sideStartHp;
      const allCommandersDead = startCmdCount > 0 && livingCommanders.length === 0;

      // Leaderless Mindless Undead Crumble if shattered (< 28% permanent HP and no commander alive)
      if (activeLeaders.length === 0 && aliveRatio < 0.28 && round >= 6) {
        for (let i = 0; i < sideUnits.length; i++) {
          const u = sideUnits[i];
          if (u.traits.has('undead') && u.traits.has('mindless')) {
            const crumbleDmg = Math.max(2, Math.round(u.maxHp * 0.22));
            u.hp -= crumbleDmg;
            if (u.hp <= 0) {
              u.hp = 0;
              field.remove(u);
              effects.push({ type: 'death', x1: u.x, y1: u.y, x2: u.x, y2: u.y });
            }
          }
        }
      }

      // Track squads that actually suffered combat damage/deaths this round (fleeing off-map doesn't trigger cascades)
      const squadDamagedThisRound = new Set();
      for (let i = 0; i < combatants.length; i++) {
        const u = combatants[i];
        if (u.side === side && !u.isSummon && u.roundStartHp > 0 && u.hp < u.roundStartHp) {
          squadDamagedThisRound.add(u.squadKey);
        }
      }

      // Living Morale: Dominions 6 Squad Casualty Milestones (50% / 65% / 80% / 90%), Fear, Army Collapse (<35%) & One-Time Commander Shock
      const fearRadiusSq = 2.0 * 2.0;
      const leaderRadiusSq = 24.0 * 24.0;
      const cmdJustDied = allCommandersDead && !cmdShockApplied[side];
      if (cmdJustDied) cmdShockApplied[side] = true;
      const hasAnyActiveLeader = activeLeaders.length > 0;
      const squadCrossedTier = new Set();
      for (const [sKey, sStart] of squadStartHp.entries()) {
        if (!String(sKey).startsWith(`${side}_`)) continue;
        const sCur = squadCurHp.get(sKey) ?? 0;
        const lossFrac = 1 - sCur / (sStart || 1);
        const tier = lossFrac >= 0.9 ? 4 : lossFrac >= 0.8 ? 3 : lossFrac >= 0.65 ? 2 : lossFrac >= 0.5 ? 1 : 0;
        const prevTier = squadMoraleTier.get(sKey) || 0;
        if (tier > prevTier && squadDamagedThisRound.has(sKey)) {
          squadMoraleTier.set(sKey, tier);
          squadCrossedTier.add(sKey);
        }
      }

      for (let i = 0; i < sideUnits.length; i++) {
        const u = sideUnits[i];
        if (!u.alive || u.routing || u.unconscious) continue;
        if (u.fearCooldown > 0) u.fearCooldown--;
        if (u.morale >= 40 || u.traits.has('mindless') || u.isPretender) continue;

        const sqStart = squadStartHp.get(u.squadKey) || u.maxHp || 1;
        const sqCur = squadCurHp.get(u.squadKey) ?? u.hp;
        const squadLossFrac = 1 - sqCur / sqStart;
        const squadTookLoss = squadDamagedThisRound.has(u.squadKey);
        const squadHeavyLoss = !u.isSummon && squadCrossedTier.has(u.squadKey);

        const dmgTakenThisRound = (u.roundStartHp ?? u.hp) - u.hp;
        const heavyHit =
          dmgTakenThisRound >= u.maxHp * 0.6 &&
          u.hp <= u.maxHp * 0.25 &&
          (squadLossFrac >= 0.35 || aliveRatio < 0.55);

        let nearFear = false;
        if (!u.fearImmune && !u.fearCooldown && fearEnemies.length > 0) {
          for (let f = 0; f < fearEnemies.length; f++) {
            if (distanceSqInPaces(u, fearEnemies[f]) <= fearRadiusSq) {
              nearFear = true;
              u.fearCooldown = 4;
              break;
            }
          }
        }
        const armyBreaking = aliveRatio < 0.32 && (squadTookLoss || round % 4 === 0);

        if (!heavyHit && !nearFear && !armyBreaking && !squadHeavyLoss && !cmdJustDied) continue;

        let leaderBonus = hasAnyActiveLeader ? 1 : 0;
        for (let l = 0; l < activeLeaders.length; l++) {
          const ldr = activeLeaders[l];
          if (distanceSqInPaces(u, ldr) <= leaderRadiusSq) {
            const b = ldr.isPretender ? 3 : 2;
            if (b > leaderBonus) leaderBonus = b;
          }
        }
        const survivorMod = aliveRatio < 0.35 ? -Math.min(4, Math.ceil((0.35 - aliveRatio) * 12)) : 0;
        const squadMod = squadLossFrac >= 0.5 ? -Math.min(4, 1 + Math.floor((squadLossFrac - 0.5) * 8)) : 0;
        const cmdDeadPenalty = cmdJustDied ? -3 : allCommandersDead ? -2 : 0;
        const fearPenalty = nearFear ? -1 : 0;

        const mRoll = u.morale + leaderBonus + survivorMod + squadMod + cmdDeadPenalty + fearPenalty + rng.drn();
        const dc = 11 + rng.drn();

        if (mRoll < dc) {
          u.routing = true;
          effects.push({ type: 'rout', x1: u.x, y1: u.y, x2: u.x, y2: u.y, text: 'ROUT!' });
          logs.push({
            round,
            category: 'morale',
            text: `${u.name} breaks morale and ROUTS!`,
            detail: `Morale roll ${mRoll} vs DC ${dc}${cmdJustDied ? ' (Commander slain -3)' : armyBreaking ? ' (Army breaking)' : squadHeavyLoss ? ' (Squad >50% lost)' : nearFear ? ' (Fear)' : ' (Heavy wound)'}`,
          });
        }
      }
    }

    for (const l of logs) allLogs.push(l);
    frames.push(snapshotFrame(round, combatants, effects, logs));

    // Immediate victory check when all enemies dead or routed off-field
    const remAtkFight = livingAtk.some((u) => u.alive && !u.routing);
    const remDefFight = livingDef.some((u) => u.alive && !u.routing);
    if (!remAtkFight || !remDefFight) {
      break;
    }
  }

  // Finish the retreat visually without simulating extra attacks or casualties.
  const retreating = combatants.filter((u) => u.alive && u.routing && !u.fled);
  if (retreating.length && roundsExecuted < MAX_ROUNDS) {
    for (const u of combatants) u.action = 'idle';
    for (let left = Math.min(2, MAX_ROUNDS - roundsExecuted); left > 0; left--) {
      for (const u of retreating) {
        if (u.fled) continue;
        field.retreat(u);
        // Fade stragglers at their last legal position rather than teleporting through a line.
        if (!u.fled && left === 1) field.remove(u, true);
      }
      frames.push(snapshotFrame(++roundsExecuted, combatants, [], []));
    }
  }

  // --- POST-BATTLE RESOLUTION (Permanent vs Temporary Summons Checked!) ---
  const finalAtkPermPower = combatants
    .filter((u) => u.side === 'attacker' && !u.isSummon && u.alive && !u.fled && !u.routing)
    .reduce((s, u) => s + u.hp, 0);
  const finalDefPermPower = combatants
    .filter((u) => u.side === 'defender' && !u.isSummon && u.alive && !u.fled && !u.routing)
    .reduce((s, u) => s + u.hp, 0);

  const finalAtkAllPower = combatants
    .filter((u) => u.side === 'attacker' && u.alive && !u.fled && !u.routing)
    .reduce((s, u) => s + u.hp, 0);
  const finalDefAllPower = combatants
    .filter((u) => u.side === 'defender' && u.alive && !u.fled && !u.routing)
    .reduce((s, u) => s + u.hp, 0);

  let winner = 'defender';
  if (finalAtkPermPower > 0 && finalDefAllPower === 0) winner = 'attacker';
  else if (finalAtkPermPower === 0) winner = 'defender'; // Summon-only force cannot conquer!
  else if (finalDefPermPower === 0 && finalAtkPermPower > 0) winner = 'attacker';
  else if (finalAtkAllPower > finalDefAllPower * 1.15) winner = 'attacker';
  else if (finalDefAllPower > finalAtkAllPower * 1.15) winner = 'defender';
  else winner = finalAtkPermPower > finalDefPermPower ? 'attacker' : 'defender';

  const atkSummary = buildSideSurvivorSummary('attacker', attackerSpec, combatants, winner === 'attacker', rng, atkBuilt);
  const defSummary = buildSideSurvivorSummary('defender', defenderSpec, combatants, winner === 'defender', rng, defBuilt);

  // Double-check attacker has at least 1 permanent survivor to hold the field
  if (winner === 'attacker' && atkSummary.survivedCount <= 0) {
    winner = 'defender';
  }

  const atkLosses = Math.max(0, atkBuilt.startCount - atkSummary.survivedCount);
  const defLosses = Math.max(0, defBuilt.startCount - defSummary.survivedCount);

  // Corpses created (fallen non-undead, non-demon, non-mindless living soldiers)
  let corpsesCreated = 0;
  for (const u of combatants) {
    if (u.isSummon || u.alive) continue;
    if (!u.traits.has('undead') && !u.traits.has('demon') && !u.traits.has('mindless')) {
      corpsesCreated += u.headCount;
    }
  }

  // Pale Shroud Necromantic Post-Battle Reanimation (30% of fallen living raised as Skeletons!)
  const reanimatedUnits = [];
  const winnerFaction = winner === 'attacker' ? attackerSpec.factionId : defenderSpec.factionId;
  if (winnerFaction === 'shroud' && corpsesCreated > 0) {
    const raised = Math.max(1, Math.floor(corpsesCreated * 0.3));
    reanimatedUnits.push({ unitId: 'shroud_skeleton', count: raised });
  }

  // Determine Battle MVP
  let mvpUnit = combatants[0] || null;
  let bestMvpScore = -1;
  for (const u of combatants) {
    const sc = u.damageDealt + u.kills * 25;
    if (sc > bestMvpScore) {
      bestMvpScore = sc;
      mvpUnit = u;
    }
  }
  const mvp = mvpUnit
    ? {
        name: mvpUnit.name,
        side: mvpUnit.side,
        damageDealt: Math.round(mvpUnit.damageDealt),
        kills: mvpUnit.kills,
      }
    : { name: 'None', side: winner, damageDealt: 0, kills: 0 };

  const endLog = {
    round: roundsExecuted,
    category: 'system',
    text:
      winner === 'attacker'
        ? `VICTORY for ${attackerSpec.nationName || 'Attackers'}! (${atkSummary.survivedCount} survived, ${defLosses} enemies fallen)`
        : `${defenderSpec.nationName || 'Defenders'} HOLD THE FIELD! (${defSummary.survivedCount} survived, ${atkLosses} attackers repulsed)`,
  };
  allLogs.push(endLog);
  if (frames.length > 0) {
    frames[frames.length - 1].logs.push(endLog);
  }

  const atkSummonedCount = combatants
    .filter((u) => u.side === 'attacker' && u.isSummon)
    .reduce((s, u) => s + (u.headCount || 1), 0);
  const defSummonedCount = combatants
    .filter((u) => u.side === 'defender' && u.isSummon)
    .reduce((s, u) => s + (u.headCount || 1), 0);
  const atkSurvivingSummons = combatants
    .filter((u) => u.side === 'attacker' && u.isSummon && u.alive && !u.fled)
    .reduce((s, u) => s + (u.headCount || 1), 0);
  const defSurvivingSummons = combatants
    .filter((u) => u.side === 'defender' && u.isSummon && u.alive && !u.fled)
    .reduce((s, u) => s + (u.headCount || 1), 0);

  return {
    id: context.battleId || `battle_${seed}`,
    tileSize: TILE_SIZE,
    tilesW: TILES_W,
    tilesH: TILES_H,
    fieldWidth: FIELD_W,
    fieldHeight: FIELD_H,
    gridW: FIELD_W,
    gridH: FIELD_H,
    turn: context.turn || 1,
    provinceId: context.provinceId ?? 0,
    provinceName: context.provinceName || 'Unknown Province',
    terrain: context.terrain || 'plains',
    spire: context.spire || null,
    climateHeat: battleClimateHeat,
    attacker: {
      nationId: attackerSpec.nationId || null,
      nationName: attackerSpec.nationName || 'Attackers',
      color: attackerSpec.color || '#b83c3c',
      secondaryColor: attackerSpec.secondaryColor || '#e0bd72',
      factionId: attackerSpec.factionId || null,
      startCount: atkBuilt.startCount,
      initialCount: atkBuilt.startCount,
      survivedCount: atkSummary.survivedCount,
      currentAlive: atkSummary.survivedCount,
      permanentSurvivors: atkSummary.survivedCount,
      summonedCount: atkSummonedCount,
      survivingSummons: atkSurvivingSummons,
      totalAlive: atkSummary.survivedCount + atkSurvivingSummons,
      losses: atkLosses,
      gemsSpent: atkGemsSpent,
    },
    defender: {
      nationId: defenderSpec.nationId || null,
      nationName: defenderSpec.nationName || 'Defenders',
      color: defenderSpec.color || '#4c6b8a',
      secondaryColor: defenderSpec.secondaryColor || '#c8cfd9',
      factionId: defenderSpec.factionId || null,
      startCount: defBuilt.startCount,
      initialCount: defBuilt.startCount,
      survivedCount: defSummary.survivedCount,
      currentAlive: defSummary.survivedCount,
      permanentSurvivors: defSummary.survivedCount,
      summonedCount: defSummonedCount,
      survivingSummons: defSurvivingSummons,
      totalAlive: defSummary.survivedCount + defSurvivingSummons,
      losses: defLosses,
      gemsSpent: defGemsSpent,
    },
    permanentSurvivors: {
      attacker: atkSummary.survivedCount,
      defender: defSummary.survivedCount,
    },
    winner,
    totalRounds: roundsExecuted,
    corpsesCreated,
    reanimatedUnits,
    frames,
    allLogs,
    mvp,
    survivorSummary: {
      attacker: atkSummary.armySummaries,
      defender: defSummary.armySummaries,
      defenderGarrison: defSummary.garrisonSurvivors,
    },
  };
}
