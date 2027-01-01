/** The way into the campaign from the main menu, and from the campaign to the battlefield and back. */
import type { AudioManager } from '../audio/AudioManager';
import type { GameContext } from '../core/GameContext';
import { letGo } from '../core/KeepBattle';
import type { BattleSetup } from '../core/Session';
import type { Battle } from '../net/Battle';
import type { Begun } from '../net/Room';
import { PLAYER } from '../simulation/Diplomacy';
import { CampaignStage, type Sounds } from '../ui/campaign/CampaignStage';
import { askFakeBattle } from '../ui/campaign/ChoiceScreens';
import type { CampaignControls } from '../ui/createControls';
import { showMissionOver } from '../ui/MissionOver';
import type { BattleResult } from './Battle';
import { campaignGoesOn, finishCampaignBattle, playCampaign, returnToCampaign, savedCampaign } from './CampaignFlow';
import { campaignSetup } from './CampaignSetup';
import { visitCampaign } from './Guest';
import { forgetBattle, finishOwnBattle, Host, isOwnBattle, mayBeHost } from './Host';

/** A battle for the player alone, or one that has begun for all who play the campaign with him */
export type CampaignChoice = BattleSetup | { begun: Begun };

/** Plays the saved campaign up to the next battle on the battlefield. Null: the player wants the main menu. */
export async function runCampaign(audio: AudioManager): Promise<CampaignChoice | null> {
  const campaign = savedCampaign(), isFake = new URLSearchParams(location.search).has('fakebattle');
  if (!campaign) return null;
  audio.setPlayerFaction(campaign.house);
  const [stage] = await Promise.all([CampaignStage.open(campaignSounds(audio)), audio.loadTables()]);
  const host = new Host(stage);
  try {
    const running = await host.goOn();
    if (running) return { begun: running };
    for (;;) {
      const battle = await playCampaign(stage, (progress, look) => host.share(progress, look));
      if (!battle) {
        if (savedCampaign()) host.leave(); else host.end();
        return null;
      }
      if (isFake) { finishCampaignBattle(await askFakeBattle(stage, battle)); continue; }
      const setup = campaignSetup(battle, campaign.difficulty, Date.now() >>> 0), begun = await host.fight(setup);
      return begun ? { begun } : setup;
    }
  } finally {
    stage.close();
  }
}

/** After a battle of the campaign the page passes the main menu over. Null when it comes from somewhere else. */
export async function nextCampaignBattle(audio: AudioManager): Promise<CampaignChoice | null> {
  return campaignGoesOn() ? runCampaign(audio) : null;
}

/** From the link of a campaign: into one's own, or into that of a friend. Null: to the main menu. */
export async function campaignOfRoom(audio: AudioManager, code: string): Promise<CampaignChoice | null> {
  if (mayBeHost(code)) return runCampaign(audio);
  const begun = await visitCampaign(audio, code, campaignSounds(audio));
  if (!begun) history.replaceState(null, '', '/');
  return begun && { begun };
}

/** The page goes on with the results. A battle that belonged to no campaign ends where it was fought. */
export function endCampaignBattle(ctx: GameContext, result: BattleResult): void {
  if (ctx.setup.house.gameMode !== 'campaign') return showMissionOver(ctx, result);
  if (ctx.together) {
    finishOwnBattle(ctx.together.id, result);
    void backToRoom(ctx.together);
    return;
  }
  finishCampaignBattle(result);
  returnToCampaign();
}

/** All come back into their room, the owner to his campaign and the others to what they see of it. */
async function backToRoom(together: Battle): Promise<void> {
  await together.allHaveSeen(OTHERS_COME);
  window.location.reload();
}
/** ms for which whoever leads waits for those who are a little behind */
const OTHERS_COME = 4000;

/** Null for a battle that belongs to no campaign. `together`: with friends, and only one of them has it. */
export function campaignControls(ctx: GameContext, together: Battle | null): CampaignControls | null {
  const { mission, orders, setup: { house, battle } } = ctx;
  if (!mission || !battle || house.gameMode !== 'campaign') return null;
  if (together) {
    together.onCalledOff = () => window.location.reload();
    // While this page was still loading
    if (together.isOver) window.location.reload();
  } else forgetBattle();
  return {
    isOwn: !together || isOwnBattle(together.id),
    get retreat() {
      const isPossible = battle.player.canRetreat && !mission.retreat.isRetreating(PLAYER) && !mission.end.decided;
      return isPossible ? () => orders.give({ type: 'retreat' }) : null;
    },
    giveUp: () => orders.give({ type: 'giveUp' }),
    backToMap: () => {
      if (together) { forgetBattle(); together.callOff(); return; }
      letGo();
      returnToCampaign();
    },
  };
}

function campaignSounds(audio: AudioManager): Sounds {
  return {
    speak: (section, key) => audio.story.speak(section, key),
    silence: () => audio.story.stop(),
    music: screen => audio.playMusic(screen),
  };
}
