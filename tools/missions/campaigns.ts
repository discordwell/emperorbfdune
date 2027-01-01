/**
 * Plays whole campaigns without battles: dice say who wins.
 *
 *     npx tsx tools/missions/campaigns.ts [--seeds 60] [--win 0.7] [--met 0.6] [--difficulty normal]
 *                                         [--play mixed|random|capital|conquest] [--scripts]
 *
 * After every step it checks what must always hold, and stops at the first
 * thing that does not. It plays each campaign twice, the second time from a
 * saved game at every step, and both must come out the same.
 *
 * --play: whether the player attacks anywhere, heads for the nearest enemy
 * capital, or takes everything else first; mixed takes turns.
 * --scripts lists how often every mission came.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { HOUSES, JUMP_POINT, neighbours, type House } from '../../src/campaign/Arrakis';
import type { BattleResult, CampaignBattle } from '../../src/campaign/Battle';
import { CampaignGame, type BattlePlan, type CampaignDifficulty, type CampaignView, type DefeatReason } from '../../src/campaign/CampaignGame';
import type { Baron } from '../../src/campaign/Films';
import { MISSION_POOL } from '../../src/campaign/MissionPool';
import { missionScript } from '../../src/campaign/MissionDeck';
import { readGameTexts } from './texts';
import { DeterministicRNG } from '../../src/utils/DeterministicRNG';

const PLAYS = ['random', 'capital', 'conquest'] as const;
type Play = typeof PLAYS[number];

const { values: options } = parseArgs({
  options: {
    seeds: { type: 'string', default: '60' },
    win: { type: 'string', default: '0.7' },
    met: { type: 'string', default: '0.6' },
    difficulty: { type: 'string', default: 'normal' },
    play: { type: 'string', default: 'mixed' },
    scripts: { type: 'boolean', default: false },
  },
});
const SEEDS = Number(options.seeds);
const WIN = Number(options.win);
const MET = Number(options.met);
const DIFFICULTY = options.difficulty as CampaignDifficulty;
/** A lost mission of the story comes again. This player gives up after so many defeats. */
const PATIENCE = 6;

const ROOT = path.resolve(import.meta.dirname, '../..');
readGameTexts(ROOT);
const FILMS = new Set(['LEGALS', 'CREDITS', ...(readFileSync(path.join(ROOT, 'extracted/UI0001/MOVIES.TXT'), 'latin1').match(/[A-Z]\d\d_F\d\d/gi) ?? []).map(f => f.toUpperCase())]);
const MAPS = new Map<string, boolean>();
const hasMap = (id: string) => {
  if (!MAPS.has(id)) MAPS.set(id, existsSync(path.join(ROOT, `assets/maps/${id}.bin`)));
  return MAPS.get(id)!;
};

/** Which phase may follow which */
const PHASE_ORDER: Record<number, number[]> = { 0: [1], 1: [10], 10: [2], 2: [11], 11: [3, 14, 15], 14: [3], 15: [3], 3: [12], 12: [13], 13: [] };

interface Outcome {
  end: 'won' | DefeatReason;
  baron: Baron;
  battles: number;
  onMap: number;
  withoutScript: { attacks: number; defences: number };
  attacks: number;
  defences: number;
  /** Rounds in which nobody attacked the player */
  quietRounds: number;
  played: string[];
  offered: string[];
  /** Everything the player saw, to compare two runs */
  trace: string[];
}

class Broken extends Error {}
function must(condition: boolean, what: string): asserts condition {
  if (!condition) throw new Broken(what);
}

function checkView(view: CampaignView, before: CampaignView | null): void {
  must(view.territories.length === 33, 'not 33 territories');
  const armies = new Set<number>();
  for (const t of view.territories) {
    must(HOUSES.includes(t.owner), `T${t.id} belongs to ${t.owner}`);
    must(t.name !== '' && !!t.about?.text, `T${t.id} has no name or no line`);
    if (t.army) {
      must(t.owner === view.house, `an army stands on T${t.id}, land of ${t.owner}`);
      must(!armies.has(t.army.id), `army ${t.army.id} stands in two places`);
      armies.add(t.army.id);
    }
    if (t.attackable) must(t.owner !== view.house && !t.storm && neighbours(t.id).some(n => view.territories[n - 1].owner === view.house), `T${t.id} cannot be attackable`);
    if (t.jumpPointOf) must([t.jumpPointOf, view.house].includes(t.owner), `${t.owner} took the capital of ${t.jumpPointOf}`);
    if (t.storm) must(t.owner !== view.house && !t.jumpPointOf, `a storm over T${t.id}`);
  }
  must(view.chapter !== '', `phase ${view.phase} has no name`);
  must(new Set(view.friends).size === view.friends.length, 'a friend twice');
  if (before && before.phase !== view.phase) must(PHASE_ORDER[before.phase].includes(view.phase), `phase ${before.phase} -> ${view.phase}`);
}

function checkBattle(plan: BattlePlan, battle: CampaignBattle, view: CampaignView): void {
  must(!JSON.stringify([plan, battle]).includes('null,null,null,null'), 'holes in a battle');
  must(plan.title !== '' && plan.briefing.length > 0 && [...plan.briefing, ...plan.reports].every(t => t.text !== ''), `${plan.script}: a text is missing: ${JSON.stringify(plan.briefing)}`);
  must(hasMap(battle.mapId), `no map ${battle.mapId}`);
  must(plan.percent >= 0 && plan.percent <= 100, `${plan.percent} %`);
  if (battle.script) missionScript(battle.script);
  const { player, enemy } = battle;
  must(player.house === view.house && player.tech === view.tech && player.tech >= 2 && player.tech <= 8, `the player's side: ${JSON.stringify(player)}`);
  const attacker = battle.playerAttacks ? player : enemy;
  if (battle.special) {
    must(battle.script !== null && battle.territory === null && player.adjacent.length === 0 && player.armies === 0, 'a mission of the story brings an army');
    must((battle.phase >= 12) === (enemy !== null), `phase ${battle.phase}: who is the enemy?`);
    must(battle.attackerGetsMcv === (battle.phase >= 12), `phase ${battle.phase}: MCV`);
    if (battle.phase === 12) must(battle.mapId === `A${HOUSES.indexOf(enemy!.house) + 1}` && enemy!.house !== view.house, 'the wrong homeworld');
    return;
  }
  must(enemy !== null && enemy.house !== player.house && battle.territory !== null && battle.from !== null, 'a battle without an enemy or a place');
  must(battle.mapId === `T${battle.territory}` && attacker!.adjacent.includes(battle.from), `T${battle.territory}: the attack from T${battle.from}`);
  must(attacker!.buildings.length === 0, 'the attacker has buildings');
  must(new Set([...player.adjacent, ...enemy.adjacent]).size === player.adjacent.length + enemy.adjacent.length, 'a neighbour on both sides');
  must(enemy.tech >= 2 && enemy.tech <= 8, `enemy tech ${enemy.tech}`);
}

/** Steps to the nearest enemy capital from each territory */
function distanceToCapital(house: House): number[] {
  const distance = Array<number>(34).fill(Infinity);
  const queue = HOUSES.filter(h => h !== house).map(h => JUMP_POINT[h]);
  for (const t of queue) distance[t] = 0;
  for (const t of queue) for (const n of neighbours(t)) if (distance[n] === Infinity) { distance[n] = distance[t] + 1; queue.push(n); }
  return distance;
}

function chooseTarget(view: CampaignView, play: Play, dice: DeterministicRNG): number {
  let list = view.territories.filter(t => t.attackable);
  if (play === 'capital') {
    const distance = distanceToCapital(view.house);
    const nearest = Math.min(...list.map(t => distance[t.id]));
    list = list.filter(t => distance[t.id] === nearest);
  } else if (play === 'conquest' && list.some(t => !t.jumpPointOf)) {
    list = list.filter(t => !t.jumpPointOf);
  }
  return dice.pick(list).id;
}

/** `reload`: go on from a saved game at every step. */
function playCampaign(house: House, seed: number, play: Play, reload: boolean): Outcome {
  let game = CampaignGame.start(house, DIFFICULTY, seed);
  const dice = new DeterministicRNG(seed + 0x5eed);
  const outcome: Outcome = {
    end: 'won', baron: 'a', battles: 0, onMap: 0, withoutScript: { attacks: 0, defences: 0 }, attacks: 0, defences: 0, quietRounds: 0,
    played: [], offered: [], trace: [],
  };
  const played = new Set<string>();
  const offered = new Set<string>();
  let before: CampaignView | null = null;
  let attackedSince = true;

  const fight = (plan: BattlePlan, view: CampaignView) => {
    let decided = plan;
    for (const army of plan.armies) if (dice.chance(0.3)) decided = game.commitArmy(decided, army.id, false);
    for (const army of decided.armies) if (army.bound) must(army.committed, 'a bound army stays out');
    const battle = game.battle(decided);
    checkBattle(decided, battle, view);
    must(battle.player.armies === decided.armies.filter(a => a.committed).length, 'armies got lost on the way');
    if (battle.script && !battle.special) {
      const forced = Object.values(JUMP_POINT).includes(battle.territory!);
      must(forced || !played.has(battle.script), `${battle.script} came twice`);
      played.add(battle.script);
    }
    const won = battle.phase === 0 || dice.chance(WIN);
    const retreated = !won && battle.player.canRetreat && dice.chance(0.3);
    const kinds = ['ConYard', 'Barracks', 'Refinery', 'SmWindtrap', 'Factory', 'Hanger', 'Outpost'].slice(0, dice.int(1, 7));
    const winner = won ? battle.player.house : battle.enemy?.house ?? house;
    const result: BattleResult = {
      won, retreated, objectiveMet: dice.chance(MET), minutes: dice.int(5, 40),
      buildings: kinds.map((kind, i) => ({ type: winner + kind, x: 10 + 4 * i, z: 20, turns: 0 })),
      score: { unitsKilled: 1, unitsLost: 1, buildingsKilled: 1, buildingsLost: 1, spiceHarvested: 1, built: 1 },
    };
    if (reload) game = CampaignGame.load(JSON.parse(JSON.stringify(game.save())));
    game.finish(result);
    outcome.battles++;
    if (battle.special) return;
    outcome.onMap++;
    if (battle.playerAttacks) outcome.attacks++; else outcome.defences++;
    if (!battle.script) outcome.withoutScript[battle.playerAttacks ? 'attacks' : 'defences']++;
  };

  for (let steps = 0; ; steps++) {
    must(steps < 5000, 'the campaign does not end');
    if (reload) game = CampaignGame.load(JSON.parse(JSON.stringify(game.save())));
    const step = game.step();
    const view = game.view();
    checkView(view, before);
    outcome.trace.push(JSON.stringify([step, view]));
    must(!outcome.trace.at(-1)!.includes('undefined'), 'undefined in a step');
    before = view;
    outcome.baron = view.baron;

    switch (step.kind) {
      case 'films':
        for (const film of step.films) must(FILMS.has(film), `no film ${film}`);
        must(step.films.length > 0, 'an empty film show');
        game.done();
        break;
      case 'choose-baron':
        must(house === 'HK' && view.phase === 11, 'a baron to choose');
        game.chooseBaron(dice.chance(0.5) ? 'gunseng' : 'copec');
        break;
      case 'mission':
        if (step.defeats >= PATIENCE) game.resign();
        else fight(step.plan, view);
        break;
      case 'player-turn': {
        if (!attackedSince) outcome.quietRounds++;
        attackedSince = false;
        for (const t of view.territories) {
          if (!t.army || dice.chance(0.5)) continue;
          const moves = game.armyMoves(t.army.id);
          if (moves.length > 0) game.moveArmy(t.army.id, dice.pick(moves));
        }
        const saved = JSON.stringify(game.save());
        const targets = view.territories.filter(t => t.attackable);
        must(targets.length > 0, 'the player must attack and cannot');
        const pool = targets.filter(t => !t.jumpPointOf).map(t => game.planAttack(t.id).script).filter(s => s !== null);
        must(new Set(pool).size === pool.length, 'a mission lies in two places');
        for (const script of pool) offered.add(script);
        must(JSON.stringify(game.save()) === saved, 'looking at the targets changed the campaign');
        fight(game.planAttack(chooseTarget(view, play, dice)), view);
        break;
      }
      case 'enemy-battle':
        must(step.attacker !== house && step.defender !== house && view.territories[step.territory - 1].owner === step.defender, 'the enemies fight over the wrong land');
        game.done();
        must(game.view().territories[step.territory - 1].owner === (step.taken ? step.attacker : step.defender), 'the enemies\' battle changed nothing');
        break;
      case 'defence':
        must(!attackedSince, 'attacked twice in one round');
        attackedSince = true;
        if (dice.chance(0.15)) { game.resign(); outcome.battles++; outcome.onMap++; outcome.defences++; } else fight(step.plan, view);
        break;
      case 'debriefing': {
        const { debriefing } = step;
        must(debriefing.title !== '' && debriefing.texts.every(t => t.text !== '') && debriefing.outcome?.text !== '', 'a debriefing without words');
        must(debriefing.techAfter - debriefing.techBefore >= 0 && debriefing.techAfter - debriefing.techBefore <= 1, 'tech jumps');
        if (view.phase >= 10 || debriefing.territory === null) attackedSince = true;
        game.done();
        break;
      }
      case 'won':
      case 'lost':
        outcome.end = step.kind === 'won' ? 'won' : step.reason;
        outcome.played = [...played];
        outcome.offered = [...offered];
        return outcome;
    }
  }
}

function median(list: number[]): number {
  return [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
}
const share = (part: number, all: number) => `${Math.round(100 * part / Math.max(1, all))} %`;

function report(title: string, house: House, outcomes: Outcome[]): void {
  const won = outcomes.filter(o => o.end === 'won');
  const sum = (of: (o: Outcome) => number) => outcomes.reduce((n, o) => n + of(o), 0);
  console.log(`\n${title}: ${outcomes.length} campaigns, ${won.length} won (${share(won.length, outcomes.length)})`);
  const lengths = won.map(o => o.battles);
  if (won.length > 0) console.log(`  battles in a won campaign: ${Math.min(...lengths)} to ${Math.max(...lengths)}, median ${median(lengths)}`);
  const reasons = new Map<string, number>();
  for (const o of outcomes) if (o.end !== 'won') reasons.set(o.end, (reasons.get(o.end) ?? 0) + 1);
  if (reasons.size > 0) console.log(`  lost by: ${[...reasons].sort((a, b) => b[1] - a[1]).map(([why, n]) => `${why} ${n}`).join(', ')}`);
  console.log(`  without a script: ${share(sum(o => o.withoutScript.attacks), sum(o => o.attacks))} of the attacks, `
    + `${share(sum(o => o.withoutScript.defences), sum(o => o.defences))} of the defences; rounds without a defence: ${share(sum(o => o.quietRounds), sum(o => o.attacks))}`);

  const count = (of: (o: Outcome) => string[], name: string) => outcomes.filter(o => of(o).includes(name)).length;
  const dealt = MISSION_POOL.filter(s => /^..P\d/i.test(s.name) && !s.linkedOnly && s.players.includes(house));
  const scripts = [...dealt, ...MISSION_POOL.filter(s => dealt.some(d => d.nextIfMet === s.name || d.nextIfMissed === s.name))];
  const never = scripts.filter(s => count(o => o.played, s.name) === 0).map(s => s.name);
  console.log(`  missions that never came: ${never.length > 0 ? never.join(', ') : 'none'}`);
  if (options.scripts) {
    for (const s of scripts) {
      const lay = s.linkedOnly ? '' : `, lay on the map in ${share(count(o => o.offered, s.name), outcomes.length)}`;
      console.log(`    ${s.name.padEnd(16)} fought in ${share(count(o => o.played, s.name), outcomes.length)}${lay}`);
    }
  }
}

const began = performance.now();
let broken = 0;
for (const house of HOUSES) {
  const outcomes: Outcome[] = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    const play = options.play === 'mixed' ? PLAYS[seed % PLAYS.length] : options.play as Play;
    try {
      const outcome = playCampaign(house, seed, play, false);
      const again = playCampaign(house, seed, play, true);
      const differs = outcome.trace.findIndex((line, i) => line !== again.trace[i]);
      must(differs < 0 && outcome.trace.length === again.trace.length, `another future after loading, step ${differs}`);
      outcome.trace = [];
      outcomes.push(outcome);
    } catch (error) {
      if (!(error instanceof Broken)) throw error;
      broken++;
      console.log(`${house} seed ${seed} (${play}): ${error.message}`);
    }
  }
  if (house === 'HK') {
    report('HK for Gunseng (or before the choice)', house, outcomes.filter(o => o.baron === 'a'));
    report('HK for Copec', house, outcomes.filter(o => o.baron === 'b'));
  } else {
    report(house, house, outcomes);
  }
}
console.log(`\n${3 * SEEDS} campaigns, ${broken} broken, ${((performance.now() - began) / 1000).toFixed(1)} s`);
if (broken > 0) process.exitCode = 1;
