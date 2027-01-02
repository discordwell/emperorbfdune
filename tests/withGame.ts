/** `it` and `describe` for tests that play with the files of the original game: they are left out where those files are missing. */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe as always, it as every } from 'vitest';

const isMissing = !existsSync(resolve(import.meta.dirname, '../extracted'));
export const it = every.skipIf(isMissing), describe = always.skipIf(isMissing);
