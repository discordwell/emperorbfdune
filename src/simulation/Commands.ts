import type { Diplomacy, Relation } from './Diplomacy';
import {
  AttackTarget, Body, BuildingType, Combat, Harvester, Health, MoveTarget, Owner, Position, UnitType, hasComponent, type World,
} from '../core/ECS';
import { EventBus } from '../core/EventBus';
import type { GameRules } from '../config/RulesParser';
import type { UnitDef } from '../config/UnitDefs';
import type { BuildingDef } from '../config/BuildingDefs';
import type { TypeRegistry } from '../core/TypeRegistry';
import type { CombatSystem } from './CombatSystem';
import type { AbilityId, Aim } from './abilities';
import { FREE, wayOutOf, type BuildingGrid } from './BuildingGrid';
import type { MovementSystem } from './MovementSystem';
import { INFANTRY, VEHICLE } from './Navigation';
import { simRng } from '../utils/DeterministicRNG';
import { TILE_SIZE, worldToTile } from '../utils/MathUtils';

export interface Point { x: number; z: number }

/** What a person tells units to do, as plain data. `queue`: after what they are already doing. */
export type UnitOrder =
  | { type: 'move' | 'attackMove' | 'patrol' | 'attackGround'; eids: number[]; x: number; z: number; queue?: boolean }
  /** `force`: also at one's own */
  | { type: 'attack' | 'escort' | 'enter'; eids: number[]; target: number; queue?: boolean; force?: boolean }
  | { type: 'rally'; eids: number[]; x: number; z: number }
  | { type: 'stance'; eids: number[]; stance: number }
  | { type: 'stop' | 'guard' | 'scatter' | 'action'; eids: number[] }
  /** A special unit's ability that needs a place or a unit: fold space there, copy that one. */
  | { type: 'use'; eids: number[]; x: number; z: number; target?: number };

/** What a person tells the base to do; see BaseOrders.ts. */
export type BaseOrder =
  | { type: 'build' | 'repeat' | 'upgrade' | 'starport'; name: string }
  /** `index`: the one in its line that was clicked; without it the last of that name */
  | { type: 'takeBack'; name: string; index?: number }
  | { type: 'place'; name: string; x: number; z: number }
  | { type: 'wall'; name: string; tiles: { tx: number; tz: number }[] }
  | { type: 'giveBack'; name: string }
  | { type: 'sell' | 'repair'; eids: number[] }
  /** A construction yard becomes an MCV again. */
  | { type: 'pack'; eids: number[] }
  /** Of several like it this one lets new units out. */
  | { type: 'primary'; eids: number[] }
  | { type: 'palace'; x: number; z: number };

/** About a whole side, where several people play; see Leaders.ts. */
export type SideOrder =
  /** The computer takes over, as when the line to its person is gone, and hands the side back. */
  | { type: 'computerLeads' | 'personLeads' }
  /** The side is out of the battle. In a mission the battle is lost. */
  | { type: 'giveUp' }
  /** Out of a battle of the campaign, with who reaches the flare. */
  | { type: 'retreat' }
  /** Enough of this scene: the lesson ends its own, a mission plays it faster. */
  | { type: 'hurry' }
  | { type: 'gift'; to: number; money: number };

export type Order = UnitOrder | BaseOrder | SideOrder;

type Task =
  | { type: 'move' | 'attackMove' | 'patrol' | 'attackGround'; x: number; z: number }
  | { type: 'attack' | 'escort' | 'enter'; target: number; force?: boolean };

/** Units that were told the same thing go from task to task together. The first task is the present one. */
interface Plan { eids: number[]; tasks: Task[] }

/** Special units, see abilities/index.ts. */
export interface UnitAbilities {
  /** What the unit can do now. */
  of(eid: number): AbilityId | null;
  primaryAction(eid: number): 'done' | 'place' | 'unit' | null;
  use(eid: number, aim: Aim): boolean;
  /** Big guns are set up or packed together. */
  turnGuns(eids: number[]): void;
  canGoInto(man: number, place: number): boolean;
  board(man: number, carrier: number): void;
  canWorkOn(eid: number, target: number): boolean;
  /** These units need a click on the map before they can act. */
  askWhere(eids: number[], needs: 'place' | 'unit'): void;
}

export interface CommandsDeps {
  rules: GameRules;
  types: TypeRegistry;
  combat: CombatSystem;
  diplomacy: Diplomacy;
  abilities: UnitAbilities;
  movement: MovementSystem;
  grid: BuildingGrid;
  getWorld: () => World;
}

/** Tiles from the middle of the largest building to free ground beside it, and some more */
const BESIDE = 14;
/** A tile and those around it: nobody gathers right at a wall or in a doorway. */
const AROUND = [-1, 0, 1].flatMap(z => [-1, 0, 1].map(x => [x, z] as const));

/** Carries out orders: what each group does now, what it does next, and where new units gather. */
export class Commands {
  static readonly transient = ['deps', 'makers', 'version'];

  private plans = new Map<number, Plan>();
  /** Changes whenever a plan does. */
  version = 0;
  private rallies = new Map<number, Point>();
  /** Buildings that let new units out before others like them */
  private primaries = new Set<number>();
  private makers: Set<string> | null = null;

  constructor(private deps: CommandsDeps) {}

  execute(order: UnitOrder): void {
    const eids = order.eids.filter(eid => Health.current[eid] > 0);
    if (order.type === 'rally') {
      for (const eid of eids) {
        const isItself = Math.abs(order.x - Position.x[eid]) <= Body.halfX[eid] && Math.abs(order.z - Position.z[eid]) <= Body.halfZ[eid];
        if (isItself) this.rallies.delete(eid);
        else this.rallies.set(eid, { x: order.x, z: order.z });
      }
      return;
    }
    const world = this.deps.getWorld();
    const units = eids.filter(eid => hasComponent(world, MoveTarget, eid));
    if (units.length === 0) return;
    switch (order.type) {
      case 'move': case 'attackMove': case 'patrol': case 'attackGround':
        this.give(units, { type: order.type, x: order.x, z: order.z }, order.queue);
        break;
      case 'attack': case 'escort': case 'enter':
        this.give(units.filter(eid => eid !== order.target), { type: order.type, target: order.target, force: order.force }, order.queue);
        break;
      case 'stop':
        this.halt(units);
        break;
      case 'guard':
        this.halt(units);
        for (const eid of units) this.deps.combat.setGuardPosition(eid, Position.x[eid], Position.z[eid]);
        break;
      case 'stance':
        for (const eid of units) this.deps.combat.setStance(eid, order.stance);
        break;
      case 'scatter':
        this.scatter(units);
        break;
      case 'action':
        this.act(units);
        break;
      case 'use':
        for (const eid of units) if (this.deps.abilities.use(eid, { x: order.x, z: order.z, eid: order.target })) this.leave(eid);
        break;
    }
  }

  /** Key D or a click on the unit itself. */
  private act(units: number[]): void {
    const { abilities } = this.deps;
    const waiting = { place: [] as number[], unit: [] as number[] };
    const guns = units.filter(eid => abilities.of(eid) === 'bigGun');
    abilities.turnGuns(guns);
    for (const eid of guns) this.leave(eid);
    for (const eid of units) {
      if (guns.includes(eid)) continue;
      const next = abilities.primaryAction(eid);
      if (next === 'done') this.leave(eid);
      else if (next) waiting[next].push(eid);
    }
    if (waiting.place.length > 0) abilities.askWhere(waiting.place, 'place');
    else if (waiting.unit.length > 0) abilities.askWhere(waiting.unit, 'unit');
  }

  /** Go on with the next task where one is done. Once a step. */
  tick(world: World): void {
    for (const plan of new Set(this.plans.values())) {
      for (const eid of plan.eids) {
        if (!hasComponent(world, Health, eid) || Health.current[eid] <= 0) this.leave(eid);
      }
      if (plan.eids.length === 0) continue;
      const now = plan.tasks[0];
      const done = plan.eids.filter(eid => this.isDone(world, eid, now));
      const last = plan.tasks.length === 1;
      if (done.length < plan.eids.length * (last ? 1 : 0.5)) continue;
      this.version++;
      plan.tasks.shift();
      if (now.type === 'patrol') plan.tasks.push(now);
      if (plan.tasks.length > 0) this.begin(plan.eids, plan.tasks[0]);
      else this.leaveAll(plan.eids);
    }
  }

  forget(eid: number): void {
    this.leave(eid);
    this.primaries.delete(eid);
    this.rallies.delete(eid);
  }

  /** The points a unit still goes to, and what for. */
  routeOf(eid: number): { points: Point[]; type: Task['type'] } | null {
    const plan = this.plans.get(eid);
    if (!plan) return null;
    return {
      points: plan.tasks.map(t => 'target' in t ? { x: Position.x[t.target], z: Position.z[t.target] } : { x: t.x, z: t.z }),
      type: plan.tasks[0].type,
    };
  }

  isPrimary(building: number): boolean { return this.primaries.has(building); }

  /** Once more: none is before the others. */
  togglePrimary(building: number): void {
    const wasFirst = this.primaries.delete(building);
    for (const other of this.primaries) if (this.isLike(other, building)) this.primaries.delete(other);
    if (!wasFirst) this.primaries.add(building);
  }

  private isLike(a: number, b: number): boolean {
    return BuildingType.id[a] === BuildingType.id[b] && Owner.playerId[a] === Owner.playerId[b];
  }

  rallyOf(building: number): Point | null {
    return this.rallies.get(building) ?? null;
  }

  /** Nobody knows from which of two barracks the next man will come, so one without a point of its own takes the other's. */
  private rallyFor(building: number): Point | null {
    for (const [other, at] of [[building, this.rallyOf(building)] as const, ...this.rallies]) {
      if (at && this.isLike(other, building)) return at;
    }
    return null;
  }

  allRallies(): ReadonlyMap<number, Point> { return this.rallies; }

  /** Send a unit that has just been made to the gathering point of its building; false when there is none. Harvesters go to work by themselves. */
  sendToRally(eid: number, building: number): boolean {
    const at = this.rallyFor(building);
    if (at && !hasComponent(this.deps.getWorld(), Harvester, eid)) this.execute({ type: 'move', eids: [eid], ...at });
    return at !== null;
  }

  /** Is there a way to this place for one of these units, or for what these buildings make? */
  canReach(eids: number[], { x, z }: Point): boolean {
    const { movement } = this.deps;
    return eids.some(eid => {
      const building = this.buildingDef(eid);
      if (!building) return movement.isFlyer(eid) || movement.canReach(Position.x[eid], Position.z[eid], x, z, movement.moverOf(eid));
      // From before its door, for what comes out of it
      const way = wayOutOf(eid), ahead = 2 * TILE_SIZE;
      return movement.canReach(Position.x[eid] + way.x * (Body.halfX[eid] + ahead), Position.z[eid] + way.z * (Body.halfZ[eid] + ahead), x, z, building.name.endsWith('Barracks') ? INFANTRY : VEHICLE);
    });
  }

  /** One of each sort for which the ways are the same: who asks for many places need not ask for a thousand units each time. */
  waysOf(eids: number[]): number[] {
    const { nav } = this.deps.movement, seen = new Set<number>();
    nav.refresh();
    return eids.filter(eid => {
      if (this.buildingDef(eid) || this.deps.movement.isFlyer(eid)) return true;
      const mover = this.deps.movement.moverOf(eid), key = nav.landOf(mover, nav.nearestOpen(mover, Position.x[eid], Position.z[eid])) * 3 + mover;
      return !seen.has(key) && seen.add(key);
    });
  }

  /** Where what these buildings make can gather: here, or if a building stands here, the nearest free place beside it. Null if there is none. */
  gatheringPlace(makers: number[], at: Point): Point | null {
    const { grid } = this.deps, { tx, tz } = worldToTile(at.x, at.z);
    if (grid.cellAt(tx, tz) === FREE) return at;
    let best: Point | null = null, bestFar = BESIDE;
    for (let dz = -BESIDE; dz <= BESIDE; dz++) {
      for (let dx = -BESIDE; dx <= BESIDE; dx++) {
        const far = Math.hypot(dx, dz), place = { x: (tx + dx + 0.5) * TILE_SIZE, z: (tz + dz + 0.5) * TILE_SIZE };
        if (far >= bestFar || !AROUND.every(([x, z]) => grid.cellAt(tx + dx + x, tz + dz + z) === FREE) || !this.canReach(makers, place)) continue;
        best = place;
        bestFar = far;
      }
    }
    return best;
  }

  unitDef(eid: number): UnitDef | null {
    if (!hasComponent(this.deps.getWorld(), UnitType, eid)) return null;
    return this.deps.rules.units.get(this.deps.types.unitTypeNames[UnitType.id[eid]] ?? '') ?? null;
  }

  buildingDef(eid: number): BuildingDef | null {
    if (!hasComponent(this.deps.getWorld(), BuildingType, eid)) return null;
    return this.deps.rules.buildings.get(this.deps.types.buildingTypeNames[BuildingType.id[eid]] ?? '') ?? null;
  }

  isYard(eid: number): boolean { return this.buildingDef(eid)?.name.endsWith('ConYard') === true; }

  /** Do units come out of this building? */
  makesUnits(eid: number): boolean {
    this.makers ??= new Set([...this.deps.rules.units.values()].flatMap(def => [def.primaryBuilding, ...def.primaryBuildingAlts]));
    const name = this.buildingDef(eid)?.name ?? '';
    // A frigate on a heighliner is listed as a maker too, but nobody can buy there
    return (this.makers.has(name) && !name.includes('Frigate')) || name.includes('Starport');
  }

  isArmed(eid: number): boolean { return hasComponent(this.deps.getWorld(), Combat, eid); }

  /** Who fights, and who mends their vehicles; not the engineers, though those of Harkonnen carry a pistol. */
  goesWithArmy(eid: number): boolean {
    const def = this.unitDef(eid);
    return def !== null && !def.harvester && !def.engineer && (def.repair || this.isArmed(eid));
  }

  /** A carryall, or what hangs on one */
  isHauled(eid: number): boolean {
    const def = this.unitDef(eid);
    return def !== null && (def.carryall || (!def.canFly && this.deps.movement.isFlyer(eid)));
  }

  /** Can this unit or turret hurt the target at all? */
  canAttack(eid: number, target: number): boolean {
    const { fighters } = this.deps.combat;
    return hasComponent(this.deps.getWorld(), Combat, eid) && fighters.lives(target) && fighters.powerAgainst(eid, target) > 0;
  }

  /** What the owner of that unit or building is to this player */
  relationOf(player: number, eid: number): Relation { return this.deps.diplomacy.get(player, Owner.playerId[eid]); }

  /** Does this unit walk up to the target instead of shooting at it: capture, mend, blow up, board, teach? */
  canEnter(eid: number, target: number): boolean {
    return this.deps.abilities.canGoInto(eid, target) || this.deps.abilities.canWorkOn(eid, target);
  }

  actionOf(eid: number): AbilityId | null {
    return this.deps.abilities.of(eid);
  }

  private give(eids: number[], task: Task, queue = false): void {
    if (eids.length === 0) return;
    if (queue) {
      const parts = new Map<Plan | undefined, number[]>();
      for (const eid of eids) {
        const plan = this.plans.get(eid), part = parts.get(plan);
        if (part) part.push(eid); else parts.set(plan, [eid]);
      }
      for (const [plan, part] of parts) {
        if (!plan) this.start(part, [task]);
        else if (part.length === plan.eids.length) { plan.tasks.push(task); this.version++; }
        else this.enlist(part, [...plan.tasks, task]);
      }
      return;
    }
    if (task.type !== 'patrol') return this.start(eids, [task]);
    // A patrol goes back to where it began
    const { x, z } = middle(eids);
    this.start(eids, [task, { type: 'patrol', x, z }]);
  }

  private start(eids: number[], tasks: Task[]): void {
    this.enlist(eids, tasks);
    this.begin(eids, tasks[0]);
  }

  private enlist(eids: number[], tasks: Task[]): void {
    this.leaveAll(eids);
    const plan: Plan = { eids: [...eids], tasks };
    for (const eid of eids) this.plans.set(eid, plan);
    this.version++;
  }

  private leave(eid: number): void {
    const plan = this.plans.get(eid);
    if (!plan) return;
    plan.eids = plan.eids.filter(e => e !== eid);
    this.plans.delete(eid);
    this.version++;
  }

  /** A whole army at once: one by one a thousand of them took a thousand times a thousand looks. */
  private leaveAll(eids: number[]): void {
    const leaving = new Set(eids);
    for (const plan of new Set(eids.map(eid => this.plans.get(eid)))) if (plan) plan.eids = plan.eids.filter(eid => !leaving.has(eid));
    for (const eid of leaving) this.plans.delete(eid);
    this.version++;
  }

  private begin(eids: number[], task: Task): void {
    const { combat } = this.deps;
    this.calmDown(eids);
    if (task.type === 'attackGround') {
      this.deps.movement.orderStop(eids);
      for (const eid of eids) combat.attackGround(eid, task.x, task.z);
      return;
    }
    if ('x' in task) {
      this.goTo(eids, task.x, task.z);
      if (task.type !== 'move') combat.setAttackMove(eids);
      return;
    }
    const { target } = task;
    const x = Position.x[target], z = Position.z[target];
    // He who is called to somebody does not first walk his old way to its end
    if (task.type === 'escort') this.deps.movement.orderStop(eids);
    if (task.type === 'enter') return; // `enter` sends each on its way
    if (task.type === 'attack') this.deps.movement.marchTogether(eids, x, z);
    for (const eid of eids) {
      if (task.type === 'attack') combat.attack(eid, target, task.force);
      else {
        combat.setEscortTarget(eid, target);
        combat.setGuardPosition(eid, x, z);
      }
    }
    if (task.type === 'attack') EventBus.emit('unit:attack', { attackerIds: eids, targetId: target });
  }

  private isDone(world: World, eid: number, task: Task): boolean {
    if (task.type === 'attackGround') return false; // until told otherwise
    if ('x' in task) {
      if (MoveTarget.active[eid] === 1) return false;
      return task.type === 'move' || Math.hypot(task.x - Position.x[eid], task.z - Position.z[eid]) < 6 * TILE_SIZE;
    }
    const { target } = task;
    if (!hasComponent(world, Health, target) || Health.current[target] <= 0) return true;
    if (task.type === 'attack') return AttackTarget.active[eid] === 0;
    return task.type === 'enter' && this.enter(eid, target);
  }

  /** On the way to something. True when it is done, or cannot be done any more. */
  private enter(eid: number, target: number): boolean {
    const { abilities } = this.deps;
    if (abilities.canGoInto(eid, target)) {
      abilities.board(eid, target);
      return false;
    }
    if (!abilities.canWorkOn(eid, target)) return true;
    AttackTarget.entityId[eid] = target;
    AttackTarget.active[eid] = 1;
    return false;
  }

  private halt(eids: number[]): void {
    this.leaveAll(eids);
    this.calmDown(eids);
    this.deps.movement.orderStop(eids);
    EventBus.emit('unit:stop', { entityIds: eids });
  }

  /** Forget whom they fought, followed or waited for. */
  private calmDown(eids: number[]): void {
    const { combat } = this.deps;
    for (const eid of eids) {
      combat.forgetOrders(eid);
      AttackTarget.active[eid] = 0;
    }
  }

  /** Everybody away from the middle of the group, from shells and worms */
  private scatter(eids: number[]): void {
    const { x, z } = middle(eids);
    for (const eid of eids) {
      const angle = eids.length === 1
        ? simRng.random() * Math.PI * 2
        : Math.atan2(Position.z[eid] - z, Position.x[eid] - x) + simRng.random() - 0.5;
      const far = 2 * TILE_SIZE + 2 * Body.radius[eid];
      this.start([eid], [{ type: 'move', x: Position.x[eid] + Math.cos(angle) * far, z: Position.z[eid] + Math.sin(angle) * far }]);
    }
  }

  private goTo(eids: number[], x: number, z: number): void {
    this.deps.movement.orderMove(eids, x, z);
    EventBus.emit('unit:move', { entityIds: eids, x, z });
  }
}

function middle(eids: number[]): Point {
  let x = 0, z = 0;
  for (const eid of eids) { x += Position.x[eid]; z += Position.z[eid]; }
  return { x: x / eids.length, z: z / eids.length };
}
