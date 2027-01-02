#!/usr/bin/env python3
"""
Which larger pictures are farthest from the small ones they were made of, the worst first.

  python worst.py SMALL MADE [MADE ...] [--sheet OUT.png] [--count 50]

off: mean difference of 255 when it is made small again. harsh: how much brightness changes from point to point then, 1 is as before.
The sheet shows each small picture beside its larger one; it is the game's, so it stays at home.
"""
import argparse
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

LIGHT = np.array([0.3, 0.59, 0.11])


def shown(path: Path) -> tuple[np.ndarray, np.ndarray]:
    pixels = np.array(Image.open(path).convert('RGBA')).astype(np.float32)
    return pixels[:, :, :3], pixels[:, :, 3]


def measure(job: tuple[Path, Path]) -> tuple[float, float, str]:
    small, large = job
    (was, cover), (now, _) = shown(small), shown(large)
    by = now.shape[0] // was.shape[0]
    now = now.reshape(was.shape[0], by, was.shape[1], by, 3).mean((1, 3))
    # Holes have no colour, and where the house's colour lies the two are written down in different ways
    counts = (cover > 127) & ~((was[:, :, 0] < 9) & (was[:, :, 1] < 9) & (was[:, :, 2] > 16)) if '=' in small.stem else cover > 127
    if counts.sum() < 16:
        return 0, 1, small.stem
    steps = lambda image: sum((np.abs(np.diff(image @ LIGHT, axis=side)) * (counts[1:] & counts[:-1] if side == 0 else counts[:, 1:] & counts[:, :-1])).sum() for side in (0, 1))
    return float(np.abs(now - was)[counts].mean()), float(steps(now) / max(steps(was), 1)), small.stem


def main() -> None:
    ask = argparse.ArgumentParser()
    ask.add_argument('small', type=Path)
    ask.add_argument('made', type=Path, nargs='+')
    ask.add_argument('--sheet', type=Path)
    ask.add_argument('--count', type=int, default=50)
    args = ask.parse_args()
    large = {path.stem: path for folder in args.made for path in folder.glob('*.png')}
    with ProcessPoolExecutor(5) as pool:
        all_ = list(pool.map(measure, [(args.small / f'{name}.png', path) for name, path in large.items()], chunksize=16))
    off, harsh = sorted(o for o, _, _ in all_), sorted(h for _, h, _ in all_)
    print(f'{len(all_)} pictures. off: middle {off[len(off) // 2]:.2f}, most {off[-1]:.2f}. harsh: middle {harsh[len(harsh) // 2]:.3f}, most {harsh[-1]:.3f}, above 1.15: {sum(h > 1.15 for h in harsh)}')
    worst = sorted(all_, key=lambda each: -(each[0] / 4 + max(0, each[1] - 1) * 4))[:args.count]
    for o, h, name in worst[:12]:
        print(f'  {name}  off {o:.2f}  harsh {h:.3f}')
    if args.sheet:
        size, across = 150, 5
        sheet = Image.new('RGB', (across * (2 * size + 12), -(-len(worst) // across) * (size + 16)), (40, 40, 40))
        pen = ImageDraw.Draw(sheet)
        for i, (_, _, name) in enumerate(worst):
            x, y = i % across * (2 * size + 12), i // across * (size + 16)
            pen.text((x, y + 1), name[:40], fill='white')
            for k, (path, how) in enumerate([(args.small / f'{name}.png', Image.NEAREST), (large[name], Image.LANCZOS)]):
                picture = Image.open(path).convert('RGB')
                picture.thumbnail((size, size)) if picture.width > size else None
                sheet.paste(picture.resize((size, max(1, size * picture.height // picture.width)) if picture.height <= picture.width else (max(1, size * picture.width // picture.height), size), how), (x + k * (size + 2), y + 14))
        sheet.save(args.sheet)


if __name__ == '__main__':
    main()
