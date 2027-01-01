/** Before a battle: what the mentat says, who fights whom and where, what the player brings, what is new to build. */
import { HOUSE_NAMES, JUMP_POINT, type House } from '../../campaign/Arrakis';
import { SIDE_HOUSE_NAMES, type SideHouse } from '../../campaign/Battle';
import type { BattlePlan, CampaignView } from '../../campaign/CampaignGame';
import { secondTaskOf } from '../../campaign/goals/SecondTasks';
import { STORIES } from '../../campaign/goals/StoryGoals';
import type { StoryText } from '../../campaign/StoryTexts';
import type { CampaignStage, Sounds } from './CampaignStage';
import { battleground } from './MapScreen';
import { newNames, newToBuild, newUnits } from './NewUnits';
import { mentat } from './Portraits';
import type { Planet } from './Space';
import { el, HOUSE_TINT } from '../dom';
import { menuButton, sureButton } from '../menuScreen';
import { crest, picture, texture } from './theme';

export type BriefingAnswer = 'accept' | 'back' | 'give up' | 'menu';

export interface BriefingOptions {
  /** The player may think again. Otherwise this battle is the only way on, and the main menu the only way out */
  back: boolean;
  /** How often this mission of the story has been lost */
  defeats?: number;
  /** The level up to which the player knows the units */
  knownTech: number;
}

export function brief(stage: CampaignStage, view: CampaignView, plan: BattlePlan, options: BriefingOptions): Promise<BriefingAnswer> {
  return new Promise(resolve => {
    const { sounds } = stage;
    const { house } = view;
    const answer = (what: BriefingAnswer) => {
      sounds.silence();
      resolve(what);
    };
    const attacks = plan.attacker === house;
    const enemy = attacks ? plan.defender : plan.attacker;
    const start = plan.from === null ? null : view.territories[plan.from - 1].name;
    const line = plan.territory === null ? view.chapter === plan.title ? '' : view.chapter
      : attacks ? `Your attack from ${start}` : `Your territory: defend it. House ${HOUSE_NAMES[plan.attacker]} attacks from ${start}.`;

    const news = newToBuild(newUnits(house, options.knownTech, plan.tech, plan.newFriends), view.commanded, options.knownTech < plan.tech ? newNames(house, options.knownTech, plan.tech) : [], sounds);
    const story = el('div', 'story', [...plan.briefing.map(part => el('p', '', [part.text]))]);
    const words = el('div', 'words glass scroll',
      [el('div', 'head', [mentat(house), el('div', '', [el('h1', '', [plan.title]), line ? el('p', '', [line]) : null,
        options.defeats ? el('small', '', [`Lost ${options.defeats === 1 ? 'once' : `${options.defeats} times`}.`]) : null])]),
      story, facts(view, plan, enemy), news]);

    const buttons = el('div', 'bottom', stage.guest ? stage.guestRow(stage.guest) :
      [options.back ? menuButton('fe-btn', 'Back', () => answer('back')) : menuButton('fe-btn', 'Main menu', () => answer('menu')),
      options.defeats ? sureButton('fe-btn', 'Give up campaign', 'It ends here. Really?', () => answer('give up')) : null,
      menuButton('btn go', 'Accept', () => answer('accept'))]);

    const onMap = plan.territory !== null;
    const panel = el('section', 'talk', [lens(plan.attacker, plan.defender, onMap), words, buttons]);
    if (onMap) {
      stage.map.show(view);
      stage.map.mark({ target: plan.territory, from: plan.from, attacker: plan.attacker });
    }
    void stage.show(panel, {
      map: onMap ? { focus: battleground(plan.territory!, plan.from), lens: true } : null,
      planet: onMap ? 'Arrakis' : planetOf(view, enemy),
      escape: () => answer(options.back ? 'back' : 'menu'),
    });
    sounds.music('menu');
    speak(sounds, plan.briefing);
  });
}

/** The round window: the map in it, or a whole planet, and the signs of the two houses at its rim. */
export function lens(one: House | null, two: House | null, map: boolean): HTMLElement {
  return el('div', 'lens', [el('div', 'eye',
    [picture(texture('logoring'), 'runes'),
    map ? el('div', 'planet-slot far') : null,
    el('div', map ? 'map-slot' : 'planet-slot'),
    map ? el('i') : null,
    one && picture(crest(one), 'sign one', HOUSE_NAMES[one]),
    two && picture(crest(two), 'sign two', HOUSE_NAMES[two])])]);
}

function planetOf(view: CampaignView, enemy: House | null): Planet {
  const home: Record<House, Planet> = { AT: 'Caladan', OR: 'Draconis', HK: 'Giedi Prime' };
  if (view.phase === 11 || view.phase === 14 || view.phase === 15) return home[view.house];
  if (view.phase === 12 && enemy) return home[enemy];
  return 'Arrakis';
}

export function speak(sounds: Sounds, texts: readonly StoryText[]): void {
  sounds.silence();
  for (const { section, key } of texts) void sounds.speak(section, key);
}

export const friendSign = (friend: SideHouse): HTMLImageElement => picture(texture(`${friend === 'SA' ? 'IM' : friend}logo`));

function facts(view: CampaignView, plan: BattlePlan, enemy: House | null): HTMLElement | null {
  const rows: [string, Node][] = [];
  const armies = plan.armies.filter(a => a.committed).length;
  // Elsewhere the script hands out the troops and the money, and allies give nothing to build
  const isOwnBattle = plan.territory !== null || view.phase >= 12;
  const mine = [
    isOwnBattle ? el('span', '', [`${plan.money.toLocaleString('en')} solaris`]) : null,
    armies ? el('span', '', [`${armies} ${armies === 1 ? 'army' : 'armies'}`]) : null,
    ...(isOwnBattle ? [...view.friends, ...plan.newFriends] : []).map(friend => el('span', '', [friendSign(friend), SIDE_HOUSE_NAMES[friend]])),
  ].filter((part): part is HTMLSpanElement => !!part);
  if (mine.length) rows.push(['You bring', el('dd', '', [...mine])]);
  if (enemy) {
    const temper = plan.reports.find(r => r.section === 'AIDifficulty')?.text;
    const name = el('span', '', [`House ${HOUSE_NAMES[enemy]}`]);
    name.style.color = HOUSE_TINT[enemy];
    rows.push(['Enemy', el('dd', '', [name, temper ? el('span', '', [temper]) : null])]);
  }
  if (plan.territory !== null && plan.defender) {
    // The original's "Difficulty: n%" grows with the strength of the attacker
    const share = Math.max(6, Math.min(94, plan.percent));
    const [left, right] = [el('i'), el('i')];
    Object.assign(left.style, { width: `${share}%`, background: HOUSE_TINT[plan.attacker] });
    Object.assign(right.style, { flex: '1', background: HOUSE_TINT[plan.defender] });
    const bar = el('div', 'odds', [left, right]);
    bar.title = `${HOUSE_NAMES[plan.attacker]} ${plan.percent}, ${HOUSE_NAMES[plan.defender]} ${100 - plan.percent}`;
    rows.push(['Strength', el('dd', '', [bar])]);
  }
  const story = plan.script ? STORIES[plan.script] : undefined;
  if (story) {
    const plain = (line: string): string => line.replace(/^(To win, |You lose )(.)/, (_, _start, first: string) => first.toUpperCase());
    rows.push(['To win', el('dd', '', [plain(story.win)])], ['You lose', el('dd', '', [plain(story.lose)])]);
  } else if (plan.territory !== null && enemy) rows.push(['To win', el('dd', '', [`Destroy all structures and the MCV of House ${HOUSE_NAMES[enemy]}.`])]);
  const task = plan.territory === null ? null : secondTaskOf(plan.script);
  if (task) rows.push(['Bonus', el('dd', '', [`${task.text}. You can win without it.`])]);
  if (plan.territory !== null && Object.values(JUMP_POINT).includes(plan.territory) && plan.attacker === view.house) {
    rows.push(['At stake', el('dd', '', 'A failed attack on a capital ends the campaign.')]);
  }
  return rows.length ? el('dl', '', [...rows.flatMap(([name, value]) => [el('dt', '', [name]), value])]) : null;
}
