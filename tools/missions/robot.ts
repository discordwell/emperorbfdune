/**
 * Plays the human's side with plain good sense and no special knowledge:
 * unpack the MCV, build an economy, keep the queues full, gather an army and
 * go for the nearest enemy that matters. It gives the orders of a person,
 * through the same gate (src/core/Orders.ts).
 */
import {
  Body, BuildingType, Combat, Harvester, Health, MoveTarget, Owner, Position, Speed, UnitType,
  buildingQuery, hasComponent, unitQuery,
} from '../../src/core/ECS';
import type { GameContext } from '../../src/core/GameContext';
import type { BuildingDef } from '../../src/config/BuildingDefs';
import type { UnitDef } from '../../src/config/UnitDefs';
import { findFreePlace } from '../../src/core/Placement';
import type { Order } from '../../src/simulation/Commands';
import { bookOf } from '../../src/ai/Book';
import { siteFor } from '../../src/ai/Sites';
import { scriptPoint } from '../../src/campaign/scripting/tok/ScriptPlaces';
import { PLANS, type Step } from './plans';
import { HOSTILE } from '../../src/simulation/Diplomacy';

const PLAYER = 0;
const THINK_EVERY = 25; // one second
/** Ticks on the way to one side of the mission: six minutes */
const STORY_PATIENCE = 9000;
/** Ticks on the way to friends: three minutes */
const VISIT_PATIENCE = 4500;

interface Spot { x: number; z: number }

export interface RobotOptions {
  /** Army value (cost) at which it goes to attack; 0 = at once */
  attackAt?: number;
  /** It only waits and defends: to see whether the mission can be lost */
  passive?: boolean;
  /** It unpacks and puts up a building a minute, and its men get no orders: what a new player meets */
  beginner?: boolean;
  /** Plays at a person's pace: looks at the battle and gives orders once in so many seconds, orders several units at a time, and has never heard of barrels */
  hands?: number;
}

export class Robot {
  private attacking = false;
  /** Plans that begin with `prepare` are for a large war: it then attacks in bodies, see `wage` */
  private readonly wagesWar: boolean;
  private gathering = false;
  private gatherUntil = -1000;
  private lastGoal: Spot | null = null;

  private plan: Step[];
  private heroes: string[];
  private bodyguard = new Set<number>();
  private heardAt: number | null = null;
  /** Where the enemy came from the last time */
  private threat: Spot | null = null;
  /** Keys of the messages the mission has said */
  readonly heard = new Set<string>();

  constructor(private ctx: GameContext, private options: RobotOptions = {}) {
    this.plan = [...PLANS[ctx.setup.battle?.script ?? ''] ?? []];
    this.wagesWar = this.plan.some(step => 'prepare' in step);
    const say = ctx.report.say.bind(ctx.report);
    ctx.report.say = message => { this.heard.add(message.key); say(message); };
    this.heroes = this.plan.flatMap(step => ('hero' in step && step.hero ? [step.hero.name] : []));
  }

  private order(order: Order): void { this.ctx.orders.give(order); }

  think(): void {
    const { ctx } = this;
    if (ctx.game.getTickCount() % ((this.options.hands ?? 1) * THINK_EVERY) !== 0 || this.options.passive) return;
    const units = this.own(unitQuery(ctx.game.getWorld()));
    const buildings = this.own(buildingQuery(ctx.game.getWorld()));
    this.unpack(units);
    this.placeFinished();
    if (this.options.beginner) {
      if (this.owns('ConYard') && ctx.game.getTickCount() % 1500 === 0) this.build();
      return;
    }
    if (this.owns('ConYard')) this.build();
    this.mend(buildings);
    this.findSpice(units);
    this.train();
    this.command(units, buildings);
  }

  // --- what there is ---

  private own(query: number[]): number[] {
    return [...query].filter(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0 && Position.x[eid] > -900);
  }

  private unitName(eid: number): string { return this.ctx.typeRegistry.unitTypeNames[UnitType.id[eid]] ?? ''; }
  private buildingName(eid: number): string { return this.ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]] ?? ''; }

  private count(suffix: string): number {
    let n = 0;
    for (const [name, count] of this.ctx.productionSystem.getPlayerBuildings(PLAYER) ?? []) if (name.endsWith(suffix)) n += count;
    return n;
  }
  private owns(suffix: string): boolean { return this.count(suffix) > 0; }

  // --- base ---

  /** Harvesters know only the spice that somebody has seen: who has none left is sent to the nearest field on the map. */
  private findSpice(units: number[]): void {
    const { terrain, movement } = this.ctx, world = this.ctx.game.getWorld();
    for (const eid of units) {
      if (!hasComponent(world, Harvester, eid) || Harvester.state[eid] !== 0 || MoveTarget.active[eid] === 1) continue;
      const at = { x: Position.x[eid], z: Position.z[eid] };
      let best: Spot | null = null, nearest = Infinity;
      for (let tz = 2; tz < terrain.getMapHeight() - 2; tz += 3) for (let tx = 2; tx < terrain.getMapWidth() - 2; tx += 3) {
        const spot = { x: tx * 2 + 1, z: tz * 2 + 1 }, far = Math.hypot(spot.x - at.x, spot.z - at.z);
        if (terrain.getSpice(tx, tz) > 0.5 && far < nearest && movement.canReach(at.x, at.z, spot.x, spot.z)) { best = spot; nearest = far; }
      }
      if (best) this.move([eid], best);
    }
  }

  private unpack(units: number[]): void {
    if (this.owns('ConYard')) return;
    const mcv = units.find(eid => this.unitName(eid) === 'MCV');
    if (mcv === undefined) return;
    // The nearest rock where nobody else stands
    const at = { x: Position.x[mcv], z: Position.z[mcv] }, from = (spot: Spot) => Math.hypot(spot.x - at.x, spot.z - at.z);
    const around = [at, ...[40, 80].flatMap(r => Array.from({ length: 8 }, (_, i) => ({ x: at.x + r * Math.cos(i * Math.PI / 4), z: at.z + r * Math.sin(i * Math.PI / 4) })))];
    const spots = (): Spot[] => around.flatMap(place => findFreePlace(this.ctx, `${this.ctx.house.prefix}ConYard`, place.x, place.z, 0, 1) ?? []);
    const spot = this.site ??= spots().filter(one => this.enemiesNear(one, 50).every(eid => this.isScenery(eid))).sort((a, b) => from(a) - from(b))[0] ?? spots()[0] ?? null;
    if (!spot) return;
    if (Math.hypot(spot.x - Position.x[mcv], spot.z - Position.z[mcv]) > 14) this.move([mcv], spot);
    else this.order({ type: 'action', eids: [mcv] });
  }

  private site: Spot | null = null;

  private build(): void {
    const { productionSystem: production, harvestSystem, house } = this.ctx;
    if (production.getQueue(PLAYER, true).length > 0 || this.ctx.finishedBuildings[PLAYER]?.length) return;
    const power = production.getPowerInfo(PLAYER), cash = harvestSystem.getSolaris(PLAYER);
    const wanted: string[] = [], hasSpice = production.getBuildBlockReason(PLAYER, `${house.prefix}Refinery`, true)?.reason !== 'never';
    if (power.produced < power.consumed + 40) wanted.push('SmWindtrap');
    if (hasSpice && !this.owns('Refinery')) wanted.push('Refinery');
    else if (!this.owns('Barracks')) wanted.push('Barracks');
    else if (this.defends && this.turrets() < 2 && cash < 4000) wanted.push(...this.turretKinds());
    else if (hasSpice && !this.owns('RefineryDock')) wanted.push('RefineryDock');
    else if (!this.owns('Factory')) wanted.push('Factory');
    else {
      if (this.count('RefineryDock') < 2 * this.count('Refinery')) wanted.push('RefineryDock');
      if (this.count('Refinery') < 2) wanted.push('Refinery');
      if (!this.owns('Outpost')) wanted.push('Outpost');
      if (cash > 2500 && !this.owns('Hanger')) wanted.push('Hanger');
      if (cash > 3000 && this.count('Factory') < 2) wanted.push('Factory');
      if (cash > 5000 && this.count('Refinery') < 3) wanted.push('Refinery');
    }
    if (this.owns('Factory')) {
      for (const kind of ['Barracks', 'Factory', 'ConYard', 'Hanger']) if (cash > 1500 && this.upgrade(house.prefix + kind)) return;
      const step = this.plan[0];
      if (step && 'prepare' in step && cash > 1200 && this.turrets() < step.turrets) {
        const turret = [...this.ctx.gameRules.buildings.values()].filter(b => b.turretAttach && b.cost > 0 && b.name.startsWith(house.prefix) && production.canBuild(PLAYER, b.name, true))
          .sort((a, b) => b.cost - a.cost)[0];
        if (turret) wanted.push(turret.name.slice(house.prefix.length));
      }
      if (cash > 3000 && !this.owns('Starport')) wanted.push('Starport');
      if (cash > 4000 && this.count('Barracks') < 2) wanted.push('Barracks');
      if (cash > 6000 && !this.owns('Palace')) wanted.push('Palace');
    }
    for (const kind of wanted) if (this.make(house.prefix + kind)) return;
    if (cash > 2000) for (const kind of ['Factory', 'Barracks', 'ConYard', 'Hanger']) if (this.upgrade(house.prefix + kind)) return;
  }

  private make(name: string): boolean {
    const can = this.ctx.productionSystem.canBuild(PLAYER, name, this.ctx.gameRules.buildings.has(name));
    if (can) this.order({ type: 'build', name });
    return can;
  }

  private upgrade(name: string): boolean {
    const can = this.ctx.productionSystem.canUpgrade(PLAYER, name);
    if (can) this.order({ type: 'upgrade', name });
    return can;
  }

  /** Who is attacked puts up two turrets before he thinks of tanks. */
  private get defends(): boolean { return this.ctx.setup.battle?.playerAttacks === false; }
  private turretKinds(): string[] {
    const { prefix } = this.ctx.house;
    return [...this.ctx.gameRules.buildings.values()].filter(def => def.aiDefence && !def.wall && def.name.startsWith(prefix))
      .sort((a, b) => a.cost - b.cost).map(def => def.name.slice(prefix.length));
  }

  private turrets(): number {
    let n = 0;
    for (const [name, count] of this.ctx.productionSystem.getPlayerBuildings(PLAYER) ?? []) if (this.ctx.gameRules.buildings.get(name)?.turretAttach) n += count;
    return n;
  }

  private mend(buildings: number[]): void {
    if (this.ctx.harvestSystem.getSolaris(PLAYER) < 800) return;
    for (const eid of buildings) if (Health.current[eid] < Health.max[eid] * 0.6 && !this.ctx.repairingBuildings.has(eid)) this.order({ type: 'repair', eids: [eid] });
  }

  /** What the enemy has on the map by armour and cost; his base counts less than who can fight. */
  private against(): Float32Array {
    const world = this.ctx.game.getWorld(), book = bookOf(this.ctx), mix = new Float32Array(this.ctx.gameRules.armourTypes.length);
    for (const eid of [...unitQuery(world), ...buildingQuery(world)]) {
      if (Health.current[eid] <= 0 || !this.isEnemy(eid) || this.isScenery(eid)) continue;
      const { armour, cost, building, armed } = book.of(eid);
      if (building || armed) mix[armour] += cost * (building ? 0.5 : 1);
    }
    return mix;
  }

  /** What a unit does to that mix and what it stands, for its price; less for a kind of which there are many. */
  private merit(name: string, mix: Float32Array, share: number): number {
    const { ground, health, edge, cost } = bookOf(this.ctx).named(name), all = mix.reduce((sum, weight) => sum + weight, 0) || 1;
    const damage = mix.reduce((sum, weight, armour) => sum + weight / all * ground[armour], 0);
    return Math.sqrt(damage * health * edge) / cost ** 0.7 / (1 + 2.5 * share);
  }

  /** What beats the enemy's army, and who brings the money for it. */
  private train(): void {
    const { productionSystem: production, harvestSystem, gameRules, house } = this.ctx;
    const cash = harvestSystem.getSolaris(PLAYER), world = this.ctx.game.getWorld();
    const units = this.own(unitQuery(world));
    const count = (fits: (def: UnitDef) => boolean) => units.filter(eid => fits(gameRules.units.get(this.unitName(eid))!)).length
      + [...production.getQueue(PLAYER, false, 'infantry'), ...production.getQueue(PLAYER, false, 'vehicle')].filter(item => fits(gameRules.units.get(item.typeName)!)).length;
    const harvesters = count(u => u.name === 'Harvester');
    if (harvesters < 2 * this.count('Refinery')) this.make('Harvester');
    // Without a harvester and without the money for one he sells what he can do without
    if (harvesters === 0 && cash < 1000 && this.owns('Refinery')) {
      const own = this.own(buildingQuery(world)), spare = [/Outpost|Hanger/, /Barracks$/].flatMap(kind => own.filter(eid => kind.test(this.buildingName(eid))))[0];
      if (spare !== undefined) this.order({ type: 'sell', eids: [spare] });
    }
    if (this.plan.some(step => 'capture' in step) && count(u => u.engineer) < 3) this.make(`${house.prefix}Engineer`);
    if (this.owns('ConYard') && cash < (this.owns('Factory') ? 300 : !this.owns('Refinery') ? 2200 : 1400) && units.length > 12) return;
    const mix = this.against();
    const fighters = [...gameRules.units.values()].filter(u => u.turretAttach && u.cost > 0 && !u.canFly && !u.leech && production.canBuild(PLAYER, u.name, false));
    for (const infantry of [false, true]) {
      const queue = production.getQueue(PLAYER, false, infantry ? 'infantry' : 'vehicle').length;
      const ordered = this.options.hands ? 5 : 2;
      if (queue >= ordered) continue;
      const best = fighters.filter(u => u.infantry === infantry).map(u => ({ u, merit: this.merit(u.name, mix, count(other => other.name === u.name) / Math.max(1, units.length)) })).sort((a, b) => b.merit - a.merit);
      if (best[0]) for (let i = this.options.hands ? queue : ordered - 1; i < ordered; i++) this.make(best[0].u.name);
    }
  }

  private placeFinished(): void {
    for (const name of this.ctx.finishedBuildings[PLAYER] ?? []) {
      const at = this.siteOf(name, this.ctx.gameRules.buildings.get(name)!);
      this.order(at ? { type: 'place', name, ...at } : { type: 'giveBack', name });
    }
  }

  private siteOf(typeName: string, def: BuildingDef): Spot | null {
    const world = this.ctx.game.getWorld();
    const yard = this.own(buildingQuery(world)).find(e => this.buildingName(e).endsWith('ConYard')) ?? this.own(buildingQuery(world))[0];
    const near = yard === undefined ? { x: 50, z: 50 } : { x: Position.x[yard], z: Position.z[yard] };
    if (def.dockable) return this.ctx.buildingGrid.findSite(def, near.x, near.z, PLAYER);
    const threat = def.turretAttach ? this.threat ?? this.nearestEnemy(near) : null;
    if (threat) {
      // Before the building that the enemy reaches first
      const first = this.nearest(this.own(buildingQuery(world)).filter(eid => !this.ctx.gameRules.buildings.get(this.buildingName(eid))?.turretAttach), threat);
      if (first !== undefined) {
        const dx = threat.x - Position.x[first], dz = threat.z - Position.z[first], far = Math.hypot(dx, dz) || 1;
        return siteFor(this.ctx, def, { x: Position.x[first] + dx / far * 10, z: Position.z[first] + dz / far * 10 }, near, PLAYER);
      }
    }
    return siteFor(this.ctx, def, near, near, PLAYER);
  }

  // --- army ---

  private worth(eids: number[]): number {
    const { units, buildings } = this.ctx.gameRules;
    const world = this.ctx.game.getWorld();
    return eids.reduce((sum, eid) => {
      const share = Health.current[eid] / Math.max(1, Health.max[eid]);
      if (!hasComponent(world, BuildingType, eid)) return sum + share * (units.get(this.unitName(eid))?.cost ?? 0);
      const def = buildings.get(this.buildingName(eid));
      return sum + (def?.turretAttach ? share * def.cost * 1.5 : 0);
    }, 0);
  }

  /** Attacks where it is stronger, waits at home otherwise, and chases intruders. */
  private command(units: number[], buildings: number[]): void {
    const world = this.ctx.game.getWorld();
    const isHero = (eid: number) => this.heroes.includes(this.unitName(eid));
    let army = units.filter(eid => hasComponent(world, Combat, eid) && !hasComponent(world, Harvester, eid) && !isHero(eid) && !this.bodyguard.has(eid));
    if (army.length === 0) { this.attacking = false; return; }
    const ready = this.plan[0];
    if (ready && 'prepare' in ready) {
      if (this.worth(army) >= ready.prepare || this.ctx.game.getTickCount() >= ready.minute * 1500) this.plan.shift();
      else return this.stayHome(army, buildings);
    }
    if (this.wagesWar) return this.wage(army, units.filter(eid => !army.includes(eid) && !hasComponent(world, Harvester, eid)), buildings);
    if (this.plan.length > 0) return this.follow(this.plan[0], army, units.filter(eid => !army.includes(eid) && !hasComponent(world, Harvester, eid) && !isHero(eid) && !this.bodyguard.has(eid)));
    const strength = this.worth(army);
    const producing = this.owns('ConYard') || this.owns('Barracks') || units.some(eid => this.unitName(eid) === 'MCV');
    const centre = this.middle(army);
    const home = buildings.length ? this.middle(buildings) : centre;
    const gift = this.heard.has('HKP2D12SMe') || this.heard.has('ATP2D11SMe') ? [...unitQuery(world)].find(eid => this.unitName(eid) === 'FakeHarvester' && Health.current[eid] > 0) : undefined;
    // The mentat has warned him: it must not come near the base
    if (gift !== undefined) return this.order({ type: 'attack', eids: army.filter(eid => this.ctx.combatSystem.targetOf(eid) !== gift), target: gift, force: true });
    const intruder = buildings.length ? this.nearestEnemy(home, 45) : null;
    if (intruder) return this.advance(army, centre, intruder, true);

    const trophy = this.buildingToTake(units, centre);
    if (trophy) return this.take(trophy.building, trophy.engineers, army, centre);
    this.serveFriends(units);
    const host = this.hostToVisit(centre);
    if (host !== undefined) {
      this.advance(army, centre, { x: Position.x[host], z: Position.z[host] }, false);
      return;
    }
    const story = this.storyGoal(centre, strength);
    const wall = story ? undefined : this.prisonWall(centre);
    if (wall !== undefined && (strength > 3000 || !producing)) {
      const at = { x: Position.x[wall], z: Position.z[wall] };
      if (Math.hypot(centre.x - at.x, centre.z - at.z) > 24) this.advance(army, centre, at, false);
      else this.attack(army, wall);
      return;
    }
    // Who is near is beaten; but nobody runs over the whole map after single units while their base stands
    const goal = story ?? this.nearestEnemy(centre, 50) ?? this.nearestEnemy(centre, Infinity, [...buildingQuery(world)]) ?? this.nearestEnemy(centre);
    if (!goal) return;
    const against = this.worth(this.enemiesNear(goal, 36));
    const patience = this.ctx.game.getTickCount() - this.since;
    if (!this.attacking && (!producing || strength > Math.max(this.options.attackAt ?? 6500, against * 1.5) || patience > 9000 || strength > 15000)) this.setAttacking(true);
    if (this.attacking && producing && strength < against * 0.5) this.setAttacking(false);
    if (this.attacking) {
      // Who comes later waits at home until there are enough to follow together
      const party = army.filter(eid => this.party.has(eid)), late = army.filter(eid => !this.party.has(eid));
      if (party.length > 0 && this.worth(late) < this.worth(party) * 0.5) army = party;
      else this.party = new Set(army);
      this.advance(army, this.middle(army), goal, false);
    }
    else if (Math.hypot(centre.x - home.x, centre.z - home.z) > 40) {
      const away = army.filter(eid => MoveTarget.active[eid] === 0 && Math.hypot(Position.x[eid] - home.x, Position.z[eid] - home.z) > 40);
      if (away.length) this.move(away, home, true);
    }
  }

  private front = new Set<number>();
  /** Reinforcements on their way to the front */
  private column = new Set<number>();
  private launchedAt = 0;

  /** Attacks with everybody at once, calls a beaten army home instead of spending it to the last man, and sends reinforcements in columns and not one by one. */
  private wage(army: number[], others: number[], buildings: number[]): void {
    let front = army.filter(eid => this.front.has(eid)), column = army.filter(eid => this.column.has(eid));
    const now = this.ctx.game.getTickCount();
    if (front.length === 0 && column.length > 0) { front = column; column = []; }
    const reserve = army.filter(eid => !front.includes(eid) && !column.includes(eid)), centre = this.middle(front.length ? front : army);
    const step = this.plan[0], named = step && ('destroy' in step ? step.destroy : 'capture' in step ? step.capture : null);
    const building = named ? this.nearest(this.buildingsNamed(named), centre) : undefined;
    const goal = building !== undefined ? { x: Position.x[building], z: Position.z[building] } : this.nearestEnemy(centre);
    if (!goal) return;
    // What stands in the way first, and then what stands at the goal
    const next = this.nearestEnemy(centre) ?? goal;
    const against = Math.max(this.worth(this.enemiesNear(next, 40)), front.length ? 0 : this.worth(this.enemiesNear(goal, 40)));
    if (front.length === 0) {
      const isEnough = this.worth(reserve) > Math.max(12000, against * 1.3) || (this.launchedAt > 0 && now - this.launchedAt > 9000 && this.worth(reserve) > 8000) || !this.owns('ConYard');
      if (isEnough) { front = reserve; this.launchedAt = now; } else this.stayHome(reserve, buildings);
    } else {
      if (this.owns('ConYard') && Math.hypot(next.x - centre.x, next.z - centre.z) < 50 && this.worth(front) < against * 0.45) {
        this.move(front, this.home(buildings)!);
        this.launchedAt = now;
        front = [];
      } else if (step) this.follow(step, front, others);
      else this.advance(front, centre, goal, false);
      if (reserve.length) {
        if (column.length === 0 && this.worth(reserve) > Math.max(4500, this.worth(front) * 0.25)) column = reserve;
        else this.stayHome(reserve, buildings);
      }
      if (column.length && front.length) {
        const at = this.middle(column);
        if (Math.hypot(at.x - centre.x, at.z - centre.z) < 36) { front.push(...column); column = []; } else this.advance(column, at, centre, false);
      }
    }
    this.front = new Set(front);
    this.column = new Set(column);
  }

  /** In a war the yard, for a camp or a turret far away is no home. */
  private home(buildings: number[]): Spot | null {
    if (buildings.length === 0) return null;
    const yard = this.wagesWar ? buildings.find(eid => this.buildingName(eid).endsWith('ConYard')) : undefined;
    return yard === undefined ? this.middle(buildings) : { x: Position.x[yard], z: Position.z[yard] };
  }

  /** Fights what comes near the base, and otherwise stands between it and where the enemy comes from. */
  private stayHome(army: number[], buildings: number[]): void {
    const centre = this.middle(army);
    const home = this.home(buildings) ?? centre, places = (eids: number[], reach: number): Spot[] =>
      eids.map(eid => ({ x: Position.x[eid], z: Position.z[eid] })).filter(at => Math.hypot(at.x - home.x, at.z - home.z) < reach);
    // Goes to meet whoever comes: guns that reach far must not be left to shoot at the base
    const harvesters = this.own(unitQuery(this.ctx.game.getWorld())).filter(eid => hasComponent(this.ctx.game.getWorld(), Harvester, eid));
    const intruder = this.nearestEnemy(home, 56) ?? places(harvesters, 110).map(at => this.nearestEnemy(at, 20)).find(at => at !== null)
      ?? places(buildings, 60).map(at => this.nearestEnemy(at, 26)).find(at => at !== null);
    if (intruder) {
      this.threat = intruder;
      return this.advance(army, centre, intruder, true);
    }
    const away = army.filter(eid => MoveTarget.active[eid] === 0 && Math.hypot(Position.x[eid] - home.x, Position.z[eid] - home.z) > 24);
    if (away.length) this.move(away, home, true);
  }

  /**
   * Who listens to the mentat deals with the sides of the mission first: the
   * guards of the prisoners, the smugglers' base, the Tleilaxu on their way.
   * Each of them gets so much of the robot's patience and no more.
   */
  private storyGoal(from: Spot, strength: number): Spot | null {
    const enemies = this.enemiesNear(from, Infinity).filter(eid => Owner.playerId[eid] > 1 && Owner.playerId[eid] < HOSTILE && !this.isScenery(eid)
      && (this.spent.get(Owner.playerId[eid]) ?? 0) < STORY_PATIENCE);
    // An army twice as strong as his own he leaves alone until he has grown
    const sides = [...new Set(enemies.map(eid => Owner.playerId[eid]))].filter(side => this.worth(enemies.filter(eid => Owner.playerId[eid] === side)) < 2 * Math.max(strength, 4000));
    const goal = this.nearest(enemies.filter(eid => sides.includes(Owner.playerId[eid])), from);
    if (goal === undefined) return null;
    const side = Owner.playerId[goal];
    if (this.attacking) this.spent.set(side, (this.spent.get(side) ?? 0) + THINK_EVERY);
    return { x: Position.x[goal], z: Position.z[goal] };
  }

  /**
   * Friends who stand on the map from the beginning: somebody to
   * rescue, or men who join whoever comes to them. He goes there first.
   */
  private hostToVisit(from: Spot): number | undefined {
    if (this.ctx.game.getTickCount() === 0) return undefined; // The script has not set them up yet
    const world = this.ctx.game.getWorld();
    const men = [...unitQuery(world)].filter(eid => Health.current[eid] > 0 && Position.x[eid] > -900 && Owner.playerId[eid] > 1 && Owner.playerId[eid] < HOSTILE
      && this.ctx.diplomacy.isFriend(PLAYER, Owner.playerId[eid]) && Speed.max[eid] > 0 && !this.ctx.movement.isFlyer(eid));
    // An outpost that stands about is there to be found
    const posts = [...buildingQuery(world)].filter(eid => Health.current[eid] > 0 && Owner.playerId[eid] > 1 && Owner.playerId[eid] < HOSTILE && this.buildingName(eid).endsWith('Outpost')
      && !this.ctx.diplomacy.isEnemy(Owner.playerId[eid], PLAYER));
    const places = [...men, ...posts];
    this.hosts ??= new Set(places.map(eid => Owner.playerId[eid]));
    const host = this.nearest(places.filter(eid => this.hosts!.has(Owner.playerId[eid])), from);
    if (host === undefined) return undefined;
    const side = Owner.playerId[host], spent = (this.visiting.get(side) ?? 0) + THINK_EVERY;
    this.visiting.set(side, spent);
    if (spent > VISIT_PATIENCE || Math.hypot(Position.x[host] - from.x, Position.z[host] - from.z) < 10) this.hosts.delete(side);
    return host;
  }

  /** Lorries that a mission gives him go to the friends who wait for them, and one harvester works for friends with a refinery of their own. */
  private serveFriends(units: number[]): void {
    const friends = [...buildingQuery(this.ctx.game.getWorld())].filter(eid => Health.current[eid] > 0 && Owner.playerId[eid] > 1 && Owner.playerId[eid] < HOSTILE
      && this.ctx.diplomacy.isFriend(PLAYER, Owner.playerId[eid]) && !this.isScenery(eid));
    if (friends.length === 0) return;
    for (const eid of units) {
      if (!/^IN.*(Transport|Crawler|Vehicle)$/.test(this.unitName(eid)) || MoveTarget.active[eid] === 1) continue;
      const to = this.nearest([...friends], { x: Position.x[eid], z: Position.z[eid] })!;
      this.move([eid], { x: Position.x[to], z: Position.z[to] });
    }
    const refinery = friends.find(eid => this.buildingName(eid).endsWith('Refinery')), harvesters = units.filter(eid => this.unitName(eid) === 'Harvester');
    if (refinery === undefined || harvesters.length < 2 || harvesters.includes(this.lent)) return;
    this.lent = harvesters[0];
    this.move([this.lent], { x: Position.x[refinery], z: Position.z[refinery] });
  }

  private lent = -1;

  /** Engineers he was given are for a building of the mission that stands about: he takes it and does not shoot it. */
  private buildingToTake(units: number[], from: Spot): { building: number; engineers: number[] } | null {
    const { gameRules, diplomacy } = this.ctx, engineers = units.filter(eid => gameRules.units.get(this.unitName(eid))?.engineer);
    if (engineers.length === 0 || (this.spent.get(-2) ?? 0) > STORY_PATIENCE) return null;
    const building = this.nearest([...buildingQuery(this.ctx.game.getWorld())].filter(eid => Health.current[eid] > 0 && Owner.playerId[eid] > 1 && Owner.playerId[eid] < HOSTILE
      && !diplomacy.isFriend(PLAYER, Owner.playerId[eid]) && gameRules.buildings.get(this.buildingName(eid))?.canBeEngineered), from);
    if (building === undefined) return null;
    this.spent.set(-2, (this.spent.get(-2) ?? 0) + THINK_EVERY);
    return { building, engineers };
  }

  private take(building: number, engineers: number[], army: number[], centre: Spot): void {
    const world = this.ctx.game.getWorld(), at = { x: Position.x[building], z: Position.z[building] };
    const far = (eid: number, to: Spot) => Math.hypot(Position.x[eid] - to.x, Position.z[eid] - to.z);
    const isGuarded = this.enemiesNear(at, 40).some(eid => hasComponent(world, Combat, eid)), isThere = army.filter(eid => far(eid, at) < 34).length >= army.length * 0.6;
    if (isGuarded) this.advance(army, centre, at, false);
    else if (!isThere) this.move(army.filter(eid => MoveTarget.active[eid] === 0 && far(eid, at) > 20), at);
    if (isThere && !isGuarded) return this.order({ type: 'enter', eids: engineers, target: building });
    const behind = engineers.filter(eid => MoveTarget.active[eid] === 0 && far(eid, centre) > 12);
    if (behind.length) this.move(behind, centre);
  }

  private hosts: Set<number> | null = null;
  private visiting = new Map<number, number>();
  private spent = new Map<number, number>();

  /** A wall of the enemy with friends behind it: they wait for somebody to break it. */
  private prisonWall(from: Spot): number | undefined {
    const world = this.ctx.game.getWorld();
    const captives = [...unitQuery(world)].filter(eid => Health.current[eid] > 0 && Owner.playerId[eid] !== PLAYER && this.ctx.diplomacy.isFriend(PLAYER, Owner.playerId[eid]));
    const walls = captives.length === 0 ? [] : this.enemiesNear(from, Infinity).filter(eid => Owner.playerId[eid] > 1 && Owner.playerId[eid] < HOSTILE
      && /Wall/.test(this.buildingName(eid)) && (this.spent.get(-1) ?? 0) < STORY_PATIENCE
      && captives.some(other => Math.hypot(Position.x[other] - Position.x[eid], Position.z[other] - Position.z[eid]) < 16));
    if (walls.length > 0) this.spent.set(-1, (this.spent.get(-1) ?? 0) + THINK_EVERY);
    return this.nearest(walls, from);
  }

  // --- plans ---

  private follow(step: Step, army: number[], others: number[]): void {
    if ('prepare' in step) return;
    const centre = this.middle(army);
    const near = (at: Spot, reach: number) => army.filter(eid => Math.hypot(Position.x[eid] - at.x, Position.z[eid] - at.z) < reach + 4).length >= army.length * 0.6;
    const guards = (at: Spot, reach: number) => this.enemiesNear(at, reach).filter(eid => !this.isScenery(eid));
    if (!this.options.hands && this.clearBarrels(army, centre)) return;
    // Who cannot fight walks behind those who can
    const safe = this.enemiesNear(centre, 46).filter(eid => !this.isScenery(eid)).length === 0;
    const straggling = !safe ? [] : others.filter(eid => Math.hypot(Position.x[eid] - centre.x, Position.z[eid] - centre.z) > 10 && MoveTarget.active[eid] === 0);
    if (straggling.length && !('capture' in step) && !('ride' in step)) this.move(straggling, centre);

    if ('go' in step) {
      const to = typeof step.go === 'number' ? scriptPoint(this.ctx, step.go) : step.go;
      const left = guards(to, 30);
      if (near(to, 12) && left.length === 0) {
        // The slow ones catch up before it goes on, but nobody is waited for for ever
        const now = this.ctx.game.getTickCount();
        this.arrived ??= now;
        const all = army.filter(eid => Math.hypot(Position.x[eid] - to.x, Position.z[eid] - to.z) < 20).length >= army.length * 0.9;
        if (all || now - this.arrived > 750) { this.arrived = null; this.plan.shift(); } else this.move(army.filter(eid => MoveTarget.active[eid] === 0 && Math.hypot(Position.x[eid] - to.x, Position.z[eid] - to.z) > 12), to, true);
        return;
      }
      const guard = near(to, 12) ? this.nearest(left, centre) : undefined;
      this.advance(army, centre, guard === undefined ? to : { x: Position.x[guard], z: Position.z[guard] }, false);
      return;
    }
    if ('ride' in step) {
      const world = this.ctx.game.getWorld();
      const transport = army.find(eid => this.ctx.gameRules.units.get(this.unitName(eid))?.apc);
      if (transport === undefined) { this.plan.shift(); return; }
      const at = { x: Position.x[transport], z: Position.z[transport] };
      const engineers = others.filter(eid => this.unitName(eid).endsWith('Engineer'));
      if (Math.hypot(at.x - step.ride.x, at.z - step.ride.z) < 10) {
        this.order({ type: 'action', eids: [transport] });
        this.plan.shift();
      } else if (engineers.length === 0) {
        if (MoveTarget.active[transport] === 0) this.move([transport], step.ride);
      } else {
        this.order({ type: 'stop', eids: [transport] });
        this.order({ type: 'enter', eids: engineers.filter(eid => !this.ctx.specials.boarding.has(eid)), target: transport });
      }
      return;
    }
    if ('decoy' in step) {
      const trap = this.nearest([...unitQuery(this.ctx.game.getWorld())].filter(eid => Health.current[eid] > 0 && this.unitName(eid) === step.decoy), centre);
      this.trap ??= trap ?? -1;
      if (this.trap < 0 || Health.current[this.trap] <= 0) { this.plan.shift(); return; }
      const scout = army.reduce((fastest, eid) => (Speed.max[eid] > Speed.max[fastest] ? eid : fastest));
      this.move([scout], { x: Position.x[this.trap], z: Position.z[this.trap] });
      return;
    }
    const target = 'destroy' in step ? step.destroy : 'capture' in step ? step.capture : typeof step.hold === 'string' ? step.hold : null;
    const named = target === null ? [] : this.buildingsNamed(target);
    // One after the other: a squad that changes its mind on the way walks past the first into the second
    if ('destroy' in step && step.only && this.goalAt !== null && !named.includes(this.goalAt)) { this.goalAt = null; this.plan.shift(); return; }
    const building = this.goalAt !== null && named.includes(this.goalAt) ? this.goalAt : this.nearest(named, ('destroy' in step && step.first) || centre);
    this.goalAt = 'destroy' in step ? building ?? null : null;
    if ('destroy' in step) {
      if (building === undefined) { this.plan.shift(); this.besieged = 0; return; }
      const at = { x: Position.x[building], z: Position.z[building] };
      if (this.outrange(army, building, centre)) return;
      const guard = this.nearest(guards(at, 30), at);
      if (!near(at, 30)) this.advance(army, centre, at, false);
      // Who cannot be reached within a minute, behind a cliff perhaps, is left alone
      else if (guard !== undefined && this.besieged++ < 60) this.advance(army, centre, { x: Position.x[guard], z: Position.z[guard] }, false);
      else this.attack(army, building);
      return;
    }
    if ('capture' in step) {
      if (building === undefined || Owner.playerId[building] === PLAYER) { this.plan.shift(); return; }
      const at = { x: Position.x[building], z: Position.z[building] };
      // Whoever was driven there goes in at once
      const there = others.filter(eid => this.unitName(eid).endsWith('Engineer') && Math.hypot(Position.x[eid] - at.x, Position.z[eid] - at.z) < 40);
      const engineers = others.filter(eid => this.unitName(eid).endsWith('Engineer'));
      if (there.length > 0) this.order({ type: 'enter', eids: there, target: building });
      else if (near(at, 30) && guards(at, 36).every(eid => hasComponent(this.ctx.game.getWorld(), BuildingType, eid) && !hasComponent(this.ctx.game.getWorld(), Combat, eid))) this.order({ type: 'enter', eids: engineers, target: building });
      else {
        this.advance(army, centre, at, false);
        if (straggling.length) this.move(straggling, centre);
      }
      return;
    }
    const at = typeof step.hold === 'number' ? scriptPoint(this.ctx, step.hold) : building === undefined ? centre : { x: Position.x[building], z: Position.z[building] };
    const { hero } = step, heroes = hero ? this.own(unitQuery(this.ctx.game.getWorld())).filter(eid => this.unitName(eid) === hero.name) : [];
    if (hero) this.move(heroes.filter(eid => MoveTarget.active[eid] === 0 && Math.hypot(Position.x[eid] - hero.hides.x, Position.z[eid] - hero.hides.z) > 8), hero.hides);
    if ((step.until && this.heard.has(step.until)) || (step.minute && this.ctx.game.getTickCount() > step.minute * 1500)) this.heardAt ??= this.ctx.game.getTickCount();
    if (this.heardAt !== null && (guards(at, 36).length === 0 || this.ctx.game.getTickCount() - this.heardAt > 3000)) {
      this.heardAt = null;
      // Every second man stays with the hero
      if (heroes.length > 0) army.forEach((eid, i) => { if (i % 2) this.bodyguard.add(eid); });
      this.order({ type: 'stance', eids: army.filter(eid => !this.bodyguard.has(eid)), stance: 1 });
      this.plan.shift();
      return;
    }
    // They let the enemy come, each from his place
    const all = [...army, ...others], away = all.filter(eid => MoveTarget.active[eid] === 0 && Math.hypot(Position.x[eid] - at.x, Position.z[eid] - at.z) > 16);
    this.order({ type: 'stance', eids: all.filter(eid => !away.includes(eid) && this.ctx.combatSystem.getStance(eid) !== 2), stance: 2 });
    if (away.length) this.move(away, at, true);
  }

  /** A turret is shot by those who reach farther than it does and can hurt it; the others wait out of its range. False when nobody can. */
  private outrange(army: number[], turret: number, centre: Spot): boolean {
    const { combatSystem: combat } = this.ctx, { fighters } = combat, book = bookOf(this.ctx), at = { x: Position.x[turret], z: Position.z[turret] };
    if (fighters.of(turret).guns.length === 0) return false;
    const reach = fighters.of(turret).reach[1], { armour } = book.of(turret), most = Math.max(...army.map(eid => book.of(eid).ground[armour]));
    const farther = army.filter(eid => fighters.of(eid).reach[1] > reach + 2 && book.of(eid).ground[armour] > most * 0.3);
    if (farther.length < 2) return false;
    /** So far from the turret, on the side where he stands */
    const standOff = (from: Spot, distance: number): Spot => {
      const way = Math.hypot(from.x - at.x, from.z - at.z) || 1;
      return { x: at.x + (from.x - at.x) / way * distance, z: at.z + (from.z - at.z) / way * distance };
    };
    const place = (eid: number) => ({ x: Position.x[eid], z: Position.z[eid] });
    for (const eid of farther) {
      const [near, far] = fighters.of(eid).reach, gap = fighters.gapTo(Position.x[eid], Position.z[eid], turret);
      if (gap > far - 1) { if (MoveTarget.active[eid] === 0) this.move([eid], standOff(place(eid), far + Body.halfX[turret] - 2)); }
      else if (near < far && !combat.isDeployed(eid)) { if (!this.ctx.specials.settingUp.has(eid)) this.order({ type: 'action', eids: [eid] }); }
      else if (combat.targetOf(eid) !== turret) this.order({ type: 'attack', eids: [eid], target: turret });
    }
    const rest = army.filter(eid => !farther.includes(eid) && MoveTarget.active[eid] === 0 && Math.hypot(Position.x[eid] - at.x, Position.z[eid] - at.z) < reach + 8);
    if (rest.length) this.move(rest, standOff(place(this.nearest([...farther], centre)!), reach + 20));
    return true;
  }

  /** Seconds before the walls of what is to be destroyed */
  private besieged = 0;
  /** The building that a `destroy` step is busy with */
  private goalAt: number | null = null;

  /** Barrels kill everybody within four tiles. Whoever shoots furthest sets them off before the others come near. */
  private clearBarrels(army: number[], centre: Spot): boolean {
    const far = (eid: number, at: number) => Math.hypot(Position.x[eid] - Position.x[at], Position.z[eid] - Position.z[at]);
    const world = this.ctx.game.getWorld(), { fighters } = this.ctx.combatSystem;
    const bystanders = [...unitQuery(world), ...buildingQuery(world)].filter(eid => fighters.lives(eid) && Owner.playerId[eid] !== PLAYER && !this.isEnemy(eid) && (!this.isScenery(eid) || this.buildingName(eid).startsWith(this.ctx.house.prefix)));
    // One sets off the next: the last of a row may stand beside the ship that has to be saved
    const barrels = this.buildingsNamed('INBarrel1').concat(this.buildingsNamed('INBarrel2')), spared = new Set(barrels.filter(eid => bystanders.some(other => fighters.gapTo(Position.x[eid], Position.z[eid], other) < 20)));
    for (const eid of spared) for (const other of barrels) if (far(eid, other) < 14) spared.add(other);
    const barrel = this.nearest(barrels.filter(eid => !this.duds.has(eid) && !spared.has(eid)
      && Math.hypot(Position.x[eid] - centre.x, Position.z[eid] - centre.z) < 40), centre);
    const gunner = army.filter(eid => barrel !== undefined && far(eid, barrel) < 44 && this.ctx.commands.canAttack(eid, barrel)).sort((a, b) => Combat.attackRange[b] - Combat.attackRange[a])[0];
    if (barrel === undefined || gunner === undefined || Combat.attackRange[gunner] < 9) return false;
    const now = this.ctx.game.getTickCount();
    if (barrel !== this.barrel) { this.barrel = barrel; this.barrelSince = now; }
    if (now - this.barrelSince > 500) { this.duds.add(barrel); return false; } // out of reach
    // The others stand back first
    const all = this.own(unitQuery(world)), near = all.filter(eid => far(eid, barrel) < 11);
    for (const eid of near) {
      const away = Math.max(0.1, far(eid, barrel)), reach = 15 / away;
      this.order({ type: 'move', eids: [eid], x: Position.x[barrel] + (Position.x[eid] - Position.x[barrel]) * reach, z: Position.z[barrel] + (Position.z[eid] - Position.z[barrel]) * reach });
    }
    this.order({ type: 'stop', eids: all.filter(eid => eid !== gunner && far(eid, barrel) >= 11 && far(eid, barrel) < 24 && MoveTarget.active[eid] === 1) });
    if (near.length === 0 && this.ctx.combatSystem.targetOf(gunner) !== barrel) this.order({ type: 'attack', eids: [gunner], target: barrel, force: true });
    return true;
  }

  private barrel = -1;
  private barrelSince = 0;
  private duds = new Set<number>();
  private trap: number | null = null;
  private arrived: number | null = null;

  private buildingsNamed(name: string): number[] {
    return [...buildingQuery(this.ctx.game.getWorld())].filter(eid => Health.current[eid] > 0 && this.buildingName(eid) === name);
  }

  private nearest(eids: number[], to: Spot): number | undefined {
    const distance = (eid: number) => Math.hypot(Position.x[eid] - to.x, Position.z[eid] - to.z);
    return eids.sort((a, b) => distance(a) - distance(b))[0];
  }

  private party = new Set<number>();
  private since = 0;
  private setAttacking(on: boolean): void {
    this.attacking = on;
    this.party.clear();
    this.since = this.ctx.game.getTickCount();
  }

  private enemiesNear(at: Spot, reach: number): number[] {
    const world = this.ctx.game.getWorld();
    return [...unitQuery(world), ...buildingQuery(world)].filter(eid => Health.current[eid] > 0 && this.isEnemy(eid)
      && Math.hypot(Position.x[eid] - at.x, Position.z[eid] - at.z) < reach);
  }

  /**
   * Goes for the goal together: the front waits when it has left the others
   * behind, and nobody is called away from a fight.
   */
  private advance(army: number[], centre: Spot, goal: Spot, hurry: boolean): void {
    const fighting = (eid: number) => this.ctx.combatSystem.targetOf(eid) >= 0;
    const spread = 7 + 2 * Math.sqrt(army.length);
    const far = (eid: number, at: Spot) => Math.hypot(Position.x[eid] - at.x, Position.z[eid] - at.z);
    // A real place to meet: the man nearest to the middle of all
    const leader = this.nearest([...army], centre)!;
    const meeting = { x: Position.x[leader], z: Position.z[leader] };
    const together = army.filter(eid => far(eid, meeting) < spread * 2).length;
    const now = this.ctx.game.getTickCount();
    // A small squad without a base cannot be replaced: it stays closer together
    const loose = this.plan.length > 0 && army.length < 20 ? 0.8 : 0.55;
    if (!hurry && this.gathering ? together < army.length * 0.85 && now < this.gatherUntil : !hurry && together < army.length * loose && now > this.gatherUntil + (loose > 0.55 ? 100 : 1000)) {
      if (!this.gathering) this.gatherUntil = now + 1000;
      this.gathering = true;
      const stragglers = army.filter(eid => !fighting(eid) && far(eid, meeting) > spread && MoveTarget.active[eid] === 0);
      const front = army.filter(eid => !fighting(eid) && far(eid, meeting) <= spread && MoveTarget.active[eid] === 1);
      if (stragglers.length) this.move(stragglers, meeting, true);
      if (front.length) this.move(front, meeting, true);
      return;
    }
    this.gathering = false;
    const idle = army.filter(eid => !fighting(eid) && far(eid, goal) > 6 && (MoveTarget.active[eid] === 0 || (this.lastGoal && Math.hypot(this.lastGoal.x - goal.x, this.lastGoal.z - goal.z) > 12)));
    if (idle.length) this.move(idle, goal, true);
    this.lastGoal = goal;
  }

  private middle(eids: number[]): Spot {
    return { x: eids.reduce((s, e) => s + Position.x[e], 0) / eids.length, z: eids.reduce((s, e) => s + Position.z[e], 0) / eids.length };
  }

  private nearestEnemy(from: Spot, reach = Infinity, among?: number[]): Spot | null {
    const world = this.ctx.game.getWorld();
    let best: number | null = null, bestDistance = reach;
    for (const eid of among ?? [...buildingQuery(world), ...unitQuery(world)]) {
      if (Health.current[eid] <= 0 || Position.x[eid] < -900 || !this.isEnemy(eid) || this.isScenery(eid)) continue;
      const d = Math.hypot(Position.x[eid] - from.x, Position.z[eid] - from.z);
      if (d < bestDistance) { best = eid; bestDistance = d; }
    }
    return best === null ? null : { x: Position.x[best], z: Position.z[best] };
  }

  /** Barrels, wrecks, houses and walls are not worth an attack, and what the mission wants whole is spared. */
  private isScenery(eid: number): boolean {
    if (this.ctx.combatSystem.spared.has(eid)) return true;
    if (!hasComponent(this.ctx.game.getWorld(), BuildingType, eid)) return false;
    const def = this.ctx.gameRules.buildings.get(this.buildingName(eid));
    return !def || def.house === 'Incidental' || def.house === '' || def.wall;
  }

  private isEnemy(eid: number): boolean {
    return this.ctx.diplomacy.isEnemy(PLAYER, Owner.playerId[eid]);
  }

  private move(eids: number[], to: Spot, attack = false): void {
    this.order({ type: attack ? 'attackMove' : 'move', eids, x: to.x, z: to.z });
  }

  private attack(army: number[], target: number): void {
    this.order({ type: 'attack', eids: army.filter(eid => this.ctx.combatSystem.targetOf(eid) < 0), target });
  }
}
