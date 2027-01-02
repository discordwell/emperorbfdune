// Introduces the browsers of people who play together, and no more. It knows who is in which room, and hands bytes from one
// to another: first what two browsers need to find each other (WebRTC), and the whole battle where they never do. It reads
// nothing of it and writes nothing down. Who hosts a game on his Wi-Fi is shown to those who come from the same public
// address, and to nobody else. One file, no packages.
//
//   PORT=8790 node server/introduce.js           listens on 127.0.0.1, for a web server in front of it
//
// `npm start` has it inside (server/serve.js). The address is /together, with and without what comes after it:
//   Caddy:  handle /together* { reverse_proxy 127.0.0.1:8790 }        (it says by itself from where somebody comes)
//
// HOST       where to listen, 127.0.0.1 if left out
// STUN_PORT  a UDP port on which browsers can ask for their own public address, for example 3478; it must be open to the
//            world. Left out, they ask the public ones in STUN.
// STUN       addresses of such servers, with commas; empty for none
import { createHash, randomUUID } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

export const ADDRESS = '/together';
const PUBLIC_STUN = 'stun:stun.cloudflare.com:3478,stun:stun.l.google.com:19302';
const MOST_IN_ROOM = 16, MOST_ROOMS = 2000, MOST_PEOPLE = 1000;
const LONGEST_MESSAGE = 128 * 1024, LONGEST_NOTE = 32 * 1024, LONGEST_KEY = 64;
/** ms: a room without people is forgotten after so long; who says nothing for so long is gone */
const ROOM_STAYS = 12 * 3600_000, SILENCE = 20_000, LOOK_EVERY = 2_000;
/** ms: a game on a Wi-Fi is not shown any more when its host has been silent for so long. And so many are shown in one network. */
const HOST_SILENT = 5_000, MOST_SHOWN = 30;
/** Bytes a second that one may send for long, and at once: a whole battle is a few hundred thousand. */
const STEADY = 500_000, AT_ONCE = 6_000_000;
/** What waits for a slow reader: then first the messages that may get lost, and then he */
const WAITS = 300_000, TOO_MUCH = 16_000_000;
/** First byte of a message that may get lost (src/net/packets.ts) */
const MAY_GET_LOST = 0;

/** Lets a web server answer at ADDRESS. */
export function introduce(server, { stun = process.env.STUN ?? PUBLIC_STUN, stunPort = Number(process.env.STUN_PORT) || 0 } = {}) {
  const rooms = new Map();
  /** Everybody with a line, also who is in no room and only looks which games are open near him */
  const everybody = new Set();

  const askBack = setInterval(() => {
    const now = Date.now();
    for (const person of everybody) {
      if (now - person.heard > SILENCE) person.end();
      else person.frame(9, Buffer.alloc(0));
    }
    for (const [name, room] of rooms) if (room.here.size === 0 && now - room.left > ROOM_STAYS) rooms.delete(name);
    tellLookers();
  }, LOOK_EVERY);
  askBack.unref();

  server.on('upgrade', (request, socket) => {
    if (new URL(request.url, 'http://any').pathname !== ADDRESS) return socket.destroy();
    const key = request.headers['sec-websocket-key'], origin = request.headers.origin;
    const isOurs = !origin || URL.canParse(origin) && new URL(origin).host === request.headers.host;
    if (!key || !isOurs || everybody.size >= MOST_PEOPLE) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    meet(socket, String(request.headers.host ?? '').replace(/:\d+$/, ''), networkOf(request));
  });

  let telling;
  /** Changes that come quickly after each other are told together. */
  const tellSoon = () => { telling ??= setTimeout(() => { telling = undefined; tellLookers(); }, 150).unref(); };

  /** Everybody who looks for games hears which are open in his network, when that has changed. */
  function tellLookers() {
    const now = Date.now(), open = new Map();
    for (const { shows, heard, network } of everybody) if (shows && now - heard < HOST_SILENT) open.set(network, [...open.get(network) ?? [], shows].slice(-MOST_SHOWN));
    for (const person of everybody) {
      if (person.saw === null) continue;
      const games = open.get(person.network) ?? [], sees = JSON.stringify(games);
      if (sees === person.saw) continue;
      person.saw = sees;
      person.say({ games });
    }
  }

  /** One person, from now until the line ends. */
  function meet(socket, host, network) {
    let room = null, code = '', number = 0;
    socket.setNoDelay(true);
    /** `shows`: the game that he hosts on his Wi-Fi. `saw`: the games that he was told of, null for who does not look for any. */
    const person = { heard: Date.now(), network, shows: null, saw: null, ...speak(socket) };
    everybody.add(person);

    const enter = ({ room: name, key, was, note }) => {
      if (room || typeof name !== 'string' || !/^[\w-]{4,40}$/.test(name) || typeof key !== 'string' || !key || key.length > LONGEST_KEY) return person.end();
      room = rooms.get(name);
      if (!room) {
        if (rooms.size >= MOST_ROOMS && !forgetOne()) return person.end();
        // After this program was started anew the first who comes back brings what was written in the room
        rooms.set(name, room = { numbers: new Map(), here: new Map(), note: readNote(note), left: 0 });
      }
      code = name;
      number = numberOf(room, key, was);
      if (!number || (room.here.size >= MOST_IN_ROOM && !room.here.has(number))) { room = null; person.say({ full: true }); return person.end(); }
      // The same browser over a new line, before the old one was seen to be dead
      const before = room.here.get(number);
      room.here.set(number, person);
      if (before) { before.shows = null; before.end(); }
      person.say({ you: number, ...whoIsHere(person), note: room.note, ice: iceFor(host) });
      tell();
    };
    /** `near`: who of them shares his network */
    const whoIsHere = reader => ({ here: [...room.here.keys()], near: [...room.here].filter(([, one]) => one !== reader && one.network === reader.network).map(([other]) => other) });
    const tell = () => { for (const [other, reader] of room.here) if (other !== number) reader.say(whoIsHere(reader)); };

    const hear = (isText, message) => {
      person.heard = Date.now();
      if (!isText) return room && handOn(message);
      let said;
      try { said = JSON.parse(message.toString()); } catch { return person.end(); }
      if (said?.enter) enter(said.enter);
      // A page cannot see that its line is dead: it asks now and then
      else if (said?.hi) person.say({ hi: 1 });
      else if (room && typeof said?.note === 'string') room.note = readNote(said.note) ?? room.note;
      else if (room && said?.show !== undefined) { person.shows = readGame(said.show, code); tellSoon(); }
      else if (said?.look) { person.saw ??= ''; tellSoon(); }
    };
    /** The first byte says to whom (0: to all others), and for the reader from whom. */
    const handOn = message => {
      if (message.length < 2) return;
      const to = message[0], content = Buffer.from(message);
      content[0] = number;
      for (const [other, reader] of room.here) if (other !== number && (to === 0 || to === other)) reader.give(content);
    };

    listen(socket, hear, person);
    socket.on('error', () => {});
    socket.on('close', () => {
      everybody.delete(person);
      if (person.shows) tellSoon();
      if (room?.here.get(number) !== person) return;
      room.here.delete(number);
      room.left = Date.now();
      tell();
    });
  }

  /** The same browser has the same number each time, also after this program was started anew. */
  function numberOf(room, key, was) {
    const known = room.numbers.get(key);
    if (known) return known;
    const taken = new Set(room.numbers.values());
    let number = Number.isInteger(was) && was > 0 && was < 250 && !taken.has(was) ? was : 1;
    while (taken.has(number)) number++;
    if (number > 250) return 0;
    room.numbers.set(key, number);
    return number;
  }

  /** What strangers in the same network may read: a name, a map and how many play, and the room behind it. */
  const readGame = (game, room) => {
    if (typeof game !== 'object' || game === null) return null;
    const text = (value, most) => String(value ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, most), count = value => Math.min(Math.max(Math.trunc(Number(value)) || 0, 0), 99);
    return { room, name: text(game.name, 40), map: text(game.map, 60), people: count(game.people), places: count(game.places) };
  };

  const readNote = note => typeof note === 'string' && note.length <= LONGEST_NOTE ? note : null;

  /** The empty room that was left first. */
  function forgetOne() {
    const [oldest] = [...rooms].filter(([, { here }]) => here.size === 0).sort(([, a], [, b]) => a.left - b.left);
    return oldest !== undefined && rooms.delete(oldest[0]);
  }

  const own = stunPort ? answerStun(stunPort) : null;
  const iceFor = host => [...own ? [`stun:${host}:${stunPort}`] : [], ...stun.split(',').filter(Boolean)];

  return { counts: () => ({ rooms: rooms.size, people: everybody.size }), close: () => { clearInterval(askBack); own?.close(); } };
}

const IS_HOME = /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd]|fe80:)/i;

/**
 * Who shares a network: everybody behind one router comes from its one public address. A web server in front of this
 * program says it (the last one in X-Forwarded-For; what stands before it anybody could have written). Addresses inside a
 * house are all the same house: then this program runs there itself.
 */
function networkOf({ headers, socket }) {
  const near = plainAddress(socket.remoteAddress ?? ''), said = String(headers['x-forwarded-for'] ?? '').split(',').at(-1).trim();
  const address = IS_HOME.test(near) && said ? plainAddress(said) : near;
  if (IS_HOME.test(address)) return 'home';
  // By the newer protocol each machine has an address of its own, and the house the first half of it
  return address.includes(':') ? expand(address).slice(0, 4).join(':') : address;
}
const plainAddress = address => address.replace(/^::ffff:(?=\d+\.)/i, '');
const expand = address => {
  const [before, after] = address.split('::').map(part => part.split(':').filter(Boolean).map(piece => parseInt(piece, 16)));
  return after ? [...before, ...Array(Math.max(0, 8 - before.length - after.length)).fill(0), ...after] : before;
};

/** What can be sent to somebody, in the frames of a WebSocket. */
function speak(socket) {
  const frame = (kind, content) => {
    if (!socket.writable) return;
    const { length } = content;
    const head = length < 126 ? Buffer.from([0x80 | kind, length]) : length < 65536 ? Buffer.from([0x80 | kind, 126, length >> 8, length & 255]) : Buffer.from([0x80 | kind, 127, 0, 0, 0, 0, length >>> 24, length >> 16 & 255, length >> 8 & 255, length & 255]);
    socket.cork();
    socket.write(head);
    if (length) socket.write(content);
    socket.uncork();
  };
  return {
    frame,
    say: what => frame(1, Buffer.from(JSON.stringify(what))),
    give: content => {
      if (socket.writableLength > TOO_MUCH) socket.destroy();
      else if (content[1] !== MAY_GET_LOST || socket.writableLength < WAITS) frame(2, content);
    },
    end: () => { frame(8, Buffer.alloc(0)); socket.end(); setTimeout(() => socket.destroy(), 1000).unref(); },
  };
}

/** Puts the frames of a WebSocket together: `hear(isText, message)`. */
function listen(socket, hear, person) {
  let waiting = [], size = 0, parts = [], partsSize = 0, isText = false;
  let allowance = AT_ONCE, since = Date.now();

  const take = length => {
    const whole = waiting.length === 1 ? waiting[0] : Buffer.concat(waiting);
    waiting = length < whole.length ? [whole.subarray(length)] : [];
    size -= length;
    return whole.subarray(0, length);
  };
  const head = () => {
    if (size < 2) return null;
    if (waiting.length > 1) waiting = [Buffer.concat(waiting)];
    const [bytes] = waiting, short = bytes[1] & 127, at = short === 126 ? 4 : short === 127 ? 10 : 2;
    if (size < at + 4) return null;
    const length = short === 126 ? bytes.readUInt16BE(2) : short === 127 ? Number(bytes.readBigUInt64BE(2)) : short;
    return { isLast: bytes[0] >> 7 === 1, kind: bytes[0] & 15, isMasked: bytes[1] >> 7 === 1, at, length };
  };

  socket.on('data', bytes => {
    const now = Date.now();
    allowance = Math.min(AT_ONCE, allowance + (now - since) * STEADY / 1000) - bytes.length;
    since = now;
    if (allowance < 0) {
      socket.pause();
      setTimeout(() => socket.resume(), Math.min(2000, -allowance / STEADY * 1000)).unref();
    }
    waiting.push(bytes);
    size += bytes.length;
    for (let next = head(); next; next = head()) {
      const { isLast, kind, isMasked, at, length } = next;
      if (!isMasked || length + partsSize > LONGEST_MESSAGE) return socket.destroy();
      if (size < at + 4 + length) return;
      const mask = Buffer.from(take(at + 4).subarray(at)), content = Buffer.from(take(length));
      for (let i = 0; i < length; i++) content[i] ^= mask[i & 3];
      if (kind === 8) return person.end();
      if (kind === 9) { person.frame(10, content); continue; }
      if (kind === 10) { person.heard = now; continue; }
      if (kind !== 0) isText = kind === 1;
      parts.push(content);
      partsSize += length;
      if (!isLast) continue;
      const message = parts.length === 1 ? parts[0] : Buffer.concat(parts);
      parts = [];
      partsSize = 0;
      hear(isText, message);
    }
  });
}

/** Tells whoever asks from which address the question came (RFC 8489, the binding request alone). */
function answerStun(port) {
  const COOKIE = 0x2112a442, socket = createSocket('udp4');
  socket.on('message', (question, { address, port: from }) => {
    if (question.length < 20 || question.readUInt16BE(0) !== 0x0001 || question.readUInt32BE(4) !== COOKIE) return;
    const answer = Buffer.alloc(32);
    answer.writeUInt16BE(0x0101, 0);
    answer.writeUInt16BE(12, 2);
    question.copy(answer, 4, 4, 20);
    answer.writeUInt16BE(0x0020, 20); // XOR-MAPPED-ADDRESS
    answer.writeUInt16BE(8, 22);
    answer[25] = 1;
    answer.writeUInt16BE(from ^ COOKIE >>> 16, 26);
    answer.writeUInt32BE((address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0) ^ COOKIE) >>> 0, 28);
    socket.send(answer, from, address);
  });
  socket.on('error', error => console.error('STUN:', error.message));
  socket.bind(port);
  return socket;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const name = randomUUID().slice(0, 8);
  const server = createServer((_request, response) => response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ name, ...service.counts() })));
  const service = introduce(server);
  const port = Number(process.env.PORT ?? 8790), host = process.env.HOST ?? '127.0.0.1';
  server.listen(port, host, () => console.log(`Introduces at ${host}:${port}${ADDRESS}`));
}
