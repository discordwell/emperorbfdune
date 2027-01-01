// The ground of a map as glTF, and its heights. tools/convert_terrain_mesh.py does the same for the developer's way: change both.

import { viewOf } from './gamefile';
import { GlbWriter, VERTICES } from './glb';
import { Mesh } from './mesh';
import type { Xbf } from './xbf';

/** 32 units of the game are one tile, which is 2 wide here. */
const SCALE = 2 / 32;
const REPEAT = 10497;
const LINEAR = 9729;
const LINEAR_MIPMAP_LINEAR = 9987;

/** `findPicture` gives the PNG of a texture, or null if there is none. */
export async function convertTerrain(id: string, xbf: Xbf, findPicture: (name: string) => Promise<Uint8Array | null>): Promise<Uint8Array> {
  const parts = new Map<number, Mesh>();
  for (const node of xbf.nodes) {
    if (node.vertices.length === 0) continue;
    for (const mesh of parts.values()) mesh.startNode();
    for (let face = 0; face < node.faceCount; face++) {
      const texture = node.faces[face * 5 + 3];
      let mesh = parts.get(texture);
      if (!mesh) parts.set(texture, mesh = new Mesh());
      mesh.addFace(node, face, SCALE, -1);
    }
  }

  const names = new TextDecoder('latin1').decode(xbf.textureData).split('\0').filter(name => name !== '').map(name => name.replace(/^[\0-\x08]+/, ''));
  const glb = new GlbWriter();
  const images: object[] = [];
  const textures: object[] = [];
  const materials: object[] = [];
  const primitives: object[] = [];
  for (const [index, mesh] of [...parts].sort(([a], [b]) => a - b)) {
    const name = names[index];
    const picture = name === undefined ? null : await findPicture(name);
    let material: number | undefined;
    if (name !== undefined) {
      material = materials.length;
      materials.push({
        name: name.replace(/\.[^.]*$/, ''),
        pbrMetallicRoughness: { ...(picture ? { baseColorTexture: { index: textures.length } } : { baseColorFactor: [0.76, 0.65, 0.31, 1] }), metallicFactor: 0, roughnessFactor: 1 },
      });
    }
    if (picture) {
      textures.push({ source: images.length, sampler: 0 });
      images.push({ bufferView: glb.view(picture), mimeType: 'image/png' });
    }
    primitives.push({
      attributes: {
        POSITION: glb.floats(new Float32Array(mesh.positions), 'VEC3', { target: VERTICES, hasBounds: true }),
        NORMAL: glb.floats(new Float32Array(mesh.normals), 'VEC3', { target: VERTICES }),
        TEXCOORD_0: glb.floats(new Float32Array(mesh.uvs), 'VEC2', { target: VERTICES }),
      },
      indices: glb.indices(mesh.indices),
      material,
    });
  }

  const name = `terrain_${id}`;
  return glb.finish({
    asset: { version: '2.0', generator: 'ebfd-terrain-converter' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{ name, primitives }],
    samplers: [{ wrapS: REPEAT, wrapT: REPEAT, magFilter: LINEAR, minFilter: LINEAR_MIPMAP_LINEAR }],
    materials, textures, images,
  });
}

/** Width and height in tiles, the scale, and the height of each corner of a tile. */
export function convertHeights({ extra }: Xbf): Uint8Array | null {
  const parts = mapSections(extra);
  const size = parts.get(2);
  const heights = parts.get(1);
  if (!size || !heights) return null;
  const width = viewOf(size).getUint32(0, true);
  const height = viewOf(size).getUint32(4, true);
  const count = (width + 1) * (height + 1);
  if (heights.length < count * 4) return null;
  const file = new Uint8Array(8 + count * 4);
  const to = viewOf(file);
  const from = viewOf(heights);
  to.setUint16(0, width, true);
  to.setUint16(2, height, true);
  to.setFloat32(4, SCALE, true);
  for (let i = 0; i < count; i++) to.setFloat32(8 + i * 4, from.getFloat32(i * 4, true) * SCALE, true);
  return file;
}

/** What the makers of a map wrote beside its model, by the number of the section. */
export function mapSections(extra: Uint8Array): Map<number, Uint8Array> {
  const view = viewOf(extra);
  const parts = new Map<number, Uint8Array>();
  for (let at = 0; at + 8 <= extra.length;) {
    const tag = view.getUint32(at, true);
    const length = view.getUint32(at + 4, true);
    if (tag >>> 16 !== 0xa000) break;
    parts.set(tag & 0xffff, extra.subarray(at + 8, at + 8 + length));
    at += 8 + length;
  }
  return parts;
}
