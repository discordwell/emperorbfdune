import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import { BuildingType, Harvester, Health, Owner, Shield, UnitType, Veterancy, hasComponent } from '../core/ECS';
import { getShortName } from '../config/DisplayNames';
import { opens } from '../config/Purpose';
import { EventBus } from '../core/EventBus';
import { canPayUpgrade, orderUpgrade, whyNoUpgrade } from '../input/BaseControls';
import { ATTACK_ON_THE_WAY, ROUTE } from '../input/Intent';
import { sellPrice } from '../simulation/Deaths';
import { HarvesterState, MENDED } from '../simulation/HarvestSystem';
import { MessageFeed, weightOf } from './MessageFeed';
import { actsOf, gunsOf, isFatal, statusOf, takenOf, waitOf } from './acts';
import { button, el } from './dom';
import { glyph, type GlyphName } from './glyphs';
import { byFinger } from './hand';
import { isCompact, isUpright } from './layout';
import { explain, keyLine, tooltip } from './Tooltip';

const RANKS = ['', 'Veteran', 'Elite', 'Heroic'];
const STANCES = ['Aggressive', 'Defensive', 'Hold'];
const STANCE_HINTS = ['Follows what it sees', 'Fights near its place and comes back', 'Never leaves its place'];
const AT_WORK: Record<number, string> = {
  [HarvesterState.Idle]: 'Idle', [HarvesterState.ToSpice]: 'Driving to spice', [HarvesterState.Harvesting]: 'Harvesting', [HarvesterState.Returning]: 'Returning',
  [HarvesterState.Unloading]: 'Unloading', [HarvesterState.Waiting]: 'Waiting for a pad', [HarvesterState.Leaving]: 'Leaving the pad', [HarvesterState.Fleeing]: 'Fleeing',
  [HarvesterState.Ordered]: 'Driving', [HarvesterState.Carried]: 'In the air', [HarvesterState.Mending]: 'Being repaired', [HarvesterState.Searching]: 'Looking for spice',
};
/** ms in which "Sure?" waits for the second press */
const SURE = 3000;
/** The orders that stand first, in this order, whoever is chosen */
const FIRST = ['stop', 'attack', 'repair', 'sell'];
/** Every fighter has these: for a mouse their sign is enough */
const BRIEF = ['patrol', 'escort', 'scatter'];
/** On a phone so many orders stand in the row, the rest behind "More"; upright the army stands beside them */
const IN_ROW = 4, IN_ROW_UPRIGHT = 3;
/** So many pictures of who is aboard, or what is in work */
const INSIDE = 6;

/** `key` is the letter on the keyboard, `hint` says in a few words what will happen, or why not. */
interface Action { id: string; label: string; icon: GlyphName; run: () => void; key?: string; hint?: string; on?: boolean; sure?: boolean; disabled?: boolean; /** On a phone behind "More" */ isRare?: boolean }

const placeOf = ({ id }: Action): number => (FIRST.indexOf(id) + FIRST.length + 1) % (FIRST.length + 1);

const click = (): void => EventBus.emit('ui:sound', { cue: 'click' });

/** What is selected, at the bottom left: picture, name, health, and what it can do. */
export class SelectionPanel {
  private container = document.getElementById('selection-info')!;
  private selected: number[] = [];
  readonly feed = new MessageFeed();
  private signature = '';
  /** The button that was pressed once and asks whether one is sure */
  private asking: { id: string; until: number } | null = null;
  private isUnfolded = false;

  constructor(private ctx: GameContext) {
    EventBus.on('unit:selected', ({ entityIds }) => this.show(entityIds));
    EventBus.on('unit:deselected', () => this.show([]));
  }

  addMessage(text: string, color = 'var(--sand)'): void { this.feed.tell({ text, color, weight: weightOf(color) }); }

  refresh(): void {
    if (this.selected.length > 0) this.render();
  }

  private show(eids: number[]): void {
    this.selected = eids;
    this.asking = null;
    this.isUnfolded = false;
    this.render();
  }

  private typeOf(eid: number): string {
    const { commands } = this.ctx;
    return (commands.unitDef(eid) ?? commands.buildingDef(eid))?.name ?? '';
  }

  // --- Drawing --------------------------------------------------------------------

  private render(): void {
    const world = this.ctx.game.getWorld();
    const alive = this.selected.filter((eid) => Health.current[eid] > 0 && Owner.playerId[eid] === PLAYER);
    this.container.classList.toggle('open', alive.length > 0);
    document.body.classList.toggle('has-selection', alive.length > 0);
    if (alive.length === 0) { this.signature = ''; return; }
    const actions = hasComponent(world, BuildingType, alive[0]) ? this.buildingActions(alive) : this.unitActions(alive);
    const kinds = new Map<string, number[]>();
    for (const eid of alive) {
      const type = this.typeOf(eid), list = kinds.get(type);
      if (list) list.push(eid); else kinds.set(type, [eid]);
    }
    actions.sort((a, b) => placeOf(a) - placeOf(b));
    if (!isCompact() && byFinger()) actions.unshift(this.letGo());
    const lines = alive.length === 1 ? this.lines(alive[0]) : { note: '', detail: [isCompact() ? String(alive.length) : `${alive.length.toLocaleString('en')} selected`, ...isCompact() ? [] : [gunsOf(this.ctx, alive), waitOf(this.ctx, alive)], takenOf(this.ctx, alive)].filter(Boolean).join(', ') };
    // Buttons that are rebuilt under a finger swallow the press, so only what differs is drawn anew
    const inside = alive.length === 1 ? this.inside(alive[0]) : [];
    const signature = [...kinds].map(([type, list]) => `${type}${list.length}`).join() + JSON.stringify(actions.map(({ run: _, ...a }) => a)) + lines.note
      + inside.map(({ type }) => type).join() + isCompact() + isUpright() + this.isUnfolded;
    if (signature !== this.signature) {
      this.signature = signature;
      tooltip.get().hide(this.container);
      const who = [alive.length === 1 ? this.single(alive[0], lines.note) : this.group(kinds), inside.length > 0 && el('div', 'sel-inside', inside.map(({ type }) => this.small(type)))];
      this.container.replaceChildren(...isCompact() ? this.inRow(who, actions) : [el('div', 'sel-who', who), el('div', 'sel-acts', actions.map((a) => this.actButton(a)))]);
    }
    this.container.querySelectorAll<HTMLElement>('.sel-inside .done').forEach((clock, i) => clock.style.setProperty('--done', `${Math.round((inside[i]?.progress ?? 1) * 100)}%`));
    this.meters(alive.length === 1 ? [[alive[0]]] : [...kinds.values()].sort((a, b) => b.length - a.length));
    // Beside an open list and many orders there may be room for a sliver only
    const shown = this.container.querySelector<HTMLElement>('.kinds, .sel-one');
    if (shown) shown.style.visibility = shown.closest('.sel-who')!.getBoundingClientRect().right - shown.getBoundingClientRect().left < shown.offsetHeight ? 'hidden' : '';
    const detail = this.container.querySelector<HTMLElement>('.sel-line');
    if (detail && detail.textContent !== lines.detail) detail.textContent = lines.detail;
  }

  /** On a phone everything stands in one row at the thumb, and what is seldom used opens over it. What cannot be done now keeps its place: none may come under the finger that means another. */
  private inRow(who: (HTMLElement | false)[], actions: Action[]): HTMLElement[] {
    const firm = actions.filter(({ id }) => FIRST.includes(id)), others = actions.filter(({ id }) => !FIRST.includes(id)), room = (isUpright() ? IN_ROW_UPRIGHT : IN_ROW) - firm.length;
    const shown = others.length <= room + 1 ? others : others.filter(({ isRare }) => !isRare).slice(0, room), rest = others.filter((action) => !shown.includes(action));
    const more: Action = { id: 'more', label: 'More', icon: 'more', on: this.isUnfolded, run: () => { click(); this.isUnfolded = !this.isUnfolded; } };
    // These stand in the same place whoever is chosen: the thumb finds them without looking
    const acts = [this.letGo(), ...firm, ...rest.length > 0 ? [more] : [], ...shown];
    const line = el('div', 'sel-row', [el('div', 'sel-acts', acts.map((a) => this.actButton(a))), el('div', 'sel-who', who)]);
    return this.isUnfolded && rest.length > 0 ? [el('div', 'sel-acts sel-rest', rest.map((a) => this.actButton(a))), line] : [line];
  }

  /** A finger on empty ground sends them there, so letting go has a button of its own. */
  private letGo(): Action {
    const { selectionManager, commandManager } = this.ctx;
    return { id: 'letGo', label: 'Let go', icon: 'close', run: () => { click(); commandManager.setMode(null); selectionManager.clear(); } };
  }

  /** Who is aboard, or what this building makes, the first one with its clock. */
  private inside(eid: number): { type: string; progress?: number }[] {
    const { commands, specials, productionSystem, gameRules } = this.ctx, building = commands.buildingDef(eid);
    if (!building) return (specials.passengers.get(eid) ?? []).slice(0, INSIDE).map((one) => ({ type: this.typeOf(one) }));
    if (commands.isYard(eid)) return this.inWork(productionSystem.getQueue(PLAYER, true));
    const own = (one: { typeName: string }): boolean => { const def = gameRules.units.get(one.typeName); return def?.primaryBuilding === building.name || def?.primaryBuildingAlts.includes(building.name) === true; };
    return this.inWork([...productionSystem.getQueue(PLAYER, false, 'infantry').filter(own), ...productionSystem.getQueue(PLAYER, false, 'vehicle').filter(own)]);
  }

  private inWork(queue: readonly { typeName: string; progress: number }[]): { type: string; progress: number }[] {
    return queue.slice(0, INSIDE).map(({ typeName, progress }) => ({ type: typeName, progress }));
  }

  private small(type: string): HTMLElement {
    const grey = el('div', 'pic'), lit = el('div', 'pic done');
    for (const picture of [grey, lit]) this.ctx.pictures.apply(type, picture);
    const node = el('div', 'small', [grey, lit]);
    node.setAttribute('aria-label', getShortName(type));
    return node;
  }

  private actButton({ id, label, icon, run, key, hint, on, sure, disabled = false }: Action): HTMLElement {
    const node = button(`act${on ? ' on' : ''}${sure ? ' sure' : ''}${BRIEF.includes(id) ? ' brief' : ''}`, `${glyph(icon, 20)}<span>${label}</span>`, () => {
      if (disabled) EventBus.emit('ui:sound', { cue: 'denied' });
      else run();
      this.render();
    });
    node.dataset.act = id;
    // Not the disabled attribute: a button that cannot be used must still say why
    node.classList.toggle('off', disabled);
    node.setAttribute('aria-disabled', String(disabled));
    explain(node, () => `<b>${label}</b>${hint ? `<div class="row"><span>${hint}</span></div>` : ''}${keyLine(key)}`, 'above');
    return node;
  }

  private meters(groups: number[][]): void {
    this.container.querySelectorAll<HTMLElement>('.meter i').forEach((bar, i) => {
      const group = groups[i];
      if (!group) return;
      let now = 0, max = 0;
      for (const eid of group) { now += Health.current[eid]; max += Health.max[eid]; }
      const share = max > 0 ? now / max : 1;
      bar.style.transform = `scaleX(${share.toFixed(3)})`;
      bar.style.background = share > 0.6 ? 'var(--good)' : share > 0.3 ? 'var(--warn)' : 'var(--bad)';
    });
  }

  private single(eid: number, note: string): HTMLElement {
    const type = this.typeOf(eid);
    const picture = el('div', 'sel-pic');
    this.ctx.pictures.apply(type, picture);
    // Whom a mission calls by a name has it here too: the ecologist was a "Male Civilian"
    const name = this.ctx.missionScriptRunner?.getTooltipForEntity(eid) ?? getShortName(type);
    return el('div', 'sel-one', [picture, el('div', '', `<div class="sel-name">${name}${note ? `<em>${note}</em>` : ''}</div><div class="meter"><i></i></div><div class="sel-line"></div>`)]);
  }

  private group(kinds: Map<string, number[]>): HTMLElement {
    const { selectionManager, pictures } = this.ctx;
    const tiles = [...kinds].sort((a, b) => b[1].length - a[1].length).slice(0, 8).map(([type, list]) => {
      const tile: HTMLButtonElement = button('kind', `<span class="who">${getShortName(type)}</span><span class="n lift">${list.length}</span><div class="meter"><i></i></div>`, (e) => {
        if (byFinger()) shield(tile.parentElement!);
        selectionManager.select(e.shiftKey || e.ctrlKey || e.metaKey ? this.selected.filter((eid) => this.typeOf(eid) !== type) : list);
      });
      tile.setAttribute('aria-label', `${list.length} ${getShortName(type)}`);
      explain(tile, () => `<b>${getShortName(type)}</b><div class="row"><span>${byFinger() ? 'Tap: only these' : 'Click: only these. Shift: without these'}</span></div>`, 'above');
      pictures.apply(type, tile);
      return tile;
    });
    return el('div', 'sel-many', [el('div', 'kinds', tiles), el('div', 'sel-line')]);
  }

  private lines(eid: number): { note: string; detail: string } {
    const { game, commands, specials, aircraftAmmo, rearmingAircraft, combatSystem, productionSystem, rising } = this.ctx;
    const world = game.getWorld(), parts = [`${Math.ceil(Health.current[eid])} / ${Math.round(Health.max[eid])}`];
    const unit = commands.unitDef(eid), building = commands.buildingDef(eid);
    if (hasComponent(world, Shield, eid) && Shield.max[eid] > 0) parts.push(`Shield ${Math.ceil(Shield.current[eid])}`);
    if (hasComponent(world, Harvester, eid)) {
      const load = Harvester.maxCapacity[eid] > 0 ? Harvester.spiceCarried[eid] / Harvester.maxCapacity[eid] : 0;
      const waits = Harvester.state[eid] === HarvesterState.Mending && Health.current[eid] >= Health.max[eid] * MENDED;
      parts.push(`${waits ? 'Waits, enemies at its field' : AT_WORK[Harvester.state[eid]] ?? ''}, ${Math.round(load * 100)}% full`);
    }
    const status = unit ? statusOf(this.ctx, eid) : '';
    if (status) parts.push(status);
    if (unit && aircraftAmmo.has(eid)) parts.push(rearmingAircraft.has(eid) ? 'Rearming' : `Ammunition ${aircraftAmmo.get(eid)}/${combatSystem.arsenal.magazine(unit.name)}`);
    if (unit?.apc) parts.push(`Aboard ${specials.passengers.get(eid)?.length ?? 0}/${unit.passengerCapacity}`);
    if (building && rising.has(eid)) parts.push('Under construction');
    if (building?.powerGenerated) parts.push(`Power +${building.powerGenerated}`);
    if (building?.powerUsed) parts.push(`Power -${building.powerUsed}`);
    const upgrade = building && productionSystem.getUpgradeProgress(PLAYER, building.name);
    if (upgrade) parts.push(upgrade.behind ? `Upgrade waits for the ${getShortName(upgrade.behind)}` : `Upgrading ${Math.round(upgrade.progress * 100)}%`);
    const rank = hasComponent(world, Veterancy, eid) ? Veterancy.rank[eid] : 0;
    return { note: RANKS[rank] || (building && productionSystem.isUpgraded(PLAYER, building.name) ? 'Upgraded' : ''), detail: parts.join(', ') };
  }

  // --- What it can do ----------------------------------------------------------------

  /** Asks once more on the button itself, for what cannot be taken back. */
  private ifSure(id: string, run: () => void): Pick<Action, 'sure' | 'run'> {
    const sure = this.asking?.id === id && this.asking.until > performance.now();
    return {
      sure, run: () => {
        this.asking = sure ? null : { id, until: performance.now() + SURE };
        if (sure) run(); else click();
      },
    };
  }

  private buildingActions(eids: number[]): Action[] {
    const { commands, commandManager, productionSystem, repairingBuildings, orders, rising } = this.ctx, [eid] = eids;
    const def = commands.buildingDef(eid);
    if (!def) return [];
    const actions: Action[] = [], type = def.name, mode = commandManager.getMode()?.kind;
    if (eids.length === 1 && def.upgradable && !def.dockable && def.upgradeTechLevel <= productionSystem.getPlayerTechLevel(PLAYER)
      && !productionSystem.isUpgraded(PLAYER, type) && !productionSystem.getUpgradeProgress(PLAYER, type)) {
      const isPossible = productionSystem.canUpgrade(PLAYER, type), canUpgrade = isPossible && canPayUpgrade(this.ctx, type);
      actions.push({ id: 'upgrade', label: `Upgrade ${productionSystem.getUpgradeCost(type)}`, icon: 'upgrade', hint: canUpgrade ? `Opens ${opens(this.ctx.gameRules, type, true, (name) => name.startsWith(type.slice(0, 2))).map(getShortName).join(', ')}` : isPossible ? 'Not enough money' : whyNoUpgrade(this.ctx, type), disabled: !canUpgrade, run: () => { if (orderUpgrade(this.ctx, type)) click(); } });
    }
    const hurt = eids.filter((one) => Health.current[one] < Health.max[one]), repairing = eids.filter((one) => repairingBuildings.has(one));
    // Always there: if it went when the building is whole, Sell would come under the mouse
    const isOn = repairing.length > 0;
    actions.push({ id: 'repair', label: isOn ? 'Repairing' : 'Repair', icon: 'repair', hint: hurt.length > 0 ? 'Costs money while it runs' : 'Not damaged', on: isOn, disabled: hurt.length === 0, run: () => { click(); orders.give({ type: 'repair', eids: isOn ? repairing : hurt }); } });
    if (eids.some((one) => commands.makesUnits(one))) {
      actions.push({ id: 'rally', label: 'Rally', icon: 'flag', hint: 'Where its new units go. On itself: nowhere', on: mode === 'rally', run: () => { click(); commandManager.setMode(mode === 'rally' ? null : { kind: 'rally', label: 'New units gather: choose the place' }); } });
    }
    if (eids.length === 1 && commands.makesUnits(eid) && (productionSystem.getPlayerBuildings(PLAYER)?.get(type) ?? 0) > 1) {
      const isFirst = commands.isPrimary(eid);
      actions.push({ id: 'primary', label: 'Primary', icon: 'check', hint: isFirst ? 'New units come out here' : 'Let new units come out here', on: isFirst, run: () => { click(); orders.give({ type: 'primary', eids }); } });
    }
    if (eids.every((one) => commands.isYard(one) && !rising.has(one))) {
      const run = (): void => { click(); orders.give({ type: 'pack', eids }); };
      // A finger that is too quick would take the whole base away
      const pack = byFinger() ? this.ifSure('pack', run) : { run };
      actions.push({ id: 'pack', label: 'sure' in pack && pack.sure ? 'Sure?' : 'Pack up', icon: 'deploy', key: 'D', hint: 'Becomes an MCV that can drive', ...pack });
    }
    const refund = eids.reduce((sum, one) => sum + sellPrice(this.ctx, one), 0);
    const sell = this.ifSure('sell', () => orders.give({ type: 'sell', eids }));
    actions.push({ id: 'sell', label: sell.sure ? 'Sure?' : `Sell ${refund}`, icon: 'sell', hint: 'Half the price back', ...sell });
    return actions;
  }

  private unitActions(eids: number[]): Action[] {
    const { game, commands, commandManager, combatSystem, specials } = this.ctx;
    const world = game.getWorld(), mode = commandManager.getMode()?.kind;
    const acts = actsOf(this.ctx, eids);
    const actions: Action[] = acts.map((act, i) => {
      const run = (): void => commandManager.act(act.eids);
      // The Eye in the Sky costs more than all others that end this way, and looks as if one chose a place next
      const asks = isFatal(act.id) ? this.ifSure(act.id, run) : { run };
      return {
        id: act.id, label: 'sure' in asks && asks.sure ? 'Sure?' : act.isOn && act.back ? act.back : act.label, icon: act.icon, hint: act.problem || (act.isOn ? '' : act.hint),
        key: i === 0 ? 'D' : undefined, on: act.isOn, disabled: act.problem !== '', ...asks,
      };
    });
    const hasRoom = eids.some((eid) => { const def = commands.unitDef(eid); return def?.apc && (specials.passengers.get(eid)?.length ?? 0) < def.passengerCapacity; });
    if (hasRoom) actions.push({ id: 'load', label: 'Load', icon: 'infantry', key: 'L', hint: 'Calls soldiers from nearby', run: () => commandManager.callAboard() });
    if (eids.some((eid) => hasComponent(world, Harvester, eid))) actions.push({ id: 'return', label: 'Return', icon: 'coin', key: 'C', hint: 'Unload at the refinery', run: () => commandManager.sendHarvestersHome() });
    const toggle = (kind: 'patrol' | 'escort' | 'route' | 'attackMove', label: string) => () => { click(); commandManager.setMode(mode === kind ? null : { kind, label }); };
    // A phone has no row of commands under the radar
    if (isCompact()) {
      actions.unshift({ id: 'stop', label: 'Stop', icon: 'stop', hint: 'They drop their orders and stand still', run: () => commandManager.tell('stop') });
      actions.push({ id: 'route', label: 'Route', icon: 'route', isRare: true, hint: 'Several places one after the other', on: mode === 'route', run: toggle('route', ROUTE) });
    }
    const fighters = eids.filter((eid) => hasComponent(world, UnitType, eid) && commands.isArmed(eid) && !hasComponent(world, Harvester, eid));
    if (fighters.length === 0) return actions;
    if (isCompact()) {
      actions.unshift({ id: 'attack', label: 'Attack', icon: 'attack', hint: 'Whatever they meet on the way', on: mode === 'attackMove', run: toggle('attackMove', ATTACK_ON_THE_WAY) });
      actions.push({ id: 'guard', label: 'Guard', icon: 'guard', isRare: true, hint: 'They stay here and defend it', run: () => commandManager.tell('guard') });
    }
    actions.push(
      { id: 'patrol', label: 'Patrol', icon: 'repeat', isRare: true, key: 'P', hint: 'To and fro, fights on the way', on: mode === 'patrol', run: toggle('patrol', 'Patrol: choose where to') },
      { id: 'escort', label: 'Escort', icon: 'guard', isRare: true, key: 'F', hint: 'Follows a unit and guards it', on: mode === 'escort', run: toggle('escort', 'Escort: choose one of your units') },
      { id: 'scatter', label: 'Scatter', icon: 'scatter', isRare: true, key: 'X', hint: 'Away from each other, from shells and worms', run: () => commandManager.tell('scatter') },
    );
    const stance = combatSystem.getStance(fighters[0]);
    actions.push({ id: 'stance', label: STANCES[stance] ?? '', icon: 'stance', isRare: true, key: 'V', hint: STANCE_HINTS[stance], run: () => commandManager.nextStance() });
    return actions;
  }
}

/** ms in which a second tap of the same finger still means what stood there */
const STILL_MEANT = 600;
/** The row shrinks under the finger: the second of two quick taps fell on the ground behind it, and the men ran there. */
function shield(row: HTMLElement): void {
  const { left, top, width, height } = row.getBoundingClientRect(), cover = el('div', 'live');
  cover.style.cssText = `position: fixed; left: ${left}px; top: ${top}px; width: ${width}px; height: ${height}px; z-index: 50`;
  document.getElementById('ui-overlay')?.append(cover);
  setTimeout(() => cover.remove(), STILL_MEANT);
}
