/** What people say to each other: Enter opens a line to write in. What was said stands over the battle for a while, and again while one writes. */
import type { GameContext } from '../core/GameContext';
import type { Battle } from '../net/Battle';
import { button, el, setText } from './dom';
import { glyph } from './glyphs';
import { byFinger } from './hand';
import { topPage } from './menuScreen';
import type { Mate } from './MatesWho';

/** ms that a line stands there, and so many more for each letter of it: who is busy with the side bar looks up late */
const STAYS = 22_000, READING = 80, FADES = 1000;
/** So many lines can be read again */
const KEPT = 60;
/** The line (net/Battle.ts) takes no longer ones */
const LONGEST = 200;

const isWriting = (): boolean => document.body.classList.contains('writing');

export class MatesTalk {
  private readonly words = el('div', 'words');
  private readonly input = el('input');
  private readonly to = button('to', '', () => this.address(!this.isToAllies));
  private isToAllies = false;
  /** Lines of others since one has opened this the last time */
  private unread = 0;
  onUnread: ((lines: number) => void) | null = null;
  /** There are allies, and others who should not hear everything. */
  private readonly hasChoice: boolean;

  constructor(private readonly ctx: GameContext, private readonly battle: Battle, private readonly mates: readonly Mate[]) {
    this.hasChoice = mates.some(({ relation }) => relation === 'friend') && mates.some(({ relation }) => relation === 'enemy');
    const { input, to } = this, send = button('send', 'Send', () => this.send()), away = button('away', glyph('close', 16), () => this.close());
    Object.assign(input, { type: 'text', maxLength: LONGEST, autocomplete: 'off', enterKeyHint: 'send' });
    away.setAttribute('aria-label', 'Close');
    to.hidden = !this.hasChoice;
    // Over the panel of the chosen: whatever that shows, the words stand clear of it
    document.getElementById('lower')!.prepend(el('div', 'mates-talk', [this.words, el('div', 'write', [to, input, send, away])]));
    // Nothing that one writes reaches the game. What is let go does: an arrow key may have been held when the line opened
    input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); this.send(); }
      if (e.key === 'Escape') { e.preventDefault(); input.value = ''; this.close(); }
      if (e.key === 'Tab') { e.preventDefault(); if (this.hasChoice) this.address(!this.isToAllies); }
    });
    // One of its own buttons leaves the keyboard of a phone open; a press beside the line closes it there, and what was begun waits.
    input.addEventListener('blur', () => { if (document.hasFocus() && (byFinger() || topPage() !== undefined)) this.close(); });
    // With a mouse one gives orders while one writes, and the line stays open and keeps the keys: else the rest of a sentence is keys of the
    // game, and somebody has ordered nine MCVs with it
    const holds = (e: Event): boolean => isWriting() && e.target !== input && !byFinger() && topPage() === undefined;
    window.addEventListener('mousedown', e => { if (holds(e)) e.preventDefault(); }, true);
    window.addEventListener('keydown', e => {
      if (!holds(e)) return;
      e.stopImmediatePropagation();
      input.focus({ preventScroll: true });
    }, true);
    for (const own of [to, send, this.words]) own.addEventListener('pointerdown', e => e.preventDefault());
    this.address(false);
  }

  open(isToAllies = this.isToAllies): void {
    this.address(isToAllies && this.hasChoice);
    this.ctx.commandManager.setMode(null);
    document.body.classList.add('writing');
    this.input.focus({ preventScroll: true });
    this.onUnread?.(this.unread = 0);
    this.words.scrollTop = this.words.scrollHeight;
  }

  private close(): void {
    document.body.classList.remove('writing');
    this.input.blur();
  }

  private address(isToAllies: boolean): void {
    this.isToAllies = isToAllies;
    setText(this.to, isToAllies ? 'Allies' : 'All');
    this.to.classList.toggle('on', isToAllies);
    this.input.placeholder = this.hasChoice ? isToAllies ? 'To your allies' : 'To all' : 'Say something';
  }

  private send(): void {
    const text = this.input.value.trim();
    if (text) {
      // Who is silent just now hears it when his line is back
      const isHeard = this.mates.some(({ id, relation }) => relation !== 'me' && (!this.isToAllies || relation === 'friend') && this.battle.isHere(id));
      this.battle.tell({ kind: 'words', text, toAllies: this.isToAllies });
      this.add('You', this.mates[0].colour, text, isHeard ? this.isToAllies ? 'to allies' : '' : 'on its way');
    }
    this.input.value = '';
    this.close();
  }

  hear({ name, colour }: Mate, text: string, isToAllies: boolean): void {
    this.add(name, colour, text, isToAllies && this.hasChoice ? 'to allies' : '');
    this.ctx.audioManager.playSfx('said');
    if (!isWriting()) this.onUnread?.(++this.unread);
  }

  private add(name: string, colour: string, text: string, note: string): void {
    const line = el('p', '', [el('b', '', [name]), note && el('small', '', note), el('span', '', [text])]), stays = STAYS + text.length * READING;
    line.style.setProperty('--c', colour);
    this.words.append(line);
    this.words.scrollTop = this.words.scrollHeight;
    while (this.words.childElementCount > KEPT) this.words.firstElementChild!.remove();
    setTimeout(() => line.classList.add('fades'), stays);
    setTimeout(() => line.classList.add('old'), stays + FADES);
  }
}
