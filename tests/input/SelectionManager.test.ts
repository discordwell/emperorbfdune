import { afterEach, describe, expect, it, vi } from 'vitest';
import { addComponent, addEntity, createWorld } from 'bitecs';
import { Health, Owner, Position, Selectable, UnitType } from '../../src/core/ECS';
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
    const selection = new SelectionManager({ panTo } as never, {} as never, () => true, () => false, () => world);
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

it("'Army' leaves the tank at home that is on Hold Position, and tells so", () => {
  const world = createWorld();
  const [a, b, guard, harvester] = [1, 2, 3, 4].map(x => {
    const eid = addEntity(world);
    for (const component of [Position, Health, Owner, Selectable, UnitType]) addComponent(world, component, eid);
    Position.x[eid] = x; Health.current[eid] = 1; Owner.playerId[eid] = 0;
    return eid;
  });
  const visits: number[] = [], left: number[][] = [];
  const selection = new SelectionManager({ panTo: (x: number) => visits.push(x) } as never, {} as never, eid => eid !== harvester, eid => eid === guard, () => world);
  selection.onLeftOut = eids => left.push(eids);
  selection.selectArmy();
  expect(selection.getSelectedEntities()).toEqual([a, b]);
  expect([left, visits]).toEqual([[[guard, harvester]], []]);
  selection.selectArmy();
  expect([left.length, visits]).toEqual([1, [1.5]]);
});

// Two lead one army. The friend had thirty of forty-one in hand: eleven went to attack, and nothing said why
it('tells whom a box leaves to the friend who has them in hand', () => {
  const world = createWorld();
  const [mine, hers, both] = [1, 2, 3].map(x => {
    const eid = addEntity(world);
    for (const component of [Position, Health, Owner, Selectable, UnitType]) addComponent(world, component, eid);
    Position.x[eid] = x; Health.current[eid] = 1; Owner.playerId[eid] = 0;
    return eid;
  });
  const left: number[][] = [], selection = new SelectionManager({ panTo: () => {} } as never, {} as never, () => true, () => false, () => world);
  selection.onLeftOut = eids => left.push(eids);
  selection.isInOtherHand = eid => eid === hers;
  selection.selectBox({ army: [mine, hers, both], others: [] });
  expect(selection.getSelectedEntities()).toEqual([mine, both]);
  expect(left).toEqual([[hers]]);
});
