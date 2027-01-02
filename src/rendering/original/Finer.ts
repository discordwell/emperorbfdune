import { bevelShape, type Stand } from './Bevel';
import { determinant, Mesh } from './Mesh';
import { Rims } from './Rims';
import { roundShape, type Shape } from './Round';
import { roundBodies, roundBody, type RoundBody } from './RoundBody';
import type { V } from './Vectors';

/**
 * The finer forms of a model for the better looks, out of the plain one. That takes ten times as long as the plain one itself, so it is
 * done in a worker (finer.worker.ts) and comes after the first picture. Nothing here knows of the page or of the graphics card.
 */

/** Of each corner, one behind the other: where it is, its direction of light, its place on the picture, and its part, picture, number in the shapes and flags. */
export interface CornerLists { position: Float32Array; normal: Float32Array; uv: Float32Array; part: Float32Array }

/** A part that bends and is solid all over, as soldiers and worms are. */
interface Body { part: number; vertexCount: number; /** Key after key, as in ShapeMovement */ shapes: Int16Array; /** So many of its numbers are one unit of the model */ unit: number }

export interface PlainForm {
  corners: CornerLists;
  /** Solid, solid without a shadow, see-through and glowing triangles */
  triangles: readonly (readonly number[])[];
  /** Of each part sixteen numbers: how it stands in the whole at a frame in which nothing of it is missing. */
  stands: Float64Array;
  /** The parts that bend. Neither their edges nor their pipes are touched. */
  soft: readonly number[];
  bodies: readonly Body[];
  /** The longer side of the whole, in units of the model */
  size: number;
}

/** Triangles in lists as the plain ones have them. Corners beyond those of the plain form are in `corners`. */
export interface FinerForms {
  corners: CornerLists;
  /** With barrels, wheels and domes (Round.ts) and bodies that bend (RoundBody.ts) made round; null where nothing is round. */
  round: number[][] | null;
  /** Also pipes that only their form tells (Rings.ts), and narrow slants in the place of hard edges (Bevel.ts); null if it is the round one. Its shadow is that of the round one. */
  rich: number[][] | null;
  /** In the place of the shapes of the bodies above: more places in each key. */
  bodies: { part: number; stride: number; shapes: Int16Array }[];
}

/** A slant at a hard edge (Bevel.ts), worn bright by sand: added to the flags of a corner. */
export const FLAG_SLANT = 128;

/** How a part stands in the whole model, how large its units are there, and how wide the slants at its edges may be. */
interface Standing extends Stand { scale: number }
/** Where something else ends nearer than this, in units of the model, a pipe stays as it is. */
const NEXT_RIM = 1.5;
/** Triangles of a blast */
const MANY_SIDES = 300;
/** The slants at hard edges are so wide, by the size of the model and in its units: at the usual distance one is 1.3 pixels of 1080 lines. */
const SLANT = { share: 1 / 90, least: 0.55, most: 1.5 };

export function finerForms({ corners, triangles: plain, stands, soft, bodies, size }: PlainForm): FinerForms {
  const shaped: Shape = { positions: Array.from(corners.position), normals: Array.from(corners.normal), uvs: Array.from(corners.uv), parts: Array.from(corners.part) }, { parts } = shaped;
  const isSoft = new Set(soft), bends = new Map<number, RoundBody>(), width = Math.max(SLANT.least, Math.min(SLANT.most, size * SLANT.share));
  for (const { part, vertexCount, shapes, unit } of bodies) {
    // As in the file, where the outside is the other way round
    const places = plain.flatMap(list => list.filter((_, i) => parts[list[i - i % 3] * 4] === part)).map((_, i, list) => parts[list[i % 3 === 0 ? i : i % 3 === 1 ? i + 1 : i - 1] * 4 + 2]);
    const body = roundBody({ vertexCount, shapes }, places, unit);
    if (body) bends.set(part, body);
  }
  const known = new Map<number, Standing>(), standOf = (part: number): Standing => {
    let own = known.get(part);
    if (!own) {
      const matrix = stands.subarray(part * 16, part * 16 + 16), room = Math.abs(determinant(matrix));
      // What is not there yet has no size by which to measure
      known.set(part, own = { matrix, scale: Math.cbrt(room), width: isSoft.has(part) || room < 1e-3 ? 0 : width });
    }
    return own;
  };

  let rims: Rims | null = null;
  // What glows on a machine, a jet or a lamp, is a soft light without edges: round it would be six times the triangles and look the same. A blast is
  // nothing but that, and there are many at once: small domes become rounder, the large ones have many sides already
  const isBlast = !plain[0].length && plain[3].length < MANY_SIDES * 3, lists = isBlast ? plain : [plain[0], plain[1], plain[2], []];
  const stiff = roundShape(shaped, lists, part => !isSoft.has(part), {
    cuts: isBlast ? 1 : undefined,
    scaleOf: part => standOf(part).scale,
    isHeld: (part, from, to) => {
      rims ??= new Rims(shaped, [new Mesh(shaped, [...plain[0], ...plain[2]].filter((_, i, list) => standOf(parts[list[i - i % 3] * 4]).width > 0), each => standOf(each).matrix)]);
      const { matrix: m } = standOf(part), at = (k: number, [x, y, z]: V): number => m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12];
      return rims.beside(part, at(0, from), at(1, from), at(2, from), at(0, to), at(1, to), at(2, to), NEXT_RIM) < NEXT_RIM;
    },
  });
  const round = bends.size ? roundBodies(shaped, stiff.round ?? lists, bends) : stiff.round;
  // Of bodies that bend there is no rounder form than the round one
  const isBent = (list: readonly number[], i: number): boolean => bends.has(parts[list[i - i % 3] * 4]);
  const rounder = !stiff.rounder ? round : !bends.size ? stiff.rounder : stiff.rounder.map((list, kind) => [...list.filter((_, i) => !isBent(list, i)), ...round![kind].filter((_, i) => isBent(round![kind], i))]);
  const withGlow = (forms: number[][] | null): number[][] | null => !forms || isBlast ? forms : [forms[0], forms[1], forms[2], [...plain[3]]];
  const [solid, quiet, clear, glow] = withGlow(rounder) ?? plain, slanted = bevelShape(shaped, solid, clear, [quiet, glow], standOf, FLAG_SLANT);
  const richest = slanted ? [slanted, [...quiet], [...clear], [...glow]] : withGlow(rounder);

  const count = corners.part.length / 4, behind = (list: number[], numbers: number): Float32Array => Float32Array.from(list.slice(count * numbers));
  return {
    corners: { position: behind(shaped.positions, 3), normal: behind(shaped.normals, 3), uv: behind(shaped.uvs, 2), part: behind(shaped.parts, 4) },
    round: withGlow(round), rich: !slanted && rounder === round ? null : richest,
    bodies: [...bends].map(([part, { stride, shapes }]) => ({ part, stride, shapes })),
  };
}
