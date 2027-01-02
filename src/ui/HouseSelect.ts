import type { FrontEndScene } from './FrontEndScene';
import type { MenuStage } from './MenuStage';
import { HOUSES, HOUSE_IDS, type HouseId } from '../config/skirmish';
import type { BattleSize } from '../config/LargeBattle';
import { el, HOUSE_TINT, setHouseTint } from './dom';
import { menuButton, openPage } from './menuScreen';
import { emblem } from './emblem';

export type Difficulty = 'easy' | 'normal' | 'hard';
/** 'mission': one mission alone, or the lesson. Its end changes no campaign. */
export type GameMode = 'skirmish' | 'observer' | 'campaign' | 'mission';

export interface SkirmishOptions {
  startingCredits: number;
  unitCap: number;
  victoryCondition: 'annihilate' | 'conyard';
  /** 'usual' when left out */
  size?: BattleSize;
}

/** What a side has where several people fight; a battle of one person alone leaves it all out. */
export interface SharedSide {
  /** Led by this person and not by the computer: the name that the others read. */
  person?: string;
  /** Sides with the same number are allies. Left out: an enemy of all. */
  team?: number;
  /** Index into PALETTE of src/rendering/SideColors.ts; left out: the colour of the house. */
  colour?: number;
  /** Number of the starting place on the map, from 1. */
  startPlace?: number;
}

export interface OpponentConfig extends SharedSide {
  prefix: string;
  difficulty: Difficulty;
  /** Prefix of the allied sub-house, e.g. FR; chosen by the game when left out */
  subhouse?: string;
  /** How a computer player begins, see src/ai/Openings.ts; its own choice when left out */
  opening?: string;
}

/** Everything the game needs to know to begin. */
export interface HouseChoice extends SharedSide {
  id: string;
  name: string;
  prefix: string;
  enemyPrefix: string;
  enemyName: string;
  subhouse?: { prefix: string; name: string };
  difficulty: Difficulty;
  gameMode: GameMode;
  skirmishOptions?: SkirmishOptions;
  opponents?: OpponentConfig[];
}

/**
 * Names in the scene and the frames at which a house's planet comes forward and goes back.
 * The scene's makers mixed the planets' boxes up: Caladan hangs in "#hkbox".
 */
const IN_SCENE: Record<HouseId, { planet: string; name: string; open: number; close: number }> = {
  AT: { planet: '#hkbox', name: 'ATname', open: 300, close: 311 },
  HK: { planet: '#atbox', name: 'HKname', open: 400, close: 411 },
  OR: { planet: '#orbox', name: 'ORname', open: 350, close: 361 },
};
const RINGS = ['SmallTechRing', 'SmallTechRing07', 'Box03', 'SmallTechRing05AT', 'SmallTechRing03AT', 'SmallTechRing01HK', 'SmallTechRing04HK', 'SmallTechRing02OR', 'SmallTechRing06OR'];

/** The original's three planets. Gives the house, or null when the player goes back. */
export async function chooseHouse(stage: MenuStage): Promise<HouseId | null> {
  setHouseTint('');
  const scene = await stage.show('HouseSelect.XBF', 'near', prepare);
  return new Promise(resolve => {
    let chosen: HouseId | null = null;
    const planets = HOUSE_IDS.map(id => {
      const node = menuButton('planet', [el('i', 'planet-ball'), el('b', '', HOUSES[id].name)], () => choose(id));
      node.style.setProperty('--house', HOUSE_TINT[id]);
      node.dataset.house = id;
      return node;
    });
    const card = el('div', 'glass house-card');
    card.hidden = true;
    const back = menuButton('fe-btn corner-left', 'Back', () => goBack());
    const title = el('h1', 'title', 'Select your house');
    const page = openPage(el('div', `screen houses${scene ? '' : ' plain'}`, [title, ...planets, card, back]), () => goBack(), planets[0]);
    page.element.dataset.page = 'houses';

    const layout = (): void => {
      if (!scene) return;
      HOUSE_IDS.forEach((id, i) => {
        const planet = stage.place(scene.node(IN_SCENE[id].planet)!), name = stage.place(scene.node(IN_SCENE[id].name)!, -14);
        planets[i].style.left = `${planet.x}px`;
        planets[i].style.top = `${planet.y}px`;
        planets[i].style.setProperty('--name', `${name.y - planet.y}px`);
      });
    };
    stage.onLayout = layout;
    layout();
    // The signs of the houses fly in
    void scene?.play(500, 540);

    const choose = (id: HouseId): void => {
      chosen = id;
      setHouseTint(id);
      page.element.classList.add('chosen');
      const { name, planet, strengths } = HOUSES[id];
      card.replaceChildren(
        emblem(id, true),
        el('div', 'house-text', [
          el('h2', 'title', `House ${name}`), el('p', 'label', planet),
          el('ul', '', strengths.map(strength => el('li', '', strength))),
        ]),
        el('div', 'row', [menuButton('btn go', 'Play this house', () => void done(id)), menuButton('btn', 'Another', () => goBack())]),
      );
      card.hidden = false;
      card.querySelector<HTMLElement>('.go')!.focus();
      void scene?.play(IN_SCENE[id].open, IN_SCENE[id].open + 10);
    };
    const goBack = (): void => {
      if (!chosen) return void done(null);
      const id = chosen;
      chosen = null;
      setHouseTint('');
      card.hidden = true;
      page.element.classList.remove('chosen');
      planets[HOUSE_IDS.indexOf(id)].focus();
      void scene?.play(IN_SCENE[id].close, IN_SCENE[id].close + 10);
    };
    const done = async (id: HouseId | null): Promise<void> => {
      stage.onLayout = null;
      page.close();
      // The Guild's three Heighliners fold space
      if (id) await scene?.play(1000, 1024);
      resolve(id);
    };
  });
}

function prepare(scene: FrontEndScene): void {
  // The makers let a red sun rise for Caladan and a blue one for Giedi Prime
  scene.exchange('RedGlow', 'BlueGlow');
  scene.pose(1000);
  scene.show(false, 'back', 'back01', 'ATname', 'HKname', 'ORname', 'ATname01', 'HKname01', 'ORname01', 'ATlogo', 'HKlogo', 'ORlogo', 'OrTextbox');
  for (const ring of RINGS) scene.loop(ring, 500, 1000);
}
