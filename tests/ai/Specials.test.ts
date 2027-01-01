import { describe, expect, it } from 'vitest';
import { bestStrike } from '../../src/ai/Specials';

const building = (x: number, z: number) => ({ x, z, kind: { name: 'HKFactory', cost: 1000, building: {} } as any });
const tank = (x: number, z: number) => ({ x, z, kind: { name: 'HKAssault', cost: 900, building: null } as any });

describe('Where a computer player aims its palace weapon', () => {
  it('is where the most of what it knows stands together', () => {
    expect(bestStrike([building(200, 200), building(60, 60), building(66, 62), building(64, 68)], [], 15)!.x).toBeLessThan(70);
  });

  it('is at a crowd that is worth it, and not at a single tank', () => {
    expect(bestStrike([tank(40, 40), tank(42, 41)], [], 15)).toMatchObject({ name: 'HKAssault' });
    expect(bestStrike([tank(40, 40)], [], 15, 1200)).toBeNull();
  });

  it('is nowhere near its own units, and nowhere while it knows nothing', () => {
    expect(bestStrike([building(60, 60)], [{ x: 65, z: 60 }], 15)).toBeNull();
    expect(bestStrike([], [], 15)).toBeNull();
  });
});
