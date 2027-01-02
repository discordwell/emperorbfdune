/**
 * Stand-ins, in the worker of the rules, for what draws, sounds and listens. esbuild.config.js puts them in the place of
 * the modules with these names. Most of them are silent. What a mission asks of the picture, its camera above all, they
 * pass on to the page, and what a mission wants to know of it the page has told before (`hearPage`).
 */
import { tellHand } from '../campaign/LessonLines';
import type { GameContext } from '../core/GameContext';
import { Health, Owner, Position, ViewRange, buildingQuery, unitQuery } from '../core/ECS';
import { PLAYER } from '../simulation/Diplomacy';
import { TILE_SIZE } from '../utils/MathUtils';
import type { PageView, View } from './letters';

/** A save of the rules takes nothing of it along. */
class Silence { static readonly state = []; }

type Say = (whom: string, what: string, args: unknown[]) => void;
let say: Say = () => {};
let stepNow = (): number => 0;
export function passOn(to: Say, step: () => number): void { say = to; stepNow = step; }

/**
 * Everything that is called on it does nothing and returns undefined; `own` gives the few answers the rules need. While a battle
 * is set up that is right. Once it runs, whatever the rules ask for and nobody passes on would be lost without a word: it says so.
 */
function standIn(whom: string, own: Record<string, unknown> = {}): any {
  return new Proxy(Object.assign(new Silence(), own) as Record<string | symbol, unknown>, {
    get: (target, key) => key in target ? target[key] : key === 'then' || typeof key === 'symbol' ? undefined
      : () => { if (stepNow() > 0) console.error(`The rules ask the page for ${whom}.${key}: pass it on in src/twin/recorders.ts`); },
    set(target, key, value) { target[key] = value; return true; },
  });
}

/** These go to the page, by the name that `whom` has in its context. */
const passing = (whom: string, ...names: string[]): Record<string, unknown> =>
  Object.fromEntries(names.map(name => [name, (...args: unknown[]) => say(whom, name, args)]));

/** A camera of the page, as far as scripts ask for it: where it is, they know by what they have told it and by what the page tells. */
class Rig {
  view: View = { x: 0, z: 0, zoom: 1, angle: 0 };
  /** Step of the last call to it: what the page tells from before that is out of date */
  private calledAt = -1;

  constructor(private readonly whom: string) {}

  hear(view: View, step: number): void { if (step >= this.calledAt) this.view = view; }

  private put(what: string, view: Partial<View>, args: unknown[]): void {
    this.view = { ...this.view, ...view };
    this.calledAt = stepNow();
    say(this.whom, what, args);
  }

  readonly calls = {
    snapTo: (x: number, z: number) => this.put('snapTo', { x, z }, [x, z]),
    setZoom: (zoom: number) => this.put('setZoom', { zoom }, [zoom]),
    setRotation: (angle: number) => this.put('setRotation', { angle }, [angle]),
    getCameraTarget: () => ({ x: this.view.x, z: this.view.z }),
    getZoom: () => this.view.zoom,
    getCameraRotation: () => this.view.angle,
  };
}

const large = new Rig('scene'), small = new Rig('pipRenderer');
let page: Omit<PageView, 'large' | 'small' | 'step'> = { hasFog: true, chosen: [], mode: null, building: null, hand: 'right' };

export function hearPage({ step, large: seen, small: beside, ...others }: PageView): void {
  large.hear(seen, step);
  small.hear(beside, step);
  page = others;
  tellHand(page.hand);
}

const silent = (make: () => unknown) => class { constructor() { return make() as object; } } as any;

export const SceneManager = silent(() => standIn('scene', { ...large.calls, ...passing('scene', 'panTo', 'glideTo') }));
/** The mesh of the ground (rendering/Ground.ts); its heights come from TerrainRenderer. */
export const Ground = silent(() => standIn('ground', { load: async () => undefined, lay: async () => undefined }));
export const AudioManager = silent(() => standIn('audioManager'));

/** What the player has seen and sees now, as the picture has it (rendering/FogOfWar.ts); the rules know the same. */
function fog(ctx: GameContext): Record<string, unknown> {
  const at = (tile: number): number => (tile + 0.5) * TILE_SIZE;
  const isExplored = (tx: number, tz: number): boolean => ctx.combatSystem.sight.hasExplored(PLAYER, at(tx), at(tz));
  /** Before anybody has looked for the first time */
  const isNearOwn = (x: number, z: number): boolean => {
    const world = ctx.game.getWorld();
    return [unitQuery, buildingQuery].some(query => query(world).some(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0 && Math.hypot(Position.x[eid] - x, Position.z[eid] - z) <= ViewRange.range[eid]));
  };
  return {
    isEnabled: () => page.hasFog,
    isTileExplored: isExplored,
    // In a mission what was explored once stays in sight
    isTileVisible: (tx: number, tz: number) => isExplored(tx, tz) || ctx.combatSystem.sight.sees(PLAYER, at(tx), at(tz)) || (ctx.game.getTickCount() <= 8 && isNearOwn(at(tx), at(tz))),
    ...passing('fogOfWar', 'revealWorldArea', 'coverWorldArea'),
  };
}

const standIns = (...names: (keyof GameContext)[]): Partial<GameContext> => Object.fromEntries(names.map(name => [name, standIn(name)]));

export const createView = (ctx: GameContext): Partial<GameContext> => ({
  ...standIns('effects', 'effectsManager', 'unitRenderer', 'minimapRenderer', 'remembered', 'pictures'),
  pipRenderer: standIn('pipRenderer', { ...small.calls, ...passing('pipRenderer', 'show', 'release') }), fogOfWar: standIn('fogOfWar', fog(ctx)),
});

export const createControls = (): Partial<GameContext> => {
  const report = standIn('report', passing('report', 'say', 'setTask', 'setClock', 'setFilm', 'reinforcements', 'pointAt'));
  return {
    ...standIns('input', 'picker', 'sidebar'), campaign: null,
    selectionManager: standIn('selectionManager', { getSelectedEntities: () => page.chosen }),
    commandManager: standIn('commandManager', { getMode: () => page.mode && { kind: page.mode } }),
    buildingPlacement: standIn('buildingPlacement', { describe: () => page.building && { typeName: page.building } }),
    selectionPanel: standIn('selectionPanel', passing('selectionPanel', 'addMessage')),
    report: Object.defineProperty(report, 'places', { set: (places: unknown) => say('report', 'places', [places]) }),
    askWhere: (...args) => say('', 'askWhere', args), pushGameEvent: () => {},
  };
};
export const showBattle = (): void => {};
export const showSaved = (): void => {};
export const tellBattle = (): void => {};
