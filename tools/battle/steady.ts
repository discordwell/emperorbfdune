/** A stand-in for a person who knows the game a little: builds steadily, guards the base, and attacks when the army is big enough. */
import type { GameContext } from '../../src/core/GameContext';
import type { Order } from '../../src/simulation/Commands';
import { BuildingType, Harvester, Health, MoveTarget, AttackTarget, Owner, Position, UnitType, buildingQuery, hasComponent, unitQuery } from '../../src/core/ECS';
import { siteFor, spiceNear } from '../../src/ai/Sites';

export { createBattle, step } from './battle';
export { EventBus } from '../../src/core/EventBus';
export * as ecs from '../../src/core/ECS';

const STEPS_PER_MINUTE = 1500;
const TURRET: Record<string, string> = { AT: 'ATPillbox', HK: 'HKFlameTurret', OR: 'ORGasTurret' };
/** What a house buys in turn, the later ones once they can be had. */
const MEN: Record<string, string[]> = { AT: ['ATInfantry', 'ATInfantry', 'ATSniper', 'ATKindjal'], HK: ['HKLightInf', 'HKLightInf', 'HKTrooper', 'HKFlamer'], OR: ['ORChemical', 'ORChemical', 'ORAATrooper', 'ORMortar'] };
const TANKS: Record<string, string[]> = { AT: ['ATMongoose', 'ATMinotaurus'], HK: ['HKAssault', 'HKBuzzsaw', 'HKMissile'], OR: ['ORLaserTank', 'ORKobra'] };

export class SteadyPlayer {
  private men = 0;
  private tanks = 0;
  private attacking = false;
  ordersGiven = 0;

  /** `turrets`: after how many pads and towers it stops defending itself; `army`: worth of units it attacks with, Infinity for never */
  constructor(private ctx: GameContext, private house: string, private ordersPerMinute = 20, private army = 8000, private turrets = 2) {}

  /** Call it before every step. */
  act(): void {
    const tick = this.ctx.game.getTickCount();
    if (tick % Math.round(STEPS_PER_MINUTE / this.ordersPerMinute) !== 0) return;
    const order = this.next();
    if (!order) return;
    this.ordersGiven++;
    this.ctx.orders.give(order, 0);
  }

  private has(name: string): number { return this.ctx.productionSystem.getPlayerBuildings(0)?.get(name) ?? 0; }

  private own(): { buildings: { eid: number; x: number; z: number; name: string }[]; fighters: number[]; worth: number } {
    const { ctx } = this, world = ctx.game.getWorld(), buildings = [], fighters: number[] = [];
    let worth = 0;
    for (const eid of buildingQuery(world)) if (Owner.playerId[eid] === 0 && Health.current[eid] > 0) buildings.push({ eid, x: Position.x[eid], z: Position.z[eid], name: ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]] });
    for (const eid of unitQuery(world)) {
      if (Owner.playerId[eid] !== 0 || Health.current[eid] <= 0 || hasComponent(world, Harvester, eid)) continue;
      const def = ctx.gameRules.units.get(ctx.typeRegistry.unitTypeNames[UnitType.id[eid]])!;
      if (def.turretAttach && !def.canFly) { fighters.push(eid); worth += def.cost; }
    }
    return { buildings, fighters, worth };
  }

  private next(): Order | null {
    const { ctx, house } = this, { productionSystem: shop } = ctx, { buildings, fighters, worth } = this.own();
    if (buildings.length === 0) return null;
    const home = buildings.find(b => b.name.endsWith('ConYard')) ?? buildings[0];

    const [ready] = ctx.finishedBuildings[0] ?? [];
    if (ready) { const site = this.siteOf(ready, home, buildings); return site ? { type: 'place', name: ready, ...site } : { type: 'giveBack', name: ready }; }
    // Every third order is for the army, so that buying does not take all the time of a slow person
    const command = this.ordersGiven % 3 === 0 ? this.command(fighters, worth, home) : null;
    if (command) return command;
    const hurt = buildings.find(b => Health.current[b.eid] < Health.max[b.eid] * 0.6 && !ctx.repairingBuildings.has(b.eid));
    if (hurt) return { type: 'repair', eids: [hurt.eid] };
    if (shop.getQueue(0, true).length === 0) { const name = this.nextBuilding(); if (name && shop.canBuild(0, name, true)) return { type: 'build', name }; }
    for (const type of ['Factory', 'Barracks']) if (this.has(`${house}RefineryDock`) >= 2 && shop.canUpgrade(0, house + type)) return { type: 'upgrade', name: house + type };
    for (const line of ['vehicle', 'infantry'] as const) {
      if (shop.getQueue(0, false, line).length > 1) continue;
      const list = (line === 'infantry' ? MEN : TANKS)[house].filter(name => shop.canBuild(0, name, false));
      if (list.length > 0) return { type: 'build', name: list[(line === 'infantry' ? this.men++ : this.tanks++) % list.length] };
    }
    return this.command(fighters, worth, home);
  }

  private nextBuilding(): string | null {
    const { house } = this, power = this.ctx.productionSystem.getPowerInfo(0);
    if (power.produced < power.consumed + 60) return `${house}SmWindtrap`;
    const want: [string, number][] = [['RefineryDock', 1], ['turret', 1], ['RefineryDock', 2], ['Refinery', 2], ['turret', 2], ['RefineryDock', 4], ['Barracks', 1], ['Factory', 1], ['Hanger', 1], ['turret', 4]];
    for (const [type, count] of want) {
      const name = type === 'turret' ? TURRET[house] : house + type;
      if (this.has(name) < (type === 'turret' ? Math.min(count, this.turrets) : count)) return name;
    }
    return null;
  }

  private siteOf(name: string, home: { x: number; z: number }, buildings: { x: number; z: number; name: string }[]): { x: number; z: number } | null {
    const { ctx } = this, def = ctx.gameRules.buildings.get(name)!;
    if (def.dockable) return ctx.buildingGrid.findSite(def, home.x, home.z, 0);
    const middle = { x: ctx.terrain.getMapWidth(), z: ctx.terrain.getMapHeight() }, far = Math.hypot(middle.x - home.x, middle.z - home.z) || 1;
    const ahead = { x: home.x + (middle.x - home.x) / far * 36, z: home.z + (middle.z - home.z) / far * 36 };
    const wish = def.refinery ? spiceNear(ctx, 0, [home], buildings.filter(b => b.name.endsWith('Refinery')))?.spice ?? home : def.turretAttach ? ahead : home;
    return siteFor(ctx, def, wish, home, 0);
  }

  private command(fighters: number[], worth: number, home: { x: number; z: number }): Order | null {
    const idle = fighters.filter(eid => MoveTarget.active[eid] !== 1 && AttackTarget.active[eid] !== 1);
    if (worth > this.army) this.attacking = true;
    if (worth < this.army * 0.25) this.attacking = false;
    if (!this.attacking || idle.length < 3) return null;
    const sight = this.ctx.combatSystem.sight, world = this.ctx.game.getWorld();
    const seen = [...buildingQuery(world)].filter(eid => Owner.playerId[eid] > 0 && Health.current[eid] > 0 && sight.sees(0, Position.x[eid], Position.z[eid]));
    const starts = (this.ctx.mapMetadata?.spawnPoints ?? []).map(p => ({ x: p.x * 2, z: p.z * 2 })).filter(p => Math.hypot(p.x - home.x, p.z - home.z) > 60);
    const to = seen.length > 0 ? { x: Position.x[seen[0]], z: Position.z[seen[0]] } : starts[Math.floor(this.ctx.game.getTickCount() / (3 * STEPS_PER_MINUTE)) % starts.length];
    return to ? { type: 'attackMove', eids: idle, x: to.x, z: to.z } : null;
  }
}
