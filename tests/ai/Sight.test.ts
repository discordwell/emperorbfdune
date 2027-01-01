import { beforeEach, describe, expect, it } from 'vitest';
import {
  Health, Owner, Position, UnitType, ViewRange, addComponent, addEntity, createGameWorld, type World,
} from '../../src/core/ECS';
import { Sight } from '../../src/ai/Sight';
import { Sight as View } from '../../src/simulation/combat/Sight';

const TANK = { name: 'HKAssault', unit: {}, building: null, armed: true } as any;

describe('What a computer player knows of its enemies', () => {
  let world: World, sight: Sight, view: View, step: number;
  const nowhere = new Float32Array(1000);

  const unit = (owner: number, x: number, z: number, view: number) => {
    const eid = addEntity(world);
    for (const part of [Position, Health, Owner, UnitType, ViewRange]) addComponent(world, part, eid);
    Position.x[eid] = x; Position.z[eid] = z;
    Health.current[eid] = Health.max[eid] = 100;
    Owner.playerId[eid] = owner;
    ViewRange.range[eid] = view;
    return eid;
  };
  const look = () => { for (let i = 0; i < 12; i++) view.update(world, ++step, nowhere); sight.look(step, 0); sight.look(step, 1); };

  beforeEach(() => {
    world = createGameWorld();
    step = 0;
    view = new View();
    view.fit(128, 128);
    sight = new Sight({
      game: { getWorld: () => world },
      terrain: { getMapWidth: () => 128, getMapHeight: () => 128 },
      combatSystem: { sight: view, fighters: { onRock: [], shownTo: () => true, isFoe: (side: number, eid: number) => Owner.playerId[eid] !== side } },
    } as any, 1, { of: () => TANK } as any);
  });

  it('is nothing until one of its own has them in view', () => {
    const scout = unit(1, 20, 20, 20), enemy = unit(2, 200, 200, 20);
    look();
    expect(sight.enemies.size).toBe(0);
    expect(sight.age(200, 200)).toBe(Infinity);
    Position.x[scout] = 190; Position.z[scout] = 200;
    look();
    expect(sight.enemies.get(enemy)).toMatchObject({ x: 200, z: 200, owner: 2 });
  });

  it('is where they were last seen, not where they went', () => {
    const scout = unit(1, 190, 200, 20), enemy = unit(2, 200, 200, 20);
    look();
    Position.x[scout] = 20; Position.z[scout] = 20;
    Position.x[enemy] = 120; Position.z[enemy] = 120;
    for (let i = 0; i < 10; i++) look();
    expect(sight.enemies.get(enemy)).toMatchObject({ x: 200, z: 200 });
    expect(sight.isVisible(sight.enemies.get(enemy)!)).toBe(false);
  });
});
