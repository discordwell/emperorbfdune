/** See ../script.ts */
import { setupOf, startBattle } from '../battle';
import { Robot } from '../robot';
import { battleOf } from '../../../src/campaign/SingleMission';
import type { Difficulty } from '../../../src/ui/HouseSelect';
import { EventBus } from '../../../src/core/EventBus';
import { Health, Owner, buildingQuery, unitQuery } from '../../../src/core/ECS';
import { FUNC, FUNC_NAMES, type TokBlock, type TokExpr, type TokStatement } from '../../../src/campaign/scripting/tok/TokTypes';
import { TOK_TYPE_NAMES } from '../../../src/campaign/scripting/tok/TokNames';
import { getMissionMessage } from '../../../src/campaign/CampaignData';

const [name, ...rest] = process.argv.slice(2);
const option = (key: string) => rest.find(r => r.startsWith(`--${key}=`))?.split('=')[1];
const say = console.log;
console.log = console.warn = () => {};

const battle = await startBattle(setupOf(battleOf(name), option('difficulty') as Difficulty | undefined, Number(option('seed') ?? 1)));
const { ctx } = battle;
const now = () => ctx.game.getTickCount() / 1500;

// The interpreter tells which branches it takes and what its calls return
const taken = new Map<TokStatement[], number>(), empty = new Map<TokExpr[], number>();
const runner = ctx.missionScriptRunner as unknown as {
  program: TokBlock[];
  statement(s: TokStatement, ...more: unknown[]): void;
  block(b: TokBlock, ...more: unknown[]): void;
  call(id: number, args: TokExpr[], ...more: unknown[]): unknown;
};
const { statement, call } = runner;
const owners = new Map<TokStatement, TokStatement[]>();
const index = (body: TokStatement[]) => { for (const s of body) { owners.set(s, body); if (s.kind === 'block') { index(s.body); index(s.elseBody); } } };
for (const block of runner.program) { index(block.body); index(block.elseBody); }
Object.defineProperty(runner, 'statement', { value(s: TokStatement, ...more: unknown[]) {
  const body = owners.get(s)!;
  if (!taken.has(body)) taken.set(body, now());
  return statement.call(this, s, ...more);
} });
const MAKES = new Set([FUNC.NewObject, FUNC.NewObjectOffsetOrientation, FUNC.NewObjectInAPC, FUNC.CarryAllDelivery]);
Object.defineProperty(runner, 'call', { value(id: number, args: TokExpr[], ...more: unknown[]) {
  const result = call.call(this, id, args, ...more);
  if (MAKES.has(id) && result === -1) empty.set(args, (empty.get(args) ?? 0) + 1);
  return result;
} });

const census: string[] = [];
const robot = new Robot(ctx, { passive: rest.includes('--passive') });
let over = '';
EventBus.on('campaign:battle-over', r => { over = `${r.won ? 'won' : 'lost'} after ${r.minutes.toFixed(1)} min${r.objectiveMet ? ', goal met' : ''}`; });
while (!over && now() < Number(option('minutes') ?? 25)) {
  robot.think();
  battle.step();
  if (ctx.game.getTickCount() % 1500 === 0) {
    const count: Record<number, [number, number]> = {};
    for (const [i, query] of [unitQuery(ctx.game.getWorld()), buildingQuery(ctx.game.getWorld())].entries()) {
      for (const eid of query) if (Health.current[eid] > 0) (count[Owner.playerId[eid]] ??= [0, 0])[i]++;
    }
    census.push(`${now()}: ${Object.entries(count).filter(([side]) => Number(side) < 14).map(([side, [u, b]]) => `${side}:${u}u${b}b${ctx.diplomacy.isEnemy(0, Number(side)) ? '!' : ''}`).join(' ')}`);
  }
}

const expression = (e: TokExpr): string => {
  switch (e.kind) {
    case 'literal': return String(e.value);
    case 'bool': return e.value ? 'TRUE' : 'FALSE';
    case 'string': return `#${e.index}`;
    case 'var': return `v${e.slot}`;
    case 'binary': return `${e.left.kind === 'binary' ? `(${expression(e.left)})` : expression(e.left)} ${e.op} ${e.right.kind === 'binary' ? `(${expression(e.right)})` : expression(e.right)}`;
    case 'callExpr': return callText(e.funcId, e.args);
  }
};
const TYPED: Partial<Record<number, number>> = {
  [FUNC.NewObject]: 1, [FUNC.NewObjectOffsetOrientation]: 1, [FUNC.NewObjectInAPC]: 1, [FUNC.CarryAllDelivery]: 1, [FUNC.SideObjectCount]: 1,
  [FUNC.EventObjectTypeConstructed]: 1, [FUNC.ObjectTypeVisibleToSide]: 0, [FUNC.ObjectChange]: 1, [FUNC.NewCrateUnit]: 1, [FUNC.BuildObject]: 1,
};
const callText = (id: number, args: TokExpr[]): string => {
  if (id === FUNC.Message && args[0].kind !== 'var') {
    const message = getMissionMessage('index' in args[0] ? args[0].index : Number((args[0] as { value: number }).value));
    return `"${message.key}: ${message.text.slice(0, 90)}"`;
  }
  const list = args.map((a, i) => {
    const typed = i === TYPED[id] || (id === FUNC.Delivery && i > 1) || (id === FUNC.StarportDelivery && i > 0) || (id === FUNC.AirStrike && i > 2);
    return typed && a.kind === 'literal' ? TOK_TYPE_NAMES[Number(a.value)] : typed && a.kind === 'string' ? TOK_TYPE_NAMES[a.index] : expression(a);
  });
  return `${FUNC_NAMES[id]}(${list.join(', ')})${empty.has(args) ? ` <<< nothing came, ${empty.get(args)}x` : ''}`;
};
const QUIET = /^(PIP|Camera|FreezeGame|UnFreezeGame|DisableUI|EnableUI|CentreCursor|RadarAlert|RemoveShroud)/;
const at = (body: TokStatement[]) => (taken.has(body) ? taken.get(body)!.toFixed(1) : '-').padStart(5);
const print = (body: TokStatement[], depth: number) => {
  let line: string[] = [];
  const flush = () => { if (line.length) say(`${' '.repeat(8 + depth * 2)}${line.join('; ')}`); line = []; };
  for (const s of body) {
    if (s.kind === 'block') { flush(); printBlock(s, depth); continue; }
    const text = s.kind === 'assign' ? `v${s.varSlot} = ${expression(s.value)}` : callText(s.funcId, s.args);
    if (!QUIET.test(text)) line.push(text);
  }
  flush();
};
const printBlock = (block: TokBlock, depth: number) => {
  say(`[${at(block.body)}] ${' '.repeat(depth * 2)}if ${expression(block.condition)}`);
  print(block.body, depth + 1);
  if (block.elseBody.length) { say(`[${at(block.elseBody)}] ${' '.repeat(depth * 2)}else`); print(block.elseBody, depth + 1); }
};
/** Words and people that came, and those that never did, in two short lists */
const summary = () => {
  const came: string[] = [], missed: string[] = [];
  const look = (body: TokStatement[], conditions: string[]) => {
    for (const s of body) {
      if (s.kind === 'block') { look(s.body, [...conditions, expression(s.condition)]); look(s.elseBody, [...conditions, `not ${expression(s.condition)}`]); continue; }
      if (s.kind !== 'call' || !([FUNC.Message, FUNC.MissionOutcome, FUNC.AirStrike, FUNC.Delivery, FUNC.CarryAllDelivery, FUNC.SideChangeSide, FUNC.SideAIExitMap] as number[]).includes(s.funcId)) continue;
      const text = callText(s.funcId, s.args).slice(0, 110);
      if (taken.has(body)) came.push(`  ${at(body)}  ${text}`);
      else missed.push(`      -  ${text}   WHEN ${conditions.join(' AND ').slice(0, 170)}`);
    }
  };
  for (const block of runner.program) look([block], []);
  for (const line of [...came.sort(), ...missed]) say(line);
};
if (process.argv.includes('--short')) summary();
else for (const block of runner.program) printBlock(block, 0);
say(`\n${census.join('  |  ')}`);
say(`${name}: ${over || 'open'}`);
process.exit(0);
