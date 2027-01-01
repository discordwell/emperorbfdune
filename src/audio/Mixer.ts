/**
 * Plays samples: loads each file when it is first needed, places it by the
 * camera, keeps to the original's limits per event and lets the important
 * sound win when there are too many. Everything it is asked for is in `log`.
 */
import { later } from '../utils/Later';
import type { SoundEvent } from './SoundTables';

export const SFX_PATH = '/assets/audio/sfx/';
const CELL = 2;
const MAX_VOICES = 28;
/** Sounds are large when they are unpacked. So many bytes of them stay. */
const ROOM = 32e6;
const sizeOf = (buffer: AudioBuffer): number => buffer.length * buffer.numberOfChannels * 4;
/** The same event again within this time is one sound, only louder. */
const SAME_MOMENT = 0.045;
const TOLD_TWICE = 0.25;
const LATE_EFFECT = 0.5;
const SPEECH_RMS = 0.25;

export interface LogRow {
  t: number;
  name: string;
  file: string;
  result: 'played' | 'far' | 'limit' | 'busy' | 'same' | 'late' | 'missing' | 'unknown' | 'locked' | 'muted' | 'repeat';
  gain: number;
  pan: number;
  x?: number;
  z?: number;
}

interface Voice { event: SoundEvent; source: AudioBufferSourceNode; gain: GainNode; pan: StereoPannerNode; loudness: number; started: number; x?: number; z?: number; scale: number; decay?: string }

export interface PlayOptions { x?: number; z?: number; scale?: number; file?: string }

export class Mixer {
  readonly ctx: AudioContext;
  readonly effects: GainNode;
  readonly speech: GainNode;
  readonly music: GainNode;
  readonly out: AudioNode;
  private readonly duckEffects: GainNode;
  private readonly duckMusic: GainNode;
  readonly log: LogRow[] = [];
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  /** The one that was not heard for the longest time first. */
  private ready = new Map<string, AudioBuffer>();
  private held = 0;
  private voices = new Set<Voice>();
  private lastStart = new Map<string, number>();
  private lastFile = new Map<string, string>();
  /** What began in the last moments, to know a sound that is asked for twice. */
  private recent: { name: string; files: string[]; t: number; x: number; z: number }[] = [];
  private view = { x: 0, z: 0, rotation: 0, half: 25, level: 1 };

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -9;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.18;
    // The compressor adds make-up gain and lets the first milliseconds through.
    const ceiling = ctx.createGain();
    ceiling.gain.value = 0.62;
    limiter.connect(ceiling).connect(ctx.destination);
    this.out = ceiling;
    const node = (to: AudioNode): GainNode => { const g = ctx.createGain(); g.connect(to); return g; };
    this.speech = node(limiter);
    this.duckEffects = node(limiter);
    this.effects = node(this.duckEffects);
    this.duckMusic = node(limiter);
    this.music = node(this.duckMusic);
  }

  note(name: string, result: LogRow['result'], file = '', gain = 0, pan = 0, at?: PlayOptions): void {
    if (this.log.length >= 6000) this.log.splice(0, 2000);
    this.log.push({ t: performance.now(), name, file, result, gain, pan, x: at?.x, z: at?.z });
  }

  setView(x: number, z: number, rotation: number, zoom: number): void {
    // Half of what is on the screen, in world units; farther away is quieter.
    this.view = { x, z, rotation, half: Math.max(8, zoom * 0.55), level: Math.min(1, Math.max(0.45, Math.sqrt(32 / Math.max(zoom, 1)))) };
    for (const v of this.voices) {
      if (!v.event.loop || v.x === undefined || v.z === undefined) continue;
      const { gain, pan } = this.place(v.event, v);
      v.gain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.08);
      v.pan.pan.setTargetAtTime(pan, this.ctx.currentTime, 0.08);
    }
  }

  private place(event: SoundEvent, at: PlayOptions): { gain: number; pan: number } {
    const full = event.volume * (at.scale ?? 1);
    if (at.x === undefined || at.z === undefined) return { gain: full, pan: 0 };
    const { x, z, rotation, half, level } = this.view;
    const dx = at.x - x, dz = at.z - z;
    const outside = Math.max(0, Math.hypot(dx, dz) - half) / (event.range * CELL);
    const near = Math.max(0, 1 - outside);
    let gain = full * near * near * level;
    if (event.global) gain = Math.max(gain, event.minVolume * full);
    const side = dx * Math.cos(rotation) - dz * Math.sin(rotation);
    return { gain, pan: Math.max(-0.7, Math.min(0.7, side / (half * 1.3))) };
  }

  load(path: string): Promise<AudioBuffer | null> {
    let p = this.buffers.get(path);
    if (!p) {
      p = fetch(path)
        .then(async r => r.ok ? this.ctx.decodeAudioData(await r.arrayBuffer()) : null)
        .catch(() => null)
        .then(b => { if (b) this.keep(path, b); return b; });
      this.buffers.set(path, p);
    }
    return p;
  }

  /** More of the game's files have come: what was not there is asked for again. */
  forgetMissing(): void {
    for (const [path, buffer] of this.buffers) void buffer.then(there => { if (!there) this.buffers.delete(path); });
  }

  /** As long as there is room: what comes last is loaded when it is first heard. */
  preload(paths: string[]): void { for (const path of paths) later(() => this.held < ROOM ? this.load(path) : null); }

  private keep(path: string, buffer: AudioBuffer): void {
    this.ready.set(path, buffer);
    this.held += sizeOf(buffer);
    for (const [oldest, old] of this.ready) {
      if (this.held <= ROOM || oldest === path) break;
      this.ready.delete(oldest);
      this.buffers.delete(oldest);
      this.held -= sizeOf(old);
    }
  }

  /** A sound that is there already. It is then the last to go. */
  private fetchReady(path: string): AudioBuffer | undefined {
    const buffer = this.ready.get(path);
    if (buffer) { this.ready.delete(path); this.ready.set(path, buffer); }
    return buffer;
  }

  /** A random file, but never the one that played last. */
  pick(event: SoundEvent): string {
    const all = event.files;
    const files = event.loop || event.attack + event.decay < all.length ? all.slice(event.attack, all.length - event.decay) : all;
    const last = this.lastFile.get(event.name);
    const choice = files.length > 1 ? files.filter(f => f !== last) : files;
    const file = choice[Math.floor(Math.random() * choice.length)] ?? files[0];
    this.lastFile.set(event.name, file);
    return file;
  }

  play(event: SoundEvent, at: PlayOptions = {}): Voice | null {
    const { name } = event;
    if (this.ctx.state !== 'running') { this.note(name, 'locked', '', 0, 0, at); return null; }
    const { gain, pan } = this.place(event, at);
    if (gain < 0.012) { this.note(name, 'far', '', gain, pan, at); return null; }
    const now = this.ctx.currentTime;
    if (now - (this.lastStart.get(name) ?? -1) < SAME_MOMENT) { this.note(name, 'same', '', gain, pan, at); return null; }
    if (at.x !== undefined && at.z !== undefined) {
      // A shot is told by the rules and by the model's timeline, under two names: the same recording, the same place.
      const { x, z } = at;
      this.recent = this.recent.filter(r => now - r.t < TOLD_TWICE);
      if (this.recent.some(r => r.name !== name && Math.hypot(r.x - x, r.z - z) < 3 && r.files.some(f => event.files.includes(f)))) { this.note(name, 'same', '', gain, pan, at); return null; }
    }
    const same = [...this.voices].filter(v => v.event.name === name);
    if (same.length >= event.limit) {
      // A nearer one takes the place of the quietest; `interrupt` always does.
      const weakest = same.reduce((a, b) => a.loudness < b.loudness ? a : b);
      if (!event.interrupt && gain <= weakest.loudness * 1.25) { this.note(name, 'limit', '', gain, pan, at); return null; }
      this.stop(weakest);
    }
    if (this.voices.size >= MAX_VOICES) {
      const rank = (p: number, loud: number): number => p * 10 + loud;
      const weakest = [...this.voices].reduce((a, b) => rank(a.event.priority, a.loudness) < rank(b.event.priority, b.loudness) ? a : b);
      if (rank(weakest.event.priority, weakest.loudness) >= rank(event.priority, gain)) { this.note(name, 'busy', '', gain, pan, at); return null; }
      this.stop(weakest);
    }
    const file = at.file ?? this.pick(event);
    const path = SFX_PATH + file + '.ogg';
    this.lastStart.set(name, now);
    if (at.x !== undefined && at.z !== undefined) this.recent.push({ name, files: event.files, t: now, x: at.x, z: at.z });
    const buffer = this.fetchReady(path);
    if (!buffer) {
      void this.load(path).then(b => {
        if (!b) this.note(name, 'missing', file, gain, pan, at);
        else if (!event.loop && this.ctx.currentTime - now > LATE_EFFECT) this.note(name, 'late', file, gain, pan, at);
        else this.start(event, b, file, at);
      });
      return null;
    }
    return this.start(event, buffer, file, at);
  }

  private start(event: SoundEvent, buffer: AudioBuffer, file: string, at: PlayOptions): Voice {
    const { ctx } = this;
    const { gain: loudness, pan: side } = this.place(event, at);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = event.loop;
    const [low, high] = event.pitch;
    source.playbackRate.value = 1 + (low + Math.random() * (high - low)) / 100;
    const gain = ctx.createGain();
    gain.gain.value = loudness * (1 - Math.random() * event.volumeDrop);
    const pan = ctx.createStereoPanner();
    pan.pan.value = side;
    source.connect(gain).connect(pan).connect(this.effects);
    const voice: Voice = { event, source, gain, pan, loudness, started: ctx.currentTime, x: at.x, z: at.z, scale: at.scale ?? 1 };
    this.voices.add(voice);
    source.onended = () => { this.voices.delete(voice); source.disconnect(); gain.disconnect(); pan.disconnect(); };
    source.start();
    this.note(event.name, 'played', file, loudness, side, at);
    return voice;
  }

  stop(voice: Voice, fade = 0.03): void {
    this.voices.delete(voice);
    const now = this.ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setTargetAtTime(0, now, fade / 3);
    try { voice.source.stop(now + fade * 2); } catch { /* already over */ }
  }

  stopLoops(name?: string, fade = 0.4): void {
    for (const v of [...this.voices]) if (v.event.loop && (!name || v.event.name === name)) this.stop(v, fade);
  }

  /** What makes the sound has moved on. False when it is not heard. */
  moveLoop(name: string, x: number, z: number): boolean {
    const voice = [...this.voices].find(v => v.event.loop && v.event.name === name);
    if (voice) { voice.x = x; voice.z = z; }
    return voice !== undefined;
  }

  stopEffects(): void {
    for (const v of [...this.voices]) this.stop(v);
  }

  playing(name: string): boolean {
    for (const v of this.voices) if (v.event.name === name) return true;
    return false;
  }

  /** The recordings differ by 12 dB: brings speech to one loudness. */
  private speechLevel(buffer: AudioBuffer): number {
    let level = this.levels.get(buffer);
    if (level === undefined) {
      const data = buffer.getChannelData(0);
      const size = Math.floor(buffer.sampleRate * 0.05);
      const blocks: number[] = [];
      for (let i = 0; i + size <= data.length; i += size) {
        let sum = 0;
        for (let k = i; k < i + size; k++) sum += data[k] * data[k];
        blocks.push(sum / size);
      }
      // Pauses do not count: only blocks within 20 dB of the loudest.
      const loudest = Math.max(1e-6, ...blocks);
      const spoken = blocks.filter(b => b > loudest / 100);
      const rms = Math.sqrt(spoken.reduce((a, b) => a + b, 0) / Math.max(1, spoken.length));
      level = Math.max(0.5, Math.min(1.8, SPEECH_RMS / Math.max(rms, 1e-3)));
      this.levels.set(buffer, level);
    }
    return level;
  }
  private levels = new WeakMap<AudioBuffer, number>();

  /** One spoken line. Resolves with its handle, or null when it is not there. */
  async speak(path: string, volume: number, bus: GainNode = this.speech): Promise<{ seconds: number; stop: () => void } | null> {
    const buffer = this.fetchReady(path) ?? await this.load(path);
    if (!buffer || this.ctx.state !== 'running') return null;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const gain = this.ctx.createGain();
    gain.gain.value = volume * this.speechLevel(buffer);
    source.connect(gain).connect(bus);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    source.start();
    return {
      seconds: buffer.duration,
      stop: () => { gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02); try { source.stop(this.ctx.currentTime + 0.1); } catch { /* over */ } },
    };
  }

  /** Lower music and effects a little while somebody speaks. */
  duck(seconds: number): void {
    const now = this.ctx.currentTime;
    for (const [bus, level] of [[this.duckMusic, 0.5], [this.duckEffects, 0.72]] as const) {
      bus.gain.cancelScheduledValues(now);
      bus.gain.setTargetAtTime(level, now, 0.06);
      bus.gain.setTargetAtTime(1, now + seconds, 0.25);
    }
  }
}
