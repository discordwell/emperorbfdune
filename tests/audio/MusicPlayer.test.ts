import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mixer } from '../../src/audio/Mixer';
import { MusicPlayer } from '../../src/audio/MusicPlayer';
import type { MusicTrack } from '../../src/audio/SoundTables';

const track = (name: string, phase = -1): MusicTrack => ({ name, phase, file: name, title: name, volume: 1, loop: phase < 0 });
const TRACKS = [track('inmenu'), track('hkmenu'), track('inscore'), track('harkonnen1', 0), track('harkonnen5', 0), track('harkonnen2', 8)];
const asked: string[] = [];
let here: Set<string>;

/** A file that is not there says so as soon as it is asked for. */
class FakeAudio extends EventTarget {
  paused = true;
  loop = false;
  private readonly name: string;
  constructor(public src: string) { super(); this.name = /([^/]+)\.mp3$/.exec(src)![1]; }
  play() {
    asked.push(this.name);
    if (here.has(this.name)) { this.paused = false; return Promise.resolve(); }
    queueMicrotask(() => this.dispatchEvent(new Event('error')));
    return Promise.reject(new Error('not there'));
  }
  pause() { this.paused = true; }
  hasAttribute() { return true; }
  removeAttribute() {}
}
const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} });
const node = () => ({ gain: param(), connect: (to: unknown) => to, disconnect() {} });
const mixer = { ctx: { currentTime: 0, createGain: node, createMediaElementSource: node }, music: {}, note() {} } as unknown as Mixer;
const player = () => new MusicPlayer(mixer, TRACKS, ({ file }) => [{ from: 'own', address: `/assets/audio/music/${file}.mp3` }], () => {});
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

beforeEach(() => {
  vi.stubGlobal('Audio', FakeAudio);
  asked.length = 0;
});

// With the first disc alone the briefings of a house were silent
describe('music without the disc of a house', () => {
  it('has the common piece in place of the house\'s own, and does not ask for that one again', async () => {
    here = new Set(['inmenu']);
    const one = player();
    one.play('menu', 'HK');
    await settle();
    expect(asked).toEqual(['hkmenu', 'inmenu']);
    one.play('menu', 'HK');
    await settle();
    expect(asked).toEqual(['hkmenu', 'inmenu']);
  });

  it('falls silent when nothing is there, without asking for ever', async () => {
    here = new Set();
    player().play('battle', 'HK');
    await settle();
    expect([...asked].sort()).toEqual(['harkonnen1', 'harkonnen2', 'harkonnen5']);
  });
});
