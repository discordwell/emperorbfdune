import { describe, expect, it } from 'vitest';
import { inQueue, isGathered, middleOf, readiness, toPlace } from '../../src/ui/Advice';

/** The line said "Next: build a Windtrap" while an Outpost waited for its place, and "Outpost: 0%" while a Refinery was being built. */
describe('the line for beginners, about buildings', () => {
  it('speaks of the building in the hand, then of the one that is ready, whichever it is', () => {
    expect(toPlace('ATSmWindtrap', ['ATOutpost'])).toEqual({ kind: 'inHand', type: 'ATSmWindtrap' });
    expect(toPlace(undefined, ['ATOutpost'])).toEqual({ kind: 'ready', type: 'ATOutpost' });
    expect(toPlace(undefined, [])).toBeNull();
  });

  it('follows the first in the queue and names the one that waits behind it', () => {
    const queue = [{ typeName: 'ATRefinery', progress: 0.4 }, { typeName: 'ATOutpost', progress: 0 }];
    expect(inQueue('ATOutpost', queue)).toEqual({ kind: 'building', type: 'ATRefinery', progress: 0.4, then: 'ATOutpost' });
    expect(inQueue('ATRefinery', queue)).toEqual({ kind: 'building', type: 'ATRefinery', progress: 0.4 });
    expect(inQueue('ATBarracks', queue)).toBeNull();
  });
});

/** Eleven units worth 1,500, strung out, were sent against an army worth 2,600 and died in 15 seconds. */
describe('the advice to attack', () => {
  it('waits until the army is worth much more than the strongest enemy', () => {
    expect(readiness(11, 1500, [2600])).toBeLessThan(0.3);
    expect(readiness(11, 1500, [200, 2600])).toBeLessThan(0.3);
    expect(readiness(22, 10290, [3929])).toBe(1);
  });

  it('waits for ten fighters, also when the enemy has nobody', () => {
    expect(readiness(4, 3200, [0])).toBe(0.4);
    expect(readiness(10, 900, [0])).toBe(1);
  });

  it('waits until they stand together, a straggler or two aside', () => {
    const together = Array.from({ length: 12 }, (_, i) => ({ x: 50 + (i % 4) * 3, z: 50 + Math.floor(i / 4) * 3 }));
    expect(isGathered(together)).toBe(true);
    expect(isGathered([...together, { x: 200, z: 200 }])).toBe(true);
    expect(isGathered(together.map(({ x, z }, i) => ({ x: x + i * 10, z })))).toBe(false);
    expect(isGathered([])).toBe(false);
  });

  it('gathers where one of them stands already', () => {
    const army = [{ x: 0, z: 0 }, { x: 40, z: 6 }, { x: 90, z: 0 }];
    expect(army).toContain(middleOf(army));
  });
});
