/**
 * Two people fight, and the battle of the one who follows is spoilt on purpose: PORT=8101 node tools/together/repair.mjs [FOLDER for pictures] [--twice]
 * He has to take the state of the other, once. Before and after it the page and the rules in their worker hold the same.
 * --twice: he asks for two states at the same moment, as it happens when somebody else takes the lead.
 */
import { begun, compare, look, meet, picture, wait } from './meet.mjs';
const twice = process.argv.includes('--twice'), folder = process.argv.slice(2).find(arg => !arg.startsWith('--')), t0 = Date.now(), say = (...words) => console.log(((Date.now() - t0) / 1000).toFixed(1), ...words);
const { all, close } = await meet({ viewport: { width: 1100, height: 640 } });
const inspect = async when => {
  for (const { i, page } of all) { const wrong = await page.evaluate(() => window.debug.compare()); say(when, i, wrong.length ? wrong.slice(0, 5) : 'page and rules hold the same'); }
  if (folder) for (const one of all) await picture(one, `${folder}/${when}-${one.i}.png`);
};
try {
  await all[1].page.evaluate(() => room.ask({ do: 'begin' }));
  await begun(all, say);
  await wait(3000);
  const other = all[(await look(all)).findIndex(one => !one.leads)];
  await inspect('before');
  await other.page.evaluate(() => {
    const { battle } = room, { wantState } = battle, why = window.wanted = [];
    battle.wantState = what => { why.push(`${what} after step ${ctx.game.over}, turns to ${battle.turns.known}`); wantState.call(battle, what); };
  });
  if (twice) await other.page.evaluate(() => { for (const _ of [1, 2]) { room.battle.stateAskedAt = -Infinity; room.battle.wantState('behind'); } });
  const spoilt = twice ? 'never' : await other.page.evaluate(() => inRules(({ ecs, game }) => { const [eid] = ecs.unitQuery(game.getWorld()); ecs.Position.x[eid] += 6; return game.getTickCount(); }));
  say(`spoilt after step ${spoilt}`);
  for (let i = 0; i < 60 && !(await look(all)).some(one => one.states); i++) await wait(250);
  await wait(4000);
  const now = await look(all), reasons = await other.page.evaluate(() => window.wanted), { length } = reasons.filter(why => why.startsWith('differs'));
  say(length === (twice ? 0 : 1) ? 'it was asked for a state as it should be' : `WRONG: it took itself for another battle ${length} times`, reasons.join('; '), JSON.stringify(now.map(({ step, differed, states }) => ({ step, differed, states }))));
  await inspect('after');
  say('checks', JSON.stringify(await compare(all)));
} catch (error) { console.log(String(error).slice(0, 600)); }
for (const { i, errors } of all) console.log(i, errors.slice(0, 6));
await close();
