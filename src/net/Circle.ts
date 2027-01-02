/**
 * Everybody in a room and the lines between them, and the one of them who leads. Who leads keeps the true state of the
 * room and puts the orders of a battle in their row. When nothing is heard of him, the one who has been there longest of
 * those who know everything takes his place, and says so with a higher `term`: where two lead, the higher term is right.
 */
import { Introducer } from './Introducer';
import { Line, type LineHolder } from './Line';
import type { Showing } from './Nearby';
import type { Opened, Quick } from './packets';
import type { PersonId, Way } from './RoomState';

export interface CircleEvents {
  /** Every message that may get lost, also an empty one (null): somebody is there. */
  quick(from: PersonId, content: unknown): void;
  sure(from: PersonId, content: unknown): void;
  /** Somebody is there for the first time, or with a new page: he knows nothing. */
  arrived(id: PersonId): void;
  /** Who leads has changed; maybe it is me now, maybe I was it. */
  leader(): void;
  /** What is written in the room; once, when I come in. */
  note(note: string | null, isAlone: boolean): void;
  /** The line to the introducing program is there, or gone. */
  line(isOpen: boolean): void;
  full(): void;
}

/**
 * ms without a word after which somebody counts as gone: long, for a page that loads or draws something large says nothing
 * for seconds. Short when the introducing program has lost him too.
 */
const GONE = 5000, SURELY_GONE = 900;
/** ms: who hears nobody at all, and not the introducing program either, has lost his own line. So long he waits for it before he goes on alone. */
const HEARS_NOTHING = 1500, ALONE_AFTER = 120_000;
const TEND_EVERY = 100;
const BYE = 'bye';
/** ms: a page that did nothing for so long was asleep. Somebody else may lead by now: it listens first, for so long. */
const ASLEEP = 6000, LISTENS = 3000;

export class Circle {
  me: PersonId = 0;
  leader: PersonId = 0;
  term = 0;
  /** I know everything that whoever leads has to know. */
  canLead = false;
  readonly lines = new Map<PersonId, Line>();
  private able = new Map<PersonId, boolean>();
  private here = new Set<PersonId>();
  private near = new Set<PersonId>();
  private readonly introducer: Introducer;
  private readonly timer: ReturnType<typeof setInterval>;
  private leaderlessSince = 0;
  private hasNote = false;
  private tendedAt = performance.now();
  private listensUntil = 0;
  private readonly holder: LineHolder;

  constructor(room: string, key: string, private readonly events: CircleEvents) {
    const circle = this, opened = openedNow();
    let ways: string[] = [];
    this.holder = {
      opened,
      get me() { return circle.me; },
      get ice() { return ways; },
      get canRelay() { return circle.introducer.isOpen; },
      get relayWaits() { return circle.introducer.waiting; },
      relay: (packet, mayGetLost) => this.here.has(packet[0]) && this.introducer.send(packet, mayGetLost),
      standing: () => ({ term: this.term, leader: this.leader, canLead: this.canLead }),
      heard: (line, quick) => this.heard(line, quick),
      sure: (line, content) => events.sure(line.id, content),
      arrived: line => { this.able.delete(line.id); events.arrived(line.id); },
    };
    this.introducer = new Introducer(room, key, {
      welcome: ({ you, here, near = [], note, ice }) => {
        this.me = you;
        ways = ice;
        this.here = new Set(here);
        this.near = new Set(near);
        this.meet();
        if (this.hasNote) return;
        this.hasNote = true;
        this.leaderlessSince = performance.now();
        this.events.note(note, here.length === 1);
      },
      here: (ids, near) => { this.here = new Set(ids); this.near = new Set(near); this.meet(); },
      message: packet => this.lineTo(packet[0]).take(packet, false),
      line: isOpen => this.events.line(isOpen),
      full: () => this.events.full(),
    });
    this.timer = setInterval(() => this.tend(), TEND_EVERY);
  }

  private meet(): void { for (const id of this.here) if (id !== this.me) this.lineTo(id); }

  private lineTo(id: PersonId): Line {
    let line = this.lines.get(id);
    if (!line) this.lines.set(id, line = new Line(id, this.holder));
    return line;
  }

  get leads(): boolean { return this.leader === this.me && this.me !== 0; }

  /** Is anything heard of him? */
  isHere(id: PersonId): boolean {
    if (id === this.me) return true;
    const line = this.lines.get(id);
    return !!line && !line.hasLeft && line.heardAt > 0 && performance.now() - line.heardAt < (this.here.has(id) || !this.introducer.isAlive ? GONE : SURELY_GONE);
  }

  /** There were others, and now there is nobody and nothing: it is my own line that is gone. */
  get isCutOff(): boolean {
    const heard = [...this.lines.values()].filter(({ hasLeft }) => !hasLeft).map(({ heardAt }) => heardAt).filter(Boolean);
    return heard.length > 0 && !this.introducer.isAlive && performance.now() - Math.max(...heard) > HEARS_NOTHING;
  }

  /** Somebody has a line to the introducing program and has said nothing to me yet: a page may be busy for seconds. */
  get isSomebodySilent(): boolean { return [...this.here].some(id => id !== this.me && !this.lines.get(id)?.heardAt); }

  /** A battle begins: from now on nobody who knows nothing of it and begins alone can count for more than who leads it. */
  raise(): void { if (this.leads) this.term += 10; }

  wayTo(id: PersonId): Way | null {
    const way = this.isHere(id) ? this.lines.get(id)?.way ?? null : null;
    return way === 'direct' && this.near.has(id) ? 'near' : way;
  }

  /** All but me of whom something is heard */
  get others(): PersonId[] { return [...this.lines.keys()].filter(id => this.isHere(id)); }

  quick(to: PersonId, content: unknown): void { this.lineTo(to).quick(content); }
  sure(to: PersonId, content: unknown): void { this.lineTo(to).sure(content); }
  /** All with whom I have spoken and who have not said goodbye, also who is silent just now: what is sure waits for him. Who comes with a new page is told everything anew. */
  get met(): PersonId[] { return [...this.lines.values()].filter(({ heardAt, hasLeft }) => heardAt > 0 && !hasLeft).map(({ id }) => id); }
  tellAll(content: unknown): void { for (const id of this.met) this.sure(id, content); }

  private heard(line: Line, { term, leader, canLead, content }: Quick): void {
    this.able.set(line.id, canLead);
    if (content === BYE) { line.hasLeft = true; this.elect(); return; }
    // I have opened my page anew and know nothing any more, and he was busy meanwhile and has not noticed
    if (leader === this.me && !this.canLead) this.term = Math.max(this.term, term);
    else if (term > this.term || (term === this.term && leader > 0 && (leader < this.leader || this.leader === 0))) {
      const before = this.leader;
      this.term = term;
      this.leader = leader;
      if (leader !== before) this.events.leader();
    }
    this.events.quick(line.id, content);
  }

  private tend(): void {
    const now = performance.now();
    if (now - this.tendedAt > ASLEEP && this.lines.size > 0) {
      this.listensUntil = now + LISTENS;
      if (this.leads) { this.leader = 0; this.events.leader(); }
    }
    this.tendedAt = now;
    for (const line of this.lines.values()) if (this.here.has(line.id) || line.heardAt > 0) line.tend();
    this.elect();
  }

  /** Nobody is asked: everybody comes to the same answer by himself, and a wrong one is set right by the next word of another. */
  private elect(): void {
    if (this.me === 0) return;
    // Who says himself that he cannot lead has opened his page anew
    const isLed = this.leads ? this.canLead : this.leader > 0 && this.isHere(this.leader) && !(this.canLead && this.able.get(this.leader) === false);
    if (isLed) { this.leaderlessSince = 0; return; }
    const now = performance.now();
    this.leaderlessSince ||= now;
    if (now < this.listensUntil || this.isCutOff && now - this.leaderlessSince < ALONE_AFTER) return;
    if (this.canLead && this.others.every(id => id > this.me || !this.able.get(id))) this.lead();
  }

  /** For so many ms nobody has led who could be heard. */
  get leaderlessFor(): number { return this.leaderlessSince === 0 || this.me === 0 ? 0 : performance.now() - this.leaderlessSince; }

  private lead(): void {
    this.term++;
    this.leader = this.me;
    this.leaderlessSince = 0;
    this.events.leader();
  }

  write(note: string): void { this.introducer.write(note); }
  show(game: Showing | null): void { this.introducer.show(game); }

  /** So that the others need not wait for the silence. */
  bye(): void { for (const line of this.lines.values()) if (line.heardAt > 0) for (let i = 0; i < 3; i++) line.quick(BYE); }

  end(): void {
    this.bye();
    clearInterval(this.timer);
    for (const line of this.lines.values()) line.end();
    this.introducer.close();
  }
}

const OPENED = 'ebfd_opened';
/** Later than at any time before in this window, also when the clock of the machine was set back */
function openedNow(): Opened {
  const now = Math.max(Math.floor((Date.now() - Date.UTC(2026, 0)) / 100), Number(sessionStorage.getItem(OPENED) ?? 0) + 1);
  sessionStorage.setItem(OPENED, String(now));
  return now;
}
