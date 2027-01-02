/** Barrels blow up when something hits them, and take everybody within four tiles along. Nobody knows that before he has lost his first men to one. */
import type { GameContext } from '../core/GameContext';
import { BuildingType, Health, Owner, Position, buildingQuery, unitQuery } from '../core/ECS';
import { PLAYER } from '../simulation/Diplomacy';
import { TILE_SIZE } from '../utils/MathUtils';

const BARREL = /^INBarrel/;
/** He shall have read it before he walks in among them: on the Heighliner the ship's navigator talks for twenty seconds just then */
const NEAR = 30 * TILE_SIZE;
/** First the mission says what it is about */
const AFTER = 250, LOOK_EVERY = 25;

export class Barrels {
  private told = false;

  /** Says it once, when his men come near the first of them. */
  update(ctx: GameContext, tick: number): void {
    if (this.told || tick < AFTER || tick % LOOK_EVERY !== 0) return;
    const world = ctx.game.getWorld(), { buildingTypeNames } = ctx.typeRegistry;
    const barrels = [...buildingQuery(world)].filter(eid => BARREL.test(buildingTypeNames[BuildingType.id[eid]] ?? '') && Health.current[eid] > 0);
    const own = [...unitQuery(world)].filter(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0);
    if (!own.some(man => barrels.some(eid => Math.hypot(Position.x[eid] - Position.x[man], Position.z[eid] - Position.z[man]) < NEAR))) return;
    this.told = true;
    ctx.report.say({ key: 'Barrels', silent: true, text: 'Mentat : Barrels blow up when they are hit: shoot them beside the enemy, and keep your men away from them.' });
  }
}
