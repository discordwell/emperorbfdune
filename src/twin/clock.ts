/**
 * Says for each picture which moment of the battle it shows.
 *
 * The picture shows the way from one step to the next, so it is a step behind, as it is when the rules run on the page.
 * Steps from a worker come unevenly: this clock stays as much farther behind as the latest of the last seconds was late,
 * and runs evenly. It never goes back. When steps stay away it stands still at the last one, and goes on from there.
 */

/** Steps that are remembered: about three seconds */
const MEMORY = 75;
/** ms in which a step crosses from the worker to the page, and a little more */
const WAY = 2;
/** By so much it runs slower or faster until it is where it wants to be, for each step that it is away, and at most */
const GENTLY = 0.15, SLOWER = 0.1, FASTER = 0.05;
/** So many times longer than usual between two steps: the rules stood still, and that says nothing about their pace. */
const STOOD_STILL = 5;
/**
 * Two cases in which a click counts for more than an even way. A picture that stays longer than this (ms) shows by half of the rest a later
 * moment: with five pictures a second nobody sees how even they are, and an order shows after 230 ms and not after 305. And when steps take so
 * many times longer than they may, the way is uneven in any case: then it does not wait for the latest of five (162 ms and not 214).
 */
const QUICK_PICTURE = 20, TOO_SLOW = 1.1, MOST_OF_THEM = 0.8;

/** Share of a step by which a picture may come later than the ones before it, and still finds done what it shows */
const SOONER = 0.06;

/** One step that has come. Times in ms, by the clock of the page */
interface Come { step: number; due: number; sent: number }

export class PictureClock {
  /** The moment of the last picture in steps: 7.25 is a quarter of the way from step 7 to step 8. */
  private at = 0;
  private come: Come[] = [];
  /** From the worker's clock to that of the page */
  private way = Infinity;
  private every = 40;
  private before = 0;
  /** ms from picture to picture, about */
  private picture = 16;
  /** The last three of them */
  private readonly last = [16, 16, 16];
  private hasBegun = false;
  /** ms from step to step as they came last: more than they should be when the rules cannot keep up */
  private pace = 40;
  /** ms after which a step is surely here, from when it was due */
  private late = 0;

  /** The battle begins at this step. */
  begin(step: number, now: number): void {
    this.at = step;
    this.before = now;
    this.come = [];
    this.hasBegun = false;
  }

  /** A step has come. `due` and `sent` by the clock of the worker, `every`: ms from one to the next */
  hear({ step, due, sent, every }: { step: number; due: number; sent: number; every: number }, now: number): void {
    if (every !== this.every) this.come = [];
    this.every = every;
    this.way = Math.min(this.way, now - sent);
    // All who fight together stood still, and the picture with them: it waits until the steps are as far ahead of it as they were
    const last = this.come.at(-1);
    if (last && due + this.way - last.due > every * STOOD_STILL && this.at >= last.step) this.hasBegun = false;
    this.come.push({ step, due: due + this.way, sent: sent + this.way });
    if (this.come.length > MEMORY) this.come.shift();
    this.look();
  }

  /** How long after a step is due the picture begins to show it, in ms, how long steps take to come one after the other, and by how many steps the picture is behind the last that came */
  get rhythm(): { late: number; pace: number; behind: number } { return { late: this.late + WAY, pace: this.pace, behind: this.latest - this.at }; }

  get latest(): number { return this.come.at(-1)?.step ?? Math.ceil(this.at); }

  private look(): void {
    const { come, every } = this;
    let sum = 0, count = 0;
    for (let i = 1; i < come.length; i++) {
      const gap = come[i].due - come[i - 1].due;
      if (gap < every * STOOD_STILL) { sum += gap; count++; }
    }
    this.pace = count < 12 ? every : sum / count;
    // When the rules are far behind they let time go, and all after it are due so much later: that is forgiven
    let forgiven = 0;
    const late = come.map(() => 0);
    for (let i = come.length - 1; i >= 0; i--) {
      late[i] = come[i].sent - come[i].due - forgiven;
      if (i > 0) forgiven += come[i].due - come[i - 1].due - this.pace;
    }
    const share = this.pace > every * TOO_SLOW ? MOST_OF_THEM : 1;
    this.late = late.sort((a, b) => a - b)[Math.floor((late.length - 1) * share)];
  }

  /** The moment of the last picture */
  get shown(): number { return this.at; }

  /** The moment that the next picture will show, if it comes as soon after this one as the last three in the middle. */
  get soon(): number {
    const [a, b, c] = this.last;
    return this.hasBegun ? Math.min(this.latest, this.at + Math.max(Math.min(a, b), Math.min(Math.max(a, b), c)) / this.pace + SOONER) : this.at;
  }

  /** The moment that the picture at this time shows. */
  next(now: number): number {
    const passed = Math.max(0, now - this.before), last = this.come.at(-1);
    this.before = now;
    if (!last) return this.at;
    this.picture += (passed - this.picture) / 10;
    this.last.push(passed);
    this.last.shift();
    const ahead = Math.max(0, this.picture - QUICK_PICTURE) / 2;
    const wanted = last.step - 1 + (now - last.due - this.late - WAY + ahead) / this.pace;
    if (this.hasBegun) {
      const way = passed / this.pace;
      this.at += way * (1 + Math.max(-SLOWER, Math.min(FASTER, (wanted - this.at - way) * GENTLY)));
    } else if (wanted > this.at) {
      this.at = wanted;
      this.hasBegun = true;
    }
    return this.at = Math.min(this.at, last.step);
  }

  /** The battle stood still for so long, until now. At its beginning the picture went on to the last step that had come. */
  hold(ms: number, now: number): void {
    for (const one of this.come) { one.due += ms; one.sent += ms; }
    this.before = Math.min(this.before + ms, now);
    // There it waits until the steps are as far ahead as they were
    if (this.at >= this.latest) this.hasBegun = false;
  }
}
