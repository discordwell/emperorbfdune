/**
 * What people say to the player during a mission: the mentat, the Fremen, the enemy. One line at a time over the panel
 * of the selection, long enough to read it, with its recording where the player's discs have one. In the lesson the task
 * stands above them until it is done. A click opens what was said before. Also the clock of missions that count down.
 */
import type { House } from '../campaign/Arrakis';
import { getTerritoryName, type MissionMessage } from '../campaign/CampaignData';
import { addPlace, type Place } from '../campaign/PointedPlaces';
import type { GameContext } from '../core/GameContext';
import { mentat } from './campaign/Portraits';
import { button, el } from './dom';
import { glyph } from './glyphs';

const COLOURS: Record<string, string> = { Mentat: '#ffc65a', Fremen: '#8fd0ff', Sardaukar: '#d3a6ff', Guild: '#ff9a4d', Smuggler: '#b4e494' };
/** More than any mission says */
const HISTORY = 60;

/** What the pupil of the lesson has to do. */
export interface Task {
  step: number;
  of: number;
  text: string;
  /** So many of so many; of 100 it is a part of the work */
  count: [have: number, want: number, what?: string] | null;
  done: boolean;
}

/** Plays the recording of a line and says how long it is in seconds; null when there is none. */
export type VoiceOver = (key: string) => Promise<number> | null;

export class MissionReport {
  static readonly state = ['said', 'task', 'places', 'clockText', 'filming'];

  /** What can be read again, the oldest first */
  said: MissionMessage[] = [];
  /** What is to be done now, until it is done */
  task: Task | null = null;
  /** Where the mission points at, see campaign/PointedPlaces.ts */
  places: Place[] = [];
  private clockText: string | null = null;
  private filming = false;
  private waiting: MissionMessage[] = [];
  private speaking = false;
  /** The line that is shown now makes room */
  private isCut = false;
  private readonly face = el('span', 'report-face');
  private readonly line = el('p');
  private readonly history = el('div', 'report-history');
  private readonly job = el('div', 'report-task');
  private readonly box: HTMLElement;
  private readonly clock = document.getElementById('objective')!;

  constructor(private readonly ctx: GameContext, private readonly voice: VoiceOver, house: House) {
    this.face.append(mentat(house));
    this.history.hidden = true;
    this.job.hidden = true;
    const line = button('report-line', [this.face, this.line], () => {
      this.history.hidden = !this.history.hidden;
      this.history.scrollTop = this.history.scrollHeight;
    }), away = button('report-away', glyph('close', 16), () => { this.isCut = true; });
    away.setAttribute('aria-label', 'Enough of this');
    this.box = el('div', 'live', [this.history, this.job, el('div', 'report-now', [line, away])]);
    this.box.id = 'mission-report';
    document.getElementById('lower')!.prepend(this.box);
  }

  say(message: MissionMessage): void {
    if (!message.passing) this.said.push({ ...message }); // its own copy: a line may come twice, and a save tells one object from two
    if (this.said.length > HISTORY) this.said.shift();
    if (message.urgent) {
      this.waiting = [];
      this.isCut = true;
    }
    this.waiting.push(message);
    if (!this.speaking) void this.speak();
  }

  /** Null takes it away. */
  setTask(task: Task | null): void {
    const old = this.task;
    this.task = task;
    this.job.hidden = task === null;
    this.box.classList.toggle('has-task', task !== null);
    if (!task || (this.job.childElementCount > 0 && JSON.stringify(old) === JSON.stringify(task))) return;
    const head = el('b', '', task.done ? 'Done' : `To do, ${task.step} of ${task.of}`), text = el('span', '', task.text), parts: HTMLElement[] = [head, text];
    if (task.count && !task.done) {
      const [have, want, what] = task.count, full = el('i');
      full.style.width = `${Math.min(100, have / Math.max(1, want) * 100)}%`;
      parts.push(el('div', 'count', [full, el('span', '', want === 100 ? `${have} %` : `${have} of ${want}${what ? ` ${what}` : ''}`)]));
    }
    this.job.replaceChildren(...parts);
    this.job.classList.toggle('done', task.done);
  }

  /** Shows or changes the countdown; null takes it away. */
  setClock(text: string | null): void {
    this.clockText = text;
    this.clock.hidden = text === null;
    this.clock.textContent = text ?? '';
  }

  reinforcements(from: number, state: 'approaching' | 'arrived'): void {
    this.say({
      key: state === 'approaching' ? 'ReinforceAppNew' : 'ReinforceArrNew', passing: true,
      text: `Mentat : Reinforcements ${state === 'approaching' ? 'are approaching' : 'have arrived'} from ${getTerritoryName(from)}`,
    });
  }

  pointAt(place: Place): void {
    this.places = addPlace(this.places, place);
  }

  /** While a mission shows a scene the controls are put away. */
  setFilm(on: boolean): void {
    this.filming = on;
    this.onFilm(on);
  }

  /** Whoever takes orders from the player stops meanwhile, see MissionFilm.ts. */
  onFilm: (on: boolean) => void = () => {};

  /** Shows again what a loaded game was showing. */
  restorePicture(): void {
    this.history.replaceChildren(...this.said.map(message => lineOf(message)));
    this.setClock(this.clockText);
    this.setTask(this.task);
    this.setFilm(this.filming);
    this.rest();
  }

  private async speak(): Promise<void> {
    this.speaking = true;
    for (let message = this.waiting.shift(); message; message = this.waiting.shift()) {
      this.isCut = false;
      const { speaker, text } = splitSpeaker(message.text);
      this.box.classList.toggle('passing', message.passing === true);
      this.show(speaker === 'Mentat' && !message.passing, lineOf(message), COLOURS[speaker] ?? 'var(--line)');
      if (!message.passing) this.history.append(lineOf(message));
      while (this.history.childElementCount > HISTORY) this.history.firstElementChild!.remove();
      const spoken = message.silent ? null : await this.voice(message.key);
      const reading = 2.5 + text.length * 0.055;
      await this.pause(staysFor(spoken ? spoken + 0.6 : 0, reading, this.waiting.length > 0, message.silent === true));
    }
    this.speaking = false;
    this.rest();
  }

  /** Seconds in which the battle runs: behind the pause menu no line comes and goes unread. */
  private async pause(seconds: number): Promise<void> {
    const { game } = this.ctx;
    for (let left = seconds, then = performance.now(), tick = game.getTickCount(); left > 0 && !this.isCut;) {
      await new Promise(resolve => setTimeout(resolve, 100));
      const now = performance.now(), ran = (game.getTickCount() - tick) / 25 / game.getSpeed();
      left -= Math.max(game.isPaused() ? 0 : (now - then) / 1000, ran);
      then = now;
      tick = game.getTickCount();
    }
  }

  /** Nobody speaks: only the task of the lesson stays. */
  private rest(): void {
    this.box.classList.remove('open');
    this.history.hidden = true;
  }

  private show(hasFace: boolean, line: HTMLElement, colour: string): void {
    this.face.hidden = !hasFace;
    this.line.replaceChildren(...line.childNodes);
    this.box.style.setProperty('--c', colour);
    this.box.classList.add('open');
  }
}

/**
 * Seconds a line stays. Nobody is hurried while nothing else waits; a queue
 * waits for the voice and no longer for the reader. An instruction that is
 * only written is always left long enough to be read.
 */
export function staysFor(spoken: number, reading: number, othersWait: boolean, onlyWritten: boolean): number {
  if (!othersWait || onlyWritten) return Math.max(spoken, reading);
  return spoken || Math.min(reading, 4);
}

export function splitSpeaker(line: string): { speaker: string; text: string } {
  const match = /^([A-Z][\w' ]{2,24}?)\s*:\s*(.+)$/s.exec(line);
  return match ? { speaker: match[1], text: match[2] } : { speaker: '', text: line };
}

export function lineOf(message: MissionMessage): HTMLElement {
  const { speaker, text } = splitSpeaker(message.text), name = el('b'), words = el('span');
  name.textContent = speaker;
  name.style.color = COLOURS[speaker] ?? 'var(--bone)';
  words.textContent = text;
  return el('div', '', [speaker ? name : null, words]);
}

