import { DIRECTIONS, sideOf } from '../utils/Compass';

const SECOND = 25;

/** Hits come all the time in a fight: one is told when it begins, and now and again when it goes on for long. */
export class Alarm {
  private hit = -Infinity;
  private told = -Infinity;

  /** In steps: after so long without a hit the next one begins a new fight; after so long it is told again. */
  constructor(private quiet = 10 * SECOND, private again = 40 * SECOND) {}

  isNews(step: number): boolean {
    const begins = step - this.hit > this.quiet;
    this.hit = step;
    if (!begins && step - this.told < this.again) return false;
    this.told = step;
    return true;
  }
}

/** An attack on the base from another side is news also while the first one goes on; the sides next to it count as the same. */
export class SideAlarm {
  private readonly sides = DIRECTIONS.map(() => new Alarm());

  /** The side to be told of, if it is news. (dx, dz): from the middle of the base to the enemy */
  newsFrom(dx: number, dz: number, step: number): string | null {
    const side = sideOf(dx, dz), [isNews] = [side, side + 1, side + 7].map(i => this.sides[i & 7].isNews(step));
    return isNews ? DIRECTIONS[side] : null;
  }
}
