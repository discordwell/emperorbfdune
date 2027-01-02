/** Whole battles of the campaign, started as the game starts them, without a picture. */
import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadBattleCode, root } from '../../tools/battle/bundle.mjs';

type Code = typeof import('../../tools/missions/code/testing');
type Battle = Awaited<ReturnType<Code['startBattle']>>;

/** These battles need the files of the player's own copy */
const withFiles = describe.skipIf(!existsSync(resolve(root, 'extracted/MISSIONS0001')));

let code: Code;
beforeAll(async () => { code = await loadBattleCode(resolve(root, 'tools/missions/code/testing.ts')); }, 60_000);

const start = (mission: string) => code.startBattle(code.setupOf(code.battleOf(mission)));
const at = (eid: number) => ({ x: code.ecs.Position.x[eid], z: code.ecs.Position.z[eid] });
const far = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

function named({ ctx }: Battle, side: number, name: string): number[] {
  const { ecs } = code, world = ctx.game.getWorld(), { unitTypeNames, buildingTypeNames } = ctx.typeRegistry;
  return [...ecs.unitQuery(world).filter(eid => unitTypeNames[ecs.UnitType.id[eid]] === name), ...ecs.buildingQuery(world).filter(eid => buildingTypeNames[ecs.BuildingType.id[eid]] === name)]
    .filter(eid => ecs.Owner.playerId[eid] === side && ecs.Health.current[eid] > 0);
}

/** Nobody is left to shoot at the player, and nothing that shoots. */
function clearOfFighters({ ctx }: Battle): void {
  const { ecs } = code, world = ctx.game.getWorld();
  for (const eid of [...ecs.buildingQuery(world), ...ecs.unitQuery(world)]) {
    if (ctx.diplomacy.isEnemy(0, ecs.Owner.playerId[eid]) && ctx.combatSystem.fighters.of(eid).guns.length > 0) ecs.Health.current[eid] = 0;
  }
}

withFiles('the computer', () => {
  // Its base used to be the map's start point, which in the final battle lies at the
  // player's door: its whole army gathered there and the battle was lost in a minute
  it('has its base where its yard stands', async () => {
    const battle = await start('ATENDMission');
    battle.step(30);
    expect(['HKConYard', 'ORConYard'].flatMap(yard => named(battle, 1, yard)).map(at)).toContainEqual(battle.ctx.aiPlayers[0].getBasePosition());
  }, 60_000);

  // At Chin Rock twenty men stood halfway to the landing after ten seconds, and shot twelve before their owner had given an order
  it('keeps its first troops in its base for a minute, and then on its own side of the map', async () => {
    const side = { money: 2500, tech: 4, buildings: [] };
    const battle = await code.startBattle(code.setupOf({
      mapId: 'T17', territory: 17, script: null, special: false, phase: 2, playerAttacks: true, from: 16, attackerGetsMcv: false, untouched: true,
      player: { ...side, house: 'HK', adjacent: [16], armies: 1, sideHouses: [], canRetreat: true }, enemy: { ...side, house: 'OR', adjacent: [18], temper: { style: 0, strength: 2 } },
    }));
    const { ctx } = battle, { ecs } = code, [landing, base] = ctx.startPositions, way = far(landing, base);
    const men = () => [...ecs.unitQuery(ctx.game.getWorld())].filter(eid => ecs.Owner.playerId[eid] === 1 && ecs.Health.current[eid] > 0 && ctx.commands.isArmed(eid) && !ctx.commands.unitDef(eid)!.name.endsWith('Scout'));
    const nearest = () => Math.min(...men().map(eid => far(at(eid), landing)));
    for (let second = 0; second < 55; second += 5) { battle.step(125); expect(nearest()).toBeGreaterThan(way * 0.7); }
    battle.step(35 * 25);
    expect(nearest()).toBeGreaterThan(way * 0.4);
  }, 60_000);

  // With nothing but a yard it asked for no windtrap, because nothing wanted power yet, and built nothing for the whole battle
  // The maps count turns clockwise and were read the other way: starports and factories opened onto a cliff
  it('has the gates of its great buildings on open ground', async () => {
    const battle = await start('T36 Atreides Homeworld Assault'), { ctx } = battle, [starport] = named(battle, 1, 'ATStarport');
    const def = ctx.gameRules.buildings.get('ATStarport')!, fp = code.footprintOf(def, code.turnsOf(starport, def)), { tx, tz } = code.originOf(fp, at(starport).x, at(starport).z);
    const apron = [...fp.cells].flatMap((cell, i) => (cell === code.APRON ? [ctx.terrain.isPassableVehicle(tx + i % fp.w, tz + Math.floor(i / fp.w))] : []));
    expect(apron.length).toBeGreaterThan(0);
    expect(apron).not.toContain(false);
  }, 60_000);

  // The script asks after twenty seconds whether the rebels have a building, and their MCV was still on its way
  it('is not beaten before it has unpacked', async () => {
    const battle = await start('HHK Civil War Defence Mission'), { ctx } = battle;
    battle.step(700);
    expect(ctx.mission!.end.decided).toBeNull();
    expect(named(battle, 1, 'HKConYard')).toHaveLength(1);
  }, 60_000);

  it('builds a base after it has landed, side by side, and its harvesters bring money', async () => {
    const battle = await start('ATP1D12GN'), { ctx } = battle, { ecs } = code;
    battle.step(5400);
    const own = ecs.buildingQuery(ctx.game.getWorld()).filter(eid => ecs.Owner.playerId[eid] === 1 && ecs.Health.current[eid] > 0);
    const solid = own.flatMap(eid => {
      const def = ctx.gameRules.buildings.get(ctx.typeRegistry.buildingTypeNames[ecs.BuildingType.id[eid]])!;
      const fp = code.footprintOf(def, code.turnsOf(eid, def)), { tx, tz } = code.originOf(fp, at(eid).x, at(eid).z);
      return [...fp.cells].flatMap((cell, i) => (cell === code.SOLID && !def.dockable ? [`${tx + i % fp.w},${tz + Math.floor(i / fp.w)}`] : []));
    });
    expect(own.length).toBeGreaterThanOrEqual(4);
    expect(new Set(solid).size).toBe(solid.length);
    expect(ctx.gameStats.creditsEarned[1]).toBeGreaterThan(500);
  }, 60_000);

  // A quick rush at the lone MCV won a defence in a minute, before the mission had told its story
  it('lands again when an attacker loses his base at once', async () => {
    const battle = await start('ATP1D12GN');
    battle.step(100);
    code.destroyAll(battle.ctx, 1);
    battle.step(50);
    expect(battle.ctx.mission!.end.decided).toBeNull();
    expect(code.isBeaten(battle.ctx, 1)).toBe(false);
  }, 60_000);

  // The result said "0 enemy units lost" after the whole garrison of the first mission had been beaten: it is no player's
  it('of a mission script counts in the result when it is beaten', async () => {
    const battle = await start('HKStart'), { ctx } = battle, { ecs } = code;
    battle.step(50);
    const garrison = ecs.unitQuery(ctx.game.getWorld()).filter(eid => ecs.Owner.playerId[eid] >= ctx.totalPlayers && ctx.diplomacy.isEnemy(0, ecs.Owner.playerId[eid]));
    for (const eid of garrison) code.EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 });
    expect(garrison.length).toBeGreaterThan(0);
    expect(ctx.gameStats.enemiesLost.units).toBe(garrison.length);
  }, 60_000);

  // "Take control of the outpost", said the mentat, and the engineer walked there and stood: only an enemy's building could be taken
  it('lets an engineer take a building that nobody fights for', async () => {
    const battle = await start('Ordos Homeworld Defense'), { ctx } = battle, { ecs } = code, world = ctx.game.getWorld();
    battle.step(1000);
    const [engineer] = named(battle, 0, 'OREngineer');
    const outpost = ecs.buildingQuery(world).find(eid => ctx.typeRegistry.buildingTypeNames[ecs.BuildingType.id[eid]] === 'OROutpost')!;
    clearOfFighters(battle); // Contaminators walk about there
    ecs.Position.x[engineer] = ecs.Position.x[outpost] - 12;
    ecs.Position.z[engineer] = ecs.Position.z[outpost];
    ctx.orders.give({ type: 'enter', eids: [engineer], target: outpost });
    battle.step(200);
    expect(ecs.Owner.playerId[outpost]).toBe(0);
    // The script gives the turrets around it as well
    expect(named(battle, 0, 'ORPopUpTurret').length).toBeGreaterThan(0);
  }, 60_000);

  // It stood for a minute and a half before the houses and walls of a deserted village, which count as enemies on these maps
  it('does not stop an army on its way at a deserted village', async () => {
    const battle = await start('ORStart'), { ctx } = battle, { ecs } = code;
    battle.step(500);
    clearOfFighters(battle);
    const army = Array.from({ length: 12 }, (_, i) => ctx.spawnUnit(ctx.game.getWorld(), 'ORLaserTank', 0, 150 + (i % 6) * 3, 84 + (i >> 1) % 3 * 3));
    battle.step(5);
    ctx.orders.give({ type: 'attackMove', eids: army, x: 300, z: 85 });
    battle.step(1250);
    const alive = army.filter(eid => ecs.Health.current[eid] > 0);
    expect(alive.length).toBeGreaterThan(6);
    expect(alive.filter(eid => at(eid).x < 250)).toEqual([]);
  }, 60_000);

  // The last four buildings of an enemy whom a script wants beaten: an army sent among them looked at them for a minute
  it('has its windtraps shot at by an army that is sent there', async () => {
    const battle = await start('Ordos Homeworld Defense'), { ctx } = battle, { ecs } = code, world = ctx.game.getWorld();
    battle.step(1000);
    const traps = () => ecs.buildingQuery(world).filter(eid => ecs.Health.current[eid] > 0 && ctx.typeRegistry.buildingTypeNames[ecs.BuildingType.id[eid]] === 'INTLWindtrap');
    const side = ecs.Owner.playerId[traps()[0]], { x, z } = at(traps()[0]);
    clearOfFighters(battle);
    for (const eid of ecs.buildingQuery(world)) if (ecs.Owner.playerId[eid] === side && !traps().includes(eid)) ecs.Health.current[eid] = 0;
    const army = Array.from({ length: 12 }, (_, i) => ctx.spawnUnit(world, 'ORLaserTank', 0, x - 40 + (i % 6) * 4, z + (i >> 1) * 4));
    battle.step(5);
    expect([traps().length, side < 14]).toEqual([4, true]);
    ctx.orders.give({ type: 'attackMove', eids: army, x: x - 10, z });
    battle.step(750);
    expect(traps().filter(eid => ecs.Health.current[eid] < ecs.Health.max[eid]).length + 4 - traps().length).toBeGreaterThan(0);
    expect(army.filter(eid => ecs.Health.current[eid] > 0 && ctx.combatSystem.targetOf(eid) < 0)).toEqual([]);
  }, 60_000);

  // The camera flew to the camp of the prisoners and showed ten seconds of black: this script forgets to lift the shroud
  it('shows what its film flies to', async () => {
    const { ctx, step } = await start('ATP1M6FR'), { ecs } = code;
    step(200);
    const prisoners = ecs.unitQuery(ctx.game.getWorld()).filter(eid => ecs.Owner.playerId[eid] >= ctx.totalPlayers && !ctx.diplomacy.isEnemy(0, ecs.Owner.playerId[eid]));
    expect(prisoners.length).toBeGreaterThan(0);
    expect(prisoners.every(eid => ctx.combatSystem.sight.hasExplored(0, ecs.Position.x[eid], ecs.Position.z[eid]))).toBe(true);
  }, 60_000);

  it('leaves the garrison of the map at its posts', async () => {
    const battle = await start('HKP1M4SA'), { ctx } = battle, { ecs } = code;
    const posts = ecs.unitQuery(ctx.game.getWorld()).filter(eid => ctx.combatSystem.holdsPost(eid)).map(eid => ({ eid, from: at(eid) }));
    battle.step(3000);
    const left = posts.filter(({ eid }) => ecs.Health.current[eid] > 0 && ctx.combatSystem.targetOf(eid) < 0);
    for (const { eid, from } of left) expect(far(at(eid), from)).toBeLessThan(30);
  }, 60_000);

  it('and who ran from a worm comes back to his post', async () => {
    const { ctx, step } = await start('HKP1M4SA'), { ecs } = code, { sandwormSystem: worms, combatSystem: combat, terrain } = ctx;
    worms.wild = false;
    const spot = Array.from({ length: 4000 }, (_, i) => ({ x: (i % 64) * 4 + 20, z: Math.floor(i / 64) * 4 + 20 }))
      .find(({ x, z }) => [-12, 0, 12].every(dx => [-12, 0, 12].every(dz => terrain.isSand(Math.floor((x + dx) / 2), Math.floor((z + dz) / 2)))))!;
    const man = code.place(ctx, 1, 'HKLightInf', spot), from = at(man);
    combat.post(man);
    worms.sendCrawler(ctx, from);
    let farthest = 0;
    for (let i = 0; i < 200; i++) { step(1); farthest = Math.max(farthest, far(at(man), from)); }
    expect(farthest).toBeGreaterThan(8);
    worms.sendAway(ctx);
    step(100); // later the troops of the player drive over him
    expect(ecs.Health.current[man]).toBeGreaterThan(0);
    expect(far(at(man), from)).toBeLessThan(8);
  }, 60_000);

  // Troopers who were sent at a barrel on the other deck walked all the way round the ship, though it was in reach from their own
  it('and men who are sent at something across a gap shoot at it from their own side', async () => {
    const { ctx, step } = await start('HHK Heighliner Mission'), { ecs } = code;
    step(50);
    const spot = { x: 234, z: 191 }, barrel = [...ecs.buildingQuery(ctx.game.getWorld())].filter(eid => /^INBarrel/.test(ctx.commands.buildingDef(eid)?.name ?? '')).sort((a, b) => far(at(a), { x: 282, z: 186 }) - far(at(b), { x: 282, z: 186 }))[0];
    const men = [0, 1, 2].map(i => code.place(ctx, 0, 'HKTrooper', { x: spot.x + i * 2, z: spot.z }));
    ctx.orders.give({ type: 'attack', eids: men, target: barrel, force: true }, 0);
    let west = Infinity;
    for (let i = 0; i < 750 && ecs.Health.current[barrel] > 0; i++) { step(1); west = Math.min(west, ...men.map(eid => at(eid).x)); }
    expect(ecs.Health.current[barrel]).toBeLessThanOrEqual(0);
    expect(west).toBeGreaterThan(spot.x - 12);
  }, 60_000);

  // An army had arrived beside the Hangar that the first mission wants destroyed, and thirty-nine men looked at it: its middle lies farther off than a soldier sees
  it('and men shoot at a large building as soon as they see its wall', async () => {
    const { ctx, step } = await start('ATStart'), { ecs } = code;
    step(50);
    const hangar = [...ecs.buildingQuery(ctx.game.getWorld())].find(eid => ctx.commands.buildingDef(eid)?.name === 'HKHanger')!, whole = ecs.Health.current[hangar];
    code.place(ctx, 0, 'ATInfantry', { x: ecs.Position.x[hangar], z: ecs.Position.z[hangar] + 16 });
    step(200);
    expect(ecs.Health.current[hangar]).toBeLessThan(whole);
  }, 60_000);

  // Scouts, engineers and generals have no value in rules.txt: taken for one point each they filled up every column
  it('and the player get only fighters as reinforcements', async () => {
    const { ctx } = await start('ORP1D5FR');
    const names = new Set(Array.from({ length: 20 }, () => code.unitsWorth(ctx, { house: 'OR', tech: 5 }, 20)).flat());
    expect([...names].filter(name => /Scout$|Engineer|General/.test(name) && name !== 'ORDustScout')).toEqual([]);
    expect(names.size).toBeGreaterThan(4);
  }, 60_000);
});

withFiles('the first mission', () => {
  // The squads that join the palace came in by the only way into the map, beside the player's yard: they hit his base after 19 seconds
  it('leaves the base alone for a hundred seconds, and then the raid comes through', async () => {
    const { ctx, step } = await start('HKStart');
    let first = 0;
    code.EventBus.on('combat:hit', ({ targetOwner, attackerOwner }) => { if (targetOwner === 0 && attackerOwner !== 0) first ||= ctx.game.getTickCount(); });
    step(9000);
    expect(first).toBeGreaterThan(2500);
  }, 90_000);
});

withFiles('what a person could not have known', () => {
  const levels = ['normal', 'hard'] as const;
  const onLevel = async (mission: string, level: typeof levels[number]) => {
    const battle = await code.startBattle(code.setupOf(code.battleOf(mission), level)), said: string[] = [];
    battle.ctx.report.say = ({ text }: { text: string }) => { said.push(text); };
    return { ...battle, said };
  };

  // A frigate fell, the eight barrels beside it went off, and the mission was over after 54 seconds
  it('a squad that is blown up on the Heighliner gets new men once, and none on Hard', async () => {
    const after = await Promise.all(levels.map(async level => {
      const { ctx, step } = await onLevel('HHK Heighliner Mission', level), { ecs } = code;
      const men = () => [...ecs.unitQuery(ctx.game.getWorld())].filter(eid => ecs.Owner.playerId[eid] === 0 && ecs.Health.current[eid] > 0);
      const blowUp = () => { for (const eid of men()) { ecs.Health.current[eid] = 0; code.EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 }); } step(2); };
      step(50);
      blowUp();
      const first = { men: men().length, decided: ctx.mission!.end.decided };
      blowUp();
      return [first, ctx.mission!.end.decided];
    }));
    expect(after).toEqual([[{ men: 6, decided: null }, 'lost'], [{ men: 0, decided: 'lost' }, 'lost']]);
  }, 60_000);

  // Seventeen men came in at the player's own door, and the first word of them was "Enemy raiders detected"
  it('raiders are told of half a minute before the script makes them, with their direction, but not on Hard', async () => {
    const heard = await Promise.all(levels.map(async level => {
      const { step, said } = await onLevel('HKP1D10OR', level);
      step(1800);
      return said.filter(text => /gather/.test(text));
    }));
    expect(heard).toEqual([['Mentat : Raiders gather in the north-west and come in 0:30.'], []]);
  }, 60_000);
});

withFiles('a mission of the story', () => {
  // Its script asks for the last unit: with nothing but a repair vehicle it could be neither won nor lost
  it('is lost a minute after the last man who can do anything', async () => {
    const { ctx, step } = await start('Atreides Heighliner Mission'), { ecs } = code, world = ctx.game.getWorld();
    step(50);
    const mender = ctx.spawnUnit(world, 'ATRepairUnit', 0, 24, 30);
    for (const eid of ecs.unitQuery(world)) {
      if (ecs.Owner.playerId[eid] !== 0 || eid === mender) continue;
      ecs.Health.current[eid] = 0;
      code.EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 });
    }
    step(1000);
    expect(ctx.mission!.end.decided).toBeNull();
    step(700);
    expect(ctx.mission!.end.decided).toBe('lost');
  }, 60_000);

  // A player who attacks begins on sand, and was told nothing but that the yard needs rock
  it('lets an MCV that finds no room drive to rock and unpack there, unless it is sent elsewhere', async () => {
    const battle = await start('HKP1M4SA'), { ctx, step } = battle;
    step(5);
    const [mcv] = named(battle, 0, 'MCV'), from = at(mcv);
    ctx.orders.give({ type: 'action', eids: [mcv] });
    step(100);
    expect(named(battle, 0, 'HKConYard')).toHaveLength(0);
    expect(far(at(mcv), from)).toBeGreaterThan(3);
    ctx.orders.give({ type: 'move', eids: [mcv], ...from });
    step(600);
    expect(named(battle, 0, 'HKConYard')).toHaveLength(0);
    ctx.orders.give({ type: 'action', eids: [mcv] });
    step(1500);
    expect(named(battle, 0, 'HKConYard')).toHaveLength(1);
  }, 60_000);

  // "Needs Harkonnen": a factory that engineers had taken made nothing
  it('lets the player train what a captured building makes', async () => {
    const { ctx, step } = await start('ATP1D12GN'), home = ctx.startPositions[0], reason = () => ctx.productionSystem.getBuildBlockReason(0, 'HKAssault', false)?.reason;
    step(2);
    expect(reason()).toBe('prereq');
    code.place(ctx, 0, 'HKFactory', { x: home.x + 40, z: home.z }, 0, 1);
    step(2);
    expect(['prereq', 'never']).not.toContain(reason());
  }, 60_000);

  // All squads of the Tleilaxu stayed at the Great Hall, where one leech had begun: it fell in 40 seconds, before anybody could be there
  it('lets the squads of a script go on past the fight of another squad', async () => {
    const battle = await start('Ordos Homeworld Defense');
    battle.step(2);
    const hall = code.ecs.buildingQuery(battle.ctx.game.getWorld()).find(eid => battle.ctx.typeRegistry.buildingTypeNames[code.ecs.BuildingType.id[eid]] === 'ORINhall')!;
    battle.step(3000);
    expect(code.ecs.Health.current[hall]).toBeGreaterThan(0);
  }, 60_000);

  // The alarm was a ring of a second on a radar that is black without an outpost
  it('points at the convoy that the player shall attack', async () => {
    const battle = await start('ORP1M1FR'), { ctx, step } = battle, { ecs } = code;
    const places: { side: number | null }[] = [];
    ctx.report.pointAt = place => { places.push(place); };
    step(3110);
    const convoy = ecs.unitQuery(ctx.game.getWorld()).filter(eid => ctx.typeRegistry.unitTypeNames[ecs.UnitType.id[eid]] === 'INYakRider');
    expect(convoy).toHaveLength(6);
    expect(places).toContainEqual(expect.objectContaining({ side: ecs.Owner.playerId[convoy[0]] }));
  }, 60_000);

  // Two missions ask for spice for the Ix, and no harvester could be sent there
  it('lets a harvester bring its load to a friend, who gets the money', async () => {
    const battle = await start('ATP1D12GN'), { ctx, step } = battle, { ecs } = code, home = ctx.startPositions[0];
    step(2);
    const ix = ctx.diplomacy.createSide();
    const refinery = code.place(ctx, ix, 'IXRefinery', { x: home.x + 40, z: home.z + 20 }, 0, 1), harvester = code.place(ctx, 0, 'Harvester', home);
    ecs.Harvester.spiceCarried[harvester] = 1;
    const send = () => code.intentOf({ world: ctx.game.getWorld(), commands: ctx.commands, player: 0, canGo: () => true, hasSpice: () => false }, [harvester], { under: refinery, ground: at(refinery) }, null);
    expect(send().cursor).not.toBe('enter');
    ctx.diplomacy.set(0, ix, 'friend');
    step(2);
    expect(send().cursor).toBe('enter');
    for (const order of send().orders) ctx.orders.give(order);
    step(1500);
    expect(ctx.harvestSystem.getSolaris(ix)).toBeGreaterThan(100);
  }, 60_000);
});

withFiles('the weather', () => {
  // A sandstorm inside a heighliner killed the last engineers, and with them the mission
  // The result praised him for 56,867 solaris there, where nothing can be earned
  it('brings storms to Arrakis, and to a spaceship neither storms nor money', async () => {
    const storms = async (mission: string) => {
      const { ctx, step } = await start(mission);
      let seen = false;
      for (let i = 0; i < 200 && !seen; i++) { step(100); seen = ctx.sandstorm.at !== null; }
      return { seen, earned: ctx.gameStats.creditsEarned[0] };
    };
    expect((await storms('ATStart')).seen).toBe(true);
    expect(await storms('Ordos Heighliner Mission')).toEqual({ seen: false, earned: 0 });
  }, 90_000);
});

withFiles('a guard of the map', () => {
  // An assault tank stood still for four minutes until four snipers, who shoot farther than he may leave his post, had shot him dead
  it('goes for whoever shoots at him from afar, and comes back to his post', async () => {
    const { ctx, step } = await start('ATENDMission'), { ecs } = code;
    step(5);
    const guards = ['HKAssault', 'HKTrooper', 'HKTrooper'].map((name, i) => code.place(ctx, 14, name, { x: 30, z: 140 + i * 3 })), posts = guards.map(at);
    for (const eid of guards) ctx.combatSystem.post(eid);
    const snipers = [0, 1, 2].map(i => code.place(ctx, 0, 'ATSniper', { x: 56, z: 140 + i * 2 }));
    ctx.commands.execute({ type: 'attack', eids: snipers, target: guards[0] });
    step(1500);
    expect(snipers.filter(eid => ecs.Health.current[eid] > 0).length).toBeLessThan(snipers.length);
    step(1500);
    guards.forEach((eid, i) => { if (ecs.Health.current[eid] > 0) expect(far(at(eid), posts[i])).toBeLessThan(6); });
  }, 60_000);
});

withFiles('squads of a mission script', () => {
  // The script orders them before they exist. Their post was then taken for the corner of the
  // map, and in the Ordos heighliner five squads marched there, over the player's landing place
  it('stay around the place where they were made', async () => {
    const { ctx, step } = await start('Ordos Heighliner Mission'), { ecs } = code;
    step(5);
    const squads = ecs.unitQuery(ctx.game.getWorld()).filter(eid => ecs.Health.current[eid] > 0 && ecs.Owner.playerId[eid] > 1 && ecs.Owner.playerId[eid] < 7);
    const posts = squads.map(eid => ({ eid, from: at(eid) }));
    expect(posts.length).toBeGreaterThan(10);
    step(750);
    for (const { eid, from } of posts) expect(far(at(eid), from)).toBeLessThan(30);
  }, 60_000);

  // One of two men at a post of the lesson ran from a worm into the enemy's base, and the lesson waited for ever
  it('stay at their posts when a worm comes', async () => {
    const { ctx, step } = await start('ATTutorial'), { ecs } = code;
    step(5);
    const posts = ecs.unitQuery(ctx.game.getWorld()).filter(eid => ecs.Health.current[eid] > 0 && ecs.Owner.playerId[eid] >= ctx.totalPlayers && ecs.Owner.playerId[eid] < 14)
      .map(eid => ({ eid, from: at(eid) }));
    expect(posts.length).toBeGreaterThan(5);
    for (let i = 0; i < 6; i++) {
      for (const { from } of posts) ctx.sandwormSystem.sendCrawler(ctx, from);
      step(250);
    }
    for (const { eid, from } of posts) {
      expect(ecs.Health.current[eid]).toBeGreaterThan(0);
      expect(far(at(eid), from)).toBeLessThan(16); // thirty worms at once push them about a little
    }
  }, 60_000);

  // `ModelTick() == v4 + 2000` with a v4 that waits for the player to find the crates: three raids came at once after 80 seconds
  it('send no raid whose clock nobody has started', async () => {
    const { ctx, step } = await start('ORP2D8GN'), { ecs } = code;
    step(2050);
    expect(ecs.unitQuery(ctx.game.getWorld()).filter(eid => ecs.Owner.playerId[eid] > 1 && ecs.Owner.playerId[eid] < 14)).toHaveLength(0);
  }, 60_000);

  // Without a picture everything counted as seen, and a mission went another way than on the screen
  it('know what the player has explored, and no more', async () => {
    const { ctx, step } = await start('ATP1M6FR');
    step(50);
    const { sight } = ctx.combatSystem, home = ctx.startPositions[0], theirs = ctx.startPositions[1];
    expect(sight.hasExplored(0, home.x, home.z)).toBe(true);
    expect(sight.hasExplored(0, theirs.x, theirs.z)).toBe(false);
    sight.explore(0, theirs.x, theirs.z, 20);
    expect(sight.hasExplored(0, theirs.x, theirs.z)).toBe(true);
    sight.forget(0, theirs.x, theirs.z, 24);
    expect(sight.hasExplored(0, theirs.x, theirs.z)).toBe(false);
  }, 60_000);
});

withFiles('the lesson', () => {
  // Nothing could pack a yard up, so the lesson ended at its third step
  it('lets the construction yard pack up, drive away and unpack', async () => {
    const battle = await start('ATTutorial'), { ctx, step } = battle;
    step(30);
    const [yard] = named(battle, 0, 'ATConYard'), from = at(yard), beacon = code.scriptPoint(ctx, 2);
    ctx.orders.give({ type: 'pack', eids: [yard] });
    step(1);
    const [mcv] = named(battle, 0, 'MCV');
    ctx.orders.give({ type: 'move', eids: [mcv], ...beacon });
    step(1000);
    expect(named(battle, 0, 'ATConYard')).toEqual([]);
    expect(far(at(mcv), from)).toBeGreaterThan(20);
    ctx.orders.give({ type: 'action', eids: [mcv] });
    step(2);
    expect(named(battle, 0, 'ATConYard')).toHaveLength(1);
  }, 60_000);

  // Whoever lost all his soldiers at the ramp lost barracks and yard after them, and the lesson asked for soldiers for ever
  it('lets the raiders wait until somebody who has lost his soldiers has new ones', async () => {
    const { ctx, step } = await start('ATTutorial'), { ecs } = code;
    step(5);
    const room = new code.Classroom(ctx), defend = code.LESSON_STEPS.find(({ id }) => id === 'defend')!, ramp = { x: 12, z: 162 };
    const fall = (eids: number[]) => { for (const eid of eids) { ecs.Health.current[eid] = 0; code.EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 }); } };
    const men = () => room.units(0, 'ATInfantry'), pass = (seconds: number) => { for (let i = 0; i < seconds * 5; i++) { step(5); defend.now(room); } };
    const recruit = () => { for (let i = 0; i < 10; i++) code.place(ctx, 0, 'ATInfantry', ramp); };
    code.place(ctx, 0, 'ATBarracks', { x: 24, z: 196 });
    recruit();
    defend.begin!(room);
    pass(5);
    fall(men());
    pass(60);
    expect(room.units(room.raiders)).toHaveLength(5);
    expect(Math.max(...room.units(room.raiders).map(eid => ecs.Position.z[eid]))).toBeLessThan(140);
    expect(defend.now(room).press).toEqual({ build: 'ATInfantry' });
    recruit();
    pass(120);
    expect(defend.done(room)).toBe(true);
  }, 60_000);

  // The original's lines went by the clock: "drag to select" was gone before the pupil had done it
  it('asks for a thing until it is done, and only then for the next', async () => {
    const { ctx, step } = await start('ATTutorial'), { ecs } = code, teacher = ctx.mission!.teacher!;
    let task: unknown = null;
    ctx.report.setTask = now => { task = now && { ...now }; };
    const until = (id: string) => { for (let i = 0; i < 1500 && !(teacher.id === id && teacher.asks); i++) step(1); };
    until('look');
    ctx.scene.getCameraTarget = () => code.scriptPoint(ctx, 2);
    until('repair');
    step(10);
    const asked = task;
    expect(asked).toMatchObject({ step: 2, done: false });
    step(3000);
    expect(task).toEqual(asked);
    const hurt = ecs.buildingQuery(ctx.game.getWorld()).filter(eid => ecs.Owner.playerId[eid] === 0 && ecs.Health.current[eid] < ecs.Health.max[eid]);
    ctx.orders.give({ type: 'repair', eids: hurt });
    until('harvester');
    expect(teacher.id).toBe('harvester');
  }, 60_000);

  // With the barracks where the lesson wanted it there was no room for the refinery that it asked for next, and no way on
  it('has room for its second building beside the first one, wherever the yard stands by the beacon', async () => {
    for (const [x, z] of [[18, 205], [22, 205], [14, 196]]) {
      const { ctx, step } = await start('ATTutorial');
      step(3);
      code.destroyAll(ctx, 0);
      step(2);
      code.place(ctx, 0, 'ATConYard', { x, z });
      step(200);
      const room = new code.Classroom(ctx), [first, second] = code.LESSON_STEPS.map(({ id }) => id).filter(id => id === 'refinery' || id === 'barracks')
        .map(id => (id === 'refinery' ? 'ATRefinery' : 'ATBarracks'));
      code.place(ctx, 0, first, room.siteFor(first)!);
      step(200);
      expect(room.siteFor(second)).not.toBeNull();
    }
  }, 60_000);

  // The player was sent to a beacon in the dark
  it('shows the ground around a beacon', async () => {
    const battle = await start('ATTutorial'), { ctx, step } = battle, { sight } = ctx.combatSystem, teacher = ctx.mission!.teacher!;
    const beacon = code.scriptPoint(ctx, 2);
    step(5);
    sight.forget(0, beacon.x, beacon.z, 30);
    for (let i = 0; i < 4000 && !(teacher.id === 'pack' && teacher.asks); i++) {
      if (teacher.asks && teacher.id === 'look') ctx.scene.getCameraTarget = () => beacon;
      if (teacher.asks && teacher.id === 'repair') ctx.orders.give({ type: 'repair', eids: named(battle, 0, 'ATSmWindtrap') });
      if (teacher.asks && teacher.id === 'harvester') ctx.orders.give({ type: 'move', eids: named(battle, 0, 'Harvester'), x: 96, z: 156 });
      step(1);
    }
    expect(teacher.id).toBe('pack');
    expect(sight.hasExplored(0, beacon.x, beacon.z)).toBe(true);
  }, 60_000);

  // A new bike on its way to the gathering point brought "Now press A" back while the others shot at the yard, men who fought
  // were told to wait for orders, and of ten things to destroy there were nineteen in the end
  it('sees in its last task who is at work, and has never more to destroy than before', async () => {
    const battle = await start('ATTutorial'), { ctx, step } = battle, { ecs } = code, teacher = ctx.mission!.teacher!, goal = code.scriptPoint(ctx, 8);
    let task = null as { text: string; count: [number, number, string?] | null; done: boolean } | null;
    ctx.report.setTask = now => { task = now && { ...now }; };
    step(3);
    Object.assign(teacher, { step: code.LESSON_STEPS.findIndex(({ id }) => id === 'base') - 1, phase: 'praise', until: 0 });
    for (let i = 0; i < 1500 && !(teacher.id === 'base' && teacher.asks); i++) step(1);
    expect(task!.text).toMatch(/^Your last task/);
    // It stood on a man of his, then on a bike of the player's own, under "click under the arrow"
    const isOnHisHouse = () => { const [arrow] = ctx.report.places; return [...ecs.buildingQuery(ctx.game.getWorld())].some(eid => ecs.Owner.playerId[eid] !== 0 && at(eid).x === arrow?.x && at(eid).z === arrow.z); };
    step(10);
    expect(isOnHisHouse()).toBe(true);
    for (let i = 0; i < 12; i++) code.place(ctx, 0, 'ATTrike', { x: goal.x + 30, z: goal.z + 30 });
    const bikes = named(battle, 0, 'ATTrike'), barracks = code.place(ctx, 0, 'ATBarracks', { x: 18, z: 205 });
    ctx.orders.give({ type: 'rally', eids: [barracks], x: 30, z: 190 });
    step(5);
    ctx.orders.give({ type: 'attackMove', eids: bikes, ...goal });
    step(5);
    const whileAtWork = new Set<string>(), left: number[] = [];
    for (let i = 0; i < 6000 && task && !(task as { done: boolean }).done; i++) {
      // One walks out of the barracks, and one is sent somewhere else
      if (i === 60) ctx.commands.sendToRally(code.place(ctx, 0, 'ATInfantry', { x: 20, z: 200 }), barracks);
      if (i === 120) ctx.orders.give({ type: 'move', eids: [code.place(ctx, 0, 'ATInfantry', { x: 20, z: 200 })], x: 30, z: 196 });
      step(1);
      if (ctx.game.getTickCount() % 5 !== 1 || !task || (task as { done: boolean }).done) continue;
      const { text, count } = task as { text: string; count: [number, number] | null };
      if (count) expect(isOnHisHouse()).toBe(true);
      const alive = bikes.filter(eid => ecs.Health.current[eid] > 0);
      if (alive.filter(eid => ctx.combatSystem.targetOf(eid) >= 0).length > alive.length * 0.6) whileAtWork.add(text);
      left.push(count ? 1000 * (count[1] - count[0]) : Number(/(\d+) m[ae]n/.exec(text)![1]));
    }
    expect([...whileAtWork].filter(text => /wait for orders|press A/.test(text))).toEqual([]);
    expect(whileAtWork.size).toBeGreaterThan(0);
    expect(left[0]).toBe(4000);
    expect(left.at(-1)).toBeLessThan(1000);
    expect(left.filter((n, i) => i > 0 && n > left[i - 1])).toEqual([]);
  }, 60_000);

  // The wall across the pass belongs to a side of the script, and only the player could sell
  it('opens the wall that a script sells', async () => {
    const battle = await start('ATStart'), { ctx, step } = battle, { ecs } = code;
    step(30);
    const walls = () => Array.from({ length: 12 }, (_, i) => named(battle, i + 2, 'ATWall')).flat();
    for (let i = 0; i < 3; i++) code.place(ctx, 2, 'ATWall', { x: 200 + i * 4, z: 100 });
    const before = walls();
    expect(before.length).toBeGreaterThanOrEqual(3);
    for (const wall of before) ctx.sellBuilding(wall);
    expect(walls()).toEqual([]);
    expect(before.every(wall => ecs.Health.current[wall] <= 0)).toBe(true);
  }, 60_000);

  // At the pace of the other battles five trikes needed over an hour for the base that ends the lesson
  it('lets a few trikes fell a base', async () => {
    const { ctx } = await start('ATTutorial'), { arsenal } = ctx.combatSystem;
    expect(arsenal.loadouts[arsenal.indexOf('HKRefinery')].pace).toBe(1);
    const other = await start('ATStart');
    expect(other.ctx.combatSystem.arsenal.loadouts[arsenal.indexOf('HKRefinery')].pace).toBeLessThan(0.1);
  }, 60_000);
});

withFiles('a turret', () => {
  // Eleven men burned before one Flame-Turret, and the player read what reaches farther when most of them were dead
  it('is told of when the first men come near it, once, and only if the player has an answer that they are not', async () => {
    const near = async (men: string, others: string[]) => {
      const { ctx, step } = await start('ATTutorial'), said: string[] = [];
      step(3);
      const foe = ctx.diplomacy.createSide(), man = code.place(ctx, 0, men, { x: 20, z: 200 }), turret = { type: 'HKFlameTurret', owner: foe, x: at(man).x + 24, z: at(man).z };
      ctx.diplomacy.set(0, foe, 'enemy');
      for (const name of others) code.place(ctx, 0, name, { x: 20, z: 210 });
      const report = new code.LossReport({ ...ctx, remembered: { all: () => [turret] }, selectionPanel: { feed: { tell: ({ text }: { text: string }) => said.push(text) } } } as never);
      for (let i = 0; i < 3; i++) report.watchTurrets();
      return said;
    };
    expect(await near('ATInfantry', ['ATMongoose'])).toEqual(['Flame-Turret ahead: send Mongooses first, they reach farther']);
    expect(await near('ATMongoose', [])).toEqual([]);
    expect(await near('ATInfantry', [])).toEqual([]);
  }, 60_000);
});

withFiles('a loss', () => {
  // Thirty men fell among the splats of the player's own catapults, and he read of poisoned ground and looked for an enemy
  it('in Inkvine that burns is the fault of whoever threw it, and the men of his own side fear it only then', async () => {
    const { ctx, step } = await start('ATTutorial'), said: string[] = [];
    step(3);
    const fall = (type: 'inkvine' | 'burning', ownerPlayerId: number): string => {
      const groundSplats = [{ x: 100, z: 100, type, ticksLeft: 500, ownerPlayerId }];
      new code.LossReport({ ...ctx, groundSplats, selectionPanel: { feed: { tell: ({ text }: { text: string }) => said.push(text) } } } as never).fell('ATInfantry', -1, { x: 101, z: 100 });
      return said.at(-1)!.split(',')[0];
    };
    expect(fall('burning', 0)).toBe('Infantry lost in your own burning Inkvine');
    expect(fall('burning', 1)).toBe('Infantry lost on poisoned ground');
    expect(fall('inkvine', 1)).toBe('Infantry lost on poisoned ground');
    expect(fall('inkvine', 0)).toBe('Infantry lost in an explosion'); // it does nothing to his own men: something else blew up, and nobody fired it
  }, 60_000);
});

/** Two sides of their own, far from everybody else, and a third that is no enemy of either */
async function duel() {
  const battle = await start('ATENDMission'), { ctx } = battle;
  const [ours, theirs, third] = [1, 2, 3].map(() => ctx.diplomacy.createSide());
  ctx.diplomacy.set(ours, theirs, 'enemy');
  ctx.diplomacy.set(theirs, ours, 'enemy');
  const sides = { ours, theirs, third };
  return { ...battle, ...sides, put: (type: string, side: keyof typeof sides, tiles: number) => code.place(ctx, sides[side], type, { x: 30 + tiles * 2, z: 140 }) };
}

withFiles('a side', () => {
  it('fires at its enemies and leaves friends and bystanders alone', async () => {
    const { ctx, put, step, ours, third } = await duel(), { Health } = code.ecs;
    const tank = put('HKAssault', 'ours', 0), bystander = put('ATInfantry', 'third', 3);
    step(200);
    expect(Health.current[bystander]).toBe(Health.max[bystander]);
    ctx.combatSystem.attack(tank, bystander);
    step(200);
    expect(Health.current[bystander]).toBe(Health.max[bystander]);
    ctx.combatSystem.attack(tank, bystander, true);
    step(200);
    expect(Health.current[bystander]).toBeLessThan(Health.max[bystander]);
    ctx.diplomacy.set(ours, third, 'enemy');
    put('HKLightInf', 'ours', -6);
    const other = put('ATInfantry', 'third', -9);
    step(400);
    expect(Health.current[other]).toBeLessThan(Health.max[other]);
  }, 60_000);

  // Sides had eight bits for what they see: from the ninth on they saw everything
  it('sees only what is near, also when it is the twelfth', async () => {
    const { ctx, put, step, ours } = await duel();
    const scout = put('ATInfantry', 'ours', 0);
    step(20);
    const { sight } = ctx.combatSystem, { x, z } = at(scout);
    expect(sight.sees(ours, x, z)).toBe(true);
    expect(sight.sees(ours, x + 200, z)).toBe(false);
    code.ecs.Owner.playerId[scout] = 12;
    step(20);
    expect(sight.sees(12, x, z)).toBe(true);
    expect(sight.sees(12, x + 200, z)).toBe(false);
    expect(sight.sees(ours, x, z)).toBe(false);
  }, 60_000);

  // Nobody tells them to set up, so their mortars and Kindjals fired with the pistol only. Who has just arrived goes on with it, as in the original
  it('of a mission sets up its big guns by itself', async () => {
    const { ctx, put, step } = await duel(), { Health } = code.ecs;
    const guard = put('ATKindjal', 'ours', 0);
    step(170);
    const fresh = put('ATKindjal', 'ours', 1), tank = put('HKAssault', 'theirs', 9);
    ctx.combatSystem.setSuppressed(tank, true);
    Health.current[tank] = Health.max[tank] = 1e6;
    step(100);
    expect([guard, fresh].map(eid => ctx.combatSystem.isDeployed(eid))).toEqual([true, false]);
    expect(Health.current[tank]).toBeLessThan(1e6);
    ctx.commands.execute({ type: 'move', eids: [guard], x: at(guard).x, z: at(guard).z + 24 });
    step(60);
    expect(ctx.combatSystem.isDeployed(guard)).toBe(false);
  }, 60_000);

  it('follows a friend at a click, and attacks a bystander only when forced', async () => {
    const { ctx, put, step, ours, third } = await duel();
    const man = put('ATInfantry', 'ours', 0), other = put('ATInfantry', 'third', 4), foe = put('ATInfantry', 'theirs', 40);
    step(1);
    const field = { world: ctx.game.getWorld(), commands: ctx.commands, player: ours, canGo: () => true, hasSpice: () => false };
    const click = (under: number, force = false) => code.intentOf(field, [man], { under, ground: at(under), force }, null).orders.map(order => ({ type: order.type, force: 'force' in order && order.force === true }));
    expect(click(foe)).toEqual([{ type: 'attack', force: false }]);
    expect(click(other)).toEqual([{ type: 'escort', force: false }]);
    ctx.diplomacy.set(ours, third, 'friend');
    expect(click(other)).toEqual([{ type: 'escort', force: false }]);
    expect(click(other, true)).toEqual([{ type: 'attack', force: true }]);
  }, 60_000);

  // The ghola who must not die went on to the enemy's base after he had been called back
  it('turns round at once when it is called to a friend', async () => {
    const { ctx, put, step } = await duel();
    const friend = put('ATInfantry', 'ours', 0), man = put('ATInfantry', 'ours', 2);
    step(1);
    ctx.commands.execute({ type: 'move', eids: [man], x: at(man).x + 120, z: at(man).z });
    step(100);
    const away = far(at(man), at(friend));
    ctx.commands.execute({ type: 'escort', eids: [man], target: friend });
    step(50);
    expect(far(at(man), at(friend))).toBeLessThan(away - 3);
  }, 60_000);

  // Five of six saboteurs climbed into the APC after they had been sent to blow up the construction yard
  it('does not climb aboard when it is sent onto a building instead', async () => {
    const { ctx, put, step } = await duel();
    const man = put('ORSaboteur', 'ours', 0), apc = put('ORAPC', 'ours', 12), yard = put('HKConYard', 'theirs', 30);
    step(1);
    ctx.commands.execute({ type: 'enter', eids: [man], target: apc });
    step(25);
    ctx.commands.execute({ type: 'enter', eids: [man], target: yard });
    step(400);
    expect(ctx.specials.passengers.get(apc) ?? []).toEqual([]);
  }, 60_000);

  // In the Ordos heighliner, which is lost without its two engineers, one of them spent himself on a barrel
  it('has engineers who take what the rules name, also from somebody who is no enemy', async () => {
    const { ctx, put, step } = await duel();
    const engineer = put('OREngineer', 'ours', 0);
    const barrel = put('INBarrel1', 'theirs', 10), yard = put('HKConYard', 'theirs', 20), house = put('ATBarracks', 'third', 40);
    step(1);
    expect([barrel, yard, house].map(target => code.canWorkOn(ctx, engineer, target))).toEqual([false, true, true]);
  }, 60_000);
});
