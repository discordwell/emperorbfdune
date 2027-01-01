import * as THREE from 'three';
import type { RenderSystem } from '../core/Game';
import type { SceneManager } from '../rendering/SceneManager';
import type { Cursor } from './Cursors';

/** Pixels from the edge of the window where the map scrolls */
const EDGE = 8;
/** Part of the view that passes in a second */
const KEY_SPEED = 1.1, EDGE_SPEED = 0.9;
const WHEEL_STEP = 1.12;
const TURN_SPEED = 1.2;
/** Radians off north that are not meant */
const STRAIGHT = 0.15;
const ARROWS: Record<string, [number, number]> = { arrowup: [0, -1], arrowdown: [0, 1], arrowleft: [-1, 0], arrowright: [1, 0] };

/** Moves the camera: arrow keys, the edges of the window, the wheel, and dragging the ground itself. */
export class InputManager implements RenderSystem {
  private enabled = true;
  private keys = new Set<string>();
  private speed = 1;
  /** The mouse pointer; null until it moves and whenever it leaves the window */
  private mouse: { x: number; y: number } | null = null;
  private readonly ray = new THREE.Raycaster();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  constructor(private scene: SceneManager) {
    window.addEventListener('keydown', e => { if (!e.ctrlKey && !e.metaKey) this.keys.add(e.key.toLowerCase()); });
    window.addEventListener('keyup', e => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('pointermove', e => { this.mouse = e.pointerType === 'mouse' ? { x: e.clientX, y: e.clientY } : null; });
    document.addEventListener('mouseleave', () => { this.mouse = null; });
    // The key that is let go in another window is never heard of here
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse = null; });
  }

  setScrollSpeed(multiplier: number): void { this.speed = Math.max(0.25, Math.min(2, multiplier)); }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.keys.clear();
  }

  render(_alpha: number, seconds: number): void {
    if (!this.enabled || document.body.classList.contains('menu-open')) return;
    let dx = 0, dz = 0;
    for (const [key, [x, z]] of Object.entries(ARROWS)) {
      if (this.keys.has(key)) { dx += x * KEY_SPEED; dz += z * KEY_SPEED; }
    }
    const edge = this.edge();
    dx += edge.x * EDGE_SPEED;
    dz += edge.z * EDGE_SPEED;
    const step = this.speed * this.scene.getZoom() * seconds;
    if (dx !== 0 || dz !== 0) this.scene.panCamera(dx * step, dz * step);
    if (this.keys.has('[')) this.scene.rotateCamera(-TURN_SPEED * seconds);
    if (this.keys.has(']')) this.scene.rotateCamera(TURN_SPEED * seconds);
  }

  /** The pointer at the edge of the window, or null */
  edgeCursor(): Cursor | null {
    const { x, z } = this.edge();
    const name = (z < 0 ? 'N' : z > 0 ? 'S' : '') + (x < 0 ? 'W' : x > 0 ? 'E' : '');
    return name ? `scroll${name}` as Cursor : null;
  }

  private edge(): { x: number; z: number } {
    if (!this.mouse || !this.enabled || document.body.classList.contains('menu-open')) return { x: 0, z: 0 };
    const { x, y } = this.mouse;
    return {
      x: x < EDGE ? -1 : x >= innerWidth - EDGE ? 1 : 0,
      z: y < EDGE ? -1 : y >= innerHeight - EDGE ? 1 : 0,
    };
  }

  /** The ground under the first point goes with the finger, or the mouse, to the second. */
  drag(fromX: number, fromY: number, toX: number, toY: number): void {
    const from = this.scene.screenToWorld(fromX, fromY), to = from && this.onPlane(toX, toY, from.y);
    if (from && to) this.shift(from.x - to.x, from.z - to.z);
  }

  /** Nearer or farther, and what is under the pointer stays there. */
  zoomAt(factor: number, x: number, y: number): void {
    const before = this.scene.screenToWorld(x, y);
    this.scene.setZoom(this.scene.getZoom() * factor);
    const after = before && this.onPlane(x, y, before.y);
    if (before && after) this.shift(before.x - after.x, before.z - after.z);
  }

  wheel(deltaY: number, x: number, y: number): void {
    if (this.enabled) this.zoomAt(WHEEL_STEP ** Math.max(-3, Math.min(3, deltaY / 100)), x, y);
  }

  turn(angle: number): void { this.scene.rotateCamera(angle); }
  /** So near to north up, a turn means just that. */
  settleTurn(): void { if (Math.abs(this.scene.offNorth()) < STRAIGHT) this.scene.turnBack(); }

  private shift(x: number, z: number): void {
    if (!this.enabled) return;
    const turn = this.scene.getCameraRotation(), c = Math.cos(turn), s = Math.sin(turn);
    this.scene.panCamera(x * c + z * s, z * c - x * s);
  }

  /** The point of this height under a point of the window */
  private onPlane(x: number, y: number, height: number): THREE.Vector3 | null {
    this.scene.camera.updateMatrixWorld();
    this.plane.constant = -height;
    this.ray.setFromCamera(new THREE.Vector2(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2), this.scene.camera);
    return this.ray.ray.intersectPlane(this.plane, new THREE.Vector3());
  }
}
