import type { GameContext } from '../core/GameContext';
import { getShortName } from '../config/DisplayNames';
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
  /** The player's building that is nearest to him. */
  const goalOf = (eid: number): number | null => {
    let goal: number | null = null, least = NEAR;
    for (const building of buildingQuery(game.getWorld())) {
      if (Owner.playerId[building] !== PLAYER || Health.current[building] <= 0 || fighters.of(building).building!.wall) continue;
      const gap = fighters.gapTo(Position.x[eid], Position.z[eid], building);
      if (gap < least) { least = gap; goal = building; }
    }
    return goal;
  };

  EventBus.on('game:tick', ({ tick, steps }) => {
    if (tick % 25 >= steps) return;
    const fresh: Record<'engineer' | 'saboteur', { eid: number; goal: number }[]> = { engineer: [], saboteur: [] };
    for (const eid of unitQuery(game.getWorld())) {
      if (!fighters.lives(eid) || !fighters.isFoe(PLAYER, eid)) continue;
      const unit = fighters.of(eid).unit!, trade = unit.engineer ? 'engineer' : unit.saboteur ? 'saboteur' : null;
      const goal = trade && isSeen(eid) ? goalOf(eid) : null;
      if (!trade || goal === null) continue;
      minimapRenderer.flashPing(Position.x[eid], Position.z[eid], '#ff2222');
      if (told.get(eid) === fighters.serial[eid]) continue;
      told.set(eid, fighters.serial[eid]);
      fresh[trade].push({ eid, goal });
    }
    for (const [trade, comers] of Object.entries(fresh)) {
      if (comers.length === 0) continue;
      const [{ eid: first, goal }] = comers, who = comers.length > 1 ? `${comers.length} enemy ${trade}s` : `Enemy ${trade}`;
      // A press leads to where he is by then: he takes the whole building, and two players overlooked him
      const go = (): void => { const one = comers.find(({ eid }) => fighters.lives(eid)); if (one) ctx.scene.panTo(Position.x[one.eid], Position.z[one.eid]); };
      selectionPanel.feed.tell({ text: `${who} near your ${getShortName(fighters.of(goal).name)}`, weight: 'loss', go });
      ctx.pushGameEvent(Position.x[first], Position.z[first], 'intruder');
      audioManager.getDialogManager()?.trigger('baseUnderAttack');
    }
  });
}
