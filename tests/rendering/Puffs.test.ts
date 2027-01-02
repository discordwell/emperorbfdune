import { beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { beginLook, look, setLook } from '../../src/rendering/Look';
import { Blasts } from '../../src/rendering/battle/Blasts';
import { Puff, Puffs, type Cast } from '../../src/rendering/battle/Puffs';
import type { Effects } from '../../src/rendering/Effects';
import type { Emitter } from '../../src/rendering/original/FxData';
import { ONCE } from '../../src/rendering/original/FxData';
import { worldOf } from '../../src/config/Worlds';

const kept = new Map<string, string>();
globalThis.localStorage ??= { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } as Storage;

const cloud: Cast = { x: 0, y: 0, z: 0, life: 3, size: 1, grows: 2, alpha: 1 };
const fire: Emitter = {
  mode: 'any', count: 1, life: 24, lifeMore: 10, speed: 0.5, speedMore: 0, brake: 0, gravity: -0.05, size: 64, color: [255, 255, 255], alpha: 255,
  wait: 0, cone: 0, texture: '!fire', pictures: 12, pictureTime: 0, colorStep: [0, 0, 0, 0], colorAfter: -1, grow: 1.01, growAfter: 1,
};

/** How many hang in the air now */
const count = (puffs: Puffs, kind: Puff): number => Math.round(puffs.crowd(kind) * puffs.room(kind));

function battle(mapId = 'M29') {
  const puffs = new Puffs({ value: new THREE.Texture() });
  let lights = 0;
  const effects = { flash: () => { lights++; } } as unknown as Effects;
  const blasts = new Blasts(puffs, effects, () => 0, () => true, () => worldOf(mapId), () => ({ x: 0, z: 0 }));
  return { puffs, blasts, lights: () => lights };
}

describe('the clouds of the rich look', () => {
  beforeEach(() => { setLook('rich'); beginLook(); look.fine.value = 2; });

  it('are never more than there is room for, fewer on a slow machine, and go when their time is over', () => {
    const { puffs } = battle(), rooms = [2, 1, 0].map(fine => {
      look.fine.value = fine;
      puffs.frame(100 - fine * 10);
      for (let i = 0; i < 2000; i++) puffs.cast(Puff.Dust, cloud);
      puffs.frame(100 - fine * 10);
      const there = count(puffs, Puff.Dust);
      puffs.frame(104 - fine * 10);
      expect(count(puffs, Puff.Dust)).toBe(0);
      expect(there).toBe(puffs.room(Puff.Dust));
      return there;
    });
    expect(rooms[0]).toBeGreaterThan(rooms[1]);
    expect(rooms[1]).toBeGreaterThan(rooms[2]);
  });

  it('are thrown up by each blast, and by fewer the more there are', () => {
    const { puffs, blasts } = battle();
    puffs.frame(1);
    blasts.hit(10, 10, 1);
    puffs.frame(1.01);
    const first = count(puffs, Puff.Dust);
    expect(first).toBeGreaterThan(3);
    expect(count(puffs, Puff.Clod)).toBeGreaterThan(3);
    for (let i = 0; i < 300; i++) { blasts.hit(i, 10, 2); puffs.frame(1.02 + i * 0.001); }
    expect(puffs.crowd(Puff.Dust)).toBeLessThanOrEqual(1);
  });

  it('stand as one column over flames that burn side by side, and over no jet of fire', () => {
    const { puffs, blasts, lights } = battle();
    let seconds = 0;
    const burn = (emitter: Emitter): number => {
      const before = count(puffs, Puff.Smoke);
      for (let tick = 0; tick < 50; tick++) { blasts.tick(); for (let flame = 0; flame < 5; flame++) blasts.feed(emitter, 7 + flame * 0.05, 3, 7); puffs.frame(seconds += 0.04); }
      return count(puffs, Puff.Smoke) - before;
    };
    expect(burn({ ...fire, mode: 'cone', speed: 9 })).toBe(0);
    expect(burn({ ...fire, wait: ONCE })).toBe(0);
    const smoke = burn(fire);
    expect(smoke).toBeGreaterThan(2);
    expect(smoke).toBeLessThan(10);
    expect(lights()).toBe(smoke);
  });
});
