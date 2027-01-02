/**
 * The line to one other person. It begins over the introducing program, which is there at once, goes straight from
 * browser to browser (WebRTC) as soon as that works, and back again when it breaks. Whoever uses a line sees none of this.
 */
import { QUICK, SURE, read, writeQuick, writeSure, type Opened, type Quick, type Sure } from './packets';
import type { PersonId } from './RoomState';

/** What the line asks of whoever holds all lines together (Circle.ts). */
export interface LineHolder {
  readonly me: PersonId;
  readonly opened: Opened;
  readonly ice: readonly string[];
  /** Over the introducing program; false when that is not possible now. */
  relay(packet: Uint8Array<ArrayBuffer>, mayGetLost: boolean): boolean;
  readonly canRelay: boolean;
  /** Bytes that wait there */
  readonly relayWaits: number;
  /** What every quick message says about who leads */
  standing(): Pick<Quick, 'term' | 'leader' | 'canLead'>;
  heard(line: Line, quick: Quick): void;
  sure(line: Line, content: unknown): void;
  /** Heard for the first time, or the other's page was opened anew: he knows nothing. */
  arrived(line: Line): void;
}

/** ms */
/** ms in which the straight way is found, if there is one */
const LOOKS_FOR_IT = 6000;
const DIRECT_IS_GOOD = 1500, DIRECT_IS_DEAD = 6000, HEARTBEAT = 400, SEND_AGAIN = 3000, ACK_AFTER = 40, TRY_AGAIN = [1000, 3000, 8000, 20000];
/** Bytes of sure messages that may be under way at once, and that may wait in the browser */
const UNDER_WAY = 160_000, MAY_WAIT = 64_000;
const clock = (): number => Math.floor(performance.now());

interface Waiting { number: number; packet: Uint8Array<ArrayBuffer>; isSent: boolean }
interface Direct { peer: RTCPeerConnection; quick: RTCDataChannel; sure: RTCDataChannel; attempt: number; openedAt: number; candidates: RTCIceCandidateInit[] }
/** What two browsers tell each other to find a way */
type Signal = { attempt: number; description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };
const isSignal = (content: unknown): content is { $way: Signal } => typeof content === 'object' && content !== null && '$way' in content;

export class Line {
  /** When something arrived last, by the page's clock; 0 before the first time */
  heardAt = 0;
  private firstHeardAt = 0;
  /** ms there and back */
  roundTrip = 0;
  /** How much that changes */
  jitter = 0;
  /** The other has said that he goes. */
  hasLeft = false;
  private opened: Opened = 0;
  private echo = 0;
  private sentAt = 0;
  // What I send
  private row = 1;
  private last = 0;
  private waiting: Waiting[] = [];
  private progressAt = 0;
  private wasDirect = false;
  // What I get
  private otherRow = 0;
  private arrivedUpTo = 0;
  private ahead = new Map<number, unknown>();
  private ackDue: ReturnType<typeof setTimeout> | undefined;
  // The way from browser to browser
  private direct: Direct | null = null;
  private directHeardAt = 0;
  private attempt = 0;
  private failures = 0;
  private tryAt = 0;

  constructor(readonly id: PersonId, private readonly holder: LineHolder) {}

  get isDirect(): boolean { return this.direct?.quick.readyState === 'open' && clock() - this.directHeardAt < DIRECT_IS_GOOD; }

  /** The way that it takes, for people: a moment without the straight one is none worth telling. */
  get way(): 'direct' | 'server' | null {
    const now = clock();
    if (this.directHeardAt > 0 && now - this.directHeardAt < DIRECT_IS_DEAD) return 'direct';
    return this.firstHeardAt > 0 && now - this.firstHeardAt > LOOKS_FOR_IT ? 'server' : null;
  }

  /** May get lost. The newest one has to say everything that matters. */
  quick(content: unknown): void {
    this.sentAt = clock();
    const packet = writeQuick(this.id, {
      opened: this.holder.opened, row: this.otherRow, arrived: this.arrivedUpTo,
      clock: this.sentAt, echo: this.echo, held: this.heardAt ? this.sentAt - this.heardAt : 0, ...this.holder.standing(), content,
    });
    const isGood = this.isDirect, { direct } = this;
    if (direct?.quick.readyState === 'open' && direct.quick.bufferedAmount < MAY_WAIT) try { direct.quick.send(packet); } catch { /* it is closing */ }
    // As long as the straight way has not proven itself it goes both ways; the same message twice does no harm
    if (!isGood) this.holder.relay(packet, true);
  }

  /** Arrives, in order. */
  sure(content: unknown): void {
    const number = ++this.last;
    if (!this.waiting.length) this.progressAt = clock();
    this.waiting.push({ number, packet: writeSure(this.id, { opened: this.holder.opened, row: this.row, number, content }), isSent: false });
    this.pump();
  }

  /** How many bytes of sure messages have not arrived yet */
  get pending(): number { return this.waiting.reduce((sum, { packet }) => sum + packet.length, 0); }

  private pump(): void {
    const { isDirect, direct, holder } = this;
    let underWay = 0;
    for (const one of this.waiting) {
      underWay += one.packet.length;
      if (one.isSent) continue;
      if (underWay > UNDER_WAY && one !== this.waiting[0]) return;
      if (isDirect && direct!.sure.readyState === 'open') {
        if (direct!.sure.bufferedAmount > MAY_WAIT) return;
        try { direct!.sure.send(one.packet); } catch { return; }
      } else if (holder.relayWaits > UNDER_WAY || !holder.relay(one.packet, false)) return;
      one.isSent = true;
    }
  }

  /** Several times a second */
  tend(): void {
    const now = clock(), { isDirect } = this;
    if (now - this.sentAt > HEARTBEAT) this.quick(null);
    // Another way, or nothing has arrived for a while: what is under way may be lost
    if (isDirect !== this.wasDirect || this.waiting.length && now - this.progressAt > SEND_AGAIN) {
      for (const one of this.waiting) one.isSent = false;
      this.progressAt = now;
    }
    this.wasDirect = isDirect;
    this.pump();
    this.tendDirect(now);
  }

  take(packet: Uint8Array, isDirect: boolean): void {
    const message = read(packet);
    if (!message || message.opened < this.opened) return;
    const now = clock();
    this.heardAt = now;
    this.firstHeardAt ||= now;
    this.hasLeft = false;
    if (isDirect) this.directHeardAt = now;
    if (message.opened > this.opened) this.meet(message.opened);
    if (message.kind === SURE) this.takeSure(message);
    else if (message.kind === QUICK) this.takeQuick(message, now);
  }

  private meet(opened: Opened): void {
    const isBack = this.opened > 0;
    this.opened = opened;
    this.otherRow = this.arrivedUpTo = this.echo = 0;
    this.ahead.clear();
    if (isBack) {
      // His new page knows nothing of the old row
      this.row++;
      this.last = 0;
      this.waiting = [];
      this.dropDirect();
      this.failures = this.tryAt = 0;
    }
    this.holder.arrived(this);
  }

  private takeQuick(quick: Quick, now: number): void {
    // Where two ways are in use the older message may come second
    if (quick.clock >= this.echo) {
      this.echo = quick.clock;
      if (quick.echo > 0) {
        const trip = Math.max(0, now - quick.echo - quick.held), change = trip - this.roundTrip;
        this.roundTrip = this.roundTrip === 0 ? trip : this.roundTrip + change * 0.1;
        this.jitter += (Math.abs(change) - this.jitter) * 0.1;
      }
    }
    if (quick.row === this.row && this.waiting.length && quick.arrived >= this.waiting[0].number) {
      this.waiting = this.waiting.filter(({ number }) => number > quick.arrived);
      this.progressAt = now;
      this.pump();
    }
    this.holder.heard(this, quick);
  }

  private takeSure({ row, number, content }: Sure): void {
    if (row < this.otherRow) return;
    if (row > this.otherRow) { this.otherRow = row; this.arrivedUpTo = 0; this.ahead.clear(); }
    this.ackDue ??= setTimeout(() => { this.ackDue = undefined; this.quick(null); }, ACK_AFTER);
    if (number <= this.arrivedUpTo) return;
    this.ahead.set(number, content);
    while (this.ahead.has(this.arrivedUpTo + 1)) {
      const next = this.ahead.get(++this.arrivedUpTo);
      this.ahead.delete(this.arrivedUpTo);
      if (isSignal(next)) void this.hearSignal(next.$way).catch(error => console.warn('No straight way yet:', error));
      else this.holder.sure(this, next);
    }
  }

  // --- From browser to browser --------------------------------------------------

  /** Of two people the one with the smaller number calls. */
  private get calls(): boolean { return this.holder.me < this.id; }

  private tendDirect(now: number): void {
    const { direct } = this;
    if (direct) {
      const isOpen = direct.quick.readyState === 'open', since = isOpen ? this.directHeardAt : direct.openedAt;
      const { connectionState } = direct.peer;
      if (connectionState !== 'failed' && connectionState !== 'closed' && direct.quick.readyState !== 'closed' && now - since < (isOpen ? DIRECT_IS_DEAD : 15_000)) return;
      this.dropDirect();
      this.tryAt = now + TRY_AGAIN[Math.min(this.failures++, TRY_AGAIN.length - 1)];
    }
    // The call needs the introducing program, and somebody who answers
    if (this.calls && now >= this.tryAt && this.holder.canRelay && this.heardAt > 0 && now - this.heardAt < 2000 && 'RTCPeerConnection' in globalThis) void this.call().catch(error => console.warn('No straight way:', error));
  }

  private start(attempt: number): Direct {
    this.dropDirect();
    this.attempt = attempt;
    const peer = new RTCPeerConnection({ iceServers: this.holder.ice.map(urls => ({ urls })) });
    const quick = peer.createDataChannel('quick', { negotiated: true, id: 0, ordered: false, maxRetransmits: 0 });
    const sure = peer.createDataChannel('sure', { negotiated: true, id: 1 });
    const direct: Direct = { peer, quick, sure, attempt, openedAt: clock(), candidates: [] };
    for (const channel of [quick, sure]) {
      channel.binaryType = 'arraybuffer';
      channel.onmessage = ({ data }) => { if (this.direct === direct) this.take(new Uint8Array(data as ArrayBuffer), true); };
      channel.bufferedAmountLowThreshold = MAY_WAIT / 2;
    }
    sure.onbufferedamountlow = () => this.pump();
    quick.onopen = () => { this.directHeardAt = clock(); this.failures = 0; this.quick(null); };
    peer.onicecandidate = ({ candidate }) => { if (candidate && this.direct === direct) this.signal({ attempt, candidate: candidate.toJSON() }); };
    return this.direct = direct;
  }

  private signal(way: Signal): void { this.sure({ $way: way }); }

  private async call(): Promise<void> {
    const { peer, attempt } = this.start(this.attempt + 1);
    await peer.setLocalDescription();
    this.signal({ attempt, description: peer.localDescription!.toJSON() as RTCSessionDescriptionInit });
  }

  private async hearSignal({ attempt, description, candidate }: Signal): Promise<void> {
    if (!('RTCPeerConnection' in globalThis)) return;
    if (!this.calls && description && attempt !== this.direct?.attempt) this.start(attempt);
    const { direct } = this;
    if (!direct || direct.attempt !== attempt) return;
    const { peer } = direct;
    if (description) {
      await peer.setRemoteDescription(description);
      if (description.type === 'offer') {
        await peer.setLocalDescription();
        this.signal({ attempt, description: peer.localDescription!.toJSON() as RTCSessionDescriptionInit });
      }
      for (const early of direct.candidates.splice(0)) await peer.addIceCandidate(early).catch(() => {});
    } else if (candidate) {
      if (peer.remoteDescription) await peer.addIceCandidate(candidate).catch(() => {});
      else direct.candidates.push(candidate);
    }
  }

  private dropDirect(): void {
    const { direct } = this;
    this.direct = null;
    direct?.peer.close();
  }

  end(): void {
    clearTimeout(this.ackDue);
    this.dropDirect();
  }
}
