import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');
const HAS_GAME = existsSync(resolve(root, 'extracted'));
type Code = typeof import('../../tools/battle/income');

/** Each call gives a game of its own: the rules' code is loaded anew. */
async function loadGame(): Promise<Code> {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  return loadBattleCode(resolve(root, 'tools/battle/income.ts'));
}

const setup = { map: 'M22', players: [{ prefix: 'AT', difficulty: 'normal' as const }], seed: 3, start: 'empty' as const, credits: 0 };

let games: Code[];
beforeAll(async () => { games = await Promise.all([loadGame(), loadGame()]); }, 60_000);

describe.skipIf(!HAS_GAME)('a sandstorm', () => {
  it('spares units that it does not touch', async () => {
    const [a] = games;
    const ctx = await a.createBattle(root, setup);
    const [storm, far] = ctx.mapMetadata!.spiceFields.map(p => ({ x: p.x * 2, z: p.z * 2 }))
      .sort((p, q) => p.x - q.x).filter((_p, i, all) => i === 0 || i === all.length - 1);
    const tank = ctx.spawnUnit(ctx.game.getWorld(), 'ATMongoose', 1, far.x, far.z);
    Object.assign(ctx.sandstorm, { wait: 9000, storm: { ...storm, heading: 0, ticksLeft: 500, touched: new Set() } });
    for (let i = 0; i < 500; i++) a.step(ctx);
    expect(ctx.sandstorm.at).toBeNull();
    expect(a.Health.current[tank]).toBe(a.Health.max[tank]);
  }, 60_000);
});

describe.skipIf(!HAS_GAME)('a new tank', () => {
  const at = (code: Code, eid: number) => ({ x: code.Position.x[eid], z: code.Position.z[eid] });
  const far = (p: { x: number; z: number }, q: { x: number; z: number }) => Math.hypot(p.x - q.x, p.z - q.z);

  it.each([false, true])('leaves the factory by its door and goes to its gathering point (starport: %s)', async withStarport => {
    const [a] = games;
    const ctx = await a.createBattle(root, { ...setup, credits: 10000 });
    a.placeBase(ctx, 1, 1, false);
    if (withStarport) a.place(ctx, 'ATStarport');
    const factory = a.place(ctx, 'ATFactory'), rally = { x: at(a, factory).x, z: at(a, factory).z - 40 };
    ctx.orders.give({ type: 'rally', eids: [factory], ...rally }, 1);
    ctx.orders.give({ type: 'build', name: 'ATMongoose' }, 1);
    for (let i = 0; i < 2000 && a.units(ctx, 'ATMongoose').length === 0; i++) a.step(ctx);
    const [tank] = a.units(ctx, 'ATMongoose');
    expect(far(at(a, tank), at(a, factory))).toBeLessThan(20);
    for (let i = 0; i < 650; i++) a.step(ctx);
    expect(far(at(a, tank), rally)).toBeLessThan(6);
  }, 60_000);

  it('comes from the starport when it was bought there', async () => {
    const [a] = games;
    const ctx = await a.createBattle(root, { ...setup, credits: 10000 });
    a.placeBase(ctx, 1, 1, false);
    a.place(ctx, 'ATFactory');
    const port = a.place(ctx, 'ATStarport');
    a.step(ctx);
    for (let i = 0; i < 3; i++) ctx.orders.give({ type: 'starport', name: 'ATMongoose' }, 1);
    for (let i = 0; i < 2700 && a.units(ctx, 'ATMongoose').length < 3; i++) a.step(ctx);
    const tanks = a.units(ctx, 'ATMongoose');
    expect(tanks).toHaveLength(3);
    for (const tank of tanks) expect(far(at(a, tank), at(a, port))).toBeLessThan(24);
  }, 60_000);
});

describe.skipIf(!HAS_GAME)('harvesters', () => {
  it('stay where the player sends them, and harvest again when sent to spice', async () => {
    const [a] = games;
    const ctx = await a.createBattle(root, setup);
    a.placeBase(ctx, 1, 1, false);
    for (let i = 0; i < 700; i++) a.step(ctx);
    const [harvester] = a.units(ctx, 'Harvester'), { gate } = ctx.harvestSystem.refineries.all[0];
    ctx.commands.execute({ type: 'move', eids: [harvester], x: gate.x + 10, z: gate.z + 16 });
    for (let i = 0; i < 1500; i++) a.step(ctx);
    const [there] = a.harvesters(ctx);
    expect(Math.hypot(there.x - gate.x - 10, there.z - gate.z - 16)).toBeLessThan(6);
    for (let i = 0; i < 500; i++) a.step(ctx);
    expect(a.harvesters(ctx)[0]).toEqual(there);
    ctx.commands.execute({ type: 'move', eids: [harvester], x: 113, z: 61 });
    for (let i = 0; i < 1500 && ctx.harvestSystem.getSolaris(1) === 0; i++) a.step(ctx);
    expect(ctx.harvestSystem.getSolaris(1)).toBeGreaterThan(0);
  }, 60_000);

  it('stay by the refinery while they are badly hurt, and go out again when they are mended', async () => {
    const [a] = games;
    const ctx = await a.createBattle(root, setup);
    a.placeBase(ctx, 1, 1, false);
    while (a.harvesters(ctx)[0].state !== a.HarvesterState.Harvesting) a.step(ctx);
    const [harvester] = a.units(ctx, 'Harvester'), { gate } = ctx.harvestSystem.refineries.all[0], share = () => a.Health.current[harvester] / a.Health.max[harvester];
    a.Health.current[harvester] = a.Health.max[harvester] * 0.3;
    for (let i = 0; i < 1000; i++) a.step(ctx);
    expect(Math.hypot(a.Position.x[harvester] - gate.x, a.Position.z[harvester] - gate.z)).toBeLessThan(30);
    expect(share()).toBeGreaterThan(0.35);
    for (let i = 0; i < 4000 && a.harvesters(ctx)[0].state !== a.HarvesterState.Harvesting; i++) a.step(ctx);
    expect(a.harvesters(ctx)[0].state).toBe(a.HarvesterState.Harvesting);
    expect(share()).toBeGreaterThanOrEqual(0.8);
  }, 60_000);

  it('go on being mended when a carryall that came for them had reserved a pad', async () => {
    const [a] = games;
    const ctx = await a.createBattle(root, setup);
    a.placeBase(ctx, 1, 1, false);
    while (a.harvesters(ctx)[0].state !== a.HarvesterState.Harvesting) a.step(ctx);
    const [harvester] = a.units(ctx, 'Harvester'), share = () => a.Health.current[harvester] / a.Health.max[harvester], { gate } = ctx.harvestSystem.refineries.all[0];
    a.Health.current[harvester] = a.Health.max[harvester] * 0.3;
    while (a.harvesters(ctx)[0].state !== a.HarvesterState.Mending) a.step(ctx);
    a.Position.x[harvester] = gate.x; a.Position.z[harvester] = gate.z;
    a.Harvester.spiceCarried[harvester] = 1;
    ctx.harvestSystem.landing(harvester);
    for (let i = 0; i < 1000; i++) a.step(ctx);
    expect(share()).toBeGreaterThan(0.35);
  }, 60_000);

  it('leave the spice beside an enemy base alone, unless they are sent there', async () => {
    const [a] = games;
    const ctx = await a.createBattle(root, setup);
    a.placeBase(ctx, 1, 1, false);
    while (a.harvesters(ctx)[0].state !== a.HarvesterState.Harvesting) a.step(ctx);
    const [harvester] = a.units(ctx, 'Harvester'), field = { ...a.harvesters(ctx)[0] };
    const enemy = ctx.spawnBuilding(ctx.game.getWorld(), 'HKBarracks', 0, field.x + 10, field.z + 10);
    const nearest = (steps: number) => {
      let least = Infinity;
      for (let i = 0; i < steps; i++) {
        a.step(ctx);
        if (a.harvesters(ctx)[0].state !== a.HarvesterState.Harvesting) continue;
        least = Math.min(least, Math.hypot(a.Position.x[harvester] - a.Position.x[enemy], a.Position.z[harvester] - a.Position.z[enemy]));
      }
      return least;
    };
    while (a.harvesters(ctx)[0].state !== a.HarvesterState.Unloading) a.step(ctx);
    expect(nearest(3000)).toBeGreaterThan(36);
    ctx.orders.give({ type: 'move', eids: [harvester], x: field.x, z: field.z }, 1);
    expect(nearest(2500)).toBeLessThan(30);
  }, 60_000);

  it('leave the hook of a carryall that is shot down, and go on harvesting', async () => {
    const [a] = games;
    const ctx = await a.createBattle(root, setup);
    a.placeBase(ctx, 1, 1, true);
    while (a.harvesters(ctx)[0].state !== a.HarvesterState.Carried || a.harvesters(ctx)[0].y < 4) a.step(ctx);
    const carryall = a.units(ctx, 'Carryall')[0];
    a.Health.current[carryall] = 0;
    a.EventBus.emit('unit:died', { entityId: carryall, killerEntity: -1 });
    a.step(ctx);
    expect(a.harvesters(ctx)[0].y).toBeLessThan(4);
    for (let i = 0; i < 4000 && ctx.harvestSystem.getSolaris(1) === 0; i++) a.step(ctx);
    expect(ctx.harvestSystem.getSolaris(1)).toBeGreaterThan(0);
  }, 60_000);

  it('come down beside the yard when their last refinery falls while they hang over it', async () => {
    const [a] = games;
    const ctx = await a.createBattle(root, setup);
    a.placeBase(ctx, 1, 1, true);
    const yard = a.place(ctx, 'ATConYard'), hangs = () => a.harvesters(ctx)[0].state === a.HarvesterState.Carried;
    while (!hangs() || a.harvesters(ctx)[0].y < 4) a.step(ctx);
    const [harvester] = a.units(ctx, 'Harvester'), [carryall] = a.units(ctx, 'Carryall'), [refinery] = a.buildings(ctx, 'ATRefinery');
    a.Health.current[refinery] = 0;
    a.EventBus.emit('unit:died', { entityId: refinery, killerEntity: -1 });
    for (const eid of [harvester, carryall]) { a.Position.x[eid] = a.Position.x[yard]; a.Position.z[eid] = a.Position.z[yard]; }
    a.Harvester.spiceCarried[harvester] = 5;
    for (let i = 0; i < 500 && hangs(); i++) a.step(ctx);
    expect(hangs()).toBe(false);
  }, 60_000);

  it('are not set down among enemy soldiers that their side sees', async () => {
    const [a] = games;
    const ctx = await a.createBattle(root, setup);
    a.placeBase(ctx, 1, 1, true);
    const hangs = () => a.harvesters(ctx)[0].state === a.HarvesterState.Carried;
    while (!hangs() || a.harvesters(ctx)[0].y < 4 || a.Harvester.spiceCarried[a.units(ctx, 'Harvester')[0]] > 0) a.step(ctx);
    const [harvester] = a.units(ctx, 'Harvester'), field = ctx.harvestSystem.landing(harvester).at;
    const soldiers = Array.from({ length: 10 }, (_, i) => ctx.spawnUnit(ctx.game.getWorld(), 'HKLightInf', 0, field.x + (i % 5 - 2) * 4, field.z + (i < 5 ? 6 : -6)));
    for (let i = 0; i < 1500 && hangs(); i++) a.step(ctx);
    const near = soldiers.filter(eid => Math.hypot(a.Position.x[eid] - a.Position.x[harvester], a.Position.z[eid] - a.Position.z[harvester]) < 16);
    expect([hangs(), near.length]).toEqual([false, 0]);
  }, 60_000);

  it('leave a field that enemy soldiers hold before they are shot at, and work there again when these have gone', async () => {
    const [a] = games;
    const ctx = await a.createBattle(root, setup);
    a.placeBase(ctx, 1, 1, false);
    while (a.harvesters(ctx)[0].state !== a.HarvesterState.Harvesting) a.step(ctx);
    const [harvester] = a.units(ctx, 'Harvester'), field = { ...a.harvesters(ctx)[0] };
    const soldiers = [-4, 0, 4].map(z => ctx.spawnUnit(ctx.game.getWorld(), 'HKLightInf', 0, field.x + 24, field.z + z));
    for (const eid of soldiers) ctx.combatSystem.setSuppressed(eid, true);
    const distance = () => Math.hypot(a.Position.x[harvester] - field.x - 24, a.Position.z[harvester] - field.z);
    ctx.combatSystem.sight.reveal(1, field.x + 24, field.z, 12, 1500);
    for (let i = 0; i < 400; i++) a.step(ctx);
    let least = Infinity;
    for (let i = 0; i < 1100; i++) { a.step(ctx); if (a.harvesters(ctx)[0].state === a.HarvesterState.Harvesting) least = Math.min(least, distance()); }
    expect(least).toBeGreaterThan(30);
    for (const eid of soldiers) { a.Health.current[eid] = 0; a.EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 }); }
    for (let i = 0; i < 6000 && least > 30; i++) { a.step(ctx); if (a.harvesters(ctx)[0].state === a.HarvesterState.Harvesting) least = Math.min(least, distance()); }
    expect(least).toBeLessThan(30);
  }, 60_000);

  it('wait for their field while soldiers only pass by it, and do not go to one across the map', async () => {
    const [a] = games;
    const ctx = await a.createBattle(root, { ...setup, map: 'M29' });
    a.placeBase(ctx, 1, 1, true);
    while (a.harvesters(ctx)[0].state !== a.HarvesterState.Harvesting) a.step(ctx);
    const field = { ...a.harvesters(ctx)[0] }, { spice } = ctx.harvestSystem, far = 90 * 2;
    const away = (p: { x: number; z: number }) => Math.hypot(p.x - field.x, p.z - field.z);
    for (let tz = 0; tz < ctx.terrain.getMapHeight(); tz++) for (let tx = 0; tx < ctx.terrain.getMapWidth(); tx++) {
      const off = away({ x: tx * 2, z: tz * 2 });
      if (off > 24 && off < far) spice.take(tx, tz, spice.at(tx, tz));
    }
    for (let patch = 0; patch < spice.patches; patch++) {
      const middle = spice.middleOf(patch), at = middle && { x: middle.tx * 2, z: middle.tz * 2 };
      if (at && away(at) > far) ctx.combatSystem.sight.reveal(1, at.x, at.z, 8, 50);
    }
    const soldiers = [-4, 0, 4].map(z => ctx.spawnUnit(ctx.game.getWorld(), 'HKLightInf', 0, field.x + 24, field.z + z));
    for (const eid of soldiers) ctx.combatSystem.setSuppressed(eid, true);
    ctx.combatSystem.sight.reveal(1, field.x + 24, field.z, 12, 200);
    for (let i = 0; i < 250; i++) a.step(ctx);
    for (const eid of soldiers) { a.Health.current[eid] = 0; a.EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 }); }
    let most = 0, wasAway = false, isBack = false;
    for (let i = 0; i < 2500 && !isBack; i++) {
      a.step(ctx);
      const [harvester] = a.harvesters(ctx);
      most = Math.max(most, away(harvester));
      wasAway ||= away(harvester) > 16;
      isBack = wasAway && harvester.state === a.HarvesterState.Harvesting && away(harvester) < 30;
    }
    expect({ isBack, wentFar: most > 0.8 * far }).toEqual({ isBack: true, wentFar: false });
  }, 60_000);

  it('bring their load to another refinery when an enemy takes theirs', async () => {
    const [a] = games;
    const ctx = await a.createBattle(root, setup);
    a.placeBase(ctx, 1, 2, false);
    while (a.harvesters(ctx)[0].state !== a.HarvesterState.Returning) a.step(ctx);
    const home = a.harvesters(ctx)[0].home;
    const taken = ctx.harvestSystem.refineries.all.find(r => r.x === home.x && r.z === home.z)!;
    a.Owner.playerId[taken.eid] = 0;
    for (let i = 0; i < 3000 && ctx.harvestSystem.getSolaris(1) === 0; i++) a.step(ctx);
    expect(ctx.harvestSystem.getSolaris(1)).toBeGreaterThan(0);
  }, 60_000);
});

// An engineer took a refinery in the middle of a base, and five harvesters crossed the whole map to unload there
describe.skipIf(!HAS_GAME)('a refinery taken in the middle of an enemy base', () => {
  it('is left alone by the harvesters of its new owner while he has another', async () => {
    const [a] = games;
    const ctx = await a.createBattle(root, { map: 'M29', seed: 3, players: [{ prefix: 'AT', difficulty: 'normal' }, { prefix: 'HK', difficulty: 'normal' }] });
    const [taken] = a.buildings(ctx, 'HKRefinery'), [own] = a.buildings(ctx, 'ATRefinery');
    const full = a.units(ctx, 'Harvester').find(eid => a.Owner.playerId[eid] === 1)!;
    a.Owner.playerId[taken] = 1;
    a.Position.x[full] = a.Position.x[taken];
    a.Position.z[full] = a.Position.z[taken] - 50;
    a.Harvester.spiceCarried[full] = a.Harvester.maxCapacity[full];
    for (let i = 0; i < 50; i++) a.step(ctx);
    expect(ctx.harvestSystem.boundFor(full)).toMatchObject({ eid: own });
  }, 60_000);
});
