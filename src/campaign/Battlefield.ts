/** What a map of the campaign carries for a battle beside its ground, read from the original's own map (test.xbf). */
import { mapSections } from '../import/formats/terrain';
import { extraOf } from '../import/formats/xbf';
import { latin, viewOf } from '../import/formats/gamefile';
import { openMapFile } from '../rendering/original/OriginalFiles';

/** In tiles */
export interface Battlefield {
  /** Where a base may start */
  bases: [kind: string, x: number, z: number][];
  /** Houses, barrels, garrisons and bases that stand there. Owner 0 is the player, 1 the computer's house, 2 nobody, 3 everybody's enemy. */
  objects: [name: string, owner: number, x: number, z: number, turns: number][];
}

const BASES = 5, OBJECTS = 7;
const UNITS_PER_TILE = 32;

export async function loadBattlefield(mapId: string): Promise<Battlefield> {
  const file = await openMapFile(mapId, 'test.xbf');
  if (!file) throw new Error(`The map ${mapId} is missing`);
  return readBattlefield(file);
}

export function readBattlefield(file: Uint8Array): Battlefield {
  const sections = mapSections(extraOf(file));
  const bases = sections.get(BASES), objects = sections.get(OBJECTS);
  return { bases: bases ? readBases(bases) : [], objects: objects ? readObjects(objects) : [] };
}

/** Groups of kinds of points; the names have 20 letters. */
function readBases(section: Uint8Array): Battlefield['bases'] {
  const view = viewOf(section);
  const bases: Battlefield['bases'] = [];
  let at = 0;
  const count = (): number => { at += 4; return view.getUint32(at - 4, true); };
  const name = (): string => { at += 20; return latin(section.subarray(at - 20, at)); };
  for (let groups = count(); groups > 0; groups--) {
    const group = name();
    for (let kinds = count(); kinds > 0; kinds--) {
      const kind = name();
      for (let points = count(); points > 0; points--) {
        const x = view.getFloat64(at + 4, true), z = view.getFloat64(at + 12, true);
        at += 20;
        if (group === 'Base') bases.push([kind, Math.floor(x / UNITS_PER_TILE), Math.floor(z / UNITS_PER_TILE)]);
      }
    }
  }
  return bases;
}

function readObjects(section: Uint8Array): Battlefield['objects'] {
  const view = viewOf(section);
  const objects: Battlefield['objects'] = [];
  let at = 4;
  for (let left = view.getUint32(0, true); left > 0; left--) {
    const end = section.indexOf(0, at);
    const name = latin(section.subarray(at, end + 1));
    at = end + 1;
    objects.push([name, view.getUint16(at + 2, true), view.getUint16(at, true), view.getUint32(at + 4, true), view.getUint32(at + 8, true) & 3]);
    at += 12;
  }
  return objects;
}
