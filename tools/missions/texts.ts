/** The texts of the game for tools that run without a page. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { TEXT_FILES, useGameTexts } from '../../src/campaign/GameTexts';

export function readGameTexts(root: string): void {
  useGameTexts(TEXT_FILES.map(file => new TextDecoder('utf-16le').decode(readFileSync(path.join(root, 'extracted/STRINGS0001', file)))));
}
