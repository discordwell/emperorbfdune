/** Whether the player has a mouse or only fingers: the last press says it, and before the first one the kind of machine. */
export function watchHand(): void {
  tell(matchMedia('(pointer: coarse)').matches);
  window.addEventListener('pointerdown', e => tell(e.pointerType === 'touch'), true);
  // An iPhone zooms the page in spite of its settings, and the panels of a battle leave no room to zoom back
  const keep = (e: Event): void => { if (e.cancelable) e.preventDefault(); };
  document.addEventListener('gesturestart', keep, { passive: false });
  document.addEventListener('touchmove', e => { if (e.touches.length > 1) keep(e); }, { passive: false });
}

function tell(isFinger: boolean): void {
  document.body.classList.toggle('touch', isFinger);
}

export const byFinger = (): boolean => document.body.classList.contains('touch');
