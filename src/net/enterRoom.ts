/** The way into a room: with the code from a link, or into a new one. */
import { loadMapManifest } from '../config/MapLoader';
import { skirmishMaps } from '../config/skirmish';
import { isCampaignRoom } from './campaignRoom';
import { keepMyChoices } from './myChoices';
import { Room } from './Room';

/** No letters that look like others: somebody may read it out. */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const LENGTH = 10;

export const newCode = (): string => Array.from(crypto.getRandomValues(new Uint8Array(LENGTH)), byte => LETTERS[byte % LETTERS.length]).join('');

const inAddress = (name: string): string | null => {
  const code = new URLSearchParams(location.search).get(name);
  return code !== null && /^[\w-]{4,40}$/.test(code) ? code : null;
};

export const roomOfAddress = (): string | null => inAddress('room');

/** The campaign that waits while its friends fight each other in this room */
export const waitingCampaign = (): string | null => { const code = inAddress('from'); return isCampaignRoom(code) ? code : null; };

/** Out of the room of a campaign into one where its friends fight each other. */
export function goToDuel(code: string, campaign: string): void {
  keepMyChoices({ mode: 'against' });
  location.assign(`/?${new URLSearchParams({ room: code, from: campaign })}`);
}

/** `isHost`: those on the same Wi-Fi see it too. The address of the page is then the link to the room: loading it again leads back. */
export async function enterRoom(code: string | null, isHost = false): Promise<Room> {
  const room = code ?? newCode(), campaign = waitingCampaign();
  history.replaceState(null, '', `/?room=${room}${campaign ? `&from=${campaign}` : ''}`);
  const entered = await Room.open(room, skirmishMaps(await loadMapManifest()));
  if (isHost) entered.ask({ do: 'host' });
  return entered;
}
