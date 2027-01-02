import type { TerrainRenderer } from './TerrainRenderer';
import { TerrainType } from './TerrainRenderer';
import type { SceneManager } from './SceneManager';
import type { FogOfWar } from './FogOfWar';
import type { Remembered } from './Remembered';
import type { UnitRenderer } from './UnitRenderer';
import type { Ground, Rules } from '../core/GameContext';
import { PLAYER, WATCHES } from '../core/Me';
import { Position, Owner, Health, Harvester, Selectable, unitQuery, buildingQuery, type World, hasComponent } from '../core/ECS';
import { sideColor } from './SideColors';
import { HAZE } from '../simulation/Sandstorm';
import { hunts } from '../simulation/SandwormSystem';
import { TILE_SIZE } from '../utils/MathUtils';

type Rgb = [number, number, number];

/** The violet map of the original's dial, with a little more between sand and rock. */
const GROUND: Record<TerrainType, Rgb> = {
  [TerrainType.Sand]: [136, 82, 190],
  [TerrainType.Dunes]: [108, 62, 152],
  [TerrainType.Rock]: [78, 76, 130],
  [TerrainType.NBRock]: [90, 84, 146],
  [TerrainType.InfantryRock]: [62, 58, 104],
  [TerrainType.Ramp]: [108, 86, 168],
  [TerrainType.Cliff]: [36, 20, 66],
  [TerrainType.ConcreteSlab]: [110, 110, 140],
  [TerrainType.SpiceLow]: [226, 104, 60],
  [TerrainType.SpiceHigh]: [255, 104, 30],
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

interface Point { x: number; z: number }
/** A goal of a mission; of some only the area is known, and some the mission points at just now */
interface PlaceOnRadar extends Point { colour: string; rough: boolean; calls: boolean }
interface Ping { x: number; z: number; color: string; born: number }

/** Radius inside the ring of the frame, and what the corners of the map leave free to it; the whole dial is 1. See powerRing in ui/GameUI.ts. */
const INSIDE = 0.825, REACH = 0.97;
/** ms in which the beam goes round, in which an alarm closes in on its place, and for which it marks it */
const BEAM = 1100, CLOSE_IN = 900, PING_STAYS = 3200;
/** ms in which the beam goes round afterwards, and from one round to the next: it is on half of the pictures of 2001. Part of a circle that it lights, up to the outer ring */
const SWEEP = 2600, SWEEP_AGAIN = 5200, WEDGE = 0.042, OUTER = 0.98;
/** World units within which one alarm is enough while it lasts */
const NEAR = 24;

/** More units than this are shown anew in every second step only. */
const MANY = 1000;

/**
 * The round radar. The map turns with the camera, so that up on the radar is always up on the
 * screen; the pale patch is the ground that is really in view. The battlefield shines through the dial.
 */
export class MinimapRenderer {
  private canvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
  private ctx = this.canvas.getContext('2d')!;
  private ground = document.createElement('canvas'); // One pixel for each tile
  private fog = document.createElement('canvas');
  private pings: Ping[] = [];
  /** What a mission asks for and points at, see ui/PlaceMarks.ts */
  places: readonly PlaceOnRadar[] = [];
  private radarActive = false;
  /** When the radar came on: then its beam goes round once and uncovers the map */
  private wokeAt = -Infinity;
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

  /** An Outpost is needed to see anything on the radar, or a mission gives it. Who is out of the battle looks where he likes. */
  private hasRadar(world: World): boolean {
    const { house, radarGiven, gameRules, rising, victorySystem } = this.battle;
    return radarGiven || WATCHES || house.gameMode === 'observer' || victorySystem.isBeaten(PLAYER) || buildingQuery(world).some(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0
      && !rising.has(eid) && gameRules.buildings.get(this.units.nameOf(eid))?.outpost);
  }

  isRadarActive(): boolean { return this.radarActive; }

  flashPing(x: number, z: number, color: string): void {
    const now = performance.now();
    if (this.pings.some((ping) => ping.color === color && now - ping.born < PING_STAYS && Math.hypot(ping.x - x, ping.z - z) < NEAR)) return;
    this.pings.push({ x, z, color, born: now });
    if (this.pings.length > 12) this.pings.shift();
  }

  private renderTerrain(): void {
    const w = this.terrain.getMapWidth();
    const h = this.terrain.getMapHeight();
    if (w <= 0 || h <= 0) return;
    this.ground.width = w;
    this.ground.height = h;
    const image = new ImageData(w, h);
    for (let tz = 0, i = 0; tz < h; tz++) {
      for (let tx = 0; tx < w; tx++, i += 4) {
        const spice = Math.min(1, this.terrain.getSpice(tx, tz));
        const base = GROUND[this.terrain.getTerrainType(tx, tz)] ?? [0, 0, 0];
        const rich = GROUND[TerrainType.SpiceHigh];
        const k = spice > 0 ? 0.55 + 0.45 * spice : 0;
        for (let c = 0; c < 3; c++) image.data[i + c] = base[c] + (rich[c] - base[c]) * k;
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
    return { size, scale: size * INSIDE * REACH / Math.hypot(w, h), cos: Math.cos(turn), sin: Math.sin(turn), w, h };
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

  /** The mark under the pointer, or the nearest one beside it: it is small, and a finger is not. */
  markAt(x: number, y: number): Point | null {
    const at = this.worldAt(x, y), edge = this.worldAt(x + 14, y), away = (p: Point): number => Math.hypot(p.x - at.x, p.z - at.z);
    const [nearest] = [...this.places].sort((a, b) => away(a) - away(b));
    return nearest && away(nearest) <= Math.hypot(edge.x - at.x, edge.z - at.z) ? nearest : null;
  }

  // --- Drawing ---------------------------------------------------------------------------

  update(world: World): void {
    if (this.updates++ % 125 === 0) this.renderTerrain();
    if (this.updates % 25 === 1) {
      const isOn = this.hasRadar(world);
      // Not for one that is there from the beginning
      if (isOn && !this.radarActive && this.updates > 25) this.wokeAt = performance.now();
      this.radarActive = isOn;
    }
    if (this.updates % 5 === 1) this.renderFog();
    // Thousands of points move as well when they are drawn anew twelve times a second
    if (this.updates % 2 && this.updates > 25 && unitQuery(world).length > MANY) return;
    const size = Math.round(this.canvas.clientWidth * Math.min(window.devicePixelRatio || 1, 2));
    if (size > 0 && this.canvas.width !== size) this.canvas.width = this.canvas.height = size;
    const { ctx } = this;
    const f = this.frame();
    const middle = f.size / 2;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, f.size, f.size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(middle, middle, middle * INSIDE, 0, Math.PI * 2);
    ctx.clip();
    const glass = ctx.createRadialGradient(middle, middle, 0, middle, middle, middle * INSIDE);
    for (const [at, strength] of this.radarActive ? [[0, 0.86], [1, 0.74]] : [[0, 0.62], [0.6, 0.5], [1, 0.3]]) glass.addColorStop(at, `rgba(7, 6, 16, ${strength})`);
    ctx.fillStyle = glass;
    ctx.fillRect(0, 0, f.size, f.size);
    const dot = f.size / 176;
    const at = (x: number, z: number): [number, number] => {
      const dx = (x - f.w / 2) * f.scale;
      const dz = (z - f.h / 2) * f.scale;
      return [f.size / 2 + dx * f.cos - dz * f.sin, f.size / 2 + dx * f.sin + dz * f.cos];
    };
    // Without an Outpost the dial is empty, as in the original, but for what a mission points at
    if (this.radarActive) {
      const turn = (performance.now() - this.wokeAt) / BEAM;
      if (turn < 1) this.drawBeam(middle, turn * Math.PI * 2 - Math.PI / 2);
      this.drawMap(world, f, at, dot);
    } else this.drawPlaces(at, dot);
    ctx.restore();
    const part = (performance.now() - Math.max(0, this.wokeAt + BEAM)) % SWEEP_AGAIN / SWEEP;
    if (this.radarActive && part >= 0 && part < 1) this.sweep(middle, part * Math.PI * 2 - Math.PI / 2, WEDGE, 0.7, OUTER);
  }

  /** Light that ends in a bright edge at this angle. */
  private sweep(middle: number, angle: number, share: number, strength: number, reach: number): void {
    const { ctx } = this, light = ctx.createConicGradient(angle - share * Math.PI * 2, middle, middle);
    light.addColorStop(0, 'rgba(60, 235, 150, 0)');
    light.addColorStop(share, `rgba(60, 235, 150, ${strength})`);
    light.addColorStop(share + 0.002, 'rgba(60, 235, 150, 0)');
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.arc(middle, middle, middle * reach, 0, Math.PI * 2);
    ctx.fill();
  }

  /** What is drawn after it shows only where the beam has been. */
  private drawBeam(middle: number, angle: number): void {
    const { ctx } = this;
    this.sweep(middle, angle, 0.11, 0.75, 1);
    ctx.beginPath();
    ctx.moveTo(middle, middle);
    ctx.arc(middle, middle, middle, -Math.PI / 2, angle - 0.25);
    ctx.clip();
  }

  private drawMap(world: World, f: ReturnType<MinimapRenderer['frame']>, at: (x: number, z: number) => [number, number], dot: number): void {
    const { ctx } = this, middle = f.size / 2;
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
    // Where the map ends, also where nobody has been
    ctx.strokeStyle = 'rgba(122, 116, 255, .4)';
    ctx.lineWidth = f.size / 176;
    ctx.strokeRect(-f.w * f.scale / 2, -f.h * f.scale / 2, f.w * f.scale, f.h * f.scale);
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
      if (Health.current[eid] <= 0 || (owner !== PLAYER && !this.remembered.isInSight(eid) && !this.alwaysShown.has(eid))) continue;
      building(this.units.nameOf(eid), owner, Position.x[eid], Position.z[eid], 1);
    }
    // Thousands of them: the brush changes only with the colour, and nothing is made for a place
    const colours: string[] = [], { infantry } = this.battle.combatSystem.fighters;
    let brush = '';
    for (const eid of unitQuery(world)) {
      const owner = Owner.playerId[eid];
      // Dead, aboard a transport, or an enemy under the shroud or a cloak
      if (Health.current[eid] <= 0 || Position.x[eid] < 0 || (owner !== PLAYER && !this.units.isShown(eid) && !this.alwaysShown.has(eid))) continue;
      const colour = owner === PLAYER && hasComponent(world, Harvester, eid) ? '#ffd75e' : colours[owner] ??= this.colourOf(owner);
      if (colour !== brush) ctx.fillStyle = brush = colour;
      const dx = (Position.x[eid] - f.w / 2) * f.scale, dz = (Position.z[eid] - f.h / 2) * f.scale, half = (infantry[eid] ? 1 : 1.6) * dot;
      ctx.fillRect(middle + dx * f.cos - dz * f.sin - half, middle + dx * f.sin + dz * f.cos - half, half * 2, half * 2);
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
    this.drawPings(at, dot);
  }

  /** A square that turns and closes in on the place, as the original draws an alarm. */
  private drawPings(at: (x: number, z: number) => [number, number], dot: number): void {
    const { ctx } = this, now = performance.now();
    this.pings = this.pings.filter((ping) => now - ping.born < PING_STAYS);
    for (const ping of this.pings) {
      const age = now - ping.born, far = Math.max(0, 1 - age / CLOSE_IN) ** 2, half = (5 + far * 60) * dot;
      const [x, y] = at(ping.x, ping.z);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(far * 2.4);
      ctx.globalAlpha = age < CLOSE_IN ? 1 : Math.min(1, (PING_STAYS - age) / 600) * (Math.floor(age / 250) % 2 ? 0.45 : 1);
      ctx.strokeStyle = ping.color;
      ctx.lineWidth = 1.8 * dot;
      ctx.strokeRect(-half, -half, half * 2, half * 2);
      ctx.restore();
    }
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

  /** What a mission points at and where its goals lie, with or without a radar: a cross-hair, and a wide ring of dashes round an area. */
  private drawPlaces(at: (x: number, z: number) => [number, number], dot: number): void {
    const { ctx } = this, drawn: { x: number; y: number; colour: string }[] = [];
    for (const place of this.places) {
      const [x, y] = at(place.x, place.z), size = 4.5 * dot;
      if (place.calls) { this.drawBeacon(x, y, dot, place.colour); continue; }
      // Nine in a heap were a net of lines
      if (!place.rough && drawn.some(other => other.colour === place.colour && Math.hypot(other.x - x, other.y - y) < 2.4 * size)) continue;
      drawn.push({ x, y, colour: place.colour });
      for (const [colour, width] of [['#08070d', 3.4], [place.colour, 1.7]] as const) {
        ctx.strokeStyle = colour;
        ctx.lineWidth = width * dot;
        ctx.setLineDash(place.rough ? [4 * dot, 3 * dot] : []);
        ctx.beginPath();
        ctx.arc(x, y, place.rough ? 11 * dot : size, 0, Math.PI * 2);
        if (!place.rough) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          ctx.moveTo(x + dx * size * 0.6, y + dy * size * 0.6);
          ctx.lineTo(x + dx * size * 1.6, y + dy * size * 1.6);
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
  }

  /** The colour of a side on the radar. */
  colourOf(owner: number): string {
    const { sideColours, diplomacy } = this.battle;
    if (sideColours.get(owner) !== SCRIPT_RED || diplomacy.isEnemy(PLAYER, owner)) return dotColor(owner);
    return diplomacy.isFriend(PLAYER, owner) ? FRIEND : BYSTANDER;
  }

  /** Where a mission sends the player: a point with a ring that grows, as long as the beacon burns. */
  private drawBeacon(x: number, y: number, dot: number, colour = '#ffd040'): void {
    const { ctx } = this, t = (performance.now() % 1400) / 1400;
    ctx.fillStyle = ctx.strokeStyle = colour;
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
    ctx.beginPath();
    for (const corner of corners) ctx.lineTo(...at(corner!.x, corner!.z));
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 226, 205, .3)';
    ctx.fill();
    ctx.strokeStyle = '#fff1d8';
    ctx.lineWidth = 1.1 * dot;
    ctx.stroke();
  }
}
