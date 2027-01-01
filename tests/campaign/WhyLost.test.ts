/** A battle that is lost says what lost it, and time that runs out is seen running out. */
import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadBattleCode, root } from '../../tools/battle/bundle.mjs';
import type { BattleResult } from '../../src/campaign/Battle';

let code: typeof import('../../tools/missions/code/testing');
beforeAll(async () => { code = await loadBattleCode(resolve(root, 'tools/missions/code/testing.ts')); }, 60_000);

async function play(mission: string, difficulty?: Parameters<typeof code.setupOf>[1]) {
  const { ctx, step } = await code.startBattle(code.setupOf(code.battleOf(mission), difficulty)), { ecs } = code;
  const clocks: (string | null)[] = [], said: string[] = [], results: BattleResult[] = [];
  ctx.report.setClock = text => { clocks.push(text); };
  ctx.report.say = ({ key, text }) => { said.push(`${key}: ${text}`); };
  const hear = (result: BattleResult) => results.push(result);
  code.EventBus.on('campaign:battle-over', hear);
  step(5);
  const fall = (query: number[], pick: (name: string) => boolean = () => true) => {
    const { unitTypeNames } = ctx.typeRegistry;
    for (const eid of [...query]) {
      if (ecs.Owner.playerId[eid] !== 0 || ecs.Health.current[eid] <= 0 || !pick(unitTypeNames[ecs.UnitType.id[eid]] ?? '')) continue;
      ecs.Health.current[eid] = 0;
      code.EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 });
    }
  };
  return {
    ctx, step, clocks, said, results,
    buildingsFall: () => fall(ecs.buildingQuery(ctx.game.getWorld())),
    unitsFall: (pick?: (name: string) => boolean) => fall(ecs.unitQuery(ctx.game.getWorld()), pick),
  };
}

describe.skipIf(!existsSync(resolve(root, 'extracted/MISSIONS0001')))('a lost battle', () => {
  // A single leech, hidden in its walls, ate up the Great Hall while the clock promised six more minutes
  it('warns while what everything depends on is being destroyed', async () => {
    const { ctx, step, said } = await play('Ordos Homeworld Defense'), { ecs } = code;
    step(5100); // At 5000 the script makes it whole, until then nobody could help it
    const hall = ecs.buildingQuery(ctx.game.getWorld()).find(eid => ctx.typeRegistry.buildingTypeNames[ecs.BuildingType.id[eid]] === 'ORINhall')!;
    step(30);
    const before = said.filter(line => line.startsWith('Vital')).length;
    ecs.Health.current[hall] *= 0.4;
    step(30);
    const warnings = said.filter(line => line.startsWith('Vital')).slice(before);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/[34]\d% is left/);
  }, 60_000);

  // Two men and a mortar left beside the oxygen plant shot it to pieces while the engineers were on their way to take it
  it('has no idle men shoot at the plant that must be taken', async () => {
    const { ctx, step } = await play('Ordos Heighliner Mission'), { ecs } = code;
    step(30);
    const plant = ecs.buildingQuery(ctx.game.getWorld()).find(eid => ctx.typeRegistry.buildingTypeNames[ecs.BuildingType.id[eid]] === 'HLINOxygen')!;
    const at = { x: ecs.Position.x[plant], z: ecs.Position.z[plant] + 14 }, men = [0, 1, 2].map(() => code.place(ctx, 0, 'ORAATrooper', at));
    for (let i = 0; i < 16; i++) { for (const eid of men) ecs.Health.current[eid] = ecs.Health.max[eid]; step(25); }
    expect(men.every(eid => Math.hypot(ecs.Position.x[eid] - at.x, ecs.Position.z[eid] - at.z) < 40)).toBe(true);
    expect(ecs.Health.current[plant]).toBe(ecs.Health.max[plant]);
  }, 60_000);

  // "Defeat, objective missed" came while twenty-eight men were on their way to the enemy, and nobody knew why
  it('says that the last building fell', async () => {
    const { step, said, results, buildingsFall } = await play('ATP1D7FR');
    buildingsFall();
    step(130);
    expect(results).toHaveLength(1);
    expect(results[0].why).toContain('last building');
    expect(said.some(line => line.startsWith('WhyLost') && line.includes('last building'))).toBe(true);
  }, 60_000);

  it('says what its script ended it for', async () => {
    const { step, results, unitsFall } = await play('Atreides Heighliner Mission');
    unitsFall();
    step(130);
    expect(results[0].why).toBe('Your last unit has fallen.');
  }, 60_000);

  // The script marks the line as said before it ends the battle, and after that its condition did not hold any more
  it('says it also when the script has changed its own marks since', async () => {
    const { step, results, unitsFall } = await play('Ordos Heighliner Mission');
    step(1100);
    unitsFall(name => name === 'OREngineer');
    step(130);
    expect(results[0].why).toMatch(/Engineer: lost/);
  }, 60_000);

  // The last battle ends after sixty-seven minutes, which only its script knew
  it('shows the time that its script gives it', async () => {
    const { ctx, step, clocks } = await play('ATENDMission');
    expect(clocks.filter(Boolean)).toEqual([]);
    Object.assign(ctx.game, { tickCount: 92_500 }); // the next step is 92,501, and the script sees one less
    step(1);
    expect(clocks.at(-1)).toBe('Defeat in 5:00');
  }, 60_000);

  // A bare "17:53" stood at the top. It was cut to five minutes, came to nothing, and the battle was lost in one blow
  it('has said what its clock counts down to, and says it again when the clock is set anew', async () => {
    const { ctx, step, clocks, said } = await play('Ordos Homeworld Defense'), { ecs } = code;
    step(900);
    expect(clocks.at(-1)).toMatch(/^Explosives set out for the Great Hall in 2[67]:\d\d$/);
    const told = () => said.filter(line => line.includes('Explosives set out for the Great Hall'));
    expect(told()).toHaveLength(1);
    expect(ctx.mission!.goals.lines[0].text).toContain('Construction Yard');
    step(500);
    expect(told()).toHaveLength(1);
    const hall = ecs.buildingQuery(ctx.game.getWorld()).find(eid => ctx.typeRegistry.buildingTypeNames[ecs.BuildingType.id[eid]] === 'ORINhall')!;
    code.place(ctx, 0, 'ORChemical', { x: ecs.Position.x[hall], z: ecs.Position.z[hall] });
    step(60);
    expect(told()).toHaveLength(2);
    expect(told()[1]).toContain('7:30');
  }, 60_000);

  // Five minutes after the relief of the hall everything blew up, also on easy
  it.each([['easy', /in 3[56]:/], ['hard', /in 1[78]:/]] as const)('gives more time by the clocks of its script the easier it is: %s', async (difficulty, minutes) => {
    const { step, clocks } = await play('Ordos Homeworld Defense', difficulty);
    step(900);
    expect(clocks.at(-1)).toMatch(minutes);
  }, 60_000);
});
