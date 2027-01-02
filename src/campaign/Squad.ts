/**
 * The squad of the Harkonnen on the Heighliner has no base and seven ships to destroy among 160 barrels. In the original one
 * of them could end ten minutes of play: a ship blew up, the barrels beside it went off, and nobody of those who had shot at it was left.
 */
import type { GameContext } from '../core/GameContext';
import type { Battlefield } from './Battlefield';
import type { CampaignBattle } from './Battle';
import { termsOf } from '../ai/Skill';
import { place, turnsFrom } from '../core/CampaignSpawn';
import { BuildingType, Health, Owner, buildingQuery, unitQuery } from '../core/ECS';
import { footprintOf } from '../simulation/BuildingGrid';
import { PLAYER } from '../simulation/Diplomacy';
import { pointAt } from './PointedPlaces';
import { scriptPoint } from './scripting/tok/ScriptPlaces';

const isIts = (battle: CampaignBattle): boolean => battle.script === 'HHK Heighliner Mission';

/** Tiles to which the blast of a barrel reaches */
const BLAST = 4;

/** Is a barrel at this place, in tiles, left out, because it would go off with a ship that has to fall? */
export function barrelsBesideShips(ctx: GameContext, { objects }: Battlefield, battle: CampaignBattle): (x: number, z: number) => boolean {
  if (!isIts(battle) || termsOf(ctx).heighliner.barrelsAtShips) return () => false;
  const ships = objects.filter(([name]) => /^(AT|OR)FactoryFrigate$/.test(name)).map(([name, , x, z, turns]) => {
    const { w, h } = footprintOf(ctx.gameRules.buildings.get(name)!, turnsFrom(turns)).body;
    return { x, z, w, h };
  });
  return (x, z) => ships.some(ship => Math.hypot(Math.max(0, Math.abs(x - ship.x) - ship.w / 2), Math.max(0, Math.abs(z - ship.z) - ship.h / 2)) <= BLAST);
}

/** With so few left nobody brings down a ship any more */
const TOO_FEW = 3;
const NEW_MEN = ['HKTrooper', 'HKTrooper', 'HKTrooper', 'HKLightInf', 'HKLightInf', 'HKLightInf'];
/** They are as well trained as the first ones */
const RANKS = 3;
/** The place before their own ship, where the script sets down the others */
const LANDING = 1;

/** With less of its health left an Ordos ship is about to fall, and its crew comes out */
const FALLING = 0.7;
const LOOK_EVERY = 25;

export class Squad {
  private sent = 0;
  private warned = false;

  static of(battle: CampaignBattle): Squad | null { return isIts(battle) ? new Squad() : null; }

  /** Before the script looks, for which the battle ends with the last man. */
  update(ctx: GameContext, tick: number): void {
    if (tick === 0) return;
    this.relieve(ctx);
    if (!this.warned && tick % LOOK_EVERY === 0) this.warn(ctx);
  }

  private relieve(ctx: GameContext): void {
    const { relief } = termsOf(ctx).heighliner;
    if (this.sent >= relief) return;
    if (unitQuery(ctx.game.getWorld()).filter(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0).length > TOO_FEW) return;
    this.sent++;
    const at = scriptPoint(ctx, LANDING);
    for (const name of NEW_MEN) ctx.combatSystem.promote(place(ctx, PLAYER, name, at), RANKS);
    pointAt(ctx, at);
    ctx.report.say({ key: 'NewMen', silent: true, text: `Mentat : The Baron sends you ${NEW_MEN.length} new men to our ship.${this.sent === relief ? ' There will be no more.' : ''}` });
  }

  /** Two men with gas came out of the wreck, and five of those who had shot at it were dead before anybody understood from where. */
  private warn(ctx: GameContext): void {
    if (termsOf(ctx).warnings === 'nothing') return;
    const falls = buildingQuery(ctx.game.getWorld()).some(eid => ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]] === 'ORFactoryFrigate' && Health.current[eid] > 0 && Health.current[eid] < Health.max[eid] * FALLING);
    if (!falls) return;
    this.warned = true;
    ctx.report.say({ key: 'GasCrew', silent: true, text: 'Mentat : When an Ordos frigate falls, its crew comes out with gas: stand back and shoot them from afar.' });
  }
}
