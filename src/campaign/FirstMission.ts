/**
 * What is different in the first mission of a campaign (ATStart, HKStart,
 * ORStart), so that it is a good first battle. Departures from the original:
 * there the raids set out at once and the enemy's dozen men stand alone, so
 * that a newcomer loses his base while the mentat still greets him, and an old
 * hand wins before he has finished.
 *
 *  - A quiet time comes first: the raid that waits on the map does not set out,
 *    and the script stops its clock after the greeting.
 *  - The enemy's base gets more guards, and they stay with it.
 *  - Help comes in at a far corner of the map, and a newcomer does not notice
 *    it: it goes to his base by itself.
 *
 * The win stays the same: palace, outpost, hangar.
 */
import type { GameContext } from '../core/GameContext';
import type { House } from './Arrakis';
import type { CampaignBattle } from './Battle';
import { termsOf } from '../ai/Skill';
import { place, unitsWorth } from '../core/CampaignSpawn';
import { BuildingType, Combat, Health, Owner, buildingQuery, hasComponent, unitQuery } from '../core/ECS';
import { PLAYER } from '../simulation/Diplomacy';
import { TILE_SIZE } from '../utils/MathUtils';
import { messageOf } from './CampaignData';
import { announceAttack } from './ComputerSide';
import { isLesson } from './Lesson';
import { placeOf, sidePosition, unusedBasePoint } from './scripting/tok/ScriptPlaces';

const TICKS_PER_SECOND = 25;
/** What the first mission may bring: no tanks yet */
const TECH = 2;
/** By this tick of the script the greeting is said and the view is back at the player's base; its first raid comes at 1000 */
const GREETED = 600;

const BEFORE_THE_BASE = 10 * TILE_SIZE;
const warning = (ctx: GameContext) => `${ctx.mission?.battle.player.house}GenEnemyApproach`;

export class FirstMission {
  /** Squads that have joined the guards */
  private sent = 0;
  /** Ticks for which the script's clock has stood still */
  private stood = 0;
  /** The side that the palace belongs to */
  private guards = -1;

  private constructor() {}

  static of(battle: CampaignBattle): FirstMission | null {
    return battle.phase === 0 && !isLesson(battle) ? new FirstMission() : null;
  }

  isQuiet(ctx: GameContext, tick: number): boolean {
    return tick < termsOf(ctx).firstMission.quietSeconds * TICKS_PER_SECOND;
  }

  /** "The enemy approaches" is said when he does, and in all three missions. */
  isTooEarly(ctx: GameContext, key: string): boolean {
    return key === warning(ctx) && this.isQuiet(ctx, ctx.game.getTickCount());
  }

  /** The script's time, or null while it stands still. */
  scriptTime(ctx: GameContext, tick: number): number | null {
    if (tick - this.stood !== GREETED || !this.isQuiet(ctx, tick)) return tick - this.stood;
    this.stood++;
    return null;
  }

  /** The guards of the palace do not march on the player, whatever the script says. */
  staysHome(side: number): boolean {
    return side === this.guards;
  }

  /** Somebody has come to help the player: he goes to stand before the base, on the side of the enemy. */
  welcome(ctx: GameContext, eid: number): void {
    if (!hasComponent(ctx.game.getWorld(), Combat, eid)) return;
    const home = sidePosition(ctx, PLAYER), from = unusedBasePoint(ctx);
    const away = Math.hypot(from.x - home.x, from.z - home.z) || 1;
    ctx.commands.execute({ type: 'attackMove', eids: [eid], x: home.x + (from.x - home.x) / away * BEFORE_THE_BASE, z: home.z + (from.z - home.z) / away * BEFORE_THE_BASE });
  }

  update(ctx: GameContext, tick: number): void {
    const { quietSeconds, squads, everySeconds, worth } = termsOf(ctx).firstMission;
    const line = tick === quietSeconds * TICKS_PER_SECOND ? messageOf(warning(ctx)) : undefined;
    if (line) {
      ctx.report.say(line);
      const guards = this.palace(ctx)?.side;
      announceAttack(ctx, [...unitQuery(ctx.game.getWorld())].filter(eid => Health.current[eid] > 0 && Owner.playerId[eid] !== guards && hasComponent(ctx.game.getWorld(), Combat, eid) && ctx.diplomacy.isEnemy(PLAYER, Owner.playerId[eid])));
    }
    if (this.sent >= squads || tick < (this.sent + 1) * everySeconds * TICKS_PER_SECOND) return;
    this.sent++;
    const palace = this.palace(ctx);
    if (!palace) return;
    this.guards = palace.side;
    // From the palace itself: the only way into these maps lies beside the player's base
    for (const name of unitsWorth(ctx, { house: palace.house, tech: TECH }, worth)) place(ctx, palace.side, name, placeOf(palace.eid));
  }

  private palace(ctx: GameContext): { eid: number; side: number; house: House } | null {
    for (const eid of buildingQuery(ctx.game.getWorld())) {
      const side = Owner.playerId[eid];
      const name = /^(AT|HK|OR)Palace$/.exec(ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]] ?? '');
      if (name && Health.current[eid] > 0 && ctx.diplomacy.isEnemy(side, 0)) return { eid, side, house: name[1] as House };
    }
    return null;
  }
}
