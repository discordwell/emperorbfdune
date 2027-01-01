/** Draws a loaded battle again, as far as the picture does not read it from the state by itself. Changes nothing of it. */
import type { GameContext } from '../core/GameContext';
import { poolRadius } from '../simulation/Hazards';
import { tileToWorld } from '../utils/MathUtils';

const SECOND = 25;
/** Ink vine on fire is gone so many times as fast (simulation/Hazards.ts). */
const BURNS_FASTER = 5;

export function showSaved(ctx: GameContext): void {
  const { terrain, crates, groundSplats, effectsManager: { finds } } = ctx;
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
