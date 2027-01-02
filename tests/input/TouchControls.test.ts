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

/** Fingers on a screen where always the same thing of one's own stands under them */
async function tapper(under: number, hand: number[], building = false) {
  const { TouchControls } = await import('../../src/input/TouchControls');
  const on = new Map<string, (e: unknown) => void>(), did: string[] = [], seen = { chosen: hand, did };
  const canvas = { addEventListener: (name: string, run: (e: unknown) => void) => { on.set(name, run); } };
  const selection = { isEnabled: () => true, canSelect: () => true, getSelectedEntities: () => seen.chosen, select: (eids: number[]) => { seen.chosen = eids; } };
  const isHouse = (eid: number) => building && eid === under;
  const commands = { unitDef: (eid: number) => isHouse(eid) ? undefined : {}, buildingDef: (eid: number) => isHouse(eid) ? { name: 'ATConYard' } : undefined, isArmed: (eid: number) => !isHouse(eid), canAttack: () => false };
  const command = { commands, pointOver: () => false, getMode: () => null, intentAt: () => ({ cursor: 'move', orders: [] }), carryOut: () => did.push('go'), tellOfSecondTap: () => did.push('told') };
  vi.stubGlobal('document', { getElementById: () => ({ addEventListener() {} }) });
  new TouchControls(...[canvas, selection, command, { at: () => under }, {}, { isActive: () => false, letGo() {} }, {}] as unknown as ConstructorParameters<typeof TouchControls>);
  const tap = (timeStamp: number) => { for (const name of ['pointerdown', 'pointerup']) on.get(name)!({ type: name, pointerType: 'touch', pointerId: 1, clientX: 50, clientY: 50, timeStamp }); };
  return { seen, tap };
}

// Three armies stayed out on the sand: the tap that called them home hit a building, which was chosen, and they were let go without a word
it('sends the army to a building of one\'s own, and a second tap chooses it', async () => {
  const { seen, tap } = await tapper(7, [3], true);
  tap(1000);
  tap(9000);
  expect(seen).toEqual({ chosen: [3], did: ['go', 'told', 'go'] });
  tap(9200);
  expect(seen.chosen).toEqual([7]);
});

// Seventy-nine were on the march, the tap ahead of them met one of them, and seventy-eight were let go
it('sends the army to where a man of one\'s own stands, and a second tap chooses him', async () => {
  const army = [1, 2, 3, 4, 5, 6], { seen, tap } = await tapper(3, army);
  tap(1000);
  expect(seen).toEqual({ chosen: army, did: ['go', 'told'] });
  tap(2000);
  expect(seen.chosen).toEqual([3]);
});

it('goes from one man to the next with a tap', async () => {
  const { seen, tap } = await tapper(3, [1, 2]);
  tap(1000);
  expect(seen).toEqual({ chosen: [3], did: [] });
});
