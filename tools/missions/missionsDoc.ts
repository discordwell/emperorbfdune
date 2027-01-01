/** Writes docs/MISSIONS.md from the results of two tables: one played by the robot, one with an idle player. */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { battleOf } from '../../src/campaign/SingleMission';
import type { Report } from './code/play';

const SHORT = 4;
const ROOT = path.resolve(import.meta.dirname, '../..');

const minutes = (r: Report | undefined, outcome: string) => (r?.outcome === outcome ? `${r.minutes.toFixed(0)} min` : r ? r.outcome === 'open' ? 'no end' : r.outcome : '');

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

export function writeMissionsDoc(file: string, played: Report[], idle: Report[]): void {
  const idleBy = new Map(idle.map(r => [r.mission, r]));
  const won = played.filter(r => r.outcome === 'won'), times = won.map(r => r.minutes).sort((a, b) => a - b);
  const middle = (at: number) => times[Math.floor(times.length * at)]?.toFixed(0) ?? '-';
  const defences = idle.filter(r => !battleOf(r.mission).playerAttacks);
  const rows = played.map(r => `| ${r.mission} | ${battleOf(r.mission).mapId} | ${minutes(r, 'won')} | ${minutes(idleBy.get(r.mission), 'lost')} | ${r.objectiveMet ? 'yes' : ''} | ${remark(r)} |`);
  writeFileSync(file, `# The missions for the territories

Written by \`tools/missions/table.ts --markdown\`; do not edit. The robot of \`tools/missions/robot.ts\` played every mission on normal
with plain good sense. "Lost when idle": the same battle with a player who gives no orders.

Won: ${won.length} of ${played.length}, half of them between ${middle(0.25)} and ${middle(0.75)} minutes.
An idle player loses ${defences.filter(r => r.outcome === 'lost').length} of ${defences.length} defences and ${idle.filter(r => r.outcome === 'lost').length} of ${idle.length} missions in all.

| Mission | Map | Won after | Lost when idle | Goal met | Remark |
|---|---|---|---|---|---|
${rows.join('\n')}
`);
}
