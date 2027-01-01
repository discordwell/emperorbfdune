/**
 * Music from the original's list: the house's own pieces in the order of the
 * campaign, menu, map and score pieces on their screens, soft changes between.
 */
import type { Mixer } from './Mixer';
import { battleTracks } from './BattleMusic';
import type { MusicTrack } from './SoundTables';

const MUSIC_PATH = '/assets/audio/music/';
const FADE = 1.6;

interface Playing { track: MusicTrack; element: HTMLAudioElement; gain: GainNode }

/** 'title' is the main menu. The others have a piece for each house. */
export type MusicScene = 'title' | 'menu' | 'map' | 'score' | 'battle';

export class MusicPlayer {
  private now: Playing | null = null;
  private list: MusicTrack[] = [];
  private next = 0;
  /** Not everybody has the discs of all houses. */
  private readonly missing = new Set<MusicTrack>();

  constructor(private mixer: Mixer, private tracks: MusicTrack[]) {}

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
    this.list = this.list.filter(track => !this.missing.has(track));
    if (this.list.length > 0 && this.now?.track === this.list[0] && !this.now.element.paused) return;
    this.advance();
  }

  private advance = (): void => {
    this.fadeOut();
    if (this.list.length === 0) return;
    let track = this.list[this.next++ % this.list.length];
    for (let left = this.list.length; left > 1 && this.missing.has(track); left--) track = this.list[this.next++ % this.list.length];
    const element = new Audio(`${MUSIC_PATH}${encodeURIComponent(track.file)}.mp3`);
    element.loop = track.loop;
    const { ctx } = this.mixer;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(track.volume, ctx.currentTime + FADE);
    ctx.createMediaElementSource(element).connect(gain).connect(this.mixer.music);
    const playing: Playing = { track, element, gain };
    element.addEventListener('ended', () => { if (this.now === playing) this.advance(); });
    element.addEventListener('error', () => {
      if (!element.hasAttribute('src')) return; // faded out
      this.mixer.note(`music:${track.name}`, 'missing', track.file);
      this.missing.add(track);
      if (this.now === playing && this.list.some(other => !this.missing.has(other))) this.advance();
    });
    this.now = playing;
    element.play().then(() => { this.mixer.note(`music:${track.name}`, 'played', track.file, track.volume); }, () => {});
  };

  private fadeOut(): void {
    const old = this.now;
    this.now = null;
    if (!old) return;
    old.gain.gain.cancelScheduledValues(this.mixer.ctx.currentTime);
    old.gain.gain.setTargetAtTime(0, this.mixer.ctx.currentTime, FADE / 4);
    setTimeout(() => { old.element.pause(); old.element.removeAttribute('src'); old.gain.disconnect(); }, FADE * 1000);
  }

  /** Another disc has come. */
  forgetMissing(): void { this.missing.clear(); }

  pause(): void { this.now?.element.pause(); }
  resume(): void { void this.now?.element.play().catch(() => {}); }

  stop(): void { this.list = []; this.fadeOut(); }

  /** The title a player may see; menu pieces have none. */
  get title(): string | null {
    const t = this.now?.track.title;
    return t && t.toLowerCase() !== 'no title' ? t : null;
  }
}
