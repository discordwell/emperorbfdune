import { beforeEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');
const HAS_GAME = existsSync(resolve(root, 'extracted'));
type Code = typeof import('../../tools/battle/air');

/** A battle in which nobody moves but what the test sends. */
async function sky() {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const code: Code = await loadBattleCode(resolve(root, 'tools/battle/air.ts'));
  return code.sky(root);
}

describe.skipIf(!HAS_GAME)('aircraft on the attack', () => {
  let it_: Awaited<ReturnType<typeof sky>>;
  beforeEach(async () => { it_ = await sky(); }, 60_000);

  it('an Ornithopter sweeps in over its target, turns away and comes again; it never hangs still', () => {
    const { fly, target, attack, go, at, between, ammo, load } = it_, foe = target('HKAssault'), [orni] = fly('ATOrni', 1);
    load(orni, 99);
    attack([orni], foe);
    go(60);
    let still = 0, over = 0, wasOver = false, before = at(orni);
    go(500, () => {
      const now = at(orni), isOver = between(orni, foe) < 6;
      if (Math.hypot(now.x - before.x, now.z - before.z) < 0.1) still++;
      if (isOver && !wasOver) over++;
      before = now; wasOver = isOver;
    });
    expect(still).toBe(0);
    expect(over).toBeGreaterThanOrEqual(2);
    expect(ammo(orni)).toBeLessThan(94);
  }, 60_000);

  it('a Gunship circles round its target while it shoots', () => {
    const { fly, target, attack, go, at, between, ammo } = it_, foe = target('ATMongoose'), [ship] = fly('HKGunship', 1), sides = new Set<number>();
    attack([ship], foe);
    go(700, () => { if (between(ship, foe) < 14) sides.add(Math.floor((Math.atan2(at(ship).x - at(foe).x, at(ship).z - at(foe).z) + Math.PI) / (Math.PI / 2)) % 4); });
    expect(sides.size).toBe(4);
    expect(ammo(ship)).toBeLessThan(4);
  }, 60_000);

  it('each rearms on a pad of its own, and the third waits in the air until one is free', () => {
    const { fly, target, attack, go, pads, between, ammo, load, isRearming } = it_, foe = target('ATMongoose'), ships = fly('HKGunship', 3);
    for (const ship of ships) load(ship, 1);
    attack(ships, foe);
    const isHome = (ship: number, pad: number) => between(ship, pad) < 1;
    // Until both pads are taken; then the third has all the time that two magazines and the way take
    for (let i = 0; i < 400 && !pads.every(pad => ships.some(ship => isHome(ship, pad))); i++) go(1);
    expect(ships.every(isRearming)).toBe(true);
    expect(pads.map(pad => ships.filter(ship => isHome(ship, pad)).length)).toEqual([1, 1]);
    const waiting = ships.find(ship => !pads.some(pad => isHome(ship, pad)))!;
    expect(ammo(waiting)).toBe(0);
    let loads = false;
    go(600, () => { loads ||= ammo(waiting) > 0; });
    expect(loads).toBe(true);
  }, 60_000);
});
