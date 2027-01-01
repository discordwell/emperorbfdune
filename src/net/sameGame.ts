/**
 * Two machines play the same battle only with the same program and the same files of the game. People bring their own
 * files, and a page may have been open since before a new version came: the room looks at both before a battle begins.
 */
import type { SameGame } from './RoomState';

/** When the program was built (esbuild.config.js) */
declare const BUILT: number;

let files = 0;

/** What the rules are made from. Line ends and spaces do not count. */
export function rulesRead(...texts: string[]): void {
  files = 7;
  for (const line of texts.join('\n').split(/\r?\n/)) for (const letter of line.trim()) files = Math.imul(files ^ letter.codePointAt(0)!, 0x5bd1e995) >>> 0;
}

export const thisGame = (): SameGame => ({ built: typeof BUILT === 'number' ? BUILT : 0, files });
