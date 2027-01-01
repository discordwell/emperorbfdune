// The game's models (.xbf): a tree of nodes with vertices, triangles and two kinds of movement.

import { latin, viewOf } from './gamefile';

export interface Xbf {
  /** What the model's makers added: names of movements, or all about a map. */
  extra: Uint8Array;
  textureData: Uint8Array;
  nodes: XbfNode[];
}

export interface XbfNode {
  name: string;
  /** Four columns of four numbers. */
  matrix: Float64Array;
  children: XbfNode[];
  /** Place and normal of each vertex, six numbers. */
  vertices: Float32Array;
  faceCount: number;
  /** Three vertices, the texture (-1 for none) and flags of each face. */
  faces: Int32Array;
  /** Three pairs of u and v of each face. */
  uvs: Float32Array;
  shape: ShapeMovement | null;
  way: WayMovement | null;
}

/** Each key has a shape of its own. */
export interface ShapeMovement {
  frameCount: number;
  /** The frame at which each shape is reached. */
  keys: Uint32Array;
  scale: number;
  vertexCount: number;
  /** Place of each vertex in each shape and its packed normal, four numbers. */
  shapes: Int16Array;
  /** If there: the shape of each frame, or -1 for a frame between two shapes. Then keys say nothing. */
  frames: Int32Array | null;
}

/** Where a node is from this frame on, on its way to the next one. */
export interface Pose {
  frame: number;
  /** x, y, z, w */
  turn?: [number, number, number, number];
  size?: [number, number, number];
  place?: [number, number, number];
}

/** The whole node moves. */
export interface WayMovement {
  frameCount: number;
  /** The menus: turns, sizes and places at some frames only. All others have a matrix for every frame. */
  poses: Pose[];
  /** Twelve or sixteen. */
  matrixSize: number;
  matrixCount: number;
  matrices: Float32Array;
  /** Which matrix belongs to a frame, if it is not the one with the same number. */
  frames: Int16Array | null;
}

const PRELIGHT = 1;
const SMOOTHING_GROUPS = 2;
const SHAPES = 4;
const WAY = 8;

/** Only what the makers added. It comes first, so the rest need not be read. */
export function extraOf(file: Uint8Array): Uint8Array {
  return file.subarray(8, 8 + viewOf(file).getInt32(4, true));
}

/** The names of its pictures, which come next. */
export function textureDataOf(file: Uint8Array): Uint8Array {
  const start = 8 + extraOf(file).length;
  return file.subarray(start + 4, start + 4 + viewOf(file).getInt32(start, true));
}

export function readXbf(file: Uint8Array): Xbf {
  const view = viewOf(file);
  let at = 0;
  const int = (): number => { at += 4; return view.getInt32(at - 4, true); };
  // A copy, because the numbers need not lie at a multiple of their size.
  const piece = (length: number): ArrayBuffer => {
    if (at + length > file.length) throw new RangeError('The model ends too early');
    at += length;
    return file.slice(at - length, at).buffer;
  };

  int(); // version
  const extra = new Uint8Array(piece(int()));
  const textureData = new Uint8Array(piece(int()));

  const readNode = (): XbfNode => {
    const vertexCount = int();
    const flags = int();
    const faceCount = int();
    const childCount = int();
    const matrix = new Float64Array(piece(128));
    const name = latin(new Uint8Array(piece(int())));
    const children: XbfNode[] = [];
    for (let i = 0; i < childCount; i++) children.push(readNode());
    const vertices = new Float32Array(piece(vertexCount * 24));
    const raw = new DataView(piece(faceCount * 44));
    const faces = new Int32Array(faceCount * 5);
    const uvs = new Float32Array(faceCount * 6);
    for (let i = 0; i < faceCount; i++) {
      for (let j = 0; j < 5; j++) faces[i * 5 + j] = raw.getInt32(i * 44 + j * 4, true);
      for (let j = 0; j < 6; j++) uvs[i * 6 + j] = raw.getFloat32(i * 44 + 20 + j * 4, true);
    }
    if (flags & PRELIGHT) at += vertexCount * 3;
    if (flags & SMOOTHING_GROUPS) at += faceCount * 4;
    const shape = flags & SHAPES ? readShapes() : null;
    const way = flags & WAY ? readWay() : null;
    return { name, matrix, children, vertices, faceCount, faces, uvs, shape, way };
  };

  const readShapes = (): ShapeMovement | null => {
    const frameCount = int();
    const count = int();
    const keyCount = int();
    const keys = new Uint32Array(piece(keyCount * 4));
    if (count >= 0) return null;
    const scale = int();
    const vertexCount = Math.floor(int() / keyCount);
    const shapes = new Int16Array(piece(keyCount * vertexCount * 8));
    // Each number is the place of the shape in bytes, halved, plus one
    const frames = scale < 0 ? new Int32Array(piece(frameCount * 4)).map(number => number ? Math.round((number - 1) / 4 / vertexCount) : -1) : null;
    return { frameCount, keys, scale: scale & 0x7fffffff, vertexCount, shapes, frames };
  };

  const readWay = (): WayMovement => {
    const frameCount = int();
    const kind = int();
    if (kind >= 0) {
      const poses: Pose[] = [];
      const float = (): number => { at += 4; return view.getFloat32(at - 4, true); };
      for (let i = 0; i < kind; i++) {
        const pose: Pose = { frame: view.getInt16(at, true) };
        const parts = view.getInt16(at + 2, true) >> 12;
        at += 4;
        if (parts & 1) pose.turn = [float(), float(), float(), float()];
        if (parts & 2) pose.size = [float(), float(), float()];
        if (parts & 4) pose.place = [float(), float(), float()];
        poses.push(pose);
      }
      return { frameCount, poses, matrixSize: 12, matrixCount: 0, matrices: new Float32Array(), frames: null };
    }
    const matrixSize = kind === -1 ? 16 : 12;
    const matrixCount = kind === -3 ? int() : frameCount + 1;
    const frames = kind === -3 ? new Int16Array(piece((frameCount + 1) * 2)) : null;
    return { frameCount, poses: [], matrixSize, matrixCount, matrices: new Float32Array(piece(matrixCount * matrixSize * 4)), frames };
  };

  const nodes: XbfNode[] = [];
  // At the end stands -1. The nodes before one that cannot be read count.
  while (at < file.length - 4) {
    try {
      nodes.push(readNode());
    } catch {
      break;
    }
  }
  return { extra, textureData, nodes };
}
