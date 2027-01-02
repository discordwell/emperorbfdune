/**
 * Two machines play the same battle only with the same program and the same files of the game. People bring their own
 * files, and a page may have been open since before a new version came: the room looks at both before a battle begins.
 */
import type { SameGame } from './RoomState';

/** When the program was built (esbuild.config.js) */
declare const BUILT: number;

let texts: string[] = [], files: number | null = null;

/** What the rules are made from */
export function rulesRead(...read: string[]): void {
  texts = read;
  files = null;
}

/** Of what the rules are made from. Line ends and spaces do not count. */
function checkOf(texts: readonly string[]): number {
  let check = 7;
  for (const line of texts.join('\n').split(/\r?\n/)) for (const letter of line.trim()) check = Math.imul(check ^ letter.codePointAt(0)!, 0x5bd1e995) >>> 0;
  return check;
}

export const thisGame = (): SameGame => ({ built: typeof BUILT === 'number' ? BUILT : 0, files: files ??= checkOf(texts) });
