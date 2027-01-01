/**
 * What goes from one browser to another, over whichever way. Two kinds: quick ones may get lost and are never sent again,
 * the next one says everything that still matters; sure ones arrive, each once and in order. Each quick one also carries
 * what keeps a line alive: what arrived of the sure ones, how long the way takes, and whom the sender takes for the leader.
 */
export const QUICK = 0, SURE = 1;

/** When a page was opened, in tenths of a second: who comes back after loading the page anew is somebody new to the line. */
export type Opened = number;

export interface Quick {
  kind: typeof QUICK;
  opened: Opened;
  /** Of the other's sure messages this row has arrived up to here. */
  row: number;
  arrived: number;
  /** The sender's clock in ms; the other's, as it was heard last; and how long ago that was. 0: nothing heard yet */
  clock: number;
  echo: number;
  held: number;
  term: number;
  leader: number;
  canLead: boolean;
  content: unknown;
}

export interface Sure {
  kind: typeof SURE;
  opened: Opened;
  /** A new row begins with 1 when the other's page was opened anew. */
  row: number;
  number: number;
  /** Data, or a piece of something large */
  content: unknown;
}

const QUICK_HEAD = 30, SURE_HEAD = 14;
const toText = new TextDecoder(), toBytes = new TextEncoder();

/** The first byte is for the introducing program: to whom. */
function withHead(to: number, kind: number, head: number, rest: Uint8Array): { packet: Uint8Array<ArrayBuffer>; view: DataView } {
  const packet = new Uint8Array(head + rest.length);
  packet[0] = to;
  packet[1] = kind;
  packet.set(rest, head);
  return { packet, view: new DataView(packet.buffer) };
}

const NOTHING = new Uint8Array(0);

export function writeQuick(to: number, quick: Omit<Quick, 'kind'>): Uint8Array<ArrayBuffer> {
  const { packet, view } = withHead(to, QUICK, QUICK_HEAD, quick.content === null ? NOTHING : toBytes.encode(JSON.stringify(quick.content)));
  view.setUint32(2, quick.opened);
  view.setUint16(6, quick.row);
  view.setUint32(8, quick.arrived);
  view.setUint32(12, quick.clock);
  view.setUint32(16, quick.echo);
  view.setUint32(20, quick.held);
  view.setUint32(24, quick.term);
  view.setUint8(28, quick.leader);
  view.setUint8(29, quick.canLead ? 1 : 0);
  return packet;
}

export function writeSure(to: number, { opened, row, number, content }: Omit<Sure, 'kind'>): Uint8Array<ArrayBuffer> {
  const isPiece = content instanceof Uint8Array;
  const { packet, view } = withHead(to, SURE, SURE_HEAD, isPiece ? content : toBytes.encode(JSON.stringify(content)));
  view.setUint32(2, opened);
  view.setUint16(6, row);
  view.setUint32(8, number);
  view.setUint8(12, isPiece ? 1 : 0);
  return packet;
}

/** Null for what nobody of us has sent. */
export function read(packet: Uint8Array): Quick | Sure | null {
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  try {
    if (packet[1] === QUICK) {
      return {
        kind: QUICK, opened: view.getUint32(2), row: view.getUint16(6), arrived: view.getUint32(8), clock: view.getUint32(12), echo: view.getUint32(16), held: view.getUint32(20),
        term: view.getUint32(24), leader: view.getUint8(28), canLead: view.getUint8(29) === 1,
        content: packet.length > QUICK_HEAD ? JSON.parse(toText.decode(packet.subarray(QUICK_HEAD))) : null,
      };
    }
    if (packet[1] !== SURE) return null;
    const rest = packet.subarray(SURE_HEAD);
    return { kind: SURE, opened: view.getUint32(2), row: view.getUint16(6), number: view.getUint32(8), content: view.getUint8(12) === 1 ? rest.slice() : JSON.parse(toText.decode(rest)) };
  } catch {
    return null;
  }
}
