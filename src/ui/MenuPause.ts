/** The pause that comes and goes with the menu over a battle. */
import type { GameContext } from '../core/GameContext';
import { enemiesOf, plain } from './Sides';

/** Does a person lead one of the enemies? */
export const fightsPeople = (ctx: GameContext): boolean => enemiesOf(ctx).some(side => ctx.sides[side].person !== undefined);

/**
 * Alone the battle stands still as long as the menu is open. Among friends against the computer it is the same for all of
 * them: it stands still at once, all read who has paused, and anybody may go on. Against people the menu stops nothing.
 */
export class MenuPause {
  /** 'asked': whoever leads the battle of several people has not answered yet. */
  private mine: 'asked' | 'stands' | null = null;

  constructor(private readonly ctx: GameContext) {}

  get goesWithMenu(): boolean {
    const { together } = this.ctx;
    return !together || together.mySide !== null && !fightsPeople(this.ctx);
  }

  begin(): void {
    const { game, together } = this.ctx;
    if (!this.goesWithMenu || (together ? together.standing.paused !== 0 : game.isPaused())) return;
    if (together) together.pause(true); else game.pause();
    this.mine = together ? 'asked' : 'stands';
  }

  /** What was paused by something else, as by F9 or by a friend, stays so. */
  end(): void {
    const { game, together } = this.ctx, by = this.by();
    if (together) { if (this.mine && by === 'me') together.pause(false); } else if (this.mine && game.isPaused()) game.pause();
    this.mine = null;
  }

  /** Who has paused it now: 'me', the name of somebody else, or null while it runs. */
  by(): string | null {
    const { game, together } = this.ctx;
    if (!together) return game.isPaused() ? 'me' : null;
    const { paused } = together.standing;
    if (this.mine === 'asked' && paused === 0) return 'me';
    // Somebody else has gone on meanwhile
    if (this.mine) this.mine = paused === 0 ? null : 'stands';
    return paused === 0 ? null : paused === together.me ? 'me' : plain(together.nameOf(paused));
  }
}
