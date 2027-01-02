/**
 * The campaign between the battles, by the original's rules. Pure state and
 * decisions: no page, no pictures, no clock.
 *
 * Whoever shows it asks `step()` what comes now, shows it, and answers with
 * the method that belongs to it.
 */
import { DeterministicRNG } from '../utils/DeterministicRNG';
import { firstOwner, JUMP_POINT, LAST_LINE, NEAR_HOME, neighbours, TERRITORIES, HOUSES, type House } from './Arrakis';
import type { BattleResult, CampaignBattle, SideHouse, Temper } from './Battle';
import { DIFFICULTY_PROFILES, type DifficultyProfile } from './CampaignDifficulty';
import {
  attackTargets, copyOf, land, neighboursOf, turnOrder, type CampaignState, type Defence, type Fighting, type Slot, type Stage,
} from './CampaignState';
import { enemyMove, rivalBattleWon } from './EnemyTurn';
import { filmsBeforePhase, filmsOfVictory, LAST_BATTLE_LOST_FILM, LOST_FILM, WARNING_FILM, type Baron } from './Films';
import { dealMissions, missionScript, type Stance } from './MissionDeck';
import {
  attackPlan, battleTech, changeCommitment, chapterName, currentStoryMission, defencePlan, isCapital, storyBattle, storyPlan, territoryBattle, territoryName, type TerritoryPlan,
} from './Planning';
import { storyText, type StoryText } from './StoryTexts';

export type { StoryText } from './StoryTexts';

export type CampaignDifficulty = 'easy' | 'normal' | 'hard';

/** Why a campaign was lost: too many battles, a territory in front of the capital, a failed attack on a capital, or the player's wish. */
export type DefeatReason = 'battles' | 'last-line' | 'capital' | 'given-up';

/** What happens now. */
export type CampaignStep =
  /** Films to show, then `done()` */
  | { kind: 'films'; films: string[] }
  /** The Harkonnen player takes a brother's side: `chooseBaron()` */
  | { kind: 'choose-baron' }
  /**
   * A mission of the story is due: brief, then fight (`battle(plan)`), then
   * `finish()`. A lost one comes again: `defeats` counts them, and `resign()`
   * gives up the campaign.
   */
  | { kind: 'mission'; plan: BattlePlan; defeats: number }
  /** The player moves armies and must attack: `moveArmy()`, `planAttack()`, then fight, then `finish()` */
  | { kind: 'player-turn' }
  /** An enemy house attacks the other one: show it, then `done()` */
  | { kind: 'enemy-battle'; attacker: House; defender: House; from: number; territory: number; taken: boolean }
  /** An enemy house attacks the player: fight and `finish()`, or `resign()` */
  | { kind: 'defence'; plan: BattlePlan }
  /** After `finish()`: the result to show, then `done()` */
  | { kind: 'debriefing'; debriefing: Debriefing }
  | { kind: 'won' }
  | { kind: 'lost'; reason: DefeatReason };

/** A battle that is chosen but not begun. */
export interface BattlePlan {
  /** Null for a mission of the story */
  territory: number | null;
  title: string;
  /** In a mission without an enemy house `attacker` is the player's own and `defender` null, whoever attacks */
  attacker: House;
  defender: House | null;
  from: number | null;
  /** Own territories the attack may come from, or null when that is not the player's to say */
  launchFrom: number[] | null;
  script: string | null;
  briefing: StoryText[];
  temper: Temper | null;
  /** What is known of the territory: who holds it, how he fights, what stands there, what happened there */
  reports: StoryText[];
  /** The original's "Difficulty: n%" */
  percent: number;
  /** Armies that could join; those with `committed` do */
  armies: Army[];
  /** Side houses that become the player's allies with this battle and fight in it already */
  newFriends: SideHouse[];
  money: number;
  tech: number;
}

export interface Army {
  id: number;
  at: number;
  committed: boolean;
  /** Stands where the battle starts and cannot be held back */
  bound: boolean;
}

export interface Debriefing {
  won: boolean;
  objectiveMet: boolean;
  territory: number | null;
  title: string;
  /** What became of the territory. Null after a mission of the story */
  outcome: StoryText | null;
  texts: StoryText[];
  /** What changed */
  captured: boolean;
  lostTerritory: boolean;
  newFriends: SideHouse[];
  lostFriends: SideHouse[];
  /** The player's tech level in battle before and after; what is new can be built from now on */
  techBefore: number;
  techAfter: number;
  armiesGained: number;
  armiesLost: number;
  result: BattleResult;
}

export interface TerritoryView {
  id: number;
  name: string;
  owner: House;
  /** A line about the territory when something is known of it */
  about: StoryText | null;
  /** The side houses that line speaks of, and how they stand to the player there */
  people: { house: SideHouse; stance: Stance; /** Their house is the player's ally already */ isAlly: boolean }[];
  /** Whom a battle here makes the player's friends, and whom it costs him, won or lost */
  friendsGained: SideHouse[];
  friendsLost: SideHouse[];
  /** What is known to stand here since the last battle: the defender begins with it */
  buildings: number;
  storm: boolean;
  untouched: boolean;
  jumpPointOf: House | null;
  /** The player can attack it now */
  attackable: boolean;
  army: Army | null;
}

export interface CampaignView {
  house: House;
  difficulty: CampaignDifficulty;
  baron: Baron;
  phase: number;
  /** "Chapter 1", "Heighliner" ... */
  chapter: string;
  /** Whose turn it is */
  turn: House;
  /** What the player can build in battle */
  tech: number;
  /** What he can build after the next territory he takes */
  techAfterCapture: number;
  /** Kinds of units he has had in his battles */
  commanded: string[];
  friends: SideHouse[];
  lostBattles: number;
  /** Lost battles at which the campaign is over; null when this phase has no such number */
  lostBattlesAllowed: number | null;
  territories: TerritoryView[];
}

/** For a lost mission of the story whose two texts are one and the same: it speaks of a victory */
const LOST_MISSION: Record<House, string> = { AT: 'ATGenDebrief4', HK: 'HKGenDebrief2', OR: 'ORGenDebrief2' };

export interface CampaignRules {
  step(): CampaignStep;
  view(): CampaignView;
  /** The films, the enemy's battle or the debriefing have been seen */
  done(): void;
  chooseBaron(side: 'gunseng' | 'copec'): void;
  /** Where an army may go this turn */
  armyMoves(armyId: number): number[];
  moveArmy(armyId: number, to: number): void;
  commitArmy(plan: BattlePlan, armyId: number, committed: boolean): BattlePlan;
  /** `from` defaults to one of the player's neighbours of the target */
  planAttack(territory: number, from?: number): BattlePlan;
  /** The map on which it would be fought */
  mapOf(plan: BattlePlan): string;
  /** The battle to hand to the battlefield */
  battle(plan: BattlePlan): CampaignBattle;
  finish(result: BattleResult): void;
  /** Leave the attacked territory to the enemy, or give up in front of a mission of the story */
  resign(): void;
  /** May a lost battle of this plan be fought again? */
  canReplay(plan: BattlePlan): boolean;
  /** Everything as plain data */
  save(): unknown;
}

/** Lost battles in the third chapter that bring the warning */
const WARNING_AFTER = 3;
/** Battles of the player in each of the first two chapters */
const BATTLES_PER_CHAPTER = 2;

/** What each tech level of the campaign waits for before the next one comes. One step at most after each battle. */
const TECH_STEPS: Record<number, { phase: number } | { captured: number }> = {
  1: { phase: 1 }, 2: { captured: 1 }, 3: { phase: 2 }, 4: { captured: 1 }, 5: { phase: 3 }, 6: { captured: 1 }, 7: { captured: 2 },
};

/** Where a won mission of the story leads */
const PHASE_AFTER: Record<number, number> = { 0: 1, 10: 2, 11: 3, 14: 3, 15: 3, 12: 13 };
const LAST_PHASE = 13;

const SIDE_HOUSES: readonly SideHouse[] = ['FR', 'SA', 'IX', 'TL', 'GU'];

function onArrakis(phase: number): boolean {
  return phase >= 1 && phase <= 3;
}

export class CampaignGame implements CampaignRules {
  private readonly rng = new DeterministicRNG();
  private readonly profile: DifficultyProfile;

  private constructor(private readonly state: CampaignState) {
    this.rng.setState(state.rng);
    this.profile = DIFFICULTY_PROFILES[state.difficulty];
  }

  static start(house: House, difficulty: CampaignDifficulty, seed: number): CampaignGame {
    const game = new CampaignGame({
      version: 1, house, difficulty, baron: 'a', rng: new DeterministicRNG(seed).getState(),
      phase: 0, tech: 1, battles: 0, lost: 0, captured: 0,
      target: null, lastLineLosses: 0, defeat: null, warned: false, missionDefeats: 0, filmPhase: null,
      turn: 0, playerAttacked: false, lastBattle: null, nextDefence: null,
      territories: TERRITORIES.map(id => ({
        owner: firstOwner(id), storm: false, untouched: true, scarred: false, script: null, life: 0, temper: { style: 1, strength: 1 }, buildings: [],
      })),
      dealt: [], friends: [], commanded: [], armies: [], armiesRaised: 0, stages: [], fighting: null,
    });
    game.goOn();
    return game;
  }

  static load(saved: unknown): CampaignGame {
    if (typeof saved !== 'object' || saved === null || (saved as CampaignState).version !== 1) {
      throw new Error('This is not a saved campaign of this version');
    }
    // Campaigns from before the kinds of units were kept
    return new CampaignGame({ ...copyOf(saved as CampaignState), commanded: (saved as Partial<CampaignState>).commanded ?? [] });
  }

  save(): CampaignState {
    return copyOf({ ...this.state, rng: this.rng.getState() });
  }

  step(): CampaignStep {
    const stage = this.stage();
    switch (stage.kind) {
      case 'mission': return { kind: 'mission', plan: storyPlan(this.state), defeats: this.state.missionDefeats };
      case 'defence': return { kind: 'defence', plan: defencePlan(this.state, stage) };
      case 'debriefing': {
        const { territory } = stage.debriefing;
        return {
          kind: 'debriefing',
          debriefing: {
            ...stage.debriefing,
            title: stage.title ?? territoryName(territory!),
            outcome: stage.outcome ? storyText('ExtraFrontEnd', stage.outcome) : null,
            texts: stage.text ? [storyText('Debriefing', stage.text)] : [],
          },
        };
      }
      default: return copyOf(stage);
    }
  }

  view(): CampaignView {
    const s = this.state;
    const stage = this.stage();
    const attackable = new Set(stage.kind === 'player-turn' ? attackTargets(s, s.house) : []);
    const heldBack = stage.kind === 'defence' ? stage.heldBack : [];
    return {
      house: s.house, difficulty: s.difficulty, baron: s.baron, phase: s.phase,
      // Between two chapters the brother is chosen, and the start page named the one after that
      chapter: stage.kind === 'choose-baron' ? 'Choice of a side' : chapterName(s.phase),
      turn: turnOrder(s.house)[s.turn],
      tech: battleTech(s, 'player'),
      techAfterCapture: this.techAfterCapture(),
      commanded: [...s.commanded],
      friends: [...s.friends],
      lostBattles: s.lost,
      lostBattlesAllowed: s.phase === 3 ? this.profile.lostBattles : null,
      territories: TERRITORIES.map(id => {
        const { owner, storm, untouched, buildings } = land(s, id);
        const people = this.peopleOf(id);
        const army = s.armies.find(a => a.at === id);
        return {
          id, owner, storm, untouched, ...people, buildings: buildings.length,
          name: territoryName(id),
          about: this.about(id),
          jumpPointOf: HOUSES.find(house => JUMP_POINT[house] === id) ?? null,
          attackable: attackable.has(id),
          army: army ? { id: army.id, at: id, committed: !heldBack.includes(army.id), bound: stage.kind === 'defence' && stage.territory === id } : null,
        };
      }),
    };
  }

  private techAfterCapture(): number {
    const { tech, captured } = this.state;
    const next = TECH_STEPS[tech];
    const brings = !!next && 'captured' in next && captured + 1 >= next.captured;
    return battleTech({ ...this.state, tech: brings ? tech + 1 : tech }, 'player');
  }

  private peopleOf(id: number): Pick<TerritoryView, 'people' | 'friendsGained' | 'friendsLost'> {
    const { storm, script } = land(this.state, id);
    if (storm || !script) return { people: [], friendsGained: [], friendsLost: [] };
    const { people = {}, friends } = missionScript(script);
    const known = this.state.friends;
    return {
      // Who is to be fought here is no stranger any more, whatever he thinks of it himself
      people: SIDE_HOUSES.flatMap(house => (people[house] ? [{ house, stance: people[house] === 'neutral' && friends[house] === -1 ? 'enemy' as const : people[house], isAlly: known.includes(house) }] : [])),
      friendsGained: SIDE_HOUSES.filter(house => friends[house] === 1 && !known.includes(house)),
      friendsLost: SIDE_HOUSES.filter(house => friends[house] === -1 && known.includes(house)),
    };
  }

  private about(id: number): StoryText {
    const { storm, script } = land(this.state, id);
    if (storm) return storyText('MiscMessages', 'Stormwarning');
    const mini = script && missionScript(script).mini;
    return mini ? storyText('MiniBriefing', mini) : storyText('ExtraFrontEnd', 'BaseStandard');
  }

  // ── What the player does ─────────────────────────────────────────

  done(): void {
    const stage = this.stage();
    if (stage.kind !== 'films' && stage.kind !== 'enemy-battle' && stage.kind !== 'debriefing') {
      throw new Error(`"${stage.kind}" is not over by looking at it`);
    }
    this.state.stages.shift();
    if (stage.kind === 'enemy-battle') {
      const territory = land(this.state, stage.territory);
      if (stage.taken) territory.owner = stage.attacker;
      territory.buildings = [];
      this.endTurn();
    } else if (stage.kind === 'debriefing' && stage.debriefing.territory !== null) {
      this.endTurn();
    }
    this.goOn();
  }

  chooseBaron(side: 'gunseng' | 'copec'): void {
    this.expect('choose-baron');
    this.state.baron = side === 'gunseng' ? 'a' : 'b';
    // For Gunseng the player attacks Copec's palace, for Copec he holds it
    this.state.phase = side === 'gunseng' ? 14 : 15;
    this.state.stages = [{ kind: 'mission' }];
  }

  armyMoves(armyId: number): number[] {
    if (this.stage().kind !== 'player-turn') return [];
    const army = this.army(armyId);
    const { armies } = this.state;
    return [army.home, ...neighboursOf(this.state, army.home, this.state.house)].filter(t => !armies.some(a => a.at === t));
  }

  moveArmy(armyId: number, to: number): void {
    this.expect('player-turn');
    if (!this.armyMoves(armyId).includes(to)) throw new Error(`Army ${armyId} cannot go to territory ${to}`);
    this.army(armyId).at = to;
  }

  commitArmy(plan: BattlePlan, armyId: number, committed: boolean): BattlePlan {
    const changed = changeCommitment(this.state, plan, armyId, committed);
    const stage = this.stage();
    if (stage.kind === 'defence') stage.heldBack = heldBack(changed);
    return changed;
  }

  planAttack(territory: number, from?: number): BattlePlan {
    this.expect('player-turn');
    return this.attack(territory, from ?? this.usualStart(territory), []);
  }

  /** Any neighbour, but the same one each time the player looks, and without changing what happens next. */
  private usualStart(territory: number): number {
    const [a, b] = this.rng.getState();
    return new DeterministicRNG(a ^ b ^ territory).pick(neighboursOf(this.state, territory, this.state.house));
  }

  private attack(territory: number, from: number, held: readonly number[]): TerritoryPlan {
    if (!attackTargets(this.state, this.state.house).includes(territory)) throw new Error(`Territory ${territory} cannot be attacked now`);
    if (!neighboursOf(this.state, territory, this.state.house).includes(from)) throw new Error(`No attack on territory ${territory} can start from ${from}`);
    return attackPlan(this.state, territory, from, held);
  }

  mapOf({ territory }: BattlePlan): string { return territory === null ? currentStoryMission(this.state).map : `T${territory}`; }

  /** Can be asked again for the same plan: that is how a lost battle is replayed. */
  battle(plan: BattlePlan): CampaignBattle {
    const stage = this.stage();
    if (stage.kind === 'mission') {
      this.state.fighting = { territory: null, from: null, armies: [] };
      return storyBattle(this.state);
    }
    let settled: TerritoryPlan;
    if (stage.kind === 'player-turn' && plan.territory !== null && plan.from !== null) {
      settled = this.attack(plan.territory, plan.from, heldBack(plan));
    } else if (stage.kind === 'defence' && plan.territory === stage.territory) {
      stage.heldBack = heldBack(plan);
      settled = defencePlan(this.state, stage);
    } else {
      throw new Error(`This battle does not belong to "${stage.kind}"`);
    }
    this.state.fighting = {
      territory: settled.territory, from: settled.from, armies: settled.armies.filter(a => a.committed).map(a => a.id),
    };
    return territoryBattle(this.state, settled);
  }

  canReplay(plan: BattlePlan): boolean {
    return plan.territory === null || isCapital(plan.territory) || this.profile.replayAll;
  }

  finish(result: BattleResult): void {
    const { fighting } = this.state;
    const stage = this.stage();
    if (!fighting) throw new Error('No battle has begun');
    this.state.fighting = null;
    if (fighting.territory === null) this.finishMission(result);
    else this.finishBattle({ ...fighting, territory: fighting.territory }, stage.kind === 'defence' ? stage : null, result);
  }

  resign(): void {
    const s = this.state;
    const stage = this.stage();
    if (stage.kind === 'mission') {
      s.defeat = 'given-up';
      s.stages = [];
    } else if (stage.kind === 'defence') {
      const territory = land(s, stage.territory);
      s.armies = s.armies.filter(a => a.at !== stage.territory);
      s.nextDefence = null;
      this.lose(stage);
      this.count(stage.territory, false, false);
      territory.untouched = true;
      territory.buildings = [];
      s.stages = [];
      this.endTurn();
    } else {
      throw new Error(`There is nothing to resign in "${stage.kind}"`);
    }
    s.fighting = null;
    this.goOn();
  }

  // ── After a battle ───────────────────────────────────────────────

  private finishMission(result: BattleResult): void {
    const s = this.state;
    const { script } = currentStoryMission(s);
    const title = storyPlan(s).title;
    const techBefore = battleTech(s, 'player');
    let friends: FriendChanges = { newFriends: [], lostFriends: [] };
    let armiesGained = 0;
    if (result.won) {
      friends = this.changeFriends(script);
      s.missionDefeats = 0;
      if (s.phase === LAST_PHASE) {
        this.show(result, script, { territory: null, title, techBefore, armiesGained, armiesLost: 0, ...friends });
        s.stages.push({ kind: 'films', films: filmsOfVictory(s.house, s.baron) }, { kind: 'won' });
        return;
      }
      s.phase = PHASE_AFTER[s.phase];
      if (onArrakis(s.phase)) {
        s.battles = 0;
        s.lost = 0;
        this.raiseTech();
        for (let i = 0; i < this.profile.armiesPerChapter; i++) armiesGained += this.raiseArmy(TERRITORIES);
      }
    } else {
      s.missionDefeats++;
    }
    this.show(result, script, { territory: null, title, techBefore, armiesGained, armiesLost: 0, ...friends });
  }

  private finishBattle(fighting: Fighting & { territory: number }, defence: Defence | null, result: BattleResult): void {
    const s = this.state;
    const territory = land(s, fighting.territory);
    const script = defence ? defence.script : territory.script;
    const techBefore = battleTech(s, 'player');
    const armies = this.settleArmies(fighting, defence, result);
    const friends = script ? this.changeFriends(script) : { newFriends: [], lostFriends: [] };
    if (!defence) {
      const played = script ? missionScript(script) : null;
      s.nextDefence = (result.objectiveMet ? played?.nextIfMet : played?.nextIfMissed) ?? null;
      if (result.won) {
        if (isCapital(fighting.territory)) s.target = territory.owner;
        territory.owner = s.house;
      } else if (isCapital(fighting.territory)) {
        s.defeat = 'capital';
      }
    } else if (!result.won) {
      this.lose(defence);
    }
    territory.script = null;
    territory.untouched = false;
    territory.scarred = true;
    territory.buildings = copyOf(result.buildings);
    this.count(fighting.territory, result.won, !defence && result.won);
    this.show(result, script, { territory: fighting.territory, title: null, techBefore, ...armies, ...friends }, !defence);
  }

  /** The territory goes to the enemy. */
  private lose(defence: Defence): void {
    land(this.state, defence.territory).owner = defence.attacker;
    if (LAST_LINE[this.state.house].includes(defence.territory)) {
      this.state.lastLineLosses++;
      // The warning comes for this even when it has been shown for less
      this.state.warned = false;
    }
  }

  private count(territory: number, won: boolean, captured: boolean): void {
    const s = this.state;
    s.lastBattle = territory;
    s.battles++;
    if (captured) s.captured++;
    if (!won) s.lost++;
    this.raiseTech();
    if (s.phase === 3 && s.lost >= this.profile.lostBattles) s.defeat ??= 'battles';
    if (s.lastLineLosses > this.profile.lastLineLosses) s.defeat ??= 'last-line';
  }

  private raiseTech(): void {
    const s = this.state;
    const next = TECH_STEPS[s.tech];
    if (!next || ('phase' in next ? s.phase < next.phase : s.captured < next.captured)) return;
    s.tech++;
    s.captured = 0;
  }

  /** The mission itself decides about friends, whether it is won or not. */
  private changeFriends(script: string): FriendChanges {
    const s = this.state;
    const { friends } = missionScript(script);
    const newFriends = SIDE_HOUSES.filter(side => friends[side] === 1 && !s.friends.includes(side));
    const lostFriends = SIDE_HOUSES.filter(side => friends[side] === -1 && s.friends.includes(side));
    s.friends = SIDE_HOUSES.filter(side => (s.friends.includes(side) || newFriends.includes(side)) && !lostFriends.includes(side));
    return { newFriends, lostFriends };
  }

  /** One of the armies that took part holds the territory, the others are used up. A retreat saves enough for a new one. */
  private settleArmies(fighting: Fighting & { territory: number }, defence: Defence | null, result: BattleResult): { armiesGained: number; armiesLost: number } {
    const s = this.state;
    const involved = fighting.armies.map(id => this.army(id));
    const stays = result.won ? involved[0] : undefined;
    s.armies = s.armies.filter(a => a === stays || !involved.includes(a));
    if (stays) stays.at = fighting.territory;
    let armiesGained = 0;
    if (result.retreated && !result.won) {
      armiesGained = this.raiseArmy(defence ? neighbours(fighting.territory) : [fighting.from!]);
    }
    return { armiesGained, armiesLost: involved.length - (stays ? 1 : 0) };
  }

  /** A new army on one of these places, where the player has a free one. */
  private raiseArmy(places: readonly number[]): 0 | 1 {
    const s = this.state;
    const free = places.filter(t => land(s, t).owner === s.house && !s.armies.some(a => a.at === t));
    if (free.length === 0) return 0;
    const at = this.rng.pick(free);
    s.armies.push({ id: ++s.armiesRaised, at, home: at });
    return 1;
  }

  private show(
    result: BattleResult, script: string | null,
    changes: Pick<Debriefing, 'territory' | 'techBefore' | 'armiesGained' | 'armiesLost' | 'newFriends' | 'lostFriends'> & { title: string | null },
    attacked = false,
  ): void {
    const { title, ...known } = changes;
    this.state.commanded = [...new Set([...this.state.commanded, ...result.commanded ?? []])];
    const played = script ? missionScript(script) : null;
    const outcome = attacked ? (result.won ? 'ResultsWonTerritory' : 'ResultsRepelled') : (result.won ? 'ResultsHeldTerritory' : 'ResultsLostTerritory');
    this.state.stages = [{
      kind: 'debriefing',
      title,
      outcome: known.territory === null ? null : outcome,
      text: played && (result.objectiveMet ? played.met : !result.won && played.missed === played.met ? LOST_MISSION[this.state.house] : played.missed),
      debriefing: {
        ...known,
        won: result.won,
        objectiveMet: result.objectiveMet,
        captured: attacked && result.won,
        lostTerritory: known.territory !== null && !attacked && !result.won,
        techAfter: battleTech(this.state, 'player'),
        result: copyOf(result),
      },
    }];
  }

  // ── What comes next ──────────────────────────────────────────────

  /** Until there is something to show or to do. */
  private goOn(): void {
    const s = this.state;
    while (s.stages.length === 0) {
      const mission = this.missionDue();
      if (s.defeat) this.endCampaign(s.defeat);
      else if (mission !== null) this.beginMission(mission);
      else {
        this.warn();
        if (s.turn === 0) this.beginTurn();
        else this.enemyTurn(s.turn);
      }
    }
  }

  private endCampaign(reason: DefeatReason): void {
    const s = this.state;
    // After a lost mission of the story its film has just been seen
    if (s.missionDefeats === 0) s.stages.push({ kind: 'films', films: [LOST_FILM[s.house]] });
    s.stages.push({ kind: 'lost', reason });
  }

  private missionDue(): number | null {
    const { phase, turn, battles, target } = this.state;
    if (!onArrakis(phase)) return phase;
    // The way to a homeworld is open only for a moment: nobody else moves before
    if (phase === 3) return target ? 12 : null;
    return turn === 0 && battles >= BATTLES_PER_CHAPTER ? (phase === 1 ? 10 : 11) : null;
  }

  private beginMission(phase: number): void {
    const s = this.state;
    s.phase = phase;
    if (s.missionDefeats > 0) {
      s.stages.push({ kind: 'films', films: [(phase === LAST_PHASE ? LAST_BATTLE_LOST_FILM : LOST_FILM)[s.house]] });
    } else {
      this.showPhaseFilms();
    }
    s.stages.push({ kind: s.house === 'HK' && phase === 11 ? 'choose-baron' : 'mission' });
  }

  private showPhaseFilms(): void {
    const s = this.state;
    if (s.filmPhase === s.phase) return;
    s.filmPhase = s.phase;
    const films = filmsBeforePhase(s.house, s.phase, s.baron, s.target);
    if (films.length > 0) s.stages.push({ kind: 'films', films });
  }

  /** Once, and again only after its reason was gone in between. */
  private warn(): void {
    const s = this.state;
    const near = [...NEAR_HOME[s.house], ...LAST_LINE[s.house]];
    const danger = (s.phase === 3 && s.lost >= WARNING_AFTER) || near.some(t => land(s, t).owner !== s.house);
    if (danger && !s.warned) s.stages.push({ kind: 'films', films: [WARNING_FILM[s.house]] });
    s.warned = danger;
  }

  private beginTurn(): void {
    const s = this.state;
    s.playerAttacked = false;
    s.nextDefence = null;
    dealMissions(s, this.rng);
    this.rollStorms();
    for (const territory of s.territories) territory.temper = this.rollTemper(true);
    for (const army of s.armies) army.home = army.at;
    this.showPhaseFilms();
    s.stages.push({ kind: 'player-turn' });
  }

  private rollTemper(playerAttacks: boolean): Temper {
    const any = () => this.rng.int(0, 2) as 0 | 1 | 2;
    const { phase } = this.state;
    const style = !playerAttacks ? 0 : phase === 1 ? 2 : any();
    return { style, strength: phase === 1 ? 0 : phase === 2 ? any() : 2 };
  }

  /**
   * One storm over the land of each enemy that the player could attack, two
   * where there is much of it in the later chapters. Something always stays
   * open: two storms can only close the map in front of a capital whose last
   * line is lost.
   */
  private rollStorms(): void {
    const s = this.state;
    const lists = turnOrder(s.house).slice(1).map(enemy => attackTargets(s, s.house, enemy).filter(t => !isCapital(t)));
    for (const list of lists) {
      if (list.length === 0) continue;
      const calm = s.phase === 1 ? list.find(t => !land(s, t).script) : undefined;
      land(s, calm ?? this.rng.pick(list)).storm = true;
      if (s.phase !== 1 && list.length > 3) land(s, this.rng.pick(list)).storm = true;
    }
  }

  private clearStorms(): void {
    for (const territory of this.state.territories) territory.storm = false;
  }

  private enemyTurn(slot: 1 | 2): void {
    const s = this.state;
    const attacker = turnOrder(s.house)[slot];
    const move = enemyMove(s, slot, this.profile, this.rng);
    if (!move) {
      this.endTurn();
    } else if (move.victim === s.house) {
      s.playerAttacked = true;
      const { territory, from } = move;
      s.stages.push({ kind: 'defence', attacker, from, territory, script: s.nextDefence, temper: this.rollTemper(false), heldBack: [] });
    } else {
      const { territory, from, victim } = move;
      s.stages.push({ kind: 'enemy-battle', attacker, defender: victim, from, territory, taken: rivalBattleWon(s, attacker, move, this.rng) });
    }
  }

  private endTurn(): void {
    const s = this.state;
    s.turn = ((s.turn + 1) % 3) as Slot;
    if (s.turn === 0) this.clearStorms();
  }

  // ── Small things ─────────────────────────────────────────────────

  private stage(): Stage {
    return this.state.stages[0];
  }

  private expect(kind: Stage['kind']): void {
    const now = this.stage().kind;
    if (now !== kind) throw new Error(`This belongs to "${kind}", but now is "${now}"`);
  }

  private army(id: number): CampaignState['armies'][number] {
    const found = this.state.armies.find(a => a.id === id);
    if (!found) throw new Error(`There is no army ${id}`);
    return found;
  }
}

interface FriendChanges {
  newFriends: SideHouse[];
  lostFriends: SideHouse[];
}

function heldBack(plan: BattlePlan): number[] {
  return plan.armies.filter(a => !a.committed).map(a => a.id);
}
