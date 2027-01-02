/** What the three difficulties and the words of the briefing promise. */
import { describe, expect, it } from 'vitest';
import { SKILLS, campaignSkill, firstForces, grown, skirmishSkill, tempered, trains } from '../../src/ai/Skill';
import type { Temper } from '../../src/campaign/Battle';

const LEVELS = Object.values(SKILLS);
const temper = (style: 0 | 1 | 2, strength: 0 | 1 | 2): Temper => ({ style, strength });
const battle = { attacks: true, armies: 1, phase: 1 };

// Three testers read "Weak Defender" beside a strength bar as long as their own, and a "Weak Attacker" cost one of them 189 units
describe('an enemy called weak', () => {
  it('brings fewer men, attacks with fewer and less often than a normal one, and a strong one the other way', () => {
    for (const level of LEVELS) for (const [less, more] of [[temper(0, 0), temper(0, 1)], [temper(0, 1), temper(0, 2)]]) {
      expect(firstForces(level.campaign, less, battle).troops).toBeLessThan(firstForces(level.campaign, more, battle).troops);
      const [weaker, stronger] = [tempered(level, less, 3), tempered(level, more, 3)];
      expect(weaker.waveUnits).toBeLessThan(stronger.waveUnits);
      expect(weaker.quiet).toBeGreaterThan(stronger.quiet);
    }
  });

  it('attacks less as a defender than as an attacker, and has more turrets', () => {
    for (const level of LEVELS) {
      expect(tempered(level, temper(2, 1), 3).waveUnits).toBeLessThan(tempered(level, temper(0, 1), 3).waveUnits);
      const turrets = (style: 0 | 2) => firstForces(level.campaign, temper(style, 1), { ...battle, attacks: false }).turrets;
      expect(turrets(2)).toBeGreaterThan(turrets(0));
    }
  });
});

// Three tanks, trained anew again and again, held out against forty men for an hour beside 200,000 solaris, and never won either
describe('a long battle on Normal', () => {
  const duel = skirmishSkill('normal', 1, false), minutes = [5, 15, 25, 35];
  it('leaves the player ten minutes to win it, and then the computer grows without end', () => {
    const [early, lull, late, last] = minutes.map(minute => trains(duel, minute));
    expect(early).toBe(1);
    expect(lull).toBeLessThan(0.5);
    expect(late).toBeGreaterThan(lull);
    expect(last).toBeGreaterThan(5);
    expect(minutes.map(minute => grown(duel, minute)).slice(0, 2)).toEqual([1, 1]);
  });

  it('is so only against one computer, and not in the campaign', () => {
    for (const skill of [skirmishSkill('normal', 2, false), campaignSkill('normal'), SKILLS.easy, SKILLS.hard]) expect(grown(skill, 60)).toBe(1);
  });
});
