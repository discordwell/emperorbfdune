/**
 * The gate for everything a person orders. A click gives an order; it takes effect at the start of the next step. The
 * settings of a game, its seed and these orders are the whole game: enough for a replay and for a second computer.
 */
import type { GameContext } from './GameContext';
import type { Order } from '../simulation/Commands';
import { carryOutBaseOrder, isBaseOrder } from '../simulation/BaseOrders';
import { Health, Owner } from './ECS';

export interface GivenOrder { player: number; order: Order }
export interface RecordedOrder extends GivenOrder { tick: number }

export class Orders {
  /** The record stands beside the state in a saved game. */
  static readonly state = ['waiting'];

  /** All orders since the game began, with the step in which each took effect. */
  readonly record: RecordedOrder[] = [];
  private waiting: GivenOrder[] = [];
  private replay: RecordedOrder[] | null = null;
  private next = 0;

  /** While a replay runs the person only watches. */
  give(order: Order, player = 0): void {
    if (!this.replay) this.waiting.push({ player, order: structuredClone(order) });
  }

  /** What was ordered and is not carried out yet */
  get pending(): readonly GivenOrder[] { return this.waiting; }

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

  /** Called at the start of every step. */
  run(ctx: GameContext, tick: number, orders = this.replay ? this.due(this.replay, tick) : this.take()): void {
    for (const { player, order } of orders) {
      this.record.push({ tick, player, order });
      carryOut(ctx, player, order);
    }
  }

  private due(replay: RecordedOrder[], tick: number): RecordedOrder[] {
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
  if (isBaseOrder(order)) carryOutBaseOrder(ctx, player, order);
  else ctx.commands.execute(order);
}
