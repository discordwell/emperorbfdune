/** What the player is told to do in a mission: true, counted, and ticked off when it is done. */
import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadBattleCode, root } from '../../tools/battle/bundle.mjs';
import { STORIES } from '../../src/campaign/goals/StoryGoals';

let code: typeof import('../../tools/missions/code/testing');
beforeAll(async () => { code = await loadBattleCode(resolve(root, 'tools/missions/code/testing.ts')); }, 60_000);

async function start(mission: string) {
  const { ctx, step } = await code.startBattle(code.setupOf(code.battleOf(mission))), { ecs } = code, { goals } = ctx.mission!;
  const nameOf = (eid: number) => ctx.typeRegistry.buildingTypeNames[ecs.BuildingType.id[eid]];
  const buildings = (pick: (eid: number) => boolean) => [...ecs.buildingQuery(ctx.game.getWorld())].filter(eid => ecs.Health.current[eid] > 0 && pick(eid));
  const fall = (eid: number) => { ecs.Health.current[eid] = 0; code.EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 }); };
  return { ctx, step, ecs, goals, nameOf, buildings, fall, lines: () => goals.lines.map(({ id, count, done }) => [id, count, done]) };
}

describe.skipIf(!existsSync(resolve(root, 'extracted/MISSIONS0001')))('the goals of a mission', () => {
  // The Heighliner asked for all enemy frigates and told neither where they are nor how many, nor that one fell
  it('count the frigates of the Heighliner, and then show the way back', async () => {
    const { ctx, step, ecs, goals, nameOf, buildings, fall, lines } = await start('HHK Heighliner Mission');
    step(30);
    const frigates = buildings(eid => /^(AT|OR)FactoryFrigate$/.test(nameOf(eid)) && ctx.diplomacy.isEnemy(0, ecs.Owner.playerId[eid]));
    expect(goals.marks.map(({ target }) => target).sort()).toEqual([...frigates].sort());
    expect(lines()).toEqual([['frigates', '0 of 7', false], ['back', null, false]]);
    fall(frigates[0]);
    step(50);
    expect(lines()[0]).toEqual(['frigates', '1 of 7', false]);
    expect(goals.marks).toHaveLength(6);
    // His men have left the frigate that they came with
    for (const eid of ecs.unitQuery(ctx.game.getWorld())) if (ecs.Owner.playerId[eid] === 0) ecs.Position.x[eid] += 60;
    for (const frigate of frigates.slice(1)) fall(frigate);
    step(50);
    expect(lines()).toEqual([['frigates', null, true], ['back', null, false]]);
    expect(goals.marks.map(({ goal }) => goal)).toEqual(['back', 'back']);
  }, 60_000);

  it('are there in every mission of the story, and nothing is marked that is not there', async () => {
    for (const script of [...Object.keys(STORIES), 'T36 Atreides Homeworld Assault']) {
      const { step, ecs, goals } = await start(script);
      step(script === 'Atreides Heighliner Mission' ? 560 : 30);
      expect(goals.lines.length, script).toBeGreaterThan(0);
      for (const { target, label } of goals.marks) {
        expect(label, script).toMatch(/^[A-Z]/);
        expect(typeof target === 'number' ? ecs.Position.x[target] : target.x, `${script}: ${label}`).toBeGreaterThan(0);
      }
    }
  }, 300_000);

  // Four men stood for minutes before the frigate that they had come to free, and shot at it
  it('leave a ship whole that is to be freed', async () => {
    const { ctx, step, ecs, nameOf, buildings } = await start('Atreides Heighliner Mission'), place = { x: 173, z: 133 };
    step(560);
    const far = (eid: number) => Math.hypot(ecs.Position.x[eid] - place.x, ecs.Position.z[eid] - place.z);
    const [frigate] = buildings(eid => nameOf(eid).endsWith('Frigate')).sort((a, b) => far(a) - far(b)), men = [...ecs.unitQuery(ctx.game.getWorld())].filter(eid => ecs.Owner.playerId[eid] === 0);
    const before = ecs.Health.current[frigate];
    ctx.orders.give({ type: 'attackMove', eids: men, ...place });
    step(1800);
    expect(ecs.Health.current[frigate]).toBe(before);
    expect(men.some(eid => far(eid) < 12)).toBe(true);
  }, 60_000);

  // He had cleared a landing, and then looked for three and a half minutes for a small square in the corner
  it('show the last buildings of an enemy who was met', async () => {
    const { ctx, step, ecs, goals, nameOf, buildings, fall, lines } = await start('HKP1M1FR');
    step(30);
    expect(lines()).toEqual([['enemy', null, false]]);
    expect(goals.marks).toEqual([]);
    ctx.fogOfWar.revealAll();
    const theirs = buildings(eid => ecs.Owner.playerId[eid] === 1), last = theirs.find(eid => nameOf(eid).endsWith('Barracks')) ?? theirs[0];
    for (const eid of theirs) if (eid !== last) fall(eid);
    for (const eid of [...ecs.unitQuery(ctx.game.getWorld())]) if (ecs.Owner.playerId[eid] === 1 && ctx.typeRegistry.unitTypeNames[ecs.UnitType.id[eid]] === 'MCV') fall(eid);
    step(50);
    expect(lines()).toEqual([['enemy', '1 left', false]]);
    expect(goals.marks).toMatchObject([{ target: last, rough: false }]);
  }, 60_000);
});
