/** The campaign as a player meets it, played through its public steps. Nothing here needs the game's files. */
import { armyNews } from '../../src/campaign/armyNews';
import { newNames } from '../../src/ui/campaign/NewUnits';
import { describe, expect, it } from 'vitest';
import { firstOwner, HOUSES, JUMP_POINT, LAST_LINE, neighbours, TERRITORIES, type House } from '../../src/campaign/Arrakis';
import type { BattleResult, CampaignBattle } from '../../src/campaign/Battle';
import { CampaignGame, type BattlePlan, type CampaignDifficulty, type CampaignStep, type Debriefing } from '../../src/campaign/CampaignGame';
import { LOST_FILM, WARNING_FILM } from '../../src/campaign/Films';

function result(won: boolean, more: Partial<BattleResult> = {}): BattleResult {
  return {
    won, objectiveMet: won, retreated: false, buildings: [], minutes: 10,
    score: { unitsKilled: 0, unitsLost: 0, buildingsKilled: 0, buildingsLost: 0, spiceHarvested: 0, built: 0 }, ...more,
  };
}

function fight(game: CampaignGame, plan: BattlePlan, outcome: BattleResult): { battle: CampaignBattle; debriefing: Debriefing } {
  const battle = game.battle(plan);
  game.finish(outcome);
  const step = game.step();
  if (step.kind !== 'debriefing') throw new Error(`"${step.kind}" after a battle`);
  return { battle, debriefing: step.debriefing };
}

type Kind = CampaignStep['kind'];

/** Go on until one of these steps comes. Battles on the way are won, attacks go where `target` says. */
function playUntil(game: CampaignGame, kinds: Kind[], options: { target?: (game: CampaignGame) => number; defend?: boolean } = {}): CampaignStep {
  const { target = anyTarget, defend = true } = options;
  for (let i = 0; i < 1000; i++) {
    const step = game.step();
    if (kinds.includes(step.kind)) return step;
    switch (step.kind) {
      case 'choose-baron': game.chooseBaron('gunseng'); break;
      case 'mission': fight(game, step.plan, result(true)); break;
      case 'defence': fight(game, step.plan, result(defend)); break;
      case 'player-turn': fight(game, game.planAttack(target(game)), result(true)); break;
      case 'won': case 'lost': throw new Error(`The campaign was ${step.kind} before ${kinds}`);
      default: game.done();
    }
  }
  throw new Error(`Never came to ${kinds}`);
}

const attackable = (game: CampaignGame) => game.view().territories.filter(t => t.attackable);
const anyTarget = (game: CampaignGame) => attackable(game).find(t => !t.jumpPointOf)!.id;

/** The attack that brings the player closest to a territory */
function towards(goal: number): (game: CampaignGame) => number {
  const distance = new Map([[goal, 0]]);
  for (const [t, d] of distance) for (const n of neighbours(t)) if (!distance.has(n)) distance.set(n, d + 1);
  return game => attackable(game).filter(t => !t.jumpPointOf || t.id === goal).sort((a, b) => distance.get(a.id)! - distance.get(b.id)!)[0].id;
}

function toChapter(phase: number, house: House, difficulty: CampaignDifficulty, seed: number): CampaignGame {
  const game = CampaignGame.start(house, difficulty, seed);
  while (game.view().phase !== phase || game.step().kind !== 'player-turn') {
    playUntil(game, ['player-turn']);
    if (game.view().phase !== phase) fight(game, game.planAttack(anyTarget(game)), result(true));
  }
  return game;
}

describe('what is new to build', () => {
  // After seven Mongooses in the first battle the Mongoose was announced as new, and the map said "something new" and not what
  it('is not what the player has commanded, and the map knows what the next conquest brings', () => {
    let game = CampaignGame.start('AT', 'normal', 1);
    playUntil(game, ['mission']);
    const step = game.step();
    if (step.kind !== 'mission') throw new Error('No first mission');
    fight(game, step.plan, result(true, { commanded: ['ATMongoose', 'ATSniper'] }));
    game = CampaignGame.load(JSON.parse(JSON.stringify(game.save())));
    playUntil(game, ['player-turn']);
    const { commanded, tech, techAfterCapture } = game.view();
    expect(commanded).toEqual(['ATMongoose', 'ATSniper']);
    expect(newNames('AT', tech, techAfterCapture)).toContain('APC');
  });
});

describe('the people of a territory', () => {
  // "With you: Sardaukar" stood at the top, and beside it "The Sardaukar here are neither friends nor enemies yet"
  it('are known to belong to an ally of the player', () => {
    const game = CampaignGame.start('OR', 'normal', 3);
    playUntil(game, ['player-turn']);
    const state = game.save();
    state.territories.forEach(territory => { if (territory.script) territory.script = 'ORP1M3SA'; });
    const people = (friends: typeof state.friends) => CampaignGame.load({ ...state, friends }).view().territories.flatMap(territory => territory.people).filter(({ house }) => house === 'SA');
    expect(people([]).length).toBeGreaterThan(0);
    expect(people([]).some(({ isAlly }) => isAlly)).toBe(false);
    expect(people(['SA']).every(({ isAlly }) => isAlly)).toBe(true);
  });
});

describe('a campaign', () => {
  it.each(HOUSES)('begins for %s with the first mission, then six territories in reach, one storm for each enemy and one army', house => {
    const game = CampaignGame.start(house, 'normal', 7);
    const first = playUntil(game, ['mission']);
    expect(first.kind === 'mission' && game.battle(first.plan)).toMatchObject({
      mapId: { AT: 'U1', OR: 'U2', HK: 'U3' }[house], script: `${house}Start`, special: true, playerAttacks: false, enemy: null, attackerGetsMcv: false,
    });
    playUntil(game, ['player-turn']);
    const { territories, tech } = game.view();
    expect(territories.map(t => t.owner)).toEqual(TERRITORIES.map(firstOwner));
    const storms = territories.filter(t => t.storm);
    expect(storms.map(t => t.owner).sort()).toEqual(HOUSES.filter(h => h !== house).sort());
    expect(attackable(game).length + storms.length).toBe(6);
    expect(territories.filter(t => t.army).map(t => t.owner)).toEqual([house]);
    expect(tech).toBe(3);
  });

  it.each([[true], [false]])('leaves the first chapter after one attack and one defence, won: %s', won => {
    const game = CampaignGame.start('OR', 'normal', 3);
    playUntil(game, ['player-turn']);
    fight(game, game.planAttack(anyTarget(game)), result(won));
    game.done();
    const defence = playUntil(game, ['defence']);
    if (defence.kind !== 'defence') return;
    expect(defence.plan).toMatchObject({ defender: 'OR', money: 2500, temper: { style: 0, strength: 0 } });
    fight(game, defence.plan, result(won));
    game.done();
    const next = playUntil(game, ['mission', 'player-turn']);
    expect(next.kind === 'mission' && next.plan.script).toBe('Ordos Heighliner Mission');
  });

  it.each(HOUSES.flatMap(house => HOUSES.filter(h => h !== house).map(enemy => [house, enemy] as const)))(
    '%s takes the capital of %s, goes to its homeworld at once and then to the last battle', (house, enemy) => {
      const game = CampaignGame.start(house, 'normal', 11);
      const target = towards(JUMP_POINT[enemy]);
      let attacked = 0;
      while (attacked !== JUMP_POINT[enemy]) {
        playUntil(game, ['player-turn'], { target });
        attacked = target(game);
        fight(game, game.planAttack(attacked), result(true));
      }
      game.done();
      const films = game.step();
      expect(films.kind).toBe('films');
      game.done();
      const homeworld = game.step();
      if (homeworld.kind !== 'mission') throw new Error(homeworld.kind);
      expect(fight(game, homeworld.plan, result(true)).battle).toMatchObject({
        mapId: { AT: 'A1', OR: 'A2', HK: 'A3' }[enemy], playerAttacks: true, attackerGetsMcv: true, enemy: { house: enemy, money: 2500, tech: 8 },
      });
      const last = playUntil(game, ['mission']);
      expect(last.kind === 'mission' && fight(game, last.plan, result(true)).battle.mapId).toBe('E1');
      expect(playUntil(game, ['won']).kind).toBe('won');
    });

  it.each([
    [true, 'ATP1D7FR', ['FR']],
    [false, 'ATP1D7FRFail', []],
  ] as const)('makes friends in the defence that follows a mission, its objective met: %s', (objectiveMet, script, friends) => {
    // The mission is dealt at random: the first campaign in which it can be attacked
    for (let seed = 1; seed < 100; seed++) {
      const game = CampaignGame.start('AT', 'normal', seed);
      playUntil(game, ['player-turn']);
      const plan = attackable(game).map(t => game.planAttack(t.id)).find(p => p.script === 'ATP1M7FR');
      if (!plan) continue;
      // Its objective is not the battle: both ways the battle is lost
      fight(game, plan, result(false, { objectiveMet }));
      game.done();
      const defence = playUntil(game, ['defence']);
      if (defence.kind !== 'defence') return;
      expect(defence.plan.script).toBe(script);
      const { battle, debriefing } = fight(game, defence.plan, result(false));
      expect(battle.player.sideHouses).toEqual(friends);
      expect(debriefing.newFriends).toEqual(friends);
      expect(game.view().friends).toEqual(friends);
      return;
    }
    throw new Error('ATP1M7FR never came');
  });

  it('can look at every target without changing what comes', () => {
    const game = toChapter(2, 'HK', 'normal', 5);
    const before = game.save();
    const looks = () => attackable(game).map(t => game.planAttack(t.id));
    expect(looks()).toEqual(looks());
    expect(game.save()).toEqual(before);
  });

  it('has the same future from a saved game, whenever it was saved', () => {
    const story = (reload: boolean) => {
      let game = CampaignGame.start('HK', 'hard', 21);
      const seen: string[] = [];
      for (let i = 0; i < 150; i++) {
        if (reload) game = CampaignGame.load(JSON.parse(JSON.stringify(game.save())));
        const step = game.step();
        seen.push(JSON.stringify([step, game.view()]));
        if (step.kind === 'won' || step.kind === 'lost') break;
        if (step.kind === 'choose-baron') game.chooseBaron('copec');
        else if (step.kind === 'player-turn' || step.kind === 'mission' || step.kind === 'defence') {
          game.battle(step.kind === 'player-turn' ? game.planAttack(anyTarget(game)) : step.plan);
          if (reload) game = CampaignGame.load(JSON.parse(JSON.stringify(game.save())));
          game.finish(result(i % 7 !== 0, { retreated: true }));
        } else game.done();
      }
      return seen;
    };
    const once = story(false);
    expect(once.length).toBeGreaterThan(60);
    expect(story(true)).toEqual(once);
  });

  it('keeps one of the armies that won, and a retreat saves a new one', () => {
    const game = toChapter(3, 'AT', 'normal', 2);
    const target = attackable(game).map(t => game.planAttack(t.id)).find(p => p.armies.length > 0)!;
    const { battle, debriefing } = fight(game, target, result(true));
    expect(battle.player.armies).toBe(target.armies.length);
    expect(debriefing.armiesLost).toBe(target.armies.length - 1);
    expect(game.view().territories[target.territory! - 1].army?.id).toBe(target.armies[0].id);
    game.done();

    playUntil(game, ['player-turn']);
    const armies = () => game.view().territories.filter(t => t.army).map(t => t.id);
    const held = armies();
    const lost = game.planAttack(anyTarget(game));
    const { debriefing: retreat } = fight(game, lost, result(false, { retreated: true }));
    // "have formed a new reserve force" stood beside "Your reserve force was lost"
    expect(armyNews({ ...retreat, armiesLost: 1 })).toEqual(['Your reserve force got away.']);
    const used = lost.armies.map(a => a.at);
    expect(armies().sort()).toEqual([...held.filter(t => !used.includes(t)), lost.from!].sort());
  });
});

describe('losing', () => {
  it.each([['normal', 5], ['easy', 8]] as const)('on %s comes after %i lost battles in the third chapter, with a warning before', (difficulty, allowed) => {
    const game = toChapter(3, 'HK', difficulty, 4);
    expect(game.view().lostBattlesAllowed).toBe(allowed);
    const films: string[] = [];
    let lost = 0;
    let step = game.step();
    while (step.kind !== 'lost') {
      if (step.kind === 'films') films.push(...step.films);
      if (step.kind === 'player-turn') {
        fight(game, game.planAttack(anyTarget(game)), result(false));
        expect(game.view().lostBattles).toBe(++lost);
      } else if (step.kind === 'defence') fight(game, step.plan, result(true));
      game.done();
      step = game.step();
    }
    expect(step.reason).toBe('battles');
    expect(lost).toBe(allowed);
    expect(films).toEqual([WARNING_FILM.HK, LOST_FILM.HK]);
  });

  it('comes at once with a failed attack on a capital, which can be fought again', () => {
    const game = toChapter(3, 'AT', 'normal', 8);
    const target = towards(JUMP_POINT.HK);
    while (target(game) !== JUMP_POINT.HK) {
      const plan = game.planAttack(target(game));
      expect(game.canReplay(plan)).toBe(false);
      fight(game, plan, result(true));
      game.done();
      playUntil(game, ['player-turn'], { target });
    }
    const plan = game.planAttack(JUMP_POINT.HK);
    expect(game.canReplay(plan)).toBe(true);
    expect(game.battle(plan)).toEqual(game.battle(plan));
    fight(game, plan, result(false));
    game.done();
    expect(playUntil(game, ['lost'])).toEqual({ kind: 'lost', reason: 'capital' });
  });

  it('a territory in front of the own capital ends the campaign, on easy only the second time', () => {
    /** Three defences are lost to let the enemy come near, and then the one that matters */
    const loseInFront = (difficulty: CampaignDifficulty) => {
      for (let seed = 1; seed < 200; seed++) {
        const game = toChapter(3, 'OR', difficulty, seed);
        for (let round = 0; round < 10; round++) {
          const step = playUntil(game, ['defence']);
          if (step.kind !== 'defence') break;
          const inFront = LAST_LINE.OR.includes(step.plan.territory!);
          fight(game, step.plan, result(!inFront && game.view().lostBattles >= 3));
          game.done();
          if (inFront) return game;
        }
      }
      throw new Error('The enemy never came so far');
    };
    const normal = loseInFront('normal');
    expect(normal.step()).toEqual({ kind: 'films', films: [LOST_FILM.OR] });
    normal.done();
    expect(normal.step()).toEqual({ kind: 'lost', reason: 'last-line' });

    const easy = loseInFront('easy');
    expect(easy.step()).toEqual({ kind: 'films', films: [WARNING_FILM.OR] });
    expect(playUntil(easy, ['player-turn']).kind).toBe('player-turn');
  });

  it('a mission of the story brings the film of failure and the same mission again, until the player gives up', () => {
    const game = CampaignGame.start('HK', 'normal', 9);
    playUntil(game, ['choose-baron']);
    expect(game.view().chapter).toBe('Choice of a side'); // the start page named the battle after it
    game.chooseBaron('copec');
    const mission = game.step();
    if (mission.kind !== 'mission') throw new Error(mission.kind);
    expect(game.battle(mission.plan)).toMatchObject({ mapId: 'V1', playerAttacks: false, attackerGetsMcv: true, enemy: { house: 'HK', money: 5000 } });
    const armies = game.view().territories.filter(t => t.army).length;
    fight(game, mission.plan, result(false));
    game.done();
    expect(game.step()).toEqual({ kind: 'films', films: [LOST_FILM.HK] });
    game.done();
    expect(game.step()).toEqual({ ...mission, defeats: 1 });
    expect(game.view().territories.filter(t => t.army).length).toBe(armies);
    game.resign();
    expect(game.step()).toEqual({ kind: 'lost', reason: 'given-up' });
  });
});
