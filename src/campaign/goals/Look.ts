/** What the goals of a mission ask about: who is where, and how far the script has come. */
import type { GameContext } from '../../core/GameContext';
import { BuildingType, Health, Owner, Position, UnitType, buildingQuery, unitQuery } from '../../core/ECS';
import { PLAYER } from '../../simulation/Diplomacy';
import { worldToTile } from '../../utils/MathUtils';
import type { TokPos } from '../scripting/tok/TokTypes';
import type { GoalMark } from './MissionGoals';

/** A unit or building by its entity, or a place on the ground */
export type Target = number | TokPos;

/** World units */
const NEAR = 50;

export class Look {
  private readonly standing: number[];
  private readonly moving: number[];
  private readonly buildings: Set<number>;

  constructor(readonly ctx: GameContext, readonly tick: number) {
    const world = ctx.game.getWorld(), here = (eid: number) => Health.current[eid] > 0 && Position.x[eid] > -900;
    this.standing = [...buildingQuery(world)].filter(here);
    this.moving = [...unitQuery(world)].filter(here);
    this.buildings = new Set(this.standing);
  }

  /** What the script says of the second task, once the battle runs */
  get met(): boolean | null {
    const { end } = this.ctx.mission!;
    return end.isObjectiveDecided ? end.objectiveMet : null;
  }

  // The numbers of variables are those in decompiled_missions/
  number(slot: number): number {
    return Number(this.ctx.missionScriptRunner?.variable(slot) ?? 0);
  }

  flag(slot: number): boolean {
    return this.number(slot) !== 0;
  }

  place(slot: number): TokPos {
    const at = this.ctx.missionScriptRunner?.variable(slot);
    return typeof at === 'object' ? at : { x: 0, z: 0 };
  }

  /** Those of the objects in these variables that are alive */
  objects(...slots: number[]): number[] {
    return slots.map(slot => this.ctx.missionScriptRunner?.objectIn(this.ctx, slot) ?? -1).filter(eid => eid >= 0);
  }

  /** Units of the sides in these variables */
  unitsOf(...slots: number[]): number[] {
    const sides = new Set(slots.map(slot => this.number(slot)));
    return this.moving.filter(eid => sides.has(Owner.playerId[eid]));
  }

  buildingsOf(...slots: number[]): number[] {
    const sides = new Set(slots.map(slot => this.number(slot)));
    return this.standing.filter(eid => sides.has(Owner.playerId[eid]));
  }

  /** Everything of this name that is the player's enemy */
  enemies(...names: string[]): number[] {
    return [...this.standing, ...this.moving].filter(eid => names.includes(this.nameOf(eid)) && this.isEnemy(eid));
  }

  /** What a side has of these */
  named(side: number, ...names: string[]): number[] {
    return [...this.standing, ...this.moving].filter(eid => Owner.playerId[eid] === side && names.includes(this.nameOf(eid)));
  }

  moneyOf(slot: number): number {
    return this.ctx.harvestSystem.getSolaris(this.number(slot));
  }

  all(side: number): { buildings: number[]; units: number[] } {
    const own = (eid: number) => Owner.playerId[eid] === side;
    return { buildings: this.standing.filter(own), units: this.moving.filter(own) };
  }

  /** No man shoots without an order at a building that is not among these, unless it shoots itself. */
  spareTheRest(meant: readonly Target[]): void {
    const { spared, fighters } = this.ctx.combatSystem;
    for (const eid of this.standing) if (this.isEnemy(eid) && !meant.includes(eid) && fighters.of(eid).guns.length === 0) spared.add(eid);
  }

  notOurs = (eid: number): boolean => Owner.playerId[eid] !== PLAYER;

  isEnemy(eid: number): boolean {
    return this.ctx.diplomacy.isEnemy(PLAYER, Owner.playerId[eid]);
  }

  nameOf(eid: number): string {
    const { unitTypeNames, buildingTypeNames } = this.ctx.typeRegistry;
    return (this.buildings.has(eid) ? buildingTypeNames[BuildingType.id[eid]] : unitTypeNames[UnitType.id[eid]]) ?? '';
  }

  /** Has the player been where it stands? */
  explored(target: Target): boolean {
    return this.fog(target, 'isTileExplored');
  }

  /** Seen, and so near to somebody of the player's that it matters to him now */
  isNearMen = (eid: number): boolean => this.visible(eid)
    && this.moving.some(man => Owner.playerId[man] === PLAYER && Math.hypot(Position.x[man] - Position.x[eid], Position.z[man] - Position.z[eid]) < NEAR);

  /** Does anybody shoot or bite at it now? */
  isAttacked(...eids: number[]): boolean {
    return this.moving.some(eid => eids.includes(this.ctx.combatSystem.targetOf(eid)));
  }

  visible(target: Target): boolean {
    return this.fog(target, 'isTileVisible');
  }

  private fog(target: Target, ask: 'isTileExplored' | 'isTileVisible'): boolean {
    const { fogOfWar } = this.ctx, { x, z } = spotOf(target), { tx, tz } = worldToTile(x, z);
    return !fogOfWar.isEnabled() || fogOfWar[ask](tx, tz);
  }
}

export function spotOf(target: Target): TokPos {
  return typeof target === 'number' ? { x: Position.x[target], z: Position.z[target] } : target;
}

/** World units: the middle of an area in which something lies that the player has not seen yet */
const AREA = 32;

/** Where a mark stands: a place that is not known is only told by its area. */
export function placeOf({ terrain }: GameContext, { target, rough }: GoalMark): [x: number, z: number] {
  const { x, z } = spotOf(target);
  if (!rough) return [x, z];
  const within = (at: number, tiles: number): number => Math.min((Math.floor(at / AREA) + 0.5) * AREA, tiles * 2 - 8);
  return [within(x, terrain.getMapWidth()), within(z, terrain.getMapHeight())];
}
