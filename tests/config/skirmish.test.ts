import { expect, it } from 'vitest';
import { askedSkirmish, pricesAgainst, STRENGTHS, mostComputers, whatIsMissingFor } from '../../src/config/skirmish';
import { ProductionSystem } from '../../src/simulation/ProductionSystem';

/** The strength of the enemies changes the player's own prices, and nobody was told: the words must go by what is charged. */
it.each(STRENGTHS)('the page says what a battle against $id enemies makes the player pay', ({ id, name }) => {
  const battle = new ProductionSystem({ units: new Map([['ATTrike', { name: 'ATTrike', cost: 100, techLevel: 1 }]]), buildings: new Map() } as never, {} as never);
  battle.setDifficulty(0, id);
  const words: Record<number, string> = { 50: 'you pay half for units and the first buildings', 100: 'you pay full prices' };
  expect(pricesAgainst([id]).split('.')[0]).toBe(`${name}: ${words[battle.getAdjustedCost(0, 'ATTrike', false)]}`);
});

it('the first of several enemies sets the prices, as in the battle', () => {
  expect(pricesAgainst(['hard', 'easy'])).toBe('Enemy 1 sets your prices: you pay full prices. Hard gets $800 a minute on top until 20:00');
});

/** On a map for two one computer alone was let into an empty map, and a second one could not be chosen. */
it('who only watches takes no place, and nothing begins before two computers are there', () => {
  const alone = askedSkirmish('?skirmish=,M29,HK')!, two = askedSkirmish('?skirmish=,M29,HK,OR')!;
  expect(mostComputers(two, 2)).toBe(2);
  expect(mostComputers(askedSkirmish('?skirmish=AT,M29,HK')!, 2)).toBe(1);
  expect(whatIsMissingFor(alone)).not.toBe('');
  expect(whatIsMissingFor(two)).toBe('');
});
