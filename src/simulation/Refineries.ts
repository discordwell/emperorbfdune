import type { GameRules } from '../config/RulesParser';
import type { BuildingDef } from '../config/BuildingDefs';
import { Body, BuildingType, Health, Owner, Position, buildingQuery, type World } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { TILE_SIZE } from '../utils/MathUtils';
import { cellPosition, footprintOf, turnsOf } from './BuildingGrid';
import type { MovementSystem } from './MovementSystem';
import type { ProductionSystem } from './ProductionSystem';

export interface Point { x: number; z: number; }

/** One pad of a refinery. `DeployTile` 0 in rules.txt is its own pad, 1 and 2 are the places of refinery pads. */
export interface Dock extends Point {
  pad: number;
  /** Which way a harvester stands on it */
  angle: number;
  /** Where it lines up before it drives in */
  enter: Point;
  /** Ways out, the one it did not come by first */
  leave: Point[];
}

export interface Refinery extends Point {
  eid: number;
  owner: number;
  def: BuildingDef;
  /** By how many quarters it is turned, as on some battlefields of the campaign */
  turns: number;
  docks: Dock[];
  /** Before the apron, where roads to it end */
  gate: Point;
}

/** From side to side, whichever way it is turned */
const widthOf = (def: BuildingDef): number => footprintOf(def).w;

const waiting = new WeakMap<Refinery, { groundVersion: number; places: readonly Point[] }>();

/** The refineries that stand, and their pads. */
export class Refineries {
  readonly all: Refinery[] = [];
  private standing = '';

  constructor(
    private rules: GameRules,
    private typeNames: string[],
    private movement: MovementSystem,
    private production: ProductionSystem,
  ) {}

  update(world: World, rising: ReadonlyMap<number, number>): void {
    const found: { eid: number; def: BuildingDef }[] = [];
    const pads: number[] = [];
    let standing = '';
    for (const eid of buildingQuery(world)) {
      if (Health.current[eid] <= 0 || rising.has(eid)) continue;
      const def = this.rules.buildings.get(this.typeNames[BuildingType.id[eid]] ?? '');
      if (!def?.refinery && !def?.dockable) continue;
      if (def.refinery) found.push({ eid, def });
      else pads.push(eid);
      standing += `${eid}:${Owner.playerId[eid]},`;
    }
    if (standing === this.standing) return;
    this.standing = standing;
    this.all.length = 0;
    for (const { eid, def } of found) this.all.push(this.describe(eid, def, pads));
    for (const pad of pads) this.padFollows(pad);
  }

  /** A pad belongs to whoever has its refinery, and falls with it. */
  private padFollows(pad: number): void {
    const home = this.at(Position.x[pad], Position.z[pad]);
    if (!home) {
      Health.current[pad] = 0;
      EventBus.emit('unit:died', { entityId: pad, killerEntity: -1 });
    } else if (home.owner !== Owner.playerId[pad]) {
      const name = this.typeNames[BuildingType.id[pad]];
      this.production.removePlayerBuilding(Owner.playerId[pad], name);
      this.production.addPlayerBuilding(home.owner, name);
      Owner.playerId[pad] = home.owner;
      this.standing = '';
    }
  }

  get(eid: number): Refinery | undefined {
    return this.all.find(r => r.eid === eid);
  }

  /** The refinery whose ground a point lies on */
  at(x: number, z: number): Refinery | undefined {
    return this.all.find(r => Math.abs(x - r.x) <= Body.halfX[r.eid] && Math.abs(z - r.z) <= Body.halfZ[r.eid]);
  }

  private describe(eid: number, def: BuildingDef, pads: number[]): Refinery {
    const x = Position.x[eid], z = Position.z[eid], owner = Owner.playerId[eid], turns = turnsOf(eid, def);
    const middle = Math.floor(widthOf(def) / 2);
    const cell = (cx: number, cz: number) => cellPosition(def, x, z, cx, cz, turns);
    const tiles = def.deployTiles.length > 0 ? def.deployTiles : [{ x: middle, y: 0, angle: 0 }];
    const docks: Dock[] = [];
    tiles.forEach((tile, pad) => {
      const at = cell(tile.x, tile.y);
      const bought = pads.some(p => Owner.playerId[p] === owner
        && Math.hypot(Position.x[p] - at.x, Position.z[p] - at.z) < 2 * TILE_SIZE);
      if (pad > 0 && !bought) return;
      const side = Math.sign(tile.x - middle);
      const ways = side === 0 ? [cell(tile.x + 3, -2), cell(tile.x - 3, -2)]
        : [cell(tile.x + side * 4, 1), cell(tile.x + side * 2, -2), cell(tile.x, -2)];
      const leave = ways.filter(p => this.isFree(p));
      docks.push({
        // `DeployAngle` counts from the front: nose out, tail with the spice towards the refinery
        ...at, pad, angle: tile.angle * Math.PI / 180 + turns * Math.PI / 2,
        enter: cell(tile.x, -1),
        leave: leave.length > 0 ? leave : [cell(tile.x, -2)],
      });
    });
    return { eid, owner, def, turns, x, z, docks, gate: cell(middle, -1) };
  }

  /** Places beside the apron where harvesters wait for a pad, nearest first. Everybody in the line asks in every step. */
  waitingPlaces(refinery: Refinery): readonly Readonly<Point>[] {
    const known = waiting.get(refinery), { groundVersion } = this.movement;
    if (known?.groundVersion === groundVersion) return known.places;
    const places = this.findWaitingPlaces(refinery);
    waiting.set(refinery, { groundVersion, places });
    return places;
  }

  private findWaitingPlaces(refinery: Refinery): Point[] {
    const width = widthOf(refinery.def), places: Point[] = [];
    for (const row of [-1, -5, -9]) {
      for (let k = 0; k < 4; k++) {
        for (const cx of [-3 - k * 4, width + 2 + k * 4]) {
          const p = cellPosition(refinery.def, refinery.x, refinery.z, cx, row, refinery.turns);
          if (this.isFree(p)) places.push(p);
        }
      }
    }
    return places.length > 0 ? places : [refinery.gate];
  }

  isFree(p: Point): boolean {
    return !this.movement.isBlocked(p.x, p.z);
  }
}
