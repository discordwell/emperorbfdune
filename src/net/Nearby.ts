/**
 * The games that are open on this Wi-Fi now. A browser cannot search a network; but all who are in one come to the
 * introducing program from the same public address, and it tells them of each other's rooms (server/introduce.js).
 */
import { cleanName } from './roomRules';
import { Wire } from './Wire';

/** All that is told of a game before one is in it: strangers may read it */
export interface Showing { name: string; map: string; people: number; places: number }
export interface NearbyGame extends Showing { room: string }

export class Nearby {
  /** Null as long as nobody has answered */
  games: readonly NearbyGame[] | null = null;
  private readonly wire: Wire;

  constructor(onChange: () => void) {
    this.wire = new Wire({
      greeting: () => '{"look":1}',
      said: what => {
        const { games } = what as { games?: NearbyGame[] };
        if (!Array.isArray(games)) return;
        this.games = games.map(game => ({ ...game, name: cleanName(String(game.name)), map: cleanName(String(game.map)) }));
        onChange();
      },
      // What was seen last may be gone by now
      line: isOpen => { if (!isOpen) { this.games = null; onChange(); } },
    });
  }

  close(): void { this.wire.close(); }
}
