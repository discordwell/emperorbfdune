import * as THREE from 'three';
import { FrontEndScene, HALF_HEIGHT, forgetMenuPictures } from './FrontEndScene';
import { el } from './dom';

/** Where the original's 4:3 picture stands in the window: beside the buttons on a low phone, nearer on an upright one. */
export type Framing = 'centre' | 'side' | 'near';
/** Height of what a page has under the ring on an upright phone. */
const BELOW: Record<Framing, number> = { centre: 0, side: 330, near: 250 };

const NARROW = 4 / 3;
/** A phone on its side: too low for a planet with buttons under it. */
export const isLow = (): boolean => window.innerHeight < 520 && window.innerWidth > window.innerHeight;
export const isTall = (): boolean => window.innerWidth / window.innerHeight < 1;

/**
 * What stands behind the menus: a scene of the original on the game's canvas, or a sky of our own
 * when the original's files are missing or cannot be drawn.
 */
export class MenuStage {
  private readonly world = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(60, 1, 1, 8000);
  private readonly sky = el('div', 'sky', [el('i', 'sky-stars'), el('i', 'sky-ring'), el('i', 'sky-planet')]);
  private readonly curtain = el('div', 'curtain closed');
  private scene: FrontEndScene | null = null;
  private file = '';
  private framing: Framing = 'centre';
  private frameRequest = 0;
  private lastTime = 0;
  onLayout: (() => void) | null = null;

  constructor(private readonly renderer: THREE.WebGLRenderer | null) {
    const sun = new THREE.DirectionalLight(0xfff0dd, 3.2);
    sun.position.set(-0.6, 0.8, 1);
    this.world.add(sun, new THREE.AmbientLight(0x8090b0, 0.5));
    document.body.append(this.sky, this.curtain);
    window.addEventListener('resize', this.layout);
    this.layout();
  }

  /** Change to another scene of the original, behind a short dark moment; one that stands already stays as it is. Null when there is none. */
  async show(file: string, framing: Framing, prepare: (scene: FrontEndScene) => void): Promise<FrontEndScene | null> {
    this.framing = framing;
    if (this.file === file && this.scene) {
      this.layout();
      return this.scene;
    }
    this.file = file;
    this.curtain.classList.add('closed');
    const [scene] = await Promise.all([
      this.renderer ? FrontEndScene.load(file).catch(error => { console.warn('Menu without the original scene:', error); return null; }) : null,
      new Promise(resolve => setTimeout(resolve, 180)),
    ]);
    if (this.file !== file) { scene?.dispose(); return null; }
    this.scene?.dispose();
    this.scene = scene;
    this.sky.hidden = scene !== null;
    if (scene) {
      prepare(scene);
      this.world.add(scene.root);
      await scene.ready();
      this.start();
    } else this.stop();
    this.layout();
    this.curtain.classList.remove('closed');
    return scene;
  }

  /** Whether the original's own scene is there. */
  get isScenic(): boolean { return this.scene !== null; }

  /** Where a point of the scene is in the window, in CSS pixels. */
  place(node: THREE.Object3D, up = 0): { x: number; y: number } {
    this.world.updateMatrixWorld();
    const point = new THREE.Vector3(0, up, 0).applyMatrix4(node.matrixWorld).project(this.camera);
    return { x: (point.x + 1) / 2 * window.innerWidth, y: (1 - point.y) / 2 * window.innerHeight };
  }

  /** The picture as it is now, for the loading screen: the battle takes the canvas over. */
  snapshot(): HTMLCanvasElement | null {
    if (!this.scene || !this.renderer) return null;
    this.renderer.render(this.world, this.camera);
    const { domElement } = this.renderer, copy = el('canvas');
    copy.width = domElement.width;
    copy.height = domElement.height;
    copy.getContext('2d')?.drawImage(domElement, 0, 0);
    return copy;
  }

  /** Something else draws on the canvas until the next scene is shown. */
  leave(): void {
    this.stop();
    this.scene?.dispose();
    this.scene = null;
    this.file = '';
  }

  dispose(): void {
    this.leave();
    forgetMenuPictures();
    this.sky.remove();
    this.curtain.remove();
    window.removeEventListener('resize', this.layout);
  }

  private start(): void {
    if (this.frameRequest) return;
    this.lastTime = performance.now();
    const tick = (now: number): void => {
      this.frameRequest = requestAnimationFrame(tick);
      const seconds = Math.min(0.1, (now - this.lastTime) / 1000);
      this.lastTime = now;
      // Nobody sees the scene behind a film or the list of films, and both need the processor.
      if (document.querySelector('.film, .film-menu')) return;
      this.scene?.update(seconds);
      this.renderer?.render(this.world, this.camera);
    };
    this.frameRequest = requestAnimationFrame(tick);
  }

  private stop(): void {
    cancelAnimationFrame(this.frameRequest);
    this.frameRequest = 0;
  }

  private readonly layout = (): void => {
    const w = window.innerWidth, h = window.innerHeight;
    const width = HALF_HEIGHT * NARROW * (this.framing === 'near' && isTall() ? 0.68 : 1);
    const half = w / h < NARROW ? width * h / w : HALF_HEIGHT;
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(half));
    this.camera.aspect = w / h;
    const ring = 0.5 * h * 0.58 / half;
    const across = this.framing === 'side' && isLow() ? w * 0.18 : 0;
    const down = isTall() ? h / 2 - ring - Math.max(16, (h - 2 * ring - BELOW[this.framing]) * 0.35) : 0;
    this.camera.setViewOffset(w, h, across, down, w, h);
    document.documentElement.style.setProperty('--ring-bottom', `${Math.round(h / 2 - down + ring)}px`);
    document.documentElement.style.setProperty('--ring-x', `${Math.round(w / 2 - across)}px`);
    this.renderer?.setSize(w, h);
    this.onLayout?.();
  };
}
