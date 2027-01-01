/** See ../pupil.ts */
import { setupOf, startBattle } from '../battle';
import { battleOf } from '../../../src/campaign/SingleMission';
import { scriptPoint } from '../../../src/campaign/scripting/tok/ScriptPlaces';
import { siteFor } from '../../../src/ai/Sites';
import type { Order } from '../../../src/simulation/Commands';
import { EventBus } from '../../../src/core/EventBus';
import type { BattleResult } from '../../../src/campaign/Battle';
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

let last = '', lastAt = 0;
let result = null as BattleResult | null;
EventBus.on('campaign:battle-over', r => { result = r; });
const teacher = ctx.mission!.teacher!;
ctx.report.say = ({ key }) => say(`${now().toFixed(2)}      ${key}`);
let before = '';
ctx.report.setTask = task => {
  if (process.argv.includes('--texts') && task && task.text !== before) say(`${now().toFixed(2)}  ${task.step}. ${task.text}`);
  before = task?.text ?? '';
};

const mine = (query: number[], names: string[], name: (eid: number) => string) =>
  [...query].filter(eid => Owner.playerId[eid] === 0 && Health.current[eid] > 0 && names.includes(name(eid)));
const units = (...names: string[]) => mine(unitQuery(world), names, eid => unitTypeNames[UnitType.id[eid]]);
const buildings = (...names: string[]) => mine(buildingQuery(world), names, eid => buildingTypeNames[BuildingType.id[eid]]);
const order = (what: Order) => ctx.orders.give(what);
/** Whom he has selected */
let chosen: number[] = [];
ctx.selectionManager.getSelectedEntities = () => chosen;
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

const build = (name: string) => { if (!ctx.productionSystem.getQueue(0, true).length && !ctx.finishedBuildings[0]?.length) order({ type: 'build', name }); };
const act = (...names: string[]) => { chosen = [...units(...names), ...buildings(...names)]; };

/** What a pupil does in each step of the lesson; he does it again until the next one comes. */
const does: Record<string, () => void> = {
  look: () => { ctx.scene.getCameraTarget = () => scriptPoint(ctx, 2); },
  repair: () => { const hurt = buildings('ATSmWindtrap').find(eid => Health.current[eid] < Health.max[eid]); if (hurt !== undefined && !ctx.repairingBuildings.has(hurt)) order({ type: 'repair', eids: [hurt] }); },
  harvester: () => order({ type: 'move', eids: units('Harvester'), x: 96, z: 156 }),
  pack: () => order({ type: 'pack', eids: buildings('ATConYard') }),
  drive: () => march(units('MCV'), scriptPoint(ctx, 2), false),
  unpack: () => order({ type: 'action', eids: units('MCV') }),
  barracks: () => build('ATBarracks'),
  refinery: () => build('ATRefinery'),
  five: () => train('ATInfantry', 5),
  ten: () => train('ATInfantry', 10),
  frame: () => act('ATInfantry'),
  post: () => march(units('ATInfantry'), { x: 12, z: 162 }, false),
  defend: () => {
    const { press, mark } = teacher.now ?? {};
    if (press && 'build' in press) train(press.build, 5);
    else if (mark && teacher.now?.text.startsWith('Now take')) act('ATInfantry');
    else if (mark?.light) march(units('ATInfantry'), mark, false);
  },
  scout: () => train('ATScout', 1),
  spy: () => { train('ATScout', 1); march(units('ATScout'), scriptPoint(ctx, 5), false); },
  attack: () => { act('ATInfantry'); if (units('ATInfantry').length < 6) train('ATInfantry', 10); else attack(units('ATInfantry'), scriptPoint(ctx, 6)); },
  rocks: () => { if (units('ATInfantry').length < 4) train('ATInfantry', 10); attack(units('ATInfantry'), scriptPoint(ctx, 6)); },
  base: () => attack(units('ATTrike', 'ATInfantry'), scriptPoint(ctx, 8)),
};

const clumsy = process.argv.includes('--clumsy'), patience = option('slow', clumsy ? 15 : 4) * 25;
/** His soldiers when the raiders come, how many of them fell, and the clumsy one's misfortune */
let defenders = 0, fallen = 0, unlucky = false;
EventBus.on('unit:died', ({ entityId }) => { if (last === 'defend' && Owner.playerId[entityId] === 0 && unitTypeNames[UnitType.id[entityId]] === 'ATInfantry') fallen++; });
while (!result && now() < option('minutes', 30)) {
  const tick = ctx.game.getTickCount();
  if (teacher.id !== last) {
    last = teacher.id;
    lastAt = tick;
    if (last === 'defend') defenders = units('ATInfantry').length;
    say(`${now().toFixed(2)}  ${last}`);
  }
  if (clumsy && !unlucky && last === 'defend' && teacher.asks && tick - lastAt > 250) {
    unlucky = true;
    say(`${now().toFixed(2)}      all his soldiers fall`);
    for (const eid of units('ATInfantry')) { Health.current[eid] = 0; EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 }); }
  }
  if (teacher.asks && tick % 25 === 0 && tick - lastAt > patience) does[last]?.();
  if (tick % 25 === 0) placeFinished();
  battle.step();
}
if (!result && process.argv.includes('--where')) {
  const list = (query: number[], name: (eid: number) => string) => [...query].filter(eid => Health.current[eid] > 0 && Owner.playerId[eid] < 14)
    .map(eid => `${name(eid)}/${Owner.playerId[eid]}@${Position.x[eid].toFixed(0)},${Position.z[eid].toFixed(0)}`);
  for (let i = 1; i <= 8; i++) say(`point ${i}`, scriptPoint(ctx, i));
  say(list(unitQuery(world), eid => unitTypeNames[UnitType.id[eid]]).join(' '));
  say(list(buildingQuery(world), eid => buildingTypeNames[BuildingType.id[eid]]).filter(n => !n.startsWith('ATWall')).join(' '));
}
say(result ? `${result.won ? 'won' : 'lost'} after ${result.minutes.toFixed(1)} min; in the defence ${fallen} of ${defenders} soldiers fell` : `open after ${now().toFixed(1)} min; at the step ${last}`);
process.exit(0);
