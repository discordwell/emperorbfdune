/**
 * The gate for everything a person orders. A click gives an order; it takes effect at the start of the next step. The
 * settings of a game, its seed and these orders are the whole game: enough for a replay and for a second computer.
 */
import type { GameContext } from './GameContext';
import type { Order } from '../simulation/Commands';
import { carryOutBaseOrder, isBaseOrder } from '../simulation/BaseOrders';
import { carryOutSideOrder, isSideOrder } from '../simulation/Leaders';
import { Health, Owner } from './ECS';
import { PLAYER } from './Me';

/** `isOfOther`: of somebody at another screen, who may lead the same side */
export interface GivenOrder { player: number; order: Order; isOfOther?: boolean }
export interface RecordedOrder extends GivenOrder { tick: number }

/** Where several people fight, an order first goes to whoever gives all orders their turn (net/Battle.ts). */
export interface OrderLine {
  send(order: Order): void;
  /** What was sent and has not taken effect here */
  readonly underway: readonly Order[];
  due(tick: number): GivenOrder[];
}

export class Orders {
  /** The record stands beside the state in a saved game. */
  static readonly state = ['waiting'];

  /** All orders since the game began, with the step in which each took effect. */
  readonly record: RecordedOrder[] = [];
  private waiting: GivenOrder[] = [];
  private replay: RecordedOrder[] | null = null;
  private next = 0;
  private line: OrderLine | null = null;
  /** What is being carried out now was not ordered at this screen. Only for the picture and the controls. */
  isOfOther = false;

  /** From now on orders take this way, and come back from it. */
  connect(line: OrderLine): void { this.line = line; }

  /** From who sits at this screen, unless another side is named. While a replay runs the person only watches. */
  give(order: Order, player = PLAYER): void {
    if (this.line) this.line.send(structuredClone(order));
    else if (!this.replay) this.waiting.push({ player, order: structuredClone(order) });
  }

  /** Ordered here, but nothing of it to be seen in the battle yet: over a slow line that takes a moment, and buttons answer at once. */
  get underway(): readonly Order[] { return this.line?.underway ?? this.waiting.map(({ order }) => order); }
  /** What the next step here carries out, or the pause at once. With others nothing is: their orders come with their turn. */
  get pending(): readonly GivenOrder[] { return this.line ? [] : this.waiting; }

  /** The orders since the last step, for whoever must send them to other computers first. */
  take(): GivenOrder[] {
    const orders = this.waiting;
    this.waiting = [];
    return orders;
  }

  play(record: RecordedOrder[]): void {
    this.replay = record;
    this.next = 0;
    this.waiting = [];
  }

  /** With others: what is carried out in this step. */
  due(tick: number): GivenOrder[] { return this.line?.due(tick) ?? []; }

  /** Called at the start of every step. */
  run(ctx: GameContext, tick: number, orders = this.line ? this.line.due(tick) : this.replay ? this.played(this.replay, tick) : this.take()): void {
    for (const { player, order, isOfOther = false } of orders) {
      this.record.push({ tick, player, order });
      this.isOfOther = isOfOther;
      carryOut(ctx, player, order);
    }
    this.isOfOther = false;
  }

  private played(replay: RecordedOrder[], tick: number): RecordedOrder[] {
    const from = this.next;
    while (this.next < replay.length && replay[this.next].tick <= tick) this.next++;
    return replay.slice(from, this.next);
  }
}

/** Between click and step a unit may have died or changed sides: only the giver's living units and buildings obey. */
function carryOut(ctx: GameContext, player: number, order: Order): void {
  if ('eids' in order) {
    const eids = order.eids.filter(eid => Health.current[eid] > 0 && Owner.playerId[eid] === player);
    if (eids.length === 0) return;
    order = { ...order, eids };
  }
  if (isSideOrder(order)) carryOutSideOrder(ctx, player, order);
  else if (isBaseOrder(order)) carryOutBaseOrder(ctx, player, order);
  else ctx.commands.execute(order);
}
