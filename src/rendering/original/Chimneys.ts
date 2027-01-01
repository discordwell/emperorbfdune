import type { Emitter, FxData } from './FxData';

/**
 * Chimneys as they are meant, where the makers' numbers give something else on a sharp screen: they set off a cloud
 * each frame and lay forty of them over each other, which makes a flat strip of one colour.
 */
export function tendChimneys(fx: FxData): void {
  for (const emitter of fx.emitters) {
    if (isGas(emitter)) disperse(emitter);
    // Gas that burns off in puffs. Its pictures are neon yellow and cut out; the same fire as on the other chimneys takes their place.
    else if (emitter.texture === '!sess' && emitter.pictures === 16 && emitter.wait > 0 && isWhite(emitter)) Object.assign(emitter, { texture: '!fire', pictures: 12, size: emitter.size * 2 });
  }
}

const isWhite = ({ color }: Emitter): boolean => color.every(part => part === 255);
/** One picture that neither grows nor fades. */
const isGas = ({ texture, pictures, colorAfter, growAfter }: Emitter): boolean => texture === '@!%Engine' && pictures === 1 && colorAfter < 0 && growAfter < 0;

/** Fewer clouds, which spread and thin out as they rise. */
function disperse(emitter: Emitter): void {
  const life = emitter.life + emitter.lifeMore / 2;
  const alpha = 150;
  Object.assign(emitter, {
    count: 1, wait: 2, alpha,
    colorStep: [0, 0, 0, -Math.ceil(alpha / life)], colorAfter: 0, grow: 1 + 1.2 / life, growAfter: 0,
  } satisfies Partial<Emitter>);
}
