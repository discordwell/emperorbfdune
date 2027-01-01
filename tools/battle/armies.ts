/** Two armies meet on a piece of a real map, each handled in one of several ways; see armies.mjs. */
import { ecs, openStage, type Stage } from './stage';
import { Mind } from '../../src/ai/AIPlayer';
import { bookOf, type Book } from '../../src/ai/Book';
import { Hands } from '../../src/ai/Hands';
import { OPENINGS } from '../../src/ai/Openings';
import { Sight } from '../../src/ai/Sight';
import { SKILLS, type Skill } from '../../src/ai/Skill';
import type { Point } from '../../src/ai/Ground';
import type { GameContext } from '../../src/core/GameContext';
import { EventBus } from '../../src/core/EventBus';
import { takeDown } from '../../src/simulation/Deaths';
import { simRng } from '../../src/utils/DeterministicRNG';
import { TILE_SIZE, angleBetween } from '../../src/utils/MathUtils';

const { Body, Health, Owner, Position, Rotation, Shield, TurretRotation, UnitType, MoveTarget } = ecs;
const T = TILE_SIZE;

/**
 * march     attack-move to the middle, from there to the enemy's place and back: one click of a person
 * lead      as a computer player on Hard leads an attack, but to the last man: everybody on the best target, Kindjals,
 *           Mortars and Kobras set up as far off as they reach, the others before them
 * player    the same, and it breaks off a fight that looks lost and sends hurt tanks home, as in a real battle
 * hold      as a computer player on Hard stands before its base: guns set up, goes for whoever comes near
 * distance  who reaches further than the nearest enemy steps back before he is in the enemy's range, and fires again
 */
export const HANDLINGS = ['march', 'lead', 'player', 'hold', 'distance'] as const;
export type Handling = typeof HANDLINGS[number];

/** Pieces of map M29: their middle in tiles, and along which axis the armies come. */
export const GROUNDS = {
  sand: { x: 68, z: 176, along: 'x' },
  rock: { x: 221, z: 109, along: 'z' },
  /** Thirteen tiles wide between two rocks, alike on both sides */
  gap: { x: 81, z: 159, along: 'z' },
  /** Twelve tiles wide, up to a plateau: one army stands on it */
  ramp: { x: 99, z: 34, along: 'x' },
} as const;
export type GroundName = keyof typeof GROUNDS;

/** Tiles from the middle to the first row of an army, and to the small windtrap behind it that stands for its base. */
const FRONT = 16, BASE = 31;
/** Tiles from one end of a row to the other. */
const WIDTH = 19;
const START = 15000;

/** Tiles that a unit takes in its row, and its row in depth */
const roomFor = (def: { infantry: boolean; size: number }) => (def.infantry ? 1.2 : 2 + def.size * 0.4);

export type Army = [type: string, count: number][];
export interface Side { army: Army; does: Handling }
export interface Fight {
  a: Side; b: Side;
  ground: GroundName; seed: number;
  /** `a` stands on the right */
  swapped: boolean;
  /** `b` is player 1 and comes into the world first */
  second: boolean;
  seconds: number;
  /** For each side, free of charge: in a battle a scout goes with every attack */
  scouts: number;
}
export type Name = 'a' | 'b';
export interface Outcome {
  /** Who has more left when one army is gone or time is up; null when both have the same */
  winner: Name | null;
  /** Time was up before one army was gone */
  open: boolean;
  seconds: number;
  /** Price of those who live, as a share of the army's price. Half of a unit's price goes with its health and shield. */
  left: Record<Name, number>;
  /** By side, by type: how many of each type it destroyed. Own losses by own fire and blasts of the dying are 'nobody' of the victim's enemy. */
  destroyed: Record<Name, Record<string, Record<string, number>>>;
}

interface Leader { think(step: number): void; hitAt?(eid: number, x: number, z: number, attacker: number): void }
interface Camp { player: number; units: number[]; scouts: number[]; base: Point; place: Point; enemy: Point; middle: Point }

export interface UnitFacts { type: string; house: string; cost: number; tech: number; upgrade: string; from: string; also: string[]; armed: boolean; flies: boolean; infantry: boolean; special: boolean; reach: number; room: number }

export class Field {
  private book: Book;
  private minds = new Map<number, Leader>();

  private constructor(private stage: Stage, private ctx: GameContext) {
    this.book = bookOf(ctx);
    ctx.harvestSystem.update = () => {}; // no spice mounds, and no crates
    ctx.crates.update = () => {};
    EventBus.on('combat:hit', ({ entityId, targetOwner, attackerOwner, attackerEntity, x, z }) => {
      if (targetOwner !== attackerOwner) this.minds.get(targetOwner)?.hitAt?.(entityId, x, z, attackerEntity);
    });
  }

  static async open(root: string): Promise<Field> {
    const stage = await openStage(root, 'M29');
    return new Field(stage, stage.ctx);
  }

  /** What the rules say about the units that somebody can buy. */
  units(): UnitFacts[] {
    return [...this.ctx.gameRules.units.values()].filter(def => def.cost > 0 && def.primaryBuilding).map(def => {
      const kind = this.book.named(def.name);
      return {
        type: def.name, house: def.name.slice(0, 2), cost: def.cost, tech: def.techLevel, upgrade: def.upgradedPrimaryRequired ? def.primaryBuilding : '',
        from: def.primaryBuilding, also: def.secondaryBuildings, armed: kind.armed, flies: kind.flies, infantry: kind.infantry, special: def.engineer || def.harvester || def.mcv,
        reach: Math.max(...kind.reach), room: roomFor(def),
      };
    });
  }

  /** What a computer player would say before the fight: 1 is even, 2 a clear win for `a`. */
  odds(a: Army, b: Army): number {
    const side = (army: Army) => army.flatMap(([type, count]) => Array.from({ length: count }, () => { const kind = this.book.named(type); return { kind, health: kind.health }; }));
    return this.book.odds(side(a), side(b));
  }

  fight(f: Fight): Outcome {
    const { stage, ctx } = this, { combatSystem: combat } = ctx, world = ctx.game.getWorld();
    Object.assign(ctx.game, { tickCount: START });
    simRng.reseed(f.seed);
    const ground = GROUNDS[f.ground], middle = at(ground, 0, 0);
    const camps = {} as Record<Name, Camp>;
    for (const name of (f.second ? ['b', 'a'] : ['a', 'b']) as Name[]) {
      const side = (name === 'a') === f.swapped ? 1 : -1;
      camps[name] = {
        player: (name === 'a') === f.second ? 2 : 1, units: [], scouts: [], middle,
        base: at(ground, side * BASE, 0), place: at(ground, side * (FRONT + 4), 0), enemy: at(ground, -side * BASE, 0),
      };
      this.muster(camps[name], f[name].army, ground, side, f.seed, f.scouts);
    }
    ctx.mapMetadata!.spawnPoints = [camps.a.base, camps.b.base].map(p => ({ x: p.x / T, z: p.z / T }));
    const leaders = (['a', 'b'] as const).map(name => {
      const leader = this.leader(camps[name], f[name].does);
      this.minds.set(camps[name].player, leader);
      return leader;
    });

    const destroyed: Outcome['destroyed'] = { a: {}, b: {} };
    const nameOf = (player: number): Name => player === camps.a.player ? 'a' : 'b';
    const typeOf = (eid: number) => ctx.typeRegistry.unitTypeNames[UnitType.id[eid]];
    const ownerOf = (eid: number) => ctx.specials.deviated.get(eid)?.owner ?? Owner.playerId[eid];
    const building = (eid: number) => ecs.hasComponent(world, ecs.BuildingType, eid);
    stage.on('unit:died', ({ entityId, killerEntity, silent }) => {
      if (silent || building(entityId)) return;
      const victim = nameOf(Owner.playerId[entityId]), by = victim === 'a' ? 'b' : 'a';
      const killer = killerEntity >= 0 && nameOf(Owner.playerId[killerEntity]) === by && !building(killerEntity) ? typeOf(killerEntity) : 'nobody';
      const list = destroyed[by][killer] ??= {};
      list[typeOf(entityId)] = (list[typeOf(entityId)] ?? 0) + 1;
    });

    /** With those that a leech or a deviator has made or taken for a while. */
    const armies = (): Record<Name, number[]> => {
      const all: Record<Name, number[]> = { a: [], b: [] };
      for (const eid of ecs.unitQuery(world)) {
        if (Health.current[eid] > 0 && !ctx.specials.replicas.has(eid) && !camps.a.scouts.includes(eid) && !camps.b.scouts.includes(eid)) all[nameOf(ownerOf(eid))].push(eid);
      }
      return all;
    };
    const armed = (eid: number) => this.book.of(eid).armed;
    let over = false, steps = 0;
    for (; steps < f.seconds * 25 && !over; steps++) {
      for (const leader of leaders) leader.think(ctx.game.getTickCount());
      stage.run(1);
      if (steps % 10 === 0) { const all = armies(); over = !all.a.some(armed) || !all.b.some(armed); }
    }

    const all = armies(), price = (army: Army) => army.reduce((sum, [type, count]) => sum + count * this.book.named(type).cost, 0);
    const worth = (eids: number[]) => eids.reduce((sum, eid) => {
      const shield = ecs.hasComponent(world, Shield, eid) ? [Shield.current[eid], Shield.max[eid]] : [0, 0];
      return sum + this.book.of(eid).cost * (0.5 + 0.5 * (Health.current[eid] + shield[0]) / (Health.max[eid] + shield[1]));
    }, 0);
    const left = { a: worth(all.a) / price(f.a.army), b: worth(all.b) / price(f.b.army) };
    this.minds.clear();
    for (const eid of [...ecs.buildingQuery(world)]) if (Health.current[eid] > 0) takeDown(ctx, eid);
    stage.clear();
    return { winner: Math.abs(left.a - left.b) < 0.01 ? null : left.a > left.b ? 'a' : 'b', open: !over, seconds: steps / 25, left, destroyed };
  }

  /** In rows, those with the shortest reach before, everybody with his face and gun to the enemy. */
  private muster(camp: Camp, army: Army, ground: typeof GROUNDS[GroundName], side: number, seed: number, scouts: number): void {
    const { stage: { ctx }, book } = this, world = ctx.game.getWorld();
    const spawn = (type: string, along: number, across: number) => {
      const { x, z } = at(ground, side * along, across), eid = ctx.spawnUnit(world, type, camp.player, x, z);
      if (eid < 0) throw new Error(`No unit ${type}`);
      Rotation.y[eid] = TurretRotation.y[eid] = TurretRotation.y2[eid] = angleBetween(x, z, camp.enemy.x + x - camp.base.x, camp.enemy.z + z - camp.base.z);
      return eid;
    };
    const list = army.flatMap(([type, count]) => Array.from({ length: count }, () => ({ type, reach: Math.max(...book.named(type).reach), lot: simRng.random() })))
      .sort((p, q) => p.reach - q.reach || p.lot - q.lot);
    const room = (type: string) => roomFor(ctx.gameRules.units.get(type)!);
    let along = FRONT;
    while (list.length > 0) {
      const row: string[] = [];
      for (let wide = 0; list.length > 0 && (row.length === 0 || wide + room(list[0].type) <= WIDTH);) { const { type } = list.shift()!; row.push(type); wide += room(type); }
      for (let i = row.length - 1; i > 0; i--) { const j = Math.floor(simRng.random() * (i + 1)); [row[i], row[j]] = [row[j], row[i]]; }
      let across = -row.reduce((sum, type) => sum + room(type), 0) / 2;
      const deep = Math.max(...row.map(room));
      for (const type of row) {
        camp.units.push(spawn(type, along + deep / 2 + (simRng.random() - 0.5) * 0.4, across + room(type) / 2 + (simRng.random() - 0.5) * 0.4));
        across += room(type);
      }
      along += deep;
    }
    if (along > BASE - 1) throw new Error(`Too many units for the field: ${textOf(army)}`);
    const house = ['AT', 'HK', 'OR'].find(prefix => army[0][0].startsWith(prefix)) ?? 'AT';
    for (let i = 0; i < scouts; i++) camp.scouts.push(spawn(`${house}Scout`, FRONT + 2, i * 2));
    ctx.spawnBuilding(world, `${house}SmWindtrap`, camp.player, camp.base.x, camp.base.z);
  }

  private leader(camp: Camp, does: Handling): Leader {
    if (does === 'march') return new March(this.ctx, camp);
    if (does === 'distance') return new Distance(this.ctx, camp);
    // Nothing to buy, no second wave, no raids
    const opening = OPENINGS.find(o => o.name === 'tanks')!; // it says what to buy and when to attack: no matter here
    const skill: Skill = { ...SKILLS.hard, economyEvery: Infinity, firstAttack: Infinity, raids: false, ...(does !== 'player' && { giveUp: 0, pullBack: false }) };
    const mind = new Mind(this.ctx, { player: camp.player, house: this.book.of(camp.units[0]).name.slice(0, 2), subhouse: '', strength: 'hard' }, skill, opening, camp.base, () => {});
    if (does !== 'hold') mind.army.strikeAt(camp.units.filter(eid => this.book.of(eid).armed), { ...camp.enemy, eid: 0 });
    return {
      think(step) { if (does === 'hold') mind.army.front = camp.place; mind.update(step); },
      hitAt: (eid, x, z, attacker) => mind.hitAt(eid, x, z, attacker),
    };
  }
}

function textOf(army: Army): string { return army.map(([type, count]) => `${count} ${type}`).join(', '); }

function at(ground: typeof GROUNDS[GroundName], along: number, across: number): Point {
  return ground.along === 'x' ? { x: (ground.x + along) * T, z: (ground.z + across) * T } : { x: (ground.x + across) * T, z: (ground.z + along) * T };
}

/** Sent to the middle, and on to the enemy's place and back as long as there is nobody to fight. */
class March implements Leader {
  protected hands: Hands;
  private leg = new Map<number, number>();

  constructor(protected ctx: GameContext, protected camp: Camp) {
    this.hands = new Hands(ctx);
    this.hands.attackMove(camp.units, camp.middle.x, camp.middle.z);
  }

  think(step: number): void {
    if (step % 25 === 0) this.goOn(this.mine());
    if (step % 50 === 1) this.follow();
  }

  protected mine(): number[] {
    const { fighters } = this.ctx.combatSystem;
    return this.camp.units.filter(eid => fighters.lives(eid) && Owner.playerId[eid] === this.camp.player);
  }

  protected goOn(eids: number[]): void {
    const { middle, enemy } = this.camp, next = [[] as number[], [] as number[]];
    for (const eid of eids) {
      if (!this.hands.isIdle(eid) || this.ctx.combatSystem.targetOf(eid) >= 0) continue;
      const leg = (this.leg.get(eid) ?? 0) + 1;
      this.leg.set(eid, leg);
      next[leg % 2].push(eid);
    }
    this.hands.attackMove(next[1], enemy.x, enemy.z);
    this.hands.attackMove(next[0], middle.x, middle.z);
  }

  /** The scouts walk in the midst of the others. */
  protected follow(): void {
    const units = this.mine();
    if (units.length === 0) return;
    const x = units.reduce((sum, eid) => sum + Position.x[eid], 0) / units.length, z = units.reduce((sum, eid) => sum + Position.z[eid], 0) / units.length;
    const late = this.camp.scouts.filter(eid => this.ctx.combatSystem.fighters.lives(eid) && this.hands.distance(eid, x, z) > 3 * T);
    this.hands.move(late, x, z);
  }
}

/** Tiles between the enemy's range and who keeps out of it. */
const MARGIN = 1.5 * T;

class Distance extends March {
  private sight: Sight;
  private book: Book;

  constructor(ctx: GameContext, camp: Camp) {
    super(ctx, camp);
    this.book = bookOf(ctx);
    this.sight = new Sight(ctx, camp.player, this.book);
  }

  override think(step: number): void {
    if (step % 6 === 0) this.sight.look(step, 1);
    if (step % 50 === 1) this.follow();
    if (step % 6 !== 3) return;
    const { combatSystem: combat, movement } = this.ctx, free: number[] = [];
    const enemies = [...this.sight.enemies.values()].filter(e => e.kind.armed && this.sight.isVisible(e) && combat.fighters.lives(e.eid));
    for (const eid of this.mine()) {
      const kind = this.book.of(eid);
      if (enemies.length === 0) { free.push(eid); continue; }
      if (!kind.armed) continue;
      const room = (e: typeof enemies[0]) => this.hands.distance(eid, e.x, e.z) - Body.radius[eid] - e.kind.reach[combat.isDeployed(e.eid) ? 1 : 0];
      const near = enemies.reduce((p, q) => room(p) <= room(q) ? p : q), gap = this.hands.distance(eid, near.x, near.z) - Body.radius[near.eid];
      if (kind.reach[1] > kind.reach[0]) { this.hands.aim([eid], near.eid); continue; }
      const further = kind.reach[0] > near.kind.reach[combat.isDeployed(near.eid) ? 1 : 0] + MARGIN && kind.speed > near.kind.speed * 0.8;
      const away = Math.max(1, this.hands.distance(eid, near.x, near.z)), back = 5 * T;
      const x = Position.x[eid] + (Position.x[eid] - near.x) / away * back, z = Position.z[eid] + (Position.z[eid] - near.z) / away * back;
      if (further && room(near) < MARGIN && !movement.isBlocked(x, z, movement.moverOf(eid))) this.hands.move([eid], x, z);
      else if (gap < kind.reach[0]) { if (MoveTarget.active[eid] === 1) movement.orderStop([eid]); } // in range of it: stand and fire
      else if (this.hands.isIdle(eid) || !combat.isAttackMove(eid)) this.hands.attackMove([eid], near.x, near.z);
    }
    if (step % 24 === 3) this.goOn(free);
  }
}
