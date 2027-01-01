/** What the player reads for the internal names of units and buildings. */
import { gameText } from '../campaign/GameTexts';

const FACTION_PREFIX = /^(AT|HK|OR|GU|IX|FR|IM|TL)/;

/** Doubles that the missions use, and a mark of the story */
const DOUBLE = /^(?:Story|Stunt|Fake|IN)(?=[A-Z])/;

/** Get a human-friendly display name for an internal unit/building name */
export function getDisplayName(internalName: string): string {
  if (internalName.startsWith('GPSFX')) return 'Smoke';
  const stripped = internalName.replace(DOUBLE, '').replace(FACTION_PREFIX, '');
  return gameText('ObjectTips', internalName) ?? gameText('ObjectTips', stripped) ?? stripped.replace(/([a-z])([A-Z])/g, '$1 $2');
}

/** Without the house, for what is one's own; short enough for a button */
export function getShortName(internalName: string): string {
  return getDisplayName(internalName)
    .replace(/^(Atreides|Harkonnen|Ordos|Tleilaxu|Ixian|Imperial|Guild(?! Palace)|Fremen) /, '')
    .replace('Flamethrower Infantry', 'Flamer').replace('Extra Refinery Pad', 'Refinery Pad')
    .replace('Construction Yard', 'Con. Yard').replace('Infantry Barracks', 'Barracks');
}

const FACTION_NAMES: Record<string, string> = {
  'AT': 'Atreides',
  'HK': 'Harkonnen',
  'OR': 'Ordos',
  'FR': 'Fremen',
  'IM': 'Sardaukar',
  'IX': 'Ix',
  'TL': 'Tleilaxu',
  'GU': 'Guild',
};

/** Get the full faction name from a prefix */
export function getFactionName(prefix: string): string {
  return FACTION_NAMES[prefix] ?? prefix;
}
