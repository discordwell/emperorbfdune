/** The line to the introducing program for somebody who is in a room: who else is there, and bytes from one to another. */
import type { Showing } from './Nearby';
import { Wire } from './Wire';

/** `near`: those of `here` who share my network. */
export interface Welcome { you: number; here: number[]; near?: number[]; note: string | null; ice: string[] }

export interface IntroducerEvents {
  welcome(welcome: Welcome): void;
  /** Who has a line to the introducing program now */
  here(ids: number[], near: number[]): void;
  /** From whom is its first byte. */
  message(packet: Uint8Array): void;
  /** The line is open, or gone. */
  line(isOpen: boolean): void;
  /** There is no room in the room. */
  full(): void;
}

/** What may wait to be sent before messages that may get lost are left out, in bytes */
const WAITS = 60_000;

export class Introducer {
  private readonly wire: Wire;
  private number = 0;
  private note: string | null = null;
  private showing = 'null';

  constructor(room: string, key: string, events: IntroducerEvents) {
    this.wire = new Wire({
      greeting: () => JSON.stringify({ enter: { room, key, was: this.number || undefined, note: this.note ?? undefined } }),
      said: what => {
        const said = what as Partial<Welcome> & { full?: boolean };
        if (said.full) { this.wire.close(); events.full(); return; }
        if (said.you) {
          this.number = said.you;
          events.welcome(said as Welcome);
          if (this.showing !== 'null') this.wire.send(`{"show":${this.showing}}`);
        } else if (said.here) events.here(said.here, said.near ?? []);
      },
      bytes: packet => events.message(packet),
      line: isOpen => events.line(isOpen),
    });
  }

  get isOpen(): boolean { return this.wire.isOpen && this.number > 0; }
  /** It has answered a moment ago. */
  get isAlive(): boolean { return this.isOpen && this.wire.isAlive; }

  /** False when it was not sent. */
  send(packet: Uint8Array<ArrayBuffer>, mayGetLost: boolean): boolean {
    if (!this.isOpen || mayGetLost && this.wire.waiting > WAITS) return false;
    this.wire.send(packet);
    return true;
  }

  /** Bytes that are not on their way yet */
  get waiting(): number { return this.wire.waiting; }

  /** What whoever comes next finds written in the room, also when nobody is there any more. */
  write(note: string): void {
    this.note = note;
    if (this.isOpen) this.wire.send(JSON.stringify({ note }));
  }

  /** Lets those on the same Wi-Fi see this room, or null: not any more. Only for as long as this page is open. */
  show(game: Showing | null): void {
    const showing = JSON.stringify(game);
    if (showing === this.showing) return;
    this.showing = showing;
    if (this.isOpen) this.wire.send(`{"show":${showing}}`);
  }

  close(): void { this.wire.close(); }
}
