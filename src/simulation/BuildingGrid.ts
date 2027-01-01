import type { GameRules } from '../config/RulesParser';
import type { BuildingDef } from '../config/BuildingDefs';
import { TerrainType, type TerrainRenderer } from '../rendering/TerrainRenderer';
import { BuildingType, Health, Owner, Position, Rotation, buildingQuery, type World } from '../core/ECS';
import { TILE_SIZE, worldToTile } from '../utils/MathUtils';
import { GameConstants } from '../utils/Constants';

/** What a tile of a building is to others, the letters of `Occupy` in rules.txt. */
export const FREE = 0;
/** 's': the ground before the door. Nobody builds there, everybody drives there. */
export const APRON = 1;
/** 'd', 'p': decks and landing pads. Part of the building, but units drive on it. */
export const DECK = 2;
/** 'b': walls and roof. Nothing passes. */
export const SOLID = 3;

const CELL: Record<string, number> = { s: APRON, d: DECK, p: DECK, b: SOLID };

/** In tiles, counted from the first tile of a building */
export interface Plot { x: number; z: number; w: number; h: number }

export interface Footprint {
  w: number;
  h: number;
  /** Walls, decks and pads. Its middle is the building's Position, as in its model. */
  body: Plot;
  /** The ground before the front, as wide as the body; nothing where a building has none */
  apron: Plot;
  cells: Uint8Array;
}

/** One footprint for each quarter turn */
const footprints = new WeakMap<BuildingDef, Footprint[]>();
/** `Occupy` names the front row first, as if the front looked towards -z: that is this many quarters from a front towards +z. */
const IN_RULES = 2;

/** The tiles of a building that is turned by so many quarters, as Rotation turns it. At 0 its front looks towards +z, as units and all models do. */
export function footprintOf(def: BuildingDef, turns = 0): Footprint {
  let all = footprints.get(def);
  if (!all) {
    all = [];
    for (let i = 0, fp = asInRules(def); i < 4; i++, fp = turned(fp)) all[IN_RULES + i & 3] = fp;
    footprints.set(def, all);
  }
  return all[turns & 3];
}

function asInRules(def: BuildingDef): Footprint {
  const rows = def.occupy.length > 0 ? def.occupy : [['b']];
  const w = Math.max(...rows.map(row => row.length)), h = rows.length;
  const cells = new Uint8Array(w * h);
  rows.forEach((row, z) => row.forEach((cell, x) => { cells[z * w + x] = CELL[cell] ?? FREE; }));
  let apron = 0;
  while (apron < h - 1 && rows[apron].every(cell => cell === 's')) apron++;
  return { w, h, body: { x: 0, z: apron, w, h: h - apron }, apron: { x: 0, z: 0, w: apron && w, h: apron }, cells };
}

function turned({ w, h, body, apron, cells }: Footprint): Footprint {
  const other = new Uint8Array(cells.length), turn = (plot: Plot): Plot => ({ x: plot.z, z: w - plot.x - plot.w, w: plot.h, h: plot.w });
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) other[(w - 1 - x) * h + z] = cells[z * w + x];
  return { w: h, h: w, body: turn(body), apron: turn(apron), cells: other };
}

/** By how many quarters a building is turned. A turret turns to aim, and its base stays where it is. */
export function turnsOf(eid: number, def: BuildingDef): number {
  return def.turretAttach ? 0 : Math.round(Rotation.y[eid] / (Math.PI / 2)) & 3;
}

/** The way out of a building, straight ahead from its door */
export const wayOutOf = (eid: number): { x: number; z: number } => ({ x: Math.round(Math.sin(Rotation.y[eid])), z: Math.round(Math.cos(Rotation.y[eid])) });

/** From the first tile to the middle of the body, in tiles */
export const middleOf = ({ body }: Footprint): { x: number; z: number } => ({ x: body.x + body.w / 2, z: body.z + body.h / 2 });

/** First tile (lowest on both axes) of a building that stands at a world position. */
export function originOf(fp: Footprint, x: number, z: number): { tx: number; tz: number } {
  const middle = middleOf(fp);
  return { tx: Math.round(x / TILE_SIZE - middle.x), tz: Math.round(z / TILE_SIZE - middle.z) };
}

/** World position of a building whose first tile is given. */
export function positionOf(fp: Footprint, tx: number, tz: number): { x: number; z: number } {
  const middle = middleOf(fp);
  return { x: (tx + middle.x) * TILE_SIZE, z: (tz + middle.z) * TILE_SIZE };
}

/** Middle of one tile of a footprint, e.g. a door or a dock, by its column and row in rules.txt. */
export function cellPosition(def: BuildingDef, x: number, z: number, cellX: number, cellZ: number, turns = 0): { x: number; z: number } {
  const o = originOf(footprintOf(def, turns), x, z);
  let { w, h } = footprintOf(def, IN_RULES);
  for (let i = turns - IN_RULES & 3; i > 0; i--) {
    [cellX, cellZ] = [cellZ, w - 1 - cellX];
    [w, h] = [h, w];
  }
  return { x: (o.tx + cellX + 0.5) * TILE_SIZE, z: (o.tz + cellZ + 0.5) * TILE_SIZE };
}

/** Which tiles buildings stand on, for paths, placing and doors. */
export class BuildingGrid {
  /** Grows with every change, so that others can keep what they worked out from the grid. */
  version = 0;
  private w = 0;
  private h = 0;
  private cells = new Uint8Array(0);
  /** Owner + 1 on body tiles, 0 elsewhere */
  private owners = new Uint8Array(0);
  /** Building + 1 on body tiles, 0 elsewhere */
  private ids = new Int32Array(0);
  /** Number and owner of every living building at the last reading */
  private standing: number[] = [];
  /** First tiles of the places where refineries take another pad */
  private padPlaces: { tx: number; tz: number; owner: number }[] = [];

  constructor(
    private rules: GameRules,
    private buildingTypeNames: string[],
    private terrain: TerrainRenderer,
  ) {}

  /** Read the living buildings. Cheap when nothing changed, so it may be called every step. */
  update(world: World): void {
    const w = this.terrain.getMapWidth(), h = this.terrain.getMapHeight();
    const { standing } = this, buildings = buildingQuery(world);
    let count = 0, same = w === this.w && h === this.h;
    for (let i = 0; i < buildings.length; i++) {
      const eid = buildings[i], is = eid * 256 + Owner.playerId[eid];
      if (Health.current[eid] <= 0) continue;
      if (standing[count] !== is) { standing[count] = is; same = false; }
      count++;
    }
    if (same && count === standing.length) return;
    standing.length = count;
    const alive = standing.map(is => is >> 8);
    this.version++;
    if (this.w !== w || this.h !== h) {
      this.w = w;
      this.h = h;
      this.cells = new Uint8Array(w * h);
      this.owners = new Uint8Array(w * h);
      this.ids = new Int32Array(w * h);
    } else {
      this.cells.fill(FREE);
      this.owners.fill(0);
      this.ids.fill(0);
    }
    this.padPlaces = [];
    const pads: { tx: number; tz: number }[] = [];
    for (const eid of alive) {
      const def = this.rules.buildings.get(this.buildingTypeNames[BuildingType.id[eid]] ?? '');
      if (!def) continue;
      const turns = turnsOf(eid, def), fp = footprintOf(def, turns);
      const o = originOf(fp, Position.x[eid], Position.z[eid]);
      if (def.dockable) pads.push(o);
      if (def.refinery) {
        for (const tile of def.deployTiles.slice(1)) {
          const middle = cellPosition(def, Position.x[eid], Position.z[eid], tile.x, tile.y, turns), { tx, tz } = worldToTile(middle.x, middle.z);
          this.padPlaces.push({ tx: tx - 1, tz: tz - 1, owner: Owner.playerId[eid] });
        }
      }
      for (let z = 0; z < fp.h; z++) {
        for (let x = 0; x < fp.w; x++) {
          const tx = o.tx + x, tz = o.tz + z;
          if (tx < 0 || tx >= w || tz < 0 || tz >= h) continue;
          const i = tz * w + tx, cell = fp.cells[z * fp.w + x];
          if (cell > this.cells[i]) this.cells[i] = cell;
          if (cell >= DECK) {
            this.owners[i] = Owner.playerId[eid] + 1;
            this.ids[i] = eid + 1;
          }
        }
      }
    }
    this.padPlaces = this.padPlaces.filter(place => !pads.some(pad => Math.abs(pad.tx - place.tx) <= 1 && Math.abs(pad.tz - place.tz) <= 1));
  }

  /** Where the owner's refineries still take a pad */
  padPlacesOf(owner: number): { tx: number; tz: number }[] {
    return this.padPlaces.filter(place => place.owner === owner).map(({ tx, tz }) => ({ tx, tz }));
  }

  /** The owner's buildings with their first tiles */
  buildingsOf(owner: number): { fp: Footprint; tx: number; tz: number }[] {
    return this.standing.filter(is => (is & 255) === owner).flatMap(is => {
      const eid = is >> 8, def = this.rules.buildings.get(this.buildingTypeNames[BuildingType.id[eid]] ?? '');
      if (!def) return [];
      const fp = footprintOf(def, turnsOf(eid, def));
      return [{ fp, ...originOf(fp, Position.x[eid], Position.z[eid]) }];
    });
  }

  /** The free place for a refinery pad nearest to a point */
  padPlace(owner: number, x: number, z: number, reach = Infinity): { tx: number; tz: number } | null {
    let best: { tx: number; tz: number } | null = null, bestDist = reach;
    for (const place of this.padPlaces) {
      if (place.owner !== owner) continue;
      const dist = Math.hypot((place.tx + 1.5) * TILE_SIZE - x, (place.tz + 1.5) * TILE_SIZE - z);
      if (dist < bestDist) { best = { tx: place.tx, tz: place.tz }; bestDist = dist; }
    }
    return best;
  }

  /** The building before whose front this tile lies, -1 for none */
  doorAt(tx: number, tz: number): number {
    return this.standing.map(is => is >> 8).find(eid => {
      const def = this.rules.buildings.get(this.buildingTypeNames[BuildingType.id[eid]] ?? '');
      if (!def) return false;
      const fp = footprintOf(def, turnsOf(eid, def)), { apron } = fp, o = originOf(fp, Position.x[eid], Position.z[eid]), x = tx - o.tx - apron.x, z = tz - o.tz - apron.z;
      return x >= 0 && x < apron.w && z >= 0 && z < apron.h;
    }) ?? -1;
  }

  cellAt(tx: number, tz: number): number {
    return tx < 0 || tx >= this.w || tz < 0 || tz >= this.h ? FREE : this.cells[tz * this.w + tx];
  }

  /** The building whose body covers a tile, -1 for none */
  buildingAt(tx: number, tz: number): number {
    return tx < 0 || tx >= this.w || tz < 0 || tz >= this.h ? -1 : this.ids[tz * this.w + tx] - 1;
  }

  isSolid(tx: number, tz: number): boolean {
    return this.cellAt(tx, tz) === SOLID;
  }

  /** Whose building stands on this tile; -1 for nobody's. */
  ownerAt(tx: number, tz: number): number {
    return tx < 0 || tx >= this.w || tz < 0 || tz >= this.h ? -1 : this.owners[tz * this.w + tx] - 1;
  }

  /** Can this one tile of a footprint lie here? */
  tileFits(def: BuildingDef, cell: number, tx: number, tz: number): boolean {
    if (def.dockable) return this.cellAt(tx, tz) === DECK;
    if (cell === FREE) return true;
    if (tx < 2 || tx >= this.w - 2 || tz < 2 || tz >= this.h - 2) return false;
    const there = this.cellAt(tx, tz);
    if (cell === APRON) return there < SOLID && this.terrain.isPassableVehicle(tx, tz);
    if (there !== FREE) return false;
    const ground = this.terrain.getTerrainType(tx, tz);
    if (ground === TerrainType.ConcreteSlab) return true;
    return groundsFor(def).has(ground);
  }

  /** Do all tiles fit, with the building's first tile at (tx, tz)? */
  fits(def: BuildingDef, tx: number, tz: number): boolean {
    if (def.dockable) return this.padPlaces.some(place => place.tx === tx && place.tz === tz);
    const fp = footprintOf(def);
    for (let z = 0; z < fp.h; z++) {
      for (let x = 0; x < fp.w; x++) {
        if (!this.tileFits(def, fp.cells[z * fp.w + x], tx + x, tz + z)) return false;
      }
    }
    return true;
  }

  /** Is one of the owner's buildings close enough to build here? */
  isNearOwn(def: BuildingDef, tx: number, tz: number, owner: number): boolean {
    const fp = footprintOf(def), reach = GameConstants.MAX_BUILDING_PLACEMENT_TILE_DIST;
    const x1 = Math.min(this.w, tx + fp.w + reach), z1 = Math.min(this.h, tz + fp.h + reach);
    for (let z = Math.max(0, tz - reach); z < z1; z++) {
      for (let x = Math.max(0, tx - reach); x < x1; x++) {
        if (this.owners[z * this.w + x] === owner + 1) return true;
      }
    }
    return false;
  }

  /** The place nearest to (x, z) where the building fits, near the owner's other buildings unless it is the first. */
  findSite(def: BuildingDef, x: number, z: number, owner: number | null, maxTiles = 40, isGood = (_at: { x: number; z: number }) => true): { x: number; z: number } | null {
    const fp = footprintOf(def), o = originOf(fp, x, z);
    if (def.dockable) {
      const place = owner === null ? null : this.padPlace(owner, x, z);
      return place && positionOf(fp, place.tx, place.tz);
    }
    for (let r = 0; r <= maxTiles; r++) {
      let best: { tx: number; tz: number } | null = null, bestDist = Infinity;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx += Math.abs(dz) === r ? 1 : 2 * r) {
          const dist = dx * dx + dz * dz;
          if (dist >= bestDist || !this.fits(def, o.tx + dx, o.tz + dz)) continue;
          if (owner !== null && !this.isNearOwn(def, o.tx + dx, o.tz + dz, owner)) continue;
          if (!isGood(positionOf(fp, o.tx + dx, o.tz + dz))) continue;
          best = { tx: o.tx + dx, tz: o.tz + dz };
          bestDist = dist;
        }
      }
      if (best) return positionOf(fp, best.tx, best.tz);
    }
    return null;
  }
}

const grounds = new WeakMap<object, Set<TerrainType>>();

/** The kinds of ground that bear a unit or building, `Terrain` in rules.txt */
export function groundsFor(def: { terrain: string[] }): Set<TerrainType> {
  let set = grounds.get(def);
  if (!set) {
    set = new Set((def.terrain.length > 0 ? def.terrain : ['Rock']).flatMap(name => GROUND[name.trim().toLowerCase()] ?? []));
    grounds.set(def, set);
  }
  return set;
}

const GROUND: Record<string, TerrainType[]> = {
  rock: [TerrainType.Rock, TerrainType.ConcreteSlab],
  sand: [TerrainType.Sand, TerrainType.SpiceLow, TerrainType.SpiceHigh],
  dustbowl: [TerrainType.Dunes],
  nbrock: [TerrainType.NBRock],
  infrock: [TerrainType.InfantryRock],
  ramp: [TerrainType.Ramp],
  cliff: [TerrainType.Cliff],
};
