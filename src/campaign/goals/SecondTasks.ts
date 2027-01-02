/**
 * The second task of a battle for a territory: what the mentat asks for besides the victory, in our own words. It does not
 * decide the battle. The script alone says whether it was done (MissionOutcome); what else it knows stands in its
 * variables, whose numbers are those in decompiled_missions/.
 */
import { ENEMY, PLAYER } from '../../simulation/Diplomacy';
import { Owner } from '../../core/ECS';
import type { Look, Target } from './Look';
import type { Goal } from './StoryGoals';

/** Without a text it has that of the task, and without `done` it is done when the script calls the task done. */
type Step = Omit<Goal, 'id' | 'text'> & { text?: Goal['text'] };

interface Plan {
  /** What the result calls it too: a few words */
  text: string;
  /** Side by side, or one after the other by their `when` */
  steps: Step[];
  /** Nobody can do it any more, and the script keeps that to itself */
  lost?(look: Look): boolean;
  /** It is done, and the script forgets to say so */
  met?(look: Look): boolean;
}

export type SecondTask = Omit<Plan, 'steps'> & { goals: Goal[] };

type Pick = (look: Look) => Target[];

// --- who is meant ---

const units = (...sides: number[]): Pick => look => look.unitsOf(...sides);
const houses = (...sides: number[]): Pick => look => look.buildingsOf(...sides);
const everything = (...sides: number[]): Pick => look => [...look.buildingsOf(...sides), ...look.unitsOf(...sides)];
const things = (...slots: number[]): Pick => look => look.objects(...slots);
const notOurs = (...slots: number[]): Pick => look => look.objects(...slots).filter(look.notOurs);
/** One for all who stand or go together: of the first of these that are still there */
const oneOf = (...choices: Pick[]): Pick => look => choices.map(choice => choice(look)).find(found => found.length > 0)?.slice(0, 1) ?? [];
const both = (...choices: Pick[]): Pick => look => choices.flatMap(choice => choice(look));

// --- what is to be done ---

const flag = (slot: number) => (look: Look): boolean => look.flag(slot);
const not = (slot: number) => (look: Look): boolean => !look.flag(slot);
const never = (): boolean => false;
const isMet = (look: Look): boolean => look.met === true;

const kill = (mark: string, targets: Pick, text?: string): Step => ({ deed: 'destroy', mark, targets, text, count: 'left' });
const destroy = (mark: string, targets: Pick, text?: string): Step => ({ deed: 'destroy', mark, targets, text });
const reach = (mark: string, targets: Pick, text?: string): Step => ({ deed: 'reach', mark, targets, text });
/** Until the script calls the task done */
const protect = (mark: string | undefined, targets: Pick, text?: string): Step => ({ deed: 'protect', mark, targets, text, count: 'health' });
/** The script calls it done from the start, until they have fallen */
const guard = (mark: string, targets: Pick, safe: (look: Look) => boolean = never): Step => ({ ...protect(mark, targets), done: safe });
/** The task is done, and it is missed after all when these are lost */
const keep = (text: string, mark: string | undefined, targets: Pick, safe: (look: Look) => boolean = never): Step => ({ ...protect(mark, targets, text), when: look => isMet(look) && !safe(look), done: never });

// --- tasks that several scripts ask for ---

const spy = (name: string, man: number, lost?: Plan['lost']): Plan => ({
  text: `Catch the ${name} alive`, lost,
  steps: [reach(name, things(man), `Catch the ${name} alive: send somebody to him`), keep(`Keep the ${name} alive`, name, things(man))],
});

const medicine = (vehicle: number): Plan => ({ text: 'Stop the medical vehicle', steps: [destroy('Medical vehicle', things(vehicle), 'Stop the medical vehicle: it must not reach the enemy base')] });

const refinery = (place: number, barracks: number, kept: number[]): Plan => ({
  text: 'Take the refinery with an engineer',
  steps: [
    { deed: 'take', mark: 'Refinery', targets: notOurs(place) },
    keep(kept.length > 1 ? 'Keep the refinery and the barracks standing' : 'Keep the refinery standing', undefined, things(...kept)),
    { deed: 'take', extra: true, text: 'Take the barracks as well', mark: 'Barracks', targets: notOurs(barracks), when: look => look.objects(barracks).length > 0, done: look => look.objects(barracks).some(eid => !look.notOurs(eid)) },
  ],
});

const outpost = (place: number): Plan => ({
  text: 'Take the outpost with an engineer',
  steps: [{ deed: 'take', mark: 'Outpost', targets: notOurs(place) }, keep('Keep the outpost standing', 'Outpost', things(place))],
});

const carryalls = (place: number, taken: number, over: number, take: Step): Plan => ({
  text: 'Call in the Carryalls', lost: flag(over),
  steps: [{ ...take, done: flag(taken) }, { ...protect('Outpost', things(place), 'Hold the outpost until the Carryalls land'), when: flag(taken) }],
});

const observers = (targets: Pick): Plan => ({ text: 'Kill the Tleilaxu observers', steps: [kill('Observers', targets)] });

interface Raid {
  army: number;
  /** When it sets out against the enemy, when it turns against the player, and whether the second part of it has come for that */
  start: number;
  turn: number;
  second: number;
}

/** The script waits for the second part of the army, which never comes when the first fell before it had reached the enemy. */
const isOver = ({ army, start, turn, second }: Raid) => (look: Look): boolean =>
  !look.flag(second) && look.tick > look.number(start) + 25 && look.tick > look.number(turn) && look.unitsOf(army).length === 0;

const raid = (who: Raid): Plan => ({ text: 'Kill every Tleilaxu who comes', met: isOver(who), steps: [kill('Tleilaxu', units(who.army))] });

/** They hide among the people of a village, and change when somebody comes near */
const hidden = (who: Raid, village: [number, number], visited: number, changed: number): Plan => ({
  text: 'Kill every Tleilaxu', met: look => look.flag(changed) && look.unitsOf(...village).length === 0 && isOver(who)(look),
  steps: [
    kill('Tleilaxu', look => look.unitsOf(who.army, ...(look.flag(changed) ? village : []))),
    { ...reach('Village', oneOf(units(village[0]), units(village[1])), 'Look into the village'), when: not(visited), done: flag(visited) },
  ],
});

const patrol = (sides: number[], begun: number, end: number, text: string): Plan => ({
  text,
  steps: [{
    ...kill('Sardaukar', units(...sides)), until: look => (look.flag(begun) ? look.number(end) : undefined),
    done: look => isMet(look) || (look.flag(begun) && look.unitsOf(...sides).length === 0),
  }],
});

const harvester = (told: number, lost: Plan['lost'], isComing: (look: Look) => boolean = () => true, ...before: Step[]): Plan => ({
  text: 'Bring back the stolen harvester', lost,
  steps: [
    ...before,
    {
      deed: 'take', mark: 'Stolen harvester', targets: things(3), when: isComing,
      text: look => (isMet(look) ? 'Bring back the stolen harvester' : look.objects(3).length > 0 && look.unitsOf(7).length === 0 ? 'Go to the stolen harvester' : 'Kill the guards of the stolen harvester'),
    },
    {
      deed: 'reach', danger: true, text: 'Drive the harvester with the bomb away', mark: 'Bomb', targets: things(3), done: never,
      when: look => look.flag(2) && look.tick >= look.number(8) - told && look.tick < look.number(8), until: look => look.number(8),
    },
  ],
});

/** Three transports one after the other; in the third there is a bomb */
const transports = (cars: [number, number, number], arrived: [number, number, number], disarmed: number, base: number, exploded: number): Plan => {
  const isHeld = (look: Look): boolean => look.flag(arrived[1]) && !look.flag(disarmed), now = (look: Look): number => arrived.findIndex(slot => !look.flag(slot));
  return {
    text: 'Bring three transports to the Ixians',
    lost: look => look.flag(exploded) || (look.tick > 100 && now(look) >= 0 && look.objects(cars[now(look)]).length === 0),
    steps: [
      { deed: 'reach', mark: oursOr('Transport', 'Ixian base'), targets: look => look.objects(...cars.filter((_, i) => i === now(look)), base), when: look => !isHeld(look), count: look => `${arrived.filter(slot => look.flag(slot)).length} of 3` },
      { ...protect('Bomb', things(cars[2]), 'Keep the third transport away from the Ixians'), danger: true, when: isHeld, done: never },
      keep('Keep the Ixian base standing', 'Ixian base', things(base)),
    ],
  };
};

/** The player's own ones, and where they have to go */
function oursOr(own: string, other: string): (target: Target) => string {
  return target => (typeof target === 'number' && Owner.playerId[target] === PLAYER ? own : other);
}

const ghola = (men: number[], hosts: Pick, place: string, lost?: Plan['lost']): Plan => ({
  text: `Bring the ghola to the ${place}`, lost,
  steps: [{ deed: 'reach', mark: oursOr('Ghola', place), targets: both(things(...men), hosts) }],
});

/** So many they build for the spice, one after the other, and then they want some more of it */
const INFILTRATORS = 5;
/** In the mission with the convoy, in steps */
const GHOLAS_COME = 3800;

// --- all of them ---

const PLANS: Record<string, Plan> = {
  // Atreides
  ATP1M1FR: { text: 'Protect the Fremen camp', steps: [guard('Fremen camp', oneOf(things(0), houses(1), units(1)))] },
  ATP1M3SA: {
    text: 'Help the Sardaukar',
    steps: [
      { ...protect('Sardaukar', oneOf(houses(2)), 'Leave the Sardaukar in peace'), when: not(19), done: never },
      { ...kill('Scouts', units(4), 'Attack the scouts who follow the Sardaukar'), when: flag(19) },
    ],
  },
  ATP1M4FR: { text: 'Find the Fremen guide', lost: flag(11), steps: [reach('Fremen guide', things(5), 'Find the Fremen guide: send somebody to him')] },
  ATP1M6FR: { text: 'Free the captured Fremen', lost: look => look.unitsOf(14).length === 0, steps: [reach('Prisoners', oneOf(units(14)), 'Break the wall around the captured Fremen')] },
  ATP1M7FR: { text: 'Kill the general in his outpost', steps: [destroy('General', things(3), 'Kill the general in his outpost: the enemy retreats then')] },
  ATP1M9GN: {
    text: 'Rescue the commander',
    steps: [
      { ...reach('Commander', things(21), 'Rescue the commander: send somebody to him'), done: flag(6), count: 'health' },
      { ...reach('Commander', things(21), 'Bring the commander to your base'), when: flag(6), count: 'health' },
      keep('Keep the commander alive', 'Commander', things(21)),
    ],
  },
  ATP1M11OR: spy('Ordos agent', 2),
  ATP1M12GN: medicine(5),
  ATP1M16AT: refinery(1, 2, [1]),
  ATP1M18SA: patrol([0, 1, 2], 7, 9, 'Kill the whole Sardaukar patrol'),
  ATP1M19GN: carryalls(1, 24, 22, { deed: 'take', text: 'Take the outpost with an engineer', mark: 'Outpost', targets: notOurs(1) }),
  ATP1D4FR: { text: 'Kill the pursuers of the Fremen', steps: [{ ...kill('Pursuers', units(1)), when: flag(4) }] },
  ATP1D6FR: { text: 'Protect the Fremen camp', steps: [guard('Fremen camp', oneOf(houses(3)))] },
  ATP1D7FR: {
    text: 'Free the captured Fremen', lost: look => look.unitsOf(6).length === 0,
    steps: [
      { ...kill('Raiders', units(7), 'Kill the raiders who hold the Fremen'), when: look => !look.flag(8) && look.unitsOf(7).length > 0 },
      reach('Prisoners', oneOf(units(6))),
    ],
  },
  ATP2M1FR: { text: 'Protect the Fremen camp', steps: [protect('Fremen camp', things(14)), kill('Gholas', units(2, 3, 4), 'Kill the gholas')] },
  ATP2M3SA: { text: 'Wipe out the Tleilaxu base', steps: [kill('Tleilaxu', everything(14))] },
  ATP2M4IX: {
    text: 'Save the Ixians from the revolt',
    steps: [
      kill('Rebels', units(0, 2, 4), 'Put down the Ixian revolt'),
      protect('Research centre', things(14), 'Keep the research centre standing'),
      keep('Keep the Ixian scientists alive', 'Ixians', oneOf(units(1))),
    ],
  },
  ATP2M7FR: {
    text: 'Protect the Fremen camp',
    steps: [protect('Fremen camp', oneOf(houses(4), units(4))), { ...kill('Bandits', units(2, 3), 'Kill the bandits'), when: look => look.unitsOf(2, 3).length > 0 }],
  },
  ATP2M11SM: harvester(200, look => look.flag(5) && look.objects(3).length === 0, flag(5), {
    deed: 'hold', text: 'Have fifteen units: then the convoy with our harvester comes', when: not(5), done: never, count: look => `${look.all(PLAYER).units.length} of 15`,
  }),
  ATP2M13IX: observers(things(24, 26, 27, 28, 29)),
  ATP2M16TL: hidden({ army: 1, start: 41, turn: 42, second: 46 }, [2, 3], 7, 52),
  ATP2M19IX: {
    text: 'Deliver spice to the Ixian refinery', lost: look => look.named(look.number(0), 'IXRefinery').length === 0,
    steps: [{ ...reach('Ixian refinery', look => look.named(look.number(0), 'IXRefinery'), 'Deliver spice to the Ixian refinery: send a harvester in'), count: look => `${Math.min(3000, Math.floor(look.moneyOf(0)))} of 3000` }],
  },
  ATP2D1FR: spy('Ordos agent', 2, flag(8)),
  ATP2D7FR: {
    text: 'Look after the Fremen survivors',
    steps: [
      { ...reach('Fremen', oneOf(units(0)), 'Go to the Fremen survivors'), when: not(1) },
      { ...protect('Fremen', oneOf(units(0)), 'Escort the Fremen to your base'), count: undefined, when: look => look.flag(1) && !look.flag(21) },
      { ...kill('Face dancers', units(0), 'Kill the face dancers'), when: flag(21) },
    ],
  },
  ATP2D16TL: { text: 'Attack the Tleilaxu observers', steps: [kill('Observers', units(1))] },
  ATP3M1FR: {
    text: 'Save the Fremen ecologist',
    steps: [
      reach('Ecologist', things(0), 'Find the Fremen ecologist: send somebody to him'),
      { ...reach('Ecologist', things(0), 'Bring the ecologist to your base'), when: flag(9), done: flag(10), count: 'health' },
    ],
  },
  ATP3M3FR: { text: 'Protect the Fremen refugees', steps: [{ ...guard('Refugees', oneOf(units(0)), flag(23)), count: undefined }] },
  ATP3M5TL: { text: 'Kill the Tleilaxu envoy', steps: [destroy('Envoy', things(6))] },
  ATP3M8TL: { text: 'Kill every Tleilaxu who helps him', steps: [kill('Tleilaxu', look => look.named(ENEMY, 'TLLeech', 'TLContaminator'))] },
  ATp3M10FR: { text: 'Help the Fremen against the Tleilaxu', lost: look => everything(1)(look).length === 0, steps: [destroy('Tleilaxu', oneOf(everything(1)))] },
  ATP3D1FR: raid({ army: 1, start: 41, turn: 42, second: 46 }),
  ATP3D10FR: { text: 'Protect the Fremen refugees', steps: [{ ...guard('Refugees', oneOf(units(0))), count: undefined }] },

  // Harkonnen
  HKP1M1FR: { text: 'Kill every Fremen who comes', steps: [kill('Fremen', units(0, 1, 2))] },
  HKP1M2FR: { text: 'Take the Fremen alive', steps: [reach('Fremen', oneOf(units(10)), 'Kill the guards and take the Fremen alive'), { ...keep('Keep the captives alive', 'Captives', oneOf(units(10)), flag(21)), count: undefined }] },
  HKP1M4SA: {
    text: 'Win the respect of the Sardaukar',
    steps: [{ ...kill('Sardaukar', units(0, 23), 'Beat the Sardaukar who test you'), when: not(2) }, { deed: 'destroy', text: 'Attack the enemy beside the Sardaukar', when: flag(2) }],
  },
  HKP1M5SA: { text: 'Protect the Sardaukar base', steps: [guard('Sardaukar base', oneOf(things(0), houses(1)), flag(32))] },
  HKP1M6SA: { text: 'Kill the ghola, spare his Sardaukar', lost: flag(5), steps: [destroy('Ghola', things(9))] },
  HKP1M7HK: { text: 'Let no refugee escape', lost: flag(1), steps: [kill('Refugees', units(0))] },
  HKP1M10OR: spy('Ordos spy', 2),
  HKP1M11GN: medicine(1),
  HKP1M15HK: refinery(1, 2, [1]),
  HKP1M17SA: patrol([1, 2, 3], 8, 10, 'Kill the Sardaukar commander and his men'),
  HKP1M18GN: carryalls(1, 17, 15, reach('Outpost', things(1), 'Reach the outpost in time')),
  HKP1D1FR: { text: 'Kill the Fremen beside the Sardaukar', lost: look => look.flag(9) && look.unitsOf(1).length === 0, steps: [kill('Fremen', units(0))] },
  HKP1D4SA: { text: 'Beat off the Fremen raids', steps: [kill('Fremen', units(0))] },
  HKP1D5SA: { text: 'Wipe out the Fremen camp', steps: [kill('Fremen', both(everything(1), units(2)))] },
  HKP1D6SA: { text: 'Destroy the Ordos convoy', lost: look => look.flag(8) || look.flag(11), steps: [kill('Convoy', units(1))] },
  HKP1D7HK: { text: 'Destroy the whole town', steps: [{ ...destroy('Town', houses(3)), count: 'done' }] },
  HKP2M9IX: { text: 'Rescue the Ixian scientists', steps: [reach('Scientists', oneOf(things(0, 1, 2)), 'Rescue the Ixian scientists: send somebody to them'), { ...keep('Keep an Ixian scientist alive', 'Scientist', things(0, 1, 2)), count: 'left' }] },
  HKP2M12SM: harvester(400, look => look.flag(15) || look.flag(16)),
  HKP2M14IX: { text: 'Kill the Tleilaxu scientist', steps: [destroy('Scientist', things(12))] },
  HKP2M16IX: transports([8, 9, 10], [2, 3, 4], 11, 24, 23),
  HKP2M17TL: hidden({ army: 1, start: 42, turn: 43, second: 47 }, [2, 3], 8, 46),
  // Four waves, and then the mentat says that nobody needs to guard it any more
  HKP2M20TL: { text: 'Protect the Tleilaxu flesh vat', met: flag(17), steps: [guard('Flesh vat', things(3))] },
  HKP2M21TL: { text: 'Protect the Tleilaxu flesh vat', met: flag(12), steps: [guard('Flesh vat', things(2))] },
  HKP2D9IX: { text: 'Help to destroy the Tleilaxu base', lost: flag(6), steps: [kill('Tleilaxu', houses(3))] },
  HKP2D17TL: { text: 'Kill the Ixian agent', steps: [destroy('Ixian agent', things(0))] },
  HKP2D21TL: { text: 'Wipe out the Fremen camp', steps: [kill('Fremen', both(everything(15), units(16)))] },
  HKP3M3TL: outpost(6),
  HKP3M5HK: { text: 'Kill the technician, spare his tanks', steps: [destroy('Technician', things(5))] },
  HKP3M8SA: { text: 'Destroy the Tleilaxu base', steps: [kill('Tleilaxu', houses(1))] },
  HKP3M10FR: { text: 'Help the Tleilaxu against the Fremen', steps: [kill('Fremen', units(0), 'Attack the Fremen'), keep('Keep the Tleilaxu base alive', 'Tleilaxu base', oneOf(everything(1)), flag(9))] },
  HKP3D10FR: { text: 'Destroy the whole town', steps: [{ ...destroy('Town', houses(5)), count: 'done' }] },

  // Ordos
  ORP1M1FR: {
    text: 'Attack the convoy with gholas only', lost: flag(23),
    steps: [
      { ...protect('Convoy', oneOf(units(0)), 'Leave the convoy alone until our gholas come'), count: undefined, when: look => look.tick <= GHOLAS_COME },
      { deed: 'destroy', mark: oursOr('Gholas', 'Convoy'), targets: both(oneOf(units(0)), oneOf(things(47, 48, 49, 50, 51, 52, 53))), when: look => look.tick > GHOLAS_COME },
    ],
  },
  ORP1M3SA: { text: 'Send only the gholas to the Sardaukar', steps: [{ deed: 'reach', mark: oursOr('Gholas', 'Sardaukar'), targets: both(oneOf(houses(1)), oneOf(things(19, 20, 21, 22, 23, 24, 25, 26))) }] },
  ORP1M4HK: ghola([11], oneOf(units(1)), 'Sardaukar'),
  ORP1M5FR: ghola([0], oneOf(units(1)), 'Fremen camp'),
  ORP1M6SA: ghola([0], oneOf(things(13), units(2)), 'Sardaukar', look => look.flag(23) || look.flag(24)),
  ORP1M9GN: medicine(1),
  ORP1M13OR: refinery(2, 3, [2, 3]),
  ORP1M15SA: { text: 'Kill the Sardaukar commander', steps: [destroy('Commander', things(4))] },
  ORP1M16GN: carryalls(1, 27, 24, { deed: 'take', text: 'Take the outpost with an engineer', mark: 'Outpost', targets: notOurs(1) }),
  ORP1D4HK: ghola([3, 4], oneOf(units(0), units(1), units(2)), 'Sardaukar', flag(25)),
  ORP1D5FR: { text: 'Protect the false prophet', lost: flag(14), steps: [protect('Prophet', things(6))] },
  ORP2M4OR: { text: 'Catch the enemy agent alive', steps: [reach('Agent', things(4), 'Catch the enemy agent alive: send somebody to him'), keep('Keep the agent alive', 'Agent', things(4), flag(15))] },
  ORP2M5SM: { text: 'Wipe out the smugglers', steps: [kill('Smugglers', both(everything(0), units(1)))] },
  ORP2M6TL: { text: 'Kill the Sardaukar squads', steps: [kill('Sardaukar', units(2))] },
  ORP2M7IX: { text: 'Put down the Ixian revolt', steps: [kill('Rebels', units(0, 3)), { ...protect('Research centre', things(11), 'Keep the research centre standing'), done: never }] },
  ORP2M9TL: { text: 'Attack the village', steps: [kill('Village', units(1))] },
  ORP2M14IX: {
    text: 'Deliver spice to the Ixian refinery', lost: flag(11),
    steps: [{
      ...reach('Ixian refinery', things(10)), count: look => { const want = look.number(6) < INFILTRATORS ? 3000 : 5000; return `${Math.min(want, Math.floor(look.moneyOf(0)))} of ${want}`; },
      text: look => `Send spice to the Ixian refinery: ${look.number(6) < INFILTRATORS ? `Infiltrator ${look.number(6) + 1} of ${INFILTRATORS}` : 'the last load'}`,
    }],
  },
  ORP2M15IX: observers(units(1)),
  ORP2M17IX: transports([7, 8, 9], [1, 2, 3], 10, 28, 26),
  ORP2M18TL: hidden({ army: 1, start: 45, turn: 46, second: 16 }, [2, 3], 7, 49),
  ORP2D4OR: {
    text: 'Let no traitor escape', lost: look => (look.flag(11) && !look.flag(18)) || (look.flag(12) && !look.flag(19)) || look.flag(13),
    steps: [kill('Traitors', units(7))],
  },
  ORP2D5SM: {
    text: 'Protect the convoy of the smugglers',
    steps: [protect('Smugglers', things(15, 16, 17)), keep('Protect the second convoy', 'Smugglers', things(15, 16, 17), look => !look.flag(38) || look.objects(15, 16, 17).length === 0)],
  },
  ORP2D6TL: { text: 'Kill everybody in the settlement', steps: [kill('Settlers', units(6))] },
  ORP2D8GN: { text: 'Search the wreck of the Carryall', steps: [reach('Wreck', look => [look.place(0)])] },
  ORP2d8GNwin: {
    text: 'Protect the starport of the smugglers',
    steps: [
      protect('Starport', things(14)),
      { ...kill('Tleilaxu', units(0), 'Kill the Tleilaxu raiders'), when: look => look.unitsOf(0).length > 0 },
      keep('Keep the starport standing', 'Starport', things(14)),
    ],
  },
  ORP2D15IX: {
    text: 'Protect the Ixian convoy', lost: look => look.flag(11) && look.objects(2, 3, 4, 5, 6).length === 0,
    steps: [
      { deed: 'hold', text: 'Build seven structures: then an Ixian convoy comes', when: not(11), count: look => `${look.all(PLAYER).buildings.length} of 7`, done: flag(11) },
      { ...protect('Ixian convoy', look => [2, 3, 4, 5, 6].filter(slot => !look.flag(slot + 18)).flatMap(slot => look.objects(slot))), count: undefined, when: flag(11) },
    ],
  },
  ORP2D18TL: observers(units(1)),
  ORP3M2TL: { text: 'Capture the Tleilaxu convoy', steps: [kill('Guards', units(0, 1, 2, 3), 'Kill the guards of the convoy, spare the transports')] },
  ORP3M5FR: { text: 'Warn the Fremen, do not attack them', steps: [reach('Fremen camp', oneOf(houses(0), units(0)))] },
  ORP3M6SA: { text: 'Destroy the Tleilaxu convoy', steps: [kill('Convoy', units(0))] },
  ORP3M10TL: outpost(7),
  ORP3M11FR: { text: 'Wipe out the Fremen camp', steps: [kill('Fremen', both(things(15), units(0, 1, 2, 3)))] },
  ORP3D2TL: {
    // The game has a text for its success, but the script never comes to one
    text: 'Capture the Tleilaxu convoy', met: flag(35),
    steps: [{ ...reach('Convoy', oneOf(units(0))), when: not(4) }, { ...kill('Tleilaxu', units(0), 'It is a trap: kill them all'), when: flag(4) }],
  },
  ORP3D10TL: raid({ army: 1, start: 41, turn: 42, second: 46 }),
  ORP3D11FR: { text: 'Join the fight at the Tleilaxu base', steps: [destroy('Tleilaxu', oneOf(everything(1)))] },
};

/** What a battle for a territory warns of besides, by script in small letters. The briefing does not speak of it: nobody knows yet */
const BOMB: Goal = {
  id: 'bomb', deed: 'destroy', danger: true, text: 'Shoot the harvester with the bomb before it reaches your base', mark: 'Bomb',
  targets: look => look.objects(5).filter(eid => look.isEnemy(eid)), when: look => look.objects(5).some(eid => look.isEnemy(eid)), done: never,
};
const DANGERS: Record<string, Goal[]> = { atp2d11sm: [BOMB], hkp2d12sm: [BOMB] };

export const dangersOf = (script: string | null): Goal[] => DANGERS[script?.toLowerCase() ?? ''] ?? [];

const TASKS = new Map<string, SecondTask>(Object.entries(PLANS).map(([script, { text, steps, lost, met }]) => [script.toLowerCase(), {
  text, lost, met, goals: steps.map((step, i) => ({ done: isMet, ...step, id: `second${i}`, text: step.text ?? text })),
}]));

export const secondTaskOf = (script: string | null): SecondTask | null => TASKS.get(script?.toLowerCase() ?? '') ?? null;
