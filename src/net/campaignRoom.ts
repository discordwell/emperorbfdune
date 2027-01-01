/**
 * The room of a campaign that its owner plays with friends. Only his browser has the campaign; the room knows what he has
 * before him, so that everybody sees the same, the battle that he begins, and how it ended. All lead side 0 together.
 */
import type { PersonId, RoomCampaign, RoomChange, RoomState } from './RoomState';

/** The link itself says what it leads to: whoever comes first, and finds nobody, knows what he waits for. */
const MARK = 'campaign-';
export const isCampaignRoom = (code: string | null): code is string => code !== null && code.startsWith(MARK);
export const campaignCode = (code: string): string => MARK + code;

const MOST_PEOPLE = 8;

export const newCampaignRoom = (): RoomState => ({
  version: 1, people: [], mode: 'together', map: '', sides: [], money: 0, units: 0, win: 'annihilate', begins: null,
  campaign: { owner: 0, stamp: 0, progress: null, look: { plan: null, isBriefing: false }, fight: null, result: null },
});

/** Also in the middle of a battle */
export function comeIn(state: RoomState, id: PersonId): RoomState {
  return state.people.length >= MOST_PEOPLE ? state : { ...state, version: state.version + 1, people: [...state.people, { id, name: '', isHere: true }] };
}

/** What only the one whose campaign it is may say. His browser alone knows that it is his: the last who says so is believed. */
export function changeCampaign(state: RoomState, by: PersonId, wanted: Extract<RoomChange, { do: 'campaign' | 'fight' }>): RoomState {
  // While they fight the campaign waits for the end
  if (state.begins === 0) return state;
  const campaign = state.campaign!;
  const next = (to: Partial<RoomCampaign>, begins: number | null = null): RoomState => ({ ...state, version: state.version + 1, begins, campaign: { ...campaign, ...to } });
  if (wanted.do === 'campaign') {
    const { progress, look, stamp } = wanted;
    return typeof progress === 'object' && progress !== null && typeof look === 'object' && look !== null ? next({ owner: by, progress, look, stamp, fight: null, result: null }) : state;
  }
  return by === campaign.owner && typeof wanted.id === 'string' && wanted.setup?.battle ? next({ fight: { id: wanted.id, setup: wanted.setup }, result: null }, 0) : state;
}

/** Why somebody cannot fight beside the owner, or null. */
export function whatDiffers({ people, campaign }: RoomState, id: PersonId, his = people.find(person => person.id === id)?.game): 'program' | 'files' | null {
  const owner = people.find(person => person.id === campaign?.owner)?.game;
  if (!his || !owner) return null;
  return his.built !== owner.built ? 'program' : his.files !== owner.files ? 'files' : null;
}
