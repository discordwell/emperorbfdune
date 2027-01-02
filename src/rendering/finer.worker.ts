/** Works out beside the game what the better looks need: see original/Finer.ts, ground/FinerGround.ts and ground/paintGrain.ts. */
import { finerGround, type FinerGround, type PlainGround } from './ground/FinerGround';
import { paintGrain } from './ground/paintGrain';
import { finerForms, type FinerForms, type PlainForm } from './original/Finer';

/** What one can ask for, and what comes back */
export interface FinerWork {
  forms: { ask: PlainForm; get: FinerForms };
  ground: { ask: PlainGround; get: FinerGround };
  grain: { ask: null; get: Uint8Array<ArrayBuffer> };
}
export type FinerOrder = { [Kind in keyof FinerWork]: { id: number; kind: Kind; ask: FinerWork[Kind]['ask'] } }[keyof FinerWork];
/** Null where it went wrong: then all stays as it is in the original look. */
export interface FinerNews { id: number; get: FinerWork[keyof FinerWork]['get'] | null }

function work(order: FinerOrder): [get: FinerNews['get'], arrays: { buffer: ArrayBufferLike }[]] {
  if (order.kind === 'forms') { const forms = finerForms(order.ask); return [forms, [...Object.values(forms.corners), ...forms.bodies.map(({ shapes }) => shapes)]]; }
  if (order.kind === 'ground') { const ground = finerGround(order.ask); return [ground, [ground.natures, ...(ground.kind ? [ground.kind] : [])]]; }
  const grain = paintGrain();
  return [grain, [grain]];
}

self.onmessage = ({ data: order }: MessageEvent<FinerOrder>) => {
  let get: FinerNews['get'] = null, arrays: { buffer: ArrayBufferLike }[] = [];
  try { [get, arrays] = work(order); } catch (error) { console.error(`For the better looks, ${order.kind}:`, error); }
  self.postMessage({ id: order.id, get } satisfies FinerNews, { transfer: arrays.map(({ buffer }) => buffer as ArrayBuffer) });
};
