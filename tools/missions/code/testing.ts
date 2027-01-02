/** What tests/campaign asks of a battle; they load it bundled, with everything that shares its state. */
export { startBattle, setupOf } from '../battle';
export { battleOf } from '../../../src/campaign/SingleMission';
export { destroyAll, isBeaten } from '../../../src/campaign/BattleEnd';
export { place, unitsWorth } from '../../../src/core/CampaignSpawn';
export { EventBus } from '../../../src/core/EventBus';
export * as ecs from '../../../src/core/ECS';
export { footprintOf, originOf, turnsOf, APRON, SOLID } from '../../../src/simulation/BuildingGrid';
export { canWorkOn } from '../../../src/simulation/abilities';
export { intentOf } from '../../../src/input/Intent';
export { scriptPoint } from '../../../src/campaign/scripting/tok/ScriptPlaces';
export { messageOf } from '../../../src/campaign/CampaignData';
export { Classroom, LESSON_STEPS } from '../../../src/campaign/LessonSteps';
export { LossReport } from '../../../src/ui/LossReport';
export { Robot } from '../robot';
export { placesNow } from '../../../src/campaign/PointedPlaces';
