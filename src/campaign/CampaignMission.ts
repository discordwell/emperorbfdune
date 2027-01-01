/** A campaign battle while it runs: reinforcements, retreat and its end. */
import type { GameContext } from '../core/GameContext';
import type { BattleResult, CampaignBattle } from './Battle';
import { BattleEnd } from './BattleEnd';
import { Reinforcements } from './Reinforcements';
import { Retreat } from './Retreat';
import { ComputerSide } from './ComputerSide';
import { Garrison } from './Garrison';
import { termsOf } from '../ai/Skill';
import { ENEMY, PLAYER } from '../simulation/Diplomacy';
import { standingBuildings } from '../core/CampaignSpawn';
import { Health, Owner, buildingQuery, unitQuery } from '../core/ECS';

export class CampaignMission {
  readonly reinforcements: Reinforcements;
  readonly retreat = new Retreat();
  readonly computer: ComputerSide;
  readonly garrison: Garrison;
  readonly end: BattleEnd;
  /** The winner's buildings are counted before the loser's burn down */
  private result: BattleResult | null = null;

  constructor(readonly battle: CampaignBattle) {
    this.reinforcements = new Reinforcements(battle);
    this.end = new BattleEnd(battle);
    this.computer = new ComputerSide(battle);
    this.garrison = new Garrison(battle);
  }

  /** Every tick, after the script. Returns the result once, when it is to be shown. */
  update(ctx: GameContext, tick: number): BattleResult | null {
    const over = this.end.decided !== null;
    if (!over) {
      if (tick % 25 === 0) this.mendPlayer(ctx);
      this.reinforcements.update(ctx, tick);
      this.garrison.update(ctx, tick);
      const ended = this.retreat.update(ctx);
      if (ended) this.end.onRetreat(ctx, ended.side, ended.success);
    }
    const show = this.end.update(ctx);
    if (this.end.decided && !this.result) this.result = this.take(ctx);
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
      retreated: end.playerRetreated,
      buildings: battle.territory === null ? []
        : won ? standingBuildings(ctx, PLAYER, battle.player.house)
        : battle.enemy ? standingBuildings(ctx, ENEMY, battle.enemy.house) : [],
      minutes: ctx.game.getTickCount() / 1500,
      score: {
        unitsKilled: stats.enemiesLost.units, unitsLost: stats.unitsLost[PLAYER] ?? 0,
        buildingsKilled: stats.enemiesLost.buildings, buildingsLost: stats.buildingsLost[PLAYER] ?? 0,
        spiceHarvested: Math.round(stats.creditsEarned[PLAYER] ?? 0), built: stats.unitsBuilt[PLAYER] ?? 0,
      },
    };
  }
}
