import type { Temper } from '../campaign/Battle';
import type { GameContext } from '../core/GameContext';
import { GameConstants } from '../utils/Constants';

/** Steps in a minute of the game. */
export const MINUTE = 1500;

/** How well a computer player plays. The rules are the same for all: nobody sees or gets more than a person would. */
export interface Skill {
  /** Steps between two thoughts about buying, and about the army */
  economyEvery: number;
  armyEvery: number;
  /** Steps until it answers an attack */
  reaction: number;
  /** No attack before this minute, and at least so many minutes of quiet after each */
  firstAttack: number;
  quiet: number;
  /** Solaris worth of units in the first wave, and how much more each minute adds */
  wave: number;
  waveGrowth: number;
  /** The next wave goes when its time has come, also while the last one is still out */
  overlap: boolean;
  /** A wave never needs to be worth more than this */
  waveMost: number;
  /** Units in the first wave at most, how many more each minute after it, and in any wave */
  waveUnits: number;
  moreUnits: number;
  mostUnits: number;
  /** Minutes of quiet after a beaten wave */
  rest: number;
  /** Every other wave takes a side way to the edge of the base */
  aside: boolean;
  /** How far the opening shifts the time of the first attack and the size of the waves: 0 not at all, 1 fully */
  surprise: number;
  /** Sends no more than this many times what a wave should be; the rest stays at home */
  waveLimit: number;
  /** Groups that attack at the same time from different sides */
  fronts: number;
  /** Odds it wants before it attacks, and odds under which it breaks a fight off; 0 fights to the last man */
  dare: number;
  giveUp: number;
  /** Everybody on one target; hurt units go home to be repaired */
  focusFire: boolean;
  pullBack: boolean;
  /** The whole reserve defends the base together; otherwise only as many as seem enough */
  allHands: boolean;
  /** Big guns with an enemy in reach stay and fire, whatever their group does. Without it a beginner's army gets past them */
  mansGuns: boolean;
  /** From this minute on a battle should come to an end: whoever is clearly ahead attacks with everything he has; Infinity: never */
  finishFrom: number;
  /** Small fast groups against harvesters */
  raids: boolean;
  /** Buys what beats what it has seen */
  counters: boolean;
  /** More factories, the Guild's ship, and an army before spice when the enemy is stronger */
  shrewd: boolean;
  scouts: number;
  /** A scout goes with every group, so that it sees what it walks into */
  spotters: boolean;
  /** Refineries and pads beside them at most; each brings a harvester and a carryall */
  refineries: number;
  pads: number;
  /** So many pads come before everything else, unless the enemy is seen to be stronger */
  boom: number;
  /** After that, the part of the money that goes into the economy and into better buildings */
  growth: number;
  /** Construction yards at most */
  bases: number;
  /** MCVs that it buys in one battle at most, for a second base or for a yard that it has lost */
  mcvs: number;
  /** Buildings mended at the same time */
  repairs: number;
  turrets: number;
  /** Engineers, saboteurs, troop carriers, projectors and what else its house has */
  tricks: boolean;
  /** Money that it leaves lying */
  purse: number;
  /** Units waiting in each queue */
  queue: number;
  maxUnits: number;
  /** Steps between two new units; 0: as fast as its barracks and factories can */
  trainEvery: number;
  /** At most so many buildings besides windtraps, walls and refinery pads */
  maxBuildings: number;
  /** What else is different in a battle of the campaign */
  campaign: Terms;
}

/**
 * Normal is the original, with first troops that hold out for a while: there most battles were over before they had begun.
 * Easy gives the player time and tells what comes. The map side of the same choice is campaign/CampaignDifficulty.ts.
 */
export interface Terms {
  /** How fast it trains its men and how many at most, against the original, whose computer led them badly */
  haste: number;
  army: number;
  /** The original stops at seven or eight; each one more has to be shot down by whoever wants to win */
  buildings: number;
  /** Minute of its first attack and minutes of quiet after each: its first troops could go at once. Units in the first at most, and how many more each minute after it */
  wave: { from: number; quiet: number; units: number; perMinute: number };
  /** Value of the computer's first troops in a battle for a territory, over what rules.txt gives: always, for each reserve army of the player, and for each chapter after the first, where a tank costs what three men cost before */
  firstTroops: { attacker: number; defender: number; perArmy: number; perChapter: number };
  /** Turrets that a defending computer has from the beginning, on the side the player comes from */
  turrets: number;
  /** MCVs that the computer buys at most. Without an end to it a battle that was won became a hunt of eight minutes for one new yard after the other */
  mcvs: number;
  /** An attacker who loses his base this early lands again with a new MCV, so many times */
  landings: { times: number; beforeMinute: number };
  /** The first mission of a campaign: how long nobody attacks, and the squads that join the enemy's guards: how many, how often, and the worth of each as in `firstTroops` */
  firstMission: { quietSeconds: number; squads: number; everySeconds: number; worth: number };
  /** With its reinforcements comes a new MCV when its yard is gone */
  rebuildsYard: boolean;
  /** A natural ally lends the computer its units from the second chapter on */
  sideHouse: boolean;
  /**
   * What the scripts of the last chapter bring (capitals, home worlds, final battle), over the
   * original: health of the men and vehicles they send against the player, money they give to the
   * computer (a hundred thousand in the Ordos final), and money they give to the player.
   */
  lastChapter: { health: number; enemyMoney: number; playerMoney: number };
  /** Share of the nameless men in the raids that mission scripts send against the player */
  raids: number;
  /** Value of the first troops that the player gets on top in a battle for a territory */
  playerTroops: number;
  /** Troops from the neighbouring territories in percent of what the original sends */
  reinforcements: { player: number; computer: number };
  /**
   * The third chapter, where the original's table lets the army grow by two thirds and train three times as fast. Led as
   * well as it is now that was a wall: the robot of tools/missions won 5 of 17 such battles on Normal, and 13 when the computer threw its army
   * away piece by piece. `tech`: its army is that of this tech level at most. `troops`: its first troops are those of this chapter.
   */
  thirdChapter: { tech: number; troops: number; reinforcements: { player: number; computer: number } };
  /** So that a long battle comes to an end: from this minute on the computer's reinforcements grow, and it attacks with everything when it is clearly ahead; Infinity: never. A person needs three times as long as the robot of tools/missions */
  harderFromMinute: number;
  /** What the mentat tells of an attack when it sets out. The radar shows it on every level */
  warnings: 'where and who' | 'where' | 'nothing';
  /** Share of their health that the player's buildings get back each minute by themselves */
  selfRepair: number;
  /** The same for his units in the missions of the story, where many have no computer player that could be made weaker, and the dead are not replaced */
  storyHealing: number;
}

export type Strength = 'easy' | 'normal' | 'hard';

export const SKILLS: Record<Strength, Skill> = {
  easy: {
    economyEvery: 250, armyEvery: 75, reaction: 200,
    firstAttack: 3.2, quiet: 2.3, overlap: true, wave: 300, waveGrowth: 130, waveMost: 2500, waveUnits: 4, moreUnits: 1.2, mostUnits: 16, rest: 0, aside: true, surprise: 0, waveLimit: 1.2, fronts: 1, dare: 0, giveUp: 0.5,
    focusFire: false, pullBack: false, allHands: false, mansGuns: false, finishFrom: Infinity, raids: false, counters: true, shrewd: false, scouts: 1, spotters: false,
    refineries: 2, pads: 1, boom: 1, growth: 0.4, bases: 1, mcvs: Infinity, repairs: 1, turrets: 2, tricks: false, purse: 800, queue: 1, maxUnits: 24, trainEvery: 0, maxBuildings: Infinity,
    campaign: {
      haste: 0.4, army: 0.4, buildings: 8, wave: { from: 8, quiet: 4, units: 6, perMinute: 0.75 }, firstTroops: { attacker: 0, defender: 10, perArmy: 10, perChapter: 0 }, turrets: 1,
      mcvs: 0, landings: { times: 1, beforeMinute: 6 }, firstMission: { quietSeconds: 150, squads: 5, everySeconds: 40, worth: 4 }, rebuildsYard: false, sideHouse: false,
      lastChapter: { health: 0.5, enemyMoney: 0.25, playerMoney: 2 }, raids: 0.34, playerTroops: 10, reinforcements: { player: 200, computer: 50 }, thirdChapter: { tech: 6, troops: 2, reinforcements: { player: 200, computer: 50 } }, harderFromMinute: Infinity,
      warnings: 'where and who', selfRepair: 0.1, storyHealing: 1,
    },
  },
  normal: {
    economyEvery: 60, armyEvery: 25, reaction: 60,
    firstAttack: 6.5, quiet: 1.5, overlap: false, wave: 1500, waveGrowth: 250, waveMost: 4000, waveUnits: 16, moreUnits: 1.2, mostUnits: 30, rest: 3, aside: false, surprise: 1, waveLimit: 1.5, fronts: 2, dare: 1.1, giveUp: 0.75,
    focusFire: true, pullBack: false, allHands: true, mansGuns: true, finishFrom: 20, raids: true, counters: true, shrewd: true, scouts: 1, spotters: true,
    refineries: 2, pads: 4, boom: 2, growth: 0.4, bases: 2, mcvs: Infinity, repairs: 3, turrets: 4, tricks: true, purse: 0, queue: 1, maxUnits: 60, trainEvery: 0, maxBuildings: Infinity,
    campaign: {
      haste: 0.5, army: 0.5, buildings: 9, wave: { from: 6, quiet: 1.5, units: 10, perMinute: 1.5 }, firstTroops: { attacker: 5, defender: 20, perArmy: 15, perChapter: 12 }, turrets: 3,
      mcvs: 1, landings: { times: 1, beforeMinute: 10 }, firstMission: { quietSeconds: 100, squads: 12, everySeconds: 18, worth: 6 }, rebuildsYard: false, sideHouse: false,
      lastChapter: { health: 0.75, enemyMoney: 0.25, playerMoney: 1.5 }, raids: 0.6, playerTroops: 0, reinforcements: { player: 100, computer: 100 }, thirdChapter: { tech: 6, troops: 2, reinforcements: { player: 200, computer: 50 } }, harderFromMinute: 30,
      warnings: 'where', selfRepair: 0, storyHealing: 0,
    },
  },
  hard: {
    economyEvery: 20, armyEvery: 12, reaction: 15,
    firstAttack: 4, quiet: 0.7, overlap: false, wave: 2500, waveGrowth: 450, waveMost: Infinity, waveUnits: Infinity, moreUnits: 0, mostUnits: Infinity, rest: 0.7, aside: false, surprise: 1, waveLimit: 9, fronts: 3, dare: 1.2, giveUp: 0.85,
    focusFire: true, pullBack: true, allHands: true, mansGuns: true, finishFrom: 20, raids: true, counters: true, shrewd: true, scouts: 2, spotters: true,
    refineries: 5, pads: 9, boom: 6, growth: 0.55, bases: 3, mcvs: Infinity, repairs: 6, turrets: 5, tricks: true, purse: 0, queue: 2, maxUnits: 150, trainEvery: 0, maxBuildings: Infinity,
    campaign: {
      haste: 1.5, army: 1, buildings: 18, wave: { from: 4, quiet: 0.7, units: 20, perMinute: 2.5 }, firstTroops: { attacker: 20, defender: 30, perArmy: 20, perChapter: 25 }, turrets: 5,
      mcvs: Infinity, landings: { times: 2, beforeMinute: 15 }, firstMission: { quietSeconds: 50, squads: 16, everySeconds: 15, worth: 7 }, rebuildsYard: true, sideHouse: true,
      lastChapter: { health: 1, enemyMoney: 1, playerMoney: 1 }, raids: 1, playerTroops: 0, reinforcements: { player: 100, computer: 100 }, thirdChapter: { tech: 8, troops: Infinity, reinforcements: { player: 100, computer: 100 } }, harderFromMinute: 20,
      warnings: 'nothing', selfRepair: 0, storyHealing: 0,
    },
  },
};

/**
 * Normal in a skirmish. The Normal above leads the armies of the campaign, which its terms keep small; let loose, with sixty units and waves of thirty, it
 * beat everybody: tools/battle/newcomer.mjs, which does what the line for beginners says, lost 36 of 36 battles, and so did three of three people who know such
 * games. Against this one the newcomer holds out for half an hour and does not lose every second one; against Easy he wins nine of ten.
 */
export const SKIRMISH_NORMAL: Skill = {
  ...SKILLS.normal,
  economyEvery: 120, armyEvery: 40, reaction: 90,
  firstAttack: 5.5, quiet: 2.2, wave: 700, waveGrowth: 170, waveMost: 3000, waveUnits: 6, moreUnits: 0.9, mostUnits: 18, rest: 3.5, surprise: 0.5, waveLimit: 1.3, fronts: 1, dare: 0.9, giveUp: 0.7,
  focusFire: false, allHands: false, mansGuns: false, finishFrom: 30, shrewd: false, spotters: false,
  refineries: 2, pads: 2, boom: 1, bases: 1, repairs: 2, turrets: 3, purse: 300, maxUnits: 26, trainEvery: 250,
};

export const termsOf = (ctx: GameContext): Terms => SKILLS[ctx.house.difficulty].campaign;

/** By tech level, from the original's own table: how many units the computer may have, and the steps between two new ones. */
const CHAPTERS: [army: number, trainEvery: number][] = [[22, 875], [23, 875], [32, 650], [40, 525], [50, 425], [60, 300], [100, 100], [100, 100]];
/** The smallest army that can still attack and guard a base */
const LEAST = 12;

/**
 * What the words of the briefing are worth, "weak defender" or "strong attacker": factors on the numbers of the
 * difficulty. `army` shifts the tech level whose army it may have.
 */
const WORDS = {
  strength: [{ troops: 0.6, attack: 0.6, pause: 1.3, army: -2, turrets: -1 }, { troops: 1, attack: 1, pause: 1, army: 0, turrets: 0 }, { troops: 1.4, attack: 1.4, pause: 0.8, army: 2, turrets: 1 }],
  style: [{ attack: 1, pause: 1, turrets: -1 }, { attack: 0.8, pause: 1.2, turrets: 0 }, { attack: 0.6, pause: 1.5, turrets: 1 }],
} as const;

/** The same player as the campaign's map shows him: his army grows with the chapter, his attacks follow the words. */
export function tempered(skill: Skill, { style, strength }: Temper, tech: number, attacks = false): Skill {
  const how = WORDS.strength[strength], way = WORDS.style[style], size = how.attack * way.attack, pause = how.pause * way.pause;
  const { wave, thirdChapter } = skill.campaign;
  const [army, trainEvery] = CHAPTERS[Math.max(1, Math.min(thirdChapter.tech, tech + how.army)) - 1];
  return {
    ...skill,
    // Who comes to take a territory does not wait to be visited: in three defences nobody ever saw an attack
    firstAttack: wave.from * Math.sqrt(pause) * (attacks ? 0.5 : 1), quiet: wave.quiet * pause, wave: skill.wave * size, waveGrowth: skill.waveGrowth * size,
    finishFrom: skill.campaign.harderFromMinute, waveMost: skill.waveMost * size, waveUnits: wave.units * size, moreUnits: wave.perMinute * size,
    maxUnits: Math.max(LEAST, Math.round(army * skill.campaign.army)), trainEvery: Math.round(trainEvery / skill.campaign.haste),
    turrets: Math.max(1, skill.turrets + way.turrets + how.turrets), maxBuildings: skill.campaign.buildings, mcvs: skill.campaign.mcvs,
  };
}

/** Value of the first troops of either side by rules.txt */
export const usualTroops = (attacks: boolean): number => (attacks ? GameConstants.UNIT_VALUE_ATTACKER : GameConstants.UNIT_VALUE_DEFENDER);

/** Value of the computer's first troops and number of its turrets in a battle for a territory. The strength bar of the briefing counts the same. */
export function firstForces(terms: Terms, temper: Temper, battle: { attacks: boolean; armies: number; phase: number }): { troops: number; turrets: number } {
  const { attacker, defender, perArmy, perChapter } = terms.firstTroops, how = WORDS.strength[temper.strength];
  const usual = usualTroops(battle.attacks), more = (battle.attacks ? attacker : defender) + perArmy * battle.armies + perChapter * (Math.min(battle.phase, terms.thirdChapter.troops) - 1);
  return {
    troops: Math.max(usual, Math.round((usual + more) * how.troops)),
    turrets: battle.attacks ? 0 : Math.max(0, terms.turrets + WORDS.style[temper.style].turrets + how.turrets),
  };
}
