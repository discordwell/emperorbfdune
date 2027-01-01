import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Mixer } from '../../src/audio/Mixer';
import type { SoundEvent } from '../../src/audio/SoundTables';

const param = () => ({ value: 0, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() });
function fakeContext() {
  const node = (): any => { const n: any = { gain: param(), pan: param(), playbackRate: param(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() }; n.connect = (to: any) => to; return n; };
  return { state: 'running', currentTime: 1, destination: {}, createGain: node, createDynamicsCompressor: node, createStereoPanner: node, createBufferSource: node, decodeAudioData: async () => ({ duration: 1, length: 44100, numberOfChannels: 1 }) } as any;
}
const event = (over: Partial<SoundEvent> = {}): SoundEvent => ({ name: 'shot', files: ['a', 'b', 'c'], volume: 0.8, limit: 2, range: 15, minVolume: 0.4, priority: 2, global: false, speech: false, loop: false, interrupt: false, pitch: [0, 0], volumeDrop: 0, attack: 0, decay: 0, ...over });

describe('mixer', () => {
  let ctx: any, mixer: Mixer;
  const results = () => mixer.log.map(r => r.result);
  beforeEach(async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
    ctx = fakeContext();
    mixer = new Mixer(ctx);
    mixer.setView(0, 0, 0, 40);
    await Promise.all(['a', 'b', 'c'].map(f => mixer.load(`/assets/audio/sfx/${f}.ogg`)));
  });

  it('plays no more copies of a sound at once than its table allows', () => {
    for (let i = 0; i < 6; i++) { ctx.currentTime += 0.1; mixer.play(event(), { x: 1, z: 1 }); }
    expect(results()).toEqual(['played', 'played', 'limit', 'limit', 'limit', 'limit']);
  });

  it('forty guns in one moment are one sound', () => {
    for (let i = 0; i < 40; i++) mixer.play(event({ limit: 5 }), { x: 0, z: 0 });
    expect(results().filter(r => r === 'played')).toHaveLength(1);
  });

  it('a shot that the rules and the model both tell is heard once, another one beside it again', () => {
    mixer.play(event({ name: 'atinfgun' }), { x: 4, z: 4 });
    ctx.currentTime += 0.08;
    mixer.play(event({ name: 'atlightmg-shortburst' }), { x: 4.5, z: 4 });
    mixer.play(event({ name: 'other', files: ['c'] }), { x: 12, z: 4 });
    expect(results()).toEqual(['played', 'same', 'played']);
  });

  it('is silent far away unless the sound is meant for the whole map, and comes from its side', () => {
    mixer.play(event(), { x: 300, z: 0 });
    mixer.play(event({ name: 'sign', global: true }), { x: 300, z: 0 });
    mixer.play(event({ name: 'left' }), { x: -15, z: 0 });
    const [far, sign, left] = mixer.log;
    expect(far.result).toBe('far');
    expect(sign.result).toBe('played');
    expect(sign.gain).toBeCloseTo(0.32);
    expect(left.pan).toBeLessThan(-0.3);
  });

  it('never picks the same variant twice in a row', () => {
    const picks = Array.from({ length: 60 }, () => mixer.pick(event()));
    expect(picks.some((p, i) => p === picks[i - 1])).toBe(false);
  });
});
