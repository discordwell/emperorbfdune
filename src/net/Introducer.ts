/** The line to the introducing program (server/introduce.js). It comes back by itself for as long as the page is open. */

export interface Welcome { you: number; here: number[]; note: string | null; ice: string[] }

export interface IntroducerEvents {
  welcome(welcome: Welcome): void;
  /** Who has a line to the introducing program now */
  here(ids: number[]): void;
  /** From whom is its first byte. */
  message(packet: Uint8Array): void;
  /** The line is open, or gone. */
  line(isOpen: boolean): void;
  /** There is no room in the room. */
  full(): void;
}

const ADDRESS = '/together';
/** ms between two attempts: the first at once */
const AGAIN = [0, 500, 1000, 2000, 4000];
/** What may wait to be sent before messages that may get lost are left out, in bytes */
const WAITS = 60_000;
const OPENING = 8000;
/** ms between two questions whether it is still there. After so many without an answer the line is dead, and another one is tried. */
const ASKS = 1000, UNANSWERED = 4, SILENT = 2;

export class Introducer {
  private socket: WebSocket | null = null;
  private attempts = 0;
  private number = 0;
  private note: string | null = null;
  private isClosed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private unanswered = 0;
  private readonly asking: ReturnType<typeof setInterval>;

  constructor(private readonly room: string, private readonly key: string, private readonly events: IntroducerEvents, private readonly address = `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}${ADDRESS}`) {
    this.open();
    this.asking = setInterval(() => this.askBack(), ASKS);
    // A phone that wakes up, or a line that came back: do not wait for the next attempt
    for (const event of ['online', 'pageshow'] as const) window.addEventListener(event, this.hurry);
    document.addEventListener('visibilitychange', this.hurry);
  }

  /** It has answered a moment ago. */
  get isAlive(): boolean { return this.isOpen && this.unanswered < SILENT; }

  private askBack(): void {
    if (!this.isOpen) return;
    // Counted and not timed: a page that was busy for long has asked only once
    if (++this.unanswered <= UNANSWERED) { this.socket!.send('{"hi":1}'); return; }
    const dead = this.socket!;
    dead.onmessage = dead.onclose = null;
    dead.close();
    this.socket = null;
    this.events.line(false);
    this.attempts = 1;
    this.open();
  }

  get isOpen(): boolean { return this.socket?.readyState === WebSocket.OPEN && this.number > 0; }

  private open(): void {
    clearTimeout(this.timer);
    if (this.isClosed) return;
    const socket = this.socket = new WebSocket(this.address);
    socket.binaryType = 'arraybuffer';
    let isWelcome = false;
    const late = setTimeout(() => { if (!isWelcome) socket.close(); }, OPENING);
    socket.onopen = () => socket.send(JSON.stringify({ enter: { room: this.room, key: this.key, was: this.number || undefined, note: this.note ?? undefined } }));
    socket.onmessage = ({ data }) => {
      this.unanswered = 0;
      if (typeof data !== 'string') { this.events.message(new Uint8Array(data as ArrayBuffer)); return; }
      const said = JSON.parse(data) as Partial<Welcome> & { full?: boolean };
      if (said.full) { this.isClosed = true; this.events.full(); return; }
      if (said.you) {
        isWelcome = true;
        this.attempts = 0;
        this.number = said.you;
        this.events.welcome(said as Welcome);
        this.events.line(true);
      } else if (said.here) this.events.here(said.here);
    };
    socket.onclose = () => {
      clearTimeout(late);
      if (this.socket !== socket) return;
      this.socket = null;
      if (isWelcome) this.events.line(false);
      if (!this.isClosed) this.timer = setTimeout(() => this.open(), AGAIN[Math.min(this.attempts++, AGAIN.length - 1)]);
    };
  }

  private readonly hurry = (): void => {
    if (document.hidden || this.socket || this.isClosed) return;
    this.attempts = 0;
    this.open();
  };

  /** False when it was not sent. */
  send(packet: Uint8Array<ArrayBuffer>, mayGetLost: boolean): boolean {
    if (!this.isOpen || mayGetLost && this.socket!.bufferedAmount > WAITS) return false;
    this.socket!.send(packet);
    return true;
  }

  /** Bytes that are not on their way yet */
  get waiting(): number { return this.socket?.bufferedAmount ?? 0; }

  /** What whoever comes next finds written in the room, also when nobody is there any more. */
  write(note: string): void {
    this.note = note;
    if (this.isOpen) this.socket!.send(JSON.stringify({ note }));
  }

  close(): void {
    this.isClosed = true;
    clearTimeout(this.timer);
    clearInterval(this.asking);
    for (const event of ['online', 'pageshow'] as const) window.removeEventListener(event, this.hurry);
    document.removeEventListener('visibilitychange', this.hurry);
    this.socket?.close();
  }
}
