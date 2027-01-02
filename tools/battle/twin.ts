/** Both sides of a battle whose rules run elsewhere (src/twin), each in a process of its own: for twin.mjs. */
import type { BattleSetup } from '../../src/core/Session';
import { emptyTwin } from '../../src/twin/startTwin';
import { resourcesOf } from './battle';
export { openBattle, restlessPerson, step } from './person';
export { createBattle } from './battle';
export { melee } from './melee';
export { EventBus } from '../../src/core/EventBus';
export { Packer, beginningOf, whenOf } from '../../src/twin/packet';
export { fillTwin } from '../../src/twin/startTwin';
export { differ, lookAt } from '../../src/twin/compare';

export const openTwin = (root: string, setup: BattleSetup) => emptyTwin(resourcesOf(root), setup, () => {});
