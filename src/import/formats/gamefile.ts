/** What can be read in parts: a Blob, or a file that is still on a server. */
export interface Source {
  readonly size: number;
  slice(start?: number, end?: number): Source;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** A file that the player gave, or that lies in a disc image or a cabinet of theirs. */
export interface GameFile {
  /** With '/' between the folders. */
  path: string;
  blob: Blob;
}

export const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** Text with one byte for each letter, up to the first zero. */
export function latin(bytes: Uint8Array): string {
  const end = bytes.indexOf(0);
  let text = '';
  for (const byte of end < 0 ? bytes : bytes.subarray(0, end)) text += String.fromCharCode(byte);
  return text;
}

export const viewOf = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
