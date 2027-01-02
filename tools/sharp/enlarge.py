#!/usr/bin/env python3
"""
Makes the game's own pictures four times as wide and high, for the owner of the discs. What comes out is made from the
game's files: it belongs beside them, behind the password, and never into this repository.

  python enlarge.py SMALL NETS OUT [--ways mix,general] [--names FILE or a,b,c] [--part 0/3] [--threads 5]

SMALL  the pictures as the engine reads them, from tools/sharp/list.ts      NETS  general.pth, pbrify.pth, x4plus.pth
OUT/WAY/NAME.png: colour, and in alpha what the picture's own alpha means (src/rendering/original/Shelf.ts, splitHouse).
Goes on where it stopped. Needs torch, spandrel, numpy, pillow.

A picture goes through the nets in layers, each without holes: colour, cover, where the house's colour is, how strong it is.
"""
import argparse
import sys
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

BY = 4
RIM = 12
NETS = {'general': ['general'], 'pbrify': ['pbrify'], 'large': ['x4plus'], 'mix': ['general', 'pbrify'], 'both': ['x4plus', 'pbrify']}


def read(path: Path) -> np.ndarray:
    return np.array(Image.open(path).convert('RGBA'))


def tensor(a: np.ndarray) -> torch.Tensor:
    a = a.astype(np.float32)
    return torch.from_numpy(a[None, None] if a.ndim == 2 else a.transpose(2, 0, 1)[None].copy())


def grown(values: torch.Tensor, known: torch.Tensor) -> torch.Tensor:
    """Where nothing is known the nearest known values grow in."""
    if known.all() or not known.any():
        return values
    have, out = known.float(), values * known.float()
    kernel = torch.ones(1, 1, 3, 3)
    while have.min() == 0:
        near = F.conv2d(F.pad(have, (1,) * 4, mode='circular'), kernel)
        total = F.conv2d(F.pad(out, (1,) * 4, mode='circular'), kernel.expand(out.shape[1], 1, 3, 3), groups=out.shape[1])
        fresh = (have == 0) & (near > 0)
        out = torch.where(fresh, total / near.clamp(min=1), out)
        have = torch.where(fresh, torch.ones_like(have), have)
    return out


def repeats(x: torch.Tensor, side: int) -> bool:
    """Whether the picture goes on at its other side: the step across the edge is no larger than those beside it."""
    x = x if side == 3 else x.transpose(2, 3)
    if x.shape[3] < 8:
        return True
    across = (x[..., 0] - x[..., -1]).abs().mean()
    beside = (torch.cat([x[..., 1] - x[..., 0], x[..., -1] - x[..., -2], x[..., 2] - x[..., 1]])).abs().mean()
    return bool(across < beside * 1.6 + 0.008)


def rimmed(x: torch.Tensor, ways: tuple[bool, bool]) -> torch.Tensor:
    """With what lies around it: itself again, or itself in the mirror."""
    for side, tiles in zip((3, 2), ways):
        size, at = x.shape[side], torch.arange(-RIM, x.shape[side] + RIM)
        at = at % size if tiles else torch.where(at % (2 * size) < size, at % (2 * size), 2 * size - 1 - at % (2 * size))
        x = x.index_select(side, at)
    return x


def smooth(x: torch.Tensor, ways: tuple[bool, bool]) -> torch.Tensor:
    cut = RIM * BY
    return F.interpolate(rimmed(x, ways), scale_factor=BY, mode='bicubic', align_corners=False)[..., cut:-cut, cut:-cut]


def blur(x: torch.Tensor, wide: float, ways: tuple[bool, bool]) -> torch.Tensor:
    reach = min(RIM, max(1, int(wide * 3)))
    line = torch.exp(-torch.arange(-reach, reach + 1).float() ** 2 / (2 * wide * wide))
    line = (line / line.sum()).expand(x.shape[1], 1, -1)
    x = rimmed(x, ways)
    x = F.conv2d(x, line[:, :, None, :], groups=x.shape[1])
    x = F.conv2d(x, line[:, :, :, None], groups=x.shape[1])
    spare = RIM - reach
    return x[..., spare:x.shape[2] - spare, spare:x.shape[3] - spare] if spare else x


def held(large: torch.Tensor, small: torch.Tensor, ways: tuple[bool, bool]) -> torch.Tensor:
    """Made small again it is the picture that it was."""
    for _ in range(2):
        large = (large + smooth(small - F.avg_pool2d(large, BY), ways)).clamp(0, 1)
    return large


def within(large: torch.Tensor, small: torch.Tensor, ways: tuple[bool, bool], beyond: float) -> torch.Tensor:
    """No point is brighter or darker than those around it were, but for a little: nothing rings, nothing is invented."""
    around = F.pad(rimmed(small, ways), (0,) * 4)[..., RIM - 1:-RIM + 1, RIM - 1:-RIM + 1]
    most, least = F.max_pool2d(around, 3, 1), -F.max_pool2d(-around, 3, 1)
    room = (most - least) * beyond + 2 / 255
    grow = lambda x: F.interpolate(x, scale_factor=BY, mode='nearest')
    return torch.minimum(torch.maximum(large, grow(least - room)), grow(most + room)).clamp(0, 1)


class Enlarger:
    def __init__(self, folder: Path):
        self.folder, self.nets, self.seen = folder, {}, {}

    def net(self, name: str):
        if name not in self.nets:
            import spandrel
            self.nets[name] = spandrel.ModelLoader(device='cpu').load_from_file(str(self.folder / f'{name}.pth')).model.eval()
        return self.nets[name]

    def by_net(self, name: str, x: torch.Tensor, ways: tuple[bool, bool]) -> torch.Tensor:
        """Several ways of one picture share what a net made."""
        key = (name, x.shape, x.numpy().tobytes())
        if key not in self.seen:
            cut = RIM * BY
            self.seen[key] = self.net(name)(rimmed(x, ways))[..., cut:-cut, cut:-cut].clamp(0, 1)
        return self.seen[key]

    def colour(self, way: str, x: torch.Tensor, ways: tuple[bool, bool]) -> torch.Tensor:
        if way == 'smooth':
            return smooth(x, ways).clamp(0, 1)
        made = sum(self.by_net(name, x, ways) for name in NETS[way]) / len(NETS[way])
        return within(held(made, x, ways), x, ways, 0.15)

    def mask(self, way: str, x: torch.Tensor, ways: tuple[bool, bool]) -> torch.Tensor:
        if x.min() == x.max():
            return x.repeat_interleave(BY, 2).repeat_interleave(BY, 3)
        if way == 'smooth':
            return smooth(x, ways).clamp(0, 1)
        return self.by_net('general', x.expand(1, 3, -1, -1), ways).mean(1, keepdim=True)

    def picture(self, way: str, name: str, pixels: np.ndarray) -> np.ndarray:
        colour, alpha = tensor(pixels[:, :, :3] / 255), tensor(pixels[:, :, 3] / 255)
        ways = (repeats(colour, 3), repeats(colour, 2))
        if '=' not in name:
            solid = alpha > 0
            out = self.colour(way, grown(colour, solid), ways)
            return assembled(out, self.mask(way, alpha, ways))
        solid = alpha >= 0.5
        r, g, b = (pixels[:, :, k] for k in range(3))
        house = tensor((r < 9) & (g < 9) & (b > 16)).bool() & solid
        cover = self.mask(way, solid.float(), ways)
        if not house.any():
            return assembled(self.colour(way, grown(colour, solid), ways), cover * 128 / 255)
        strength = self.colour(way, grown(colour[:, 2:3], house).expand(1, 3, -1, -1).contiguous(), ways).mean(1, keepdim=True)
        share = self.mask(way, house.float(), ways)
        paint = self.colour(way, grown(colour, solid & ~house), ways) * (1 - share) if (solid & ~house).any() else torch.zeros_like(smooth(colour, ways))
        return assembled(paint, torch.where(cover < 0.5, torch.zeros_like(cover), (128 + 127 * share * strength) / 255))


def assembled(colour: torch.Tensor, alpha: torch.Tensor) -> np.ndarray:
    both = torch.cat([colour, alpha], 1)[0].permute(1, 2, 0).clamp(0, 1)
    return (both * 255).round().byte().numpy()


def main() -> None:
    ask = argparse.ArgumentParser()
    ask.add_argument('small', type=Path)
    ask.add_argument('nets', type=Path)
    ask.add_argument('out', type=Path)
    ask.add_argument('--ways', default='mix')
    ask.add_argument('--names', default='')
    ask.add_argument('--part', default='0/1')
    ask.add_argument('--threads', type=int, default=5)
    args = ask.parse_args()
    torch.set_num_threads(args.threads)
    files = {f.stem: f for f in args.small.glob('*.png')}
    if args.names and Path(args.names).is_file():
        # One name a line, since some hold a space; several in a line where none does
        wanted = [name for line in Path(args.names).read_text().splitlines() for name in ([line] if line in files else line.split())]
    else:
        wanted = args.names.split(',') if args.names else list(files)
    wanted = [name.lower().removesuffix('.tga') for name in wanted]
    for name in [name for name in wanted if name not in files]:
        print('there is no', name, file=sys.stderr)
    nth, of = map(int, args.part.split('/'))
    # The largest first, in turn to each part: so all end at about the same time
    todo = sorted((name for name in wanted if name in files), key=lambda name: (-files[name].stat().st_size, name))[nth::of]
    enlarger = Enlarger(args.nets)
    with torch.inference_mode():
        for count, name in enumerate(todo, 1):
            pixels = None
            for way in args.ways.split(','):
                to = args.out / way / f'{name}.png'
                if to.exists():
                    continue
                to.parent.mkdir(parents=True, exist_ok=True)
                pixels = read(files[name]) if pixels is None else pixels
                half = to.with_suffix('.half')
                Image.fromarray(enlarger.picture(way, name, pixels)).save(half, 'PNG', compress_level=1)
                half.rename(to)
            enlarger.seen.clear()
            if count % 50 == 0 or count == len(todo):
                print(f'{count} of {len(todo)}', flush=True)


if __name__ == '__main__':
    main()
