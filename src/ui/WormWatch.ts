import type { GameContext } from '../core/GameContext';
import { Owner, Position, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { getShortName } from '../config/DisplayNames';
import { PLAYER } from '../simulation/Diplomacy';
import { hunts, type Worm } from '../simulation/SandwormSystem';
import { TILE_SIZE } from '../utils/MathUtils';
import type { SayWhere } from './tellBattle';

/** From here on a worm concerns the player's units, in world units */
const NEAR = 20 * TILE_SIZE;
/** Steps before it is said again whom a worm is after, and when it has turned to another one */
const AGAIN = 375, CHANGED = 75;

/** Says where a worm comes and whom it is after, as long as it hunts. Its ring is in rendering/battle/Worms.ts and on the radar. */
export function watchWorms(ctx: GameContext, sayWhere: SayWhere): void {
  const { sandwormSystem, selectionPanel, minimapRenderer, commands } = ctx;
  /** When it was told of each worm last, and after whom it was then */
  const told = new Map<Worm, { tick: number; prey: number }>();
  let taught = false;

  /** The player's unit that it is after, or -1 */
  const preyOf = (worm: Worm): number => worm.target >= 0 && Owner.playerId[worm.target] === PLAYER && isNear(worm, worm.target) ? worm.target : -1;
  const isNear = (worm: Worm, eid: number): boolean => Math.hypot(Position.x[eid] - worm.x, Position.z[eid] - worm.z) < NEAR;
  const tell = (worm: Worm, tick: number): void => {
    const last = told.get(worm), isNew = last === undefined, prey = preyOf(worm), def = prey >= 0 ? commands.unitDef(prey) : null;
    if (last && (prey < 0 || tick - last.tick < (prey === last.prey ? AGAIN : last.prey < 0 ? 0 : CHANGED))) return;
    told.set(worm, { tick, prey });
    const concerns = prey >= 0 || unitQuery(ctx.game.getWorld()).some(eid => Owner.playerId[eid] === PLAYER && isNear(worm, eid));
    sayWhere(def ? `${isNew ? 'Worm sign: it is' : 'The worm is'} after your ${getShortName(def.name)}` : `Worm sign${concerns ? ' near your units' : ''}`, worm, { weight: 'warning', sign: 'worm', key: 'worm sign', advice: def ? `${def.infantry ? 'Send him' : 'Drive it'} to rock` : '' });
    if (!taught && concerns) {
      taught = true;
      selectionPanel.addMessage('Worms eat what is on sand. Rock is safe', 'var(--warn)');
    }
    minimapRenderer.flashPing(worm.x, worm.z, '#ffc65a');
    ctx.pushGameEvent(worm.x, worm.z, 'worm');
  };

  EventBus.on('game:tick', ({ tick }) => {
    const hunting = sandwormSystem.getWorms().filter(hunts);
    for (const worm of hunting) tell(worm, tick);
    for (const worm of told.keys()) if (!hunting.includes(worm)) told.delete(worm);
  });
}
