/**
 * What the player has to do in the missions of the story, in his words: the
 * original says most of it once, in a sentence, and its scripts know the rest.
 * Each goal says from when on it holds, who or what is meant, and when it is done.
 */
import { HOUSE_NAMES, type House } from '../Arrakis';
import type { Look, Target } from './Look';

/** What is to be done with the target */
export type Deed = 'destroy' | 'take' | 'reach' | 'protect' | 'hold';

export interface Goal {
  id: string;
  deed: Deed;
  /** One line, without a full stop */
  text: string | ((look: Look) => string);
  /** The word at the mark; without it the name of what stands there */
  mark?: string | ((target: Target) => string);
  /** Who or what is still meant */
  targets?(look: Look): Target[];
  /** Which of them have a mark, if not all */
  marked?(look: Look): Target[];
  /** It holds from this moment on */
  when?(look: Look): boolean;
  /** Without this it is done when none of its targets is left */
  done?(look: Look): boolean;
  /** How it is counted: those that are done, those that are left, the health of the one target, or in words of its own */
  count?: 'done' | 'left' | 'health' | ((look: Look) => string);
  /** The tick until which one has to hold out */
  until?(look: Look): number | undefined;
  /** It helps and is not needed */
  extra?: true;
  /** Something bad happens otherwise */
  danger?: true;
  /** Where the targets are is not told before the player has been there: only about where */
  search?: true;
}

export interface Story {
  win: string;
  lose: string;
  /** Nobody shoots by himself at a building that is no goal: on a ship they stood for minutes before the frigate that they had come to free */
  sparesTheRest?: true;
  goals: Goal[];
}

/** One of them took nine tenths of a yard and a factory that had just been retaken, and the player thought that his own men had shot them */
const BOMB_CAR = 'INTLTransport';
const NO_BASE = 'You lose when you have neither a structure nor an MCV.';

const heighliners: Record<string, Story> = {
  'HHK Heighliner Mission': {
    win: 'To win, destroy all enemy frigates. Then bring one man to a Harkonnen frigate.',
    lose: 'You lose when your last man falls or the ship leaves first.',
    sparesTheRest: true,
    goals: [
      {
        id: 'frigates', deed: 'destroy', text: 'Destroy the enemy frigates', mark: 'Frigate', count: 'done',
        targets: look => look.enemies('ATFactoryFrigate', 'ORFactoryFrigate'),
      },
      {
        id: 'back', deed: 'reach', text: 'Then go aboard a Harkonnen frigate, before the ship leaves', mark: 'Harkonnen frigate',
        targets: look => [look.place(20), look.place(10)], marked: look => (look.flag(27) ? [look.place(20), look.place(10)] : []), done: look => look.flag(22),
      },
    ],
  },
  'Atreides Heighliner Mission': {
    win: 'To win, kill the guards of the general\'s frigate and bring one man there. Every crew you free on the way fights for you.',
    lose: 'You lose when your last man falls or the general\'s frigate is destroyed.',
    sparesTheRest: true,
    goals: [
      {
        id: 'crews', deed: 'reach', text: 'Free the captured frigates: kill the guards, then go there', mark: 'Captured frigate', count: 'done',
        when: look => look.tick >= 550,
        targets: look => ([[20, 1], [21, 2], [22, 3], [23, 4], [25, 6]] as const).filter(([freed]) => !look.flag(freed)).map(([, at]) => look.place(at)),
      },
      { id: 'general', deed: 'reach', text: 'Free the general: kill his guards, then go to his frigate', mark: 'General', when: look => look.flag(25), targets: look => [look.place(8)], done: look => look.flag(26) },
      { id: 'frigate', deed: 'protect', text: 'Keep the general\'s frigate whole', mark: 'General\'s frigate', count: 'health', when: look => look.tick >= 550, targets: look => look.objects(33), done: () => false },
      { id: 'tanks', deed: 'reach', text: 'Go to the three captured tanks: they join you', mark: 'Tanks', extra: true, when: look => look.flag(25), targets: look => look.unitsOf(18).filter(look.notOurs).slice(0, 1), done: look => look.flag(27) },
    ],
  },
  'Ordos Heighliner Mission': {
    win: 'To win, bring an engineer into the oxygen generator.',
    lose: 'You lose when both engineers fall or the oxygen generator is destroyed.',
    sparesTheRest: true,
    goals: [
      { id: 'oxygen', deed: 'take', text: 'Bring an engineer into the oxygen generator', mark: 'Oxygen generator', targets: look => look.objects(16).filter(look.notOurs), done: look => look.flag(17) },
      { id: 'transport', deed: 'destroy', text: 'Kill the two guards at the transport: it joins you', mark: 'Transport', extra: true, targets: look => (look.flag(34) ? [] : look.objects(32)), done: look => look.flag(34) },
    ],
  },
};

const homeworlds: Record<string, Story> = {
  'DAT Save The Duke': {
    win: 'To win, bring the Duke to the base, hold out there until help comes, and kill the last attackers.',
    lose: 'You lose when the Duke falls.',
    goals: [
      { id: 'duke', deed: 'protect', text: 'Keep the Duke alive', mark: 'Duke', targets: look => look.objects(65), done: () => false },
      { id: 'base', deed: 'reach', text: 'Bring your men to the base', mark: 'Base', when: look => !look.flag(25), targets: look => look.objects(68), done: look => look.flag(24) },
      { id: 'carryall', deed: 'reach', text: 'Go to the Carryall', mark: 'Carryall', when: look => look.flag(34) && !look.flag(25), targets: look => look.objects(67), done: look => look.flag(35) },
      { id: 'wait', deed: 'hold', text: 'The Carryall is lost. Hold the base', when: look => look.flag(35) && !look.flag(25) && !look.flag(32), until: look => look.number(46) },
      { id: 'second', deed: 'reach', text: 'The base is lost. Go to the second one', mark: 'Second base', when: look => look.flag(32), targets: look => look.objects(76), done: look => look.flag(25) },
      { id: 'hold', deed: 'hold', text: 'Hold this base until the last attack', when: look => look.flag(25), until: look => look.number(53), done: look => look.tick > look.number(53) },
      { id: 'last', deed: 'destroy', text: 'Kill the last attackers', mark: 'Attackers', count: 'left', when: look => look.flag(25) && look.tick > look.number(53) + 1, targets: look => look.unitsOf(14, 15, 16) },
    ],
  },
  'Ordos Homeworld Defense': {
    win: 'To win, kill every Tleilaxu and take or destroy all their buildings.',
    lose: 'You lose when the Great Hall falls or your last unit does. When the clock has run out, transports full of explosives drive at the hall.',
    goals: [
      { id: 'yard', deed: 'take', text: 'First retake our Construction Yard and Factory with engineers', count: 'done', targets: look => look.objects(111, 112).filter(look.notOurs) },
      {
        id: 'hall', deed: 'protect', mark: 'Great Hall', count: 'health', targets: look => look.objects(106), done: () => false,
        // The clock counts to the last attack only. Who built up in peace until then lost the hall to a few leeches at half time
        text: look => look.tick > 5000 && look.isAttacked(...look.objects(106)) ? 'The Tleilaxu destroy the Great Hall now: drive them away' : 'Keep the Great Hall standing',
      },
      {
        id: 'bombs', deed: 'destroy', danger: true, text: 'Transports full of explosives: shoot them from far away', mark: 'Explosives',
        when: look => look.enemies(BOMB_CAR).some(look.isNearMen), targets: look => look.enemies(BOMB_CAR).filter(look.isNearMen), done: look => look.enemies(BOMB_CAR).length === 0,
      },
      { id: 'outposts', deed: 'take', text: 'Take both outposts with engineers: their turrets join you', mark: 'Outpost', count: 'done', extra: true, targets: look => look.objects(107, 108).filter(look.notOurs) },
      {
        id: 'nests', deed: 'destroy', text: 'Destroy the buildings of the Tleilaxu', mark: 'Tleilaxu building', count: 'left',
        // The two windtraps of the yard join the player with it, and have to fall when one of the two has been destroyed
        targets: look => look.buildingsOf(1, 10, 11).filter(eid => !look.objects(...look.objects(111, 112).length === 2 ? [109, 110, 111, 112] : [111, 112]).includes(eid)),
      },
      { id: 'men', deed: 'destroy', text: 'Kill every Tleilaxu', mark: 'Tleilaxu', count: 'left', search: true, targets: look => look.unitsOf(1, 2, 3, 4, 6, 10, 11) },
    ],
  },
};

/** The Ordos and the Harkonnen home world are won with a few great buildings, and with the MCV that could build them again. */
const assault = (house: House, buildings: string[], names: string, more: Goal[] = []): Story => ({
  win: `To win, destroy ${names} of House ${HOUSE_NAMES[house]}.`,
  lose: NO_BASE,
  goals: [{
    id: 'heart', deed: 'destroy', text: `Destroy ${names}`, count: 'done', search: true,
    targets: look => look.enemies(...buildings, 'MCV'),
  }, ...more],
});

const prisoners = (side: number, freed: number): Goal => ({
  id: 'prisoners', deed: 'reach', text: 'Break the wall around the Fremen: they join you', mark: 'Fremen', extra: true,
  when: look => look.unitsOf(side).some(eid => look.explored(eid)) || look.flag(freed), targets: look => look.unitsOf(side).slice(0, 1), done: look => look.flag(freed),
});

const ordos = assault('OR', ['ORConYard', 'ORINhall', 'ORPalace'], 'the construction yard, the Great Hall, and any palace or MCV');
const harkonnen = assault('HK', ['HKConYard', 'HKPalace'], 'the construction yard, every palace and every MCV', [prisoners(25, 27)]);

const assaults: Record<string, Story> = {
  'Ordos homeworld assault': ordos,
  'Ordos homeworld assault _Atreides': ordos,
  'Harkonnen homeworld assault_AT': harkonnen,
  'Harkonnen homeworld assault_OR': harkonnen,
};

const civilWar: Record<string, Story> = {
  'HHK Civil War Attack Mission': {
    win: 'To win, destroy Copec\'s palace.',
    lose: NO_BASE,
    goals: [{ id: 'palace', deed: 'destroy', text: 'Destroy Copec\'s palace', mark: 'Palace', targets: look => look.objects(36) }],
  },
  'HHK Civil War Defence Mission': {
    win: 'To win, destroy every structure of the rebels.',
    lose: 'You lose when your palace falls.',
    goals: [
      { id: 'palace', deed: 'protect', text: 'Keep your palace standing', mark: 'Palace', targets: look => look.objects(27), done: () => false },
      { id: 'rebels', deed: 'destroy', text: 'Destroy every structure of the rebels', mark: 'Rebels', count: 'left', search: true, when: look => look.tick >= 500, targets: look => look.buildingsOf(2) },
    ],
  },
};

/** When the first of the two armies has set out, in all three */
const MARCHED = 37;

/** The Worm sleeps among eight refineries, and with each that falls the script weakens it. */
const lastBattle = (worm: number, cannon: number, told: number, clock: number, factories: number[]): Story => ({
  win: 'To win, kill the Emperor Worm. Each refinery around it that falls makes it weaker.',
  lose: 'You lose when the Worm wakes: your first shot there starts the clock. You lose as well when you have neither a structure nor an MCV.',
  goals: [
    { id: 'worm', deed: 'destroy', text: look => `Kill the Emperor Worm${look.flag(clock) ? '' : '. Your first shot there starts the clock'}`, mark: 'Emperor Worm', count: 'health', targets: look => look.objects(worm) },
    {
      id: 'refineries', deed: 'destroy', text: 'Destroy the refineries around it: each makes it weaker', mark: 'Refinery', count: 'done', extra: true,
      targets: look => look.buildingsOf(5).filter(eid => look.nameOf(eid) === 'GURefinery'),
    },
    { id: 'factories', deed: 'destroy', text: 'Destroy the two factories: new tanks come from there', mark: 'Factory', count: 'left', extra: true, when: look => look.flag(MARCHED), targets: look => look.objects(...factories) },
    { id: 'cannon', deed: 'take', text: 'Take the great cannon with an engineer: it shoots across half the map', mark: 'Great cannon', extra: true, when: look => look.flag(told), targets: look => look.objects(cannon).filter(look.notOurs) },
  ],
});

const finals: Record<string, Story> = {
  ATENDMission: lastBattle(80, 81, 49, 72, [86, 88]),
  ORENDMission: lastBattle(75, 79, 48, 68, [81, 83]),
  HKENDMission: lastBattle(75, 79, 47, 68, [81, 83]),
};

const first: Story = {
  win: 'To win, destroy the enemy\'s palace, outpost and hangar.',
  lose: 'You lose when you have neither a structure nor anybody who can fight.',
  goals: [{
    id: 'base', deed: 'destroy', text: 'Destroy the enemy\'s palace, outpost and hangar', count: 'done', search: true, when: look => look.tick > 0,
    targets: look => look.objects(46, 47, 48),
  }],
};

export const STORIES: Readonly<Record<string, Story>> = {
  ...heighliners, ...homeworlds, ...assaults, ...civilWar, ...finals, ATStart: first, ORStart: first, HKStart: first,
};
