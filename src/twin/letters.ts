/** What the page and the worker of the rules write to each other. */
import type { Order } from '../simulation/Commands';
import type { BattleSetup } from '../core/Session';
import type { Hand } from '../campaign/LessonLines';
import type { GivenOrder } from '../core/Orders';
import type { KeptBattle } from '../core/save/SaveFile';
import type { Beginning, Packet } from './packet';

/** What is done to the battle that is no order: the player gives a skirmish up; for tests a mission is won or lost */
export type Deed = 'giveUp' | 'win' | 'lose';

export interface View { x: number; z: number; zoom: number; angle: number }
/** What a mission wants to know of the page */
export interface PageView {
  /** The step that the page had come to */
  step: number;
  /** Its camera, and that of the small picture */
  large: View;
  small: View;
  hasFog: boolean;
  /** Whom the player has chosen, and what his next click does, see input/CommandManager.ts */
  chosen: number[];
  mode: string | null;
  /** The building that he is about to place */
  building: string | null;
  hand: Hand;
}
export type Check = [step: number, hash: number];
/** The rules call something of the page: who, by the name in the context ('' is that itself), what, and with what */
export type Call = [whom: string, what: string, args: unknown[]];

export type ToRules =
  /** The texts of rules.txt and ArtIni.txt, as soon as the page has them. `files`: see import/ownCopy.ts */
  | { kind: 'data'; rules: string; art: string; files: string | null }
  /** A battle on this map is likely to begin soon. */
  | { kind: 'expect'; mapId: string; files: string | null }
  /**
   * `slow`: each step takes at least so many ms, for tests. `seat`: the side that sits at the screen. `isLed`: several people fight the
   * battle on machines of their own, and each step comes as a `turn`; else the worker takes them by its own clock.
   */
  | { kind: 'begin'; setup: BattleSetup; saved: KeptBattle | null; slow: number; seat: number; isLed: boolean }
  /** The first picture stands. `asked`: the events that the page wants to hear */
  | { kind: 'go'; asked: string[] }
  | { kind: 'ask'; asked: string[] }
  | { kind: 'order'; order: Order; player: number }
  /** These were all orders of one click: the next step need not wait for its time */
  | { kind: 'soon' }
  | { kind: 'deed'; deed: Deed }
  | { kind: 'see'; page: PageView }
  | { kind: 'pause'; isPaused: boolean }
  | { kind: 'speed'; multiplier: number }
  /** Take this step now, with these orders. It was due so many ms ago, and the next one will be after `every`. `late` is null: the page has many to make up for, and shows them as fast as they come. */
  | { kind: 'turn'; turn: number; orders: GivenOrder[]; late: number | null; every: number }
  /** Another state of the same battle takes the place of the running one. */
  | { kind: 'replace'; saved: KeptBattle }
  /** A packet has been read, and its memory comes back. */
  | { kind: 'empty'; memory: ArrayBuffer }
  /** Write everything down now */
  | { kind: 'take' }
  /** For tests: the source of a function */
  | { kind: 'run'; number: number; source: string; args: unknown[] };

export type FromRules =
  /** The battle stands as it is before its first step. `calls`: what a mission has asked of the page until then */
  | { kind: 'ready'; packet: Packet; calls: Call[] } & Beginning
  /** A step is over, or in a pause the next one has begun with the player's orders. `check`: the number for the whole state, once a second */
  | { kind: 'step'; packet: Packet; check: Check | null }
  /** The other state is in its place, and nothing of what was told before counts any more. */
  | { kind: 'replaced'; packet: Packet; checks: Check[] } & Beginning
  | { kind: 'notReplaced'; reason: string }
  /** All that the rules have, as in a save. `step`: the last that is over; `orders`: how many of those that the page gave it holds. `isAsked`: the answer to `take`, otherwise it is kept for a page that goes away */
  | { kind: 'taken'; step: number; orders: number; rules: Uint8Array<ArrayBuffer>; isAsked: boolean }
  | { kind: 'answer'; number: number; value?: unknown; error?: string }
  /** `isOld`: the save is from another version of the game */
  | { kind: 'failed'; reason: string; isOld: boolean };
