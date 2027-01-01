import type { GameRules } from './RulesParser';

export interface ArtEntry {
  icon: string;
  iconGrey: string;
  xaf: string;
  sideBarType: string;
}

/**
 * rules.txt and ArtIni.txt spell some names with different capitals, which the original does not mind: the Emperor Worm of the last
 * battle had no picture, nor had the bubble houses of the Ordos and the camp fires of the Fremen.
 */
class ArtList extends Map<string, ArtEntry> {
  override get(name: string): ArtEntry | undefined { return super.get(name.toLowerCase()); }
  override has(name: string): boolean { return super.has(name.toLowerCase()); }
  override set(name: string, entry: ArtEntry): this { return super.set(name.toLowerCase(), entry); }
}

export function parseArtIni(text: string): Map<string, ArtEntry> {
  const entries = new ArtList();
  let currentName = '';
  let current: ArtEntry | null = null;

  for (const rawLine of text.split('\n')) {
    const commentIdx = rawLine.indexOf('//');
    const line = (commentIdx >= 0 ? rawLine.substring(0, commentIdx) : rawLine).trim();
    if (!line) continue;

    // Section header
    if (line.startsWith('[') && line.includes(']')) {
      if (current && currentName) {
        entries.set(currentName, current);
      }
      currentName = line.substring(1, line.indexOf(']'));
      current = { icon: '', iconGrey: '', xaf: '', sideBarType: '' };
      continue;
    }

    if (!current) continue;

    const eqIdx = line.indexOf('=');
    if (eqIdx < 0) continue;

    const key = line.substring(0, eqIdx).trim();
    let value = line.substring(eqIdx + 1).trim();
    // Strip quotes
    if (value.startsWith('"') && value.endsWith('"')) {
      value = value.substring(1, value.length - 1);
    }

    switch (key) {
      case 'Icon': current.icon = value.replace(/\\\\/g, '/'); break;
      case 'IconGrey': current.iconGrey = value.replace(/\\\\/g, '/'); break;
      case 'Xaf': current.xaf = value; break;
      case 'SideBarType': current.sideBarType = value; break;
    }
  }

  if (current && currentName) {
    entries.set(currentName, current);
  }

  return entries;
}

/**
 * Whether a type can be built in a match stands only in ArtIni: what the build panel offers has a
 * SideBarType there. rules.txt gives a price and even a construction yard to scenery and to the
 * buildings of missions as well (IXWindtrap, IXRefinery, IMMonument, GUbubble, IMGeneral). What nothing makes is not for
 * sale either: a Construction Yard comes out of an MCV.
 */
export function markOffered(rules: GameRules, art: Map<string, ArtEntry>): void {
  const offered = new Set([...art].filter(([, entry]) => entry.sideBarType !== '').map(([name]) => name.toLowerCase()));
  for (const defs of [rules.units, rules.buildings]) {
    for (const [name, def] of defs) def.offered = offered.has(name.toLowerCase()) && def.primaryBuilding !== '';
  }
}
