/**
 * When a campaign battle is over, by the original's rules: a side is beaten
 * when it has neither a building that counts (walls and small windtraps do
 * not) nor an MCV. Its units do not save it. Sides made by mission scripts
 * neither win nor lose. Missions of the story end by their script alone.
 */
import type { GameContext } from '../core/GameContext';
import { HOUSE_NAMES, type House } from './Arrakis';
import type { CampaignBattle } from './Battle';
import { BuildingType, Health, Owner, UnitType, buildingQuery, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { ENEMY, PLAYER } from '../simulation/Diplomacy';

/** The world burns on for a moment before the result is shown. */
const AFTERMATH = 100;
/** The death of the Emperor Worm ends the campaign, and its own scene takes ten seconds. */
const LAST_BATTLE = 13, WORM_DIES = 290;
/** So long a story mission goes on for a player who can do nothing any more: help may be on its way */
const HELPLESS_TICKS = 1500;
const WARN_EVERY = 25;
/** So many buildings that count make a base */
const A_BASE = 3;

export type Outcome = 'won' | 'lost';

export const NO_BASE_LEFT = 'Our last building has fallen, and we have no MCV. Troops alone cannot hold the field.';
const ONE_BUILDING_LEFT = 'Only one building is left to us. If it falls the battle is lost, whatever troops we have.';
const NOBODY_LEFT = 'Nobody is left who could fight or build.';

export class BattleEnd {
  /** What the script says about its own goal; it does not end anything. What it says before the first step is only where it starts. */
  objectiveMet = false;
  isObjectiveDecided = false;
  private outcome: Outcome | null = null;
  private retreated = false;
  private since = 0;
  private helplessFor = 0;
  /** What lost the battle, for the player */
  why: string | null = null;
  private warned = false;
  /** The most buildings he had at any time since the warning; a young base is no dying one */
  private most = 0;

  constructor(private battle: CampaignBattle) {}

  tellObjective(met: boolean, tick: number): void {
    this.objectiveMet = met;
    if (tick > 0) this.isObjectiveDecided = true;
  }

  get decided(): Outcome | null {
    return this.outcome;
  }

  get playerRetreated(): boolean {
    return this.retreated;
  }

  win(ctx: GameContext, beaten?: number): void {
    if (beaten !== undefined) destroyAll(ctx, beaten);
    this.decide(ctx, 'won');
  }

  lose(ctx: GameContext, why: string | null = null): void {
    if (this.outcome) return;
    this.why = why;
    if (why) ctx.report.say({ key: 'WhyLost', text: `Mentat : ${why}`, urgent: true });
    destroyAll(ctx, PLAYER);
    this.decide(ctx, 'lost');
  }

  private decide(ctx: GameContext, outcome: Outcome): void {
    if (this.outcome) return;
    this.outcome = outcome;
    this.since = ctx.game.getTickCount();
  }

  /** The end of a retreat is the end of the battle for that side. */
  onRetreat(ctx: GameContext, side: number, success: boolean): void {
    if (side === PLAYER) this.retreated = success;
    destroyAll(ctx, side);
    this.decide(ctx, side === PLAYER ? 'lost' : 'won');
  }

  /** Every tick. True once, when the result is to be shown. */
  update(ctx: GameContext): boolean {
    if (this.outcome) return ctx.game.getTickCount() - this.since === (this.outcome === 'won' && this.battle.phase === LAST_BATTLE ? WORM_DIES : AFTERMATH);
    if (this.battle.special) {
      // The scripts ask for the last unit, and a lone repair vehicle kept a lost mission open for ever
      this.helplessFor = isHelpless(ctx, PLAYER) ? this.helplessFor + 1 : 0;
      if (this.helplessFor >= HELPLESS_TICKS) this.lose(ctx, NOBODY_LEFT);
      return false;
    }
    if (ctx.game.getTickCount() % WARN_EVERY === 0) this.warnOfTheEnd(ctx);
    for (const side of [PLAYER, ENEMY]) {
      if ((side === ENEMY && !this.battle.enemy) || ctx.mission?.retreat.isRetreating(side) || !isBeaten(ctx, side)) continue;
      if (side === ENEMY && ctx.mission?.computer.landsAgain(ctx)) continue;
      if (side === PLAYER) this.lose(ctx, NO_BASE_LEFT);
      else this.win(ctx, side);
    }
    return false;
  }

  /** An army of twenty-eight was on its way to the enemy when the last barracks at home fell and the battle was over. */
  private warnOfTheEnd(ctx: GameContext): void {
    const left = ctx.mission?.retreat.isRetreating(PLAYER) || hasMcv(ctx, PLAYER) ? Infinity : countingBuildings(ctx, PLAYER).length;
    if (Number.isFinite(left)) this.most = Math.max(this.most, left);
    if (left > 1) this.warned = false;
    else if (left === 1 && !this.warned && this.most >= A_BASE) {
      this.warned = true;
      this.most = 0;
      ctx.report.say({ key: 'LastBuilding', text: `Mentat : ${ONE_BUILDING_LEFT}` });
    }
  }
}

/** What wins a battle for a territory, in the briefing and in the list of goals */
export const conquestOf = (house: House): string => `Destroy House ${HOUSE_NAMES[house]}: all buildings but Windtraps, and the MCV`;

/** Walls, small windtraps and scenery keep nobody in the battle. */
export function countsForBattle(ctx: GameContext, building: string): boolean {
  const def = ctx.gameRules.buildings.get(building);
  return !!def && !def.excludeFromCampaignLose && def.house !== 'Incidental';
}

export function isBeaten(ctx: GameContext, side: number): boolean {
  return countingBuildings(ctx, side).length === 0 && !hasMcv(ctx, side);
}

function countingBuildings(ctx: GameContext, side: number): number[] {
  return [...buildingQuery(ctx.game.getWorld())].filter(eid => Owner.playerId[eid] === side && Health.current[eid] > 0
    && countsForBattle(ctx, ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]] ?? ''));
}

export function hasMcv(ctx: GameContext, side: number): boolean {
  return [...unitQuery(ctx.game.getWorld())].some(eid => Owner.playerId[eid] === side && Health.current[eid] > 0 && ctx.typeRegistry.unitTypeNames[UnitType.id[eid]] === 'MCV');
}

/** Nobody left who fights, captures or builds, and no building that counts. */
function isHelpless(ctx: GameContext, side: number): boolean {
  if (!isBeaten(ctx, side)) return false;
  return ![...unitQuery(ctx.game.getWorld())].some(eid => {
    if (Owner.playerId[eid] !== side || Health.current[eid] <= 0) return false;
    const def = ctx.gameRules.units.get(ctx.typeRegistry.unitTypeNames[UnitType.id[eid]] ?? '');
    return !!def && (def.turretAttach !== '' || def.engineer || def.saboteur || def.infiltrator);
  });
}

export function destroyAll(ctx: GameContext, side: number): void {
  const world = ctx.game.getWorld();
  for (const eid of [...buildingQuery(world), ...unitQuery(world)]) {
    if (Owner.playerId[eid] !== side || Health.current[eid] <= 0) continue;
    Health.current[eid] = 0;
    EventBus.emit('unit:died', { entityId: eid, killerEntity: -1, isEnd: true });
  }
}
