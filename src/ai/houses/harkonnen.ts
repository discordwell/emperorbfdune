import type { Step } from '../Openings';
import type { Skill } from '../Skill';
import type { Manner } from './Manner';

/** The better factory and barracks first, for fire, and everything else on the way to the palace: its missile belongs to them as much as their tanks. */
const BUILDS: Step[] = [
  'RefineryDock', 'upgrade Factory', 'upgrade Barracks', 'sub', 'MCV', 'Refinery', 'RefineryDock', 'turret', 'Hanger', 'Starport', 'upgrade ConYard', 'Palace', 'upgrade sub', 'RefineryDock',
  'upgrade Hanger', 'Barracks', 'Refinery', 'RefineryDock', 'Factory', 'turret', 'Refinery', 'RefineryDock', 'RefineryDock', 'turret', 'Refinery',
];

/**
 * Against somebody who shall be able to win he does not trickle. After the first look at minute 3 he keeps his people together, and around minute 7 (on Easy 10) a dozen or more come at once,
 * before the other one marches; then there is a gap. No smaller wave goes beside that, and what he undertakes meanwhile is rarer than with other houses, and larger.
 */
const fist = ({ great, ventures, firstAttack }: Skill): Partial<Skill> => ({
  firstAttack: firstAttack + 90, great: { ...great, from: great.from - 0.6, every: 6.5, least: great.least * 1.3 },
  ventures: { ...ventures, quiet: ventures.quiet * 2, size: ventures.size * 1.5 },
});

/** Weight and fire: they come seldom, straight at the front, with much, and nobody turns back. */
export const HARKONNEN: Manner = {
  ventures: { saws: 1, ram: 1, burn: 1, poison: 1, gunships: 0.8, colossus: 2 },
  likes: { HKAssault: 1.6, HKFlame: 1.6, HKFlamer: 2, HKLightInf: 0.6, HKInkVine: 1.2, HKBuzzsaw: 0.6, HKGunship: 0.5, HKDevastator: 0.15 },
  waves: { size: 1.6, pause: 2.4 },
  // No raids and no side ways, and however a fight goes, they stay in it. What they have seen they answer with half as much as others: after a wave there is a gap.
  // Three Devastators at home were what most newcomers never got past: whoever is content with a few buildings has them only to walk over to the enemy
  leads: skill => ({
    fronts: 1, aside: false, raids: false, strikesBack: 0, turnsBack: false, giveUp: 0, pullBack: false, dare: skill.dare * 0.7, answers: skill.answers * 0.5, savesForPrize: false,
    ...skill.content < Infinity ? { prized: {} } : { rest: skill.rest, quiet: skill.quiet },
    ...skill.great.gap > 0 ? fist(skill) : {}, // not in the campaign and not on Hard
  }),
  builds: BUILDS,
  end: 'charges',
};
