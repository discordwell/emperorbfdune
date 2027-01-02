/**
 * What the page is told of the rules beside the numbers of every unit (columns.ts): fields of their systems. Each is
 * written down after every step, and sent when it has changed.
 *
 * What grows with the number of units and what only the rules want to know is not here. Who reads a new field of the rules
 * on the page adds it; `node tools/play/twin.mjs` finds what was forgotten.
 */
import type { GameContext } from '../core/GameContext';

/** By the way to the system from the context; '' is the context itself. */
const FIELDS: Record<string, readonly string[]> = {
  '': [
    'totalPlayers', 'frozen', 'radarGiven', 'startPositions', 'sideColours', 'aircraftAmmo', 'rearmingAircraft',
    'repairingBuildings', 'finishedBuildings', 'rising', 'groundSplats', 'popupTurrets',
  ],
  commands: ['rallies', 'primaries'],
  harvestSystem: ['solaris', 'replacements', 'tick'],
  'harvestSystem.refineries': ['all'],
  'harvestSystem.carryalls': ['trips'],
  'harvestSystem.spice': ['mounds'],
  productionSystem: [
    'queues', 'playerBuildings', 'powerMultipliers', 'powerInfo', 'maxUnits', 'scale', 'upgradedBuildings', 'upgradeQueues', 'repeatUnits',
    'costMultipliers', 'timeMultipliers', 'techLevels', 'houses', 'barren', 'firstRanks',
  ],
  'productionSystem.starport': ['prices', 'stock', 'ships'],
  sandwormSystem: ['worms'],
  specials: ['deviated', 'larvae', 'passengers', 'replicas', 'settingUp', 'asleep', 'fuses', 'calling'],
  superweaponSystem: ['charges'],
  sandstorm: ['storm'],
  crates: ['crates'],
  diplomacy: ['cells', 'eyes', 'nextSide'],
  victorySystem: ['winners', 'beaten', 'enabled'],
  leaders: ['byPerson'],
  gameStats: [
    'unitsBuilt', 'unitsLost', 'buildingsBuilt', 'buildingsLost', 'creditsEarned', 'creditsSpent', 'damageDealt',
    'creditHistory', 'unitCountHistory', 'timestamps', 'enemiesLost',
  ],
  // Only in a mission
  'mission.end': ['outcome', 'objectiveMet', 'isObjectiveDecided'],
  'mission.goals': ['lines', 'marks', 'missedAt'],
  'mission.retreat': ['running'],
  'mission.teacher': ['now', 'phase'],
  'missionScriptRunner.state': ['tips'],
  'missionScriptRunner.objects': ['serials'],
};

type Holder = Record<string, unknown>;
export interface Told { name: string; field: string; holder: (ctx: GameContext) => Holder | null }

export const TOLD: readonly Told[] = Object.entries(FIELDS).flatMap(([way, fields]) => {
  const steps = way.split('.').filter(Boolean);
  const holder = (ctx: GameContext): Holder | null => {
    let at = ctx as unknown as Holder | null;
    for (const step of steps) at = (at?.[step] ?? null) as Holder | null;
    return at;
  };
  return fields.map(field => ({ name: [...steps, field].join('.'), field, holder }));
});
