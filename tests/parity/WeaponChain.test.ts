import { expect, it } from 'vitest';
import { describeWithRules, getRealRules } from './rulesOracle';

/** rules.txt is careless with capitals: the Sonic Tank names sound_W, the section is called Sound_W. */
describeWithRules('Every gun finds its bullet and every bullet its warhead', () => {
  const rules = getRealRules();

  it('turret to bullet', () => {
    expect([...rules.turrets].filter(([, turret]) => turret.bullet && !rules.bullets.has(turret.bullet)).map(([name]) => name)).toEqual([]);
  });

  it('bullet to warhead', () => {
    expect([...rules.bullets].filter(([, bullet]) => bullet.warhead && !rules.warheads.has(bullet.warhead)).map(([name]) => name)).toEqual([]);
  });
});
