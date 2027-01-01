import { expect, it, vi } from 'vitest';

vi.mock('../../src/input/SelectionBox', () => ({ SelectionBox: class { show() {} hide() {} } }));

// The map turned against the two fingers that turned it. The camera goes round the other way than what one sees: a positive turn of
// it turns the map clockwise (measured on the screen), and so do two fingers whose angle grows downwards
it('turns the map with the fingers', async () => {
  const { TouchControls } = await import('../../src/input/TouchControls');
  const on = new Map<string, (e: unknown) => void>(), turns: number[] = [];
  const canvas = { addEventListener: (name: string, run: (e: unknown) => void) => { on.set(name, run); } };
  const camera = { drag() {}, zoomAt() {}, turn: (angle: number) => turns.push(angle) };
  new TouchControls(...[canvas, {}, {}, {}, camera, {}, {}] as unknown as ConstructorParameters<typeof TouchControls>);
  const finger = (name: string, pointerId: number, clientX: number, clientY: number) => on.get(name)!({ pointerType: 'touch', pointerId, clientX, clientY, timeStamp: 0 });
  finger('pointerdown', 1, 200, 200);
  finger('pointerdown', 2, 400, 200);
  // Clockwise: the right one goes down, the left one up
  for (let i = 1; i <= 8; i++) { finger('pointermove', 2, 400 - i * 5, 200 + i * 15); finger('pointermove', 1, 200 + i * 5, 200 - i * 15); }
  expect(turns.length).toBeGreaterThan(0);
  expect(turns.every(angle => angle > 0)).toBe(true);
});
