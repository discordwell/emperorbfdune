import * as THREE from 'three';
import type { Sight } from '../simulation/combat/Sight';
import { TILE_SIZE } from '../utils/MathUtils';
import { groundLift, noShroud, surroundings } from './Surroundings';
import type { TerrainRenderer } from './TerrainRenderer';

/** Side of a cell in world units: the one in which the rules reckon who sees what. */
const CELL = 2 * TILE_SIZE;
/** How much of the ground is seen, 0 to 255: nothing at all of what was never explored. On dark maps the dusk is lighter. */
const NEVER = 0, EXPLORED = 118, IN_SIGHT = 255;
/** Share of the way to its new brightness that a cell goes each step. */
const EASE = 0.2;
/** Steps between two looks, and between two of the rules */
const LOOK_EVERY = 4, RULES_LOOK = 8;

/**
 * The shroud over what the player has never seen, and the dusk over what nobody of his sees now. What counts as seen is
 * the rules' own sight, so that one sees exactly what one's units can shoot at. All shaders of the battlefield read it.
 */
export class FogOfWar {
  static readonly state = ['known', 'enabled', 'keepsSight'];

  /** What was explored once stays in sight, as in the original's campaign; in a skirmish the dusk comes back. */
  keepsSight = false;
  /** Cells of the map, and how bright each is shown */
  width = 0;
  height = 0;
  shade = new Uint8Array(0);
  /** Changes whenever `shade` does. */
  version = 0;
  private known = new Uint8Array(0);
  private goal = new Uint8Array(0);
  private raw = new Uint8Array(0);
  private texture: THREE.DataTexture | null = null;
  private enabled = true;
  private sinceLook = LOOK_EVERY;
  private isEasing = false;
  /** What one's own see before the rules have looked for the first time */
  private opening: Uint8Array | null = null;
  private steps = 0;

  constructor(private readonly terrain: Pick<TerrainRenderer, 'getMapWidth' | 'getMapHeight'>, private readonly sight: Pick<Sight, 'sees' | 'hasLooked'>, private readonly player = 0) {}

  /** Nothing is known of a new map. */
  private fit(): void {
    const width = Math.ceil(this.terrain.getMapWidth() * TILE_SIZE / CELL), height = Math.ceil(this.terrain.getMapHeight() * TILE_SIZE / CELL);
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    const count = width * height;
    if (this.known.length !== count) this.known = new Uint8Array(count);
    this.raw = new Uint8Array(count);
    this.goal = new Uint8Array(count);
    this.shade = new Uint8Array(count);
    this.texture?.dispose();
    this.texture = new THREE.DataTexture(this.shade, width, height, THREE.RedFormat);
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.unpackAlignment = 1;
    this.texture.needsUpdate = true;
    surroundings.shroudSize.value.set(width * CELL, height * CELL);
    this.show();
  }

  private show(): void { surroundings.shroud.value = this.enabled && this.texture ? this.texture : noShroud(); }

  isEnabled(): boolean { return this.enabled; }
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.version++;
    this.show();
  }

  /** `onRock`: men on infantry rock are seen only from near. */
  sees(x: number, z: number, onRock = false): boolean {
    return !this.enabled || (this.opening ? this.isIn(this.opening, x, z) : this.sight.sees(this.player, x, z, onRock)) || (this.keepsSight && this.isIn(this.known, x, z));
  }

  isTileVisible(tx: number, tz: number): boolean { return this.sees((tx + 0.5) * TILE_SIZE, (tz + 0.5) * TILE_SIZE); }
  isTileExplored(tx: number, tz: number): boolean { return !this.enabled || this.isIn(this.known, (tx + 0.5) * TILE_SIZE, (tz + 0.5) * TILE_SIZE); }

  private isIn(cells: Uint8Array, x: number, z: number): boolean {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    return cx >= 0 && cz >= 0 && cx < this.width && cz < this.height && cells[cz * this.width + cx] === 1;
  }

  /** After each step. */
  update(): void {
    this.fit();
    if (!this.enabled) return;
    if (++this.steps > RULES_LOOK) this.opening = null;
    if (++this.sinceLook >= LOOK_EVERY) this.look();
    this.ease(EASE);
  }

  /** At once, for the first picture. `seers`: one's own units and buildings, and how far they see. */
  begin(seers: Iterable<{ x: number; z: number; range: number }>): void {
    this.fit();
    const opening = new Uint8Array(this.width * this.height);
    // In a loaded battle they have looked, and know more than these circles
    this.opening = this.sight.hasLooked ? null : opening;
    for (const { x, z, range } of seers) for (let cz = 0, i = 0; cz < this.height; cz++) for (let cx = 0; cx < this.width; cx++, i++) {
      if (((cx + 0.5) * CELL - x) ** 2 + ((cz + 0.5) * CELL - z) ** 2 <= range * range) opening[i] = 1;
    }
    this.steps = 0;
    this.look();
    this.ease(1);
    this.show();
  }

  private look(): void {
    this.sinceLook = 0;
    const { width, height, known, raw, sight, player, keepsSight, opening } = this;
    const explored = EXPLORED * Math.sqrt(groundLift);
    for (let z = 0, i = 0; z < height; z++) for (let x = 0; x < width; x++, i++) {
      const isSeen = opening ? opening[i] === 1 : sight.sees(player, (x + 0.5) * CELL, (z + 0.5) * CELL);
      if (isSeen) known[i] = 1;
      raw[i] = isSeen ? IN_SIGHT : !known[i] ? NEVER : keepsSight ? IN_SIGHT : explored;
    }
    this.soften();
  }

  /** Each cell takes a quarter from its neighbours on each side, along and across. */
  private soften(): void {
    const { width, height, raw, goal } = this;
    for (let z = 0, i = 0; z < height; z++) {
      const up = z > 0 ? -width : 0, down = z < height - 1 ? width : 0;
      for (let x = 0; x < width; x++, i++) {
        const left = x > 0 ? -1 : 0, right = x < width - 1 ? 1 : 0;
        const value = (raw[i] * 4 + (raw[i + up] + raw[i + down] + raw[i + left] + raw[i + right]) * 2
          + raw[i + up + left] + raw[i + up + right] + raw[i + down + left] + raw[i + down + right]) >> 4;
        if (goal[i] === value) continue;
        goal[i] = value;
        this.isEasing = true;
      }
    }
  }

  /** Light and dark come and go softly while units move. */
  private ease(part: number): void {
    if (!this.isEasing) return;
    this.isEasing = false;
    const { shade, goal } = this;
    for (let i = 0; i < shade.length; i++) {
      const way = goal[i] - shade[i];
      if (way === 0) continue;
      shade[i] += way > 0 ? Math.ceil(way * part) : Math.floor(way * part);
      this.isEasing = true;
    }
    this.version++;
    if (this.texture) this.texture.needsUpdate = true;
  }

  /** Only what this side has explored is known from now on. */
  learn(isExplored: (x: number, z: number) => boolean): void {
    this.fit();
    for (let z = 0, i = 0; z < this.height; z++) for (let x = 0; x < this.width; x++, i++) this.known[i] = isExplored((x + 0.5) * CELL, (z + 0.5) * CELL) ? 1 : 0;
    this.sinceLook = LOOK_EVERY;
  }

  // Missions and crates lift the shroud, or lay it again.
  revealAll(): void { this.fit(); this.known.fill(1); this.sinceLook = LOOK_EVERY; }
  revealWorldArea(x: number, z: number, radius: number): void { this.setKnown(x, z, radius, 1); }
  coverWorldArea(x: number, z: number, radius: number): void { this.setKnown(x, z, radius, 0); }

  private setKnown(x: number, z: number, radius: number, known: 0 | 1): void {
    this.fit();
    for (let cz = 0, i = 0; cz < this.height; cz++) for (let cx = 0; cx < this.width; cx++, i++) {
      if (((cx + 0.5) * CELL - x) ** 2 + ((cz + 0.5) * CELL - z) ** 2 <= radius * radius) this.known[i] = known;
    }
    this.sinceLook = LOOK_EVERY;
  }
}
