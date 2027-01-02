import type { ArtEntry } from '../config/ArtIniParser';
import type { GameRules } from '../config/RulesParser';
import { BuildingType, Health, Owner, Position, Rotation, buildingQuery, type World } from '../core/ECS';
import { APRON, FREE, footprintOf, originOf } from '../simulation/BuildingGrid';
import { TILE_SIZE } from '../utils/MathUtils';
import type { FogOfWar } from './FogOfWar';
import { loadModel } from './original/OriginalModel';
import { sidePaint } from './SideColors';
import { Figure, type Stage } from './Stage';

/** An enemy's building as the player saw it last. */
export interface SeenBuilding { type: string; owner: number; x: number; y: number; z: number; turn: number; /** 0 to 1 */ health: number }

const placeOf = ({ x, z }: { x: number; z: number }): string => `${x},${z}`;

/**
 * The enemies' buildings that the player has seen. Out of sight each stays as it was, also when it has been
 * destroyed or repaired since: only somebody who looks again knows better.
 */
export class Remembered {
  static readonly state = ['known'];

  private readonly known = new Map<string, SeenBuilding>();
  /** What really stands there now. */
  private readonly standing = new Map<string, number>();
  /** Those of which somebody sees a corner at least */
  private readonly inSight = new Set<number>();

  constructor(
    private readonly fog: Pick<FogOfWar, 'sees' | 'isTileExplored'>, private readonly rules: Pick<GameRules, 'buildings'>,
    private readonly typeNames: readonly string[], private readonly localPlayer = 0,
  ) {}

  /** Each tick, before anything is drawn. */
  update(world: World): void {
    this.standing.clear();
    this.inSight.clear();
    for (const eid of buildingQuery(world)) {
      const x = Position.x[eid], z = Position.z[eid], isOwn = Owner.playerId[eid] === this.localPlayer;
      const isSeen = isOwn || this.sees(this.typeNames[BuildingType.id[eid]] ?? '', x, z, Rotation.y[eid]);
      if (isSeen) this.inSight.add(eid);
      if (Health.current[eid] <= 0) continue;
      const place = placeOf({ x, z });
      if (isOwn) { this.known.delete(place); continue; }
      this.standing.set(place, eid);
      if (isSeen) this.tell(eid);
    }
    for (const [place, seen] of this.known) if (!this.standing.has(place) && this.sees(seen.type, seen.x, seen.z, seen.turn)) this.known.delete(place);
  }

  /** The player learns how this building stands now. */
  private tell(eid: number): void {
    const seen: SeenBuilding = {
      type: this.typeNames[BuildingType.id[eid]] ?? '', owner: Owner.playerId[eid], x: Position.x[eid], y: Position.y[eid], z: Position.z[eid],
      turn: Rotation.y[eid], health: Health.max[eid] > 0 ? Health.current[eid] / Health.max[eid] : 1,
    };
    this.known.set(placeOf(seen), seen);
  }

  /** The player was told that it is gone. */
  forget(eid: number): void { this.known.delete(placeOf({ x: Position.x[eid], z: Position.z[eid] })); }

  clear(): void { this.known.clear(); }

  /** One corner of it is enough. */
  isInSight(eid: number): boolean { return this.inSight.has(eid); }

  private sees(type: string, x: number, z: number, turn: number): boolean {
    const def = this.rules.buildings.get(type);
    if (!def) return this.fog.sees(x, z);
    const print = footprintOf(def, def.turretAttach ? 0 : Math.round(turn / (Math.PI / 2)) & 3), { tx, tz } = originOf(print, x, z);
    return print.cells.some((cell, i) => cell !== FREE && cell !== APRON
      && this.fog.sees((tx + i % print.w + 0.5) * TILE_SIZE, (tz + Math.floor(i / print.w) + 0.5) * TILE_SIZE));
  }

  get count(): number { return this.known.size; }
  all(): SeenBuilding[] { return [...this.known.values()]; }

  /** Those that nobody sees now. `eid` is the building itself, or null when it is gone and the player does not know. */
  outOfSight(): { seen: SeenBuilding; eid: number | null }[] {
    return [...this.known].filter(([, { type, x, z, turn }]) =>
      this.fog.isTileExplored(Math.floor(x / TILE_SIZE), Math.floor(z / TILE_SIZE)) && !this.sees(type, x, z, turn),
    ).map(([place, seen]) => ({ seen, eid: this.standing.get(place) ?? null }));
  }

  /** Of those the ones that a circle touches. */
  within(x: number, z: number, radius: number): SeenBuilding[] {
    return this.outOfSight().map(({ seen }) => seen).filter(seen => {
      const print = footprintOf(this.rules.buildings.get(seen.type)!, Math.round(seen.turn / (Math.PI / 2)) & 3);
      return Math.hypot(Math.max(0, Math.abs(seen.x - x) - print.w * TILE_SIZE / 2), Math.max(0, Math.abs(seen.z - z) - print.h * TILE_SIZE / 2)) <= radius;
    });
  }
}

/** Shows them where they stood, still, in the half light of the shroud. */
export class RememberedFigures {
  private readonly shown = new Map<string, { seen: SeenBuilding; eid: number | null; figure: Figure | null }>();

  constructor(private readonly remembered: Remembered, private readonly stage: Stage, private readonly art: ReadonlyMap<string, ArtEntry>) {}

  update(): void {
    const now = this.remembered.outOfSight();
    const places = new Set(now.map(({ seen }) => placeOf(seen)));
    for (const [place, { figure }] of this.shown) if (!places.has(place)) {
      if (figure) this.stage.remove(figure);
      this.shown.delete(place);
    }
    for (const { seen, eid } of now) {
      const known = this.shown.get(placeOf(seen));
      if (known) known.eid = eid; else this.put(seen, eid);
    }
  }

  private put(seen: SeenBuilding, eid: number | null): void {
    const entry = { seen, eid, figure: null as Figure | null };
    this.shown.set(placeOf(seen), entry);
    const base = this.art.get(seen.type)?.xaf?.replace(/\.x[ab]f$/i, '');
    if (!base) return;
    void loadModel(...[...shapesOf(seen.health), '_m0', '_l0', ''].map(end => `${base}${end}.xbf`)).then(model => {
      if (!model || this.shown.get(placeOf(seen)) !== entry) return;
      const figure = entry.figure = new Figure(model);
      figure.isLive = false;
      figure.frame = figure.nextFrame = model.clip('Stationary')?.start ?? 0;
      figure.house.copy(sidePaint(seen.owner));
      figure.paint = 1.35; // The shroud takes more than half of the light, and the house's colour must still be read
      figure.place.makeRotationY(seen.turn).setPosition(seen.x, seen.y, seen.z);
      this.stage.add(figure);
    });
  }

  /** For the mouse. */
  all(): Iterable<{ seen: SeenBuilding; eid: number | null; figure: Figure | null }> { return this.shown.values(); }
}

/** The files of a building's shape when this much of it is left, the best first. */
export function shapesOf(health: number): string[] {
  return ['_h2', '_h1', '_h0'].slice(health < 0.35 ? 0 : health < 0.7 ? 1 : 2);
}
