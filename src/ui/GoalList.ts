/**
 * What is to be done now in a mission, under its clock. A press on a line leads there. On a phone one line stands for all
 * of them: a press opens the others, and the next one leads to a place and closes them again.
 */
import { spotOf } from '../campaign/goals/Look';
import type { GoalLine, GoalMark, Worth } from '../campaign/goals/MissionGoals';
import type { Deed } from '../campaign/goals/StoryGoals';
import type { GameContext } from '../core/GameContext';
import { button, el, setText } from './dom';
import { glyph, type GlyphName } from './glyphs';
import { isCompact } from './layout';

/** One colour for what is to be done with it: in the list, at the place and on the radar */
export const DEED_COLOURS: Record<Deed, string> = { destroy: '#ff7a5c', take: '#ffc65a', reach: '#ffc65a', protect: '#7fc8ff', hold: '#7fc8ff' };
const SIGNS: Record<Deed, GlyphName> = { destroy: 'attack', take: 'flag', reach: 'route', protect: 'guard', hold: 'guard' };

/** What a line begins with */
const WORTHS: Record<Worth, string> = { main: '', helps: 'Helps: ', second: 'Bonus: ', danger: 'Danger: ' };

/** ms that a list stays open by itself */
const SHOWN = 9000;

interface Row { element: HTMLButtonElement; sign: HTMLElement; text: HTMLElement; count: HTMLElement; shown: string }

export function watchGoals(ctx: GameContext): void {
  const { mission } = ctx;
  if (!mission) return;
  const list = el('div'), rows = new Map<string, Row>();
  list.id = 'goals';
  document.getElementById('objective')!.after(list);

  let folding = 0;
  /** On a phone a new line opens the list for a moment: what one must do to win stood behind a "+1". */
  const unfold = (): void => {
    if (!isCompact() || rows.size < 2) return;
    list.classList.add('open');
    clearTimeout(folding);
    // While a film runs the list is put away with everything else
    const fold = (): void => { if (document.body.classList.contains('mission-film')) folding = window.setTimeout(fold, SHOWN); else list.classList.remove('open'); };
    folding = window.setTimeout(fold, SHOWN);
  };
  const press = (id: string): void => {
    clearTimeout(folding);
    const isFolded = isCompact() && rows.size > 1 && !list.classList.contains('open');
    list.classList.toggle('open', isFolded);
    const mark = isFolded ? undefined : nearest(ctx, mission.goals.marks.filter(({ goal }) => goal === id));
    if (mark) ctx.scene.panTo(...placeOf(ctx, mark));
  };
  const make = (id: string): Row => {
    const sign = el('span'), text = el('span'), count = el('b'), element = button('goal', [sign, text, count], () => press(id));
    // A line that is new, and one in which something is done, glows for a moment
    element.addEventListener('animationend', () => element.classList.remove('fresh'));
    return { element, sign, text, count, shown: '' };
  };
  const fill = (row: Row, { deed, text, worth, state, count }: GoalLine): void => {
    const shown = `${deed}${state}${text}${/left/.test(count ?? '') ? '' : count}`;
    setText(row.count, count ?? '');
    if (shown === row.shown) return;
    row.shown = shown;
    row.sign.innerHTML = glyph(state === 'done' ? 'check' : state === 'missed' ? 'close' : SIGNS[deed], 18);
    row.text.replaceChildren(...state === 'open' ? [`${WORTHS[worth]}${text}`] : state === 'done' ? [text] : ['Bonus missed: ', el('s', '', [text])]);
    row.element.style.setProperty('--c', state === 'done' ? 'var(--good)' : state === 'missed' ? 'var(--bad)' : DEED_COLOURS[deed]);
    row.element.classList.toggle('done', state === 'done');
    row.element.classList.toggle('missed', state === 'missed');
    row.element.classList.toggle('extra', worth === 'helps');
    row.element.classList.add('fresh');
  };
  let lines: readonly GoalLine[] = [];
  const draw = (): void => {
    requestAnimationFrame(draw);
    if (lines === mission.goals.lines) return;
    lines = mission.goals.lines;
    for (const [id, { element }] of rows) if (!lines.some(line => line.id === id)) { element.remove(); rows.delete(id); }
    // What has just been decided is what one wants to see, then what not everybody knows, then what has to be done
    const first = lines.find(({ state }) => state !== 'open') ?? lines.find(({ worth }) => worth === 'danger') ?? lines.find(({ worth }) => worth === 'second')
      ?? lines.find(({ worth, deed }) => worth === 'main' && deed !== 'protect') ?? lines[0];
    const isNew = lines.some(({ id }) => !rows.has(id));
    lines.forEach((line, i) => {
      const row = rows.get(line.id) ?? make(line.id);
      rows.set(line.id, row);
      fill(row, line);
      row.element.classList.toggle('first', line === first);
      row.element.dataset.more = line === first && lines.length > 1 ? `+${lines.length - 1}` : '';
      if (list.children[i] !== row.element) list.insertBefore(row.element, list.children[i] ?? null);
    });
    if (isNew) unfold();
  };
  draw();
}

/** World units: the middle of an area in which something lies that the player has not seen yet */
const AREA = 32;

/** Where a mark stands: a place that is not known is only told by its area. */
export function placeOf({ terrain }: GameContext, { target, rough }: GoalMark): [x: number, z: number] {
  const { x, z } = spotOf(target);
  if (!rough) return [x, z];
  const within = (at: number, tiles: number): number => Math.min((Math.floor(at / AREA) + 0.5) * AREA, tiles * 2 - 8);
  return [within(x, terrain.getMapWidth()), within(z, terrain.getMapHeight())];
}

/** From the middle of the picture. */
export function nearest(ctx: GameContext, marks: readonly GoalMark[]): GoalMark | undefined {
  const { x, z } = ctx.scene.cameraTarget;
  const far = (mark: GoalMark): number => { const [mx, mz] = placeOf(ctx, mark); return Math.hypot(mx - x, mz - z); };
  return marks.reduce<GoalMark | undefined>((best, mark) => (!best || far(mark) < far(best) ? mark : best), undefined);
}
