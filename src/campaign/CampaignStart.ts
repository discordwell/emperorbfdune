/** The way into the campaign from the main menu, and from the campaign to the battlefield and back. */
import type { AudioManager } from '../audio/AudioManager';
import type { GameContext } from '../core/GameContext';
import { letGo } from '../core/KeepBattle';
import type { BattleSetup } from '../core/Session';
import { PLAYER } from '../simulation/Diplomacy';
import { CampaignStage, type Sounds } from '../ui/campaign/CampaignStage';
import { askFakeBattle } from '../ui/campaign/ChoiceScreens';
import type { CampaignControls } from '../ui/createControls';
import { showMissionOver } from '../ui/MissionOver';
import type { BattleResult } from './Battle';
import { campaignGoesOn, finishCampaignBattle, playCampaign, returnToCampaign, savedCampaign } from './CampaignFlow';
import { campaignSetup } from './CampaignSetup';

/** Plays the saved campaign up to the next battle on the battlefield. Null: the player wants the main menu. */
export async function runCampaign(audio: AudioManager): Promise<BattleSetup | null> {
  const campaign = savedCampaign();
  if (!campaign) return null;
  audio.setPlayerFaction(campaign.house);
  const [stage] = await Promise.all([CampaignStage.open(campaignSounds(audio)), audio.loadTables()]);
  try {
    for (;;) {
      const battle = await playCampaign(stage);
      if (!battle) return null;
      if (!new URLSearchParams(location.search).has('fakebattle')) return campaignSetup(battle, campaign.difficulty, Date.now() >>> 0);
      finishCampaignBattle(await askFakeBattle(stage, battle));
    }
  } finally {
    stage.close();
  }
}

/** After a battle of the campaign the page passes the main menu over. Null when it comes from somewhere else. */
export async function nextCampaignBattle(audio: AudioManager): Promise<BattleSetup | null> {
  return campaignGoesOn() ? runCampaign(audio) : null;
}

/** The page goes on with the results. A battle that belonged to no campaign ends where it was fought. */
export function endCampaignBattle(ctx: GameContext, result: BattleResult): void {
  if (ctx.setup.house.gameMode !== 'campaign') return showMissionOver(ctx, result);
  finishCampaignBattle(result);
  returnToCampaign();
}

/** Null for a battle that belongs to no campaign. */
export function campaignControls(ctx: GameContext): CampaignControls | null {
  const { mission, setup: { house, battle } } = ctx;
  if (!mission || !battle || house.gameMode !== 'campaign') return null;
  return {
    get retreat() {
      const isPossible = battle.player.canRetreat && !mission.retreat.isRetreating(PLAYER) && !mission.end.decided;
      return isPossible ? () => { mission.retreat.start(ctx, PLAYER, battle); } : null;
    },
    giveUp: () => mission.end.lose(ctx),
    backToMap: () => {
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
