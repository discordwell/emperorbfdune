import { expect, it } from 'vitest';
import { Alarm } from '../../src/ui/Alarm';

const SECOND = 25;

it('an attack is told when it begins, and then now and again while it lasts', () => {
  const alarm = new Alarm();
  const told = Array.from({ length: 180 }, (_, second) => second).filter(s => (s < 100 || s > 150) && alarm.isNews(s * SECOND));
  expect(told[0]).toBe(0);
  expect(told.filter(s => s < 100).length).toBeLessThan(4);
  expect(told).toContain(151);
});
