/** Who is there: the names beside the radar, on a phone only their colours. A press opens everybody with what one can do for him. */
import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import { getFactionName } from '../config/DisplayNames';
import { EventBus } from '../core/EventBus';
import type { Battle } from '../net/Battle';
import type { Way } from '../net/RoomState';
import { button, el, setText } from './dom';
import { glyph, type GlyphName } from './glyphs';
import { signOf, Steady, type Mate, type Sign } from './MatesWho';
import { relationOf, sideName } from './Sides';
import { explain, keyLine } from './Tooltip';

/** Beside a name; a slow line has only a sign, for there is nothing to do about it */
const WORDS: Record<Sign, string> = { fine: '', slow: '', away: 'away', computer: 'computer', out: 'beaten' };
/** How his orders come here, as long as all is well */
const LINES: Record<Way, string> = { near: 'direct on this Wi-Fi', direct: 'direct line', server: 'line over the server' };
/** What one press sends */
const GIFTS = [500, 1000];
/** ms: a sign that comes for less is not worth a look, and a slow line not before it has been slow for a while */
const LASTS = 1000, SLOW_LASTS = 5000;
const LOOK_EVERY = 250;

const click = (): void => EventBus.emit('ui:sound', { cue: 'click' });

/** What a sign means, and that nobody has to do anything. Names are plain, see net/roomRules.ts */
function tell({ name, relation }: Mate, sign: Sign): string {
  if (sign === 'slow') return `The line between you and ${name} is slow: orders come late. It may get better by itself`;
  if (sign === 'away') return `Nothing is heard of ${name}`;
  if (sign === 'computer') return relation === 'me' ? 'A computer plays for you' : `A computer plays until ${name} is back`;
  return '';
}

/** One side of the battle on the sheet: a person, or a computer */
interface Row { side: number | null; mate: Mate | null; node: HTMLElement; state: HTMLElement; gifts: HTMLButtonElement[] }

export class MatesList {
  private readonly signs: { mate: Mate; node: HTMLElement; sign: HTMLElement; steady: Steady<Sign>; now: Sign }[] = [];
  private rows: Row[] = [];
  private readonly sheet = el('div', 'mates-sheet live');
  private readonly names: HTMLButtonElement;

  constructor(private readonly ctx: GameContext, private readonly battle: Battle, mates: readonly Mate[], does: { write(): void; point: (() => void) | null }) {
    this.names = button('mates-names', '', () => { click(); this.toggle(); });
    this.names.setAttribute('aria-label', 'Who is there');
    explain(this.names, () => `<b>Who is there</b>${this.hasFriends ? '<div class="use">Click: send money to an ally</div>' : ''}${this.signs.map(({ mate, now }) => tell(mate, now) || this.lineTo(mate)).filter(Boolean).map(line => `<div class="note">${line}</div>`).join('')}`, 'column');
    const act = (name: GlyphName, label: string, what: string, key: string, run: () => void): HTMLElement => {
      const node = button('cmd', glyph(name), () => { click(); run(); });
      node.setAttribute('aria-label', label);
      explain(node, () => `<b>${label}</b><div class="use">${what}</div>${keyLine(key)}`, 'column');
      return node;
    };
    const { point } = does, talk = act('talk', 'Talk', 'Write to the others, and read again what was said', 'Enter', does.write);
    talk.append(this.unread);
    this.unread.hidden = true;
    const root = el('div', '', [this.names, el('div', 'mates-acts', [
      talk, point && act('point', 'Point', 'Shows your allies a place', 'O, or middle click', point),
    ])]);
    root.id = 'mates';

    for (const mate of mates) this.sign(mate);
    this.fill();
    this.sheet.hidden = true;
    root.append(this.sheet);
    document.getElementById('ui-overlay')!.append(root);

    window.addEventListener('pointerdown', e => { if (!this.sheet.hidden && !root.contains(e.target as Node)) this.toggle(false); }, true);
    window.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || this.sheet.hidden || document.body.classList.contains('menu-open')) return;
      e.preventDefault();
      e.stopPropagation();
      this.toggle(false);
    }, true);
    setInterval(() => this.look(), LOOK_EVERY);
  }

  /** Somebody has come who was not there when the battle began. */
  add(mate: Mate): void {
    this.sign(mate);
    this.fill();
  }

  private sign(mate: Mate): void {
    const sign = el('small'), node = el('span', `mate ${mate.relation}`, [sign, el('b', '', [mate.relation === 'me' ? 'You' : mate.name]), el('i', 'pip')]);
    node.style.setProperty('--c', mate.colour);
    this.signs.push({ mate, node, sign, steady: new Steady<Sign>('fine', LASTS, { slow: SLOW_LASTS }), now: 'fine' });
    this.names.append(node);
  }

  /** The sheet: people and computers, by how they stand to who sits here */
  private fill(): void {
    const { ctx, battle } = this, sides = ctx.sides.flatMap(({ person }, side) => (person === undefined && !this.signs.some(({ mate }) => mate.side === side) ? [side] : []));
    const entries = [...this.signs.map(({ mate }) => ({ mate, side: mate.side, relation: mate.relation })), ...sides.map(side => ({ mate: null, side, relation: battle.mySide === null ? 'neutral' as const : relationOf(ctx, side) }))];
    this.rows = [];
    const group = (title: string, relations: string[]): (HTMLElement | null)[] => {
      const rows = entries.filter(({ relation }) => relations.includes(relation)).map(({ mate, side }) => this.row(mate, side));
      this.rows.push(...rows);
      return rows.length > 0 ? [title ? el('h3', '', title) : null, ...rows.map(({ node }) => node)] : [];
    };
    const away = button('away', glyph('close', 18), () => { click(); this.toggle(false); });
    away.setAttribute('aria-label', 'Close');
    this.sheet.replaceChildren(...[away, ...group('', ['me']), ...group('Allies', ['friend']), ...group('Others', ['neutral']), ...group('Enemies', ['enemy'])].filter(node => node !== null));
  }

  private readonly unread = el('span', 'count');

  /** So many lines of others have come since one has looked at them. */
  tellUnread(lines: number): void {
    setText(this.unread, String(lines));
    this.unread.hidden = lines === 0;
    // It calls anew with each line
    const bubble = this.unread.parentElement!;
    bubble.classList.remove('heard');
    void bubble.offsetWidth;
    bubble.classList.toggle('heard', lines > 0);
  }

  private lineTo({ id, name, relation }: Mate): string {
    const way = relation === 'me' ? null : this.battle.wayTo(id);
    return way ? `${name}: ${LINES[way]}` : '';
  }

  private get hasFriends(): boolean { return this.rows.some(({ gifts }) => gifts.length > 0); }

  private toggle(isOpen = this.sheet.hidden): void {
    this.sheet.hidden = !isOpen;
    if (isOpen) this.look();
  }

  private row(mate: Mate | null, side: number | null): Row {
    const { ctx } = this, name = mate?.relation === 'me' ? 'You' : mate?.name ?? sideName(ctx, side!), colour = mate?.colour ?? ctx.minimapRenderer.colourOf(side!);
    const canGive = side !== null && side !== PLAYER && this.battle.mySide !== null && ctx.diplomacy.isFriend(PLAYER, side);
    const gifts = canGive ? GIFTS.map(money => {
      const node = button('btn', `$${money}`, () => { click(); ctx.orders.give({ type: 'gift', to: side, money }); });
      node.setAttribute('aria-label', `Send $${money}`);
      return node;
    }) : [];
    const state = el('small'), node = el('div', 'row', [el('i', 'pip'), el('div', 'who', [el('b', '', [name]), state]), canGive && el('small', '', 'Send'), ...gifts]);
    node.style.setProperty('--c', colour);
    return { side, mate, node, state, gifts };
  }

  private look(): void {
    const { ctx, battle } = this, now = performance.now();
    for (const one of this.signs) {
      const sign = one.steady.see(signOf(ctx, battle, one.mate), now);
      if (sign === one.now) continue;
      one.now = sign;
      one.node.dataset.sign = sign;
      one.sign.innerHTML = sign === 'slow' ? glyph('line', 13) : WORDS[sign];
    }
    if (this.sheet.hidden) return;
    const money = ctx.harvestSystem.getSolaris(PLAYER);
    for (const { side, mate, state, gifts } of this.rows) {
      const sign = this.signs.find(one => one.mate === mate)?.now ?? 'fine', isOut = side !== null && ctx.victorySystem.isBeaten(side);
      const words = mate ? sign === 'slow' ? `slow line, ${(battle.roundTrip(mate.id) / 1000).toFixed(1)} s` : sign === 'computer' ? 'a computer plays' : WORDS[sign] || LINES[battle.wayTo(mate.id)!] : isOut ? WORDS.out : 'computer';
      // What an ally has says whether he needs any
      const has = gifts.length > 0 && !isOut ? `$${Math.floor(ctx.harvestSystem.getSolaris(side!)).toLocaleString('en')}` : '';
      setText(state, [side === null ? 'watches' : mate ? getFactionName(ctx.sides[side].prefix) : '', has, words].filter(Boolean).join(', '));
      gifts.forEach((gift, i) => { gift.disabled = isOut || money < GIFTS[i]; });
    }
  }
}
