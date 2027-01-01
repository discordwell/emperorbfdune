export interface BuildingDef {
  name: string;
  house: string;
  offered: boolean; // Stands in the build panel; see markOffered
  group: string;
  cost: number;
  buildTime: number;
  health: number;
  armour: string;
  score: number;
  techLevel: number;
  viewRange: number;
  powerUsed: number;
  powerGenerated: number;
  primaryBuilding: string;
  primaryBuildingAlts: string[]; // OR alternatives (e.g. walls require ANY faction's ConYard)
  secondaryBuildings: string[];
  terrain: string[];
  turretAttach: string;
  explosionType: string;
  stormDamage: number;

  // Footprint
  occupy: string[][];
  deployTiles: { x: number; y: number; angle: number }[];

  // Flags
  wall: boolean; // Single-tile wall segment (drag-to-build, auto-connect)
  refinery: boolean;
  dockable: boolean; // Refinery pad: stands on a refinery's second or third `DeployTile`
  canBeEngineered: boolean;
  disableWithLowPower: boolean;
  upgradable: boolean;
  upgradeCost: number;
  upgradeTechLevel: number;

  // Production
  canBePrimary: boolean; // Can serve as a primary facility for production
  upgradedPrimaryRequired: boolean; // Requires primary building to be upgraded

  // Special
  getUnitWhenBuilt: string;
  numInfantryWhenGone: number;
  roofHeight: number;
  unstealthRange: number;
  getsHeightAdvantage: boolean;

  // Popup turret
  popupTurret: boolean; // Rises when enemies in range, drops when idle

  // Radar
  outpost: boolean; // Enables minimap/radar when owned
  hideOnRadar: boolean; // Don't show this building on minimap (decorations)

  // Loss condition exclusions
  excludeFromSkirmishLose: boolean;
  /** Not for sale on a map without any spice */
  disableIfNoSpiceOnMap: boolean;
  excludeFromCampaignLose: boolean;

  // Statistics
  countsForStats: boolean;

  // AI
  aiResource: boolean;
  aiDefence: boolean;
  aiCritical: boolean;
}

export function createDefaultBuildingDef(name: string): BuildingDef {
  return {
    name,
    house: '',
    offered: true,
    group: '',
    cost: 0,
    buildTime: 0,
    health: 1000,
    armour: 'Building',
    score: 1,
    techLevel: 0,
    viewRange: 5,
    powerUsed: 0,
    powerGenerated: 0,
    primaryBuilding: '',
    primaryBuildingAlts: [],
    secondaryBuildings: [],
    terrain: ['Rock'],
    turretAttach: '',
    explosionType: 'BigExplosion',
    stormDamage: 0,
    occupy: [],
    deployTiles: [],
    wall: false,
    refinery: false,
    dockable: false,
    canBeEngineered: false,
    disableWithLowPower: false,
    upgradable: false,
    upgradeCost: 0,
    upgradeTechLevel: 0,
    canBePrimary: false,
    upgradedPrimaryRequired: false,
    getUnitWhenBuilt: '',
    numInfantryWhenGone: 0,
    roofHeight: 80,
    unstealthRange: 0,
    getsHeightAdvantage: true,
    popupTurret: false,
    outpost: false,
    hideOnRadar: false,
    excludeFromSkirmishLose: false,
    disableIfNoSpiceOnMap: false,
    excludeFromCampaignLose: false,
    countsForStats: true,
    aiResource: false,
    aiDefence: false,
    aiCritical: false,
  };
}
