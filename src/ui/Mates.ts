import './mates.css';
import type { GameContext } from '../core/GameContext';
import { addKeys, type Key } from '../input/Keys';
import type { Battle } from '../net/Battle';
import { showHalts } from './MatesHalt';
import { MatesList } from './MatesList';
import { MatesPointing } from './MatesPointing';
import { MatesTalk } from './MatesTalk';
import { mateOf, matesOf } from './MatesWho';
import { showMissionNotes, taskOf } from './MissionNotes';

/** What one sees of the others in a battle that several people fight, and does with them: who is there, why it waits, talking, pointing. */
export function meetOthers(ctx: GameContext, battle: Battle): void {
  document.body.classList.add('together');
  // Also who comes later in a campaign: all who ask this list see him
  const mates = matesOf(ctx, battle), nameOf = (id: number): string => mateOf(ctx, battle, id).name;
  const talk = new MatesTalk(ctx, battle, mates);
  // Only allies see where one points
  const pointing = battle.start.setup.battle || mates.some(({ relation }) => relation === 'friend') ? new MatesPointing(ctx, battle, mates.find(({ relation }) => relation === 'me')!) : null;
  const list = new MatesList(ctx, battle, mates, { write: () => talk.open(), point: pointing && (() => pointing.aim()) });
  talk.onUnread = lines => list.tellUnread(lines);
  showHalts(ctx, battle);
  // His browser tells his name a moment after him
  battle.onSeated.push(who => setTimeout(() => { if (!mates.some(({ id }) => id === who)) { mates.push(mateOf(ctx, battle, who)); list.add(mates[mates.length - 1]); } }, 1500));

  const hasChoice = mates.some(({ relation }) => relation === 'friend') && mates.some(({ relation }) => relation === 'enemy');
  const keys: Key[] = [
    { group: 'Together', on: 'enter', help: ['Enter', 'Write to the others, and read again what was said'], run: () => talk.open(false) },
    { group: 'Together', on: 'shift+enter', help: hasChoice ? ['Shift + Enter', 'Write to your allies'] : undefined, run: () => talk.open(true) },
    ...pointing ? [{ group: 'Together', on: 'o', help: ['O, then click', 'Show your allies a place; the middle button does it at once'], run: () => pointing.aim() } satisfies Key] : [],
  ];
  addKeys(keys, [['The colours at the top', 'Who is there; money to an ally'], ['The bubble', 'Write to the others, and read again what was said'], ...pointing ? [['The arrow, then tap', 'Show your allies a place'] as [string, string]] : []]);

  battle.onTold = (who, told) => {
    const mate = mateOf(ctx, battle, who);
    if (told.kind === 'words') talk.hear(mate, told.text, told.toAllies);
    else pointing?.hear(mate, told.x, told.z);
  };

  const say = (text: string, color: string): void => ctx.selectionPanel.addMessage(text, color);
  let followedAt = -Infinity;
  battle.onNews = ({ kind, who }) => {
    if (kind === 'left') say(`${nameOf(who)} has left`, 'var(--warn)');
    // Once a minute is enough: two friends read "set right x55" and thought that something was badly broken
    if (kind !== 'differed' || who !== battle.me || battle.leads || performance.now() - followedAt < 60_000) return;
    followedAt = performance.now();
    say(`Your battle follows ${nameOf(battle.leader)}'s again`, 'var(--sand)');
  };
  // A friend was perhaps still in a film when the owner of the campaign had read the briefing and accepted
  const mission = battle.start.setup.battle, [task] = mission && !ctx.campaign?.isOwn ? taskOf(ctx, mission) : [];
  if (mission && task) ctx.selectionPanel.feed.tell({ text: task, weight: 'news', go: () => showMissionNotes(ctx, mission) });
  let speed = battle.speed;
  setInterval(() => {
    if (battle.speed === speed) return;
    speed = battle.speed;
    say(`Speed for all: ${speed === 1 ? 'normal' : `x${speed}`}`, 'var(--sand)');
  }, 250);
}
