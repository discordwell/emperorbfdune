#!/usr/bin/env python3
"""
Convert every extracted TGA texture to PNG in assets/textures/.

Usage:
    python3 tools/convert_textures.py [texture_dir] [output_dir]
"""

import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

PROJECT_ROOT = Path(__file__).resolve().parent.parent


def convert(tga: Path, png: Path) -> bool:
    """Magenta is transparent."""
    try:
        pixels = np.array(Image.open(tga).convert('RGBA'))
        pixels[(pixels[:, :, :3] == (255, 0, 255)).all(axis=2), 3] = 0
        Image.fromarray(pixels).save(png)
        return True
    except Exception as error:
        print(f'  {tga} cannot be converted: {error}')
        return False


def web_name(tga: Path) -> str:
    """'%' would be read as an escape in an address."""
    return tga.stem.replace('%', '_pct_') + '.png'


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else PROJECT_ROOT / 'extracted/3DDATA0001/Textures'
    dst = Path(sys.argv[2]) if len(sys.argv) > 2 else PROJECT_ROOT / 'assets/textures'
    dst.mkdir(parents=True, exist_ok=True)
    tgas = [f for f in src.iterdir() if f.suffix.lower() == '.tga']
    with ProcessPoolExecutor() as pool:
        done = sum(pool.map(convert, tgas, [dst / web_name(f) for f in tgas], chunksize=16))
    print(f"{done} of {len(tgas)} textures converted -> {dst}")


if __name__ == '__main__':
    main()
