/** A saved battle as a small file: what it is, how it was started, and its state. */
import { gzipSync } from 'fflate';
import { battleTitle } from '../../campaign/battleTitle';
import { CAMPAIGN_KEY } from '../../campaign/CampaignState';
import type { GameContext } from '../GameContext';
import type { Replay } from '../ReplaySystem';
import type { BattleSetup } from '../Session';
import { HOUSES, type HouseId } from '../../config/skirmish';
import { emptyWorld } from '../ECS';
import { PLAYER } from '../Me';
import { captureState, restoreState, type Reader } from './GameState';
import { SaveMismatch, type StateImage } from './StateImage';

/** Raise this when the state of the game changes its meaning. Other versions are refused. */
export const SAVE_VERSION = 9;

/** What a list of saves shows. */
export interface SaveInfo {
  version: number;
  /** What the player has called it; empty if he gave it no name. */
  name: string;
  /** When it was saved, in milliseconds since 1970. */
  time: number;
  house: string;
  place: string;
  tick: number;
  /** The side that sat at the screen where it was saved. Another one of the same battle may go on from it. */
  seat: number;
  /** The battle as it was seen then, small */
  picture?: string;
  /** Where the campaign stood, as a check number */
  campaign?: number;
}

const campaignNow = (): string | null => localStorage.getItem(CAMPAIGN_KEY);
const checkOf = (text: string): number => { let sum = 7; for (let i = 0; i < text.length; i++) sum = Math.imul(sum ^ text.charCodeAt(i), 0x5bd1e995) >>> 0; return sum; };

/** Has the campaign gone on since this battle, or has another one begun? Loading it would undo that. */
export function undoesCampaign({ campaign }: SaveInfo): boolean {
  const now = campaignNow();
  return campaign !== undefined && now !== null && checkOf(now) !== campaign;
}

export interface SavedBattle {
  info: SaveInfo;
  setup: BattleSetup;
  /** The campaign around the battle, as CampaignFlow keeps it. */
  campaign: string | null;
  /** What the person ordered so far, and the check numbers: also a loaded battle can be replayed from its beginning. */
  orders: Replay['orders'];
  checks: Replay['checks'];
  state: StateImage;
  /** Left out: for the page that saved it */
  reader?: Reader;
}

const MAGIC = [0x45, 0x42, 0x46, 0x44]; // EBFD, then the version, then the gzip
const HEAD = MAGIC.length + 2;

/** Takes the battle as it is between two ticks. Quick: the packing comes later and beside the game. */
export function captureBattle(ctx: GameContext, name = '', picture?: string): SavedBattle {
  const { setup } = ctx, house = PLAYER === 0 ? setup.house.name : HOUSES[ctx.sides[PLAYER].prefix as HouseId].name, campaign = setup.house.gameMode === 'campaign' ? campaignNow() : null;
  return {
    info: { version: SAVE_VERSION, name, time: Date.now(), tick: ctx.game.getTickCount(), seat: PLAYER, house, place: battleTitle(setup), picture, ...campaign === null ? {} : { campaign: checkOf(campaign) } },
    setup,
    campaign,
    // Nobody changes an order or a check once it is written: the lists alone are copied
    orders: [...ctx.orders.record],
    checks: [...ctx.checks],
    state: captureState(ctx),
  };
}

/** For somebody else who fights the same battle (net/Battle.ts). */
export function captureForOther(ctx: GameContext, reader: Reader): SavedBattle {
  const { setup } = ctx;
  return {
    info: { version: SAVE_VERSION, name: '', time: Date.now(), tick: ctx.game.getTickCount(), seat: PLAYER, house: setup.house.name, place: '' },
    setup, campaign: null, orders: [...ctx.orders.record], checks: [...ctx.checks], state: captureState(ctx, reader), reader,
  };
}

/** Puts a saved battle into one that was just started with its setup and has no entities yet. */
export function restoreBattle(ctx: GameContext, saved: SavedBattle): void {
  restoreState(ctx, saved.state, saved.reader);
  ctx.orders.record.splice(0, Infinity, ...saved.orders);
  ctx.checks.splice(0, Infinity, ...saved.checks);
}

/** And into one that is running. */
export function replaceBattle(ctx: GameContext, saved: SavedBattle): void {
  emptyWorld(ctx.game.getWorld());
  restoreBattle(ctx, saved);
}

/** Puts the campaign back to where it stood when the battle was saved. */
export function restoreCampaign(saved: SavedBattle): void {
  if (saved.campaign !== null) localStorage.setItem(CAMPAIGN_KEY, saved.campaign);
}

type Blob = StateImage['blobs'][number];
const BLOBS: Record<string, new (buffer: ArrayBuffer) => Blob> = {
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array,
};

async function through(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new globalThis.Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

/** The battle as one row of bytes, not packed. */
function bodyOf({ state: { blobs, parts }, ...rest }: SavedBattle): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder().encode(JSON.stringify({ ...rest, parts, blobs: blobs.map(blob => [blob.constructor.name, blob.byteLength]) }));
  const body = new Uint8Array(4 + text.length + blobs.reduce((sum, blob) => sum + blob.byteLength, 0));
  new DataView(body.buffer).setUint32(0, text.length);
  body.set(text, 4);
  let at = 4 + text.length;
  for (const blob of blobs) {
    body.set(new Uint8Array(blob.buffer, blob.byteOffset, blob.byteLength), at);
    at += blob.byteLength;
  }
  return body;
}

function fileOf(body: Uint8Array): Uint8Array<ArrayBuffer> {
  const file = new Uint8Array(HEAD + body.length);
  file.set(MAGIC);
  new DataView(file.buffer).setUint16(MAGIC.length, SAVE_VERSION);
  file.set(body, HEAD);
  return file;
}

/** Packs beside the game. */
export async function packBattle(saved: SavedBattle): Promise<Uint8Array<ArrayBuffer>> {
  return fileOf(await through(bodyOf(saved), new CompressionStream('gzip')));
}

/** The same at once: for a page that goes away. It stops the page for several pictures. */
export function packAtOnce(saved: SavedBattle): Uint8Array<ArrayBuffer> {
  return fileOf(gzipSync(bodyOf(saved), { level: 1 }));
}

export async function unpackBattle(file: Uint8Array<ArrayBuffer>): Promise<SavedBattle> {
  if (MAGIC.some((byte, i) => file[i] !== byte)) throw new SaveMismatch('This is not a saved game');
  const version = new DataView(file.buffer, file.byteOffset).getUint16(MAGIC.length);
  if (version !== SAVE_VERSION) throw new SaveMismatch('This game was saved by another version of the game');
  const { buffer } = await through(file.slice(HEAD), new DecompressionStream('gzip'));
  const length = new DataView(buffer).getUint32(0);
  const { parts, blobs, ...rest } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)));
  let at = 4 + length;
  const contents = (blobs as [string, number][]).map(([type, size]) => new BLOBS[type](buffer.slice(at, at += size)));
  return { ...rest, state: { parts, blobs: contents } };
}
