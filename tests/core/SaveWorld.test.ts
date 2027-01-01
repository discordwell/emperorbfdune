import { describe, expect, it } from 'vitest';
import {
  Health, Position, QUERIES, UnitType, Owner, BuildingType, addComponent, addEntity, commitRemovals, createGameWorld, hasComponent, removeEntity,
  type World,
} from '../../src/core/ECS';
import { captureWorld, restoreWorld } from '../../src/core/save/WorldState';
import { SAVE_VERSION, packBattle, unpackBattle, type SavedBattle } from '../../src/core/save/SaveFile';

function spawn(world: World, kind: typeof UnitType | typeof BuildingType, x: number): number {
  const eid = addEntity(world);
  for (const component of [Position, Health, Owner, kind]) addComponent(world, component, eid);
  Position.x[eid] = x;
  Health.current[eid] = 100 + x / 3;
  return eid;
}

/** Enough coming and going that ids are handed out again and the queries are in no simple order. */
function busyWorld(): World {
  const world = createGameWorld();
  const living: number[] = [];
  for (let i = 0; i < 1500; i++) {
    living.push(spawn(world, i % 3 ? UnitType : BuildingType, i));
    if (living.length > 40) removeEntity(world, living.splice((i * 7) % living.length, 1)[0]);
    commitRemovals(world);
  }
  return world;
}

const orders = (world: World) => Object.fromEntries(Object.entries(QUERIES).map(([name, query]) => [name, [...query(world)]]));

/** What a battle does next: the ids and the order show whether the world is the same. */
function goOn(world: World): unknown {
  const ids: number[] = [];
  for (let i = 0; i < 300; i++) {
    ids.push(spawn(world, UnitType, i));
    if (i % 2) removeEntity(world, QUERIES.unit(world)[i % 11]);
    commitRemovals(world);
  }
  return { ids, orders: orders(world) };
}

describe('a saved world', () => {
  it('has the same ids, values, free ids and orders, and goes on the same way', () => {
    const world = busyWorld();
    const dead = captureWorld(world).freed[0];
    const saved = structuredClone(captureWorld(world));
    const before = orders(world);
    const expected = goOn(world);

    const loaded = createGameWorld();
    restoreWorld(loaded, saved);

    expect(orders(loaded)).toEqual(before);
    for (const eid of before.building) expect(hasComponent(loaded, BuildingType, eid)).toBe(true);
    // A system may still look at a target that is gone
    expect(Position.x[dead]).toBe(saved.columns['Position.x'][dead]);
    expect(goOn(loaded)).toEqual(expected);
  });
});

describe('a save file', () => {
  const battle = {
    info: { version: SAVE_VERSION, name: 'Test', time: 1, mission: 'Arrakeen', house: 'Atreides', tick: 250 },
    setup: { mapId: 'T1' }, campaign: null,
    state: { parts: { a: ['numbers', 'Float32Array', 0], b: ['numbers', 'Uint8Array', 1] }, blobs: [new Float32Array([1.5, -0]), new Uint8Array([7])] },
  } as unknown as SavedBattle;

  it('brings back what was packed', async () => {
    expect(await unpackBattle(await packBattle(battle))).toEqual(battle);
  });

  it('is refused when another version wrote it, or when it is none', async () => {
    const file = await packBattle(battle);
    file[5] = SAVE_VERSION + 1;
    await expect(unpackBattle(file)).rejects.toThrow('another version');
    await expect(unpackBattle(new Uint8Array([1, 2, 3]))).rejects.toThrow('not a saved game');
  });
});
