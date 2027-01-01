/** Crates in the sand: what is in them and who gets it. */
import type { GameContext } from '../core/GameContext';
import { Health, Owner, Position, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { GameConstants } from '../utils/Constants';
import { TILE_SIZE } from '../utils/MathUtils';
import { simRng } from '../utils/DeterministicRNG';
import { place } from '../core/CampaignSpawn';

export type CrateContent =
  | { kind: 'cash'; amount: number }
  | { kind: 'gift'; object: string }
  | { kind: 'veterancy' }
  | { kind: 'heal' }
  | { kind: 'bomb' }
  | { kind: 'stealth' }
  | { kind: 'map' };

interface Crate {
  content: CrateContent;
  x: number;
  z: number;
}

const REACH_SQ = 4;
/** Three at a time come by themselves, one every forty seconds */
const RANDOM_CRATES = 3;
/** World units between a crate and the border of the map */
const FROM_EDGE = 20;

/** Any place that a vehicle can stand on: on a cliff nobody could fetch it, and it would keep others away. Null when the map has hardly any. */
export function placeForCrate(terrain: Pick<GameContext['terrain'], 'getMapWidth' | 'getMapHeight' | 'isPassableVehicle'>): { x: number; z: number } | null {
  for (let tries = 0; tries < 40; tries++) {
    const x = FROM_EDGE + simRng.random() * (terrain.getMapWidth() * TILE_SIZE - FROM_EDGE * 2), z = FROM_EDGE + simRng.random() * (terrain.getMapHeight() * TILE_SIZE - FROM_EDGE * 2);
    if (terrain.isPassableVehicle(Math.floor(x / TILE_SIZE), Math.floor(z / TILE_SIZE))) return { x, z };
  }
  return null;
}

export class Crates {
  private crates = new Map<number, Crate>();
  private nextId = 0;
  private random = 0;

  drop(content: CrateContent, x: number, z: number): void {
    const id = this.nextId++;
    this.crates.set(id, { content, x, z });
    EventBus.emit('crate:dropped', { id, x, z, type: content.kind });
  }

  /** Those that lie there now, for the picture of a loaded battle and for the check number. */
  *lying(): Generator<{ id: number; x: number; z: number; type: CrateContent['kind'] }> {
    for (const [id, { content, x, z }] of this.crates) yield { id, x, z, type: content.kind };
  }

  update(ctx: GameContext, tick: number): void {
    if (tick % 1000 === 500 && this.random < RANDOM_CRATES && !ctx.mission?.battle.special) {
      const kind = simRng.pick(['cash', 'veterancy', 'heal'] as const);
      const at = placeForCrate(ctx.terrain);
      if (at) {
        this.random++;
        this.drop(kind === 'cash' ? { kind, amount: GameConstants.CRATE_CREDITS } : { kind }, at.x, at.z);
      }
    }
    if (tick % 10 !== 0 || this.crates.size === 0) return;
    // A carryall that flies over it has opened nothing
    const units = [...unitQuery(ctx.game.getWorld())].filter(eid => !ctx.movement.isFlyer(eid));
    for (const [id, crate] of this.crates) {
      const finder = units.find(eid => Health.current[eid] > 0 && (Position.x[eid] - crate.x) ** 2 + (Position.z[eid] - crate.z) ** 2 < REACH_SQ);
      if (finder === undefined) continue;
      this.crates.delete(id);
      if (crate.content.kind === 'cash' || crate.content.kind === 'veterancy' || crate.content.kind === 'heal') this.random = Math.max(0, this.random - 1);
      this.open(ctx, id, crate, finder);
    }
  }

  private open(ctx: GameContext, id: number, crate: Crate, finder: number): void {
    const side = Owner.playerId[finder];
    const { content } = crate;
    let amount = 0;
    switch (content.kind) {
      case 'cash':
        amount = content.amount;
        break;
      case 'gift':
        if (/^\d+$/.test(content.object)) amount = Number(content.object);
        else place(ctx, side, content.object, crate);
        break;
      case 'veterancy':
        ctx.combatSystem.addXp(finder, GameConstants.CRATE_XP_BOOST);
        break;
      case 'heal':
        for (const eid of unitQuery(ctx.game.getWorld())) {
          if (Owner.playerId[eid] !== side || Health.current[eid] <= 0) continue;
          if ((Position.x[eid] - crate.x) ** 2 + (Position.z[eid] - crate.z) ** 2 >= GameConstants.CRATE_HEAL_RADIUS_SQ) continue;
          Health.current[eid] = Math.min(Health.max[eid], Health.current[eid] + Health.max[eid] * GameConstants.CRATE_HEAL_PCT);
        }
        break;
      case 'bomb':
        ctx.combatSystem.damage.explode('BombBomb', crate.x, crate.z, { eid: -1, owner: side });
        break;
      case 'stealth':
        ctx.specials.veiled.set(finder, {});
        break;
      case 'map':
        ctx.combatSystem.sight.explore(side);
        break;
    }
    if (amount > 0) ctx.harvestSystem.addSolaris(side, amount);
    EventBus.emit('crate:collected', { id, x: crate.x, z: crate.z, type: content.kind, owner: side, finder, amount });
  }
}
