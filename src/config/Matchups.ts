/**
 * Who beats whom by the numbers of the fight itself: how far a gun reaches, and how much of its damage is left on the
 * armour it hits. Nothing here is advice written by hand.
 */
import { perSalvo, type Arsenal, type Loadout } from '../simulation/combat/Arsenal';
import { TILE_SIZE } from '../utils/MathUtils';
import { getShortName } from './DisplayNames';

/** Tiles that somebody has to reach farther to shoot first, at what stands still and at what comes towards him */
const FARTHER_THAN_A_TURRET = 1, FARTHER_THAN_A_UNIT = 2;
/** Less than this share of its damage and a weapon can hardly hurt, more than this and it is meant for that armour */
const HARDLY = 0.2, MEANT = 0.3;
/** Units for so much money have to destroy the enemy in so many seconds, or they are no answer to him */
const PURSE = 1000, IN_TIME = 30;
const STEPS_PER_SECOND = 25;

const defOf = ({ unit, building }: Loadout) => (unit ?? building)!;

/** The guns of one that can hit the other, with the share of their damage that arrives. */
function against(armours: readonly string[], one: Loadout, other: Loadout): { reach: number; share: number; perSecond: number }[] {
  const armour = armours.indexOf(defOf(other).armour), flies = other.unit?.canFly ?? false;
  return one.guns.filter(gun => (flies ? gun.hitsAir : gun.hitsGround)).map(gun => {
    const share = gun.versus[armour] ?? 1;
    return { reach: gun.range / TILE_SIZE, share, perSecond: perSalvo(gun) * share / gun.reload * STEPS_PER_SECOND };
  });
}

/**
 * Where the numbers are clear: which of these units outranges an enemy, or has an armour that he can hardly scratch.
 * Null where it depends. The first of equal choices is taken, so put those first that the player can have soonest.
 */
export function answerTo(arsenal: Arsenal, armours: readonly string[], enemy: string, choices: readonly string[]): string | null {
  const of = (name: string): Loadout | undefined => arsenal.loadouts[arsenal.indexOf(name)];
  const foe = of(enemy);
  if (!foe || foe.guns.length === 0) return null;
  const good = choices.flatMap(name => {
    const own = of(name), cost = own?.unit?.cost ?? 0;
    if (!own || cost <= 0) return [];
    const hits = against(armours, own, foe).filter(gun => gun.share >= MEANT && defOf(foe).health / (gun.perSecond * PURSE / cost) <= IN_TIME);
    if (hits.length === 0) return [];
    const back = against(armours, foe, own);
    return [{ name, farther: Math.max(...hits.map(gun => gun.reach)) - Math.max(0, ...back.map(gun => gun.reach)), isSafe: back.every(gun => gun.share <= HARDLY) }];
  });
  const reaches = good.find(({ farther }) => farther >= (foe.unit ? FARTHER_THAN_A_UNIT : FARTHER_THAN_A_TURRET));
  if (reaches) return `${plural(getShortName(reaches.name))} reach farther than ${plural(getShortName(enemy))}`;
  const safe = good.find(({ isSafe }) => isSafe);
  return safe ? `${plural(getShortName(enemy))} can hardly hurt ${plural(getShortName(safe.name))}` : null;
}

/** "Buzzsaws", and "Infantry" as it is. */
export function plural(name: string): string {
  if (/(infantry|fremen|sardaukar|walker unit)$/i.test(name) || /s$/.test(name)) return name;
  if (/(x|ch|sh)$/.test(name)) return `${name}es`;
  return /[^aeiou]y$/.test(name) ? `${name.slice(0, -1)}ies` : `${name}s`;
}
