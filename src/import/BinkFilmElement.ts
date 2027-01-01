// <bink-film> plays the original's films, because no browser plays Bink. It has what FilmPlayer.ts needs under the names that a <video> has for it.

import type { FilmNews, FilmOrder } from './film.worker';

/** The sound begins this much later than asked for, so that the first piece is not late. */
const LEAD = 0.05;

export class BinkFilmElement extends HTMLElement {
  private readonly canvas = document.createElement('canvas');
  private readonly brush = this.canvas.getContext('2d')!;
  private worker: Worker | null = null;
  private context: AudioContext | null = null;
  private gain: GainNode | null = null;
  private opened: (FilmNews & { kind: 'opened' }) | null = null;
  private pictures: { frame: number; pixels: ArrayBuffer }[] = [];
  private sounds: Float32Array<ArrayBuffer>[][] = [];
  /** When the film began, by the clock of the sound, and how much of the sound is in place. */
  private start: number | null = null;
  private samples = 0;
  private loop = 0;
  private loudness = 1;
  private isPaused = false;

  connectedCallback(): void {
    this.canvas.style.cssText = 'display:block;width:100%;height:100%';
    this.append(this.canvas);
    document.addEventListener('visibilitychange', this.followPage);
  }

  disconnectedCallback(): void {
    document.removeEventListener('visibilitychange', this.followPage);
    this.load();
  }

  set src(address: string) {
    this.load();
    this.worker = new Worker('/dist/film.worker.js');
    this.worker.onmessage = ({ data }: MessageEvent<FilmNews>) => this.hear(data);
    this.worker.onerror = () => this.dispatchEvent(new Event('error'));
    this.order({ kind: 'open', address });
  }

  get volume(): number { return this.loudness; }
  set volume(volume: number) {
    this.loudness = volume;
    if (this.gain) this.gain.gain.value = volume;
  }

  get currentTime(): number {
    return this.context && this.start !== null ? Math.max(0, this.context.currentTime - this.start) : 0;
  }

  /** In seconds, 0 until the film is open. */
  get duration(): number { return this.opened ? this.opened.frames * this.opened.secondsAFrame : 0; }
  get paused(): boolean { return this.isPaused; }

  /** Lets go of the film. */
  load(): void {
    cancelAnimationFrame(this.loop);
    this.isPaused = false;
    this.worker?.terminate();
    void this.context?.close();
    this.worker = this.context = this.gain = this.opened = this.start = null;
    this.pictures = [];
    this.sounds = [];
    this.samples = 0;
  }

  async play(): Promise<void> {
    this.isPaused = false;
    const context = this.context ??= new AudioContext({ sampleRate: 44100 });
    // Before the first click a page may not be heard. The promise then waits for ever.
    await Promise.race([context.resume(), new Promise(resolve => setTimeout(resolve, 300))]);
    if (context !== this.context) return;
    if (context.state !== 'running') throw new DOMException('Needs a click', 'NotAllowedError');
    this.gain ??= new GainNode(context, { gain: this.loudness });
    this.gain.connect(context.destination);
    cancelAnimationFrame(this.loop);
    this.loop = requestAnimationFrame(this.show);
  }

  pause(): void {
    this.isPaused = true;
    cancelAnimationFrame(this.loop);
    void this.context?.suspend();
  }

  private followPage = (): void => {
    if (this.start === null || this.isPaused) return;
    if (document.hidden) void this.context?.suspend();
    else void this.context?.resume();
  };

  private order(order: FilmOrder, move: Transferable[] = []): void {
    this.worker?.postMessage(order, move);
  }

  private hear(news: FilmNews): void {
    switch (news.kind) {
      case 'opened':
        this.opened = news;
        this.canvas.width = news.width;
        this.canvas.height = news.height;
        break;
      case 'picture': this.pictures.push(news); break;
      case 'sound':
        this.sounds.push(news.channels);
        if (this.start !== null) this.placeSound();
        break;
      case 'failed':
        console.warn(news.reason);
        this.dispatchEvent(new Event('error'));
    }
  }

  private placeSound(): void {
    const { context, gain, opened, start } = this;
    if (!context || !gain || !opened?.soundRate || start === null) return;
    for (const channels of this.sounds.splice(0)) {
      const buffer = new AudioBuffer({ length: channels[0].length, sampleRate: opened.soundRate, numberOfChannels: channels.length });
      channels.forEach((channel, i) => buffer.copyToChannel(channel, i));
      const source = new AudioBufferSourceNode(context, { buffer });
      source.connect(gain);
      const when = start + this.samples / opened.soundRate;
      const missed = Math.max(0, context.currentTime - when);
      if (missed < buffer.duration) source.start(Math.max(when, context.currentTime), missed);
      this.samples += buffer.length;
    }
  }

  private show = (): void => {
    this.loop = requestAnimationFrame(this.show);
    const { context, opened, pictures } = this;
    if (!context || !opened || (this.start === null && pictures.length === 0)) return;
    if (this.start === null) {
      this.start = context.currentTime + LEAD;
      this.placeSound();
    }
    const due = Math.floor(this.currentTime / opened.secondsAFrame);
    let picture: (typeof pictures)[number] | undefined;
    while (pictures.length > 0 && pictures[0].frame <= due) {
      if (picture) this.order({ kind: 'next', pixels: picture.pixels }, [picture.pixels]);
      picture = pictures.shift();
    }
    if (picture) {
      this.brush.putImageData(new ImageData(new Uint8ClampedArray(picture.pixels), opened.width, opened.height), 0, 0);
      this.order({ kind: 'next', pixels: picture.pixels }, [picture.pixels]);
      this.dispatchEvent(new Event('timeupdate'));
    }
    if (due >= opened.frames) {
      cancelAnimationFrame(this.loop);
      this.dispatchEvent(new Event('ended'));
    }
  };
}

customElements.define('bink-film', BinkFilmElement);

declare global {
  interface HTMLElementTagNameMap { 'bink-film': BinkFilmElement }
}
