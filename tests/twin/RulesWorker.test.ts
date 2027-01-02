import { expect, it, vi } from 'vitest';
import type { FromRules } from '../../src/twin/letters';

/** A reload in the first twenty seconds began the battle anew: the page had not heard what the rules had written down at its beginning. */
it('a battle that was written down before the page listened can be kept', async () => {
  let worker: { onmessage?: (event: { data: FromRules }) => void } = {};
  vi.stubGlobal('window', { location: { search: '' } });
  vi.stubGlobal('Worker', class { constructor() { worker = this as typeof worker; } postMessage() {} });
  const { RulesWorker } = await import('../../src/twin/RulesWorker');
  const rules = new RulesWorker(), heard: number[] = [], taken = (step: number): FromRules => ({ kind: 'taken', step, orders: 0, rules: new Uint8Array(), isAsked: false });
  worker.onmessage!({ data: taken(0) });
  rules.listen({ step: () => {}, taken: ({ step }) => heard.push(step) });
  worker.onmessage!({ data: taken(500) });
  expect(heard).toEqual([0, 500]);
});
