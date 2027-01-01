import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mixer } from '../../src/audio/Mixer';
import { StoryVoice } from '../../src/audio/StoryVoice';

/** Every recording is as long as the number in its name, in seconds. */
const heard: { name: string; at: number; stopped: boolean }[] = [];
let missing: Set<string>, locked: boolean, voice: StoryVoice;
const nameOf = (path: string) => /([^/]+)\.ogg$/.exec(path)![1];
const mixer = {
  load: async (path: string) => (missing.has(nameOf(path)) ? null : { duration: Number(/\d+$/.exec(nameOf(path))![0]) }),
  speak: async (path: string) => {
    if (locked) return null;
    const entry = { name: nameOf(path), at: Date.now() / 1000, stopped: false };
    heard.push(entry);
    return { seconds: 0, stop: () => { entry.stopped = true; } };
  },
  duck: () => {},
} as unknown as Mixer;
const names = () => heard.map(({ name }) => name);
const pass = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  heard.length = 0;
  missing = new Set();
  locked = false;
  voice = new StoryVoice(() => mixer);
  voice.setRecordings(new Map([
    ['briefing', new Map([['long', ['kk-10', 'kk-20']], ['never', []]])],
    ['missionmessages', new Map([['a', ['ui-1']], ['b', ['ui-2']], ['c', ['ui-3']]])],
  ]));
});
afterEach(() => vi.useRealTimers());

describe('the voices of the story', () => {
  it('speak the parts of a briefing one after the other and say how long it is', async () => {
    expect(await voice.speak('Briefing', 'Long')).toBe(30);
    await pass(5);
    expect(voice.secondsLeft).toBeCloseTo(25, 0);
    await pass(10);
    expect(heard.map(({ name, at }) => [name, Math.round(at)])).toEqual([['kk-10', 0], ['kk-20', 10]]);
    await pass(20);
    expect(voice.secondsLeft).toBe(0);
  });

  it('take turns, and do not repeat what is being said or waits', async () => {
    for (const key of ['a', 'b', 'A', 'b']) void voice.speak('MissionMessages', key);
    await pass(0.5);
    expect(names()).toEqual(['ui-1']);
    await pass(10);
    expect(names()).toEqual(['ui-1', 'ui-2']);
  });

  it('fall silent at once, and can speak again', async () => {
    void voice.speak('MissionMessages', 'a');
    void voice.speak('MissionMessages', 'b');
    await pass(0.5);
    voice.stop();
    void voice.speak('MissionMessages', 'c');
    await pass(10);
    expect(heard[0].stopped).toBe(true);
    expect(names()).toEqual(['ui-1', 'ui-3']);
  });

  it('do not hold up the next line when a recording is missing or the browser allows no sound', async () => {
    missing.add('ui-1');
    locked = true;
    expect(await voice.speak('MissionMessages', 'a')).toBe(0);
    void voice.speak('MissionMessages', 'b');
    void voice.speak('MissionMessages', 'c');
    await pass(2.5);
    locked = false;
    await pass(3);
    expect(names()).toEqual([]);
    void voice.speak('MissionMessages', 'b');
    await pass(0.1);
    expect(names()).toEqual(['ui-2']);
  });

  it('say so when a line was never recorded', () => {
    expect(voice.speak('Briefing', 'never')).toBeNull();
    expect(voice.speak('UnitBriefing', 'long')).toBeNull();
  });
});
