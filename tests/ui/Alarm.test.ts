import { expect, it } from 'vitest';
import { Alarm, SideAlarm } from '../../src/ui/Alarm';

const SECOND = 25;

it('an attack is told when it begins, and then now and again while it lasts', () => {
  const alarm = new Alarm();
  const told = Array.from({ length: 180 }, (_, second) => second).filter(s => (s < 100 || s > 150) && alarm.isNews(s * SECOND));
  expect(told[0]).toBe(0);
  expect(told.filter(s => s < 100).length).toBeLessThan(4);
  expect(told).toContain(151);
});

it('a second attack on the base from another side is told at once, one from the same side is not', () => {
  const alarm = new SideAlarm(), told: string[] = [];
  for (let s = 0; s < 30; s++) {
    const from = [[-50, 50], ...s >= 10 ? [[50, -60]] : [], ...s >= 20 ? [[-70, 30]] : []];
    for (const [dx, dz] of from) { const side = alarm.newsFrom(dx, dz, s * SECOND); if (side) told.push(`${s} ${side}`); }
  }
  expect(told).toEqual(['0 west', '10 east']);
});
