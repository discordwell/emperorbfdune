/** What a battle was like, seen from outside: the computer's attacks, its base, and what both sides lost. */
import { BuildingType, Combat, Harvester, Health, Owner, Position, UnitType, buildingQuery, hasComponent, unitQuery } from '../../src/core/ECS';
import type { GameContext } from '../../src/core/GameContext';
import { EventBus } from '../../src/core/EventBus';

const PLAYER = 0, COMPUTER = 1;
/** So many men this near to a building of the player are an attack */
const ATTACKERS = 3, NEAR = 45;
/** An attack is over when nobody has been near for so long */
const QUIET = 500;

export interface Attack { at: number; men: number }
export interface BaseSize { at: number; buildings: number; fighters: number; harvesters: number; money: number }

export interface Measures {
  /** Attacks of the computer that reached the player's base */
  attacks: Attack[];
  /** The same of the sides that mission scripts make */
  raids: Attack[];
  /** Attacks when they set out, and how many fighters the player had then */
  sent: (Attack & { standing: number })[];
  base: BaseSize[];
  /** What the computer has ordered */
  ordered: { foot: number; vehicles: number };
  /** Minutes at which the player has his barracks, his factory and his first vehicle made there */
  milestones: { barracks?: number; factory?: number; tank?: number };
  lost: { units: number; buildings: number; harvesters: number };
  killed: { units: number; buildings: number };
}

export class Measure {
  readonly result: Measures = { attacks: [], raids: [], sent: [], base: [], ordered: { foot: 0, vehicles: 0 }, milestones: {}, lost: { units: 0, buildings: 0, harvesters: 0 }, killed: { units: 0, buildings: 0 } };
  private running = new Map<Attack[], { attack: Attack | null; lastNear: number }>();

  constructor(private ctx: GameContext) {
    const world = ctx.game.getWorld();
    EventBus.on('computer:attack', ({ side, men }) => {
      if (side === COMPUTER) this.result.sent.push({ at: this.minute(), men: men.length, standing: this.fighters([PLAYER]).length });
    });
    EventBus.on('production:started', ({ unitType, owner, isBuilding }) => {
      const def = isBuilding || owner !== COMPUTER ? undefined : ctx.gameRules.units.get(unitType);
      if (def?.turretAttach) this.result.ordered[def.infantry ? 'foot' : 'vehicles']++;
    });
    EventBus.on('unit:built', ({ owner, typeName }) => {
      const def = ctx.gameRules.units.get(typeName);
      if (owner === PLAYER && def?.turretAttach && !def.infantry) this.result.milestones.tank ??= this.minute();
    });
    EventBus.on('unit:died', ({ entityId }) => {
      if (Owner.playerId[entityId] === PLAYER && hasComponent(world, Harvester, entityId)) this.result.lost.harvesters++;
    });
  }

  /** Every tick */
  look(): void {
    const tick = this.ctx.game.getTickCount();
    if (tick % 25 === 0) {
      const has = (kind: string) => this.ctx.productionSystem.ownsAnyBuildingSuffix(PLAYER, kind);
      if (has('Barracks')) this.result.milestones.barracks ??= this.minute();
      if (has('Factory')) this.result.milestones.factory ??= this.minute();
      const raiders = Array.from({ length: 12 }, (_, i) => i + 2).filter(side => this.ctx.diplomacy.isEnemy(side, PLAYER));
      this.attack(tick, [COMPUTER], this.result.attacks);
      this.attack(tick, raiders, this.result.raids);
    }
    if ([2, 4, 6, 9, 12, 18, 25].includes(tick / 1500)) this.result.base.push(this.base(tick / 1500));
    const { unitsLost, buildingsLost } = this.ctx.gameStats;
    Object.assign(this.result.lost, { units: unitsLost[PLAYER] ?? 0, buildings: buildingsLost[PLAYER] ?? 0 });
    Object.assign(this.result.killed, { units: unitsLost[COMPUTER] ?? 0, buildings: buildingsLost[COMPUTER] ?? 0 });
  }

  private minute(): number {
    return Number((this.ctx.game.getTickCount() / 1500).toFixed(1));
  }

  private own(query: number[], sides: number[]): number[] {
    return [...query].filter(eid => sides.includes(Owner.playerId[eid]) && Health.current[eid] > 0 && Position.x[eid] > -900);
  }

  private fighters(sides: number[]): number[] {
    const world = this.ctx.game.getWorld();
    return this.own(unitQuery(world), sides).filter(eid => hasComponent(world, Combat, eid) && !hasComponent(world, Harvester, eid));
  }

  /** Counts how many men of these sides are near a building of the player, and where a new attack begins. */
  private attack(tick: number, sides: number[], list: Attack[]): void {
    const homes = this.own(buildingQuery(this.ctx.game.getWorld()), [PLAYER]);
    const near = this.fighters(sides).filter(eid => homes.some(home => Math.hypot(Position.x[home] - Position.x[eid], Position.z[home] - Position.z[eid]) < NEAR)).length;
    const state = this.running.get(list) ?? { attack: null, lastNear: 0 };
    this.running.set(list, state);
    if (near > 0) state.lastNear = tick;
    if (state.attack) {
      state.attack.men = Math.max(state.attack.men, near);
      if (tick - state.lastNear > QUIET) state.attack = null;
    } else if (near >= ATTACKERS) {
      state.attack = { at: this.minute(), men: near };
      list.push(state.attack);
    }
  }

  private base(at: number): BaseSize {
    const world = this.ctx.game.getWorld();
    const { buildingTypeNames } = this.ctx.typeRegistry;
    return {
      at,
      buildings: this.own(buildingQuery(world), [COMPUTER]).filter(eid => !/Wall/.test(buildingTypeNames[BuildingType.id[eid]] ?? '')).length,
      fighters: this.fighters([COMPUTER]).length,
      harvesters: this.own(unitQuery(world), [COMPUTER]).filter(eid => hasComponent(world, UnitType, eid) && hasComponent(world, Harvester, eid)).length,
      money: Math.round(this.ctx.harvestSystem.getSolaris(COMPUTER)),
    };
  }
}
