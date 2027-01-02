/** A phone, held across or upright. The same words stand in hud.css. */
const compact = window.matchMedia('(max-height: 520px) and (orientation: landscape), (max-width: 700px) and (orientation: portrait)');

/** The list of what can be built opens and closes, and orders stand in one row. */
export const isCompact = (): boolean => compact.matches;

/** A phone held upright: beside its menu there is room for two signs. */
export const isUpright = (): boolean => compact.matches && innerHeight > innerWidth;
