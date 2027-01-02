import type { Manner } from './Manner';

/** Tricks: always somewhere, never where one looks, gone when one comes. */
export const ORDOS: Manner = {
  ventures: { dash: 1.4, waylay: 1, feint: 2, sabotage: 1, gas: 2, theft: 3, eye: 3, slip: 2, claim: 0.2 },
  likes: { ORLaserTank: 1.3, ORDustScout: 1.2 },
  waves: { size: 0.85, pause: 0.65 },
  leads: ({ fronts, giveUp, ventures, prized }) => ({
    // Three small groups on three sides, one after the other; whoever finds a guard tries elsewhere, and nobody stays for a fight that turns
    fronts: fronts + 1, aside: true, turnsBack: false, apart: 0.3, slides: fronts - 1, giveUp: giveUp * 1.2,
    ventures: { ...ventures, most: ventures.most + 1, quiet: ventures.quiet * 0.6 },
    // Fewer mortars: they are too slow to be gone when somebody comes
    prized: Object.fromEntries(Object.entries(prized).map(([name, share]) => [name, share * 0.6])),
  }),
  end: 'scatters',
};
