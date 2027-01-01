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
