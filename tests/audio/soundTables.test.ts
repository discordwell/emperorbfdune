import { describe, expect, it } from 'vitest';
import { deathSound, gunSound } from '../../src/audio/BattleSounds';
import { readAnnouncements, readMusic, readSoundEvents } from '../../src/audio/SoundTables';

// Small tables of our own in the form of the original's.
const TABLES: Record<string, string> = {
  'sfx.txt': '[GlobalDefaults]\nControl = random\nVolume = 80\nLimit = 5\nRange = 15\nPriority = NORMAL\n#include "House.txt"\n',
  'house.txt': '[Shot]\nSounds = $One TWO.wav ; remark\nLimit = 1\nVolume=65\n\n[LocalDefaults]\nType = Dialog\n[Answer]\nSounds = $A\nSounds = $B\n[Nothing]\nVolume=3\n',
  'sounds.txt': 'CampaignMap\t\nUnitReady\tUI-P000E\n[END]\t\nIngameMessages\t\nATLowPower\tUI-G012E\nUnitReady\tUI-G024E\nTraining\tUI-G046E\n[END]\t\n',
  'ui_comp.txt': '[UI-G012]\n;Data = UI-G012.wav\nData = UI-G316.wav\n[UI-G024]\nData = UI-G024.wav\n',
  'music.txt': '[Groups]\n0 = None\n[GlobalDefaults]\nTitle = no title\n[Atreides2]\nData = (AT02)Some_Piece\nTitle = Some Piece\nPhase = 4\nVolume = 80\n',
};
const read = async (name: string): Promise<string> => TABLES[name];

describe('the original\'s sound tables', () => {
  it('names the file of an announcement by the game\'s own list and follows its redirections', async () => {
    const messages = await readAnnouncements(read);
    expect(messages.get('unitready')).toBe('ui-g024');
    expect(messages.get('atlowpower')).toBe('ui-g316');
    expect(messages.get('training')).toBe('ui-g046');
  });

  it('reads events with defaults, several lines of files and remarks, all in small letters', async () => {
    const events = await readSoundEvents(read);
    expect(events.get('shot')).toMatchObject({ files: ['one', 'two'], limit: 1, volume: 0.65, range: 15, speech: false });
    expect(events.get('answer')).toMatchObject({ files: ['a', 'b'], limit: 5, volume: 0.8, speech: true });
    expect(events.has('nothing')).toBe(false);
  });

  it('reads the music with its place in the campaign', async () => {
    expect(await readMusic(read)).toEqual([{ name: 'atreides2', file: '(at02)some_piece', title: 'Some Piece', volume: 0.8, loop: false, phase: 4 }]);
  });
});

describe('what is heard on the battlefield', () => {
  const has = (name: string): boolean => ['atinfgun', 'hkburningmandying', 'choking'].includes(name);

  it('a gun sounds under its own name, or under the name found for it', () => {
    expect(gunSound('ATInfGun ', has)).toBe('atinfgun');
    expect(gunSound('ORLaserTankBase', has)).toBe('orlaser1');
    expect(gunSound('SpotlightGun', has)).toBeNull();
  });

  it('soldiers die by what killed them, vehicles by their size', () => {
    expect(deathSound('HKLightInf', true, 'Explosion', 'burn', has)).toBe('hkburningmandying');
    expect(deathSound('ORChemical', true, 'Explosion', 'dissolve', has)).toBe('choking');
    expect(deathSound('ATTrike', false, 'SmExplosion', undefined, has)).toBe('small');
    expect(deathSound('HKDevastator', false, 'BigExplosion', undefined, has)).toBe('large');
  });
});
