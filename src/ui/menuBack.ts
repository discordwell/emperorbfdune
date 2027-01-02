import { goBack, topPage } from './menuScreen';

/**
 * On a phone the browser's Back closes the open page of the menu, as Escape does, and only from the title it leaves the
 * game. For that the menu stands on a second entry in the browser's history, made with the first touch: a browser passes
 * over one that nobody has touched. A battle goes on with the same entry (followBackButton). Returns how to end it.
 */
export function followBackInMenu(): () => void {
  if (!matchMedia('(pointer: coarse)').matches) return () => {};
  const closed = new AbortController(), { signal } = closed;
  const stepIn = (): void => history.pushState({ ...history.state, inside: true }, '');
  window.addEventListener('pointerup', () => { if (!history.state?.inside) stepIn(); }, { once: true, signal });
  window.addEventListener('popstate', () => {
    if (topPage() === 'home' || topPage() === undefined) { closed.abort(); history.back(); return; }
    goBack();
    stepIn();
  }, { signal });
  return () => closed.abort();
}
