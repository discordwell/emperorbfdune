import { expect, it } from 'vitest';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { loadBattleCode, root } from '../../tools/battle/bundle.mjs';

it.skipIf(!existsSync(resolve(root, 'extracted')))('special units and weapons do on a real map what they should', async () => {
  const { play } = await loadBattleCode(resolve(root, 'tools/battle/scenes.ts'));
  const lines: string[] = [];
  await play(root, [], (line: string) => lines.push(line));
  expect(lines.filter(line => line.includes('WRONG'))).toEqual([]);
}, 120_000);
