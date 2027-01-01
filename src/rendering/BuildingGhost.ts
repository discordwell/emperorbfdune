import type { ArtEntry } from '../config/ArtIniParser';
import { loadModel } from './original/OriginalModel';
import { shapesOf } from './Remembered';
import { sidePaint } from './SideColors';
import { Figure, type Stage } from './Stage';

/** The see-through building that hangs under the pointer while the player looks for its place. */
export class BuildingGhost {
  private figure: Figure | null = null;
  private at = { x: 0, y: 0, z: 0 };
  private isGone = false;
  private isShown = true;

  constructor(private readonly stage: Stage, art: ArtEntry | undefined) {
    const base = art?.xaf?.replace(/\.x[ab]f$/i, '');
    if (!base) return;
    void loadModel(...[...shapesOf(1), '_m0', '_l0', ''].map(end => `${base}${end}.xbf`)).then(model => {
      if (!model || this.isGone) return;
      this.figure = new Figure(model);
      this.figure.frame = this.figure.nextFrame = model.clip('Stationary')?.start ?? 0;
      this.figure.house.copy(sidePaint(0));
      this.figure.opacity = 0.75;
      this.figure.isPlan = this.figure.aboveShroud = true;
      this.figure.visible = this.isShown;
      this.moveTo(this.at.x, this.at.y, this.at.z);
      stage.add(this.figure);
    });
  }

  moveTo(x: number, y: number, z: number): void {
    this.at = { x, y, z };
    // As it will stand, with its door towards -z
    this.figure?.place.makeRotationY(Math.PI).setPosition(x, y, z);
  }

  show(isShown: boolean): void {
    this.isShown = isShown;
    if (this.figure) this.figure.visible = isShown;
  }

  remove(): void {
    this.isGone = true;
    if (this.figure) this.stage.remove(this.figure);
  }
}
