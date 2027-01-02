import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OrderLine } from '../../src/core/Orders';
import { Battle } from '../../src/net/Battle';

vi.mock('../../src/net/ownCopy', () => ({ keepOwnCopy: () => ({ now: async () => {}, end() {} }) }));

/** The circle of two people as Battle.ts asks it, led by whom the test says */
function circleOf(me: number) {
  return { me, leader: 2, canLead: true, isCutOff: false, leaderlessFor: 0, others: [3 - me], met: [3 - me], lines: new Map(), isHere: () => true, quick: vi.fn(), sure: vi.fn(), tellAll: vi.fn(), raise() {}, get leads() { return this.leader === this.me; } };
}

/** As much of a running battle as the line needs to know */
function battleOf(circle: ReturnType<typeof circleOf>) {
  const game = { tick: 0, getTickCount() { return this.tick; }, get given() { return this.tick; }, get over() { return this.tick; }, conduct() {}, beat() {} };
  let line!: OrderLine;
  const carriedOut: string[] = [];
  const beaten = new Set<number>();
  const ctx = { game, checks: [], victorySystem: { isBeaten: (side: number) => beaten.has(side) }, orders: { connect(to: OrderLine) { line = to; } }, hashTracker: { getHash: (): number | null => 1 } };
  const battle = new Battle({ id: 'b', setup: {}, seats: [[1, 0], [2, 1]], names: [] } as never, circle as never, true);
  battle.take(ctx as never);
  const play = () => battle.advance(40, () => { game.tick++; carriedOut.push(...line.due(game.tick).map(({ order }) => order.type)); });
  return { battle, play, game, beaten, carriedOut, order: (type: string) => line.send({ type } as never) };
}

const lead = (to: number, check: [number, number] | null = null) => ({ battle: 'b', from: 1, to, head: to, orders: [], got: 0, check, since: 0, halt: { paused: 0, waits: [], replaced: [], speed: 1 } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('document', { hidden: false, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('sessionStorage', { removeItem() {} });
  vi.stubGlobal('Worker', class { onmessage = null; terminate() {} });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

// A page that hung for seconds had asked for a state, led again before it came, and put it into its own lead: the other's battle differed
it('neither leads while it waits for the state of the others, nor takes one while it leads', () => {
  const circle = circleOf(1), { battle, play, game } = battleOf(circle);
  battle.hearQuick(2, lead(50));
  while (game.tick < 50) play();
  battle.hearQuick(2, lead(50, [50, 2]));
  expect(circle.sure).toHaveBeenCalledWith(2, expect.objectContaining({ say: 'state?', why: 'differs' }));
  expect(circle.canLead).toBe(false);

  // The other one is gone for so long that this is the best that is left
  circle.leaderlessFor = 6000;
  vi.advanceTimersByTime(200);
  expect(circle.canLead).toBe(true);
  circle.leader = 1;
  battle.leaderChanged();
  battle.hearSure(2, { battle: 'b', say: 'state', step: 20, taken: [], bytes: 4 });
  battle.hearSure(2, new Uint8Array(4));
  circle.leaderlessFor = 0;
  battle.hearQuick(2, { battle: 'b', known: 50, done: 50, asks: [], isReady: true, loaded: 1 });
  vi.advanceTimersByTime(2000);
  play();
  expect(game.tick).toBe(51);
  battle.stop();
});

// The page of a campaign's owner, opened anew, was taken for the leader for a moment: it never asked, and stood there for ever
it('asks for the state of a running battle also when it was taken for the leader as it came in', () => {
  const circle = circleOf(1);
  circle.leader = 1;
  const battle = new Battle({ id: 'b', setup: {}, seats: [[1, 0], [2, 0]], names: [] } as never, circle as never, false);
  void battle.askForState();
  expect(circle.canLead).toBe(false);
  circle.leader = 2;
  battle.leaderChanged();
  vi.advanceTimersByTime(300);
  expect(circle.sure).toHaveBeenCalledWith(2, expect.objectContaining({ say: 'state?', why: 'new' }));
  battle.stop();
});

// Two pages that were silent for seconds in turn: one had played turns that did not count, waited for a state, and had to lead after all.
// Its turns went on from where they were cut, so that its own orders were over before they came, and the battles differed after each repair
it('whoever leads after his turns were cut goes on from the step that he has played', () => {
  const circle = circleOf(1), { battle, play, game, carriedOut, order } = battleOf(circle);
  battle.hearQuick(2, lead(50));
  while (game.tick < 50) play();
  battle.hearQuick(2, { ...lead(0), from: 51, head: 30, since: 30 });
  expect(circle.sure).toHaveBeenCalledWith(2, expect.objectContaining({ say: 'state?', why: 'behind' }));
  circle.leaderlessFor = 6000;
  vi.advanceTimersByTime(200);
  circle.leader = 1;
  battle.leaderChanged();
  circle.leaderlessFor = 0;
  const report = { battle: 'b', known: 30, done: 30, asks: [], isReady: true, loaded: 1 };
  battle.hearQuick(2, report);
  vi.advanceTimersByTime(2000);
  order('stop');
  play();
  battle.hearQuick(2, report);
  play();
  expect(carriedOut).toEqual(['stop']);
  // The other one cannot come after with turns: he takes the state
  expect(circle.quick).toHaveBeenLastCalledWith(2, expect.objectContaining({ from: 31, to: 0, head: game.tick, since: 50 }));
  battle.stop();
});

// A page that was stuck again and again had led from turn 20 on, and the other one from turn 10: it kept turns that nobody else had, and the battles differed
it('turns that the one who leads now has never heard of are given up, also when my own lead began later than his', () => {
  const circle = circleOf(1), { battle, play, game } = battleOf(circle);
  battle.hearQuick(2, lead(20));
  while (game.tick < 20) play();
  circle.leader = 1;
  battle.leaderChanged();
  battle.hearQuick(2, { battle: 'b', known: 10, done: 10, asks: [], isReady: true, loaded: 1 });
  vi.advanceTimersByTime(2000);
  while (game.tick < 40) play();
  circle.sure.mockClear();
  circle.leader = 2;
  battle.leaderChanged();
  battle.hearQuick(2, { ...lead(0), from: 11, head: 50, since: 10 });
  expect(circle.sure).toHaveBeenCalledWith(2, expect.objectContaining({ say: 'state?', why: 'behind' }));
  battle.stop();
});

// Two pages were stuck in turn. One led from turn 20 on, was silent at 30 and led again, and said that its lead began there: the other one had led
// up to turn 25 by itself and kept those five turns, and an order that was in one battle only was missing in the other
it('who was silent and leads again says from where on all turns are his', () => {
  const circle = circleOf(1), { battle, play, game } = battleOf(circle), leadAgain = (): void => {
    circle.leader = 1;
    battle.leaderChanged();
    battle.hearQuick(2, { battle: 'b', known: game.tick, done: game.tick, asks: [], isReady: true, loaded: 1 });
    vi.advanceTimersByTime(2000);
  };
  battle.hearQuick(2, lead(20));
  while (game.tick < 20) play();
  leadAgain();
  while (game.tick < 30) play();
  circle.leader = 0;
  battle.leaderChanged();
  leadAgain();
  play();
  expect(circle.quick).toHaveBeenLastCalledWith(2, expect.objectContaining({ head: 31, since: 20 }));
  battle.stop();
});

// It waited for a state, nobody was there for five seconds, and then the one who led spoke again: it compared its numbers, which were wrong for a
// reason that it knew, threw the state away that came, and told the player that his battle had been set right
it('who waited for a state when nobody was there asks for it again, and compares nothing until it is here', () => {
  const circle = circleOf(1), { battle, play, game } = battleOf(circle);
  battle.hearQuick(2, lead(50));
  while (game.tick < 50) play();
  battle.hearQuick(2, { ...lead(0), from: 51, head: 30, since: 30 });
  circle.leaderlessFor = 6000;
  vi.advanceTimersByTime(200);
  expect(circle.canLead).toBe(true);
  circle.leaderlessFor = 0;
  circle.sure.mockClear();
  vi.advanceTimersByTime(20_000);
  battle.hearQuick(2, { ...lead(60, [50, 2]), from: 31, since: 30 });
  expect(circle.canLead).toBe(false);
  expect(circle.sure.mock.calls.map(([, { why }]) => why)).toEqual(['behind']);
  battle.stop();
});

// Whoever has just taken the lead first asks what the others know. His numbers were compared with those of turns that counted no more
it('numbers of somebody who has not said yet where his lead begins are not compared', () => {
  const circle = circleOf(1), { battle, play, game } = battleOf(circle);
  battle.hearQuick(2, lead(50));
  while (game.tick < 50) play();
  battle.hearQuick(2, { ...lead(0, [50, 2]), from: 51, head: 50, since: null });
  expect(circle.sure).not.toHaveBeenCalled();
  battle.hearQuick(2, { ...lead(0, [50, 2]), from: 51, head: 40, since: 40 });
  expect(circle.sure.mock.calls.map(([, { why }]) => why)).toEqual(['behind']);
  battle.stop();
});

// Who led had pressed Leave, and the other one read "Waiting 0:58"
it('nobody waits for whoever has led and gone for good', () => {
  const circle = circleOf(1), { battle, play, game } = battleOf(circle);
  battle.hearQuick(2, lead(20));
  while (game.tick < 20) play();
  battle.hearSure(2, { battle: 'b', say: 'leave' });
  circle.leader = 1;
  circle.others = [];
  circle.isHere = () => false;
  battle.leaderChanged();
  vi.advanceTimersByTime(2500);
  expect(battle.standing.waits).toEqual([]);
  expect(battle.standing.replaced).toEqual([2]);
  play();
  expect(game.tick).toBe(21);
  battle.stop();
});

// A friend who was beaten had closed his page, and the other one's battle stood still for a minute
it('nobody waits for whoever is beaten', () => {
  const circle = circleOf(1);
  circle.leader = 1;
  const { battle, play, game, beaten } = battleOf(circle), here = { battle: 'b', known: 0, done: 0, asks: [], isReady: true, loaded: 1 };
  battle.hearQuick(2, here);
  vi.advanceTimersByTime(300);
  while (game.tick < 20) { play(); battle.hearQuick(2, { ...here, known: game.tick, done: game.tick }); }
  beaten.add(1);
  circle.others = [];
  circle.isHere = () => false;
  vi.advanceTimersByTime(3000);
  expect(battle.standing.waits).toEqual([]);
  play();
  expect(game.tick).toBe(21);
  battle.stop();
});

// Her browser stood still for seconds while she led, and she had just given an order. The other one led from then on and took none of hers for the rest of the battle
it('who led before is still obeyed: what had no turn yet, or one that the others never heard of, is asked for again', () => {
  const circle = circleOf(1), { battle, play, game, order } = battleOf(circle);
  circle.leader = 1;
  battle.leaderChanged();
  const report = { battle: 'b', known: 0, done: 0, asks: [], isReady: true, loaded: 1 };
  battle.hearQuick(2, report);
  vi.advanceTimersByTime(2000);
  play();
  const heard = game.tick;
  order('move');
  play();
  order('stop');
  circle.leader = 2;
  battle.leaderChanged();
  battle.hearQuick(2, { ...lead(0), from: heard + 1, head: heard, since: heard });
  circle.quick.mockClear();
  order('attack');
  expect(circle.quick).toHaveBeenLastCalledWith(2, expect.objectContaining({ asks: [1, 2, 3].map((number, i) => ({ number, order: { type: ['move', 'stop', 'attack'][i] } })) }));
  battle.stop();
});

it('takes the orders of somebody also when one before them was lost', () => {
  const circle = circleOf(1), { battle, play, carriedOut } = battleOf(circle);
  circle.leader = 1;
  battle.leaderChanged();
  const report = { battle: 'b', known: 0, done: 0, isReady: true, loaded: 1 };
  battle.hearQuick(2, { ...report, asks: [] });
  vi.advanceTimersByTime(2000);
  battle.hearQuick(2, { ...report, asks: [{ number: 1, order: { type: 'move' } }] });
  play();
  battle.hearQuick(2, { ...report, asks: [{ number: 3, order: { type: 'stop' } }, { number: 4, order: { type: 'attack' } }] });
  play();
  battle.hearQuick(2, { ...report, asks: [{ number: 3, order: { type: 'stop' } }] });
  play();
  expect(carriedOut).toEqual(['move', 'stop', 'attack']);
  battle.stop();
});
