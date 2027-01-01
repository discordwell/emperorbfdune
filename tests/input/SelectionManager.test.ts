import { afterEach, describe, expect, it, vi } from 'vitest';
import { addComponent, addEntity, createWorld } from 'bitecs';
import { Health, Owner, Position, Selectable } from '../../src/core/ECS';
import { SelectionManager } from '../../src/input/SelectionManager';

describe('the number of a group, pressed twice', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** The page hears of the presses at once, with the time at which the hand made them. */
  function press(times: number[]): number {
    const world = createWorld(), eid = addEntity(world), panTo = vi.fn();
    for (const part of [Selectable, Health, Owner, Position]) addComponent(world, part, eid);
    Health.current[eid] = 1;
    Owner.playerId[eid] = 0;
    Position.x[eid] = Position.z[eid] = 50;
    const selection = new SelectionManager({ panTo } as never, {} as never, () => true, () => world);
    selection.select([eid]);
    selection.setGroup(1);
    for (const timeStamp of times) { vi.stubGlobal('event', { timeStamp }); selection.recallGroup(1); }
    return panTo.mock.calls.length;
  }

  // On a page that drew for a second the second press was answered too late, and the view stayed
  it('goes there when the hand was quick, and only then', () => {
    vi.spyOn(performance, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(2500);
    expect(press([5000, 5300])).toBe(1);
    expect(press([5000, 5900])).toBe(0);
  });
});
