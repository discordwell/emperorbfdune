/** A campaign battle while it runs: reinforcements, retreat and its end. */
import type { GameContext } from '../core/GameContext';
import type { BattleResult, CampaignBattle } from './Battle';
import { Barrels } from './Barrels';
import { BattleEnd } from './BattleEnd';
import { Reinforcements } from './Reinforcements';
import { Retreat } from './Retreat';
import { Squad } from './Squad';
import { ComputerSide } from './ComputerSide';
import { Teacher } from './Teacher';
import { FirstMission } from './FirstMission';
import { isLesson } from './Lesson';
import { MissionGoals } from './goals/MissionGoals';
import { secondTaskOf } from './goals/SecondTasks';
import { tellInTime } from './MissionHelp';
import { NoWayBack } from './NoWayBack';
import { termsOf } from '../ai/Skill';
import { ENEMY, PLAYER } from '../simulation/Diplomacy';
import { standingBuildings } from '../core/CampaignSpawn';
import { Health, Owner, UnitType, buildingQuery, unitQuery } from '../core/ECS';

export class CampaignMission {
  readonly reinforcements: Reinforcements;
  readonly retreat = new Retreat();
  readonly computer: ComputerSide;
  /** Only in the first mission of a campaign */
  readonly first: FirstMission | null;
  /** Only in the lesson */
  readonly teacher: Teacher | null;
  /** Only on the Heighliner of the Harkonnen */
  readonly squad: Squad | null;
  private readonly barrels = new Barrels();
  private readonly noWayBack: NoWayBack;
  readonly end: BattleEnd;
  readonly goals: MissionGoals;
  /** The winner's buildings are counted before the loser's burn down */
  private result: BattleResult | null = null;
  /** Kinds of units the player has had here */
  private commanded = new Set<string>();

  constructor(readonly battle: CampaignBattle) {
    this.reinforcements = new Reinforcements(battle);
    this.end = new BattleEnd(battle);
    this.goals = new MissionGoals(battle);
    this.computer = new ComputerSide(battle);
    this.first = FirstMission.of(battle);
    this.teacher = isLesson(battle) ? new Teacher() : null;
    this.squad = Squad.of(battle);
    this.noWayBack = new NoWayBack(battle);
  }

  /** Every tick, after the script. Returns the result once, when it is to be shown. */
  update(ctx: GameContext, tick: number): BattleResult | null {
    const over = this.end.decided !== null;
    if (!over) {
      this.goals.update(ctx, tick);
      if (tick % 25 === 0) {
        this.mendPlayer(ctx);
        for (const eid of unitQuery(ctx.game.getWorld())) if (Owner.playerId[eid] === PLAYER) this.commanded.add(ctx.typeRegistry.unitTypeNames[UnitType.id[eid]] ?? '');
      }
      this.reinforcements.update(ctx, tick);
      this.first?.update(ctx, tick);
      this.teacher?.update(ctx, tick);
      this.noWayBack.update(ctx, tick);
      this.barrels.update(ctx, tick);
      tellInTime(ctx, this.battle.script, tick);
      this.computer.update(ctx, tick);
      const ended = this.retreat.update(ctx);
      if (ended) this.end.onRetreat(ctx, ended.side, ended.success);
    }
    const show = this.end.update(ctx);
    if (this.end.decided && !this.result) {
      this.result = this.take(ctx);
      this.goals.finish(this.result.won, this.result.objectiveMet);
      // Some seconds pass before the page comes, and whoever plays without sound saw nothing but a tick in the list
      ctx.report.setClock(isLesson(this.battle) ? null : this.result.won ? 'Victory' : this.result.retreated ? null : 'Defeat');
    }
    return show ? this.result : null;
  }

  /** The player's buildings, and in the story his units, mend by themselves where the difficulty says so. */
  private mendPlayer(ctx: GameContext): void {
    const { selfRepair, storyHealing } = termsOf(ctx);
    const mend = (query: number[], perMinute: number) => {
      if (perMinute === 0) return;
      for (const eid of query) {
        // A script may have given more than the usual health: nothing is taken away
        if (Owner.playerId[eid] !== PLAYER || Health.current[eid] <= 0 || Health.current[eid] >= Health.max[eid]) continue;
        Health.current[eid] = Math.min(Health.max[eid], Health.current[eid] + Health.max[eid] * perMinute / 60);
      }
    };
    mend(buildingQuery(ctx.game.getWorld()), selfRepair);
    if (this.battle.special) mend(unitQuery(ctx.game.getWorld()), storyHealing);
  }

  private take(ctx: GameContext): BattleResult {
    const { battle, end } = this;
    const won = end.decided === 'won';
    const { gameStats: stats } = ctx;
    return {
      won,
      objectiveMet: end.objectiveMet,
      task: secondTaskOf(battle.script)?.text,
      retreated: end.playerRetreated,
      why: end.why ?? undefined,
      buildings: battle.territory === null ? []
        : won ? standingBuildings(ctx, PLAYER, battle.player.house)
        : battle.enemy ? standingBuildings(ctx, ENEMY, battle.enemy.house) : [],
      minutes: ctx.game.getTickCount() / 1500,
      commanded: [...this.commanded],
      score: {
        unitsKilled: stats.enemiesLost.units, unitsLost: stats.unitsLost[PLAYER] ?? 0,
        buildingsKilled: stats.enemiesLost.buildings, buildingsLost: stats.buildingsLost[PLAYER] ?? 0,
        spiceHarvested: Math.round(stats.creditsEarned[PLAYER] ?? 0), built: stats.unitsBuilt[PLAYER] ?? 0,
      },
    };
  }
}
