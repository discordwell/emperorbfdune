import { expect, it, vi } from 'vitest';

vi.mock('../../src/input/SelectionBox', () => ({ SelectionBox: class { show() {} hide() {} } }));

// The map turned against the two fingers that turned it. The camera goes round the other way than what one sees: a positive turn of
// it turns the map clockwise (measured on the screen), and so do two fingers whose angle grows downwards
it('turns the map with the fingers', async () => {
  const { TouchControls } = await import('../../src/input/TouchControls');
  const on = new Map<string, (e: unknown) => void>(), turns: number[] = [];
  const canvas = { addEventListener: (name: string, run: (e: unknown) => void) => { on.set(name, run); } };
  const camera = { drag() {}, zoomAt() {}, turn: (angle: number) => turns.push(angle) };
  vi.stubGlobal('document', { getElementById: () => ({ addEventListener() {} }) });
  new TouchControls(...[canvas, {}, {}, {}, camera, {}, {}] as unknown as ConstructorParameters<typeof TouchControls>);
  const finger = (name: string, pointerId: number, clientX: number, clientY: number) => on.get(name)!({ pointerType: 'touch', pointerId, clientX, clientY, timeStamp: 0 });
  finger('pointerdown', 1, 200, 200);
  finger('pointerdown', 2, 400, 200);
  // Clockwise: the right one goes down, the left one up
  for (let i = 1; i <= 8; i++) { finger('pointermove', 2, 400 - i * 5, 200 + i * 15); finger('pointermove', 1, 200 + i * 5, 200 - i * 15); }
  expect(turns.length).toBeGreaterThan(0);
  expect(turns.every(angle => angle > 0)).toBe(true);
});

// Three armies stayed out on the sand: the tap that called them home hit a building, which was chosen, and they were let go without a word
it('sends the army to a building of one\'s own, and a second tap chooses it', async () => {
  const { TouchControls } = await import('../../src/input/TouchControls');
  const on = new Map<string, (e: unknown) => void>(), did: string[] = [], yard = 7, tank = 3;
  let chosen = [tank];
  const canvas = { addEventListener: (name: string, run: (e: unknown) => void) => { on.set(name, run); } };
  const selection = { isEnabled: () => true, canSelect: () => true, getSelectedEntities: () => chosen, select: (eids: number[]) => { chosen = eids; } };
  const commands = { unitDef: (eid: number) => eid === tank ? {} : undefined, buildingDef: (eid: number) => eid === yard ? { name: 'ATConYard' } : undefined, isArmed: (eid: number) => eid === tank, canAttack: () => false };
  const command = { commands, pointOver: () => false, getMode: () => null, intentAt: () => ({ cursor: 'move', orders: [] }), carryOut: () => did.push('go'), tellOfSecondTap: () => did.push('told') };
  vi.stubGlobal('document', { getElementById: () => ({ addEventListener() {} }) });
  new TouchControls(...[canvas, selection, command, { at: () => yard }, {}, { isActive: () => false, letGo() {} }, {}] as unknown as ConstructorParameters<typeof TouchControls>);
  const tap = (timeStamp: number) => { for (const name of ['pointerdown', 'pointerup']) on.get(name)!({ type: name, pointerType: 'touch', pointerId: 1, clientX: 50, clientY: 50, timeStamp }); };
  tap(1000);
  tap(9000);
  expect([did, chosen]).toEqual([['go', 'told', 'go'], [tank]]);
  tap(9200);
  expect(chosen).toEqual([yard]);
});
