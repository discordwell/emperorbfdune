import { describe, expect, it } from 'vitest';
import { battleTracks } from '../../src/audio/BattleMusic';
import type { MusicTrack } from '../../src/audio/SoundTables';

const track = (name: string, phase: number): MusicTrack => ({ name, phase, file: name, title: name, volume: 1, loop: false });
const ALL = [track('atmenu', -1), track('atreides2', 4), track('atreides4', 1), track('atreides5', 2), track('atreides12', 9), track('atreides1', 0), track('ordos1', 0)];
const names = (phase: number | null, pick = (_: number) => 0) => battleTracks(ALL, 'AT', phase, pick).map(({ name }) => name);

describe('The music of a battle', () => {
  it('begins in the campaign with the piece that is new in this phase, and has nothing of what comes later', () => {
    expect(names(1)).toEqual(['atreides4', 'atreides1']);
    expect(names(10)).toEqual(['atreides5', 'atreides1', 'atreides4']);
  });

  it('begins with any piece where none is new, and in a skirmish', () => {
    for (const phase of [12, null]) expect(names(phase, n => n - 1)).toEqual(['atreides12', 'atreides1', 'atreides4', 'atreides5', 'atreides2']);
  });
});
