// ============================================================================
// THRONES OF ASH — Unit Loadout Facts
// One reading of a unit's arms, armour, traits and battlefield job, shared by the
// Muster Hall, the War Table inspector and the Setup showcase.
// Every figure comes from the unit data or the combat engine's own rules.
// ============================================================================

import { splitProtection } from '../engine/combat.js';
import { MAGIC_PATHS } from '../data/constants.js';
import { pathIcon } from './icons.js';

const ROLES = {
  pike: { label: 'Polearm', color: '#8ea4b8', icon: 'halberd' },
  infantry: { label: 'Infantry', color: '#c3ac7c', icon: 'sword' },
  archer: { label: 'Missile', color: '#94ad74', icon: 'bow' },
  cavalry: { label: 'Cavalry', color: '#cc8852', icon: 'horseshoe' },
  siege: { label: 'Siege', color: '#8d7a66', icon: 'target' },
  flyer: { label: 'Flyer', color: '#7fb3c2', icon: 'wing' },
  monster: { label: 'Beast', color: '#b5605a', icon: 'claw' },
  mage: { label: 'Mage', color: '#a78fd0', icon: 'sparkle' },
  commander: { label: 'Commander', color: '#e2cd9f', icon: 'crown' },
  pretender: { label: 'Pretender', color: '#e2cd9f', icon: 'crown' },
};

const DAMAGE_LABELS = {
  slash: 'Slash', pierce: 'Pierce', blunt: 'Blunt', magic: 'Arcane',
  fire: 'Fire', cold: 'Cold', shock: 'Shock', poison: 'Poison',
};

const TRAITS = {
  sacred: ['Sacred', 'Receives your Pretender’s blessings', 'holy'],
  undead: ['Undead', 'Tireless; harmed by holy and solar magic', 'death'],
  mindless: ['Mindless', 'Never routs from fear or lost morale', 'death'],
  demon: ['Demon', 'Tough hide; vulnerable to holy magic', 'blood'],
  fear: ['Fear', 'Breaks the morale of nearby enemies', 'blood'],
  awe: ['Awe', 'Attackers must pass a morale check to strike', 'holy'],
  berserk: ['Berserk', 'Fights harder once wounded', 'blood'],
  life_drain: ['Life drain', 'Heals by wounding the living', 'blood'],
  blood_hunter: ['Blood hunter', 'Feeds the blood economy', 'blood'],
  corpse_harvester: ['Harvester', 'Gathers the fallen after battle', 'death'],
  ethereal: ['Ethereal', 'Three in four mundane blows pass through', 'arcane'],
  glamour: ['Glamour', 'Illusions turn aside some attacks', 'arcane'],
  regen: ['Regeneration', 'Recovers health every round', 'nature'],
  stealth: ['Stealth', 'Opens battle with an ambush', 'nature'],
  amphibious: ['Amphibious', 'At home in deep water', 'nature'],
  flying: ['Flying', 'Crosses the line; safe from ground tremors', 'arcane'],
  trample: ['Trample', 'Crushes smaller bodies underfoot', 'martial'],
  siege: ['Siege', 'Built to break fortress walls', 'martial'],
  fire_res: ['Fire ward', 'Resists fire', 'fire'],
  cold_res: ['Cold ward', 'Resists cold', 'cold'],
  shock_res: ['Shock ward', 'Resists shock', 'arcane'],
  poison_res: ['Poison ward', 'Resists poison', 'nature'],
};

const DOCTRINE = {
  pike: 'Anchor of the front rank. Reach strikes first and can turn a charge aside.',
  infantry: 'Holds the line shoulder to shoulder and grinds the enemy down.',
  archer: 'Forms up behind the line. Keep a solid front rank ahead of it.',
  cavalry: 'Deploys on the wings. Best used to roll up an exposed flank.',
  siege: 'Opens fire from the rear long before the lines meet.',
  flyer: 'Vaults the battle line to fall upon archers and mages.',
  monster: 'Leads the assault and soaks up blows meant for the line.',
  mage: 'Casts from the rear. Never march without an escort.',
  commander: 'Leads a host and steadies its morale. Guard him well.',
  pretender: 'A living god. Decisive in battle, ruinous to lose.',
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function isSacredUnit(unit) {
  return Boolean(unit?.isSacred || unit?.sacred || unit?.traits?.includes('sacred'));
}

export function roleInfo(unit) {
  if (unit?.isPretender) return ROLES.pretender;
  if (unit?.isCommander) return Object.keys(unit.paths || {}).length ? ROLES.mage : ROLES.commander;
  return ROLES[unit?.role] || ROLES.infantry;
}

export function tacticalNote(unit) {
  const key = Object.keys(ROLES).find((id) => ROLES[id] === roleInfo(unit));
  return DOCTRINE[key] || DOCTRINE.infantry;
}

// Mirrors the engine's marching cadence and missile reach.
export function squaresPerRound(unit) {
  return Math.max(1, Math.min(4, Math.floor(((unit.move ?? unit.ap ?? 11) + 1) / 6)));
}

function reachSquares(unit) {
  return Math.round(unit.weapon.range * (unit.role === 'siege' ? 4.3 : 2.4));
}

export function weaponFacts(unit) {
  const w = unit.weapon || {};
  const facts = [DAMAGE_LABELS[w.type] || 'Slash'];
  if (w.range > 0) {
    facts.push(`Range ${reachSquares(unit)} squares`);
    if (w.ammo) facts.push(`${w.ammo} shots`);
  } else {
    facts.push(`Reach ${w.length ?? 2}`);
  }
  if (w.attacks > 1) facts.push(`${w.attacks} attacks`);
  if (w.aoe > 0) facts.push(`Area ${w.aoe}`);

  const tags = [];
  if (w.an) tags.push(['AN', 'Armor-negating: ignores protection']);
  else if (w.ap) tags.push(['AP', 'Armor-piercing: halves protection']);
  if (w.magic) tags.push(['Magic', 'Strikes ethereal foes at full effect']);

  return { name: w.name || 'Iron Blade', dmg: w.dmg ?? 8, facts: facts.join(' · '), tags };
}

export function armorFacts(unit) {
  const { naturalProt, bodyProt, headProt } = splitProtection(unit);
  const parts = [];
  if (bodyProt) parts.push(`Body ${bodyProt}`, `Head ${headProt}`);
  if (naturalProt) parts.push(`Natural ${naturalProt}`);
  let name = 'Unarmored';
  if (naturalProt && !bodyProt) name = naturalProt >= 14 ? 'Armored hide' : 'Natural hide';
  else if (bodyProt >= 17) name = 'Full plate';
  else if (bodyProt >= 13) name = 'Heavy armor';
  else if (bodyProt >= 8) name = 'Mail & leather';
  else if (bodyProt) name = 'Light garb';
  return { name, prot: unit.prot ?? 0, facts: parts.join(' · ') || 'No protection' };
}

export function traitFacts(unit) {
  const ids = [...new Set([...(isSacredUnit(unit) ? ['sacred'] : []), ...(unit.traits || [])])];
  return ids.map((id) => {
    const [label, note, tone] = TRAITS[id] || [String(id).replace(/_/g, ' '), '', 'martial'];
    return { label, note, tone };
  });
}

export function traitPills(unit) {
  return traitFacts(unit)
    .map(({ label, note, tone }) =>
      `<span class="trait-pill tone-${tone}"${note ? ` title="${escapeHtml(note)}"` : ''}>${escapeHtml(label)}</span>`)
    .join('');
}

export function pathPills(paths = {}) {
  return Object.entries(paths)
    .filter(([, level]) => level > 0)
    .map(([p, level]) => {
      const meta = MAGIC_PATHS[p] || { name: p, color: '#cfb57f' };
      return `<span class="path-pill" style="--path:${escapeHtml(meta.color)}">${pathIcon(p, 14)}${escapeHtml(meta.name)} <strong>${level}</strong></span>`;
    })
    .join('');
}

function loadoutRow(name, facts, value, unitLabel, tags = []) {
  return `
    <div class="loadout-row">
      <span class="loadout-text">
        <span class="loadout-name">${escapeHtml(name)}${tags
          .map(([label, note]) => `<abbr class="loadout-tag${label === 'Magic' ? ' is-magic' : ''}" title="${escapeHtml(note)}">${escapeHtml(label)}</abbr>`)
          .join('')}</span>
        <span class="loadout-facts num">${escapeHtml(facts)}</span>
      </span>
      <span class="loadout-value num"><strong>${escapeHtml(value)}</strong><span>${escapeHtml(unitLabel)}</span></span>
    </div>
  `;
}

export function loadoutHtml(unit) {
  const weapon = weaponFacts(unit);
  const armor = armorFacts(unit);
  const squares = squaresPerRound(unit);
  return `
    <div class="loadout">
      ${loadoutRow(weapon.name, weapon.facts, weapon.dmg, 'dmg', weapon.tags)}
      ${loadoutRow(armor.name, armor.facts, armor.prot, 'prot')}
      ${unit.shield
        ? loadoutRow(unit.shield.name || 'Shield', `Stops ${unit.shield.prot ?? 0} on a parry`, unit.shield.parry ?? 0, 'parry')
        : ''}
      ${loadoutRow(unit.traits?.includes('flying') ? 'Flight' : unit.role === 'cavalry' ? 'Mounted' : 'On foot',
        `Size ${unit.size ?? 2} · Encumbrance ${unit.enc ?? 2}`, squares, squares === 1 ? 'square' : 'squares')}
    </div>
  `;
}
