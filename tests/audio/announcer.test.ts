import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Announcer } from '../../src/audio/Announcer';

describe('announcer', () => {
  let said: string[], unit: number, story: number, announcer: Announcer;
  beforeEach(() => {
    vi.useFakeTimers();
    said = []; unit = 0; story = 0;
    const mixer = { ctx: { state: 'running' }, note: vi.fn(), speak: async (path: string) => { said.push(path.split('/').pop()!); return { seconds: 2, stop: vi.fn() }; } } as any;
    const messages = new Map([['unitready', 'ready'], ['baseattack', 'attack'], ['training', 'training'], ['hklowpower', 'power-hk'], ['atlowpower', 'power-at']]);
    announcer = new Announcer(mixer, messages, () => false, { story: () => story, unit: silence => { if (silence) unit = 0; return unit; } });
  });
  afterEach(() => vi.useRealTimers());

  it('says one line at a time, the important one first, and does not repeat itself', async () => {
    announcer.trigger('training');
    announcer.trigger('unitReady');
    announcer.trigger('baseUnderAttack');
    announcer.trigger('baseUnderAttack');
    await vi.advanceTimersByTimeAsync(100);
    expect(said).toEqual(['training.ogg']);
    await vi.advanceTimersByTimeAsync(2400);
    expect(said).toEqual(['training.ogg', 'attack.ogg']);
    await vi.advanceTimersByTimeAsync(2400);
    expect(said).toEqual(['training.ogg', 'attack.ogg', 'ready.ogg']);
  });

  it('waits for a unit that speaks, but not for ever when the player clicks on and on', async () => {
    unit = 0.8;
    announcer.trigger('unitReady');
    await vi.advanceTimersByTimeAsync(700);
    expect(said).toEqual([]);
    await vi.advanceTimersByTimeAsync(900);
    expect(said).toEqual(['ready.ogg']);
  });

  it('lets the people of the story finish', async () => {
    story = 3;
    announcer.trigger('unitReady');
    await vi.advanceTimersByTimeAsync(2900);
    expect(said).toEqual([]);
    story = 0;
    await vi.advanceTimersByTimeAsync(200);
    expect(said).toEqual(['ready.ogg']);
  });

  it('cuts a unit off when the base is attacked', async () => {
    unit = 3;
    announcer.trigger('baseUnderAttack');
    await vi.advanceTimersByTimeAsync(10);
    expect(said).toEqual(['attack.ogg']);
  });

  it('speaks with the line of the player\'s house', async () => {
    announcer.setPlayerFaction('HK');
    announcer.trigger('lowPower');
    await vi.advanceTimersByTimeAsync(10);
    expect(said).toEqual(['power-hk.ogg']);
  });
});
