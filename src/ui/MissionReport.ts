/**
 * What people say to the player during a mission: the mentat, the Fremen, the enemy. One line at a time over the panel
 * of the selection, long enough to read it, with its recording where the player's discs have one. In the lesson the open
 * task stands there between the lines. A click opens what was said before. Also the clock of missions that count down.
 */
import type { House } from '../campaign/Arrakis';
import { getTerritoryName, type MissionMessage } from '../campaign/CampaignData';
import { lookAtTask, tasksAfter } from '../campaign/Lesson';
import { addPlace, type Place } from '../campaign/PointedPlaces';
import type { GameContext } from '../core/GameContext';
import { EventBus } from '../core/EventBus';
import { mentat } from './campaign/Portraits';
import { button, el } from './dom';

const COLOURS: Record<string, string> = { Mentat: '#ffc65a', 'To do': '#ffc65a', Fremen: '#8fd0ff', Sardaukar: '#d3a6ff', Guild: '#ff9a4d', Smuggler: '#b4e494' };
/** More than any mission says */
const HISTORY = 60;
/** Steps between two looks whether the task is done */
const LOOK_EVERY = 25;

/** Plays the recording of a line and says how long it is in seconds; null when there is none. */
export type VoiceOver = (key: string) => Promise<number> | null;

export class MissionReport {
  static readonly state = ['said', 'tasks', 'places', 'clockText', 'filming'];

  /** What can be read again, the oldest first */
  said: MissionMessage[] = [];
  /** What the player was told to do and has not done yet; the last one comes first */
  private tasks: MissionMessage[] = [];
  /** Where the mission points at, see campaign/PointedPlaces.ts */
  places: Place[] = [];
  private clockText: string | null = null;
  private filming = false;
  private waiting: MissionMessage[] = [];
  private speaking = false;
  private readonly face = el('span', 'report-face');
  private readonly line = el('p');
  private readonly history = el('div', 'report-history');
  private readonly box: HTMLElement;
  private readonly clock = document.getElementById('objective')!;

  constructor(ctx: GameContext, private readonly voice: VoiceOver, house: House) {
    this.face.append(mentat(house));
    this.history.hidden = true;
    this.box = el('div', 'live', [this.history, button('report-line', [this.face, this.line], () => {
      this.history.hidden = !this.history.hidden;
      this.history.scrollTop = this.history.scrollHeight;
    })]);
    this.box.id = 'mission-report';
    document.getElementById('lower')!.prepend(this.box);
    EventBus.on('game:tick', ({ tick, steps }) => { if (this.tasks.length > 0 && tick % LOOK_EVERY < steps) this.look(ctx); });
  }

  /** What the lesson waits for now. */
  get task(): string | null { return this.tasks.at(-1)?.text ?? null; }

  private look(ctx: GameContext): void {
    const { isDone, next } = lookAtTask(ctx, this.tasks);
    if (!isDone) return;
    this.tasks.pop();
    if (next) this.say(next);
    else if (!this.speaking) this.rest();
  }

  say(message: MissionMessage): void {
    this.tasks = tasksAfter(this.tasks, message);
    if (!message.passing) this.said.push({ ...message }); // its own copy: a line may come twice, and a save tells one object from two
    if (this.said.length > HISTORY) this.said.shift();
    this.waiting.push(message);
    if (!this.speaking) void this.speak();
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
    this.setFilm(this.filming);
    this.rest();
  }

  private async speak(): Promise<void> {
    this.speaking = true;
    for (let message = this.waiting.shift(); message; message = this.waiting.shift()) {
      const { speaker, text } = splitSpeaker(message.text);
      this.show(speaker === 'Mentat', lineOf(message), COLOURS[speaker] ?? 'var(--line)');
      if (!message.passing) this.history.append(lineOf(message));
      while (this.history.childElementCount > HISTORY) this.history.firstElementChild!.remove();
      const spoken = message.silent ? null : await this.voice(message.key);
      const reading = 2.5 + text.length * 0.055;
      await pause(staysFor(spoken ? spoken + 0.6 : 0, reading, this.waiting.length > 0, message.silent === true));
    }
    this.speaking = false;
    this.rest();
  }

  /** Nobody speaks: the task of the lesson stays, all else closes. */
  private rest(): void {
    if (this.task === null) {
      this.box.classList.remove('open', 'resting');
      this.history.hidden = true;
      return;
    }
    this.show(false, lineOf({ key: '', text: `To do : ${this.task}` }), COLOURS.Mentat);
    this.box.classList.add('resting');
  }

  private show(hasFace: boolean, line: HTMLElement, colour: string): void {
    this.face.hidden = !hasFace;
    this.line.replaceChildren(...line.childNodes);
    this.box.style.setProperty('--c', colour);
    this.box.classList.add('open');
    this.box.classList.remove('resting');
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

function pause(seconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, seconds * 1000));
}
