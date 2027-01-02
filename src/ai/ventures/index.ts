import { airStrike, battery, patrol, picket } from './atreides';
import { ambush, wormRide } from './fremen';
import { rift } from './guild';
import { burn, colossus, gunships, poison, ram, saws } from './harkonnen';
import { infiltrate, phantoms } from './ix';
import { dash, eye, feint, gas, sabotage, slip, theft, waylay } from './ordos';
import { blade } from './sardaukar';
import { contaminators, leeches } from './tleilaxu';
import { claim, hunt, probe } from './usual';
import type { VentureKind } from './Venture';

/** All that a computer player may undertake, by name. Who likes what stands in houses/. */
export const VENTURES: ReadonlyMap<string, VentureKind> = new Map([
  probe, claim, hunt,
  patrol, picket, airStrike, battery,
  saws, ram, burn, poison, gunships, colossus,
  dash, slip, feint, sabotage, gas, waylay, theft, eye,
  ambush, wormRide, rift, blade, leeches, contaminators, phantoms, infiltrate,
].map(kind => [kind.name, kind]));
