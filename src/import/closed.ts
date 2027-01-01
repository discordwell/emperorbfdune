// What is left of the game in a tab that the browser does not close for it (core/KeepBattle.ts exitGame).

/** The next page of this tab is this one. */
export const CLOSED = 'ebfd_closed';

/** True when it stands there. The game is not loaded before somebody wants it back. */
export function showClosed(): boolean {
  if (sessionStorage.getItem(CLOSED) === null) return false;
  // Once: whoever loads the page anew wants the game
  sessionStorage.removeItem(CLOSED);
  const page = document.createElement('main'), says = document.createElement('p'), back = document.createElement('button');
  page.id = 'closed';
  // The words are those of Tiberian Sun as well (the owner, 1 January 2027)
  says.textContent = 'You can close this tab';
  back.type = 'button';
  back.textContent = 'Back to the game';
  back.onclick = () => location.reload();
  page.append(says, back);
  document.getElementById('loading-screen')!.style.display = 'none';
  document.body.append(page);
  back.focus({ preventScroll: true });
  return true;
}
