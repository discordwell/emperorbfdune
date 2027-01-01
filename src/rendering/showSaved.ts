/** Draws a loaded battle again, as far as the picture does not read it from the state by itself. Changes nothing of it. */
import type { GameContext } from '../core/GameContext';
import { Selectable } from '../core/ECS';
import { PLAYER, WATCHES } from '../core/Me';
import { poolRadius } from '../simulation/Hazards';
import { onlyWatches } from '../ui/Sides';
import { tileToWorld } from '../utils/MathUtils';
import { showBase } from './showBattle';

const SECOND = 25;
/** Ink vine on fire is gone so many times as fast (simulation/Hazards.ts). */
const BURNS_FASTER = 5;

/** `seat`: the side that sat where it was saved. `isFromOther`: it comes from somebody who fights the same battle, and where he looks and whom he has chosen is not ours. */
export function showSaved(ctx: GameContext, seat: number, isFromOther = false): void {
  const { terrain, crates, groundSplats, effectsManager: { finds } } = ctx;
  if (isFromOther) Selectable.selected.fill(0);
  if (seat !== PLAYER || WATCHES) takeSeat(ctx);
  else if (isFromOther) showBase(ctx);
  terrain.updateSpiceVisuals();
  for (const { id, x, z, type } of crates.lying()) finds.addCrate(id, x, z, type, true);
  for (const { x, z, type, ticksLeft } of groundSplats) finds.addStain(x, z, type, poolRadius(ctx, type), ticksLeft / SECOND / (type === 'burning' ? BURNS_FASTER : 1));
  for (const { tx, tz } of ctx.harvestSystem.spice.getMounds()) {
    const { x, z } = tileToWorld(tx, tz);
    finds.swell(x, z);
  }
  ctx.scene.updateCameraPosition();
  ctx.selectionManager.announce();
  ctx.pipRenderer.restorePicture();
  ctx.report.restorePicture();
  ctx.sidebar.refresh();
}

/** What another side had explored, seen and chosen is not ours. The rules know what ours has explored; its base is in the picture. */
function takeSeat(ctx: GameContext): void {
  const { fogOfWar, remembered, selectionManager, combatSystem: { sight } } = ctx;
  fogOfWar.learn((x, z) => sight.hasExplored(PLAYER, x, z));
  fogOfWar.setEnabled(!onlyWatches(ctx));
  remembered.clear();
  selectionManager.forgetAll();
  showBase(ctx);
}
