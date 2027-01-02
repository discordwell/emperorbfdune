import { beforeAll, expect } from 'vitest';
import { describe, it } from '../withGame';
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

it('a second refinery and then a wall warn where they would take the last place of the Starport that is ordered, and nowhere else', async () => {
  const battle = await code.createBattle(root, { map: 'M24', seed: 5, person: 'AT', players: [{ prefix: 'OR', difficulty: 'easy' }] });
  const { BuildingType, Health, Owner, Position, footprintOf, positionOf } = code, { buildingGrid: grid, terrain, gameRules: { buildings } } = battle, world = battle.game.getWorld();
  const build = (name: string, { x, z }: { x: number; z: number }) => {
    const eid = battle.spawnBuilding(world, name, 0, x, z);
    grid.update(world);
    return eid;
  };
  grid.update(world);
  const yard = code.buildingQuery(world).find(eid => Owner.playerId[eid] === 0 && battle.typeRegistry.buildingTypeNames[BuildingType.id[eid]] === 'ATConYard')!;
  for (const name of ['ATOutpost', 'ATRefinery', 'ATFactory', 'ATBarracks']) build(name, grid.findSite(buildings.get(name)!, Position.x[yard], Position.z[yard], 0)!);
  const sites = (name: string) => new code.Sites(grid, terrain, buildings.get(name)!, 0, () => '', []);
  const refinery = footprintOf(buildings.get('ATRefinery')!), placesNow = () => sites('ATRefinery').all.filter((_, i) => i % 3 === 0);
  const foretell = (places: { tx: number; tz: number }[]) => { const port = sites('ATStarport'); return places.map(at => port.hasRoomBeside(refinery, at)); };
  // The base fills until somewhere the last place is at stake
  let places = placesNow(), foretold = foretell(places);
  for (let i = 0; i < 20 && !foretold.includes(false); i++) {
    const site = grid.findSite(buildings.get('ATBarracks')!, Position.x[yard], Position.z[yard], 0);
    if (!site) break;
    build('ATBarracks', site);
    places = placesNow();
    foretold = foretell(places);
  }
  expect(foretold).toContain(true);
  expect(foretold).toContain(false);
  const left = places.map(at => {
    const eid = build('ATRefinery', positionOf(refinery, at.tx, at.tz)), left = sites('ATStarport').all.length;
    Health.current[eid] = 0;
    grid.update(world);
    return left;
  });
  expect(left.map(places => places > 0)).toEqual(foretold);

  const fewest = Math.min(...left.filter(places => places > 0)), { tx, tz } = places[left.indexOf(fewest)], wall = footprintOf(buildings.get('ATWall')!);
  build('ATRefinery', positionOf(refinery, tx, tz));
  const narrow = sites('ATStarport'), { all } = narrow;
  const lines = Array.from({ length: 40 }, (_, i) => Array.from({ length: 9 }, (_, n) => ({ tx: all[0].tx - 10 + i + n, tz: all[0].tz + 4 })))
    .map(line => line.filter(at => grid.fits(buildings.get('ATWall')!, at.tx, at.tz))).filter(line => line.length > 0);
  const warned = lines.map(line => { const piece = code.inOnePiece(line); return !narrow.hasRoomBeside(piece.fp, piece.at); });
  expect(warned).toContain(true);
  expect(warned).toContain(false);
  expect(lines.map(line => {
    const pieces = line.map(at => build('ATWall', positionOf(wall, at.tx, at.tz))), isShut = sites('ATStarport').all.length === 0;
    for (const eid of pieces) Health.current[eid] = 0;
    grid.update(world);
    return isShut;
  })).toEqual(warned);
}, 60_000);

it('a right click on the yard while the barracks are chosen sets the gathering point free beside the yard, where men can go', () => {
  const site = ctx.buildingGrid.findSite(ctx.gameRules.buildings.get('ATBarracks')!, yard.x + 30, yard.z, 0)!;
  spawn('ATBarracks', site.x, site.z);
  const { Owner, buildingQuery } = code, own = [...buildingQuery(ctx.game.getWorld())].filter(eid => Owner.playerId[eid] === 0);
  const barracks = own.find(eid => ctx.commands.makesUnits(eid))!, under = own.find(eid => ctx.commands.isYard(eid))!;
  const field = { world: ctx.game.getWorld(), commands: ctx.commands, player: 0, canGo: (eids: number[], at: { x: number; z: number }) => ctx.commands.canReach(eids, at), hasSpice: () => false };
  const { orders: [order] } = code.intentOf(field, [barracks], { under, ground: yard }, null);
  if (order?.type !== 'rally') throw new Error('no gathering point');
  expect(ctx.buildingGrid.cellAt(Math.floor(order.x / 2), Math.floor(order.z / 2))).toBe(0);
  expect(Math.hypot(order.x - yard.x, order.z - yard.z)).toBeLessThan(28);
});
