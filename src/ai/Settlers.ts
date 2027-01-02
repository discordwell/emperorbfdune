import type { GameContext } from '../core/GameContext';
import { Position } from '../core/ECS';
import { TILE_SIZE } from '../utils/MathUtils';
import { isLarge } from '../config/LargeBattle';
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
/** An MCV keeps so many tiles away from armed enemies. */
const CLEAR = 16;

/** Drives MCVs to where a yard is wanted: home when that is lost, else beside rich spice far away. */
export class Settlers {
  /** Where the next base could stand, the best first */
  places: Point[] = [];
  private looked = -Infinity;
  /** In a large battle: rich fields that are still to be looked at, one in each thought */
  private fields: Point[] = [];
  private sites: Point[] = [];
  private journeys = new Map<number, { to: Point; since: number }>();

  constructor(
    private ctx: GameContext, private player: number, private house: string, private book: Book, private roster: Roster, private sight: Sight,
    private ways: Ways, private hands: Hands, private note: (note: AINote) => void,
  ) {}

  think(step: number, home: Point): void {
    this.lookForPlaces(step, home);
    for (const eid of this.journeys.keys()) if (!this.roster.helpers.includes(eid)) this.journeys.delete(eid);
    for (const mcv of this.roster.helpers.filter(eid => this.book.of(eid).unit!.mcv)) {
      const journey = this.journeys.get(mcv);
      if (this.isWatched([{ x: Position.x[mcv], z: Position.z[mcv] }, ...journey ? [journey.to] : []], CLEAR)) { // somebody has come into its way
        this.journeys.delete(mcv);
        this.getAway(mcv, home);
        continue;
      }
      if (!journey) { this.setOut(mcv, step, home); continue; }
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

  /** Home, or else wherever it gets farther from the enemies that it sees; where no way leads farther off it stops. */
  private getAway(mcv: number, home: Point): void {
    const here = { x: Position.x[mcv], z: Position.z[mcv] }, { terrain } = this.ctx;
    const enemies = this.sight.around(here.x, here.z, 40 * T, 10 * 25).filter(e => e.kind.unit && e.kind.armed);
    const gap = (x: number, z: number) => Math.min(...enemies.map(e => Math.hypot(e.x - x, e.z - z))), now = gap(here.x, here.z);
    // The first quarter of the way tells whether it leads past them
    const isSafer = ({ x, z }: Point) => gap(x, z) >= now && gap(here.x + (x - here.x) / 4, here.z + (z - here.z) / 4) >= now && this.ways.costTo({ x, z }) < Infinity;
    const isInside = ({ x, z }: Point) => Math.min(x, z) > 2 * T && x < (terrain.getMapWidth() - 2) * T && z < (terrain.getMapHeight() - 2) * T;
    const around = Array.from({ length: 8 }, (_, i) => ({ x: here.x + Math.cos(i * Math.PI / 4) * 20 * T, z: here.z + Math.sin(i * Math.PI / 4) * 20 * T }));
    const refuge = [home].find(p => !this.isWatched([p], CLEAR) && isSafer(p)) ?? around.filter(p => isInside(p) && isSafer(p)).sort((a, b) => gap(b.x, b.z) - gap(a.x, a.z))[0];
    if (refuge) { if (!this.hands.isGoingTo(mcv, refuge.x, refuge.z, 10 * T)) this.hands.move([mcv], refuge.x, refuge.z); }
    else if (!this.hands.isIdle(mcv)) this.hands.move([mcv], here.x, here.z);
  }

  /** To the best place whose way is free of enemies that it sees; while there is none it waits where it is. */
  private setOut(mcv: number, step: number, home: Point): void {
    const settled = this.roster.has(`${this.house}ConYard`) > 0, places = settled ? [...this.places, home] : [home, ...this.places];
    const to = places.find(place => !this.isWatched([...this.ways.to(place), place], 20));
    if (!to) return;
    this.journeys.set(mcv, { to, since: step });
    this.hands.move([mcv], to.x, to.z);
    if (to !== home) this.note({ kind: 'expand', text: `sends an MCV to found ${settled ? 'a second' : 'a new'} base at ${Math.round(to.x / T)},${Math.round(to.z / T)}` });
  }

  /** Have armed enemies been seen so near to one of these places in the last seconds? */
  private isWatched(places: Point[], tiles: number): boolean {
    return places.some(p => this.sight.around(p.x, p.z, tiles * T, 10 * 25).some(e => e.kind.unit && e.kind.armed));
  }

  private lookForPlaces(step: number, home: Point): void {
    const inParts = isLarge(this.ctx.house);
    if (step - this.looked > MINUTE) {
      this.looked = step;
      this.fields = this.richest(home);
      this.sites = [];
      if (inParts && this.fields.length > 0) return;
    } else if (this.fields.length === 0) return;
    this.sites.push(...this.sitesOf(this.fields.splice(0, inParts ? 1 : Infinity)));
    if (this.fields.length === 0) this.places = this.sites;
  }

  /** The best fields of spice for a second base, the best first */
  private richest(home: Point): Point[] {
    const bases = [home, ...this.roster.buildings.filter(b => b.kind.name.endsWith('ConYard') || b.kind.building!.refinery)];
    const others: Point[] = [...this.sight.buildings(), ...buildingsOfAllies(this.ctx, this.player)];
    // Beside a place where somebody may have begun whom nobody has seen yet, a second base began a war of hundreds in the fifth minute
    if (isLarge(this.ctx.house)) {
      const unseen = (this.ctx.mapMetadata?.spawnPoints ?? []).map(p => ({ x: p.x * T, z: p.z * T })).filter(p => this.sight.age(p.x, p.z) === Infinity);
      others.push(...unseen);
    }
    return spiceFields(this.ctx, this.player)
      .filter(f => bases.every(b => Math.hypot(b.x - f.x, b.z - f.z) > FAR) && others.every(e => Math.hypot(e.x - f.x, e.z - f.z) > FAR))
      .map(f => ({ ...f, score: f.amount / (60 + this.ways.costTo(f)) }))
      .filter(f => f.score > 0)
      .sort((a, b) => b.score - a.score).slice(0, 3);
  }

  private sitesOf(fields: Point[]): Point[] {
    const yard = this.ctx.gameRules.buildings.get(`${this.house}ConYard`)!;
    return fields.map(field => this.ctx.buildingGrid.findSite(yard, field.x, field.z, null, 24))
      .filter((site): site is Point => site !== null && this.ways.costTo(site) < Infinity);
  }
}
