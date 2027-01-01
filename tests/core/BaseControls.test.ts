import { describe, expect, it } from 'vitest';
import { orderBuild } from '../../src/input/BaseControls';

/** A game in which a starport is allowed and paid for, and either fits somewhere or not */
function game(hasRoom: boolean) {
  const given: unknown[] = [], said: string[] = [];
  const ctx = {
    gameRules: { buildings: new Map([['ATStarport', { name: 'ATStarport' }]]) },
    productionSystem: { getBuildBlockReason: () => null },
    buildingPlacement: { hasRoomFor: () => hasRoom },
    orders: { give: (order: unknown) => given.push(order) },
    selectionPanel: { addMessage: (text: string) => said.push(text) },
    audioManager: { getDialogManager: () => null },
  };
  return { ctx: ctx as never, given, said };
}

describe('a click on a building', () => {
  it('takes no money for one that would fit nowhere, and says so', () => {
    const { ctx, given, said } = game(false);
    orderBuild(ctx, 'ATStarport', true);
    expect(given).toEqual([]);
    expect(said).toHaveLength(1);
  });

  it('orders one that has room', () => {
    const { ctx, given } = game(true);
    orderBuild(ctx, 'ATStarport', true);
    expect(given).toEqual([{ type: 'build', name: 'ATStarport' }]);
  });
});
