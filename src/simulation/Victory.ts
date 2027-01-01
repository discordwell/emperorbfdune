/** When a skirmish is over, and the numbers of every player. Battles of the campaign end by their own rules, see campaign/BattleEnd.ts. */
import { BuildingType, Health, Owner, UnitType, buildingQuery, unitQuery, type World } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import type { TypeRegistry } from '../core/TypeRegistry';
import type { GameRules } from '../config/RulesParser';
import { PLAYER } from './Diplomacy';

/** Either nothing of a side is left, or no construction yard. */
export type VictoryCondition = 'annihilate' | 'conyard';
export type GameOutcome = 'playing' | 'victory' | 'defeat';

/** Steps before the first look: a battle first has to begin. */
const GRACE = 250;
const LOOK_EVERY = 50;

export class VictorySystem {
  private outcome: GameOutcome = 'playing';
  private ticks = 0;
  private enabled = true;

  constructor(private rules: GameRules, private types: TypeRegistry, private condition: VictoryCondition = 'annihilate') {}

  /** Who only watches, or fights in the campaign, neither wins nor loses here. */
  setEnabled(enabled: boolean): void { this.enabled = enabled; }

  getOutcome(): GameOutcome { return this.outcome; }

  update(world: World): void {
    if (this.outcome !== 'playing' || !this.enabled) return;
    this.ticks++;
    if (this.ticks < GRACE || this.ticks % LOOK_EVERY !== 0) return;
    const alive = this.whoIsLeft(world);
    if (!alive.has(PLAYER)) this.decide('defeat');
    else if (alive.size === 1) this.decide('victory');
  }

  /** The player gives up. */
  giveUp(): void { this.decide('defeat', true); }
  /** For tests and tools */
  win(): void { this.decide('victory', true); }

  /** Does a building or unit keep its owner in the battle? Windtraps, walls, what stands about on a map, harvesters and aircraft do not. */
  counts(name: string): boolean {
    if (this.condition === 'conyard') return name.includes('ConYard');
    const building = this.rules.buildings.get(name);
    if (building) return !building.excludeFromSkirmishLose && !building.wall && building.house !== 'Incidental';
    return !this.rules.units.get(name)?.excludeFromSkirmishLose;
  }

  /** What a side must lose before it is beaten */
  remainsOf(world: World, side: number): { buildings: number[]; units: number[] } {
    const { buildingTypeNames, unitTypeNames } = this.types, isLeft = (eid: number): boolean => Owner.playerId[eid] === side && Health.current[eid] > 0;
    return {
      buildings: buildingQuery(world).filter(eid => isLeft(eid) && this.counts(buildingTypeNames[BuildingType.id[eid]] ?? '')),
      units: unitQuery(world).filter(eid => isLeft(eid) && this.counts(unitTypeNames[UnitType.id[eid]] ?? '')),
    };
  }

  private whoIsLeft(world: World): Set<number> {
    const sides = new Set([...buildingQuery(world), ...unitQuery(world)].map(eid => Owner.playerId[eid]));
    return new Set([...sides].filter(side => { const { buildings, units } = this.remainsOf(world, side); return buildings.length + units.length > 0; }));
  }

  private decide(outcome: 'victory' | 'defeat', isForced = false): void {
    if (this.outcome !== 'playing') return;
    this.outcome = outcome;
    EventBus.emit('game:decided', { won: outcome === 'victory', isForced });
  }
}

/** What every player built, lost, earned and did */
export class GameStats {
  readonly unitsBuilt: number[];
  readonly unitsLost: number[];
  readonly buildingsBuilt: number[];
  readonly buildingsLost: number[];
  readonly creditsEarned: number[];
  readonly creditsSpent: number[];
  readonly damageDealt: number[];
  /** For each player, at the steps in `timestamps` */
  readonly creditHistory: number[][];
  readonly unitCountHistory: number[][];
  readonly timestamps: number[] = [];
  /** Losses of everybody who was the person's enemy, also of garrisons and sides of mission scripts */
  readonly enemiesLost = { units: 0, buildings: 0 };

  constructor(private readonly playerCount = 2) {
    const zeros = (): number[] => new Array(playerCount).fill(0), lists = (): number[][] => Array.from({ length: playerCount }, () => []);
    this.unitsBuilt = zeros();
    this.unitsLost = zeros();
    this.buildingsBuilt = zeros();
    this.buildingsLost = zeros();
    this.creditsEarned = zeros();
    this.creditsSpent = zeros();
    this.damageDealt = zeros();
    this.creditHistory = lists();
    this.unitCountHistory = lists();
  }

  recordUnitBuilt(owner: number): void { if (owner < this.playerCount) this.unitsBuilt[owner]++; }
  recordUnitLost(owner: number): void { if (owner < this.playerCount) this.unitsLost[owner]++; }
  recordBuildingBuilt(owner: number): void { if (owner < this.playerCount) this.buildingsBuilt[owner]++; }
  recordBuildingLost(owner: number): void { if (owner < this.playerCount) this.buildingsLost[owner]++; }
  recordCreditsEarned(owner: number, amount: number): void { if (owner < this.playerCount) this.creditsEarned[owner] += amount; }
  recordCreditsSpent(owner: number, amount: number): void { if (owner < this.playerCount) this.creditsSpent[owner] += amount; }
  recordDamage(owner: number, amount: number): void { if (owner < this.playerCount) this.damageDealt[owner] += amount; }

  /** Now and then, for the curves of the result */
  sample(tick: number, credits: number[], unitCounts: number[]): void {
    this.timestamps.push(tick);
    for (let i = 0; i < this.playerCount; i++) {
      this.creditHistory[i].push(credits[i] ?? 0);
      this.unitCountHistory[i].push(unitCounts[i] ?? 0);
    }
  }
}
