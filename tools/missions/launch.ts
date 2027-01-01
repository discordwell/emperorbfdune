/** Runs the code of a tool with the same stand-ins for picture and sound as tools/battle: it is bundled first. Start the tools in the root of the game. */
import path from 'node:path';
import { loadBattleCode } from '../battle/bundle.mjs';

export const launch = (name: string): Promise<unknown> => loadBattleCode(path.join(import.meta.dirname, 'code', `${name}.ts`));
