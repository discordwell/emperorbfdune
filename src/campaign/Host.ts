/**
 * The owner of a campaign and the friends who play it with him. The campaign stays in his browser and goes on whether
 * somebody is there or not; the room only hears how it stands. The same room stays from battle to battle, and as long as
 * the campaign lasts: his browser remembers its code.
 */
import type { BattleSetup } from '../core/Session';
import type { Begun } from '../net/Room';
import { campaignCode } from '../net/campaignRoom';
import { goToDuel, newCode } from '../net/enterRoom';
import { keyIn, Room } from '../net/Room';
import type { CampaignStage } from '../ui/campaign/CampaignStage';
import { askWhileJoining } from '../ui/campaign/ChoiceScreens';
import { Company } from '../ui/campaign/Company';
import { finishCampaignBattle, keptProgress, type Look, type Progress } from './CampaignFlow';
import type { BattleResult } from './Battle';

/** `key`: who the owner is in that room. Another window of his browser is a guest. `battle`: the one in which the campaign is now, there. */
interface Kept { code: string; key: string; battle: string | null }

const KEPT = 'ebfd_campaign_room';
/** ms for which an accepted battle waits for the room before the owner begins it alone */
const PATIENCE = 8000;
/** ms in which the others hear where he goes */
const FAREWELL = 1000;

function kept(): Kept | null {
  try { return JSON.parse(localStorage.getItem(KEPT) ?? 'null') as Kept | null; } catch { return null; }
}
const keep = (next: Kept | null): void => { if (next) localStorage.setItem(KEPT, JSON.stringify(next)); else localStorage.removeItem(KEPT); };

/** After entering it: am I the one whose campaign is played there? */
function isOwnRoom(code: string): boolean {
  const own = kept();
  return own?.code === code && own.key === keyIn(code);
}

/** Before entering it, for a page that is opened with the link: a window that was in this room as somebody else is not he. */
export const mayBeHost = (code: string): boolean => kept()?.code === code && keptProgress() !== null && [null, kept()!.key].includes(keyIn(code));

/** Of the campaign in this browser, and fought in this window */
export function isOwnBattle(battle: string): boolean {
  const own = kept();
  return own?.battle === battle && own.key === keyIn(own.code);
}

/** Once: the battle that the campaign was in has this result. */
export function finishOwnBattle(battle: string, result: BattleResult): void {
  if (!isOwnBattle(battle)) return;
  forgetBattle();
  if (keptProgress()?.plan) finishCampaignBattle(result);
}

/** The campaign goes on without the battle that it was in there: what the others still do in it does not count. */
export function forgetBattle(): void {
  const own = kept();
  if (own) keep({ ...own, battle: null });
}

/** With the campaign its room ends. */
export const forgetRoom = (): void => keep(null);

export class Host {
  private room: Room | null = null;
  private now: { progress: Progress; look: Look; stamp: number } | null = null;
  private stamp = Date.now();
  private readonly company: Company;

  constructor(private readonly stage: CampaignStage) {
    this.company = new Company(stage, { open: () => this.open(kept()?.code ?? campaignCode(newCode())), close: () => this.close(), duel: () => this.duel() });
  }

  /** Back into the room that the campaign has, if it has one. The battle that is still fought there, or was when he left. */
  async goOn(): Promise<Begun | null> {
    const own = kept();
    if (!own) return null;
    const isJoined = this.open(own.code).then(room => room.entered.then(() => room));
    if (!own.battle) return null;
    const room = await Promise.race([isJoined, askWhileJoining(this.stage)]);
    if (!room) { forgetBattle(); this.leave(); return null; }
    const { begins, campaign } = room.state;
    if (begins === 0 && campaign?.fight?.id === own.battle) return room.begun;
    if (campaign?.result?.battle === own.battle) finishOwnBattle(own.battle, campaign.result.result);
    forgetBattle();
    return null;
  }

  private async open(code: string): Promise<Room> {
    const room = this.room = await Room.join(code, []);
    Object.assign(window, { room }); // for scripts (tools/together)
    if (kept()?.code !== code) keep({ code, key: room.key, battle: null });
    // A second window of this browser, after all
    if (!isOwnRoom(code)) { location.replace(room.link); return room; }
    room.isMine = battle => isOwnBattle(battle);
    history.replaceState(null, '', `/?room=${code}`);
    this.company.enter(room);
    room.onChange = () => { this.company.draw(); this.tell(); };
    void room.entered.then(() => this.tell());
    return room;
  }

  share(progress: Progress, look: Look): void {
    this.now = { progress, look, stamp: ++this.stamp };
    this.tell();
  }

  /** Until the room knows it: whoever leads there may have changed, or the room may have been empty. */
  private tell(): void {
    const { room, now } = this;
    if (!room?.isIn || !now) return;
    const { campaign, begins } = room.state;
    if (begins !== 0 && (campaign?.owner !== room.me || campaign.stamp !== now.stamp)) room.ask({ do: 'campaign', ...now });
  }

  /** The battle begins for all who are there. Null: without the room, for the owner alone. */
  async fight(setup: BattleSetup): Promise<Begun | null> {
    const { room } = this, progress = keptProgress();
    if (!room?.isIn || room.line !== 'open' || !progress) { this.leave(); return null; }
    const id = crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
    keep({ ...kept()!, battle: id });
    this.share(progress, { plan: null, isBriefing: true });
    room.ask({ do: 'fight', id, setup });
    const begun = await Promise.race([room.begun, new Promise<null>(done => setTimeout(() => done(null), PATIENCE))]);
    if (!begun) this.leave();
    return begun;
  }

  /** The friends read that he is away. He comes back into the same room when he goes on with the campaign. */
  leave(): void {
    if (!this.room) return;
    this.room.onChange = null;
    this.room.leave();
    this.room = null;
    history.replaceState(null, '', '/');
  }

  /** All who are there go into another room and fight each other. The campaign waits. */
  private duel(): void {
    const { room, now } = this;
    if (!room?.isIn || !now) return;
    const code = newCode();
    this.share(now.progress, { ...now.look, duel: code });
    setTimeout(() => { room.leave(); goToDuel(code, room.code); }, FAREWELL);
  }

  /** He plays alone again, and the link leads nowhere any more. */
  private close(): void {
    const { room } = this;
    forgetRoom();
    this.room = null;
    if (room) { room.onChange = null; room.leave(true); }
    history.replaceState(null, '', '/');
  }

  /** The campaign is over: the others may look at its end as long as they like. */
  end(): void {
    forgetRoom();
    this.leave();
  }
}
