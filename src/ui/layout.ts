/** A phone, held across or upright. The same words stand in hud.css. */
const compact = window.matchMedia('(max-height: 520px) and (orientation: landscape), (max-width: 700px) and (orientation: portrait)');

/** The list of what can be built opens and closes, and orders stand in one row. */
export const isCompact = (): boolean => compact.matches;
