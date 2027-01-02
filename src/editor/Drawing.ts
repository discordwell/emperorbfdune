import { CLIFF, MOST_PLACES, ROCK, SAND, hasRoomForBase, type DrawnMap, type Sheet } from '../config/DrawnMap';
import { MAP_SPICE_BIT, MAP_TERRAIN, TerrainType } from '../rendering/TerrainRenderer';

/** What the hand does to the map: a number is laid on the tiles, see MAP_TERRAIN; the others raise the ground, or set a start. */
export type Work = number | 'raise' | 'lower' | 'smooth' | 'place';

const tile = (type: TerrainType): number => MAP_TERRAIN.indexOf(type);

export interface Tool { name: string; key: string; work: Work; note: string }
export const TOOLS: Tool[] = [
  { name: 'Start', key: 'P', work: 'place', note: 'Click: a player starts here, on rock. Click a number: take it away' },
  { name: 'Rock', key: '1', work: ROCK, note: 'Bases stand on it. Sand rises to it' },
  { name: 'Sand', key: '2', work: SAND, note: 'Worms hunt here' },
  { name: 'Spice', key: '3', work: MAP_SPICE_BIT, note: 'For harvesters' },
  { name: 'Cliff', key: '4', work: CLIFF, note: 'Nobody passes' },
  { name: 'Gravel', key: '5', work: tile(TerrainType.Ramp), note: 'Safe from worms. No buildings' },
  { name: 'Stones', key: '6', work: tile(TerrainType.InfantryRock), note: 'Only infantry passes, and shoots farther' },
  { name: 'Dust bowl', key: '7', work: tile(TerrainType.Dunes), note: 'Only hovercraft pass' },
  { name: 'Smooth', key: '8', work: 'smooth', note: 'Hold it: hills become flatter' },
  { name: 'Raise', key: '9', work: 'raise', note: 'Hold it: a hill grows. Rock stays flat' },
  { name: 'Lower', key: '0', work: 'lower', note: 'Hold it: a hill sinks' },
];

/** Tiles from the middle of a brush to its edge */
export const BRUSHES = [0.6, 1.6, 3, 5.5, 9, 14];
/** Hills need some room, or they are needles. */
const LEAST_HILL = 3;
/** What is raised in a second, of 255, and how much of an unevenness goes in that time */
const LIFT = 140, EVEN = 6;
/** The cliff round the whole */
const RIM = 2;
/** Tiles from a start to the edge of the rock that comes with it: a whole base stands on it, and it is as large as on the smaller maps of the game. Starts keep so far from the rim and from each other that their rocks do not meet. */
const OWN_ROCK = 17.5, INSET = RIM + 18, APART = 37;
const STEPS_BACK = 100;

export interface Point { x: number; z: number }
type State = Pick<Sheet, 'tiles' | 'relief' | 'places'>;

export function blankSheet(id: string, name: string, side: number): Sheet {
  const tiles = new Uint8Array(side * side).fill(SAND);
  for (let z = 0; z < side; z++) for (let x = 0; x < side; x++) if (Math.min(x, z, side - 1 - x, side - 1 - z) < RIM) tiles[z * side + x] = CLIFF;
  return { id, name, width: side, height: side, tiles, relief: new Uint8Array(side * side), places: [] };
}

/** A map under the player's hands, with the way back. It knows nothing of the page. Places are in tiles. */
export class Drawing {
  private past: State[] = [];
  private future: State[] = [];

  constructor(readonly sheet: Sheet) {}

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }

  /** Before each stroke: undo leads back to here. */
  begin(): void {
    this.past.push(this.copy());
    if (this.past.length > STEPS_BACK) this.past.shift();
    this.future = [];
  }

  undo(): void { this.turn(this.past, this.future); }
  redo(): void { this.turn(this.future, this.past); }

  private turn(from: State[], to: State[]): void {
    const state = from.pop();
    if (!state) return;
    to.push(this.copy());
    Object.assign(this.sheet, state);
  }

  private copy(): State {
    const { tiles, relief, places } = this.sheet;
    return { tiles: tiles.slice(), relief: relief.slice(), places: places.map(([x, z]) => [x, z]) };
  }

  /** Lays one kind of ground along a stroke. The rim stays as it is: behind it there is nothing. */
  lay(kind: number, from: Point, to: Point, reach: number): void {
    const { tiles, width, height } = this.sheet;
    this.each(from, to, reach, i => {
      const x = i % width, z = Math.floor(i / width);
      if (Math.min(x, z, width - 1 - x, height - 1 - z) >= RIM) tiles[i] = kind;
    });
  }

  /** Raises, lowers or smooths round a point, most in the middle, for so many seconds. */
  shape(work: 'raise' | 'lower' | 'smooth', at: Point, reach: number, seconds: number): void {
    const { relief, width, height } = this.sheet, before = relief.slice(), wide = Math.max(LEAST_HILL, reach);
    const beside = (x: number, z: number): number => before[Math.min(height - 1, Math.max(0, z)) * width + Math.min(width - 1, Math.max(0, x))];
    this.each(at, at, wide, (i, far) => {
      const share = (1 - (far / wide) ** 2) ** 2, x = i % width, z = Math.floor(i / width);
      if (work !== 'smooth') { relief[i] = Math.min(255, Math.max(0, Math.round(before[i] + (work === 'raise' ? 1 : -1) * LIFT * seconds * share))); return; }
      const mean = (beside(x - 1, z) + beside(x + 1, z) + beside(x, z - 1) + beside(x, z + 1)) / 4, way = (mean - before[i]) * Math.min(1, EVEN * seconds);
      relief[i] = before[i] + (way < 0 ? Math.floor(way) : Math.ceil(way));
    });
  }

  /** A start for one more player. Where he could not build, rock comes with it. The answer says why there is none. */
  addPlace({ x, z }: Point): string {
    const { sheet } = this, { width, height, places } = sheet;
    if (places.length >= MOST_PLACES) return `No more than ${MOST_PLACES} players`;
    const inside = (at: number, side: number): number => Math.min(side - 1 - INSET, Math.max(INSET, Math.floor(at)));
    const place: DrawnMap['places'][number] = [inside(x, width), inside(z, height)];
    const near = places.findIndex(other => Math.hypot(other[0] - place[0], other[1] - place[1]) < APART);
    if (near >= 0) return `Too close to ${near + 1}`;
    this.begin();
    sheet.places = [...places, place];
    const middle = { x: place[0] + 0.5, z: place[1] + 0.5 };
    if (!hasRoomForBase(sheet, place)) this.lay(ROCK, middle, middle, OWN_ROCK);
    return '';
  }

  removePlace(index: number): void {
    this.begin();
    this.sheet.places = this.sheet.places.filter((_, i) => i !== index);
  }

  /** All tiles within reach of a line, with how far each is from it */
  private each(from: Point, to: Point, reach: number, work: (tile: number, far: number) => void): void {
    const { width, height } = this.sheet, dx = to.x - from.x, dz = to.z - from.z, long = dx * dx + dz * dz;
    const [x0, x1] = [Math.min(from.x, to.x) - reach, Math.max(from.x, to.x) + reach], [z0, z1] = [Math.min(from.z, to.z) - reach, Math.max(from.z, to.z) + reach];
    for (let z = Math.max(0, Math.floor(z0)); z <= Math.min(height - 1, z1); z++) for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(width - 1, x1); x++) {
      const px = x + 0.5 - from.x, pz = z + 0.5 - from.z, along = long ? Math.min(1, Math.max(0, (px * dx + pz * dz) / long)) : 0;
      const far = Math.hypot(px - along * dx, pz - along * dz);
      if (far <= reach) work(z * width + x, far);
    }
  }
}
