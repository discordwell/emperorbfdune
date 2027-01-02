import { describe, expect, it } from 'vitest';
import { DataPaths, SaveMismatch, differences, hashState, readState, writeState, type Scope, type StateImage } from '../../src/core/save/StateImage';

class Turret {
  heat = 0;
  target: { x: number } | null = null;
}

class Squad {
  static readonly transient = ['onChange', 'ruins[].mesh'];
  orders = new Map<number, { x: number; z: number }>();
  members = new Set<number>();
  leader: Turret = new Turret();
  ruins: { tick: number; mesh?: object }[] = [];
  onChange = () => {};
  def: object | null = null;
  other: object | null = null;
}

class Camera {
  static readonly state = ['zoom'];
  zoom = 1;
  lens = () => {};
}

const rules = { units: new Map([['Trike', { speed: 9, levels: [{ xp: 3 }] }]]) };
const camera = new Camera();

function scope(squad: Squad): Scope {
  return { names: new Map<object, string>([[squad, 'squad'], [camera, 'camera']]), data: new DataPaths({ rules }), classes: { Turret } };
}

/** Through text, as a file would do it. */
function written(squad: Squad): StateImage {
  const image = writeState(scope(squad), new Map([['squad', squad]]));
  return { parts: JSON.parse(JSON.stringify(image.parts)), blobs: image.blobs };
}

function loaded(image: StateImage, squad = new Squad()): Squad {
  readState(scope(squad), new Map([['squad', squad]]), image);
  return squad;
}

describe('StateImage', () => {
  it('brings back every value, in the same order', () => {
    const squad = new Squad();
    for (const eid of [7, 3, 5]) squad.members.add(eid);
    squad.members.delete(7);
    squad.members.add(7);
    squad.orders.set(9, { x: -0, z: NaN }).set(2, { x: Infinity, z: 0.1 + 0.2 });
    squad.other = { nothing: undefined, list: [1, , 'two', null, false], numbers: new Float32Array([0.5, -0, NaN]) };

    const copy = loaded(written(squad));

    expect([...copy.members]).toEqual([3, 5, 7]);
    expect([...copy.orders]).toEqual([...squad.orders]);
    expect(Object.is(copy.orders.get(9)!.x, -0)).toBe(true);
    expect(copy.other).toEqual(squad.other);
    expect(1 in (copy.other as { list: unknown[] }).list).toBe(false);
    expect(hashState(written(copy))).toBe(hashState(written(squad)));
  });

  // Every mission that was saved before the computer players got new plans was refused
  it('leaves a field as the game was started that the save is too old to know, and refuses one that nobody names', () => {
    const squad = new Squad(), old = written(squad), read = (lacks?: Set<string>): Squad => {
      const copy = new Squad();
      copy.leader.heat = 7;
      readState(scope(copy), new Map([['squad', copy]]), old, false, lacks);
      return copy;
    };
    const fields = old.parts.squad as unknown[];
    fields.splice(fields.indexOf('leader'), 2);

    expect(read(new Set(['squad.leader'])).leader.heat).toBe(7);
    expect(() => read()).toThrow(SaveMismatch);
  });

  it('keeps shared objects shared, also in a circle', () => {
    const squad = new Squad();
    const point = { x: 1, z: 2, self: null as object | null };
    point.self = point;
    squad.orders.set(1, point).set(2, point);
    squad.leader.target = point;

    const copy = loaded(written(squad));

    expect(copy.orders.get(1)).toBe(copy.orders.get(2));
    expect(copy.leader.target).toBe(copy.orders.get(1));
    expect((copy.orders.get(1) as typeof point).self).toBe(copy.orders.get(1));
  });

  it('fills the Maps, Sets and objects that the running game already holds', () => {
    const squad = new Squad();
    squad.orders.set(4, { x: 1, z: 1 });
    squad.leader.heat = 3;
    const image = written(squad);

    const live = new Squad();
    live.orders.set(8, { x: 0, z: 0 });
    const { orders, leader } = live;
    loaded(image, live);

    expect(live.orders).toBe(orders);
    expect([...orders.keys()]).toEqual([4]);
    expect(live.leader).toBe(leader);
    expect(leader.heat).toBe(3);
  });

  it('refers to the data of the game and to its systems instead of copying them', () => {
    const squad = new Squad();
    squad.def = rules.units.get('Trike')!.levels[0];
    squad.other = camera;

    const copy = loaded(written(squad));

    expect(copy.def).toBe(rules.units.get('Trike')!.levels[0]);
    expect(copy.other).toBe(camera);
  });

  it('leaves out what a class declares, and only that', () => {
    const squad = new Squad();
    squad.ruins.push({ tick: 5, mesh: { material: () => {} } });
    const image = written(squad);
    expect(loaded(image).ruins).toEqual([{ tick: 5 }]);

    camera.zoom = 4;
    const zoomed = writeState(scope(squad), new Map([['camera', camera]]));
    camera.zoom = 1;
    readState(scope(squad), new Map([['camera', camera]]), zoomed);
    expect(camera.zoom).toBe(4);
  });

  it('refuses what it cannot write and names the place', () => {
    const squad = new Squad();
    squad.other = { plans: [{ then: () => {} }] };
    expect(() => written(squad)).toThrow('squad.other.plans[0].then: a function');
    squad.other = new Map([['x', new Date()]]);
    expect(() => written(squad)).toThrow('squad.other[x]: an object of the class Date');
  });

  it('refuses a save that lacks a field of the game', () => {
    const image = written(new Squad());
    const newer = new Squad() as Squad & { morale?: number };
    newer.morale = 10;
    expect(() => loaded(image, newer)).toThrow(SaveMismatch);
  });

  it('names the first difference', () => {
    const here = new Squad(), there = new Squad();
    here.orders.set(3, { x: 1, z: 2 });
    there.orders.set(3, { x: 1, z: 5 });
    expect(differences(written(here), written(there))).toEqual(['squad.orders[3].z: 2 | 5']);
    expect(differences(written(here), written(here))).toEqual([]);
  });
});
