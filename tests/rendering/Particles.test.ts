import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Particles } from '../../src/rendering/Particles';
import type { Emitter } from '../../src/rendering/original/FxData';
import type { Sprites } from '../../src/rendering/Sprites';

/** The smoke of a lava vent, by the numbers of its makers */
const VENT: Emitter = {
  mode: 'node', count: 1, life: 200, lifeMore: 0, speed: 0.5, speedMore: 0, gravity: -0.01, size: 64, color: [255, 255, 255], alpha: 255,
  interval: 4, intervalMore: 10, attached: false, cone: 0, texture: '!sm', pictures: 11, colorStep: [-1, -2, -3, 0], colorEvery: 50, grow: 1.01, growEvery: 1,
};

describe('smoke that adds its light', () => {
  // Twenty white clouds stood over each vent, and in the Harkonnen Heighliner the whole picture was white after nine seconds
  it('stays smoke, however long it stands over a vent', () => {
    let light = 0;
    const sprites = {
      picture: () => ({ layer: 0, count: 11, isGlow: true }), isInView: () => true,
      addCloud: (_x: number, _y: number, _z: number, _size: number, r: number) => { light += r; },
    } as unknown as Sprites;
    const particles = new Particles(sprites);
    for (let tick = 0; tick < 1000; tick++) {
      if (tick % 9 === 0) particles.burst(VENT, new THREE.Matrix4());
      particles.tick();
    }
    particles.draw(0);
    expect(light).toBeGreaterThan(0.5);
    expect(light).toBeLessThan(4);
  });
});
