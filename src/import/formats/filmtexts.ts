// Titles and subtitles of the films.

export interface FilmText {
  title: string;
  /** In seconds. The row counts from the top of a screen of 16. */
  subtitles: { start: number; end: number; row: number; text: string }[];
}

/** A00_F00E.BIK: the letter behind the number is the language. */
export const filmId = (file: string): string => file.toUpperCase().replace(/\.BIK$/, '').replace(/(_F\d+)[A-Z]$/, '$1');

/** Hours, minutes, seconds and hundredths. */
const seconds = (stamp: string): number => {
  const [h, m, s, hundredths] = stamp.split(':').map(Number);
  return h * 3600 + m * 60 + s + hundredths / 100;
};

/** From STRINGS0001: E_Output_Extra_Text_Pickups.txt has the titles, Subtitles/SubTitle.ini the subtitles. By the id of the film. */
export function readFilmTexts(titles: string, subtitles: string): Map<string, FilmText> {
  const texts = new Map<string, FilmText>();
  const of = (id: string): FilmText => {
    let text = texts.get(id);
    if (!text) texts.set(id, text = { title: id, subtitles: [] });
    return text;
  };
  const names = titles.split('MovieNames')[1]?.split('[END]')[0] ?? '';
  // A00_F00 <tab> "{AT01 - Learn to swim}"
  for (const [, id, title] of names.matchAll(/^(\S+)\s*\t+\s*"?\{(.*?)\}/gm)) of(id.toUpperCase()).title = title.replace(/^(AT|HK|OR)\d+[ab]? - /, '').trim();

  let current: FilmText | null = null;
  for (const line of subtitles.split(/\r?\n/)) {
    const begin = /^\s*BeginMovie\s+(\S+)/.exec(line);
    if (begin) current = of(filmId(begin[1]));
    else if (/^\s*EndMovie/.test(line)) current = null;
    else {
      const [, at, length, row, text] = /Time=([\d:]+),\s*Duration=([\d:]+),\s*Position=(\d+):\w+,.*Text="(.*)"/.exec(line) ?? [];
      if (at !== undefined) current?.subtitles.push({ start: seconds(at), end: seconds(at) + seconds(length), row: Number(row), text });
    }
  }
  return texts;
}
