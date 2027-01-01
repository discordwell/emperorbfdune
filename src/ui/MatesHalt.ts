/** Why nothing moves: one line at the top in the middle, for as long as it is so, and what can be done about it. */
import type { GameContext } from '../core/GameContext';
import type { Battle } from '../net/Battle';
import { button, el, setText } from './dom';
import { named } from './MatesWho';
import { plain } from './Sides';

/** ms: what is shorter is a hiccup, and nobody needs to know */
const HICCUP = 1000;
/** Turns behind the others from which one sees the battle run after them */
const FAR_BEHIND = 100;
const LOOK_EVERY = 100;

type Why = 'pause' | 'begin' | 'my line' | 'behind' | 'replaced' | 'waits' | 'silence';
interface Halting { why: Why; text: string; act?: { label: string; /** What comes of it */ note?: string; run: () => void } }

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const percent = (share: number): string => `${Math.floor(share * 100)}%`;

export function showHalts(ctx: GameContext, battle: Battle): void {
  const text = el('span'), label = el('span'), note = el('small'), act = button('btn', [label, note], () => halting?.act?.run()), banner = el('div', 'mates-halt', [text, act]);
  banner.setAttribute('role', 'status');
  banner.hidden = true;
  document.getElementById('ui-overlay')!.append(banner);
  let halting: Halting | null = null, since = 0;
  const catchUp = new CatchUp(), steps = { tick: -1, at: performance.now() };
  setInterval(() => {
    const now = performance.now(), tick = ctx.game.getTickCount();
    if (tick !== steps.tick) Object.assign(steps, { tick, at: now });
    const next = ctx.victorySystem.getOutcome() === 'playing' ? whyNot(ctx, battle, catchUp, now - steps.at) : null;
    if (next?.why !== halting?.why) since = now;
    halting = next;
    // Somebody wanted a pause, and at the beginning nobody has seen anything move yet
    banner.hidden = !halting || halting.why !== 'pause' && halting.why !== 'begin' && now - since < HICCUP;
    if (banner.hidden) return;
    setText(text, halting!.text);
    act.hidden = !halting!.act;
    setText(label, halting!.act?.label ?? '');
    setText(note, halting!.act?.note ?? '');
  }, LOOK_EVERY);
}

/** What matters most to who sits here comes first: his own line, then his own machine, then the others. */
function whyNot({ game }: GameContext, battle: Battle, catchUp: CatchUp, stillFor: number): Halting | null {
  const { standing: { paused, waits, replaced }, me, leader } = battle, nameOf = (id: number): string => plain(battle.nameOf(id));
  if (battle.isCutOff) return { why: 'my line', text: 'Your line is gone. Trying again' };
  const caughtUp = catchUp.see(battle.behind);
  const isReplaced = replaced.includes(me);
  if (caughtUp !== null) return { why: 'behind', text: `Catching up, ${percent(caughtUp)}${isReplaced && !battle.isShared(me) ? '. A computer plays for you' : ''}` };
  if (isReplaced) return { why: 'replaced', text: battle.isShared(me) ? 'The others play on until you have caught up' : 'A computer plays for you until you have caught up' };
  if (paused) return { why: 'pause', text: paused === me ? 'You paused the battle' : `${nameOf(paused)} paused the battle`, act: { label: 'Resume', run: () => battle.pause(false) } };
  const others = waits.filter(([id]) => id !== me);
  if (others.length > 0) {
    const seconds = Math.max(...others.map(([, left]) => left)), left = seconds > 0 ? `. Waiting ${clock(seconds)}` : ''
    const isOne = others.length === 1, who = nameOf(others[0][0]), act = seconds === 0 ? undefined : {
      label: `Go on without ${isOne ? who : 'them'}`, note: others.every(([id]) => battle.isShared(id)) ? `You lead alone until ${isOne ? `${who} is` : 'they are'} back` : isOne ? `A computer plays until ${who} is back` : 'Computers play until they are back', run: () => battle.goOn(),
    };
    const away = others.filter(([id]) => !battle.isHere(id)), loading = others.filter(([, , loaded]) => loaded < 1);
    if (away.length > 0) return { why: 'waits', text: `${named(away.map(([id]) => nameOf(id)))} ${away.length > 1 ? 'are' : 'is'} away${left}`, act };
    if (loading.length > 0) return { why: game.getTickCount() === 0 ? 'begin' : 'waits', text: `Waiting for ${named(loading.map(([id, , loaded]) => `${nameOf(id)}, ${percent(loaded)}`))}`, act };
    return { why: 'waits', text: `Waiting for ${named(others.map(([id]) => nameOf(id)))}${seconds > 0 ? `, ${clock(seconds)}` : ''}`, act };
  }
  if (waits.length > 0) return { why: 'waits', text: 'The others wait for you' };
  // Who leads goes on by his own clock
  return stillFor > HICCUP && leader !== me ? { why: 'silence', text: `Waiting for ${leader ? nameOf(leader) : 'the others'}` } : null;
}

/** How much of the way to the others is done. Null while I am with them. */
class CatchUp {
  private most = 0;

  see(behind: number): number | null {
    // It began far behind, and ends when nothing is left that one would notice
    if (this.most === 0 ? behind <= FAR_BEHIND : behind < FAR_BEHIND / 4) { this.most = 0; return null; }
    this.most = Math.max(this.most, behind);
    return 1 - behind / this.most;
  }
}
