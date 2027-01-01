/** What is kept between the battles, from the start of a campaign to its end. A player who takes the first answer everywhere stands in for the screens. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HOUSES, neighbours } from '../../src/campaign/Arrakis';
import type { BattleResult } from '../../src/campaign/Battle';
import type { BattlePlan, CampaignRules } from '../../src/campaign/CampaignGame';
import { campaignGoesOn, finishCampaignBattle, playCampaign, returnToCampaign, savedCampaign, startCampaign } from '../../src/campaign/CampaignFlow';
import type { CampaignStage } from '../../src/ui/campaign/CampaignStage';

const player = vi.hoisted(() => ({ again: false, leavesMap: false, films: [] as string[], seen: [] as string[] }));

vi.mock('../../src/ui/FilmPlayer', () => ({ playFilms: async (films: readonly string[]) => { player.films.push(...films); } }));
vi.mock('../../src/ui/campaign/BriefingScreen', () => ({ brief: async () => 'accept' }));
vi.mock('../../src/ui/campaign/ResultsScreen', () => ({ showResults: async () => { player.seen.push('results'); } }));
vi.mock('../../src/ui/campaign/ChoiceScreens', () => ({
  askBaron: async () => 'copec', askReplay: async () => player.again, showEnd: async () => { player.seen.push('end'); },
}));
vi.mock('../../src/ui/campaign/MapScreen', () => ({
  playerTurn: async (_: unknown, rules: CampaignRules) => (player.leavesMap ? null : rules.planAttack(nearest(rules))),
  showEnemyBattle: async () => 'seen',
  askDefence: async (_: unknown, __: unknown, plan: BattlePlan) => ({ plan }),
}));

/** An enemy capital when one can be reached, else where most of the own land is near. */
function nearest(rules: CampaignRules): number {
  const { house, territories } = rules.view();
  const worth = (id: number) => neighbours(id).filter(n => territories[n - 1].owner === house).length + (territories[id - 1].jumpPointOf ? 100 : 0);
  return territories.filter(t => t.attackable).sort((a, b) => worth(b.id) - worth(a.id))[0].id;
}

const stage = { sounds: { silence() {} }, hide() {} } as unknown as CampaignStage;
const play = () => playCampaign(stage);

const result = (won: boolean): BattleResult => ({
  won, objectiveMet: won, retreated: false, buildings: [], minutes: 10,
  score: { unitsKilled: 1, unitsLost: 1, buildingsKilled: 1, buildingsLost: 1, spiceHarvested: 0, built: 1 },
});

function storage(): Storage {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); },
    removeItem: (key: string) => { kept.delete(key); },
  } as unknown as Storage;
}

beforeEach(() => {
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('sessionStorage', storage());
  vi.stubGlobal('window', { location: { replace() {} } });
  Object.assign(player, { again: false, leavesMap: false, films: [], seen: [] });
});

describe('The campaign between the battles', () => {
  it.each(HOUSES)('leads House %s from the first battle to the last and then leaves nothing behind', async house => {
    startCampaign(house, 'normal', 7);
    const phases: number[] = [];
    let battles = 0;
    for (let battle = await play(); battle; battle = await play()) {
      if (phases.at(-1) !== battle.phase) phases.push(battle.phase);
      expect(battle.player.house).toBe(house);
      finishCampaignBattle(result(true));
      if (++battles > 60) break;
    }
    expect(phases).toEqual([0, 1, 10, 2, house === 'HK' ? 15 : 11, 3, 12, 13]);
    expect(player.seen.filter(s => s === 'results')).toHaveLength(battles);
    expect(player.seen.at(-1)).toBe('end');
    expect(player.films.at(-1)).toBe('CREDITS');
    expect(savedCampaign()).toBeNull();
  });

  it('goes on by itself after a battle, once, and not after anything else', async () => {
    startCampaign('AT', 'normal', 7);
    expect(campaignGoesOn()).toBe(false);
    await play();
    expect(campaignGoesOn()).toBe(false);
    finishCampaignBattle(result(true));
    returnToCampaign();
    expect(campaignGoesOn()).toBe(true);
    expect(campaignGoesOn()).toBe(false);
  });

  it('asks whether a lost battle shall be fought again, and counts it only when not', async () => {
    startCampaign('AT', 'easy', 7);
    await play();
    finishCampaignBattle(result(true));
    const first = await play();
    finishCampaignBattle(result(false));
    player.again = true;
    expect(await play()).toEqual(first);
    expect(savedCampaign()!.lostBattles).toBe(0);
    finishCampaignBattle(result(false));
    player.again = false;
    await play();
    expect(savedCampaign()!.lostBattles).toBe(1);
  });

  it('opens the map again when a battle was left, and the battle has not happened', async () => {
    startCampaign('HK', 'normal', 7);
    await play();
    finishCampaignBattle(result(true));
    await play();
    player.leavesMap = true;
    expect(await play()).toBeNull();
    expect(savedCampaign()).toMatchObject({ phase: 1, lostBattles: 0, turn: 'HK' });
    expect(() => finishCampaignBattle(result(true))).toThrow();
  });

  it('takes the result of a battle that was saved and loaded, whatever happened in between', async () => {
    startCampaign('OR', 'normal', 7);
    await play();
    const saved = localStorage.getItem('ebfd_campaign')!;
    finishCampaignBattle(result(true));
    await play();
    localStorage.setItem('ebfd_campaign', saved);
    finishCampaignBattle(result(true));
    expect(savedCampaign()!.phase).toBe(1);
  });

  it('does not offer a campaign of an older version, or a broken one', () => {
    localStorage.setItem('ebfd_campaign', JSON.stringify({ housePrefix: 'AT', territories: [] }));
    expect(savedCampaign()).toBeNull();
    localStorage.setItem('ebfd_campaign', '{broken');
    expect(savedCampaign()).toBeNull();
  });
});
