/**
 * What a script will call a failure, read from its own lines: the time at which it ends the battle or
 * gives up the goal, and who must not reach a certain place. Only what its other conditions allow at
 * this moment counts, so nothing is told before the script itself has come to it.
 */
import { FUNC, type TokBlock, type TokExpr, type TokFuncCallExpr, type TokProgram, type TokStatement } from './TokTypes';

/** `defeat`: the battle ends. Else only the goal of the mission is lost. */
export type Failure = { defeat: boolean } & (
  | { kind: 'time'; at: TokExpr; guards: TokExpr[] }
  | { kind: 'flight'; who: TokFuncCallExpr; guards: TokExpr[] }
);

/** Whoever is named first in these must not get there */
const ARRIVALS: ReadonlySet<number> = new Set([FUNC.SideNearToSideBase, FUNC.SideNearToPoint, FUNC.ObjectNearToSideBase]);
/** Functions that can be asked at any time and change nothing */
const HARMLESS: ReadonlySet<number> = new Set([
  ...ARRIVALS, FUNC.ModelTick, FUNC.Multiplayer, FUNC.GetPlayerSide, FUNC.GetEnemySide, FUNC.GetSecondPlayerSide, FUNC.GetObjectSide, FUNC.GetSidePosition,
  FUNC.GetObjectPosition, FUNC.SideUnitCount, FUNC.SideBuildingCount, FUNC.SideObjectCount, FUNC.ObjectValid, FUNC.ObjectDestroyed, FUNC.ObjectNearToSide, FUNC.SideNearToSide,
  FUNC.ObjectVisibleToSide, FUNC.SideVisibleToSide, FUNC.Neg, FUNC.NormalConditionLose,
]);

export function failuresOf(program: TokProgram): Failure[] {
  const failures: Failure[] = [];
  const look = (block: TokBlock, outer: TokExpr[]): void => {
    const conditions = [...outer, ...conjuncts(block.condition)];
    const defeat = block.body.some(s => s.kind === 'call' && s.funcId === FUNC.EndGameLose);
    const gaveUp = block.body.some(s => s.kind === 'call' && s.funcId === FUNC.MissionOutcome && isFalse(s.args[0]));
    if ((defeat || gaveUp) && conditions.every(isHarmless)) {
      for (const condition of conditions) {
        const guards = conditions.filter(other => other !== condition), at = timeIn(condition), who = arrivalIn(condition);
        if (at && !guards.some(isTrueTooSoon)) failures.push({ kind: 'time', defeat, at, guards });
        else if (who) failures.push({ kind: 'flight', defeat, who, guards });
      }
    }
    for (const inner of nested(block.body)) look(inner, conditions);
  };
  for (const block of program) look(block, []);
  return failures;
}

/** Variables that the script shows as a clock */
export function shownCounters(program: TokProgram): Set<number> {
  const slots = new Set<number>();
  const look = (block: TokBlock): void => {
    for (const s of block.body) if (s.kind === 'call' && s.funcId === FUNC.TimerMessage && s.args[0]?.kind === 'var') slots.add(s.args[0].slot);
    nested(block.body).forEach(look);
  };
  program.forEach(look);
  return slots;
}

/** Variables that hold an object with whose fall the battle is lost: `if (ObjectDestroyed(v106) == TRUE || ...) ... EndGameLose()` */
export function vitalObjects(program: TokProgram): Set<number> {
  const slots = new Set<number>();
  const endsIn = (body: readonly TokStatement[]): boolean => body.some(s => (s.kind === 'call' ? s.funcId === FUNC.EndGameLose : s.kind === 'block' && endsIn(s.body)));
  const gone = (e: TokExpr): number[] => {
    if (e.kind !== 'binary') return [];
    if (e.op === '||' || e.op === '&&') {
      const left = gone(e.left), right = gone(e.right);
      // Of two engineers one may fall
      return e.op === '&&' && left.length > 0 && right.length > 0 ? [] : [...left, ...right];
    }
    if (e.op !== '==' || e.left.kind !== 'callExpr' || e.left.args[0]?.kind !== 'var') return [];
    const isFall = e.left.funcId === FUNC.ObjectDestroyed || e.left.funcId === FUNC.EventObjectDestroyed;
    return (isFall ? !isFalse(e.right) : e.left.funcId === FUNC.ObjectValid && isFalse(e.right)) ? [e.left.args[0].slot] : [];
  };
  const look = (block: TokBlock): void => {
    if (endsIn(block.body)) for (const slot of gone(block.condition)) slots.add(slot);
    nested(block.body).forEach(look);
  };
  program.forEach(look);
  return slots;
}

/** Variables that count down to a defeat: `if (v72 == 0) EndGameLose()` */
export function fatalCounters(program: TokProgram): Set<number> {
  const slots = new Set<number>();
  const look = (block: TokBlock, outer: TokExpr[]): void => {
    const conditions = [...outer, ...conjuncts(block.condition)];
    if (block.body.some(s => s.kind === 'call' && s.funcId === FUNC.EndGameLose)) {
      for (const e of conditions) if (e.kind === 'binary' && e.op === '==' && e.left.kind === 'var' && e.right.kind === 'literal' && e.right.value === 0) slots.add(e.left.slot);
    }
    for (const inner of nested(block.body)) look(inner, conditions);
  };
  for (const block of program) look(block, []);
  return slots;
}

/** A time at which the script sends somebody against the player: a side that stands there already, or men whom it makes in the same moment */
export interface March {
  at: number;
  /** `towards`: whom they hunt, if the script names one */
  sides: { side: TokExpr; towards?: TokExpr }[];
  /** `nameless`: the script keeps no hold of him, see `thinRaids` */
  made: { side: TokExpr; type: TokExpr; spot: TokExpr; nameless: boolean }[];
  /** Sides that become his enemies only then */
  foes: TokExpr[];
  guards: TokExpr[];
}

const HUNTS: ReadonlySet<number> = new Set([FUNC.SideAIAggressive, FUNC.SideAIAggressiveTowards]);
const MAKES: ReadonlySet<number> = new Set([FUNC.NewObject, FUNC.NewObjectOffsetOrientation]);

export function marchesOf(program: TokProgram): March[] {
  const marches: March[] = [];
  const look = (block: TokBlock, outer: TokExpr[]): void => {
    const conditions = [...outer, ...conjuncts(block.condition)], calls = block.body.flatMap(callIn);
    const at = conditions.map(timeIn).find(time => time?.kind === 'literal'), guards = conditions.filter(e => timeIn(e) === null);
    const sides = calls.filter(({ funcId }) => HUNTS.has(funcId)).map(({ args: [side, towards] }) => ({ side, towards }));
    if (at?.kind === 'literal' && sides.length > 0 && guards.every(isHarmless)) marches.push({
      at: at.value, sides, guards, made: calls.filter(({ funcId }) => MAKES.has(funcId)).map(({ funcId, args: [side, type, spot], isKept }) => ({ side, type, spot, nameless: funcId === FUNC.NewObject && !isKept })),
      foes: calls.filter(({ funcId }) => funcId === FUNC.SideEnemyTo).map(({ args }) => args[0]),
    });
    for (const inner of nested(block.body)) look(inner, conditions);
  };
  for (const block of program) look(block, []);
  return marches.sort((a, b) => a.at - b.at);
}

/** `NewObject(...)` and `v85 = NewObject(...)` */
function callIn(s: TokStatement): { funcId: number; args: TokExpr[]; isKept: boolean }[] {
  return s.kind === 'call' ? [{ ...s, isKept: false }] : s.kind === 'assign' && s.value.kind === 'callExpr' ? [{ ...s.value, isKept: true }] : [];
}

/**
 * What of a condition that held led here: all parts of an `&&`, and of an `||` those that are true. The parts of an `&&`
 * are not asked again: a script often sets its own mark ("said already") before it ends the battle.
 */
export function causesOf(condition: TokExpr, holds: (e: TokExpr) => boolean): TokExpr[] {
  if (condition.kind !== 'binary' || (condition.op !== '&&' && condition.op !== '||')) return [condition];
  const parts = [condition.left, condition.right];
  return (condition.op === '&&' ? parts : parts.filter(holds)).flatMap(e => causesOf(e, holds));
}

const nested = (body: readonly TokStatement[]): TokBlock[] => body.filter((s): s is TokBlock => s.kind === 'block');
const isFalse = (e: TokExpr | undefined): boolean => (e?.kind === 'bool' && !e.value) || (e?.kind === 'literal' && e.value === 0);

function conjuncts(e: TokExpr): TokExpr[] {
  return e.kind === 'binary' && e.op === '&&' ? [...conjuncts(e.left), ...conjuncts(e.right)] : [e];
}

function isHarmless(e: TokExpr): boolean {
  if (e.kind === 'binary') return isHarmless(e.left) && isHarmless(e.right);
  return e.kind !== 'callExpr' || (HARMLESS.has(e.funcId) && e.args.every(isHarmless));
}

/** True also while somebody has not come yet, or a clock has not been set: until the time is there nobody knows whether it will hold. */
function isTrueTooSoon(e: TokExpr): boolean {
  if (e.kind !== 'binary' || e.op !== '==' || !isFalse(e.right)) return false;
  return e.left.kind === 'callExpr' ? e.left.funcId !== FUNC.Multiplayer : e.left.kind === 'var' && e.right.kind === 'literal';
}

/** `ModelTick() == v10`: the time at which it happens. Not `== 0`, which sets a mission up. */
function timeIn(e: TokExpr): TokExpr | null {
  if (e.kind !== 'binary' || !['==', '>', '>='].includes(e.op) || e.left.kind !== 'callExpr' || e.left.funcId !== FUNC.ModelTick) return null;
  return e.right.kind === 'literal' && e.right.value < 1500 ? null : e.right;
}

function arrivalIn(e: TokExpr): TokFuncCallExpr | null {
  const asked = e.kind === 'binary' && e.op === '==' && e.right.kind === 'bool' && e.right.value ? e.left : e;
  return asked.kind === 'callExpr' && ARRIVALS.has(asked.funcId) ? asked : null;
}
