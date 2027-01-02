/**
 * The goals of a battle while it runs: what is to be done now, how much of it is done, and where. The list under the
 * clock, the marks in the picture and on the radar show it.
 */
import type { GameContext } from '../../core/GameContext';
import type { CampaignBattle } from '../Battle';
import { Health } from '../../core/ECS';
import { ENEMY } from '../../simulation/Diplomacy';
import { TILE_SIZE } from '../../utils/MathUtils';
import { conquestOf, countsForBattle } from '../BattleEnd';
import { isLesson } from '../Lesson';
import { getShortName } from '../../config/DisplayNames';
import { sidePosition } from '../scripting/tok/ScriptPlaces';
import { clock } from '../scripting/tok/ScriptFunctions';
import { Look, spotOf, type Target } from './Look';
import { dangersOf, secondTaskOf, type SecondTask } from './SecondTasks';
import { STORIES, type Deed, type Goal, type Story } from './StoryGoals';

const STEPS_PER_SECOND = 25;
const FEW = 3;
/** Steps after which it is shown about where the enemy is to whoever has not found him */
const NOT_FOUND = 60 * STEPS_PER_SECOND;
/** Steps for which a goal that is done stays in the list, and a task that was missed */
const ENJOYED = 8 * STEPS_PER_SECOND, REGRETTED = 20 * STEPS_PER_SECOND;
/** The task of every battle for a territory */
const CONQUEST = 'enemy';
/** More than that are not counted: the number of a whole army goes up and down all the time and tells nothing */
const COUNTED = 12;
/** World units within which many targets have one mark */
const ONE_MARK = 12 * TILE_SIZE;

/** What it is for: it decides the battle, it helps, it is the second task that the mentat gave, or it averts something bad */
export type Worth = 'main' | 'helps' | 'second' | 'danger';

export interface GoalLine {
  id: string;
  deed: Deed;
  text: string;
  worth: Worth;
  state: 'open' | 'done' | 'missed';
  /** "2 of 7", "4 left", "1:20 left" */
  count: string | null;
  /** It warns of something: where only one line has room it is this one */
  warns?: true;
}

export interface GoalMark {
  goal: string;
  deed: Deed;
  target: Target;
  label: string;
  /** Only about there: the player has not been there yet */
  rough: boolean;
  /** Nobody has to go there: no arrow leads to it from afar */
  aside: boolean;
  /** The heart of a base: its arrow would be in the way of a fight there */
  rests: boolean;
}

interface Progress {
  /** Who was meant at the last look: entities, or a number for each place */
  left: number[];
  gone: number;
  /** Since when it is done */
  doneAt: number | null;
}

export class MissionGoals {
  private progress = new Map<string, Progress>();
  /** The player has found a building of the enemy's */
  private hasFound = false;
  private missedAt: number | null = null;
  lines: GoalLine[] = [];
  marks: GoalMark[] = [];

  constructor(private readonly battle: CampaignBattle) {}

  /** The second task is beyond reach now. */
  get hasMissed(): boolean {
    return this.missedAt !== null;
  }

  update(ctx: GameContext, tick: number): void {
    if (tick % STEPS_PER_SECOND !== 1 || isLesson(this.battle)) return;
    const look = new Look(ctx, tick);
    this.lines = [];
    this.marks = [];
    const story = storyOf(this.battle);
    if (story?.sparesTheRest) look.spareTheRest(story.goals.filter(({ deed }) => deed === 'destroy').flatMap(goal => goal.targets?.(look) ?? []));
    for (const goal of story?.goals ?? (this.battle.enemy ? [this.conquest(look)] : [])) this.follow(look, goal);
    const task = secondTaskOf(this.battle.script);
    if (task) this.second(look, task);
    for (const goal of dangersOf(this.battle.script)) this.follow(look, goal);
    // A hundred men were on their way to the second task when a few others shot the last refinery, and the battle was over
    const last = this.lines.find(({ id }) => id === CONQUEST), isOpen = this.lines.some(({ worth, state, deed }) => worth === 'second' && state === 'open' && deed !== 'protect' && deed !== 'hold');
    if (last && isOpen && (this.progress.get(CONQUEST)?.left.length ?? 0) <= FEW && this.hasFound) Object.assign(last, { text: 'Bonus first: the last structure ends the battle', warns: true });
  }

  /** The battle is over: when it is won, everything that decided it is done. The second task is as the script left it. */
  finish(won: boolean, objectiveMet: boolean): void {
    const task = secondTaskOf(this.battle.script);
    this.lines = this.lines.filter(({ worth }) => worth === 'main').map(line => (won ? { ...line, state: 'done', count: null } : line));
    if (task) this.lines.push(endOf(task, objectiveMet));
    this.marks = [];
  }

  private second(look: Look, task: SecondTask): void {
    if (look.met === null && task.met?.(look)) look.ctx.mission!.end.tellObjective(true, look.tick);
    // The script may think better of it: a refinery that the enemy took back can be taken again
    if (look.met !== false && (look.met || !task.lost?.(look))) this.missedAt = null;
    else {
      this.missedAt ??= look.tick;
      if (look.tick - this.missedAt <= REGRETTED) this.lines.push(endOf(task, false));
      return;
    }
    for (const goal of task.goals) this.follow(look, goal, 'second');
  }

  private follow(look: Look, goal: Goal, from: 'main' | 'second' = 'main'): void {
    const old = this.progress.get(goal.id);
    // The player may have done the next thing before this one: then nobody asks for it any more
    if (goal.when && !goal.when(look) && (old?.doneAt ?? null) === null) return;
    const targets = goal.targets?.(look) ?? [], left = targets.map(numberOf);
    const progress = old ?? { left, gone: 0, doneAt: null };
    this.progress.set(goal.id, progress);
    if (progress.doneAt === null || goal.count === 'left') this.check(look, goal, progress, left);
    const done = progress.doneAt !== null;
    // What an engineer is to take, idle men would shoot to pieces
    if (goal.deed === 'take') for (const target of targets) if (typeof target === 'number' && look.isEnemy(target)) look.ctx.combatSystem.spared.add(target);
    if (done && look.tick - progress.doneAt! > ENJOYED) return;
    const worth = goal.danger ? 'danger' : goal.extra ? 'helps' : from;
    this.lines.push({ id: goal.id, deed: goal.deed, text: typeof goal.text === 'string' ? goal.text : goal.text(look), worth, state: done ? 'done' : 'open', count: done ? null : countOf(look, goal, progress) });
    // So few that are left are shown where they hide, once the player has begun with them
    if (!done) this.mark(look, goal, worth, goal.marked?.(look) ?? targets, goal.count === 'left' && progress.gone > 0 && left.length <= FEW);
  }

  private check(look: Look, goal: Goal, progress: Progress, left: number[]): void {
    // An MCV that becomes a yard is one and the same
    const fresh = left.filter(one => !progress.left.includes(one)).length, lost = progress.left.filter(one => !left.includes(one)).length;
    progress.gone += Math.max(0, lost - fresh);
    progress.left = left;
    const done = goal.done ? goal.done(look) : progress.gone > 0 && left.length === 0;
    if (!done) progress.doneAt = null;
    else progress.doneAt ??= look.tick;
  }

  private mark(look: Look, goal: Goal, worth: Worth, targets: Target[], isNearlyDone: boolean): void {
    const places: { x: number; z: number }[] = [];
    for (const target of targets) {
      const at = spotOf(target);
      if (goal.count === 'left' && targets.length > FEW && places.some(({ x, z }) => Math.hypot(x - at.x, z - at.z) < ONE_MARK)) continue;
      places.push(at);
      const named = typeof target === 'number' ? look.nameOf(target) : '';
      const known = !goal.search || isNearlyDone || (look.ctx.gameRules.units.has(named) ? look.visible(target) : look.explored(target));
      // Nobody has to be led to what he keeps at home
      const isAtHome = goal.deed === 'protect' && (worth === 'main' || (typeof target === 'number' && !look.notOurs(target)));
      const label = typeof goal.mark === 'function' ? goal.mark(target) : goal.mark ?? (goal.deed === 'destroy' ? `Enemy ${getShortName(named)}` : getShortName(named)); // the player has a Con. Yard too, and it may lie where the arrow stands
      this.marks.push({ goal: goal.id, deed: goal.deed, target, label, rough: !known, aside: worth === 'helps' || isAtHome, rests: goal.id === CONQUEST && this.progress.get(CONQUEST)!.left.length > FEW });
    }
  }

  /**
   * A battle for a territory. The heart of the enemy's base is marked from the moment that he is found, or about where it is
   * after a minute, and what keeps him in the battle when little of it is left. Once only a base out of sight had its mark:
   * one turret far from it was enough, and the player with 160 men did not know where to go.
   */
  private conquest(look: Look): Goal {
    const { ctx, tick } = look, { buildings, units } = look.all(ENEMY);
    const needed = [...buildings.filter(eid => countsForBattle(ctx, look.nameOf(eid))), ...units.filter(eid => look.nameOf(eid) === 'MCV')];
    this.hasFound ||= buildings.some(eid => look.visible(eid));
    const at = sidePosition(ctx, ENEMY), heart = needed.find(eid => spotOf(eid).x === at.x && spotOf(eid).z === at.z) ?? needed[0];
    const marked = this.hasFound && needed.length <= FEW ? needed : heart !== undefined && (this.hasFound || tick > NOT_FOUND) ? [heart] : [];
    return {
      id: CONQUEST, deed: 'destroy', text: conquestOf(this.battle.enemy!.house),
      count: this.hasFound ? 'left' : undefined, search: true, targets: () => needed, marked: () => marked, done: () => false,
    };
  }
}

export function storyOf(battle: CampaignBattle): Story | null {
  return (battle.script && STORIES[battle.script]) || null;
}

const endOf = ({ text, goals }: SecondTask, isMet: boolean): GoalLine => ({ id: 'second', deed: goals[0].deed, text, worth: 'second', state: isMet ? 'done' : 'missed', count: null });

function countOf(look: Look, goal: Goal, { left, gone }: Progress): string | null {
  const until = goal.until?.(look);
  if (until !== undefined) return until > look.tick ? `${clock((until - look.tick) / STEPS_PER_SECOND)} left` : null;
  if (typeof goal.count === 'function') return goal.count(look);
  switch (goal.count) {
    case 'done': return gone + left.length > 1 ? `${gone} of ${gone + left.length}` : null;
    case 'left': return gone > 0 && left.length > 0 && left.length <= COUNTED ? `${left.length} left` : null;
    case 'health': {
      const share = left.length > 0 ? Math.ceil(Health.current[left[0]] / Health.max[left[0]] * 100) : 0;
      return share > 0 && (share < 100 || goal.deed === 'destroy') ? `${share}% left` : null;
    }
    default: return null;
  }
}

/** Places get a number as well, below those of the entities */
const numberOf = (target: Target): number => (typeof target === 'number' ? target : -1 - Math.round(target.x) * 10000 - Math.round(target.z));
