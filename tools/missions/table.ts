/**
 * Plays many missions side by side and lists how they went:
 *   npx tsx tools/missions/table.ts [name part ...] [--minutes=40] [--passive] [--jobs=6] [--out=file.json] [--lands: no missions of the story] [--exact: whole names]
 *   [--dealt: each in the chapter in which the campaign deals it, and not in the one of its name]
 * or writes docs/MISSIONS.md from a table that was played before, and from one with --passive --minutes=60 if there is one:
 *   npx tsx tools/missions/table.ts --markdown=docs/MISSIONS.md --played=a.json [--idle=b.json]
 */
import { execFile } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { bundleBattleCode } from '../battle/bundle.mjs';
import { isStory, missionNames } from '../../src/campaign/SingleMission';
import { writeMissionsDoc } from './missionsDoc';
import type { Report } from './code/play';

const args = process.argv.slice(2);
const parts = args.filter(a => !a.startsWith('--')).map(a => a.toLowerCase());
const option = (name: string) => args.find(a => a.startsWith(`--${name}=`))?.split('=')[1];
if (option('markdown')) {
  const read = (name: string) => JSON.parse(readFileSync(option(name)!, 'utf8')) as Report[];
  writeMissionsDoc(option('markdown')!, read('played'), option('idle') ? read('idle') : null);
  process.exit(0);
}
const passOn = args.filter(a => a.startsWith('--') && !/^--(jobs=|out=|lands$|exact$)/.test(a));
const names = missionNames().filter(n => !args.includes('--lands') || !isStory(n)).filter(n => parts.length === 0 || parts.some(p => (args.includes('--exact') ? n.toLowerCase() === p : n.toLowerCase().includes(p))));

// One bundle for all processes: they start in a tenth of the time
const bundle = path.join(import.meta.dirname, `../../dist/tools/play-${process.pid}.mjs`);
await bundleBattleCode(path.join(import.meta.dirname, 'code/play.ts'), bundle);

const play = (name: string) => new Promise<Report>(resolve => {
  execFile(process.execPath, [bundle, name, '--json', ...passOn], { maxBuffer: 1 << 26 },
    (error, stdout) => {
      try { resolve(JSON.parse(stdout.trim().split('\n').at(-1)!)); }
      catch { resolve({ mission: name, outcome: 'crash', minutes: 0, objectiveMet: false, said: [], forces: '', seconds: 0, error: String(error).slice(0, 300) }); }
    });
});

const reports: Report[] = [];
/** After every mission: a table takes long, and what is known shall survive its end */
const save = () => {
  reports.sort((a, b) => names.indexOf(a.mission) - names.indexOf(b.mission));
  if (option('out')) writeFileSync(option('out')!, JSON.stringify(reports, null, 1));
};
const queue = [...names];
await Promise.all(Array.from({ length: Number(option('jobs') ?? 6) }, async () => {
  for (let name = queue.shift(); name; name = queue.shift()) {
    const r = await play(name);
    reports.push(r);
    save();
    console.log(`${r.mission.padEnd(34)} ${r.outcome.padEnd(8)} ${r.minutes.toFixed(1).padStart(5)} min  ${r.objectiveMet ? 'goal' : '    '} said ${String(r.said.length).padStart(2)}  ${r.forces.slice(0, 70)} ${r.error?.slice(0, 200) ?? ''}`);
  }
}));
rmSync(bundle);
const count = (outcome: string) => reports.filter(r => r.outcome === outcome).length;
console.log(`${reports.length} missions: ${count('won')} won, ${count('lost')} lost, ${count('open')} open, ${count('error') + count('crash')} broken`);
