/** Writes docs/MISSIONS.md from a table played by the robot, and one with an idle player when there is one. */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { battleOf, isStory } from '../../src/campaign/SingleMission';
import { isLesson } from '../../src/campaign/Lesson';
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

export function writeMissionsDoc(file: string, all: Report[], idle: Report[] | null): void {
  const stories = all.filter(r => isStory(r.mission) && !isLesson(battleOf(r.mission))), played = all.filter(r => !isStory(r.mission));
  const idleBy = new Map(idle?.map(r => [r.mission, r])), columns = ['Mission', 'Map', 'Won after', ...idle ? ['Lost when idle'] : [], 'Goal met', 'Remark'];
  const row = (cells: string[]) => `| ${cells.join(' | ')} |`, head = `${row(columns)}\n|${'---|'.repeat(columns.length)}`;
  const line = (r: Report) => row([r.mission, battleOf(r.mission).mapId, won(r), ...idle ? [lostWhenIdle(idleBy.get(r.mission))] : [], r.objectiveMet ? 'yes' : '', remark(r)]);
  const times = played.filter(r => r.outcome === 'won').map(r => r.minutes).sort((a, b) => a - b), middle = (at: number) => times[Math.floor(times.length * at)]?.toFixed(0) ?? '-';
  const lost = (list: Report[]) => `${list.filter(r => r.outcome === 'lost').length} of ${list.length}`, lands = idle?.filter(r => !isStory(r.mission));
  writeFileSync(file, `# The missions

Written by \`tools/missions/table.ts --markdown\`; do not edit. One game of each mission on normal, so a single result may be luck.

| Won by the robot | Chapter 1 | Chapter 2 | Chapter 3 | All | The story |
|---|---|---|---|---|---|
| | ${[1, 2, 3].map(chapter => share(inChapter(played, chapter))).join(' | ')} | ${share(played)} | ${share(stories)} |

The robot plays with plain good sense and never sleeps; half of its wins come between minute ${middle(0.25)} and ${middle(0.75)}.
${lands ? `A player who gives no orders at all loses ${lost(lands.filter(r => !battleOf(r.mission).playerAttacks))} defences and ${lost(lands)} missions in all within an hour.\n` : ''}
## The missions of the story

${head}
${stories.map(line).join('\n')}

## The missions for the territories

${head}
${played.map(line).join('\n')}
`);
}
