/** The worker of the rules as the page sees it. */
import type { BattleSetup } from '../core/Session';
import type { KeptBattle } from '../core/save/SaveFile';
import { SaveMismatch } from '../core/save/StateImage';
import { PLAYER } from '../core/Me';
import type { Check, FromRules, ToRules } from './letters';
import type { Packet } from './packet';

export type Ready = Extract<FromRules, { kind: 'ready' }>;
export type Taken = Extract<FromRules, { kind: 'taken' }>;
export type Replaced = Extract<FromRules, { kind: 'replaced' }>;

/** Who hears what the rules tell of a battle */
interface Listener { step(packet: Packet, check: Check | null): void; taken(taken: Taken): void; replaced(now: Replaced | Error): void }

/** The worker of the rules. It is there from the beginning, so that it has read its program when a battle is chosen. */
export class RulesWorker {

  private readonly worker = new Worker('/dist/rules.worker.js');
  /** Read at once: later the page has another address */
  private readonly slow = Number(new URLSearchParams(window.location.search).get('slow') ?? 0);
  private listener: Listener | null = null;
  /** What was written down before the page had its side of the battle: the first time is at the beginning, and on a busy machine the page is later */
  private early: Taken[] = [];
  private ready: { give: (ready: Ready) => void; fail: (error: Error) => void } | null = null;
  private questions = new Map<number, { give: (value: unknown) => void; fail: (error: Error) => void }>();
  private lastNumber = 0;

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<FromRules>) => this.hear(data);
    this.worker.onerror = ({ message }) => this.ready?.fail(new Error(`The worker of the rules: ${message}`));
  }

  tell(letter: ToRules, move: Transferable[] = []): void { this.worker.postMessage(letter, move); }

  /** `isLed`: see letters.ts */
  begin(setup: BattleSetup, saved: KeptBattle | null, isLed: boolean): Promise<Ready> {
    return new Promise((give, fail) => {
      this.ready = { give, fail };
      this.tell({ kind: 'begin', setup, saved, slow: this.slow, seat: PLAYER, isLed });
    });
  }

  listen(listener: Listener): void {
    this.listener = listener;
    for (const taken of this.early.splice(0)) listener.taken(taken);
  }

  run(source: string, args: unknown[]): Promise<unknown> {
    return new Promise((give, fail) => {
      this.questions.set(++this.lastNumber, { give, fail });
      this.tell({ kind: 'run', number: this.lastNumber, source, args });
    });
  }

  private hear(letter: FromRules): void {
    switch (letter.kind) {
      case 'step': this.listener?.step(letter.packet, letter.check); break;
      case 'replaced': this.listener?.replaced(letter); break;
      case 'notReplaced': this.listener?.replaced(new Error(letter.reason)); break;
      case 'taken': if (this.listener) this.listener.taken(letter); else this.early.push(letter); break;
      case 'ready': this.ready?.give(letter); break;
      case 'failed': this.ready?.fail(letter.isOld ? new SaveMismatch(letter.reason) : new Error(letter.reason)); break;
      case 'answer': {
        const question = this.questions.get(letter.number);
        this.questions.delete(letter.number);
        if (letter.error !== undefined) question?.fail(new Error(letter.error)); else question?.give(letter.value);
      }
    }
  }
}
