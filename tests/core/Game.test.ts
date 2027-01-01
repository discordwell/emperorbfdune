import { afterEach, expect, it, vi } from 'vitest';
import { Game } from '../../src/core/Game';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// Models were asked for frames before their first, and the picture broke off
it('never shows a moment before the last step when the battle goes on after a pause', () => {
  let time = 1000, picture: (now: number) => void = () => {};
  vi.stubGlobal('document', { getElementById: () => null });
  vi.stubGlobal('requestAnimationFrame', (next: (now: number) => void) => { picture = next; });
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  const game = new Game(), alphas: number[] = [];
  game.init();
  game.addRenderSystem({ render: alpha => { alphas.push(alpha); } });
  game.start();
  game.pause();
  time = 1100;
  game.pause();
  // The picture began before the key was heard
  picture(1085);
  expect(alphas.length).toBeGreaterThan(0);
  expect(Math.min(...alphas)).toBeGreaterThanOrEqual(0);
});
