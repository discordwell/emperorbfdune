import * as THREE from 'three';
import type { RenderSystem } from '../core/Game';
import type { MapLighting } from '../config/MapLoader';
import type { PIPRenderer } from './PIPRenderer';
import { pause } from '../utils/Later';
import { USUAL_DISTANCE } from '../utils/MathUtils';
import { beginLook, drawWith, isOriginal } from './Look';
import { Glow } from './Glow';
import { Overhead } from './Overhead';
import { showLarger } from './original/Larger';
import type { OriginalModel } from './original/OriginalModel';
import { setShelfRenderer } from './original/Shelf';
import { Quality } from './Quality';
import { REACH } from './Sight';
import { Stage } from './Stage';
import { setMapLight, solids, surroundings } from './Surroundings';

const TWO_PI = Math.PI * 2;
const radians = THREE.MathUtils.degToRad;
/**
 * The original's CAMERA.INI: MinZoom 0.5 to MaxZoom 1.25 (the distance is divided by it), DefaultAngle 45, DefaultTilt 50,
 * MinTilt 30, MaxTilt 70. So one looks across the map, at two walls of each building, and its front (towards +z) opens to
 * the lower left. From which corner was found by laying our maps beside pictures of 2001: what is low on both axes is far away.
 */
const MAX_DISTANCE = USUAL_DISTANCE / 0.5, FAR_END = 600;
/** Closer than the original's nearest the view sinks, for a look at single men */
const ORIGINAL_NEAREST = USUAL_DISTANCE / 1.25, MIN_DISTANCE = 26;
/** North is up (utils/Compass.ts). */
export const USUAL_ROTATION = Math.PI * 0.25;
const USUAL_TILT = radians(50), NEAR_TILT = radians(36), MIN_TILT = radians(30), MAX_TILT = radians(70);
/** StartZoom, StartZoomSpin and StartZoomTime: a battle begins high over the base */
const SWOOP_DISTANCE = USUAL_DISTANCE / 0.35, SWOOP_TURN = radians(45), SWOOP_SECONDS = 4;
/** Of the way that is left the view makes this part in 1/GLIDE seconds: led somewhere it is there after most of a second, and where a player jumps after a sixth, before he clicks there. */
const GLIDE = 8, JUMP = 40;
/** World units that the first view keeps from the edge of the map; what stands there is still in the picture */
const EDGE = 12;
/** So many models in one picture are a crowd. */
const CROWD = 250;
/** World units over the ground within which things throw their shadow into the picture. */
const TALLEST = 14;
/** No ground is higher, and lines of sight flatter than this (direction.y) meet none. */
const HIGHEST = 40, FLATTEST = -0.02;

/** The original's lens: 45 degrees across a screen of 4:3. Wider screens see more at the sides, upright ones a little more above and below. */
export function setLens(camera: THREE.PerspectiveCamera, aspect: number): void {
  camera.aspect = aspect;
  camera.fov = 2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(radians(22.5)) * 0.75 * THREE.MathUtils.clamp(Math.sqrt(4 / 3 / aspect), 1, 1.5)));
  camera.updateProjectionMatrix();
}

/** `tilt`: how far above the horizon the player has set the view. */
export function placeCamera(camera: THREE.Camera, target: THREE.Vector3, distance: number, rotation: number, tilt = USUAL_TILT): void {
  const pitch = THREE.MathUtils.lerp(Math.min(NEAR_TILT, tilt), tilt, THREE.MathUtils.smoothstep(distance, MIN_DISTANCE, ORIGINAL_NEAREST));
  camera.position.set(Math.sin(rotation) * Math.cos(pitch), Math.sin(pitch), Math.cos(rotation) * Math.cos(pitch)).multiplyScalar(distance).add(target);
  camera.lookAt(target);
  camera.updateMatrixWorld();
}

/** The camera, the picture of the battlefield, and the shadow that the sun throws. */
export class SceneManager implements RenderSystem {
  static readonly state = ['cameraTarget', 'distance', 'firstDistance', 'rotation', 'bookmarks'];

  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly canvas: HTMLCanvasElement;
  readonly stage = new Stage();

  /** The point on the ground in the middle of the picture. */
  readonly cameraTarget = new THREE.Vector3(55, 0, 55);
  /** Places the player wants to come back to, by key */
  readonly bookmarks = new Map<string, { x: number; z: number }>();
  private distance = USUAL_DISTANCE;
  /** With which the battle began */
  firstDistance = USUAL_DISTANCE;
  private farthest = MAX_DISTANCE;
  private rotation = USUAL_ROTATION;
  private tilt = USUAL_TILT;
  /** On its way down to the base at the start of a battle. Who zooms or turns meanwhile takes that part of it over. */
  private swoop: { distance: number | null; rotation: number | null; seconds: number } | null = null;
  private panTarget: THREE.Vector3 | null = null;
  private panRate = JUMP;
  /** On its way back to north up */
  private isTurningBack = false;
  /** A place in the world that stays under a point of the window until the view has come to rest */
  private held: { place: THREE.Vector3; x: number; y: number } | null = null;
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
  private readonly solidsTarget = new THREE.WebGLRenderTarget(1, 1, { depthTexture: solids.solids.value, format: THREE.RedFormat });
  private readonly overhead = new Overhead();
  private readonly glow = new Glow();
  /** How fine the picture is; for the options: quality.set('auto' | 'best' | 'fast'). */
  readonly quality: Quality;

  constructor(existingRenderer?: THREE.WebGLRenderer) {
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.camera = new THREE.PerspectiveCamera(40, 1, 2, FAR_END);
    setLens(this.camera, window.innerWidth / window.innerHeight);
    this.ownsRenderer = !existingRenderer;
    this.renderer = existingRenderer ?? new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = false;
    this.renderer.debug.checkShaderErrors = process.env.NODE_ENV !== 'production';
    setShelfRenderer(this.renderer);
    beginLook();
    this.scene.background = new THREE.Color(0x000000);
    this.scene.add(this.stage.root);
    // These two have a colour that nobody reads. A phone need not write it into its memory
    this.stage.shadows.onAfterRender = this.stage.depths.onAfterRender = renderer => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
    };
    // For the few things that are not drawn from the original's files
    this.scene.add(new THREE.AmbientLight(0xffffff, 2));

    this.quality = new Quality((pixelRatio, shadowSize, isSoft, fine, hasForm) => {
      surroundings.softShadows.value = isSoft;
      drawWith(fine, hasForm);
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
    // Sixteen bits are a fortieth of what a shadow is moved off its own wall (sunlit in Surroundings.ts)
    const depth = new THREE.DepthTexture(size, size, THREE.UnsignedShortType);
    depth.compareFunction = THREE.LessEqualCompare;
    depth.magFilter = depth.minFilter = THREE.LinearFilter;
    // three.js wants a colour, and nobody reads it: the smallest there is
    this.shadowTarget = new THREE.WebGLRenderTarget(size, size, { depthTexture: depth, format: THREE.RedFormat });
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
    setLens(this.camera, width / height);
    this.camera.setViewOffset(width, height, x, y, width, height);
    this.free.set(1 - 2 * x / (width / 2), 1 - 2 * y / (height / 2));
  }

  /** Radians between the view and north up; the opening swoop does not count */
  offNorth(): number {
    const turn = (this.swoop?.rotation ?? this.rotation) - USUAL_ROTATION, off = Math.atan2(Math.sin(turn), Math.cos(turn));
    return Math.abs(off) < 1e-6 ? 0 : off;
  }

  /** Turns the view until north is up again. */
  turnBack(): void { this.isTurningBack = this.offNorth() !== 0; }

  /** Usual height and direction */
  straighten(distance = USUAL_DISTANCE): void {
    this.tilt = USUAL_TILT;
    this.setZoom(distance);
    this.setRotation(USUAL_ROTATION);
  }

  /** From high above down to what is in the picture now, as each battle of the original begins. */
  swoopDown(): void {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.swoop = { distance: this.distance, rotation: this.rotation, seconds: 0 };
    this.followSwoop(0);
  }

  private followSwoop(seconds: number): void {
    const { swoop } = this;
    if (!swoop) return;
    swoop.seconds += seconds;
    const left = 1 - THREE.MathUtils.smootherstep(swoop.seconds, 0, SWOOP_SECONDS);
    // Evenly as it looks: each moment nearer by the same share
    if (swoop.distance !== null) this.distance = swoop.distance * (SWOOP_DISTANCE / swoop.distance) ** left;
    if (swoop.rotation !== null) this.rotation = swoop.rotation - SWOOP_TURN * left;
    if (left === 0) this.swoop = null;
  }

  /** Puts this part of the ground into the free picture, as large as it fits. */
  showArea(area: THREE.Box3): void {
    this.fitFreePicture();
    this.panTarget = this.held = null;
    area.getCenter(this.cameraTarget);
    [this.cameraTarget.x, this.cameraTarget.z] = this.offTheEdge(this.cameraTarget.x, this.cameraTarget.z);
    const point = new THREE.Vector3();
    const { min, max } = area;
    const isInside = (): boolean => [min.x, max.x].every(x => [min.y, max.y].every(y => [min.z, max.z].every(z => {
      point.set(x, y, z).project(this.camera);
      return point.x > -1 && point.x < this.free.x && point.y < 0.95 && point.y > -this.free.y;
    })));
    for (this.distance = USUAL_DISTANCE; this.distance < MAX_DISTANCE; this.distance += 3) {
      this.updateCameraPosition();
      if (isInside()) break;
    }
    this.firstDistance = this.distance;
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
      this.setRotation(USUAL_ROTATION + (this.isTurningBack ? rest : 0));
    }
    if (this.panTarget) {
      const part = 1 - Math.exp(-this.panRate * seconds);
      this.cameraTarget.x += (this.panTarget.x - this.cameraTarget.x) * part;
      this.cameraTarget.z += (this.panTarget.z - this.cameraTarget.z) * part;
      if (Math.hypot(this.panTarget.x - this.cameraTarget.x, this.panTarget.z - this.cameraTarget.z) < 0.3) this.panTarget = null;
    }
    this.followSwoop(seconds);
    this.updateCameraPosition(1 - Math.exp(-4 * seconds));
    if (this.shakeStrength > 0.01) {
      const s = this.shakeStrength;
      this.camera.position.add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(s));
      this.shakeStrength *= Math.exp(-5 * seconds);
    }
    this.camera.updateMatrixWorld();

    const seer = this.pip?.visible ? null : this.camera;
    this.stage.begin(seer, alpha);
    for (const update of this.beforeFrame) update(alpha, seconds);
    showLarger(seconds);
    this.stage.prepare(this.renderer, seer);
    this.drawShadows();
    this.overhead.draw(this.renderer, this.stage.overhead, () => this.inPicture(), this.cameraTarget.y);
    this.drawSolids();
    this.renderer.setRenderTarget(this.glow.begin(this.renderer));
    this.renderer.render(this.scene, this.camera);
    this.glow.finish(this.renderer);
    this.renderer.setRenderTarget(null);
    solids.lens.value.set(0, 0);
    this.pip?.render(this.renderer, this.scene);
  }

  /** What stands from step to step is written now, for the view as it is. If the picture was quicker it has done so itself. */
  between(): void {
    if (!this.stage.isStale) return;
    const seer = this.pip?.visible ? null : this.camera, { alpha } = this.stage;
    this.stage.begin(seer, alpha);
    for (const update of this.beforeFrame) update(alpha, 0);
    this.stage.writeStepped(this.renderer, seer);
  }

  /** Is there fire or smoke in this picture that may come out of something? The effects know. */
  hasSoft = (): boolean => false;

  /** How far away the models are in each point of the picture: flames and smoke come softly out of a roof with it. Slow machines do without, and so does a crowd, where it would be a third more triangles. */
  private drawSolids(): void {
    if (!this.hasSoft() || !this.quality.isFine || this.stage.inSight > CROWD) return;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.solidsTarget.setSize(size.x, size.y);
    solids.pixel.value.set(1 / size.x, 1 / size.y);
    solids.lens.value.set(this.camera.near, this.camera.far);
    this.renderer.setRenderTarget(this.solidsTarget);
    this.renderer.render(this.stage.depths, this.camera);
  }

  /** The part of the ground in the picture, and what stands on it, measured in the world or along other directions. */
  private inPicture(directions?: THREE.Matrix4): THREE.Box3 {
    const box = new THREE.Box3();
    const point = new THREE.Vector3(), reach = this.camera.far * REACH;
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const way = point.set(x, y, 0.5).unproject(this.camera).sub(this.camera.position).normalize().clone();
      for (const height of [this.cameraTarget.y - 2, this.cameraTarget.y + 6]) {
        const far = way.y < -0.05 ? (this.camera.position.y - height) / -way.y : reach;
        point.copy(way).multiplyScalar(Math.min(far, reach)).add(this.camera.position);
        box.expandByPoint(directions ? point.applyMatrix4(directions) : point);
      }
    }
    return box;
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
    const box = this.inPicture(camera.matrixWorldInverse);
    const needed = Math.ceil(Math.max(box.max.x - box.min.x, box.max.y - box.min.y) / 8) * 8, { value: now } = surroundings.shadowSpan;
    // Each other size moves all rims a little: over hills the view needs now more and now less, and keeps what is hardly too much
    const size = surroundings.better.value > 0 && needed <= now.x && needed > now.x * 0.8 ? now.x : needed;
    const texel = size / this.shadowSize;
    const x = Math.round((box.min.x + box.max.x) / 2 / texel) * texel, y = Math.round((box.min.y + box.max.y) / 2 / texel) * texel;
    camera.left = x - size / 2;
    camera.right = x + size / 2;
    camera.bottom = y - size / 2;
    camera.top = y + size / 2;
    camera.near = -box.max.z - TALLEST / Math.max(0.2, sun.y) - 20;
    camera.far = -box.min.z + 20;
    camera.updateProjectionMatrix();
    now.set(size, camera.far - camera.near);
    surroundings.shadowMatrix.value.makeTranslation(0.5, 0.5, 0.5).scale(new THREE.Vector3(0.5, 0.5, 0.5))
      .multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse);

    this.renderer.setRenderTarget(this.shadowTarget);
    this.renderer.render(this.stage.shadows, camera);
  }

  private samples: ReturnType<Stage['addSamples']> | null = null;

  /** The graphics card begins to translate the shaders, while the files of the battle are still coming. */
  translate(): void {
    this.samples ??= this.stage.addSamples();
    this.renderer.setRenderTarget(this.shadowTarget);
    this.renderer.compile(this.stage.shadows, this.shadowCamera);
    this.renderer.compile(this.stage.posing, this.shadowCamera);
    this.renderer.compile(this.stage.overhead, this.shadowCamera);
    this.renderer.setRenderTarget(null);
    this.renderer.compile(this.scene, this.camera);
    void this.translatePasses();
  }

  /** What only the better looks draw: ready as well when somebody changes to one in the middle of a battle */
  private translatePasses = (): Promise<unknown> => this.passes ??= Promise.all([this.overhead.translate(this.renderer), this.glow.translate(this.renderer)]);
  private passes: Promise<unknown> | null = null;

  /** Waits for all shaders and draws the first picture, while the loading picture stands. */
  async warmUp(): Promise<void> {
    const { samples, shadowSamples, aboveSamples } = this.samples ??= this.stage.addSamples();
    this.renderer.setRenderTarget(this.shadowTarget);
    const fromAbove = [this.stage.shadows, this.stage.overhead].map(scene => this.renderer.compileAsync(scene, this.shadowCamera));
    this.renderer.setRenderTarget(null);
    await Promise.all([...fromAbove, this.renderer.compileAsync(this.scene, this.camera), isOriginal() ? null : this.translatePasses()]);
    this.render(1);
    // The browser finishes a shader only when it is used: so once with all that is hidden now, smoke and tracks and samples
    const hidden: THREE.Object3D[] = [];
    this.scene.traverse(thing => { if (!thing.visible) { thing.visible = true; hidden.push(thing); } });
    const size = this.renderer.getViewport(new THREE.Vector4());
    this.renderer.setViewport(0, 0, 1, 1);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setViewport(size);
    for (const thing of hidden) thing.visible = false;
    samples.visible = shadowSamples.visible = aboveSamples.visible = false;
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
    const { x: dx, z: dz } = this.besideThePanel();
    const [cx, cz] = this.clampToMap(x + dx, z + dz);
    this.held = null;
    this.panTarget = new THREE.Vector3(cx, 0, cz);
    this.panRate = JUMP;
  }

  /** The same slowly, where the view is led and nobody clicks a moment later. */
  glideTo(x: number, z: number): void {
    this.panTo(x, z);
    this.panRate = GLIDE;
  }

  /** On a phone the panel of what is chosen lies over the middle of the picture: so far away from it a place comes to stand above it. */
  private besideThePanel(): { x: number; z: number } {
    const { innerWidth: width, innerHeight: height } = window, { offsetX = 0, offsetY = 0 } = this.camera.view ?? {};
    const panel = document.getElementById('lower')?.getBoundingClientRect(), x = width / 2 - offsetX, y = height / 2 - offsetY;
    if (!panel || panel.height === 0 || panel.left > x || panel.right < x || panel.top > y + height * 0.08) return { x: 0, z: 0 };
    const level = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.cameraTarget.y), on = (at: number) => this.aim(x, at).intersectPlane(level, new THREE.Vector3());
    const middle = on(y), above = on(panel.top / 2);
    return middle && above ? { x: middle.x - above.x, z: middle.z - above.z } : { x: 0, z: 0 };
  }

  getCameraTarget(): { x: number; z: number } {
    return { x: this.cameraTarget.x, z: this.cameraTarget.z };
  }

  /** Where a battle begins and a mission looks: not half a picture of nothing when that lies at the edge of the map. */
  private offTheEdge(x: number, z: number): [number, number] {
    const inside = (at: number, size: number): number => size > 4 * EDGE ? Math.max(EDGE, Math.min(size - EDGE, at)) : at;
    return [inside(x, this.mapWidth), inside(z, this.mapDepth)];
  }

  /** The view stays where it is now. */
  stopPan(): void { this.panTarget = null; }

  snapTo(x: number, z: number): void {
    this.panTarget = this.held = null;
    [x, z] = this.offTheEdge(x, z);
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
    this.panTarget = this.held = null;
    [this.cameraTarget.x, this.cameraTarget.z] = this.clampToMap(this.cameraTarget.x + dx, this.cameraTarget.z + dz);
    this.updateCameraPosition();
  }

  /** The view goes out so many times as far as usual. */
  setRoom(times: number): void {
    this.farthest = MAX_DISTANCE * times;
    this.camera.far = FAR_END * times;
    this.camera.updateProjectionMatrix();
  }

  zoom(delta: number): void { this.setZoom(this.distance + delta); }
  getZoom(): number { return this.distance; }
  setZoom(distance: number): void {
    if (this.swoop) this.swoop.distance = null;
    this.distance = THREE.MathUtils.clamp(distance, MIN_DISTANCE, this.farthest);
    this.updateCameraPosition();
  }

  rotateCamera(delta: number): void {
    this.isTurningBack = false;
    this.setRotation(this.rotation + delta);
  }
  getCameraRotation(): number { return this.rotation; }
  setRotation(rotation: number): void {
    if (this.swoop) this.swoop.rotation = null;
    this.rotation = ((rotation % TWO_PI) + TWO_PI) % TWO_PI;
    this.updateCameraPosition();
  }
  /** Flatter or steeper, as far as the original lets one. */
  tiltCamera(delta: number): void {
    this.tilt = THREE.MathUtils.clamp(this.tilt + delta, MIN_TILT, MAX_TILT);
    this.updateCameraPosition();
  }

  /** Moves the view until this place lies under this point of the window. There it stays while the view zooms, turns, and rises or sinks with the ground. */
  hold(place: THREE.Vector3, screenX: number, screenY: number): void {
    this.panTarget = null;
    this.held = { place, x: screenX, y: screenY };
    this.updateCameraPosition();
  }

  isPanning(): boolean { return this.panTarget !== null; }

  /** The point on the ground under a point of the screen. */
  screenToWorld(screenX: number, screenY: number): THREE.Vector3 | null {
    this.aim(screenX, screenY);
    const { origin, direction } = this.raycaster.ray;
    return direction.y > FLATTEST ? null : this.meetGround(origin, direction, Math.max(0, (origin.y - HIGHEST) / -direction.y));
  }

  /** Where a line that goes down meets the ground first */
  private meetGround(origin: THREE.Vector3, direction: THREE.Vector3, start: number): THREE.Vector3 {
    // In steps of half a tile until it is under the ground, then the middle between the last two again and again
    const at = new THREE.Vector3();
    const over = (far: number): boolean => {
      at.copy(direction).multiplyScalar(far).add(origin);
      return at.y > this.groundHeight(at.x, at.z);
    };
    let near = start, far = near;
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

  /** `settling`: the share of its way up or down to the ground that the middle of the view goes now. */
  updateCameraPosition(settling = 0): void {
    const middle = this.cameraTarget;
    if (this.held) this.followHeld(settling);
    else if (settling > 0) middle.y += (Math.max(0, this.groundHeight(middle.x, middle.z)) - middle.y) * settling;
    placeCamera(this.camera, middle, this.distance, this.rotation, this.tilt);
  }

  /** The view moves along the line of sight through the held place only, so that this does not move in the picture. */
  private followHeld(settling: number): void {
    const { place, x, y } = this.held!, middle = this.cameraTarget;
    placeCamera(this.camera, middle, this.distance, this.rotation, this.tilt);
    const { origin, direction } = this.aim(x, y);
    if (direction.y > FLATTEST) { this.held = null; return; }
    const along = direction.clone().divideScalar(direction.y);
    const wanted = place.clone().addScaledVector(along, origin.y - place.y).sub(origin).add(middle);
    const rest = Math.max(0, this.meetGround(wanted, direction, (wanted.y - HIGHEST) / -direction.y).y);
    wanted.addScaledVector(along, (rest - wanted.y) * settling);
    const [cx, cz] = this.clampToMap(wanted.x, wanted.z);
    // At rest: on the ground, and nothing turns the view any more
    if (settling > 0 && Math.abs(rest - wanted.y) < 0.002 && Math.hypot(cx - middle.x, cz - middle.z) < 0.002) this.held = null;
    middle.set(cx, wanted.y, cz);
  }

  private onResize = (): void => {
    this.fitFreePicture();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.shadowTarget?.dispose();
    this.solidsTarget.dispose();
    this.overhead.dispose();
    this.glow.dispose();
    this.pip?.dispose();
    this.pip = null;
    if (this.ownsRenderer) this.renderer.dispose();
  }
}
