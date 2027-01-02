import { beforeAll, describe, expect, it } from 'vitest';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..'), T = 2, MINUTE = 1500;
let code: typeof import('../../tools/battle/steady');
beforeAll(async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  code = await loadBattleCode(resolve(root, 'tools/battle/steady.ts'));
}, 60_000);

type Ctx = Awaited<ReturnType<typeof code.createBattle>>;
const own = (ctx: Ctx, query: (world: any) => ArrayLike<number>, owner: number) =>
  Array.from(query(ctx.game.getWorld())).filter(eid => code.ecs.Owner.playerId[eid] === owner && code.ecs.Health.current[eid] > 0);
const mindOf = (ctx: Ctx) => (ctx.aiPlayers[0] as any).mind;
const play = (ctx: Ctx, steps: number, each: () => void = () => {}) => { for (let i = 0; i < steps; i++) { each(); code.step(ctx); } };
/** They are there, and nothing happens to them. */
const last = (eids: number[]) => () => { for (const eid of eids) code.ecs.Health.current[eid] = code.ecs.Health.max[eid]; };
const spawn = (ctx: Ctx, type: string, owner: number, x: number, z: number) => ctx.spawnUnit(ctx.game.getWorld(), type, owner, x, z);

describe('A computer player whose base is attacked', () => {
  it.each(['easy', 'normal', 'hard'] as const)('sends a few to the base of the attacker, on %s', async difficulty => {
    const ctx = await code.createBattle(root, { map: 'M15', seed: 5, person: 'AT', players: [{ prefix: 'HK', difficulty }] });
    play(ctx, 2 * MINUTE);
    const mind = mindOf(ctx), { home } = mind.army;
    const army = Array.from({ length: 10 }, (_, i) => spawn(ctx, 'ATMinotaurus', 0, home.x + 40 + (i % 5) * 6, home.z + 24 + Math.floor(i / 5) * 6));
    for (let i = 0; i < 6; i++) spawn(ctx, 'HKBuzzsaw', 1, home.x - 10 - i * 4, home.z - 12);
    const sent: number[] = [];
    ctx.aiPlayers[0].onNote = note => { if (note.text.startsWith('strikes back')) sent.push(note.units!); };
    play(ctx, 750, last(army));
    expect(sent[0]).toBeGreaterThanOrEqual(3);
    expect(mind.army.squads.some((squad: any) => squad.sort === 'counter') || sent.length > 0).toBe(true);
  }, 120_000);

  it('keeps a few men by its yard from then on', async () => {
    const ctx = await code.createBattle(root, { map: 'M15', seed: 5, person: 'AT', players: [{ prefix: 'HK', difficulty: 'easy' }] });
    play(ctx, 200);
    const mind = mindOf(ctx), { Position, Health } = code.ecs, [yard] = mind.roster.buildings.filter((b: any) => b.kind.name === 'HKConYard');
    for (const b of mind.roster.buildings.filter((b: any) => b.kind.armed)) Health.current[b.eid] = 0;
    ctx.productionSystem.startProduction = () => false;
    for (let i = 0; i < 8; i++) spawn(ctx, 'HKLightInf', 1, yard.x + 30 + i * 2, yard.z + 30);
    code.EventBus.emit('combat:hit', { entityId: yard.eid, x: yard.x, z: yard.z, damage: 1, targetOwner: 1, attackerOwner: 0, attackerEntity: -1 } as any);
    play(ctx, MINUTE);
    const near = mind.roster.fighters.filter((eid: number) => Math.hypot(Position.x[eid] - yard.x, Position.z[eid] - yard.z) < 10 * T);
    expect(near.length).toBeGreaterThanOrEqual(2);
  }, 120_000);

  it('goes for an engineer who comes alone', async () => {
    const ctx = await code.createBattle(root, { map: 'M15', seed: 5, person: 'AT', players: [{ prefix: 'HK', difficulty: 'easy' }] });
    play(ctx, 200);
    const mind = mindOf(ctx), { AttackTarget, Health } = code.ecs, [yard] = mind.roster.buildings.filter((b: any) => b.kind.name === 'HKConYard');
    const men = [0, 1, 2].map(i => spawn(ctx, 'HKLightInf', 1, yard.x + 10 + i * 2, yard.z + 14)), engineer = spawn(ctx, 'ATEngineer', 0, yard.x + 10, yard.z + 24);
    let chased = false;
    play(ctx, 150, () => { last([engineer])(); chased ||= men.some(eid => AttackTarget.active[eid] === 1 && AttackTarget.entityId[eid] === engineer); });
    expect(Health.current[engineer]).toBeGreaterThan(0);
    expect(chased).toBe(true);
  }, 120_000);
});

describe('Raiders', () => {
  it('leave a building alone that they can hardly scratch and go for the harvester behind it; who is badly hit drives home', async () => {
    const ctx = await code.createBattle(root, { map: 'M15', seed: 5, person: 'AT', players: [{ prefix: 'HK', difficulty: 'easy' }] });
    play(ctx, 200);
    const mind = mindOf(ctx), { AttackTarget, Health, Position } = code.ecs, { army } = mind, way = army.ways.to(army.enemyPlace()), place = way[Math.floor(way.length / 2)], world = ctx.game.getWorld();
    const refinery = ctx.spawnBuilding(world, 'ATRefinery', 0, place.x, place.z), around = (x: number, z: number) => { const { nav } = ctx.movement, tile = nav.nearestOpen(1, place.x + x, place.z + z); return [nav.xOf(tile), nav.zOf(tile)] as const; };
    const saws = [0, 1, 2, 3, 4].map(i => spawn(ctx, 'HKBuzzsaw', 1, ...around(-12 + i * 5, 24))), harvester = spawn(ctx, 'Harvester', 0, ...around(0, -34));
    Health.current[saws[0]] = Health.max[saws[0]] * 0.25;
    const far = () => Math.hypot(Position.x[saws[0]] - army.home.x, Position.z[saws[0]] - army.home.z), before = far();
    play(ctx, 24, last([harvester]));
    army.strikeAt(saws, { x: place.x, z: place.z, eid: refinery }, 'counter');
    const aims = new Set<number>();
    play(ctx, 500, () => { last([harvester, refinery, ...saws.slice(1)])(); for (const eid of saws.slice(1)) if (ctx.game.getTickCount() > 260 && AttackTarget.active[eid] === 1) aims.add(AttackTarget.entityId[eid]); });
    expect([...aims]).toEqual([harvester]);
    expect(far()).toBeLessThan(before - 10 * T);
  }, 120_000);
});

describe('An MCV of a computer player', () => {
  it('does not drive to a place where it sees enemies', async () => {
    const ctx = await code.createBattle(root, { map: 'M15', seed: 5, person: 'AT', players: [{ prefix: 'HK', difficulty: 'hard' }] });
    play(ctx, 200);
    const mind = mindOf(ctx), { MoveTarget } = code.ecs, { home } = mind.army, place = { x: home.x + 90, z: home.z + 60 };
    const mcv = spawn(ctx, 'MCV', 1, home.x + 20, home.z + 20), tanks = [0, 1, 2].map(i => spawn(ctx, 'ATMinotaurus', 0, place.x + i * 6, place.z)), scout = spawn(ctx, 'HKScout', 1, place.x - 12, place.z - 6);
    Object.assign(mind.settlers, { places: [place], looked: ctx.game.getTickCount() });
    let wentThere = false;
    play(ctx, 400, () => { last([...tanks, scout])(); wentThere ||= ctx.game.getTickCount() > 260 && MoveTarget.active[mcv] === 1 && Math.hypot(MoveTarget.x[mcv] - place.x, MoveTarget.z[mcv] - place.z) < 10 * T; });
    expect(wentThere).toBe(false);
  }, 120_000);

  it('turns away from enemies who come into its way, also when others stand at home', async () => {
    const ctx = await code.createBattle(root, { map: 'M15', seed: 5, person: 'AT', players: [{ prefix: 'HK', difficulty: 'hard' }] });
    play(ctx, 200);
    const mind = mindOf(ctx), { Position } = code.ecs, { home, ways } = mind.army, [place, there] = [0.5, 0.9].map(share => { const way = ways.to(mind.army.enemyPlace()); return way[Math.floor(way.length * share)]; });
    const mcv = spawn(ctx, 'MCV', 1, place.x, place.z), dx = (there.x - place.x) / Math.hypot(there.x - place.x, there.z - place.z), dz = (there.z - place.z) / Math.hypot(there.x - place.x, there.z - place.z);
    const tanks = [14, 17].map(tiles => spawn(ctx, 'ATMinotaurus', 0, place.x + dx * tiles * T, place.z + dz * tiles * T)), siege = spawn(ctx, 'ATMinotaurus', 0, home.x + 16, home.z + 20), still = [...tanks, siege].map(eid => [eid, Position.x[eid], Position.z[eid]]);
    Object.assign(mind.settlers, { places: [there], looked: ctx.game.getTickCount() });
    mind.settlers.journeys.set(mcv, { to: there, since: ctx.game.getTickCount() });
    ctx.movement.orderMove([mcv], there.x, there.z);
    const gap = () => Math.min(...tanks.map(eid => Math.hypot(Position.x[eid] - Position.x[mcv], Position.z[eid] - Position.z[mcv]))) / T;
    let nearest = Infinity;
    play(ctx, 500, () => { last([mcv, ...tanks, siege])(); nearest = Math.min(nearest, gap()); for (const [eid, x, z] of still) { Position.x[eid] = x; Position.z[eid] = z; } });
    expect(nearest).toBeGreaterThan(9);
    expect(gap()).toBeGreaterThan(14);
  }, 120_000);
});

describe('A computer player who has lost his yard and nearly everything', () => {
  async function ruined() {
    const ctx = await code.createBattle(root, { map: 'M15', seed: 5, person: 'AT', players: [{ prefix: 'OR', difficulty: 'normal' }] });
    play(ctx, 200);
    const mind = mindOf(ctx), { Health } = code.ecs, [barracks] = mind.roster.buildings.filter((b: any) => b.kind.name === 'ORBarracks');
    for (const b of mind.roster.buildings) if (b !== barracks) { Health.current[b.eid] = 0; code.EventBus.emit('unit:died', { entityId: b.eid, killerEntity: -1, isEnd: true }); }
    for (let i = 0; i < 20; i++) spawn(ctx, 'ATMinotaurus', 0, 60 + (i % 5) * 8, 300 + Math.floor(i / 5) * 8);
    ctx.harvestSystem.spendSolaris(1, ctx.harvestSystem.getSolaris(1));
    const gaveUp: number[] = [];
    code.EventBus.on('player:surrendered', ({ owner }) => gaveUp.push(owner));
    play(ctx, 2 * MINUTE);
    return { gaveUp, left: own(ctx, code.ecs.buildingQuery, 1).length + own(ctx, code.ecs.unitQuery, 1).length };
  }

  it('makes a last charge and gives up a minute later: nobody has to look for his last building', async () => {
    expect(await ruined()).toEqual({ gaveUp: [1], left: 0 });
  }, 120_000);

  it('gives up at once when he can make nothing any more and nobody is left to fight, whatever his harvesters are worth', async () => {
    const ctx = await code.createBattle(root, { map: 'M15', seed: 5, person: 'AT', players: [{ prefix: 'OR', difficulty: 'easy' }] });
    play(ctx, 200);
    const mind = mindOf(ctx), { Health } = code.ecs, { home } = mind.army;
    const lose = (eid: number) => { Health.current[eid] = 0; code.EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 }); };
    ctx.spawnBuilding(ctx.game.getWorld(), 'ORHanger', 1, home.x + 40, home.z);
    for (let i = 0; i < 4; i++) spawn(ctx, 'Harvester', 1, home.x - 20 - i * 6, home.z - 20);
    for (const b of mind.roster.buildings) lose(b.eid);
    play(ctx, 24);
    for (const eid of mind.roster.fighters) lose(eid); // men who got out of the ruins too
    const gaveUp: number[] = [];
    code.EventBus.on('player:surrendered', ({ owner }) => gaveUp.push(owner));
    play(ctx, 100);
    expect(gaveUp).toEqual([1]);
  }, 120_000);

  // "Harkonnen gives up", and then for up to 87 seconds nothing: his walls blew up one by one
  it('is gone ten seconds after he has given up, however many walls he has', async () => {
    const ctx = await code.createBattle(root, { map: 'M15', seed: 5, person: 'AT', players: [{ prefix: 'OR', difficulty: 'easy' }] });
    play(ctx, 200);
    const mind = mindOf(ctx), { home } = mind.army;
    for (let i = 0; i < 80; i++) ctx.spawnBuilding(ctx.game.getWorld(), 'ORWall', 1, home.x - 40 + (i % 20) * 2, home.z + 40 + Math.floor(i / 20) * 4);
    (mind.surrender as unknown as { hasGivenUp: boolean }).hasGivenUp = true;
    play(ctx, 250);
    expect(own(ctx, code.ecs.buildingQuery, 1).length + own(ctx, code.ecs.unitQuery, 1).length).toBe(0);
  }, 120_000);
});
