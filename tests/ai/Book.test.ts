import { beforeAll, expect } from 'vitest';
import { describe, it } from '../withGame';
import { resolve } from 'node:path';
import { MEASURED_ODDS, MEASURED_TYPES } from '../../src/ai/Odds';

const root = resolve(__dirname, '../..');
let field: import('../../tools/battle/armies').Field;
beforeAll(async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const { Field }: typeof import('../../tools/battle/armies') = await loadBattleCode(resolve(root, 'tools/battle/armies.ts'));
  field = await Field.open(root);
}, 60_000);

describe('What a computer player says before a fight', () => {
  const ours: [string, number][] = [['HKAssault', 3], ['HKFlamer', 15]], theirs: [string, number][] = [['ATInfantry', 20], ['ATMinotaurus', 2]];

  it('is the same from both sides, and twice the army is twice as strong', () => {
    expect(field.odds(ours, theirs) * field.odds(theirs, ours)).toBeCloseTo(1, 2);
    expect(field.odds(ours.map(([type, n]) => [type, 2 * n]), theirs) / field.odds(ours, theirs)).toBeCloseTo(2, 2);
  });

  it('rests on a table of all fighters that can be bought: `node tools/battle/armies.mjs odds` makes it', () => {
    expect(field.units().filter(unit => unit.armed && !unit.special).map(unit => unit.type).sort()).toEqual(MEASURED_TYPES);
    expect(MEASURED_ODDS.map(row => row.split(' ').filter(x => Number.isFinite(Number(x))).length)).toEqual(MEASURED_TYPES.slice(1).map((_, i) => i + 1));
  });
});
