/**
 * The orders of a battle in their row. Whoever leads gives each order the step ("turn") in which it takes effect, for
 * everybody the same. Empty turns take no room: what is known is a row of orders, and up to which turn it is complete.
 */
import type { GivenOrder } from '../core/Orders';
import type { Order } from '../simulation/Commands';
import type { PersonId } from './RoomState';

/** `number`: the orders of one person are counted, so that none is carried out twice. 0 is for what whoever leads adds himself. */
export interface Entry { turn: number; person: PersonId; number: number; side: number; order: Order }
/** An order on its way to whoever leads */
export interface Asked { number: number; order: Order }

export class Turns {
  /** All turns from `first` to `known` are complete here. */
  first = 1;
  known = 0;
  private entries: Entry[] = [];
  private taken = new Map<PersonId, number>();
  /** What of this had its turn before `first` */
  private before = new Map<PersonId, number>();

  /** From a state that somebody sent: it has all turns up to this one behind it. */
  begin(known: number, taken: Iterable<[PersonId, number]>): void {
    this.first = known + 1;
    this.known = known;
    this.entries = [];
    this.before = new Map(taken);
    this.taken = new Map(this.before);
  }

  /** The number of the last order of this person that has its turn. */
  lastOf(person: PersonId): number { return this.taken.get(person) ?? 0; }
  get takenOfAll(): [PersonId, number][] { return [...this.taken]; }
  /** The same as it was after this step, for a state of then */
  takenUpTo(turn: number): [PersonId, number][] {
    const taken = new Map(this.before);
    for (const entry of this.entries) if (entry.turn <= turn && entry.number > 0) taken.set(entry.person, Math.max(entry.number, taken.get(entry.person) ?? 0));
    return [...taken];
  }

  /** Whoever leads makes the next turn. */
  add(entries: Omit<Entry, 'turn'>[]): void {
    this.known++;
    for (const entry of entries) this.push({ ...entry, turn: this.known });
  }

  /** From whoever leads: all orders of the turns `from` to `to`. Nothing when there is a gap before them. */
  learn(from: number, to: number, entries: Entry[]): void {
    if (from > this.known + 1 || to <= this.known) return;
    for (const entry of entries) if (entry.turn > this.known) this.push(entry);
    this.known = to;
  }

  private push(entry: Entry): void {
    this.entries.push(entry);
    if (entry.number > 0) this.taken.set(entry.person, Math.max(entry.number, this.lastOf(entry.person)));
  }

  /** The orders of one person whose turn is still to come after this step. */
  of(person: PersonId, turn: number): Entry[] {
    let i = this.entries.length;
    while (i > 0 && this.entries[i - 1].turn > turn) i--;
    return this.entries.slice(i).filter(entry => entry.person === person);
  }

  /** What is carried out in this step. */
  due(turn: number): (GivenOrder & { person: PersonId })[] {
    const found: (GivenOrder & { person: PersonId })[] = [];
    for (let i = this.entries.length - 1; i >= 0 && this.entries[i].turn >= turn; i--) if (this.entries[i].turn === turn) found.push({ player: this.entries[i].side, order: this.entries[i].order, person: this.entries[i].person });
    return found.reverse();
  }

  /** What comes after `turn`, at most about so many letters of it. Null: that is so long ago that it is not known here. */
  after(turn: number, letters = Infinity): { to: number; entries: Entry[] } | null {
    if (turn < this.first - 1) return null;
    const entries: Entry[] = [];
    let i = this.entries.length;
    while (i > 0 && this.entries[i - 1].turn > turn) i--;
    for (let size = 0; i < this.entries.length; i++) {
      const entry = this.entries[i];
      size += JSON.stringify(entry).length;
      // A turn is never cut in two
      if (size > letters && entries.length && entry.turn > entries[entries.length - 1].turn) return { to: entry.turn - 1, entries };
      entries.push(entry);
    }
    return { to: this.known, entries };
  }

  /** Somebody else leads, and never heard of what came after this turn. */
  cut(turn: number): void {
    if (this.known <= turn) return;
    this.known = Math.max(turn, this.first - 1);
    this.entries = this.entries.filter(entry => entry.turn <= turn);
    this.taken = new Map(this.before);
    for (const { person, number } of this.entries) if (number > 0) this.taken.set(person, Math.max(number, this.lastOf(person)));
  }
}
