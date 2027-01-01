/** See ../tasks.ts */
import { setupOf, startBattle } from '../battle';
import { place } from '../../../src/core/CampaignSpawn';
import { EventBus } from '../../../src/core/EventBus';
import { Health, Owner, Position, buildingQuery, hasComponent, BuildingType, unitQuery } from '../../../src/core/ECS';
import { battleOf } from '../../../src/campaign/SingleMission';
import { changeSide } from '../../../src/campaign/scripting/tok/ScriptFunctions';
import { spotOf } from '../../../src/campaign/goals/Look';
import type { GoalMark } from '../../../src/campaign/goals/MissionGoals';
import { PLAYER } from '../../../src/simulation/Diplomacy';

const [name, ...rest] = process.argv.slice(2);
const option = (key: string) => rest.find(r => r.startsWith(`--${key}=`))?.split('=')[1];
const isToFail = rest.includes('--fail'), isLoud = rest.includes('--verbose');
const say = console.log;
console.log = console.warn = () => {};

const battle = battleOf(name), { ctx, step } = await startBattle(setupOf(battle, 'normal', Number(option('seed') ?? 1)));
const world = ctx.game.getWorld(), { goals, end } = ctx.mission!;
const now = () => ctx.game.getTickCount(), minutes = (tick: number) => (tick / 1500).toFixed(1);
const ours = (query: ArrayLike<number>) => Array.from(query).filter(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0 && Position.x[eid] > 0);
const log: string[] = [], tell = (line: string) => { log.push(`  ${minutes(now()).padStart(5)} ${line}`); };

let isTicked = false, over = '', verdict: boolean | null = null, decidedAt = 0, shownAt: number | null = null, wrong = '';
EventBus.on('campaign:battle-over', ({ won }) => { over = won ? 'won' : 'lost'; });
const { tellObjective } = end;
end.tellObjective = function (met, tick) {
  // "Met so far" once more is no news
  if (tick > 0 && met !== (verdict ?? (this.objectiveMet || null))) { verdict = met; decidedAt = tick; tell(`script: ${met}`); }
  tellObjective.call(this, met, tick);
};

// A base, and somebody who does the work
step(1);
const start = ours(unitQuery(world)).map(eid => ({ x: Position.x[eid], z: Position.z[eid] }))[0] ?? ctx.startPositions[PLAYER];
if (ours(buildingQuery(world)).length === 0) {
  const typeName = `${battle.player.house}ConYard`;
  EventBus.emit('building:completed', { entityId: place(ctx, PLAYER, typeName, start), playerId: PLAYER, typeName } as never);
}
const home = () => { const eid = ours(buildingQuery(world))[0]; return { x: Position.x[eid], z: Position.z[eid] }; };
const helper = (): number => ours(unitQuery(world)).find(eid => !ctx.movement.isFlyer(eid) && !goals.marks.some(({ target }) => target === eid)) ?? place(ctx, PLAYER, `${battle.player.house}LightInf`, home());

const put = (eid: number, { x, z }: { x: number; z: number }): void => { Position.x[eid] = x + 4; Position.z[eid] = z + 2; };
const hit = (by: number, eid: number): void => EventBus.emit('combat:hit', { attackerEntity: by, attackerOwner: Owner.playerId[by] ?? 1, targetEntity: eid, targetOwner: Owner.playerId[eid] } as never);
const fall = (eid: number, by: number): void => {
  if (by >= 0) { hit(by, eid); hit(eid, by); }
  Health.current[eid] = 0;
  EventBus.emit('unit:died', { entityId: eid, killerEntity: by });
};

const firstSeen = new Map<string, number>();
function act(): void {
  // Nobody in our camp dies, and no battle ends early
  const marked = new Set(goals.marks.map(({ target }) => target));
  const sides = new Set(goals.marks.filter(({ deed, target }) => deed === 'protect' && typeof target === 'number').map(({ target }) => Owner.playerId[target as number]));
  const guarded = new Set([...unitQuery(world)].filter(eid => sides.has(Owner.playerId[eid])));
  for (const eid of [...unitQuery(world), ...buildingQuery(world)]) if (Health.current[eid] > 0 && (Owner.playerId[eid] === PLAYER || hasComponent(world, BuildingType, eid) || guarded.has(eid)) && !(isToFail && marked.has(eid))) Health.current[eid] = Health.max[eid];
  for (const line of goals.lines) {
    if (line.state !== 'open' || (line.worth !== 'second' && line.worth !== 'danger')) continue;
    firstSeen.set(line.id, firstSeen.get(line.id) ?? now());
    const marks = goals.marks.filter(({ goal }) => goal === line.id);
    if (marks.length === 0 && line.deed !== 'hold') firstSeen.delete(line.id);
    else if (now() - firstSeen.get(line.id)! >= 250) isToFail ? spoil(line.deed, marks) : serve(line.deed, line.text, marks);
  }
}

function serve(deed: string, text: string, marks: GoalMark[]): void {
  const own = marks.map(({ target }) => target).filter((t): t is number => typeof t === 'number' && Owner.playerId[t] === PLAYER);
  const other = marks.find(({ target }) => typeof target !== 'number' || Owner.playerId[target] !== PLAYER)?.target;
  switch (deed) {
    case 'destroy': if (typeof other === 'number') fall(other, own[0] ?? helper()); break;
    case 'take': {
      if (typeof other !== 'number') break;
      if (hasComponent(world, BuildingType, other)) { changeSide(ctx, other, PLAYER); break; }
      // A harvester is taken when its guards are dead
      clear(other);
      put(helper(), spotOf(other));
      break;
    }
    case 'hold': place(ctx, PLAYER, /units/.test(text) ? `${battle.player.house}Trike` : `${battle.player.house}SmWindtrap`, home()) < 0 && place(ctx, PLAYER, 'ATInfantry', home()); break;
    case 'protect': if (typeof marks[0].target === 'number') clear(marks[0].target); break;
    case 'reach':
      if (/wall/.test(text)) { const wall = nearestOf(spotOf(other!), eid => /Wall/.test(ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]] ?? '')); if (wall !== undefined) fall(wall, helper()); }
      if (/guards/.test(text)) clear(other as number);
      if (/spice/.test(text)) { ctx.harvestSystem.addSolaris(Owner.playerId[other as number], 1500); break; }
      if (/ghola/.test(text) && own.length === 0) break;
      if (other === undefined) put(own[0], home());
      else put(own[0] ?? helper(), spotOf(other));
  }
}

const far = (a: { x: number; z: number }, eid: number): number => Math.hypot(a.x - Position.x[eid], a.z - Position.z[eid]);
const nearestOf = (at: { x: number; z: number }, fits: (eid: number) => boolean): number | undefined => [...buildingQuery(world)].filter(eid => Health.current[eid] > 0 && fits(eid)).sort((a, b) => far(at, a) - far(at, b))[0];

/** Kills every enemy around it. */
function clear(around: number): void {
  const at = spotOf(around);
  for (const eid of [...unitQuery(world)]) if (Owner.playerId[eid] !== Owner.playerId[around] && Health.current[eid] > 0 && ctx.diplomacy.isEnemy(PLAYER, Owner.playerId[eid]) && far(at, eid) < 60) fall(eid, helper());
}

function spoil(deed: string, marks: GoalMark[]): void {
  if (deed === 'destroy' || deed === 'hold') return;
  for (const { target } of marks) if (typeof target === 'number') { fall(target, -1); return; }
}

const old = new Map<string, string>();
const most = Number(option('minutes') ?? 30) * 1500;
while (!over && now() < most) {
  step();
  if (now() % 25 === 3) {
    for (const { id, worth, state, text, count } of goals.lines) {
      if (worth === 'main') continue;
      shownAt ??= now();
      const line = `${state} ${worth}: ${text}`;
      if (old.get(id) !== line) tell(`${line}${count ? ` [${count}]` : ''}  ${goals.marks.filter(m => m.goal === id).slice(0, 3).map(m => `${m.label} ${Object.values(spotOf(m.target)).map(Math.round)}`).join('; ')}`);
      old.set(id, line);
    }
    const states = goals.lines.filter(({ worth }) => worth === 'second').map(({ state }) => state);
    isTicked ||= states.includes('done');
    if (verdict !== null && now() - decidedAt > 26 && now() - decidedAt < 60) {
      if (verdict && !isTicked) wrong = 'the script says TRUE and nothing is ticked';
      if (!verdict && !states.includes('missed')) wrong = 'the script says FALSE and nothing is struck out';
    }
  }
  if (now() % 25 === 10) act();
  // What comes after it is another story
  if (verdict !== null && now() - decidedAt > 1500) break;
}
// What may still go wrong until the last moment is counted then
if (!wrong && !over && verdict === null && !goals.hasMissed) {
  tell('the battle is won');
  end.win(ctx, 1);
  step(5);
  verdict = end.objectiveMet;
  decidedAt = now();
  const last = goals.lines.find(({ worth }) => worth === 'second');
  if (last?.state !== (verdict ? 'done' : 'missed')) wrong = `at the end the line is ${last?.state}`;
}
const state = wrong ? `WRONG: ${wrong}` : shownAt === null ? 'WRONG: never in the list' : verdict === true ? 'DONE' : verdict === false || goals.hasMissed ? 'MISSED' : 'OPEN';
if (isLoud || wrong || (state === 'OPEN')) for (const line of log) say(line);
say(`${name}: shown ${shownAt === null ? '-' : minutes(shownAt)}, ${state}${verdict === null ? '' : ` at ${minutes(decidedAt)}`}${over ? `, battle ${over}` : ''}  (${goals.lines.find(({ worth }) => worth === 'second')?.text ?? [...old.values()].at(-1)})`);
process.exit(0);
