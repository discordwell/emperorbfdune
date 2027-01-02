import type { GameContext } from '../core/GameContext';
import type { BuildingDef } from '../config/BuildingDefs';
import { APRON, SOLID, footprintOf, originOf, positionOf, type Plot } from '../simulation/BuildingGrid';
import { GameConstants } from '../utils/Constants';
import { TILE_SIZE } from '../utils/MathUtils';
import type { Point } from './Ground';

const FIELD = 12; // tiles

export interface SpiceField extends Point { amount: number; }

/** The spice that a player has seen in blocks of some tiles, each with the middle of what lies there. */
export function spiceFields(ctx: GameContext, player: number): SpiceField[] {
  const { terrain } = ctx, w = terrain.getMapWidth(), h = terrain.getMapHeight(), fields: SpiceField[] = [];
  for (let z0 = 0; z0 < h; z0 += FIELD) {
    for (let x0 = 0; x0 < w; x0 += FIELD) {
      let amount = 0, sx = 0, sz = 0;
      for (let z = z0; z < Math.min(h, z0 + FIELD); z++) {
        for (let x = x0; x < Math.min(w, x0 + FIELD); x++) {
          const spice = terrain.getSpice(x, z);
          if (spice > 0 && ctx.harvestSystem.knowsSpice(player, x, z)) { amount += spice; sx += x * spice; sz += z * spice; }
        }
      }
      if (amount > 0) fields.push({ x: sx / amount * TILE_SIZE, z: sz / amount * TILE_SIZE, amount });
    }
  }
  return fields;
}

/** Spice and base for a new refinery: much spice, near one of the bases, and not next to a refinery that is there already. */
export function spiceNear(ctx: GameContext, player: number, bases: readonly Point[], refineries: readonly Point[]): { spice: Point; base: Point } | null {
  let best: { spice: Point; base: Point } | null = null, bestScore = 0;
  for (const spice of spiceFields(ctx, player)) {
    const served = refineries.filter(r => Math.hypot(r.x - spice.x, r.z - spice.z) < 60).length;
    for (const base of bases) {
      const score = spice.amount / (1 + served) / (40 + Math.hypot(spice.x - base.x, spice.z - base.z)) ** 2;
      if (score > bestScore) { best = { spice, base }; bestScore = score; }
    }
  }
  return best;
}

/** Half the side of the ground that is searched, in tiles */
const REACH = 48;
/** So many tiles further away is as good as leaving no lane between two buildings. */
const NO_LANE = 24;
/** So many tiles from the buildings of an ally it does not build, unless there is no other place */
const AWAY = 5, LAST_CHOICE = 1000;

/** Counts of a property of tiles, so that any rectangle is counted with four looks. */
class Counts {
  private sums: Int32Array;
  constructor(private x0: number, private z0: number, private w: number, private h: number, has: (x: number, z: number) => boolean) {
    this.sums = new Int32Array((w + 1) * (h + 1));
    for (let z = 0; z < h; z++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        if (has(x0 + x, z0 + z)) row++;
        this.sums[(z + 1) * (w + 1) + x + 1] = this.sums[z * (w + 1) + x + 1] + row;
      }
    }
  }

  in(tx: number, tz: number, w: number, h: number): number {
    const x0 = Math.max(0, tx - this.x0), z0 = Math.max(0, tz - this.z0);
    const x1 = Math.min(this.w, tx - this.x0 + w), z1 = Math.min(this.h, tz - this.z0 + h), row = this.w + 1;
    if (x1 <= x0 || z1 <= z0) return 0;
    return this.sums[z1 * row + x1] - this.sums[z0 * row + x1] - this.sums[z1 * row + x0] + this.sums[z0 * row + x0];
  }
}

/** The free site nearest to a wish, with room for vehicles between the buildings where that is possible. */
export function siteFor(ctx: GameContext, def: BuildingDef, wish: Point, home: Point, player: number, isGood: (site: Point) => boolean = () => true): Point | null {
  const { buildingGrid: grid } = ctx, fp = footprintOf(def), near = GameConstants.MAX_BUILDING_PLACEMENT_TILE_DIST;
  // Nothing can stand far from the base, so do not search out there
  const far = Math.hypot(wish.x - home.x, wish.z - home.z) / TILE_SIZE, part = Math.min(1, 30 / Math.max(1, far));
  const cx = Math.round((home.x + (wish.x - home.x) * part) / TILE_SIZE), cz = Math.round((home.z + (wish.z - home.z) * part) / TILE_SIZE);
  const x0 = cx - REACH, z0 = cz - REACH, side = 2 * REACH;
  // Only near what stands already: further out nothing may be built, and to look there took most of the time
  let left = side, right = -1, top = side, bottom = -1;
  const own = new Counts(x0, z0, side, side, (x, z) => {
    if (grid.ownerAt(x, z) !== player) return false;
    left = Math.min(left, x - x0); right = Math.max(right, x - x0);
    top = Math.min(top, z - z0); bottom = Math.max(bottom, z - z0);
    return true;
  });
  if (right < 0) return null;
  const x1 = Math.max(1, left - near - fp.w), x2 = Math.min(side - fp.w - 1, right + near), z1 = Math.max(1, top - near - fp.h), z2 = Math.min(side - fp.h - 1, bottom + near);
  // With the lanes and the allies around it, but not beyond the ground that is searched
  const cx1 = Math.max(0, x1 - AWAY), cz1 = Math.max(0, z1 - AWAY), cw = Math.min(side, x2 + fp.w + AWAY) - cx1, ch = Math.min(side, z2 + fp.h + AWAY) - cz1;
  if (cw <= 0 || ch <= 0) return null;
  const count = (has: (x: number, z: number) => boolean) => new Counts(x0 + cx1, z0 + cz1, cw, ch, has);
  const unfit = count((x, z) => !grid.tileFits(def, SOLID, x, z));
  const blocked = count((x, z) => !grid.tileFits(def, APRON, x, z));
  const solid = count((x, z) => grid.isSolid(x, z));
  const allies = count((x, z) => ctx.diplomacy.isAlly(player, grid.ownerAt(x, z)));
  const at = originOf(fp, wish.x, wish.z), { body, apron } = fp;
  const on = (counts: Counts, tx: number, tz: number, plot: Plot): number => counts.in(tx + plot.x, tz + plot.z, plot.w, plot.h);

  let best = -1, bestDist = Infinity;
  for (let z = z1; z <= z2; z++) {
    for (let x = x1; x <= x2; x++) {
      const tx = x0 + x, tz = z0 + z;
      let dist = Math.hypot(tx - at.tx, tz - at.tz);
      if (dist >= bestDist || on(unfit, tx, tz, body) > 0 || on(blocked, tx, tz, apron) > 0) continue;
      if (own.in(tx - near, tz - near, fp.w + 2 * near, fp.h + 2 * near) === 0) continue;
      if (solid.in(tx - 3, tz - 3, fp.w + 6, fp.h + 6) > 0) dist += NO_LANE;
      if (allies.in(tx - AWAY, tz - AWAY, fp.w + 2 * AWAY, fp.h + 2 * AWAY) > 0) dist += LAST_CHOICE;
      if (dist < bestDist && isGood(positionOf(fp, tx, tz))) { best = z * side + x; bestDist = dist; }
    }
  }
  return best < 0 ? null : positionOf(fp, x0 + best % side, z0 + Math.floor(best / side));
}
