import { describe, expect, it } from 'vitest';
import { PictureClock } from '../../src/twin/clock';

const EVERY = 40, LET_GO = 100;

/** A made up battle: how long each step takes, and how often there is a picture. Gives the moment that each picture shows, in steps, from the second second on. */
function play(hertz: number, takes: (step: number) => number, { steps = 1500, crossing = () => 0.4, from = 1000 } = {}) {
  const clock = new PictureClock(), comes: { at: number; step: number; due: number; sent: number }[] = [];
  let due = EVERY, free = 0;
  for (let step = 1; step <= steps; step++) {
    const begins = Math.max(due, free);
    free = begins + takes(step);
    comes.push({ at: free + crossing(), step, due: due + 5000, sent: free + 5000 });
    due = Math.max(due + EVERY, free - LET_GO);
  }
  const shown: { now: number; at: number; latest: number }[] = [];
  clock.begin(0, 0);
  for (let now = 0; comes.length > 0; now += 1000 / hertz) {
    while (comes.length > 0 && comes[0].at <= now) { const { at, ...step } = comes.shift()!; clock.hear({ ...step, every: EVERY }, at); }
    shown.push({ now, at: clock.next(now), latest: clock.latest });
  }
  return shown.filter(({ now }) => now > from);
}

/** By how much the longest and the shortest way between two pictures differ from the usual one */
function unevenness(shown: { at: number }[], hertz: number): number {
  const usual = 1000 / hertz / EVERY, ways = shown.slice(1).map(({ at }, i) => at - shown[i].at);
  return Math.max(...ways.map(way => Math.abs(way / usual - 1)));
}

const chance = (seed: number) => () => { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return (seed >>> 0) / 2 ** 32; };

describe('the moment that a picture shows', () => {
  for (const hertz of [60, 120]) {
    it(`goes on evenly at ${hertz} Hz while the steps take 2 to 30 ms`, () => {
      const random = chance(7), shown = play(hertz, () => 2 + random() * 28, { from: 3000 });
      expect(unevenness(shown, hertz)).toBeLessThan(0.06);
    });

    it(`goes on evenly at ${hertz} Hz when every eighth step takes longer than a step may`, () => {
      const shown = play(hertz, step => step % 8 === 0 ? 85 : 20, { from: 3000 });
      expect(unevenness(shown, hertz)).toBeLessThan(0.06);
    });

    it(`goes more slowly and as evenly at ${hertz} Hz when the rules cannot keep up`, () => {
      const shown = play(hertz, () => 50, { from: 5000 }), ways = shown.slice(1).map(({ at }, i) => at - shown[i].at), usual = 1000 / hertz / 50;
      expect(Math.max(...ways.map(way => Math.abs(way / usual - 1)))).toBeLessThan(0.1);
    });
  }

  it('is hardly more than a step behind when the steps are quick', () => {
    const shown = play(60, () => 3);
    // The step n is due at n * 40
    for (const { now, at } of shown) expect(now / EVERY - at).toBeLessThan(1 + 10 / EVERY);
  });

  it('shows an order sooner when the page is slow: nobody sees then how even the way is', () => {
    const shown = play(5.3, () => 15, { from: 3000 }), behind = shown.map(({ now, at }) => now / EVERY - at);
    // Without that it would be 1.4: the step that is shown, what it takes, and its way to the page
    expect(behind.reduce((sum, one) => sum + one, 0) / behind.length).toBeLessThan(1.1);
  });

  it('never goes back, and stands still at the last step when none comes', () => {
    const shown = play(60, step => step === 300 ? 900 : 5);
    for (let i = 1; i < shown.length; i++) {
      expect(shown[i].at).toBeGreaterThanOrEqual(shown[i - 1].at);
      expect(shown[i].at).toBeLessThanOrEqual(shown[i].latest);
    }
    // It goes on from where it stood
    const leaps = shown.slice(1).map(({ at }, i) => at - shown[i].at);
    expect(Math.max(...leaps)).toBeLessThan(0.5);
  });

  it('goes on after a pause as if there had been none', () => {
    const clock = new PictureClock();
    clock.begin(0, 0);
    clock.hear({ step: 1, due: 40, sent: 42, every: EVERY }, 42);
    clock.next(50);
    clock.hear({ step: 2, due: 80, sent: 82, every: EVERY }, 82);
    const before = clock.next(90);
    clock.hold(5000, 5090);
    const after = clock.next(5090 + 16);
    expect(after - before).toBeGreaterThan(0.3);
    expect(after - before).toBeLessThan(0.5);
  });
});
