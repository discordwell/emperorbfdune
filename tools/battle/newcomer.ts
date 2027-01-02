/**
 * Somebody who plays for the first time: reads the line for beginners (src/ui/FirstSteps.ts), does what it says with one
 * plain press, and nothing else. He puts buildings anywhere near his yard, and sends everybody to the first enemy building
 * that he knows.
 */
import type { GameContext } from '../../src/core/GameContext';
import { Health, MoveTarget, Owner, Position, buildingQuery, unitQuery } from '../../src/core/ECS';
import { siteFor } from '../../src/ai/Sites';
import { orderBuild, orderUpgrade } from '../../src/input/BaseControls';
import { SelectionManager } from '../../src/input/SelectionManager';
import { Remembered } from '../../src/rendering/Remembered';
import { firstSteps } from '../../src/ui/FirstSteps';
import { TILE_SIZE } from '../../src/utils/MathUtils';

export { createBattle, step } from './battle';
export { EventBus } from '../../src/core/EventBus';

const PLAYER = 0;
interface Point { x: number; z: number }

export class Newcomer {
  text = '';
  private readonly advise: () => ReturnType<ReturnType<typeof firstSteps>>;

  constructor(protected readonly ctx: GameContext) {
    const { combatSystem, gameRules, typeRegistry, finishedBuildings } = ctx, { sight } = combatSystem;
    (globalThis.document.body as unknown) = { classList: { contains: () => false } };
    const fog = { sees: (x: number, z: number) => sight.sees(PLAYER, x, z), isTileExplored: (tx: number, tz: number) => sight.hasExplored(PLAYER, (tx + 0.5) * TILE_SIZE, (tz + 0.5) * TILE_SIZE) };
    const isUnit = (type: string): boolean => gameRules.units.has(type);
    const start = (type: string, count = 1): void => {
      if (finishedBuildings[PLAYER]?.includes(type)) this.place(type);
      else for (let i = 0; i < count; i++) if (!orderBuild(ctx, type, !isUnit(type))) break;
    };
    Object.assign(ctx, {
      remembered: new Remembered(fog, gameRules, typeRegistry.buildingTypeNames), fogOfWar: { ...fog, isEnabled: () => true },
      selectionManager: new SelectionManager(ctx.scene, null!, () => true, eid => combatSystem.getStance(eid) === 2, () => ctx.game.getWorld()),
      minimapRenderer: { alwaysShown: new Set() }, sidebar: { start, point: () => {}, suggest: () => {}, upgrade: (type: string) => { orderUpgrade(ctx, type); } },
      buildingPlacement: { describe: () => null, waiting: () => finishedBuildings[PLAYER] ?? [], hasRoomFor: (def: never) => siteFor(ctx, def, this.home(), this.home(), PLAYER) !== null },
    });
    this.advise = firstSteps(ctx);
  }

  /** Before every step. The radar shows the last buildings of an enemy, and then his last units (src/ui/EnemyLosses.ts). */
  look(): void {
    const { remembered, game, gameStats, victorySystem, minimapRenderer, opponents } = this.ctx, world = game.getWorld();
    remembered.update(world);
    minimapRenderer.alwaysShown = new Set(opponents.flatMap((_, i) => {
      if (gameStats.buildingsLost[i + 1] === 0) return [];
      const { units, buildings } = victorySystem.remainsOf(world, i + 1);
      return buildings.length > 3 ? [] : buildings.length > 0 ? buildings : units;
    }));
  }

  alive(): { eid: number; owner: number }[] {
    const world = this.ctx.game.getWorld();
    return [...unitQuery(world), ...buildingQuery(world)].filter(eid => Health.current[eid] > 0 && Position.x[eid] >= 0).map(eid => ({ eid, owner: Owner.playerId[eid] }));
  }

  /** One press. */
  act(): void {
    const hint = this.advise();
    this.text = hint?.text ?? '';
    if (!hint) return this.finish();
    const { ctx } = this, eids = [...ctx.selectionManager.getSelectedEntities()];
    if (/dark part of the radar/.test(hint.text)) return this.scout(eids);
    if (/then the .* on the radar/.test(hint.text)) {
      const to = this.nearest(eids, ctx.remembered.all());
      if (to) ctx.orders.give({ type: 'attackMove', eids, x: to.x, z: to.z });
      return;
    }
    if (/then an enemy building/.test(hint.text)) return this.fight(eids);
    hint.go?.();
  }

  protected mine(query: (world: GameContext['game'] extends { getWorld(): infer W } ? W : never) => ArrayLike<number>): number[] {
    return Array.from(query(this.ctx.game.getWorld())).filter(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0 && Position.x[eid] >= 0);
  }

  protected home(): Point {
    const buildings = this.mine(buildingQuery), yard = buildings.find(eid => this.ctx.commands.isYard(eid)) ?? buildings[0] ?? 0;
    return { x: Position.x[yard], z: Position.z[yard] };
  }

  private place(type: string): void {
    const def = this.ctx.gameRules.buildings.get(type)!, home = this.home(), site = siteFor(this.ctx, def, home, home, PLAYER);
    this.ctx.orders.give(site ? { type: 'place', name: type, ...site } : { type: 'giveBack', name: type });
  }

  protected nearest<T extends Point>(eids: readonly number[], places: readonly T[]): T | undefined {
    const from = eids.length ? { x: Position.x[eids[0]], z: Position.z[eids[0]] } : this.home();
    const away = ({ x, z }: Point): number => Math.hypot(x - from.x, z - from.z);
    return [...places].sort((a, b) => away(a) - away(b))[0];
  }

  /** The dark place that lies farthest from home first: the other side of the map. */
  protected scout(eids: number[]): void {
    const { terrain, combatSystem: { sight }, commands } = this.ctx, home = this.home(), dark: Point[] = [];
    for (let z = 8; z < terrain.getMapHeight() * TILE_SIZE; z += 16) for (let x = 8; x < terrain.getMapWidth() * TILE_SIZE; x += 16) {
      if (!sight.hasExplored(PLAYER, x, z) && commands.canReach(eids, { x, z })) dark.push({ x, z });
    }
    const [to] = dark.sort((a, b) => Math.hypot(b.x - home.x, b.z - home.z) - Math.hypot(a.x - home.x, a.z - home.z));
    if (to) this.ctx.orders.give({ type: 'move', eids, ...to });
  }

  /** The other line, "3 enemy units left, shown on the radar": everybody goes to the nearest of them. */
  protected finish(): void {
    const { commands, game } = this.ctx, world = game.getWorld(), army = this.mine(unitQuery).filter(eid => commands.isArmed(eid));
    const left = Array.from(unitQuery(world)).filter(eid => Health.current[eid] > 0 && Position.x[eid] >= 0 && commands.isArmed(eid) && commands.relationOf(PLAYER, eid) === 'enemy').map(eid => ({ x: Position.x[eid], z: Position.z[eid] }));
    const to = this.nearest(army, left);
    if (to && Array.from(buildingQuery(world)).every(eid => Health.current[eid] <= 0 || commands.relationOf(PLAYER, eid) !== 'enemy')) this.ctx.orders.give({ type: 'attackMove', eids: army, x: to.x, z: to.z });
  }

  /** With A at the enemy building nearest to the army. */
  protected fight(eids: number[]): void {
    const world = this.ctx.game.getWorld(), { commands, combatSystem: { sight } } = this.ctx;
    const seen = Array.from(buildingQuery(world)).filter(eid => commands.relationOf(PLAYER, eid) === 'enemy' && Health.current[eid] > 0 && sight.sees(PLAYER, Position.x[eid], Position.z[eid]))
      .map(eid => ({ x: Position.x[eid], z: Position.z[eid] }));
    const to = this.nearest(eids, seen.length > 0 ? seen : this.ctx.remembered.all());
    if (to) this.ctx.orders.give({ type: 'attackMove', eids, x: to.x, z: to.z });
  }
}

/** So many go together. */
const DOZEN = 12;

/** Somebody who has played before but has no patience: he builds as the line says, both queues always train, and every dozen that has nothing to do goes at the nearest building of the enemy. */
export class Impatient extends Newcomer {
  protected override fight(): void {}
  protected override finish(): void { this.sendDozen(1); }

  override act(): void {
    super.act();
    this.build();
    this.train();
    this.sendDozen(DOZEN);
  }

  /** What the line says no more once his men are out: power, spice and better buildings. */
  private build(): void {
    const { ctx } = this, { productionSystem, commands } = ctx, house = ctx.house.prefix, money = ctx.harvestSystem.getSolaris(PLAYER);
    const has = (type: string): number => this.mine(buildingQuery).filter(eid => commands.buildingDef(eid)?.name === house + type).length;
    for (const type of ['Factory', 'Barracks']) if (money > 1500 && has(type) > 0 && productionSystem.canUpgrade(PLAYER, house + type)) orderUpgrade(ctx, house + type);
    if (productionSystem.getQueue(PLAYER, true).length > 0 || ctx.finishedBuildings[PLAYER]?.length || has('ConYard') === 0) return;
    const { produced, consumed } = productionSystem.getPowerInfo(PLAYER), next = produced < consumed + 75 ? 'SmWindtrap' : (['Refinery', 'Barracks', 'Factory'] as const).find(type => has(type) === 0) ?? (has('RefineryDock') < 2 * has('Refinery') ? 'RefineryDock' : has('Refinery') < 3 ? 'Refinery' : '');
    if (next && money > 1000) orderBuild(ctx, house + next, true);
  }

  private train(): void {
    const { ctx } = this, { productionSystem, gameRules } = ctx;
    for (const infantry of [false, true]) {
      if (productionSystem.getQueue(PLAYER, false, infantry ? 'infantry' : 'vehicle').length > 0) continue;
      const open = [...gameRules.units.values()].filter(def => def.infantry === infantry && def.turretAttach && !def.engineer && !def.canFly && productionSystem.canBuild(PLAYER, def.name, false) && def.cost <= ctx.harvestSystem.getSolaris(PLAYER));
      const pick = open[Math.floor(ctx.game.getTickCount() / 7) % Math.max(1, open.length)];
      if (pick) orderBuild(ctx, pick.name, false);
    }
  }

  /** Everybody who has nothing to do, wherever he stands. The last of the enemy are on the radar; when nobody is known they look where it is dark. */
  private sendDozen(least: number): void {
    const { ctx } = this, { commands, combatSystem, minimapRenderer } = ctx;
    const ready = this.mine(unitQuery).filter(eid => commands.isArmed(eid) && MoveTarget.active[eid] === 0 && combatSystem.targetOf(eid) < 0);
    if (ready.length < least) return;
    const shown = [...minimapRenderer.alwaysShown].map(eid => ({ x: Position.x[eid], z: Position.z[eid] }));
    const to = this.nearest(ready, shown.length > 0 ? shown : ctx.remembered.all().filter(({ owner }) => owner !== PLAYER));
    if (to) ctx.orders.give({ type: 'attackMove', eids: ready, x: to.x, z: to.z });
    else this.scout(ready);
  }
}
export * as ecs from '../../src/core/ECS';
export { SKILLS } from '../../src/ai/Skill';
