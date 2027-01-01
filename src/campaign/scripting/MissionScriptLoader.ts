/** Loads the mission scripts (.tok) of the original game. */

import { openFile } from '../../import/files';
import { TOK_SCRIPT_NAMES } from './tok/TokNames';

const cache = new Map<string, ArrayBuffer>();

/** Script names are written in every case ("ATp3M10FR", "ATP3D8TlFail"): find the file. */
export function findScript(scriptId: string): string | null {
  const wanted = scriptId.toLowerCase();
  return TOK_SCRIPT_NAMES.find(name => name.toLowerCase() === wanted) ?? null;
}

export async function loadTokScript(scriptId: string): Promise<ArrayBuffer | null> {
  const name = findScript(scriptId);
  if (!name) return null;
  const cached = cache.get(name);
  if (cached) return cached;
  const script = await openFile(`/extracted/MISSIONS0001/${name}.tok`);
  if (!script) return null;
  cache.set(name, script.buffer);
  return script.buffer;
}
