import { beforeAll, describe, expect, it } from 'vitest';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');
type Code = typeof import('../../tools/battle/placing');
type Battle = Awaited<ReturnType<Code['createBattle']>>;

let code: Code, ctx: Battle;
/** The construction yard, and its first tile */
let yard: { x: number; z: number };

const spawn = (name: string, x: number, z: number) => {
  ctx.spawnBuilding(ctx.game.getWorld(), name, 0, x, z);
  ctx.buildingGrid.update(ctx.game.getWorld());
};
const sitesFor = (name: string, vehicles: { x: number; z: number }[] = []) => new code.Sites(
  ctx.buildingGrid, ctx.terrain, ctx.gameRules.buildings.get(name)!, 0, () => 'Barracks', vehicles,
);

beforeAll(async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  code = await loadBattleCode(resolve(root, 'tools/battle/placing.ts'));
  ctx = await code.createBattle(root, { map: 'M25', players: [{ prefix: 'HK', difficulty: 'easy' }], seed: 3, start: 'empty', credits: 0 });
  ctx.buildingGrid.update(ctx.game.getWorld());
  const start = ctx.mapMetadata!.spawnPoints[0];
  yard = ctx.buildingGrid.findSite(ctx.gameRules.buildings.get('ATConYard')!, start.x * 2, start.z * 2, null)!;
  spawn('ATConYard', yard.x, yard.z);
}, 60_000);

describe('a building in the hand', () => {
  it('goes to the nearest place where it fits, and there is one nearly everywhere around the base', () => {
    const def = ctx.gameRules.buildings.get('ATFactory')!, sites = sitesFor('ATFactory'), { buildingGrid: grid } = ctx;
    let found = 0;
    for (let i = 0; i < 60; i++) {
      const x = yard.x / 2 - 4 + Math.cos(i / 3) * (8 + i / 5), z = yard.z / 2 - 4 + Math.sin(i / 3) * (8 + i / 5);
      const site = sites.nearest(x, z, 12);
      if (!site) continue;
      found++;
      expect(grid.fits(def, site.tx, site.tz) && grid.isNearOwn(def, site.tx, site.tz, 0)).toBe(true);
      const tx = Math.round(x), tz = Math.round(z);
      if (grid.fits(def, tx, tz) && grid.isNearOwn(def, tx, tz, 0)) expect(site).toMatchObject({ tx, tz });
    }
    expect(found).toBeGreaterThan(50);
  });

  it('says why it cannot stand somewhere', () => {
    const sites = sitesFor('ATBarracks'), tx = Math.floor(yard.x / 2), tz = Math.floor(yard.z / 2);
    expect(sites.why(tx - 2, tz - 2)).toBe('barracks in the way');
    expect(sites.why(tx + 40, tz)).toBe('too far from your base');
  });

  it('rather goes beside a gap than to shut a vehicle in', () => {
    const walled = ctx.buildingGrid.findSite(ctx.gameRules.buildings.get('ATRefinery')!, yard.x + 24, yard.z, 0)!;
    const tx = Math.floor(walled.x / 2) - 3, tz = Math.floor(walled.z / 2) - 3, gap = [tx + 3, tx + 4];
    // A yard of six by six tiles behind walls, with a gap of two
    for (let i = 0; i < 8; i++) {
      for (const [x, z] of [[tx + i, tz], [tx + i, tz + 7], [tx, tz + i], [tx + 7, tz + i]]) {
        if (z === tz && gap.includes(x)) continue;
        spawn('ATWall', x * 2 + 1, z * 2 + 1);
      }
    }
    const inside = { x: (tx + 4) * 2, z: (tz + 4) * 2 }, trap = 'ATSmWindtrap', at = { tx: gap[0], tz };
    expect(ctx.buildingGrid.fits(ctx.gameRules.buildings.get(trap)!, at.tx, at.tz)).toBe(true);
    expect(sitesFor(trap).nearest(at.tx, at.tz, 9)).toMatchObject({ ...at, shutsIn: false });
    const beside = sitesFor(trap, [inside]).nearest(at.tx, at.tz, 9)!;
    expect(beside.shutsIn).toBe(false);
    expect(beside).not.toMatchObject(at);
  });
});
