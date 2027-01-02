/** `node:fs` for the worker of a page, as far as battle.ts needs it: the files come from the server of engines.mjs. */
export function readFileSync(path: string, encoding?: string): string | Uint8Array {
  const request = new XMLHttpRequest();
  request.open('GET', encodeURI(path), false);
  request.responseType = 'arraybuffer';
  request.send();
  if (request.status !== 200) throw new Error(`No file ${path}`);
  return encoding ? new TextDecoder(encoding).decode(request.response) : new Uint8Array(request.response);
}
