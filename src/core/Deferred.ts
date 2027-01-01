/** Work for a later step. It is data and no function, so that a save can write it down. */
import type { GameContext } from './GameContext';
import { removeEntity } from './ECS';

export type DeferredWork =
  /** The dead have lain there long enough */
  { kind: 'removeEntity'; eid: number };

export interface DeferredAction { tick: number; work: DeferredWork }

/** Does what is due. Work that turns up meanwhile waits for the next step. */
export function runDeferredActions(ctx: GameContext, tick: number): void {
  const { deferredActions } = ctx;
  if (!deferredActions.some(action => action.tick <= tick)) return;
  const due = deferredActions.filter(action => action.tick <= tick);
  deferredActions.splice(0, Infinity, ...deferredActions.filter(action => action.tick > tick));
  for (const { work } of due) run(ctx, work);
}

function run(ctx: GameContext, work: DeferredWork): void {
  switch (work.kind) {
    case 'removeEntity':
      ctx.processedDeaths.delete(work.eid);
      removeEntity(ctx.game.getWorld(), work.eid);
      break;
  }
}
