import * as THREE from 'three';
import { textureDataOf, type ShapeMovement, type Xbf, type XbfNode } from '../../import/formats/xbf';
import { tendBlasts } from './Blasts';
import { tendChimneys } from './Chimneys';
import { readFxData, type Clip, type FxData } from './FxData';
import { fetchModelsAhead, openModel } from './OriginalFiles';
import { isLoose, PIECES_FLY, throwPiece } from './Pieces';
import { handOver, shelve, type ArrayUniform, type Shelved } from './Shelf';

/**
 * One original model, made ready to be drawn many times at once: all its parts in one geometry, all its pictures in
 * one texture array that it shares with others, and the place of every part at every frame in a data texture that the vertex shader reads.
 *
 * The first letters of a texture's name say how it is drawn: '=' pure blue is the player's colour, '!' adds light,
 * '@' is see-through by its alpha, also beside a '!' (GAME.EXE 0x54BA82), '%' shines by itself.
 */

/** Model units (left-handed, front at -z) to world units (right-handed, units drive to +z at rotation 0). */
export const MODEL_SCALE = 2 / 32;

/** Texels of the movement texture for each part and frame: three rows of the matrix, shapes, picture, joint; one more for a gun that stands on a turret. */
const TEXELS_PER_PART = 6;
export const DATA_WIDTH = 1024;

export const FLAG_HOUSE = 1;
export const FLAG_SELF_LIT = 2;
/** It adds its light and covers by its alpha as well, as the makers painted the bird of the Hawk Strike. */
export const FLAG_COVERS = 4;
/** A pad that slides out of the refinery: it has a time of its own. */
export const FLAG_PAD = 8;
export const FLAG_PAD_2 = 16;
/** The larva that sits on a vehicle, seen only when one does. */
export const FLAG_LARVA = 32;

/** How a part turns with a gun. */
export enum Turn { None, First, Second, SecondOnFirst }
/** The frames in which the pads of a refinery slide out. */
export const PADS_IN = 100, PADS_OUT = 110;

export interface ModelNode {
  name: string;
  source: XbfNode;
  parent: number;
  /** Place in the movement texture, or -1 if nothing of it is drawn. */
  part: number;
  /** The nearest joint of a turret above, or this one, or -1. What hangs below it turns with it. */
  joint: number;
  turn: Turn;
  /** FLAG_PAD, FLAG_PAD_2 or FLAG_LARVA */
  flags: number;
}

type Blend = 'solid' | 'clear' | 'glow';

export class OriginalModel {
  readonly fx: FxData;
  readonly nodes: ModelNode[] = [];
  readonly geometry = new THREE.BufferGeometry();
  /** Index ranges of the geometry, by the way they are drawn. */
  readonly ranges: Record<Blend, { start: number; count: number }>;
  /** Triangles that throw a shadow come first among the solid ones. */
  shadowCount = 0;
  /** With those of other models. */
  pictures!: ArrayUniform;
  readonly movement: THREE.DataTexture;
  readonly shapes: THREE.DataTexture | null;
  readonly partCount: number;
  /** Of each part and frame in the movement texture */
  readonly texels: number;
  readonly hasPads: boolean;
  readonly frameCount: number;
  /** The frames behind those of the file, in which its loose parts fly off: they begin here, and the rest of the model is as at `from` and after. */
  private readonly burst: { start: number; from: number; length: number } | null = null;
  /** In model units, of the first frame. */
  readonly box = new THREE.Box3();
  /** The makers' own hull for picking, or the box. */
  readonly hull: { positions: Float32Array; faces: Int32Array } | null = null;
  private readonly clips = new Map<string, Clip>();
  private readonly byName = new Map<string, number>();
  /** Its pictures in the order in which it names them, and where they lie in the common array. */
  private readonly layers = new Map<string, number>();
  private shelf: readonly number[] | null = null;
  private readonly places = new Map<number, Float32Array>();
  private eventStarts: Uint16Array | null = null;

  constructor(readonly name: string, xbf: Xbf, textures: string[], frames = Infinity) {
    this.fx = readFxData(xbf.extra);
    tendChimneys(this.fx);
    tendBlasts(this.fx);
    for (const clip of this.fx.clips) if (!this.clips.has(clip.name)) this.clips.set(clip.name, clip);
    // What has come up stays up, also where the makers gave that no name: the worm with its rider
    const up = this.clips.get('Deploy Gun');
    if (up && !this.clips.has('Deploy Gun Hold')) this.clips.set('Deploy Gun Hold', { name: 'Deploy Gun Hold', start: up.end, end: up.end });

    let last = 0;
    const list = (node: XbfNode, parent: number): void => {
      const index = this.nodes.length;
      const above = this.nodes[parent];
      const made: ModelNode = { name: node.name, source: node, parent, part: -1, joint: above?.joint ?? -1, turn: above?.turn ?? Turn.None, flags: (above?.flags ?? 0) | flagOf(node.name) };
      if (node.name.startsWith('::1') && made.turn === Turn.First) { made.joint = index; made.turn = Turn.SecondOnFirst; }
      else if (node.name.startsWith('::') && made.turn === Turn.None) { made.joint = index; made.turn = node.name.startsWith('::1') ? Turn.Second : Turn.First; }
      this.nodes.push(made);
      if (!this.byName.has(node.name)) this.byName.set(node.name, index);
      last = Math.max(last, node.way?.frameCount ?? 0, node.shape?.frameCount ? node.shape.frameCount - 1 : 0);
      for (const child of node.children) list(child, index);
    };
    for (const node of xbf.nodes) list(node, -1);
    for (const clip of this.fx.clips) if (clip.end < 100000) last = Math.max(last, clip.end);
    for (const event of this.fx.events) last = Math.max(last, event.frame);
    const own = Math.min(last + 1, frames);
    if (this.nodes.some(node => isLoose(node.name) && node.source.faceCount)) this.burst = this.addBurst(own);
    this.frameCount = own + (this.burst ? Math.max(PIECES_FLY, this.burst.length) : 0);

    const drawn = this.nodes.filter(node => isDrawn(node.source, textures));
    drawn.forEach((node, part) => { node.part = part; });
    this.partCount = drawn.length;
    this.texels = drawn.some(node => node.turn === Turn.SecondOnFirst) ? TEXELS_PER_PART + 1 : TEXELS_PER_PART;
    this.hasPads = drawn.some(node => node.flags & (FLAG_PAD | FLAG_PAD_2));

    // Pictures: those on the faces, then those that the timeline puts in their place.
    const layer = (name: string): number => {
      const key = name.toLowerCase();
      let index = this.layers.get(key);
      if (index === undefined) this.layers.set(key, index = this.layers.size);
      return index;
    };
    for (const node of drawn) for (let i = 0; i < node.source.faceCount; i++) {
      const texture = textures[node.source.faces[i * 5 + 3]];
      if (texture) layer(texture);
    }
    for (const event of this.fx.events) if (event.kind === 'texture') layer(event.texture);

    const positions: number[] = [], normals: number[] = [], uvs: number[] = [], parts: number[] = [];
    const indices: Record<Blend | 'quiet', number[]> = { solid: [], quiet: [], clear: [], glow: [] };
    const shapes: number[] = [];
    const shapeStart = new Map<ModelNode, number>();
    for (const node of drawn) {
      const { vertices, faces, uvs: corners, faceCount, shape } = node.source;
      if (shape) {
        shapeStart.set(node, shapes.length / 4);
        for (const number of shape.shapes) shapes.push(number);
      }
      const known = new Map<string, number>();
      for (let i = 0; i < faceCount; i++) {
        const texture = textures[faces[i * 5 + 3]];
        if (!texture) continue;
        const index = layer(texture);
        const flags = (texture.includes('=') ? FLAG_HOUSE : 0) | (/^[^a-z0-9]*[%!]/i.test(texture) ? FLAG_SELF_LIT : 0) | (isGhost(texture) ? FLAG_SELF_LIT | FLAG_COVERS : 0) | node.flags;
        const triangle: number[] = [];
        for (let j = 0; j < 3; j++) {
          const vertex = faces[i * 5 + j];
          // v runs down from the upper edge of the picture, as in Direct3D
          const u = corners[i * 6 + j * 2], v = corners[i * 6 + j * 2 + 1];
          const key = `${vertex} ${u} ${v} ${index}`;
          let at = known.get(key);
          if (at === undefined) {
            known.set(key, at = positions.length / 3);
            for (let k = 0; k < 3; k++) { positions.push(vertices[vertex * 6 + k]); normals.push(vertices[vertex * 6 + 3 + k]); }
            uvs.push(u, v);
            parts.push(node.part, index, vertex, flags);
          }
          triangle.push(at);
        }
        const blend = blendOf(texture);
        const quiet = blend === 'solid' && (node.name.startsWith('?') || (node.flags & FLAG_LARVA) !== 0);
        // Direct3D's front faces run clockwise on the screen, ours counter-clockwise.
        indices[quiet ? 'quiet' : blend].push(triangle[0], triangle[2], triangle[1]);
      }
    }
    const all = [...indices.solid, ...indices.quiet, ...indices.clear, ...indices.glow];
    this.shadowCount = indices.solid.length;
    const solid = indices.solid.length + indices.quiet.length;
    this.ranges = {
      solid: { start: 0, count: solid },
      clear: { start: solid, count: indices.clear.length },
      glow: { start: solid + indices.clear.length, count: indices.glow.length },
    };
    const g = this.geometry;
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute('part', new THREE.Float32BufferAttribute(parts, 4));
    g.setIndex(all);

    this.shapes = shapes.length ? shapeTexture(shapes) : null;
    this.movement = new THREE.DataTexture(null, DATA_WIDTH, 1, THREE.RGBAFormat, THREE.FloatType);
    this.rebake = () => this.bake(drawn, shapeStart);
    this.rebake();
    this.measure(drawn, positions, parts);
    this.hull = this.findHull();
  }

  /** The first event of the timeline at this frame or later. */
  firstEvent(frame: number): number {
    if (!this.eventStarts) {
      const { events } = this.fx;
      this.eventStarts = new Uint16Array(this.frameCount + 1);
      for (let f = 0, i = 0; f <= this.frameCount; f++) { while (i < events.length && events[i].frame < f) i++; this.eventStarts[f] = i; }
    }
    return this.eventStarts[Math.min(frame, this.frameCount)];
  }

  get textureNames(): string[] { return [...this.layers.keys()]; }

  clip(...names: string[]): Clip | null {
    for (const name of names) {
      const clip = this.clips.get(name);
      if (clip) return clip;
    }
    return null;
  }

  node(name: string): number { return this.byName.get(name) ?? -1; }

  /** The joint of the turret on which this node's own one stands, or -1. */
  baseOf(node: ModelNode): number { return node.turn === Turn.SecondOnFirst ? this.nodes[this.nodes[node.joint].parent].joint : -1; }

  /** Nodes whose name holds this mark, e.g. '>>0' for the first muzzle. */
  marked(mark: string): number[] {
    return this.nodes.flatMap((node, index) => node.name.includes(mark) ? [index] : []);
  }

  /** Where a node is at a frame, in model units. Kept, because lamps and smoke ask for it all the time. */
  nodeMatrix(index: number, frame: number, out: THREE.Matrix4): THREE.Matrix4 {
    let kept = this.places.get(index);
    if (!kept) this.places.set(index, kept = new Float32Array(this.frameCount * 16));
    const at = Math.min(frame, this.frameCount - 1) * 16;
    if (kept[at + 15] === 0) this.findNode(index, frame, out).toArray(kept, at);
    return out.fromArray(kept, at);
  }

  /** Only where its middle is. */
  nodeSpot(index: number, frame: number, out: THREE.Vector3): THREE.Vector3 {
    const kept = this.places.get(index), at = Math.min(frame, this.frameCount - 1) * 16;
    if (!kept || kept[at + 15] === 0) return out.setFromMatrixPosition(this.nodeMatrix(index, frame, tmpSpot));
    return out.set(kept[at + 12], kept[at + 13], kept[at + 14]);
  }

  /** The movement for blowing up moves behind all others, where there is room for the flight of the pieces. */
  private addBurst(start: number): { start: number; from: number; length: number } {
    const old = this.clips.get('Explode'), from = old?.start ?? 0, length = old ? old.end - old.start + 1 : 1;
    this.clips.set('Explode', { name: 'Explode', start, end: start + Math.max(PIECES_FLY, length) - 1 });
    if (old) for (const event of this.fx.events.filter(({ frame }) => frame >= old.start && frame <= old.end)) this.fx.events.push({ ...event, frame: event.frame - from + start });
    return { start, from, length };
  }

  /** The frame of the file that is shown. */
  private inFile(frame: number): number {
    const { burst } = this;
    return burst && frame >= burst.start ? burst.from + Math.min(frame - burst.start, burst.length - 1) : frame;
  }

  private findNode(index: number, at: number, out: THREE.Matrix4): THREE.Matrix4 {
    const frame = this.inFile(at);
    localMatrix(this.nodes[index].source, frame, out);
    for (let up = this.nodes[index].parent; up >= 0; up = this.nodes[up].parent) {
      out.premultiply(localMatrix(this.nodes[up].source, frame, tmpUp));
    }
    return out;
  }

  /** Puts the numbers of its pictures in the common array in the place of its own. Then it can be drawn. */
  wear({ pictures, layers }: Shelved): void {
    this.pictures = pictures;
    const part = this.geometry.getAttribute('part');
    for (let i = 0; i < part.count; i++) part.setY(i, layers[part.getY(i)]);
    const data = this.movement.image.data as unknown as Float32Array;
    for (let at = 16; at < data.length; at += this.texels * 4) if (data[at] >= 0) data[at] = layers[data[at]];
    this.shelf = layers;
    // What only the geometry was made from
    for (const { source } of this.nodes) {
      source.vertices = source.uvs = new Float32Array();
      source.faces = new Int32Array();
      if (source.shape) source.shape.shapes = new Int16Array();
    }
    // The graphics card has it from then on
    handOver(this.movement);
  }

  /** The movement once more for the graphics card, when that has forgotten it. */
  readonly rebake: () => void;

  private bake(drawn: ModelNode[], shapeStart: Map<ModelNode, number>): void {
    const texels = Math.max(1, this.frameCount * drawn.length * this.texels);
    const data = new Float32Array(DATA_WIDTH * Math.ceil(texels / DATA_WIDTH) * 4);
    const matrices = this.nodes.map(() => new THREE.Matrix4());
    const places = drawn.map(node => this.nodes.indexOf(node));
    const local = new THREE.Matrix4();
    const state = drawn.map(() => ({ visible: 1, layer: -1, u: 0, v: 0, uStep: 0, vStep: 0 }));
    const events = new Map<number, FxData['events']>();
    for (const event of this.fx.events) {
      const list = events.get(event.frame);
      if (list) list.push(event); else events.set(event.frame, [event]);
    }
    // A death ends the unit: what it hides or blows up is whole again in the movements that stand behind it in the file.
    const deaths = this.fx.clips.some(clip => !DEATH.test(clip.name)) ? this.fx.clips.filter(clip => DEATH.test(clip.name)) : [];
    const isDeath = (frame: number): boolean => frame >= (this.burst?.start ?? Infinity) || deaths.some(clip => frame >= clip.start && frame <= clip.end);
    let alive = state;
    const copy = (from: typeof state): void => from.forEach((each, part) => Object.assign(state[part], each));

    // Parts that the timeline shows later are hidden before.
    for (const event of [...this.fx.events].reverse()) {
      if (event.kind !== 'show' && event.kind !== 'hide' || isDeath(event.frame)) continue;
      const part = this.nodes[this.node(event.node)]?.part ?? -1;
      if (part >= 0) state[part].visible = event.kind === 'show' ? 0 : 1;
    }

    let at = 0;
    for (let frame = 0; frame < (this.burst?.start ?? this.frameCount); frame++) {
      if (isDeath(frame)) {
        if (alive === state) alive = state.map(each => ({ ...each }));
        else if (deaths.some(clip => clip.start === frame)) copy(alive);
      } else if (alive !== state) { copy(alive); alive = state; }
      for (const event of events.get(frame) ?? []) {
        if (!('node' in event)) continue;
        const part = this.nodes[this.node(event.node)]?.part ?? -1;
        if (part < 0) continue;
        const s = state[part];
        if (event.kind === 'show') s.visible = 1;
        else if (event.kind === 'hide') s.visible = 0;
        else if (event.kind === 'texture') s.layer = this.layers.get(event.texture.toLowerCase()) ?? -1;
        else if (event.kind === 'scroll') { s.uStep = event.u; s.vStep = event.v; }
        else if (event.kind === 'scrollStop') { s.uStep = 0; s.vStep = 0; }
      }
      this.nodes.forEach((node, index) => {
        localMatrix(node.source, frame, local);
        if (node.parent < 0) matrices[index].copy(local);
        else matrices[index].multiplyMatrices(matrices[node.parent], local);
      });
      for (let i = 0; i < drawn.length; i++) {
        const node = drawn[i], m = matrices[places[i]].elements;
        const s = state[node.part];
        for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) data[at++] = m[column * 4 + row];
        const shape = node.source.shape;
        const start = shapeStart.get(node);
        if (shape && start !== undefined) {
          const { before, after, share } = shapesAt(shape, frame);
          data[at++] = start + before * shape.vertexCount;
          data[at++] = start + after * shape.vertexCount;
          data[at++] = share;
          // The sign tells the shader that there are shapes, the size how to read them.
          data[at++] = s.visible ? 1 + 1 / 2 ** shape.scale : 0;
        } else {
          data[at++] = -1; data[at++] = -1; data[at++] = 0; data[at++] = s.visible;
        }
        data[at++] = s.layer < 0 ? -1 : this.shelf?.[s.layer] ?? s.layer; data[at++] = s.u % 1; data[at++] = s.v % 1;
        s.u += s.uStep; s.v += s.vStep;
        data[at++] = node.turn;
        for (const joint of this.texels > TEXELS_PER_PART ? [node.joint, this.baseOf(node)] : [node.joint]) {
          const j = joint >= 0 ? matrices[joint].elements : null;
          data[at++] = j ? j[12] : 0; data[at++] = j ? j[13] : 0; data[at++] = j ? j[14] : 0; data[at++] = 0;
        }
      }
    }
    if (this.burst) this.blowUp(drawn, data, this.burst);
    this.movement.image = { data: data as unknown as Uint8ClampedArray, width: DATA_WIDTH, height: data.length / 4 / DATA_WIDTH };
    this.movement.source.dataReady = true;
    this.movement.needsUpdate = true;
  }

  /** Each frame of the flight is one of the file, with the loose parts where they have flown by then. */
  private blowUp(drawn: ModelNode[], data: Float32Array, { start, length }: { start: number; length: number }): void {
    const partSize = this.texels * 4, frameSize = drawn.length * partSize, rest = new THREE.Matrix4(), middle = new THREE.Vector3(), spot = new THREE.Matrix4();
    const middles = this.middles ??= drawn.map(({ source: { vertices } }) => {
      const box = new THREE.Box3();
      for (let i = 0; i < vertices.length; i += 6) box.expandByPoint(middle.fromArray(vertices, i));
      return box.getCenter(new THREE.Vector3());
    });
    const flights = drawn.map((node, part) => isLoose(node.name) ? throwPiece(Math.max(0, middle.copy(middles[part]).applyMatrix4(this.findNode(this.nodes.indexOf(node), start, rest)).y)) : null);
    for (let frame = start; frame < this.frameCount; frame++) {
      const age = frame - start;
      data.copyWithin(frame * frameSize, this.inFile(frame) * frameSize, (this.inFile(frame) + 1) * frameSize);
      flights.forEach((flight, part) => {
        const at = frame * frameSize + part * partSize, VISIBLE = at + 15;
        if (age >= (flight ? flight.life : length)) { data[VISIBLE] = 0; return; }
        if (!flight) return;
        const way = flight.ways[age];
        this.findNode(this.nodes.indexOf(drawn[part]), start, rest);
        middle.copy(middles[part]).applyMatrix4(rest);
        rest.premultiply(spot.makeTranslation(-middle.x, -middle.y, -middle.z)).premultiply(flight.turns[age]).premultiply(spot.makeTranslation(middle.x + way.x, middle.y + way.y, middle.z + way.z));
        const m = rest.elements;
        for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) data[at + row * 4 + column] = m[column * 4 + row];
      });
    }
  }
  /** Of each part, in its own room; kept, because the shapes are given away once the graphics card has them */
  private middles: THREE.Vector3[] | null = null;

  private measure(drawn: ModelNode[], positions: number[], parts: number[]): void {
    const matrices = drawn.map(node => this.findNode(this.nodes.indexOf(node), this.clip('Stationary', 'Idle 0')?.start ?? 0, new THREE.Matrix4()));
    const point = new THREE.Vector3();
    for (let i = 0; i < positions.length / 3; i++) {
      const node = drawn[parts[i * 4]];
      if (node.name.startsWith('?') || node.flags & FLAG_LARVA) continue;
      this.box.expandByPoint(point.fromArray(positions, i * 3).applyMatrix4(matrices[node.part]));
    }
    if (this.box.isEmpty()) this.box.set(new THREE.Vector3(-16, 0, -16), new THREE.Vector3(16, 16, 16));
  }

  /** How high it is over this spot of its ground, as it stands there at first; model units. */
  roofAt(x: number, z: number): number {
    const { position, part } = this.geometry.attributes, index = this.geometry.getIndex()!, frame = this.clip('Stationary', 'Idle 0')?.start ?? 0;
    const places = this.nodes.flatMap((node, i) => node.part >= 0 ? [this.findNode(i, frame, new THREE.Matrix4())] : []);
    const ray = new THREE.Ray(new THREE.Vector3(x, 1e4, z), new THREE.Vector3(0, -1, 0)), corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const, hit = new THREE.Vector3();
    let roof = 0;
    for (let i = 0; i < this.shadowCount; i += 3) {
      corners.forEach((corner, k) => { const at = index.getX(i + k); corner.fromBufferAttribute(position, at).applyMatrix4(places[part.getX(at)]); });
      if (ray.intersectTriangle(...corners, false, hit)) roof = Math.max(roof, hit.y);
    }
    return roof;
  }

  private findHull(): OriginalModel['hull'] {
    const index = this.nodes.findIndex(node => node.name.startsWith('SLCT'));
    if (index < 0) return null;
    const { vertices, faces, faceCount } = this.nodes[index].source;
    const matrix = this.findNode(index, this.clip('Stationary', 'Idle 0')?.start ?? 0, new THREE.Matrix4());
    const positions = new Float32Array(vertices.length / 2);
    const point = new THREE.Vector3();
    for (let i = 0; i < vertices.length / 6; i++) point.fromArray(vertices, i * 6).applyMatrix4(matrix).toArray(positions, i * 3);
    const triangles = new Int32Array(faceCount * 3);
    for (let i = 0; i < faceCount; i++) for (let j = 0; j < 3; j++) triangles[i * 3 + j] = faces[i * 5 + j];
    return { positions, faces: triangles };
  }
}

const tmpUp = new THREE.Matrix4();
const tmpSpot = new THREE.Matrix4();

/** Movements after which nothing of the unit is left. */
const DEATH = /^(Shot|Burnt|Blow Up|Run Over|Gassed|Explode|Deployed Death)/;

/** The two shapes round a frame and how far it is from the first to the second. */
function shapesAt({ frames, keys }: ShapeMovement, frame: number): { before: number; after: number; share: number } {
  if (frames) {
    let a = Math.min(frame, frames.length - 1), b = a;
    while (a > 0 && frames[a] < 0) a--;
    while (b < frames.length - 1 && frames[b] < 0) b++;
    const before = Math.max(0, frames[a]), after = frames[b] < 0 ? before : frames[b];
    return { before, after, share: b > a ? (frame - a) / (b - a) : 0 };
  }
  let after = 0;
  while (after < keys.length - 1 && keys[after] < frame) after++;
  const before = keys[after] > frame && after > 0 ? after - 1 : after;
  const span = keys[after] - keys[before];
  return { before, after, share: span > 0 ? (frame - keys[before]) / span : 0 };
}

function localMatrix(node: XbfNode, frame: number, out: THREE.Matrix4): THREE.Matrix4 {
  const way = node.way;
  if (!way || !way.matrixCount) return out.fromArray(node.matrix as unknown as number[]);
  const { matrices, matrixSize, matrixCount, frames } = way;
  const which = Math.min(frames ? frames[Math.min(frame, frames.length - 1)] : frame, matrixCount - 1);
  if (matrixSize === 16) return out.fromArray(matrices, which * 16);
  const at = which * 12;
  const e = out.elements;
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 3; row++) e[column * 4 + row] = matrices[at + column * 3 + row];
    e[column * 4 + 3] = column === 3 ? 1 : 0;
  }
  return out;
}

/** '#' marks helpers: places for smoke and lamps. Only birds on strings are both helper and picture. */
function isDrawn(node: XbfNode, textures: string[]): boolean {
  if (!node.faceCount || node.name.startsWith('SLCT') || (node.name.includes('{') && !flagOf(node.name))) return false;
  // Two of the five bolts of each worm sign have lost their shape in the original's file. No whole model reaches 3000
  if (node.vertices.some(number => !(Math.abs(number) < 1e4))) return false;
  // Storm.ts has a softer skin for the whirlwind.
  if (/^\?(tornado|skirt02)$/.test(node.name) && textures.some(texture => texture.startsWith('@Tornado'))) return false;
  let hasTexture = false, isSprite = false;
  for (let i = 0; i < node.faceCount; i++) {
    const texture = textures[node.faces[i * 5 + 3]];
    if (texture) { hasTexture = true; if (texture.startsWith('@')) isSprite = true; }
  }
  return hasTexture && (!node.name.includes('#') || isSprite);
}

/** The eagle of the Hawk Strike and its beams are made of light, but their pictures carry no mark. */
const isGhost = (texture: string): boolean => texture.toLowerCase().startsWith('eagle');

function blendOf(texture: string): Blend {
  const marks = /^[^a-z0-9]*/i.exec(texture)![0];
  if (isGhost(texture)) return 'glow';
  return marks.includes('@') ? 'clear' : marks.includes('!') ? 'glow' : 'solid';
}

function shapeTexture(numbers: number[]): THREE.DataTexture {
  const data = new Int16Array(DATA_WIDTH * Math.ceil(numbers.length / 4 / DATA_WIDTH) * 4);
  data.set(numbers);
  const texture = new THREE.DataTexture(data, DATA_WIDTH, data.length / 4 / DATA_WIDTH, THREE.RGBAIntegerFormat, THREE.ShortType);
  texture.internalFormat = 'RGBA16I';
  texture.needsUpdate = true;
  return texture;
}

function flagOf(name: string): number {
  return name.includes('{LEECH}') ? FLAG_LARVA : name.startsWith('~~3SmallPad') ? FLAG_PAD : name.startsWith('~~4SmallPad') ? FLAG_PAD_2 : 0;
}

const TEXTURE_BREAK = /\x00\x00|\x00\x02/;
const models = new Map<string, Promise<OriginalModel | null>>();

/** After the browser has lost the graphics card and got it back. */
export async function refillModels(): Promise<void> {
  for (const model of await Promise.all(models.values())) model?.rebake();
}

function textureNames(data: Uint8Array): string[] {
  let text = '';
  for (const byte of data) text += String.fromCharCode(byte);
  return text.split(TEXTURE_BREAK).map(name => name.replace(/[\x00-\x1f]/g, '')).filter(Boolean);
}

const keyOf = (files: readonly string[]): string => files.join('|').toLowerCase();

/** These will be asked for soon, each by its files as loadModel has them. */
export const expectModels = (wanted: readonly (readonly string[])[]): Promise<void> =>
  fetchModelsAhead(wanted.filter(files => !models.has(keyOf(files))), file => textureNames(textureDataOf(file)));

/** The first of these files that exists, ready to be drawn. The same names give the same model. */
export function loadModel(...files: string[]): Promise<OriginalModel | null> {
  const key = keyOf(files);
  let model = models.get(key);
  if (!model) {
    model = openModel(...files).then(async xbf => {
      if (!xbf) return null;
      const made = new OriginalModel(files[0], xbf, textureNames(xbf.textureData));
      made.wear(await shelve(made.textureNames));
      return made;
    });
    // If the files could not be reached just now, the next who asks tries again
    model.catch(() => models.delete(key));
    models.set(key, model);
  }
  return model;
}
