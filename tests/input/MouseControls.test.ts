import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../src/input/SelectionBox', () => ({ SelectionBox: class { show() {} hide() {} } }));

const on = new Map<string, (e: unknown) => void>(), listener = { addEventListener: (name: string, run: (e: unknown) => void) => { on.set(name, run); } };
beforeEach(() => {
  vi.stubGlobal('window', listener);
  vi.stubGlobal('document', { getElementById: () => ({ addEventListener() {} }) });
  return () => vi.unstubAllGlobals();
});

// "Refinery in the way", said the pointer; but a bike of his stood there, and the click took the bike and laid the building aside
it('gives a click to the building in the hand, also where one of his own units stands', async () => {
  const { MouseControls } = await import('../../src/input/MouseControls');
  const pressed: number[][] = [], chosen: number[][] = [];
  let hand: object | null = { line: null, problem: 'refinery in the way' };
  const canvas = { addEventListener: (name: string, run: (e: unknown) => void) => { on.set(`canvas ${name}`, run); }, setPointerCapture() {} };
  const placement = { isActive: () => hand !== null, describe: () => hand, press: (x: number, y: number) => pressed.push([x, y]), release() {}, move() {}, layAside: () => { hand = null; } };
  const selection = { canSelect: () => true, isEnabled: () => true, select: (eids: number[]) => chosen.push(eids), clear() {} };
  const command = { commands: { unitDef: () => ({}) }, getMode: () => null, leftOrders: false };
  new MouseControls(...[canvas, selection, command, { at: () => 7 }, {}, placement, { hide() {} }] as unknown as ConstructorParameters<typeof MouseControls>);
  const click = () => { for (const name of ['canvas pointerdown', 'pointerup']) on.get(name)!({ pointerType: 'mouse', pointerId: 1, button: 0, clientX: 300, clientY: 200, timeStamp: 0, target: canvas }); };
  click();
  expect({ pressed, chosen, isInHand: hand !== null }).toEqual({ pressed: [[300, 200]], chosen: [], isInHand: true });
  hand = null;
  click();
  expect(chosen).toEqual([[7]]);
});
