import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { BuildingDef } from '../config/BuildingDefs';
import { getShortName } from '../config/DisplayNames';
import { Health, Owner, Position, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { BuildingGhost } from '../rendering/BuildingGhost';
import { GroundRing } from '../rendering/GroundRing';
import { SiteMarks, type Tile } from '../rendering/SiteMarks';
import { APRON, FREE, SOLID, footprintOf, positionOf, type Footprint } from '../simulation/BuildingGrid';
import { byFinger } from '../ui/hand';
import { TILE_SIZE } from '../utils/MathUtils';
import { Sites } from './Sites';

const ONE_TILE: Footprint = { w: 1, h: 1, apron: 0, middle: { x: 0.5, z: 0.5 }, cells: new Uint8Array([SOLID]) };
const PLAYER = 0;
/** A building goes to the nearest place where it fits, so many tiles beyond its own half; farther for a finger, which has a button to agree */
const LEASH = 6, FINGER_LEASH = 8;
/** From so many tiles on a line shows from the pointer to where it will stand. */
const ASIDE = 3;

/** What the player holds over the ground: one building or a line of walls. */
interface Hand {
  typeName: string;
  def: BuildingDef;
  footprint: Footprint;
  ghost: BuildingGhost | null;
  sites: Sites;
  /** The piece of wall that waited has been used; more of it can be laid. */
  isUsed: boolean;
}

/** For the line at the top of the screen, the pointer and the buttons for fingers */
export interface InHand {
  typeName: string;
  isWall: boolean;
  cost: number;
  /** Why a click does not place it; empty when it does */
  problem: string;
  /** It fits, but: not under the pointer, or something loses its way out */
  note: string;
  /** How long the wall is that is being drawn */
  line: number | null;
  /** It fits nowhere at all: only its money can be had back. */
  hasNoRoom: boolean;
}

/** Finds the place for a building that is finished. Those that wait are in `ctx.finishedBuildings`; what is in the hand still is one of them. */
export class BuildingPlacement {
  private hand: Hand | null = null;
  /** First tile of where it would stand now, whether it can, and whether it would shut something in */
  private at = { tx: 0, tz: 0, fits: false, shutsIn: false };
  /** Where the player holds it, which is not always where it fits; and whether that is some way off */
  private held = { x: 0, z: 0 };
  private isAside = false;
  /** It stands just where the player points */
  private isWanted = false;
  /** Are its marks on the ground those of `at` and of the buildings that stand now? */
  private isDrawn = false;
  /** The mouse while it is over the map */
  private pointer: { x: number; y: number } | null = null;
  /** Where it stood in the last picture that the player saw */
  private seen = { tx: NaN, tz: NaN };
  /** From the finger that holds the building to its middle */
  private grip = { x: 0, z: 0 };
  private isOverUnit = false;
  private lineFrom: Tile | null = null;
  /** Orders that the rules have not carried out yet: those buildings do not wait any more */
  private sent: { typeName: string; tick: number }[] = [];
  private readonly marks: SiteMarks;
  private readonly reach: GroundRing;

  constructor(private ctx: GameContext) {
    const { scene, terrain } = ctx, groundAt = (x: number, z: number): number => terrain.getHeightAt(x, z);
    this.marks = new SiteMarks(scene, groundAt);
    this.reach = new GroundRing(scene.scene, groundAt, 0xffd257);
  }

  isActive(): boolean { return this.hand !== null; }

  /** The finished buildings that wait to be taken in the hand, the oldest first */
  waiting(): string[] {
    const tick = this.ctx.game.getTickCount();
    this.sent = this.sent.filter(one => one.tick === tick);
    const list = [...this.ctx.finishedBuildings[PLAYER] ?? []];
    for (const name of [...this.sent.map(one => one.typeName), ...(this.hand && !this.hand.isUsed ? [this.hand.typeName] : [])]) {
      const at = list.indexOf(name);
      if (at >= 0) list.splice(at, 1);
    }
    return list;
  }

  /** The one that has waited longest; with one in the hand the next kind */
  takeNext(): void {
    const waiting = this.waiting(), order = [...new Set(this.ctx.finishedBuildings[PLAYER] ?? [])], from = order.indexOf(this.hand?.typeName ?? '');
    const next = [...order.slice(from + 1), ...order.slice(0, from + 1)].find(name => waiting.includes(name));
    if (next && next !== this.hand?.typeName) this.take(next);
  }

  take(typeName: string): void {
    this.layAside();
    const def = this.ctx.gameRules.buildings.get(typeName);
    if (!def || !this.waiting().includes(typeName)) return;
    this.ctx.commandManager.setMode(null);
    const { scene, artMap } = this.ctx;
    // A refinery pad has no model of its own: its refinery pushes it out
    const ghost = def.wall || def.dockable ? null : new BuildingGhost(scene.stage, artMap.get(typeName));
    this.hand = { typeName, def, footprint: def.wall ? ONE_TILE : footprintOf(def), ghost, sites: this.sitesFor(def), isUsed: false };
    this.grip = { x: 0, z: 0 };
    if (this.pointer) this.move(this.pointer.x, this.pointer.y);
    if (!this.pointer || !this.hand.sites.all.some(tile => this.isInPicture(tile))) this.bringIntoView();
  }

  private search(def: BuildingDef): Sites {
    const { game, buildingGrid, terrain, commands } = this.ctx, { fighters } = this.ctx.combatSystem;
    const vehicles = unitQuery(game.getWorld()).filter(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0 && !fighters.infantry[eid] && !fighters.flies[eid])
      .map(eid => ({ x: Position.x[eid], z: Position.z[eid] }));
    return new Sites(buildingGrid, terrain, def, PLAYER, building => getShortName(commands.buildingDef(building)?.name ?? ''), vehicles);
  }

  private sitesFor(def: BuildingDef): Sites {
    const sites = this.search(def), ground = sites.ground().filter(tile => this.isKnown(tile));
    this.marks.showLand(ground, sites.rocks().filter(tile => this.isKnown(tile)));
    this.ctx.minimapRenderer.land = ground;
    return sites;
  }

  /** Under the shroud nobody knows of rocks, nor of free ground. */
  private isKnown({ tx, tz }: Tile): boolean {
    const { fogOfWar, combatSystem: { sight } } = this.ctx;
    return !fogOfWar.isEnabled() || sight.hasExplored(PLAYER, (tx + 0.5) * TILE_SIZE, (tz + 0.5) * TILE_SIZE);
  }

  /** The middle of the building with this first tile: on ground that the player has seen, and no panel lies over it. */
  private isInPicture(tile: Tile): boolean {
    const { scene, terrain } = this.ctx, { x, z } = this.middleOf(tile), at = new THREE.Vector3(x, terrain.getHeightAt(x, z), z).project(scene.camera);
    return this.isKnownSite(tile) && at.z < 1 && document.elementFromPoint((at.x + 1) / 2 * innerWidth, (1 - at.y) / 2 * innerHeight) === scene.canvas;
  }

  private isKnownSite(tile: Tile): boolean {
    const { x, z } = this.middleOf(tile);
    return this.isKnown({ tx: Math.floor(x / TILE_SIZE), tz: Math.floor(z / TILE_SIZE) });
  }

  private middleOf({ tx, tz }: Tile): { x: number; z: number } { return positionOf(this.hand!.footprint, tx, tz); }

  /** Could it stand anywhere now? */
  hasRoomFor(def: BuildingDef): boolean { return this.search(def).all.length > 0; }

  /** Begin at the place nearest to what is on the screen. Where nothing on it has room, the view goes to where there is some. */
  private bringIntoView(): void {
    const { sites } = this.hand!, { scene } = this.ctx, middle = scene.getCameraTarget(), site = sites.nearest(...this.firstTileFor(middle), Infinity, tile => this.isKnownSite(tile));
    const at = site ? this.middleOf(site) : middle;
    if (site && !this.isInPicture(site) || byFinger() && Math.hypot(at.x - middle.x, at.z - middle.z) > 4 * TILE_SIZE) scene.panTo(at.x, at.z);
    if (!this.pointer) this.hangOver(at);
  }

  /** Once a picture: the map may have moved under the pointer, and other buildings may have come or gone. */
  render(): void {
    if (!this.hand) return;
    this.seen = this.at;
    if (this.hand.sites.version !== this.ctx.buildingGrid.version) {
      this.hand.sites = this.sitesFor(this.hand.def);
      this.isDrawn = false;
      this.hangOver(this.held);
    }
    if (this.pointer) this.move(this.pointer.x, this.pointer.y);
  }

  /** The money for it comes back. */
  giveBack(typeName: string): void {
    if (!this.waiting().includes(typeName)) return;
    this.send(typeName);
    this.ctx.orders.give({ type: 'giveBack', name: typeName });
  }

  /** The mouse is at this point of the window, or not over the map: then the building stays where it is. */
  point(at: { x: number; y: number } | null): void {
    this.pointer = at;
    if (at) this.move(at.x, at.y);
  }

  move(x: number, y: number): void {
    const at = this.hand && this.ctx.scene.screenToWorld(x, y);
    if (at) this.hangOver({ x: at.x + this.grip.x, z: at.z + this.grip.z });
  }

  private hangOver(held: { x: number; z: number }): void {
    const { sites, def, footprint: fp } = this.hand!, [x, z] = this.firstTileFor(held), { at: was, isAside: wasAside } = this;
    this.held = { x: held.x, z: held.z };
    const wanted = { tx: Math.round(x), tz: Math.round(z) };
    this.isWanted = def.wall || this.isFree(wanted);
    // Where it fits under the pointer it stays, whoever points there may know why. To another place it goes only where he sees it
    const site = this.isWanted ? null : sites.nearest(x, z, (byFinger() ? FINGER_LEASH : LEASH) + Math.max(fp.w, fp.h) / 2, tile => this.isInPicture(tile));
    const { tx, tz } = site ?? wanted;
    this.at = { tx, tz, fits: site !== null || this.isFree(wanted), shutsIn: site ? site.shutsIn : this.isWanted && !def.wall && sites.shutsIn(wanted) };
    this.isAside = site !== null && Math.hypot(tx - x, tz - z) > ASIDE;
    this.marks.showLead(this.isAside && !this.isOverUnit ? this.held : null, this.middleOf(this.at));
    if (tx !== was.tx || tz !== was.tz || this.at.fits !== was.fits || this.at.shutsIn !== was.shutsIn || this.isAside !== wasAside || !this.isDrawn) this.draw();
  }

  /** It hangs by the middle of its walls. In parts of tiles. */
  private firstTileFor({ x, z }: { x: number; z: number }): [number, number] {
    const { middle } = this.hand!.footprint;
    return [x / TILE_SIZE - middle.x, z / TILE_SIZE - middle.z];
  }

  press(x: number, y: number): void {
    this.move(x, y);
    if (!this.hand) return;
    if (!this.hand.def.wall) { if (this.isWanted || !this.at.fits || isSame(this.at, this.seen)) this.place(); }
    else if (this.lineFrom) this.layLine();
    else {
      this.lineFrom = this.at;
      this.draw();
    }
  }

  /** A finger: walls go where it taps, a building first moves there and is placed with a tap on itself. */
  tap(x: number, y: number): void {
    if (this.hand && !this.hand.def.wall && !this.isUnder(x, y)) this.move(x, y);
    else if (this.hand?.def.wall) this.press(x, y);
    else this.place();
  }

  /** The button for fingers */
  confirm(): void {
    if (!this.hand) return;
    if (this.hand.def.wall) {
      if (this.lineFrom) this.layLine();
      else {
        this.lineFrom = this.at;
        this.draw();
      }
    } else if (!this.at.fits || this.isInPicture(this.at)) this.place();
    else this.ctx.scene.panTo(this.middleOf(this.at).x, this.middleOf(this.at).z); // The map has been moved away from it: first look
  }

  /** Does the building in the hand hang over this point of the window? */
  isUnder(x: number, y: number): boolean {
    const at = this.hand && this.ctx.scene.screenToWorld(x, y);
    if (!at || !this.hand) return false;
    const tx = at.x / TILE_SIZE - this.at.tx, tz = at.z / TILE_SIZE - this.at.tz;
    return tx >= 0 && tz >= 0 && tx <= this.hand.footprint.w && tz <= this.hand.footprint.h;
  }

  /** A finger takes hold of the building where it is. False when it is beside it. */
  grab(x: number, y: number): boolean {
    const at = this.hand && !this.hand.def.wall && this.isUnder(x, y) && this.ctx.scene.screenToWorld(x, y);
    if (!at) return false;
    const middle = this.middleOf(this.at);
    this.grip = { x: middle.x - at.x, z: middle.z - at.z };
    return true;
  }

  letGo(): void { this.grip = { x: 0, z: 0 }; }

  release(x: number, y: number): void {
    this.move(x, y);
    if (this.lineFrom && (this.lineFrom.tx !== this.at.tx || this.lineFrom.tz !== this.at.tz)) this.layLine();
  }

  /** Can it stand just where the pointer is, not only near there? */
  fitsUnder(x: number, y: number): boolean {
    this.move(x, y);
    return this.hand !== null && this.at.fits && !this.isAside;
  }

  /** A click on an own unit takes the unit: the building is not shown then. */
  yieldToUnit(isOver: boolean): void {
    if (!this.hand || this.lineFrom || isOver === this.isOverUnit) return;
    this.isOverUnit = isOver;
    this.draw();
  }

  /** Right click: take back the start of a line, or lay the building aside. It is not lost. */
  back(): void {
    if (this.lineFrom) {
      this.lineFrom = null;
      this.draw();
    } else this.layAside();
  }

  describe(): InHand | null {
    if (!this.hand) return null;
    const { typeName, def, sites } = this.hand, { at } = this, line = this.lineFrom ? lineOf(this.lineFrom, at).length : null, hasNoRoom = sites.all.length === 0;
    return {
      typeName, line, isWall: def.wall, cost: this.ctx.productionSystem.getAdjustedCost(PLAYER, typeName, true), hasNoRoom,
      problem: hasNoRoom ? noRoom(def) : at.fits ? '' : sites.why(at.tx, at.tz),
      note: this.isOverUnit ? 'Click takes the unit' : at.shutsIn ? 'Would shut something in' : this.isAside ? 'Nearest place' : '',
    };
  }

  /** It goes on waiting. */
  layAside(): void {
    if (!this.hand) return;
    this.hand.ghost?.remove();
    this.hand = null;
    this.lineFrom = null;
    this.isOverUnit = this.isDrawn = false;
    this.marks.hide();
    this.reach.hide();
    this.ctx.minimapRenderer.land = null;
  }

  private send(typeName: string): void {
    this.sent.push({ typeName, tick: this.ctx.game.getTickCount() });
  }

  private place(): void {
    if (!this.at.fits) return this.refuse();
    const { typeName } = this.hand!, { x, z } = this.middleOf(this.at);
    this.layAside();
    this.send(typeName);
    this.ctx.orders.give({ type: 'place', name: typeName, x, z });
    EventBus.emit('ui:sound', { cue: 'place' });
  }

  /** The hand keeps the wall until it is put away: every further piece is paid when it is laid. */
  private layLine(): void {
    const free = lineOf(this.lineFrom!, this.at).filter(tile => this.isFree(tile));
    this.lineFrom = null;
    if (free.length > 0) {
      const { typeName, isUsed } = this.hand!;
      if (!isUsed) this.send(typeName);
      this.hand!.isUsed = true;
      this.ctx.orders.give({ type: 'wall', name: typeName, tiles: free });
      EventBus.emit('ui:sound', { cue: 'place' });
    } else this.refuse();
    this.draw();
  }

  private refuse(): void {
    EventBus.emit('ui:sound', { cue: 'cannotPlace' });
    this.ctx.audioManager.getDialogManager()?.trigger('cannotBuild');
  }

  private isFree({ tx, tz }: Tile): boolean {
    const { def } = this.hand!, { buildingGrid: grid } = this.ctx;
    return grid.fits(def, tx, tz) && grid.isNearOwn(def, tx, tz, PLAYER);
  }

  private draw(): void {
    const { typeName, def, footprint: fp, ghost } = this.hand!, { buildingGrid: grid, terrain, combatSystem } = this.ctx, { at, marks } = this;
    this.isDrawn = true;
    if (def.wall) {
      const tiles = lineOf(this.lineFrom ?? at, at), free = tiles.filter(tile => this.isFree(tile));
      if (this.isOverUnit) marks.hideTiles();
      else marks.showTiles(free, [], tiles.filter(tile => !free.includes(tile)));
      return;
    }
    const walls: Tile[] = [], apron: Tile[] = [], bad: Tile[] = [], isNear = at.fits || grid.isNearOwn(def, at.tx, at.tz, PLAYER);
    fp.cells.forEach((cell, i) => {
      if (cell === FREE) return;
      const tile = { tx: at.tx + i % fp.w, tz: at.tz + Math.floor(i / fp.w) };
      (!at.fits && !(isNear && grid.tileFits(def, cell, tile.tx, tile.tz)) ? bad : cell === APRON ? apron : walls).push(tile);
    });
    if (this.isOverUnit) marks.hideTiles();
    else marks.showTiles(walls, apron, bad);
    const middle = this.middleOf(at), reach = combatSystem.arsenal.reachOf(typeName);
    if (reach > 0 && !this.isOverUnit) this.reach.show(middle.x, middle.z, reach);
    else this.reach.hide();
    ghost?.moveTo(middle.x, terrain.getHeightAt(middle.x, middle.z), middle.z);
    ghost?.show(!this.isOverUnit);
  }
}

const isSame = (a: Tile, b: Tile): boolean => a.tx === b.tx && a.tz === b.tz;

/** What a player reads when a building fits nowhere. A yard from an MCV makes room on other rock. */
export function noRoom(def: BuildingDef): string {
  return def.dockable ? 'No free place at your refineries' : 'No room: sell something or set up an MCV';
}

/** The tiles from one to another, side by side, so that a wall has no gaps. */
function lineOf(from: Tile, to: Tile): Tile[] {
  let { tx, tz } = from;
  const tiles: Tile[] = [{ tx, tz }];
  const stepX = Math.sign(to.tx - tx), stepZ = Math.sign(to.tz - tz);
  const wide = Math.abs(to.tx - from.tx), deep = Math.abs(to.tz - from.tz);
  for (let x = 0, z = 0; x + z < wide + deep;) {
    if ((1 + 2 * x) * deep < (1 + 2 * z) * wide) { tx += stepX; x++; } else { tz += stepZ; z++; }
    tiles.push({ tx, tz });
  }
  return tiles;
}
