/**
 * Troops that arrive during a battle, by the original's clocks: each own
 * territory that touches the battlefield sends its own column, the first one
 * after about four minutes, then every four and a half. Both sides get them.
 */
import type { GameContext } from '../core/GameContext';
import type { BattleSide, CampaignBattle } from './Battle';
import { ENEMY, PLAYER } from '../simulation/Diplomacy';
import { place, unitsWorth } from '../core/CampaignSpawn';
import { MINUTE, termsOf } from '../ai/Skill';
import { GameConstants } from '../utils/Constants';
import { simRng } from '../utils/DeterministicRNG';
import { entranceNear, sidePosition } from './scripting/tok/ScriptPlaces';

interface Column {
  from: number;
  due: number;
  period: number;
}

interface SideReinforcements {
  columns: Column[];
  /** The side's very first column is worth more than all later ones */
  value: number;
  /** Mission scripts can make them stronger or weaker */
  percent: number;
}

export class Reinforcements {
  private sides: SideReinforcements[] = [];

  constructor(private battle: CampaignBattle) {
    const warning = GameConstants.TICKS_BEFORE_REINFORCEMENTS_MESSAGE;
    for (const side of [battle.player, battle.enemy]) {
      this.sides.push({
        value: GameConstants.UNIT_VALUE_INITIAL_REINFORCEMENTS,
        percent: 100,
        columns: battle.special || !side ? [] : side.adjacent.map(from => ({
          from,
          due: 5250 + simRng.int(0, 1499) + warning,
          period: GameConstants.TICKS_BETWEEN_REINFORCEMENTS + simRng.int(0, GameConstants.TICKS_BETWEEN_REINFORCEMENTS_VARIATION - 1),
        })),
      });
    }
  }

  setPercent(side: number, percent: number): void {
    if (this.sides[side]) this.sides[side].percent = percent;
  }

  /** The next column of the player: from where, and in how many ticks. */
  next(tick: number): { from: number; ticks: number } | null {
    const first = [...(this.sides[PLAYER]?.columns ?? [])].sort((a, b) => a.due - b.due)[0];
    return first ? { from: first.from, ticks: first.due - tick } : null;
  }

  update(ctx: GameContext, tick: number): void {
    for (const id of [PLAYER, ENEMY]) {
      const side = id === PLAYER ? this.battle.player : this.battle.enemy;
      if (!side || ctx.mission?.retreat.isRetreating(id)) continue;
      if (id === PLAYER && this.sides[id].columns.length > 0 && tick >= termsOf(ctx).longBattle.dryAtMinute * MINUTE) {
        this.sides[id].columns = [];
        ctx.report.say({ key: '', text: 'Mentat : The neighbouring territories have no more troops to send. End this battle with what you have.', silent: true });
      }
      for (const column of this.sides[id].columns) {
        if (id === PLAYER && tick === column.due - GameConstants.TICKS_BEFORE_REINFORCEMENTS_MESSAGE) ctx.report.reinforcements(column.from, 'approaching');
        if (tick < column.due) continue;
        this.arrive(ctx, id, side);
        if (id === PLAYER) ctx.report.reinforcements(column.from, 'arrived');
        column.due += column.period + simRng.int(0, 99);
        this.sides[id].value = GameConstants.UNIT_VALUE_SUBSEQUENT_REINFORCEMENTS;
      }
    }
  }

  private arrive(ctx: GameContext, id: number, side: BattleSide): void {
    const attacks = (id === PLAYER) === this.battle.playerAttacks;
    const start = ctx.startPositions[id];
    const door = attacks ? start : entranceNear(ctx, start);
    const home = sidePosition(ctx, id);
    const { value } = this.sides[id];
    const { reinforcements, longBattle: { fromMinute, dryAtMinute } } = termsOf(ctx), late = Math.max(0, ctx.game.getTickCount() / MINUTE - fromMinute);
    const share = id === PLAYER ? reinforcements.player * (1 - late / (dryAtMinute - fromMinute)) : reinforcements.computer * (1 + late / 6);
    const percent = this.sides[id].percent * share / 100;
    if (id === ENEMY && ctx.mission?.computer.bringsYard(ctx)) place(ctx, id, 'MCV', door);
    const eids = unitsWorth(ctx, side, Math.round(value * percent / 100)).map(name => place(ctx, id, name, door)).filter(eid => eid >= 0);
    ctx.commands.execute({ type: 'move', eids, ...home });
  }
}
