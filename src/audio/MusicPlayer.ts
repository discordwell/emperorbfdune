/**
 * Music from the original's list: the house's own pieces in the order of the
 * campaign, menu, map and score pieces on their screens, soft changes between.
 * Each comes from the best place that has it: MusicPlaces.ts.
 */
import type { Mixer } from './Mixer';
import { battleTracks } from './BattleMusic';
import type { MusicPlace, PlaceOfMusic } from './MusicPlaces';
import type { MusicTrack } from './SoundTables';

const FADE = 1.6;

interface Playing { track: MusicTrack; from: PlaceOfMusic; element: HTMLAudioElement; gain: GainNode }

/** 'title' is the main menu. The others have a piece for each house. */
export type MusicScene = 'title' | 'menu' | 'map' | 'score' | 'battle';

export class MusicPlayer {
  private now: Playing | null = null;
  private list: MusicTrack[] = [];
  private next = 0;
  /** Not everybody has the discs of all houses. */
  private readonly missing = new Set<MusicTrack>();

  /** `placesOf` names where a piece may be, the best first. `onChange`: another one is heard, or none. */
  constructor(private mixer: Mixer, private tracks: MusicTrack[], private placesOf: (track: MusicTrack) => MusicPlace[], private onChange: () => void) {}

  /** `phase` of the campaign, for its battles. */
  play(scene: MusicScene, house: string, phase: number | null = null): void {
    if (scene === 'battle') {
      this.list = battleTracks(this.tracks, house, phase, n => Math.floor(Math.random() * n));
    } else {
      // The pieces of a house lie on its own disc: without it the common ones stand in
      const names = scene === 'title' ? ['inmenu'] : [house.toLowerCase() + scene, `in${scene}`, 'inmenu'];
      this.list = names.flatMap(name => this.tracks.find(t => t.name === name) ?? []);
    }
    this.next = 0;
    const first = this.list.find(track => !this.missing.has(track));
    if (first && this.now?.track === first && !this.now.element.paused) return;
    this.advance();
  }

  private advance = (): void => {
    this.fadeOut();
    for (let left = this.list.length; left > 0; left--) {
      const track = this.list[this.next++ % this.list.length];
      if (!this.missing.has(track)) return this.begin(track);
    }
  };

  private begin(track: MusicTrack): void {
    const places = this.placesOf(track);
    const element = new Audio(places[0].address);
    element.loop = track.loop;
    const { ctx } = this.mixer;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(track.volume, ctx.currentTime + FADE);
    ctx.createMediaElementSource(element).connect(gain).connect(this.mixer.music);
    const playing: Playing = { track, from: places[0].from, element, gain };
    const start = (): void => {
      element.play().then(() => {
        this.mixer.note(`music:${track.name}`, 'played', track.file, track.volume);
        this.onChange();
      }, () => {});
    };
    element.addEventListener('ended', () => { if (this.now === playing) this.advance(); });
    element.addEventListener('error', () => {
      if (!element.hasAttribute('src')) return; // faded out
      places.shift();
      if (places.length > 0) {
        playing.from = places[0].from;
        element.src = places[0].address;
        if (this.now === playing) start();
        return;
      }
      this.mixer.note(`music:${track.name}`, 'missing', track.file);
      this.missing.add(track);
      if (this.now === playing) this.advance();
    });
    this.now = playing;
    start();
  }

  private fadeOut(): void {
    const old = this.now;
    this.now = null;
    if (!old) return;
    this.onChange();
    old.gain.gain.cancelScheduledValues(this.mixer.ctx.currentTime);
    old.gain.gain.setTargetAtTime(0, this.mixer.ctx.currentTime, FADE / 4);
    setTimeout(() => { old.element.pause(); old.element.removeAttribute('src'); old.gain.disconnect(); }, FADE * 1000);
  }

  /** Another disc has come, or the server has opened. */
  forgetMissing(): void {
    this.missing.clear();
    if (!this.now) this.advance();
  }

  pause(): void { this.now?.element.pause(); }
  resume(): void { void this.now?.element.play().catch(() => {}); }

  stop(): void { this.list = []; this.fadeOut(); }

  /** What is heard: its title, which the pieces of the menus have not got, and where it comes from. */
  get heard(): { title: string | null; from: PlaceOfMusic } | null {
    if (!this.now || this.now.element.paused) return null;
    const { track: { title }, from } = this.now;
    return { title: title && title.toLowerCase() !== 'no title' ? title : null, from };
  }
}
