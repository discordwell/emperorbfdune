/**
 * When a campaign battle is over, by the original's rules: a side is beaten
 * when it has neither a building that counts (walls and small windtraps do
 * not) nor an MCV. Its units do not save it. Sides made by mission scripts
 * neither win nor lose. Missions of the story end by their script alone.
 */
import type { GameContext } from '../core/GameContext';
import type { CampaignBattle } from './Battle';
import { BuildingType, Health, Owner, UnitType, buildingQuery, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { ENEMY, PLAYER } from '../simulation/Diplomacy';

/** The world burns on for a moment before the result is shown. */
const AFTERMATH = 100;
/** So long a story mission goes on for a player who can do nothing any more: help may be on its way */
const HELPLESS_TICKS = 1500;

export type Outcome = 'won' | 'lost';

export class BattleEnd {
  /** What the script says about its own goal; it does not end anything. */
  objectiveMet = false;
  private outcome: Outcome | null = null;
  private retreated = false;
  private since = 0;
  private helplessFor = 0;

  constructor(private battle: CampaignBattle) {}

  get decided(): Outcome | null {
    return this.outcome;
  }

  get playerRetreated(): boolean {
    return this.retreated;
  }

  win(ctx: GameContext): void {
    this.decide(ctx, 'won');
  }

  lose(ctx: GameContext): void {
    if (this.outcome) return;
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
    if (this.outcome) return ctx.game.getTickCount() - this.since === AFTERMATH;
    if (this.battle.special) {
      // The scripts ask for the last unit, and a lone repair vehicle kept a lost mission open for ever
      this.helplessFor = isHelpless(ctx, PLAYER) ? this.helplessFor + 1 : 0;
      if (this.helplessFor >= HELPLESS_TICKS) this.lose(ctx);
      return false;
    }
    for (const side of [PLAYER, ENEMY]) {
      if ((side === ENEMY && !this.battle.enemy) || ctx.mission?.retreat.isRetreating(side) || !isBeaten(ctx, side)) continue;
      if (side === ENEMY && ctx.mission?.computer.landsAgain(ctx)) continue;
      destroyAll(ctx, side);
      this.decide(ctx, side === PLAYER ? 'lost' : 'won');
    }
    return false;
  }
}

/** Walls, small windtraps and scenery keep nobody in the battle. */
export function countsForBattle(ctx: GameContext, building: string): boolean {
  const def = ctx.gameRules.buildings.get(building);
  return !!def && !def.excludeFromCampaignLose && def.house !== 'Incidental';
}

export function isBeaten(ctx: GameContext, side: number): boolean {
  const world = ctx.game.getWorld();
  const { buildingTypeNames, unitTypeNames } = ctx.typeRegistry;
  for (const eid of buildingQuery(world)) {
    if (Owner.playerId[eid] !== side || Health.current[eid] <= 0) continue;
    if (countsForBattle(ctx, buildingTypeNames[BuildingType.id[eid]] ?? '')) return false;
  }
  for (const eid of unitQuery(world)) {
    if (Owner.playerId[eid] === side && Health.current[eid] > 0 && unitTypeNames[UnitType.id[eid]] === 'MCV') return false;
  }
  return true;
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
    EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 });
  }
}
