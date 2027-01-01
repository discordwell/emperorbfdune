import { describe, expect, it } from 'vitest';
import { Ducking } from '../../src/audio/Ducking';

/** What a parameter is heading for at a time, after all that was planned for it. */
class Param {
  plan: [number, number][] = [];
  cancelScheduledValues(t: number) { this.plan = this.plan.filter(([at]) => at < t); }
  setTargetAtTime(value: number, at: number) { this.plan.push([at, value]); }
  at(t: number) { return this.plan.filter(([at]) => at <= t).at(-1)?.[1] ?? 1; }
}

describe('everything else is lower while somebody speaks', () => {
  it('until the last of them has finished', () => {
    const ctx = { currentTime: 10 }, effects = new Param(), music = new Param(), announcer = new Param();
    const ducking = new Ducking(ctx as any, { effects, music, announcer } as any);
    ducking.under('story', 8);
    ctx.currentTime = 12;
    ducking.under('unit', 1);
    expect(announcer.at(12.5)).toBeLessThan(0.7);
    expect(announcer.at(13.1)).toBe(1);
    expect(effects.at(13.1)).toBeLessThan(0.5);
    expect(effects.at(18.1)).toBe(1);
  });

  it('and not longer when he is silenced', () => {
    const ctx = { currentTime: 0 }, param = new Param();
    const end = new Ducking(ctx as any, { effects: param, music: new Param(), announcer: new Param() } as any).under('story', 30);
    ctx.currentTime = 1;
    end();
    expect(param.at(1)).toBe(1);
  });
});
