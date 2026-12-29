// Right sidebar: what the selected tile is, who holds it, and what can be recruited there.
import * as GameState from '../engine/gameState.js';
import { FACTIONS_BY_ID } from '../data/factions.js';
import { MAGIC_PATHS, POI_TYPES, TERRAIN_TYPES } from '../data/constants.js';
import { DISCOVERIES, hasLore, LORE } from '../data/discoveries.js';
import { getUnitDef } from '../data/units.js';
import { MOOD_LABEL } from '../data/independents.js';
import { peopleTroops, siteTroops, unlockedBy } from '../engine/discovery.js';
import { canEnterTile } from '../engine/grid.js';
import { DROWNED, iceBreaks } from '../engine/seasons.js';
import { countLabel, tileReport, tileSight, REMEMBERED, UNSEEN } from '../engine/vision.js';
import { getHomePortrait, getPoiPortrait } from '../render/poiPortraits.js';
import { commandersOn } from './commandPanel.js';
import { bannerOf, cost, escapeHtml, tileDetails, troopTotal, troopsIn, unitArt, unitMark } from './format.js';
import { lootOf } from '../data/treasures.js';
import { capitalTitle } from '../data/buildings.js';
import { emblemHtml } from '../render/emblems.js';
import { icon, pathIcon } from './icons.js';
import { openPrizes, prizeWorth } from '../engine/prizes.js';
import { bestWorksHtml, blightText, capitalHtml, clanHtml, lordGear, landFactsHtml, militiaHtml, treasureHtml, roadHtml, worksHtml } from './landPanel.js';
import { inspectInto, itemsAttr, unitKind, veteranAttr } from './unitCard.js';

const TILE_ORDERS = ['claim', 'build', 'construct', 'work', 'capital', 'road'];

/** One named group on a tile that is not ours, with a row to inspect for each kind of unit in it. */
function groupHtml({ who, color, name, kind = '', doing = '', desc = '', units, count, estimated = false, banner = '', threat = false, clan = null }) {
  const row = (u) => {
    const unit = getUnitDef(u.unitId);
    if (!unit) return '';
    const lord = clan?.unitId === u.unitId ? clan : null;
    return `
      <li><button class="foe-unit" data-inspect="${escapeHtml(u.unitId)}" data-banner="${escapeHtml(banner)}"${lord ? itemsAttr(lordGear(lord)) + veteranAttr(lord) : ''} type="button">
        <img src="${unitArt(unit, bannerOf(banner))}" alt="" />
        <span class="foe-name">${escapeHtml(u.name || lord?.lord || unit.name)}</span>
        <span class="foe-role">${escapeHtml(unitKind(unit))}</span>
        <span class="num">${countLabel(u.count, estimated && u.count > 1)}</span>
      </button></li>`;
  };
  const sub = [kind, doing].filter(Boolean).map(escapeHtml).join('. ');
  return `
    <section class="foe-group${threat ? ' is-threat' : ''}"${banner.startsWith('#') ? ` style="--people:${banner}"` : ''}>
      <header>${who ? emblemHtml(who, color) : ''}<h3>${escapeHtml(name)}</h3><span class="unit-count-pill num">${countLabel(count, estimated)}</span></header>
      ${sub ? `<p class="foe-kind">${sub}</p>` : ''}
      ${desc ? `<p class="foe-desc">${escapeHtml(desc)}</p>` : ''}
      <ul>${units.map(row).join('')}</ul>
    </section>`;
}

const iceNote = (tile) => (iceBreaks(tile)
  ? `Thin ice. It breaks when this turn ends, and any host still on it loses ${Math.round(DROWNED * 10)} men in 10.`
  : 'Frozen over. Hosts can cross on foot until the thaw.');

export class TilePanel {
  constructor(hud) {
    this.hud = hud;
    this.card = document.getElementById('inspector-card');
    this.hero = document.getElementById('inspector-hero');
    this.art = document.getElementById('inspector-hero-art');
    this.title = document.getElementById('inspector-title');
    this.subtitle = document.getElementById('inspector-subtitle');
    this.body = document.getElementById('inspector-body');
    this.portraitKey = null;

    this.toggle = document.getElementById('btn-toggle-inspector');

    this.toggle.addEventListener('click', () => {
      this.brief = !this.brief;
      this._paintBrief();
    });
    this.body.addEventListener('click', (e) => hud.runAction(e));
    inspectInto(this.body, hud.tileCard);
  }

  render(state, tile) {
    const moved = tile?.id !== this.tile?.id;
    this.tile = tile;
    this.card.classList.toggle('collapsed', !tile);
    // A chosen commander is about the map, so the tile's details fold away until asked for.
    const { selectedArmyId } = this.hud;
    if (moved || selectedArmyId !== this.forArmyId) this.brief = Boolean(selectedArmyId);
    this.forArmyId = selectedArmyId;
    this._paintBrief();
    if (moved) this.hud.tileCard.clear();
    if (!tile) return;

    const playerId = state.playerNationId;
    this.faction = FACTIONS_BY_ID[state.nations[playerId].factionId] || {};
    const own = tile.ownerId === playerId;
    const foot = new Set(GameState.resolveStructureTiles(state, tile).map((t) => t.id));
    const here = state.armies.filter((a) => a.alive !== false && foot.has(a.provinceId));
    this.hosts = commandersOn(state, tile);

    this.threats = GameState.getTileThreats(state, tile.id);
    this._renderHeader(state, tile, own);
    const scroll = moved ? 0 : this.body.scrollTop;
    this.body.innerHTML = [
      this._tileOrdersHtml(state, tile),
      this._threatsHtml(state, tile),
      own
        ? this._holdingHtml(state, tile, here.find((a) => a.nationId === playerId && GameState.isGarrisonArmy(a)))
        : this._foreignHtml(state, tile, here.filter((a) => a.nationId !== playerId)),
      this._landHtml(state, tile, own),
    ].join('');
    this.body.scrollTop = scroll;
  }

  _paintBrief() {
    this.card.classList.toggle('brief', this.brief);
    this.toggle.setAttribute('aria-expanded', String(!this.brief));
    this.toggle.title = this.brief ? 'Show tile details' : 'Hide tile details';
  }

  _renderHeader(state, tile, own) {
    const unseen = !own && tileSight(state, tile.id) === UNSEEN;
    const owner = unseen ? null : state.nations[tile.ownerId];
    const faction = owner && FACTIONS_BY_ID[owner.factionId];
    const poi = unseen ? null : POI_TYPES[tile.poi];

    const lair = poi ? null : this.threats.lair;

    this.hero.classList.toggle('hidden', !poi && !lair);
    const { clientWidth: width, clientHeight: height } = this.hero;
    const key = poi ? `${tile.id}|${tile.poi}|${owner?.id}|${tile.looted ? 1 : 0}|${tile.capLevel}|${width}x${height}`
      : lair ? `${tile.id}|${lair.look}|${lair.active}|${width}x${height}` : null;
    if (key !== this.portraitKey) {
      this.portraitKey = key;
      const size = { width: width || 400, height: height || 132 };
      const canvas = poi ? getPoiPortrait(tile, { ownerColor: faction?.color, secondaryColor: faction?.secondaryColor, ...size })
        : lair ? getHomePortrait(lair.look, { cleared: !lair.active, ...size }) : null;
      this.art.replaceChildren(...(canvas ? [canvas] : []));
      this.hero.classList.toggle('hidden', !canvas);
    }

    const terrain = TERRAIN_TYPES[tile.terrain] || {};
    this.title.textContent = unseen ? 'Unexplored land' : tile.name || poi?.name || terrain.name;
    const seat = tile.poi === 'great_spire' && tile.capLevel ? capitalTitle(tile) : null;
    const kind = seat || (poi ? `${poi.name}${poi.isThrone ? ` · +${poi.ascensionPoints} pts` : ''}` : lair ? `${lair.name} · ${terrain.name}` : terrain.name || '');
    const holder = own
      ? ''
      : owner
        ? `<span class="badge badge-crimson">${escapeHtml(owner.name)}</span>`
        : unseen ? '' : this._folkBadge(tile);

    const yields = [];
    if (!unseen) {
      const income = own ? GameState.getTileIncomes(state, tile.ownerId)[tile.id] : null;
      const pay = income?.gold ?? tile.goldIncome ?? terrain.goldBase ?? 0;
      const gold = pay < 5 ? Math.round(pay * 10) / 10 : Math.round(pay);
      const iron = Math.round(income?.iron ?? tile.ironIncome ?? 0);
      if (gold) yields.push(`<span title="Gold each turn">${cost('gold', `+${gold}`)}</span>`);
      if (iron) yields.push(`<span title="Iron each turn">${cost('iron', `+${iron}`)}</span>`);
      yields.push(...this._gemChips(state, tile, own, poi));
      if (tile.fortHp > 0) yields.push(`<span class="cost" title="Wall strength">${icon('castle', 11)}${Math.round(tile.fortHp)}</span>`);
    }
    this.subtitle.innerHTML = `
      <span class="tile-kind">${escapeHtml(unseen ? '' : kind)}</span>${holder}
      <span class="tile-yields num">${yields.join('')}</span>
    `;
  }

  /** Whether those who live here answer to a warlord, or to nobody. */
  _folkBadge(tile) {
    const { clan, lair, bands } = this.threats;
    if (clan) return `<span class="badge badge-clan" style="--people:${clan.color}">${icon('flag', 10)}${escapeHtml(clan.short)}</span>`;
    return GameState.getProvinceIndieInfo(tile).hasIndies || lair?.active || bands.length
      ? '<span class="badge" title="They answer to no warlord">Scattered</span>' : '<span class="badge">Unclaimed</span>';
  }

  _gemChips(state, tile, own, poi) {
    const playerId = state.playerNationId;
    const gems = {};
    const add = (path, n) => { gems[path] = (gems[path] || 0) + n; };
    if (poi?.gemYield && (!own || tile.throneClaimedBy === playerId || !poi.isThrone)) {
      for (const [path, n] of Object.entries(poi.gemYield)) add(path, n);
    }
    for (const s of tile.sites || []) {
      if (s.discoveredBy?.includes(playerId) || (!own && s.landmark)) add(s.path, s.gemIncome || 1);
    }
    return Object.entries(gems).map(([path, n]) => `
      <span class="cost" style="color:${MAGIC_PATHS[path]?.color}" title="${MAGIC_PATHS[path]?.name} gems each turn">${pathIcon(path, 12)}+${n}</span>
    `);
  }

  _tileOrdersHtml(state, tile) {
    const at = (state.orders || []).findIndex((o) => o.tile === tile.id && TILE_ORDERS.includes(o.kind));
    if (at < 0) return '';
    const order = state.orders[at];
    const text = order.kind === 'claim'
      ? 'Claiming the throne'
      : order.kind === 'road' ? `Laying a road to ${tile.name}` : order.kind === 'work' || order.kind === 'capital' ? `Building ${order.label.split(',')[0]}`
      : `Building ${GameState.getConstructionOptions(state.nations[order.nationId]).find((c) => c.id === (order.structureKind || 'citadel'))?.name}`;
    return `
      <div class="march-cue active search-cue">
        <span role="status">${escapeHtml(text)} · End Turn</span>
        <button class="btn btn-xs btn-line" data-action="cancel-order" data-index="${at}" type="button">Cancel</button>
      </div>
    `;
  }

  // ---- our own land --------------------------------------------------------

  _holdingHtml(state, tile, garrison) {
    const info = GameState.getTileRecruitInfo(state, tile.id, state.playerNationId);
    const queue = tile.recruitQueue || [];
    const guards = troopTotal(garrison);
    const inTraining = [...queue, ...(tile.training || [])].reduce((n, it) => n + (it.count || 1), 0);
    const units = info.canRecruit ? info.units.map(getUnitDef).filter(Boolean) : [];
    const local = militiaHtml(tile), capital = capitalHtml(state, tile);
    if (!units.length && !guards) return `${capital}${local ? `<section class="tile-section">${local}</section>` : ''}${bestWorksHtml(state, tile)}`;
    return `
      ${capital}
      <section class="tile-section">
        ${local}
        <div class="holding-line num">
          <span>${guards ? `Garrison of ${guards}` : 'No garrison'}</span>
          ${inTraining ? `<span>${inTraining} in training</span>` : ''}
        </div>
        ${units.length ? `<div class="recruit-bar">${units.map((u) => `
          <button class="recruit-chip" data-action="open-muster" data-unit-id="${escapeHtml(u.id)}" data-inspect="${escapeHtml(u.id)}"
            type="button" aria-label="Recruit ${escapeHtml(u.name)}"><img src="${unitArt(u, this.faction)}" alt="" />${unitMark(u)}</button>`).join('')}</div>` : ''}
        <button class="btn ${units.length ? 'btn-bronze' : 'btn-line'}" data-action="open-muster" type="button"
          title="Recruit, move troops and plan battles [R]">${icon('helmet', 14)} <span>${units.length ? 'Recruit' : 'Manage troops'}</span></button>
      </section>
      ${bestWorksHtml(state, tile)}
    `;
  }

  // ---- dangers nearby ------------------------------------------------------

  _threatsHtml(state, tile) {
    const { clan, lair, bands, pillagedTurns, blight } = this.threats;
    const lords = new Map([clan, ...bands.map((b) => b.clan)].filter(Boolean).map((c) => [c.id, c]));
    const prize = openPrizes(state).find((p) => p.tileId === tile.id);
    return [
      prize ? `<div class="tile-note prize">${icon('flag', 13)} <span><b>${escapeHtml(prize.name)}.</b> The first host to end its turn here keeps ${escapeHtml(prize.keep)}: ${escapeHtml(prizeWorth(prize))}. Gone in ${prize.turns} ${prize.turns === 1 ? 'turn' : 'turns'}.</span></div>` : '',
      ...[...lords.values()].map((c) => clanHtml(state, { clan: c, here: this._lordIsHere(c, tile) }, tile)),
      lair ? this._lairHtml(lair) : '',
      ...bands.map((band) => groupHtml({
        who: band.who, color: band.clan?.color || band.color, name: band.name, kind: band.people, desc: band.desc, count: band.count, estimated: band.estimated, threat: band.threat, banner: band.color,
        doing: `${band.intent}${band.home ? `, from ${band.home}` : ''}`, units: band.units, clan: band.lord ? band.clan : null,
      })),
      blight ? `<div class="tile-note ${blight.kind === 'fire' ? 'pillaged' : 'wildwood'}">${icon(blight.kind === 'fire' ? 'flame' : 'leaf', 13)} ${escapeHtml(blightText(blight))}</div>` : '',
      pillagedTurns > 0 && blight?.kind !== 'fire' ? `<div class="tile-note pillaged">${icon('flame', 13)} Pillaged. No income for ${pillagedTurns} more ${pillagedTurns === 1 ? 'turn' : 'turns'}.</div>` : '',
    ].join('');
  }

  /** Whether the warlord himself is on this tile, or null when that cannot be told from here. */
  _lordIsHere(clan, tile) {
    const { bands, lordHome } = this.threats, his = bands.filter((b) => b.clan?.id === clan.id);
    if (his.some((b) => b.lord)) return true;
    return clan.homeId === tile.id || lordHome ? lordHome : his.length ? false : null;
  }

  _lairHtml(lair) {
    if (!lair.active) {
      const next = !lair.heir ? '' : lair.owned ? ` Nobody can settle here while the land is held. Lose it, and ${lair.heir} may move in.`
        : lair.back ? ` If no realm takes this land, ${lair.heir} will move in ${lair.back > 1 ? `in about ${lair.back} turns` : 'soon'}.` : ` ${lair.heir} may move in if no realm takes this land.`;
      return `<div class="tile-note">${escapeHtml(lair.name)}, empty now.${escapeHtml(next)}</div>`;
    }
    const raid = lair.nextRaidIn == null ? ''
      : lair.nextRaidIn <= 1 ? 'The next band is about to set out.' : `The next band sets out in about ${lair.nextRaidIn} turns.`;
    return `
      <section class="lair${lair.threat ? ' is-threat' : ''}">
        <header><h3>${escapeHtml(lair.people)}</h3><span class="lair-mood">${this.threats.clan?.truce ? 'At peace with you' : lair.threat ? MOOD_LABEL.hostile : MOOD_LABEL[lair.mood]}</span>
          ${lair.numbers ? `<span class="lair-numbers" title="How many live here. A crowded home sends out more, and settles new ground.">${lair.numbers}</span>` : ''}</header>
        <p>${escapeHtml(lair.desc)}</p>
        <ul>${lair.habits.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>
        ${lair.war ? `<p class="lair-war">${icon('swords', 13)} At war with ${escapeHtml(lair.war.foe)}. Their bands are busy with each other for up to ${lair.war.turns} more ${lair.war.turns === 1 ? 'turn' : 'turns'}.</p>` : ''}
        ${raid ? `<p class="lair-raid">${raid}</p>` : ''}
      </section>`;
  }

  // ---- land that is not ours -----------------------------------------------

  _foreignHtml(state, tile, rivals) {
    const sight = tileSight(state, tile.id);
    if (sight === UNSEEN) {
      return '<div class="tile-note">None of your people have been here. Hosts, forts and land you hold reveal the country around them.</div>';
    }
    const report = sight === REMEMBERED ? tileReport(state, tile.id) : null;
    const indie = GameState.getProvinceIndieInfo(tile);
    const estimated = Boolean(tile.estimated || report || rivals.some((a) => a.estimated));
    const groups = [];
    for (const army of rivals) {
      const nation = state.nations[army.nationId];
      const leaders = army.estimated ? [] : [GameState.getLeadUnitId(army), ...(army.subCommanders || []).map((s) => s.unitId)];
      groups.push(groupHtml({
        name: army.estimated ? `${nation?.name} host` : army.name, kind: army.estimated ? '' : nation?.name, banner: nation?.factionId, threat: true,
        units: [...leaders.map((unitId) => ({ unitId, count: 1 })), ...troopsIn(army)],
        count: GameState.getArmyTotalCount(army), estimated: army.estimated || estimated,
      }));
    }
    for (const host of report?.hosts || []) {
      const nation = state.nations[host.nationId];
      groups.push(groupHtml({ name: `${nation?.name || 'Unknown'} host`, doing: 'May have moved on', units: [], count: host.count, estimated: true }));
    }
    const { clan } = this.threats;
    if (indie.hasIndies) {
      groups.push(groupHtml({
        who: clan ? clan.people || clan.kind : tile.people?.id || 'guards', color: clan?.color || indie.color, name: indie.name || 'Independents', kind: indie.people, desc: this.threats.lair?.active || clan ? '' : indie.peopleDesc, banner: clan?.color || indie.color || '',
        units: indie.units, count: indie.totalCount, estimated, clan,
      }));
    }
    const note = report
      ? `<div class="scout-note is-old">${icon('eye', 13)}<span><strong>Last seen turn ${report.turn}.</strong> Anything may have changed since.</span></div>`
      : estimated && groups.length
        ? `<div class="scout-note">${icon('eye', 13)}<span>Scout estimates. Move a host next to this tile for a closer count.</span></div>`
        : '';
    if (!groups.length && !note && tile.passable === false) return '';
    return `
      <section class="tile-section">
        ${note}
        ${groups.join('') || '<div class="stack-none">No garrison seen</div>'}
        ${lootOf(tile).map((id) => treasureHtml(id)).join('')}
      </section>
    `;
  }

  _landHtml(state, tile, own) {
    if (!own && tileSight(state, tile.id) === UNSEEN) return '';
    const sites = (tile.sites || []).filter((s) => s.name && (s.discoveredBy?.includes(state.playerNationId) || (!own && s.landmark)));
    const crossing = tile.frozen ? iceNote(tile) : tile.passable === false && !canEnterTile(tile, {}) ? this._crossingNote(tile) : '';
    const poi = POI_TYPES[tile.poi];
    const claim = own && poi?.isThrone && tile.throneClaimedBy !== state.playerNationId && !this.hosts.length
      ? '<div class="tile-note">Station a commander here to claim this throne.</div>'
      : '';
    return `
      ${claim}
      ${worksHtml(state, tile, own)}
      ${roadHtml(state, tile, own)}
      ${this._discoveryHtml(state, tile, own)}
      <footer class="land-note">
        ${crossing ? `<div class="crossing-note">${icon('warning', 13)}<span>${crossing}</span></div>` : ''}
        ${sites.map((s) => `<div class="site-line" style="--path:${MAGIC_PATHS[s.path]?.color}">${pathIcon(s.path, 13)}<strong>${escapeHtml(s.name)}</strong><span class="num">+${s.gemIncome || 1} each turn</span></div>`).join('')}
        ${landFactsHtml(state, tile)}
        ${tileDetails(tile)}
      </footer>
    `;
  }

  /** What this place teaches, what it gives while held, and who could be recruited here. */
  _discoveryHtml(state, tile, own) {
    const site = GameState.resolveStructureAnchor(state, tile) || tile;
    const found = DISCOVERIES[site.poi];
    const player = state.nations[state.playerNationId];
    const chips = (ids) => {
      const units = [...new Set(ids)].map(getUnitDef).filter(Boolean);
      return units.length ? `<div class="recruit-bar">${units.map((u) =>
        `<button class="recruit-chip" data-inspect="${escapeHtml(u.id)}" type="button" aria-label="${escapeHtml(u.name)}"><img src="${unitArt(u)}" alt="" /><span>${escapeHtml(u.name)}</span>${unitMark(u)}</button>`).join('')}</div>` : '';
    };
    const lore = LORE[found?.lore];
    const parts = [];
    if (lore) {
      const known = hasLore(player, found.lore);
      parts.push(`<p><strong>${known ? 'You know' : 'Teaches'} ${lore.name}.</strong> ${lore.effect}</p>`);
      const unlocks = known ? [] : unlockedBy(this.faction, found.lore);
      if (unlocks.length) parts.push(`<p>Your castles could then train:</p>${chips(unlocks)}`);
    }
    if (found?.spellbook) {
      parts.push(site.bookRead ? '<p>Its books of magic have been taken.</p>'
        : '<p><strong>Holds books of magic.</strong> Whoever takes it learns an element they do not know.</p>');
    }
    if (found?.held) parts.push(`<p>${found.held}</p>`);
    const exit = site.link == null ? null : state.map.provinces[site.link];
    if (exit) {
      parts.push(tileSight(state, exit.id) === UNSEEN ? '<p>Nobody knows where it comes out.</p>'
        : `<p>It comes out at <button class="text-link" data-action="inspect-target" data-prov-id="${exit.id}" type="button">${escapeHtml(exit.name)}</button>.</p>`);
    }
    if (site.fortHp > 0) parts.push(`<p>${site.ownerId ? 'Rival hosts must stop' : 'Whoever holds it makes rival hosts stop'} for the turn when they come next to its walls.</p>`);
    if (!own && (site.poi || site.spire)) {
      const people = site.people?.id || site.folk;
      const raise = chips([...(siteTroops(site, player.factionId) || []), ...(people ? peopleTroops(people) : [])]);
      if (raise) parts.push(`<p>If you hold it, you can recruit:</p>${raise}`);
    }
    return parts.length ? `<section class="tile-section discovery">${parts.join('')}</section>` : '';
  }

  _crossingNote(tile) {
    if (tile.isRiver) return 'Impassable river. Cross at a ford, or with a flying or amphibious host.';
    if (tile.terrain === 'peak') return 'Impassable peak. Only flying or mountaineer hosts can cross.';
    return 'Impassable. Only flying or amphibious hosts can cross.';
  }
}
