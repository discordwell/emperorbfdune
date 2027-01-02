import { beforeEach, expect } from 'vitest';
import { describe, it } from '../withGame';
import { addComponent, addEntity, createWorld } from 'bitecs';
import { BuildingType, Health, Owner, Position, UnitType } from '../../src/core/ECS';
import { EventBus } from '../../src/core/EventBus';
import { VictorySystem } from '../../src/simulation/Victory';
import { LESSON } from '../../src/campaign/Lesson';
import { setupEnemyLosses } from '../../src/ui/EnemyLosses';
import { getRealRules } from '../parity/rulesOracle';

const BUILDINGS = ['HKConYard', 'HKBarracks', 'HKSmWindtrap'], UNITS = ['HKBuzzsaw', 'Harvester'];

/** Two Harkonnen players, of whom the second loses everything; a skirmish, or a battle of the campaign with a script of its own or without */
function battle(mission: { battle: { special: boolean; script: string } } | null = null) {
  EventBus.clear();
  const world = createWorld(), said: string[] = [], typeRegistry = { buildingTypeNames: BUILDINGS, unitTypeNames: UNITS };
  const minimapRenderer = { alwaysShown: new Set<number>() };
  const begin = () => setupEnemyLosses({
    house: { gameMode: 'skirmish' }, mission, gameRules: getRealRules(), sides: [{ prefix: 'AT' }, { prefix: 'HK' }, { prefix: 'HK' }], game: { getWorld: () => world },
    typeRegistry, gameStats: { buildingsLost: [0, 0, 1] }, victorySystem: new VictorySystem(getRealRules(), typeRegistry as never), minimapRenderer,
    diplomacy: { isUnled: () => false, isEnemy: () => true }, selectionPanel: { addMessage: (text: string) => said.push(text) }, fogOfWar: {}, remembered: { isInSight: () => true, forget: () => {} },
  } as never);
  begin();
  let tick = 0;
  const look = () => {
    EventBus.emit('game:tick', { tick: tick += 25, steps: 25 });
    return said.splice(0);
  };
  const put = (name: string, owner: number) => {
    const eid = addEntity(world), building = BUILDINGS.indexOf(name), type = building >= 0 ? BuildingType : UnitType;
    for (const component of [Position, Health, Owner, type]) addComponent(world, component, eid);
    type.id[eid] = building >= 0 ? building : UNITS.indexOf(name);
    Owner.playerId[eid] = owner;
    Health.current[eid] = 100;
    return eid;
  };
  const fall = (eid: number) => {
    Health.current[eid] = 0;
    EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 });
    return look();
  };
  /** The same battle, saved and loaded */
  const load = () => { EventBus.clear(); begin(); };
  return { put, fall, look, load, shown: () => [...minimapRenderer.alwaysShown] };
}

describe('the end of an enemy', () => {
  let b: ReturnType<typeof battle>;
  beforeEach(() => { b = battle(); });

  it('is not told while he still has units, and these are shown on the map then', () => {
    b.put('HKConYard', 1);
    const yard = b.put('HKConYard', 2), tank = b.put('HKBuzzsaw', 2);
    b.put('HKSmWindtrap', 2);
    b.put('Harvester', 2);
    b.look();
    const said = b.fall(yard);
    expect(said).toContain('Harkonnen 2: 1 unit left to destroy, windtraps do not count');
    expect(said.join()).not.toContain('beaten');
    expect(b.shown()).toEqual([tank]);
    expect(b.fall(tank)).toEqual(['Harkonnen 2 is beaten']);
    b.load();
    expect(b.look()).toEqual([]);
  });

  it('names how many buildings are left, and whose', () => {
    b.put('HKConYard', 2);
    const said = b.fall(b.put('HKBarracks', 2));
    expect(said[0]).toMatch(/^Harkonnen 2: .*1 building left$/);
  });

  // In the lesson one read "it was their last building" while a windtrap stood, and that had to fall too
  it('does not speak of the last building while a windtrap stands', () => {
    for (const mission of [null, { battle: LESSON }]) {
      const b = battle(mission);
      const trap = b.put('HKSmWindtrap', 2);
      const said = b.fall(b.put('HKBarracks', 2)).join();
      expect(said).not.toContain('last building');
      if (!mission) continue;
      expect(said).toContain('1 building left');
      expect(b.shown()).toEqual([trap]);
      expect(b.fall(trap).join()).toContain('the last building');
    }
  });

  it('is told once in a mission: its list of goals counts what is left', () => {
    const b = battle({ battle: { special: true, script: 'HHK Heighliner Mission' } });
    b.put('HKConYard', 2);
    expect(b.fall(b.put('HKBarracks', 2))).toEqual(['Harkonnen 2: Barracks destroyed']);
    expect(b.shown()).toEqual([]);
  });
});
