import { createWorld } from 'bitecs';
import { describe, expect, it, vi } from 'vitest';
import { Health, Owner } from '../../src/core/ECS';
import { Orders } from '../../src/core/Orders';
import type { GameContext } from '../../src/core/GameContext';

function game() {
  const execute = vi.fn(), sellBuilding = vi.fn();
  const ctx = { game: { getWorld: () => createWorld() }, commands: { execute }, sellBuilding } as unknown as GameContext;
  for (const [eid, owner, health] of [[1, 0, 100], [2, 1, 100], [3, 0, 0]]) { Owner.playerId[eid] = owner; Health.current[eid] = health; }
  return { ctx, execute, sellBuilding, orders: new Orders() };
}

describe('the gate for orders', () => {
  it('lets only the living units and buildings of the giver obey, as they are when the step begins', () => {
    const { ctx, execute, sellBuilding, orders } = game();
    orders.give({ type: 'stop', eids: [1, 2, 3] });
    orders.give({ type: 'sell', eids: [2] });
    expect(execute).not.toHaveBeenCalled();
    orders.run(ctx, 7);
    expect(execute.mock.calls).toEqual([[{ type: 'stop', eids: [1] }]]);
    expect(sellBuilding).not.toHaveBeenCalled();
  });

  it('plays a record again in the same steps, and the watcher cannot interfere', () => {
    const first = game(), second = game();
    first.orders.give({ type: 'guard', eids: [1] });
    first.orders.run(first.ctx, 3);
    second.orders.play(first.orders.record);
    second.orders.give({ type: 'stop', eids: [1] });
    second.orders.run(second.ctx, 2);
    expect(second.execute).not.toHaveBeenCalled();
    second.orders.run(second.ctx, 3);
    expect(second.execute.mock.calls).toEqual(first.execute.mock.calls);
  });
});
