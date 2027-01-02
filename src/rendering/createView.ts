/** The picture of a battle: it reads the rules and never changes them. */
import { later } from '../utils/Later';
import { worldToTile } from '../utils/MathUtils';
import type { GameContext } from '../core/GameContext';
import { PLAYER, WATCHES } from '../core/Me';
import { Pictures } from '../ui/Pictures';
import { Effects } from './Effects';
import { EffectsManager } from './EffectsManager';
import { FogOfWar } from './FogOfWar';
import { MinimapRenderer } from './MinimapRenderer';
import { PIPRenderer } from './PIPRenderer';
import { Remembered } from './Remembered';
import { setSideColors } from './SideColors';
import { UnitRenderer } from './UnitRenderer';
import { refillModels } from './original/OriginalModel';
import { setLargeSource } from './original/Larger';
import { findLargerPictures } from './original/largerSources';
import { refillShelves } from './original/Shelf';

export interface View {
  effects: Effects;
  effectsManager: EffectsManager;
  unitRenderer: UnitRenderer;
  minimapRenderer: MinimapRenderer;
  fogOfWar: FogOfWar;
  /** Enemy buildings as they were last seen */
  remembered: Remembered;
  pipRenderer: PIPRenderer;
  /** The painted pictures of units and buildings */
  pictures: Pictures;
}

export function createView(ctx: GameContext): View {
  const { scene, terrain, audioManager, gameRules, artMap, typeRegistry, combatSystem, house, sides } = ctx;
  scene.setGround((x, z) => terrain.getHeightAt(x, z));
  setSideColors(sides.map(({ prefix }) => prefix), ctx.sideColours, sides.map(({ colour }) => colour));

  // Nobody waits for them, least of all the first picture
  later(() => void findLargerPictures().then(setLargeSource));

  const effects = new Effects(scene, artMap);
  effects.onSound = (name, x, z) => audioManager.playSoundAt(name, x, z);
  // What the page has handed over to the graphics card is read again when that has lost it
  scene.canvas.addEventListener('webglcontextrestored', () => void Promise.all([terrain.refill(), refillModels(), refillShelves(), effects.sprites.refill(), effectsManager.refill()]));

  const fogOfWar = new FogOfWar(terrain, combatSystem.sight, PLAYER);
  fogOfWar.keepsSight = ctx.setup.battle !== null;
  // Who only watches sees everything
  if (WATCHES || house.gameMode === 'observer') fogOfWar.setEnabled(false);
  const remembered = new Remembered(fogOfWar, gameRules, typeRegistry.buildingTypeNames, PLAYER);
  const unitRenderer = new UnitRenderer(ctx, effects, fogOfWar, remembered);
  const effectsManager = new EffectsManager(ctx, effects, unitRenderer, fogOfWar);
  const minimapRenderer = new MinimapRenderer(ctx, unitRenderer, fogOfWar, remembered);
  const pipRenderer = new PIPRenderer((x, z) => scene.panTo(x, z));
  pipRenderer.setShroud((x, z) => { const { tx, tz } = worldToTile(x, z); return fogOfWar.isTileExplored(tx, tz); });
  scene.setPIPRenderer(pipRenderer);

  return { effects, effectsManager, unitRenderer, minimapRenderer, fogOfWar, remembered, pipRenderer, pictures: new Pictures(artMap) };
}
