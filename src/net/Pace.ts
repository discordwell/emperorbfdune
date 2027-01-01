/**
 * How fast a battle runs here whose turns come over a line. They come unevenly: a few are kept in hand, as many as this
 * line needs, and the clock goes a little faster or slower so that it stays so and nobody sees a jerk.
 */
const STEP = 40;
/** Turns in hand */
const FIRST_GOAL = 3, LEAST = 1, MOST = 20;
/** ms without an empty hand after which one turn less will do */
const CALM = 4000;
/** So many more than wanted are made up for as fast as the machine can */
const HURRY = 15;

export class Pace {
  private goal = FIRST_GOAL;
  private smooth = FIRST_GOAL;
  private passed = 0;
  private calmFor = 0;
  private fewest = Infinity;
  private isDry = false;

  /** How much of the next step has passed, for the picture */
  get share(): number { return Math.min(1, this.passed / STEP); }

  /** How many steps are due after so many ms, with so many turns in hand. Infinity: all. */
  steps(elapsed: number, inHand: number, speed: number): number {
    if (inHand > this.goal + HURRY) { this.passed = 0; this.smooth = this.goal; return Infinity; }
    this.smooth += (inHand - this.smooth) * Math.min(1, elapsed / 400);
    const pace = 1 + Math.max(-0.2, Math.min(0.4, (this.smooth - this.goal) * 0.07));
    this.passed += elapsed * speed * pace;
    const due = Math.floor(this.passed / STEP), steps = Math.min(due, inHand);
    this.passed -= steps * STEP;
    this.watch(elapsed, due > inHand, inHand - steps);
    if (due > inHand) this.passed = Math.min(this.passed, STEP);
    return steps;
  }

  private watch(elapsed: number, isDry: boolean, left: number): void {
    if (isDry && !this.isDry) {
      this.goal = Math.min(MOST, this.goal + 1);
      this.calmFor = 0;
      this.fewest = Infinity;
    }
    this.isDry = isDry;
    this.calmFor += elapsed;
    this.fewest = Math.min(this.fewest, left);
    if (this.calmFor < CALM) return;
    if (this.fewest >= 2) this.goal = Math.max(LEAST, this.goal - 1);
    this.calmFor = 0;
    this.fewest = Infinity;
  }
}
