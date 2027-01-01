/** What a mission script has set up beside its variables: cameras, the clock, names of objects, air raids. */
import type { GameContext } from '../../../core/GameContext';
import type { TokInterpreter } from './TokInterpreter';
import { ScriptCamera } from '../ScriptCamera';

/** The small picture stays for five seconds after the script lets go of it. */
const PICTURE_STAYS = 125;

export class ScriptState {
  /** Object handle -> number of its name in the object tips */
  readonly tips = new Map<number, number>();
  readonly camera = new ScriptCamera();
  readonly picture = new ScriptCamera();
  /** Side of an air raid -> handle of the building it goes for */
  readonly raids = new Map<number, number>();
  private pictureUntil: number | null = null;
  private pictureOpen = false;

  beforePass(ctx: GameContext, _script: TokInterpreter, tick: number): void {
    this.camera.update(ctx, ctx.scene);
    if (!this.pictureOpen) return;
    this.picture.update(ctx, ctx.pipRenderer);
    if (this.pictureUntil !== null && tick >= this.pictureUntil) {
      this.pictureOpen = false;
      this.pictureUntil = null;
      ctx.pipRenderer.release();
    }
  }

  /** Every call to the small picture opens it, or keeps it open. */
  openPicture(ctx: GameContext): ScriptCamera {
    this.pictureUntil = null;
    if (!this.pictureOpen) {
      this.pictureOpen = true;
      const { x, z } = ctx.scene.getCameraTarget();
      ctx.pipRenderer.snapTo(x, z);
      ctx.pipRenderer.setZoom(40);
      ctx.pipRenderer.show();
    }
    return this.picture;
  }

  releasePicture(tick: number, stays = PICTURE_STAYS): void {
    if (this.pictureOpen) this.pictureUntil = Math.min(this.pictureUntil ?? Infinity, tick + stays);
  }

  forget(handle: number): void {
    this.tips.delete(handle);
  }
}
