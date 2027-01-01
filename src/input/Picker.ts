import * as THREE from 'three';
import {
  Body, BuildingType, Health, Owner, Position, hasComponent, selectableQuery, type World,
} from '../core/ECS';
import type { SceneManager } from '../rendering/SceneManager';
import type { UnitRenderer } from '../rendering/UnitRenderer';

export interface ScreenPoint { x: number; y: number }
export interface ScreenRect { x1: number; y1: number; x2: number; y2: number }

/** Finds units and buildings on the screen: under the pointer, near it, or in a box. */
export class Picker {
  private readonly ray = new THREE.Raycaster();
  private readonly local = new THREE.Ray();
  private readonly inverse = new THREE.Matrix4();
  private readonly box = new THREE.Box3();
  private readonly point = new THREE.Vector3();

  constructor(private scene: SceneManager, private units: UnitRenderer, private goesWithArmy: (eid: number) => boolean, private getWorld: () => World) {}

  /**
   * What a click here means. A unit goes before the building behind it and the smallest unit before the others,
   * so a man beside a tank can be hit. Where nothing is hit, the nearest unit within `slack` pixels counts, and then an
   * enemy's building that is remembered there and still stands.
   */
  at(x: number, y: number, slack = 8): number | null {
    const world = this.getWorld();
    this.ray.setFromCamera(new THREE.Vector2(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2), this.scene.camera);
    let hit: number | null = null, hitSize = Infinity, near: number | null = null, nearGap = slack;
    for (const eid of selectableQuery(world)) {
      if (!this.isShown(eid)) continue;
      if (hasComponent(world, BuildingType, eid)) {
        const size = 1000 + Body.radius[eid];
        if (size < hitSize && this.isHitByRay(eid)) { hit = eid; hitSize = size; }
        continue;
      }
      const middle = this.toScreen(eid);
      if (!middle) continue;
      const r = this.radiusOnScreen(eid), gap = Math.hypot(middle.x - x, middle.y - y) - r;
      if (gap > 2 * r + slack) continue;
      if (this.isHitByRay(eid)) {
        if (Body.radius[eid] < hitSize) { hit = eid; hitSize = Body.radius[eid]; }
      } else if (gap < nearGap) { near = eid; nearGap = gap; }
    }
    return hit !== null && hitSize < 1000 ? hit : near ?? hit ?? this.units.memoryAt(x, y)?.eid ?? null;
  }

  /** A player's units in a box: the army; if there is none, the rest of the units; if there is none, the buildings. */
  inside(rect: ScreenRect, owner: number): number[] {
    const world = this.getWorld();
    const kinds: number[][] = [[], [], []];
    for (const eid of selectableQuery(world)) {
      if (Owner.playerId[eid] !== owner || !this.isShown(eid)) continue;
      const middle = this.toScreen(eid);
      if (!middle) continue;
      const isBuilding = hasComponent(world, BuildingType, eid);
      const r = isBuilding ? 0 : this.radiusOnScreen(eid) * 0.7;
      if (middle.x + r < rect.x1 || middle.x - r > rect.x2 || middle.y + r < rect.y1 || middle.y - r > rect.y2) continue;
      kinds[isBuilding ? 2 : this.goesWithArmy(eid) ? 0 : 1].push(eid);
    }
    return kinds.find(kind => kind.length > 0) ?? [];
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
