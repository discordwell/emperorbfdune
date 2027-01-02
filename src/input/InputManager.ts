import type { RenderSystem } from '../core/Game';
import type { SceneManager } from '../rendering/SceneManager';
import type { Cursor } from './Cursors';
import type { Picker } from './Picker';

/** Pixels from the edge of the window where the map scrolls */
const EDGE = 8;
/** Part of the view that passes in a second */
const KEY_SPEED = 0.95, EDGE_SPEED = 0.8;
const WHEEL_STEP = 1.12;
const TURN_SPEED = 1.2;
/** Radians off north that are not meant */
const STRAIGHT = 0.15;
export const ARROWS: Record<string, [number, number]> = { arrowup: [0, -1], arrowdown: [0, 1], arrowleft: [-1, 0], arrowright: [1, 0] };

/** Moves the camera: arrow keys, the edges of the window, the wheel, and dragging the ground itself. */
export class InputManager implements RenderSystem {
  private enabled = true;
  private keys = new Set<string>();
  private speed = 1;
  /** The mouse pointer; null until it moves and whenever it leaves the window */
  private mouse: { x: number; y: number } | null = null;

  constructor(private scene: SceneManager, private picker: Pick<Picker, 'placeAt'>, private ways = ARROWS) {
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
    for (const [key, [x, z]] of Object.entries(this.ways)) {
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

  /** What is under the first point goes with the finger, or the mouse, to the second. */
  drag(fromX: number, fromY: number, toX: number, toY: number): void { this.take(fromX, fromY, toX, toY, 1); }

  /** Nearer or farther, and what is under the pointer stays there. */
  zoomAt(factor: number, x: number, y: number): void { this.take(x, y, x, y, factor); }

  private take(fromX: number, fromY: number, toX: number, toY: number, factor: number): void {
    if (!this.enabled) return;
    // As the view stands when nothing shakes it
    this.scene.updateCameraPosition();
    const place = this.picker.placeAt(fromX, fromY);
    if (factor !== 1) this.scene.setZoom(this.scene.getZoom() * factor);
    if (place) this.scene.hold(place, toX, toY);
  }

  wheel(deltaY: number, x: number, y: number): void {
    this.zoomAt(WHEEL_STEP ** Math.max(-3, Math.min(3, deltaY / 100)), x, y);
  }

  turn(angle: number, tilt = 0): void {
    this.scene.rotateCamera(angle);
    if (tilt !== 0) this.scene.tiltCamera(tilt);
  }
  /** So near to north up, a turn means just that. */
  settleTurn(): void { if (Math.abs(this.scene.offNorth()) < STRAIGHT) this.scene.turnBack(); }
}
