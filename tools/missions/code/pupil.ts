/** See ../pupil.ts */
import { setupOf, startBattle } from '../battle';
import { battleOf } from '../../../src/campaign/SingleMission';
import { scriptPoint } from '../../../src/campaign/scripting/tok/ScriptPlaces';
import { siteFor } from '../../../src/ai/Sites';
import type { Order } from '../../../src/simulation/Commands';
import { EventBus } from '../../../src/core/EventBus';
import type { BattleResult } from '../../../src/campaign/Battle';
import type { MissionMessage } from '../../../src/campaign/CampaignData';
import { lookAtTask, tasksAfter } from '../../../src/campaign/Lesson';
import {
  BuildingType, Health, MoveTarget, Owner, Position, UnitType, buildingQuery, hasComponent, unitQuery,
} from '../../../src/core/ECS';

const option = (name: string, otherwise: number) => Number(process.argv.find(a => a.startsWith(`--${name}=`))?.split('=')[1] ?? otherwise);
const say = console.log;
console.log = () => {};
console.warn = () => {};

const battle = await startBattle(setupOf(battleOf('ATTutorial'), 'normal', option('seed', 1)));
const { ctx } = battle;
const world = ctx.game.getWorld();
const { unitTypeNames, buildingTypeNames } = ctx.typeRegistry;
const now = () => ctx.game.getTickCount() / 1500;

let film = false, last = '', lastAt = 0;
/** What stands on the player's screen as the thing to do */
let tasks: MissionMessage[] = [];
let result = null as BattleResult | null;
EventBus.on('campaign:battle-over', r => { result = r; });
ctx.report.setFilm = on => { film = on; };
ctx.report.say = message => {
  const { key, text } = message;
  tasks = tasksAfter(tasks, message);
  const task = tasks.at(-1)?.key.toLowerCase() ?? '';
  // A line said again does not start his thinking anew
  if (task !== last) lastAt = ctx.game.getTickCount();
  last = task;
  say(`${now().toFixed(2)}  ${key.padEnd(14)} ${text.length} letters${task ? `, to do: ${task}` : ''}`);
  if (worm === key.toLowerCase()) setLoose();
};
/** As the report on the screen does */
const lookAgain = () => {
  const { isDone, next } = lookAtTask(ctx, tasks);
  if (!isDone) return;
  tasks.pop();
  last = tasks.at(-1)?.key.toLowerCase() ?? '';
  if (next) ctx.report.say(next);
};

/** --worm=attutorial30: with this line a worm comes up beside whoever is out on the sand, the enemy's men first. */
const worm = process.argv.find(a => a.startsWith('--worm='))?.slice(7).toLowerCase();
const setLoose = () => {
  const men = [...unitQuery(world)].filter(eid => Health.current[eid] > 0 && Owner.playerId[eid] < 14 && Position.x[eid] >= 0);
  const posted = men.filter(eid => Owner.playerId[eid] > 0), out = men.filter(eid => Owner.playerId[eid] === 0);
  for (const eid of [posted.at(-1), posted.at(-2), out.at(-1)]) if (eid !== undefined) ctx.sandwormSystem.sendCrawler(ctx, { x: Position.x[eid], z: Position.z[eid] });
};

const mine = (query: number[], names: string[], name: (eid: number) => string) =>
  [...query].filter(eid => Owner.playerId[eid] === 0 && Health.current[eid] > 0 && names.includes(name(eid)));
const units = (...names: string[]) => mine(unitQuery(world), names, eid => unitTypeNames[UnitType.id[eid]]);
const buildings = (...names: string[]) => mine(buildingQuery(world), names, eid => buildingTypeNames[BuildingType.id[eid]]);
const order = (what: Order) => ctx.orders.give(what);
ctx.selectionManager.getSelectedEntities = () => buildings('ATConYard'); // he tries the mouse at once
const march = (eids: number[], to: { x: number; z: number }, fight = true) => {
  const idle = eids.filter(eid => MoveTarget.active[eid] === 0 && ctx.combatSystem.targetOf(eid) < 0 && Math.hypot(Position.x[eid] - to.x, Position.z[eid] - to.z) > 5);
  if (idle.length) order({ type: fight ? 'attackMove' : 'move', eids: idle, x: to.x, z: to.z });
};
const train = (name: string, upTo: number) => {
  if (!buildings('ATBarracks').length) return; // the picture in the side bar is locked
  const ordered = ctx.productionSystem.getQueue(0, false, 'infantry').length;
  if (units(name).length + ordered < upTo) order({ type: 'build', name });
};
/** Finished buildings come beside the yard. */
const placeFinished = () => {
  const yard = buildings('ATConYard')[0];
  if (yard === undefined) return;
  const at = { x: Position.x[yard], z: Position.z[yard] };
  for (const name of ctx.finishedBuildings[0] ?? []) {
    const site = siteFor(ctx, ctx.gameRules.buildings.get(name)!, at, at, 0);
    if (site) order({ type: 'place', name, ...site });
  }
};

/** To the beacon, and on to whoever still stands within sight of it */
const attack = (eids: number[], at: { x: number; z: number }) => {
  const foes = [...unitQuery(world), ...buildingQuery(world)].filter(eid => Health.current[eid] > 0 && ctx.diplomacy.isEnemy(0, Owner.playerId[eid])
    && Owner.playerId[eid] < 14 && Math.hypot(Position.x[eid] - at.x, Position.z[eid] - at.z) < 40
    && !(hasComponent(world, BuildingType, eid) && buildingTypeNames[BuildingType.id[eid]].startsWith('IN')));
  const near = (eid: number) => Math.hypot(Position.x[eid] - Position.x[eids[0]], Position.z[eid] - Position.z[eids[0]]);
  const foe = eids.length ? foes.sort((a, b) => near(a) - near(b))[0] : undefined;
  march(eids, foe === undefined ? at : { x: Position.x[foe], z: Position.z[foe] });
};

/** What a pupil does after a line; each is done again until the next line comes. */
const does: Record<string, () => void> = {
  attutorial10: () => { const hurt = buildings('ATSmWindtrap').find(eid => Health.current[eid] < Health.max[eid]); if (hurt !== undefined && !ctx.repairingBuildings.has(hurt)) order({ type: 'repair', eids: [hurt] }); },
  attutorial13: () => { const yard = buildings('ATConYard')[0]; if (yard !== undefined) order({ type: 'pack', eids: [yard] }); },
  attutorial15: () => march(units('MCV'), scriptPoint(ctx, 2)),
  attutorial19: () => {
    const mcv = units('MCV')[0], beacon = scriptPoint(ctx, 2);
    if (mcv === undefined) return;
    if (Math.hypot(Position.x[mcv] - beacon.x, Position.z[mcv] - beacon.z) > 8) march([mcv], beacon);
    else order({ type: 'action', eids: [mcv] });
  },
  attutorial22: () => { if (!ctx.productionSystem.getQueue(0, true).length && !ctx.finishedBuildings[0]?.length) order({ type: 'build', name: 'ATBarracks' }); },
  attutorial25: () => train('ATInfantry', 10),
  attutorial30: () => march(units('ATInfantry'), scriptPoint(ctx, 3)),
  attutorial34: () => attack(units('ATInfantry'), scriptPoint(ctx, 3)),
  attutorial44: () => train('ATScout', 1),
  attutorial45: () => train('ATScout', 1),
  attutorial46: () => { train('ATScout', 1); march(units('ATScout'), scriptPoint(ctx, 5), false); },
  attutorial49: () => train('ATInfantry', 10),
  attutorial51: () => { if (units('ATInfantry').length < 5) train('ATInfantry', 10); else attack(units('ATInfantry'), scriptPoint(ctx, 6)); },
  attutorial57: () => attack(units('ATTrike', 'ATInfantry'), scriptPoint(ctx, 8)),
};
does.attutorial11 = does.attutorial10;
does.attutorial14 = does.attutorial13;
does.attutorial17 = does.attutorial15;
does.attutorial21 = does.attutorial13;
does.attutorial64 = does.attutorial22;

const patience = option('slow', 4) * 25, isEarly = process.argv.includes('--early'), isEager = process.argv.includes('--eager');
while (!result && now() < option('minutes', 30)) {
  if (ctx.game.getTickCount() % 25 === 0) lookAgain();
  // Does before he is asked what anybody would do who sees a broken windtrap; or meets the enemy before the worm does
  if (isEarly && ctx.game.getTickCount() === 300) does.attutorial10();
  if (isEager && !film && last === '' && ctx.game.getTickCount() % 25 === 0 && units('ATInfantry').length >= 10) attack(units('ATInfantry'), scriptPoint(ctx, 4));
  if (!film && ctx.game.getTickCount() % 25 === 0 && ctx.game.getTickCount() - lastAt > patience) does[last]?.();
  if (ctx.game.getTickCount() % 25 === 0) placeFinished();
  battle.step();
}
if (!result && process.argv.includes('--where')) {
  const list = (query: number[], name: (eid: number) => string) => [...query].filter(eid => Health.current[eid] > 0 && Owner.playerId[eid] < 14)
    .map(eid => `${name(eid)}/${Owner.playerId[eid]}@${Position.x[eid].toFixed(0)},${Position.z[eid].toFixed(0)}`);
  for (let i = 1; i <= 8; i++) say(`point ${i}`, scriptPoint(ctx, i));
  say(list(unitQuery(world), eid => unitTypeNames[UnitType.id[eid]]).join(' '));
  say(list(buildingQuery(world), eid => buildingTypeNames[BuildingType.id[eid]]).filter(n => !n.startsWith('ATWall')).join(' '));
}
say(result ? `${result.won ? 'won' : 'lost'} after ${result.minutes.toFixed(1)} min` : `open after ${now()} min; to do: ${last || 'nothing'}, film ${film}`);
process.exit(0);
