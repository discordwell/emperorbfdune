import type { TerrainRenderer } from './TerrainRenderer';
import { TerrainType } from './TerrainRenderer';
import type { SceneManager } from './SceneManager';
import type { FogOfWar } from './FogOfWar';
import type { Remembered } from './Remembered';
import type { UnitRenderer } from './UnitRenderer';
import type { Ground, Rules } from '../core/GameContext';
import { Position, Owner, Health, Harvester, Selectable, unitQuery, buildingQuery, type World, hasComponent } from '../core/ECS';
import { sideColor } from './SideColors';
import { HAZE } from '../simulation/Sandstorm';
import { hunts } from '../simulation/SandwormSystem';
import { TILE_SIZE } from '../utils/MathUtils';

type Rgb = [number, number, number];

/** For a ground that was laid by hand, which has no colours of its own. Of these a map takes only the spice. */
const GROUND: Record<TerrainType, Rgb> = {
  [TerrainType.Sand]: [184, 146, 92],
  [TerrainType.Dunes]: [170, 130, 78],
  [TerrainType.Rock]: [104, 82, 68],
  [TerrainType.NBRock]: [118, 94, 76],
  [TerrainType.InfantryRock]: [86, 72, 66],
  [TerrainType.Ramp]: [140, 112, 84],
  [TerrainType.Cliff]: [46, 36, 32],
  [TerrainType.ConcreteSlab]: [150, 146, 138],
  [TerrainType.SpiceLow]: [226, 124, 40],
  [TerrainType.SpiceHigh]: [255, 104, 20],
};

/** Sides of a script are red until it says otherwise, and red on the radar means an enemy. */
const SCRIPT_RED = 9;
const FRIEND = '#b4e494', BYSTANDER = '#b9aa90';

/** The colours of the units, as bright as they go: dark red is lost on the dark dial. */
const bright = new Map<string, string>();
function dotColor(player: number): string {
  const color = sideColor(player);
  let lit = bright.get(color);
  if (!lit) {
    const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    const lift = 255 / Math.max(1, ...rgb);
    lit = `rgb(${rgb.map((c) => Math.round(Math.min(255, c * lift) * 0.85 + 38)).join()})`;
    bright.set(color, lit);
  }
  return lit;
}

/** Of the ground on the dial, on average, 0 to 255. */
const BRIGHTNESS = 105;

interface Point { x: number; z: number }
interface Ping { x: number; z: number; color: string; born: number }

/**
 * The round radar. The map turns with the camera, so that up on the radar is always up on the
 * screen; the outline shows the ground that is really in view.
 */
export class MinimapRenderer {
  private canvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
  private ctx = this.canvas.getContext('2d')!;
  private ground = document.createElement('canvas'); // One pixel for each tile
  /** The colours of the map, as bright as the dial needs them; read once, by daylight. */
  private overview: Float32Array | null | undefined;
  private fog = document.createElement('canvas');
  private pings: Ping[] = [];
  /** What a mission points at now, see ui/PlaceMarks.ts */
  places: readonly Point[] = [];
  private radarActive = false;
  private updates = 0;
  /** Of the fog that is painted now */
  private fogVersion = -1;
  /** What shows wherever it stands, in a white ring: the last buildings of an enemy, and then his last units */
  alwaysShown: ReadonlySet<number> = new Set();
  /** What the weapon of a palace would reach, while somebody aims it */
  target: { x: number; z: number; radius: number } | null = null;

  /** Tiles on which the building in the hand could stand */
  land: readonly { tx: number; tz: number }[] | null = null;

  private readonly terrain: TerrainRenderer;
  private readonly sceneManager: SceneManager;

  constructor(private readonly battle: Rules & Ground, private readonly units: UnitRenderer, private readonly fogOfWar: FogOfWar, private readonly remembered: Remembered) {
    this.terrain = battle.terrain;
    this.sceneManager = battle.scene;
  }

  /** An Outpost is needed to see anything on the radar, or a mission gives it. */
  private hasRadar(world: World): boolean {
    const { house, radarGiven, gameRules, rising } = this.battle;
    return radarGiven || house.gameMode === 'observer' || buildingQuery(world).some(eid => Owner.playerId[eid] === 0 && Health.current[eid] > 0
      && !rising.has(eid) && gameRules.buildings.get(this.units.nameOf(eid))?.outpost);
  }

  isRadarActive(): boolean { return this.radarActive; }

  flashPing(x: number, z: number, color: string): void {
    this.pings.push({ x, z, color, born: performance.now() });
    if (this.pings.length > 12) this.pings.shift();
  }

  private readGround(): Float32Array | null {
    const colors = this.terrain.overview();
    if (!colors) return null;
    let sum = 0;
    for (let i = 0; i < colors.length; i += 4) sum += colors[i] * 0.3 + colors[i + 1] * 0.59 + colors[i + 2] * 0.11;
    const lift = Math.min(3, BRIGHTNESS / Math.max(1, sum / (colors.length / 4)));
    return colors.map(value => value * lift);
  }

  private renderTerrain(): void {
    const w = this.terrain.getMapWidth();
    const h = this.terrain.getMapHeight();
    if (w <= 0 || h <= 0) return;
    this.ground.width = w;
    this.ground.height = h;
    const overview = this.overview ??= this.readGround(), image = new ImageData(w, h);
    for (let tz = 0, i = 0; tz < h; tz++) {
      for (let tx = 0; tx < w; tx++, i += 4) {
        const spice = Math.min(1, this.terrain.getSpice(tx, tz));
        const type = this.terrain.getTerrainType(tx, tz);
        const base = overview && type !== TerrainType.ConcreteSlab ? overview.subarray(i, i + 3) : GROUND[type] ?? [0, 0, 0];
        const dark = overview && type === TerrainType.Cliff ? 0.6 : 1;
        const rich = GROUND[TerrainType.SpiceHigh];
        const k = spice > 0 ? 0.55 + 0.45 * spice : 0;
        for (let c = 0; c < 3; c++) image.data[i + c] = dark * (base[c] + (rich[c] - base[c]) * k);
        image.data[i + 3] = 255;
      }
    }
    this.ground.getContext('2d')!.putImageData(image, 0, 0);
  }

  private renderFog(): void {
    const fog = this.fogOfWar;
    if (!fog.isEnabled() || fog.version === this.fogVersion || fog.width === 0) return;
    this.fogVersion = fog.version;
    const { width, height, shade } = fog;
    if (this.fog.width !== width || this.fog.height !== height) { this.fog.width = width; this.fog.height = height; }
    const image = new ImageData(width, height);
    // A little lighter than on the battlefield, so that the ground can still be read
    for (let i = 0; i < shade.length; i++) image.data[i * 4 + 3] = shade[i] < 118 ? 245 - shade[i] * 1.19 : (255 - shade[i]) * 0.77;
    this.fog.getContext('2d')!.putImageData(image, 0, 0);
  }

  // --- From the world to the dial and back -------------------------------------------

  private frame(): { size: number; scale: number; cos: number; sin: number; w: number; h: number } {
    const w = this.terrain.getMapWidth() * TILE_SIZE;
    const h = this.terrain.getMapHeight() * TILE_SIZE;
    const size = this.canvas.width;
    const turn = this.sceneManager.getCameraRotation();
    return { size, scale: size * 0.97 / Math.hypot(w, h), cos: Math.cos(turn), sin: Math.sin(turn), w, h };
  }

  /** The place under a point of the window. */
  worldAt(x: number, y: number): { x: number; z: number } {
    const f = this.frame();
    const rect = this.canvas.getBoundingClientRect();
    const dx = ((x - rect.left) / rect.width - 0.5) * f.size / f.scale;
    const dy = ((y - rect.top) / rect.height - 0.5) * f.size / f.scale;
    const clamp = (v: number, max: number): number => Math.max(0, Math.min(max, v));
    return { x: clamp(f.w / 2 + dx * f.cos + dy * f.sin, f.w), z: clamp(f.h / 2 - dx * f.sin + dy * f.cos, f.h) };
  }

  // --- Drawing ---------------------------------------------------------------------------

  update(world: World): void {
    if (this.updates++ % 125 === 0) this.renderTerrain();
    if (this.updates % 25 === 1) this.radarActive = this.hasRadar(world);
    if (this.updates % 5 === 1) this.renderFog();
    const size = Math.round(this.canvas.clientWidth * Math.min(window.devicePixelRatio || 1, 2));
    if (size > 0 && this.canvas.width !== size) this.canvas.width = this.canvas.height = size;
    const { ctx } = this;
    const f = this.frame();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#14100d';
    ctx.fillRect(0, 0, f.size, f.size);
    const dot = f.size / 176;
    const at = (x: number, z: number): [number, number] => {
      const dx = (x - f.w / 2) * f.scale;
      const dz = (z - f.h / 2) * f.scale;
      return [f.size / 2 + dx * f.cos - dz * f.sin, f.size / 2 + dx * f.sin + dz * f.cos];
    };
    if (!this.radarActive) { this.drawOffline(f.size); this.drawPlaces(at, dot); return; }

    ctx.setTransform(f.cos, f.sin, -f.sin, f.cos, f.size / 2, f.size / 2);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.ground, -f.w * f.scale / 2, -f.h * f.scale / 2, f.w * f.scale, f.h * f.scale);
    if (this.fogOfWar.isEnabled() && this.fogVersion >= 0) {
      ctx.drawImage(this.fog, -f.w * f.scale / 2, -f.h * f.scale / 2, f.w * f.scale, f.h * f.scale);
    }
    if (this.land) {
      ctx.fillStyle = '#b4e49499';
      const side = TILE_SIZE * f.scale;
      for (const { tx, tz } of this.land) ctx.fillRect(tx * side - f.w * f.scale / 2, tz * side - f.h * f.scale / 2, side, side);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    const ring = (x: number, z: number, radius: number, color: string, width: number): void => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width * dot;
      ctx.beginPath();
      ctx.arc(...at(x, z), radius, 0, Math.PI * 2);
      ctx.stroke();
    };
    const building = (type: string, owner: number, x: number, z: number, strength: number): void => {
      if (this.battle.gameRules.buildings.get(type)?.hideOnRadar) return;
      const [cx, cy] = at(x, z);
      // Barrels belong to some side by their number, and looked like buildings that are left to destroy
      if (/^INBarrel/.test(type)) return;
      if (type === 'BeaconFlare') { this.drawBeacon(cx, cy, dot); return; }
      const half = (type.endsWith('ConYard') ? 3.6 : 2.6) * dot;
      ctx.globalAlpha = strength;
      ctx.fillStyle = '#0c0a08';
      ctx.fillRect(cx - half - dot * 0.7, cy - half - dot * 0.7, half * 2 + dot * 1.4, half * 2 + dot * 1.4);
      ctx.fillStyle = this.colourOf(owner);
      ctx.fillRect(cx - half, cy - half, half * 2, half * 2);
      ctx.globalAlpha = 1;
    };
    for (const { seen } of this.remembered.outOfSight()) building(seen.type, seen.owner, seen.x, seen.z, 0.6);
    for (const eid of buildingQuery(world)) {
      const owner = Owner.playerId[eid];
      if (Health.current[eid] <= 0 || (owner !== 0 && !this.remembered.isInSight(eid) && !this.alwaysShown.has(eid))) continue;
      building(this.units.nameOf(eid), owner, Position.x[eid], Position.z[eid], 1);
    }
    for (const eid of unitQuery(world)) {
      const owner = Owner.playerId[eid];
      // Dead, aboard a transport, or an enemy under the shroud or a cloak
      if (Health.current[eid] <= 0 || Position.x[eid] < 0 || (owner !== 0 && !this.units.isShown(eid) && !this.alwaysShown.has(eid))) continue;
      const [x, y] = at(Position.x[eid], Position.z[eid]);
      ctx.fillStyle = owner === 0 && hasComponent(world, Harvester, eid) ? '#ffd75e' : this.colourOf(owner);
      const half = (this.battle.combatSystem.fighters.infantry[eid] ? 1 : 1.6) * dot;
      ctx.fillRect(x - half, y - half, half * 2, half * 2);
    }

    for (const eid of this.alwaysShown) if (Health.current[eid] > 0) ring(Position.x[eid], Position.z[eid], 7 * dot, '#fff', 1);
    for (const worm of this.battle.sandwormSystem.getWorms()) if (hunts(worm)) ring(worm.x, worm.z, 7 * dot, '#ff8a1e', 2);
    const storm = this.battle.sandstorm.at;
    if (storm) this.drawStorm(...at(storm.x, storm.z), Math.max(5 * dot, HAZE * f.scale));
    this.drawView(at, dot);
    this.drawPlaces(at, dot);
    if (this.target) ring(this.target.x, this.target.z, Math.max(6 * dot, this.target.radius * f.scale), '#ff5a3c', 1.6);
    for (const [maker, rally] of this.battle.commands.allRallies()) {
      if (Selectable.selected[maker] !== 1) continue;
      const [x, y] = at(rally.x, rally.z);
      ctx.fillStyle = '#ffc65a';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y - 8 * dot);
      ctx.lineTo(x + 6 * dot, y - 5.5 * dot);
      ctx.lineTo(x + dot, y - 3.5 * dot);
      ctx.fill();
    }
    const now = performance.now();
    this.pings = this.pings.filter((ping) => now - ping.born < 2400);
    for (const ping of this.pings) {
      const t = ((now - ping.born) % 800) / 800;
      ctx.globalAlpha = 1 - t;
      ring(ping.x, ping.z, (3 + t * 15) * dot, ping.color, 2.4);
    }
    ctx.globalAlpha = 1;
  }

  /** A whirl of pale sand where the storm is, two arms that turn round it. */
  private drawStorm(x: number, y: number, radius: number): void {
    const { ctx } = this, turn = performance.now() / 400;
    ctx.fillStyle = '#fff0bc66';
    ctx.strokeStyle = '#fff0bc';
    ctx.lineWidth = radius * 0.22;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    for (const side of [0, Math.PI]) {
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.62, turn + side, turn + side + 2.2);
      ctx.stroke();
    }
  }

  /** What a mission points at, with or without a radar. */
  private drawPlaces(at: (x: number, z: number) => [number, number], dot: number): void {
    for (const { x, z } of this.places) this.drawBeacon(...at(x, z), dot);
  }

  /** The colour of a side on the radar. */
  colourOf(owner: number): string {
    const { sideColours, diplomacy } = this.battle;
    if (sideColours.get(owner) !== SCRIPT_RED || diplomacy.isEnemy(0, owner)) return dotColor(owner);
    return diplomacy.isFriend(0, owner) ? FRIEND : BYSTANDER;
  }

  /** Where a mission sends the player: a yellow point with a ring that grows, as long as the beacon burns. */
  private drawBeacon(x: number, y: number, dot: number): void {
    const { ctx } = this, t = (performance.now() % 1400) / 1400;
    ctx.fillStyle = ctx.strokeStyle = '#ffd040';
    ctx.lineWidth = 2 * dot;
    ctx.beginPath();
    ctx.arc(x, y, 2.6 * dot, 0, Math.PI * 2);
    ctx.fill();
    for (const [radius, strength] of [[6, 1], [6 + t * 9, 1 - t]]) {
      ctx.globalAlpha = strength;
      ctx.beginPath();
      ctx.arc(x, y, radius * dot, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  /** The four corners of the screen, projected on the ground. */
  private drawView(at: (x: number, z: number) => [number, number], dot: number): void {
    const { innerWidth: w, innerHeight: h } = window;
    const corners = [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => this.sceneManager.screenToWorld(x, y) ?? (y === 0 ? this.sceneManager.screenToWorld(x, h * 0.2) : null));
    if (corners.some((c) => c === null)) return;
    const { ctx } = this;
    ctx.strokeStyle = '#fff6df';
    ctx.lineWidth = 1.4 * dot;
    ctx.beginPath();
    for (const corner of corners) ctx.lineTo(...at(corner!.x, corner!.z));
    ctx.closePath();
    ctx.stroke();
  }

  private drawOffline(size: number): void {
    const { ctx } = this;
    const middle = size / 2;
    ctx.strokeStyle = '#f7eedb26';
    ctx.lineWidth = size / 176;
    for (const r of [0.17, 0.32]) {
      ctx.beginPath();
      ctx.arc(middle, middle, size * r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#c3b69e';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.round(size * 0.085)}px ${getComputedStyle(document.body).fontFamily}`;
    ctx.fillText('Radar needs', middle, middle - size * 0.05);
    ctx.fillText('an Outpost', middle, middle + size * 0.05);
  }
}
