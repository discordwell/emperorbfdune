import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import { getShortName } from '../config/DisplayNames';
import { Health, Owner, Position, buildingQuery, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { TILE_SIZE } from '../utils/MathUtils';

/** So near to a building he has come for it. From farther off he is told of when he comes nearer by so much a second. */
const NEAR = 20 * TILE_SIZE, FAR = 45 * TILE_SIZE, COMES = TILE_SIZE;

interface Comer { eid: number; goal: number; isNear: boolean }

/** Warns of each engineer or saboteur who comes for the player's buildings as soon as somebody sees him, again when he is close, and keeps his place on the radar. */
export function watchIntruders(ctx: GameContext): void {
  const { combatSystem, selectionPanel, minimapRenderer, audioManager, game } = ctx, { fighters } = combatSystem;
  /** By entity id: which one that was, how far from a building he was seen last, and what was told of him */
  const known = new Map<number, { serial: number; gap: number; told: 'nothing' | 'comes' | 'near' }>();

  const isSeen = (eid: number): boolean => fighters.shownTo(eid, PLAYER) && combatSystem.sight.sees(PLAYER, Position.x[eid], Position.z[eid], fighters.onRock[eid] === 1);
  /** The player's building that is nearest to him. */
  const goalOf = (eid: number): { goal: number; gap: number } => {
    let goal = -1, least = FAR;
    for (const building of buildingQuery(game.getWorld())) {
      if (Owner.playerId[building] !== PLAYER || Health.current[building] <= 0 || fighters.of(building).building!.wall) continue;
      // Scenery of a mission that counts as his: "Enemy engineer on the way to your Gallows"
      if (fighters.of(building).building!.house === 'Incidental' && !ctx.mission?.goals.marks.some(({ target }) => target === building)) continue;
      const gap = fighters.gapTo(Position.x[eid], Position.z[eid], building);
      if (gap < least) { least = gap; goal = building; }
    }
    return { goal, gap: least };
  };

  EventBus.on('game:tick', ({ tick, steps }) => {
    if (tick % 25 >= steps) return;
    const fresh: Record<'engineer' | 'saboteur', Comer[]> = { engineer: [], saboteur: [] };
    for (const eid of unitQuery(game.getWorld())) {
      if (!fighters.lives(eid) || !fighters.isFoe(PLAYER, eid)) continue;
      const unit = fighters.of(eid).unit!, trade = unit.engineer ? 'engineer' : unit.saboteur ? 'saboteur' : null;
      if (!trade || !isSeen(eid)) continue;
      const { goal, gap } = goalOf(eid), serial = fighters.serial[eid], before = known.get(eid)?.serial === serial ? known.get(eid)! : null;
      const isNear = gap < NEAR, told = before?.told ?? 'nothing', comes = before !== null && before.gap - gap >= COMES;
      const isNews = goal >= 0 && (isNear ? told !== 'near' : told === 'nothing' && comes);
      known.set(eid, { serial, gap, told: isNews ? isNear ? 'near' : 'comes' : told });
      if (isNear || told !== 'nothing') minimapRenderer.flashPing(Position.x[eid], Position.z[eid], '#ff2222');
      if (isNews) fresh[trade].push({ eid, goal, isNear });
    }
    for (const [trade, all] of Object.entries(fresh)) for (const isNear of [true, false]) {
      const comers = all.filter((comer) => comer.isNear === isNear);
      if (comers.length === 0) continue;
      const [{ eid: first, goal }] = comers, who = comers.length > 1 ? `${comers.length} enemy ${trade}s` : `Enemy ${trade}`;
      // A press leads to where he is by then: he takes the whole building, and two players overlooked him
      const go = (): void => { const one = comers.find(({ eid }) => fighters.lives(eid)); if (one) ctx.scene.panTo(Position.x[one.eid], Position.z[one.eid]); };
      selectionPanel.feed.tell({ text: `${who} ${isNear ? 'near' : 'on the way to'} your ${getShortName(fighters.of(goal).name)}`, weight: 'loss', go });
      ctx.pushGameEvent(Position.x[first], Position.z[first], 'intruder');
      audioManager.getDialogManager()?.trigger('baseUnderAttack');
    }
  });
}
