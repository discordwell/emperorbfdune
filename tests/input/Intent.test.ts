import { expect, it } from 'vitest';
import { addComponent, addEntity, BuildingType, createGameWorld, Owner, Position, UnitType } from '../../src/core/ECS';
import { intentOf, type Field, type Look } from '../../src/input/Intent';
import type { Commands } from '../../src/simulation/Commands';

it('Attack and then a building sends the army to fight there, a plain click or an enemy unit is a target', () => {
  const world = createGameWorld();
  const put = (owner: number, kind: typeof UnitType | typeof BuildingType, x: number) => {
    const eid = addEntity(world);
    addComponent(world, kind, eid);
    Owner.playerId[eid] = owner; Position.x[eid] = x; Position.z[eid] = 50;
    return eid;
  };
  const man = put(0, UnitType, 10), refinery = put(1, BuildingType, 60), tank = put(1, UnitType, 80);
  const commands = { relationOf: (_: number, eid: number) => Owner.playerId[eid] === 0 ? 'friend' : 'enemy', unitDef: (eid: number) => eid === man ? {} : null, canEnter: () => false, canAttack: () => true, isArmed: () => true } as unknown as Commands;
  const field: Field = { world, commands, player: 0, canGo: () => true, hasSpice: () => false };
  const click = (under: number, attack: boolean, look: Partial<Look> = {}) =>
    intentOf(field, [man], { under, ground: { x: 55, z: 45 }, ...look }, attack ? { kind: 'attackMove', label: '' } : null).orders;
  expect(click(refinery, true)).toMatchObject([{ type: 'attackMove', eids: [man], x: 60, z: 50 }]);
  expect(click(refinery, false)).toMatchObject([{ type: 'attack', target: refinery }]);
  expect(click(refinery, false, { force: true })).toMatchObject([{ type: 'attack', target: refinery, force: true }]);
  expect(click(tank, true)).toMatchObject([{ type: 'attack', target: tank }]);
  // A building that is gone without our knowing is still shown, and a click on it must not send the army past its defenders
  expect(intentOf(field, [man], { under: null, ground: { x: 55, z: 45 }, remembered: true }, null)).toMatchObject({ cursor: 'attack', orders: [{ type: 'attackMove', x: 55, z: 45 }] });
});
