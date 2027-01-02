#!/usr/bin/env python3
"""
Presses what enlarge.py has made into the set that lies behind the owner's password, beside his discs' files: OUT/index.json and
one AVIF a picture, colour above and, where there are holes or the colour of a house, alpha as grey below.

  python pack.py OUT MADE [MADE ...] [--quality 70]        MADE: OUT/WAY of enlarge.py

The pictures are the game's: never into this repository, and never where everybody can have them.
"""
import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

ask = argparse.ArgumentParser()
ask.add_argument('out', type=Path)
ask.add_argument('made', type=Path, nargs='+')
ask.add_argument('--quality', type=int, default=70)
args = ask.parse_args()
out, quality = args.out, args.quality
out.mkdir(parents=True, exist_ok=True)


def press(path: Path) -> tuple[str, dict, int]:
    pixels = np.array(Image.open(path).convert('RGBA'))
    has_alpha = bool((pixels[:, :, 3] < 255).any())
    parts = [pixels[:, :, :3]] + ([np.repeat(pixels[:, :, 3:], 3, 2)] if has_alpha else [])
    # '%' and '=' in a name would be read as something else in an address
    file = ''.join(c if c.isalnum() or c in '-_' else f'~{ord(c):02x}' for c in path.stem) + '.avif'
    Image.fromarray(np.concatenate(parts)).save(out / file, quality=quality, subsampling='4:4:4', speed=6)
    return path.stem, {'file': file, 'hasAlpha': has_alpha}, (out / file).stat().st_size


with ThreadPoolExecutor(5) as pool:
    done = list(pool.map(press, sorted(path for folder in args.made for path in folder.glob('*.png'))))
(out / 'index.json').write_text(json.dumps({'pictures': {name: entry for name, entry, _ in done}}))
print(f'{len(done)} pictures, {sum(size for *_, size in done) / 1e6:.2f} MB in {out}')
