/** A battle whose rules run in a worker: what the rest of the page may ask of it. */
import type { GameContext } from '../core/GameContext';
import type { Reader } from '../core/save/GameState';
import { captureBattle, captureForOther, replaceBattle, wholeBattle, type HalfBattle, type KeptBattle } from '../core/save/SaveFile';

export interface Twin {
  /** The battle as it is when the rules hear of it */
  capture(name: string, picture?: string): Promise<HalfBattle>;
  /** For a page that goes away and cannot wait: the last that the rules wrote down, and the orders since then. Null before the first time. */
  captureAtOnce(picture?: string): HalfBattle | null;
  /** For somebody else who fights the same battle */
  captureForOther(reader: Reader): Promise<HalfBattle>;
  /** Puts another state in the place of the running one, in the rules and here. */
  replace(saved: KeptBattle): Promise<void>;
  /** Runs a function where the rules are, with { ctx, ecs, game, events } and the arguments. For tests: it sees nothing of the page. */
  inRules(work: (...args: never[]) => unknown, ...args: unknown[]): Promise<unknown>;
  /** See PictureClock */
  readonly rhythm: { late: number; pace: number; behind: number };
  /** Where page and rules are not the same after one step. For tests */
  compare(): Promise<string[]>;
}

const twins = new WeakMap<GameContext, Twin>();
export const makeTwin = (ctx: GameContext, twin: Twin): void => { twins.set(ctx, twin); };
/** Undefined when the rules run on the page. */
export const twinOf = (ctx: GameContext): Twin | undefined => twins.get(ctx);

export async function takeBattle(ctx: GameContext, name: string, picture?: string): Promise<KeptBattle> {
  return twinOf(ctx)?.capture(name, picture) ?? captureBattle(ctx, name, picture);
}

export function takeAtOnce(ctx: GameContext, picture?: string): KeptBattle | null {
  const twin = twinOf(ctx);
  return twin ? twin.captureAtOnce(picture) : captureBattle(ctx, '', picture);
}

/** The state of this battle for somebody else who fights it. Its step stands in `info.tick`. */
export async function takeForOther(ctx: GameContext, reader: Reader): Promise<KeptBattle> {
  return twinOf(ctx)?.captureForOther(reader) ?? captureForOther(ctx, reader);
}

/** Puts a state that somebody else has sent into the place of the running one. The picture of it comes after that. */
export async function replaceState(ctx: GameContext, saved: KeptBattle): Promise<void> {
  const twin = twinOf(ctx);
  if (twin) await twin.replace(saved); else replaceBattle(ctx, await wholeBattle(saved));
}
