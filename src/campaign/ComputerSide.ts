/**
 * What the computer does in a battle for a territory beside what every
 * computer player does: it lands again when its base falls too early, and its
 * attacks are announced when the difficulty says so.
 */
import type { GameContext } from '../core/GameContext';
import type { CampaignBattle, SideHouse } from './Battle';
import { termsOf, type Terms } from '../ai/Skill';
import { place, settle, unitsWorth } from '../core/CampaignSpawn';
import { Health, Owner, Position, UnitType, buildingQuery, unitQuery } from '../core/ECS';
import { PLAYER as ME, WATCHES } from '../core/Me';
import { HOUSES, type HouseId } from '../config/skirmish';
import { ENEMY, PLAYER } from '../simulation/Diplomacy';
import { directionOf } from '../utils/Compass';
import { GameConstants } from '../utils/Constants';
import { TILE_SIZE } from '../utils/MathUtils';
import { finalTerms } from './scripting/tok/ScriptFunctions';
import { sidePosition } from './scripting/tok/ScriptPlaces';
import { pointAt } from './PointedPlaces';

const TICKS_PER_MINUTE = 1500;
/** So far from the player a landing has time to unpack */
const SAFE_LANDING = 120;

interface Spot { x: number; z: number }

/** Who would lend each great house his units, if he is not with the player */
const ALLIES: Record<'AT' | 'HK' | 'OR', SideHouse[]> = { AT: ['FR', 'IX'], HK: ['SA', 'TL'], OR: ['TL', 'IX'] };

/** The side house that stands with the computer in this battle. */
export function computersAlly(battle: CampaignBattle, { sideHouse }: Terms): SideHouse | null {
  if (!sideHouse || !battle.enemy || battle.phase < 2) return null;
  return ALLIES[battle.enemy.house].find(house => !battle.player.sideHouses.includes(house)) ?? null;
}

export class ComputerSide {
  private landings = 0;

  constructor(private battle: CampaignBattle) {}

  /** In the final battles the script's armies come first, and he himself only defends until then. */
  update(ctx: GameContext, tick: number): void {
    const from = (finalTerms(ctx)?.ownAttacks ?? 0) * TICKS_PER_MINUTE;
    if (from > 0 && tick <= from) ctx.aiPlayers[ENEMY - 1]?.setBehaviour(tick < from ? 'defensive' : 'normal');
  }

  private mcv(ctx: GameContext): number | undefined {
    return unitQuery(ctx.game.getWorld()).find(eid => Owner.playerId[eid] === ENEMY && Health.current[eid] > 0
      && ctx.typeRegistry.unitTypeNames[UnitType.id[eid]] === 'MCV');
  }

  /**
   * An attacker who loses his base before the battle has begun comes again at
   * another border, where the player is not. In the original a quick rush at
   * the lone MCV won most defences before the mission had told its story.
   */
  landsAgain(ctx: GameContext): boolean {
    const { landings: { times, beforeMinute }, firstTroops } = termsOf(ctx);
    if (this.battle.playerAttacks || this.battle.special || !this.battle.enemy) return false;
    if (this.landings >= times || ctx.game.getTickCount() > beforeMinute * TICKS_PER_MINUTE) return false;
    const door = this.openDoor(ctx), base = sidePosition(ctx, PLAYER);
    if (place(ctx, ENEMY, 'MCV', door) < 0) return false;
    this.landings++;
    for (const name of unitsWorth(ctx, this.battle.enemy, GameConstants.UNIT_VALUE_ATTACKER + firstTroops.attacker)) place(ctx, ENEMY, name, door);
    settle(ctx, ENEMY, this.battle.enemy.house, door);
    pointAt(ctx, door);
    ctx.report.say({ key: 'EnemyLandsAgain', text: `Mentat : The enemy does not give up. He has landed with a new MCV in the ${directionOf(door.x - base.x, door.z - base.z)}.` });
    return true;
  }

  /** With its reinforcements comes a new MCV when the yard is gone. */
  bringsYard(ctx: GameContext): boolean {
    return termsOf(ctx).rebuildsYard && this.mcv(ctx) === undefined && !ctx.productionSystem.ownsBuilding(ENEMY, `${this.battle.enemy!.house}ConYard`);
  }

  /** The way in that is farthest from everything the player has, one from its own territories if that is far enough. */
  private openDoor(ctx: GameContext): Spot {
    const world = ctx.game.getWorld();
    const players = [...unitQuery(world), ...buildingQuery(world)].filter(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0);
    const all = ctx.mapMetadata?.entrances ?? [];
    const own = all.filter(e => this.battle.enemy!.adjacent.includes(e.marker));
    const space = (spot: Spot) => Math.min(...players.map(eid => Math.hypot(Position.x[eid] - spot.x, Position.z[eid] - spot.z)));
    const widest = (doors: typeof all) => doors.map(e => ({ x: e.x * TILE_SIZE, z: e.z * TILE_SIZE })).sort((a, b) => space(b) - space(a))[0];
    const near = widest(own);
    return near && space(near) > SAFE_LANDING ? near : widest(all) ?? ctx.startPositions[ENEMY];
  }
}

/** Tells the player where an attack comes from and who is in it. */
export function announceAttack(ctx: GameContext, men: number[]): void {
  const { warnings } = termsOf(ctx);
  if (warnings === 'nothing' || men.length === 0) return;
  const base = sidePosition(ctx, PLAYER), middle = { x: men.reduce((sum, eid) => sum + Position.x[eid], 0) / men.length, z: men.reduce((sum, eid) => sum + Position.z[eid], 0) / men.length };
  const onFoot = men.filter(eid => ctx.gameRules.units.get(ctx.typeRegistry.unitTypeNames[UnitType.id[eid]] ?? '')?.infantry).length;
  const who = [[onFoot, 'infantry'], [men.length - onFoot, men.length - onFoot === 1 ? 'vehicle' : 'vehicles']].filter(([n]) => n).map(([n, kind]) => `${n} ${kind}`).join(' and ');
  const from = directionOf(middle.x - base.x, middle.z - base.z);
  ctx.report.say({ key: 'EnemyAttackComes', passing: true, text: `Mentat : An attack is coming from the ${from}${warnings === 'where' ? '' : `: ${who}`}.` });
}

/** In any battle he whose base it is for is told when a computer player comes with all that he could bring together. Only tells, and decides nothing. */
export function announceGreatAttack(ctx: GameContext, side: number, men: number[], at: Spot): void {
  if (WATCHES || !ctx.diplomacy.isEnemy(ME, side) || men.length === 0) return;
  const far = (owner: number) => { const { x, z } = sidePosition(ctx, owner); return Math.hypot(x - at.x, z - at.z); };
  if (ctx.sides.some((_, other) => other !== ME && ctx.diplomacy.isEnemy(other, side) && far(other) < far(ME))) return;
  const base = sidePosition(ctx, ME), middle = { x: men.reduce((sum, eid) => sum + Position.x[eid], 0) / men.length, z: men.reduce((sum, eid) => sum + Position.z[eid], 0) / men.length };
  const who = HOUSES[ctx.sides[side].prefix as HouseId]?.name ?? 'The enemy';
  ctx.report.say({ key: 'EnemyAttackComes', passing: true, text: `Mentat : ${who} attacks in force, from the ${directionOf(middle.x - base.x, middle.z - base.z)}.` });
}
