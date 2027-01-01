export interface VeterancyLevel {
  scoreThreshold: number;
  extraDamage: number;
  extraArmour: number;
  extraRange: number;
  health?: number;
  canSelfRepair?: boolean;
  elite?: boolean;
  speed?: number;
  stealth?: boolean;
}

export interface UnitDef {
  name: string;
  house: string;
  offered: boolean; // Stands in the build panel; see markOffered
  cost: number;
  buildTime: number;
  health: number;
  speed: number;
  turnRate: number;
  size: number;
  armour: string;
  armourTerrainBonus: number; // Damage reduction % when on specific terrain (e.g. 50 on InfRock)
  armourTerrainType: string; // Terrain type for armour bonus
  score: number;
  techLevel: number;
  viewRange: number;
  viewRangeIntoRock: number; // Men on infantry rock are seen only from this near
  primaryBuilding: string;
  primaryBuildingAlts: string[];
  secondaryBuildings: string[];
  unitGroup: string;
  terrain: string[];
  turretAttach: string;
  explosionType: string;
  debris: string;
  damageEffect: string; // Smoke and fire on a badly damaged unit
  chaosEffect: string; // Round a unit that shoots at its friends
  hawkEffect: string; // Round a unit that flees from the Hawk Strike
  reinforcementValue: number;

  // Flags
  engineer: boolean;
  infantry: boolean;
  canFly: boolean;
  /** World units that an aircraft keeps over the ground */
  heightOffset: number;
  harvester: boolean;
  carryall: boolean; // carries harvesters, by itself
  selectable: boolean;
  crushes: boolean;
  crushable: boolean;
  canBeSuppressed: boolean;
  canBeDeviated: boolean;
  canBeRepaired: boolean;
  starportable: boolean;
  tastyToWorms: boolean;
  wormAttraction: number;
  canMoveAnyDirection: boolean;

  // Abilities
  stealth: boolean;
  stealthMoving: boolean; // stays hidden while it moves (Fremen, Infiltrator)
  unstealthRange: number; // finds hidden enemies from this near, in tiles
  deployInf: boolean; // sets up a big gun and stays (Kindjal, Mortar)
  eyeInTheSky: boolean;
  airborneMine: boolean;
  airDefence: boolean;
  advancedCarryall: boolean;
  mcv: boolean;
  prefersCrush: boolean; // drives over men instead of stopping to shoot (Buzzsaw)
  worm: boolean;
  projectable: boolean;
  lifespan: number;
  knifeRange: number; // men nearer than this are attacked with the knife, in tiles
  getsInfRockRangeBonus: boolean;
  specialGround: string;
  stealthDelay: number; // ticks idle before becoming stealthed (0 = use default 75)
  stealthDelayAfterFiring: number; // ticks after firing before re-stealthing (0 = use default 125)
  selfDestruct: boolean;
  deviator: boolean;
  apc: boolean;
  passengerCapacity: number;
  ornithopter: boolean; // needs rearming at landing pad
  saboteur: boolean; // auto-suicide on building contact
  infiltrator: boolean; // reveals stealthed enemies + suicide-attacks buildings
  leech: boolean; // its gun puts a larva into vehicles
  cantBeLeeched: boolean; // immune to Leech
  projector: boolean; // creates holographic copies of units
  niabTank: boolean; // can teleport
  teleportSleepTime: number; // ticks before teleported unit can act
  kobra: boolean; // deploys to extend range
  repair: boolean; // repair vehicle - heals nearby friendly vehicles
  dustScout: boolean; // can burrow underground on sand terrain
  wormRider: boolean; // can call a worm with a thumper and ride it (Fedaykin)
  blastRadius: number; // tiles that an Infiltrator's pulse reaches

  // AI
  /** A hint for the computer how to form its teams. It says nothing about who may build the unit. */
  aiSpecial: boolean;
  aiThreat: number;

  // Veterancy
  veterancy: VeterancyLevel[];

  // Shields (Ordos)
  shieldHealth: number;
  canSelfRepair: boolean; // unit-level self-repair (always active, no veterancy needed)
  canSelfRepairShield: boolean; // shield regeneration

  // Damage effects
  stormDamage: number;
  hitSlowDownAmount: number;
  hitSlowDownDuration: number;

  // Terrain bonuses
  getsHeightAdvantage: boolean; // Gets range/damage bonuses on elevated terrain

  // Audio
  soundFile: number; // SoundID for voice lines (-1 = none)

  // Superweapon flags
  deathHand: boolean; // DeathHand missile unit
  hawkWeapon: boolean; // Hawk airstrike unit
  beamWeapon: boolean; // Chaos Lightning beam unit
  resource: string; // Resource field (bullet/FX name for superweapons)

  // Loss condition exclusions
  excludeFromSkirmishLose: boolean;
  /** Not for sale on a map without any spice */
  disableIfNoSpiceOnMap: boolean;
  excludeFromCampaignLose: boolean;

  // Statistics
  countsForStats: boolean;

  // Production
  upgradedPrimaryRequired: boolean; // Requires primary building to be upgraded

  // Harvesting
  spiceCapacity: number; // Maximum cash value of spice carried (default 700)
  unloadRate: number; // Spice units transferred per tick at refinery (from rules.txt, default 2)

  // Crate drops
  crateGift: boolean; // When destroyed, drops a crate containing a random gift

  // Sand sinking (visual effect)
  sinkAmount: number; // How far the unit sinks into sand (game units)
  sinkSpeed: number; // How fast the unit sinks (game units per tick)

  // Movement dynamics
  acceleration: number; // Speed units gained per tick (0 = instant)

  // Special
  getUnitWhenBuilt?: string;
  deploysTo?: string;
}

/** A Leech's larva can live in it. */
export function canBeHost(def: UnitDef | undefined): boolean {
  return !!def && !def.infantry && !def.canFly && !def.cantBeLeeched;
}

export function createDefaultUnitDef(name: string): UnitDef {
  return {
    name,
    house: '',
    offered: true,
    cost: 0,
    buildTime: 0,
    health: 100,
    speed: 1,
    turnRate: 0.1,
    size: 1,
    armour: 'None',
    armourTerrainBonus: 0,
    armourTerrainType: '',
    score: 1,
    techLevel: 0,
    viewRange: 5,
    viewRangeIntoRock: 5,
    primaryBuilding: '',
    primaryBuildingAlts: [],
    secondaryBuildings: [],
    unitGroup: '',
    terrain: ['Sand', 'Rock'],
    turretAttach: '',
    explosionType: 'Explosion',
    debris: '',
    damageEffect: '',
    chaosEffect: '',
    hawkEffect: '',
    reinforcementValue: 0,
    engineer: false,
    infantry: false,
    canFly: false,
    heightOffset: 8,
    harvester: false,
    carryall: false,
    selectable: true,
    crushes: false,
    crushable: false,
    canBeSuppressed: false,
    canBeDeviated: true,
    canBeRepaired: true,
    starportable: false,
    tastyToWorms: false,
    wormAttraction: 0,
    canMoveAnyDirection: false,
    stealth: false,
    stealthMoving: false,
    unstealthRange: 0,
    deployInf: false,
    eyeInTheSky: false,
    airborneMine: false,
    airDefence: false,
    advancedCarryall: false,
    mcv: false,
    prefersCrush: false,
    worm: false,
    projectable: true,
    lifespan: 0,
    knifeRange: 0,
    getsInfRockRangeBonus: true,
    specialGround: '',
    stealthDelay: 0,
    stealthDelayAfterFiring: 0,
    selfDestruct: false,
    deviator: false,
    apc: false,
    passengerCapacity: 0,
    ornithopter: false,
    saboteur: false,
    infiltrator: false,
    leech: false,
    cantBeLeeched: false,
    projector: false,
    niabTank: false,
    teleportSleepTime: 93,
    kobra: false,
    repair: false,
    dustScout: false,
    wormRider: false,
    blastRadius: 10,
    aiSpecial: false,
    aiThreat: 0,
    veterancy: [],
    soundFile: -1,
    deathHand: false,
    hawkWeapon: false,
    beamWeapon: false,
    resource: '',
    shieldHealth: 0,
    canSelfRepair: false,
    canSelfRepairShield: false,
    stormDamage: 0,
    hitSlowDownAmount: 0,
    hitSlowDownDuration: 0,
    getsHeightAdvantage: true, // Default: most units get height advantage
    excludeFromSkirmishLose: false,
    disableIfNoSpiceOnMap: false,
    excludeFromCampaignLose: false,
    countsForStats: true,
    upgradedPrimaryRequired: false,
    spiceCapacity: 700,
    unloadRate: 2, // rules.txt default: UnloadRate = 2
    crateGift: false,
    sinkAmount: 0,
    sinkSpeed: 0,
    acceleration: 0, // 0 = derive from unit characteristics at parse time
  };
}

/** Can a player buy it? Generals, frigates and palace weapons have no building that makes them, or no price. */
export function isForSale(def: UnitDef): boolean {
  return def.offered && def.cost > 0 && def.primaryBuilding !== '';
}
