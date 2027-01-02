/** What the player sees and presses: the side bar, the panel of the selection, the mouse, keys and fingers. */
import type { House } from '../campaign/Arrakis';
import type { GameContext } from '../core/GameContext';
import { Owner } from '../core/ECS';
import { PLAYER } from '../core/Me';
import { connectInput } from '../input/GameInputHandlers';
import { InputManager } from '../input/InputManager';
import { SelectionManager } from '../input/SelectionManager';
import { CommandManager } from '../input/CommandManager';
import { Picker } from '../input/Picker';
import { BuildingPlacement } from '../input/BuildingPlacement';
import { setupGameUI } from './GameUI';
import { SelectionPanel } from './SelectionPanel';
import { Sidebar } from './Sidebar';
import { watchGoals } from './GoalList';
import { watchLesson } from './LessonHint';
import { MissionReport } from './MissionReport';
import { watchMissionFilms } from './MissionFilm';
import { watchPlaces } from './PlaceMarks';
import { watchRetreat } from './RetreatBanner';
import { showSides } from './SideList';
import { ownSide } from './Sides';

/** What a battle of the campaign offers beside fighting it out */
export interface CampaignControls {
  /** False for a friend: what becomes of the campaign is not his to say. He only may leave. */
  readonly isOwn: boolean;
  /** Null while it is not possible */
  readonly retreat: (() => void) | null;
  giveUp(): void;
  backToMap(): void;
}

export interface Controls {
  input: InputManager;
  selectionManager: SelectionManager;
  commandManager: CommandManager;
  picker: Picker;
  buildingPlacement: BuildingPlacement;
  selectionPanel: SelectionPanel;
  sidebar: Sidebar;
  /** What the mentat says during a mission, and its clock */
  report: MissionReport;
  /** Null in a skirmish and in the lesson */
  campaign: CampaignControls | null;
  /** A special unit of the player needs to know where: the next click says it. */
  askWhere: (eids: number[], needs: 'place' | 'unit') => void;
  /** Something happened there that the player may want to jump to. */
  pushGameEvent: (x: number, z: number, type: string) => void;
}

export function createControls(ctx: GameContext): Controls {
  const { scene, unitRenderer, game, orders, audioManager } = ctx;
  // Whom a mission calls by a name of his own, a general or a ghola, must be led by hand: the whole army took him into the fight
  const goesWithArmy = (eid: number): boolean => ctx.commands.goesWithArmy(eid) && !ctx.missionScriptRunner?.getTooltipForEntity(eid), getWorld = () => game.getWorld();
  const picker = new Picker(scene, unitRenderer, goesWithArmy, eid => ctx.commands.isHauled(eid), getWorld, ctx.crates);
  const selectionManager = new SelectionManager(scene, picker, goesWithArmy, eid => ctx.combatSystem.getStance(eid) === 2, getWorld);
  const commandManager = new CommandManager(ctx, selectionManager, picker);
  const controls: Controls = {
    input: new InputManager(scene, picker), selectionManager, commandManager, picker,
    buildingPlacement: new BuildingPlacement(ctx), selectionPanel: new SelectionPanel(ctx), sidebar: new Sidebar(ctx),
    report: new MissionReport(ctx, key => audioManager.story.speak('MissionMessages', key), ownSide(ctx).prefix as House), campaign: null,
    askWhere: (eids, needs) => {
      // The rules ask for the units of everybody, and two people may lead this side
      if (Owner.playerId[eids[0]] === PLAYER && !orders.isOfOther) commandManager.aim({
        label: needs === 'place' ? 'Teleport: choose where to' : 'Copy: choose the unit', cursor: needs === 'place' ? 'teleport' : 'aim',
        act: at => orders.give({ type: 'use', eids, ...at, target: needs === 'unit' ? commandManager.unitNear(at) : undefined }),
      });
    },
    pushGameEvent: () => {},
  };
  // From here on all of them are there, and may ask each other
  Object.assign(ctx, controls);
  ctx.pushGameEvent = controls.pushGameEvent = connectInput(ctx, openMenu => setupGameUI(ctx, openMenu));
  if (ctx.mission) {
    watchMissionFilms(ctx);
    watchRetreat(ctx);
    watchGoals(ctx);
    watchLesson(ctx);
  }
  watchPlaces(ctx);
  if (ctx.house.gameMode === 'observer') showSides(ctx);
  return controls;
}
