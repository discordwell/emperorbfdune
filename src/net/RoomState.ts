/**
 * The room in which people meet before a battle: who is there, and what is chosen. Plain data and pure functions. One of
 * the people leads and keeps the true state; everybody else asks for changes and sees the result at once (net/Room.ts).
 */
import type { BattleResult } from '../campaign/Battle';
import type { Look, Progress } from '../campaign/CampaignFlow';
import type { HouseId, SideId, Skirmish } from '../config/skirmish';
import type { BattleSetup } from '../core/Session';
import type { Difficulty } from '../ui/HouseSelect';

/** Number that the introducing program gives in the order of arrival. The same browser gets the same one again. */
export type PersonId = number;

/** The program and the files that somebody plays with (sameGame.ts) */
export interface SameGame { built: number; files: number }

export interface Person {
  id: PersonId;
  /** Left out until his browser has told it */
  game?: SameGame;
  /** Empty as long as nobody has written one; the screen then shows "Player 2". */
  name: string;
  /** False while the line to them is gone. They keep their place. */
  isHere: boolean;
}

/** 'near': from browser to browser inside one Wi-Fi. */
export type Way = 'near' | 'direct' | 'server';

/** One side of the battle: led by a person, or by the computer. */
export interface RoomSide {
  /** Stays with the side while others come and go and its index changes. */
  id: number;
  /** Null: a computer leads it. */
  person: PersonId | null;
  /** Of a computer */
  strength: Difficulty;
  house: HouseId;
  /** Side house; empty for none */
  ally: SideId | '';
  /** Index into PALETTE of src/rendering/SideColors.ts. No two sides have the same. */
  colour: number;
  /** Sides with the same number are allies. */
  team: number;
  /** Starting place on the map, from 1; 0 for any. No two sides have the same. */
  place: number;
}

/** 'together': all people against all computers. 'against': everybody for himself. 'teams': as the team numbers say. */
export type RoomMode = 'together' | 'against' | 'teams';

/** What the room of a campaign knows of it (campaignRoom.ts). */
export interface RoomCampaign {
  /** Whose campaign it is; 0 until his browser has said so */
  owner: PersonId;
  /** Grows with each word of his */
  stamp: number;
  /** Null until he has come */
  progress: Progress | null;
  look: Look;
  /** The battle that he has accepted */
  fight: { id: string; setup: BattleSetup } | null;
  /** How that one has ended. He may have been away. */
  result: { battle: string; result: BattleResult } | null;
}

export interface RoomState {
  /** Raised by the leader with each change. */
  version: number;
  people: Person[];
  mode: RoomMode;
  map: string;
  sides: RoomSide[];
  money: number;
  units: number;
  win: Skirmish['win'];
  /** What was chosen before a map without spice asked for more money; the next map brings it back. */
  usualMoney?: number;
  /** Somebody has pressed Begin: how many seconds are left. Any change stops it. Null: nobody has. */
  begins: number | null;
  /**
   * Who hosts this room on his Wi-Fi, where strangers may come in too: he may send them away. Left out in a room that only
   * the link leads to.
   */
  host?: PersonId;
  /** Whom he has sent away. They do not come in again. */
  out?: PersonId[];
  /** Left out in a room for single battles; in that of a campaign nothing from `mode` to `win` counts. */
  campaign?: RoomCampaign;
}

/** What somebody in the room wants. Everybody may change everything but another person's own side. */
export type RoomChange =
  | { do: 'name'; name: string }
  /** His browser says it by itself. */
  | { do: 'game'; game: SameGame }
  /** One's own side, or a computer's: `side` is its id. */
  | { do: 'side'; side: number; to: Partial<Pick<RoomSide, 'house' | 'ally' | 'colour' | 'team' | 'place' | 'strength'>> }
  | { do: 'addComputer' }
  /** Also the side of somebody whose line is gone: then he leaves the room. */
  | { do: 'removeComputer'; side: number }
  | { do: 'mode'; mode: RoomMode }
  | { do: 'map'; map: string }
  /** `isForMap`: the map asked for this money and not a person. */
  | { do: 'rules'; to: Partial<Pick<RoomState, 'money' | 'units' | 'win'>>; isForMap?: boolean }
  | { do: 'begin' }
  /** I let those on my Wi-Fi see this room. */
  | { do: 'host' }
  /** By the host */
  | { do: 'sendAway'; person: PersonId }
  | { do: 'hold' }
  /** Of a campaign, by its owner: how it stands now, and then a battle. */
  | { do: 'campaign'; progress: Progress; look: Look; stamp: number }
  | { do: 'fight'; id: string; setup: BattleSetup };

/** What the screen of the room works with. */
export interface RoomView {
  readonly state: RoomState;
  /** Who sits at this screen */
  readonly me: PersonId;
  /** What one sends to the others */
  readonly link: string;
  /** 'joining' until the room has answered for the first time; 'lost' while the line is gone, it comes back by itself. */
  readonly line: 'joining' | 'open' | 'lost';
  /** How one reaches somebody: from browser to browser, or over the server. Null as long as that is not clear. */
  wayTo(person: PersonId): Way | null;
  /** Of the battle that begins, the same for everybody. Read when \`begins\` is 0. */
  readonly seed: number;
  /** Called after each change of any of these. */
  onChange: (() => void) | null;
  ask(change: RoomChange): void;
  /** What people have said since this page is open, the newest last */
  readonly words: readonly { who: PersonId; text: string }[];
  say(text: string): void;
  leave(): void;
}
