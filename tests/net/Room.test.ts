/** Who leads a room when nobody is heard. The lines to the others are played here by the test. */
import { beforeEach, expect, it, vi } from 'vitest';
import { Room } from '../../src/net/Room';
import { leave, shownName } from '../../src/net/roomRules';
import type { RoomState } from '../../src/net/RoomState';

interface Events { note(note: string | null, isAlone: boolean): void; leader(): void; sure(from: number, content: unknown): void }
const line = vi.hoisted(() => ({ events: null as Events | null, canLead: false, leaderlessFor: 0, leader: 0, written: '', gone: false }));

vi.mock('../../src/net/Circle', () => ({
  Circle: class {
    me = 2; get others() { return line.gone ? [] : [1]; } lines = new Map(); isCutOff = false;
    get leader() { return line.leader; }
    get leads() { return line.leader === 2; }
    constructor(_room: string, _key: string, events: Events) { line.events = events; }
    get canLead() { return line.canLead; }
    set canLead(can: boolean) { line.canLead = can; }
    get leaderlessFor() { return line.leaderlessFor; }
    isHere() { return !line.gone; }
    write(note: string) { line.written = note; }
    sure() {} quick() {} tellAll() {} raise() {} show() {} wayTo() { return null; }
  },
}));
vi.mock('../../src/net/ownCopy', () => ({ ownCopyOf: async () => null }));

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(line, { canLead: false, leaderlessFor: 0, leader: 0, written: '', gone: false });
  const kept = new Map<string, string>(), storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('sessionStorage', storage);
  vi.stubGlobal('window', { addEventListener() {} });
  vi.stubGlobal('navigator', {});
});

it('a page that stood still while it loaded listens first, and does not take a running battle away from the others', async () => {
  await Room.join('a-room', []);
  line.events!.note(JSON.stringify({ room: { people: [] }, battle: { id: 'theirs' } }), false);
  // The clock went on, but nothing could be heard meanwhile
  line.leaderlessFor = 20_000;
  await vi.advanceTimersByTimeAsync(500);
  expect(line.canLead).toBe(false);
  // Really nobody there
  await vi.advanceTimersByTimeAsync(7000);
  expect(line.canLead).toBe(true);
});

const battle = { id: 'hers', setup: { house: { gameMode: 'campaign' }, battle: {} }, seats: [[1, 0], [2, 0]], names: [] };
const campaignRoom = (begins: number | null) => ({ version: 5, people: [], mode: 'together', sides: [], begins, campaign: { owner: 1, stamp: 1, progress: null, look: { plan: null, isBriefing: false }, fight: null, result: null } });

it('who took the lead while another one began a battle writes that it is fought: she lost it when she loaded her page anew', async () => {
  await Room.join('campaign-of-hers', []);
  line.events!.sure(1, { say: 'room', room: campaignRoom(null), heard: [] });
  // She is silent for some seconds, for her page loads the battle
  line.leader = 2;
  line.events!.leader();
  line.events!.sure(1, { say: 'begin', battle, isRunning: false });
  const { room, battle: fought } = JSON.parse(line.written);
  expect(room.begins).toBe(0);
  expect(room.campaign.fight.id).toBe('hers');
  expect(fought.id).toBe('hers');
});

it('whoever missed the end of a battle that the others have left comes back into the room', async () => {
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  await Room.join('campaign-of-hers', []);
  line.leader = 1;
  line.events!.sure(1, { say: 'room', room: campaignRoom(0), heard: [] });
  line.events!.sure(1, { say: 'begin', battle, isRunning: false });
  await vi.advanceTimersByTimeAsync(20_000);
  expect(reload).not.toHaveBeenCalled();
  line.events!.sure(1, { say: 'room', room: campaignRoom(null), heard: [] });
  await vi.advanceTimersByTimeAsync(8000);
  expect(reload).toHaveBeenCalledOnce();
});

// The owner of a campaign went from its map to the main menu and back, in one page: she was a stranger in her own campaign
it('whoever leaves a room and comes in again from the same page is the same person, and a second window is not', async () => {
  const taken = new Set<string>();
  const locks = { request: async (name: string, _options: unknown, use: (lock: object | null) => unknown) => { if (taken.has(name)) return use(null); taken.add(name); return use({}); } };
  vi.stubGlobal('navigator', { locks });
  const first = await Room.join('a-room', []), again = await Room.join('a-room', []);
  expect(again.key).toBe(first.key);
  taken.add(`ebfd_room_elsewheretheirs`);
  sessionStorage.setItem('ebfd_room_elsewhere', 'theirs');
  expect((await Room.join('elsewhere', [])).key).not.toBe('theirs');
});

// The friend had the room for himself then, and nobody on the Wi-Fi saw it any more
it('when the host leaves, who came next is the host', () => {
  const maps = [{ id: 'M1', name: 'One', players: 4, width: 9, height: 9, places: [] }] as unknown as Parameters<typeof leave>[2], people = [1, 2, 3].map(id => ({ id, isHere: id !== 2, name: '' }));
  const room = { version: 1, people, mode: 'together', map: 'M1', sides: [], money: 5000, units: 50, win: 'annihilate', begins: null, host: 1 } as RoomState;
  expect(leave(room, 1, maps).host).toBe(3);
  expect(leave(room, 2, maps).host).toBe(1);
});

// He pressed "Main menu" on the page of the result, and she sat before "Ben is away" with everything grey
it('a host who is not heard any more leaves his place on a Wi-Fi to the next one', async () => {
  const maps = [{ id: 'M1', name: 'One', players: 4, width: 9, height: 9, places: [] }] as unknown as Parameters<typeof leave>[2];
  const people = [1, 2].map(id => ({ id, isHere: true, name: '' })), sides = people.map(({ id }) => ({ id, person: id, house: 'AT', ally: '', colour: id, team: id, place: 0, strength: 'easy' }));
  line.gone = true;
  await Room.join('a-room', maps);
  line.events!.note(JSON.stringify({ room: { version: 1, people, mode: 'against', map: 'M1', sides, money: 5000, units: 50, win: 'annihilate', begins: null, host: 1 }, battle: null }), false);
  line.leader = 2;
  line.events!.leader();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(JSON.parse(line.written).room.host).toBe(1);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(JSON.parse(line.written).room).toMatchObject({ host: 2, people: [{ id: 2 }] });
});

// In the chat of the room a friend's name stood between tags as he had sent it: a name could be a program in the other one's page
it('what a friend calls himself is never anything but letters on my page', () => {
  const state = { people: [{ id: 2, isHere: true, name: '<img src=x onerror=alert(1)>' }] } as RoomState;
  expect(shownName(state, 2)).not.toMatch(/[<>&"]/);
});
