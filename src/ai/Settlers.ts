import type { GameContext } from '../core/GameContext';
import { TILE_SIZE } from '../utils/MathUtils';
import { deployMcv } from '../simulation/Arrivals';
import { buildingsOfAllies } from './Allies';
import type { Book } from './Book';
import type { Point, Ways } from './Ground';
import type { Hands } from './Hands';
import type { AINote } from './Notes';
import type { Roster } from './Roster';
import type { Sight } from './Sight';
import { spiceFields } from './Sites';
import { MINUTE } from './Skill';

const T = TILE_SIZE;
/** A second base makes sense only where the first does not reach. */
const FAR = 40 * T;

/** Drives MCVs to where a yard is wanted: home when that is lost, else beside rich spice far away. */
export class Settlers {
  /** Where the next base should stand; null while no place is worth it */
  place: Point | null = null;
  private looked = -Infinity;
  private journeys = new Map<number, { to: Point; since: number }>();

  constructor(
    private ctx: GameContext, private player: number, private house: string, private book: Book, private roster: Roster, private sight: Sight,
    private ways: Ways, private hands: Hands, private note: (note: AINote) => void,
  ) {}

  think(step: number, home: Point): void {
    if (step - this.looked > MINUTE) { this.looked = step; this.place = this.findPlace(home); }
    for (const eid of this.journeys.keys()) if (!this.roster.helpers.includes(eid)) this.journeys.delete(eid);
    for (const mcv of this.roster.helpers.filter(eid => this.book.of(eid).unit!.mcv)) {
      let journey = this.journeys.get(mcv);
      if (!journey) {
        const to = this.roster.has(`${this.house}ConYard`) ? this.place ?? home : home;
        journey = { to, since: step };
        this.journeys.set(mcv, journey);
        this.hands.move([mcv], to.x, to.z);
        if (to !== home) this.note({ kind: 'expand', text: `sends an MCV to found a second base at ${Math.round(to.x / T)},${Math.round(to.z / T)}` });
        continue;
      }
      const there = this.hands.isIdle(mcv) || this.hands.distance(mcv, journey.to.x, journey.to.z) < 4 * T;
      if (!there && step - journey.since < 4 * MINUTE) continue;
      // No room here: a little further on, in the end anywhere
      if (deployMcv(this.ctx, mcv)) this.journeys.delete(mcv);
      else if (step - journey.since > 4 * MINUTE) this.journeys.delete(mcv);
      else {
        const turn = (step % 8) * Math.PI / 4;
        this.hands.move([mcv], journey.to.x + Math.cos(turn) * 8 * T, journey.to.z + Math.sin(turn) * 8 * T);
      }
    }
  }

  private findPlace(home: Point): Point | null {
    const yard = this.ctx.gameRules.buildings.get(`${this.house}ConYard`)!;
    const bases = [home, ...this.roster.buildings.filter(b => b.kind.name.endsWith('ConYard') || b.kind.building!.refinery)];
    const others = [...this.sight.buildings(), ...buildingsOfAllies(this.ctx, this.player)];
    const fields = spiceFields(this.ctx, this.player)
      .filter(f => bases.every(b => Math.hypot(b.x - f.x, b.z - f.z) > FAR) && others.every(e => Math.hypot(e.x - f.x, e.z - f.z) > FAR))
      .map(f => ({ ...f, score: f.amount / (60 + this.ways.costTo(f)) }))
      .filter(f => f.score > 0)
      .sort((a, b) => b.score - a.score);
    for (const field of fields.slice(0, 3)) {
      const site = this.ctx.buildingGrid.findSite(yard, field.x, field.z, null, 24);
      if (site && this.ways.costTo(site) < Infinity) return site;
    }
    return null;
  }
}
