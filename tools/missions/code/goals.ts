/** See ../goals.ts */
import { setupOf, startBattle } from '../battle';
import { Robot } from '../robot';
import { spotOf } from '../../../src/campaign/goals/Look';
import { battleOf } from '../../../src/campaign/SingleMission';
import { EventBus } from '../../../src/core/EventBus';
import type { Difficulty } from '../../../src/ui/HouseSelect';

const [name, ...rest] = process.argv.slice(2);
const option = (key: string) => rest.find(r => r.startsWith(`--${key}=`))?.split('=')[1];
const say = console.log;
console.log = console.warn = () => {};

const { ctx, step } = await startBattle(setupOf(battleOf(name), option('difficulty') as Difficulty | undefined, Number(option('seed') ?? 1)));
const robot = new Robot(ctx), { goals } = ctx.mission!, shown = new Map<string, string>();
let over = '';
EventBus.on('campaign:battle-over', r => { over = `${r.won ? 'won' : 'lost'} after ${r.minutes.toFixed(1)} min`; });
while (!over && ctx.game.getTickCount() < Number(option('minutes') ?? 40) * 1500) {
  robot.think();
  step();
  const at = (ctx.game.getTickCount() / 1500).toFixed(1).padStart(5), isListed = new Set(goals.lines.map(({ id }) => id));
  for (const id of shown.keys()) if (!isListed.has(id)) { shown.delete(id); say(at, `gone: ${id}`); }
  for (const { id, text, count, worth, state } of goals.lines) {
    // A clock and a health go down all the time
    const now = `${state === 'open' ? '' : `${state.toUpperCase()}: `}${worth === 'main' ? '' : `(${worth}) `}${text}${count && !/left/.test(count) ? `  [${count}]` : ''}`;
    if (shown.get(id) === now) continue;
    shown.set(id, now);
    const places = goals.marks.filter(mark => mark.goal === id).map(({ target, label, rough }) => `${label} ${rough ? 'about ' : ''}${Object.values(spotOf(target)).map(Math.round)}`);
    say(at, now, count ?? '', places.length > 4 ? `${places.slice(0, 4).join('; ')} and ${places.length - 4} more` : places.join('; '));
  }
}
say(`${name}: ${over || 'open'}${goals.lines.length ? `, at the end: ${goals.lines.map(({ text, count, state }) => `${state === 'open' ? '' : `${state}: `}${text}${count ? ` [${count}]` : ''}`).join(' / ')}` : ''}`);
process.exit(0);
