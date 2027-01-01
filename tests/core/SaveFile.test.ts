import { beforeEach, expect, it, vi } from 'vitest';
import { CAMPAIGN_KEY } from '../../src/campaign/CampaignState';
import { captureBattle, undoesCampaign } from '../../src/core/save/SaveFile';
import type { GameContext } from '../../src/core/GameContext';

vi.mock('../../src/core/save/GameState', async original => ({ ...await original<object>(), captureState: () => ({ blobs: [], parts: [] }) }));

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } });
});

// Who loaded an older battle of the campaign lost the territories that he had taken since, without a word
it('knows a save that would undo what came after it in the campaign', () => {
  const ctx = (gameMode: string) => ({ setup: { house: { name: 'Ordos', gameMode }, mapId: 'U2' }, game: { getTickCount: () => 100 }, orders: { record: [] }, checks: [] }) as unknown as GameContext;
  kept.set(CAMPAIGN_KEY, '{"rules":{"phase":0}}');
  const first = captureBattle(ctx('campaign')).info, skirmish = captureBattle(ctx('skirmish')).info;
  expect(undoesCampaign(first)).toBe(false);
  kept.set(CAMPAIGN_KEY, '{"rules":{"phase":1}}');
  expect(undoesCampaign(first)).toBe(true);
  expect(undoesCampaign(skirmish)).toBe(false);
  kept.delete(CAMPAIGN_KEY);
  expect(undoesCampaign(first)).toBe(false);
});
