/** Where a script of the original can miss its own moment. */
import { FUNC, type TokBlock, type TokExpr, type TokProgram, type TokStatement } from './TokTypes';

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

export const repaired = (program: TokProgram): TokProgram => program.map(inBlock);
