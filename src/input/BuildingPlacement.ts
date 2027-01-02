import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import type { BuildingDef } from '../config/BuildingDefs';
import { getShortName } from '../config/DisplayNames';
import { Health, Owner, Position, buildingQuery, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { BuildingGhost } from '../rendering/BuildingGhost';
import { GroundRing } from '../rendering/GroundRing';
import { SiteMarks, type Tile } from '../rendering/SiteMarks';
import { APRON, FREE, SOLID, footprintOf, middleOf, positionOf, type Footprint } from '../simulation/BuildingGrid';
import { isHeldByEnemy } from '../simulation/Doors';
import { isFree, panelsNow } from '../ui/FreePicture';
import { byFinger } from '../ui/hand';
import { TILE_SIZE } from '../utils/MathUtils';
import { Sites, inOnePiece } from './Sites';

const ONE_TILE: Footprint = { w: 1, h: 1, body: { x: 0, z: 0, w: 1, h: 1 }, apron: { x: 0, z: 0, w: 0, h: 0 }, cells: new Uint8Array([SOLID]) };
/** A building goes to the nearest place where it fits, so many tiles beyond its own half; not so far from a finger, which the eye follows */
const LEASH = 6, FINGER_LEASH = 4;
/** ms until a map that is not moved any more counts as at rest */
const REST = 150;
/** From so many tiles on a line shows from the pointer to where it will stand. */
const ASIDE = 3;
/** Pixels from the middle of a building to the edge of the picture, so that one sees it on a phone */
const WHOLE = 48;
/** A fight so many tiles around the middle of the screen is what the player was looking at. */
const WATCHED = 14;

/** Steps in which the plan of a placed building fades */
const FADES = 10;

/** `risesSince`: the step in which its scaffold was seen first */
interface Plan { name: string; x: number; z: number; ghost: BuildingGhost; risesSince: number }

/** What the player holds over the ground: one building or a line of walls. */
interface Hand {
  typeName: string;
  def: BuildingDef;
  footprint: Footprint;
  ghost: BuildingGhost | null;
  sites: Sites;
  /** Other buildings that are ordered or wait, and still have a place now */
  others: { name: string; sites: Sites }[];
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
  /** Its money can be had back: not for the further pieces of a wall, which are paid when they are laid */
  isPaid: boolean;
  /** So many clicks were in vain: whoever says why says it again then */
  refused: number;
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
  /** A click that came before the picture of its place: it counts as soon as there is one, and until then the building stays there */
  private isPressed = false;
  /** A click that came before one could see that it stands some way off: the next one counts */
  private isAsking = false;
  /** From the finger that holds the building to its middle */
  private grip = { x: 0, z: 0 };
  private isCarried = false;
  /** Since when a finger has left the view there, and whether the building has been looked after since */
  private view = { x: 0, z: 0, since: 0, isDone: false };
  /** Which of `others` would have no place left beside it */
  private squeezed: string | null = null;
  private refused = 0;
  private lineFrom: Tile | null = null;
  /** The view was taken from a fight to where there is room: `to` there, `back` afterwards */
  private trip: { to: { x: number; z: number }; back: { x: number; z: number } } | null = null;
  /** Of what was placed. The first bars of a scaffold are hardly seen, and the ground looked empty after the click */
  private plans: Plan[] = [];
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
    const list = [...this.ctx.finishedBuildings[PLAYER] ?? []];
    // Those with an order that is not carried out yet do not wait any more
    const sent = this.ctx.orders.underway.flatMap(order => order.type === 'place' || order.type === 'wall' || order.type === 'giveBack' ? [order.name] : []);
    for (const name of [...sent, ...(this.hand && !this.hand.isUsed ? [this.hand.typeName] : [])]) {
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
    const { trip } = this;
    this.layAside();
    this.trip = trip;
    const def = this.ctx.gameRules.buildings.get(typeName);
    if (!def || !this.waiting().includes(typeName)) return;
    this.ctx.commandManager.setMode(null);
    const { scene, artMap } = this.ctx;
    // A refinery pad has no model of its own: its refinery pushes it out
    const ghost = def.wall || def.dockable ? null : new BuildingGhost(scene.stage, artMap.get(typeName));
    this.hand = { typeName, def, footprint: def.wall ? ONE_TILE : footprintOf(def), ghost, sites: this.sitesFor(def), others: [], isUsed: false };
    this.hand.others = this.othersNow();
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

  private othersNow(): Hand['others'] {
    const names = new Set([...this.waiting(), ...this.ctx.productionSystem.getQueue(PLAYER, true).map(item => item.typeName)]);
    return [...names].flatMap(name => {
      const def = this.ctx.gameRules.buildings.get(name), sites = def && !def.wall ? this.search(def) : null;
      return sites && sites.all.length > 0 ? [{ name, sites }] : [];
    });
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
    const at = this.onScreen(tile);
    return at !== null && this.isKnownSite(tile) && document.elementFromPoint(at.x, at.y) === this.ctx.scene.canvas;
  }

  private onScreen(tile: Tile): { x: number; y: number } | null {
    const { scene, terrain } = this.ctx, { x, z } = this.middleOf(tile), at = new THREE.Vector3(x, terrain.getHeightAt(x, z), z).project(scene.camera);
    return at.z < 1 ? { x: (at.x + 1) / 2 * innerWidth, y: (1 - at.y) / 2 * innerHeight } : null;
  }

  /** Those in the picture at which a building is seen whole. With a finger it hung at the edge, under a message, and nobody saw where it was. */
  private wellInPicture(): (tile: Tile) => boolean {
    if (!byFinger()) return tile => this.isInPicture(tile);
    const panels = panelsNow(), free = { left: WHOLE, top: WHOLE, right: innerWidth - WHOLE, bottom: innerHeight - WHOLE };
    return tile => {
      const at = this.onScreen(tile);
      return at !== null && isFree(at, free, panels) && this.isInPicture(tile);
    };
  }

  private isKnownSite(tile: Tile): boolean {
    const { x, z } = this.middleOf(tile);
    return this.isKnown({ tx: Math.floor(x / TILE_SIZE), tz: Math.floor(z / TILE_SIZE) });
  }

  private middleOf({ tx, tz }: Tile): { x: number; z: number } { return positionOf(this.hand!.footprint, tx, tz); }

  /** Could it stand anywhere now? */
  hasRoomFor(def: BuildingDef): boolean { return this.search(def).all.length > 0; }

  /** Begin at a place on the screen. Only where nothing on it has room the view goes to where there is some. */
  private bringIntoView(): void {
    const { sites } = this.hand!, { scene } = this.ctx, middle = scene.getCameraTarget(), first = this.firstTileFor(middle);
    const isSeen = this.wellInPicture(), shown = sites.nearest(...first, Infinity, tile => isSeen(tile) && !this.isHeld(tile));
    const site = shown ?? sites.nearest(...first, Infinity, tile => this.isKnownSite(tile) && !this.isHeld(tile));
    const at = site ? this.middleOf(site) : middle;
    if (site && !shown) {
      if (this.isFightAt(middle)) this.trip = { to: at, back: middle };
      scene.panTo(at.x, at.z);
    }
    if (!this.pointer) this.hangOver(at);
  }

  private isFightAt({ x, z }: { x: number; z: number }): boolean {
    const { game, combatSystem } = this.ctx, far = WATCHED * TILE_SIZE;
    return unitQuery(game.getWorld()).some(eid => Owner.playerId[eid] === PLAYER && Math.hypot(Position.x[eid] - x, Position.z[eid] - z) < far && combatSystem.targetOf(eid) >= 0);
  }

  /** The hand is empty again: back to the fight, unless he has looked elsewhere meanwhile. */
  private endTrip(): void {
    const { trip } = this, { scene } = this.ctx, now = scene.getCameraTarget();
    this.layAside();
    if (trip && Math.hypot(now.x - trip.to.x, now.z - trip.to.z) < WATCHED * TILE_SIZE) scene.panTo(trip.back.x, trip.back.z);
  }

  /** Once a picture: the map may have moved under the pointer, and other buildings may have come or gone. */
  render(): void {
    if (this.plans.length > 0) this.plans = this.plans.filter(plan => this.goesOn(plan) || void plan.ghost.remove());
    if (!this.hand) return;
    if (this.isPressed && isSame(this.at, this.seen)) { this.place(); return; }
    this.seen = this.at;
    if (this.hand.sites.version !== this.ctx.buildingGrid.version) {
      this.hand.sites = this.sitesFor(this.hand.def);
      this.hand.others = this.othersNow();
      this.isDrawn = false;
      this.hangOver(this.held);
    }
    if (this.pointer) this.move(this.pointer.x, this.pointer.y);
    else if (byFinger()) this.comeAlong();
  }

  /** The plan stands there until its order is carried out, and fades while the scaffold rises. If the rules have refused the building, there is none. */
  private goesOn(plan: Plan): boolean {
    const { orders, game, unitRenderer } = this.ctx, { name, x, z, ghost } = plan, now = game.getTickCount();
    if (orders.underway.some(order => order.type === 'place' && order.name === name && order.x === x && order.z === z)) return true;
    const eid = buildingQuery(game.getWorld()).find(eid => Position.x[eid] === x && Position.z[eid] === z && Health.current[eid] > 0);
    if (eid === undefined) return false;
    if (unitRenderer.isShown(eid)) plan.risesSince = Math.min(plan.risesSince, now);
    const left = 1 - Math.max(0, now - plan.risesSince) / FADES;
    ghost.fade(left);
    return left > 0;
  }

  /** Once the map rests, a building that was left behind comes to the nearest place in the picture. Where there is none it stays, and the button leads back to it. */
  private comeAlong(): void {
    const { x, z } = this.ctx.scene.getCameraTarget(), now = performance.now(), { view } = this;
    if (x !== view.x || z !== view.z) this.view = { x, z, since: now, isDone: false };
    if (this.view.isDone || this.isCarried || now - this.view.since < REST) return;
    this.view.isDone = true;
    if (this.hand!.def.wall || this.isInPicture(this.at)) return;
    const isSeen = this.wellInPicture(), site = this.hand!.sites.nearest(...this.firstTileFor({ x, z }), Infinity, tile => isSeen(tile) && !this.isHeld(tile));
    if (site) this.hangOver(this.middleOf(site));
  }

  /** The money for it comes back, also when it is in the hand. */
  giveBack(typeName: string): void {
    if (this.hand?.typeName === typeName) this.layAside();
    if (!this.waiting().includes(typeName)) return;
    this.ctx.orders.give({ type: 'giveBack', name: typeName });
  }

  /** The mouse is at this point of the window, or not over the map: then the building stays where it is. */
  point(at: { x: number; y: number } | null): void {
    this.pointer = at;
    if (at) this.move(at.x, at.y);
  }

  move(x: number, y: number): void {
    const at = this.hand && !this.isPressed && this.ctx.scene.screenToWorld(x, y);
    if (at) this.hangOver({ x: at.x + this.grip.x, z: at.z + this.grip.z });
  }

  private hangOver(held: { x: number; z: number }): void {
    const { sites, def, footprint: fp } = this.hand!, [x, z] = this.firstTileFor(held), { at: was, isAside: wasAside } = this;
    this.held = { x: held.x, z: held.z };
    const wanted = { tx: Math.round(x), tz: Math.round(z) };
    this.isWanted = def.wall || this.isFree(wanted);
    // Where it fits under the pointer it stays, whoever points there may know why. To another place it goes only where he sees it
    const site = this.isWanted ? null : sites.nearest(x, z, (byFinger() ? FINGER_LEASH : LEASH) + Math.max(fp.w, fp.h) / 2, tile => this.isInPicture(tile) && !this.isHeld(tile));
    const { tx, tz } = site ?? wanted;
    this.isAsking &&= tx === was.tx && tz === was.tz;
    this.at = { tx, tz, fits: site !== null || this.isFree(wanted), shutsIn: site ? site.shutsIn : this.isWanted && !def.wall && sites.shutsIn(wanted) };
    this.isAside = site !== null && Math.hypot(tx - x, tz - z) > ASIDE;
    this.marks.showLead(this.isAside ? this.held : null, this.middleOf(this.at));
    if (tx !== was.tx || tz !== was.tz || this.at.fits !== was.fits || this.at.shutsIn !== was.shutsIn || this.isAside !== wasAside || !this.isDrawn) this.draw();
  }

  /** It hangs by the middle of its walls. In parts of tiles. */
  private firstTileFor({ x, z }: { x: number; z: number }): [number, number] {
    const middle = middleOf(this.hand!.footprint);
    return [x / TILE_SIZE - middle.x, z / TILE_SIZE - middle.z];
  }

  press(x: number, y: number): void {
    this.move(x, y);
    if (!this.hand) return;
    if (!this.hand.def.wall) {
      if (this.isWanted || !this.at.fits || isSame(this.at, this.seen)) this.place();
      else if (this.isAside) { this.isAsking = true; EventBus.emit('ui:sound', { cue: 'denied' }); }
      else this.isPressed = true;
    }
    else if (this.lineFrom) this.layLine();
    else {
      this.lineFrom = this.at;
      this.draw();
    }
  }

  /** A finger: walls go where it taps, a building first moves there and is placed with a tap on itself. */
  tap(x: number, y: number): void {
    this.ctx.scene.stopPan(); // or the building would stand beside the tap in the end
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
    this.isCarried = true;
    return true;
  }

  letGo(): void {
    this.grip = { x: 0, z: 0 };
    this.isCarried = false;
  }

  release(x: number, y: number): void {
    this.move(x, y);
    if (this.lineFrom && (this.lineFrom.tx !== this.at.tx || this.lineFrom.tz !== this.at.tz)) this.layLine();
  }

  /** Right click: take back the start of a line, or lay the building aside. It is not lost. */
  back(): void {
    if (this.lineFrom) {
      this.lineFrom = null;
      this.draw();
    } else this.endTrip();
  }

  describe(): InHand | null {
    if (!this.hand) return null;
    const { typeName, def, sites, isUsed } = this.hand, { at, refused } = this, line = this.lineFrom ? lineOf(this.lineFrom, at).filter(tile => this.isFree(tile)).length : null, hasNoRoom = sites.all.length === 0;
    return {
      typeName, line, isWall: def.wall, cost: this.ctx.productionSystem.getAdjustedCost(PLAYER, typeName, true), hasNoRoom, isPaid: !isUsed, refused,
      problem: at.fits && !hasNoRoom ? '' : this.whyNot(),
      note: this.regrets() || (this.isAsking ? 'Nearest place: click again' : this.isAside ? 'Nearest place' : ''),
    };
  }

  /** What one would be sorry for after building there */
  private regrets(): string {
    const { at, squeezed } = this, other = squeezed === this.hand!.typeName ? 'another' : 'the';
    return [at.shutsIn ? 'Would shut something in' : '', squeezed ? `Leaves no room for ${other} ${getShortName(squeezed)}` : ''].filter(Boolean).join('. ');
  }

  /** It goes on waiting. */
  layAside(): void {
    if (!this.hand) return;
    this.hand.ghost?.remove();
    this.hand = null;
    this.lineFrom = null;
    this.isDrawn = this.isPressed = this.isAsking = false;
    this.marks.hide();
    this.reach.hide();
    this.ctx.minimapRenderer.land = null;
    this.trip = null;
  }

  private place(): void {
    if (!this.at.fits) return this.refuse();
    const { typeName, ghost } = this.hand!, { x, z } = this.middleOf(this.at);
    if (ghost) this.plans.push({ name: typeName, x, z, ghost, risesSince: Infinity });
    this.hand!.ghost = null;
    this.endTrip();
    this.ctx.orders.give({ type: 'place', name: typeName, x, z });
    EventBus.emit('ui:sound', { cue: 'place' });
  }

  /** The hand keeps the wall until it is put away: every further piece is paid when it is laid. */
  private layLine(): void {
    const free = lineOf(this.lineFrom!, this.at).filter(tile => this.isFree(tile)), why = this.whyNot();
    this.lineFrom = null;
    if (free.length > 0) {
      this.hand!.isUsed = true;
      this.ctx.orders.give({ type: 'wall', name: this.hand!.typeName, tiles: free });
      EventBus.emit('ui:sound', { cue: 'place' });
    } else this.refuse(why);
    this.draw();
  }

  private whyNot(): string {
    const { def, sites } = this.hand!, { tx, tz } = this.at;
    if (sites.all.length === 0) return noRoom(def);
    return this.isHeld({ tx, tz }) ? 'enemy units in the way' : sites.why(tx, tz);
  }

  /** In the message too: whoever is in a hurry looks there */
  private refuse(why = this.whyNot()): void {
    this.ctx.selectionPanel.addMessage(`${getShortName(this.hand!.typeName)}: ${why}`);
    this.refused++;
    EventBus.emit('ui:sound', { cue: 'cannotPlace' });
    this.ctx.audioManager.getDialogManager()?.trigger('cannotBuild');
  }

  private isFree({ tx, tz }: Tile): boolean {
    const { def } = this.hand!, { buildingGrid: grid } = this.ctx;
    return grid.fits(def, tx, tz) && grid.isNearOwn(def, tx, tz, PLAYER) && !this.isHeld({ tx, tz });
  }

  /** Do enemies that the player sees stand where it would come down? */
  private isHeld(tile: Tile): boolean {
    const { x, z } = this.middleOf(tile);
    return isHeldByEnemy(this.ctx, this.hand!.def, PLAYER, { x, z });
  }

  private whoIsSqueezedOut(): string | null {
    const { def, footprint, others } = this.hand!, free = def.wall ? lineOf(this.lineFrom ?? this.at, this.at).filter(tile => this.isFree(tile)) : [];
    if (def.wall ? free.length === 0 : !this.at.fits) return null;
    const { fp, at } = def.wall ? inOnePiece(free) : { fp: footprint, at: this.at };
    return others.find(other => !other.sites.hasRoomBeside(fp, at))?.name ?? null;
  }

  private draw(): void {
    this.squeezed = this.whoIsSqueezedOut();
    const { typeName, def, footprint: fp, ghost } = this.hand!, { buildingGrid: grid, terrain, combatSystem } = this.ctx, { at, marks } = this;
    this.isDrawn = true;
    if (def.wall) {
      const tiles = lineOf(this.lineFrom ?? at, at), free = tiles.filter(tile => this.isFree(tile));
      marks.showTiles(free, [], tiles.filter(tile => !free.includes(tile)));
      return;
    }
    const walls: Tile[] = [], apron: Tile[] = [], bad: Tile[] = [], isNear = at.fits || grid.isNearOwn(def, at.tx, at.tz, PLAYER) && !this.isHeld(at);
    fp.cells.forEach((cell, i) => {
      if (cell === FREE) return;
      const tile = { tx: at.tx + i % fp.w, tz: at.tz + Math.floor(i / fp.w) };
      (!at.fits && !(isNear && grid.tileFits(def, cell, tile.tx, tile.tz)) ? bad : cell === APRON ? apron : walls).push(tile);
    });
    marks.showTiles(walls, apron, bad);
    const middle = this.middleOf(at), reach = combatSystem.arsenal.reachOf(typeName);
    if (reach > 0) this.reach.show(middle.x, middle.z, reach);
    else this.reach.hide();
    ghost?.moveTo(middle.x, terrain.getHeightAt(middle.x, middle.z), middle.z);
  }
}

const isSame = (a: Tile, b: Tile): boolean => a.tx === b.tx && a.tz === b.tz;

/** What a player reads when a building fits nowhere. A yard from an MCV makes room on other rock. */
export function noRoom(def: BuildingDef): string {
  return def.dockable ? 'No free place at your refineries' : 'No room: sell something, or build an MCV for other rock';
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
