/** The whole state of a running battle: what belongs to it, how it is taken and how it is put back. */
import { Vector3 } from 'three';
import type { GameContext } from '../GameContext';
import { Mind } from '../../ai/AIPlayer';
import { Army } from '../../ai/Army';
import { bookOf } from '../../ai/Book';
import { Economy } from '../../ai/Economy';
import { Ways, groundOf } from '../../ai/Ground';
import { Hands } from '../../ai/Hands';
import { OPENINGS } from '../../ai/Openings';
import { Roster } from '../../ai/Roster';
import { Settlers } from '../../ai/Settlers';
import { Sight } from '../../ai/Sight';
import { SKILLS } from '../../ai/Skill';
import { Specials } from '../../ai/Specials';
import { BattleEnd } from '../../campaign/BattleEnd';
import { ComputerSide } from '../../campaign/ComputerSide';
import { FirstMission } from '../../campaign/FirstMission';
import { Classroom } from '../../campaign/LessonSteps';
import { MissionGoals } from '../../campaign/goals/MissionGoals';
import { NoWayBack } from '../../campaign/NoWayBack';
import { Reinforcements } from '../../campaign/Reinforcements';
import { Retreat } from '../../campaign/Retreat';
import { Teacher } from '../../campaign/Teacher';
import { ScriptCamera } from '../../campaign/scripting/ScriptCamera';
import { ScriptEvents } from '../../campaign/scripting/tok/ScriptEvents';
import { ScriptObjects } from '../../campaign/scripting/tok/ScriptObjects';
import { ScriptState } from '../../campaign/scripting/tok/ScriptState';
import { Carryalls } from '../../simulation/Carryalls';
import { AttackRuns } from '../../simulation/Aircraft';
import { Navigation } from '../../simulation/Navigation';
import { Refineries } from '../../simulation/Refineries';
import { Spice } from '../../simulation/Spice';
import { Starport } from '../../simulation/Starport';
import { Damage } from '../../simulation/combat/Damage';
import { Fighters } from '../../simulation/combat/Fighters';
import { Nearby } from '../../simulation/combat/Nearby';
import { Shots } from '../../simulation/combat/Shots';
import { Sight as CombatSight } from '../../simulation/combat/Sight';
import { simRng } from '../../utils/DeterministicRNG';
import { DataPaths, readState, writeState, type Scope, type StateImage } from './StateImage';
import { captureWorld, restoreWorld } from './WorldState';

type Kind =
  | 'state'    // written with everything in it
  | 'each'     // a list of such objects
  | 'value'    // a plain value on the context itself
  | 'data'     // the game's data: does not change during a battle, referred to by path
  | 'picture'  // draws, sounds, asks or measures: referred to by name, nothing in it decides anything
  | 'method';

/** Every field of the context. A new one does not compile until it says here what it is. */
const FIELDS: Record<keyof GameContext, Kind> = {
  game: 'state', gameRules: 'data', artMap: 'data', typeRegistry: 'data', setup: 'data',
  house: 'data', opponents: 'data', sides: 'data', totalPlayers: 'value', activeMapId: 'value', mapMetadata: 'data',
  orders: 'state', commands: 'state', buildingGrid: 'state', movement: 'state', combatSystem: 'state', harvestSystem: 'state',
  productionSystem: 'state', sandwormSystem: 'state', specials: 'state', superweaponSystem: 'state', deliverySystem: 'state',
  sandstorm: 'state', crates: 'state', diplomacy: 'state', leaders: 'state', aiPlayers: 'each', victorySystem: 'state', gameStats: 'state',
  mission: 'state', missionScriptRunner: 'state', sideOrders: 'state', startPositions: 'state', sideColours: 'state',
  frozen: 'value', radarGiven: 'value',
  aircraftAmmo: 'state', rearmingAircraft: 'state', descendingUnits: 'state', processedDeaths: 'state', deferredActions: 'state',
  repairingBuildings: 'state', finishedBuildings: 'state', rising: 'state', groundSplats: 'state', popupTurrets: 'state',
  spawnUnit: 'method', spawnBuilding: 'method', sellBuilding: 'method', deferAction: 'method',
  hashTracker: 'picture', checks: 'picture',

  scene: 'state', terrain: 'state', audioManager: 'picture',

  effects: 'picture', effectsManager: 'picture', unitRenderer: 'picture', minimapRenderer: 'picture', fogOfWar: 'state',
  remembered: 'state', pipRenderer: 'state', pictures: 'picture',

  input: 'picture', selectionManager: 'state', commandManager: 'picture', picker: 'picture', buildingPlacement: 'picture',
  selectionPanel: 'picture', sidebar: 'picture', report: 'state', campaign: 'picture',
  askWhere: 'method', pushGameEvent: 'method', together: 'picture',
};

/** Classes whose objects occur inside the parts. */
const CLASSES = {
  Navigation, AttackRuns, Fighters, Nearby, CombatSight, Shots, Damage, Spice, Refineries, Carryalls, Starport,
  Mind, Army, Economy, Ways, Hands, Roster, Settlers, Sight, Specials,
  BattleEnd, ComputerSide, FirstMission, MissionGoals, NoWayBack, Teacher, Classroom, Reinforcements, Retreat, ScriptCamera, ScriptEvents, ScriptObjects, ScriptState, Vector3,
};

const fields = Object.entries(FIELDS) as [keyof GameContext, Kind][];

/** What belongs to the one who sits at this screen: where he looks, whom he has chosen. */
const OWN_LOOK: readonly (keyof GameContext)[] = ['scene', 'selectionManager'];
/** And what he has seen so far: the same for everybody who leads the same side */
const OWN_SIGHT: readonly (keyof GameContext)[] = ['fogOfWar', 'remembered', 'pipRenderer'];

/** For whom a state is meant: for this page, or for somebody else who fights the same battle, at the same side or another. */
export type Reader = 'self' | 'same side' | 'other side';

function partsOf(ctx: GameContext, reader: Reader): Map<string, object> {
  const parts = new Map<string, object>([['random', simRng], ['aiGround', groundOf(ctx)]]);
  for (const [name, kind] of fields) {
    const value = ctx[name];
    if (typeof value !== 'object' || value === null) continue;
    if (reader !== 'self' && OWN_LOOK.includes(name) || reader === 'other side' && OWN_SIGHT.includes(name)) continue;
    if (kind === 'state') parts.set(name, value);
    if (kind === 'each') (value as object[]).forEach((element, i) => parts.set(`${name}[${i}]`, element));
  }
  return parts;
}

/** What does not change during a battle, and is the same in every battle with this setup */
export function dataOf(ctx: GameContext): Record<string, object | null> {
  const { loadouts, bombs, pools } = ctx.combatSystem.arsenal;
  return {
    ...Object.fromEntries(fields.filter(([, kind]) => kind === 'data').map(([name]) => [name, ctx[name] as object | null])),
    loadouts, bombs, pools, kinds: bookOf(ctx).kinds, openings: OPENINGS, skills: SKILLS,
  };
}

/** The paths take a while to find: they are found once per battle. */
const knownPaths = new WeakMap<GameContext, DataPaths>();

function pathsOf(ctx: GameContext): DataPaths {
  let paths = knownPaths.get(ctx);
  if (!paths) {
    paths = new DataPaths(dataOf(ctx));
    knownPaths.set(ctx, paths);
  }
  return paths;
}

function scopeOf(ctx: GameContext, parts: Map<string, object>): Scope {
  const names = new Map<object, string>([...parts].map(([name, value]) => [value, name]));
  names.set(ctx, 'context').set(ctx.game.getWorld(), 'world').set(ctx.combatSystem.arsenal, 'arsenal').set(bookOf(ctx), 'book');
  ctx.aiPlayers.forEach((ai, i) => names.set(ai.note, `aiPlayers[${i}].note`));
  for (const [name, kind] of fields) {
    const value = ctx[name] as object | null;
    if (value && (kind === 'picture' || kind === 'each')) names.set(value, name);
  }
  return { names, data: pathsOf(ctx), classes: CLASSES };
}

/** The state at this moment. Changes nothing. Belongs between two ticks. */
export function captureState(ctx: GameContext, reader: Reader = 'self'): StateImage {
  const values: Record<string, unknown> = {};
  for (const key of Object.keys(ctx) as (keyof GameContext)[]) {
    if (!(key in FIELDS)) throw new Error(`Cannot save context.${key}: say in core/save/GameState.ts what it is`);
    if (FIELDS[key] === 'value') values[key] = ctx[key];
  }
  const parts = partsOf(ctx, reader);
  return writeState(scopeOf(ctx, parts), new Map([['world', captureWorld(ctx.game.getWorld())], ['values', values], ...parts]));
}

/** Puts a state into a battle that was just started with the same setup and has no entities yet. */
export function restoreState(ctx: GameContext, image: StateImage, reader: Reader = 'self'): void {
  const world = {} as ReturnType<typeof captureWorld>;
  const values = {};
  const parts = partsOf(ctx, reader);
  readState(scopeOf(ctx, parts), new Map<string, object>([['world', world], ['values', values], ...parts]), image);
  restoreWorld(ctx.game.getWorld(), world);
  Object.assign(ctx, values);
  ctx.movement.nav.mapOut();
}
