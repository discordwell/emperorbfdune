/** The map of Arrakis: the player's turn, the enemies' turns, and an attack on the player. */
import { HOUSE_NAMES, LAST_LINE, neighbours, type House } from '../../campaign/Arrakis';
import { SIDE_HOUSE_NAMES, type SideHouse } from '../../campaign/Battle';
import type { Stance } from '../../campaign/MissionDeck';
import { mapSign, type MapSign } from './ArrakisMap';
import type { BattlePlan, CampaignRules, CampaignStep, CampaignView, TerritoryView } from '../../campaign/CampaignGame';
import { storyText } from '../../campaign/StoryTexts';
import type { CampaignStage, Guest } from './CampaignStage';
import { newNames } from './NewUnits';
import { el, HOUSE_TINT } from '../dom';
import { click, menuButton, tellMore } from '../menuScreen';
import { crest, picture, texture, wait } from './theme';

type EnemyBattle = Extract<CampaignStep, { kind: 'enemy-battle' }>;

/** Panels of the map screen. What stands in them changes, the panels stay. */
class WarPanels {
  readonly text = el('div', 'text');
  readonly actions = el('div', 'actions');
  private heading = el('h1');
  private line = el('p');
  private state = el('div', 'state');
  private seal = picture('');
  readonly element: HTMLElement;

  constructor(view: CampaignView, leave: () => void, private readonly guest: Guest | null = null) {
    this.element = el('section', 'war',
      [el('div', 'planet-slot'), el('div', 'map-slot'),
      el('header', 'commander glass', [el('div', 'seal', [picture(texture('logoring'), 'runes'), this.seal]), el('div', '', [this.heading, this.line, this.state])]),
      el('div', 'order glass', [this.text, this.actions]),
      guest ? menuButton('fe-btn menu', 'Leave', guest.leave) : menuButton('fe-btn menu', [el('span', '', 'Menu'), el('small', '', 'Saved by itself')], leave)]);
    tellMore(this.element);
    this.showState(view);
  }

  title(house: House, heading: string, line: string): void {
    if (!this.seal.src.endsWith(crest(house))) this.seal.src = crest(house);
    this.heading.textContent = heading;
    this.line.textContent = line;
  }

  say(heading: Node | string, ...lines: (Node | string | null)[]): void {
    this.text.replaceChildren(typeof heading === 'string' ? el('h2', '', [heading]) : heading,
      ...lines.filter(line => !!line).map(line => (typeof line === 'string' ? el('p', '', [line]) : line!)));
  }

  buttons(...buttons: HTMLButtonElement[]): void {
    this.actions.replaceChildren(...this.guest ? buttons.length ? [this.guest.line] : [] : buttons);
  }

  private showState(view: CampaignView): void {
    const allowed = view.lostBattlesAllowed;
    const pips = allowed === null ? null : el('span', 'pips', [...Array.from({ length: allowed }, (_, i) => el('i', i < view.lostBattles ? 'full' : '')), ` ${allowed} defeats end the campaign`]);
    this.state.replaceChildren(el('span', '', [view.chapter]), view.friends.length ? 'With you:' : '',
      ...view.friends.map(friend => el('span', '', [picture(texture(`${friend === 'SA' ? 'IM' : friend}logo`)), SIDE_HOUSE_NAMES[friend]])),
      ...(pips ? [pips] : []));
  }
}

/** The player moves his armies and chooses what to attack. Null: he goes to the menu. */
export function playerTurn(stage: CampaignStage, rules: CampaignRules, before: BattlePlan | null): Promise<BattlePlan | null> {
  return new Promise(resolve => {
    const { map, sounds, guest } = stage;
    const panels = new WarPanels(rules.view(), () => finish(null), guest);
    const { house } = rules.view();
    let plan: BattlePlan | null = null;
    let moving: { id: number; at: number; to: number[] } | null = null;

    const finish = (result: BattlePlan | null) => {
      map.onPick = map.onPoint = () => {};
      resolve(result);
    };
    const territory = (id: number): TerritoryView => rules.view().territories[id - 1];

    const chooseTarget = () => {
      plan = moving = null;
      const view = rules.view();
      const armies = view.territories.filter(t => t.army && rules.armyMoves(t.army.id).length > 1);
      map.show(view);
      map.mark({ open: view.territories.filter(t => t.attackable).map(t => t.id), extra: armies.map(t => t.id) });
      stage.onPlan(null);
      if (guest) panels.title(house, guest.host, `${HOUSE_NAMES[house]} commander`);
      else panels.title(house, `${HOUSE_NAMES[house]} commander`, storyText('ExtraFrontEnd', 'IssueOrders').text || 'Issue attack orders');
      panels.buttons();
      describe(null);
      void stage.turn({ map: {}, escape: undefined });
    };

    const describe = (id: number | null) => {
      if (plan || moving) return;
      if (id === null) {
        const armies = rules.view().territories.some(t => t.army);
        panels.say(guest?.line ?? 'Choose a territory to attack', armies && !guest ? 'Before that, armies can move by one territory.' : null, signs(rules.view()));
      } else {
        const view = rules.view(), here = view.territories[id - 1];
        panels.say(here.name, ...about(here, view.house), gives(here, view));
      }
    };

    const chooseArmy = (id: number) => {
      const army = territory(id).army!;
      const to = rules.armyMoves(army.id);
      moving = { id: army.id, at: id, to };
      map.mark({ open: to, moving: id });
      panels.title(house, `${HOUSE_NAMES[house]} commander`, 'Move your reserve forces');
      panels.say(territory(id).name, 'Where shall this army go?');
      panels.buttons(menuButton('fe-btn', 'Cancel', chooseTarget));
      void stage.turn({ escape: chooseTarget });
    };

    const aim = (next: BattlePlan) => {
      const first = !plan;
      plan = next;
      stage.onPlan(next);
      const target = next.territory!;
      map.setArmies(new Map(rules.view().territories.filter(t => t.army).map(t => {
        const joins = next.armies.find(a => a.id === t.army!.id)?.committed ?? false;
        return [t.id, joins ? 'joins' : 'held'];
      })));
      map.mark({ target, launch: next.launchFrom!, from: next.from, extra: next.armies.map(a => a.at) });
      panels.title(house, guest?.host ?? `${HOUSE_NAMES[house]} commander`, next.launchFrom!.length > 1 && !guest ? 'Choose where the attack starts' : `Attack from ${territory(next.from!).name}`);
      const enemies = neighbours(target).filter(t => territory(t).owner === next.defender).length;
      panels.say(next.title, ...about(territory(target), house),
        gives(territory(target), rules.view()),
        el('p', 'facts', [reports(next)]),
        el('p', 'facts', [`Reinforcements from ${count(next.launchFrom!.length, 'territory', 'territories')}, the enemy's from ${enemies}.${joining(next)}`]));
      if (first) {
        panels.buttons(menuButton('fe-btn', 'Cancel', chooseTarget), menuButton('btn go', 'Attack', attack));
        void stage.turn({ map: { focus: [target, ...next.launchFrom!] }, escape: chooseTarget });
      }
    };
    const attack = () => finish(plan);

    map.onPoint = describe;
    map.onPick = guest ? describe : id => {
      const here = territory(id);
      if (plan) {
        const army = plan.armies.find(a => a.at === id);
        const starts = plan.launchFrom!.includes(id);
        if (starts && plan.from !== id) aim(keepArmies(rules, rules.planAttack(plan.territory!, id), plan));
        else if (army && !army.bound) aim(rules.commitArmy(plan, army.id, !army.committed));
        else if (here.attackable && id !== plan.territory) aim(rules.planAttack(id));
        else return;
        click();
        if (here.attackable) void stage.turn({ map: { focus: [plan.territory!, ...plan.launchFrom!] } });
        return;
      }
      if (moving) {
        if (id !== moving.at && moving.to.includes(id)) {
          rules.moveArmy(moving.id, id);
          void sounds.speak('CampaignMap', 'RSMove');
        }
        chooseTarget();
      } else if (here.attackable) {
        aim(rules.planAttack(id));
      } else if (here.army && rules.armyMoves(here.army.id).length > 1) {
        chooseArmy(id);
      } else {
        return describe(id);
      }
      click();
    };

    sounds.music('map');
    void stage.show(panels.element, { map: {}, planet: 'Arrakis' });
    chooseTarget();
    if (before) aim(before);
  });
}

/** Another start, the same armies. */
function keepArmies(rules: CampaignRules, next: BattlePlan, old: BattlePlan): BattlePlan {
  return old.armies.filter(a => !a.committed).reduce((plan, army) => rules.commitArmy(plan, army.id, false), next);
}

const guardedBy = (id: number): House | undefined => (Object.keys(LAST_LINE) as House[]).find(house => LAST_LINE[house].includes(id));

/** What is known of a territory, the most important first, with the sign it has on the map. */
function about(territory: TerritoryView, player: House): HTMLElement[] {
  const { id, owner, jumpPointOf } = territory;
  const guarded = guardedBy(id);
  const lines: HTMLElement[] = [];
  const say = (text: string | undefined, sign?: MapSign) => { if (text) lines.push(el('p', '', [sign ? mapSign(sign) : null, text])); };
  if (jumpPointOf && owner === player) say(jumpPointOf === player ? 'Your capital on Arrakis.' : undefined);
  else if (jumpPointOf) say(`Win here to attack the homeworld of House ${HOUSE_NAMES[owner]}. A failed attack ends the campaign.`);
  if (territory.storm) say(territory.about?.text, 'storm');
  else if (owner !== player && !jumpPointOf) say([territory.about?.text.replace(/\.?$/, '.'), ...territory.people.map(standing)].join(' '));
  if (territory.army) say(`${storyText('ExtraFrontEnd', 'ReservesHere').text}.`, 'army');
  if (guarded === player) say('The last line before your capital. Losing it can end the campaign.', 'last-line');
  else if (guarded && owner !== player) say(`The way to the capital of House ${HOUSE_NAMES[guarded]}.`, 'last-line');
  return lines;
}

export const PEOPLE: Record<SideHouse, string> = { FR: 'Fremen', SA: 'Sardaukar', IX: 'Ixians', TL: 'Tleilaxu', GU: 'Guild' };
const STANDING: Record<Stance, string> = {
  friend: 'are on your side.', enemy: 'are your enemies.', neutral: 'are neither friends nor enemies yet.', divided: 'are divided: some are with you, some against you.',
};
/** The mission there makes them so, whatever their house has agreed with the player. */
const BUT_ALLIES: Record<Stance, string> = {
  friend: STANDING.friend, enemy: 'fight against you, although their house is your ally.', neutral: 'do not follow you yet, although their house is your ally.', divided: STANDING.divided,
};
const standing = ({ house, stance, isAlly }: TerritoryView['people'][number]): string => `The ${PEOPLE[house]} here ${(isAlly ? BUT_ALLIES : STANDING)[stance]}`;

/** What a territory is good for, or would be. */
function gives({ owner, buildings, attackable, jumpPointOf, friendsGained, friendsLost }: TerritoryView, view: CampaignView): HTMLElement | null {
  const lines: string[] = [];
  const names = (friends: SideHouse[]) => friends.map(friend => PEOPLE[friend]).join(' and the ');
  if (owner === view.house) {
    if (buildings) lines.push(`${count(buildings, 'building still stands', 'buildings still stand')} here: you defend with ${buildings === 1 ? 'it' : 'them'}.`);
    lines.push('This territory sends you reinforcements in battles next to it.');
  } else if (!jumpPointOf) {
    lines.push('Taking it brings you reinforcements in battles next to it.');
    const news = attackable ? newNames(view.house, view.tech, view.techAfterCapture) : [];
    if (news.length) lines.push(`You can then also build: ${news.join(', ')}.`);
  }
  if (attackable && friendsGained.length) lines.push(`Fighting here makes the ${names(friendsGained)} your allies.`);
  if (attackable && friendsLost.length) lines.push(`Fighting here costs you the ${names(friendsLost)} as allies.`);
  return lines.length ? el('p', 'facts', [lines.join(' ')]) : null;
}

/** What the signs mean that stand on the map now. */
function signs(view: CampaignView): HTMLElement {
  const { territories } = view;
  const present: [MapSign, string, boolean][] = [
    ['last-line', 'Last line before a capital', true],
    ['storm', 'Storm: closed', territories.some(t => t.storm)],
    ['army', 'Your army', territories.some(t => t.army)],
  ];
  return el('div', 'signs', present.filter(([, , there]) => there).map(([sign, meaning]) => el('span', '', [mapSign(sign), meaning])));
}

/** How the enemy fights, what stands there, what happened there. Whose it is shows on the map. */
function reports(plan: BattlePlan): string {
  const unknown = plan.reports.some(r => r.key === 'BaseUnknown');
  return plan.reports.filter(r => !r.key.endsWith('Occupied') && !(unknown && r.key === 'HistoryNew'))
    .map(r => `${r.section === 'AIDifficulty' ? `Enemy: ${r.text.toLowerCase()}` : r.text.replace(/\.$/, '')}.`).join(' ');
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function joining(plan: BattlePlan): string {
  const { armies } = plan;
  const n = armies.filter(a => a.committed).length;
  if (n === armies.length) return n ? ` ${count(n, 'army joins', 'armies join')} in.` : '';
  return ` ${n} of ${count(armies.length, 'army', 'armies')} ${n === 1 ? 'joins' : 'join'} in.`;
}

/** An enemy house attacks the other one. A click goes on. */
export async function showEnemyBattle(stage: CampaignStage, rules: CampaignRules, battle: EnemyBattle): Promise<'seen' | 'menu'> {
  const view = rules.view();
  const { map, sounds } = stage;
  let left = false;
  const panels = new WarPanels(view, () => { left = true; skip(); }, stage.guest);
  const name = view.territories[battle.territory - 1].name;
  let skip = () => {};
  const skipped = new Promise<void>(resolve => { skip = resolve; });
  panels.element.classList.add('touch');
  panels.element.onclick = event => { if (!(event.target as Element).closest('button')) skip(); };

  panels.title(battle.attacker, HOUSE_NAMES[battle.attacker], `Attack on ${name}`);
  panels.say(versus(battle.attacker, battle.defender));
  panels.actions.replaceChildren(menuButton('fe-btn', 'Skip', () => skip()));
  map.show(view);
  void stage.show(panels.element, { map: { focus: battleground(battle.territory, battle.from) }, planet: 'Arrakis', escape: skip });
  map.mark({ target: battle.territory, from: battle.from, attacker: battle.attacker });
  sounds.music('map');
  void sounds.speak('CampaignMap', `${battle.attacker}${battle.defender}Attack`);
  await Promise.race([wait(2300), skipped]);
  if (left) return 'menu';

  map.mark({});
  map.battle(battle.territory, battle.taken ? battle.attacker : battle.defender);
  panels.say(versus(battle.attacker, battle.defender), battle.taken
    ? `House ${HOUSE_NAMES[battle.attacker]} takes ${name}.` : `House ${HOUSE_NAMES[battle.defender]} holds ${name}.`);
  await Promise.race([wait(2100), skipped]);
  sounds.silence();
  return left ? 'menu' : 'seen';
}

/** An enemy attacks the player: he defends, or gives the territory up. Null: he goes to the menu. */
export function askDefence(stage: CampaignStage, rules: CampaignRules, first: BattlePlan): Promise<{ plan: BattlePlan } | 'give up' | null> {
  return new Promise(resolve => {
    const { map, sounds, guest } = stage;
    const view = rules.view();
    const target = first.territory!;
    let plan = first;
    let asked = true;
    const finish = (answer: { plan: BattlePlan } | 'give up' | null) => {
      map.onPick = map.onPoint = () => {};
      resolve(answer);
    };
    const panels = new WarPanels(view, () => finish(null), guest);
    panels.element.classList.add('attacked');
    const tell = () => {
      const enemies = neighbours(target).filter(t => view.territories[t - 1].owner === plan.attacker).length;
      const helpers = neighbours(target).filter(t => view.territories[t - 1].owner === view.house).length;
      panels.say(versus(plan.attacker, view.house, plan.reports.find(r => r.section === 'AIDifficulty')?.text), ...about(view.territories[target - 1], view.house),
        gives(view.territories[target - 1], view),
        el('p', 'facts', [`Reinforcements from ${count(helpers, 'territory', 'territories')}, the enemy's from ${enemies}.${joining(plan)}`]));
    };
    const ask = () => {
      asked = true;
      tell();
      panels.buttons(menuButton('fe-btn', 'Give up territory', sure), menuButton('btn go', 'Defend', () => finish({ plan })));
      void stage.turn({ escape: undefined });
      map.setArmies(new Map(view.territories.filter(t => t.army).map(t => [t.id, plan.armies.find(a => a.id === t.army!.id)?.committed ? 'joins' : 'held'])));
      map.mark({ target, from: plan.from, attacker: plan.attacker, extra: plan.armies.filter(a => !a.bound).map(a => a.at) });
    };
    // A look at the rest of the map, and back to the question
    const look = (id: number | null) => {
      if (!asked) return;
      const here = id === null || id === target ? null : view.territories[id - 1];
      if (here) panels.say(here.name, ...about(here, view.house), gives(here, view));
      else tell();
    };
    const sure = () => {
      asked = false;
      const last = LAST_LINE[view.house].includes(target);
      panels.say(`Give up ${plan.title}?`, `House ${HOUSE_NAMES[plan.attacker]} takes it without a battle. It counts as a defeat.`, last ? 'It is the last line before your capital.' : null);
      panels.buttons(menuButton('fe-btn', 'Back', ask), menuButton('btn go', 'Give it up', () => finish('give up')));
      void stage.turn({ escape: ask });
    };
    map.onPick = id => {
      const army = plan.armies.find(a => a.at === id);
      if (!army || army.bound || guest) return look(id);
      plan = rules.commitArmy(plan, army.id, !army.committed);
      stage.onPlan(null);
      click();
      ask();
    };
    map.onPoint = look;
    panels.title(plan.attacker, `House ${HOUSE_NAMES[plan.attacker]}`, `Attacks your territory ${plan.title}`);
    map.show(view);
    void stage.show(panels.element, { map: { focus: battleground(target, plan.from) }, planet: 'Arrakis' });
    sounds.music('map');
    if (!guest?.isSame) void sounds.speak('CampaignMap', `${plan.attacker}Attack`);
    ask();
  });
}

export function battleground(territory: number, from: number | null): number[] {
  return [territory, ...(from === null ? [] : [from]), ...neighbours(territory)];
}

export function versus(attacker: House, defender: House, temper?: string): HTMLElement {
  const side = (house: House, line?: string) => {
    const name = el('span', '', [HOUSE_NAMES[house], line ? el('small', '', [el('br'), line]) : null]);
    name.style.color = HOUSE_TINT[house];
    return [picture(crest(house)), name];
  };
  return el('div', 'versus', [...side(attacker, temper), el('small', '', 'against'), ...side(defender)]);
}
