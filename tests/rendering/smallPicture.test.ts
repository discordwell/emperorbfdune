import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { smallPicture } from '../../src/rendering/smallPicture';

/** A graphics card that needs so many ms until it has done what it was asked. */
let needs = 0, made = 0;
const gl = new Proxy({ drawingBufferWidth: 1280, drawingBufferHeight: 720, TIMEOUT_EXPIRED: 1, WAIT_FAILED: 2 } as Record<string, unknown>, {
  get: (known, name: string) => known[name] ?? (name === 'fenceSync' ? () => Date.now() + needs : name === 'clientWaitSync' ? (ready: number) => Date.now() < ready ? 1 : 0 : () => ({})),
});
const scene = { renderer: { getContext: () => gl } } as never;

beforeEach(() => {
  vi.useFakeTimers();
  const pen = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: () => {} };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => pen, toDataURL: () => `picture ${++made}` }) });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('gives a save in a running battle a picture, also where the graphics card is ten seconds behind', async () => {
  needs = 10000;
  void smallPicture(scene); // The game asks for one at the start and twice a minute
  await vi.advanceTimersByTimeAsync(12000);
  const ofSave = smallPicture(scene);
  await vi.advanceTimersByTimeAsync(3000);
  expect(await ofSave).toBe('picture 1');
  await vi.advanceTimersByTimeAsync(10000);

  needs = 20;
  const quick = smallPicture(scene);
  await vi.advanceTimersByTimeAsync(100);
  expect(await quick).toBe('picture 3');
});
