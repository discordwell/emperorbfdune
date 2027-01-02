/**
 * Who has opened the link of a friend's campaign. He sees what the owner sees, made from the same data by the same screens,
 * and fights every battle with him. His own campaign, if he has one, is never touched: nothing here writes anything down.
 */
import type { AudioManager } from '../audio/AudioManager';
import { whatDiffers } from '../net/campaignRoom';
import { goToDuel } from '../net/enterRoom';
import { Room, type Begun } from '../net/Room';
import type { RoomCampaign } from '../net/RoomState';
import { thisGame } from '../net/sameGame';
import { shownName } from '../net/roomRules';
import { playFilms } from '../ui/FilmPlayer';
import { brief } from '../ui/campaign/BriefingScreen';
import { CampaignStage, type Guest, type Sounds } from '../ui/campaign/CampaignStage';
import { askBaron, askReplay, showEnd, showWaiting } from '../ui/campaign/ChoiceScreens';
import { Company } from '../ui/campaign/Company';
import { askDefence, playerTurn, showEnemyBattle } from '../ui/campaign/MapScreen';
import { showResults } from '../ui/campaign/ResultsScreen';
import { el, setText } from '../ui/dom';
import { menuButton } from '../ui/menuScreen';
import { withResult, type Progress } from './CampaignFlow';
import { CampaignGame, type BattlePlan, type CampaignStep } from './CampaignGame';

/** What he sees now: another `key` is another screen. */
interface Scene { key: string; says: string; show: () => unknown }

/** Until the next battle begins, or null when he has left. */
export async function visitCampaign(audio: AudioManager, code: string, sounds: Sounds): Promise<Begun | null> {
  const [stage, room] = await Promise.all([CampaignStage.open(sounds), Room.join(code, []), audio.loadTables()]);
  Object.assign(window, { room }); // for scripts (tools/together)
  const visit = new Visit(stage, room, audio);
  try {
    const begun = await Promise.race([room.begun, visit.left]);
    if (!begun) room.leave(true);
    return begun;
  } finally { visit.end(); }
}

class Visit {
  readonly left: Promise<null>;
  private readonly guest: Guest;
  private readonly company: Company;
  private shown = '';
  private drawn = '';
  /** Films that the owner has come to, and those that are seen now */
  private films: string[] = [];
  private seen = '';
  /** Where the owner was when I last looked, if he has led us out of the campaign; undefined before the first look */
  private duel: string | null | undefined;
  /** A film or a battle of the enemies runs to its end before the next screen. */
  private isBusy = false;
  private readonly over = new AbortController();

  constructor(private readonly stage: CampaignStage, private readonly room: Room, private readonly audio: AudioManager) {
    let leave!: () => void;
    this.left = new Promise(resolve => { leave = () => resolve(null); });
    this.guest = stage.guest = { host: '', line: el('h2', 'guest-line'), isSame: false, leave };
    this.company = new Company(stage);
    this.company.enter(room);
    room.onChange = () => { this.company.draw(); this.hear(); };
    this.hear();
  }

  end(): void {
    this.room.onChange = null;
    this.over.abort();
    this.stage.close();
  }

  private hear(): void {
    const { room } = this, step = room.isIn ? stepOf(room.state.campaign!)?.step : null;
    // They may be over for the owner before I have looked up
    const key = step?.kind === 'films' ? step.films.join() : '';
    if (step?.kind === 'films' && key !== this.seen) this.films.push(...step.films);
    this.seen = key;
    const duel = room.isIn ? room.state.campaign!.look.duel ?? null : this.duel, isNew = this.duel !== undefined && duel !== this.duel;
    this.duel = duel;
    // Who comes back from there alone is not sent away again
    if (duel && isNew) this.follow(duel); else void this.draw();
  }

  private follow(duel: string): void {
    this.room.leave();
    goToDuel(duel, this.room.code);
  }

  private async draw(): Promise<void> {
    if (this.isBusy || this.over.signal.aborted) return;
    if (this.films.length) {
      await this.watch(async () => {
        this.stage.sounds.silence();
        this.stage.hide(true);
        await playFilms(this.films.splice(0), this.over.signal);
        if (!this.over.signal.aborted) this.stage.hide(false);
      });
      return;
    }
    const scene = this.sceneNow(), { guest, stage } = this;
    setText(guest.line, scene.says);
    if (scene.key === this.drawn) return;
    const [kind] = scene.key.split('\n');
    guest.isSame = kind === this.shown;
    if (!guest.isSame) stage.sounds.silence();
    this.shown = kind;
    this.drawn = scene.key;
    await scene.show();
  }

  private async watch(run: () => Promise<unknown>): Promise<void> {
    this.isBusy = true;
    try { await run(); } finally { this.isBusy = false; }
    this.drawn = '';
    void this.draw();
  }

  private sceneNow(): Scene {
    const { room, stage, guest } = this;
    const waiting = (says: string): Scene => ({ key: 'waiting', says, show: () => showWaiting(stage, guest) });
    if (room.isFull) return waiting('The room is full');
    if (!room.isIn) return waiting('Joining the campaign');
    const { people, campaign, begins } = room.state, owner = people.find(({ id }) => id === campaign!.owner);
    if (owner) guest.host = shownName(room.state, owner.id);
    const { host } = guest, differs = whatDiffers(room.state, room.me, thisGame());
    if (differs) return this.differs(differs, owner!.game!.built > thisGame().built);
    const { duel } = campaign!.look;
    if (duel) return { key: 'duel', says: `${host} is in another battle`, show: () => showWaiting(stage, guest, menuButton('btn go', 'Go there', () => this.follow(duel))) };
    if (!campaign!.progress) return waiting(host ? `${host} is away` : 'Waiting for the one whose campaign it is');
    const now = stepOf(campaign!);
    if (!now) return waiting(`Waiting for ${host}`);
    const { game, step, plan, isBriefing, knownTech, enemy, lost } = now, view = game.view(), rules = JSON.stringify(campaign!.look) + JSON.stringify(campaign!.progress.rules);
    this.audio.setPlayerFaction(view.house);
    const isOver = step.kind === 'won' || step.kind === 'lost';
    const says = (text: string): string => isOver ? '' : !owner ? `${host} plays on alone` : !owner.isHere ? `${host} is away` : begins === 0 ? `${host} is in the battle` : text;
    if (lost) return { key: `again\n${rules}`, says: says(`${host} decides`), show: () => askReplay(stage, lost.plan, lost.retreated) };
    const consult = (battle: BattlePlan, defeats = 0): Scene => ({
      key: `briefing ${battle.title}\n${rules}`, says: says(`You both lead the same army. The battle begins when ${host} accepts`), show: () => brief(stage, view, battle, { back: true, defeats, knownTech }),
    });
    switch (step.kind) {
      case 'films': return waiting(says(`${host} watches a film`));
      case 'choose-baron': return { key: 'baron', says: says(`${host} chooses a side`), show: () => askBaron(stage) };
      case 'mission': return consult(step.plan, step.defeats);
      case 'player-turn':
        if (plan && isBriefing) return consult(plan);
        return { key: `map\n${rules}`, says: says(plan ? `${host} plans this attack` : `${host} chooses the next battle`), show: () => playerTurn(stage, game, plan) };
      case 'defence':
        if (isBriefing) return consult(step.plan);
        return { key: `defence ${step.plan.title}\n${rules}`, says: says(`${host} decides: defend or give up`), show: () => askDefence(stage, game, step.plan) };
      case 'enemy-battle':
        return { key: `enemies\n${rules}`, says: '', show: () => this.watch(async () => { if (await showEnemyBattle(stage, game, step) === 'menu') guest.leave(); }) };
      case 'debriefing':
        return { key: `results\n${rules}`, says: says(`${host} reads the results`), show: () => showResults(stage, view, step.debriefing, enemy) };
      case 'won':
      case 'lost': return { key: 'end', says: '', show: () => showEnd(stage, view, step.kind === 'lost' ? step.reason : null).then(guest.leave) };
    }
  }

  /** He could not fight this battle: it would be another one on his machine. */
  private differs(what: 'program' | 'files', isMineOld: boolean): Scene {
    const { guest, stage, room } = this, { host } = guest;
    const says = what === 'files' ? `You and ${host} have different game files` : isMineOld ? 'There is a new version of the game' : `${host} must load the page again: there is a new version`;
    return { key: `differs ${what}`, says, show: () => {
      showWaiting(stage, guest, menuButton('btn go', 'Load the page again', () => location.reload()));
      room.onChange = null;
      room.leave();
    } };
  }
}

interface Now extends Pick<Progress, 'knownTech' | 'enemy'> {
  game: CampaignGame;
  step: CampaignStep;
  plan: BattlePlan | null;
  isBriefing: boolean;
  /** This battle is lost, and may be fought again. */
  lost: { plan: BattlePlan; retreated: boolean } | null;
}

/** What the owner has before him. After a battle also before he is back from it. Null for what this program cannot read. */
function stepOf({ progress, look, result }: RoomCampaign): Now | null {
  if (!progress) return null;
  try {
    const [game, { lost, plan: fought, knownTech, enemy }] = result && progress.plan ? withResult(progress, result.result) : [CampaignGame.load(progress.rules), progress];
    const step = game.step(), target = step.kind === 'player-turn' && !lost ? look.plan : null;
    const plan = target && target.held.reduce((before, army) => game.commitArmy(before, army, false), game.planAttack(target.territory, target.from));
    return { game, step, plan, isBriefing: look.isBriefing && !result, knownTech, enemy, lost: lost && fought && { plan: fought, retreated: lost.retreated } };
  } catch (error) {
    console.error('The campaign of the other cannot be shown:', error);
    return null;
  }
}
