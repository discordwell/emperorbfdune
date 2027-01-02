/** What special units and weapons do on a real map, each as a short scene: what happened against what should happen. */
import { ecs, openStage, type Stage } from './stage';
import { board, canUse, primaryAction, use } from '../../src/simulation/abilities';
import { raiseBuilding } from '../../src/simulation/Arrivals';
import { clearGround } from '../../src/simulation/Doors';
import { waitForPlace } from '../../src/simulation/BaseOrders';
import { HarvesterState } from '../../src/simulation/HarvestSystem';
import { EventBus } from '../../src/core/EventBus';
import { Rest } from '../../src/simulation/combat/Fighters';
import { CORRECTIONS, PACE } from '../../src/simulation/combat/Damage';
import type { Worm } from '../../src/simulation/SandwormSystem';
import { simRng } from '../../src/utils/DeterministicRNG';
import { TILE_SIZE, worldToTile } from '../../src/utils/MathUtils';

const { Health, Owner, Position } = ecs;

type Check = (what: string, right: boolean, seen?: unknown) => void;
type Scene = (s: Stage, check: Check) => void;

const near = (a: number, b: number, off: number) => Math.abs(a - b) <= off;
/** What is left of a unit's health after guns did so much damage by rules.txt. */
const after = (health: number, damage: number) => health - damage * PACE.units;
const at = (s: Stage, eid: number) => ({ x: Position.x[eid], z: Position.z[eid] });

export const scenes: Record<string, Scene> = {
  /** Long enough to see what goes on, to turn back or to bring help. */
  pace(s, check) {
    const mongoose = s.spawn('ATMongoose', 1, -3, 0), assault = s.spawn('HKAssault', 2, 3, 0);
    const duel = s.run(1000, () => !s.alive(mongoose) || !s.alive(assault)) / 25;
    check('tank against tank 6 to 11 s', duel >= 6 && duel <= 11, duel);
    s.clear();
    const refinery = s.spawn('HKRefinery', 2, 0, 8), tanks = Array.from({ length: 10 }, (_, i) => s.spawn('ATMongoose', 1, i * 2.4 - 11, -6));
    for (const tank of tanks) s.attack(tank, refinery);
    const stands = s.run(2000, () => !s.alive(refinery)) / 25;
    check('a refinery under ten tanks 25 to 45 s', stands >= 25 && stands <= 45, stands);
  },
  aid(s, check) {
    const refinery = s.spawn('HKRefinery', 2, 0, -6), idle = s.spawn('HKAssault', 2, 0, 10), stays = s.spawn('HKAssault', 2, 4, 10), from = at(s, idle);
    s.ctx.combatSystem.setStance(stays, 2);
    const foe = s.spawn('ATTrike', 1, 0, -20);
    s.attack(foe, refinery);
    s.run(900, () => !s.alive(foe));
    check('an idle tank goes for who shoots at a refinery', !s.alive(foe), s.hp(foe));
    check('not one that was told to stay', near(Position.z[stays], from.z, 2), at(s, stays));
    s.run(700);
    check('and returns', near(Position.z[idle], from.z, 10), [from, at(s, idle)]);
    s.clear();
    const turret = s.spawn('ORGasTurret', 3, 0, 0), guards = [-3, 3].map(x => s.spawn('ORLaserTank', 3, x, 6)), scout = s.spawn('ATTrike', 1, 0, -12);
    s.attack(scout, turret);
    s.run(1500, () => !s.alive(scout));
    const walkers = [-2, 2].map(x => s.spawn('ATMinotaurus', 1, x, -24));
    for (const eid of walkers) s.attack(eid, turret);
    s.run(1000, () => !walkers.some(s.alive));
    check('who has just helped against one goes for the next one, too', !walkers.some(s.alive) && s.alive(turret) && guards.every(s.alive), [walkers.map(s.hp), s.hp(turret)]);
  },
  aidFromAfar(s, check) {
    const refinery = s.spawn('ORRefinery', 3, 0, 0), kobras = [-3, 3].map(x => s.spawn('ORKobra', 3, x, 26)), raiders = [-4, 4].map(x => s.spawn('HKBuzzsaw', 2, x, -9));
    for (const eid of raiders) { Health.current[eid] /= 4; s.attack(eid, refinery); }
    const took = s.run(1500, () => !raiders.some(s.alive)) / 25;
    check('idle tanks come to a refinery from the other end of the base', !raiders.some(s.alive), took);
    s.run(900);
    check('and go back to their place', kobras.every(eid => Position.z[eid] > s.sand.z + 40), kobras.map(eid => at(s, eid).z - s.sand.z));
  },
  aidEndsAtHome(s, check) {
    const guards = [0, 1, 2].map(i => s.spawn('HKMissile', 1, i * 3 - 20, -20)), load = s.spawn('Harvester', 1, -10, -14), raiders = [0, 1].map(i => s.spawn('ATTrike', 2, i * 2 - 14, -6));
    Health.max[load] = Health.current[load] = 1e6;
    for (const eid of raiders) { Health.max[eid] = Health.current[eid] = 1e6; s.attack(eid, load); }
    let far = 0;
    for (const [x, z] of [[20, -20], [20, 20], [-20, 20], [20, 20], [60, 20]]) {
      s.ctx.commands.execute({ type: 'move', eids: [load], x: s.sand.x + x * 2, z: s.sand.z + z * 2 });
      s.run(500, () => { far = Math.max(far, ...guards.map((eid, i) => Math.hypot(Position.x[eid] - s.sand.x - (i * 3 - 20) * 2, Position.z[eid] - s.sand.z + 40) / 2)); return false; });
    }
    check('idle tanks do not follow a harvester that flees round the map', far > 5 && far < 56, far);
  },
  notLuredAway(s, check) {
    const far = [-8, -9, -10].map(dz => {
      const army = Array.from({ length: 9 }, (_, i) => s.spawn(i < 3 ? 'ORLaserTank' : 'ORChemical', 1, i < 3 ? i * 4 - 4 : i * 2 - 11, i < 3 ? 0 : 3)), from = army.map(eid => at(s, eid));
      s.run(50);
      const bait = s.spawn('ATMongoose', 2, 0, dz);
      s.attack(bait, army[1]);
      s.run(150);
      s.ctx.commands.execute({ type: 'move', eids: [bait], x: s.sand.x, z: s.sand.z - 80 });
      let most = 0;
      s.run(750, () => { most = Math.max(most, ...army.map((eid, i) => s.alive(eid) ? Math.hypot(Position.x[eid] - from[i].x, Position.z[eid] - from[i].z) / 2 : 0)); return false; });
      s.clear();
      return most;
    });
    check('an idle army does not go far after one who shoots at it and drives home', far.every(tiles => tiles < 15), far);
  },
  shooterIsSeen(s, check) {
    const sees = (eid: number) => s.ctx.combatSystem.sight.sees(2, Position.x[eid], Position.z[eid]);
    const refinery = s.spawn('HKRefinery', 2, 0, 0), walker = s.spawn('ATMinotaurus', 1, 0, -30), near = s.spawn('ATScout', 1, 14, 0);
    s.ctx.combatSystem.setSuppressed(near, true);
    s.run(10);
    check('a refinery sees ten tiles from its walls', sees(near) && !sees(walker));
    s.attack(walker, refinery);
    s.run(600, () => s.hp(refinery) < 3000);
    s.run(8);
    check('whoever hits it from afar is seen', sees(walker), at(s, walker));
    s.ctx.combatSystem.setSuppressed(walker, true);
    s.run(120);
    check('for three seconds', !sees(walker));
  },
  // Everything but bullets went 16 steps of the way for each 25
  speeds(s, check) {
    for (const type of ['HKAssault', 'HKLightInf', 'ATMongoose', 'ATTrike', 'Carryall']) {
      const eid = s.spawn(type, 1, 0, -20), { speed } = s.ctx.gameRules.units.get(type)!;
      s.move(eid, 0, 22);
      s.run(20);
      const from = Position.z[eid];
      s.run(20);
      const parts = (Position.z[eid] - from) / 20 * 32 / TILE_SIZE;
      check(`${type} goes ${speed} of a tile's 32 parts in a step`, near(parts, speed, speed * 0.02), parts);
      s.clear();
    }
  },
  group(s, check) {
    const men = Array.from({ length: 4 }, (_, i) => s.spawn('HKTrooper', 2, -20, i - 2)), saw = s.spawn('HKBuzzsaw', 2, -18, 3);
    s.ctx.commands.execute({ type: 'attackMove', eids: [...men, saw], x: s.sand.x + 40, z: s.sand.z });
    let lead = 0;
    s.run(400, () => { lead = Math.max(lead, (Position.x[saw] - Math.min(...men.map(eid => Position.x[eid]))) / 2); return Position.x[saw] > s.sand.x + 10; });
    check('the fast wait for the slow', lead < 10, lead);
  },
  fightOnTheWay(s, check) {
    const army = Array.from({ length: 12 }, (_, i) => s.spawn(i % 3 ? 'HKLightInf' : 'HKBuzzsaw', 2, -40 + (i % 4) * 2, (i >> 2) * 2 - 2));
    for (const [x, z] of [[-22, 8], [-4, -8]]) for (let j = 0; j < 2; j++) s.spawn('ATInfantry', 1, x + j * 1.5, z);
    s.ctx.commands.execute({ type: 'attackMove', eids: army, x: s.sand.x + 60, z: s.sand.z });
    s.run(1500);
    const left = army.filter(eid => s.alive(eid)), stay = left.filter(eid => Position.x[eid] < s.sand.x + 44);
    check('after a fight on the way everybody goes on to the goal', left.length > 6 && stay.length === 0, { left: left.length, stay: stay.map(eid => at(s, eid)) });
  },
  guardsStopAnEngineer(s, check) {
    const yard = s.spawn('ORConYard', 1, 0, 12), engineer = s.spawn('ATEngineer', 2, 0, -29);
    // Men with rifles: eight with rockets stop him six times out of ten
    for (let i = 0; i < 8; i++) s.spawn('HKLightInf', 1, (i - 4) * 2, 3);
    s.run(25);
    s.attack(engineer, yard);
    s.run(1500, () => !s.alive(engineer));
    check('eight idle men stop an engineer who comes alone', Owner.playerId[yard] === 1 && !s.alive(engineer));
    for (const type of ['HKTrooper', 'HKAssault']) {
      s.clear();
      s.spawn('HKSmWindtrap', 1, 3, 3);
      for (let i = 0; i < 4; i++) s.spawn(type, 1, i * 2 - 3, 0);
      const waits = s.spawn('ATEngineer', 2, 0, 10), steps = s.run(500, () => !s.alive(waits));
      check(`idle, ${type} goes for an engineer who stands ten tiles away`, !s.alive(waits), steps / 25);
    }
  },
  engineerAtTheDoor(s, check) {
    for (const [type, dz] of [['ATTrike', 9], ['HKGunTurret', -5]] as const) {
      const factory = s.spawn('ORFactory', 0, 0, 0), guards = [-9, 9].map(x => s.spawn(type, 0, x, dz));
      for (const x of [-18, -10, -2, 6, 14]) s.spawn('HKSmWindtrap', 0, x, 18);
      const tank = s.spawn('HKDevastator', 1, 0, -40), engineer = s.spawn('ATEngineer', 1, 0, -36);
      s.ctx.combatSystem.setSuppressed(tank, true);
      s.ctx.commands.execute({ type: 'move', eids: [tank], x: s.sand.x - 12, z: s.sand.z - 22 });
      s.ctx.commands.execute({ type: 'enter', eids: [engineer], target: factory });
      s.run(1500, () => !s.alive(engineer));
      check(`${type} near a factory shoot an engineer in time, before the tank that comes with him`, Owner.playerId[factory] === 0 && !s.alive(engineer), guards.map(s.hp));
      s.clear();
    }
  },
  wormInTheWay(s, check) {
    const tanks = Array.from({ length: 6 }, (_, i) => s.spawn('ATMinotaurus', 1, -24 + (i % 2) * 4, (i >> 1) * 4 - 4));
    let eaten = 0;
    s.on('worm:eat', () => { eaten++; });
    s.ctx.commands.execute({ type: 'move', eids: tanks, x: s.sand.x + 90, z: s.sand.z });
    s.ctx.sandwormSystem.sendCrawler(s.ctx, s.sand);
    const [worm] = s.ctx.sandwormSystem.getWorms() as Worm[];
    const through = s.run(1600, () => { Object.assign(worm, { ...s.sand, target: -1, toX: s.sand.x, toZ: s.sand.z, stirs: Math.min(worm.stirs, 10), life: 1e6, state: 'up' }); return tanks.every(eid => Position.x[eid] > s.sand.x + 60); }) < 1600;
    check('tanks on their way drive round a worm', through && eaten === 0, [through, eaten]);
  },
  sentAtABuilding(s, check) {
    const go = (force: boolean) => {
      const refinery = s.spawn('HKRefinery', 2, 0, 0), foes = Array.from({ length: 6 }, (_, i) => s.spawn('HKLightInf', 2, (i - 3) * 2, -8));
      const army = Array.from({ length: 12 }, (_, i) => s.spawn('ATInfantry', 1, (i % 6 - 3) * 2, -24 - (i < 6 ? 0 : 2)));
      s.ctx.commands.execute({ type: 'attack', eids: army, target: refinery, force });
      s.run(750);
      const seen = { foes: foes.filter(eid => s.alive(eid)).length, army: army.filter(eid => s.alive(eid)).length, refinery: s.hp(refinery) / Health.max[refinery] };
      s.clear();
      return seen;
    };
    const plain = go(false), forced = go(true);
    check('an army sent at a refinery deals with the men who defend it, then with the refinery', plain.foes === 0 && plain.army >= 8 && plain.refinery < 1, plain);
    check('with Ctrl it shoots at the refinery whatever happens', forced.foes > plain.foes && forced.army < plain.army, forced);
  },
  carriedOff(s, check) {
    const harvester = s.spawn('Harvester', 2, 0, -20), tanks = [-2, 2].map(x => s.spawn('ATMinotaurus', 1, x, 18));
    s.ctx.commands.execute({ type: 'attack', eids: tanks, target: harvester });
    s.run(75);
    s.ctx.movement.setCarried(harvester, true);
    s.run(5);
    const from = tanks.map(eid => Position.z[eid]);
    s.run(200);
    s.ctx.movement.setCarried(harvester, false);
    check('a group goes on to where the harvester was lifted away', tanks.every((eid, i) => from[i] - Position.z[eid] > 20), tanks.map((eid, i) => from[i] - Position.z[eid]));
    s.clear();
    const prey = s.spawn('Harvester', 2, 0, -8), hunters = [-2, 0, 2].map(x => s.spawn('ATMongoose', 1, x, 12)), lifted = at(s, prey);
    s.ctx.commands.execute({ type: 'attack', eids: hunters, target: prey });
    s.run(75);
    s.ctx.movement.setCarried(prey, true);
    s.run(750, () => { Position.z[prey] = Math.max(8, Position.z[prey] - 0.25); return false; });
    s.ctx.movement.setCarried(prey, false);
    const off = hunters.map(eid => Math.hypot(Position.x[eid] - lifted.x, Position.z[eid] - lifted.z));
    check('and no farther, also with rockets that reach into the air', off.every(far => far < 22), off);
  },
  notAfterAHarvester(s, check) {
    // It is no danger to anybody and lives long: whoever runs after it is missing where the army was sent
    const army = [0, 1, 2, 3, 4, 5].map(i => s.spawn(i < 2 ? 'ATMinotaurus' : 'ATSniper', 1, -20 - (i % 2) * 3, i * 2 - 5)), prey = s.spawn('Harvester', 2, -8, -7);
    Health.max[prey] = Health.current[prey] = 60_000;
    s.ctx.commands.execute({ type: 'attackMove', eids: army, x: s.sand.x + 46, z: s.sand.z });
    let hit = false, far = 0, stands = 0;
    s.run(2500, () => {
      hit ||= s.hp(prey) < 60_000;
      stands = ecs.MoveTarget.active[prey] === 0 ? stands + 1 : 0;
      if (hit && stands > 25) s.move(prey, (Position.x[prey] - s.sand.x) / 2, (Position.z[prey] - s.sand.z) / 2 - 8);
      far = Math.max(far, ...army.map(eid => Math.abs(Position.z[eid] - s.sand.z) / 2));
      return army.every(eid => ecs.MoveTarget.active[eid] === 0 && Position.x[eid] > s.sand.x + 36);
    });
    const late = army.filter(eid => Position.x[eid] < s.sand.x + 36);
    check('on an attack order nobody runs after a harvester for long', hit && late.length === 0 && far < 26, { hit, far, late: late.map(eid => at(s, eid)) });
  },
  oneGoalForTwo(s, check) {
    const took = Array.from({ length: 10 }, (_, k) => {
      const pair = [[-7 + k, 9], [6 - k * 0.7, 10 + k % 4]].map(([dx, dz]) => s.spawn('ATMinotaurus', 1, dx, dz));
      for (const eid of pair) s.move(eid, 0, 0);
      const steps = s.run(1000, () => pair.every(eid => ecs.MoveTarget.active[eid] === 0));
      s.clear();
      return steps / 25;
    });
    check('two tanks with one goal stop beside each other, none drives round the other', took.every(time => time < 20), took);
  },
  menStayWithTheGuns(s, check) {
    const guns = [0, 4, 8].map(x => s.spawn('ATMinotaurus', 1, x, 20)), men = [-8, -7, -6, -5, -4].map(x => s.spawn('ATInfantry', 1, x, 17));
    // A windtrap of their own shows the guns a turret that the men do not see
    s.spawn('HKFlameTurret', 2, 21, 10);
    s.spawn('ATSmWindtrap', 1, 21, 20);
    s.ctx.commands.execute({ type: 'attackMove', eids: [...guns, ...men], x: s.sand.x, z: s.sand.z - 50 });
    let most = 0;
    s.run(300, () => { most = Math.max(most, ...men.map(eid => Position.z[guns[2]] - Position.z[eid])); return false; });
    check('men on attack-move do not run far ahead of the tanks that shell from behind', most > 0 && most < 30, most);
  },
  repairVehicleFollows(s, check) {
    const tank = s.spawn('ATMinotaurus', 1, 0, 0), mender = s.spawn('ATRepairUnit', 1, -3, 6);
    s.ctx.commands.execute({ type: 'escort', eids: [mender], target: tank });
    s.run(50);
    s.move(tank, 20, 0);
    s.run(500);
    check('a repair vehicle follows the tank that it guards', Math.hypot(Position.x[tank] - Position.x[mender], Position.z[tank] - Position.z[mender]) < 10, [at(s, tank), at(s, mender)]);
    s.clear();
    const army = Array.from({ length: 6 }, (_, i) => s.spawn(i < 2 ? 'ATRepairUnit' : 'ATMongoose', 1, -21, i * 3 - 8)), foes = [-1, 1].map(z => s.spawn('HKAssault', 2, 0, z));
    s.ctx.commands.execute({ type: 'attackMove', eids: army, x: s.sand.x + 50, z: s.sand.z });
    let fought = 0, inFront = 0;
    const nearest = (those: number[]) => Math.min(...those.filter(s.alive).flatMap(eid => foes.filter(s.alive).map(foe => Math.hypot(Position.x[foe] - Position.x[eid], Position.z[foe] - Position.z[eid]))));
    s.run(900, () => {
      if (!foes.some(s.alive)) return true;
      if (foes.some(foe => s.hp(foe) < Health.max[foe])) { fought++; if (nearest(army.slice(0, 2)) < nearest(army.slice(2))) inFront++; }
      return false;
    });
    s.run(900);
    check('on attack-move it stays behind the guns and comes along after the fight', inFront < fought * 0.75 && army.slice(0, 2).every(s.alive) && army.filter(s.alive).every(eid => Position.x[eid] > s.sand.x + 36), [inFront, fought, army.map(eid => [s.alive(eid), at(s, eid).x - s.sand.x])]);
    s.clear();
    const tanks = [-3, 0, 3].map(z => s.spawn('ATMinotaurus', 1, -24, z)), menders = [-2, 2].map(z => s.spawn('ATRepairUnit', 1, -18, z));
    for (const z of [-4, 0, 4]) s.spawn('HKAssault', 2, 10, z);
    s.ctx.commands.execute({ type: 'attackMove', eids: [...tanks, ...menders], x: s.sand.x + 60, z: s.sand.z });
    s.run(600);
    const line = 3 + Math.max(...tanks.filter(eid => s.alive(eid)).map(eid => Position.x[eid]));
    check('a repair vehicle that was ahead of guns that reach far takes cover behind them', menders.every(eid => s.alive(eid) && Position.x[eid] < line), [line, menders.map(eid => Position.x[eid])]);
  },
  razesWhatCounts(s, check) {
    // An army stopped for two windtraps, which need not fall, while the factory beside them stood
    for (const type of ['ATMinotaurus', 'ORLaserTank']) {
      const traps = [-6, 6].map(x => s.spawn('HKSmWindtrap', 2, x, 0)), factory = s.spawn('HKFactory', 2, 0, 3), army = Array.from({ length: 6 }, (_, i) => s.spawn(type, 1, i * 3 - 8, -22));
      s.ctx.commands.execute({ type: 'attackMove', eids: army, x: s.sand.x, z: s.sand.z + 6 });
      s.run(4000, () => !s.alive(factory) || !traps.some(s.alive));
      check(`${type}: on an attack-move the factory falls before the windtraps beside it`, !s.alive(factory) && traps.every(s.alive), [s.hp(factory), traps.map(s.hp)]);
      s.clear();
    }
  },
  huntersGoOn(s, check) {
    // The raiders of a mission stood in the camp that they had emptied until the end: nobody of them can hurt a house
    const side = s.ctx.diplomacy.createSide();
    s.ctx.diplomacy.set(side, 2, 'enemy');
    s.ctx.diplomacy.set(2, side, 'enemy');
    s.spawn('HKBarracks', 2, 0, -8);
    const men = [0, 1, 2, 3].map(i => s.spawn('HKLightInf', 2, -4 + i * 2, 16)), raiders = [0, 1, 2].map(i => s.spawn('TLContaminator', side, -3 + i * 3, -14));
    s.ctx.commands.execute({ type: 'stance', eids: men, stance: 2 });
    s.ctx.sideOrders.give(s.ctx, side, { kind: 'hunt', side: null });
    const took = s.run(4000, () => men.some(eid => !s.alive(eid)) || !raiders.some(s.alive));
    s.ctx.sideOrders.stop(s.ctx, side);
    check('raiders who can hurt only men stand before a barracks for a minute and then go for the men behind it', took > 1500 && took < 4000, [took, raiders.map(eid => at(s, eid))]);
  },
  harvesterUnderFire(s, check) {
    s.spawn('HKRefinery', 2, 0, 20);
    const harvester = s.spawn('Harvester', 2, 0, -18), tanks = [-3, 0, 3].map(dx => s.spawn('ATMinotaurus', 1, dx, -24));
    for (let i = 0; i < 2; i++) s.spawn('Carryall', 2, i * 3, -14);
    s.ctx.commands.execute({ type: 'attack', eids: tanks, target: harvester });
    const sinceHit: number[] = [];
    let hitAt = -Infinity, health = s.hp(harvester);
    s.run(1000, () => {
      const now = s.ctx.game.getTickCount();
      if (s.hp(harvester) < health) hitAt = now;
      health = s.hp(harvester);
      if (ecs.Harvester.state[harvester] === HarvesterState.Carried) sinceHit.push(now - hitAt);
      return sinceHit.length > 0 || !s.alive(harvester);
    });
    check('a carryall takes a harvester only when nobody has shot at it for four seconds', health < 3500 && (sinceHit.length === 0 || sinceHit[0] > 60), [health, sinceHit]);
  },
  walkingScout(s, check) {
    const { fighters } = s.ctx.combatSystem, scout = s.spawn('HKScout', 2, -18, 0);
    for (let i = 0; i < 5; i++) s.spawn('HKTrooper', 1, i - 2, 7);
    s.run(50);
    check('a scout who stands still is hidden', !fighters.shownTo(scout, 1));
    s.move(scout, 18, 0);
    s.run(75);
    check('a scout who walks is seen', fighters.shownTo(scout, 1));
    s.run(600, () => s.hp(scout) < 200);
    check('and shot at', s.hp(scout) < 200);
  },
  ownGas(s, check) {
    const turret = s.spawn('ORGasTurret', 3, 0, 0), men = Array.from({ length: 5 }, (_, i) => s.spawn('ORChemical', 3, i - 2, -2)), other = s.spawn('ORAATrooper', 3, 0.5, -3);
    const tank = s.spawn('HKAssault', 2, 0, -4.5);
    for (const eid of [tank, other]) s.ctx.combatSystem.setSuppressed(eid, true);
    s.ctx.combatSystem.attack(turret, tank, true);
    s.run(150);
    check('own gas spares men with masks and own buildings', men.every(eid => s.hp(eid) === 575) && s.hp(turret) === 2700, [...men.map(s.hp), s.hp(turret)]);
    check('but not the others', s.hp(other) < 300, s.hp(other));
  },
  gasCloud(s, check) {
    const trooper = s.spawn('ORChemical', 3, 0, 0), target = s.spawn('HKTrooper', 2, 2.4, 0), behind = s.spawn('HKFlame', 2, 4.3, 0), far = s.spawn('HKFlame', 2, 9, 0);
    for (const eid of [target, behind, far]) s.ctx.combatSystem.setSuppressed(eid, true);
    s.attack(trooper, target);
    s.run(20);
    const passed = s.hp(behind);
    s.ctx.combatSystem.setSuppressed(trooper, true);
    s.run(60);
    check('gas stays where its jet ended and goes on hurting there', s.hp(behind) < passed && s.hp(far) === 1800, [passed, s.hp(behind)]);
  },
  siteIsCleared(s, check) {
    const def = s.ctx.gameRules.buildings.get('HKOutpost')!, tank = s.spawn('HKAssault', 2, 0, 0, 'rock'), foe = s.spawn('ATScout', 1, 30, 0, 'rock');
    s.ctx.combatSystem.setSuppressed(foe, true);
    const outpost = raiseBuilding(s.ctx, def, 2, s.rock);
    s.run(200);
    const gap = s.ctx.combatSystem.fighters.gapTo(Position.x[tank], Position.z[tank], outpost) / 2;
    check('a tank on the site waits two tiles outside', gap >= 2 && gap < 5, gap);
  },
  devastator(s, check) {
    const devastator = s.spawn('HKDevastator', 2, 0, 0), tank = s.spawn('ATMinotaurus', 1, 3, 0), own = s.spawn('HKAssault', 2, -3, 0), far = s.spawn('ATMongoose', 1, 9, 0);
    s.ctx.combatSystem.setSuppressed(far, true);
    check('a click on it starts the reactor', primaryAction(s.ctx, devastator) === 'done');
    s.run(40);
    check('it is gone', !s.alive(devastator));
    check('5000 x 60 % kill a Minotaurus 3 tiles away', !s.alive(tank));
    check('its own side is hit too', !s.alive(own));
    check('9 tiles away nothing happens', s.hp(far) === 1600, s.hp(far));
  },
  devastatorGuns(s, check) {
    const devastator = s.spawn('HKDevastator', 2, 0, 0), tank = s.spawn('ATMinotaurus', 1, 6, 0), flyer = s.spawn('ATOrni', 1, 0, 5);
    s.ctx.combatSystem.setSuppressed(tank, true); s.ctx.combatSystem.setSuppressed(flyer, true);
    s.attack(devastator, tank);
    s.run(75);
    check('plasma on the tank and rockets on the aircraft at once', s.hp(tank) < 2500 && s.hp(flyer) < 1600, [s.hp(tank), s.hp(flyer)]);
  },
  leech(s, check) {
    const leech = s.spawn('TLLeech', 3, 0, 0), victim = s.spawn('ATTrike', 1, 4, 0);
    s.ctx.combatSystem.setSuppressed(victim, true);
    s.run(60, () => s.ctx.specials.larvae.has(victim));
    check('the larva is in the vehicle', s.ctx.specials.larvae.has(victim));
    s.move(leech, -20, 0);
    const before = s.hp(victim), steps = s.run(900, () => !s.alive(victim));
    check('2 a step', near(steps, before / 2, 60), `${steps} steps for ${before}`);
    check('a new Leech hatches', s.count('TLLeech', 3) === 2, s.count('TLLeech', 3));
  },
  leechCure(s, check) {
    const leech = s.spawn('TLLeech', 3, 0, 0);
    const victim = s.spawn('ATMongoose', 1, 5, 0), medic = s.spawn('ATRepairUnit', 1, 9, 0);
    s.ctx.combatSystem.setSuppressed(victim, true);
    s.run(200, () => s.ctx.specials.larvae.has(victim));
    const had = s.ctx.specials.larvae.has(victim);
    s.ctx.combatSystem.setSuppressed(leech, true);
    s.run(30);
    check('a repair vehicle takes it off', had && s.alive(medic) && !s.ctx.specials.larvae.has(victim));
  },
  niab(s, check) {
    const niab = s.spawn('GUNIABTank', 3, -15, 0), target = s.spawn('ATMongoose', 1, 10, 0);
    check('a click asks for a place', primaryAction(s.ctx, niab) === 'place');
    const x = s.sand.x + 10, z = s.sand.z;
    check('it folds', use(s.ctx, niab, { x, z }));
    check('it is there at once', near(Position.x[niab], x, 0.1));
    s.run(60);
    check('asleep: no shot, no second jump', s.hp(target) === 1600 && !canUse(s.ctx, niab, { x, z }), s.hp(target));
    s.run(90);
    check('awake after 93 steps, 1250 x 90 %', near(s.hp(target), after(1600, 1125), 40), s.hp(target));
  },
  saboteur(s, check) {
    const man = s.spawn('ORSaboteur', 3, -8, 0), barracks = s.spawn('ATBarracks', 1, 4, 0, 'sand');
    const full = s.hp(barracks);
    s.attack(man, barracks);
    s.run(400, () => !s.alive(man));
    check('he runs up and blows up', !s.alive(man));
    check('3000 x 70 %', near(full - s.hp(barracks), Math.min(full, 2100), 60), full - s.hp(barracks));
  },
  saboteurShot(s, check) {
    const man = s.spawn('ORSaboteur', 3, 0, 0), neighbour = s.spawn('ORLaserTank', 3, 0.5, 1.4);
    const sniper = s.spawn('ATSniper', 1, 8, 0);
    s.attack(sniper, man);
    s.run(200, () => !s.alive(man));
    check('shot, he explodes beside his friends', s.hp(neighbour) < 800, s.hp(neighbour));
  },
  deviator(s, check) {
    const deviator = s.spawn('ORDeviator', 3, 0, 0), tank = s.spawn('HKAssault', 2, 6, 0);
    const steps = s.run(200, () => Owner.playerId[tank] === 3);
    check('the tank changes sides', Owner.playerId[tank] === 3, `after ${steps} steps`);
    check('unhurt', s.hp(tank) === 2400, s.hp(tank));
    s.move(deviator, -20, 10);
    s.run(520);
    check('and back after 500 steps', Owner.playerId[tank] === 2, Owner.playerId[tank]);
  },
  sonicTank(s, check) {
    const sonic = s.spawn('ATSonicTank', 1, 0, 0), first = s.spawn('HKAssault', 2, 5, 0), second = s.spawn('HKAssault', 2, 8.5, 0), own = s.spawn('ATMongoose', 1, 2.7, 0);
    for (const eid of [first, second, own]) s.ctx.combatSystem.setSuppressed(eid, true);
    s.attack(sonic, first);
    s.run(30);
    check('one wave goes through both tanks', s.hp(first) < 2400 && near(s.hp(first), s.hp(second), 900 * 0.8 * PACE.units), [s.hp(first), s.hp(second)]);
    check('and half as hard through a friend', near(1600 - s.hp(own), (2400 - s.hp(first)) / 2, 400) && s.hp(own) < 1600, s.hp(own));
  },
  contaminator(s, check) {
    s.spawn('TLContaminator', 3, 0, 0);
    for (let i = 0; i < 3; i++) s.ctx.combatSystem.setSuppressed(s.spawn('ATInfantry', 1, 3 + i, i), true);
    s.run(900, () => s.count('ATInfantry') === 0);
    check('three men become three contaminators', s.count('TLContaminator', 3) === 4, s.count('TLContaminator', 3));
  },
  projector(s, check) {
    const projector = s.spawn('IXProjector', 3, 0, 0), devastator = s.spawn('HKDevastator', 2, 25, 0);
    s.ctx.combatSystem.setSuppressed(devastator, true);
    check('a click asks for a unit', primaryAction(s.ctx, projector) === 'unit');
    check('it copies an enemy', use(s.ctx, projector, { ...at(s, devastator), eid: devastator }));
    check('a second Devastator, ours', s.count('HKDevastator', 3) === 1);
    s.run(100);
    check('it lasts', s.count('HKDevastator', 3) === 1);
    const copy = [...s.ctx.specials.replicas.keys()][0];
    s.ctx.combatSystem.setSuppressed(copy, true);
    s.move(copy, 9, 0);
    const hunter = s.spawn('ATMongoose', 1, 15, 0);
    s.run(300, () => s.count('HKDevastator', 3) === 0);
    check('gone at the first hit', s.count('HKDevastator', 3) === 0 && s.alive(hunter));
  },
  infiltrator(s, check) {
    const spy = s.spawn('IXInfiltrator', 3, -10, 0), tank = s.spawn('HKMissile', 2, 6, 0), scout = s.spawn('HKScout', 2, 6, 6);
    s.ctx.combatSystem.setSuppressed(tank, true);
    s.run(40);
    check('nobody sees it coming', s.ctx.combatSystem.isStealthed(spy) && s.hp(spy) === 800);
    s.attack(spy, tank);
    s.run(400, () => s.ctx.specials.fuses.has(spy));
    check('it shows itself for two seconds', s.ctx.specials.fuses.has(spy) && !s.ctx.combatSystem.isStealthed(spy) || s.run(2) > 0);
    s.run(60, () => !s.alive(spy));
    check('3000 x 30 % on a heavy tank', near(1100 - s.hp(tank), 900, 30), 1100 - s.hp(tank));
    s.run(20);
    check('and the hidden scout is seen', !s.ctx.combatSystem.isStealthed(scout));
  },
  gunSetUpOnTheWay(s, check) {
    const gun = s.spawn('ORKobra', 3, 0, 0), target = s.spawn('HKAssault', 2, 13, 0);
    s.ctx.commands.execute({ type: 'attackMove', eids: [gun], x: s.sand.x + 50, z: s.sand.z });
    s.run(5);
    primaryAction(s.ctx, gun);
    s.run(60);
    let packed = 0;
    s.run(300, () => { if (!s.ctx.combatSystem.isDeployed(gun)) packed++; return false; });
    check('a gun that sets up during an attack-move stays set up and fires', packed === 0 && s.hp(target) < 2400, [packed, s.hp(target)]);
  },
  kobra(s, check) {
    const kobra = s.spawn('ORKobra', 3, 0, 0), target = s.spawn('HKAssault', 2, 13, 0);
    s.ctx.combatSystem.setSuppressed(target, true);
    s.ctx.combatSystem.setStance(kobra, 2);
    s.spawn('ORScout', 3, 9, 3);
    s.run(80);
    check('13 tiles is too far for the driving gun', s.hp(target) === 2400, s.hp(target));
    primaryAction(s.ctx, kobra);
    s.run(120);
    check('not for the raised one', s.ctx.combatSystem.isDeployed(kobra) && s.hp(target) < 2400, s.hp(target));
    s.move(kobra, -10, 0);
    s.run(20);
    check('it takes the gun down first', near(Position.x[kobra], s.sand.x, 0.5), Position.x[kobra] - s.sand.x);
    s.run(250);
    check('and then drives', Position.x[kobra] < s.sand.x - 12, Position.x[kobra] - s.sand.x);
  },
  kindjal(s, check) {
    const man = s.spawn('ATKindjal', 1, 0, 0), tank = s.spawn('HKAssault', 2, 10, 0);
    s.ctx.combatSystem.setSuppressed(tank, true);
    s.ctx.combatSystem.setStance(man, 2);
    s.spawn('ATScout', 1, 4, 4);
    primaryAction(s.ctx, man);
    s.run(140);
    check('the big gun hits a tank 10 tiles away', s.hp(tank) <= after(2400, 2 * 425), s.hp(tank));
  },
  minotaurus(s, check) {
    const walker = s.spawn('ATMinotaurus', 1, 0, 0), still = s.spawn('HKBuzzsaw', 2, 12, 0), shell = 420 * (CORRECTIONS.ATMinotaurus?.damage ?? 1);
    s.spawn('ATScout', 1, 7, 4);
    s.ctx.combatSystem.setSuppressed(still, true);
    s.attack(walker, still);
    s.run(70);
    check('a salvo of four on a car that stands', near(s.hp(still), after(1300, 4 * shell), 1), s.hp(still));
    s.ctx.combatSystem.setSuppressed(walker, false);
    const runner = s.spawn('HKBuzzsaw', 2, 12, -14);
    s.ctx.combatSystem.setSuppressed(runner, true);
    s.move(runner, 12, 14);
    s.attack(walker, runner);
    s.run(110);
    check('most miss one that drives past', s.hp(runner) > after(1300, 2 * shell), s.hp(runner));
  },
  missileTank(s, check) {
    const tank = s.spawn('HKMissile', 2, 0, 0), turret = s.spawn('HKRefinery', 1, 14, 0);
    s.attack(tank, turret);
    let shots = 0;
    const count = ({ attackerEntity }: { attackerEntity?: number }) => { if (attackerEntity === tank) shots++; };
    s.on('combat:fire', count);
    s.run(170);
    check('six rockets, then a long pause', shots === 6, shots);
  },
  inkVine(s, check) {
    const catapult = s.spawn('HKInkVine', 2, 0, 0), man = s.spawn('ATInfantry', 1, 14, 0);
    s.spawn('HKScout', 2, 9, 5);
    s.ctx.combatSystem.setSuppressed(man, true);
    s.attack(catapult, man);
    s.run(60);
    check('the barrel hits', s.hp(man) <= after(600, 750), s.hp(man));
    check('and leaves a pool', s.ctx.groundSplats.length >= 1, s.ctx.groundSplats.length);
    s.move(catapult, -20, 0);
    s.run(110);
    const pool = s.ctx.groundSplats[0];
    const walker = s.spawn('ATInfantry', 1, (pool.x - s.sand.x) / 2, (pool.z - s.sand.z) / 2), car = s.spawn('ATTrike', 1, (pool.x - s.sand.x) / 2 + 0.6, (pool.z - s.sand.z) / 2);
    s.ctx.combatSystem.setSuppressed(walker, true); s.ctx.combatSystem.setSuppressed(car, true);
    s.run(40);
    check('poison for men only', s.hp(walker) < 600 && s.hp(car) === 1200, [s.hp(walker), s.hp(car)]);
    s.ctx.combatSystem.damage.explode('SaboteurBomb', -50, -50, { eid: -1, owner: 1 });
  },
  laserAndShield(s, check) {
    const laser = s.spawn('ORLaserTank', 3, 0, 0), apc = s.spawn('ORAPC', 1, 6, 0);
    s.attack(laser, apc);
    s.run(30);
    check('both are destroyed', !s.alive(laser) && !s.alive(apc), [s.hp(laser), s.hp(apc)]);
  },
  sardaukarElite(s, check) {
    const elite = s.spawn('IMADVSardaukar', 1, 0, 0), man = s.spawn('HKLightInf', 2, 4, 0);
    s.ctx.combatSystem.setSuppressed(man, true);
    s.run(150, () => !s.alive(man));
    check('the knife for a man nearby', !s.alive(man) && Math.abs(Position.x[elite] - s.sand.x) > 3, Position.x[elite] - s.sand.x);
    const tank = s.spawn('HKAssault', 2, -9, 0);
    s.ctx.combatSystem.setSuppressed(tank, true);
    s.attack(elite, tank);
    s.run(150);
    check('the laser for a tank', s.hp(tank) < 2400, s.hp(tank));
  },
  fremen(s, check) {
    const fremen = s.spawn('FRFremen', 1, 0, 0);
    s.move(fremen, 1, 0);
    s.run(10);
    check('hidden also while he walks', s.ctx.combatSystem.isStealthed(fremen));
    const man = s.spawn('HKTrooper', 2, 9, 0);
    s.run(80);
    check('one shot, one man', !s.alive(man) && s.hp(fremen) === 800, [s.hp(man), s.hp(fremen)]);
  },
  /** Each shot of a Fremen or a sniper is a dead man, who cannot hit back: those around him must. */
  shotByASniper(s, check) {
    for (const [type, sniper] of [['HKLightInf', 'FRFremen'], ['HKFlamer', 'FRFremen'], ['HKLightInf', 'ATSniper']] as const) {
      const idle = Array.from({ length: 10 }, (_, i) => s.spawn(type, 2, (i % 5) * 3.5 - 7, Math.floor(i / 5) * 3.5));
      s.run(60);
      const shooter = s.spawn(sniper, 1, 0, -8), took = s.run(1500, () => !s.alive(shooter)) / 25, left = idle.filter(s.alive).length;
      check(`ten idle ${type} go for a ${sniper} who shoots at them`, !s.alive(shooter) && left >= 7, [took, left]);
      s.clear();
    }
    const shielded = s.spawn('ORLaserTank', 3, 0, 0);
    for (let i = 0; i < 8; i++) s.spawn('ORChemical', 3, i - 3, 6);
    s.run(60);
    const sniper = s.spawn('ATSniper', 1, 4, -10), fell = s.run(750, () => !s.alive(sniper)) / 25;
    check('men go for a sniper whose shots only the shield of a tank beside them feels', !s.alive(sniper), [fell, s.hp(shielded)]);
    s.clear();
    for (let i = 0; i < 12; i++) s.spawn('HKLightInf', 2, (i % 6) * 2 - 5, Math.floor(i / 6) * 2);
    const fremen = s.spawn('FRFremen', 1, 0, -20);
    let shots = 0;
    s.on('combat:fire', ({ attackerEntity }) => { if (attackerEntity === fremen) shots++; });
    s.ctx.commands.execute({ type: 'attackMove', eids: [fremen], ...s.sand });
    s.run(600, () => shots > 0);
    s.ctx.commands.execute({ type: 'move', eids: [fremen], x: s.sand.x, z: s.sand.z - 76 });
    s.run(700);
    check('a Fremen who shoots once from afar and goes gets away', shots === 1 && s.alive(fremen) && s.ctx.combatSystem.isStealthed(fremen), [shots, s.hp(fremen)]);
  },
  wormRider(s, check) {
    const rider = s.spawn('FRADVFremen', 1, 0, 0), prey = s.spawn('HKAssault', 2, 14, 0);
    s.ctx.combatSystem.setSuppressed(prey, true);
    check('he sets a thumper', primaryAction(s.ctx, rider) === 'done' && s.ctx.specials.calling.has(rider));
    const wait = s.run(2010, () => s.ctx.sandwormSystem.getWorms().some(worm => worm.kind === 'ridden'));
    const worm = s.ctx.sandwormSystem.getWorms().find(w => w.kind === 'ridden');
    check('the worm comes after 100 to 2000 steps', worm !== undefined && wait >= 100, wait);
    if (!worm) return;
    check('it is ours', Owner.playerId[worm.eid] === 1);
    s.move(worm.eid, 14, 0);
    s.run(200, () => !s.alive(prey));
    check('it swallows the tank whole', !s.alive(prey), Position.x[worm.eid] - s.sand.x);
    s.run(1000, () => s.alive(rider));
    check('the rider steps off when it sinks', s.alive(rider), at(s, rider));
    s.move(rider, -5, 0);
    s.run(60);
    check('and walks on', Position.x[rider] < at(s, worm.eid).x - 2 || Position.y[rider] < 2, Position.x[rider]);
  },
  sandworm(s, check) {
    const tank = s.spawn('HKDevastator', 2, 12, 0), maker = s.spawn('GUMaker', 3, 0, 5), safe = s.spawn('HKDevastator', 2, 0, 0, 'rock');
    for (const eid of [tank, maker, safe]) s.ctx.combatSystem.setSuppressed(eid, true);
    let signs = 0;
    s.on('worm:sign', () => { signs++; });
    s.ctx.sandwormSystem.sendCrawler(s.ctx, s.sand);
    s.run(225);
    check('for nine seconds only the sand moves', signs === 1 && s.alive(tank));
    s.run(900, () => !s.alive(tank));
    check('then it eats the tank', !s.alive(tank));
    check('but not the Maker, nor who stands on rock', s.alive(maker) && s.alive(safe));
    s.run(1200, () => s.ctx.sandwormSystem.getWorms().length === 0);
    check('and it goes away', s.ctx.sandwormSystem.getWorms().every(worm => worm.kind !== 'crawler'));
  },
  wormIsFull(s, check) {
    const tanks = Array.from({ length: 5 }, (_, i) => s.spawn('HKAssault', 2, i * 2.5 - 5, 0));
    for (const eid of tanks) s.ctx.combatSystem.setSuppressed(eid, true);
    const eaten: number[] = [];
    s.on('worm:eat', () => eaten.push(s.ctx.game.getTickCount()));
    s.ctx.sandwormSystem.sendCrawler(s.ctx, s.sand);
    s.run(1500, () => s.ctx.sandwormSystem.getWorms().length === 0);
    check('one vehicle fills a worm', eaten.length === 1, eaten);
    s.clear();
    for (const x of [-2.5, 0, 2.5]) s.ctx.combatSystem.setSuppressed(s.spawn('HKAssault', 2, x, 0), true);
    const bites: number[] = [];
    s.on('worm:eat', () => bites.push(s.ctx.game.getTickCount()));
    s.ctx.sandwormSystem.sendGreat(s.sand);
    s.run(600, () => s.ctx.sandwormSystem.getWorms().length === 0);
    check('the great one takes one vehicle at a time too', bites.length === 2 && bites[1] - bites[0] >= 37, bites);
    s.clear();
    const idle = Array.from({ length: 8 }, (_, i) => s.spawn('HKTrooper', 2, i - 4, 0)), sent = s.spawn('HKAssault', 2, 0, 6);
    s.move(sent, 0, 16);
    s.ctx.sandwormSystem.sendCrawler(s.ctx, s.sand);
    Object.assign(s.ctx.sandwormSystem.getWorms()[0], { x: s.sand.x + 20, z: s.sand.z });
    s.run(50);
    check('idle men run, a tank under orders does not', idle.every(eid => ecs.MoveTarget.active[eid] === 1) && near(ecs.MoveTarget.z[sent], s.sand.z + 32, 3));
  },
  fleeFromAWorm(s, check) {
    const eaten = [0, 1, 2, 3].map(() => {
      const kobras = Array.from({ length: 6 }, (_, i) => s.spawn('ORKobra', 1, -10 + (i % 3) * 4, (i >> 1) * 4 - 4));
      s.ctx.commands.execute({ type: 'action', eids: kobras });
      s.run(50);
      s.ctx.sandwormSystem.sendCrawler(s.ctx, { x: s.sand.x - 12, z: s.sand.z });
      s.run(75);
      const [worm] = s.ctx.sandwormSystem.getWorms(), x = s.sand.x - 12 - worm.x, z = s.sand.z - worm.z, far = Math.hypot(x, z);
      s.ctx.commands.execute({ type: 'move', eids: kobras, x: s.sand.x + x / far * 80, z: s.sand.z + z / far * 80 });
      s.run(400); // as long as they drive
      const left = kobras.filter(s.alive).length;
      s.clear();
      return 6 - left;
    });
    check('who packs his Kobras three seconds after the sign and drives off gets away', eaten.reduce((sum, n) => sum + n) <= 1, eaten);
  },
  rockIsSafeFromWorms(s, check) {
    const { ctx } = s, { terrain } = ctx;
    const around = [-3, -2, -1, 0, 1, 2, 3], edges: { x: number; z: number }[] = [];
    for (let tz = 20; tz < terrain.getMapHeight() - 20; tz++) for (let tx = 30; tx < terrain.getMapWidth() - 20; tx++) {
      const all = (from: number, to: number, sand: boolean) => Array.from({ length: to - from + 1 }, (_, i) => tx + from + i).every(x => around.every(dz => terrain.isSand(x, tz + dz) === sand && terrain.isPassableVehicle(x, tz + dz)));
      if (terrain.isSand(tx - 1, tz) && !terrain.isSand(tx, tz) && all(-16, -6, true) && all(3, 7, false)) edges.push({ x: tx * 2, z: tz * 2 + 1 });
    }
    const places = edges.filter((_, i) => i % Math.ceil(edges.length / 6) === 0);
    const wait = places.map(({ x, z }) => {
      const spawn = (dx: number) => [-5, 0, 5].map(dz => ctx.spawnUnit(ctx.game.getWorld(), 'ORKobra', 1, x + dx, z + dz)), sent = [...spawn(-30), ...spawn(-25)];
      ctx.commands.execute({ type: 'move', eids: sent, x: x + 6, z });
      s.run(600);
      const onSand = sent.filter(eid => ctx.sandwormSystem.isDeepSand(ctx, Math.floor(Position.x[eid] / 2), Math.floor(Position.z[eid] / 2))).length;
      s.clear();
      const edge = spawn(-2);
      ctx.commands.execute({ type: 'stance', eids: edge, stance: 2 });
      ctx.sandwormSystem.sendCrawler(ctx, { x: x - 50, z });
      s.run(1000);
      const left = edge.filter(s.alive).length;
      s.clear();
      return { onSand, eaten: 3 - left };
    });
    check('a group that is sent to rock beside the sand stands on it or close to it', places.length >= 4 && wait.reduce((sum, { onSand }) => sum + onSand, 0) <= 1, wait);
    check('and no worm comes up to its edge', wait.every(({ eaten }) => eaten === 0), wait);
  },
  flamesAtAWorm(s, check) {
    const men = ['HKFlamer', 'ORChemical'].flatMap((type, owner) => [0, 1, 2, 3, 4, 5, 6, 7].map(i => s.spawn(type, 2 + owner, (i % 4) * 1.5 - 2 + owner * 30, (i >> 2) * 1.5)));
    for (const eid of men) s.ctx.combatSystem.setStance(eid, 2);
    for (const dx of [0, 30]) s.ctx.sandwormSystem.sendGreat({ x: s.sand.x + dx * 2, z: s.sand.z });
    s.run(450);
    const left = men.filter(s.alive);
    check('men who burn and gas a worm among them do not hurt each other', left.length >= 6 && left.every(eid => s.hp(eid) === Health.max[eid]), men.map(s.hp));
  },
  wormShot(s, check) {
    s.ctx.sandwormSystem.sendCrawler(s.ctx, s.sand);
    s.run(265);
    const worm = s.ctx.sandwormSystem.getWorms().find(w => w.kind === 'crawler');
    check('it is up', !!worm && worm.eid >= 0);
    if (!worm) return;
    s.ctx.combatSystem.damage.begin(s.ctx.game.getWorld());
    s.ctx.combatSystem.damage.take(worm.eid, 4000, { eid: -1, owner: 1 });
    s.run(3);
    check('below a quarter of its health it dives', worm.state === 'sinking', worm.state);
  },
  apc(s, check) {
    const apc = s.spawn('ATAPC', 1, 0, 0), men = [1, 2, 3, 4, 5, 6].map(i => s.spawn('ATInfantry', 1, -6, i - 3));
    check('men board', board(s.ctx, men, apc));
    s.run(250, () => (s.ctx.specials.passengers.get(apc)?.length ?? 0) === 5);
    check('five fit in', s.ctx.specials.passengers.get(apc)?.length === 5, s.ctx.specials.passengers.get(apc)?.length);
    s.move(apc, 15, 0);
    s.run(200);
    check('a click lets them out there', primaryAction(s.ctx, apc) === 'done' && men.filter(man => Position.x[man] > s.sand.x + 20).length === 5);
    s.run(40);
    check('standing still it hides', s.ctx.combatSystem.isStealthed(apc));
  },
  engineer(s, check) {
    const man = s.spawn('ATEngineer', 1, -9, 0), barracks = s.spawn('HKBarracks', 2, 4, 0);
    s.attack(man, barracks);
    s.run(400, () => Owner.playerId[barracks] === 1);
    check('the barracks are ours', Owner.playerId[barracks] === 1 && !s.alive(man));
    Health.current[barracks] = 100;
    const second = s.spawn('ATEngineer', 1, -9, 0);
    s.attack(second, barracks);
    s.run(400, () => !s.alive(second));
    check('another one mends them', Health.current[barracks] === Health.max[barracks], Health.current[barracks]);
  },
  repairVehicle(s, check) {
    const medic = s.spawn('ATRepairUnit', 1, 0, 0), tank = s.spawn('ATMinotaurus', 1, 6, 0);
    Health.current[tank] = 500;
    s.run(500);
    check('it mends by itself, 3 % a second', near(s.hp(tank), 500 + 20 * 75, 160) && s.alive(medic), s.hp(tank));
  },
  gunshipAndPlatform(s, check) {
    const ship = s.spawn('HKGunship', 2, 0, 0), tank = s.spawn('ATMinotaurus', 1, 7, 0);
    s.ctx.combatSystem.setSuppressed(tank, true);
    s.attack(ship, tank);
    s.run(300);
    check('four rockets, then it is empty', near(s.hp(tank), after(2500, 4 * 375), 10) && s.ctx.rearmingAircraft.has(ship), 2500 - s.hp(tank));
    const drone = s.spawn('ATADP', 1, 0, 8), prey = s.spawn('HKGunship', 2, 0, 14), ground = s.spawn('HKAssault', 2, -5, 8);
    s.ctx.combatSystem.setSuppressed(prey, true); s.ctx.combatSystem.setSuppressed(ground, true);
    s.run(300, () => s.hp(prey) < 2600);
    check('the air drone hits aircraft only', s.hp(prey) < 2600 && s.hp(ground) === 2400 && s.alive(drone), [s.hp(prey), s.hp(ground), s.alive(drone), at(s, drone), at(s, prey)]);
  },
  landingPad(s, check) {
    const pad = s.spawn('ATHelipad', 1, -15, 0), orni = s.spawn('ATOrni', 1, 0, 0), tank = s.spawn('HKAssault', 2, 8, 0);
    s.ctx.combatSystem.setSuppressed(tank, true);
    s.ctx.aircraftAmmo.set(orni, 2);
    s.attack(orni, tank);
    s.run(200, () => s.ctx.rearmingAircraft.has(orni));
    check('empty, it turns home', s.ctx.rearmingAircraft.has(orni));
    s.run(900, () => !s.ctx.rearmingAircraft.has(orni));
    check('and takes ten rockets at the pad', s.ctx.aircraftAmmo.get(orni) === 10, [s.ctx.aircraftAmmo.get(orni), at(s, orni), at(s, pad)]);
    const before = s.hp(tank);
    s.run(400);
    check('then it goes on by itself', s.hp(tank) < before, [before, s.hp(tank)]);
  },
  airMine(s, check) {
    const mine = s.spawn('ORADP', 3, 0, 0), orni = s.spawn('ATOrni', 1, 14, 0);
    s.ctx.combatSystem.setSuppressed(orni, true);
    s.move(orni, 4, 0);
    s.run(200, () => !s.alive(mine));
    check('it bursts when one comes near', !s.alive(mine));
    s.run(40);
    check('five rockets of 480', s.hp(orni) <= 0, s.hp(orni));
  },
  eyeInTheSky(s, check) {
    const eye = s.spawn('OREITS', 3, 0, 0), barracks = s.spawn('HKBarracks', 2, 0, 0), full = s.hp(barracks);
    s.run(1);
    primaryAction(s.ctx, eye);
    s.run(60);
    check('bombs below', s.hp(barracks) < full, full - s.hp(barracks));
    check('and a saboteur comes down', s.count('ORSaboteur', 3) === 1 && !s.alive(eye));
  },
  sniperAndRanks(s, check) {
    const sniper = s.spawn('ATSniper', 1, 0, 0);
    s.spawn('ATScout', 1, 4, 3);
    for (let i = 0; i < 4; i++) s.ctx.combatSystem.setSuppressed(s.spawn('HKTrooper', 2, 9, i * 2 - 3), true);
    let shots = 0;
    s.on('combat:fire', ({ attackerEntity }) => { if (attackerEntity === sniper) shots++; });
    s.run(1000, () => s.count('HKTrooper') === 0);
    check('four men, four shots', shots === 4 && s.count('HKTrooper') === 0);
    check('and a rank', ecs.Veterancy.rank[sniper] >= 1, ecs.Veterancy.rank[sniper]);
  },
  turrets(s, check) {
    const turrets = ['ATPillbox', 'ATRocketTurret', 'HKFlameTurret', 'HKGunTurret', 'ORGasTurret', 'ORPopUpTurret'].filter(type => s.ctx.gameRules.buildings.has(type));
    for (const type of turrets) {
      for (let i = 0; i < 4; i++) s.spawn('HKSmWindtrap', 1, -20, i * 8 - 12);
      const turret = s.spawn(type, 1, 0, 0), foe = s.spawn('HKAssault', 2, 6, 0), man = s.spawn('HKLightInf', 2, 5, 3);
      s.ctx.combatSystem.setSuppressed(foe, true); s.ctx.combatSystem.setSuppressed(man, true);
      s.run(300);
      check(`${type} fires`, s.hp(foe) < 2400 || !s.alive(man), [s.hp(foe), s.hp(man), s.alive(turret)]);
      s.clear();
    }
    for (let i = 0; i < 4; i++) s.spawn('HKSmWindtrap', 2, -20, i * 8 - 12);
    const gun = s.spawn('HKGunTurret', 2, 0, 0), far = s.spawn('ATMongoose', 1, 20, 0);
    s.attack(far, gun);
    s.run(400, () => !s.alive(far));
    check('a turret hits back at a gun of the same range', s.hp(far) < 1600, s.hp(far));
  },
  buzzsaw(s, check) {
    const saw = s.spawn('HKBuzzsaw', 2, 0, 0), men = [0, 1, 2].map(i => s.spawn('IMSardaukar', 1, 5 + i * 1.5, i - 1));
    for (const man of men) s.ctx.combatSystem.setSuppressed(man, true);
    const steps = s.run(200, () => !men.some(s.alive));
    check('it drives through three Sardaukar', !men.some(s.alive) && s.alive(saw), steps);
  },
  // A Factory was put where it was looking for spice: it drove aside and stood there, idle, for the rest of the battle
  harvesterMakesRoom(s, check) {
    const harvester = s.spawn('Harvester', 2, 0, 0), { terrain, gameRules } = s.ctx, here = worldToTile(s.sand.x, s.sand.z);
    for (let dx = 8; dx < 12; dx++) for (let dz = -2; dz < 2; dz++) terrain.setSpice(here.tx + dx, here.tz + dz, 1.2);
    clearGround(s.ctx, gameRules.buildings.get('HKFactory')!, 2, s.sand);
    check('a harvester makes room for a building', ecs.MoveTarget.active[harvester] === 1);
    s.run(700, () => ecs.Harvester.spiceCarried[harvester] > 0);
    check('and goes back to its work', ecs.Harvester.spiceCarried[harvester] > 0, at(s, harvester));
    for (let dx = 8; dx < 12; dx++) for (let dz = -2; dz < 2; dz++) terrain.setSpice(here.tx + dx, here.tz + dz, 0);
  },
  hangingHarvester(s, check) {
    const load = s.spawn('Harvester', 1, 6, 0), tank = s.spawn('HKAssault', 2, 0, 0);
    s.ctx.movement.setCarried(load, true);
    s.attack(tank, load);
    s.run(60);
    check('a tank cannot hit a harvester in the air', s.hp(load) === 3500, s.hp(load));
    const launcher = s.spawn('HKTrooper', 2, 2, 3);
    s.attack(launcher, load);
    s.run(150);
    check('anti-aircraft rockets do', s.hp(load) < 3500, s.hp(load));
    s.ctx.movement.setCarried(load, false);
    s.attack(tank, load);
    const before = s.hp(load);
    s.run(60);
    check('on the ground again the tank does too', s.hp(load) < before && s.alive(load), s.hp(load));
    s.ctx.movement.setCarried(load, true);
    s.ctx.sandwormSystem.sendCrawler(s.ctx, at(s, load));
    s.run(600);
    check('a worm does not get it out of the air', s.alive(load));
  },
  crushing(s, check) {
    const tank = s.spawn('ATMongoose', 1, -6, 0), man = s.spawn('HKLightInf', 2, 0, 0), flamer = s.spawn('HKFlamer', 2, 5, 0), own = s.spawn('ATInfantry', 1, 10, 0);
    for (const eid of [tank, own]) s.ctx.combatSystem.setSuppressed(eid, true);
    // Asleep, or they would jump aside
    for (const eid of [man, flamer]) s.ctx.combatSystem.rest(eid, Rest.Asleep, true);
    s.move(tank, 14, 0);
    s.run(200);
    check('runs over the enemy, not over its own', !s.alive(man) && s.alive(own), [s.hp(man), s.hp(own)]);
    check('a flame thrower explodes under it', !s.alive(flamer) && s.hp(tank) === 1600 - 330, s.hp(tank));
    s.clear();
    const battery = Array.from({ length: 8 }, (_, i) => s.spawn('ORMortar', 3, (i % 4) * 2 - 3, (i >> 2) * 2.5)), harvester = s.spawn('Harvester', 1, 0, -20);
    for (const eid of battery) { s.ctx.combatSystem.setDeployed(eid, true); s.ctx.combatSystem.setSuppressed(eid, true); }
    const sendTo = (dz: number) => s.ctx.commands.execute({ type: 'move', eids: [harvester], x: s.sand.x, z: s.sand.z + dz * 2 });
    sendTo(22);
    const through = s.run(1000, () => Position.z[harvester] > s.sand.z + 30) < 1000;
    check('a harvester drives round enemy men who stand set up', through && battery.every(s.alive), [through, battery.filter(s.alive).length]);
    for (let i = 0; i < 40; i++) s.ctx.combatSystem.setSuppressed(s.spawn('ORMortar', 3, i - 20, 30), true);
    sendTo(42);
    check('but no wall of men shuts it in', s.run(1000, () => Position.z[harvester] > s.sand.z + 66) < 1000, at(s, harvester));
  },
  steppingAside(s, check) {
    const men = Array.from({ length: 10 }, (_, i) => s.spawn('ATInfantry', 1, (i % 5) * 1.2 - 2.4, Math.floor(i / 5) * 1.2));
    const tanks = [0, 3].map(dz => s.spawn('HKAssault', 2, 14, dz - 1));
    for (const tank of tanks) { s.ctx.combatSystem.setSuppressed(tank, true); s.move(tank, -20, 0); }
    let shots = 0;
    s.on('combat:fire', ({ attackerEntity }) => { if (men.includes(attackerEntity)) shots++; });
    s.run(300);
    const left = men.filter(s.alive).length;
    check('most men jump out of the way of tanks and go on shooting', left >= 6 && shots > 18, [left, shots]);
  },
  deathHand(s, check) {
    const barracks = s.spawn('ATBarracks', 1, 0, 0), tank = s.spawn('HKAssault', 2, 7, 0), men = s.spawn('ATInfantry', 1, 0, 6);
    for (const eid of [tank, men]) s.ctx.combatSystem.setSuppressed(eid, true);
    s.ctx.commands.execute({ type: 'stance', eids: [tank, men], stance: 2 });
    s.ctx.superweaponSystem.launch('DeathHand', 2, s.sand.x, s.sand.z);
    s.run(20);
    check('there is time to run', s.alive(barracks));
    s.run(400, () => !s.alive(barracks));
    check('5000 in the middle', !s.alive(barracks));
    s.run(100);
    check('fallout kills men and hurts its own tanks', !s.alive(men) && s.hp(tank) < 2400, [s.hp(men), s.hp(tank)]);
  },
  deathHandOnYard(s, check) {
    const yard = s.spawn('ATConYard', 1, 0, 0);
    let hurt: number[] = [];
    s.on('superweapon:struck', ({ victims }) => { hurt = victims; });
    s.ctx.superweaponSystem.launch('DeathHand', 2, s.sand.x, s.sand.z);
    s.run(400, () => hurt.length > 0);
    check('a yard in ruins that still stands counts as hit', s.alive(yard) && hurt.includes(yard), [s.hp(yard), hurt]);
  },
  hawkStrike(s, check) {
    const tank = s.spawn('HKAssault', 2, 0, 0), own = s.spawn('ATMongoose', 1, 2, 0), doors = s.ctx.mapMetadata!.entrances.map(door => ({ x: door.x * 2, z: door.z * 2 }));
    const way = (p: { x: number; z: number }) => Math.min(...doors.map(door => Math.hypot(door.x - p.x, door.z - p.z)));
    s.ctx.combatSystem.setSuppressed(own, true);
    s.ctx.superweaponSystem.launch('HawkStrike', 1, s.sand.x, s.sand.z);
    const before = at(s, tank);
    s.run(200);
    check('the enemy runs for the nearest entrance of the map', s.alive(tank) && way(at(s, tank)) < way(before) - 10, [way(before), way(at(s, tank))]);
    check('its own do not', s.alive(own) && !s.ctx.specials.fleeing.has(own));
    s.run(500);
    check('for 500 steps', !s.ctx.specials.fleeing.has(tank));
    const fled: number[] = [], [door] = doors, late = s.ctx.spawnUnit(s.ctx.game.getWorld(), 'HKAssault', 2, door.x < 40 ? door.x + 30 : door.x, door.x < 40 ? door.z : door.z + 30);
    s.on('special', ({ what, eid }) => { if (what === 'fled') fled.push(eid); });
    s.ctx.superweaponSystem.launch('HawkStrike', 1, Position.x[late], Position.z[late]);
    s.run(560);
    check('who gets there in that time is gone for good', fled.includes(late) && !s.alive(late), [at(s, late), door]);
  },
  spellOnNobody(s, check) {
    const { superweaponSystem: weapons } = s.ctx;
    s.spawn('ATPalace', 1, 0, 0, 'rock');
    s.spawn('HKBarracks', 2, 0, 0);
    const fire = (foe: boolean) => {
      if (foe) s.ctx.combatSystem.setSuppressed(s.spawn('HKAssault', 2, 7, 0), true);
      s.run(25);
      (weapons as any).charges.get(1).charge = weapons.palaceOf(1)!.loads;
      s.run(25);
      weapons.fire(1, s.sand.x + 14, s.sand.z);
      s.run(60);
      const { charge, loads } = weapons.palaceOf(1)!;
      return charge / loads;
    };
    const [nobody, somebody] = [fire(false), fire(true)];
    check('a Hawk that finds no unit keeps three quarters of its charge, one that does nothing', near(nobody, 0.76, 0.02) && somebody < 0.05, [nobody, somebody]);
  },
  chaosLightning(s, check) {
    const tanks = [0, 1, 2].map(i => s.spawn('HKAssault', 2, i * 3 - 3, 0)), full = 3 * 2400;
    const sees = () => s.ctx.combatSystem.sight.sees(3, s.sand.x, s.sand.z), before = sees();
    s.ctx.superweaponSystem.launch('ChaosLightning', 3, s.sand.x, s.sand.z);
    s.run(100);
    const after = sees();
    s.run(100);
    const left = tanks.reduce((sum, eid) => sum + Math.max(0, s.hp(eid)), 0);
    check('they fire at each other', left < full - 1500, left);
    s.run(50);
    check('who fires sees for a while what it does, though he has nobody there', !before && after && !sees(), [before, after, sees()]);
  },
  /** As in the original: no free rank with the better barracks, a man of the highest rank teaches it. */
  instructor(s, check) {
    const { productionSystem: production, harvestSystem, combatSystem, commands } = s.ctx, { xp, rank } = ecs.Veterancy;
    const recruit = () => {
      const before = s.count('ATInfantry', 1);
      harvestSystem.addSolaris(1, 1000);
      const ordered = production.startProduction(1, 'ATInfantry', false);
      s.run(3000, () => s.count('ATInfantry', 1) > before);
      return ordered ? rank[Math.max(...ecs.unitQuery(s.ctx.game.getWorld()).filter(eid => s.alive(eid)))] : -1;
    };
    s.spawn('ATConYard', 1, -12, 0);
    s.spawn('ATSmWindtrap', 1, -12, 10);
    const school = s.spawn('ATBarracks', 1, 0, 0), veteran = s.spawn('ATInfantry', 1, 8, 10), sniper = s.spawn('ATSniper', 1, 10, 10);
    combatSystem.addXp(veteran, 10);
    commands.execute({ type: 'enter', eids: [veteran], target: school });
    s.run(300);
    check('a man of the second rank cannot teach', s.alive(veteran) && production.firstRank(1, 'ATInfantry') === 0);
    combatSystem.addXp(veteran, 10);
    check('recruits come without a rank', recruit() === 0);
    commands.execute({ type: 'enter', eids: [veteran, sniper], target: school });
    s.run(500, () => !s.alive(veteran));
    check('a man of the highest rank goes in and stays there', !s.alive(veteran) && s.alive(sniper) && xp[sniper] === 0);
    check('his comrades then start one rank higher', recruit() === 1);
    check('only those of his kind', production.firstRank(1, 'ATSniper') === 0);
  },
  buildingsRange(s, check) {
    const refinery = s.spawn('HKRefinery', 2, 0, 0, 'sand'), tank = s.spawn('ATMongoose', 1, 22, 0);
    s.attack(tank, refinery);
    s.run(300);
    check('a rocket launcher stops 10 tiles from the wall', near(Position.x[tank] - s.sand.x - ecs.Body.halfX[refinery], 20, 2), Position.x[tank] - s.sand.x);
    check('and hits it', s.hp(refinery) < Health.max[refinery]);
  },
  // An army that had arrived ran in all directions, one tank into the enemy's base, and nobody came back
  coverFromAWorm(s, check) {
    const men = Array.from({ length: 8 }, (_, i) => s.spawn(i % 2 ? 'HKTrooper' : 'HKAssault', 2, (i % 4) * 3 - 5, (i >> 2) * 3)), stood = men.map(eid => at(s, eid));
    const away = (eid: number, i: number) => Math.hypot(Position.x[eid] - stood[i].x, Position.z[eid] - stood[i].z);
    s.ctx.sandwormSystem.sendCrawler(s.ctx, s.sand);
    let farthest = 0;
    s.run(2500, () => { farthest = Math.max(farthest, ...men.filter(s.alive).map(away)); return s.ctx.sandwormSystem.getWorms().length === 0; });
    s.run(1000);
    check('idle men take cover from a worm', farthest > 10, farthest);
    const left = men.filter(s.alive);
    check('and come back to where they stood', left.length >= 4 && left.every(eid => away(eid, men.indexOf(eid)) < 15), left.map(eid => Math.round(away(eid, men.indexOf(eid)))));
  },
  besiegersAndAWorm(s, check) {
    const tank = s.spawn('HKAssault', 2, 0, 9), men = Array.from({ length: 10 }, (_, i) => s.spawn('ATInfantry', 1, (i % 5) * 2 - 4, i < 5 ? 3 : -6)), stood = men.map(eid => at(s, eid));
    Health.max[tank] = Health.current[tank] = 1e6;
    s.ctx.combatSystem.setSuppressed(tank, true);
    s.run(50);
    s.ctx.sandwormSystem.sendCrawler(s.ctx, { x: s.sand.x, z: s.sand.z - 24 });
    let farthest = 0;
    s.run(1500, () => { farthest = Math.max(farthest, ...men.map((eid, i) => s.alive(eid) ? Math.hypot(Position.x[eid] - stood[i].x, Position.z[eid] - stood[i].z) / 2 : 0)); return s.ctx.sandwormSystem.getWorms().length === 0; });
    check('men of a siege do not run from a worm to a rock far off', farthest < 12, farthest);
  },
  landedAmongWorms(s, check) {
    const worms = s.ctx.sandwormSystem;
    s.ctx.deliverySystem.land(s.ctx, 2, { ...s.sand }, { x: s.sand.x + 60, z: s.sand.z }, Array.from({ length: 7 }, () => 'IMSardaukar'));
    const men = () => [...ecs.unitQuery(s.ctx.game.getWorld())].filter(eid => s.alive(eid) && Owner.playerId[eid] === 2 && !s.ctx.movement.isFlyer(eid));
    let eaten = 0;
    s.on('worm:eat', () => { eaten++; });
    s.run(1000, () => men().length > 0);
    const keep = (steps: number) => s.run(steps, () => {
      // They neither walk away from the worm nor drive it off
      for (const eid of men()) { s.ctx.combatSystem.setStance(eid, 2); s.ctx.combatSystem.setSuppressed(eid, true); }
      if (worms.getWorms().length === 0) worms.sendCrawler(s.ctx, s.sand);
      Object.assign(worms.getWorms()[0], { life: 1e6, stirs: Math.min((worms.getWorms()[0] as Worm).stirs, 10) });
      return eaten > 0;
    });
    const calm = keep(600) === 600 && men().length === 7;
    check('a worm leaves those alone who have just landed', calm, [eaten, men().length]);
    Object.assign(worms.getWorms()[0], { x: s.sand.x + 20, z: s.sand.z });
    keep(1500);
    check('but not for ever', eaten > 0, eaten);
  },
  shipIsUnloaded(s, check) {
    s.spawn('HKStarport', 2, 0, -4, 'rock');
    s.run(5);
    for (const unit of ['HKDevastator', 'HKDevastator', 'HKDevastator', 'HKAssault']) { EventBus.emit('starport:letOut', { owner: 2, unit }); s.run(16); }
    s.run(300);
    const tanks = [...ecs.unitQuery(s.ctx.game.getWorld())].filter(eid => s.alive(eid) && Owner.playerId[eid] === 2 && !s.ctx.movement.isFlyer(eid));
    const apart = Math.min(...tanks.flatMap((a, i) => tanks.slice(i + 1).map(b => Math.hypot(Position.x[a] - Position.x[b], Position.z[a] - Position.z[b]))));
    check('what a ship brings does not stand in one another', tanks.length === 4 && apart > 5, [tanks.length, apart]);
  },
  shelledFromFarOff(s, check) {
    const barracks = s.spawn('HKBarracks', 2, 0, 4), vines = [-9, 9, 12].map(x => s.spawn('HKInkVine', 2, x, 2));
    s.ctx.commands.execute({ type: 'stance', eids: vines, stance: 2 });
    const army = [...[-6, -2, 2, 6].map(x => s.spawn('ATMinotaurus', 1, x, -22)), ...[-4, 0, 4].map(x => s.spawn('ATInfantry', 1, x, -20)), s.spawn('ATMongoose', 1, 8, -20)];
    s.ctx.commands.execute({ type: 'attackMove', eids: army, x: s.sand.x, z: s.sand.z + 72 });
    const took = s.run(1500, () => !vines.some(s.alive)) / 25;
    check('on attack-move a group leaves a barracks for the catapults that shell it', !vines.some(s.alive) && s.alive(barracks) && army.filter(s.alive).length >= 3, [took, army.filter(s.alive).length, s.alive(barracks), s.hp(barracks), vines.map(eid => s.hp(eid)), army.map(eid => s.alive(eid) ? at(s, eid).z - s.sand.z : null)]);
    s.clear();
    const idle = [-2, 0, 2].map(x => s.spawn('ATMongoose', 1, x, 0)), vine = s.spawn('HKInkVine', 2, 0, 19), from = at(s, idle[0]);
    s.attack(vine, idle[1]);
    s.run(1000, () => !s.alive(vine));
    const fell = !s.alive(vine);
    s.run(700);
    check('and who stands idle goes for one and comes back', fell && near(Position.z[idle[0]], from.z, 10), [fell, at(s, idle[0]), from]);
    for (const [count, wins] of [[20, true], [8, false]] as const) {
      s.clear();
      const men = Array.from({ length: count }, (_, i) => s.spawn('ATInfantry', 1, (i % 5) * 1.2 - 2.4, -4 - Math.floor(i / 5) * 1.2)), places = men.map(eid => at(s, eid));
      const catapult = s.spawn('HKInkVine', 2, 0, 13);
      s.attack(catapult, men[2]);
      s.run(1500, () => !s.alive(catapult));
      s.run(700);
      const left = men.filter(s.alive), off = left.map(eid => Math.hypot(Position.x[eid] - places[men.indexOf(eid)].x, Position.z[eid] - places[men.indexOf(eid)].z) / 2);
      if (wins) check('twenty men destroy it and all walk home, also those who stepped out of its poison', !s.alive(catapult) && left.length > 15 && off.every(tiles => tiles < 6), [left.length, off]);
      else check('eight men, too few for it, step out of its reach', s.alive(catapult) && left.length >= 5 && off.every(tiles => tiles < 20), [left.length, off]);
    }
  },
  aroundTheWhirlwind(s, check) {
    const weather = s.ctx.sandstorm as any, still = weather.update;
    delete weather.update;
    const lose = (marches: boolean) => [0, 1, 2, 3].map(k => {
      const army = [...Array.from({ length: 18 }, (_, i) => s.spawn('ORChemical', 1, -4 + (i % 6) * 1.5, -22 + Math.floor(i / 6) * 1.5)), ...Array.from({ length: 8 }, (_, i) => s.spawn('ORLaserTank', 1, -8 + (i % 4) * 4, -17 + (i >> 2) * 3))];
      weather.storm = { x: s.sand.x + (k - 1.5) * 5, z: s.sand.z + (marches ? 4 : -10), heading: marches ? k * 1.6 : Math.PI, ticksLeft: 2000, touched: new Set() };
      if (marches) s.ctx.commands.execute({ type: 'attackMove', eids: army, x: s.sand.x, z: s.sand.z + 46 });
      s.run(750);
      const lost = army.filter(eid => !s.alive(eid)).length, there = army.filter(eid => s.alive(eid) && Position.z[eid] > s.sand.z + 30).length;
      weather.storm = null;
      weather.wait = 1e9;
      s.clear();
      return marches && there + lost < 24 ? 26 : lost;
    });
    const marching = lose(true), idle = lose(false);
    weather.update = still;
    check('an army on its way goes round a whirlwind, and idle men and tanks step out of its way', [marching, idle].every(four => four.reduce((sum, lost) => sum + lost) < 6), [marching, idle]);
  },
  helpsAComrade(s, check) {
    const tanks = Array.from({ length: 7 }, (_, i) => s.spawn('ORLaserTank', 1, -6 + (i % 4) * 3, -14 + (i >> 2) * 3)), last = s.spawn('ORLaserTank', 1, -14, -18);
    const vine = s.spawn('HKInkVine', 2, -21, -11);
    s.ctx.commands.execute({ type: 'stance', eids: [vine], stance: 2 });
    s.ctx.commands.execute({ type: 'attackMove', eids: [...tanks, last], x: s.sand.x, z: s.sand.z + 50 });
    const took = s.run(1000, () => !s.alive(vine)) / 25;
    check('tanks on attack-move help the one who fights beside them', took < 10, took);
    s.clear();
    s.spawn('HKRefinery', 2, 0, 14);
    s.spawn('Harvester', 2, 2, 2);
    const foes = Array.from({ length: 10 }, (_, i) => s.spawn('HKLightInf', 2, 2 + Math.cos(i * 0.63) * 9, 2 + Math.sin(i * 0.63) * 9));
    const army = [...Array.from({ length: 13 }, (_, i) => s.spawn('ORChemical', 1, -2 + (i % 5) * 1.2, -12 - Math.floor(i / 5) * 1.2)), ...[4, 7, 10, 13, 16].map(x => s.spawn('ORLaserTank', 1, x, -14))];
    s.ctx.commands.execute({ type: 'attackMove', eids: army, x: s.sand.x, z: s.sand.z + 50 });
    const over = s.run(1000, () => !foes.some(s.alive)) / 25;
    check('and gas men go for the men whom the tanks beside them shoot at', over < 20 && army.filter(s.alive).length > 14, [over, army.filter(s.alive).length]);
  },
  outOfPoison(s, check) {
    const pool = (x: number, z: number) => s.ctx.groundSplats.push({ x: s.sand.x + x * 2, z: s.sand.z + z * 2, type: 'inkvine', ticksLeft: 1000, ownerPlayerId: 2 });
    for (const [x, z] of [[0, 0], [2, 0], [1, 2]]) pool(x, z);
    const men = Array.from({ length: 6 }, (_, i) => s.spawn('ATInfantry', 1, i % 3, i >> 1)), tank = s.spawn('ATMongoose', 1, 2, 1), stays = s.spawn('ATInfantry', 1, 1, 1), place = at(s, tank);
    s.ctx.commands.execute({ type: 'stance', eids: [stays], stance: 2 });
    s.run(100);
    const health = men.map(s.hp);
    s.run(200);
    check('men who stand in poison step out of it', men.every((eid, i) => s.hp(eid) === health[i] && s.hp(eid) > 0.8 * Health.max[eid]), men.map(s.hp));
    check('a tank does not mind it, and who was told to stay stays', near(Position.z[tank], place.z, 4) && s.hp(stays) < 0.8 * Health.max[stays], [at(s, tank), s.hp(stays)]);
  },
  yardFalls(s, check) {
    const yard = s.spawn('HKConYard', 2, 0, 0);
    for (let i = 0; i < 5; i++) s.attack(s.spawn('ATMinotaurus', 1, i * 2.5 - 5, -11), yard);
    const lasts = s.run(3000, () => !s.alive(yard)) / 25;
    check('a construction yard under five Minotaurus stands about a minute', lasts >= 50 && lasts <= 90, lasts);
  },
  whatAnArmyShellsFirst(s, check) {
    for (const [type, count] of [['ATMinotaurus', 6], ['ORKobra', 9]] as const) {
      const traps = [-6, 2, 8].map(x => s.spawn('HKSmWindtrap', 2, x, 0)), factory = s.spawn('HKFactory', 2, -6, -11), yard = s.spawn('HKConYard', 2, 6, -13);
      const guns = Array.from({ length: count }, (_, i) => s.spawn(type, 0, (i % 6) * 4 - 10, 26 + Math.floor(i / 6) * 4));
      for (const eid of [...traps, factory, yard]) s.ctx.combatSystem.sight.remember(0, eid);
      s.ctx.commands.execute({ type: 'attackMove', eids: guns, x: s.sand.x, z: s.sand.z - 40 });
      s.run(5000, () => !s.alive(factory) && !s.alive(yard));
      check(`${type} on an attack-move destroy a factory and a yard that they know of before the windtraps in front`, !s.alive(factory) && !s.alive(yard) && traps.filter(s.alive).length >= 2, traps.map(s.hp));
      s.clear();
    }
  },
  everyKobraFires(s, check) {
    for (const order of ['attack', 'attackMove'] as const) {
      const yard = s.spawn('HKConYard', 2, 0, -10);
      Health.max[yard] = Health.current[yard] = 1e6;
      s.ctx.combatSystem.sight.remember(0, yard);
      const guns = Array.from({ length: 8 }, (_, i) => s.spawn('ORKobra', 0, (i % 4) * 4 - 6, 26 + (i >> 2) * 4));
      s.ctx.commands.execute(order === 'attack' ? { type: order, eids: guns, target: yard } : { type: order, eids: guns, x: Position.x[yard], z: Position.z[yard] });
      s.run(700);
      const shots = guns.map(() => 0);
      s.run(250, () => { guns.forEach((eid, i) => { if (s.ctx.combatSystem.hasFiredThisTick(eid)) shots[i]++; }); return false; });
      check(`each of eight Kobras finds a place from which it fires at a yard (${order})`, Math.min(...shots) >= 6, shots);
      s.clear();
    }
  },
  noBuildingHoldsAnArmyUp(s, check) {
    const refinery = s.spawn('ATRefinery', 2, 20, 4);
    Health.max[refinery] = Health.current[refinery] = 1e6;
    s.ctx.combatSystem.sight.remember(0, refinery);
    const foes = Array.from({ length: 8 }, (_, i) => s.spawn('ATKindjal', 2, i * 2 - 7, -14));
    const vines = [-2, 2, 6].map(x => s.spawn('HKInkVine', 0, x, 24)), tanks = Array.from({ length: 6 }, (_, i) => s.spawn('HKFlame', 0, (i % 3) * 4 - 6, 10 + (i >> 1 & 2) * 2));
    for (const eid of [...foes, ...tanks]) Health.max[eid] = Health.current[eid] = 20 * Health.max[eid];
    s.ctx.commands.execute({ type: 'stance', eids: foes, stance: 2 });
    s.ctx.commands.execute({ type: 'attackMove', eids: [...vines, ...tanks], x: s.sand.x, z: s.sand.z - 60 });
    const fought = new Set<number>();
    s.run(750, () => { for (const eid of [...vines, ...tanks]) if (foes.includes(s.ctx.combatSystem.targetOf(eid))) fought.add(eid); return false; });
    check('three Inkvines do not stop for a refinery beside the way while their army goes on, and the army does not wait for them', s.hp(refinery) > 999_000 && tanks.filter(eid => fought.has(eid)).length >= 4 && vines.every(eid => fought.has(eid)), [tanks, vines].map(group => group.filter(eid => fought.has(eid)).length));
  },
  siteHeldByEnemy(s, check) {
    const { ctx, rock } = s, def = ctx.gameRules.buildings.get('ATBarracks')!, yard = s.spawn('ATConYard', 1, 0, 0, 'rock');
    s.run(5);
    const site = ctx.buildingGrid.findSite(def, rock.x, rock.z, 1)!, foe = s.spawn('HKAssault', 2, (site.x - rock.x) / 2, (site.z - rock.z) / 2, 'rock');
    ctx.combatSystem.setSuppressed(foe, true);
    s.run(10);
    const standing = () => ecs.buildingQuery(ctx.game.getWorld()).filter(eid => s.alive(eid) && eid !== yard);
    const place = () => { ctx.orders.give({ type: 'place', name: def.name, ...site }, 1); s.run(2); };
    waitForPlace(ctx, 1, def.name);
    place();
    check('no building comes down on an enemy tank, it goes on waiting', standing().length === 0 && ctx.finishedBuildings[1]?.length === 1);
    s.move(foe, (site.x - s.sand.x) / 2 + 9, (site.z - s.sand.z) / 2);
    ctx.combatSystem.setSuppressed(foe, false);
    ctx.combatSystem.setStance(foe, 2);
    s.run(200);
    place();
    const [barracks] = standing();
    s.ctx.commands.execute({ type: 'attack', eids: [foe], target: barracks ?? -1 });
    s.run(50);
    check('when he has gone it rises, and he can shoot at it from the first moment', ctx.rising.has(barracks) && s.hp(barracks) < Health.max[barracks], [barracks, s.hp(barracks)]);
  },
  ownShells(s, check) {
    const yard = s.spawn('HKConYard', 2, 0, 0);
    const tanks = [-4, 0, 4].flatMap(x => [-6.5, 6.5].map(z => s.spawn('ATMinotaurus', 1, x, z))), friend = s.spawn('ATSonicTank', 1, 2, -6.5);
    s.ctx.commands.execute({ type: 'attack', eids: tanks, target: yard });
    s.run(1500, () => !s.alive(yard));
    check('shells at a building spare those of the own side beside it', !s.alive(yard) && [...tanks, friend].every(eid => s.hp(eid) === Health.max[eid]), tanks.map(s.hp));
    s.clear();
    const wall = s.spawn('ATConYard', 1, 0, 0), flamers = Array.from({ length: 12 }, (_, i) => s.spawn('HKFlamer', 2, (i % 6) * 2.4 - 6, 10 + Math.floor(i / 6) * 2.4));
    s.ctx.commands.execute({ type: 'attack', eids: flamers, target: wall });
    s.run(1000);
    check('and so do flames', s.hp(wall) < Health.max[wall] / 2 && flamers.every(eid => s.hp(eid) === Health.max[eid]), flamers.map(s.hp));
    s.clear();
    const foe = s.spawn('HKDevastator', 2, 0, 0), near = s.spawn('ATMongoose', 1, 1.5, 1.5);
    for (const eid of [foe, near]) s.ctx.combatSystem.setSuppressed(eid, true);
    s.ctx.commands.execute({ type: 'attack', eids: [-2, 0, 2].map(x => s.spawn('ATMinotaurus', 1, x, -12)), target: foe });
    s.run(300);
    check('shells at a tank do not', s.hp(near) < Health.max[near], s.hp(near));
  },
  // In nineteen missions of the Ordos two hundred men stood before the last buildings, and no Mortar or Kobra ever fired
  gunOrderedAgain(s, check) {
    const PERSON = 0;
    for (const type of ['ORKobra', 'ORMortar', 'ATKindjal']) {
      const guns = [-2, 0, 2, 4].map(x => s.spawn(type, PERSON, x, -22)), trap = s.spawn('HKSmWindtrap', 2, 5, 0);
      const order = () => s.ctx.commands.execute({ type: 'attackMove', eids: guns.filter(s.alive), x: s.sand.x, z: s.sand.z + 30 });
      order();
      let steps = 0;
      const took = s.run(3000, () => { if (++steps % 50 === 0) order(); return !s.alive(trap); });
      check(`${type}: the same attack order every two seconds does not keep it from firing`, !s.alive(trap), took / 25);
      s.clear();
    }
  },
  ownMenInTheBlast(s, check) {
    const PERSON = 0, died: number[] = [];
    s.on('unit:died', ({ entityId, silent }) => { if (!silent) died.push(entityId); });
    for (let k = 0; k < 6; k++) {
      const guns = Array.from({ length: 12 }, (_, i) => s.spawn('ORMortar', PERSON, (i >> 2) * 1.25, i % 4 + k / 2 - 2, 'rock')), kobras = [4.5, 7.5].map(x => s.spawn('ORKobra', PERSON, x, -1.5, 'rock'));
      const harvester = s.spawn('Harvester', 1, -10, 0, 'rock');
      s.ctx.commands.execute(k % 2 ? { type: 'attack', eids: [...guns, ...kobras], target: harvester } : { type: 'attackMove', eids: [...guns, ...kobras], x: s.rock.x - 44, z: s.rock.z });
      s.ctx.commands.execute({ type: 'move', eids: [harvester], x: s.rock.x + 38, z: s.rock.z - 4 });
      s.run(600);
      s.clear();
    }
    const fallen = died.filter(eid => Owner.playerId[eid] === PERSON).length;
    check('guns do not shell a harvester that drives past their own men', fallen <= 1, `${fallen} of 72 fell`);
    const guns = Array.from({ length: 8 }, (_, i) => s.spawn('ORMortar', PERSON, (i % 4) * 2 - 3, (i >> 2) * 2));
    s.ctx.commands.execute({ type: 'action', eids: guns });
    s.run(40);
    const tanks = [-3, 3].map(x => s.spawn('ATMongoose', 1, x, -14));
    s.ctx.commands.execute({ type: 'attackMove', eids: tanks, x: s.sand.x, z: s.sand.z + 30 });
    s.run(900, () => !tanks.some(s.alive));
    check('but tanks that come for them', !tanks.some(s.alive), tanks.map(s.hp));
  },
  gunSetsItselfUp(s, check) {
    const PERSON = 0, { combatSystem: combat } = s.ctx;
    for (const type of ['ORKobra', 'ORMortar', 'ATKindjal']) {
      const guns = [-2, 0, 2, 4].map(x => s.spawn(type, PERSON, x, -22)), trap = s.spawn('HKSmWindtrap', 2, 5, 0), goal = { x: s.sand.x, z: s.sand.z + 30 };
      const isUp = () => guns.some(eid => combat.isDeployed(eid));
      s.ctx.commands.execute({ type: 'move', eids: guns, ...goal });
      const passed = s.run(1500, () => isUp() || guns.every(eid => Position.z[eid] > s.sand.z + 16)) < 1500 && !isUp();
      s.ctx.commands.execute({ type: 'move', eids: guns, x: s.sand.x, z: s.sand.z - 44 });
      s.run(1500, () => guns.every(eid => ecs.MoveTarget.active[eid] === 0));
      s.ctx.commands.execute({ type: 'attackMove', eids: guns, ...goal });
      const far = s.run(1500, isUp) < 1500 ? Math.min(...guns.map(eid => combat.fighters.gapTo(Position.x[eid], Position.z[eid], trap))) / 2 : 0;
      s.run(3000, () => !s.alive(trap));
      const fell = !s.alive(trap);
      // The crew that comes out may shoot one of them
      const went = s.run(2500, () => guns.every(eid => !s.alive(eid) || Math.hypot(Position.x[eid] - goal.x, Position.z[eid] - goal.z) < 12)) < 2500;
      check(`${type}: a plain move takes it past a windtrap, on an attack-move it sets up as soon as its big gun reaches, and goes on afterwards`, passed && far > 5 && fell && went, [passed, far, fell, went]);
      s.clear();
    }
  },
  /** Twenty-five guns stood before a deserted village for nine minutes: what they had set up for they never shot, and it kept them from every further attack order. */
  gunsPassAVillage(s, check) {
    const PERSON = 0, { combatSystem: combat } = s.ctx;
    for (const type of ['ORKobra', 'ORMortar', 'ATKindjal']) for (const house of ['INTLWindtrap', 'INGUJackelHouse']) {
      const village = s.spawn(house, 2, 8, 0), guns = [-2, 0, 2, 4].map(x => s.spawn(type, PERSON, x, -22));
      s.ctx.commands.execute({ type: 'attackMove', eids: guns, x: s.sand.x, z: s.sand.z + 70 });
      const went = s.run(2000, () => guns.every(eid => Position.z[eid] > s.sand.z + 56)) < 2000;
      check(`${type} on an attack-move passes ${house} beside the way`, went && s.hp(village) === Health.max[village], [s.hp(village), guns.map(eid => [combat.isDeployed(eid), at(s, eid).z - s.sand.z])]);
      s.ctx.commands.execute({ type: 'attackMove', eids: guns, x: s.sand.x + 8, z: s.sand.z + 8 });
      s.run(2000, () => s.hp(village) < Health.max[village]);
      check('and shoots at it when sent there', s.hp(village) < Health.max[village], s.hp(village));
      s.clear();
    }
  },
  chase(s, check) {
    const group = [s.spawn('ATInfantry', 1, -2, 20), s.spawn('ATSniper', 1, 0, 20), s.spawn('ATMongoose', 1, 3, 20)], from = group.map(eid => at(s, eid));
    const scout = s.spawn('ORDustScout', 2, 0, 9);
    s.ctx.commands.execute({ type: 'attack', eids: group, target: scout });
    s.move(scout, 0, -70);
    const back = s.run(1500, () => group.every((eid, i) => ecs.AttackTarget.active[eid] === 0 && Math.hypot(Position.x[eid] - from[i].x, Position.z[eid] - from[i].z) < 6)) < 1500;
    check('a group sent at a scout that drives away comes back', back, group.map(eid => at(s, eid)));
    const tank = s.spawn('HKAssault', 2, 0, -60);
    s.ctx.combatSystem.setSuppressed(tank, true);
    s.ctx.commands.execute({ type: 'attack', eids: group, target: tank });
    s.run(2500, () => s.hp(tank) < Health.max[tank]);
    check('but goes all the way to a tank that stands', s.hp(tank) < Health.max[tank], group.map(eid => at(s, eid)));
  },
  gunsInPoison(s, check) {
    const { combatSystem: combat, commands } = s.ctx;
    for (const how of ['action', 'stance', 'attackMove'] as const) {
      const men = Array.from({ length: 5 }, (_, i) => s.spawn('ATKindjal', 0, i * 1.5 - 3, 0)), isUp = () => men.every(eid => combat.isDeployed(eid));
      s.spawn('HKSmWindtrap', 2, 0, -14);
      if (how === 'attackMove') commands.execute({ type: 'attackMove', eids: men, x: s.sand.x, z: s.sand.z - 60 });
      else commands.execute({ type: 'action', eids: men });
      if (how === 'stance') commands.execute({ type: 'stance', eids: men, stance: 2 });
      s.run(500, isUp);
      s.ctx.groundSplats.push({ x: Position.x[men[2]], z: Position.z[men[2]], type: 'inkvine', ticksLeft: 1000, ownerPlayerId: 2 });
      s.run(250);
      const least = Math.min(...men.map(s.hp)) / 600;
      if (how === 'stance') check('a gun that was told to hold its position stays in poison', isUp() && least < 0.7, least);
      else check(`guns in poison pack, step out and stand again (${how})`, isUp() && least > 0.8, [isUp(), least]);
      s.clear();
    }
  },
  keyForGuns(s, check) {
    const guns = Array.from({ length: 8 }, (_, i) => s.spawn('ORMortar', 0, i * 3 - 10, 0));
    const press = (eids: number[]) => { s.ctx.commands.execute({ type: 'action', eids }); s.run(40); return guns.filter(eid => s.ctx.combatSystem.isDeployed(eid)).length; };
    const standing = [press(guns.slice(0, 3)), press(guns), press(guns)];
    check('D sets up all of a group as soon as one is not, and packs when all stand', standing.join() === '3,8,0', standing);
    s.ctx.commands.execute({ type: 'move', eids: guns, x: s.sand.x, z: s.sand.z - 50 });
    s.run(60);
    press(guns);
    s.run(400);
    check('on the march D halts them where they are, and they stay set up', guns.every(eid => s.ctx.combatSystem.isDeployed(eid) && Position.z[eid] > s.sand.z - 20), guns.map(eid => at(s, eid).z - s.sand.z));
  },
  setUpForATarget(s, check) {
    const PERSON = 0, { combatSystem: combat } = s.ctx;
    for (const type of ['ATKindjal', 'ORMortar']) for (const order of ['attack', 'attackMove'] as const) {
      const turret = s.spawn('HKFlameTurret', 2, 0, 0), guns = Array.from({ length: 8 }, (_, i) => s.spawn(type, PERSON, i * 1.6 - 6, -22));
      combat.sight.remember(PERSON, turret);
      s.ctx.commands.execute(order === 'attack' ? { type: 'attack', eids: guns, target: turret } : { type: 'attackMove', eids: guns, x: s.sand.x, z: s.sand.z + 8 });
      s.run(1500, () => !s.alive(turret) || !guns.some(s.alive));
      check(`${type}, ${order}: sets up out of reach of a flame turret`, !s.alive(turret) && guns.filter(s.alive).length >= 5, [s.hp(turret), guns.filter(s.alive).length]);
      s.run(400);
      if (order === 'attack') check('and packs up when it has fallen', !guns.some(eid => s.alive(eid) && combat.isDeployed(eid)));
      s.clear();
    }
    for (const type of ['ATKindjal', 'ORMortar']) {
      const front = s.spawn('HKFlameTurret', 2, 0, 0), rear = s.spawn('HKFlameTurret', 2, 0, 6), guns = Array.from({ length: 8 }, (_, i) => s.spawn(type, PERSON, i * 1.6 - 6, -22));
      for (const turret of [front, rear]) combat.sight.remember(PERSON, turret);
      s.ctx.commands.execute({ type: 'attack', eids: guns, target: rear });
      s.run(3000, () => !s.alive(rear) || !guns.some(s.alive));
      check(`${type}: sent at a turret behind another one it shoots the front one first`, !s.alive(front) && !s.alive(rear) && guns.filter(s.alive).length >= 5, [s.hp(front), s.hp(rear), guns.filter(s.alive).length]);
      s.clear();
    }
    const yard = s.spawn('ATConYard', 1, 0, 0), kobras = [-4, 0, 4].map(x => s.spawn('ORKobra', PERSON, x, -11));
    s.ctx.commands.execute({ type: 'attack', eids: kobras, target: yard });
    s.run(100);
    check('a Kobra sets up before a building also when its small gun reaches that', kobras.every(eid => combat.isDeployed(eid)), kobras.map(eid => combat.fighters.gapTo(Position.x[eid], Position.z[eid], yard)));
  },
  letsGoWhoRuns(s, check) {
    for (const again of [false, true]) {
      const men = Array.from({ length: 8 }, (_, i) => s.spawn('ORChemical', 1, (i % 4) * 1.3 - 2, 22 + (i >> 2) * 1.3)), prey = s.spawn('ATSniper', 2, 0, 14);
      Health.max[prey] = Health.current[prey] = 60_000;
      s.ctx.combatSystem.setSuppressed(prey, true);
      const goal = again ? { x: s.sand.x + 40, z: s.sand.z + 44 } : { x: s.sand.x, z: s.sand.z + 24 };
      s.ctx.commands.execute({ type: 'attackMove', eids: men, x: s.sand.x, z: s.sand.z + 24 });
      s.run(50);
      let steps = 0, far = 0;
      const until = s.run(1500, () => {
        if (steps++ % 25 === 0) s.move(prey, 0, -70);
        if (again && steps === 75) s.ctx.commands.execute({ type: 'attackMove', eids: men, ...goal });
        far = Math.max(far, ...men.map(eid => s.sand.z + 44 - Position.z[eid])) ;
        return steps > 200 && men.every(eid => Math.hypot(Position.x[eid] - goal.x, Position.z[eid] - goal.z) < 12);
      });
      check(again ? 'a new attack order calls back those who run after a sniper' : 'on an attack order nobody runs after a sniper who flees for long', until < 1500 && far < 60, [until / 25, far / 2]);
      s.clear();
    }
  },
  scoutHoldsNobodyUp(s, check) {
    const PERSON = 0;
    const march = (meet: null | ((steps: number) => void)) => {
      const men = Array.from({ length: 10 }, (_, i) => s.spawn('ORChemical', PERSON, -34 + (i % 2) * 1.5, (i >> 1) * 1.5 - 3)), tanks = [-5, 5].map(z => s.spawn('ORDeviator', PERSON, -33, z));
      const kobras = [-3, 0, 3].map(z => s.spawn('ORKobra', PERSON, -38, z)), all = [...men, ...tanks, ...kobras];
      s.ctx.commands.execute({ type: 'attackMove', eids: all, x: s.sand.x + 50, z: s.sand.z });
      let steps = 0, stands = 0;
      const took = s.run(2500, () => {
        meet?.(steps++);
        stands += all.filter(eid => ecs.MoveTarget.active[eid] === 0 && Position.x[eid] < s.sand.x + 30).length;
        return all.filter(eid => s.alive(eid) && Position.x[eid] < s.sand.x + 30).length === 0;
      });
      s.clear();
      return { took: took / 25, stands: +(stands / all.length / 25).toFixed(1) };
    };
    const free = march(null);
    for (const type of ['ATScout', 'Harvester']) {
      let eid = -1;
      const met = march(steps => {
        if (steps === 0) { eid = s.spawn(type, 2, -12, -14); Health.max[eid] = Health.current[eid] = 2_000; }
        // It drives to and fro before them, as far off as their big guns reach
        if (steps % 100 === 0 && s.alive(eid)) s.move(eid, Math.min(20, -12 + steps / 25), steps % 200 ? -14 : 14);
      });
      check(`a column does not stand for one ${type} that passes`, met.took < free.took + 12 && met.stands < 5, { free, met });
    }
  },
  // Seven men stood at the foot of the rock for a minute and looked on while six bikes shot at the barracks
  menHelpWithAHouse(s, check) {
    const meet = (shooter: string) => {
      const house = s.spawn('HKBarracks', 2, 2, 7, 'sand'), yard = s.spawn('HKConYard', 2, -14, -4, 'sand');
      const shooters = Array.from({ length: 5 }, (_, i) => s.spawn(shooter, 1, 8 + i * 2, 14)), men = Array.from({ length: 6 }, (_, i) => s.spawn('ATInfantry', 1, i * 2 - 8, 14));
      const goal = { x: Position.x[yard], z: Position.z[yard] }, all = [...shooters, ...men];
      let idle = 0;
      s.ctx.orders.give({ type: 'attackMove', eids: all, ...goal }, 1);
      s.run(1500, () => { idle += men.filter(eid => s.alive(eid) && s.ctx.combatSystem.targetOf(eid) < 0 && ecs.MoveTarget.active[eid] === 0).length; return !s.alive(house); });
      const share = idle;
      s.clear();
      return share;
    };
    for (const shooter of ['ATTrike', 'ATMinotaurus']) { const idle = meet(shooter); check(`men shoot too where a ${shooter} shoots`, idle < 300, idle); }
  },
};

export async function play(root: string, only: string[], print: (line: string) => void): Promise<number> {
  const s = await openStage(root);
  let wrong = 0;
  for (const [name, scene] of Object.entries(scenes)) {
    if (only.length > 0 && !only.includes(name)) continue;
    print(name);
    simRng.reseed(1); // so that a new scene changes nothing in those after it
    try {
      scene(s, (what, right, seen) => {
        if (!right) wrong++;
        print(`  ${right ? 'ok   ' : 'WRONG'} ${what}${seen === undefined ? '' : `  (${JSON.stringify(seen)})`}`);
      });
    } catch (error) {
      wrong++;
      print(`  WRONG ${(error as Error).stack?.split('\n').slice(0, 3).join(' ')}`);
    }
    s.clear();
  }
  return wrong;
}
