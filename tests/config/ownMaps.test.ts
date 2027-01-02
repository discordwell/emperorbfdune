import { beforeEach, expect, it, vi } from 'vitest';
import { unpackMap } from '../../src/config/DrawnMap';
import { dropMap, keepMap, newMapId, ownMap, ownMaps } from '../../src/config/ownMaps';
import { askedSkirmish, skirmishAddress, skirmishOf, skirmishSetup, trialOf } from '../../src/config/skirmish';
import { twoRocks } from '../drawnMaps';

/** Hours of drawing lie in the browser's storage and nowhere else. */
let storage: Record<string, string>;
beforeEach(() => {
  storage = {};
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage[key] ?? null, setItem: (key: string, value: string) => { storage[key] = value; }, removeItem: (key: string) => { delete storage[key]; },
  });
});

it('two maps with one name are two maps, and the last one kept comes last', () => {
  const first = twoRocks('OWN-1'), second = { ...twoRocks('OWN-2'), places: [] };
  keepMap(first);
  keepMap(second);
  expect(ownMaps()).toEqual([first, second]);
  keepMap({ ...first, name: 'Renamed' });
  expect(ownMaps().map(({ id, name }) => [id, name])).toEqual([['OWN-2', 'Two rocks'], ['OWN-1', 'Renamed']]);
  dropMap('OWN-2');
  expect(ownMaps().map(({ id }) => id)).toEqual(['OWN-1']);
});

it('a map that the editor wrote before is there, and stays one map when it is kept again', () => {
  const rows = Array.from({ length: 48 * 48 }, (_, i) => i);
  storage.ebfd_editor_maps = '["ebfd_editor_old_one"]';
  storage.ebfd_editor_old_one = JSON.stringify({
    version: 2, name: 'Old one', width: 48, height: 48, author: 'x', maxPlayers: 2, entrances: [], scriptPoints: [], entities: [],
    terrain: rows.map(i => i === 5 ? 1 : i === 6 ? 3 : i === 7 ? 5 : 0), spice: rows.map(i => i === 6 ? 0.8 : 0), heightmap: rows.map(i => i % 256),
    spawnPoints: [{ x: 20, z: 40, playerId: 0 }],
  });
  const [map] = ownMaps(), { tiles, relief, places, name } = unpackMap(map);
  expect([name, [...tiles.slice(4, 9)], relief[300], places]).toEqual(['Old one', [0, 1, 128, 2, 0], 300 % 256, [[10, 20]]]);
  keepMap(map);
  expect(ownMaps()).toEqual([map]);
});

it('what cannot be read is not shown, and not thrown away either', () => {
  keepMap(twoRocks('OWN-1'));
  storage.ebfd_editor_maps = '["ebfd_editor_torn","ebfd_editor_OWN-1"]';
  storage.ebfd_editor_torn = '{"tiles":';
  expect(ownMaps().map(({ id }) => id)).toEqual(['OWN-1']);
  keepMap(twoRocks('OWN-3'));
  expect(storage.ebfd_editor_torn).toBe('{"tiles":');
  expect(JSON.parse(storage.ebfd_editor_maps)).toContain('ebfd_editor_torn');
});

it('the address of a battle leads to the map, and the battle has the map in it', () => {
  const map = twoRocks(newMapId());
  keepMap(map);
  const setup = skirmishSetup(askedSkirmish(skirmishAddress(trialOf(map)).slice(1))!);
  expect(setup.drawn).toEqual(map);
  expect(setup.house.opponents).toEqual([{ prefix: 'HK', difficulty: 'easy' }]);
  // A page that is loaded again asks for the same once more
  expect(skirmishSetup(askedSkirmish(skirmishAddress(skirmishOf(setup)).slice(1))!)).toEqual(setup);
  dropMap(map.id);
  expect(ownMap(map.id)).toBeNull();
});
