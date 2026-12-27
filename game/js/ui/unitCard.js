// Full inspection card for one unit: stats, arms, armour, traits and cost.
import * as GameState from '../engine/gameState.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { MAGIC_PATHS } from '../data/constants.js';
import { getUnitDef } from '../data/units.js';
import { getUnitArtDataURL } from '../render/sprites.js';
import { icon, pathIcon } from './icons.js';
import { escapeHtml } from './format.js';

function trainsIn(unit) {
  const turns = GameState.getTrainTurns(unit);
  if (!turns) return 'Joins at once, free to march this turn';
  return turns === 1 ? 'Ready next turn' : `Takes ${turns} turns to train`;
}

export function unitCardHtml(state, uid, { recruiting = false } = {}) {
  const player = state?.nations?.[state.playerNationId];
  const u = uid ? getUnitDef(uid) : null;
  if (!u || !player) {
    return '';
  }
  const faction = FACTIONS_BY_ID[player.factionId] || {};
  const art = getUnitArtDataURL(
    u.spriteArchetype || 'infantry',
    faction.color || '#4c6b8a',
    faction.secondaryColor || '#cfb57f'
  );
  const c1 = GameState.getUnitRecruitCost(state, player.id, u.id, 1);
  const up1 = GameState.getUnitUpkeep(u, 1);
  const weapon = u.weapon || {};
  const rawType = weapon.type || weapon.dmgType || 'slash';
  const dmgType = String(rawType).charAt(0).toUpperCase() + String(rawType).slice(1);
  const isRanged = (weapon.range || 0) > 1;

  const wStats = [`Dmg <strong>${weapon.dmg ?? 0}</strong>`];
  if (weapon.an) wStats.push('<span class="w-flag an">Armor Negating</span>');
  else if (weapon.ap) wStats.push('<span class="w-flag ap">Armor Piercing</span>');
  if (weapon.magic) wStats.push('<span class="w-flag magic">Magic</span>');
  if (isRanged) {
    wStats.push(`Range <strong>${weapon.range}</strong>`);
    if (weapon.ammo) wStats.push(`Ammo <strong>${weapon.ammo}</strong>`);
    if ((weapon.reload || 1) > 1) wStats.push(`Reload <strong>${weapon.reload}r</strong>`);
    if (weapon.precMod) wStats.push(`Prec <strong>${weapon.precMod > 0 ? '+' : ''}${weapon.precMod}</strong>`);
  } else if (weapon.length != null) {
    wStats.push(`Len <strong>${weapon.length}</strong>`);
  }
  if ((weapon.aoe || 0) > 0) wStats.push(`AoE <strong>${weapon.aoe}</strong>`);
  if ((weapon.attacks || weapon.numAttacks || 1) > 1) {
    wStats.push(`Atk <strong>&times;${weapon.attacks || weapon.numAttacks}</strong>`);
  }

  const shieldHtml = u.shield
    ? `
      <div class="req-equip-card has-shield">
        <div class="req-equip-head">
          <span class="req-equip-kicker">Shield</span>
          <span class="req-equip-type">Parry ${u.shield.parry ?? 3}</span>
        </div>
        <div class="req-equip-name">${escapeHtml(u.shield.name || 'Shield')}</div>
        <div class="req-equip-stats num">
          <span>Parry <strong>${u.shield.parry ?? 3}</strong></span>
          <span>Shield Prot <strong>${u.shield.prot ?? 12}</strong></span>
          <span>Armor <strong>${u.prot ?? 0}</strong></span>
        </div>
      </div>
    `
    : `
      <div class="req-equip-card no-shield">
        <div class="req-equip-head">
          <span class="req-equip-kicker">Protection</span>
          <span class="req-equip-type">No Shield</span>
        </div>
        <div class="req-equip-name">Body Armor Only</div>
        <div class="req-equip-stats num">
          <span>Armor Prot <strong>${u.prot ?? 0}</strong></span>
          <span>Enc <strong>${u.enc ?? 2}</strong></span>
          <span>Size <strong>${u.size ?? 2}</strong></span>
        </div>
      </div>
    `;

  const traitLabels = {
    flying: 'Flying',
    amphibious: 'Amphibious',
    mountaineer: 'Mountaineer',
    undead: 'Undead',
    ethereal: 'Ethereal',
    stealth: 'Stealth',
    sacred: 'Sacred',
    berserk: 'Berserker',
    trample: 'Trample',
    siegeBonus: 'Siege Expert',
    fear: 'Fear',
    awe: 'Awe',
    regen: 'Regeneration',
    glamour: 'Glamour',
    coldAura: 'Chill Aura',
    heatAura: 'Heat Aura',
    demon: 'Demon',
    inanimate: 'Inanimate',
    mindless: 'Mindless',
    needNoteat: 'Needs No Food',
    spiritSight: 'Spirit Sight',
  };
  const seenTags = new Set();
  const tags = [];
  const pushTag = (label, cls = '') => {
    if (!label || seenTags.has(label)) return;
    seenTags.add(label);
    tags.push({ label, cls });
  };
  if (u.isCommander) pushTag('Commander (+1)', 'is-cmd');
  if (u.isSacred || u.sacred) pushTag('Sacred', 'is-sacred');
  if (u.flying) pushTag('Flying');
  if (u.amphibious) pushTag('Amphibious');
  if (u.mountaineer) pushTag('Mountaineer');
  if (u.undead) pushTag('Undead');
  if (u.ethereal) pushTag('Ethereal');
  if (u.fear) pushTag(`Fear ${typeof u.fear === 'number' ? u.fear : ''}`.trim());
  if (u.awe) pushTag(`Awe ${typeof u.awe === 'number' ? u.awe : ''}`.trim());
  if (u.regen) pushTag(`Regen ${typeof u.regen === 'number' ? `${u.regen}%` : ''}`.trim());
  if (u.fireRes) pushTag(`Fire Res ${u.fireRes}`);
  if (u.coldRes) pushTag(`Cold Res ${u.coldRes}`);
  if (u.shockRes) pushTag(`Shock Res ${u.shockRes}`);
  if (u.poisonRes) pushTag(`Poison Res ${u.poisonRes}`);
  for (const tr of u.traits || []) {
    const pretty = traitLabels[tr] || String(tr).replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
    pushTag(pretty);
  }

  const pathPills = Object.entries(u.paths || {})
    .filter(([, lv]) => lv > 0)
    .map(([p, lv]) => {
      const meta = MAGIC_PATHS[p] || { name: p, color: '#cfb57f' };
      return `<span class="req-insp-path" style="--path:${escapeHtml(meta.color)}">${pathIcon(p, 11)} ${escapeHtml(meta.name)} ${lv}</span>`;
    })
    .join('');

  const roleTxt = u.isCommander
    ? (Object.keys(u.paths || {}).length ? 'Mage Commander' : 'Commander')
    : String(u.role || 'Infantry').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

  return `
    <div class="req-insp-card">
      <div class="req-insp-top">
        <div class="req-insp-art"><img src="${art}" alt="${escapeHtml(u.name)}" /></div>
        <div class="req-insp-title-block">
          <div class="req-insp-head">
            <strong class="req-insp-name">${escapeHtml(u.name)}</strong>
            <span class="req-insp-cost num">
              <span class="cost-pill-gold">${icon('coin', 11)} ${c1.gold}</span>
              ${c1.iron > 0 ? `<span class="cost-pill-iron">${icon('anvil', 11)} ${c1.iron}</span>` : ''}
              ${c1.unique > 0 ? `<span class="cost-pill-unique">${c1.unique} ${escapeHtml(player.uniqueResource?.name || '')}</span>` : ''}
              <span class="cost-pill-upkeep">${up1 > 0 ? `−${up1}` : '0'}/t</span>
            </span>
          </div>
          <div class="req-insp-role">${escapeHtml(roleTxt)} · Size ${u.size ?? 2}</div>
          ${recruiting ? `<div class="req-insp-role">${trainsIn(u)}</div>` : ''}
          ${u.desc ? `<p class="req-insp-desc">${escapeHtml(u.desc)}</p>` : ''}
        </div>
      </div>

      <div class="req-insp-stats-grid num">
        <span>HP <strong>${u.hp ?? 10}</strong></span>
        <span>Prot <strong>${u.prot ?? 0}</strong></span>
        <span>Att <strong>${u.att ?? 10}</strong></span>
        <span>Def <strong>${u.def ?? 10}</strong></span>
        <span>Str <strong>${u.str ?? 10}</strong></span>
        <span>Prec <strong>${u.prec ?? 10}</strong></span>
        <span>Mor <strong>${u.morale ?? 10}</strong></span>
        <span>MR <strong>${u.mr ?? 10}</strong></span>
        <span>Enc <strong>${u.enc ?? 2}</strong></span>
      </div>

      <div class="req-insp-equip-grid">
        <div class="req-equip-card">
          <div class="req-equip-head">
            <span class="req-equip-kicker">${isRanged ? 'Ranged Weapon' : 'Weapon'}</span>
            <span class="req-equip-type">${escapeHtml(dmgType)}</span>
          </div>
          <div class="req-equip-name">${escapeHtml(weapon.name || 'Melee Armament')}</div>
          <div class="req-equip-stats num">${wStats.map((s) => `<span>${s}</span>`).join('')}</div>
        </div>
        ${shieldHtml}
      </div>

      ${
        pathPills || tags.length > 0
          ? `<div class="req-insp-tags">${pathPills}${tags.map((t) => `<span class="${t.cls}">${escapeHtml(t.label)}</span>`).join('')}</div>`
          : ''
      }
    </div>
  `;
}
