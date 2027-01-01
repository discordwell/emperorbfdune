import * as THREE from 'three';
import { TILE_SIZE } from '../utils/MathUtils';
import { PlacingMarks, type PlacingKind } from './PlacingMarks';
import type { SceneManager } from './SceneManager';

export interface Tile { tx: number; tz: number }
interface Point { x: number; z: number }

/** Half the width of the line to a place aside */
const LEAD = 0.15;
/** The green of the original's pyramids, as light */
const LAND = 0x5ff0b4;

/** Arrows that run over the tiles before the door, the way that units walk out: towards -z. */
const wayOut = (): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  uniforms: { seconds: { value: 0 } }, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
  vertexShader: `varying vec2 at; void main() { at = position.xz / ${TILE_SIZE.toFixed(1)}; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform float seconds; varying vec2 at;
    void main() {
      float arrow = fract(-at.y * 2.0 + abs(fract(at.x) - 0.5) * 1.6 - seconds * 0.7);
      gl_FragColor = vec4(1.0, 0.85, 0.4, 0.05 + 0.4 * smoothstep(0.0, 0.08, arrow) * (1.0 - smoothstep(0.34, 0.42, arrow)));
    }`,
});

/** What the ground says while a building is in the hand: where it can stand, where rocks are in the way, and its own tiles with the original's pyramids on them. */
export class SiteMarks {
  private readonly land: THREE.Mesh;
  private readonly rim: THREE.LineSegments;
  private readonly rocks: THREE.Mesh;
  private readonly apron: THREE.Mesh;
  private readonly pyramids: PlacingMarks;
  private readonly lead: THREE.Mesh;
  private readonly way = wayOut();

  constructor(private scene: SceneManager, private groundAt: (x: number, z: number) => number) {
    // The ground lies under what stands on it; the building in the hand is seen everywhere
    this.land = this.layer(LAND, 0.15, 1, true);
    this.rocks = this.layer(0x8c2414, 0.35, 1, true);
    this.pyramids = new PlacingMarks(scene.scene, groundAt);
    this.apron = this.layer(0xffffff, 1, 14);
    this.apron.material = this.way;
    this.scene.onFrame((_, seconds) => { if (this.apron.visible) this.way.uniforms.seconds.value += seconds; });
    this.lead = this.layer(0xffb84d, 0.9, 16);
    this.rim = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: LAND, transparent: true, opacity: 0.8 }));
    this.rim.frustumCulled = false;
    this.rim.renderOrder = 1.2;
    this.scene.scene.add(this.rim);
    this.hide();
  }

  showLand(land: Tile[], rocks: Tile[]): void {
    this.fill(this.land, land, 0);
    this.fill(this.rocks, rocks, 0.12);
    const inside = new Set(land.map(({ tx, tz }) => tz * 4096 + tx)), points: number[] = [];
    const line = (ax: number, az: number, bx: number, bz: number) => { this.corner(points, ax, az); this.corner(points, bx, bz); };
    for (const { tx, tz } of land) {
      if (!inside.has((tz - 1) * 4096 + tx)) line(tx, tz, tx + 1, tz);
      if (!inside.has((tz + 1) * 4096 + tx)) line(tx, tz + 1, tx + 1, tz + 1);
      if (!inside.has(tz * 4096 + tx - 1)) line(tx, tz, tx, tz + 1);
      if (!inside.has(tz * 4096 + tx + 1)) line(tx + 1, tz, tx + 1, tz + 1);
    }
    this.rim.geometry.dispose();
    this.rim.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    for (const mesh of [this.land, this.rocks, this.rim]) mesh.visible = true;
  }

  /** The tiles of the building itself: walls, the ground before its door, and where it does not fit */
  showTiles(good: Tile[], apron: Tile[], bad: Tile[]): void {
    this.fill(this.apron, apron, 0);
    const middle = (kind: PlacingKind) => ({ tx, tz }: Tile) => ({ x: (tx + 0.5) * TILE_SIZE, z: (tz + 0.5) * TILE_SIZE, kind });
    this.pyramids.show([...good.map(middle('body')), ...apron.map(middle('wayOut')), ...bad.map(middle('blocked'))]);
    this.apron.visible = true;
  }

  hideTiles(): void {
    this.apron.visible = false;
    this.pyramids.hide();
  }

  /** A line over the ground from the pointer to the building that could not stand there */
  showLead(from: Point | null, to: Point): void {
    this.lead.visible = from !== null;
    if (!from) return;
    const far = Math.hypot(to.x - from.x, to.z - from.z), side = { x: (to.z - from.z) / far * LEAD, z: (from.x - to.x) / far * LEAD };
    const pieces = Math.ceil(far / TILE_SIZE), points: number[] = [], index: number[] = [];
    for (let i = 0; i <= pieces; i++) {
      const x = from.x + (to.x - from.x) * i / pieces, z = from.z + (to.z - from.z) * i / pieces, y = this.groundAt(x, z) + 0.2;
      points.push(x - side.x, y, z - side.z, x + side.x, y, z + side.z);
      if (i > 0) index.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
    }
    this.shape(this.lead, points, index);
  }

  hide(): void {
    this.lead.visible = false;
    for (const mesh of [this.land, this.rocks, this.rim]) mesh.visible = false;
    this.hideTiles();
  }

  private layer(color: number, opacity: number, order: number, isUnder = false): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: isUnder, depthWrite: false, side: THREE.DoubleSide }));
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    this.scene.scene.add(mesh);
    return mesh;
  }

  private corner(points: number[], tx: number, tz: number): void {
    const x = tx * TILE_SIZE, z = tz * TILE_SIZE;
    points.push(x, this.groundAt(x, z) + 0.15, z);
  }

  private fill(mesh: THREE.Mesh, tiles: Tile[], gap: number): void {
    const points: number[] = [], index: number[] = [];
    for (const { tx, tz } of tiles) {
      const first = points.length / 3;
      for (const [x, z] of [[gap, gap], [1 - gap, gap], [gap, 1 - gap], [1 - gap, 1 - gap]]) this.corner(points, tx + x, tz + z);
      index.push(first, first + 2, first + 1, first + 1, first + 2, first + 3);
    }
    this.shape(mesh, points, index);
  }

  private shape(mesh: THREE.Mesh, points: number[], index: number[]): void {
    mesh.geometry.dispose();
    mesh.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)).setIndex(index);
  }
}
