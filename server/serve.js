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
import { brotliCompress, constants, createBrotliCompress, createGzip, gzip } from 'node:zlib';
import { introduce } from './introduce.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.txt': 'text/plain', '.ini': 'text/plain', '.png': 'image/png', '.avif': 'image/avif', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg',
  '.glb': 'model/gltf-binary', '.webm': 'video/webm',
};
/** As the page is served online: programs come from its own address alone, none stands inside the page or in an attribute. With STRICT=1, as in the browser tests; the tools in tools/ put programs into the page. */
const PROGRAMS = "script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'";
const IS_OF_THE_GAME = /^\/(extracted|assets)\//;
/** The lists of what there is: these are asked for anew each time, all other files of the game once a day. */
const IS_LIST = /\.json$/;
const A_DAY = 'max-age=86400', ASK_AGAIN = 'no-cache';
/** How an answer is packed: brotli, where the browser takes it, makes it a tenth smaller than gzip in the same time. Browsers take it by https and from this computer. */
const PACKERS = {
  br: { once: promisify(brotliCompress), stream: createBrotliCompress, how: { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }, best: { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } } },
  gzip: { once: promisify(gzip), stream: createGzip, how: { level: 5 }, best: { level: 9 } },
};
const packerFor = request => ['br', 'gzip'].find(name => new RegExp(`\\b${name}\\b`).test(request.headers['accept-encoding'] ?? ''));
const LONGEST_LIST = 1 << 20;
const MISSING = 0xffffffff;

/** Null for what nobody is to see: hidden files, and whatever lies outside. */
function fileOf(root, address) {
  return address.split('/').some(part => part.startsWith('.')) || /[\\\0]/.test(address) ? null : join(root, address);
}

/** `program`: the address of esbuild's own server, or null where the program lies built in dist/. */
export function serve(root, port, program) {
  const server = createServer((request, response) => {
    answer(request, response).catch(error => {
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(request.url, error);
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end();
    });
  });

  /** Texts as they were sent before */
  const packed = new Map();

  // People who play together meet here
  introduce(server);

  async function answer(request, response) {
    const { pathname } = new URL(request.url, 'http://localhost');
    let address;
    try { address = decodeURIComponent(pathname); } catch { return response.writeHead(400).end(); }
    if (process.env.STRICT && (address === '/' || address.endsWith('.html'))) response.setHeader('Content-Security-Policy', PROGRAMS);
    if (request.method === 'POST' && address === '/files') return sendPack(request, response);
    if (request.method !== 'GET' && request.method !== 'HEAD') return response.writeHead(405).end();
    if (program && address.startsWith('/dist/')) return sendProgram(pathname, request, response);
    // OWN=FOLDER: what a server keeps behind a password (src/import/ownServer.ts), for whoever works at this computer
    if (address.startsWith('/own/')) return process.env.OWN ? address === '/own/' ? response.writeHead(204).end() : sendFile(address.slice(4), request, response, process.env.OWN) : response.writeHead(404).end();
    return sendFile(address === '/' ? '/index.html' : address, request, response);
  }

  async function sendPack(request, response) {
    let list = '';
    for await (const piece of request) if ((list += piece).length > LONGEST_LIST) return response.writeHead(413).end();
    const addresses = JSON.parse(list);
    const packer = packerFor(request);
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', ...(packer ? { 'Content-Encoding': packer } : {}) });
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
    await (packer ? pipeline(pieces, PACKERS[packer].stream(PACKERS[packer].how), response) : pipeline(pieces, response));
  }

  async function sendProgram(path, request, response) {
    const built = await fetch(program + path);
    const body = Buffer.from(await built.arrayBuffer());
    if (!built.ok) return response.writeHead(built.status, { 'Content-Type': 'text/plain' }).end(body);
    await sendText(body, { 'Content-Type': built.headers.get('content-type') ?? TYPES['.js'], ETag: `"${createHash('sha1').update(body).digest('base64url')}"`, 'Cache-Control': ASK_AGAIN }, request, response);
  }

  async function sendText(body, headers, request, response) {
    if (request.headers['if-none-match'] === headers.ETag) return response.writeHead(304, headers).end();
    const packer = packerFor(request), sent = packer ? await packOnce(body, packer, `${packer} ${request.url} ${headers.ETag}`) : body;
    response.writeHead(200, { ...headers, 'Content-Length': sent.length, Vary: 'Accept-Encoding', ...(packer ? { 'Content-Encoding': packer } : {}) });
    response.end(request.method === 'HEAD' ? undefined : sent);
  }

  /** The program is packed as well as can be, and once: everybody who comes loads it. */
  function packOnce(body, packer, key) {
    if (!packed.has(key)) {
      if (packed.size > 50) packed.clear();
      packed.set(key, PACKERS[packer].once(body, PACKERS[packer].best));
    }
    return packed.get(key);
  }

  async function sendFile(address, request, response, folder = root) {
    const file = fileOf(folder, address), found = file && await stat(file).catch(() => null);
    if (!found?.isFile()) return response.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    const { size, mtimeMs } = found, type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
    const headers = { 'Content-Type': type, ETag: `"${size.toString(36)}-${Math.round(mtimeMs).toString(36)}"`, 'Cache-Control': IS_OF_THE_GAME.test(address) && !IS_LIST.test(address) ? A_DAY : ASK_AGAIN };
    const [, first, last] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '') ?? [];
    // Pictures and sounds are packed already
    if (!first && (/text|json|svg/.test(type) || file.endsWith('.bin'))) return sendText(await readFile(file), headers, request, response);
    if (!first && request.headers['if-none-match'] === headers.ETag) return response.writeHead(304, headers).end();
    const start = Number(first ?? 0), end = Math.min(last ? Number(last) + 1 : size, size);
    if (start > 0 && start >= size) return response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
    response.writeHead(first ? 206 : 200, { ...headers, 'Accept-Ranges': 'bytes', 'Content-Length': end - start, ...(first ? { 'Content-Range': `bytes ${start}-${end - 1}/${size}` } : {}) });
    if (request.method === 'HEAD' || end === start) return response.end();
    await pipeline(createReadStream(file, { start, end: end - 1 }), response);
  }

  return new Promise((resolve, reject) => server.on('error', reject).listen(port, process.env.HOST || '127.0.0.1', () => resolve(server)));
}
