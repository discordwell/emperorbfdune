/**
 * Plays samples: places each by the ear, keeps to the original's limits per
 * event and lets the important sound win when there are too many. Everything
 * it is asked for is in `log`.
 *
 *   places on the battlefield -> evened -> ducked -> effects slider ---+
 *   panel, menus ----------------------> ducked -> effects slider ---+
 *   units ------------------------------------------> voices slider ---+-> limiter
 *   announcer, story -> ducked ----------------------> voices slider ---+
 *   music -------------> ducked ---------------------> music slider ----+
 */
import { fetchAhead, openFile } from '../import/files';
import { later } from '../utils/Later';
import { Ducking, type Speaker } from './Ducking';
import { amplitude, panned, type Ear } from './Loudness';
import type { SoundEvent } from './SoundTables';

/** Where a recording of the tables lies. */
export const pathOf = (file: string): string => `/assets/audio/sfx/${file}.ogg`;
/** As many as the original has channels. */
const MAX_VOICES = 16;
/** Sounds are large when they are unpacked. So many bytes of them stay, and what comes next in any case. */
const ROOM = 40e6;
/** Packed they are small: all but the long speeches stay, and are unpacked in a few milliseconds. */
const SHORT = 100e3;
const sizeOf = (buffer: AudioBuffer): number => buffer.length * buffer.numberOfChannels * 4;
/** The same event again within this time is one sound: together they would only hum. */
const SAME_MOMENT = 0.045;
const TOLD_TWICE = 0.25;
const LATE_EFFECT = 0.3;
/** A new sound takes the place of one of which less than a third is left. */
const GIVES_WAY = 3;
const SPEECH_RMS = 0.29;
/** Guns of one kind are not quite alike. */
const DETUNE = 0.04;

export interface LogRow {
  t: number;
  name: string;
  file: string;
  result: 'played' | 'far' | 'limit' | 'busy' | 'same' | 'late' | 'missing' | 'unknown' | 'locked' | 'muted' | 'repeat' | 'stolen';
  gain: number;
  pan: number;
  x?: number;
  z?: number;
}

interface Voice { event: SoundEvent; source: AudioBufferSourceNode; gain: GainNode; pan: StereoPannerNode | null; loudness: number; started: number; seconds: number; x?: number; z?: number; scale: number }
/** What a recording is like: seconds of silence before it begins, and how loud somebody speaks in it. */
interface Nature { head: number; rms: number }
type Slider = 'music' | 'effects' | 'voices';

export interface PlayOptions { x?: number; z?: number; scale?: number; file?: string }

export class Mixer {
  readonly ctx: AudioContext;
  readonly field: GainNode;
  readonly panel: GainNode;
  readonly units: GainNode;
  readonly announcer: GainNode;
  readonly music: GainNode;
  readonly out: AudioNode;
  readonly sliders: Record<Slider, GainNode>;
  readonly log: LogRow[] = [];
  private readonly ducking: Ducking;
  private readonly packed = new Map<string, Promise<ArrayBuffer | null>>();
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  /** The one that was not heard for the longest time first. */
  private ready = new Map<string, AudioBuffer>();
  private held = 0;
  private voices = new Set<Voice>();
  private lastStart = new Map<string, number>();
  /** The recording of each event that will be heard next: it is unpacked before it is asked for. */
  private coming = new Map<string, string>();
  /** What began in the last moments, to know a sound that is asked for twice. */
  private recent: { name: string; files: string[]; t: number; x: number; z: number }[] = [];
  private natures = new WeakMap<AudioBuffer, Nature>();
  private ear: Ear = () => ({ level: 1, side: 0 });

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    const node = (to: AudioNode, level = 1): GainNode => { const g = ctx.createGain(); g.gain.value = level; g.connect(to); return g; };
    // A compressor adds gain of its own, which the node after it takes away again
    const squeeze = (to: AudioNode, { threshold, knee, ratio, attack, release, after }: Record<'threshold' | 'knee' | 'ratio' | 'attack' | 'release' | 'after', number>): AudioNode => {
      const c = ctx.createDynamicsCompressor();
      Object.entries({ threshold, knee, ratio, attack, release }).forEach(([key, value]) => { c[key as 'knee'].value = value; });
      c.connect(node(to, after));
      return c;
    };
    this.out = node(ctx.destination);
    // Only for the peaks
    const limiter = squeeze(this.out, { threshold: -5, knee: 3, ratio: 20, attack: 0.001, release: 0.12, after: 0.77 });
    this.sliders = { music: node(limiter), effects: node(limiter), voices: node(limiter) };
    const duckEffects = node(this.sliders.effects), duckAnnouncer = node(this.sliders.voices), duckMusic = node(this.sliders.music);
    // Fifty guns are more than five, but not ten times as loud
    this.field = node(squeeze(duckEffects, { threshold: -18, knee: 12, ratio: 3, attack: 0.008, release: 0.25, after: 0.58 }));
    this.panel = node(duckEffects);
    this.units = node(this.sliders.voices);
    this.announcer = node(duckAnnouncer);
    this.music = node(duckMusic);
    this.ducking = new Ducking(ctx, { effects: duckEffects.gain, music: duckMusic.gain, announcer: duckAnnouncer.gain });
  }

  setVolume(slider: Slider, volume: number): void {
    this.sliders[slider].gain.setTargetAtTime(amplitude(volume), this.ctx.currentTime, 0.02);
  }

  note(name: string, result: LogRow['result'], file = '', gain = 0, pan = 0, at?: PlayOptions): void {
    if (this.log.length >= 6000) this.log.splice(0, 2000);
    this.log.push({ t: performance.now(), name, file, result, gain, pan, x: at?.x, z: at?.z });
  }

  listenWith(ear: Ear): void { this.ear = ear; }

  /** The view has moved: what goes on sounding moves with it. */
  follow(): void {
    for (const v of this.voices) {
      if (!v.pan || !v.event.loop) continue;
      const { gain, pan } = this.place(v.event, v), p = panned(pan), now = this.ctx.currentTime;
      v.gain.gain.setTargetAtTime(gain * p.gain, now, 0.08);
      v.pan.pan.setTargetAtTime(p.pan, now, 0.08);
    }
  }

  private place(event: SoundEvent, at: PlayOptions): { gain: number; pan: number } {
    const scale = at.scale ?? 1;
    if (at.x === undefined || at.z === undefined) return { gain: amplitude(event.volume * scale), pan: 0 };
    const { level, side } = this.ear(at.x, at.z);
    return { gain: amplitude(event.volume * scale * (event.global ? Math.max(level, event.minVolume) : level)), pan: side };
  }

  load(path: string): Promise<AudioBuffer | null> {
    let p = this.buffers.get(path);
    if (!p) {
      p = this.fetchPacked(path)
        .then(bytes => bytes && this.ctx.decodeAudioData(bytes))
        .catch(() => null)
        .then(b => { if (b) this.keep(path, b); return b; });
      this.buffers.set(path, p);
    }
    return p;
  }

  /** Once from the server, however many ask at the same time. Unpacking uses the bytes up: everybody gets a copy. */
  private async fetchPacked(path: string): Promise<ArrayBuffer | null> {
    let coming = this.packed.get(path);
    if (!coming) {
      coming = openFile(path).then(file => file && file.buffer);
      this.packed.set(path, coming);
    }
    const bytes = await coming.catch(() => null);
    if (!bytes || bytes.byteLength > SHORT) this.packed.delete(path);
    return bytes && bytes.slice(0);
  }

  /** More of the game's files have come: what was not there is asked for again. */
  forgetMissing(): void {
    for (const [path, buffer] of this.buffers) void buffer.then(there => { if (!there) this.buffers.delete(path); });
  }

  /** Unpacked as long as there is room. */
  preload(paths: string[]): void {
    const fresh = paths.filter(path => !this.buffers.has(path) && !this.packed.has(path));
    void fetchAhead(fresh);
    for (const path of fresh) later(() => this.held < ROOM ? this.load(path) : this.fetchPacked(path));
  }

  private keep(path: string, buffer: AudioBuffer): void {
    this.ready.set(path, buffer);
    this.held += sizeOf(buffer);
    const next = new Set([...this.coming.values()].map(pathOf));
    for (const [oldest, old] of this.ready) {
      if (this.held <= ROOM || oldest === path) break;
      if (next.has(oldest)) continue;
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
    const file = this.coming.get(event.name) ?? this.draw(event);
    this.prepare(event, file);
    return file;
  }

  /** Decides what will be heard next and unpacks it. */
  prepare(event: SoundEvent, last?: string): void {
    const next = this.draw(event, last);
    this.coming.set(event.name, next);
    void this.load(pathOf(next));
  }

  private draw({ files: all, loop, attack, decay }: SoundEvent, last?: string): string {
    const files = loop || attack + decay < all.length ? all.slice(attack, all.length - decay) : all;
    const choice = files.length > 1 ? files.filter(f => f !== last) : files;
    return choice[Math.floor(Math.random() * choice.length)] ?? files[0];
  }

  /** What is left of a voice to be heard. */
  private rest(voice: Voice): number {
    return voice.event.loop ? voice.loudness : voice.loudness * Math.max(0, 1 - (this.ctx.currentTime - voice.started) / voice.seconds);
  }
  /** So little is a voice worth against another: the end of an explosion, or the fifth gun of a kind where others are not heard at all. */
  private worth(voice: Voice): number { return this.rest(voice) / this.voicesOf(voice.event.name).length; }
  private voicesOf(name: string): Voice[] { return [...this.voices].filter(v => v.event.name === name); }

  play(event: SoundEvent, at: PlayOptions = {}): Voice | null {
    const { name } = event;
    if (this.ctx.state !== 'running') { this.note(name, 'locked', '', 0, 0, at); return null; }
    const { gain, pan } = this.place(event, at);
    if (gain <= 0) { this.note(name, 'far', '', gain, pan, at); return null; }
    const now = this.ctx.currentTime;
    if (now - (this.lastStart.get(name) ?? -1) < SAME_MOMENT) { this.note(name, 'same', '', gain, pan, at); return null; }
    if (at.x !== undefined && at.z !== undefined) {
      // A shot is told by the rules and by the model's timeline, under two names: the same recording, the same place.
      const { x, z } = at;
      this.recent = this.recent.filter(r => now - r.t < TOLD_TWICE);
      if (this.recent.some(r => r.name !== name && Math.hypot(r.x - x, r.z - z) < 3 && r.files.some(f => event.files.includes(f)))) { this.note(name, 'same', '', gain, pan, at); return null; }
    }
    const same = this.voicesOf(name);
    if (same.length >= event.limit) {
      // A nearer one takes the place of the one of which the least is left; `interrupt` always does.
      const weakest = same.reduce((a, b) => this.rest(a) < this.rest(b) ? a : b);
      if (!event.interrupt && gain <= this.rest(weakest) * GIVES_WAY) { this.note(name, 'limit', '', gain, pan, at); return null; }
      this.steal(weakest);
    }
    if (this.voices.size >= MAX_VOICES) {
      const weakest = [...this.voices].reduce((a, b) => (a.event.priority - b.event.priority || this.worth(a) - this.worth(b)) < 0 ? a : b);
      const above = event.priority - weakest.event.priority;
      if (above < 0 || (above === 0 && gain / (this.voicesOf(name).length + 1) <= this.worth(weakest) * GIVES_WAY)) { this.note(name, 'busy', '', gain, pan, at); return null; }
      this.steal(weakest);
    }
    const file = at.file ?? this.pick(event);
    const path = pathOf(file);
    this.lastStart.set(name, now);
    if (at.x !== undefined && at.z !== undefined) this.recent.push({ name, files: event.files, t: now, x: at.x, z: at.z });
    const buffer = this.fetchReady(path);
    if (!buffer) {
      void this.load(path).then(b => {
        if (!b) this.note(name, 'missing', file, gain, pan, at);
        // A loop is asked for again and again as long as it is meant to go on
        else if (event.loop || this.ctx.currentTime - now > LATE_EFFECT) this.note(name, 'late', file, gain, pan, at);
        else this.start(event, b, file, at);
      });
      return null;
    }
    return this.start(event, buffer, file, at);
  }

  private start(event: SoundEvent, buffer: AudioBuffer, file: string, at: PlayOptions): Voice {
    const { ctx } = this;
    const { gain: loudness, pan: side } = this.place(event, at);
    const isPlaced = at.x !== undefined;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = event.loop;
    const [low, high] = event.pitch;
    source.playbackRate.value = 1 + (low + Math.random() * (high - low)) / 100 + (isPlaced && !event.loop ? (Math.random() - 0.5) * DETUNE : 0);
    const gain = ctx.createGain();
    gain.gain.value = loudness * amplitude(1 - Math.random() * event.volumeDrop);
    let pan: StereoPannerNode | null = null;
    if (isPlaced) {
      const p = panned(side);
      pan = ctx.createStereoPanner();
      pan.pan.value = p.pan;
      gain.gain.value *= p.gain;
      source.connect(gain).connect(pan).connect(this.field);
    } else source.connect(gain).connect(this.panel);
    const voice: Voice = { event, source, gain, pan, loudness, started: ctx.currentTime, seconds: buffer.duration, x: at.x, z: at.z, scale: at.scale ?? 1 };
    this.voices.add(voice);
    source.onended = () => { this.voices.delete(voice); source.disconnect(); gain.disconnect(); pan?.disconnect(); };
    source.start(0, event.loop ? 0 : this.natureOf(buffer).head);
    this.note(event.name, 'played', file, loudness, side, at);
    return voice;
  }

  private steal(voice: Voice): void {
    this.note(voice.event.name, 'stolen', '', this.rest(voice));
    this.stop(voice);
  }

  stop(voice: Voice, fade = 0.03): void {
    this.voices.delete(voice);
    const now = this.ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setTargetAtTime(0, now, fade / 3);
    try { voice.source.stop(now + fade * 2); } catch { /* already over */ }
  }

  stopLoops(): void {
    for (const v of [...this.voices]) if (v.event.loop) this.stop(v, 0.4);
  }

  /** What made the sound has come to rest: some loops have a last recording for it. */
  endLoop(name: string, fade: number): void {
    for (const v of [...this.voices]) {
      const { event } = v;
      if (!event.loop || event.name !== name) continue;
      this.stop(v, fade);
      if (event.decay > 0) this.play({ ...event, name: `${name}:end`, loop: false, files: event.files.slice(-event.decay), attack: 0, decay: 0 }, { x: v.x, z: v.z, scale: v.scale });
    }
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

  private natureOf(buffer: AudioBuffer): Nature {
    let nature = this.natures.get(buffer);
    if (!nature) {
      const data = buffer.getChannelData(0);
      const size = Math.max(1, Math.floor(buffer.sampleRate * 0.005));
      const blocks: number[] = [];
      for (let i = 0; i < data.length; i += size) {
        let sum = 0;
        for (let k = i; k < i + size && k < data.length; k++) sum += data[k] * data[k];
        blocks.push(sum / size);
      }
      const loudest = Math.max(1e-6, ...blocks);
      // Silence is what lies 40 dB below the loudest; pauses, which do not count for the loudness, 20 dB
      const first = blocks.findIndex(b => b > loudest * 1e-4);
      const spoken = blocks.filter(b => b > loudest / 100);
      nature = { head: Math.max(0, first - 1) * size / buffer.sampleRate, rms: Math.sqrt(spoken.reduce((a, b) => a + b, 0) / Math.max(1, spoken.length)) };
      this.natures.set(buffer, nature);
    }
    return nature;
  }

  /** One spoken line, above everything else. Resolves with its handle, or null when it is not there. */
  async speak(path: string, volume: number, speaker: Speaker): Promise<{ seconds: number; stop: () => void } | null> {
    const buffer = this.fetchReady(path) ?? await this.load(path);
    if (!buffer || this.ctx.state !== 'running') return null;
    const { head, rms } = this.natureOf(buffer);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const gain = this.ctx.createGain();
    // The recordings differ by 12 dB: all speech has one loudness
    gain.gain.value = amplitude(volume) * Math.max(0.5, Math.min(2.5, SPEECH_RMS / Math.max(rms, 1e-3)));
    source.connect(gain).connect(speaker === 'unit' ? this.units : this.announcer);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    source.start(0, head);
    const seconds = buffer.duration - head;
    const release = this.ducking.under(speaker, seconds);
    return {
      seconds,
      stop: () => { release(); gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02); try { source.stop(this.ctx.currentTime + 0.1); } catch { /* over */ } },
    };
  }
}
