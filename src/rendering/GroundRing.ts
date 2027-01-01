import * as THREE from 'three';

const STEPS = 96;
const WIDE = 0.45;
/** World units: folds of the ground so near in front of the ring do not hide it */
const NEARER = 1.5;

/** A circle on the ground that goes over hills and ramps with it. */
export class GroundRing {
  private readonly points = new Float32Array((STEPS + 1) * 2 * 3);
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private shown = { x: NaN, z: NaN, radius: NaN };

  /** `isBehind`: what stands in front of it hides it, a fold of the ground does not */
  constructor(scene: THREE.Scene, private groundAt: (x: number, z: number) => number, color: number, isBehind = false) {
    const shape = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(this.points, 3));
    shape.setIndex(Array.from({ length: STEPS }, (_, i) => [2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2]).flat());
    const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthTest: isBehind, depthWrite: false, side: THREE.DoubleSide });
    if (isBehind) material.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
        vec4 nearer = projectionMatrix * (mvPosition + vec4(0.0, 0.0, ${NEARER.toFixed(1)}, 0.0));
        gl_Position.z = nearer.z / nearer.w * gl_Position.w;`);
    };
    this.mesh = new THREE.Mesh(shape, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 19;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** `most`: so far above and below its middle it follows the ground. A small ring that climbed each rock was a scribble. */
  show(x: number, z: number, radius: number, most = Infinity): void {
    this.mesh.visible = true;
    const { shown } = this;
    if (shown.x === x && shown.z === z && shown.radius === radius) return;
    this.shown = { x, z, radius };
    const level = this.groundAt(x, z);
    for (let i = 0, n = 0; i <= STEPS; i++) {
      const turn = i / STEPS * 2 * Math.PI, c = Math.cos(turn), s = Math.sin(turn);
      for (const r of [radius - WIDE, radius]) {
        this.points[n++] = x + c * r;
        this.points[n++] = Math.max(level - most, Math.min(level + most, this.groundAt(x + c * r, z + s * r))) + 0.25;
        this.points[n++] = z + s * r;
      }
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
  }

  paint(color: number): void { this.mesh.material.color.set(color); }

  hide(): void { this.mesh.visible = false; }
}
