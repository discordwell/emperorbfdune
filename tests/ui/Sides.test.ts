import { expect } from 'vitest';
import { it } from '../withGame';
import { addComponent, addEntity, createWorld } from 'bitecs';
import { BuildingType, Health, Owner, Position, UnitType } from '../../src/core/ECS';
import { Diplomacy } from '../../src/simulation/Diplomacy';
import { sideName } from '../../src/ui/Sides';
import { getRealRules } from '../parity/rulesOracle';

const BUILDINGS = ['HKOutpost', 'INBarrel1', 'INFRTent'], UNITS = ['HKLightInf', 'INFemaleCiv', 'Harvester'];
const SIDE = 5;

/** A side that a script has made, with these units and buildings */
function nameOf(...names: string[]): string {
  const world = createWorld();
  for (const name of names) {
    const eid = addEntity(world), building = BUILDINGS.indexOf(name), type = building >= 0 ? BuildingType : UnitType;
    for (const component of [Position, Health, Owner, type]) addComponent(world, component, eid);
    type.id[eid] = building >= 0 ? building : UNITS.indexOf(name);
    Owner.playerId[eid] = SIDE;
    Health.current[eid] = Health.max[eid] = 100;
  }
  return sideName({
    game: { getWorld: () => world }, gameRules: getRealRules(), typeRegistry: { buildingTypeNames: BUILDINGS, unitTypeNames: UNITS }, opponents: [], sides: [], diplomacy: new Diplomacy(2),
  } as never, SIDE);
}

// The first Atreides mission called the enemy's main base "Civilians, enemy" once its men had fallen
it('names a base after its house although more barrels than buildings stand in it', () => {
  expect(nameOf('HKOutpost', 'INBarrel1', 'INBarrel1')).toBe('Harkonnen');
  expect(nameOf('HKOutpost', 'INBarrel1', 'INBarrel1', 'Harvester')).toBe('Harkonnen');
});

it('still calls villagers civilians', () => {
  expect(nameOf('INFRTent', 'INFemaleCiv')).toBe('Civilians');
  expect(nameOf('INFRTent')).toBe('Civilians');
});
