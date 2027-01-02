import './menus.css';
import { EventBus } from '../core/EventBus';
import { button, el, type Content } from './dom';

/**
 * A page of a menu. The arrow keys walk over its controls, Enter presses, Escape goes back. Only the page that was
 * opened last hears the keys, and the game behind it hears none.
 */
export interface MenuPage { element: HTMLElement; close(): void }

const open: { element: HTMLElement; back: (() => void) | null }[] = [];

/** The name of the page on top. */
export const topPage = (): string | undefined => open[open.length - 1]?.element.dataset.page ?? (open.length ? '' : undefined);

/** Whether the player has this page before him: no other, no film and not the page for the game's files. */
export const isOnTop = (page: MenuPage): boolean => open[open.length - 1]?.element === page.element && !isCovered();

const isCovered = (): boolean => document.querySelector('.film, .film-menu, #start:not([hidden])') !== null;

/** One page back, as Escape does. */
export function goBack(): void {
  open[open.length - 1]?.back?.();
}

/** What can be longer than its room */
const ROLLS = '.scroll, .saves, .mission-notes, .mentat-list, .mentat-sheet, .map-list, .parties, .room-body, .order .text';

/** What is longer than its room fades at its lower edge, as long as there is more below. A phone shows no bars. A page that is built later calls this itself. */
export function tellMore(page: HTMLElement): void {
  for (const node of [page, ...page.querySelectorAll<HTMLElement>(ROLLS)]) {
    const look = (): void => { node.classList.toggle('more-below', node.scrollHeight - node.clientHeight - node.scrollTop > 12 && /auto|scroll/.test(getComputedStyle(node).overflowY)); };
    const sizes = new ResizeObserver(look);
    const watch = (): void => { for (const part of [node, ...node.children]) sizes.observe(part); look(); };
    node.addEventListener('scroll', look, { passive: true });
    new MutationObserver(watch).observe(node, { childList: true });
    watch();
  }
}

export function openPage(element: HTMLElement, back: (() => void) | null = null, first?: HTMLElement): MenuPage {
  const page = { element, back };
  if (!open.length) window.addEventListener('keydown', onKey, true);
  // A window takes the place of the one that opened it
  const below = open[open.length - 1]?.element;
  if (element.classList.contains('over')) below?.classList.add('beneath');
  open.push(page);
  const opener = document.activeElement as HTMLElement | null;
  element.addEventListener('keydown', e => e.stopPropagation());
  element.addEventListener('input', ({ target }) => {
    if (target instanceof HTMLInputElement && target.type !== 'text') EventBus.emit('ui:sound', { cue: target.type === 'range' ? 'slider' : 'menuClick' });
  });
  document.body.append(element);
  tellMore(element);
  // Marks the first choice for the keyboard without a frame for people with a mouse
  (first ?? element.querySelector<HTMLElement>('.go, button'))?.focus({ preventScroll: true });
  return {
    element,
    close: () => {
      const index = open.indexOf(page);
      if (index < 0) return;
      open.splice(index, 1);
      element.remove();
      below?.classList.remove('beneath');
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      if (!open.length) window.removeEventListener('keydown', onKey, true);
    },
  };
}

function onKey(e: KeyboardEvent): void {
  const page = open[open.length - 1];
  if (!page || !page.element.isConnected || isCovered()) return;
  const typing = e.target instanceof HTMLInputElement && e.target.type === 'text';
  if (e.key === 'Escape') {
    if (page.back) { click(); page.back(); } else if (typing) (e.target as HTMLElement).blur();
  } else if (e.key.startsWith('Arrow') && !typing) {
    const across = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
    const slider = e.target instanceof HTMLInputElement && e.target.type === 'range';
    if (slider && across) return;
    walk(page.element, across ? (e.key === 'ArrowRight' ? 1 : -1) : 0, across ? 0 : (e.key === 'ArrowDown' ? 1 : -1));
  } else if (e.key === 'Enter' && e.target === document.body) {
    page.element.querySelector<HTMLElement>('.go')?.click();
  } else {
    // Tab, letters and browser keys do what they always do, but not in the game behind
    if (!page.element.contains(e.target as Node)) e.stopPropagation();
    return;
  }
  e.preventDefault();
  e.stopPropagation();
}

/** To the nearest control in this direction. */
function walk(page: HTMLElement, dx: number, dy: number): void {
  const all = [...page.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, [tabindex="0"]')].filter(one => one.checkVisibility({ visibilityProperty: true }));
  const from = document.activeElement as HTMLElement | null;
  if (!from || !all.includes(from)) { all[0]?.focus(); return; }
  const a = from.getBoundingClientRect();
  let best: HTMLElement | null = null, bestCost = Infinity;
  for (const one of all) {
    if (one === from) continue;
    const b = one.getBoundingClientRect();
    const x = (b.left + b.right - a.left - a.right) / 2, y = (b.top + b.bottom - a.top - a.bottom) / 2;
    const ahead = x * dx + y * dy;
    if (ahead <= 2) continue;
    // A control beside the way costs more than one farther along it, unless their edges overlap
    const beside = dx ? Math.max(0, b.top - a.bottom, a.top - b.bottom) + Math.abs(y) * 0.3 : Math.max(0, b.left - a.right, a.left - b.right) + Math.abs(x) * 0.3;
    const cost = ahead + beside * 4;
    if (cost < bestCost) { best = one; bestCost = cost; }
  }
  if (!best) return;
  best.focus();
  best.scrollIntoView({ block: 'nearest' });
  EventBus.emit('ui:sound', { cue: 'hover' });
}

export const click = (): void => EventBus.emit('ui:sound', { cue: 'menuClick' });

/** A button of the menus: it sounds when the mouse finds it and when it is pressed. */
export function menuButton(className: string, content: string | Content, run: () => void): HTMLButtonElement {
  const node = button(className, content, () => { click(); run(); });
  node.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') EventBus.emit('ui:sound', { cue: 'hover' }); });
  return node;
}

/** One of several. The buttons stay and only the mark moves, so that the keyboard keeps its place. */
export function choice<T>(options: { value: T; label: string | Content; title?: string }[], chosen: T, onChoose: (value: T) => void, className = 'btn'): HTMLElement {
  const { element, mark } = liveChoice(options, onChoose, className);
  mark(chosen);
  return element;
}

export interface LiveChoice<T> { element: HTMLElement; buttons: HTMLButtonElement[]; mark(value: T): void }

/** One of several that somebody else may choose as well: `mark` shows it. */
export function liveChoice<T>(options: { value: T; label: string | Content; title?: string }[], onChoose: (value: T) => void, className = 'btn'): LiveChoice<T> {
  const buttons = options.map(({ value, label, title }) => {
    const node = menuButton(className, label, () => { mark(value); onChoose(value); });
    if (title) { node.title = title; node.setAttribute('aria-label', title); }
    return node;
  });
  const mark = (value: T): void => options.forEach((option, i) => {
    buttons[i].classList.toggle('on', option.value === value);
    buttons[i].setAttribute('aria-pressed', String(option.value === value));
  });
  return { element: el('div', 'choice', buttons), buttons, mark };
}

/** Asks once more on the button itself. */
export function sureButton(className: string, label: string, question: string, run: () => void): HTMLButtonElement {
  let sure = false;
  const node = menuButton(className, label, () => {
    if (sure) return run();
    sure = true;
    node.textContent = question;
    node.classList.add('danger');
  });
  return node;
}
