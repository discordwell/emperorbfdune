import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LEVELS, Quality } from '../../src/rendering/Quality';

/** A machine: milliseconds that the card needs for each picture at full size, and the script. Its screen shows 60 pictures a second. */
interface Machine { card: number; script: number; hz?: number }

const STEP = (hz: number): number => 1 / hz;

describe('the automatic choice of graphics', () => {
  let hidden: () => void;
  let isLoading: boolean;
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
    vi.stubGlobal('navigator', { webdriver: false });
    vi.stubGlobal('window', { devicePixelRatio: 1, innerWidth: 1920, innerHeight: 1080 });
    vi.stubGlobal('document', { addEventListener: (_: string, heard: () => void) => { hidden = heard; } });
    isLoading = false;
  });
  const start = (): Quality => new Quality(() => {}, () => isLoading);
  const run = (quality: Quality, { card, script, hz = 60 }: Machine, seconds: number): number => {
    for (let time = 0; time < seconds;) {
      const { pixels } = LEVELS[quality.now];
      const needed = Math.max(card * (0.2 + 0.8 * pixels * pixels), script) / 1000;
      const frame = Math.ceil(needed / STEP(hz) - 1e-6) * STEP(hz);
      quality.frame(frame, script / 1000);
      time += frame;
    }
    return quality.now;
  };

  it('leaves the finest picture where it runs smoothly', () => expect(run(start(), { card: 9, script: 5 }, 60)).toBe(0));

  it('goes on to the level that helps when the first step is hidden by the beat of the screen', () => {
    // 27 ms: two beats at level 0 (27) and 1 (19), one at level 2 (16)
    const quality = start();
    expect(run(quality, { card: 27, script: 5 }, 8)).toBe(2);
  });

  it('takes the coarsest picture on a machine that draws only three a second', () => expect(run(start(), { card: 330, script: 5 }, 20)).toBe(3));

  it('does not blur the picture when the script is what takes long', () => expect(run(start(), { card: 9, script: 30 }, 30)).toBe(0));

  it('gives the fine picture back when fewer pixels do not help, and can still act later', () => {
    const quality = start();
    // A browser that saves power draws 30 a second whatever the card could do
    expect(run(quality, { card: 9, script: 5, hz: 30 }, 20)).toBe(0);
    expect(run(quality, { card: 27, script: 5 }, 70)).toBe(2);
  });

  it('takes no notice of the stutter while the battle is still loading', () => {
    const quality = start();
    isLoading = true;
    run(quality, { card: 60, script: 20 }, 10);
    isLoading = false;
    expect(run(quality, { card: 9, script: 5 }, 10)).toBe(0);
  });

  it('takes no notice of the time in a hidden tab', () => {
    const quality = start();
    for (let i = 0; i < 20; i++) {
      run(quality, { card: 9, script: 5 }, 1);
      hidden();
      quality.frame(600, 0.005);
    }
    expect(quality.now).toBe(0);
  });

  it('begins the next battle on the same screen with what it has found, and on a larger one anew', () => {
    run(start(), { card: 27, script: 5 }, 8);
    expect(start().now).toBe(2);
    window.innerWidth = 3840;
    expect(start().now).toBe(0);
  });

  it('leaves a screen of 50 pictures a second alone', () => expect(run(start(), { card: 9, script: 5, hz: 50 }, 30)).toBe(0));
});
