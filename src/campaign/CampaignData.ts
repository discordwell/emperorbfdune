/** What mission scripts say by number, and the names of the territories. */
import { gameText, textRows } from './GameTexts';
import { lessonLine, lessonTask } from './LessonLines';

export interface MissionMessage {
  /** Name of the line in the game's text files, and of its recording */
  key: string;
  text: string;
  /** Our own words: the recording of this key says something else */
  silent?: true;
  /** News of the moment: nobody needs to read it again */
  passing?: true;
  /** What the player is to do now, or before all else; or the open task is done. */
  task?: 'now' | 'first' | 'done';
}

export function getMissionMessage(id: number): MissionMessage {
  const row = textRows('MissionMessages')[id];
  if (!row) return { key: '', text: `[Message ${id}]` };
  return inLesson(row) ?? row;
}

/** A line by its name. */
export function messageOf(key: string): MissionMessage | undefined {
  const row = textRows('MissionMessages').find(one => one.key.toLowerCase() === key);
  return row && (inLesson(row) ?? row);
}

function inLesson({ key, text }: MissionMessage): MissionMessage | undefined {
  const name = key.toLowerCase(), ours = lessonLine(name), task = lessonTask(name);
  if (!ours && !task) return undefined;
  return { key, text: ours ?? text, ...(ours && { silent: true }), ...(task && { task }) };
}

export const getObjectTip = (id: number): string | undefined => textRows('ObjectTips')[id]?.text;

export const getTerritoryName = (id: number): string => gameText('FrontEnd', `#T${id}`) ?? `Territory ${id}`;
