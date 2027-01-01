import type { GameContext } from './GameContext';
import type { RecordedOrder } from './Orders';
import type { BattleSetup } from './Session';

/** A game that can be played again: how it was set up, every order of a person, and a check number for each second. */
export interface Replay {
  setup: BattleSetup;
  steps: number;
  orders: RecordedOrder[];
  checks: [step: number, hash: number][];
}

/** Also for a loaded game: it goes on as if it had never been saved, and the save keeps its orders and checks. */
export function replayOf(ctx: GameContext): Replay {
  return { setup: ctx.setup, steps: ctx.game.getTickCount(), orders: ctx.orders.record, checks: ctx.checks };
}
