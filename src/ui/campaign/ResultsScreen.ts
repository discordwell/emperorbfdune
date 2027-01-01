/** After a battle: won or lost, what the mentat says, what has changed, and the numbers. */
import type { House } from '../../campaign/Arrakis';
import { armyNews } from '../../campaign/armyNews';
import { SIDE_HOUSE_NAMES } from '../../campaign/Battle';
import { load } from '../../core/KeepBattle';
import type { CampaignView, Debriefing } from '../../campaign/CampaignGame';
import { battleground, PEOPLE } from './MapScreen';
import { friendSign, lens, speak } from './BriefingScreen';
import type { CampaignStage } from './CampaignStage';
import { newNames, newToBuild, newUnits } from './NewUnits';
import { mentat } from './Portraits';
import { el, HOUSE_TINT } from '../dom';
import { menuButton } from '../menuScreen';
import { showSaves } from '../SavePage';
import { wait } from './theme';

export function showResults(stage: CampaignStage, view: CampaignView, result: Debriefing, enemy: House | null): Promise<void> {
  return new Promise(resolve => {
    const { sounds, map } = stage;
    const { house } = view;
    const { score, minutes, retreated } = result.result;
    let over = false;
    const done = () => {
      over = true;
      sounds.silence();
      resolve();
    };

    const verdict = el('h1', `verdict ${result.won ? 'won' : 'lost'}`, [result.won ? 'Victory' : retreated ? 'Retreat' : 'Defeat']);
    const { task } = result.result;
    const goal = task && result.territory !== null ? el('span', `bonus ${result.objectiveMet ? 'met' : 'missed'}`, [`${result.objectiveMet ? 'Bonus done' : 'Bonus missed'}: ${task}`]) : null;

    const changes = el('ul');
    const change = (text: string, ...signs: Node[]) => changes.append(el('li', '', [...signs, el('span', '', [text])]));
    // They fought in this battle already, and the briefing showed what they bring
    for (const friend of result.newFriends) change(`The ${PEOPLE[friend]} stay your allies.`, friendSign(friend));
    for (const friend of result.lostFriends) change(`Ally lost: ${SIDE_HOUSE_NAMES[friend]}.`, friendSign(friend));
    for (const line of armyNews(result)) change(line);
    // A mission of the story is the only way on
    if (!result.won && result.territory === null) change('This mission comes again.');

    const news = newToBuild(newUnits(house, result.techBefore, result.techAfter), view.commanded, newNames(house, result.techBefore, result.techAfter), sounds);

    const words = el('div', 'words results glass scroll',
      [el('div', 'head', [result.texts.length ? mentat(house) : null, el('div', '', [verdict, el('h2', '', [result.title]), goal])]),
      el('div', 'told scroll', [
        result.result.why ? el('p', 'why', [result.result.why]) : null,
        el('div', 'story', [result.outcome ? el('p', '', [result.outcome.text]) : null, ...result.texts.map(text => el('p', '', [text.text]))]),
        changes.childElementCount ? changes : null, news,
      ]),
      numbers(house, enemy, score, minutes)]);

    const onMap = result.territory !== null;
    const panel = el('section', 'talk', [lens(house, enemy, onMap), words, el('div', 'bottom', stage.guest ? stage.guestRow(stage.guest) : [
      result.won || retreated ? null : menuButton('fe-btn', 'Load game', () => void showSaves({ onLoad: load, isAfterDefeat: true })), menuButton('btn go', 'Continue', done),
    ])]);
    if (onMap) {
      map.show(view);
      map.mark({});
    }
    const settled = stage.show(panel, {
      map: onMap ? { focus: battleground(result.territory!, null), lens: true } : null, planet: 'Arrakis', escape: done,
    });
    if (onMap) {
      // First as it was, then the battle's mark
      const now = view.territories[result.territory! - 1].owner;
      const before = result.captured && enemy ? enemy : result.lostTerritory ? house : now;
      map.battleBegins(result.territory!, before);
      void settled.then(() => wait(350)).then(() => {
        // Whoever is quick is on the next screen by now, and the map is its own
        if (over || !panel.isConnected) return;
        map.battle(result.territory!, now);
        map.mark({ target: result.territory });
      });
    }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      for (const bar of panel.querySelectorAll<HTMLElement>('.numbers i')) bar.style.width = bar.dataset.width!;
    }));
    sounds.music('score');
    speak(sounds, result.texts);
  });
}

function numbers(house: House, enemy: House | null, score: Debriefing['result']['score'], minutes: number): HTMLElement {
  const box = el('div', 'numbers');
  const pair = (one: string, mine: number, other: string, theirs: number) => {
    const most = Math.max(mine, theirs, 1);
    for (const [label, value, colour] of [[one, mine, HOUSE_TINT[house]], [other, theirs, enemy ? HOUSE_TINT[enemy] : '#b9a67d']] as const) {
      const bar = el('i');
      bar.style.background = `linear-gradient(90deg, transparent, ${colour})`;
      bar.dataset.width = `${(value / most) * 100}%`;
      box.append(el('span', '', [label]), el('span', '', [bar]), el('b', '', [String(value)]));
    }
  };
  pair('Your structures lost', score.buildingsLost, 'Enemy structures lost', score.buildingsKilled);
  pair('Your units lost', score.unitsLost, 'Enemy units lost', score.unitsKilled);
  const spice = Math.round(score.spiceHarvested);
  box.append(el('div', 'whole', [el('span', '', [`${Math.max(1, Math.round(minutes))} min`]), spice ? el('span', '', [`Earned ${spice.toLocaleString('en')} solaris`]) : null]));
  return box;
}

