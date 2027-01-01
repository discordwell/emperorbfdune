/**
 * RemakeAdapter: connects to the TS remake via Playwright.
 * Observes game state via page.evaluate(), issues commands via CommandManager/ProductionSystem APIs.
 */

import { startSkirmish } from '../../../../tests/e2e/helpers/game-navigation.js';
import { chromium, type Browser, type Page } from 'playwright';
import type { GameAdapter } from './GameAdapter.js';
import type { GameState } from '../state/GameState.js';
import type { Action } from '../actions/Action.js';
import { extractGameState, installEventCollector } from '../state/StateExtractor.js';

export interface RemakeAdapterConfig {
  /** URL of the running game. Default: http://localhost:8080 */
  url?: string;
  /** House to play. Default: 'AT' */
  house?: 'AT' | 'HK' | 'OR';
  /** Side house. Default: 'FR' */
  side?: 'FR' | 'IM' | 'GU' | 'IX' | 'TL';
  /** Strength of the enemy. Default: 'easy' */
  strength?: 'easy' | 'normal' | 'hard';
  /** Map id for skirmish. Default: 'M1' */
  map?: string;
  /** If true, skip menu navigation (connect to already-running game). Default: false */
  skipNavigation?: boolean;
  /** Player id the oracle controls. Default: 0 */
  playerId?: number;
}

const DEFAULTS: Required<RemakeAdapterConfig> = {
  url: 'http://localhost:8080',
  house: 'AT',
  side: 'FR',
  strength: 'easy',
  map: 'M1',
  skipNavigation: false,
  playerId: 0,
};

export class RemakeAdapter implements GameAdapter {
  readonly name = 'remake';
  private config: Required<RemakeAdapterConfig>;
  private browser: Browser | null = null;
  private page: Page | null = null;
  private eventsInstalled = false;
  private lastFailKey = '';

  constructor(config?: RemakeAdapterConfig) {
    this.config = { ...DEFAULTS, ...config };
  }

  async connect(): Promise<void> {
    console.log(`[RemakeAdapter] Connecting to ${this.config.url}`);
    this.browser = await chromium.launch({ headless: false });
    const context = await this.browser.newContext({ viewport: { width: 1280, height: 960 } });
    // Polyfill __name (esbuild/tsx decorator helper) for all page.evaluate() calls
    await context.addInitScript({ content: 'if(typeof __name==="undefined"){globalThis.__name=function(fn){return fn}}' });
    this.page = await context.newPage();

    if (this.config.skipNavigation) {
      await this.page.goto(this.config.url);
      await this.page.waitForFunction(
        () => (window as any).ctx?.game?.getTickCount() > 5,
        { timeout: 60_000 },
      );
    } else {
      await this.navigateToGame();
    }

    // Expose additional ECS refs needed by StateExtractor
    await this.exposeEcsRefs();

    // Install event collector
    await installEventCollector(this.page);
    this.eventsInstalled = true;

    // Install auto-placement for completed buildings (oracle is player 0)
    await this.installBuildingAutoPlacement();

    console.log('[RemakeAdapter] Connected and game is running');
  }

  async disconnect(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
      this.page = null;
    }
  }

  async observe(): Promise<GameState> {
    this.ensurePage();
    return extractGameState(this.page!, this.config.playerId);
  }

  async pause(): Promise<void> {
    this.ensurePage();
    await this.page!.evaluate(() => {
      const game = (window as any).game;
      if (game && !game.isPaused()) game.pause();
    });
  }

  async resume(): Promise<void> {
    this.ensurePage();
    await this.page!.evaluate(() => {
      const game = (window as any).game;
      if (game && game.isPaused()) game.pause(); // toggle
    });
  }

  async execute(actions: Action[]): Promise<void> {
    this.ensurePage();
    for (const action of actions) {
      await this.executeOne(action);
    }
  }

  async screenshot(): Promise<Buffer> {
    this.ensurePage();
    return await this.page!.screenshot({ type: 'png' }) as Buffer;
  }

  /** Every order of a person goes through one gate, `ctx.orders.give`, and so do those of the oracle. */
  private async executeOne(action: Action): Promise<void> {
    if (action.type === 'produce') return this.produce(action.typeName, action.isBuilding);
    const orders = await this.ordersFor(action);
    await this.page!.evaluate(({ orders, player }) => {
      for (const order of orders) (window as any).ctx.orders.give(order, player);
    }, { orders, player: this.config.playerId });
  }

  private async ordersFor(action: Exclude<Action, { type: 'produce' }>): Promise<object[]> {
    switch (action.type) {
      case 'move': return [{ type: 'move', eids: action.entityIds, x: action.x, z: action.z }];
      case 'attack': return [{ type: 'attack', eids: action.entityIds, target: action.targetEid }];
      case 'attack_move': return [{ type: 'attackMove', eids: action.entityIds, x: action.x, z: action.z }];
      case 'stop': case 'guard': return [{ type: action.type, eids: action.entityIds }];
      case 'build': return [{ type: 'place', name: action.typeName, x: action.x, z: action.z }];
      case 'repair': case 'sell': return [{ type: action.type, eids: [action.buildingEid] }];
      case 'set_rally': return [{ type: 'rally', eids: await this.makers(), x: action.x, z: action.z }];
    }
  }

  /** Own buildings that units come out of */
  private makers(): Promise<number[]> {
    return this.page!.evaluate(player => {
      const { ctx, _ecsRefs: { buildingQuery, Owner, Health } } = window as any;
      return [...buildingQuery(ctx.game.getWorld())].filter(eid => Owner.playerId[eid] === player && Health.current[eid] > 0
        && ctx.commands.makesUnits(eid));
    }, this.config.playerId);
  }

  private async produce(typeName: string, isBuilding: boolean): Promise<void> {
    const refusal = await this.page!.evaluate(({ typeName, isBuilding, player }) => {
      const { ctx } = window as any, block = ctx.productionSystem.getBuildBlockReason(player, typeName, isBuilding);
      if (!block) ctx.orders.give({ type: 'build', name: typeName }, player);
      return block && `${typeName}: ${block.reason} ${block.detail}`;
    }, { typeName, isBuilding, player: this.config.playerId });
    // The same refusal comes again and again: once is enough
    if (refusal && refusal !== this.lastFailKey) console.log(`[RemakeAdapter] PRODUCE FAILED: ${refusal}`);
    if (refusal) this.lastFailKey = refusal;
  }

  private async navigateToGame(): Promise<void> {
    const { url, house, side, strength, map } = this.config;
    await startSkirmish(this.page!, { baseUrl: url, house, side, strength, map });
  }

  private async exposeEcsRefs(): Promise<void> {
    // Verify _ecsRefs has all needed components (set in index.ts)
    const hasRefs = await this.page!.evaluate(() => {
      const refs = (window as any)._ecsRefs;
      if (!refs) return false;
      return !!(refs.Position && refs.UnitType && refs.BuildingType &&
        refs.Harvester && refs.MoveTarget && refs.AttackTarget && refs.hasComponent);
    });
    if (!hasRefs) {
      console.warn('[RemakeAdapter] _ecsRefs incomplete — state extraction may be limited');
    }
  }

  /** A finished building waits until a person places it. The oracle puts it on the free place nearest to its yard, as a computer player does. */
  private async installBuildingAutoPlacement(): Promise<void> {
    await this.page!.evaluate(player => {
      const { ctx, _eventBus, _ecsRefs: { buildingQuery, Owner, Health, Position } } = window as any;
      _eventBus.on('building:waits', ({ owner, typeName }: { owner: number; typeName: string }) => {
        if (owner !== player) return;
        const own = [...buildingQuery(ctx.game.getWorld())].filter(eid => Owner.playerId[eid] === player && Health.current[eid] > 0);
        const yard = own.find(eid => ctx.commands.buildingDef(eid)?.name.endsWith('ConYard')) ?? own[0];
        const site = yard !== undefined && ctx.buildingGrid.findSite(ctx.gameRules.buildings.get(typeName), Position.x[yard], Position.z[yard], player);
        if (site) ctx.orders.give({ type: 'place', name: typeName, ...site }, player);
      });
    }, this.config.playerId);
  }

  private ensurePage(): void {
    if (!this.page) throw new Error('Not connected — call connect() first');
  }
}
