import type { GameContext } from '../core/GameContext';
import type { UnitDef } from '../config/UnitDefs';
import { EventBus } from '../core/EventBus';
import { Health, MoveTarget, Owner, Position, unitQuery, buildingQuery } from '../core/ECS';
import { GameConstants } from '../utils/Constants';
import { MODEL_SCALE, TILE_SIZE } from '../utils/MathUtils';
import { Rest } from './combat/Fighters';
import { tell } from './abilities/Specials';

export type Superweapon = 'DeathHand' | 'HawkStrike' | 'ChaosLightning';

interface Kind {
  weapon: Superweapon;
  palace: string;
  /** Steps to load. */
  loads: number;
  /** World units. */
  radius: number;
  bullet: string;
  speed: number;
}

interface Charge { palaceType: string; charge: number; ready: boolean }
interface Strike {
  weapon: Superweapon;
  owner: number;
  x: number;
  z: number;
  ticksLeft: number;
  /** Of the palace that fired it; a mission fires without one. */
  from?: Charge;
}

/** Share of the charge that a palace keeps when its Hawk or lightning finds nobody. */
const KEPT = 0.75;

/** Steps from the order until the Hawk or the lightning comes down, and that the Death Hand needs to rise and fall. */
const WARNING = 40, MISSILE_RISES = 60;
/** Who fires sees the place from so many steps before the strike until so many after it, and so far around it in world units. */
const SEEN_BEFORE = 40, SEEN_AFTER = 175, SEEN_AROUND = 4 * TILE_SIZE;

export interface Palace {
  type: Superweapon;
  charge: number;
  loads: number;
  ready: boolean;
  /** Until it is ready, with as much power as now */
  seconds: number;
  /** It loads slower because power is short. */
  slow: boolean;
  /** How far it works around its target, in world units */
  radius: number;
}

/** In rules.txt the weapon is a unit that the palace makes. */
export function superweaponOf(def: UnitDef): Superweapon | null {
  return def.deathHand ? 'DeathHand' : def.hawkWeapon ? 'HawkStrike' : def.beamWeapon ? 'ChaosLightning' : null;
}

/** The palaces' weapons, the same for every player. A computer player asks `palaceOf` and calls `fire` like a person. */
export class SuperweaponSystem {
  private kinds = new Map<string, Kind>();
  private charges = new Map<number, Charge>();
  private strikes: Strike[] = [];

  constructor(private ctx: GameContext) {
    const { units, bullets } = ctx.gameRules;
    for (const def of units.values()) {
      const weapon = superweaponOf(def);
      if (!weapon) continue;
      const bullet = def.resource.split(',').map(name => name.trim()).find(name => bullets.has(name)) ?? 'DeathHandBomb';
      this.kinds.set(def.primaryBuilding, {
        weapon, palace: def.primaryBuilding, loads: def.buildTime, bullet,
        radius: bullets.get(bullet)!.blastRadius * MODEL_SCALE, speed: Math.max(1, def.speed) * MODEL_SCALE,
      });
    }
  }

  /** For the picture: what a player's palace has and how far it is loaded. */
  palaceOf(player: number): Palace | null {
    const charge = this.charges.get(player), kind = charge && this.kinds.get(charge.palaceType);
    if (!charge || !kind) return null;
    const power = this.ctx.productionSystem.getPowerMultiplier(player);
    return {
      type: kind.weapon, charge: charge.charge, loads: kind.loads, ready: charge.ready, radius: kind.radius,
      seconds: Math.ceil((kind.loads - charge.charge) / (25 * power)), slow: power < 1,
    };
  }

  isReady(player: number): boolean { return this.charges.get(player)?.ready === true; }

  /** Fire at a place. False when it is not loaded. */
  fire(player: number, x: number, z: number): boolean {
    const charge = this.charges.get(player), kind = charge && this.kinds.get(charge.palaceType);
    if (!kind || !charge!.ready) return false;
    charge!.charge = 0;
    charge!.ready = false;
    this.launch(kind.weapon, player, x, z, charge);
    return true;
  }

  /** What a house's palace has; the sub-houses have none. */
  weaponOf(prefix: string): Superweapon | null { return this.kinds.get(`${prefix}Palace`)?.weapon ?? null; }

  /** Missions fire them without a palace. */
  launch(weapon: Superweapon, owner: number, x: number, z: number, from?: Charge): void {
    const palace = this.palacePlace(owner);
    const kind = this.kindOf(weapon);
    const ticks = weapon === 'DeathHand' ? MISSILE_RISES + Math.round(Math.hypot(x - palace.x, z - palace.z) / kind.speed) : WARNING;
    const strike = { weapon, owner, x, z, ticksLeft: ticks, from };
    this.strikes.push(strike);
    if (ticks <= SEEN_BEFORE) this.show(strike);
    EventBus.emit('superweapon:fired', { owner, type: weapon, x, z, fromX: palace.x, fromZ: palace.z, ticks });
  }

  private palacePlace(owner: number): { x: number; z: number } {
    const f = this.ctx.combatSystem.fighters;
    const palace = buildingQuery(this.ctx.game.getWorld()).find(eid => Owner.playerId[eid] === owner && f.lives(eid) && this.kinds.has(f.of(eid).name));
    return palace === undefined ? { x: 0, z: 0 } : { x: Position.x[palace], z: Position.z[palace] };
  }

  update(tick: number): void {
    for (const strike of this.strikes) {
      if (--strike.ticksLeft === 0) this.comeDown(strike);
      else if (strike.ticksLeft === SEEN_BEFORE) this.show(strike);
    }
    this.strikes = this.strikes.filter(strike => strike.ticksLeft > 0);
    this.updateFleeing(tick);
    if (tick % 25 !== 0) return;
    this.load();
  }

  private load(): void {
    const { ctx } = this, f = ctx.combatSystem.fighters;
    const palaces = new Map<number, string>();
    for (const eid of buildingQuery(ctx.game.getWorld())) {
      const player = Owner.playerId[eid];
      if (f.lives(eid) && !palaces.has(player) && this.kinds.has(f.of(eid).name)) palaces.set(player, f.of(eid).name);
    }
    for (const player of this.charges.keys()) if (!palaces.has(player)) this.charges.delete(player);
    for (const [player, palaceType] of palaces) {
      let charge = this.charges.get(player);
      if (charge?.palaceType !== palaceType) this.charges.set(player, charge = { palaceType, charge: 0, ready: false });
      if (charge.ready) continue;
      const { loads, weapon } = this.kinds.get(palaceType)!;
      charge.charge = Math.min(loads, charge.charge + 25 * ctx.productionSystem.getPowerMultiplier(player));
      if (charge.charge < loads) continue;
      charge.ready = true;
      EventBus.emit('superweapon:ready', { owner: player, type: weapon });
    }
  }

  private show({ weapon, owner, x, z, ticksLeft }: Strike): void {
    const { radius } = this.kindOf(weapon);
    this.ctx.combatSystem.sight.reveal(owner, x, z, radius + SEEN_AROUND, ticksLeft + SEEN_AFTER);
  }

  /** On whom it works in a circle around this place: the Death Hand on everybody, the others on enemy units. */
  within(weapon: Superweapon, owner: number, x: number, z: number): number[] {
    const world = this.ctx.game.getWorld(), f = this.ctx.combatSystem.fighters, { radius } = this.kindOf(weapon);
    const bodies = weapon === 'DeathHand' ? [...unitQuery(world), ...buildingQuery(world)]
      : unitQuery(world).filter(eid => f.lives(eid) && !f.isFriend(owner, eid) && !f.of(eid).unit!.worm);
    return bodies.filter(eid => f.lives(eid) && f.gapTo(x, z, eid) <= radius);
  }

  private kindOf(weapon: Superweapon): Kind { return [...this.kinds.values()].find(kind => kind.weapon === weapon)!; }

  private comeDown({ weapon, owner, x, z, from }: Strike): void {
    const { ctx } = this, { bullet, radius, loads } = this.kindOf(weapon), f = ctx.combatSystem.fighters;
    const near = this.within(weapon, owner, x, z);
    const struck = (victims: number[]) => EventBus.emit('superweapon:struck', { owner, type: weapon, x, z, radius, victims });
    if (weapon === 'DeathHand') {
      const before = near.map(eid => Health.current[eid]);
      ctx.combatSystem.damage.explode(bullet, x, z, { eid: -1, owner });
      struck(near.filter((eid, i) => Health.current[eid] < before[i]));
      return;
    }
    // Neither the Hawk nor the lightning hurts anybody: some run, the others go mad
    const until = ctx.game.getTickCount() + GameConstants.HAWK_STRIKE_DURATION;
    for (const eid of near) {
      ctx.combatSystem.forgetOrders(eid);
      if (weapon === 'ChaosLightning') f.berserkFor[eid] = GameConstants.LIGHTNING_DURATION;
      else {
        ctx.specials.fleeing.set(eid, { until });
        ctx.combatSystem.rest(eid, Rest.Fleeing, true);
      }
    }
    if (near.length === 0 && from) from.charge = Math.min(loads, from.charge + loads * KEPT);
    struck(near);
  }

  /** As in the original (GAME.EXE 0x55D420): to the nearest entrance of the map, and whoever gets there before the fright is over is gone for good. */
  private updateFleeing(tick: number): void {
    const { ctx } = this;
    for (const [eid, { until }] of ctx.specials.fleeing) {
      const out = this.wayOut(Position.x[eid], Position.z[eid]);
      if (Math.hypot(out.x - Position.x[eid], out.z - Position.z[eid]) <= (ctx.combatSystem.fighters.of(eid).unit!.size + 1) * TILE_SIZE) {
        tell('fled', eid);
        Health.current[eid] = 0;
        EventBus.emit('unit:died', { entityId: eid, killerEntity: -1, silent: true });
      } else if (tick >= until) {
        ctx.specials.fleeing.delete(eid);
        ctx.combatSystem.rest(eid, Rest.Fleeing, false);
        MoveTarget.active[eid] = 0;
      } else if ((tick + eid) % 25 === 0 || MoveTarget.active[eid] === 0) {
        MoveTarget.x[eid] = out.x;
        MoveTarget.z[eid] = out.z;
        MoveTarget.active[eid] = 1;
      }
    }
  }

  /** The nearest entrance; of a map that was drawn without any, the nearest edge. */
  private wayOut(x: number, z: number): { x: number; z: number } {
    const { terrain, mapMetadata } = this.ctx, w = terrain.getMapWidth() * TILE_SIZE, h = terrain.getMapHeight() * TILE_SIZE;
    const doors = (mapMetadata?.entrances ?? []).map(door => ({ x: door.x * TILE_SIZE, z: door.z * TILE_SIZE }));
    const ways = doors.length > 0 ? doors : [{ x: 1, z }, { x: w - 1, z }, { x, z: 1 }, { x, z: h - 1 }];
    const far = (way: { x: number; z: number }) => Math.hypot(way.x - x, way.z - z);
    return ways.reduce((a, b) => far(b) < far(a) ? b : a);
  }

  getChargeState(): { playerId: number; palaceType: string; charge: number }[] {
    return [...this.charges].map(([playerId, { palaceType, charge }]) => ({ playerId, palaceType, charge }));
  }
}
