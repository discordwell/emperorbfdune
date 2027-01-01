// Writes the lists of the original files that the browser may ask for by name: models, pictures and films.
import { existsSync, readdirSync, writeFileSync } from 'fs';
import { join } from 'path';

const root = join(import.meta.dirname, '..');
const models = join(root, 'extracted', '3DDATA0001');
const maps = join(root, 'extracted', 'MAPS0001');

const files = readdirSync(models, { recursive: true }).map(String).filter(name => /\.(xbf|tga)$/i.test(name));
// One file names the folder of a map, and the game finds the others beside it
for (const folder of readdirSync(maps)) if (folder.startsWith('#')) files.push(`MAPS0001/${folder}/texture.dat`);
files.sort();

const list = join(root, 'assets', 'models', 'original.json');
writeFileSync(list, JSON.stringify(files));
console.log(`${files.length} original files listed in ${list}`);

// The opening films lie on the first disc, those of each house on its own. Any of them may be missing.
const films = ['gamedata/data/MOVIES', 'extracted/AT/MOVIES0001', 'extracted/HK/MOVIES0001', 'extracted/OR/MOVIES0001']
  .filter(folder => existsSync(join(root, folder)))
  .flatMap(folder => readdirSync(join(root, folder)).filter(name => /\.bik$/i.test(name)).map(name => `/${folder}/${name}`));
writeFileSync(join(root, 'assets', 'models', 'films.json'), JSON.stringify(films));
console.log(`${films.length} films listed`);
