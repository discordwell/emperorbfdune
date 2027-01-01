/**
 * A mission script beside what really happened: every branch with the minute
 * in which it was first taken ("-" when never), and orders that came to nothing.
 * With --short only what was said and who came or changed sides, and what of it never did.
 *   npx tsx tools/missions/script.ts ATP1M6FR [--short] [--minutes=25] [--passive] [--difficulty=hard] [--seed=2]
 */
import { launch } from './launch';

await launch('script');
