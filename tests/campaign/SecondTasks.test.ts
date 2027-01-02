/** The second task of a battle for a territory: it is in the list from the start, and ends as the script says. */
import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadBattleCode, root } from '../../tools/battle/bundle.mjs';
import { secondTaskOf } from '../../src/campaign/goals/SecondTasks';
import { isStory } from '../../src/campaign/SingleMission';

let code: typeof import('../../tools/missions/code/testing');
beforeAll(async () => { code = await loadBattleCode(resolve(root, 'tools/missions/code/testing.ts')); }, 60_000);

async function start(mission: string) {
  const { ctx, step } = await code.startBattle(code.setupOf(code.battleOf(mission))), { Health, Owner, Position, buildingQuery, unitQuery } = code.ecs, { goals, end } = ctx.mission!;
  const script = ctx.missionScriptRunner!, world = ctx.game.getWorld();
  const names = (eid: number) => ctx.typeRegistry.unitTypeNames[code.ecs.UnitType.id[eid]];
  return {
    ctx, step, goals, end, script, Health, Position, names,
    things: (query: 'units' | 'buildings', side: number) => [...(query === 'units' ? unitQuery : buildingQuery)(world)].filter(eid => Owner.playerId[eid] === side && Health.current[eid] > 0),
    fall: (eid: number) => { Health.current[eid] = 0; code.EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 }); },
    put: (eid: number, x: number, z: number) => { Position.x[eid] = x; Position.z[eid] = z; },
    /** Without that of the enemy's base */
    marks: () => goals.marks.filter(({ goal }) => goal !== 'enemy'),
    task: () => goals.lines.filter(({ worth }) => worth === 'second').map(({ text, state }) => `${state}: ${text}`),
  };
}

describe('the second tasks', () => {
  // Thanks for a success came from the script alone, and the player had never heard of the task
  it('are written down for every territory whose script asks for one', () => {
    const folder = resolve(root, 'decompiled_missions');
    const asking = readdirSync(folder).filter(file => readFileSync(resolve(folder, file), 'utf8').includes('MissionOutcome')).map(file => file.replace('.txt', '')).filter(name => !isStory(name));
    // There the Fremen help by themselves: the script calls it done at the start and never asks again
    expect(asking.filter(name => !secondTaskOf(name))).toEqual(['ORP3D5FR']);
    for (const name of asking) expect((secondTaskOf(name)?.text ?? '').split(' ').length, name).toBeLessThan(9);
  });
});

describe.skipIf(!existsSync(resolve(root, 'extracted/MISSIONS0001')))('a second task', () => {
  it('goes on from step to step, and can be lost after all', async () => {
    const { ctx, step, marks, end, script, Position, things, put, fall, task } = await start('ATP1M9GN');
    step(30);
    const man = script.objectIn(ctx, 21);
    expect(task()).toEqual(['open: Rescue the commander: send somebody to him']);
    expect(marks()).toMatchObject([{ target: man, label: 'Commander', aside: false }]);
    const [helper] = things('units', 0);
    put(helper, Position.x[man] + 4, Position.z[man]);
    step(30);
    expect(task()).toEqual(['done: Rescue the commander: send somebody to him', 'open: Bring the commander to your base']);
    const yard = code.place(ctx, 0, 'ATConYard', ctx.startPositions[0]);
    put(man, Position.x[yard] + 8, Position.z[yard]);
    step(50);
    expect(end.objectiveMet).toBe(true);
    expect(task()).toContain('done: Bring the commander to your base');
    expect(task()).toContain('open: Keep the commander alive');
    fall(man);
    step(50);
    expect(task()).toEqual(['missed: Rescue the commander']);
    expect(marks()).toEqual([]);
  }, 60_000);

  // A nameless arrow stayed where the convoy had come in
  it('marks the stolen harvester wherever it drives, and then the bomb in it', async () => {
    const { ctx, step, goals, marks, script, Position, things, fall, task } = await start('HKP2M12SM');
    step(5600);
    const fake = script.objectIn(ctx, 3), from = Position.x[fake] + Position.z[fake];
    expect(marks()).toMatchObject([{ target: fake, label: 'Stolen harvester' }]);
    step(400);
    expect(Math.abs(Position.x[fake] + Position.z[fake] - from)).toBeGreaterThan(10);
    for (const guard of things('units', script.variable(7) as number)) fall(guard);
    step(30);
    expect(task()).toEqual(['done: Bring back the stolen harvester']);
    step(1500);
    expect(goals.lines.map(({ worth }) => worth)).toContain('danger');
    expect(marks()).toMatchObject([{ target: script.objectIn(ctx, 3), label: 'Bomb' }]);
  }, 60_000);

  // The warning was for whoever had men far outside: for everybody else the bomb stood in the base by then
  it.each(['ATP2D11SM', 'HKP2D12SM'])('warns of a bomb on a gift while there is time to shoot it: %s', async mission => {
    const { ctx, step, goals, marks, script, Position, things } = await start(mission), said: string[] = [];
    ctx.report.say = ({ key }) => { said.push(key); };
    for (let i = 0; i < 15; i++) code.place(ctx, 0, 'HKLightInf', ctx.startPositions[0]);
    while (script.objectIn(ctx, 5) < 0 && ctx.game.getTickCount() < 4000) step(1);
    step(260);
    const gift = script.objectIn(ctx, 5), far = (eid: number): number => Math.hypot(Position.x[eid] - Position.x[gift], Position.z[eid] - Position.z[gift]);
    expect(said).toEqual(['a', 'b', 'd', 'e'].map(letter => mission + letter));
    expect(goals.lines.map(({ worth }) => worth)).toContain('danger');
    expect(marks()).toMatchObject([{ target: gift, label: 'Bomb' }]);
    // The bomb reaches twenty
    expect(Math.min(...things('buildings', 0).map(far))).toBeGreaterThan(100);
  }, 60_000);

  it('to protect somebody is open until the last moment, and the result says so', async () => {
    const { ctx, step, goals, end, task } = await start('ATP1M1FR');
    step(30);
    expect(task()).toEqual(['open: Protect the Fremen camp']);
    end.win(ctx, 1);
    step(2);
    expect(goals.lines.map(({ worth, state }) => `${worth} ${state}`)).toEqual(['main done', 'second done']);
  }, 60_000);

  it('to protect somebody is missed when he falls', async () => {
    const { step, script, things, fall, task } = await start('ATP1M1FR');
    step(30);
    const camp = script.variable(1) as number;
    // Men come out of what falls
    for (const query of ['buildings', 'units'] as const) for (const eid of things(query, camp)) fall(eid);
    step(50);
    expect(task()).toEqual(['missed: Protect the Fremen camp']);
  }, 60_000);

  // His escort fell first, he turned into a beast, and nobody could kill "him" any more
  it('is to kill the envoy, also after he has changed', async () => {
    const { ctx, step, marks, script, things, fall, names, task } = await start('ATP3M5TL');
    step(6100);
    for (const guard of things('units', script.variable(21) as number)) fall(guard);
    step(30);
    const beast = script.objectIn(ctx, 6);
    expect(names(beast)).toBe('TLContaminator');
    expect(marks().map(({ target }) => target)).toEqual([beast]);
    fall(beast);
    step(50);
    expect(task()).toEqual(['done: Kill the Tleilaxu envoy']);
  }, 60_000);

  // They took the spice and never built anything: only a barracks or a factory counted as a maker
  it('of the Ixians can be done: they build for the spice', async () => {
    const { ctx, step, goals, script } = await start('ORP2M14IX');
    step(200);
    for (let i = 0; i < 12 && script.variable(6) === 0; i++) { ctx.harvestSystem.addSolaris(script.variable(0) as number, 3000); step(500); }
    step(30);
    // "0 of 5" stood there after the first loads, and "5 of 5" when they still wanted more
    const line = goals.lines.find(({ worth }) => worth === 'second');
    expect(line?.text).toMatch(/Infiltrator [2-5] of 5$/);
    expect(line?.count).toMatch(/^\d+ of 3000$/);
  }, 60_000);

  it('of the Ixian convoy comes also to a base that is larger than the script expects', async () => {
    const { ctx, step, things, script } = await start('ORP2D15IX'), { x, z } = ctx.startPositions[0];
    while (things('buildings', 0).length < 9) code.place(ctx, 0, 'ORSmWindtrap', { x, z });
    step(60);
    expect(script.objectIn(ctx, 2)).toBeGreaterThan(0);
  }, 60_000);
});
