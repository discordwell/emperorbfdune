/**
 * Makes the folder game/ that a web server holds for its owner behind a password (src/import/ownServer.ts), out of his discs:
 * the same parts that the page takes out of them, and list.json. What the first minute needs comes first.
 *
 *   npx tsx tools/own-folder.ts OUT EMPEROR1.iso EMPEROR2.iso EMPEROR3.iso EMPEROR4.iso
 *
 * The files are the game's own: they belong behind the password, and never into this repository or onto an open server.
 */
import { createWriteStream, openAsBlob } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ServerFile } from '../src/import/ownServer';
import { PARTS, recognise, stateOf } from '../src/import/recognise';

/** The lists, the texts and the rules, then what stands in every battle, the large ground and films last. */
const ORDER = [
  /\.RFH$/, /^(MODEL|UI|STRINGS|CAMPAIGN|MISSIONS|AI)0001\.RFD$/, /\.TXT$/, /^3DDATA/, /^MUSIC\.BAG$/, /^AUDIO\.BAG$/, /^MAPS/, /^DIALOG\.BAG$/, /^[^AHO]\w*\.BIK$/,
  ...['AT', 'HK', 'OR'].flatMap(house => [new RegExp(`^MUSIC-${house}`), new RegExp(`^DIALOG-${house}`), new RegExp(`^${house[0]}\\d.*\\.BIK$`)]),
];
const rank = (name: string): number => ORDER.findIndex(names => names.test(name));

const [out, ...discs] = process.argv.slice(2);
if (!out || discs.length === 0) {
  console.error('npx tsx tools/own-folder.ts OUT EMPEROR1.iso EMPEROR2.iso EMPEROR3.iso EMPEROR4.iso');
  process.exit(1);
}

const found = await recognise(await Promise.all(discs.map(async path => ({ path: basename(path), blob: await openAsBlob(path) }))));
const wanted = [...found].filter(([name]) => PARTS.some(({ owns }) => owns(name))).sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b));
await mkdir(join(out, 'game'), { recursive: true });
const list: ServerFile[] = [];
for (const [name, blob] of wanted) {
  const path = join(out, 'game', name);
  const there = await stat(path).catch(() => null);
  if (there?.size !== blob.size) await pipeline(Readable.fromWeb(blob.stream() as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(path));
  list.push({ name, title: PARTS.find(({ owns }) => owns(name))!.title, file: `game/${name}`, size: blob.size });
}
await writeFile(join(out, 'game', 'list.json'), JSON.stringify(list));

const kept = { files: new Map(wanted as [string, File][]), lacking: new Set<string>(), away: new Map() };
const megabytes = (files: ServerFile[]): string => `${Math.round(files.reduce((sum, { size = 0 }) => sum + size, 0) / 1e6)} MB`;
for (const { id, title, owns } of PARTS) console.log(`${title}: ${stateOf(id, kept)}, ${megabytes(list.filter(({ name }) => owns(name)))}`);
console.log(`All: ${list.length} files, ${megabytes(list)} in ${join(out, 'game')}`);
