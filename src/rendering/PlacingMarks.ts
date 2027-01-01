import * as THREE from 'three';
import { openModel, openPicture } from './original/OriginalFiles';
import { MODEL_SCALE } from './original/OriginalModel';

/** The original's small pyramids: green where the building stands, yellow on its way out, red where it cannot be. */
const FILES = { body: 'build_building.xbf', wayOut: 'build_skirt.xbf', blocked: 'build_cantbuild.xbf' } as const;
export type PlacingKind = keyof typeof FILES;
export interface PlacingMark { x: number; z: number; kind: PlacingKind }

interface Shape { positions: number[]; uvs: number[] }

/** One pyramid on each tile, drawn over all else and in no light, so that they are as clear at night. */
export class PlacingMarks {
  private readonly mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ depthTest: false, transparent: true, toneMapped: false }));
  private shapes: Record<PlacingKind, Shape> | null = null;
  private shown: readonly PlacingMark[] = [];

  constructor(scene: THREE.Scene, private readonly groundAt: (x: number, z: number) => number) {
    this.mesh.renderOrder = 15;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  show(marks: readonly PlacingMark[]): void {
    this.shown = marks;
    if (!this.shapes) { if (marks.length > 0) void this.load(); return; }
    const positions: number[] = [], uvs: number[] = [];
    for (const { x, z, kind } of marks) {
      const shape = this.shapes[kind], y = this.groundAt(x, z);
      for (let i = 0; i < shape.positions.length; i += 3) positions.push(x + shape.positions[i], y + shape.positions[i + 1], z + shape.positions[i + 2]);
      uvs.push(...shape.uvs);
    }
    this.mesh.geometry.dispose();
    this.mesh.geometry = new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      .setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    this.mesh.visible = marks.length > 0;
  }

  hide(): void { this.show([]); }

  private loading = false;
  private async load(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    const kinds = Object.keys(FILES) as PlacingKind[];
    const [picture, ...models] = await Promise.all([openPicture('buildingplacement'), ...kinds.map(kind => openModel(FILES[kind]))]).finally(() => { this.loading = false; });
    if (!picture || models.some(model => !model)) return;
    const map = new THREE.DataTexture(new Uint8Array(picture.pixels), picture.width, picture.height);
    map.magFilter = map.minFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    this.mesh.material.map = map;
    this.mesh.material.needsUpdate = true;
    this.shapes = Object.fromEntries(kinds.map((kind, i) => [kind, shapeOf(models[i]!.nodes[0])])) as Record<PlacingKind, Shape>;
    this.show(this.shown);
  }
}

/** Its triangles one after the other. The models are left-handed: z is turned round, and with it the order of the corners. */
function shapeOf(node: NonNullable<Awaited<ReturnType<typeof openModel>>>['nodes'][number]): Shape {
  const shape: Shape = { positions: [], uvs: [] }, matrix = new THREE.Matrix4().fromArray([...node.matrix].map((value, i) => i % 4 === 3 ? Number(i === 15) : value));
  const point = new THREE.Vector3();
  for (let face = 0; face < node.faceCount; face++) for (const corner of [0, 2, 1]) {
    point.fromArray(node.vertices, node.faces[face * 5 + corner] * 6).applyMatrix4(matrix).multiplyScalar(MODEL_SCALE);
    shape.positions.push(point.x, point.y, -point.z);
    shape.uvs.push(node.uvs[face * 6 + corner * 2], node.uvs[face * 6 + corner * 2 + 1]);
  }
  return shape;
}
