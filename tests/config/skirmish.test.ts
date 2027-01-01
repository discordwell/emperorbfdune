import { expect, it } from 'vitest';
import { pricesAgainst, STRENGTHS } from '../../src/config/skirmish';
import { ProductionSystem } from '../../src/simulation/ProductionSystem';

/** The strength of the enemies changes the player's own prices, and nobody was told: the words must go by what is charged. */
it.each(STRENGTHS)('the page says what a battle against $id enemies makes the player pay', ({ id, name }) => {
  const battle = new ProductionSystem({ units: new Map([['ATTrike', { name: 'ATTrike', cost: 100, techLevel: 1 }]]), buildings: new Map() } as never, {} as never);
  battle.setDifficulty(0, id);
  const words: Record<number, string> = { 50: 'you pay half for units and the first buildings', 100: 'you pay full prices' };
  expect(pricesAgainst([id])).toBe(`${name}: ${words[battle.getAdjustedCost(0, 'ATTrike', false)]}`);
});

it('the first of several enemies sets the prices, as in the battle', () => {
  expect(pricesAgainst(['hard', 'easy'])).toBe('Enemy 1 sets your prices: you pay full prices');
});
