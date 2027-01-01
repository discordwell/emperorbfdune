import type { GameContext } from '../core/GameContext';
import { Owner, Position, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { getShortName } from '../config/DisplayNames';
import { PLAYER } from '../simulation/Diplomacy';
import { hunts, type Worm } from '../simulation/SandwormSystem';
import { TILE_SIZE } from '../utils/MathUtils';
import type { Message } from './MessageFeed';
import type { Place } from './Places';

/** From here on a worm concerns the player's units, in world units */
const NEAR = 20 * TILE_SIZE;
/** Steps before it is said again whom a worm is after */
const AGAIN = 375;

/** Says where a worm comes and whom it is after, as long as it hunts. Its ring is in rendering/battle/Worms.ts and on the radar. */
export function watchWorms(ctx: GameContext, sayWhere: (what: string, at: Place, message: Omit<Message, 'text'>) => void): void {
  const { sandwormSystem, selectionPanel, minimapRenderer, commands } = ctx;
  const told = new Map<Worm, number>();
  let taught = false;

  const isNear = (worm: Worm, eid: number): boolean => Math.hypot(Position.x[eid] - worm.x, Position.z[eid] - worm.z) < NEAR;
  const tell = (worm: Worm, tick: number): void => {
    const last = told.get(worm), isNew = last === undefined;
    const prey = worm.target >= 0 && Owner.playerId[worm.target] === PLAYER && isNear(worm, worm.target) ? getShortName(commands.unitDef(worm.target)?.name ?? '') : null;
    if (!isNew && (!prey || tick - last < AGAIN)) return;
    told.set(worm, tick);
    const concerns = prey !== null || unitQuery(ctx.game.getWorld()).some(eid => Owner.playerId[eid] === PLAYER && isNear(worm, eid));
    sayWhere(prey ? `${isNew ? 'Worm sign near' : 'The worm is after'} your ${prey}` : `Worm sign${concerns ? ' near your units' : ''}`, worm, { weight: 'warning', sign: 'worm', key: 'worm sign' });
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
