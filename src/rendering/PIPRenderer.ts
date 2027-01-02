import * as THREE from 'three';
import { placeCamera, setLens, USUAL_ROTATION } from './SceneManager';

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
  private rotation = USUAL_ROTATION;
  private isOpen = false;
  private mapWidth = 256;
  private mapDepth = 256;
  private groundAt: (x: number, z: number) => number = () => 0;
  private isKnown: (x: number, z: number) => boolean = () => true;
  private readonly frame = document.createElement('div');

  /** `look`: what a press on it does with the place it shows. A tap went through it before, as an order to the ground that it hides. */
  constructor(look: (x: number, z: number) => void) {
    this.frame.addEventListener('click', () => look(this.cameraTarget.x, this.cameraTarget.z));
    setLens(this.camera, WIDTH / HEIGHT);
    this.frame.id = 'pip-viewport';
    document.getElementById('ui-overlay')?.append(this.frame);
  }

  get visible(): boolean { return this.isOpen; }

  setMapBounds(width: number, depth: number): void { this.mapWidth = width; this.mapDepth = depth; }
  setGround(groundAt: (x: number, z: number) => number): void { this.groundAt = groundAt; }
  setShroud(isKnown: (x: number, z: number) => boolean): void { this.isKnown = isKnown; }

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

  /** After the large picture, into the same canvas. Not while it would show nothing but the shroud: scripts open it before anybody has come. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    if (!this.isOpen) return;
    // On a phone it lay over the building that an attack was meant for
    const isInTheWay = document.body.matches('.touch.aiming, .touch.placing'), isDark = !this.isKnown(this.cameraTarget.x, this.cameraTarget.z);
    this.frame.style.visibility = isDark || isInTheWay ? 'hidden' : '';
    if (isDark || isInTheWay) return;
    this.cameraTarget.y = Math.max(0, this.groundAt(this.cameraTarget.x, this.cameraTarget.z));
    placeCamera(this.camera, this.cameraTarget, this.distance, this.rotation);

    const size = renderer.getSize(new THREE.Vector2()), { right, top, width, height } = this.place(), x = size.x - right - width, y = size.y - top - height;
    const viewport = renderer.getViewport(new THREE.Vector4());
    renderer.setScissorTest(true);
    renderer.setViewport(x, y, width, height);
    renderer.setScissor(x, y, width, height);
    renderer.clearDepth();
    renderer.render(scene, this.camera);
    renderer.setScissorTest(false);
    renderer.setViewport(viewport);
  }

  /**
   * Puts the frame, and says where it is from the right and from above: beside the column of controls with all that stands
   * in front of it; on an upright phone, which has no column, under the radar and as wide as it, so that the messages
   * beside it stay free.
   */
  private place(): { right: number; top: number; width: number; height: number } {
    const of = (id: string): DOMRect | null => {
      const box = document.getElementById(id)?.getBoundingClientRect();
      return box && box.width > 0 ? box : null;
    };
    // Without a base the list is away, and the rest of the column is not
    const column = of('hud'), radar = of('minimap-container');
    let right = MARGIN * 2, top = MARGIN, width = WIDTH;
    if (column && column.left > innerWidth / 3) {
      right += innerWidth - Math.min(...['sidebar', 'grid', 'minimap-container', 'purse', 'power-status', 'clock'].map(id => of(id)?.left ?? Infinity).filter(left => left > innerWidth / 3));
      // The messages may become as wide as their box allows
      const feed = document.getElementById('feed');
      if (feed) width = Math.min(WIDTH, innerWidth - right - feed.offsetLeft - parseFloat(getComputedStyle(feed).maxWidth) - MARGIN);
    } else if (radar) {
      top += Math.max(radar.bottom, of('palace-weapon')?.bottom ?? 0);
      right = innerWidth - radar.right;
      width = radar.width;
    }
    // The words of an order that waits for its place stand in the same line
    const words = of('command-mode');
    if (words && words.top < top + MARGIN && words.right > innerWidth - right - width) top = words.bottom + MARGIN;
    const height = width * HEIGHT / WIDTH;
    this.frame.style.right = `${right}px`;
    this.frame.style.top = `${top}px`;
    this.frame.style.width = `${width}px`;
    this.frame.style.height = `${height}px`;
    return { right, top, width, height };
  }

  dispose(): void { this.frame.remove(); }
}
