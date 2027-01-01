/** Writes docs/MISSIONS.md from tables: one played by the robot, one with an idle player, and two samples of a slow one. */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { battleOf } from '../../src/campaign/SingleMission';
import type { Report } from './code/play';

const SHORT = 4;
const ROOT = path.resolve(import.meta.dirname, '../..');

const won = (r: Report) => (r.outcome === 'won' ? `${r.minutes.toFixed(0)} min` : r.outcome === 'open' ? 'no end' : r.outcome);
const lostWhenIdle = (r: Report | undefined) => (!r ? '' : r.outcome === 'lost' ? `after ${r.minutes.toFixed(0)} min` : r.outcome === 'open' ? `not lost in ${r.minutes.toFixed(0)} min` : r.outcome);
const share = (list: Report[]) => `${list.filter(r => r.outcome === 'won').length} of ${list.length}`;
const inChapter = (list: Report[], chapter: number) => list.filter(r => battleOf(r.mission).phase === chapter);

/** How many of the mission's own lines were heard before it was over */
function story(r: Report): { heard: number; all: number } {
  const script = readFileSync(path.join(ROOT, 'decompiled_missions', `${r.mission}.txt`), 'latin1');
  const lines = new Set([...script.matchAll(/Message\((\w+)\)/g)].map(m => m[1]));
  const heard = new Set(r.said.map(line => line.split(' ')[1].replace(':', '')));
  return { heard: [...lines].filter(key => heard.has(key)).length, all: lines.size };
}

function remark(r: Report): string {
  if (r.error) return 'stopped with an error';
  const { heard, all } = story(r);
  return [r.outcome === 'won' && r.minutes < SHORT ? 'short' : '', all > 1 && heard <= 1 ? `story: ${heard} of ${all} lines heard` : ''].filter(Boolean).join('; ');
}

export function writeMissionsDoc(file: string, { played, idle, slowEasy, slowNormal }: Record<'played' | 'idle' | 'slowEasy' | 'slowNormal', Report[]>): void {
  const idleBy = new Map(idle.map(r => [r.mission, r]));
  const times = played.filter(r => r.outcome === 'won').map(r => r.minutes).sort((a, b) => a - b);
  const middle = (at: number) => times[Math.floor(times.length * at)]?.toFixed(0) ?? '-';
  const defences = idle.filter(r => !battleOf(r.mission).playerAttacks);
  const rows = played.map(r => `| ${r.mission} | ${battleOf(r.mission).mapId} | ${won(r)} | ${lostWhenIdle(idleBy.get(r.mission))} | ${r.objectiveMet ? 'yes' : ''} | ${remark(r)} |`);
  const line = (name: string, list: Report[]) => `| ${name} | ${[1, 2, 3].map(chapter => share(inChapter(list, chapter))).join(' | ')} | ${share(list)} |`;
  writeFileSync(file, `# The missions for the territories

Written by \`tools/missions/table.ts --markdown\`; do not edit. One game of each mission, so a single result may be luck.

| Won | Chapter 1 | Chapter 2 | Chapter 3 | All |
|---|---|---|---|---|
${line('The robot, normal', played)}
${line('A slow person, normal (sample)', slowNormal)}
${line('A slow person, easy (sample)', slowEasy)}

The robot plays with plain good sense and never sleeps; half of its wins come between minute ${middle(0.25)} and ${middle(0.75)}.
The slow person (\`--slow\`) has his barracks at about minute 4, his factory at 8 and his first tank at 9, and builds before he attacks.
A player who gives no orders at all loses ${defences.filter(r => r.outcome === 'lost').length} of ${defences.length} defences and ${idle.filter(r => r.outcome === 'lost').length} of ${idle.length} missions in all within an hour.

| Mission | Map | Won after | Lost when idle | Goal met | Remark |
|---|---|---|---|---|---|
${rows.join('\n')}
`);
}
