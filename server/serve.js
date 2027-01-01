// The web server of `npm start` and `npm run dev`. The program comes from esbuild, which builds it anew after each change;
// all else lies in the folder. Over a line it is the number of requests and the unpacked bytes that take time, so the
// game's files go out many at once (src/import/pack.ts says how) and packed, and the browser is told what it may keep.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { createGzip, gzip } from 'node:zlib';
import { introduce } from './introduce.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.txt': 'text/plain', '.ini': 'text/plain', '.png': 'image/png', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg',
  '.glb': 'model/gltf-binary', '.webm': 'video/webm',
};
const IS_OF_THE_GAME = /^\/(extracted|assets)\//;
/** The lists of what there is: these are asked for anew each time, all other files of the game once a day. */
const IS_LIST = /\.json$/;
const A_DAY = 'max-age=86400', ASK_AGAIN = 'no-cache';
const PACKED = { level: 5 };
const LONGEST_LIST = 1 << 20;
const MISSING = 0xffffffff;

const pack = promisify(gzip);

/** Null for what nobody is to see: hidden files, and whatever lies outside. */
function fileOf(root, address) {
  return address.split('/').some(part => part.startsWith('.')) || /[\\\0]/.test(address) ? null : join(root, address);
}

/** `program`: the address of esbuild's own server. */
export function serve(root, port, program) {
  const server = createServer((request, response) => {
    answer(request, response).catch(error => {
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(request.url, error);
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end();
    });
  });

  // People who play together meet here
  introduce(server);

  async function answer(request, response) {
    const { pathname } = new URL(request.url, 'http://localhost');
    let address;
    try { address = decodeURIComponent(pathname); } catch { return response.writeHead(400).end(); }
    if (request.method === 'POST' && address === '/files') return sendPack(request, response);
    if (request.method !== 'GET' && request.method !== 'HEAD') return response.writeHead(405).end();
    if (address.startsWith('/dist/')) return sendProgram(pathname, request, response);
    return sendFile(address === '/' ? '/index.html' : address, request, response);
  }

  async function sendPack(request, response) {
    let list = '';
    for await (const piece of request) if ((list += piece).length > LONGEST_LIST) return response.writeHead(413).end();
    const addresses = JSON.parse(list);
    const isPacked = /\bgzip\b/.test(request.headers['accept-encoding'] ?? '');
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', ...(isPacked ? { 'Content-Encoding': 'gzip' } : {}) });
    const wanted = addresses.map(address => address.split('?')).map(([address, parts]) => ({ file: IS_OF_THE_GAME.test(address) ? fileOf(root, address) : null, parts }));
    async function* pieces() {
      for (const [place, { file, parts }] of wanted.entries()) {
        const whole = file && await readFile(file).catch(() => null);
        const content = whole && parts ? Buffer.concat(parts.split(',').map(part => whole.subarray(...part.split('-').map(Number)))) : whole;
        const head = Buffer.alloc(8);
        head.writeUInt32LE(place, 0);
        head.writeUInt32LE(content ? content.length : MISSING, 4);
        yield head;
        if (content?.length) yield content;
      }
    }
    await (isPacked ? pipeline(pieces, createGzip(PACKED), response) : pipeline(pieces, response));
  }

  async function sendProgram(path, request, response) {
    const built = await fetch(program + path);
    const body = Buffer.from(await built.arrayBuffer());
    if (!built.ok) return response.writeHead(built.status, { 'Content-Type': 'text/plain' }).end(body);
    await sendText(body, { 'Content-Type': built.headers.get('content-type') ?? TYPES['.js'], ETag: `"${createHash('sha1').update(body).digest('base64url')}"`, 'Cache-Control': ASK_AGAIN }, request, response);
  }

  async function sendText(body, headers, request, response) {
    if (request.headers['if-none-match'] === headers.ETag) return response.writeHead(304, headers).end();
    const isPacked = /\bgzip\b/.test(request.headers['accept-encoding'] ?? '');
    const sent = isPacked ? await pack(body, PACKED) : body;
    response.writeHead(200, { ...headers, 'Content-Length': sent.length, Vary: 'Accept-Encoding', ...(isPacked ? { 'Content-Encoding': 'gzip' } : {}) });
    response.end(request.method === 'HEAD' ? undefined : sent);
  }

  async function sendFile(address, request, response) {
    const file = fileOf(root, address), found = file && await stat(file).catch(() => null);
    if (!found?.isFile()) return response.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    const { size, mtimeMs } = found, type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
    const headers = { 'Content-Type': type, ETag: `"${size.toString(36)}-${Math.round(mtimeMs).toString(36)}"`, 'Cache-Control': IS_OF_THE_GAME.test(address) && !IS_LIST.test(address) ? A_DAY : ASK_AGAIN };
    const [, first, last] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '') ?? [];
    if (!first && /text|json|svg/.test(type)) return sendText(await readFile(file), headers, request, response);
    if (!first && request.headers['if-none-match'] === headers.ETag) return response.writeHead(304, headers).end();
    const start = Number(first ?? 0), end = Math.min(last ? Number(last) + 1 : size, size);
    if (start > 0 && start >= size) return response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
    response.writeHead(first ? 206 : 200, { ...headers, 'Accept-Ranges': 'bytes', 'Content-Length': end - start, ...(first ? { 'Content-Range': `bytes ${start}-${end - 1}/${size}` } : {}) });
    if (request.method === 'HEAD' || end === start) return response.end();
    await pipeline(createReadStream(file, { start, end: end - 1 }), response);
  }

  return new Promise((resolve, reject) => server.on('error', reject).listen(port, process.env.HOST || '127.0.0.1', () => resolve(server)));
}
