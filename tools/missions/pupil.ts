/**
 * Plays the lesson (ATTutorial) as a pupil who does what stands on his screen
 * and nothing else, and lists every line with the moment it came:
 *   npx tsx tools/missions/pupil.ts [--minutes=30] [--slow=10] [--seed=2] [--early] [--eager] [--worm=attutorial47] [--where]
 *   npx tsx tools/missions/pupil.ts --seeds=8 [...]    one line for each of eight pupils
 * `slow`: seconds the pupil takes before he does the next thing. `early`: he repairs before he is asked to. `eager`: he
 * attacks as soon as he sees somebody. `worm`: with this line worms come up beside the enemy's posts and his own men.
 */
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launch } from './launch';

const SIDE_BY_SIDE = 2;
const seeds = Number(process.argv.find(a => a.startsWith('--seeds='))?.slice(8) ?? 0);

if (seeds === 0) await launch('pupil');
else {
  const more = process.argv.slice(2).filter(a => !a.startsWith('--seeds=')), list = Array.from({ length: seeds }, (_, i) => i + 1);
  const play = (seed: number) => new Promise<void>(done => {
    execFile(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), ...more, `--seed=${seed}`], { maxBuffer: 1e8 }, (error, out) => {
      console.log(`seed ${seed}: ${error ? String(error).slice(0, 400) : out.trim().split('\n').at(-1)}`);
      done();
    });
  });
  await Promise.all(Array.from({ length: SIDE_BY_SIDE }, async () => { for (let seed = list.shift(); seed; seed = list.shift()) await play(seed); }));
}
