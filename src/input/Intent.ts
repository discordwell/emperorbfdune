import { BuildingType, Harvester, Owner, Position, hasComponent, type World } from '../core/ECS';
import type { Commands, Point, UnitOrder } from '../simulation/Commands';
import type { Cursor } from './Cursors';

/** What the pointer is over, and which keys are held. */
export interface Look {
  under: number | null;
  ground: Point | null;
  /** Shift: after what they are doing now */
  queue?: boolean;
  /** Ctrl: shoot at whatever is there */
  force?: boolean;
  /** Alt: go there whatever is there */
  goThere?: boolean;
  /** An enemy's building is shown there that may be gone: nobody has looked since */
  remembered?: boolean;
}

/** An order that waits for a click: it was chosen with a key or a button. */
export type Mode =
  /** 'route': one place after the other, until it is put away */
  | { kind: 'attackMove' | 'patrol' | 'escort' | 'rally' | 'route'; label: string }
  | Aim
  | Tool;

/** What the line of the next click says, wherever the order was chosen */
export const ATTACK_ON_THE_WAY = 'Attack on the way: choose where to', ROUTE = 'Route: choose one place after the other';

/** Something done to one's own buildings, one after the other, until it is put away. */
export interface Tool {
  kind: 'tool';
  label: string;
  cursor: 'sell' | 'repair';
  can: (eid: number) => boolean;
  act: (eid: number) => void;
}

/** A place is wanted for something special: a teleport, a palace weapon. */
export interface Aim {
  kind: 'aim';
  label: string;
  cursor: Cursor;
  act: (at: Point) => void;
  /** How far it works around the place, in world units. It is shown while one aims. */
  radius?: number;
  /** In place of the label while the circle lies here */
  says?: (at: Point) => string;
}

/** What a click would do. The pointer shows it before the click, and the click does just that. */
export interface Intent {
  cursor: Cursor;
  orders: UnitOrder[];
  act?: () => void;
  /** Where no way leads: the order for a place as near to it as they can come, which is only looked for when somebody clicks */
  towards?: { type: 'move' | 'attackMove'; eids: number[]; x: number; z: number; queue: boolean };
}

export interface Field {
  world: World;
  commands: Commands;
  player: number;
  /** Can one of them stand there, or close by? */
  canGo(eids: number[], at: Point): boolean;
  hasSpice(at: Point): boolean;
}

const NOTHING: Intent = { cursor: 'normal', orders: [] };

export function intentOf(field: Field, selected: number[], look: Look, mode: Mode | null): Intent {
  const { commands, player } = field;
  const { under, ground } = look, queue = look.queue || mode?.kind === 'route';
  const isOwn = under !== null && Owner.playerId[under] === player, isFoe = under !== null && commands.relationOf(player, under) === 'enemy';
  if (mode?.kind === 'aim') {
    return { cursor: mode.cursor, orders: [], act: ground ? () => mode.act(ground) : undefined };
  }
  if (mode?.kind === 'tool') {
    return under !== null && isOwn && mode.can(under) ? { cursor: mode.cursor, orders: [], act: () => mode.act(under) } : { cursor: 'cantMove', orders: [] };
  }
  const units = selected.filter(eid => commands.unitDef(eid));
  if (units.length === 0) return ofBuildings(field, selected, look, mode);

  if (mode?.kind === 'patrol') {
    return ground ? { cursor: 'patrol', orders: [{ type: 'patrol', eids: units, ...ground, queue }] } : NOTHING;
  }
  if (under !== null && !isFoe && mode?.kind === 'escort') {
    return { cursor: 'guard', orders: [{ type: 'escort', eids: units, target: under, queue }] };
  }
  if (look.force) return forced(commands, units, under, ground, queue);
  // Sent to fight at a building, they deal with its defenders as well
  const place = mode?.kind === 'attackMove' && isFoe && hasComponent(field.world, BuildingType, under!) ? { x: Position.x[under!], z: Position.z[under!] } : null;
  if (place && field.canGo(units, place)) return { cursor: 'attackMove', orders: [{ type: 'attackMove', eids: units, ...place, queue }] };
  if (under !== null && isFoe && !look.goThere) return against(commands, units, under, queue);
  if (under !== null && !isOwn && !mode && !look.goThere) {
    const menders = units.filter(eid => commands.canEnter(eid, under));
    if (menders.length > 0) return { cursor: commands.relationOf(player, under) === 'friend' ? 'repair' : 'capture', orders: [{ type: 'enter', eids: menders, target: under, queue }] };
    const lent = commands.relationOf(player, under) === 'friend' ? unloadAt(field, units, under, queue) : null;
    if (lent) return lent;
    // Friends and bystanders are followed. Only Ctrl shoots at them
    if (commands.unitDef(under)) return { cursor: 'guard', orders: [{ type: 'escort', eids: units, target: under, queue }] };
  }
  if (under !== null && isOwn && !mode) {
    const guests = units.filter(eid => eid !== under && commands.canEnter(eid, under));
    const go = (cursor: Intent['cursor'], eids: number[]): Intent => ({ cursor, orders: [{ type: 'enter', eids, target: under, queue }] });
    if (commands.unitDef(under)?.apc && guests.length > 0) return go('enter', guests);
    const engineers = guests.filter(eid => commands.unitDef(eid)?.engineer);
    if (engineers.length > 0) return go('repair', engineers);
    // One instructor is enough, and he does not leave an army by mistake
    if (guests.length > 0 && guests.length === units.length) return go('enter', guests.slice(0, 1));
    const home = unloadAt(field, units, under, queue);
    if (home) return home;
    if (units.length === 1 && units[0] === under) {
      const action = commands.actionOf(under);
      if (action && action !== 'selfDestruct') return { cursor: 'deploy', orders: [{ type: 'action', eids: units }] };
    }
  }
  if (!ground) return NOTHING;
  // One that is gone without our knowing is attacked like one that stands
  if (look.remembered && !mode && !look.goThere && units.some(eid => commands.isArmed(eid)) && field.canGo(units, ground)) return { cursor: 'attack', orders: [{ type: 'attackMove', eids: units, ...ground, queue }] };
  if (!field.canGo(units, ground)) return { cursor: 'cantMove', orders: [], towards: { type: mode?.kind === 'attackMove' ? 'attackMove' : 'move', eids: units, ...ground, queue } };
  if (mode?.kind === 'attackMove') return { cursor: 'attackMove', orders: [{ type: 'attackMove', eids: units, ...ground, queue }] };
  const harvests = field.hasSpice(ground) && units.every(eid => hasComponent(field.world, Harvester, eid));
  return { cursor: harvests ? 'harvest' : 'move', orders: [{ type: 'move', eids: units, ...ground, queue }] };
}

/** Harvesters bring what they have to a refinery. */
function unloadAt({ world, commands }: Field, units: number[], under: number, queue?: boolean): Intent | null {
  const harvesters = units.filter(eid => hasComponent(world, Harvester, eid));
  if (harvesters.length === 0 || !commands.buildingDef(under)?.refinery) return null;
  return { cursor: 'enter', orders: [{ type: 'move', eids: harvesters, x: Position.x[under], z: Position.z[under], queue }] };
}

/** Engineers go in, the others shoot, repair vehicles follow those; who can do nothing of this stays where it is. */
function against(commands: Commands, units: number[], target: number, queue?: boolean): Intent {
  const enter = units.filter(eid => commands.canEnter(eid, target)), enters = new Set(enter);
  const shoot = units.filter(eid => !enters.has(eid) && commands.canAttack(eid, target)), shoots = new Set(shoot);
  const orders: UnitOrder[] = [];
  if (enter.length > 0) orders.push({ type: 'enter', eids: enter, target, queue });
  if (shoot.length > 0) orders.push({ type: 'attack', eids: shoot, target, queue });
  const menders = units.filter(eid => !enters.has(eid) && commands.unitDef(eid)?.repair);
  // Behind the slowest vehicle, not behind a scout that runs ahead
  const [patient] = shoot.filter(eid => commands.unitDef(eid)?.infantry === false).sort((a, b) => commands.unitDef(a)!.speed - commands.unitDef(b)!.speed);
  if (menders.length > 0 && patient !== undefined) orders.push({ type: 'escort', eids: menders, target: patient, queue });
  // The Eye in the Sky has no gun, and a building is what it is sent to
  const flyers = units.filter(eid => !enters.has(eid) && !shoots.has(eid) && commands.unitDef(eid)?.eyeInTheSky);
  if (flyers.length > 0) orders.push({ type: 'move', eids: flyers, x: Position.x[target], z: Position.z[target], queue });
  return { cursor: shoot.length > 0 ? 'attack' : enter.length > 0 ? 'capture' : flyers.length > 0 ? 'move' : 'cantAttack', orders };
}

/** Ctrl: at whatever is there, be it one's own or bare ground. */
function forced(commands: Commands, units: number[], under: number | null, ground: Point | null, queue?: boolean): Intent {
  const target = under !== null && !units.every(eid => eid === under) ? under : null;
  const eids = units.filter(eid => target === null ? commands.isArmed(eid) : commands.canAttack(eid, target));
  if (eids.length === 0 || (target === null && !ground)) return { cursor: 'cantAttack', orders: [] };
  const order: UnitOrder = target !== null
    ? { type: 'attack', eids, target, force: true, queue } : { type: 'attackGround', eids, ...ground!, queue };
  return { cursor: 'forceFire', orders: [order] };
}

function ofBuildings(field: Field, selected: number[], look: Look, mode: Mode | null): Intent {
  const { commands, player } = field, { under, ground } = look;
  if (under !== null && commands.relationOf(player, under) === 'enemy') {
    const guns = selected.filter(eid => commands.canAttack(eid, under));
    if (guns.length > 0) return { cursor: 'attack', orders: [{ type: 'attack', eids: guns, target: under }] };
  }
  const makers = selected.filter(eid => commands.makesUnits(eid));
  if (makers.length > 0 && ground && (under === null || Owner.playerId[under] === player || mode)) {
    const place = commands.gatheringPlace(makers, ground);
    if (!place || !field.canGo(makers, place)) return { cursor: 'cantMove', orders: [] };
    return { cursor: 'rally', orders: [{ type: 'rally', eids: makers, ...place }] };
  }
  return NOTHING;
}
