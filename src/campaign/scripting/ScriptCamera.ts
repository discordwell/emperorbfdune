/** Camera moves of mission scripts, for the main view and for the small picture beside it. */
import type { GameContext } from '../../core/GameContext';
import { USUAL_DISTANCE } from '../../utils/MathUtils';
import { placeOf } from './tok/ScriptPlaces';

interface Rig {
  snapTo(x: number, z: number): void;
  getCameraTarget(): { x: number; z: number };
  setZoom(distance: number): void;
  getZoom(): number;
  setRotation(angle: number): void;
  getCameraRotation(): number;
  /** Of the large picture: the opening of a battle gives way to the script. */
  endSwoop?(): void;
}

interface View { x: number; z: number; zoom: number; angle: number }
interface Glide { from: View; to: View; ticks: number; done: number }

export class ScriptCamera {
  private glide: Glide | null = null;
  /** Radians per tick */
  private spin = 0;
  private tracked = -1;
  private stored: View | null = null;

  private view(rig: Rig): View {
    rig.endSwoop?.();
    const { x, z } = rig.getCameraTarget();
    return { x, z, zoom: rig.getZoom(), angle: rig.getCameraRotation() };
  }

  lookAt(rig: Rig, x: number, z: number): void {
    this.glide = null;
    this.spin = 0;
    this.tracked = -1;
    rig.endSwoop?.();
    rig.snapTo(x, z);
    rig.setZoom(USUAL_DISTANCE);
  }

  panTo(rig: Rig, x: number, z: number, ticks: number): void {
    this.tracked = -1;
    const from = this.view(rig);
    this.glide = { from, to: { ...from, x, z }, ticks: Math.max(1, ticks), done: 0 };
  }

  /** `percent`: 0 is farthest away, 100 closest. */
  zoomTo(rig: Rig, percent: number, ticks: number): void {
    const from = this.view(rig);
    const zoom = USUAL_DISTANCE / (0.5 + 0.75 * percent / 100);
    this.glide = { from, to: { ...(this.glide?.to ?? from), zoom }, ticks: Math.max(1, ticks), done: 0 };
  }

  rotate(degreesPerTick: number, direction: number): void {
    this.spin = degreesPerTick * (Math.PI / 180) * (direction === 0 ? -1 : 1);
  }

  stopRotating(): void {
    this.spin = 0;
  }

  track(handle: number): void {
    this.glide = null;
    this.tracked = handle;
  }

  store(rig: Rig): void {
    this.stored = this.view(rig);
  }

  /** Back to the stored view. The original keeps the turned angle; ours turns back, so that nobody loses his bearings. */
  restore(rig: Rig, ticks: number): void {
    this.spin = 0;
    this.tracked = -1;
    if (!this.stored) return;
    const from = this.view(rig);
    const full = 2 * Math.PI;
    let turn = (this.stored.angle - from.angle) % full;
    if (turn > Math.PI) turn -= full;
    if (turn < -Math.PI) turn += full;
    this.glide = { from, to: { ...this.stored, angle: from.angle + turn }, ticks: Math.max(1, ticks), done: 0 };
  }

  get isGliding(): boolean {
    return this.glide !== null;
  }

  get isSpinning(): boolean {
    return this.spin !== 0;
  }

  update(ctx: GameContext, rig: Rig): void {
    if (this.tracked >= 0) {
      const eid = ctx.missionScriptRunner?.objects.entity(ctx.game.getWorld(), this.tracked) ?? -1;
      if (eid >= 0) {
        const { x, z } = placeOf(eid);
        if (x >= 0) rig.snapTo(x, z);
      } else this.tracked = -1;
    }
    if (this.glide) {
      const { from, to, ticks } = this.glide;
      const t = ++this.glide.done / ticks;
      // Faster and faster to the half, then slower and slower
      const s = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
      const between = (a: number, b: number) => a + (b - a) * s;
      if (from.x !== to.x || from.z !== to.z) rig.snapTo(between(from.x, to.x), between(from.z, to.z));
      if (from.zoom !== to.zoom) rig.setZoom(between(from.zoom, to.zoom));
      if (from.angle !== to.angle) rig.setRotation(between(from.angle, to.angle));
      if (t >= 1) this.glide = null;
    }
    if (this.spin) rig.setRotation(rig.getCameraRotation() + this.spin);
  }
}
