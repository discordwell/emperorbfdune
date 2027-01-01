/**
 * The goals of a battle while it runs: what is to be done now, how much of it is done, and where. The list under the
 * clock, the marks in the picture and on the radar show it.
 */
import type { GameContext } from '../../core/GameContext';
import type { CampaignBattle } from '../Battle';
import { Health } from '../../core/ECS';
import { ENEMY } from '../../simulation/Diplomacy';
import { TILE_SIZE } from '../../utils/MathUtils';
import { HOUSE_NAMES } from '../Arrakis';
import { countsForBattle } from '../BattleEnd';
import { isLesson } from '../Lesson';
import { getShortName } from '../../config/DisplayNames';
import { sidePosition } from '../scripting/tok/ScriptPlaces';
import { clock } from '../scripting/tok/ScriptFunctions';
import { Look, spotOf, type Target } from './Look';
import { STORIES, type Deed, type Goal, type Story } from './StoryGoals';

const STEPS_PER_SECOND = 25;
const FEW = 3;
/** Steps without a sight of the enemy after which it is shown where he is: once he was met, and before */
const LOST_SIGHT = 60 * STEPS_PER_SECOND, NEVER_SEEN = 180 * STEPS_PER_SECOND;
/** Steps for which a goal that is done stays in the list */
const ENJOYED = 8 * STEPS_PER_SECOND;
/** More than that are not counted: the number of a whole army goes up and down all the time and tells nothing */
const COUNTED = 12;
/** World units within which many targets have one mark */
const ONE_MARK = 12 * TILE_SIZE;

export interface GoalLine {
  id: string;
  deed: Deed;
  text: string;
  extra: boolean;
  done: boolean;
  /** "2 of 7", "4 left", "1:20 left" */
  count: string | null;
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
  /** When the player last saw something of the enemy's, and whether he ever did */
  private seen = { at: 0, ever: false };
  lines: GoalLine[] = [];
  marks: GoalMark[] = [];

  constructor(private readonly battle: CampaignBattle) {}

  update(ctx: GameContext, tick: number): void {
    if (tick % STEPS_PER_SECOND !== 1 || isLesson(this.battle)) return;
    const look = new Look(ctx, tick);
    this.lines = [];
    this.marks = [];
    const story = storyOf(this.battle);
    if (story?.sparesTheRest) look.spareTheRest(story.goals.filter(({ deed }) => deed === 'destroy').flatMap(goal => goal.targets?.(look) ?? []));
    for (const goal of story?.goals ?? (this.battle.enemy ? [this.conquest(look)] : [])) this.follow(look, goal);
  }

  /** The battle is won: everything that was asked for is done. */
  finish(): void {
    this.lines = this.lines.filter(line => !line.extra).map(line => ({ ...line, done: true, count: null }));
    this.marks = [];
  }

  private follow(look: Look, goal: Goal): void {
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
    this.lines.push({ id: goal.id, deed: goal.deed, text: typeof goal.text === 'string' ? goal.text : goal.text(look), extra: goal.extra === true, done, count: done ? null : countOf(look, goal, progress) });
    // So few that are left are shown where they hide, once the player has begun with them
    if (!done) this.mark(look, goal, goal.marked?.(look) ?? targets, goal.count === 'left' && progress.gone > 0 && left.length <= FEW);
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

  private mark(look: Look, goal: Goal, targets: Target[], isNearlyDone: boolean): void {
    const places: { x: number; z: number }[] = [];
    for (const target of targets) {
      const at = spotOf(target);
      if (goal.count === 'left' && targets.length > FEW && places.some(({ x, z }) => Math.hypot(x - at.x, z - at.z) < ONE_MARK)) continue;
      places.push(at);
      const named = typeof target === 'number' ? look.nameOf(target) : '';
      const known = !goal.search || isNearlyDone || (look.ctx.gameRules.units.has(named) ? look.visible(target) : look.explored(target));
      this.marks.push({ goal: goal.id, deed: goal.deed, target, label: goal.mark ?? getShortName(named), rough: !known, aside: goal.extra === true || goal.deed === 'protect' });
    }
  }

  /** A battle for a territory. What keeps the enemy in it is marked when little of it is left, and his base when he has been out of sight for long. */
  private conquest(look: Look): Goal {
    const { ctx, tick } = look, { buildings, units } = look.all(ENEMY);
    const needed = [...buildings.filter(eid => countsForBattle(ctx, look.nameOf(eid))), ...units.filter(eid => look.nameOf(eid) === 'MCV')];
    if ([...buildings, ...units].some(eid => look.visible(eid))) this.seen = { at: tick, ever: true };
    const few = this.seen.ever && needed.length <= FEW, heart = sidePosition(ctx, ENEMY);
    const marked = few ? needed : tick - this.seen.at > (this.seen.ever ? LOST_SIGHT : NEVER_SEEN) ? needed.filter(eid => spotOf(eid).x === heart.x && spotOf(eid).z === heart.z) : [];
    return {
      id: 'enemy', deed: 'destroy', text: `Destroy all structures and the MCV of House ${HOUSE_NAMES[this.battle.enemy!.house]}`,
      count: few ? 'left' : undefined, search: true, targets: () => needed, marked: () => marked, done: () => false,
    };
  }
}

export function storyOf(battle: CampaignBattle): Story | null {
  return (battle.script && STORIES[battle.script]) || null;
}

function countOf(look: Look, goal: Goal, { left, gone }: Progress): string | null {
  const until = goal.until?.(look);
  if (until !== undefined) return until > look.tick ? `${clock((until - look.tick) / STEPS_PER_SECOND)} left` : null;
  switch (goal.count) {
    case 'done': return gone + left.length > 1 ? `${gone} of ${gone + left.length}` : null;
    case 'left': return gone > 0 && left.length > 0 && left.length <= COUNTED ? `${left.length} left` : null;
    case 'health': return left.length > 0 ? `${Math.ceil(Health.current[left[0]] / Health.max[left[0]] * 100)}% left` : null;
    default: return null;
  }
}

/** Places get a number as well, below those of the entities */
const numberOf = (target: Target): number => (typeof target === 'number' ? target : -1 - Math.round(target.x) * 10000 - Math.round(target.z));
