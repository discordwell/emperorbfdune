import * as THREE from 'three';
import { openFile } from '../import/files';
import { readXbf, type Pose, type XbfNode } from '../import/formats/xbf';
import { ONCE, readFxData, type FxData, type FxEvent } from '../rendering/original/FxData';

/**
 * One of the original's own menu scenes (UI0001/FRONTEND/*.XBF), read at run time from the player's files.
 *
 * The makers looked at each of them from the origin along +z (left-handed) through a 4:3 window, half as high as
 * 0.6 of the distance. The named movements in the file open and close groups of buttons; the timeline beside them
 * lets textures drift and puts stars and lamps in their places.
 */
export const HALF_HEIGHT = 0.6;
const FOLDER = '/extracted/UI0001/FRONTEND/';
const FRAMES_PER_SECOND = 25;
/** Faces with this bit shine by themselves and are seen from both sides. */
const SELF_LIT = 0x1000;
const ADDED = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor } as const;

interface Mover { object: THREE.Object3D; poses: Required<Pose>[] }
interface Drift { texture: THREE.Texture; u: number; v: number }
interface Lamp { sprite: THREE.Sprite; pictures: THREE.Texture[]; phase: number }

const textures = new Map<string, THREE.Texture>();
const loading = new Map<THREE.Texture, Promise<void>>();
const loader = new THREE.TextureLoader();

/** A picture of the original by the name that stands in the scene. */
export function menuTextureUrl(name: string): string {
  const file = name.replace(/\.tga$/i, '').replaceAll('%', '_pct_').replace(/^Highliner$/, 'highliner');
  return `/assets/textures/${encodeURIComponent(file)}.png`;
}

function menuTexture(name: string): THREE.Texture {
  let texture = textures.get(name);
  if (!texture) {
    let done = (): void => {};
    const wait = new Promise<void>(resolve => { done = resolve; });
    texture = loader.load(menuTextureUrl(name), () => done(), undefined, () => done());
    loading.set(texture, wait);
    texture.flipY = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
    textures.set(name, texture);
  }
  return texture;
}

/** The battle needs the room. */
export function forgetMenuPictures(): void {
  for (const texture of textures.values()) texture.dispose();
  textures.clear();
  loading.clear();
}

export class FrontEndScene {
  readonly root = new THREE.Group();
  readonly fx: FxData;
  private readonly nodes = new Map<string, THREE.Object3D>();
  private readonly movers = new Map<string, Mover>();
  private readonly drifts: Drift[] = [];
  private readonly lamps: Lamp[] = [];
  private readonly owned: { dispose(): void }[] = [];
  /** Movements that go round for ever, each with a clock of its own. */
  private readonly loops: { mover: Mover; frame: number; from: number; to: number }[] = [];
  private playing: { from: number; frame: number; to: number; movers: Mover[]; done: () => void } | null = null;
  private readonly waiting: Promise<void>[] = [];
  private time = 0;

  static async load(file: string): Promise<FrontEndScene> {
    const scene = await openFile(FOLDER + file);
    if (!scene) throw new Error(`${file} is missing`);
    const xbf = readXbf(scene);
    if (!xbf.nodes.length) throw new Error(`${file} is empty`);
    return new FrontEndScene(xbf.nodes, xbf.textureData, xbf.extra);
  }

  private constructor(nodes: XbfNode[], textureData: Uint8Array, extra: Uint8Array) {
    this.fx = readFxData(extra);
    const names = new TextDecoder('latin1').decode(textureData).split('\0').filter(name => name.length > 1);
    for (const node of nodes) this.root.add(this.build(node, names));
    // Left-handed to right-handed: the camera looks along -z
    this.root.scale.z = -1;
    this.applyTimeline();
  }

  /** A node by its name; the timeline of the original writes the same name in different ways. */
  node(name: string): THREE.Object3D | undefined {
    return this.nodes.get(name.trim().toLowerCase());
  }

  show(visible: boolean, ...names: string[]): void {
    for (const name of names) {
      const node = this.node(name);
      if (node) node.visible = visible;
    }
  }

  /** Two nodes take each other's movements. */
  exchange(one: string, other: string): void {
    const a = this.movers.get(one.toLowerCase()), b = this.movers.get(other.toLowerCase());
    if (a && b) [a.poses, b.poses] = [b.poses, a.poses];
  }

  /** Larger or smaller around its own middle, also while it moves. */
  resize(factor: number, ...names: string[]): void {
    for (const name of names) for (const child of this.node(name)?.children ?? []) child.scale.setScalar(factor);
  }

  /** Farther from the eye. */
  push(distance: number, ...names: string[]): void {
    for (const name of names) {
      const node = this.node(name);
      if (node) node.matrix.elements[14] += distance;
    }
  }

  /** Darker: by a share of the light, or by a colour. */
  dim(by: number, ...names: string[]): void {
    for (const material of this.materials(names)) {
      if (by <= 1) material.color.setScalar(by);
      else material.color.setHex(by);
    }
  }

  /** Let these add their light to what is behind them. */
  addLight(...names: string[]): void {
    for (const material of this.materials(names)) Object.assign(material, ADDED);
  }

  private materials(names: string[]): THREE.MeshBasicMaterial[] {
    return names.flatMap(name => this.node(name)?.children ?? []).flatMap(child => child instanceof THREE.Mesh ? [child.material as THREE.MeshBasicMaterial] : []);
  }

  /** When its pictures have come. */
  async ready(): Promise<void> {
    await Promise.all(this.waiting);
  }

  /** Every mesh whose name fits. */
  matching(pattern: RegExp): THREE.Object3D[] {
    return [...this.nodes].filter(([name]) => pattern.test(name)).map(([, node]) => node);
  }

  /** Put these nodes (default: all that move) where they are at a frame. */
  pose(frame: number, ...names: string[]): void {
    for (const mover of this.chosen(names)) setPose(mover, frame);
  }

  /** Move from one frame to another at the original's 25 frames a second. */
  play(from: number, to: number, ...names: string[]): Promise<void> {
    this.playing?.done();
    return new Promise(resolve => {
      this.playing = { from, frame: from, to, movers: this.chosen(names), done: resolve };
      this.advance(0);
    });
  }

  loop(name: string, from: number, to: number): void {
    const mover = this.movers.get(name.toLowerCase());
    if (mover) this.loops.push({ mover, frame: from, from, to });
  }

  update(seconds: number): void {
    this.time += seconds;
    const frames = seconds * FRAMES_PER_SECOND;
    for (const drift of this.drifts) {
      drift.texture.offset.x = (drift.texture.offset.x + drift.u * frames) % 1;
      drift.texture.offset.y = (drift.texture.offset.y + drift.v * frames) % 1;
    }
    for (const loop of this.loops) {
      loop.frame += frames;
      if (loop.frame > loop.to) loop.frame = loop.from + (loop.frame - loop.to) % (loop.to - loop.from);
      setPose(loop.mover, loop.frame);
    }
    for (const lamp of this.lamps) {
      const material = lamp.sprite.material;
      material.map = lamp.pictures[Math.floor(this.time * 12 + lamp.phase) % lamp.pictures.length];
      material.opacity = 0.75 + 0.25 * Math.sin(this.time * 2 + lamp.phase * 7);
    }
    this.advance(frames);
  }

  dispose(): void {
    this.playing?.done();
    for (const thing of this.owned) thing.dispose();
    this.root.removeFromParent();
  }

  private chosen(names: string[]): Mover[] {
    if (!names.length) return [...this.movers.values()];
    return names.flatMap(name => this.movers.get(name.toLowerCase()) ?? []);
  }

  private advance(frames: number): void {
    const playing = this.playing;
    if (!playing) return;
    const before = playing.frame;
    playing.frame = Math.min(playing.to, before + frames);
    for (const mover of playing.movers) setPose(mover, playing.frame);
    for (const event of this.fx.events) {
      const isDue = event.frame > before && event.frame <= playing.frame || event.frame === playing.from && frames === 0;
      if (isDue) this.appear(event);
    }
    if (playing.frame >= playing.to) {
      this.playing = null;
      playing.done();
    }
  }

  private build(node: XbfNode, textureNames: string[]): THREE.Object3D {
    const group = new THREE.Group();
    group.name = node.name;
    group.matrixAutoUpdate = false;
    group.matrix.fromArray(node.matrix as unknown as number[]);
    // The last row holds anything in some files
    const m = group.matrix.elements;
    m[3] = m[7] = m[11] = 0;
    m[15] = 1;
    const key = node.name.trim().toLowerCase();
    // Two nodes of one scene may have the same name: the first one counts
    if (!this.nodes.has(key)) this.nodes.set(key, group);
    if (node.way?.poses.length) {
      if (!this.movers.has(key)) this.movers.set(key, { object: group, poses: completed(node.way.poses) });
    }
    // '#' marks what only holds a text or its children
    if (!node.name.includes('#')) for (const mesh of this.meshes(node, textureNames)) group.add(mesh);
    for (const child of node.children) group.add(this.build(child, textureNames));
    return group;
  }

  private meshes(node: XbfNode, textureNames: string[]): THREE.Mesh[] {
    const parts = new Map<number, number[]>();
    for (let face = 0; face < node.faceCount; face++) {
      const texture = node.faces[face * 5 + 3];
      if (texture < 0 || !textureNames[texture]) continue;
      const lit = node.faces[face * 5 + 4] & SELF_LIT ? 0 : 1;
      const key = texture * 2 + lit;
      let faces = parts.get(key);
      if (!faces) parts.set(key, faces = []);
      faces.push(face);
    }
    return [...parts].map(([key, faces]) => {
      const places = new Float32Array(faces.length * 9), normals = new Float32Array(faces.length * 9), uvs = new Float32Array(faces.length * 6);
      faces.forEach((face, i) => {
        for (let corner = 0; corner < 3; corner++) {
          const vertex = node.faces[face * 5 + corner] * 6;
          places.set(node.vertices.subarray(vertex, vertex + 3), i * 9 + corner * 3);
          normals.set(node.vertices.subarray(vertex + 3, vertex + 6), i * 9 + corner * 3);
          uvs[i * 6 + corner * 2] = node.uvs[face * 6 + corner * 2];
          uvs[i * 6 + corner * 2 + 1] = node.uvs[face * 6 + corner * 2 + 1];
        }
      });
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(places, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      const name = textureNames[key >> 1];
      const isLit = (key & 1) === 1;
      this.waiting.push(loading.get(menuTexture(name))!);
      const settings: THREE.MeshBasicMaterialParameters = {
        map: menuTexture(name), transparent: true, depthWrite: isLit, toneMapped: false,
        side: isLit ? THREE.FrontSide : THREE.DoubleSide,
        // '%' and '!' add their colour to what is behind them, whatever their alpha says
        ...(/^[!%]/.test(name) ? ADDED : {}),
      };
      const material = isLit ? new THREE.MeshLambertMaterial(settings) : new THREE.MeshBasicMaterial(settings);
      this.owned.push(geometry, material);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = node.name;
      return mesh;
    });
  }

  private applyTimeline(): void {
    for (const event of this.fx.events) {
      if (event.kind === 'scroll') this.drift(event.node, event.u, event.v);
      else if (event.kind === 'emit') this.addLamp(event.node, event.emitter);
      else if (event.frame === 0) this.appear(event);
    }
  }

  private appear(event: FxEvent): void {
    if (event.kind === 'show' || event.kind === 'hide') this.show(event.kind === 'show', event.node);
  }

  private drift(name: string, u: number, v: number): void {
    this.node(name)?.children.forEach(child => {
      if (!(child instanceof THREE.Mesh)) return;
      const material = child.material as THREE.MeshBasicMaterial;
      if (!material.map) return;
      // The picture is shared, its place is not
      const texture = material.map.clone();
      const source = material.map;
      if (!source.image) this.waiting.push(loading.get(source)!.then(() => { texture.image = source.image; texture.needsUpdate = true; }));
      material.map = texture;
      this.owned.push(texture);
      this.drifts.push({ texture, u, v });
    });
  }

  private addLamp(name: string, index: number): void {
    const parent = this.node(name);
    const emitter = this.fx.emitters[index];
    if (!parent || emitter?.wait !== ONCE) return;
    const pictures = Array.from({ length: Math.max(1, emitter.pictures) }, (_, i) => menuTexture(`${emitter.texture}${i}`));
    const material = new THREE.SpriteMaterial({
      map: pictures[0], color: new THREE.Color().setRGB(emitter.color[0] / 255, emitter.color[1] / 255, emitter.color[2] / 255, THREE.SRGBColorSpace),
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    this.owned.push(material);
    const sprite = new THREE.Sprite(material);
    sprite.scale.setScalar(emitter.size * 2);
    parent.add(sprite);
    this.lamps.push({ sprite, pictures, phase: this.lamps.length * 1.7 });
  }
}

const place = new THREE.Vector3(), turn = new THREE.Quaternion(), size = new THREE.Vector3(1, 1, 1);
const nextPlace = new THREE.Vector3(), nextTurn = new THREE.Quaternion(), nextSize = new THREE.Vector3();

function setPose({ object, poses }: Mover, frame: number): void {
  let index = 0;
  while (index + 1 < poses.length && poses[index + 1].frame <= frame) index++;
  readPose(poses[index], place, turn, size);
  const next = poses[index + 1];
  if (next && frame > poses[index].frame) {
    const share = (frame - poses[index].frame) / (next.frame - poses[index].frame);
    readPose(next, nextPlace, nextTurn, nextSize);
    place.lerp(nextPlace, share);
    turn.slerp(nextTurn, share);
    size.lerp(nextSize, share);
  }
  object.matrix.compose(place, turn, size);
  object.matrixWorldNeedsUpdate = true;
}

function readPose(pose: Required<Pose>, toPlace: THREE.Vector3, toTurn: THREE.Quaternion, toSize: THREE.Vector3): void {
  toPlace.fromArray(pose.place);
  toTurn.set(-pose.turn[0], -pose.turn[1], -pose.turn[2], pose.turn[3]);
  toSize.fromArray(pose.size);
}

/** A pose tells only what changes; the rest stays as it was. */
function completed(poses: Pose[]): Required<Pose>[] {
  let before: Required<Pose> = { frame: 0, turn: [0, 0, 0, 1], size: [1, 1, 1], place: [0, 0, 0] };
  return poses.map(pose => before = { ...before, ...pose });
}
