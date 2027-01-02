import type { GameContext } from '../core/GameContext';
import { Position } from '../core/ECS';
import { TILE_SIZE } from '../utils/MathUtils';
import { isLarge } from '../config/LargeBattle';
import { deployMcv } from '../simulation/Arrivals';
import { buildingsOfAllies } from './Allies';
import { isHeldByEnemy } from '../simulation/Doors';
import type { Book } from './Book';
import { Ways, type Ground, type Point } from './Ground';
import type { Hands } from './Hands';
import type { AINote } from './Notes';
import type { Roster } from './Roster';
import type { Sight, Sighting } from './Sight';
import { spiceFields } from './Sites';
import { MINUTE } from './Skill';

const T = TILE_SIZE;
/** A second base makes sense only where the first does not reach. */
const FAR = 40 * T, NEARER = 27 * T;
/** At so many fields it looks for room at most, and keeps so many places in mind. */
const LOOKS_AT = 8, MOST = 3;
/** An MCV keeps so far away from armed enemies. */
const CLEAR = 20 * T;
/** Whoever was seen so many steps ago still stands there; and so long one does not count on a road being free again. */
const RECENT = 10 * 25, REMEMBERED = 1.5 * MINUTE;
/** Steps until it looks again for a way that it did not find. */
const LATER = 5 * 25;
/** At a place without room it tries so many sites. */
const TRIES = 3;

/** An MCV goes along a way of its own, round the enemies that it remembers: to unfold, to hide, or home to wait */
interface Journey { goal: 'yard' | 'refuge' | 'home'; to: Point; way: Point[]; leg: number; since: number; tries: number }

/** Drives MCVs to where a yard is wanted: home when that is lost, else beside rich spice far away. */
export class Settlers {
  /** Where the next base could stand, the best first */
  places: Point[] = [];
  private looked = -Infinity;
  /** In a large battle: rich fields that are still to be looked at, one in each thought */
  private fields: Point[] = [];
  private sites: Point[] = [];
  private journeys = new Map<number, Journey>();
  /** Ways from where an MCV stands */
  private roads: Ways;
  private looksAgain = 0;

  constructor(
    private ctx: GameContext, private player: number, private house: string, private book: Book, private roster: Roster, private sight: Sight,
    private ground: Ground, private ways: Ways, private hands: Hands, private note: (note: AINote) => void,
  ) { this.roads = new Ways(ground); }

  think(step: number, home: Point): void {
    this.lookForPlaces(step, home);
    const mcvs = this.mcvs();
    for (const eid of this.journeys.keys()) if (!mcvs.includes(eid)) this.journeys.delete(eid);
    for (const mcv of mcvs) {
      const journey = this.journeys.get(mcv);
      if (!this.isSafe(mcv, journey)) this.getAway(mcv, step, home);
      else if (!journey) this.setOut(mcv, step, home);
      else if (this.hasArrived(mcv, journey) || step - journey.since > 4 * MINUTE) this.arrive(mcv, journey, step);
    }
    this.drive();
  }

  /** On to the next point of the way, before it stands at the last one. */
  drive(): void {
    for (const [mcv, journey] of this.journeys) {
      if (!this.roster.owns(mcv)) continue;
      const at = journey.way[journey.leg];
      if (at && this.hands.distance(mcv, at.x, at.z) < 7 * T) journey.leg++;
      const next = journey.way[journey.leg] ?? journey.to;
      if (!this.hands.isGoingTo(mcv, next.x, next.z, T) && this.hands.distance(mcv, next.x, next.z) > 3 * T) this.hands.move([mcv], next.x, next.z);
    }
  }

  /** Somebody armed is near one of them: that cannot wait. */
  isPressing(): boolean { return this.mcvs().some(mcv => !this.isSafe(mcv, this.journeys.get(mcv))); }

  private mcvs(): number[] { return this.roster.helpers.filter(eid => this.roster.owns(eid) && this.book.of(eid).unit!.mcv); }

  private at(mcv: number): Point { return { x: Position.x[mcv], z: Position.z[mcv] }; }

  /** Nobody near it or on the next part of its way; who flees already is safe as long as that leads away from them. */
  private isSafe(mcv: number, journey: Journey | undefined): boolean {
    const here = this.at(mcv), ahead = journey ? [...journey.way.slice(journey.leg, journey.leg + 3), journey.to] : [];
    if (journey?.goal !== 'refuge') return !this.isWatched([here, ...ahead], RECENT);
    const enemies = this.armed(RECENT), now = Math.min(CLEAR, gapTo(enemies, here));
    return ahead.every(p => gapTo(enemies, p) >= now) && (gapTo(enemies, here) >= CLEAR || !this.hasArrived(mcv, journey));
  }

  private hasArrived(mcv: number, { to, way, leg }: Journey): boolean {
    return leg >= way.length - 1 && (this.hands.distance(mcv, to.x, to.z) < 4 * T || this.hands.isIdle(mcv));
  }

  private arrive(mcv: number, journey: Journey, step: number): void {
    if (journey.goal !== 'yard') {
      if (!this.isWatched([this.at(mcv)], REMEMBERED) || step - journey.since > 4 * MINUTE) this.journeys.delete(mcv);
      return;
    }
    if (deployMcv(this.ctx, mcv)) { this.journeys.delete(mcv); return; }
    // Somebody stands there, or something has been built: the next site
    const { to, tries } = journey, next = tries < TRIES ? this.siteNear(to, 20, at => Math.hypot(at.x - to.x, at.z - to.z) > 5 * T) : null;
    if (next) this.go(mcv, { ...journey, to: next, tries: tries + 1 }, [], step);
    else { this.journeys.delete(mcv); this.places = this.places.filter(place => Math.hypot(place.x - to.x, place.z - to.z) > 24 * T); }
  }

  private go(mcv: number, journey: Omit<Journey, 'way' | 'leg' | 'since'>, way: Point[], step: number): void {
    this.journeys.set(mcv, { ...journey, way, leg: 0, since: step });
  }

  /** To the best place whose way is free of enemies, as far as it knows; while there is none it waits at home. */
  private setOut(mcv: number, step: number, home: Point): void {
    if (step < this.looksAgain) return;
    const settled = this.roster.has(`${this.house}ConYard`) > 0, here = this.at(mcv);
    // With a yard at home and no spice to settle by, the second one stands beside the first
    const wishes = settled ? this.places.length > 0 ? this.places : [this.siteNear(home, 30)] : [this.siteNear(home, 24), ...this.places, this.siteNear(here, 40)];
    const sites = wishes.filter((site): site is Point => site !== null);
    const isHome = Math.hypot(here.x - home.x, here.z - home.z) < 16 * T;
    if (sites.length > 0 || !isHome) {
      this.chart(here);
      const isFree = (site: Point) => this.roads.costTo(site) < Infinity && !this.isWatched([...this.roads.to(site), site], REMEMBERED);
      const to = sites.find(isFree);
      if (to) {
        this.go(mcv, { goal: 'yard', to, tries: 0 }, this.roads.to(to), step);
        if (Math.hypot(to.x - home.x, to.z - home.z) > 24 * T) this.note({ kind: 'expand', text: `sends an MCV to found ${settled ? 'a second' : 'a new'} base at ${Math.round(to.x / T)},${Math.round(to.z / T)}` });
        return;
      }
      if (settled && !isHome && isFree(home)) { this.go(mcv, { goal: 'home', to: home, tries: 0 }, this.roads.to(home), step); return; }
    }
    this.looksAgain = step + LATER;
  }

  /** To where the way leads farthest from the enemies that it has seen, home if that is as good; where none leads farther off it stops. */
  private getAway(mcv: number, step: number, home: Point): void {
    const here = this.at(mcv), { terrain } = this.ctx, enemies = this.armed(REMEMBERED), now = gapTo(enemies, here);
    this.chart(here);
    const inside = (at: number, size: number) => Math.max(3 * T, Math.min((size - 3) * T, at));
    const around = [20, 40].flatMap(tiles => Array.from({ length: 8 }, (_, i) => ({ x: inside(here.x + Math.cos(i * Math.PI / 4) * tiles * T, terrain.getMapWidth()), z: inside(here.z + Math.sin(i * Math.PI / 4) * tiles * T, terrain.getMapHeight()) })));
    let best: { to: Point; way: Point[] } | null = null, bestGap = now;
    for (const to of [home, ...this.places, ...around]) {
      const cost = this.roads.costTo(to);
      if (cost === Infinity || Math.hypot(to.x - here.x, to.z - here.z) < 8 * T) continue;
      // It never drives nearer to them than it is now
      const way = this.roads.to(to).slice(1), gaps = [...way, to].map(p => gapTo(enemies, p));
      if (gaps.some(gap => gap < Math.min(now, CLEAR))) continue;
      const gap = Math.min(2 * CLEAR, gaps[gaps.length - 1]);
      if (gap > bestGap + T) { best = { to, way }; bestGap = gap; }
    }
    if (best) this.go(mcv, { goal: 'refuge', to: best.to, tries: 0 }, best.way, step);
    else { this.journeys.delete(mcv); if (!this.hands.isIdle(mcv)) this.hands.move([mcv], here.x, here.z); }
  }

  /** All the ways from here, round the enemies that it remembers. */
  private chart(here: Point): void {
    this.roads.begin(here, danger => { for (const e of this.armed(REMEMBERED)) this.ground.paint(danger, e.x, e.z, CLEAR, 10); });
    this.roads.work(Infinity);
  }

  private armed(age: number): Sighting[] {
    const now = this.ctx.game.getTickCount();
    return [...this.sight.enemies.values()].filter(e => e.kind.armed && (e.kind.building || now - e.step <= age));
  }

  /** Have armed enemies been seen so near to one of these places since then? */
  private isWatched(places: Point[], age: number): boolean {
    const enemies = this.armed(age);
    return places.some(p => gapTo(enemies, p) < CLEAR);
  }

  /** Where there is room for a yard */
  private siteNear({ x, z }: Point, tiles: number, isGood = (_at: Point) => true): Point | null {
    const yard = this.ctx.gameRules.buildings.get(`${this.house}ConYard`)!;
    return this.ctx.buildingGrid.findSite(yard, x, z, null, tiles, at => isGood(at) && !isHeldByEnemy(this.ctx, yard, this.player, at));
  }

  private lookForPlaces(step: number, home: Point): void {
    const isDue = step - this.looked > MINUTE;
    if (isDue) this.looked = step;
    if (!isLarge(this.ctx.house)) {
      if (isDue) this.places = this.findPlaces(home);
      return;
    }
    if (isDue) {
      this.fields = this.richest(home, FAR).slice(0, MOST);
      this.sites = [];
    } else if (this.fields.length > 0) {
      const site = this.siteAt(this.fields.shift()!);
      if (site) this.sites.push(site);
    } else return;
    if (this.fields.length === 0) this.places = this.sites;
  }

  /** The best first; where there is no spice so far from everybody, nearer ones */
  private findPlaces(home: Point): Point[] {
    const beyond = (far: number): Point[] => {
      const places: Point[] = [];
      for (const field of this.richest(home, far).slice(0, LOOKS_AT)) {
        const site = this.siteAt(field);
        if (site && places.every(p => Math.hypot(p.x - site.x, p.z - site.z) > 10 * T)) places.push(site);
        if (places.length === MOST) break;
      }
      return places;
    };
    const far = beyond(FAR);
    return far.length > 0 ? far : beyond(NEARER);
  }

  /** The fields of spice for a second base, so far from everybody, the best first */
  private richest(home: Point, far: number): Point[] {
    const bases = [home, ...this.roster.buildings.filter(b => b.kind.name.endsWith('ConYard') || b.kind.building!.refinery)];
    const others: Point[] = [...this.sight.buildings(), ...buildingsOfAllies(this.ctx, this.player)];
    // Beside a place where somebody may have begun whom nobody has seen yet, a second base began a war of hundreds in the fifth minute
    if (isLarge(this.ctx.house)) {
      const unseen = (this.ctx.mapMetadata?.spawnPoints ?? []).map(p => ({ x: p.x * T, z: p.z * T })).filter(p => this.sight.age(p.x, p.z) === Infinity);
      others.push(...unseen);
    }
    return spiceFields(this.ctx, this.player)
      .filter(f => bases.every(b => Math.hypot(b.x - f.x, b.z - f.z) > far) && others.every(e => Math.hypot(e.x - f.x, e.z - f.z) > far))
      .map(f => ({ ...f, score: f.amount / (60 + this.ways.costTo(f)) }))
      .filter(f => f.score > 0)
      .sort((a, b) => b.score - a.score);
  }

  private siteAt(field: Point): Point | null {
    const site = this.siteNear(field, 24);
    return site && this.ways.costTo(site) < Infinity ? site : null;
  }
}

function gapTo(enemies: readonly Point[], p: Point): number {
  return Math.min(Infinity, ...enemies.map(e => Math.hypot(e.x - p.x, e.z - p.z)));
}
