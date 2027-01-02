/** Battles that the tools play to compare something: three to five sides, a person in most of them, two in the last. */
const opponent = (prefix, difficulty) => ({ prefix, difficulty });
export const BATTLES = [
  { map: 'M29', person: 'AT', seed: 11, players: [opponent('HK', 'hard'), opponent('OR', 'normal'), opponent('AT', 'easy')] },
  { map: 'M22', person: 'HK', seed: 12, players: [opponent('OR', 'hard')], credits: 20000 },
  { map: 'M24', person: 'OR', seed: 13, players: [opponent('AT', 'normal'), opponent('HK', 'normal'), opponent('OR', 'hard')], credits: 10000 },
  { map: 'M29', person: 'OR', seed: 14, players: [opponent('AT', 'easy')], credits: 40000 },
  { map: 'M22', person: 'AT', seed: 15, players: [opponent('HK', 'hard'), opponent('HK', 'hard')], credits: 10000 },
  { map: 'M22', seed: 16, players: [opponent('AT', 'easy'), opponent('HK', 'normal'), opponent('OR', 'hard'), opponent('AT', 'hard')], credits: 10000 },
  { map: 'M25', person: 'AT', seed: 17, players: [opponent('HK', 'hard'), opponent('OR', 'normal'), opponent('AT', 'easy'), opponent('HK', 'hard')], credits: 20000 },
  { map: 'M29', person: 'AT', seed: 18, players: [opponent('HK', 'hard'), opponent('OR', 'normal'), opponent('AT', 'hard')], credits: 30000, unitCap: 1000, size: 'large' },
  { map: 'M22', person: 'AT', subhouse: 'FR', shared: { person: 'Anna', team: 1 }, people: 2, seed: 18, credits: 10000,
    players: [{ ...opponent('HK', 'normal'), person: 'Ben', team: 1, subhouse: 'IX' }, { ...opponent('OR', 'hard'), team: 2 }, { ...opponent('AT', 'normal'), team: 2 }] },
];
