/** Where a script of the original can miss its own moment. */
import { FUNC, VarType, type TokBlock, type TokExpr, type TokProgram, type TokStatement } from './TokTypes';

/**
 * `SideBuildingCount(GetPlayerSide()) == 7`: as soon as he has seven. Whoever defends a territory with a larger base
 * has never exactly seven, and the convoy that he was promised did not come.
 */
function asSoonAs(e: TokExpr): TokExpr {
  if (e.kind !== 'binary') return e;
  const { left, right } = e;
  const isHisBase = e.op === '==' && left.kind === 'callExpr' && left.funcId === FUNC.SideBuildingCount && left.args[0]?.kind === 'callExpr' && left.args[0].funcId === FUNC.GetPlayerSide;
  return { ...e, op: isHisBase && right.kind === 'literal' && right.value > 0 ? '>=' : e.op, left: asSoonAs(left), right: asSoonAs(right) };
}

const inBlock = (block: TokBlock): TokBlock => ({ ...block, condition: asSoonAs(block.condition), body: block.body.map(inStatement), elseBody: block.elseBody.map(inStatement) });
const inStatement = (s: TokStatement): TokStatement => (s.kind === 'block' ? inBlock(s) : s);

/**
 * The harvester of the smugglers with a bomb on it. Its smuggler speaks when it has seen one of the player's men, and 20 or 32
 * seconds later the mentat warns of the bomb. By then it stood in the base and had blown nine tenths of it up: the
 * warning was only heard by whoever had men far outside. So he speaks soon after it has come, for the player sees all of
 * its way, and the warning follows early enough to shoot it. By script, the variable with the step at which it came.
 */
const GIFTS: Record<string, number> = { atp2d11sm: 9, hkp2d12sm: 7 };
export const isGiftOfBomb = (script: string | null): boolean => (script?.toLowerCase() ?? '') in GIFTS;
/** Steps until he speaks, and from then to the warning. On the shortest way it is 600 steps until the base is in reach of the bomb */
const SPEAKS = 100, WARNS = 100;

const MEETINGS: readonly number[] = [FUNC.SideVisibleToSide, FUNC.SideNearToSide];
const NOW: TokExpr = { kind: 'callExpr', funcId: FUNC.ModelTick, args: [] };
const isNow = (e: TokExpr): boolean => e.kind === 'callExpr' && e.funcId === FUNC.ModelTick;

function meetingIn(e: TokExpr): (TokExpr & { kind: 'callExpr' }) | null {
  if (e.kind === 'binary') return meetingIn(e.left) ?? meetingIn(e.right);
  return e.kind === 'callExpr' && MEETINGS.includes(e.funcId) ? e : null;
}

function orThen(e: TokExpr, meeting: TokExpr, then: TokExpr): TokExpr {
  if (e === meeting) return { kind: 'binary', op: '||', left: e, right: then };
  return e.kind === 'binary' ? { ...e, left: orThen(e.left, meeting, then), right: orThen(e.right, meeting, then) } : e;
}

const waitsFor = (e: TokExpr, slot: number): boolean =>
  e.kind === 'binary' && ((e.op === '==' && isNow(e.left) && e.right.kind === 'var' && e.right.slot === slot) || waitsFor(e.left, slot) || waitsFor(e.right, slot));

function warnedInTime(program: TokProgram, came: number): TokProgram {
  const offer = program.find(block => meetingIn(block.condition)), meeting = offer && meetingIn(offer.condition);
  const sets = offer?.body.find(s => s.kind === 'assign' && s.value.kind === 'binary' && isNow(s.value.left));
  if (!offer || !meeting || sets?.kind !== 'assign') return program;
  const then: TokExpr = { kind: 'binary', op: '==', left: NOW, right: { kind: 'binary', op: '+', left: { kind: 'var', slot: came, varType: VarType.Int }, right: { kind: 'literal', value: SPEAKS } } };
  const warning: TokStatement = { ...sets, value: { kind: 'binary', op: '+', left: NOW, right: { kind: 'literal', value: WARNS } } };
  // From the warning on everybody shoots at it by himself
  const enemies: TokStatement[] = [meeting.args, [...meeting.args].reverse()].map(args => ({ kind: 'call', funcId: FUNC.SideEnemyTo, args }));
  return program.map(block => {
    if (block === offer) return { ...block, condition: orThen(block.condition, meeting, then), body: block.body.map(s => (s === sets ? warning : s)) };
    return waitsFor(block.condition, sets.varSlot) ? { ...block, body: [...block.body, ...enemies] } : block;
  });
}

export function repaired(program: TokProgram, script: string): TokProgram {
  const came = GIFTS[script.toLowerCase()];
  return (came === undefined ? program : warnedInTime(program, came)).map(inBlock);
}
