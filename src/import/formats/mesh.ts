import type { XbfNode } from './xbf';

/** Triangles with one texture, as the graphics card wants them: a vertex for each pair of place and picture. */
export class Mesh {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly indices: number[] = [];
  /** Which vertex of the node each one is. */
  readonly sources: number[] = [];
  /** For each vertex of the node its last place in the lists, and for each of those the one before. */
  private latest = new Map<number, number>();
  private readonly before: number[] = [];

  /** Vertices of different nodes are never the same. */
  startNode(): void {
    this.latest = new Map();
  }

  addFace({ vertices, faces, uvs }: XbfNode, face: number, scale = 1, flip = 1): void {
    for (let corner = 0; corner < 3; corner++) {
      const source = faces[face * 5 + corner];
      const u = uvs[face * 6 + corner * 2];
      const v = uvs[face * 6 + corner * 2 + 1];
      let index = this.latest.get(source) ?? -1;
      while (index >= 0 && !(same(this.uvs[index * 2], u) && same(this.uvs[index * 2 + 1], v))) index = this.before[index];
      if (index < 0) {
        index = this.sources.length;
        const at = source * 6;
        if (at + 6 > vertices.length) throw new RangeError('A face has a vertex that is not there');
        this.positions.push(vertices[at] * scale, vertices[at + 1] * scale, vertices[at + 2] * scale * flip);
        this.normals.push(vertices[at + 3], vertices[at + 4], vertices[at + 5] * flip);
        this.uvs.push(u, v);
        this.sources.push(source);
        this.before.push(this.latest.get(source) ?? -1);
        this.latest.set(source, index);
      }
      this.indices.push(index);
    }
  }
}

const same = (a: number, b: number): boolean => a === b || Math.round(a * 1e6) === Math.round(b * 1e6);
