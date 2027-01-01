/** What stands in an element: nodes, texts as they are, and nothing where there is nothing. */
export type Content = (Node | string | null | undefined | false)[];

/** Small helpers for building interface elements. A string alone is HTML. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  content: string | Content = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (typeof content === 'string') node.innerHTML = content;
  else for (const child of content) if (child) node.append(child);
  return node;
}

export function button(className: string, content: string | Content, onClick: (e: MouseEvent) => void): HTMLButtonElement {
  const node = el('button', className, content);
  node.type = 'button';
  // A button that keeps the focus would swallow the space bar and the hotkeys of the game
  node.addEventListener('click', (e) => { onClick(e); if (e.detail > 0) node.blur(); });
  return node;
}

/** Set text only when it differs, so that 10 updates a second cost nothing. */
export function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

/** It shakes its head: that does not go. */
export function shake(node: HTMLElement): void { node.animate([{ translate: 0 }, { translate: '-4px' }, { translate: '4px' }, { translate: 0 }], 250); }

export const HOUSE_TINT: Record<string, string> = { AT: '#4aa3ff', HK: '#f0563e', OR: '#5fdca8' };

export function setHouseTint(prefix: string): void {
  document.documentElement.style.setProperty('--house', HOUSE_TINT[prefix] ?? '#d9b06a');
}
