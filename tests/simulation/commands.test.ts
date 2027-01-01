import { describe, expect, it, vi } from 'vitest';
import { addComponent, addEntity, createWorld } from 'bitecs';
import { Harvester, Health, MoveTarget } from '../../src/core/ECS';
import { Commands, type CommandsDeps } from '../../src/simulation/Commands';

describe('gathering point of a factory', () => {
  const world = createWorld();
  const orderMove = vi.fn();
  const quiet = new Proxy({}, { get: () => () => undefined });
  const commands = new Commands({ movement: { orderMove }, combat: quiet, getWorld: () => world } as unknown as CommandsDeps);
  const make = (...kinds: Parameters<typeof addComponent>[1][]) => {
    const eid = addEntity(world);
    for (const kind of [Health, ...kinds]) addComponent(world, kind, eid);
    Health.current[eid] = 100;
    return eid;
  };

  it('draws new tanks, but a new harvester goes to work by itself', () => {
    const factory = make();
    commands.execute({ type: 'rally', eids: [factory], x: 40, z: 60 });
    const tank = make(MoveTarget), harvester = make(MoveTarget, Harvester);
    commands.sendToRally(tank, factory);
    commands.sendToRally(harvester, factory);
    expect(orderMove.mock.calls).toEqual([[[tank], 40, 60]]);
  });
});
