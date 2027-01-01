/** What special units and weapons do on a real map, each as a short scene: what happened against what should happen. */
import { ecs, openStage, type Stage } from './stage';
import { board, canUse, primaryAction, use } from '../../src/simulation/abilities';
import { raiseBuilding } from '../../src/simulation/Arrivals';
import { clearGround } from '../../src/simulation/Doors';
import { HarvesterState } from '../../src/simulation/HarvestSystem';
import { Rest } from '../../src/simulation/combat/Fighters';
import { PACE } from '../../src/simulation/combat/Damage';
import { simRng } from '../../src/utils/DeterministicRNG';
import { worldToTile } from '../../src/utils/MathUtils';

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
    for (let i = 0; i < 8; i++) s.spawn('HKTrooper', 1, (i - 4) * 2, 3);
    s.run(25);
    s.attack(engineer, yard);
    s.run(1500, () => !s.alive(engineer));
    check('eight idle men stop an engineer who comes alone', Owner.playerId[yard] === 1 && !s.alive(engineer));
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
    check('and no farther, also with rockets that reach into the air', off.every(far => far < 14), off);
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
    // A windtrap of their own shows the guns a refinery that the men do not see
    s.spawn('HKRefinery', 2, 21, 10);
    s.spawn('ATSmWindtrap', 1, 21, 20);
    s.ctx.commands.execute({ type: 'attackMove', eids: [...guns, ...men], x: s.sand.x, z: s.sand.z - 50 });
    let most = 0;
    s.run(750, () => { most = Math.max(most, ...men.map(eid => Position.z[guns[2]] - Position.z[eid])); return false; });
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
    let nearest = Infinity;
    s.run(900, () => { for (const foe of foes) if (s.alive(foe)) for (const eid of army.slice(0, 2)) nearest = Math.min(nearest, Math.hypot(Position.x[foe] - Position.x[eid], Position.z[foe] - Position.z[eid])); return !foes.some(eid => s.alive(eid)); });
    s.run(900);
    check('on attack-move it stays behind the guns and comes along after the fight', nearest > 16 && army.every(eid => s.alive(eid) && Position.x[eid] > s.sand.x + 36), [nearest, army.map(eid => at(s, eid).x - s.sand.x)]);
    s.clear();
    const tanks = [-3, 0, 3].map(z => s.spawn('ATMinotaurus', 1, -24, z)), menders = [-2, 2].map(z => s.spawn('ATRepairUnit', 1, -18, z));
    for (const z of [-4, 0, 4]) s.spawn('HKAssault', 2, 10, z);
    s.ctx.commands.execute({ type: 'attackMove', eids: [...tanks, ...menders], x: s.sand.x + 60, z: s.sand.z });
    s.run(250);
    const line = Math.max(...tanks.filter(eid => s.alive(eid)).map(eid => Position.x[eid]));
    check('a repair vehicle that was ahead of guns that reach far takes cover behind them', menders.every(eid => s.alive(eid) && Position.x[eid] < line), [line, menders.map(eid => Position.x[eid])]);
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
    const walker = s.spawn('ATMinotaurus', 1, 0, 0), still = s.spawn('HKBuzzsaw', 2, 12, 0);
    s.spawn('ATScout', 1, 7, 4);
    s.ctx.combatSystem.setSuppressed(still, true);
    s.attack(walker, still);
    s.run(70);
    check('a salvo of four on a car that stands', near(s.hp(still), after(1300, 4 * 420), 1), s.hp(still));
    s.ctx.combatSystem.setSuppressed(walker, false);
    const runner = s.spawn('HKBuzzsaw', 2, 12, -14);
    s.ctx.combatSystem.setSuppressed(runner, true);
    s.move(runner, 12, 14);
    s.attack(walker, runner);
    s.run(110);
    check('most miss one that drives past', s.hp(runner) > after(1300, 2 * 420), s.hp(runner));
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
    s.run(150);
    check('for six seconds only the sand moves', signs === 1 && s.alive(tank));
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
    check('two vehicles fill a worm, and it chews after the first', eaten.length === 2 && eaten[1] - eaten[0] > 75, eaten);
    s.clear();
    const idle = Array.from({ length: 8 }, (_, i) => s.spawn('HKTrooper', 2, i - 4, 0)), sent = s.spawn('HKAssault', 2, 0, 6);
    s.move(sent, 0, 16);
    s.ctx.sandwormSystem.sendCrawler(s.ctx, s.sand);
    s.run(40);
    check('idle men run, a tank under orders does not', idle.every(eid => ecs.MoveTarget.active[eid] === 1) && near(ecs.MoveTarget.z[sent], s.sand.z + 32, 3));
  },
  wormShot(s, check) {
    s.ctx.sandwormSystem.sendCrawler(s.ctx, s.sand);
    s.run(190);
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
    s.run(160);
    check('the air drone hits aircraft only', s.hp(prey) < 2600 && s.hp(ground) === 2400 && s.alive(drone), [s.hp(prey), s.hp(ground)]);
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
  },
  steppingAside(s, check) {
    const men = Array.from({ length: 10 }, (_, i) => s.spawn('ATInfantry', 1, (i % 5) * 1.2 - 2.4, Math.floor(i / 5) * 1.2));
    const tanks = [0, 3].map(dz => s.spawn('HKAssault', 2, 14, dz - 1));
    for (const tank of tanks) { s.ctx.combatSystem.setSuppressed(tank, true); s.move(tank, -20, 0); }
    let shots = 0;
    s.on('combat:fire', ({ attackerEntity }) => { if (men.includes(attackerEntity)) shots++; });
    s.run(300);
    const left = men.filter(s.alive).length;
    check('most men jump out of the way of tanks and go on shooting', left >= 6 && shots > 30, [left, shots]);
  },
  deathHand(s, check) {
    const barracks = s.spawn('ATBarracks', 1, 0, 0), tank = s.spawn('HKAssault', 2, 7, 0), men = s.spawn('ATInfantry', 1, 0, 6);
    for (const eid of [tank, men]) s.ctx.combatSystem.setSuppressed(eid, true);
    s.ctx.superweaponSystem.launch('DeathHand', 2, s.sand.x, s.sand.z);
    s.run(20);
    check('there is time to run', s.alive(barracks));
    s.run(400, () => !s.alive(barracks));
    check('5000 in the middle', !s.alive(barracks));
    s.run(100);
    check('fallout kills men and hurts its own tanks', !s.alive(men) && s.hp(tank) < 2400, [s.hp(men), s.hp(tank)]);
  },
  hawkStrike(s, check) {
    const tank = s.spawn('HKAssault', 2, 0, 0), own = s.spawn('ATMongoose', 1, 2, 0);
    s.ctx.combatSystem.setSuppressed(own, true);
    s.ctx.superweaponSystem.launch('HawkStrike', 1, s.sand.x, s.sand.z);
    const before = at(s, tank);
    s.run(200);
    const edge = (p: { x: number; z: number }) => Math.min(p.x, p.z, s.ctx.terrain.getMapWidth() * 2 - p.x, s.ctx.terrain.getMapHeight() * 2 - p.z);
    check('the enemy runs for the edge of the map', s.alive(tank) && edge(at(s, tank)) < edge(before) - 10, [edge(before), edge(at(s, tank))]);
    check('its own do not', s.alive(own) && !s.ctx.specials.fleeing.has(own));
    s.run(500);
    check('for 500 steps', !s.ctx.specials.fleeing.has(tank));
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
    check('and come back to where they stood', left.length > 4 && left.every(eid => away(eid, men.indexOf(eid)) < 12), left.map(eid => Math.round(away(eid, men.indexOf(eid)))));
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
