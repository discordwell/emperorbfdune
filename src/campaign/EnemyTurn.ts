/** What the two enemy houses do on the map. */
import type { DeterministicRNG } from '../utils/DeterministicRNG';
import { JUMP_POINT, LAST_LINE, type House } from './Arrakis';
import { attackTargets, land, launchPoints, neighboursOf, turnOrder, type CampaignState } from './CampaignState';
import { missionScript } from './MissionDeck';

export interface Move {
  victim: House;
  territory: number;
  from: number;
}

export interface Temperament {
  /** Attacks whenever it can */
  neverRests: boolean;
  /** Prefers the territories in front of the player's capital */
  seeksLastLine: boolean;
}

/**
 * An enemy never attacks a capital. The original's enemies could take the
 * capital of the other one, and then its map waited for a mission that did
 * not exist. The player's own can only be reached on "easy", after a loss
 * that would have ended the original campaign, and its battlefield holds a
 * base for whoever plays against the human.
 */
function targets(state: CampaignState, attacker: House, victim: House): number[] {
  return attackTargets(state, attacker, victim).filter(t => t !== JUMP_POINT[victim]);
}

function chooseTarget(state: CampaignState, attacker: House, victim: House, temperament: Temperament, rng: DeterministicRNG): Move | null {
  let list = targets(state, attacker, victim);
  if (list.length === 0) return null;
  const lastLine = temperament.seeksLastLine && victim === state.house
    ? list.filter(t => LAST_LINE[victim].includes(t)) : [];
  if (lastLine.length > 0) list = lastLine;
  else if (list.length > 1) list = list.filter(t => t !== state.lastBattle);
  const territory = rng.pick(list);
  return { victim, territory, from: launchPoints(state, attacker, territory)[0] };
}

/** One battle against the player in every round: if the first enemy leaves him alone, the second one comes. */
export function enemyMove(state: CampaignState, slot: 1 | 2, temperament: Temperament, rng: DeterministicRNG): Move | null {
  const order = turnOrder(state.house);
  const player = state.house;
  const second = order[2];
  const againstPlayer = chooseTarget(state, order[slot], player, temperament, rng);
  const againstRival = chooseTarget(state, order[slot], order[slot === 1 ? 2 : 1], temperament, rng);
  const { neverRests } = temperament;

  if (slot === 2) {
    if (state.playerAttacked) return !neverRests && rng.int(0, 4) === 0 ? null : againstRival;
    return againstPlayer ?? (neverRests ? againstRival : null);
  }
  if (temperament.seeksLastLine && againstPlayer && LAST_LINE[player].includes(againstPlayer.territory)) return againstPlayer;
  if (targets(state, second, player).length === 0) return againstPlayer ?? (neverRests ? againstRival : null);

  const wanted = state.nextDefence ? missionScript(state.nextDefence).attacker : null;
  if (wanted === order[1]) return againstPlayer ?? againstRival;
  // The original too lets the first enemy attack when the second one was meant to
  if (wanted === second) return againstPlayer ?? (neverRests ? againstRival : null);

  const dice = rng.int(neverRests ? 1 : 0, 4);
  if (dice === 0) return null;
  return dice <= 2 ? againstPlayer ?? againstRival : againstRival ?? (neverRests ? againstPlayer : null);
}

/** A battle between the enemies is dice and neighbours. */
export function rivalBattleWon(state: CampaignState, attacker: House, move: Move, rng: DeterministicRNG): boolean {
  const strength = (house: House) => neighboursOf(state, move.territory, house).filter(t => !land(state, t).storm).length;
  return rng.int(0, 3) + strength(attacker) > rng.int(0, 4) + strength(move.victim);
}
