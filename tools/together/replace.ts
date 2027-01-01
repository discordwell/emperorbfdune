/** Puts an earlier state into a battle that runs, and looks whether it goes on from there as it did the first time. See replace.mjs. */
import { createBattle, step as oneStep, type Skirmish } from '../battle/battle';
import type { GameContext } from '../../src/core/GameContext';
import { captureForOther, packBattle, replaceBattle, unpackBattle } from '../../src/core/save/SaveFile';

const step = (ctx: GameContext, steps: number): void => { for (let i = 0; i < steps; i++) oneStep(ctx); };

export async function tryReplacing(root: string, skirmish: Skirmish, at: number, goOn: number): Promise<{ map: string; firstWrong: number | null; compared: number; bytes: number; takes: number; puts: number; perStep: number }> {
  const ctx = await createBattle(root, skirmish);
  step(ctx, at);
  const now = () => performance.now();
  let t = now();
  const saved = captureForOther(ctx, 'other side'), takes = now() - t;
  const file = await packBattle(saved);
  t = now();
  step(ctx, goOn);
  const perStep = (now() - t) / goOn, before = new Map(ctx.checks);
  const other = await unpackBattle(file);
  t = now();
  replaceBattle(ctx, other);
  const puts = now() - t;
  step(ctx, goOn);
  const compared = ctx.checks.filter(([tick]) => tick > at && before.has(tick)).length;
  const wrong = ctx.checks.find(([tick, hash]) => tick > at && before.get(tick) !== hash);
  return { map: skirmish.map, firstWrong: wrong ? wrong[0] - at : null, compared, bytes: file.length, takes: Math.round(takes), puts: Math.round(puts), perStep: +perStep.toFixed(2) };
}
