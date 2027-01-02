import { describe, it, expect } from 'vitest';
import { MovementSystem } from '../../src/simulation/MovementSystem';
import { Navigation, INFANTRY, VEHICLE } from '../../src/simulation/Navigation';
import { TerrainType } from '../../src/rendering/TerrainRenderer';
import { createDefaultUnitDef } from '../../src/config/UnitDefs';
import {
  createGameWorld, addComponent, addEntity,
  Position, Velocity, Speed, MoveTarget, Rotation, Health, Body, Owner,
} from '../../src/core/ECS';

const MAP = 48;

/** A map from rows of letters: # cliff, o infantry rock, ^ high ground, anything else sand. Missing rows are sand. */
function setUp(rows: string[] = []) {
  const solid = new Set<number>();
  const at = (tx: number, tz: number) => tx < 0 || tz < 0 || tx >= MAP || tz >= MAP ? '#' : rows[tz]?.[tx] ?? '.';
  const terrain: any = {
    getMapWidth: () => MAP, getMapHeight: () => MAP,
    getHeightAt: (x: number, z: number) => at(Math.floor(x / 2), Math.floor(z / 2)) === '^' ? 8 : 0,
    getTerrainType: (tx: number, tz: number) => at(tx, tz) === '#' ? TerrainType.Cliff : TerrainType.Sand,
    isPassable: (tx: number, tz: number) => at(tx, tz) !== '#', isSand: (tx: number, tz: number) => at(tx, tz) !== '#',
    isPassableVehicle: (tx: number, tz: number) => at(tx, tz) !== '#' && at(tx, tz) !== 'o',
  };
  const buildings = { version: 0, isSolid: (tx: number, tz: number) => solid.has(tz * MAP + tx) };
  const movement = new MovementSystem(new Navigation(terrain, buildings)), world = createGameWorld();
  movement.setTerrain(terrain);
  movement.setMapBounds(MAP * 2, MAP * 2);
  movement.init(world);
  const spawn = (x: number, z: number, kind: 'man' | 'tank' | 'gunship') => {
    const eid = addEntity(world);
    for (const component of [Position, Velocity, Speed, MoveTarget, Rotation, Health, Body, Owner]) addComponent(world, component, eid);
    movement.registerUnit(eid, { ...createDefaultUnitDef(kind), infantry: kind === 'man', canFly: kind === 'gunship' });
    Position.x[eid] = x;
    Position.y[eid] = 0;
    Position.z[eid] = z;
    Rotation.y[eid] = Velocity.x[eid] = Velocity.z[eid] = 0;
    Speed.max[eid] = kind === 'gunship' ? 12 : 8;
    Speed.acceleration[eid] = 0.8;
    Speed.turnRate[eid] = 0.2;
    Speed.current[eid] = 0;
    MoveTarget.active[eid] = 0;
    Health.current[eid] = Health.max[eid] = 100;
    Body.radius[eid] = kind === 'man' ? 0.7 : 2;
    Owner.playerId[eid] = 0;
    return eid;
  };
  const build = (x0: number, z0: number, x1: number, z1: number) => {
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) solid.add(z * MAP + x);
    buildings.version++;
  };
  const run = (steps: number, each?: () => void) => { for (let i = 0; i < steps; i++) { movement.update(world, 40); each?.(); } };
  return { movement, spawn, build, run, solid };
}

const wall = (gap: string) => [...Array(20).fill('.'.repeat(24) + '#'), ...[...gap].map(tile => '.'.repeat(24) + tile), ...Array(28 - gap.length).fill('.'.repeat(24) + '#')];

describe('movement', () => {
  // The pointer of a person asks for ways between the steps, and the screens of others do not: their battles went apart
  it('knows the same way to a building whoever has asked for another one before', () => {
    const [one, other] = [setUp(), setUp()].map(({ movement, build }) => { build(20, 20, 28, 26); return movement; });
    expect(other.canReach(4, 4, 57, 53)).toBe(true);
    expect(other.travelDistance(4, 4, 41, 41)).toBe(one.travelDistance(4, 4, 41, 41));
  });

  it('forgets the ways of the battle whose place a state takes', () => {
    const { movement, build } = setUp(), { nav } = movement, open = movement.travelDistance(8, 8, 88, 8);
    const before = [...(nav as any).solid];
    build(24, 0, 24, 40);
    expect(movement.travelDistance(8, 8, 88, 8)).toBeGreaterThan(open + 60);
    (nav as any).solid.set(before); // as a state does that was written before the wall stood
    nav.mapOut();
    expect(nav.travelDistance(VEHICLE, 8, 8, 88, 8)).toBe(open);
  });

  it('goes to the side of a building nearest by road when sent onto it', () => {
    const { movement, spawn, build, run } = setUp();
    build(20, 20, 28, 26);
    const man = spawn(10, 46, 'man');
    MoveTarget.x[man] = 49; MoveTarget.z[man] = 47; MoveTarget.active[man] = 1;
    run(400);
    expect(MoveTarget.active[man]).toBe(0);
    expect(Position.x[man]).toBeGreaterThan(36);
    expect(Position.x[man]).toBeLessThan(40);
    expect(movement.canReach(10, 46, 49, 47, INFANTRY)).toBe(true);
  });

  it('sends a whole group through a gap to places of their own', () => {
    const { movement, spawn, run } = setUp(wall('...'));
    const eids: number[] = [];
    for (let i = 0; i < 24; i++) eids.push(spawn(8 + (i % 6) * 5, 30 + Math.floor(i / 6) * 5, i % 2 ? 'tank' : 'man'));
    movement.orderMove(eids, 75, 43);
    run(1500);
    for (const a of eids) {
      expect(MoveTarget.active[a]).toBe(0);
      expect(Position.x[a]).toBeGreaterThan(50);
      for (const b of eids) {
        if (a >= b) continue;
        const room = Body.radius[a] + Body.radius[b], apart = Math.hypot(Position.x[a] - Position.x[b], Position.z[a] - Position.z[b]);
        expect(room - apart).toBeLessThan(0.3 * Math.min(Body.radius[a], Body.radius[b]));
      }
    }
  });

  it('knows that a gap of one tile lets men pass and no tanks, and takes tanks as near as they get', () => {
    const { movement, spawn, run } = setUp(wall('.'));
    expect(movement.canReach(20, 41, 80, 41, INFANTRY)).toBe(true);
    expect(movement.canReach(20, 41, 80, 41, VEHICLE)).toBe(false);
    expect(movement.travelDistance(20, 41, 80, 41, VEHICLE)).toBe(Infinity);
    const tank = spawn(20, 41, 'tank');
    movement.orderMove([tank], 80, 41);
    run(400);
    expect(MoveTarget.active[tank]).toBe(0);
    expect(Position.x[tank]).toBeGreaterThan(42);
    expect(Position.x[tank]).toBeLessThan(48);
  });

  it('a tank in a gap of one tile, too narrow for it, gets out and obeys', () => {
    const ridge = Array.from({ length: MAP }, (_, z) => '.'.repeat(20) + (z === 20 ? '#..##' : z === 21 ? '##..#' : '#####') + '.'.repeat(MAP - 25));
    for (const x of [43, 45, 47]) for (const goal of [10, 80]) {
      const { movement, spawn, run } = setUp(ridge), tank = spawn(x, x < 47 ? 41 : 43, 'tank');
      expect(movement.isBlocked(x, x < 47 ? 41 : 43, INFANTRY)).toBe(false);
      movement.orderMove([tank], goal, 41);
      run(400);
      const left = Position.x[tank] < 40;
      expect(left || Position.x[tank] > 50, `from ${x} to ${goal}: stands at ${Position.x[tank]}`).toBe(true);
      movement.orderMove([tank], left ? 10 : 80, 60);
      run(300);
      expect(Math.hypot(Position.x[tank] - (left ? 10 : 80), Position.z[tank] - 60)).toBeLessThan(3);
    }
  });

  it('is never pinned at a rock, whatever the ground looks like', () => {
    for (let seed = 1; seed <= 60; seed++) {
      let state = seed * 7919;
      const random = () => (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, tile = (from: number, count: number) => from + Math.floor(random() * count);
      const rows = Array.from({ length: MAP }, () => Array<string>(MAP).fill('.'));
      for (let rock = 0; rock < 26; rock++) {
        const x0 = tile(4, 40), z0 = tile(4, 40), x1 = x0 + tile(1, 6), z1 = z0 + tile(1, 6);
        for (let z = z0; z < Math.min(MAP, z1); z++) for (let x = x0; x < Math.min(MAP, x1); x++) rows[z][x] = '#';
      }
      const { movement, spawn, run } = setUp(rows.map(row => row.join('')));
      for (let trip = 0; trip < 8; trip++) {
        const from = [random() * 96, random() * 96], to = [random() * 96, random() * 96];
        if (movement.isBlocked(from[0], from[1]) || !movement.canReach(from[0], from[1], to[0], to[1])) continue;
        const harvester = spawn(from[0], from[1], 'tank');
        Body.radius[harvester] = 3;
        Speed.max[harvester] = 4;
        Speed.turnRate[harvester] = 0.15;
        MoveTarget.x[harvester] = to[0]; MoveTarget.z[harvester] = to[1]; MoveTarget.active[harvester] = 1;
        run(Math.ceil((movement.travelDistance(from[0], from[1], to[0], to[1]) * 2 + 20) * 6.25) + 100);
        expect(MoveTarget.active[harvester], `seed ${seed}, from ${from} to ${to}`).toBe(0);
        Position.x[harvester] = Position.z[harvester] = -99;
      }
    }
  });

  it('brings everybody of a group to rest, also between rocks with two ways round', () => {
    for (let seed = 1; seed <= 16; seed++) {
      let state = seed * 7919;
      const random = () => (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, tile = (from: number, count: number) => from + Math.floor(random() * count);
      const rows = Array.from({ length: MAP }, () => Array<string>(MAP).fill('.'));
      for (let rock = 0; rock < 14; rock++) {
        const x0 = tile(2, 42), z0 = tile(2, 42), lies = random() < 0.5, x1 = x0 + (lies ? tile(3, 16) : tile(1, 3)), z1 = z0 + (lies ? tile(1, 3) : tile(3, 16));
        for (let z = z0; z < Math.min(MAP, z1); z++) for (let x = x0; x < Math.min(MAP, x1); x++) rows[z][x] = '#';
      }
      const { movement, spawn, run } = setUp(rows.map(row => row.join('')));
      const eids: number[] = [];
      while (eids.length < 24) {
        const x = random() * 96, z = random() * 96, man = eids.length % 2 === 0;
        if (!movement.isBlocked(x, z, man ? INFANTRY : VEHICLE)) eids.push(spawn(x, z, man ? 'man' : 'tank'));
      }
      movement.orderMove(eids, random() * 96, random() * 96);
      run(2000);
      expect(eids.filter(eid => MoveTarget.active[eid] === 1), `seed ${seed}`).toEqual([]);
    }
  });

  it('lets units out of a building that was put on them', () => {
    const { spawn, build, run, solid } = setUp();
    const eids = [spawn(48, 48, 'man'), spawn(44, 46, 'tank'), spawn(52, 50, 'tank')];
    build(19, 19, 28, 28);
    run(150);
    for (const eid of eids) expect(solid.has(Math.floor(Position.z[eid] / 2) * MAP + Math.floor(Position.x[eid] / 2))).toBe(false);
  });

  it('keeps aircraft above the high ground they cross', () => {
    const { movement, spawn, run } = setUp(Array(MAP).fill('.'.repeat(20) + '^'.repeat(10)));
    const gunship = spawn(10, 40, 'gunship');
    Position.y[gunship] = 5;
    movement.orderMove([gunship], 90, 40);
    let lowest = Infinity;
    run(250, () => { if (Position.x[gunship] > 40 && Position.x[gunship] < 60) lowest = Math.min(lowest, Position.y[gunship]); });
    expect(lowest).toBeGreaterThan(9);
  });
});
