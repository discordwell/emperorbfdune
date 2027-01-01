/**
 * A whole campaign from the first mission to the last, every battle really fought by the robot:
 *   npx tsx tools/missions/war.ts AT [--difficulty=easy] [--seed=1] [--minutes=45]
 *
 * The robot heads for the nearest enemy capital. A battle without an end after --minutes counts as
 * lost. Where the campaign lets a player fight a lost battle again, the robot does, with other dice.
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { bundleBattleCode } from '../battle/bundle.mjs';
import { HOUSES, JUMP_POINT, neighbours, type House } from '../../src/campaign/Arrakis';
import type { BattleResult, CampaignBattle } from '../../src/campaign/Battle';
import { CampaignGame, type BattlePlan, type CampaignDifficulty } from '../../src/campaign/CampaignGame';
import { readGameTexts } from './texts';
import type { Report } from './code/play';

const args = process.argv.slice(2);
const option = (name: string, fallback: string) => args.find(a => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const house = args[0] as House, seed = Number(option('seed', '1')), minutes = option('minutes', '45');
const difficulty = option('difficulty', 'normal') as CampaignDifficulty;
if (!HOUSES.includes(house)) throw new Error('Which house: AT, HK or OR?');
/** Defeats in the same battle before the player gives up */
const PATIENCE = 5;

const ROOT = path.resolve(import.meta.dirname, '../..');
readGameTexts(ROOT);
const folder = mkdtempSync(path.join(tmpdir(), 'war-'));
const bundle = path.join(ROOT, `dist/tools/war-${process.pid}.mjs`);
await bundleBattleCode(path.join(import.meta.dirname, 'code/play.ts'), bundle);

function fight(battle: CampaignBattle, dice: number): Promise<Report> {
  const file = path.join(folder, 'battle.json');
  writeFileSync(file, JSON.stringify(battle));
  return new Promise(resolve => {
    execFile(process.execPath, [bundle, battle.script ?? 'no mission', `--battle=${file}`, '--json', `--difficulty=${difficulty}`, `--seed=${dice}`, `--minutes=${minutes}`],
      { maxBuffer: 1 << 26 }, (error, stdout) => {
        try { resolve(JSON.parse(stdout.trim().split('\n').at(-1)!)); }
        catch { resolve({ mission: battle.script ?? '', outcome: 'crash', minutes: 0, objectiveMet: false, said: [], forces: '', seconds: 0, error: String(error).slice(0, 400) }); }
      });
  });
}

function stepsToCapital(): number[] {
  const distance = Array<number>(34).fill(Infinity);
  const queue = HOUSES.filter(h => h !== house).map(h => JUMP_POINT[h]);
  for (const t of queue) distance[t] = 0;
  for (const t of queue) for (const n of neighbours(t)) if (distance[n] === Infinity) { distance[n] = distance[t] + 1; queue.push(n); }
  return distance;
}

const game = CampaignGame.start(house, difficulty, seed);
const distance = stepsToCapital();
const NOTHING: BattleResult = {
  won: false, objectiveMet: false, retreated: false, buildings: [], minutes: Number(minutes),
  score: { unitsKilled: 0, unitsLost: 0, buildingsKilled: 0, buildingsLost: 0, spiceHarvested: 0, built: 0 },
};
let battles = 0, won = 0, playing = 0, broken = 0;

async function play(plan: BattlePlan, attempt = 1): Promise<void> {
  const battle = game.battle(plan), { phase, chapter } = game.view();
  battles++;
  const report = await fight(battle, seed * 1000 + battles);
  if (report.error) broken++;
  if (report.result?.won) won++;
  playing += report.minutes;
  const sides = `${battle.player.house} ${battle.playerAttacks ? 'attacks' : 'defends'}${battle.enemy ? ` against ${battle.enemy.house}` : ''}`;
  console.log(`${String(battles).padStart(3)}. ${chapter.slice(0, 22).padEnd(22)} ${String(phase).padStart(2)} ${battle.mapId.padEnd(4)} ${(battle.script ?? '-').padEnd(34)} ${sides.padEnd(24)} `
    + `tech ${battle.player.tech} ${report.outcome.padEnd(5)} ${report.minutes.toFixed(1).padStart(5)} min ${report.objectiveMet ? 'goal' : '    '} ${report.error?.slice(0, 200) ?? ''}`);
  if (!report.result?.won && attempt < PATIENCE && plan.territory !== null && game.canReplay(plan)) return play(plan, attempt + 1);
  game.finish(report.result ?? NOTHING);
}

for (;;) {
  const step = game.step();
  if (step.kind === 'won' || step.kind === 'lost') {
    console.log(`${house} ${difficulty}: campaign ${step.kind}${step.kind === 'lost' ? ` (${step.reason})` : ''} after ${battles} battles, ${won} of them won, ${(playing / 60).toFixed(1)} hours of play, ${broken} broken`);
    break;
  }
  if (step.kind === 'choose-baron') game.chooseBaron(seed % 2 ? 'gunseng' : 'copec');
  else if (step.kind === 'mission') {
    if (step.defeats >= PATIENCE) game.resign();
    else await play(step.plan);
  } else if (step.kind === 'defence') await play(step.plan);
  else if (step.kind === 'player-turn') {
    const targets = game.view().territories.filter(t => t.attackable).sort((a, b) => distance[a.id] - distance[b.id]);
    await play(game.planAttack(targets[0].id));
  } else game.done();
}
rmSync(bundle);
rmSync(folder, { recursive: true, force: true });
process.exit(broken > 0 ? 1 : 0);
