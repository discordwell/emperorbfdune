import * as THREE from 'three';
import { textureDataOf, type ShapeMovement, type Xbf, type XbfNode } from '../../import/formats/xbf';
import { tendBlasts } from './Blasts';
import { tendChimneys } from './Chimneys';
import { readFxData, type Clip, type FxData } from './FxData';
import { fetchModelsAhead, openModel } from './OriginalFiles';
import type { CornerLists, FinerForms, PlainForm } from './Finer';
import { askFiner } from '../finerAsked';
import type { LargerUniforms } from './Larger';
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

/** Texels of the movement texture for each part and frame: three rows of the matrix, shapes, picture, joint with the flags of the part; one more for a gun that stands on a turret. */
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
/** It adds its light. */
export const FLAG_GLOWS = 64;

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
/**
 * How the triangles of a model lie in its index, one kind after the other, so that each way to draw takes one piece of them: without
 * holes those that throw no shadow and those that do, with holes the other way round; what is see-through; what glows, and of that what is
 * seldom seen, as the flash of a gun; and the larva, which is see-through and seldom there.
 */
const KINDS = ['quiet', 'whole', 'holed', 'holedQuiet', 'clear', 'glow', 'flash', 'larva'] as const;
type Kind = typeof KINDS[number];
export interface Range { start: number; count: number }
/** Solid, solid without a shadow, see-through, glowing; three corners of each triangle. */
type Lists = Record<Blend | 'quiet', readonly number[]>;
/** The triangles of one form of the model in order, and which of them are of each kind. */
export interface Form { index: Uint32Array; ranges: Readonly<Record<Kind, Range>> }
/** All triangles of the kinds from one to another. */
export const rangeIn = ({ ranges }: Form, from: Kind, to: Kind = from): Range => ({ start: ranges[from].start, count: ranges[to].start + ranges[to].count - ranges[from].start });
/** What glows in less than this share of all frames is a flash. */
const SELDOM = 0.5;

export class OriginalModel {
  readonly fx: FxData;
  readonly nodes: ModelNode[] = [];
  readonly geometry = new THREE.BufferGeometry();
  /** As it is in its file, and drawn in the original look: the index of the geometry. Known when it wears its pictures. */
  plain!: Form;
  /** For the better looks, when somebody has asked for it and it has come (`refine`): see Finer.ts. `corners` follow those of the geometry. */
  finer: { corners: CornerLists; round: Form; rich: Form } | null = null;
  /** In these frames something is seen of what flashes. */
  flashes: Uint8Array | null = null;
  /** With those of other models. */
  pictures!: ArrayUniform;
  /** The same pictures larger, as far as they have come. */
  larger!: LargerUniforms;
  readonly movement: THREE.DataTexture;
  shapes: THREE.DataTexture | null;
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
  /** Three corners of each, until they are in order */
  private readonly triangles: Lists;
  /** Layers of the common array whose pictures have holes, parts that may get such a picture, and parts that flash */
  private holes: { layers: ReadonlySet<number>; parts: ReadonlySet<number>; flashing: ReadonlySet<number> } | null = null;
  private readonly drawn: readonly ModelNode[];
  /** Parts that bend and are solid all over: soldiers and worms */
  private readonly bodies: readonly ModelNode[];
  /** Where the shapes of a part begin in their texture, and how many places each has. */
  private readonly rows = new Map<ModelNode, { start: number; stride: number }>();
  private shapeCount = 0;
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

    const drawn = this.drawn = this.nodes.filter(node => isDrawn(node.source, textures));
    this.bodies = drawn.filter(({ source }) => source.shape && isBody(source, textures));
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

    // At most three for each triangle: corners that are alike are one
    const most = drawn.reduce((sum, { source }) => sum + source.faceCount * 3, 0);
    const places = new Float32Array(most * 3), directions = new Float32Array(most * 3), onPicture = new Float32Array(most * 2), about = new Float32Array(most * 4);
    /** The corner before with the same point of the file, or -1 */
    const alike = new Int32Array(most);
    let corners = 0;
    const indices: Record<Blend | 'quiet', number[]> = { solid: [], quiet: [], clear: [], glow: [] };
    const looks = textures.map(texture => texture && {
      layer: this.layers.get(texture.toLowerCase())!, blend: blendOf(texture),
      flags: (texture.includes('=') ? FLAG_HOUSE : 0) | (/^[^a-z0-9]*[%!]/i.test(texture) ? FLAG_SELF_LIT : 0) | (isGhost(texture) ? FLAG_SELF_LIT | FLAG_COVERS : 0),
    });
    const shapes: Int16Array[] = [];
    for (const node of drawn) {
      const { vertices, faces, uvs, faceCount, shape } = node.source;
      if (shape) {
        this.rows.set(node, { start: this.shapeCount, stride: shape.vertexCount });
        shapes.push(shape.shapes);
        this.shapeCount += shape.shapes.length / 4;
      }
      const last = new Int32Array(vertices.length / 6).fill(-1), isQuiet = node.name.startsWith('?') || (node.flags & FLAG_LARVA) !== 0;
      for (let i = 0; i < faceCount; i++) {
        const look = looks[faces[i * 5 + 3]];
        if (!look) continue;
        const triangle = [0, 0, 0];
        for (let j = 0; j < 3; j++) {
          const vertex = faces[i * 5 + j];
          // v runs down from the upper edge of the picture, as in Direct3D
          const u = uvs[i * 6 + j * 2], v = uvs[i * 6 + j * 2 + 1];
          let at = last[vertex];
          while (at >= 0 && !(isSame(onPicture[at * 2], u) && isSame(onPicture[at * 2 + 1], v) && about[at * 4 + 1] === look.layer)) at = alike[at];
          if (at < 0) {
            at = corners++;
            alike[at] = last[vertex];
            last[vertex] = at;
            for (let k = 0; k < 3; k++) { places[at * 3 + k] = vertices[vertex * 6 + k]; directions[at * 3 + k] = vertices[vertex * 6 + 3 + k]; }
            onPicture[at * 2] = u;
            onPicture[at * 2 + 1] = v;
            about[at * 4] = node.part;
            about[at * 4 + 1] = look.layer;
            about[at * 4 + 2] = vertex;
            about[at * 4 + 3] = look.flags | node.flags | (look.blend === 'glow' ? FLAG_GLOWS : 0);
          }
          triangle[j] = at;
        }
        // Direct3D's front faces run clockwise on the screen, ours counter-clockwise.
        indices[look.blend === 'solid' && isQuiet ? 'quiet' : look.blend].push(triangle[0], triangle[2], triangle[1]);
      }
    }
    const positions = places.slice(0, corners * 3), parts = about.slice(0, corners * 4);
    this.triangles = indices;
    const g = this.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(directions.slice(0, corners * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(onPicture.slice(0, corners * 2), 2));
    g.setAttribute('part', new THREE.BufferAttribute(parts, 4));

    this.shapes = shapes.length ? shapeTexture(shapes, this.shapeCount) : null;
    this.movement = new THREE.DataTexture(null, DATA_WIDTH, 1, THREE.RGBAFormat, THREE.FloatType);
    this.rebake();
    this.measure(this.box, this.clip('Stationary', 'Idle 0')?.start ?? 0);
    if (this.box.isEmpty()) this.box.set(new THREE.Vector3(-16, 0, -16), new THREE.Vector3(16, 16, 16));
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
  marked(mark: string): readonly number[] {
    let found = this.marks.get(mark);
    if (!found) this.marks.set(mark, found = this.nodes.flatMap((node, index) => node.name.includes(mark) ? [index] : []));
    return found;
  }
  /** Every shot asks for its muzzle. */
  private readonly marks = new Map<string, readonly number[]>();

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

  /** Puts triangles in order, see KINDS. `numbers`: what `part` has of each corner. */
  private sort({ solid, quiet, clear, glow }: Lists, numbers: (corner: number, which: number) => number): Form {
    const { layers, parts, flashing } = this.holes!;
    const isHoled = (corner: number): boolean => layers.has(numbers(corner, 1)) || parts.has(numbers(corner, 0));
    const pick = (corners: readonly number[], isWanted: (corner: number) => boolean): number[] => corners.filter((_, i) => isWanted(corners[i - i % 3]));
    const isLarva = (corner: number): boolean => (numbers(corner, 3) & FLAG_LARVA) !== 0, isFlash = (corner: number): boolean => flashing.has(numbers(corner, 0));
    const sorted: Record<Kind, number[]> = {
      quiet: pick(quiet, corner => !isHoled(corner)), whole: pick(solid, corner => !isHoled(corner)), holed: pick(solid, isHoled), holedQuiet: pick(quiet, isHoled),
      clear: pick(clear, corner => !isLarva(corner)), larva: pick(clear, isLarva), glow: pick(glow, corner => !isFlash(corner)), flash: pick(glow, isFlash),
    };
    let start = 0;
    const ranges = Object.fromEntries(KINDS.map(kind => { const count = sorted[kind].length; start += count; return [kind, { start: start - count, count }]; })) as Record<Kind, Range>;
    return { index: Uint32Array.from(KINDS.flatMap(kind => sorted[kind])), ranges };
  }

  /** Which of these parts are seldom seen, and in which frames one of them is. */
  private findFlashes(glowing: ReadonlySet<number>): Set<number> {
    const data = this.movement.image.data as unknown as Float32Array, seen = (frame: number, part: number): boolean => data[(frame * this.partCount + part) * this.texels * 4 + 15] > 0;
    const seldom = new Set<number>();
    for (const part of glowing) {
      let count = 0;
      for (let frame = 0; frame < this.frameCount; frame++) if (seen(frame, part)) count++;
      if (count < this.frameCount * SELDOM) seldom.add(part);
    }
    if (seldom.size) this.flashes = Uint8Array.from({ length: this.frameCount }, (_, frame) => [...seldom].some(part => seen(frame, part)) ? 1 : 0);
    return seldom;
  }

  /** Puts the numbers of its pictures in the common array in the place of its own. Then it can be drawn. */
  wear({ pictures, layers, holes, larger }: Shelved): void {
    this.pictures = pictures;
    this.larger = larger;
    const part = this.geometry.getAttribute('part');
    for (let i = 0; i < part.count; i++) part.setY(i, layers[part.getY(i)]);
    // A part whose picture changes may get one with holes
    const holed = new Set<number>();
    for (const event of this.fx.events) if (event.kind === 'texture' && holes[this.layers.get(event.texture.toLowerCase())!]) holed.add(this.nodes[this.node(event.node)]?.part ?? -1);
    this.holes = { layers: new Set(layers.filter((_, i) => holes[i])), parts: holed, flashing: this.findFlashes(new Set(this.triangles.glow.map(corner => part.getX(corner)))) };
    this.plain = this.sort(this.triangles, (corner, which) => part.array[corner * 4 + which]);
    this.geometry.setIndex(new THREE.BufferAttribute(this.plain.index, 1));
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

  private refining: Promise<void> | null = null;

  /** Has the finer forms made, once: `finer` is there when they have come. Where that cannot be done it stays as it is. */
  refine(): Promise<void> {
    return this.refining ??= askFiner('forms', this.plainForm()).then(forms => { if (forms) this.takeFiner(forms); });
  }

  /** What the finer forms are made from. */
  plainForm(): PlainForm {
    const { position, normal, uv, part } = this.geometry.attributes, { solid, quiet, clear, glow } = this.triangles, { drawn } = this, whole = this.wholeFrame();
    const size = this.measure(new THREE.Box3(), whole).getSize(new THREE.Vector3()), stands = new Float64Array(drawn.length * 16);
    drawn.forEach((node, i) => this.findNode(this.nodes.indexOf(node), whole, tmpSpot).toArray(stands as unknown as number[], i * 16));
    const shapes = this.shapes?.image.data as unknown as Int16Array | undefined;
    return {
      corners: { position: position.array as Float32Array, normal: normal.array as Float32Array, uv: uv.array as Float32Array, part: part.array as Float32Array },
      triangles: [solid, quiet, clear, glow], stands, size: Math.max(size.x, size.z), soft: drawn.filter(({ source }) => source.shape).map(node => node.part),
      bodies: this.bodies.map(node => {
        const { vertexCount, scale } = node.source.shape!, { start } = this.rows.get(node)!, next = [...this.rows.values()].find(row => row.start > start)?.start ?? this.shapeCount;
        return { part: node.part, vertexCount, shapes: shapes!.slice(start * 4, next * 4), unit: 2 ** scale / this.findNode(this.nodes.indexOf(node), 0, tmpSpot).getMaxScaleOnAxis() };
      }),
    };
  }

  /** From now on it can be drawn in its finer forms as well. */
  takeFiner({ corners, round, rich, bodies }: FinerForms): void {
    const { part } = this.geometry.attributes, count = part.count, { plain } = this;
    const listed = (lists: readonly (readonly number[])[]): Form => this.sort({ solid: lists[0], quiet: lists[1], clear: lists[2], glow: lists[3] }, (corner, which) => corner < count ? part.array[corner * 4 + which] : corners.part[(corner - count) * 4 + which]);
    const rounded = round ? listed(round) : plain;
    this.finer = { corners, round: rounded, rich: rich ? listed(rich) : rounded };
    if (!bodies.length) return;
    // Their shapes have more places now, so they lie elsewhere in their texture, and the movement says where
    const old = this.shapes!.image.data as unknown as Int16Array, made = new Map(bodies.map(body => [body.part, body]));
    const all = [...this.rows].map(([node, { start, stride }], i, rows) => ({ node, stride: made.get(node.part)?.stride ?? stride, shapes: made.get(node.part)?.shapes ?? old.subarray(start * 4, (rows[i + 1]?.[1].start ?? this.shapeCount) * 4) }));
    this.shapeCount = 0;
    for (const { node, stride, shapes } of all) { this.rows.set(node, { start: this.shapeCount, stride }); this.shapeCount += shapes.length / 4; }
    this.shapes!.dispose();
    this.shapes = shapeTexture(all.map(({ shapes }) => shapes), this.shapeCount);
    this.rebake();
  }

  /** The movement for the graphics card; once more when that has forgotten it. */
  rebake(): void {
    const { drawn } = this;
    const texels = Math.max(1, this.frameCount * drawn.length * this.texels);
    const data = new Float32Array(DATA_WIDTH * Math.ceil(texels / DATA_WIDTH) * 4);
    const matrices = this.nodes.map(() => new THREE.Matrix4());
    const places = drawn.map(node => this.nodes.indexOf(node));
    const local = new THREE.Matrix4();
    // What has no movement, nor anything above it, is in each frame where it was in the first
    const isStill: boolean[] = [];
    for (const { source: { way }, parent } of this.nodes) isStill.push((way?.matrixCount ?? 0) <= 1 && (parent < 0 || isStill[parent]));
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
        if (frame > 0 && isStill[index]) return;
        localMatrix(node.source, frame, local);
        if (node.parent < 0) matrices[index].copy(local);
        else matrices[index].multiplyMatrices(matrices[node.parent], local);
      });
      for (let i = 0; i < drawn.length; i++) {
        const node = drawn[i], m = matrices[places[i]].elements;
        const s = state[node.part];
        for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) data[at++] = m[column * 4 + row];
        const shape = node.source.shape;
        const row = this.rows.get(node);
        if (shape && row) {
          const { before, after, share } = shapesAt(shape, frame);
          data[at++] = row.start + before * row.stride;
          data[at++] = row.start + after * row.stride;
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
          data[at++] = j ? j[12] : 0; data[at++] = j ? j[13] : 0; data[at++] = j ? j[14] : 0; data[at++] = node.flags;
        }
      }
    }
    if (this.burst) this.blowUp(drawn, data, this.burst);
    this.movement.image = { data: data as unknown as Uint8ClampedArray, width: DATA_WIDTH, height: data.length / 4 / DATA_WIDTH };
    this.movement.source.dataReady = true;
    this.movement.needsUpdate = true;
  }

  /** Each frame of the flight is one of the file, with the loose parts where they have flown by then. */
  private blowUp(drawn: readonly ModelNode[], data: Float32Array, { start, length }: { start: number; length: number }): void {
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

  /** Makes `box` so large that all corners are in it at this frame. */
  private measure(box: THREE.Box3, frame: number): THREE.Box3 {
    const { drawn, geometry: { attributes: { position, part } } } = this;
    const matrices = drawn.map(node => this.findNode(this.nodes.indexOf(node), frame, new THREE.Matrix4()));
    const point = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      const node = drawn[part.array[i * 4]];
      if (node.name.startsWith('?') || node.flags & FLAG_LARVA) continue;
      box.expandByPoint(point.fromArray(position.array, i * 3).applyMatrix4(matrices[node.part]));
    }
    return box;
  }

  /** A frame in which every part has its size: as it stands, or for a building that is only rising the one at which it is finished. */
  private wholeFrame(): number {
    const still = this.clip('Stationary', 'Idle 0'), last = (this.burst?.start ?? this.frameCount) - 1, size = new THREE.Vector3();
    if (still) return still.start;
    const sizes = (frame: number): number => this.drawn.reduce((sum, node) => { size.setFromMatrixScale(this.findNode(this.nodes.indexOf(node), frame, tmpSpot)); return sum + Math.min(1, size.x, size.y, size.z); }, 0);
    return sizes(last) > sizes(0) ? last : 0;
  }

  private readonly roofs = new Map<string, number>();

  /** How high it is over this spot of its ground, as it stands there at first; model units. Everybody who catches fire asks for the same few spots. */
  roofAt(x: number, z: number): number {
    const key = `${x} ${z}`, known = this.roofs.get(key) ?? this.findRoof(x, z);
    this.roofs.set(key, known);
    return known;
  }

  private findRoof(x: number, z: number): number {
    const { position, part } = this.geometry.attributes, index = this.geometry.getIndex()!, frame = this.clip('Stationary', 'Idle 0')?.start ?? 0;
    const places = this.nodes.flatMap((node, i) => node.part >= 0 ? [this.findNode(i, frame, new THREE.Matrix4())] : []);
    const ray = new THREE.Ray(new THREE.Vector3(x, 1e4, z), new THREE.Vector3(0, -1, 0)), corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const, hit = new THREE.Vector3();
    const { start, count } = rangeIn(this.plain, 'whole', 'holed');
    let roof = 0;
    for (let i = start; i < start + count; i += 3) {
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

/** Three files of the original have NaN as a place on a picture. */
const isSame = (a: number, b: number): boolean => a === b || (a !== a && b !== b);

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

/** A part that bends and is solid all over. */
const isBody = ({ name, faces, faceCount }: XbfNode, textures: string[]): boolean => {
  if (name.startsWith('?')) return false;
  for (let i = 0; i < faceCount; i++) { const texture = textures[faces[i * 5 + 3]]; if (!texture || blendOf(texture) !== 'solid') return false; }
  return true;
};

function shapeTexture(shapes: readonly Int16Array[], count: number): THREE.DataTexture {
  const data = new Int16Array(DATA_WIDTH * Math.ceil(count / DATA_WIDTH) * 4);
  let at = 0;
  for (const each of shapes) { data.set(each, at); at += each.length; }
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
