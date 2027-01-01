/**
 * Does what the second task of a battle asks for, as its line and its marks say, and tells whether the script agrees: who
 * is to die dies, who is to be reached is reached, at once and by magic. With --fail it lets the worst happen instead.
 *   npx tsx tools/missions/tasks.ts [name ...: all without one] [--fail] [--minutes=30] [--jobs=3] [--verbose]
 */
import { execFile } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { bundleBattleCode } from '../battle/bundle.mjs';
import { missionNames } from '../../src/campaign/SingleMission';
import { secondTaskOf } from '../../src/campaign/goals/SecondTasks';

const args = process.argv.slice(2), wanted = args.filter(a => !a.startsWith('--')).map(a => a.toLowerCase());
const names = missionNames().filter(name => secondTaskOf(name) && (wanted.length === 0 || wanted.includes(name.toLowerCase())));
const bundle = path.join(import.meta.dirname, `../../dist/tools/tasks-${process.pid}.mjs`);
await bundleBattleCode(path.join(import.meta.dirname, 'code/tasks.ts'), bundle);

const queue = [...names], said: string[] = [];
await Promise.all(Array.from({ length: Number(args.find(a => a.startsWith('--jobs='))?.slice(7) ?? 3) }, async () => {
  for (let name = queue.shift(); name; name = queue.shift()) {
    const mission = name;
    await new Promise<void>(resolve => {
      execFile(process.execPath, [bundle, mission, ...args.filter(a => a.startsWith('--'))], { maxBuffer: 1 << 26 }, (error, stdout) => {
        const answer = stdout.trim() || `${mission}: BROKEN ${String(error).slice(0, 300)}`;
        said.push(answer);
        console.log(answer);
        resolve();
      });
    });
  }
}));
rmSync(bundle);
const count = (word: string) => said.filter(line => line.split('\n').at(-1)!.includes(word)).length;
console.log(`${said.length} tasks: ${count(' DONE')} done, ${count(' MISSED')} missed, ${count(' OPEN')} open, ${count(' WRONG')} wrong, ${count(' BROKEN')} broken`);
