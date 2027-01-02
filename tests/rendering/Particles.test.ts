import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Particles } from '../../src/rendering/Particles';
import type { Emitter } from '../../src/rendering/original/FxData';
import { LEVELS } from '../../src/rendering/Quality';
import type { Sprites } from '../../src/rendering/Sprites';

/** The smoke of a lava vent, by the numbers of its makers */
const VENT: Emitter = {
  mode: 'any', count: 1, life: 200, lifeMore: 0, speed: 0.5, speedMore: 0, brake: 0, gravity: -0.01, size: 64, color: [255, 255, 255], alpha: 255,
  wait: 10, cone: 0, texture: '!sm', pictures: 11, pictureTime: 5, colorStep: [-1, -2, -3, 0], colorAfter: 50, grow: 1.01, growAfter: 1,
};

describe('smoke that adds its light', () => {
  // Twenty white clouds stood over each vent, and in the Harkonnen Heighliner the whole picture was white after nine seconds
  it('stays smoke, however long it stands over a vent', () => {
    let light = 0;
    const sprites = {
      picture: () => ({ layer: 0, count: 11, isGlow: true }), isInView: () => true, shareOf: () => 0,
      addFrom: (numbers: Float32Array, _place: number, _way: number, color: number) => { light += numbers[color]; },
    } as unknown as Sprites;
    const particles = new Particles(sprites);
    for (let tick = 0; tick < 1000; tick++) {
      if (tick % 9 === 0) particles.burst(particles.ofModel(VENT), new THREE.Matrix4());
      particles.tick();
    }
    particles.draw();
    expect(light).toBeGreaterThan(0.5);
    expect(light).toBeLessThan(4);
  });
});

describe('a blast seen from near', () => {
  // Its white smoke went away within a second at the finest level too, where the picture has to be whole
  it('keeps all its smoke at the finest level, and only there', () => {
    const drawnAt = (level: number): number => {
      let drawn = 0;
      const sprites = {
        picture: () => ({ layer: 0, count: 1, isGlow: false }), isInView: () => true, shareOf: () => 1,
        addFrom: () => { drawn++; },
      } as unknown as Sprites;
      const particles = new Particles(sprites);
      particles.most = LEVELS[level].clouds;
      particles.burst({ ...VENT, count: 40 }, new THREE.Matrix4());
      for (let step = 0; step < 50; step++) { drawn = 0; particles.draw(); }
      return drawn;
    };
    expect(drawnAt(0)).toBe(40);
    expect(drawnAt(LEVELS.length - 1)).toBeLessThan(20);
  });
});
