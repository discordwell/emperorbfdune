// Decodes a film, a few pictures ahead of what is shown, or finds one picture of it for a list or a portrait.

import { BinkAudio } from './formats/bink';
import { FilmReader, findStill, fromAddress, paint, pictureAt } from './formats/film';

export type FilmOrder =
  | { kind: 'open'; address: string }
  /** A picture has been shown: its memory comes back for the next one. */
  | { kind: 'next'; pixels: ArrayBuffer }
  | { kind: 'still'; address: string; face?: Face };
/** Where somebody's face is: when, the middle of it as a share of the picture, and how near it is to be. */
export interface Face { second: number; x: number; y: number; zoom: number }
export type FilmNews =
  | { kind: 'opened'; width: number; height: number; frames: number; secondsAFrame: number; soundRate: number | null }
  | { kind: 'picture'; frame: number; pixels: ArrayBuffer }
  /** What comes behind all the sound before it. */
  | { kind: 'sound'; channels: Float32Array<ArrayBuffer>[] }
  | { kind: 'still'; picture: Blob; seconds: number }
  | { kind: 'failed'; reason: string };

/** 0.8 seconds, and 15 MB. */
const AHEAD = 12;
const STILL = { width: 320, height: 240 };
const PORTRAIT = 320;

const tell = (news: FilmNews, move: Transferable[] = []): void => self.postMessage(news, { transfer: move });

/** Memory for pictures that are to be decoded. */
const free: ArrayBuffer[] = [];
let film: FilmReader | null = null;
let audio: BinkAudio | null = null;
let frame = 0;
let isDecoding = false;

async function open(address: string): Promise<void> {
  film = await FilmReader.open(fromAddress(address));
  const { width, height, tracks: [track] } = film.head;
  audio = track ? new BinkAudio(track) : null;
  tell({ kind: 'opened', width, height, frames: film.frames, secondsAFrame: film.secondsAFrame, soundRate: track?.rate ?? null });
  for (let i = 0; i < AHEAD; i++) free.push(new ArrayBuffer(width * height * 4));
  await decode();
}

async function decode(): Promise<void> {
  if (!film || isDecoding) return;
  isDecoding = true;
  while (free.length > 0 && frame < film.frames) {
    const pieces: Float32Array[][] = [];
    await film.decode(frame, (words, start, end) => {
      if (!audio) return;
      audio.begin(words, start, end);
      while (audio.next()) pieces.push(audio.out.map(channel => channel.slice()));
    });
    if (pieces.length > 0) {
      const channels = pieces[0].map((_, channel) => join(pieces.map(piece => piece[channel])));
      tell({ kind: 'sound', channels }, channels.map(channel => channel.buffer));
    }
    const pixels = free.pop()!;
    paint(film.video, new Uint8Array(pixels));
    tell({ kind: 'picture', frame, pixels }, [pixels]);
    frame++;
  }
  isDecoding = false;
}

function join(pieces: Float32Array[]): Float32Array<ArrayBuffer> {
  const whole = new Float32Array(pieces.length * pieces[0].length);
  pieces.forEach((piece, i) => whole.set(piece, i * piece.length));
  return whole;
}

async function still(address: string, face?: Face): Promise<void> {
  const film = await FilmReader.open(fromAddress(address));
  const { width, height } = film.head;
  // In memory: the graphics card has the game to draw, and these would wait for it.
  const inMemory = { willReadFrequently: true };
  const whole = new OffscreenCanvas(width, height);
  whole.getContext('2d', inMemory)!.putImageData(new ImageData(await (face ? pictureAt(film, face.second) : findStill(film)), width, height), 0, 0);
  const small = face ? new OffscreenCanvas(PORTRAIT, PORTRAIT) : new OffscreenCanvas(STILL.width, STILL.height);
  const side = face && Math.min(width, height) / face.zoom;
  const within = (middle: number, length: number): number => Math.max(0, Math.min(length - side!, middle * length - side! / 2));
  const part = face && side ? [within(face.x, width), within(face.y, height), side, side] as const : [0, 0, width, height] as const;
  small.getContext('2d', inMemory)!.drawImage(whole, ...part, 0, 0, small.width, small.height);
  tell({ kind: 'still', picture: await small.convertToBlob({ type: 'image/jpeg', quality: 0.85 }), seconds: film.seconds });
}

self.onmessage = ({ data }: MessageEvent<FilmOrder>) => {
  if (data.kind === 'next') free.push(data.pixels);
  const work = data.kind === 'next' ? decode() : data.kind === 'open' ? open(data.address) : still(data.address, data.face);
  work.catch(error => tell({ kind: 'failed', reason: String(error) }));
};
