import { beforeEach, expect, it, vi } from 'vitest';
import { EventBus } from '../../src/core/EventBus';
import { Combat, Health, MoveTarget, Position, Rotation, Veterancy } from '../../src/core/ECS';
import { PACE } from '../../src/simulation/combat/Damage';
import { TerrainType } from '../../src/rendering/TerrainRenderer';
import { describeWithRules } from '../parity/rulesOracle';
import { arena } from './arena';

describeWithRules('Combat', () => {
  beforeEach(() => EventBus.clear());

  it('fires, loads for as long as rules.txt says and fires again', () => {
    const { spawn, step, attack } = arena();
    const gun = spawn('HKLightInf', 1, 100, 100), target = spawn('ATMongoose', 2, 100, 106);
    const shots = vi.fn();
    EventBus.on('combat:fire', ({ attackerEntity }) => { if (attackerEntity === gun) shots(); });
    attack(gun, target);
    step(1);
    expect(shots).toHaveBeenCalledTimes(1);
    expect(Health.current[target]).toBeLessThan(Health.max[target]);
    step(28);
    expect(shots).toHaveBeenCalledTimes(1);
    step(2);
    expect(shots).toHaveBeenCalledTimes(2);
  });

  it('a turret that falls in the same step does not stop the others from turning to an engineer', () => {
    const { spawn, step, combat } = arena();
    const barracks = spawn('ATBarracks', 1, 100, 100), turret = spawn('ATPillbox', 1, 108, 100), man = spawn('ATInfantry', 1, 100, 110), engineer = spawn('HKEngineer', 2, 100, 114);
    step(1);
    combat.unregisterUnit(turret);
    combat.intercept(engineer, barracks);
    expect(combat.targetOf(man)).toBe(engineer);
  });

  it('the dead do not fire', () => {
    const { spawn, step, attack } = arena();
    const gun = spawn('ATInfantry', 1, 100, 100), target = spawn('HKAssault', 2, 100, 106);
    attack(gun, target);
    Health.current[gun] = 0;
    step(5);
    expect(Health.current[target]).toBe(Health.max[target]);
  });

  it('a rocket does its damage when it arrives, not when it leaves', () => {
    const { spawn, step, attack } = arena();
    const gun = spawn('ATMongoose', 1, 100, 100), target = spawn('HKAssault', 2, 100, 118);
    attack(gun, target);
    step(3);
    expect(Health.current[target]).toBe(Health.max[target]);
    step(12);
    expect(Health.current[target]).toBeCloseTo(Health.max[target] - 425 * PACE.units, 2);
  });

  it('a shell misses who has moved on, and its blast reaches who stands there', () => {
    const { spawn, step, attack } = arena();
    const gun = spawn('HKInkVine', 1, 100, 100), target = spawn('HKAssault', 2, 100, 130), neighbour = spawn('ATTrike', 2, 103, 130);
    attack(gun, target);
    step(3);
    Position.x[target] = 160;
    step(40);
    expect(Health.current[target]).toBe(Health.max[target]);
    expect(Health.current[neighbour]).toBeLessThan(Health.max[neighbour]);
  });

  it('range counts to the edge of a building: a tank stops there and shoots', () => {
    const { spawn, step, attack } = arena();
    const refinery = spawn('HKRefinery', 2, 100, 100), gun = spawn('HKAssault', 1, 100, 100 - 11 - 13);
    MoveTarget.x[gun] = 100; MoveTarget.z[gun] = 100; MoveTarget.active[gun] = 1;
    attack(gun, refinery);
    step(2);
    expect(MoveTarget.active[gun]).toBe(0);
    expect(Health.current[refinery]).toBeLessThan(Health.max[refinery]);
  });

  it('men who come out of a falling building are not hit by the blast that felled it', () => {
    const { combat, world, spawn, step } = arena();
    const doomed = spawn('HKFlameTurret', 1, 100, 100);
    step(1);
    Health.current[doomed] = 1;
    let survivor = -1;
    EventBus.on('unit:died', () => { survivor = spawn('ATInfantry', 1, 100, 100); });
    combat.damage.begin(world);
    combat.damage.explode('SaboteurBomb', 100, 100, { eid: -1, owner: 2 });
    expect(Health.current[doomed]).toBe(0);
    expect(Health.current[survivor]).toBe(600);
  });

  it('the one who is hit slows down, and Harkonnen never do', () => {
    const { combat, spawn, step, attack } = arena();
    const trike = spawn('ATTrike', 1, 100, 100), assault = spawn('HKAssault', 2, 100, 108);
    attack(trike, assault);
    step(1);
    expect(Health.current[assault]).toBeLessThan(Health.max[assault]);
    expect(combat.speedFactor(assault)).toBe(1);
    Rotation.y[assault] = Math.PI;
    attack(assault, trike);
    step(1);
    expect(combat.speedFactor(trike)).toBe(0.5);
  });

  it('ranks add up: a mongoose of rank 2 shoots half as far again and keeps the damage of rank 1', () => {
    const { combat, spawn } = arena();
    const mongoose = spawn('ATMongoose', 1, 100, 100);
    combat.addXp(mongoose, 24);
    expect(Veterancy.rank[mongoose]).toBe(2);
    expect(Combat.attackRange[mongoose]).toBe(30);
    expect(combat.fighters.rank(mongoose)).toMatchObject({ damage: 1.5, through: 0.5, range: 1.5 });
  });

  it('the speed of a rank belongs to that rank', () => {
    const { rules, combat, spawn } = arena();
    expect(rules.units.get('ORKobra')!.speed).toBe(5);
    const kobra = spawn('ORKobra', 1, 100, 100);
    expect(combat.speedFactor(kobra)).toBe(1);
    combat.addXp(kobra, 60);
    expect(combat.speedFactor(kobra)).toBeCloseTo(12 / 5);
  });

  it('a hill gives a rocket more range, but not a lobbed shell, which comes down on the middle of its target', () => {
    const { combat, spawn } = arena();
    const gun = spawn('ATMinotaurus', 1, 100, 100), launcher = spawn('ATMongoose', 1, 100, 100), tank = spawn('HKAssault', 2, 100, 100);
    Position.y[gun] = Position.y[launcher] = 16; // two levels
    Position.z[tank] = 100 + 15.8 * 2;
    expect(combat.inReach(gun, tank)).toBe(true);
    Position.z[tank] = 100 + 16.2 * 2;
    expect(combat.inReach(gun, tank)).toBe(false);
    Position.z[tank] = 100 + 11.8 * 2;
    expect(combat.inReach(launcher, tank)).toBe(true);
  });

  it('two flames that reach a friend in the same step: the second finds him gone', () => {
    const { combat, spawn, step, attack } = arena();
    EventBus.on('unit:died', ({ entityId }) => combat.unregisterUnit(entityId));
    const foe = spawn('HKAssault', 2, 100, 105);
    for (const x of [99, 101]) attack(spawn('HKFlamer', 1, x, 100), foe);
    const friend = spawn('HKLightInf', 1, 100, 102);
    Health.current[friend] = 1;
    expect(() => step(60)).not.toThrow();
    expect(Health.current[friend]).toBe(0);
  });

  it('every turret finds its bullet and every bullet its warhead, however they are spelled', () => {
    const { rules } = arena();
    for (const turret of rules.turrets.values()) if (turret.bullet) expect(rules.bullets.has(turret.bullet), turret.name).toBe(true);
    expect(rules.warheads.has(rules.bullets.get('Sound_B')!.warhead)).toBe(true);
  });

  it('men on infantry rock take half', () => {
    const { spawn, step, attack } = arena({ type: TerrainType.InfantryRock });
    const gun = spawn('HKBuzzsaw', 1, 100, 100), man = spawn('IMSardaukar', 2, 100, 106);
    step(8);
    Health.current[man] = Health.max[man];
    const before = Health.current[man];
    let taken = 0;
    EventBus.on('combat:hit', ({ entityId, damage }) => { if (entityId === man) taken = damage; });
    attack(gun, man);
    step(60);
    expect(before).toBe(900);
    expect(taken).toBeCloseTo(350 * 0.7 * 0.5 * PACE.units);
  });

  it('a Buzzsaw that dies in the fire of the flamethrower it shot does not fire its second gun', () => {
    for (let wait = 0; wait < 15; wait++) { // a second gun looks for a target of its own every 15 steps
      EventBus.clear();
      const { combat, spawn, step, attack } = arena();
      const buzzsaw = spawn('HKBuzzsaw', 1, 100, 100), flamer = spawn('HKFlamer', 2, 100, 104);
      for (const eid of [flamer, spawn('HKAssault', 2, 100, 110)]) combat.setSuppressed(eid, true);
      EventBus.on('unit:died', ({ entityId }) => {
        combat.unregisterUnit(entityId);
        if (entityId === flamer) combat.damage.explode('SaboteurBomb', 100, 102, { eid: -1, owner: 2 });
      });
      step(wait);
      Health.current[buzzsaw] = Health.current[flamer] = 1;
      attack(buzzsaw, flamer);
      expect(() => step(40)).not.toThrow();
      expect([Health.current[buzzsaw], Health.current[flamer]]).toEqual([0, 0]);
    }
  });

  it('a laser on a shield destroys both', () => {
    const { spawn, step, attack } = arena();
    const laser = spawn('ORLaserTank', 1, 100, 100), apc = spawn('ORAPC', 2, 100, 110);
    attack(laser, apc);
    step(3);
    expect([Health.current[laser], Health.current[apc]]).toEqual([0, 0]);
  });

  // Everything hostile counted, so a squad beside an enemy's barrels blew itself up
  it('an idle unit shoots at no barrel, unless a mission names it', () => {
    const { combat, spawn, step } = arena();
    spawn('HKAssault', 1, 60, 60);
    const barrel = spawn('INBarrel1', 2, 70, 60);
    step(200);
    expect(Health.current[barrel]).toBeGreaterThan(0);
    combat.setThreatLevel('INBarrel1', 100);
    step(200);
    expect(Health.current[barrel]).toBe(0);
  });

  // Men who were sent at a barrel to blow up the turret beside it fired at the turret instead, until they were dead
  it('an order on a barrel beside a turret is carried out', () => {
    const { spawn, step, attack } = arena();
    const man = spawn('HKAssault', 1, 60, 60), barrel = spawn('INBarrel1', 2, 70, 60), turret = spawn('ATPillbox', 2, 70, 66);
    attack(man, barrel);
    step(150);
    expect(Health.current[barrel]).toBe(0);
    expect(Health.current[turret]).toBeGreaterThan(0);
  });

  // Four walkers put on a cliff ran down one by one, each time a harvester in front of a whole army was hit
  it('idle fighters help a harvester against one enemy, but do not run into an army for it', () => {
    for (const [foes, helps] of [[1, true], [8, false]] as const) {
      const { combat, spawn, step, attack } = arena();
      const harvester = spawn('Harvester', 1, 100, 100), friends = [spawn('ATMongoose', 1, 70, 100), spawn('ATMongoose', 1, 70, 106)];
      for (let i = 0; i < foes; i++) attack(spawn('HKAssault', 2, 106 + i % 4 * 3, 100 + Math.floor(i / 4) * 3), harvester);
      step(60);
      expect([foes, friends.some(eid => combat.targetOf(eid) >= 0)]).toEqual([foes, helps]);
    }
  });
});
