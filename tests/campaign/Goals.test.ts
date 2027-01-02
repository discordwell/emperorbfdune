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
  return { ctx, step, ecs, goals, nameOf, buildings, fall, lines: () => goals.lines.filter(({ worth }) => worth !== 'second').map(({ id, count, state }) => [id, count, state === 'done']) };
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
  // Arrows led to the edge of the map and did not say who had come: the script says whose enemies they are only after it has pointed at them
  it('an arrow names enemies whom the script declares as such a moment later', async () => {
    const { ctx, step, ecs } = await start('HKP1M1FR'), world = ctx.game.getWorld();
    step(30);
    const spot = { x: 200, z: 200 }, eid = ctx.spawnUnit(world, 'ORKobra', 9, spot.x, spot.z), place = { ...spot, side: null, until: ctx.game.getTickCount() + 90 * 25 };
    expect(code.placesNow(ctx, [place])).toEqual([{ ...place, who: undefined }]);
    ctx.diplomacy.set(0, 9, 'enemy');
    expect(ctx.diplomacy.isEnemy(0, ecs.Owner.playerId[eid])).toBe(true);
    expect(code.placesNow(ctx, [place])).toEqual([{ ...place, who: 'Enemies' }]);
    // Who passes there much later has nothing to do with it
    expect(code.placesNow(ctx, [{ ...place, until: place.until - 30 }])).toEqual([{ ...place, until: place.until - 30 }]);
  }, 60_000);

  // While any of his buildings was in sight, be it one turret far away, his base had no mark, and a press on the goal did nothing
  it('show the base of an enemy whom one sees, and then his last buildings', async () => {
    const { ctx, step, ecs, goals, nameOf, buildings, fall, lines } = await start('HKP1M1FR');
    step(30);
    expect(lines()).toEqual([['enemy', null, false]]);
    expect(goals.marks.map(({ target, rests }) => [nameOf(target as number), rests])).toEqual([['ATConYard', true]]);
    ctx.fogOfWar.revealAll();
    const theirs = buildings(eid => ecs.Owner.playerId[eid] === 1), last = theirs.find(eid => nameOf(eid).endsWith('Barracks')) ?? theirs[0];
    for (const eid of theirs) if (eid !== last) fall(eid);
    for (const eid of [...ecs.unitQuery(ctx.game.getWorld())]) if (ecs.Owner.playerId[eid] === 1 && ctx.typeRegistry.unitTypeNames[ecs.UnitType.id[eid]] === 'MCV') fall(eid);
    step(50);
    expect(lines()).toEqual([['enemy', '1 left', false]]);
    expect(goals.marks).toMatchObject([{ target: last, rough: false, rests: false }]);
  }, 60_000);

  // Three alarms in the first three minutes said that it was lost, and then the script made it whole. Later it fell while a clock promised fifteen minutes more
  it('the Great Hall is no alarm before anybody can be there, and then the list says that it is being destroyed', async () => {
    const { ctx, step, ecs, goals, nameOf, buildings } = await start('Ordos Homeworld Defense'), said: string[] = [];
    step(30);
    const [hall] = buildings(eid => nameOf(eid) === 'ORINhall'), say = ctx.report.say.bind(ctx.report);
    ctx.report.say = line => { said.push(line.text); say(line); };
    ctx.orders.give({ type: 'attackMove', eids: [...ecs.unitQuery(ctx.game.getWorld())].filter(eid => ecs.Owner.playerId[eid] === 0), x: 59, z: 91 });
    step(4900);
    expect(said.filter(text => text.includes('That loss would be our defeat'))).toEqual([]);
    expect(ecs.Health.current[hall]).toBeGreaterThan(400);
    step(200);
    expect(ecs.Health.current[hall]).toBeGreaterThan(2000);
    expect(goals.lines.find(({ id }) => id === 'hall')?.text).toContain('drive them away');
    // One of them blew up beside his men, and took nine tenths of the yard that he had come for
    let warned = false;
    for (let i = 0; i < 30 && !warned; i++) { step(25); warned = goals.lines.some(({ id }) => id === 'bombs'); }
    expect(warned).toBe(true);
  }, 60_000);

  // Seen in a battle of 25 minutes: an army was on its way to the second base when the first one's last refinery fell
  it('say that the last building ends the battle while the second task is open', async () => {
    const { ctx, step, ecs, goals, nameOf, buildings, fall } = await start('HKP3M8SA'), said = () => goals.lines.some(({ text }) => text.startsWith('Bonus first'));
    step(30);
    ctx.fogOfWar.revealAll();
    step(50);
    expect(said()).toBe(false);
    const theirs = buildings(eid => ecs.Owner.playerId[eid] === 1), last = theirs.find(eid => nameOf(eid).endsWith('Refinery')) ?? theirs[0];
    for (const eid of theirs) if (eid !== last) fall(eid);
    for (const eid of [...ecs.unitQuery(ctx.game.getWorld())]) if (ecs.Owner.playerId[eid] === 1 && ctx.typeRegistry.unitTypeNames[ecs.UnitType.id[eid]] === 'MCV') fall(eid);
    step(50);
    expect(said()).toBe(true);
  }, 60_000);

  // It lay 180 units away from him, at the other end of the ship, and the battle is lost with it
  it('show the frigate of the general, which lies at his dock', async () => {
    const { ctx, step, ecs, goals } = await start('Atreides Heighliner Mission');
    step(560);
    const frigate = ctx.missionScriptRunner!.objectIn(ctx, 33), general = code.scriptPoint(ctx, 9);
    expect(goals.marks.find(({ goal }) => goal === 'frigate')?.target).toBe(frigate);
    expect(Math.hypot(ecs.Position.x[frigate] - general.x, ecs.Position.z[frigate] - general.z)).toBeLessThan(30);
  }, 60_000);

  // "Your last unit has fallen", and two men stood there who had come out of a frigate that the end blew up
  it('leave nobody over when a side is destroyed at the end', async () => {
    const { ctx, step, ecs } = await start('HHK Heighliner Mission'), ours = () => [...ecs.unitQuery(ctx.game.getWorld())].filter(eid => ecs.Owner.playerId[eid] === 0 && ecs.Health.current[eid] > 0);
    step(30);
    code.place(ctx, 0, 'HKBarracks', { x: ecs.Position.x[ours()[0]], z: ecs.Position.z[ours()[0]] });
    ctx.mission!.end.lose(ctx, 'Your last unit has fallen.');
    step(5);
    expect(ours()).toEqual([]);
  }, 60_000);
});
