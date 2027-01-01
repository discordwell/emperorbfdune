/**
 * Leaving a lost battle: units that reach the flare in time get away. Ten of
 * them make an army for the campaign map. The battle is lost either way.
 */
import type { GameContext } from '../core/GameContext';
import type { CampaignBattle } from './Battle';
import { Health, Owner, Position, UnitType, buildingQuery, unitQuery, BuildingType } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { PLAYER } from '../simulation/Diplomacy';
import { TILE_SIZE } from '../utils/MathUtils';

export const RETREAT_TICKS = 4500;
export const RETREAT_UNITS = 10;
const REACH = 3 * TILE_SIZE;

export interface RetreatState {
  at: { x: number; z: number };
  ticksLeft: number;
  away: number;
}

export class Retreat {
  private running = new Map<number, RetreatState>();

  isRetreating(side: number): boolean {
    return this.running.has(side);
  }

  state(side: number): RetreatState | undefined {
    return this.running.get(side);
  }

  start(ctx: GameContext, side: number, battle: CampaignBattle): boolean {
    if (this.running.size > 0 || battle.special || (side === PLAYER && !battle.player.canRetreat)) return false;
    const start = ctx.startPositions[side];
    const attacks = (side === PLAYER) === battle.playerAttacks;
    const own = (side === PLAYER ? battle.player : battle.enemy)?.adjacent ?? [];
    const doors = (ctx.mapMetadata?.entrances ?? []).filter(e => own.length === 0 || own.includes(e.marker))
      .map(e => ({ x: e.x * TILE_SIZE, z: e.z * TILE_SIZE }))
      .sort((a, b) => Math.hypot(a.x - start.x, a.z - start.z) - Math.hypot(b.x - start.x, b.z - start.z));
    this.running.set(side, { at: attacks ? start : doors[0] ?? start, ticksLeft: RETREAT_TICKS, away: 0 });
    return true;
  }

  /** Returns how a retreat ended in this tick, if one did. */
  update(ctx: GameContext): { side: number; success: boolean } | null {
    const world = ctx.game.getWorld();
    for (const [side, retreat] of this.running) {
      for (const eid of unitQuery(world)) {
        if (Owner.playerId[eid] !== side || Health.current[eid] <= 0) continue;
        if (Math.abs(Position.x[eid] - retreat.at.x) > REACH || Math.abs(Position.z[eid] - retreat.at.z) > REACH) continue;
        if (ctx.typeRegistry.unitTypeNames[UnitType.id[eid]]?.includes('Carryall')) continue;
        Health.current[eid] = 0;
        EventBus.emit('unit:died', { entityId: eid, killerEntity: -1, silent: true });
        retreat.away++;
      }
      retreat.ticksLeft--;
      if (retreat.away >= RETREAT_UNITS) return this.end(side, true);
      if (retreat.ticksLeft <= 0 || !this.somebodyLeft(ctx, side)) return this.end(side, false);
    }
    return null;
  }

  private end(side: number, success: boolean): { side: number; success: boolean } {
    this.running.delete(side);
    return { side, success };
  }

  private somebodyLeft(ctx: GameContext, side: number): boolean {
    const world = ctx.game.getWorld();
    const { unitTypeNames, buildingTypeNames } = ctx.typeRegistry;
    return [...unitQuery(world)].some(e => Owner.playerId[e] === side && Health.current[e] > 0 && !unitTypeNames[UnitType.id[e]]?.includes('Carryall'))
      || [...buildingQuery(world)].some(e => Owner.playerId[e] === side && Health.current[e] > 0
        && /(ConYard|Barracks|Factory|Hanger|Starport)$/.test(buildingTypeNames[BuildingType.id[e]] ?? ''));
  }
}
