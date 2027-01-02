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
  const game = { tick: 0, getTickCount() { return this.tick; }, conduct() {}, beat() {} };
  let line!: OrderLine;
  const carriedOut: string[] = [];
  const ctx = { game, checks: [], orders: { connect(to: OrderLine) { line = to; } }, hashTracker: { getHash: (): number | null => 1 } };
  const battle = new Battle({ id: 'b', setup: {}, seats: [[1, 0], [2, 1]], names: [] } as never, circle as never, true);
  battle.take(ctx as never);
  const play = () => battle.advance(40, () => { game.tick++; carriedOut.push(...line.due(game.tick).map(({ order }) => order.type)); });
  return { battle, play, game, carriedOut, order: (type: string) => line.send({ type } as never) };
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

// Who led left for good, by 'Leave' or 'Exit game': the one who led after him forgot that and waited a minute for him
it('nobody waits for somebody who has left for good, also when he led', () => {
  const circle = circleOf(1), { battle, play, game } = battleOf(circle);
  battle.hearQuick(2, lead(50));
  while (game.tick < 50) play();
  battle.hearSure(2, { battle: 'b', say: 'leave' });
  circle.leader = 1;
  battle.leaderChanged();
  circle.isHere = () => false;
  circle.others = [];
  for (let i = 0; i < 40; i++) { vi.advanceTimersByTime(100); play(); }
  expect(battle.standing.waits).toEqual([]);
  expect(game.tick).toBeGreaterThan(60);
  battle.stop();
});
