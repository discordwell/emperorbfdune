/** '3 units', '1 unit' */
export const count = (number: number, what: string): string => `${number} ${what}${number === 1 ? '' : 's'}`;

/** 'men, tanks and aircraft' */
export const list = (names: readonly string[]): string => names.length < 2 ? names.join() : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** The armour of a unit or building; rules.txt has short names */
export const armourInWords = (armour: string): string => ({ BPV: 'bulletproof vest', CY: 'construction yard' })[armour] ?? armour.toLowerCase();
