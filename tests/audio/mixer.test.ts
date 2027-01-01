import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera } from 'three';
import { amplitude, earAt } from '../../src/audio/Loudness';
import { Mixer } from '../../src/audio/Mixer';
import type { SoundEvent } from '../../src/audio/SoundTables';

const param = () => ({ value: 0, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() });
function fakeContext() {
  const node = (): any => { const n: any = { gain: param(), pan: param(), playbackRate: param(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() }; n.connect = (to: any) => to; return n; };
  return { state: 'running', sampleRate: 48000, currentTime: 1, destination: {}, createGain: node, createDynamicsCompressor: node, createStereoPanner: node, createBufferSource: node, decodeAudioData: async () => ({ duration: 1, length: 480, sampleRate: 48000, numberOfChannels: 1, getChannelData: () => new Float32Array(480).fill(0.3) }) } as any;
}
const event = (over: Partial<SoundEvent> = {}): SoundEvent => ({ name: 'shot', files: ['a', 'b', 'c'], volume: 0.8, limit: 2, range: 15, minVolume: 0.4, priority: 2, global: false, speech: false, loop: false, interrupt: false, pitch: [0, 0], volumeDrop: 0, attack: 0, decay: 0, ...over });

/** The view that looks at this place, turned round it */
function viewOver(x: number, z: number, turned = 0, distance = 80) {
  const camera = new PerspectiveCamera(34.5, 16 / 9, 1, 1000), tilt = 50 * Math.PI / 180;
  camera.position.set(x + Math.sin(turned) * Math.cos(tilt) * distance, Math.sin(tilt) * distance, z + Math.cos(turned) * Math.cos(tilt) * distance);
  camera.lookAt(x, 0, z);
  camera.updateMatrixWorld();
  return earAt(camera, () => 0);
}

describe('mixer', () => {
  let ctx: any, mixer: Mixer;
  const results = () => mixer.log.map(r => r.result);
  beforeEach(async () => {
    // A server without packs
    vi.stubGlobal('fetch', async (_: string, options?: RequestInit) => options?.method === 'POST' ? new Response(null, { status: 404 }) : new Response(new ArrayBuffer(1)));
    ctx = fakeContext();
    mixer = new Mixer(ctx);
    mixer.listenWith(viewOver(0, 0));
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

  it('is silent far away unless the sound is meant for the whole map', () => {
    mixer.play(event(), { x: 300, z: 0 });
    mixer.play(event({ name: 'sign', global: true }), { x: 300, z: 0 });
    const [far, sign] = mixer.log;
    expect(far.result).toBe('far');
    expect(sign.result).toBe('played');
    expect(sign.gain).toBeCloseTo(amplitude(0.8 * 0.4));
  });

  it('gives up the end of a long sound for a new shot, but not its beginning', () => {
    const long = (name: string) => event({ name, files: ['a'], limit: 5 });
    for (let i = 0; i < 17; i++) { ctx.currentTime += 0.001; mixer.play(long(`boom${i}`), { x: i * 4 - 32, z: 0 }); }
    expect(results().filter(r => r === 'played')).toHaveLength(16);
    expect(results().at(-1)).toBe('busy');
    ctx.currentTime += 0.9;
    mixer.play(long('shot'), { x: 0, z: 0 });
    expect(results().slice(-2)).toEqual(['stolen', 'played']);
  });

  it('asks for a recording once however many want it, and unpacks fresh bytes each time', async () => {
    let asked = 0;
    const used = new Set<ArrayBuffer>();
    vi.stubGlobal('fetch', async (_: string, options?: RequestInit) => options?.method === 'POST' ? new Response(null, { status: 404 }) : (asked++, new Response(new ArrayBuffer(8))));
    const decode = ctx.decodeAudioData;
    ctx.decodeAudioData = async (bytes: ArrayBuffer) => {
      expect(bytes.byteLength).toBe(8);
      expect(used.has(bytes)).toBe(false);
      used.add(bytes);
      return { ...await decode(), length: 3e6 }; // so long that an older one has to make room
    };
    const load = (name: string) => mixer.load(`/assets/audio/sfx/${name}.ogg`);
    await Promise.all([load('d'), load('d')]);
    for (const name of ['e', 'f', 'g', 'h', 'd']) await load(name);
    expect(asked).toBe(5);
    expect(used.size).toBe(6);
  });

  it('does not begin a loop that was asked for while its recording was still on the way: whoever wants it asks again', async () => {
    const storm = event({ name: 'storm', files: ['wind'], loop: true });
    for (let i = 0; i < 5; i++) mixer.play(storm, { x: 0, z: 0 });
    await vi.waitFor(() => expect(results()).toContain('late'));
    expect(mixer.playing('storm')).toBe(false);
    ctx.currentTime += 1;
    mixer.play(storm, { x: 0, z: 0 });
    expect(mixer.playing('storm')).toBe(true);
  });

  it('never picks the same variant twice in a row', () => {
    const picks = Array.from({ length: 60 }, () => mixer.pick(event()));
    expect(picks.some((p, i) => p === picks[i - 1])).toBe(false);
  });
});

describe('the ear', () => {
  const quarter = Math.PI / 4;

  it('hears what is on the right of the picture on the right, however the view is turned', () => {
    for (const turned of [0, quarter, 3 * quarter, Math.PI]) {
      const ear = viewOver(50, 50, turned);
      const right = ear(50 + 12 * Math.cos(turned), 50 - 12 * Math.sin(turned)), left = ear(50 - 12 * Math.cos(turned), 50 + 12 * Math.sin(turned));
      expect(right.side).toBeGreaterThan(0.3);
      expect(left.side).toBeCloseTo(-right.side);
      expect(Math.abs(ear(50, 50).side)).toBeLessThan(0.01);
    }
  });

  it('hears less of what lies beyond the edge, and of everything from high up', () => {
    const near = viewOver(0, 0), high = viewOver(0, 0, 0, 160);
    const levels = [0, 60, 90, 200].map(x => near(x, 0).level);
    expect(levels[0]).toBeGreaterThan(0.9);
    expect(levels).toEqual([...levels].sort((a, b) => b - a));
    expect(levels[3]).toBe(0);
    expect(high(0, 0).level).toBeLessThan(0.6);
    // Behind the viewer
    expect(near(0, 200).level).toBe(0);
  });
});
