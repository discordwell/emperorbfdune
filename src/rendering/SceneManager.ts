import * as THREE from 'three';
import type { RenderSystem } from '../core/Game';
import type { MapLighting } from '../config/MapLoader';
import type { PIPRenderer } from './PIPRenderer';
import { pause } from '../utils/Later';
import type { OriginalModel } from './original/OriginalModel';
import { setShelfRenderer } from './original/Shelf';
import { Quality } from './Quality';
import { Stage } from './Stage';
import { setMapLight, surroundings } from './Surroundings';

const TWO_PI = Math.PI * 2;
/** Radians above the horizon, far away and close by. */
const PITCH_FAR = THREE.MathUtils.degToRad(52);
const PITCH_NEAR = THREE.MathUtils.degToRad(38);
const MIN_DISTANCE = 22;
const MAX_DISTANCE = 120;
/** The original's zoom factor 1.0 */
const START_DISTANCE = 66;
/** Buildings have their door towards -z: seen from there. */
const START_ROTATION = Math.PI;
/** World units over the ground within which things throw their shadow into the picture. */
const TALLEST = 14;

/** The nearer, the lower it looks. */
export function placeCamera(camera: THREE.Camera, target: THREE.Vector3, distance: number, rotation: number): void {
  const pitch = THREE.MathUtils.lerp(PITCH_NEAR, PITCH_FAR, THREE.MathUtils.smoothstep(distance, MIN_DISTANCE, START_DISTANCE));
  camera.position.set(Math.sin(rotation) * Math.cos(pitch), Math.sin(pitch), Math.cos(rotation) * Math.cos(pitch)).multiplyScalar(distance).add(target);
  camera.lookAt(target);
  camera.updateMatrixWorld();
}

/** The camera, the picture of the battlefield, and the shadow that the sun throws. */
export class SceneManager implements RenderSystem {
  static readonly state = ['cameraTarget', 'distance', 'rotation'];

  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly canvas: HTMLCanvasElement;
  readonly stage = new Stage();

  /** The point on the ground in the middle of the picture. */
  readonly cameraTarget = new THREE.Vector3(55, 0, 55);
  private distance = START_DISTANCE;
  private rotation = START_ROTATION;
  private panTarget: THREE.Vector3 | null = null;
  /** On its way back to north up */
  private isTurningBack = false;
  private shakeStrength = 0;
  /** Right and lower end of the free picture, -1 to 1. */
  private readonly free = new THREE.Vector2(1, 1);
  private groundHeight: (x: number, z: number) => number = () => 0;
  private mapWidth = 256;
  private mapDepth = 256;

  readonly raycaster = new THREE.Raycaster();
  private pip: PIPRenderer | null = null;
  private readonly ownsRenderer: boolean;
  private lastTime = performance.now();
  private readonly beforeFrame: ((alpha: number, seconds: number) => void)[] = [];

  private readonly shadowCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private shadowTarget: THREE.WebGLRenderTarget | null = null;
  private shadowSize = 0;
  /** How fine the picture is; for the options: quality.set('auto' | 'best' | 'fast'). */
  readonly quality: Quality;

  constructor(existingRenderer?: THREE.WebGLRenderer) {
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 2, 600);
    this.ownsRenderer = !existingRenderer;
    this.renderer = existingRenderer ?? new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = false;
    this.renderer.debug.checkShaderErrors = process.env.NODE_ENV !== 'production';
    setShelfRenderer(this.renderer);
    this.scene.background = new THREE.Color(0x000000);
    this.scene.add(this.stage.root);
    // For the few things that are not drawn from the original's files
    this.scene.add(new THREE.AmbientLight(0xffffff, 2));

    this.quality = new Quality((pixelRatio, shadowSize) => {
      this.renderer.setPixelRatio(pixelRatio);
      this.setShadowSize(shadowSize);
    });

    this.updateCameraPosition();
    window.addEventListener('resize', this.onResize);
  }

  private setShadowSize(size: number): void {
    if (size === this.shadowSize) return;
    this.shadowSize = size;
    this.shadowTarget?.dispose();
    const depth = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
    depth.compareFunction = THREE.LessEqualCompare;
    depth.magFilter = depth.minFilter = THREE.LinearFilter;
    this.shadowTarget = new THREE.WebGLRenderTarget(size, size, { depthTexture: depth });
    surroundings.shadowMap.value = depth;
  }

  /** The middle of the picture is the middle of what the controls leave free. */
  fitFreePicture(): void {
    const { innerWidth: width, innerHeight: height } = window;
    const right = document.getElementById('hud')?.getBoundingClientRect();
    const below = document.getElementById('sidebar')?.getBoundingClientRect();
    const isColumn = !!right && right.width > 0 && right.width < width * 0.45;
    const x = isColumn ? (width - right.left) / 2 : 0;
    const y = !isColumn && below && below.height > 0 && below.top > height * 0.4 ? (height - below.top) / 2 : 0;
    this.camera.aspect = width / height;
    this.camera.setViewOffset(width, height, x, y, width, height);
    this.free.set(1 - 2 * x / (width / 2), 1 - 2 * y / (height / 2));
  }

  /** Radians between the view and north up */
  offNorth(): number {
    const turn = this.rotation - START_ROTATION, off = turn > Math.PI ? turn - TWO_PI : turn;
    return Math.abs(off) < 1e-6 ? 0 : off;
  }

  /** Turns the view until north is up again. */
  turnBack(): void { this.isTurningBack = this.offNorth() !== 0; }

  /** Usual height and direction */
  straighten(): void {
    this.setZoom(START_DISTANCE);
    this.setRotation(START_ROTATION);
  }

  /** Puts this part of the ground into the free picture, as large as it fits. */
  showArea(area: THREE.Box3): void {
    this.fitFreePicture();
    this.panTarget = null;
    area.getCenter(this.cameraTarget);
    const point = new THREE.Vector3();
    const { min, max } = area;
    const isInside = (): boolean => [min.x, max.x].every(x => [min.y, max.y].every(y => [min.z, max.z].every(z => {
      point.set(x, y, z).project(this.camera);
      return point.x > -1 && point.x < this.free.x && point.y < 0.95 && point.y > -this.free.y;
    })));
    for (this.distance = START_DISTANCE; this.distance < MAX_DISTANCE; this.distance += 3) {
      this.updateCameraPosition();
      if (isInside()) break;
    }
    this.updateCameraPosition();
  }

  init(): void {}

  setPIPRenderer(pip: PIPRenderer): void {
    this.pip = pip;
    pip.setGround((x, z) => this.groundHeight(x, z));
  }
  getPIPRenderer(): PIPRenderer | null { return this.pip; }

  /** Called before each picture. alpha is how far the time is between two ticks of the game. */
  onFrame(update: (alpha: number, seconds: number) => void): void { this.beforeFrame.push(update); }

  /** The ground, so that the camera and the mouse follow hills. */
  setGround(height: (x: number, z: number) => number): void { this.groundHeight = height; }

  render(alpha: number, _seconds = 0, _gameSeconds = 0, busy = 0): void {
    const now = performance.now();
    this.quality.frame((now - this.lastTime) / 1000, busy);
    const seconds = Math.min(0.1, (now - this.lastTime) / 1000);
    this.lastTime = now;

    if (this.isTurningBack) {
      const rest = this.offNorth() * Math.exp(-10 * seconds);
      this.isTurningBack = Math.abs(rest) >= 0.01;
      this.setRotation(START_ROTATION + (this.isTurningBack ? rest : 0));
    }
    if (this.panTarget) {
      this.cameraTarget.x += (this.panTarget.x - this.cameraTarget.x) * (1 - Math.exp(-8 * seconds));
      this.cameraTarget.z += (this.panTarget.z - this.cameraTarget.z) * (1 - Math.exp(-8 * seconds));
      if (Math.hypot(this.panTarget.x - this.cameraTarget.x, this.panTarget.z - this.cameraTarget.z) < 0.3) this.panTarget = null;
    }
    const ground = Math.max(0, this.groundHeight(this.cameraTarget.x, this.cameraTarget.z));
    this.cameraTarget.y += (ground - this.cameraTarget.y) * (1 - Math.exp(-4 * seconds));
    this.updateCameraPosition();
    if (this.shakeStrength > 0.01) {
      const s = this.shakeStrength;
      this.camera.position.add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(s));
      this.shakeStrength *= Math.exp(-5 * seconds);
    }
    this.camera.updateMatrixWorld();

    for (const update of this.beforeFrame) update(alpha, seconds);
    this.stage.prepare(this.pip?.visible ? null : this.camera);
    this.drawShadows();
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.scene, this.camera);
    this.pip?.render(this.renderer, this.scene);
  }

  private drawShadows(): void {
    // The part of the ground in the picture, as the sun sees it
    const sun = surroundings.sunDirection.value;
    const camera = this.shadowCamera;
    camera.position.copy(sun).multiplyScalar(300).add(this.cameraTarget);
    camera.lookAt(this.cameraTarget);
    // The direction only: places are measured from the world's origin, so that the texels stay still while the camera moves.
    camera.position.copy(sun).multiplyScalar(300);
    camera.updateMatrixWorld();
    const box = new THREE.Box3();
    const point = new THREE.Vector3();
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const way = point.set(x, y, 0.5).unproject(this.camera).sub(this.camera.position).normalize().clone();
      for (const height of [this.cameraTarget.y - 2, this.cameraTarget.y + 6]) {
        const far = way.y < -0.05 ? (this.camera.position.y - height) / -way.y : 260;
        point.copy(way).multiplyScalar(Math.min(far, 260)).add(this.camera.position).applyMatrix4(camera.matrixWorldInverse);
        box.expandByPoint(point);
      }
    }
    const size = Math.ceil(Math.max(box.max.x - box.min.x, box.max.y - box.min.y) / 8) * 8;
    const texel = size / this.shadowSize;
    const x = Math.round((box.min.x + box.max.x) / 2 / texel) * texel, y = Math.round((box.min.y + box.max.y) / 2 / texel) * texel;
    camera.left = x - size / 2;
    camera.right = x + size / 2;
    camera.bottom = y - size / 2;
    camera.top = y + size / 2;
    camera.near = -box.max.z - TALLEST / Math.max(0.2, sun.y) - 20;
    camera.far = -box.min.z + 20;
    camera.updateProjectionMatrix();
    surroundings.shadowMatrix.value.makeTranslation(0.5, 0.5, 0.5).scale(new THREE.Vector3(0.5, 0.5, 0.5))
      .multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse);

    this.renderer.setRenderTarget(this.shadowTarget);
    this.renderer.clear();
    this.renderer.render(this.stage.shadows, camera);
  }

  /** Translates all shaders and draws the first picture, while the loading picture stands. */
  async warmUp(): Promise<void> {
    const { samples, shadowSamples } = this.stage.addSamples();
    this.renderer.setRenderTarget(this.shadowTarget);
    const shadows = this.renderer.compileAsync(this.stage.shadows, this.shadowCamera);
    this.renderer.setRenderTarget(null);
    await Promise.all([shadows, this.renderer.compileAsync(this.scene, this.camera)]);
    this.render(1);
    // The browser finishes a shader only when it is used: so once with all that is hidden now, smoke and tracks and samples
    const hidden: THREE.Object3D[] = [];
    this.scene.traverse(thing => { if (!thing.visible) { thing.visible = true; hidden.push(thing); } });
    const size = this.renderer.getViewport(new THREE.Vector4());
    this.renderer.setViewport(0, 0, 1, 1);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setViewport(size);
    for (const thing of hidden) thing.visible = false;
    samples.visible = shadowSamples.visible = false;
  }

  /** Makes a model ready for its first figure, in pauses between pictures, so that the game does not halt then. */
  async prepareModel(model: OriginalModel): Promise<void> {
    this.stage.prepareModel(model);
    for (const texture of [() => model.pictures.value, () => model.movement, () => model.shapes]) {
      await pause();
      // Asked for after the pause: the common array may have got more room in it
      const now = texture();
      if (now) this.renderer.initTexture(now);
    }
  }

  setMapBounds(width: number, depth: number): void {
    this.mapWidth = width;
    this.mapDepth = depth;
    this.pip?.setMapBounds(width, depth);
  }

  setMapLighting(lighting: MapLighting): void { setMapLight(lighting); }

  private clampToMap(x: number, z: number): [number, number] {
    return [THREE.MathUtils.clamp(x, 0, this.mapWidth), THREE.MathUtils.clamp(z, 0, this.mapDepth)];
  }

  panTo(x: number, z: number): void {
    const [cx, cz] = this.clampToMap(x, z);
    this.panTarget = new THREE.Vector3(cx, 0, cz);
  }

  getCameraTarget(): { x: number; z: number } {
    return { x: this.cameraTarget.x, z: this.cameraTarget.z };
  }

  snapTo(x: number, z: number): void {
    this.panTarget = null;
    this.cameraTarget.set(x, Math.max(0, this.groundHeight(x, z)), z);
    this.updateCameraPosition();
  }

  /** Moves the view as seen on the screen: dx to the right, dz towards the viewer. */
  panCamera(dx: number, dz: number): void {
    const cos = Math.cos(this.rotation), sin = Math.sin(this.rotation);
    this.moveCamera(dx * cos + dz * sin, dz * cos - dx * sin);
  }

  /** Moves the view by a distance in the world. */
  moveCamera(dx: number, dz: number): void {
    this.panTarget = null;
    [this.cameraTarget.x, this.cameraTarget.z] = this.clampToMap(this.cameraTarget.x + dx, this.cameraTarget.z + dz);
    this.updateCameraPosition();
  }

  zoom(delta: number): void { this.setZoom(this.distance + delta); }
  getZoom(): number { return this.distance; }
  setZoom(distance: number): void {
    this.distance = THREE.MathUtils.clamp(distance, MIN_DISTANCE, MAX_DISTANCE);
    this.updateCameraPosition();
  }

  rotateCamera(delta: number): void {
    this.isTurningBack = false;
    this.setRotation(this.rotation + delta);
  }
  getCameraRotation(): number { return this.rotation; }
  setRotation(rotation: number): void {
    this.rotation = ((rotation % TWO_PI) + TWO_PI) % TWO_PI;
    this.updateCameraPosition();
  }

  isPanning(): boolean { return this.panTarget !== null; }

  /** The point on the ground under a point of the screen. */
  screenToWorld(screenX: number, screenY: number): THREE.Vector3 | null {
    this.aim(screenX, screenY);
    const { origin, direction } = this.raycaster.ray;
    if (direction.y > -0.02) return null;
    // Down the ray in steps of half a tile until it is under the ground, then the middle between the last two again and again
    const at = new THREE.Vector3();
    const over = (far: number): boolean => {
      at.copy(direction).multiplyScalar(far).add(origin);
      return at.y > this.groundHeight(at.x, at.z);
    };
    let near = Math.max(0, (origin.y - 40) / -direction.y), far = near;
    const end = (origin.y + 10) / -direction.y;
    while (far < end && over(far)) { near = far; far += 1; }
    for (let i = 0; i < 8; i++) {
      const middle = (near + far) / 2;
      if (over(middle)) near = middle; else far = middle;
    }
    return at.copy(direction).multiplyScalar(far).add(origin);
  }

  /** Points the raycaster through a point of the screen. */
  aim(screenX: number, screenY: number): THREE.Ray {
    this.raycaster.setFromCamera(new THREE.Vector2((screenX / window.innerWidth) * 2 - 1, 1 - (screenY / window.innerHeight) * 2), this.camera);
    return this.raycaster.ray;
  }

  shake(strength: number): void { this.shakeStrength = Math.max(this.shakeStrength, strength); }

  updateCameraPosition(): void {
    placeCamera(this.camera, this.cameraTarget, this.distance, this.rotation);
  }

  private onResize = (): void => {
    this.fitFreePicture();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.shadowTarget?.dispose();
    this.pip?.dispose();
    this.pip = null;
    if (this.ownsRenderer) this.renderer.dispose();
  }
}
