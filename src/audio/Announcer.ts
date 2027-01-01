/**
 * The base announcer. One line at a time; the more important one goes first,
 * and a line that has waited too long is not said any more.
 */
import type { Mixer } from './Mixer';

const DIALOG_PATH = '/assets/audio/dialog/';

interface Announcement {
  /** Message names in the game's list; a house has its own line for some. */
  say: string | Record<'AT' | 'HK' | 'OR', string>;
  priority: number;
  /** Not again within this many seconds. */
  pause: number;
}

const perHouse = (rest: string): Record<'AT' | 'HK' | 'OR', string> => ({ AT: `at${rest}`, HK: `hk${rest}`, OR: `or${rest}` });

const ANNOUNCEMENTS = {
  victory: { say: 'battlewin', priority: 9, pause: 30 },
  defeat: { say: 'battlelose', priority: 9, pause: 30 },
  hawkIncoming: { say: { AT: 'incominghawk', HK: 'incominghawk', OR: 'orincominghawk' }, priority: 8, pause: 10 },
  chaosIncoming: { say: { AT: 'atincomingchaos', HK: 'incomingchaos', OR: 'incomingchaos' }, priority: 8, pause: 10 },
  deathHandIncoming: { say: perHouse('incomingdhand'), priority: 8, pause: 10 },
  superweaponReady: { say: perHouse('specwepready'), priority: 7, pause: 10 },
  superweaponStarted: { say: perHouse('specwepstart'), priority: 5, pause: 10 },
  baseUnderAttack: { say: 'baseattack', priority: 6, pause: 25 },
  harvesterUnderAttack: { say: perHouse('harvattack'), priority: 6, pause: 25 },
  wormAttack: { say: 'wormstrike', priority: 6, pause: 12 },
  wormSign: { say: { AT: 'wormsign', HK: 'hkwormsign', OR: 'wormsign' }, priority: 5, pause: 20 },
  buildingStolen: { say: perHouse('bldgstolen'), priority: 6, pause: 5 },
  buildingCaptured: { say: perHouse('bldgcaptured'), priority: 5, pause: 5 },
  buildingLost: { say: 'bldglost', priority: 5, pause: 6 },
  unitLost: { say: 'unitlost', priority: 3, pause: 12 },
  lowPower: { say: perHouse('lowpower'), priority: 4, pause: 40 },
  insufficientFunds: { say: 'insufficientfunds', priority: 4, pause: 12 },
  cannotBuild: { say: perHouse('cannotbuild'), priority: 4, pause: 4 },
  reinforcementsApproaching: { say: 'reinforceapp', priority: 5, pause: 10 },
  reinforcementsArrived: { say: 'reinforcearr', priority: 5, pause: 10 },
  constructionComplete: { say: 'concomplete', priority: 4, pause: 2 },
  unitReady: { say: 'unitready', priority: 3, pause: 4 },
  newConstructionOptions: { say: perHouse('newconopt'), priority: 2, pause: 15 },
  buildingSold: { say: 'bldgsold', priority: 3, pause: 2 },
  buildingStarted: { say: 'building', priority: 2, pause: 2 },
  upgrading: { say: perHouse('upgrade'), priority: 2, pause: 2 },
  training: { say: 'training', priority: 1, pause: 4 },
  targetDestroyed: { say: 'targdest', priority: 2, pause: 20 },
  retreatStart: { say: 'retreatstart', priority: 5, pause: 10 },
  retreatSuccess: { say: 'retreatsuccess', priority: 5, pause: 10 },
  retreatFailed: { say: 'retreatfailed', priority: 5, pause: 10 },
  gameSaved: { say: 'gamesaved', priority: 2, pause: 1 },
  gameLoaded: { say: 'gameloaded', priority: 2, pause: 1 },
} satisfies Record<string, Announcement>;

export type DialogEvent = keyof typeof ANNOUNCEMENTS;

const FIRST_LINES: DialogEvent[] = ['buildingStarted', 'training', 'constructionComplete', 'unitReady', 'insufficientFunds', 'cannotBuild', 'upgrading'];
const WAIT_AT_MOST = 6;
/** So long a line lets a unit finish. Then both speak, as in the original. */
const PATIENCE = 1.5;
const BREATH = 0.35;
/** From here on a line cuts off a unit that is speaking. */
const URGENT = 6;
const VOLUME = 0.8;

export class Announcer {
  private house: 'AT' | 'HK' | 'OR' = 'AT';
  private queue: { event: DialogEvent; asked: number }[] = [];
  private lastSaid = new Map<DialogEvent, number>();
  private speaking: { priority: number; stop: () => void } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private starting = false;
  private waiting: ReturnType<typeof setTimeout> | null = null;

  /** They tell for how many seconds somebody else still speaks; a unit is silenced when asked to. */
  constructor(private mixer: Mixer, private messages: Map<string, string>, private isMuted: () => boolean, private others: { story: () => number; unit: (silence: boolean) => number }) {}

  setPlayerFaction(prefix: string): void {
    if (prefix === 'AT' || prefix === 'HK' || prefix === 'OR') this.house = prefix;
  }

  private pathOf(event: DialogEvent): string | null {
    const { say } = ANNOUNCEMENTS[event] as Announcement;
    const file = this.messages.get(typeof say === 'string' ? say : say[this.house]);
    return file ? `${DIALOG_PATH}${file}.ogg` : null;
  }

  /** The lines that a battle begins with come first. */
  preload(): void {
    const paths = [...FIRST_LINES, ...Object.keys(ANNOUNCEMENTS) as DialogEvent[]].map(e => this.pathOf(e)).filter((p): p is string => p !== null);
    this.mixer.preload([...new Set(paths)]);
  }

  trigger(event: DialogEvent): void {
    const line = ANNOUNCEMENTS[event] as Announcement | undefined;
    const name = `say:${event}`;
    if (!line) { this.mixer.note(name, 'unknown'); return; }
    if (this.isMuted()) { this.mixer.note(name, 'muted'); return; }
    const now = performance.now() / 1000;
    const last = this.lastSaid.get(event);
    if (last !== undefined && now - last < line.pause) { this.mixer.note(name, 'repeat'); return; }
    if (this.queue.some(q => q.event === event)) { this.mixer.note(name, 'same'); return; }
    if (this.speaking && line.priority >= 8 && this.speaking.priority < line.priority) this.speaking.stop();
    this.queue.push({ event, asked: now });
    this.queue.sort((a, b) => (ANNOUNCEMENTS[b.event].priority - ANNOUNCEMENTS[a.event].priority) || a.asked - b.asked);
    void this.next();
  }

  private async next(): Promise<void> {
    if (this.speaking || this.starting) return;
    if (this.queue.length === 0) return;
    const now = performance.now() / 1000;
    const { event, asked } = this.queue[0];
    const wait = Math.max(this.others.story(), Math.min(asked + PATIENCE - now, this.others.unit(ANNOUNCEMENTS[event].priority >= URGENT)));
    if (wait > 0) {
      this.waiting ??= setTimeout(() => { this.waiting = null; void this.next(); }, wait * 1000);
      return;
    }
    const item = this.queue.shift()!;
    const line = ANNOUNCEMENTS[item.event] as Announcement;
    const path = this.pathOf(item.event);
    const name = `say:${item.event}`;
    if (now - item.asked > WAIT_AT_MOST && line.priority < 8) { this.mixer.note(name, 'late'); return this.next(); }
    this.starting = true;
    const spoken = path ? await this.mixer.speak(path, VOLUME, 'announcer') : null;
    this.starting = false;
    if (!spoken) { this.mixer.note(name, this.mixer.ctx.state === 'running' ? 'missing' : 'locked', path ?? ''); return this.next(); }
    this.mixer.note(name, 'played', path ?? '', VOLUME);
    this.lastSaid.set(item.event, now);
    const done = (): void => {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      this.speaking = null;
      void this.next();
    };
    this.speaking = { priority: line.priority, stop: () => { spoken.stop(); this.timer && clearTimeout(this.timer); this.timer = setTimeout(done, 120); } };
    this.timer = setTimeout(done, (spoken.seconds + BREATH) * 1000);
  }

  reset(): void {
    this.queue = [];
    this.lastSaid.clear();
    this.speaking?.stop();
  }
}
