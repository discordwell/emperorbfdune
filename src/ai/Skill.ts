import type { Temper } from '../campaign/Battle';
import type { GameContext } from '../core/GameContext';
import { GameConstants } from '../utils/Constants';

/** Steps in a minute of the game. */
export const MINUTE = 1500;

/** How well a computer player plays. The rules are the same for all: nobody sees or gets more than a person would, but for the `bonus` of Hard. */
export interface Skill {
  /**
   * Orders it can give in a minute. Below Infinity it has one pair of eyes and hands: it does one thing after the other, the most
   * pressing first, and what it does not look at goes on by itself. See `Mind.oneByOne`
   */
  orders: number;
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
  /** After so many minutes without a wave it goes with what it has */
  patience: number;
  /** Every other wave takes a side way to the edge of the base */
  aside: boolean;
  /** How far the opening shifts the time of the first attack and the size of the waves: 0 not at all, 1 fully */
  surprise: number;
  /** Sends no more than this many times what a wave should be; the rest stays at home */
  waveLimit: number;
  /**
   * The great attacks: the first around that minute, a minute earlier or later, and the next after so many. For a while before each he keeps his men together, and then brings
   * so large a part of what he has seen of the enemy's army, but no less and no more than these, worth in Solaris. `isTold`: the enemy is told when he comes.
   * Then he is spent for `gap` minutes: he trains less than a third of what he did and keeps few men at home, and whoever has held out has his turn.
   */
  great: { from: number; every: number; gap: number; share: number; least: number; most: number; isTold: boolean };
  /** So many buildings a wave pulls down before it goes home, content with them. Once he is clearly ahead, late in the battle (`finishFrom`), he wants all */
  content: number;
  /** Groups that attack at the same time from different sides */
  fronts: number;
  /**
   * Only for a house whose waves are like that (houses/): a wave comes in small groups, each after something else, and one strikes so many minutes after the other.
   * A group that finds too many before it goes round to another side, so often, and who is quick leaves also in the middle of a fight
   */
  apart?: number;
  slides?: number;
  /** Odds it wants before it attacks, and odds under which it breaks a fight off; 0 fights to the last man */
  dare: number;
  /** Turns back before the base when it finds too many there, or when another group of the wave is beaten */
  turnsBack: boolean;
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
  /**
   * What he undertakes beside his waves, see Director.ts: when none of his has met the enemy for so many minutes, how many such things at the same time,
   * how large they are, and how much later than usual he begins with each kind. None that comes for a building (`VentureKind.razes`) before the minute `razes`:
   * a saboteur, whom nobody new to the game sees, took a whole refinery in the eighth
   */
  ventures: { quiet: number; most: number; size: number; from: number; razes: number };
  /** So many go for the base of whoever stands in its own */
  strikesBack: number;
  /** And without that reason from this minute on, every so many minutes */
  raidsFrom: number;
  raidEvery: number;
  /** The first wave, or now and then the first raid, comes up to so many minutes earlier or later than `firstAttack`, and the other after it; above 0 its waves also go now for this, now for that. At 0 both keep to their minutes */
  varies: number;
  /** A wave leaves a building that takes it longer than so many seconds for a harvester, or for what falls sooner. On Hard it goes on: others come after it */
  waveTime: number;
  /** Buys what beats what it has seen */
  counters: boolean;
  /**
   * What was measured of who beats whom always tells what is useless. This is how much it counts, as a power, in the choice among the rest:
   * it comes from armies of 4000 Solaris and misleads in the big battles of Hard
   */
  measured: number;
  /** More factories, the Guild's ship, and an army before spice when the enemy is stronger */
  shrewd: boolean;
  scouts: number;
  /** A scout goes with every group, so that it sees what it walks into */
  spotters: boolean;
  /** Refineries and pads beside them at most, and one of each more for every further base; each brings a harvester and a carryall */
  refineries: number;
  pads: number;
  /** So many pads come before everything else, unless the enemy is seen to be stronger */
  boom: number;
  /** After that, the part of the money that goes into the economy and into better buildings */
  growth: number;
  /** Construction yards at most, and the minute from which on the second one comes before everything else */
  bases: number;
  settles: number;
  /** MCVs that it buys in one battle at most, for a second base or for a yard that it has lost */
  mcvs: number;
  /** So often it puts up the same kind of building; twice as many turrets, and windtraps without end. One computer raised its barracks nine times between the tanks that pulled it down */
  rises: number;
  /** Buildings mended at the same time */
  repairs: number;
  turrets: number;
  /** So many of them come right after the first pads, before all upgrades */
  guns: number;
  /** Engineers, saboteurs, troop carriers, projectors and what else its house has */
  tricks: boolean;
  /** Minutes between two strikes of its palace at least, however fast that loads: seven Hawk Strikes one after the other left a good player no answer */
  strikes: number;
  /** Solaris that it lays aside at most, and how much of them in a minute. In bad days everything goes to the army */
  purse: number;
  purseGrowth: number;
  /** Buildings and upgrades are paid with what it has laid aside, and the army with the rest: neither waits for the other */
  invests: boolean;
  /** Solaris a minute that it gets for nothing in the first `BONUS_UNTIL` minutes: only Hard in a skirmish, and the page says so */
  bonus: number;
  /** Units waiting in each queue */
  queue: number;
  maxUnits: number;
  /** What they are worth together at most, so that it does not grow by ever dearer ones */
  maxWorth: number;
  /** And more when he has seen a larger army: so large a part of it, up to four times `maxWorth`. Whoever brings much meets much */
  answers: number;
  /** Share of the army that it always wants in the best unit of its house: whoever looks only at what he can pay at once never has the money for it */
  prized: Record<string, number>;
  /** Puts off second bases and further upgrades until it can build that unit: with little money it would never come to it */
  savesForPrize: boolean;
  /** Steps between two new units; 0: as fast as its barracks and factories can */
  trainEvery: number;
  /**
   * The map of the campaign says how large his army is and how fast it grows (`tempered`): then his bands, and whom he brings to a great attack, come out of this army.
   * Bought on top of it, as in a skirmish, they won him every second battle of the third chapter that the player had won before.
   */
  isMeasured: boolean;
  /**
   * What new units are worth in a minute at most. With a full bank it had six new dear tanks a minute after it had lost its army,
   * and whoever beat it again and again never got on: he has to earn his own first
   */
  trainWorth: number;
  /**
   * From this minute on his army, his training and his waves grow faster and faster, by `growsBy` of what the table says times the square of the minutes since.
   * Without an end to it three tanks, trained anew again and again, held out against forty men for an hour, beside 200,000 unspent solaris.
   */
  growsFrom: number;
  growsBy: number;
  /** At most so many buildings besides windtraps, walls and refinery pads */
  maxBuildings: number;
  /** Units that it orders at once in each line */
  batch: number;
  /** What else is different where only computers fight: nobody is there who has to be able to win */
  watched: Partial<Omit<Skill, 'campaign' | 'watched'>>;
  /** What else is different in a battle of the campaign */
  campaign: Terms;
}

/** Shares of what the script of a great battle says */
interface LastChapter { health: number; enemyMoney: number; playerMoney: number; clock: number }

/**
 * Normal is the original, with first troops that hold out for a while: there most battles were over before they had begun.
 * Easy gives the player time and tells what comes. The map side of the same choice is campaign/CampaignDifficulty.ts.
 */
export interface Terms {
  /** How its computer is led where that differs from a skirmish: there it plays against a person who has as much as it has, here against whoever the map gives less or more */
  led: Partial<Omit<Skill, 'campaign' | 'watched'>>;
  /** How fast it trains its men and how many at most, against the original, whose computer led them badly */
  haste: number;
  army: number;
  /** The original stops at seven or eight; each one more has to be shot down by whoever wants to win */
  buildings: number;
  /** Minute of its first attack and minutes of quiet after each: its first troops could go at once. Units in the first at most, and how many more each minute after it */
  wave: { from: number; quiet: number; units: number; perMinute: number };
  /** Value of the computer's first troops in a battle for a territory, over what rules.txt gives: always, for each reserve army of the player, and for each chapter after the first, where a tank costs what three men cost before */
  firstTroops: { attacker: number; defender: number; perArmy: number; perChapter: number };
  /** So many minutes they stay in their base before they go to their place before it */
  stayHome: number;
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
   * What the scripts of the last chapters bring (capitals, home worlds, civil war, final battle), over
   * the original: health of the men and vehicles they send against the player, money they give to the
   * computer (a hundred thousand in the Ordos final) and to the player, and the time their clocks leave him.
   */
  lastChapter: LastChapter;
  /** The very last battle, against the Emperor Worm and everybody, and the flight of the Duke: a good player lost it twice on normal, 23 and 10 minutes after its beginning */
  finalBattle: LastChapter & {
    /** Share of the army that marches first. It came at the same moment as the first wave of the computer itself: 140 of 150 men fell in a minute and a half */
    firstArmy: number;
    /** Before this minute the computer itself only defends */
    ownAttacks: number;
    /** Share of the money with which the script's armies go on building: with all of it a tank came every ten seconds until the end, whatever one had beaten before */
    armiesMoney: number;
  };
  /** On the Heighliner of the Harkonnen: whether barrels stand beside the ships that have to fall, and go off with them; and how often new men come when the squad is nearly gone. One barrel undid ten minutes */
  heighliner: { barrelsAtShips: boolean; relief: number };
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

/** Its army and its waves at this minute, over what the table says. */
export function grown({ growsFrom, growsBy }: Skill, minute: number): number {
  const late = Math.max(0, minute - growsFrom);
  return 1 + late * late * growsBy;
}

/** Skill alone did not hold out against a good player who marches at minute 7. Later it does without. */
export const BONUS_UNTIL = 20;

/** So much in the bank of a computer on Normal, whose army has a limit, says that nobody disturbs him: then he undertakes more, and his great attacks are greater. */
export const LEFT_ALONE = 5000;

export type Strength = 'easy' | 'normal' | 'hard';

export const SKILLS: Record<Strength, Skill> = {
  easy: {
    orders: Infinity, economyEvery: 250, armyEvery: 75, reaction: 200,
    firstAttack: 3.3, quiet: 2.8, overlap: true, wave: 700, waveGrowth: 60, waveMost: 1000, waveUnits: 8, moreUnits: 0.1, mostUnits: 8, rest: 0, patience: 6, aside: true, surprise: 0, waveLimit: 1.2, great: { from: 11, every: 7, gap: 4, share: 0.3, least: 1500, most: 4000, isTold: true }, content: 1, fronts: 1, dare: 0, turnsBack: false, giveUp: 0.5,
    focusFire: false, pullBack: false, allHands: false, mansGuns: false, finishFrom: Infinity, raids: false, ventures: { quiet: 1.6, most: 1, size: 0.6, from: 1.3, razes: 12 }, strikesBack: 5, raidsFrom: 3.6, raidEvery: 2.5, varies: 1, waveTime: 120, counters: true, measured: 1, shrewd: false, scouts: 1, spotters: false,
    refineries: 1, pads: 1, boom: 1, growth: 0.3, bases: 1, settles: Infinity, mcvs: Infinity, rises: 3, repairs: 1, turrets: 2, guns: 0, tricks: false, strikes: 8, purse: 800, purseGrowth: Infinity, invests: false, bonus: 0, queue: 1, maxUnits: 14, maxWorth: 3000, answers: 0, prized: {}, savesForPrize: false, trainEvery: 0, isMeasured: false, trainWorth: Infinity, growsFrom: Infinity, growsBy: 0, maxBuildings: Infinity, batch: 1, watched: {},
    campaign: {
      led: { firstAttack: 3.2, raidsFrom: 8, quiet: 2.3, wave: 300, waveGrowth: 130, waveMost: 2500, waveUnits: 4, moreUnits: 1.2, mostUnits: 16, turnsBack: true, refineries: 2, growth: 0.4, maxUnits: 24, maxWorth: Infinity },
      haste: 0.4, army: 0.4, buildings: 8, wave: { from: 8, quiet: 4, units: 6, perMinute: 0.75 }, firstTroops: { attacker: 0, defender: 10, perArmy: 10, perChapter: 0 }, stayHome: 1, turrets: 1,
      mcvs: 0, landings: { times: 1, beforeMinute: 6 }, firstMission: { quietSeconds: 150, squads: 5, everySeconds: 40, worth: 4 }, rebuildsYard: false, sideHouse: false,
      lastChapter: { health: 0.5, enemyMoney: 0.25, playerMoney: 2, clock: 2 }, finalBattle: { health: 0.5, enemyMoney: 0.25, playerMoney: 2, clock: 2, firstArmy: 0.5, ownAttacks: 18, armiesMoney: 0.15 }, heighliner: { barrelsAtShips: false, relief: 2 }, raids: 0.34, playerTroops: 10, reinforcements: { player: 200, computer: 50 }, thirdChapter: { tech: 6, troops: 2, reinforcements: { player: 200, computer: 50 } }, harderFromMinute: Infinity,
      warnings: 'where and who', selfRepair: 0.1, storyHealing: 1,
    },
  },
  normal: {
    orders: 43, economyEvery: 60, armyEvery: 25, reaction: 125,
    firstAttack: 3.8, quiet: 1.5, overlap: false, wave: 900, waveGrowth: 60, waveMost: 1500, waveUnits: 10, moreUnits: 0, mostUnits: 10, rest: 2.5, patience: 2.5, aside: false, surprise: 0.3, waveLimit: 1.5, great: { from: 8, every: 8, gap: 5, share: 0.45, least: 4500, most: 8000, isTold: true }, content: 2, fronts: 2, dare: 1.1, turnsBack: false, giveUp: 0.75,
    focusFire: false, pullBack: false, allHands: true, mansGuns: false, finishFrom: 20, raids: true, ventures: { quiet: 1.1, most: 2, size: 1.25, from: 1, razes: 0 }, strikesBack: 8, raidsFrom: 5, raidEvery: 3, varies: 0.8, waveTime: 120, counters: true, measured: 1, shrewd: false, scouts: 1, spotters: true,
    refineries: 2, pads: 2, boom: 1, growth: 0.4, bases: 2, settles: 4, mcvs: Infinity, rises: 4, repairs: 3, turrets: 3, guns: 1, tricks: true, strikes: 6, purse: 6000, purseGrowth: 800, invests: true, bonus: 0, queue: 1, maxUnits: 50, maxWorth: 4500, answers: 0.35, prized: { HKDevastator: 0.2, ORMortar: 0.5 }, savesForPrize: true, trainEvery: 250, isMeasured: false, trainWorth: 2000, growsFrom: 24, growsBy: 0.02, maxBuildings: Infinity, batch: 1,
    watched: { wave: 1500, waveGrowth: 250, waveMost: Infinity, waveUnits: 20, moreUnits: 2, mostUnits: Infinity, waveLimit: 3, shrewd: true, pads: 4, guns: 0, purse: 0, purseGrowth: Infinity, invests: false, maxWorth: Infinity, trainEvery: 0, trainWorth: Infinity },
    campaign: {
      led: { orders: Infinity, reaction: 60, great: { from: 12, every: 8, gap: 0, share: 0.6, least: 4000, most: Infinity, isTold: false }, firstAttack: 6.5, raidsFrom: 6.5, wave: 1500, waveGrowth: 250, waveMost: 4000, waveUnits: 16, moreUnits: 1.2, mostUnits: 30, rest: 3, patience: 6, surprise: 1, turnsBack: true, pads: 4, guns: 0, purse: 0, purseGrowth: Infinity, invests: false, prized: { HKDevastator: 0.2 }, savesForPrize: false, maxUnits: 60, maxWorth: Infinity, answers: 0, allHands: true, focusFire: true, shrewd: true, mansGuns: true, trainEvery: 0, trainWorth: Infinity, growsFrom: Infinity },
      haste: 0.5, army: 0.5, buildings: 9, wave: { from: 6, quiet: 1.5, units: 10, perMinute: 1.5 }, firstTroops: { attacker: 5, defender: 20, perArmy: 15, perChapter: 12 }, stayHome: 1, turrets: 3,
      mcvs: 1, landings: { times: 1, beforeMinute: 10 }, firstMission: { quietSeconds: 100, squads: 12, everySeconds: 18, worth: 6 }, rebuildsYard: false, sideHouse: false,
      lastChapter: { health: 0.75, enemyMoney: 0.25, playerMoney: 1.5, clock: 1.5 }, finalBattle: { health: 0.6, enemyMoney: 0.25, playerMoney: 2, clock: 2, firstArmy: 0.6, ownAttacks: 16, armiesMoney: 0.3 }, heighliner: { barrelsAtShips: false, relief: 1 }, raids: 0.6, playerTroops: 0, reinforcements: { player: 100, computer: 100 }, thirdChapter: { tech: 6, troops: 2, reinforcements: { player: 200, computer: 50 } }, harderFromMinute: 30,
      warnings: 'where', selfRepair: 0, storyHealing: 0,
    },
  },
  hard: {
    orders: Infinity, economyEvery: 20, armyEvery: 12, reaction: 15,
    firstAttack: 4, quiet: 0.7, overlap: false, wave: 2500, waveGrowth: 450, waveMost: Infinity, waveUnits: Infinity, moreUnits: 0, mostUnits: Infinity, rest: 2, patience: 6, aside: false, surprise: 1, waveLimit: 9, great: { from: 11, every: 7, gap: 0, share: 1, least: 9000, most: Infinity, isTold: false }, content: Infinity, fronts: 3, dare: 1.2, turnsBack: true, giveUp: 0.85,
    focusFire: true, pullBack: true, allHands: true, mansGuns: true, finishFrom: 20, raids: true, ventures: { quiet: 0.5, most: 3, size: 1.5, from: 0.9, razes: 0 }, strikesBack: 14, raidsFrom: 5, raidEvery: 2, varies: 0, waveTime: Infinity, counters: true, measured: 0, shrewd: true, scouts: 2, spotters: true,
    refineries: 5, pads: 9, boom: 6, growth: 0.55, bases: 3, settles: Infinity, mcvs: Infinity, rises: Infinity, repairs: 6, turrets: 5, guns: 0, tricks: true, strikes: 5, purse: 0, purseGrowth: Infinity, invests: false, bonus: 500, queue: 2, maxUnits: 150, maxWorth: Infinity, answers: 0, prized: { HKDevastator: 0.5 }, savesForPrize: false, trainEvery: 0, isMeasured: false, trainWorth: Infinity, growsFrom: Infinity, growsBy: 0, maxBuildings: Infinity, batch: 1, watched: {},
    campaign: {
      led: { rest: 0.7, bonus: 0 },
      haste: 1.5, army: 1, buildings: 18, wave: { from: 4, quiet: 0.7, units: 20, perMinute: 2.5 }, firstTroops: { attacker: 20, defender: 30, perArmy: 20, perChapter: 25 }, stayHome: 0, turrets: 5,
      mcvs: Infinity, landings: { times: 2, beforeMinute: 15 }, firstMission: { quietSeconds: 50, squads: 16, everySeconds: 15, worth: 7 }, rebuildsYard: true, sideHouse: true,
      lastChapter: { health: 1, enemyMoney: 1, playerMoney: 1, clock: 1 }, finalBattle: { health: 1, enemyMoney: 1, playerMoney: 1, clock: 1, firstArmy: 1, ownAttacks: 0, armiesMoney: 1 }, heighliner: { barrelsAtShips: true, relief: 0 }, raids: 1, playerTroops: 0, reinforcements: { player: 100, computer: 100 }, thirdChapter: { tech: 8, troops: Infinity, reinforcements: { player: 100, computer: 100 } }, harderFromMinute: 20,
      warnings: 'nothing', selfRepair: 0, storyHealing: 0,
    },
  },
};

/** So much rarer each of them comes for every further enemy that it has. */
const SHARES = 0.5;

/**
 * How a computer player plays in a skirmish with so many enemies. What it may have and send is made so that a person can win: among four
 * computers each on Normal kept a handful of fighters for half an hour beside 50,000 solaris, and nobody ever lost. Several who grow
 * are more than one person can hold out against.
 */
export function skirmishSkill(strength: Strength, foes: number, isWatched: boolean): Skill {
  const skill = SKILLS[strength];
  if (isWatched) return { ...skill, ...skill.watched };
  if (foes < 2 || skill.content === Infinity) return { ...skill, growsFrom: foes > 1 ? Infinity : skill.growsFrom };
  // Two of them come as often as one and a half
  const { ventures, great } = skill, share = 1 + (foes - 1) * SHARES;
  return {
    ...skill, growsFrom: Infinity, quiet: skill.quiet * share, rest: skill.rest * share, patience: skill.patience * share, raidEvery: skill.raidEvery * share,
    ventures: { ...ventures, quiet: ventures.quiet * share }, great: { ...great, every: great.every * share, gap: great.gap * share },
  };
}

/** How a computer player plays in a battle of the campaign before its map has a word in it */
export function campaignSkill(strength: Strength): Skill { return { ...SKILLS[strength], ...SKILLS[strength].campaign.led }; }

/** What changes in a large battle, see config/LargeBattle.ts. `share`: of the units that the battle allows */
const LARGE: Record<Strength, Partial<Skill> & { share: number }> = {
  easy: {
    share: 0.4, firstAttack: 11, raidsFrom: 11, quiet: 1.5, waveUnits: 30, moreUnits: 8, mostUnits: 200,
    growth: 0.4, refineries: 4, pads: 7, boom: 3, rises: 6, turrets: 6, repairs: 2, queue: 3, batch: 2, fronts: 1,
  },
  normal: {
    share: 0.7, prized: { HKDevastator: 0.2 }, economyEvery: 120, armyEvery: 40, reaction: 90,
    firstAttack: 10, raidsFrom: 10, quiet: 1, waveUnits: 80, moreUnits: 25, mostUnits: 450, dare: 0.9, turnsBack: true, giveUp: 0.7, finishFrom: 14,
    spotters: false, bases: 1, purse: 300, purseGrowth: Infinity,
    refineries: 6, pads: 12, boom: 6, rises: 10, turrets: 10, repairs: 4, trainEvery: 0, queue: 4, batch: 3, fronts: 2,
  },
  hard: {
    share: 1, firstAttack: 9, raidsFrom: 9, quiet: 0.7, finishFrom: 12, bonus: 800,
    refineries: 8, pads: 16, boom: 10, turrets: 12, repairs: 8, queue: 5, batch: 4, fronts: 3,
  },
};

/**
 * The same player with a thousand units. `most`: how many the battle allows a side. What holds back the Normal of a usual battle is not for this one:
 * with 45 orders a minute, or an army of 4,000 Solaris, no large one ever comes together.
 */
export function enlarged(skill: Skill, strength: Strength, most: number): Skill {
  const { share, ...more } = LARGE[strength];
  return { ...skill, ...more, orders: Infinity, maxUnits: Math.round(most * share), maxWorth: Infinity, trainWorth: Infinity, focusFire: false, mansGuns: false,
    growsFrom: Infinity, guns: 0, invests: false, savesForPrize: false, measured: 0, waveTime: Infinity, content: Infinity, settles: Infinity, answers: 0,
    great: { from: Infinity, every: 0, gap: 0, share: 0, least: 0, most: 0, isTold: false },
  };
}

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
  const firstAttack = wave.from * Math.sqrt(pause) * (attacks ? 0.5 : 1);
  return {
    ...skill,
    // Who comes to take a territory does not wait to be visited: in three defences nobody ever saw an attack
    firstAttack, raidsFrom: Math.max(skill.raidsFrom, firstAttack), quiet: wave.quiet * pause, wave: skill.wave * size, waveGrowth: skill.waveGrowth * size,
    finishFrom: skill.campaign.harderFromMinute, waveMost: skill.waveMost * size, waveUnits: wave.units * size, moreUnits: wave.perMinute * size,
    maxUnits: Math.max(LEAST, Math.round(army * skill.campaign.army)), trainEvery: Math.round(trainEvery / skill.campaign.haste), isMeasured: true,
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
