import { beforeEach, describe, expect, it } from 'vitest';
import { createWorld } from 'bitecs';
import { addComponent, addEntity, BuildingType, Health, Owner, Position, removeEntity, Rotation } from '../../src/core/ECS';
import { Remembered } from '../../src/rendering/Remembered';

/** A player marched round the whole map for the last building, because each vanished as soon as nobody stood near it. */
describe('enemy buildings out of sight', () => {
  const names = ['HKFactory', 'ATConYard'];
  const occupy = [['b', 'b'], ['b', 'b']];
  const rules = { buildings: new Map(names.map(name => [name, { occupy, deployTiles: [] }])) } as never;
  let world: ReturnType<typeof createWorld>, seenTiles: Set<string>, remembered: Remembered;
  const look = (...tiles: string[]): void => { seenTiles = new Set(tiles); remembered.update(world); };
  const build = (type: number, owner: number, x: number, z: number): number => {
    const eid = addEntity(world);
    for (const component of [Position, Rotation, Health, Owner, BuildingType]) addComponent(world, component, eid);
    Position.x[eid] = x; Position.z[eid] = z; Position.y[eid] = 0; Rotation.y[eid] = 0;
    Health.current[eid] = Health.max[eid] = 100; Owner.playerId[eid] = owner; BuildingType.id[eid] = type;
    return eid;
  };

  beforeEach(() => {
    world = createWorld();
    seenTiles = new Set();
    remembered = new Remembered({ sees: (x, z) => seenTiles.has(`${Math.floor(x / 2)},${Math.floor(z / 2)}`), isTileExplored: () => true }, rules, names);
  });

  it('knows nothing of what nobody has seen', () => {
    build(0, 1, 20, 20);
    look();
    expect(remembered.outOfSight()).toEqual([]);
  });

  it('keeps one as it was last seen, whatever happens to it meanwhile', () => {
    const factory = build(0, 1, 20, 20);
    Health.current[factory] = 40;
    look('9,9'); // One corner of it
    expect(remembered.outOfSight()).toEqual([]);
    Health.current[factory] = 90;
    look();
    expect(remembered.outOfSight()).toMatchObject([{ eid: factory, seen: { type: 'HKFactory', owner: 1, x: 20, z: 20, health: 0.4 } }]);
    removeEntity(world, factory);
    look();
    expect(remembered.outOfSight()).toMatchObject([{ eid: null, seen: { health: 0.4 } }]);
  });

  it('forgets one when somebody sees that it is gone', () => {
    const factory = build(0, 1, 20, 20);
    look('9,9');
    Health.current[factory] = 0;
    look();
    expect(remembered.count).toBe(1);
    look('10,10');
    expect(remembered.count).toBe(0);
  });

  it('forgets one when the player is told that it fell, though nobody looked', () => {
    const factory = build(0, 1, 20, 20);
    look('9,9');
    look();
    Health.current[factory] = 0;
    remembered.forget(factory);
    look();
    expect(remembered.count).toBe(0);
  });

  it('has no place for the player\'s own', () => {
    build(0, 1, 20, 20);
    build(1, 0, 40, 40);
    look('9,9', '19,19');
    look();
    expect(remembered.outOfSight().map(({ seen }) => seen.type)).toEqual(['HKFactory']);
  });
});
