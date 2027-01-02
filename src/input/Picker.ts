import * as THREE from 'three';
import {
  Body, BuildingType, Health, Owner, Position, hasComponent, selectableQuery, type World,
} from '../core/ECS';
import type { SceneManager } from '../rendering/SceneManager';
import type { UnitRenderer } from '../rendering/UnitRenderer';
import { PLAYER } from '../core/Me';

export interface ScreenPoint { x: number; y: number }
export interface ScreenRect { x1: number; y1: number; x2: number; y2: number }
/** A player's units in a box: those that go with an army, and the others */
export interface Boxed { army: number[]; others: number[] }

/** World units from the middle of a crate to where a click still means it */
const CRATE = 1.8;

/** Finds units and buildings on the screen: under the pointer, near it, or in a box. */
export class Picker {
  private readonly ray = new THREE.Raycaster();
  private readonly local = new THREE.Ray();
  private readonly inverse = new THREE.Matrix4();
  private readonly box = new THREE.Box3();
  private readonly point = new THREE.Vector3();

  constructor(
    private scene: SceneManager, private units: UnitRenderer, private goesWithArmy: (eid: number) => boolean, private isHauled: (eid: number) => boolean,
    private getWorld: () => World, private crates: { lying(): Iterable<{ x: number; z: number }> },
  ) {}

  /** The crate that the pointer is on. */
  crateAt(x: number, y: number): { x: number; z: number } | null {
    const ground = this.scene.screenToWorld(x, y), aim = this.scene.aim(x, y);
    if (ground) for (const crate of this.crates.lying()) {
      if (aim.distanceToPoint(this.point.set(crate.x, ground.y + 0.8, crate.z)) < CRATE) return { x: crate.x, z: crate.z };
    }
    return null;
  }

  /**
   * What a click here means. A unit goes before the building behind it, and so does a crate. Seen at a slant, units that stand close cover
   * each other: of several under the pointer it is the one whose middle is nearest. Where nothing is hit, the nearest unit within `slack`
   * pixels counts, and then an enemy's building that is remembered there and still stands. An enemy's carryall and its load only count
   * where nothing lies below them. `isMeant`: only these count.
   */
  at(x: number, y: number, slack = 8, isMeant?: (eid: number) => boolean): number | null {
    const world = this.getWorld();
    this.ray.setFromCamera(new THREE.Vector2(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2), this.scene.camera);
    let hit: number | null = null, hitAway = Infinity, near: number | null = null, nearGap = slack, above: number | null = null;
    let building: number | null = null, buildingSize = Infinity;
    for (const eid of selectableQuery(world)) {
      if (!this.isShown(eid) || isMeant?.(eid) === false) continue;
      if (hasComponent(world, BuildingType, eid)) {
        if (Body.radius[eid] < buildingSize && this.isHitByRay(eid)) { building = eid; buildingSize = Body.radius[eid]; }
        continue;
      }
      const middle = this.toScreen(eid);
      if (!middle) continue;
      const r = this.radiusOnScreen(eid), away = Math.hypot(middle.x - x, middle.y - y), gap = away - r;
      if (gap > 2 * r + slack) continue;
      if (Owner.playerId[eid] !== PLAYER && this.isHauled(eid)) {
        if (gap < slack) above = eid;
      } else if (this.isHitByRay(eid)) {
        if (away < hitAway) { hit = eid; hitAway = away; }
      } else if (gap < nearGap) { near = eid; nearGap = gap; }
    }
    if (hit === null && near === null && building !== null && this.crateAt(x, y)) return null;
    return hit ?? near ?? building ?? above ?? (isMeant ? null : this.units.memoryAt(x, y)?.eid) ?? null;
  }

  inside(rect: ScreenRect, owner: number): Boxed {
    const world = this.getWorld(), army: number[] = [], others: number[] = [];
    for (const eid of selectableQuery(world)) {
      if (Owner.playerId[eid] !== owner || hasComponent(world, BuildingType, eid) || !this.isShown(eid)) continue;
      const middle = this.toScreen(eid);
      if (!middle) continue;
      const r = this.radiusOnScreen(eid) * 0.7;
      if (middle.x + r < rect.x1 || middle.x - r > rect.x2 || middle.y + r < rect.y1 || middle.y - r > rect.y2) continue;
      (this.goesWithArmy(eid) ? army : others).push(eid);
    }
    return { army, others };
  }

  isOnScreen(eid: number): boolean {
    const p = this.isShown(eid) ? this.toScreen(eid) : null;
    return p !== null && p.x >= 0 && p.x <= innerWidth && p.y >= 0 && p.y <= innerHeight;
  }

  /** The place under a point of the window: on the ground, or in the unit or building there, as far away as its middle. */
  placeAt(x: number, y: number): THREE.Vector3 | null {
    const eid = this.at(x, y, 0), middle = eid === null ? null : this.middleOf(eid);
    return middle ? this.scene.aim(x, y).closestPointToPoint(middle, new THREE.Vector3()) : this.scene.screenToWorld(x, y);
  }

  private middleOf(eid: number): THREE.Vector3 | null {
    const place = this.roomOf(eid);
    if (!place) return null;
    const middle = this.box.getCenter(this.point);
    // Flying things and men on slopes lean, but the middle of their body stays above their feet
    return this.point.set(place.elements[12], place.elements[13] + middle.y, place.elements[14]);
  }

  toScreen(eid: number): ScreenPoint | null {
    if (!this.middleOf(eid)) return null;
    this.point.project(this.scene.camera);
    if (this.point.z < -1 || this.point.z > 1) return null;
    return { x: (this.point.x + 1) / 2 * innerWidth, y: (1 - this.point.y) / 2 * innerHeight };
  }

  private radiusOnScreen(eid: number): number {
    const { camera } = this.scene;
    const far = camera.position.distanceTo(this.point.set(Position.x[eid], Position.y[eid], Position.z[eid]));
    return Body.radius[eid] / (far * Math.tan(camera.fov * Math.PI / 360)) * innerHeight / 2;
  }

  /** Alive, drawn, and not hidden by the fog */
  private isShown(eid: number): boolean {
    return Health.current[eid] > 0 && this.units.isShown(eid);
  }

  private isHitByRay(eid: number): boolean {
    const place = this.roomOf(eid);
    return place !== null && this.local.copy(this.ray.ray).applyMatrix4(this.inverse.copy(place).invert()).intersectsBox(this.box);
  }

  /**
   * Puts the room it takes into `box`, in its own directions, and says where it stands. Models are cut to their body: swung
   * arms and long guns are no place to click.
   */
  private roomOf(eid: number): THREE.Matrix4 | null {
    const { box } = this, place = this.units.roomOf(eid, box);
    if (!place) return null;
    const high = box.max.y;
    if (hasComponent(this.getWorld(), BuildingType, eid)) {
      // Body.halfX and halfZ are measured along the map, the box along the building
      const isAcross = Math.abs(place.elements[0]) < 0.5, x = isAcross ? Body.halfZ[eid] : Body.halfX[eid], z = isAcross ? Body.halfX[eid] : Body.halfZ[eid];
      box.min.set(-x, 0, -z);
      box.max.set(x, high, z);
      return place;
    }
    const r = Body.radius[eid], isMan = r < 1, long = r * (isMan ? 1.3 : 1.9);
    box.min.set(-r * 1.3, 0, isMan ? -long : Math.max(-long, box.min.z));
    box.max.set(r * 1.3, Math.min(Math.max(high, 1), r * 3), isMan ? long : Math.min(long, box.max.z));
    return place;
  }
}
