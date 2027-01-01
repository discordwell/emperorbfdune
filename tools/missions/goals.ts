/**
 * What the player is told to do in a mission, and when: every change of the list of goals, with the places that are marked,
 * while the robot plays.
 *   npx tsx tools/missions/goals.ts "HHK Heighliner Mission" [--minutes=40] [--difficulty=easy] [--seed=2]
 */
import { launch } from './launch';

await launch('goals');
