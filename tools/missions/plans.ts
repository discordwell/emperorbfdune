/** What a player would do in the missions of the story, where building up and attacking is not the way. */
export type Step =
  /** With everybody to a script point of the map or any other place, fighting on the way and whoever stands there */
  | { go: number | { x: number; z: number } }
  /** All of this name, beginning with the one nearest to `first`: the nearest as the crow flies may lie behind another. `only`: and leaves the others alone */
  | { destroy: string; first?: { x: number; z: number }; only?: true }
  /** One man goes ahead to the nearest of these and sets the trap off */
  | { decoy: string }
  /** The engineers get into the nearest transport, drive past everybody to this place and get out */
  | { ride: { x: number; z: number } }
  /** The engineers take it once nobody guards it any more */
  | { capture: string }
  /** Stays at a script point or beside a building and fights what comes, until a message has been heard or until this minute of the battle. The hero, who must not fall, hides in a place behind them for good */
  | { hold: number | string; until?: string; minute?: number; hero?: { name: string; hides: { x: number; z: number } } }
  /**
   * Stays at home behind so many turrets until the army is worth this much, or until the minute has come.
   * A plan with this step is played by a stronger robot: it looks at what it fights and builds what beats it,
   * upgrades early and repairs.
   */
  | { prepare: number; minute: number; turrets: number };

export const PLANS: Record<string, Step[]> = {
  'Atreides Heighliner Mission': [
    { go: 2 }, { go: 3 }, { go: 4 }, { go: 5 }, { destroy: 'HKGunTurret', first: { x: 304, z: 73 }, only: true },
    { go: { x: 302, z: 100 } }, { go: { x: 302, z: 126 } }, { go: 6 }, { go: 10 }, { go: 7 }, { go: { x: 225, z: 254 } }, { go: 9 },
  ],
  'Ordos Heighliner Mission': [{ go: 1 }, { go: { x: 123, z: 89 } }, { go: { x: 165, z: 56 } }, { go: { x: 170, z: 125 } }, { go: { x: 155, z: 180 } }, { go: { x: 180, z: 238 } }, { go: { x: 122, z: 300 } }, { capture: 'HLINOxygen' }],
  'HHK Heighliner Mission': [{ destroy: 'ATFactoryFrigate' }, { destroy: 'ORFactoryFrigate' }, { go: 12 }],
  'DAT Save The Duke': [{ hold: 2, until: 'ATSavetheDuke6', hero: { name: 'DukeAchillus', hides: { x: 60, z: 300 } } }, { hold: 8, until: 'ATGenUnitYours' }],
  'HHK Civil War Attack Mission': [{ prepare: 20000, minute: 12, turrets: 4 }, { destroy: 'HKPalace' }],
  'Ordos Homeworld Defense': [
    { decoy: 'INTLWalker' }, { capture: 'ORConYard' }, { capture: 'ORFactory' }, { hold: 'ORFactory', until: 'ORGenTLAttackUs' }, { hold: 'ORINhall', until: 'ORHomeDefence1' },
    { destroy: 'TLTurret' }, { destroy: 'TLFleshVat' }, { destroy: 'INTLWindtrap' },
  ],
  // The smugglers get three Devastators in the seventh minute and come with them when somebody comes near
  ORP2M5SM: [{ prepare: 16000, minute: 14, turrets: 4 }],
  // The capitals on Arrakis: their garrison is large and comes early
  ATJump_reb: [{ prepare: 16000, minute: 11, turrets: 4 }],
  ATJump_reb2: [{ prepare: 16000, minute: 11, turrets: 4 }],
  HKjump_reb: [{ prepare: 14000, minute: 9, turrets: 3 }],
  HKjump_reb2: [{ prepare: 14000, minute: 9, turrets: 3 }],
  ORJump_reb: [{ prepare: 14000, minute: 9, turrets: 3 }],
  ORJump2_reb: [{ prepare: 14000, minute: 9, turrets: 3 }],
  // The home worlds: money comes by itself, and much of it
  'T36 Atreides Homeworld Assault': [{ prepare: 25000, minute: 12, turrets: 3 }],
  'T36 Atreides Homeworld Assault_OR': [{ prepare: 25000, minute: 12, turrets: 3 }],
  'Ordos homeworld assault': [{ prepare: 25000, minute: 12, turrets: 3 }, { destroy: 'ORConYard' }, { destroy: 'ORINhall' }, { destroy: 'ORPalace' }],
  'Ordos homeworld assault _Atreides': [{ prepare: 25000, minute: 12, turrets: 3 }, { destroy: 'ORConYard' }, { destroy: 'ORINhall' }, { destroy: 'ORPalace' }],
  'Harkonnen homeworld assault_AT': [{ prepare: 25000, minute: 12, turrets: 3 }, { destroy: 'HKConYard' }],
  'Harkonnen homeworld assault_OR': [{ prepare: 25000, minute: 12, turrets: 3 }, { destroy: 'HKConYard' }],
  // The finals: the great cannon helps whoever takes it
  ATENDMission: [{ prepare: 45000, minute: 16, turrets: 6 }, { capture: 'GUMegaCannon' }, { destroy: 'GUWormhead' }],
  HKENDMission: [{ prepare: 45000, minute: 16, turrets: 6 }, { capture: 'GUMegaCannon' }, { destroy: 'GUWormhead' }],
  ORENDMission: [{ prepare: 45000, minute: 16, turrets: 6 }, { capture: 'GUMegaCannon' }, { destroy: 'GUWormhead' }],
};
