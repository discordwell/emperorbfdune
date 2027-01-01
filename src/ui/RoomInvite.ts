import { el, setText } from './dom';
import { menuButton } from './menuScreen';

const SAYS_SO = 4000;
/** A phone has a sheet with all that one can send it by; on a desk one pastes it. */
const canShare = (): boolean => matchMedia('(pointer: coarse)').matches && typeof navigator.share === 'function';

/** The link for the others: one button, and the link itself. */
export function roomInvite(link: string): { element: HTMLElement; button: HTMLButtonElement; welcome(host: string): void; draw(trouble: string, isAlone: boolean): void } {
  const says = el('span', 'invite-says'), field = el('input'), usual = canShare() ? 'Send link' : 'Copy link';
  Object.assign(field, { type: 'text', readOnly: true, value: link });
  field.setAttribute('aria-label', 'Link to this room');
  field.onfocus = field.onclick = () => field.setSelectionRange(0, link.length);

  let isCopied: ReturnType<typeof setTimeout> | undefined, trouble = '', asks = 'Send this link to your friends';
  const tell = (): void => {
    button.classList.toggle('copied', isCopied !== undefined);
    setText(button, isCopied === undefined ? usual : 'Copied');
    setText(says, trouble || (isCopied === undefined ? asks : 'Now paste it into a message to your friends'));
    says.classList.toggle('trouble', trouble !== '');
  };
  const copy = async (): Promise<void> => {
    // Only a page over https may write to the clipboard by itself
    const isDone = await navigator.clipboard?.writeText(link).then(() => true, () => false) ?? false;
    if (!isDone) {
      field.focus();
      field.setSelectionRange(0, link.length);
      if (!document.execCommand('copy')) return;
    }
    clearTimeout(isCopied);
    isCopied = setTimeout(() => { isCopied = undefined; tell(); }, SAYS_SO);
    tell();
  };
  const button = menuButton('btn send', usual, () => {
    if (!canShare()) return void copy();
    navigator.share({ title: document.title, text: 'Play Emperor: Battle for Dune with me', url: link })
      .catch(error => { if (!(error instanceof DOMException && error.name === 'AbortError')) void copy(); });
  });
  return {
    element: el('div', 'glass invite', [says, field, button]), button,
    // Who was sent the link need not wonder whom he is to send it
    welcome: host => { asks = `You have joined ${host}`; tell(); },
    draw: (now, isAlone) => {
      trouble = now;
      // As long as nobody is there this comes first
      button.classList.toggle('go', isAlone);
      tell();
    },
  };
}
