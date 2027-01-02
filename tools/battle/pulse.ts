/**
 * What a player notices of his enemy, second by second: who comes to him, what is shot at, what is fired from a palace, and how long
 * nothing of that happens. Only what side 0 can see counts; what he himself brings about in the base of the enemy is told apart.
 */
import type { GameContext } from '../../src/core/GameContext';
import type { AINote } from '../../src/ai/Notes';
import { AIPlayer, type AISetup } from '../../src/ai/AIPlayer';
import { EventBus } from '../../src/core/EventBus';
import { BuildingType, Harvester, Health, Owner, Position, UnitType, buildingQuery, hasComponent, unitQuery } from '../../src/core/ECS';
import { TILE_SIZE } from '../../src/utils/MathUtils';
// The computer player of another state of the repository, see pulse.mjs
import { AIPlayer as OldPlayer } from 'veteran:AIPlayer';

export { createBattle, step } from './battle';
export { EventBus } from '../../src/core/EventBus';
export { Newcomer, Impatient } from './newcomer';
export { SteadyPlayer } from './steady';
export { SKILLS } from '../../src/ai/Skill';

const T = TILE_SIZE, MINUTE = 1500, SECOND = 25;
/** An enemy who stands farther than this from all of his buildings has come out. */
const ABROAD = 26 * T;
/** Or who is so near to something of the player's. */
const AT_HOME = 22 * T;
/** Nobody misses an enemy before this minute. */
export const BEGINS = 2;

export interface Act { kind: string; minute: number; text: string }

export interface Pulse {
  /** Longest time without an enemy who comes to the player or does something to him, in minutes, and when it began */
  quiet: number; quietAt: number;
  /** The same without any fight at all, also none that the player has begun */
  still: number; stillAt: number;
  /** How many quiet stretches of more than three minutes */
  lulls: number;
  /** Minute in which the first enemy was seen out of his base, and the first shot at something of the player's */
  seen: number | null; shot: number | null;
  /** What he undertook and the player noticed: the first of each kind */
  firsts: Act[];
  /** How often he undertook what, noticed or not */
  acts: Record<string, number>;
  /** Solaris in his bank at minutes 5, 10, 15, 20, 25, and the mean */
  bank: number[]; idle: number;
  /** Worth of his fighters at the same minutes, and of the player's */
  army: number[]; mine: number[];
  /** What both have earned until then */
  earned: [player: number[], enemy: number[]];
  /** What he bought of men and vehicles, and what of them */
  arms: Record<string, number>;
  bought: number;
  /** His harvesters and the player's that were shot */
  harvesters: [player: number, enemy: number];
  buildings: [player: number, enemy: number];
  /** The player's buildings that fell: when, which, and by whom as in `toll` */
  ruins: [minute: number, name: string, by: string][];
  /** His great attacks: when, with how many, and their worth in thousands */
  great: [minute: number, units: number, worth: number][];
  /** Worth of what the player lost, in thousands, by who did it: a wave, a raid, a venture, guns, the men at home */
  toll: Record<string, number>;
  /** Yards that he had at the same time at most */
  yards: number;
  /** Worth of enemies near the player's buildings at most, by five minutes */
  siege: number[];
}

/** Looks on from before the first step. Call `look` after every step, and `sum` at the end. Several enemies count as one. */
export class Onlooker {
  private busy: number[] = [];
  private fights: number[] = [];
  private lastFight = -1;
  private bank: number[] = [];
  private bankSum = 0;
  private samples = 0;
  private army: number[] = [];
  private mine: number[] = [];
  private earned: [number[], number[]] = [[], []];
  private arms: Record<string, number> = {};
  private bought = 0;
  private lost = { harvesters: [0, 0] as [number, number], buildings: [0, 0] as [number, number] };
  private yards = 0;
  private siege: number[] = [];
  private acts: Record<string, number> = {};
  /** What he undertook lately and nobody has noticed yet */
  private underway: Act[] = [];
  private firsts = new Map<string, Act>();
  private seen: number | null = null;
  private shot: number | null = null;
  readonly diary: string[] = [];

  constructor(private ctx: GameContext, private tell: ((line: string) => void) | null = null) {
    for (const ai of ctx.aiPlayers) ai.onNote = note => this.hear(note, ai.playerId);
    EventBus.on('combat:hit', ({ targetOwner, attackerOwner, attackerEntity, x, z }) => {
      if (attackerOwner === targetOwner || (targetOwner !== 0 && attackerOwner !== 0) || attackerOwner > ctx.totalPlayers) return;
      this.lastFight = this.second;
      // At home he defends himself; a shot that falls far from his base is his doing
      if (targetOwner === 0 && attackerEntity >= 0 && this.isAbroad({ x, z }, attackerOwner)) { this.shot ??= this.minute; this.notice(); }
    });
    EventBus.on('computer:attack', ({ side, men, isGreat }) => {
      if (side === 0 || !isGreat) return;
      const worth = men.reduce((sum, eid) => sum + (ctx.gameRules.units.get(ctx.typeRegistry.unitTypeNames[UnitType.id[eid]])?.cost ?? 0), 0);
      this.great.push([this.minute, men.length, +(worth / 1000).toFixed(1)]);
      this.act('great', `comes in force with ${men.length}`, false);
    });
    EventBus.on('superweapon:fired', ({ owner, type }) => { if (owner !== 0) this.act('palace', `fires ${type}`, true); });
    EventBus.on('special', ({ what, owner, x, z }) => { if (owner !== 0 && /saboteur|infiltrator|captured|deviated|leechBorn|contaminated|unloaded/.test(what) && this.sees(x, z)) this.act(what, what, true); });
    EventBus.on('unit:died', ({ entityId, killerEntity, silent }) => {
      const owner = Owner.playerId[entityId];
      if (!silent && owner === 0) this.count(entityId, killerEntity);
      if (silent || owner > ctx.totalPlayers) return;
      const side = owner === 0 ? 0 : 1;
      if (hasComponent(ctx.game.getWorld(), BuildingType, entityId)) { this.lost.buildings[side]++; if (side === 0) this.say(`- the player loses ${ctx.typeRegistry.buildingTypeNames[BuildingType.id[entityId]]}`); }
      else if (hasComponent(ctx.game.getWorld(), Harvester, entityId)) { this.lost.harvesters[side]++; this.say(`- ${side === 0 ? 'the player' : 'the computer'} loses a harvester`); }
    });
    EventBus.on('production:complete', ({ unitType, owner, isBuilding }) => {
      if (owner === 0) return;
      const def = (isBuilding ? ctx.gameRules.buildings : ctx.gameRules.units).get(unitType);
      this.bought += def?.cost ?? 0;
      if (!isBuilding) this.arms[unitType] = (this.arms[unitType] ?? 0) + 1; else this.say(`- he has ${unitType}`);
    });
  }

  private great: Pulse['great'] = [];
  private toll: Record<string, number> = {};
  private ruins: Pulse['ruins'] = [];
  private count(eid: number, killer: number): void {
    const { ctx } = this, world = ctx.game.getWorld(), isBuilding = hasComponent(world, BuildingType, eid);
    const worth = (isBuilding ? ctx.gameRules.buildings.get(ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]]) : ctx.gameRules.units.get(ctx.typeRegistry.unitTypeNames[UnitType.id[eid]]))?.cost ?? 0;
    const by = killer < 0 ? 'nobody' : Owner.playerId[killer] === 0 ? 'himself' : hasComponent(world, BuildingType, killer) ? 'guns' : this.taskOf(killer);
    if (isBuilding) this.ruins.push([this.minute, ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]], by]);
    const name = `${isBuilding ? 'buildings: ' : ''}${by}`;
    this.toll[name] = (this.toll[name] ?? 0) + worth / 1000;
  }

  /** What a unit of his was doing. Looks into his mind, which only a tool may. */
  private taskOf(eid: number): string {
    interface Group { units: number[]; sort?: string; kind?: string }
    for (const ai of this.ctx.aiPlayers) {
      const mind = (ai as unknown as { mind: { army: { squads: Group[] }; director?: { running: Group[] } } | null }).mind;
      const group = [...mind?.army.squads ?? [], ...mind?.director?.running ?? []].find(({ units }) => units.includes(eid));
      if (group) return group.sort ?? group.kind ?? '';
    }
    return 'men at home';
  }

  private get second(): number { return Math.floor(this.ctx.game.getTickCount() / SECOND); }
  private get minute(): number { return +(this.ctx.game.getTickCount() / MINUTE).toFixed(1); }
  private get clock(): string { const s = this.second; return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }
  private say(line: string): void { this.tell?.(`${this.clock} ${line}`); }

  private hear(note: AINote, side: number): void {
    this.say(`${side > 1 || this.ctx.aiPlayers.length > 1 ? `${side} ` : ''}${note.text}${note.units ? ` [${note.units}]` : ''}`);
    const kind = (note as { act?: string }).act ?? (['attack', 'raid', 'special', 'expand'].includes(note.kind) ? note.kind : null);
    if (kind) this.act(kind, note.text, false);
  }

  private act(kind: string, text: string, isNoticed: boolean): void {
    this.acts[kind] = (this.acts[kind] ?? 0) + 1;
    const act = { kind, minute: this.minute, text };
    if (isNoticed) { if (!this.firsts.has(kind)) this.firsts.set(kind, act); this.notice(); } else this.underway.push(act);
  }

  /** Something of his is before the player's eyes: whatever set out in the last two minutes is it. */
  private notice(): void {
    if (this.busy[this.busy.length - 1] !== this.second) this.busy.push(this.second);
    for (const act of this.underway) if (this.minute - act.minute < 2.5 && !this.firsts.has(act.kind)) this.firsts.set(act.kind, { ...act, minute: this.minute });
    this.underway = [];
  }

  private sees(x: number, z: number): boolean { return this.ctx.combatSystem.sight.sees(0, x, z); }

  private isAbroad(at: { x: number; z: number }, owner: number): boolean {
    return this.buildings.every(b => b.owner !== owner || Math.hypot(b.x - at.x, b.z - at.z) > ABROAD)
      || this.buildings.some(b => b.owner === 0 && Math.hypot(b.x - at.x, b.z - at.z) < AT_HOME);
  }

  private buildings: { x: number; z: number; owner: number; name: string }[] = [];

  look(): void {
    const { ctx } = this, step = ctx.game.getTickCount(), world = ctx.game.getWorld();
    if (step % SECOND !== 0) return;
    const { unitTypeNames, buildingTypeNames } = ctx.typeRegistry;
    if (step % 125 === 0 || this.buildings.length === 0) {
      this.buildings = Array.from(buildingQuery(world)).filter(eid => Health.current[eid] > 0 && Owner.playerId[eid] < ctx.totalPlayers)
        .map(eid => ({ x: Position.x[eid], z: Position.z[eid], owner: Owner.playerId[eid], name: buildingTypeNames[BuildingType.id[eid]] }));
      for (let side = 1; side < ctx.totalPlayers; side++) this.yards = Math.max(this.yards, this.buildings.filter(b => b.owner === side && b.name.endsWith('ConYard')).length);
    }
    let his = 0, mine = 0, siege = 0;
    const { sight, fighters } = ctx.combatSystem;
    for (const eid of unitQuery(world)) {
      const owner = Owner.playerId[eid], x = Position.x[eid], z = Position.z[eid];
      if (Health.current[eid] <= 0 || x < 0 || owner >= ctx.totalPlayers) continue;
      const def = ctx.gameRules.units.get(unitTypeNames[UnitType.id[eid]])!, armed = !!def.turretAttach;
      if (armed) { if (owner === 0) mine += def.cost; else his += def.cost; }
      if (owner === 0 || hasComponent(world, Harvester, eid) || /Carryall|MCV/.test(def.name)) continue;
      if (this.buildings.some(b => b.owner === 0 && Math.hypot(b.x - x, b.z - z) < AT_HOME)) siege += def.cost;
      if (!sight.sees(0, x, z, fighters.onRock[eid] === 1) || !fighters.shownTo(eid, 0) || !this.isAbroad({ x, z }, owner)) continue;
      this.seen ??= this.minute;
      this.notice();
    }
    if (this.lastFight >= this.second - 1) this.fights.push(this.second);
    const five = Math.floor(step / (5 * MINUTE));
    this.siege[five] = Math.max(this.siege[five] ?? 0, siege);
    const money = Math.round(Array.from({ length: ctx.totalPlayers - 1 }, (_, i) => ctx.harvestSystem.getSolaris(i + 1)).reduce((a, b) => a + b, 0));
    this.bankSum += money;
    this.samples++;
    if (step % (5 * MINUTE) === 0 && step > 0) {
      const [own, ...others] = ctx.gameStats.creditsEarned;
      this.bank.push(money); this.army.push(his); this.mine.push(mine); this.earned[0].push(Math.round(own)); this.earned[1].push(Math.round(others.reduce((a, b) => a + b, 0)));
    }
  }

  private longest(seconds: number[]): { long: number; at: number; lulls: number } {
    let last = BEGINS * 60, long = 0, at = last, lulls = 0;
    for (const second of [...seconds.filter(s => s > last), this.second]) {
      if (second - last > long) { long = second - last; at = last; }
      if (second - last > 180) lulls++;
      last = second;
    }
    return { long: +(long / 60).toFixed(1), at: +(at / 60).toFixed(1), lulls };
  }

  sum(): Pulse {
    const quiet = this.longest(this.busy), still = this.longest([...this.busy, ...this.fights].sort((a, b) => a - b));
    return {
      quiet: quiet.long, quietAt: quiet.at, still: still.long, stillAt: still.at, lulls: quiet.lulls, seen: this.seen, shot: this.shot,
      firsts: [...this.firsts.values()].sort((a, b) => a.minute - b.minute), acts: this.acts, bank: this.bank, idle: Math.round(this.bankSum / Math.max(1, this.samples)),
      army: this.army, mine: this.mine, earned: this.earned, arms: this.arms, bought: this.bought, harvesters: this.lost.harvesters, buildings: this.lost.buildings, ruins: this.ruins, great: this.great, toll: Object.fromEntries(Object.entries(this.toll).map(([by, worth]) => [by, +worth.toFixed(1)])), yards: this.yards, siege: this.siege,
    };
  }
}

/** Somebody who plays well: the computer player of Hard leads side 0, without extra money, that of an older state or that of today. `orders`: how many he can give in a minute. */
export class Veteran {
  private player: AIPlayer;
  constructor(private ctx: GameContext, house: string, orders: number, isOld = true) {
    ctx.leaders.hand(0, false);
    const setup: AISetup = { player: 0, house, subhouse: ctx.house.subhouse?.prefix ?? '', strength: 'hard' };
    this.player = new (isOld ? OldPlayer as typeof AIPlayer : AIPlayer)(ctx, setup);
    const open = this.player as unknown as { skill: object };
    open.skill = { ...open.skill, bonus: 0, orders };
    const { x, z } = ctx.startPositions[0] ?? this.yard();
    this.player.setBasePosition(x, z);
    ctx.aiPlayers.push(this.player); // who places his buildings
  }

  private yard(): { x: number; z: number } {
    const eid = Array.from(buildingQuery(this.ctx.game.getWorld())).find(eid => Owner.playerId[eid] === 0) ?? Array.from(unitQuery(this.ctx.game.getWorld())).find(eid => Owner.playerId[eid] === 0)!;
    return { x: Position.x[eid], z: Position.z[eid] };
  }

  /** Before every step. */
  act(): void { this.player.update(this.ctx.game.getWorld(), 0.04); }
}
