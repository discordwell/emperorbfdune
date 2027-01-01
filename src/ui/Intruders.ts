import type { GameContext } from '../core/GameContext';
import { Health, Owner, Position, buildingQuery, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { TILE_SIZE } from '../utils/MathUtils';

const PLAYER = 0;
/** From how far from a building somebody who comes for it is told. */
const NEAR = 20 * TILE_SIZE;

/** Warns once of each engineer or saboteur who is seen near the player's buildings, and keeps his place on the radar. */
export function watchIntruders(ctx: GameContext): void {
  const { combatSystem, selectionPanel, minimapRenderer, audioManager, game } = ctx, { fighters } = combatSystem;
  /** By entity id, with the serial of the one who was told of */
  const told = new Map<number, number>();

  const isSeen = (eid: number): boolean => fighters.shownTo(eid, PLAYER) && combatSystem.sight.sees(PLAYER, Position.x[eid], Position.z[eid], fighters.onRock[eid] === 1);
  const comesNear = (eid: number): boolean => buildingQuery(game.getWorld()).some(building => Owner.playerId[building] === PLAYER && Health.current[building] > 0
    && !fighters.of(building).building!.wall && fighters.gapTo(Position.x[eid], Position.z[eid], building) < NEAR);

  EventBus.on('game:tick', ({ tick, steps }) => {
    if (tick % 25 >= steps) return;
    const fresh: Record<'engineer' | 'saboteur', number[]> = { engineer: [], saboteur: [] };
    for (const eid of unitQuery(game.getWorld())) {
      if (!fighters.lives(eid) || !fighters.isFoe(PLAYER, eid)) continue;
      const unit = fighters.of(eid).unit!, trade = unit.engineer ? 'engineer' : unit.saboteur ? 'saboteur' : null;
      if (!trade || !isSeen(eid) || !comesNear(eid)) continue;
      minimapRenderer.flashPing(Position.x[eid], Position.z[eid], '#ff2222');
      if (told.get(eid) === fighters.serial[eid]) continue;
      told.set(eid, fighters.serial[eid]);
      fresh[trade].push(eid);
    }
    for (const [trade, eids] of Object.entries(fresh)) {
      if (eids.length === 0) continue;
      selectionPanel.addMessage(eids.length > 1 ? `${eids.length} enemy ${trade}s at your base` : `Enemy ${trade} at your base`, 'var(--bad)');
      ctx.pushGameEvent(Position.x[eids[0]], Position.z[eids[0]], 'intruder');
      audioManager.getDialogManager()?.trigger('baseUnderAttack');
    }
  });
}
