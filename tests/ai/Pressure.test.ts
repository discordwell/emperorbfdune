import { beforeAll, expect } from 'vitest';
import { describe, it } from '../withGame';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..'), T = 2, MINUTE = 1500;
let code: typeof import('../../tools/battle/steady');
beforeAll(async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  code = await loadBattleCode(resolve(root, 'tools/battle/steady.ts'));
}, 60_000);

const livingOf = (query: (world: any) => ArrayLike<number>, ctx: any, owner: number) => {
  const { Health, Owner } = code.ecs;
  return Array.from(query(ctx.game.getWorld())).filter(eid => Owner.playerId[eid] === owner && Health.current[eid] > 0);
};

describe('The first attack of a computer player', () => {
  it.each([['normal', 12, 6, 4.5, 7.5, 1], ['easy', 8, 5, 0, 6, 60004]] as const)('on %s reaches the base of a person who stays at home', async (difficulty, orders, least, from, to, seed) => {
    const ctx = await code.createBattle(root, { map: 'M15', seed, person: 'AT', players: [{ prefix: 'OR', difficulty }] });
    const person = new code.SteadyPlayer(ctx, 'AT', orders, Infinity, 2), { Position, unitQuery, buildingQuery } = code.ecs, came = new Set<number>();
    while (ctx.game.getTickCount() < to * MINUTE) {
      person.act();
      code.step(ctx);
      const step = ctx.game.getTickCount();
      if (step % 25 !== 0 || step < from * MINUTE) continue;
      const base = livingOf(buildingQuery, ctx, 0), { roster } = (ctx.aiPlayers[0] as any).mind;
      for (const eid of livingOf(unitQuery, ctx, 1)) {
        if (roster.fighters.includes(eid) && base.some(b => Math.hypot(Position.x[b] - Position.x[eid], Position.z[b] - Position.z[eid]) < 20 * T)) came.add(eid);
      }
    }
    expect(came.size).toBeGreaterThanOrEqual(least);
  }, 120_000);
});

it.each(['easy', 'normal'] as const)('on %s the first raid and the first attack come at another time and to another place in every battle', async difficulty => {
  const raids: string[] = [], waves: string[] = [];
  for (const seed of [1, 2, 3, 54]) {
    const ctx = await code.createBattle(root, { map: 'M15', seed, person: 'HK', players: [{ prefix: 'AT', difficulty }] }), person = new code.SteadyPlayer(ctx, 'HK', 12, Infinity, 2), first: Record<string, string> = {};
    ctx.aiPlayers[0].onNote = note => { if (note.kind === 'raid' || note.kind === 'attack') first[note.kind] ??= `${(ctx.game.getTickCount() / MINUTE).toFixed(1)} ${note.text.split(' at ').pop()}`; };
    while (ctx.game.getTickCount() < 7 * MINUTE && !(first.raid && first.attack)) { person.act(); code.step(ctx); }
    raids.push(first.raid); waves.push(first.attack);
  }
  for (const list of [raids, waves]) for (const part of [0, 1]) expect(new Set(list.map(text => text.split(' ')[part])).size, list.join(' | ')).toBeGreaterThan(1);
}, 240_000);

describe('A computer player whose base is attacked', () => {
  /** Six minutes into a battle on Normal enemy tanks that cannot be destroyed stand in its base. */
  async function attacked(money: number, tanks: number, dx = 24, dz = 16) {
    const ctx = await code.createBattle(root, { map: 'M15', seed: 5, person: 'HK', players: [{ prefix: 'AT', difficulty: 'normal' }] });
    for (let i = 0; i < 6 * MINUTE; i++) code.step(ctx);
    const { mind } = ctx.aiPlayers[0] as any, { home } = mind.army, { Health } = code.ecs;
    ctx.harvestSystem.update = () => {};
    ctx.harvestSystem.spendSolaris(1, ctx.harvestSystem.getSolaris(1));
    ctx.harvestSystem.addSolaris(1, money);
    const enemies = Array.from({ length: tanks }, (_, i) => ctx.spawnUnit(ctx.game.getWorld(), 'HKAssault', 0, home.x + dx + (i % 3) * 6, home.z + dz + Math.floor(i / 3) * 6));
    const play = (steps: number) => { for (let i = 0; i < steps; i++) { for (const eid of enemies) Health.current[eid] = Health.max[eid]; code.step(ctx); } };
    return { ctx, mind, enemies, play };
  }

  it('spends also the money that it had left lying', async () => {
    const { ctx, play } = await attacked(4000, 3);
    play(2 * MINUTE);
    expect(ctx.harvestSystem.getSolaris(1)).toBeLessThan(3500);
  }, 120_000);

  it('spends it already when the enemy army stands before the base', async () => {
    const { ctx, mind, enemies, play } = await attacked(4000, 6, 92, 48), { home } = mind.army;
    for (const eid of mind.roster.fighters.slice(8)) code.ecs.Health.current[eid] = 0; // it has use for more
    enemies.push(ctx.spawnUnit(ctx.game.getWorld(), 'ATScout', 1, home.x + 80, home.z + 44)); // who sees them, and lives
    play(750);
    expect(mind.army.inDanger).toBe(false);
    expect(ctx.harvestSystem.getSolaris(1)).toBeLessThan(4000); // on Normal he trains for 2,000 a minute at most
  }, 120_000);

  it('puts no new building among the enemies', async () => {
    const { ctx, enemies, play } = await attacked(0, 6), { Position } = code.ecs;
    play(50);
    for (const type of ['ATBarracks', 'ATFactory', 'ATRefinery', 'ATRefineryDock', 'ATSmWindtrap']) {
      const site = ctx.aiPlayers[0].getNextBuildingPlacement(type, ctx.gameRules.buildings.get(type)!);
      if (site) expect(Math.min(...enemies.map(eid => Math.hypot(Position.x[eid] - site.x, Position.z[eid] - site.z)))).toBeGreaterThan(14 * T);
    }
  }, 120_000);

  it('goes on building beside harmless vehicles that are parked there', async () => {
    const { ctx, play } = await attacked(20000, 0), { Position } = code.ecs, { nav } = ctx.movement, before = new Set(livingOf(code.ecs.buildingQuery, ctx, 1));
    const yard = [...before].find(eid => ctx.typeRegistry.buildingTypeNames[code.ecs.BuildingType.id[eid]] === 'ATConYard')!;
    for (let i = 0; i < 12; i++) {
      const tile = nav.nearestOpen(1, Position.x[yard] + Math.cos(i * 2.4) * (14 + i * 2.5), Position.z[yard] + Math.sin(i * 2.4) * (14 + i * 2.5));
      const parked = ctx.spawnUnit(ctx.game.getWorld(), 'MCV', 0, nav.xOf(tile), nav.zOf(tile));
      code.ecs.Health.max[parked] = code.ecs.Health.current[parked] = 1e8;
    }
    play(3 * MINUTE);
    expect(livingOf(code.ecs.buildingQuery, ctx, 1).filter(eid => !before.has(eid)).length).toBeGreaterThanOrEqual(5);
  }, 120_000);

  it('gathers its last men at the yard, instead of sending one after the other against an enemy at the edge of the base', async () => {
    const { ctx, mind, play } = await attacked(0, 12, 40, 22), { Position, Health } = code.ecs, { home } = mind.army, world = ctx.game.getWorld();
    mind.army.skill.giveUp = 0; // else they leave this base to the enemy and gather at the second
    for (const eid of [...mind.roster.fighters]) { Health.current[eid] = 0; code.EventBus.emit('unit:died', { entityId: eid, killerEntity: -1, silent: true }); }
    play(100);
    const around = Array.from({ length: 24 }, (_, i) => ({ x: home.x + Math.cos(i * Math.PI / 12) * 32 * T, z: home.z + Math.sin(i * Math.PI / 12) * 32 * T }))
      .filter(p => p.x > 0 && p.z > 0 && mind.ways.costTo(p) < 80 && !ctx.movement.isBlocked(p.x, p.z) && Math.hypot(p.x - home.x - 46, p.z - home.z - 31) > 30 * T);
    const men = [0, 1, 2, 3].map(i => around[Math.floor(i * around.length / 4)]).map(p => ctx.spawnUnit(world, 'ATInfantry', 1, p.x, p.z));
    play(320); // the way home
    const places = men.filter(eid => mind.roster.owns(eid)).map(eid => Math.hypot(Position.x[eid] - home.x, Position.z[eid] - home.z) / T);
    // One of them may meet the enemy on his way
    expect(places.filter(far => far < 17).length).toBeGreaterThan(2);
  }, 120_000);
});

it('on Hard the groups that wait go home when one of their wave is beaten', async () => {
  const ctx = await code.createBattle(root, { map: 'M15', seed: 5, person: 'HK', players: [{ prefix: 'AT', difficulty: 'hard' }] });
  for (let i = 0; i < 100; i++) code.step(ctx);
  const { army } = (ctx.aiPlayers[0] as any).mind, { Health } = code.ecs, { home } = army, world = ctx.game.getWorld();
  const group = (z: number) => Array.from({ length: 5 }, (_, i) => ctx.spawnUnit(world, 'ATMongoose', 1, home.x + i * 6, home.z + z));
  const first = group(40), second = group(60), goal = { x: ctx.terrain.getMapWidth(), z: ctx.terrain.getMapHeight() };
  army.send('attack', first, army.ways.to(goal), goal, 0, 'front', ctx.game.getTickCount());
  army.send('attack', second, army.ways.to(goal), goal, 0, 'left', ctx.game.getTickCount());
  for (let i = 0; i < 50; i++) code.step(ctx);
  for (const eid of first) { Health.current[eid] = 0; code.EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 }); }
  for (let i = 0; i < 50; i++) code.step(ctx);
  expect(army.squads.find((squad: any) => squad.units.includes(second[0]))?.stage ?? 'retreat').toBe('retreat');
}, 120_000);
