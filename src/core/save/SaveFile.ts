/** A saved battle as a small file: what it is, how it was started, and its state. */
import { gzipSync } from 'fflate';
import { battleTitle } from '../../campaign/battleTitle';
import { CAMPAIGN_KEY } from '../../campaign/CampaignState';
import type { GameContext } from '../GameContext';
import type { Replay } from '../ReplaySystem';
import type { RecordedOrder } from '../Orders';
import type { BattleSetup } from '../Session';
import { HOUSES, type HouseId } from '../../config/skirmish';
import { Selectable, emptyWorld } from '../ECS';
import { PLAYER } from '../Me';
import { engineHere, type EngineChoice } from '../../engine/Engine';
import { captureState, restoreState, type Reader } from './GameState';
import { SaveMismatch, type StateImage } from './StateImage';

/** Raise this when the state of the game changes its meaning. Other versions are refused, but for those that `restoreBattle` can still read. */
export const SAVE_VERSION = 14;
/** Before 13, and before 14 again, the computer players had other plans and measures in mind: they begin anew. */
const OLDEST = 12;
/** Fields that came with a version: an older save goes on without them, as at the beginning of a battle. */
const CAME_WITH: Record<number, string[]> = { 14: ['mission.squad', 'mission.barrels', 'missionScriptRunner.foretold'] };
const lacksOf = (version: number): Set<string> => new Set(Object.entries(CAME_WITH).flatMap(([since, fields]) => version < +since ? fields : []));
const isReadable = (version: number): boolean => version >= OLDEST && version <= SAVE_VERSION;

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
  engine?: EngineChoice;
}

/** Whether this page can go on with it */
export const canOpen = ({ version, engine }: SaveInfo): boolean => isReadable(version) && (engine ?? 'rust') === engineHere();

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
  /** Taken where the rules run in a worker (src/twin): `state` is theirs, and this is what the picture had. */
  page?: StateImage;
  later?: Later;
  /** Left out: for the page that saved it */
  reader?: Reader;
}

/** What came after the state was taken: the last step that was over, and the orders since then. It is played again up to there. */
export interface Later { until: number; orders: RecordedOrder[] }

/** The same as the twin has it: what the rules had is packed already, by their worker. */
export interface HalfBattle extends Omit<SavedBattle, 'orders' | 'checks' | 'state'> { page: StateImage; rules: Uint8Array<ArrayBuffer> }
export type KeptBattle = SavedBattle | HalfBattle;

const MAGIC = [0x45, 0x42, 0x46, 0x44]; // EBFD, then the version, then the gzip
const HEAD = MAGIC.length + 2;
/** EBFT, the version, the length of the first of two gzips, and both: what the rules had, and the rest */
const IN_TWO = [0x45, 0x42, 0x46, 0x54];

/** What stands on every save, whoever takes it */
export function aboutBattle({ setup, sides }: GameContext, tick: number, name: string, picture?: string): Pick<SavedBattle, 'info' | 'setup' | 'campaign'> {
  const campaign = setup.house.gameMode === 'campaign' ? campaignNow() : null, house = PLAYER === 0 ? setup.house.name : HOUSES[sides[PLAYER].prefix as HouseId].name;
  return {
    info: {
      version: SAVE_VERSION, engine: engineHere(), name, time: Date.now(), tick, seat: PLAYER, house, place: battleTitle(setup), picture, ...campaign === null ? {} : { campaign: checkOf(campaign) },
    },
    setup,
    campaign,
  };
}

/** Takes the battle as it is between two ticks. Quick: the packing comes later and beside the game. */
export function captureBattle(ctx: GameContext, name = '', picture?: string): SavedBattle {
  return {
    ...aboutBattle(ctx, ctx.game.done, name, picture),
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
    info: { version: SAVE_VERSION, engine: engineHere(), name: '', time: Date.now(), tick: ctx.game.getTickCount(), seat: PLAYER, house: setup.house.name, place: '' },
    setup, campaign: null, orders: [...ctx.orders.record], checks: [...ctx.checks], state: captureState(ctx, 'all', reader), reader,
  };
}

/** Puts a saved battle into one that was just started with its setup and has no entities yet. */
export function restoreBattle(ctx: GameContext, saved: SavedBattle): void {
  restoreState(ctx, saved.state, saved.page ? 'rules' : 'all', saved.reader, lacksOf(saved.info.version));
  if (saved.info.version < SAVE_VERSION) for (const computer of ctx.aiPlayers) computer.beginAnew();
  if (saved.page) restorePage(ctx, saved.page, saved.reader);
  ctx.orders.record.splice(0, Infinity, ...saved.orders);
  putChecks(ctx, saved.checks);
  if (saved.later) playOn(ctx, saved.later);
}

/** The numbers of this state, and none of the battle that stood in its place: or it would be held for another one again at once. */
export function putChecks({ checks, hashTracker }: GameContext, now: SavedBattle['checks']): void {
  checks.splice(0, Infinity, ...now);
  hashTracker.reset();
  for (const check of now) hashTracker.record(...check);
}

/** And into one that is running. */
export function replaceBattle(ctx: GameContext, saved: SavedBattle): void {
  emptyWorld(ctx.game.getWorld());
  restoreBattle(ctx, saved);
}

export function restorePage(ctx: GameContext, page: StateImage, reader: Reader = 'self'): void {
  restoreState(ctx, page, 'page', reader);
  // The rules did not know who was chosen
  for (const eid of ctx.selectionManager.getSelectedEntities()) Selectable.selected[eid] = 1;
}

/** Up to where the battle was left. Orders that were still on their way are given again. */
function playOn(ctx: GameContext, { until, orders }: Later): void {
  let next = 0;
  for (let tick = ctx.game.done + 1; tick <= until + 1; tick++) {
    for (; next < orders.length && (orders[next].tick <= tick || tick > until); next++) ctx.orders.give(orders[next].order, orders[next].player);
    if (tick <= until) (ctx.game as unknown as { tick(): void }).tick();
  }
}

/** Puts the campaign back to where it stood when the battle was saved. */
export function restoreCampaign(saved: KeptBattle): void {
  if (saved.campaign !== null) localStorage.setItem(CAMPAIGN_KEY, saved.campaign);
}

type Blob = StateImage['blobs'][number];
const BLOBS: Record<string, new (buffer: ArrayBuffer) => Blob> = {
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array,
};

async function through(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new globalThis.Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

/** Numbers and text as one row of bytes, not packed. */
function bodyOf(blobs: readonly Blob[], rest: object): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder().encode(JSON.stringify({ ...rest, blobs: blobs.map(blob => [blob.constructor.name, blob.byteLength]) }));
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

async function open(packed: Uint8Array<ArrayBuffer>): Promise<{ rest: Record<string, unknown>; state: StateImage }> {
  const { buffer } = await through(packed, new DecompressionStream('gzip'));
  const length = new DataView(buffer).getUint32(0);
  const { parts, blobs, ...rest } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)));
  let at = 4 + length;
  return { rest, state: { parts, blobs: (blobs as [string, number][]).map(([type, size]) => new BLOBS[type](buffer.slice(at, at += size))) } };
}

const isHalf = (saved: KeptBattle): saved is HalfBattle => 'rules' in saved;

function bodyOfBattle(saved: KeptBattle): Uint8Array<ArrayBuffer> {
  if (isHalf(saved)) {
    const { page: { blobs, parts }, rules: _packed, ...rest } = saved;
    return bodyOf(blobs, { ...rest, parts });
  }
  const { state: { blobs, parts }, ...rest } = saved;
  return bodyOf(blobs, { ...rest, parts });
}

function fileOf(saved: KeptBattle, body: Uint8Array): Uint8Array<ArrayBuffer> {
  const first = isHalf(saved) ? saved.rules : null, head = first ? HEAD + 4 : HEAD;
  const file = new Uint8Array(head + (first?.length ?? 0) + body.length), view = new DataView(file.buffer);
  file.set(first ? IN_TWO : MAGIC);
  view.setUint16(MAGIC.length, SAVE_VERSION);
  if (first) {
    view.setUint32(HEAD, first.length);
    file.set(first, head);
  }
  file.set(body, file.length - body.length);
  return file;
}

/** Packs beside the game. */
export async function packBattle(saved: KeptBattle): Promise<Uint8Array<ArrayBuffer>> {
  return fileOf(saved, await through(bodyOfBattle(saved), new CompressionStream('gzip')));
}

/** The same at once: for a page that goes away. It stops the page for several pictures. */
export function packAtOnce(saved: KeptBattle): Uint8Array<ArrayBuffer> {
  return fileOf(saved, gzipSync(bodyOfBattle(saved), { level: 1 }));
}

/** What the rules have of a battle: taken at one moment in their worker, and packed when it has time. */
export type RulesImage = Pick<SavedBattle, 'orders' | 'checks' | 'state'>;
export const captureRules = (ctx: GameContext): RulesImage => ({ orders: [...ctx.orders.record], checks: [...ctx.checks], state: captureState(ctx, 'rules') });
export function packRules({ state: { blobs, parts }, ...lists }: RulesImage): Promise<Uint8Array<ArrayBuffer>> {
  return through(bodyOf(blobs, { ...lists, parts }), new CompressionStream('gzip'));
}

/** As it lies in the file: what the rules had may still be packed. */
export async function openBattleFile(file: Uint8Array<ArrayBuffer>): Promise<KeptBattle> {
  const isInTwo = IN_TWO.every((byte, i) => file[i] === byte);
  if (!isInTwo && MAGIC.some((byte, i) => file[i] !== byte)) throw new SaveMismatch('This is not a saved game');
  const view = new DataView(file.buffer, file.byteOffset);
  if (!isReadable(view.getUint16(MAGIC.length))) throw new SaveMismatch('This game was saved by another version of the game');
  const first = isInTwo ? view.getUint32(HEAD) : 0, start = isInTwo ? HEAD + 4 : HEAD;
  const { rest, state } = await open(file.slice(start + first));
  if (!canOpen(rest.info as SaveInfo)) throw new SaveMismatch('This game was saved by another version of the game');
  return (isInTwo ? { ...rest, page: state, rules: file.slice(start, start + first) } : { ...rest, state }) as KeptBattle;
}

export async function wholeBattle(saved: KeptBattle): Promise<SavedBattle> {
  if (!isHalf(saved)) return saved;
  const { rules, ...others } = saved, { rest, state } = await open(rules);
  return { ...others, ...rest, state } as SavedBattle;
}

export async function unpackBattle(file: Uint8Array<ArrayBuffer>): Promise<SavedBattle> {
  return wholeBattle(await openBattleFile(file));
}
