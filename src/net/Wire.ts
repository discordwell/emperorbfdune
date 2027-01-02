/** A line to the introducing program (server/introduce.js). It comes back by itself for as long as the page is open. */

export interface WireEvents {
  /** What is said first, each time the line is there */
  greeting(): string;
  /** Somebody answers who was not there, or had gone. */
  said(what: unknown): void;
  bytes?(packet: Uint8Array): void;
  /** It has answered for the first time, or the line is gone. */
  line(isOpen: boolean): void;
}

const ADDRESS = '/together';
/** ms between two attempts: the first at once */
const AGAIN = [0, 500, 1000, 2000, 4000];
const OPENING = 8000;
/** ms between two questions whether it is still there. After so many without an answer the line is dead, and another one is tried. */
const ASKS = 1000, UNANSWERED = 4, SILENT = 2;

export class Wire {
  private socket: WebSocket | null = null;
  private hasAnswered = false;
  private attempts = 0;
  private isClosed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private unanswered = 0;
  private readonly asking: ReturnType<typeof setInterval>;

  constructor(private readonly events: WireEvents, private readonly address = `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}${ADDRESS}`) {
    this.open();
    this.asking = setInterval(() => this.askBack(), ASKS);
    // A phone that wakes up, or a line that came back: do not wait for the next attempt
    for (const event of ['online', 'pageshow'] as const) window.addEventListener(event, this.hurry);
    document.addEventListener('visibilitychange', this.hurry);
  }

  get isOpen(): boolean { return this.socket?.readyState === WebSocket.OPEN; }
  /** It has answered a moment ago. */
  get isAlive(): boolean { return this.isOpen && this.hasAnswered && this.unanswered < SILENT; }

  private askBack(): void {
    if (!this.isOpen || !this.hasAnswered) return;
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

  private open(): void {
    clearTimeout(this.timer);
    if (this.isClosed) return;
    const socket = this.socket = new WebSocket(this.address);
    socket.binaryType = 'arraybuffer';
    this.hasAnswered = false;
    const late = setTimeout(() => { if (this.socket === socket && !this.hasAnswered) socket.close(); }, OPENING);
    socket.onopen = () => socket.send(this.events.greeting());
    socket.onmessage = ({ data }) => {
      this.unanswered = 0;
      if (typeof data !== 'string') { this.events.bytes?.(new Uint8Array(data as ArrayBuffer)); return; }
      const isFirst = !this.hasAnswered;
      this.hasAnswered = true;
      if (isFirst) this.attempts = 0;
      this.events.said(JSON.parse(data));
      if (isFirst && !this.isClosed) this.events.line(true);
    };
    socket.onclose = () => {
      clearTimeout(late);
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.hasAnswered) this.events.line(false);
      if (!this.isClosed) this.timer = setTimeout(() => this.open(), AGAIN[Math.min(this.attempts++, AGAIN.length - 1)]);
    };
  }

  private readonly hurry = (): void => {
    if (document.hidden || this.socket || this.isClosed) return;
    this.attempts = 0;
    this.open();
  };

  send(what: string | Uint8Array<ArrayBuffer>): void { if (this.isOpen) this.socket!.send(what); }
  /** Bytes that are not on their way yet */
  get waiting(): number { return this.socket?.bufferedAmount ?? 0; }

  close(): void {
    this.isClosed = true;
    clearTimeout(this.timer);
    clearInterval(this.asking);
    for (const event of ['online', 'pageshow'] as const) window.removeEventListener(event, this.hurry);
    document.removeEventListener('visibilitychange', this.hurry);
    this.socket?.close();
  }
}
