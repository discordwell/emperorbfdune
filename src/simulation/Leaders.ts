/** Who leads each side at this moment, a person or the computer. Where several people play a side can change hands. */
import type { GameContext } from '../core/GameContext';
import type { SideOrder } from './Commands';
import type { AIPlayer } from '../ai/AIPlayer';
import { EventBus } from '../core/EventBus';
import { raiseBuilding } from './Arrivals';

export class Leaders {
  constructor(private readonly byPerson: boolean[]) {}

  /** Places his buildings himself, and is asked where units cannot decide alone. */
  isPerson(side: number): boolean { return this.byPerson[side] === true; }

  hand(side: number, toPerson: boolean): void { this.byPerson[side] = toPerson; }
}

/** The computer that leads this side or could. In a battle of one person his side has none. */
export const computerOf = (ctx: GameContext, side: number): AIPlayer | undefined => ctx.aiPlayers.find(({ playerId }) => playerId === side);

/** The same, but only while no person leads the side. */
export const leadingComputer = (ctx: GameContext, side: number): AIPlayer | undefined => ctx.leaders.isPerson(side) ? undefined : computerOf(ctx, side);

type OfType<K> = Extract<SideOrder, { type: K }>;
const RULES: { [K in SideOrder['type']]: (ctx: GameContext, side: number, order: OfType<K>) => void } = {
  computerLeads: (ctx, side) => {
    const computer = computerOf(ctx, side);
    if (!computer || !ctx.leaders.isPerson(side)) return;
    ctx.leaders.hand(side, false);
    ctx.productionSystem.stopRepeating(side);
    // What he had paid for and not placed yet
    for (const name of ctx.finishedBuildings[side]?.splice(0) ?? []) {
      const def = ctx.gameRules.buildings.get(name)!, at = computer.getNextBuildingPlacement(name, def);
      if (at) raiseBuilding(ctx, def, side, at);
      else ctx.harvestSystem.addSolaris(side, ctx.productionSystem.getAdjustedCost(side, name, true));
    }
    EventBus.emit('side:led', { side, byPerson: false });
  },
  personLeads: (ctx, side) => {
    const computer = computerOf(ctx, side);
    if (!computer || ctx.leaders.isPerson(side)) return;
    ctx.leaders.hand(side, true);
    computer.letGo();
    EventBus.emit('side:led', { side, byPerson: true });
  },
  giveUp: (ctx, side) => { if (ctx.mission) ctx.mission.end.lose(ctx); else ctx.victorySystem.giveUp(side); },
  retreat: (ctx, side) => { const { mission } = ctx; if (mission && !mission.end.decided) mission.retreat.start(ctx, side, mission.battle); },
  hurry: ctx => { if (ctx.mission?.teacher) ctx.mission.teacher.skip(); else EventBus.emit('scene:hurried', {}); },
  gift: (ctx, side, { to, money }) => {
    const { harvestSystem, diplomacy, totalPlayers } = ctx, sum = Math.min(Math.floor(money), Math.floor(harvestSystem.getSolaris(side)));
    if (!(sum > 0) || to === side || !(to >= 0 && to < totalPlayers) || !diplomacy.isFriend(side, to) || !harvestSystem.spendSolaris(side, sum)) return;
    harvestSystem.addSolaris(to, sum);
    EventBus.emit('side:gift', { from: side, to, money: sum });
  },
};

export const isSideOrder = (order: { type: string }): order is SideOrder => order.type in RULES;

export function carryOutSideOrder(ctx: GameContext, side: number, order: SideOrder): void {
  (RULES[order.type] as (ctx: GameContext, side: number, order: SideOrder) => void)(ctx, side, order);
}
