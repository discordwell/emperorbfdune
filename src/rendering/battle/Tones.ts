import * as THREE from 'three';
import { clearAir } from '../Air';
import { noShroud, surroundings } from '../Surroundings';

/**
 * The bare colour of the ground all over the map, without light or shade: what flies up somewhere has the colour of the ground there, sand,
 * rock or spice. The ground draws it itself, seen from straight above.
 */
const SIZE = 256;
/** Seconds after which it is drawn again: spice grows and is eaten. */
const KEEPS = 15;

const white = new THREE.Color(1, 1, 1), black = new THREE.Color(0, 0, 0);

export class Tones {
  private readonly target = new THREE.WebGLRenderTarget(SIZE, SIZE, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  private readonly camera = new THREE.OrthographicCamera();
  private drawn = -Infinity;
  /** For shaders: red, green and blue at world.xz / mapSize */
  readonly uniform = { value: this.target.texture as THREE.Texture };

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene) {}

  keep(seconds: number): void {
    const ground = this.scene.getObjectByName('ground');
    if (!ground || Math.abs(seconds - this.drawn) < KEEPS) return;
    this.drawn = seconds;
    const { better, groundAmbient, groundSun, lightCount, shroud, mapSize: { value: size } } = surroundings, { camera, renderer } = this;
    const before = { better: better.value, ambient: groundAmbient.value, sun: groundSun.value, lights: lightCount.value, shroud: shroud.value };
    Object.assign(camera, { left: -size.x / 2, right: size.x / 2, top: -size.y / 2, bottom: size.y / 2, near: 0, far: 400 });
    camera.position.set(size.x / 2, 200, size.y / 2);
    camera.rotation.set(-Math.PI / 2, 0, 0);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    const unclear = clearAir();
    better.value = 0; groundAmbient.value = white; groundSun.value = black; lightCount.value = 0; shroud.value = noShroud();
    const was = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.render(ground, camera);
    renderer.setRenderTarget(was);
    unclear();
    better.value = before.better; groundAmbient.value = before.ambient; groundSun.value = before.sun; lightCount.value = before.lights; shroud.value = before.shroud;
  }

  /** The graphics card has lost it. */
  forget(): void { this.drawn = -Infinity; }

  dispose(): void { this.target.dispose(); }
}
