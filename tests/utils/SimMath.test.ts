import { describe, expect, it } from 'vitest';

const builtIn = { sin: Math.sin, cos: Math.cos, atan: Math.atan, atan2: Math.atan2, hypot: Math.hypot, exp: Math.exp, log: Math.log, pow: Math.pow };
const own = await import('../../src/utils/SimMath');

describe('the functions that are the same in every browser', () => {
  it('agree with the built-in ones to 15 digits, powers to 14, and take their place', () => {
    const near = (a: number, b: number, part = 5e-16) => expect(Math.abs(a - b)).toBeLessThanOrEqual(Math.max(Math.abs(b), 1e-3) * part);
    for (let x = -40; x <= 40; x += 0.173) {
      near(own.sin(x), builtIn.sin(x));
      near(own.cos(x), builtIn.cos(x));
      near(own.atan(x), builtIn.atan(x));
      near(own.exp(x), builtIn.exp(x));
      near(own.log(x + 41), builtIn.log(x + 41));
      near(own.pow(x + 41, 1.5), builtIn.pow(x + 41, 1.5), 5e-15);
      for (const z of [-3, -0.2, 0, 0.7, 90]) {
        near(own.atan2(x, z), builtIn.atan2(x, z));
        near(own.hypot(x, z), builtIn.hypot(x, z));
      }
    }
    expect(Math.sin).toBe(own.sin);
  });
});
