import type { Manner } from './Manner';

/** Reach and care: they see far, shoot from afar, bring their people home and come again. */
export const ATREIDES: Manner = {
  ventures: { patrol: 1, picket: 1, airstrike: 1.3, battery: 1, claim: 0.5, probe: 0.2, hunt: 0.2 },
  likes: { ATSniper: 1.5, ATKindjal: 1.5, ATMinotaurus: 1, ATMongoose: 1.3, ATInfantry: 0.6, ATTrike: 0.8 },
  waves: { size: 1, pause: 1 },
  // Nobody is thrown away: whoever finds too many turns back before the base, leaves a fight that goes badly, and sends the hurt ones home
  leads: ({ giveUp }) => ({ turnsBack: true, pullBack: true, giveUp: Math.max(giveUp, 0.9) }),
  // Ornithopters are in the air while the other houses still wait for tanks
  opens: ['Hanger', 'upgrade Hanger'],
  apart: ['ATOrni'],
  end: 'stands',
};
