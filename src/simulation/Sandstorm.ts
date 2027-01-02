import type { GameContext } from '../core/GameContext';
import { BuildingType, Body, Health, Position, UnitType, buildingQuery, unitQuery } from '../core/ECS';
import { EventBus, type DeathType } from '../core/EventBus';
import { simRng } from '../utils/DeterministicRNG';
import { GameConstants } from '../utils/Constants';
import { MODEL_SCALE, TILE_SIZE } from '../utils/MathUtils';
import type { Whirlwind } from './MovementSystem';

/** How far the sand flies round it, in world units */
export const HAZE = 14;
/** `[StormUnit]` in rules.txt: three tiles wide, speed 3, on sand only */
const REACH = 6, SPEED = 3 * MODEL_SCALE;
/** Whoever drives by keeps so far from its middle. */
const ROOM = 14;

/** Steps in which it only gathers: it rose in the middle of a marching column and killed in the same second as it was told of. */
const BREWS = 75;

/** Now and then a whirlwind wanders over the sand. Whatever it touches it picks up, or at least damages. */
export class Sandstorm {
  private wait = GameConstants.STORM_MIN_WAIT;
  private storm: { x: number; z: number; heading: number; ticksLeft: number; brews: number; touched: Set<number> } | null = null;

  constructor() { this.wait = this.nextWait(); }

  private nextWait(): number {
    return GameConstants.STORM_MIN_WAIT + Math.floor(simRng.random() * GameConstants.STORM_MAX_WAIT);
  }

  perils(): Whirlwind[] { return this.storm ? [{ x: this.storm.x, z: this.storm.z, room: ROOM, isWorm: false, toX: Math.sin(this.storm.heading), toZ: Math.cos(this.storm.heading) }] : []; }

  get at(): { x: number; z: number } | null { return this.storm; }

  /** Is this point in the flying sand? Units there are slow and see little. */
  covers(x: number, z: number): boolean {
    return this.storm !== null && Math.hypot(this.storm.x - x, this.storm.z - z) < HAZE;
  }

  update(ctx: GameContext): void {
    if (this.storm) this.move(ctx);
    else if (--this.wait <= 0) this.begin(ctx);
  }

  private begin(ctx: GameContext): void {
    this.wait = this.nextWait();
    const w = ctx.terrain.getMapWidth(), h = ctx.terrain.getMapHeight();
    for (let attempt = 0; attempt < 50; attempt++) {
      const x = simRng.random() * w * TILE_SIZE, z = simRng.random() * h * TILE_SIZE;
      if (!this.isSand(ctx, x, z)) continue;
      const life = GameConstants.STORM_MIN_LIFE
        + Math.floor(simRng.random() * (GameConstants.STORM_MAX_LIFE - GameConstants.STORM_MIN_LIFE));
      this.storm = { x, z, heading: simRng.random() * Math.PI * 2, ticksLeft: life, brews: BREWS, touched: new Set() };
      EventBus.emit('storm:began', { x, z });
      return;
    }
  }

  private isSand(ctx: GameContext, x: number, z: number): boolean {
    return ctx.terrain.isSand(Math.floor(x / TILE_SIZE), Math.floor(z / TILE_SIZE));
  }

  private move(ctx: GameContext): void {
    const storm = this.storm!;
    if (--storm.ticksLeft <= 0) {
      this.storm = null;
      EventBus.emit('storm:ended', {});
      return;
    }
    if (storm.brews > 0) { storm.brews--; return; }
    if (storm.ticksLeft % 25 === 0) storm.heading += (simRng.random() - 0.5) * 0.9;
    for (const turn of [0, 0.7, -0.7, 1.6, -1.6, Math.PI]) {
      const heading = storm.heading + turn;
      // It looks two tiles ahead, so that it turns before the rock and not on it
      if (!this.isSand(ctx, storm.x + Math.sin(heading) * 4, storm.z + Math.cos(heading) * 4)) continue;
      storm.heading = heading;
      storm.x += Math.sin(heading) * SPEED;
      storm.z += Math.cos(heading) * SPEED;
      break;
    }
    this.strike(ctx);
  }

  private strike(ctx: GameContext): void {
    const storm = this.storm!, world = ctx.game.getWorld();
    const { unitTypeNames, buildingTypeNames } = ctx.typeRegistry;
    for (const eid of unitQuery(world)) {
      if (Health.current[eid] <= 0 || ctx.movement.isFlyer(eid)) continue;
      if (Math.hypot(Position.x[eid] - storm.x, Position.z[eid] - storm.z) > REACH) {
        storm.touched.delete(eid);
        continue;
      }
      const picksUp = !storm.touched.has(eid) && simRng.random() * 255 < GameConstants.STORM_KILL_CHANCE;
      storm.touched.add(eid);
      const damage = ctx.gameRules.units.get(unitTypeNames[UnitType.id[eid]] ?? '')?.stormDamage ?? 0;
      this.hurt(eid, picksUp ? Health.current[eid] : damage, picksUp ? 'storm' : undefined);
    }
    for (const eid of buildingQuery(world)) {
      if (Health.current[eid] <= 0) continue;
      const dx = Math.max(0, Math.abs(Position.x[eid] - storm.x) - Body.halfX[eid]);
      const dz = Math.max(0, Math.abs(Position.z[eid] - storm.z) - Body.halfZ[eid]);
      if (Math.hypot(dx, dz) > REACH) continue;
      this.hurt(eid, ctx.gameRules.buildings.get(buildingTypeNames[BuildingType.id[eid]] ?? '')?.stormDamage ?? 0);
    }
  }

  private hurt(eid: number, damage: number, deathType?: DeathType): void {
    if (damage <= 0) return;
    Health.current[eid] = Math.max(0, Health.current[eid] - damage);
    if (Health.current[eid] <= 0) EventBus.emit('unit:died', { entityId: eid, killerEntity: -1, deathType });
  }
}
