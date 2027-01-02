/** See ../play.ts */
import { readFileSync } from 'node:fs';
import { setupOf, startBattle } from '../battle';
import { Robot } from '../robot';
import { Measure, type Measures } from '../measure';
import { battleOf } from '../../../src/campaign/SingleMission';
import type { Difficulty } from '../../../src/ui/HouseSelect';
import type { BattleResult } from '../../../src/campaign/Battle';
import { EventBus } from '../../../src/core/EventBus';
import { Health, Owner, buildingQuery, unitQuery } from '../../../src/core/ECS';

const [scriptId, ...rest] = process.argv.slice(2);
const option = (name: string) => rest.find(r => r.startsWith(`--${name}=`))?.split('=')[1];
const flag = (name: string) => rest.includes(`--${name}`);
const minutes = Number(option('minutes') ?? 40);

export interface Report {
  mission: string;
  outcome: string;
  minutes: number;
  objectiveMet: boolean;
  said: string[];
  forces: string;
  measures?: Measures;
  /** What the battlefield hands back to the campaign */
  result?: BattleResult;
  error?: string;
  seconds: number;
}

const say = console.log;
console.log = () => {};
console.warn = () => {};

const started = performance.now();
const report: Report = { mission: scriptId, outcome: 'error', minutes: 0, objectiveMet: false, said: [], forces: '', seconds: 0 };
try {
  const battle = await startBattle(setupOf(option('battle') ? JSON.parse(readFileSync(option('battle')!, 'utf8')) : battleOf(scriptId, flag('dealt')), option('difficulty') as Difficulty | undefined, Number(option('seed') ?? 1)));
  const { ctx } = battle;
  const now = () => ctx.game.getTickCount() / 1500;
  const forces = () => {
    const world = ctx.game.getWorld();
    const count: Record<number, [number, number]> = {};
    for (const [i, query] of [unitQuery(world), buildingQuery(world)].entries()) for (const eid of query) {
      if (Health.current[eid] > 0) (count[Owner.playerId[eid]] ??= [0, 0])[i]++;
    }
    return Object.entries(count).map(([side, [u, b]]) => `${side}:${u}u${b}b`).join(' ');
  };
  ctx.report.say = ({ key, text }) => { report.said.push(`${now().toFixed(1)} ${key}: ${text.replace(/^[^:]{2,30} : /, '')}`); };
  const robot = new Robot(ctx, { passive: flag('passive'), beginner: flag('beginner'), hands: option('hands') ? Number(option('hands')) : undefined });
  const measure = new Measure(ctx);
  report.measures = measure.result;
  let result = null as BattleResult | null;
  EventBus.on('campaign:battle-over', r => { result = r; });
  while (!result && now() < minutes) {
    robot.think();
    battle.step();
    measure.look();
    if (flag('verbose') && ctx.game.getTickCount() % 1500 === 0) say(`${now()} min  $${Math.round(ctx.harvestSystem.getSolaris(0))}  ${forces()}`);
  }
  Object.assign(report, { result: result ?? undefined, outcome: !result ? 'open' : result.won ? 'won' : 'lost', objectiveMet: result?.objectiveMet ?? false, minutes: now(), forces: forces() });
} catch (error) {
  report.error = String((error as Error).stack ?? error).split('\n').slice(0, 4).join(' | ');
}
report.seconds = (performance.now() - started) / 1000;

if (flag('json')) say(JSON.stringify(report));
else {
  if (flag('verbose')) for (const line of report.said) say('   ', line.slice(0, 150));
  if (flag('verbose')) say('   ', JSON.stringify(report.measures));
  say(`${scriptId}: ${report.outcome} after ${report.minutes.toFixed(1)} min${report.objectiveMet ? ', goal met' : ''}  ${report.forces}  ${report.error ?? ''} (${report.seconds.toFixed(0)} s)`);
}
process.exit(0);
