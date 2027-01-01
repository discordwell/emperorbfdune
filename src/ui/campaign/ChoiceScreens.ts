/** Questions to the player outside the map: which brother, once more, and the end. */
import { HOUSE_NAMES } from '../../campaign/Arrakis';
import type { CampaignBattle, BattleResult } from '../../campaign/Battle';
import type { BattlePlan, CampaignView, DefeatReason } from '../../campaign/CampaignGame';
import { secondTaskOf } from '../../campaign/goals/SecondTasks';
import { lens } from './BriefingScreen';
import type { CampaignStage, Guest } from './CampaignStage';
import { brother } from './Portraits';
import { el } from '../dom';
import { menuButton } from '../menuScreen';

export function askBaron(stage: CampaignStage): Promise<'gunseng' | 'copec'> {
  return new Promise(resolve => {
    const side = (who: 'gunseng' | 'copec', name: string, line: string) => menuButton('', [brother(who), el('b', '', name), line], () => resolve(who));
    const { guest } = stage, brothers = el('div', 'brothers', [side('gunseng', 'Gunseng', 'Attack the palace of Copec.'), side('copec', 'Copec', 'Hold the palace against Gunseng.')]);
    brothers.inert = guest !== null;
    stage.sounds.music('menu');
    void stage.show(el('section', 'ask', [
      el('div', 'planet-slot low'), el('h1', '', 'Choose a side'),
      brothers, guest && el('div', 'row', stage.guestRow(guest)),
    ]), { map: null, planet: 'Giedi Prime' });
  });
}

/** The last answer is the one that lies nearest. */
function question(stage: CampaignStage, heading: string, line: string, answers: [label: string, answer: () => void][]): void {
  const buttons = stage.guest ? stage.guestRow(stage.guest) : answers.map(([label, answer], i) => menuButton(i < answers.length - 1 ? 'fe-btn' : 'btn go', label, answer));
  void stage.show(el('section', 'ask', [
    el('div', 'planet-slot'), el('div', 'glass', [el('h1', '', [heading]), el('p', '', [line]), el('div', 'row', buttons)]),
  ]), { map: null, planet: 'Arrakis' });
}

/** What a guest sees while there is nothing else to see */
export function showWaiting(stage: CampaignStage, guest: Guest, way: HTMLButtonElement | null = null): void {
  const [leave, line] = stage.guestRow(guest);
  void stage.show(el('section', 'ask', [el('div', 'planet-slot'), el('div', 'glass', [line, el('div', 'row', [leave, way])])]), { map: null, planet: 'Arrakis' });
}

/** The battle may still go on there. Comes back only when the player does not want to wait for the room. */
export function askWhileJoining(stage: CampaignStage): Promise<null> {
  return new Promise(resolve => question(stage, 'Joining the room', 'Your battle may still go on there.', [['Go on alone', () => resolve(null)]]));
}

/** After a defeat, or a retreat, that may be fought again. */
export function askReplay(stage: CampaignStage, plan: BattlePlan, retreated: boolean): Promise<boolean> {
  const [heading, line, accept] = retreated
    ? ['Retreat', `Your troops got away from ${plan.title} and are a reserve force now. Go on with them, or fight the battle again?`, 'Go on']
    : ['Defeat', `The battle for ${plan.title} is lost. Fight it again?`, 'Accept defeat'];
  return new Promise(resolve => question(stage, heading, line, [[accept, () => resolve(false)], ['Fight again', () => resolve(true)]]));
}

const REASON: Record<DefeatReason, (view: CampaignView) => string> = {
  battles: view => `${view.lostBattles} defeats in this chapter.`,
  'last-line': () => 'The last line before your capital has fallen.',
  capital: () => 'The attack on the enemy capital has failed.',
  'given-up': () => 'You gave up.',
};

/** The end, with the planet as the player leaves it. */
export function showEnd(stage: CampaignStage, view: CampaignView, lost: DefeatReason | null): Promise<void> {
  const land = view.territories.filter(t => t.owner === view.house).length;
  return new Promise(resolve => {
    stage.sounds.music('score');
    stage.map.show(view);
    stage.map.mark({});
    void stage.show(el('section', 'talk', [
      lens(view.house, null, true),
      el('div', 'words glass', [
        el('h1', `verdict ${lost ? 'lost' : 'won'}`, lost ? 'Campaign lost' : 'Campaign won'),
        lost && el('p', '', REASON[lost](view)), el('p', '', `House ${HOUSE_NAMES[view.house]} holds ${land} of 33 territories.`),
      ]),
      el('div', 'bottom', [menuButton('btn go', 'Main menu', resolve)]),
    ]), { map: { lens: true }, planet: 'Arrakis' });
  });
}

/** Stands in for the battlefield: `?fakebattle=1`. */
export function askFakeBattle(stage: CampaignStage, battle: CampaignBattle): Promise<BattleResult> {
  return new Promise(resolve => {
    const over = (won: boolean, objectiveMet: boolean, retreated = false) => () => resolve({
      won, objectiveMet, retreated, minutes: 14, task: secondTaskOf(battle.script)?.text,
      buildings: won ? ['ConYard', 'SmWindtrap', 'Barracks', 'Refinery', 'Factory'].map((type, i) => ({ type: `${battle.player.house}${type}`, x: 20 + i * 5, z: 20, turns: 0 })) : [],
      score: { unitsKilled: won ? 48 : 21, unitsLost: won ? 34 : 40, buildingsKilled: won ? 9 : 2, buildingsLost: won ? 2 : 6, spiceHarvested: 7400, built: 52 },
    });
    question(stage, `${battle.mapId}: won or lost?`, battle.script ?? 'No script', [
      ...(battle.player.canRetreat ? [['Retreat', over(false, false, true)] as [string, () => void]] : []),
      ['Lost', over(false, false)], ['Lost, objective met', over(false, true)], ['Won, objective missed', over(true, false)], ['Won', over(true, true)],
    ]);
  });
}
