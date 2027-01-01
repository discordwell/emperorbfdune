/**
 * Plays one mission with the robot and tells how it went:
 *   npx tsx tools/missions/play.ts ATP1M6FR [--battle=file.json: this CampaignBattle instead] [--minutes=40] [--passive] [--beginner] [--difficulty=hard] [--verbose] [--json]
 */
import { launch } from './launch';

await launch('play');
