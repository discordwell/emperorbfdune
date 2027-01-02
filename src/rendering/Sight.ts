import * as THREE from 'three';
import { surroundings } from './Surroundings';

/** Nothing that throws a shadow into the picture stands lower, and nothing that is seen higher. */
const LOWEST = -3, HIGHEST = 40;

/** Flat over the ground one looks so far, as a share of the camera's far end: 260 world units in a usual battle */
export const REACH = 260 / 600;

export const enum Seen { No, Shadow, Yes }

const spot = new THREE.Vector3();

/** Who is in the picture, and who throws his shadow into it. */
export class Sight {
  /** The six sides of what the camera sees. */
  private readonly sides = new Float64Array(24);
  private readonly frustum = new THREE.Frustum();
  private readonly view = new THREE.Matrix4();
  private isOpen = true;

  /** Without a camera everybody is. */
  look(camera: THREE.Camera | null): void {
    this.isOpen = !camera;
    if (!camera) return;
    this.frustum.setFromProjectionMatrix(this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.frustum.planes.forEach(({ normal, constant }, i) => { this.sides[i * 4] = normal.x; this.sides[i * 4 + 1] = normal.y; this.sides[i * 4 + 2] = normal.z; this.sides[i * 4 + 3] = constant; });
  }

  /** Something so large, or so far beside the picture. */
  has(x: number, y: number, z: number, radius: number): boolean {
    if (this.isOpen) return true;
    const s = this.sides;
    for (let i = 0; i < 24; i += 4) if (s[i] * x + s[i + 1] * y + s[i + 2] * z + s[i + 3] < -radius) return false;
    return true;
  }

  of(x: number, y: number, z: number, radius: number): Seen {
    if (this.isOpen) return Seen.Yes;
    // Its shadow lies somewhere between it and the place where the line of the sun through it is under all ground
    const s = this.sides, { x: sx, y: sy, z: sz } = surroundings.sunDirection.value, down = Math.max(0, y - LOWEST) / Math.max(0.2, sy);
    const x2 = x - sx * down, y2 = y - sy * down, z2 = z - sz * down;
    let seen: Seen = Seen.Yes;
    for (let i = 0; i < 24; i += 4) {
      if (s[i] * x + s[i + 1] * y + s[i + 2] * z + s[i + 3] >= -radius) continue;
      if (s[i] * x2 + s[i + 1] * y2 + s[i + 2] * z2 + s[i + 3] < -radius) return Seen.No;
      seen = Seen.Shadow;
    }
    return seen;
  }

  /** Is all that this camera sees of the world still inside, but for so many world units? */
  holds(camera: THREE.PerspectiveCamera, slack: number): boolean {
    if (this.isOpen) return false;
    const reach = camera.far * REACH;
    const s = this.sides, eye = spot.setFromMatrixPosition(camera.matrixWorld), { x: ex, y: ey, z: ez } = eye;
    for (let corner = 0; corner < 4; corner++) {
      const { x, y, z } = spot.set(corner & 1 ? 1 : -1, corner & 2 ? 1 : -1, 0.5).unproject(camera);
      const dx = x - ex, dy = y - ey, dz = z - ez, length = Math.hypot(dx, dy, dz);
      for (const height of [LOWEST, HIGHEST]) {
        const far = dy / length < -0.05 ? Math.max(0, (ey - height) / -dy * length) : reach, way = Math.min(far, reach) / length;
        // The sides, but not how near and how far
        for (let i = 0; i < 16; i += 4) if (s[i] * (ex + dx * way) + s[i + 1] * (ey + dy * way) + s[i + 2] * (ez + dz * way) + s[i + 3] < -slack) return false;
      }
    }
    return true;
  }
}
