import { Body, Harvester, Health, Owner, Position, UnitType, buildingQuery, hasComponent, unitQuery, type World } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import type { GameContext } from '../core/GameContext';
import { spotOf } from '../campaign/goals/Look';
import { PLAYER } from '../core/Me';
import { getShortName } from '../config/DisplayNames';
import type { Commands, Point, UnitOrder } from '../simulation/Commands';
import { actsOf, whoActs } from '../ui/acts';
import { TILE_SIZE, worldToTile } from '../utils/MathUtils';
import { intentOf, type Aim, type Field, type Intent, type Look, type Mode } from './Intent';
import type { Picker } from './Picker';
import type { SelectionManager } from './SelectionManager';

export interface Held { shift?: boolean; ctrl?: boolean; alt?: boolean }

/** A click up to so many tiles beside ground that can be reached still counts. */
const SNAP = 3;
/** So many tiles from a place without a way they still go towards it */
const FAR_OFF = 60;
/** So many world units from its walls lies the place before a ship that counts for a mission. */
const DOORSTEP = 24;
/** World units from which soldiers come when a transport calls them */
const CALL = 40;

/** Turns clicks, keys and touches into orders, and answers each one with a voice and a mark. */
export class CommandManager implements Field {
  readonly player = PLAYER;
  private enabled = true;
  /** As in Emperor of 2001: the left button orders as well, the right one lets go. */
  leftOrders = false;
  private hasOrdered = false;
  private mode: Mode | null = null;
  /** The mode stays only for as long as Shift is held: one place after the other */
  private isForShift = false;
  /** What the pointer or a finger points at while one aims */
  private target: Point | null = null;

  constructor(private ctx: GameContext, private selection: SelectionManager, private picker: Picker) {
    ctx.effectsManager.orders.getSelected = () => selection.getSelectedEntities();
  }

  get world(): World { return this.ctx.game.getWorld(); }
  get commands(): Commands { return this.ctx.commands; }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.setMode(null);
  }

  isEnabled(): boolean { return this.enabled; }

  getMode(): Mode | null {
    // Those who waited for their place may have fallen meanwhile
    if (this.mode && !this.isFree(this.mode) && this.selection.getSelectedEntities().length === 0) this.setMode(null);
    return this.mode;
  }

  /** The next click on the ground, a unit or the minimap goes with this order. */
  setMode(mode: Mode | null): void {
    if (mode && !this.isFree(mode) && this.selection.getSelectedEntities().length === 0) return;
    if (mode) this.ctx.buildingPlacement.layAside();
    this.mode = mode;
    this.isForShift = false;
    this.target = null;
  }

  /** Shift is up: what waited for one more place is over. It swallowed the next order of another group. */
  endWithShift(): void { if (this.isForShift) this.setMode(null); }

  /** Needs nobody who is selected */
  private isFree(mode: Mode): boolean { return mode.kind === 'aim' || mode.kind === 'tool'; }

  aim(aim: Omit<Aim, 'kind'>): void { this.setMode({ kind: 'aim', ...aim }); }

  /** Where the effect would come down. False when nothing that has a circle is being aimed. */
  pointAt(at: Point | null): boolean {
    const { mode } = this;
    if (mode?.kind !== 'aim' || mode.radius === undefined) return false;
    this.target = at && { x: at.x, z: at.z };
    return true;
  }

  /** The same for a point of the window */
  pointOver(x: number, y: number): boolean {
    return this.hasCircle() && this.pointAt(this.ctx.scene.screenToWorld(x, y));
  }

  private hasCircle(): boolean { return this.mode?.kind === 'aim' && this.mode.radius !== undefined; }

  /** The circle to show while one aims */
  getTarget(): (Point & { radius: number }) | null {
    return this.mode?.kind === 'aim' && this.mode.radius && this.target ? { ...this.target, radius: this.mode.radius } : null;
  }

  /** The button for fingers: a finger hides what it points at, so its tap only moves the circle. */
  fire(): void {
    const { mode, target } = this;
    if (mode?.kind !== 'aim' || !target) return;
    this.setMode(null);
    mode.act(target);
  }

  /** A left click on the ground let go of his men. Once, to whoever has not given an order yet. */
  tellWhichButton(): void {
    if (this.hasOrdered || !this.selection.getSelectedEntities().some(eid => this.commands.unitDef(eid))) return;
    this.hasOrdered = true;
    this.ctx.selectionPanel.addMessage('Right click sends them there. Left click: see Options', 'var(--warn)');
  }

  /** The army went to one's own building or unit, and did not let it be chosen. */
  tellOfSecondTap(own: number): void {
    this.ctx.selectionPanel.addMessage(`They go there. Tap again to choose the ${getShortName((this.commands.buildingDef(own) ?? this.commands.unitDef(own))!.name)}`);
  }

  /** The unit under or next to a place. */
  unitNear(at: Point): number | undefined {
    const units = unitQuery(this.world).filter(eid => Health.current[eid] > 0 && distance(eid, at) < Body.radius[eid] + 1.5);
    return units.sort((a, b) => distance(a, at) - distance(b, at))[0];
  }

  /** What a click here would do. */
  intentAt(x: number, y: number, held: Held = {}, under = this.picker.at(x, y)): Intent {
    const { unitRenderer, scene } = this.ctx, memory = under === null ? unitRenderer.memoryAt(x, y) : null;
    return this.intentOver({ under, ground: (under === null && this.picker.crateAt(x, y)) || scene.screenToWorld(x, y), remembered: memory !== null && this.ctx.diplomacy.isEnemy(this.player, memory.seen.owner) }, held);
  }

  /** What a click on this point of the minimap would do. */
  intentOnMap(at: Point, held: Held = {}): Intent {
    return this.intentOver({ under: null, ground: at }, held);
  }

  private intentOver(over: Pick<Look, 'under' | 'ground' | 'remembered'>, held: Held): Intent {
    const mode: Mode | null = this.getMode()
      ?? (held.ctrl && held.alt ? { kind: 'escort', label: '' } : held.ctrl && held.shift ? { kind: 'attackMove', label: '' } : null);
    const door = over.under === null || held.ctrl || held.alt ? null : this.doorOf(over.under), at = door ?? over.ground;
    const ground = at && { x: at.x, z: at.z };
    return intentOf(this, this.selection.getSelectedEntities(), {
      under: over.under, remembered: over.remembered, ground, queue: held.shift && !held.ctrl, goThere: held.alt && !held.ctrl, force: held.ctrl && !held.alt && !held.shift,
    }, mode);
  }

  /**
   * The place before a ship or building where a mission wants somebody to go: that one counts, and not its hull. Five men stood at the
   * hull of their frigate while the clock ran out.
   */
  private doorOf(building: number): Point | null {
    if (!this.commands.buildingDef(building) || this.commands.relationOf(this.player, building) === 'enemy' || !this.selection.getSelectedEntities().some(eid => this.commands.unitDef(eid))) return null;
    const { combatSystem: { fighters }, mission } = this.ctx;
    const gap = (at: Point): number => fighters.gapTo(at.x, at.z, building);
    const places = (mission?.goals.marks ?? []).filter(({ deed, target, rough }) => deed === 'reach' && typeof target !== 'number' && !rough).map(({ target }) => spotOf(target));
    return places.filter(at => gap(at) < DOORSTEP).sort((a, b) => gap(a) - gap(b))[0] ?? null;
  }

  /** Do it. False if there was nothing to do. */
  carryOut(intent: Intent, held: Held = {}): boolean {
    if (!this.enabled) return false;
    const had = this.mode;
    if (had && had.kind !== 'tool' && had.kind !== 'route') {
      if (held.shift) this.isForShift = true;
      else this.setMode(null);
    }
    if (intent.act) {
      intent.act();
      return true;
    }
    const near = intent.towards && this.nearestTo(intent.towards.eids, intent.towards);
    if (intent.towards && near) {
      // In unexplored black nobody can know where a way ends: an army that stood still because of that was shot down
      this.ctx.selectionPanel.addMessage('No way there: as near as they can go', 'var(--warn)');
      this.issue({ ...intent.towards, ...near });
      return true;
    }
    if (intent.orders.length === 0) {
      if (had || intent.cursor.startsWith('cant')) EventBus.emit('ui:sound', { cue: 'denied' });
      if (intent.cursor === 'cantMove' && had?.kind !== 'tool') this.ctx.selectionPanel.addMessage('No way there', 'var(--warn)');
      return had !== null;
    }
    for (const order of intent.orders) this.issue(order);
    return true;
  }

  /** The one way by which the player's orders reach the units. */
  issue(order: UnitOrder): void {
    this.hasOrdered = true;
    if (order.eids.length === 0) return;
    // Before it is carried out: then a gun that is folded up is not set up any more
    this.answer(order);
    this.ctx.orders.give(order, this.player);
  }

  /** An order that needs no place: stop, guard, scatter, action. */
  tell(type: 'stop' | 'guard' | 'scatter' | 'action'): void {
    if (!this.enabled) return;
    const eids = [...this.selection.getSelectedEntities()], yards = eids.filter(eid => this.commands.isYard(eid));
    if (type !== 'action') return this.issue({ type, eids });
    if (yards.length > 0) this.ctx.orders.give({ type: 'pack', eids: yards }, this.player);
    else this.act(whoActs(this.ctx, eids));
  }

  /** What these units can do on their own account. */
  act(eids: number[]): void {
    if (eids.length > 0) this.issue({ type: 'action', eids });
    else EventBus.emit('ui:sound', { cue: 'denied' });
  }

  nextStance(): void {
    const eids = this.selection.getSelectedEntities().filter(eid => this.commands.isArmed(eid) && this.commands.unitDef(eid));
    if (eids.length > 0) this.issue({ type: 'stance', eids, stance: (this.ctx.combatSystem.getStance(eids[0]) + 1) % 3 });
  }

  /** Each of them to the refinery that is nearest. */
  sendHarvestersHome(): void {
    const refineries = buildingQuery(this.world).filter(eid => this.isMine(eid) && this.commands.buildingDef(eid)?.refinery);
    for (const eid of this.selection.getSelectedEntities().filter(one => hasComponent(this.world, Harvester, one))) {
      const at = { x: Position.x[eid], z: Position.z[eid] };
      const home = [...refineries].sort((a, b) => distance(a, at) - distance(b, at))[0];
      if (home !== undefined) this.issue({ type: 'move', eids: [eid], x: Position.x[home], z: Position.z[home] });
    }
  }

  /** Soldiers nearby who have nothing else to do come to the transports that are selected, as many as have room. */
  callAboard(): void {
    const { specials, combatSystem } = this.ctx;
    const taken = new Set<number>();
    for (const carrier of this.selection.getSelectedEntities()) {
      const def = this.commands.unitDef(carrier);
      if (!def?.apc) continue;
      const room = def.passengerCapacity - (specials.passengers.get(carrier)?.length ?? 0), at = { x: Position.x[carrier], z: Position.z[carrier] };
      const men = unitQuery(this.world)
        .filter(eid => this.isMine(eid) && !taken.has(eid) && distance(eid, at) < CALL && combatSystem.getEscortTarget(eid) === undefined
          && !this.commands.routeOf(eid) && this.commands.canEnter(eid, carrier))
        .sort((a, b) => distance(a, at) - distance(b, at)).slice(0, room);
      for (const man of men) taken.add(man);
      if (men.length > 0) this.issue({ type: 'enter', eids: men, target: carrier });
    }
    if (taken.size === 0) this.ctx.selectionPanel.addMessage('No free soldiers nearby', 'var(--warn)');
  }

  canGo(eids: number[], at: Point): boolean { return this.reachable(eids, at, 0, SNAP) !== null; }

  /** The place next to one without a way that they can come to. */
  private nearestTo(eids: number[], at: Point): Point | null { return this.reachable(eids, at, SNAP + 1, FAR_OFF); }

  /** The first place with a way, in rings of tiles around a point. */
  private reachable(all: number[], at: Point, from: number, to: number): Point | null {
    const eids = this.commands.waysOf(all);
    for (let r = from; r <= to; r++) {
      for (let z = -r; z <= r; z++) {
        for (let x = -r; x <= r; x += Math.abs(z) === r ? 1 : 2 * r) {
          const place = { x: at.x + x * TILE_SIZE, z: at.z + z * TILE_SIZE };
          if (this.commands.canReach(eids, place)) return place;
        }
      }
    }
    return null;
  }

  hasSpice(at: Point): boolean {
    const { tx, tz } = worldToTile(at.x, at.z);
    return this.ctx.terrain.getSpice(tx, tz) > 0;
  }

  private isMine(eid: number): boolean { return Owner.playerId[eid] === this.player && Health.current[eid] > 0; }

  private answer(order: UnitOrder): void {
    const { audioManager, effectsManager } = this.ctx, { eids, type } = order;
    effectsManager.orders.show(order);
    if (type === 'rally' || type === 'stance' || !hasComponent(this.world, UnitType, eids[0])) {
      EventBus.emit('ui:sound', { cue: 'click' });
      return;
    }
    const isBack = type === 'action' && actsOf(this.ctx, eids)[0]?.isOn;
    const isHostile = type === 'attack' || type === 'attackMove' || type === 'attackGround';
    const isHeard = audioManager.playUnitVoice(type === 'action' || type === 'use' ? (isBack ? 'special1' : 'special0') : isHostile ? 'attack' : 'move', eids);
    if (!isHeard) EventBus.emit('ui:sound', { cue: 'click' });
  }
}

const distance = (eid: number, at: Point): number => Math.hypot(Position.x[eid] - at.x, Position.z[eid] - at.z);
