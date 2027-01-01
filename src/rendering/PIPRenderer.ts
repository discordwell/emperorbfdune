import * as THREE from 'three';
import { placeCamera } from './SceneManager';

const WIDTH = 200, HEIGHT = 150, MARGIN = 8;
const MIN_ZOOM = 20, MAX_ZOOM = 200;
/** World units over the edge of the map that it may look at */
const OVER = 20;

/** The small picture beside the large one in which a mission shows another place of the same battlefield. */
export class PIPRenderer {
  static readonly state = ['cameraTarget', 'distance', 'rotation', 'isOpen'];

  private readonly camera = new THREE.PerspectiveCamera(40, WIDTH / HEIGHT, 2, 600);
  private readonly cameraTarget = new THREE.Vector3(55, 0, 55);
  private distance = 40;
  private rotation = Math.PI;
  private isOpen = false;
  private mapWidth = 256;
  private mapDepth = 256;
  private groundAt: (x: number, z: number) => number = () => 0;
  private readonly frame = document.createElement('div');

  constructor() {
    this.frame.id = 'pip-viewport';
    this.frame.style.width = `${WIDTH}px`;
    this.frame.style.height = `${HEIGHT}px`;
    document.getElementById('ui-overlay')?.append(this.frame);
  }

  get visible(): boolean { return this.isOpen; }

  setMapBounds(width: number, depth: number): void { this.mapWidth = width; this.mapDepth = depth; }
  setGround(groundAt: (x: number, z: number) => number): void { this.groundAt = groundAt; }

  show(): void { this.isOpen = true; this.restorePicture(); }
  release(): void { this.isOpen = false; this.restorePicture(); }

  /** As it is now, also after loading. */
  restorePicture(): void {
    this.frame.style.display = this.isOpen ? 'block' : 'none';
    if (this.isOpen) this.place();
  }

  snapTo(x: number, z: number): void {
    this.cameraTarget.set(THREE.MathUtils.clamp(x, -OVER, this.mapWidth + OVER), 0, THREE.MathUtils.clamp(z, -OVER, this.mapDepth + OVER));
  }

  getCameraTarget(): { x: number; z: number } { return { x: this.cameraTarget.x, z: this.cameraTarget.z }; }
  getZoom(): number { return this.distance; }
  setZoom(distance: number): void { this.distance = THREE.MathUtils.clamp(distance, MIN_ZOOM, MAX_ZOOM); }
  getCameraRotation(): number { return this.rotation; }
  setRotation(rotation: number): void { this.rotation = rotation; }

  /** After the large picture, into the same canvas. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    if (!this.isOpen) return;
    this.cameraTarget.y = Math.max(0, this.groundAt(this.cameraTarget.x, this.cameraTarget.z));
    placeCamera(this.camera, this.cameraTarget, this.distance, this.rotation);

    const size = renderer.getSize(new THREE.Vector2()), { right, top } = this.place(), x = size.x - right - WIDTH, y = size.y - top - HEIGHT;
    const viewport = renderer.getViewport(new THREE.Vector4());
    renderer.setScissorTest(true);
    renderer.setViewport(x, y, WIDTH, HEIGHT);
    renderer.setScissor(x, y, WIDTH, HEIGHT);
    renderer.clearDepth();
    renderer.render(scene, this.camera);
    renderer.setScissorTest(false);
    renderer.setViewport(viewport);
  }

  /**
   * Puts the frame, and says where it is from the right and from above: beside the column of controls, and there under the
   * money when that stands outside of it; on an upright phone, which has no column, under the radar.
   */
  private place(): { right: number; top: number } {
    const of = (id: string): DOMRect | null => {
      const box = document.getElementById(id)?.getBoundingClientRect();
      return box && box.width > 0 ? box : null;
    };
    const column = of('sidebar'), purse = of('purse'), radar = of('minimap-container'), weapon = of('palace-weapon');
    let right = MARGIN * 2, top = MARGIN;
    if (column && column.left > innerWidth / 3) {
      const left = Math.min(column.left, radar && radar.left > innerWidth / 3 ? radar.left : Infinity);
      right += innerWidth - left;
      if (purse && purse.right <= left) top += purse.bottom;
    } else if (radar) top += Math.max(radar.bottom, weapon?.bottom ?? 0);
    this.frame.style.right = `${right}px`;
    this.frame.style.top = `${top}px`;
    return { right, top };
  }

  dispose(): void { this.frame.remove(); }
}
