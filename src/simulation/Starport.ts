import type { GameRules } from '../config/RulesParser';
import { simRng } from '../utils/DeterministicRNG';
import { GameConstants } from '../utils/Constants';

/** What is bought within so many steps goes on the same ship. */
const LOADING = 250;
/** Steps from the landing to the first unit, between two units, and from the last one to the start. */
const GATES_OPEN = 20, NEXT_OUT = 16, GATES_CLOSE = 45;

/** A ship of the Guild on its way to one player. */
export interface Ship {
  goods: { name: string; price: number }[];
  /** Steps until it is there; below zero it stands on the pad, or looks for a starport to land at. */
  ticksLeft: number;
  /** On the pad: steps until the next unit drives out, and after the last one until it leaves. Null before. */
  nextOut: number | null;
}

export interface Landings {
  hasPort: (player: number) => boolean;
  lands: (player: number, ship: Ship) => void;
  letsOut: (player: number, unit: string) => void;
  /** What is still aboard is paid back. */
  turnsBack: (player: number, ship: Ship) => void;
}

/** The Guild's trade: prices and stock, the same for all, and the ships on their way. */
export class Starport {
  private tick = 0;
  private prices = new Map<string, number>();
  private stock = new Map<string, number>();
  private ships = new Map<number, Ship[]>();

  constructor(private rules: GameRules) {}

  updateMarket(): void {
    this.tick++;
    if (this.tick % GameConstants.STARPORT_COST_UPDATE_DELAY === 0 || this.prices.size === 0) {
      const spread = GameConstants.STARPORT_COST_VARIATION_PCT / 100;
      for (const [name, def] of this.rules.units) {
        if (!def.starportable) continue;
        this.prices.set(name, Math.floor(def.cost * (1 - spread + simRng.random() * 2 * spread)));
        if (!this.stock.has(name)) this.stock.set(name, GameConstants.STARPORT_MAX_DELIVERY_SINGLE);
      }
    }
    if (this.tick % GameConstants.STARPORT_STOCK_INCREASE_DELAY === 0) {
      for (const [name, count] of this.stock) {
        if (count < GameConstants.STARPORT_MAX_DELIVERY_SINGLE && simRng.random() * 100 < GameConstants.STARPORT_STOCK_INCREASE_PROB) this.stock.set(name, count + 1);
      }
    }
  }

  offers(): { name: string; price: number; stock: number }[] {
    return [...this.prices].map(([name, price]) => ({ name, price, stock: this.stock.get(name) ?? 0 }));
  }

  /** The ship that takes more on board */
  private loading(player: number): Ship | undefined {
    const last = this.underway(player).at(-1);
    return last && last.ticksLeft > GameConstants.FRIGATE_COUNTDOWN - LOADING && last.goods.length < GameConstants.STARPORT_MAX_DELIVERY_SINGLE ? last : undefined;
  }

  /** Steps until something that is bought now is there */
  timeToDeliver(player: number): number { return this.loading(player)?.ticksLeft ?? GameConstants.FRIGATE_COUNTDOWN; }

  /** Puts one unit on the ship that is being loaded, or on a new one. */
  load(player: number, name: string, price: number): void {
    this.stock.set(name, (this.stock.get(name) ?? 1) - 1);
    const ship = this.loading(player);
    if (ship) ship.goods.push({ name, price });
    else this.ships.set(player, [...this.underway(player), { goods: [{ name, price }], ticksLeft: GameConstants.FRIGATE_COUNTDOWN, nextOut: null }]);
  }

  underway(player: number): readonly Ship[] { return this.ships.get(player) ?? []; }

  /** One step. What was bought drives out one after the other. Without a starport to land at a ship waits for `FrigateTimeout`, then it turns back. */
  update({ hasPort, lands, letsOut, turnsBack }: Landings): void {
    for (const [player, ships] of this.ships) {
      if (ships.length === 0) continue;
      const open = hasPort(player), gone = new Set<Ship>();
      for (const ship of ships) {
        ship.ticksLeft--;
        if (!open) {
          if (ship.nextOut === null && ship.ticksLeft > -GameConstants.FRIGATE_TIMEOUT) continue;
          gone.add(ship);
          if (ship.goods.length > 0) turnsBack(player, ship);
        } else if (ship.nextOut === null) {
          if (ship.ticksLeft > 0) continue;
          ship.nextOut = GATES_OPEN;
          lands(player, ship);
        } else if (--ship.nextOut <= 0) {
          const good = ship.goods.shift();
          if (!good) { gone.add(ship); continue; }
          ship.nextOut = ship.goods.length > 0 ? NEXT_OUT : GATES_CLOSE;
          letsOut(player, good.name);
        }
      }
      if (gone.size > 0) this.ships.set(player, this.underway(player).filter(ship => !gone.has(ship)));
    }
  }
}
