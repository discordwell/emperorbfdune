/** Marks the button that the lesson speaks of: in the side bar as the line for beginners does, in the panel with a frame. */
import type { GameContext } from '../core/GameContext';
import { EventBus } from '../core/EventBus';

export function watchLesson(ctx: GameContext): void {
  const { teacher } = ctx.mission ?? {};
  if (!teacher) return;
  let marked: Element | null = null;
  EventBus.on('game:tick', () => {
    const press = teacher.asks ? teacher.now?.press : undefined;
    ctx.sidebar.suggest(press && 'build' in press ? press.build : null);
    const button = press && 'act' in press ? document.querySelector(`#lower [data-act="${press.act}"]`) : null;
    if (button === marked) return;
    marked?.classList.remove('here');
    button?.classList.add('here');
    marked = button;
  });
}
