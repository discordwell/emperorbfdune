import type { BuildingDef } from '../config/BuildingDefs';

/** How a building falls: a wall or a turret at once, a barracks after a moment, a yard or a palace slowly. */
export type RuinSize = 'small' | 'medium' | 'large';
const LARGE = /conyard|palace|starport|factory|hightechfac/i;
/** How many steps a fallen building still takes its room, as long as its walls are seen */
const STANDS: Record<RuinSize, number> = { small: 15, medium: 35, large: 41 };

export function ruinSize(name: string, def: BuildingDef | null): RuinSize {
  if (!def) return 'medium';
  if (def.wall || def.popupTurret) return 'small';
  return LARGE.test(name) || def.occupy.length >= 4 || (def.occupy[0]?.length ?? 0) >= 4 ? 'large' : 'medium';
}

export function ruinTicks(name: string, def: BuildingDef | null): number {
  return STANDS[ruinSize(name, def)];
}
