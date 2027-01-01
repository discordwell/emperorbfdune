import { latin, viewOf } from '../../import/formats/gamefile';

/**
 * What a model's makers wrote beside its shape: named movements ("clips"), particle emitters, and a timeline
 * that says at which frame an emitter starts, a light goes on, a gun fires or a sound is heard. 25 frames a second.
 * Every one of the 1521 models reads through this with no byte left over.
 */
export interface Stretch { start: number; end: number; /** How often it is played before the next one. */ times: number }
/** A named movement: from one frame to another, or several such stretches one after the other. */
export interface Clip { name: string; start: number; end: number; stretches?: Stretch[] }

export interface Emitter {
  /** How a particle sets off: with the node's own direction, straight up, or in a cone round the node's direction. */
  mode: 'node' | 'up' | 'cone';
  /** Particles each time. */
  count: number;
  /** Frames; the second is added at random. */
  life: number;
  lifeMore: number;
  /** Model units each frame, and what gravity takes from the way up each frame (negative: it rises like smoke). */
  speed: number;
  gravity: number;
  /** Model units. */
  size: number;
  color: [number, number, number];
  alpha: number;
  /** Frames between two times, and a random addition. */
  interval: number;
  intervalMore: number;
  /** The particle stays at the node. It is a lamp or a pilot flame. */
  attached: boolean;
  /** Degrees; -3 stands for every direction. */
  cone: number;
  speedMore: number;
  /** The picture is texture + 0, texture + 1, ... */
  texture: string;
  pictures: number;
  /** Added to red, green, blue, alpha every so many frames (0: never). */
  colorStep: [number, number, number, number];
  colorEvery: number;
  /** The size is multiplied with it every so many frames. */
  grow: number;
  growEvery: number;
}

export interface LightSpec { color: [number, number, number]; range: number; attenuation: [number, number, number] }

export type FxEvent = { frame: number; chance: number } & (
  | { kind: 'show' | 'hide' | 'scrollStop'; node: string }
  | { kind: 'emit' | 'emitStop'; emitter: number; node: string }
  | { kind: 'texture'; node: string; texture: string }
  | { kind: 'scroll'; node: string; u: number; v: number }
  | { kind: 'sound'; sound: string }
  | { kind: 'fire'; gun: number }
  | { kind: 'speed'; speed: number }
  | { kind: 'light'; node: string; light: LightSpec }
);

export interface FxData { clips: Clip[]; emitters: Emitter[]; events: FxEvent[] }

const HEADER = 20;
const CLIP_NAME = 36, CLIP_STRETCH = 24;
const KINDS = ['', 'hide', 'show', 'emit', 'emitStop', '', 'texture', 'scroll', 'scrollStop', 'sound', 'fire', 'speed', 'light'] as const;

export function readFxData(extra: Uint8Array): FxData {
  const data: FxData = { clips: [], emitters: [], events: [] };
  if (extra.length < HEADER + 9 || latin(extra.subarray(0, 12)) !== 'FXDataHeader') return data;
  const view = viewOf(extra);
  let at = HEADER;
  const int = (): number => { at += 4; return view.getInt32(at - 4, true); };
  const float = (): number => { at += 4; return view.getFloat32(at - 4, true); };
  const text = (): string => {
    const value = latin(extra.subarray(at));
    at += value.length + 1;
    return value;
  };
  const sized = (): string => {
    const length = int();
    at += length;
    return latin(extra.subarray(at - length, at));
  };

  int(); // version
  const clipCount = int();
  const hasEffects = extra[at++] !== 0;
  if (hasEffects) {
    const byName = new Map<string, number>();
    const count = int();
    for (let i = 0; i < count; i++) {
      byName.set(sized(), i);
      const mode = (['node', 'up', 'cone'] as const)[int()] ?? 'cone';
      const particles = int(), life = int(), lifeMore = int();
      const speed = float(), gravity = float(), size = float();
      const color: [number, number, number] = [int(), int(), int()];
      const interval = int(), more = int();
      const cone = float(), speedMore = float();
      float(); // gravity once more
      const pictures = int();
      const texture = sized();
      const alpha = int();
      const colorStep: [number, number, number, number] = [int(), int(), int(), int()];
      const colorEvery = int(), growEvery = int(), grow = float();
      data.emitters.push({
        mode, count: particles, life, lifeMore, speed, gravity, size, color, alpha: Math.min(255, Math.max(0, alpha)),
        interval, intervalMore: Math.max(0, more), attached: more < 0, cone, speedMore, texture, pictures, colorStep,
        colorEvery: colorEvery < 0 ? 0 : Math.max(1, colorEvery),
        grow: grow > 0 ? grow : 1, growEvery: growEvery < 0 ? 0 : Math.max(1, growEvery),
      });
    }
    const size = int();
    const end = at + size;
    int(); // tracks, always one
    const frames = int();
    int();
    const counts: number[] = [];
    for (let i = 0; i < frames; i++) counts.push(int());
    text(); // "MASTER"
    counts.forEach((events, frame) => {
      for (let i = 0; i < events; i++) readEvent(frame, byName);
    });
    at = end;
  }

  for (let i = 0; i < clipCount && at + CLIP_NAME + CLIP_STRETCH <= extra.length; i++) {
    const name = latin(extra.subarray(at, at + 32)).trim();
    at += CLIP_NAME;
    const stretches: Stretch[] = [];
    for (let isLast = false; !isLast && at + CLIP_STRETCH <= extra.length; at += CLIP_STRETCH) {
      const times = Math.max(1, view.getInt32(at + 4, true)), start = view.getInt32(at + 16, true), end = view.getInt32(at + 20, true);
      isLast = extra[at + 12] !== 0;
      const before = stretches[stretches.length - 1];
      if (before?.end === start && before.times === 1 && times === 1) before.end = end;
      else if (start >= 0 && end >= start) stretches.push({ start, end, times });
    }
    if (name && stretches.length > 0) data.clips.push({ name, start: stretches[0].start, end: stretches[0].end, ...(stretches.length > 1 || stretches[0].times > 1 ? { stretches } : {}) });
  }
  return data;

  function readEvent(frame: number, emitters: Map<string, number>): void {
    const kind = KINDS[int()], chance = int() / 100, parts = int();
    const first = parts & 4 ? text() : '';
    const second = parts & 2 ? text() : '';
    const third = parts & 16 ? text() : '';
    const u = parts & 8 ? float() : 0, v = parts & 8 ? float() : 0;
    const number = parts & 32 ? int() : 0;
    if (parts & 1) int();
    let speed = 1;
    if (parts & 64) { speed = view.getFloat64(at, true); at += 8; }
    let light: LightSpec | null = null;
    if (parts & 256) {
      // A D3DLIGHT7 after one more number
      const l = (index: number): number => view.getFloat32(at + index * 4, true);
      light = { color: [l(2), l(3), l(4)], range: l(20), attenuation: [l(22), l(23), l(24)] };
      at += 108;
    }
    const when = { frame, chance };
    switch (kind) {
      case 'show': case 'hide': case 'scrollStop': data.events.push({ ...when, kind, node: first }); break;
      case 'emit': case 'emitStop': {
        const emitter = emitters.get(first);
        if (emitter !== undefined) data.events.push({ ...when, kind, emitter, node: second });
        break;
      }
      case 'texture': data.events.push({ ...when, kind, node: first, texture: third }); break;
      case 'scroll': data.events.push({ ...when, kind, node: first, u, v }); break;
      case 'sound': data.events.push({ ...when, kind, sound: first }); break;
      case 'fire': data.events.push({ ...when, kind, gun: number }); break;
      case 'speed': data.events.push({ ...when, kind, speed }); break;
      case 'light': if (light) data.events.push({ ...when, kind, node: first, light }); break;
    }
  }
}
