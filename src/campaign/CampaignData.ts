/** What mission scripts say by number, and the names of the territories. */
import { gameText, textRows } from './GameTexts';

export interface MissionMessage {
  /** Name of the line in the game's text files, and of its recording */
  key: string;
  text: string;
  /** Our own words: the recording of this key says something else */
  silent?: true;
  /** It decides the battle: whatever else is being said stops */
  urgent?: true;
  /** News of the moment: nobody needs to read it again */
  passing?: true;
}

export function getMissionMessage(id: number): MissionMessage {
  const row = textRows('MissionMessages')[id];
  if (!row) return { key: '', text: `[Message ${id}]` };
  return row;
}

/** A line by its name, in whatever letters. */
export function messageOf(key: string): MissionMessage | undefined {
  return textRows('MissionMessages').find(one => one.key.toLowerCase() === key.toLowerCase());
}

export const getObjectTip = (id: number): string | undefined => textRows('ObjectTips')[id]?.text;

export const getTerritoryName = (id: number): string => gameText('FrontEnd', `#T${id}`) ?? `Territory ${id}`;
