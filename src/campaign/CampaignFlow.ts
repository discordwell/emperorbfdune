/**
 * Plays the campaign: asks the rules what comes now, shows it, and keeps
 * everything after each step, so that a new page can go on where this one was
 * left. A battle is not played here: `playCampaign` ends with it, and
 * `finishCampaignBattle` brings its result back, on this page or the next.
 */
import { playFilms } from '../ui/FilmPlayer';
import type { House } from './Arrakis';
import type { BattleResult, CampaignBattle } from './Battle';
import { CAMPAIGN_KEY } from './CampaignState';
import { CampaignGame, type BattlePlan, type CampaignDifficulty, type CampaignStep, type CampaignView } from './CampaignGame';
import { brief, type BriefingAnswer } from '../ui/campaign/BriefingScreen';
import type { CampaignStage } from '../ui/campaign/CampaignStage';
import { askBaron, askReplay, showEnd } from '../ui/campaign/ChoiceScreens';
import { askDefence, playerTurn, showEnemyBattle } from '../ui/campaign/MapScreen';
import { showResults } from '../ui/campaign/ResultsScreen';

/** What is kept: the rules' own state, and what only the screens need to know. */
interface Progress {
  version: 2;
  rules: unknown;
  /** The battle that is being fought */
  plan: BattlePlan | null;
  /** The enemy of the last battle, for the results */
  enemy: House | null;
  /** The player has lost this battle and may fight it again */
  lost: BattleResult | null;
  /** Units up to this level are no news */
  knownTech: number;
}

function read(): { game: CampaignGame; progress: Progress } | null {
  try {
    const progress = JSON.parse(localStorage.getItem(CAMPAIGN_KEY) ?? 'null') as Progress | null;
    return progress?.version === 2 ? { game: CampaignGame.load(progress.rules), progress } : null;
  } catch {
    return null;
  }
}

function write(game: CampaignGame, progress: Progress): void {
  localStorage.setItem(CAMPAIGN_KEY, JSON.stringify({ ...progress, rules: game.save() }));
}

/** The campaign that can be continued. */
export function savedCampaign(): CampaignView | null {
  return read()?.game.view() ?? null;
}

export function startCampaign(house: House, difficulty: CampaignDifficulty, seed = Date.now() >>> 0): void {
  write(CampaignGame.start(house, difficulty, seed), { version: 2, rules: null, plan: null, enemy: null, lost: null, knownTech: 0 });
}

/** Set from a battle of the campaign until the next page has opened the campaign again */
const RETURNS = 'ebfd_campaign_returns';

/** Does this page come after a battle of the campaign? Then the start page is passed over. Asked once. */
export function campaignGoesOn(): boolean {
  const returns = sessionStorage.getItem(RETURNS) !== null && read() !== null;
  sessionStorage.removeItem(RETURNS);
  return returns;
}

/** The battlefield calls this when a battle is over. Then `playCampaign` goes on, also on a new page. */
export function finishCampaignBattle(result: BattleResult): void {
  const saved = read();
  if (!saved?.progress.plan) throw new Error('No battle of the campaign is being fought');
  const { game, progress } = saved;
  // The missions of the story come again by themselves
  if (!result.won && progress.plan!.territory !== null && game.canReplay(progress.plan!)) {
    progress.lost = result;
  } else {
    game.finish(result);
    progress.plan = null;
  }
  write(game, progress);
}

/** The next page goes on with the campaign: with the results, or with the map when the battle was left. Then it begins anew from there. */
export function returnToCampaign(): void {
  sessionStorage.setItem(RETURNS, '1');
  window.location.replace('/');
}

/** Plays on from the storage until there is a battle to fight. Null: the player wants the main menu. */
export async function playCampaign(stage: CampaignStage): Promise<CampaignBattle | null> {
  const saved = read();
  if (!saved) return null;
  const { game, progress } = saved;

  if (progress.lost && progress.plan) {
    const again = await askReplay(stage, progress.plan, progress.lost.retreated);
    const { lost, plan } = progress;
    progress.lost = null;
    if (again) return fight(game, progress, plan);
    game.finish(lost);
    progress.plan = null;
    write(game, progress);
  }
  // Left in the middle of a battle: it begins again from the map
  progress.plan = null;

  for (;;) {
    const next = await show(stage, game, progress, game.step());
    if (next === 'menu') return null;
    if (next === 'end') {
      localStorage.removeItem(CAMPAIGN_KEY);
      return null;
    }
    if (next) return fight(game, progress, next);
    write(game, progress);
  }
}

function fight(game: CampaignGame, progress: Progress, plan: BattlePlan): CampaignBattle {
  const { house } = game.view();
  const battle = game.battle(plan);
  write(game, { ...progress, plan, enemy: plan.attacker === house ? plan.defender : plan.attacker, knownTech: Math.max(progress.knownTech, plan.tech) });
  return battle;
}

/** Shows one step and answers it. A plan: to battle with it. */
async function show(stage: CampaignStage, game: CampaignGame, progress: Progress, step: CampaignStep): Promise<BattlePlan | 'menu' | 'end' | null> {
  const consult = (plan: BattlePlan, back: boolean, defeats = 0): Promise<BriefingAnswer> =>
    brief(stage, game.view(), plan, { back, defeats, knownTech: progress.knownTech });
  switch (step.kind) {
    case 'films':
      await showFilms(stage, step.films);
      game.done();
      return null;
    case 'choose-baron':
      game.chooseBaron(await askBaron(stage));
      return null;
    case 'mission':
      switch (await consult(step.plan, false, step.defeats)) {
        case 'accept': return step.plan;
        case 'menu': return 'menu';
        default: game.resign();
      }
      return null;
    case 'player-turn': {
      let plan: BattlePlan | null = null;
      for (;;) {
        plan = await playerTurn(stage, game, plan);
        write(game, progress);
        if (!plan) return 'menu';
        if (await consult(plan, true) === 'accept') return plan;
      }
    }
    case 'enemy-battle':
      if (await showEnemyBattle(stage, game, step) === 'menu') return 'menu';
      game.done();
      return null;
    case 'defence': {
      let { plan } = step;
      for (;;) {
        const answer = await askDefence(stage, game, plan);
        write(game, progress);
        if (!answer) return 'menu';
        if (answer === 'give up') {
          game.resign();
          return null;
        }
        plan = answer.plan;
        if (await consult(plan, true) === 'accept') return plan;
      }
    }
    case 'debriefing':
      await showResults(stage, game.view(), step.debriefing, progress.enemy);
      game.done();
      return null;
    case 'won':
    case 'lost':
      await showEnd(stage, game.view(), step.kind === 'lost' ? step.reason : null);
      return 'end';
  }
}

async function showFilms(stage: CampaignStage, films: readonly string[]): Promise<void> {
  stage.sounds.silence();
  stage.hide(true);
  await playFilms(films);
  stage.hide(false);
}
