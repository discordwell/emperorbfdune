#!/usr/bin/env python3
"""
Teaches a small net what the two large ones of enlarge.py make together, so that a player's browser can do it by itself.

  python learn.py samples NETS PICTURES WORK --seconds 55     again and again, each time some more samples
  python learn.py learn WORK NAME --channels 32 --layers 10 --steps 20000 --seconds 55     again and again, until it says done
  python learn.py write WORK NAME OUT                         the net for src/rendering/enlarge/net.ts

PICTURES: free photographs of materials (CC0, e.g. Poly Haven and ambientCG, as JPEG, about 1024 points wide). The rest of the
samples is drawn here: plates, grilles, pipes, letters, masks. The net never sees a picture of the game, so it holds nothing of it.
NETS: general.pth and pbrify.pth, whose mean is the "mix" of enlarge.py.
"""
import argparse
import math
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.multiprocessing as mp
import torch.nn.functional as F
from PIL import Image, ImageDraw

BY = 4
SIZE = 96
# So many of the samples, the first ones, are only for the test
TEST = 32


class Draw:
    """Small pictures as a game of 2001 has them: shrunken photographs, sheets of painted parts, masks."""

    def __init__(self, folder: Path, seed: int):
        self.random = np.random.default_rng(seed)
        together = folder / 'together.npy'
        if not together.exists():
            np.save(together, np.stack([np.asarray(Image.open(f).convert('RGB').resize((1024, 1024), Image.BOX)) for f in sorted(folder.glob('*.jpg'))]))
        self.photos = np.load(together, mmap_mode='r')

    def photo(self, size: int) -> np.ndarray:
        r = self.random
        cut = int(min(1024, size * 2 ** r.uniform(1, 3.6)))
        x, y = r.integers(0, 1025 - cut, 2)
        part = Image.fromarray(self.photos[r.integers(len(self.photos)), y:y + cut, x:x + cut]).resize((size, size), [Image.BOX, Image.BICUBIC, Image.BILINEAR][r.integers(3)])
        a = np.asarray(part, np.float32) / 255
        if r.random() < 0.6:
            a = (a - a.mean()) * r.uniform(0.6, 1.9) + r.uniform(0.15, 0.75)
        if r.random() < 0.5:
            a = a * r.uniform(0.5, 1.3, 3).astype(np.float32)
        return a.clip(0, 1)

    def part(self, w: int, h: int) -> np.ndarray:
        """A plate with something on it, drawn four times as large and made small."""
        r, k = self.random, 4
        W, H = w * k, h * k
        base = r.uniform(0.05, 0.9) * r.uniform(0.75, 1.25, 3)
        y, x = np.mgrid[0:H, 0:W].astype(np.float32)
        a = np.ones((H, W, 3), np.float32) * base
        if r.random() < 0.5:  # a pipe or a dome
            t = (x / W if r.random() < 0.5 else y / H) * r.integers(1, 4) % 1
            a *= (0.35 + 1.1 * np.sin(np.pi * t) ** r.uniform(0.6, 3))[..., None]
        elif r.random() < 0.5:
            a *= (1 + r.uniform(-0.5, 0.5) * (x / W) + r.uniform(-0.5, 0.5) * (y / H))[..., None]
        image = Image.fromarray((a.clip(0, 1) * 255).astype(np.uint8))
        pen = ImageDraw.Draw(image)
        shade = lambda f: tuple(int(c) for c in (base * f * 255).clip(0, 255))
        any_colour = lambda: tuple(int(c) for c in r.integers(0, 256, 3))
        for _ in range(r.integers(1, 6)):
            x0, y0 = r.integers(0, W), r.integers(0, H)
            x1, y1 = x0 + r.integers(k, W), y0 + r.integers(k, H)
            wide, kind = int(r.integers(1, 3) * k), r.integers(8)
            colour = any_colour() if r.random() < 0.3 else shade(r.uniform(0.1, 1.8))
            if kind == 0:
                pen.rectangle((x0, y0, x1, y1), fill=colour)
            elif kind == 1:  # a raised edge: light above, dark below
                pen.rectangle((x0, y0, x1, y1), outline=shade(0.4), width=wide)
                pen.line((x0, y1, x0, y0, x1, y0), fill=shade(1.7), width=wide)
            elif kind == 2:
                pen.ellipse((x0, y0, x0 + (y1 - y0), y1), fill=colour, outline=shade(0.4), width=wide)
            elif kind == 3:  # a grille
                step = int(r.integers(2, 6) * k)
                for at in range(0, 2 * max(W, H), step):
                    pen.line((x0 + at, y0, x0 + at, y1) if W > H else (x0, y0 + at, x1, y0 + at), fill=colour, width=max(k, step // 2))
            elif kind == 4:
                pen.line((x0, y0, r.integers(0, W), r.integers(0, H)), fill=colour, width=wide)
            elif kind == 5:
                step = int(r.integers(4, 12) * k)
                for at in range(0, W, step):
                    pen.ellipse((at, y0, at + k * 1.5, y0 + k * 1.5), fill=colour)
            elif kind == 6:
                pen.text((x0 // 2, y0 // 2), ''.join(chr(c) for c in r.integers(48, 91, 4)), fill=colour, font_size=int(r.integers(6, 22) * k))
            else:
                pen.line((0, y0, W, y0), fill=shade(0.35), width=k)
                pen.line((0, y0 + k, W, y0 + k), fill=shade(1.5), width=k)
        a = np.asarray(image.resize((w, h), Image.BOX), np.float32) / 255
        if r.random() < 0.7:
            dirt = self.photo(max(w, h, 16))[:h, :w].mean(2, keepdims=True)
            a = a * (1 + (dirt - dirt.mean()) * r.uniform(0.3, 1.6))
        return a.clip(0, 1)

    def sheet(self, size: int) -> np.ndarray:
        r = self.random
        a, cell = np.zeros((size, size, 3), np.float32), int(r.choice([16, 32, 48, 64]))
        shift = r.integers(0, cell, 2)
        for y in range(-shift[0], size, cell):
            for x in range(-shift[1], size, cell):
                part = self.part(cell, cell) if r.random() < 0.8 else self.photo(cell)
                t, l = max(0, -y), max(0, -x)
                b, e = min(cell, size - y), min(cell, size - x)
                a[y + t:y + b, x + l:x + e] = part[t:b, l:e]
        return a

    def mask(self, size: int) -> np.ndarray:
        r, k = self.random, 3
        image = Image.new('L', (size * k, size * k), 255 * int(r.random() < 0.4))
        pen = ImageDraw.Draw(image)
        for _ in range(r.integers(4, 24)):
            x0, y0 = r.integers(0, size * k, 2)
            w, h = (2 ** r.uniform(1, 5.5, 2) * k).astype(int)
            fill, kind = int(255 * (r.random() < 0.5)), r.integers(5)
            if kind < 2:
                pen.rectangle((x0, y0, x0 + w, y0 + h), fill=fill)
            elif kind == 2:
                pen.ellipse((x0, y0, x0 + w, y0 + h), fill=fill)
            elif kind == 3:
                pen.line((x0, y0, *r.integers(0, size * k, 2)), fill=fill, width=int(r.integers(1, 6) * k))
            else:
                pen.polygon([tuple(p) for p in (np.array([x0, y0]) + r.integers(-30 * k, 30 * k, (4, 2)))], fill=fill)
        a = np.asarray(image.resize((size, size), Image.BOX), np.float32) / 255
        if r.random() < 0.3:
            noise = self.photo(size).mean(2)
            a = np.where(noise > np.quantile(noise, r.uniform(0.3, 0.7)), a, 1 - a)
        a = (a >= 0.5).astype(np.float32) if r.random() < 0.8 else a
        return np.repeat(a[..., None], 3, 2)

    def one(self) -> tuple[np.ndarray, bool]:
        r, what = self.random, self.random.random()
        if what > 0.85:
            return (self.mask(SIZE) * 255).round().astype(np.uint8), True
        a = self.photo(SIZE) if what < 0.4 else self.sheet(SIZE)
        if r.random() < 0.3:  # sharpened, as many of those years were
            soft = np.asarray(Image.fromarray((a * 255).astype(np.uint8)).resize((SIZE // 2,) * 2, Image.BOX).resize((SIZE,) * 2, Image.BILINEAR), np.float32) / 255
            a = a + (a - soft) * r.uniform(0.2, 0.9)
        image = Image.fromarray((a.clip(0, 1) * 255).round().astype(np.uint8))
        if r.random() < 0.4:
            image = image.quantize(int(r.choice([64, 128, 256])), dither=Image.Dither.FLOYDSTEINBERG if r.random() < 0.5 else Image.Dither.NONE).convert('RGB')
        return np.asarray(image), False


def samples(args) -> None:
    import spandrel
    begin = time.time()
    nets = {name: spandrel.ModelLoader(device='cpu').load_from_file(str(args.nets / f'{name}.pth')).model.eval() for name in ('general', 'pbrify')}
    folder = args.work / 'samples'
    folder.mkdir(parents=True, exist_ok=True)
    nth = len(list(folder.glob('*.npz')))
    draw = Draw(args.pictures, nth)
    while time.time() - begin < args.seconds:
        small, masks = zip(*(draw.one() for _ in range(8)))
        x = torch.from_numpy(np.stack(small).transpose(0, 3, 1, 2).astype(np.float32) / 255)
        which = torch.tensor(masks)
        with torch.inference_mode():
            large = nets['general'](x).clamp(0, 1)
            if not which.all():
                large[~which] = (large[~which] + nets['pbrify'](x[~which]).clamp(0, 1)) / 2
        half = folder / f'{nth:04}.half'
        with half.open('wb') as file:
            np.savez(file, small=np.stack(small), large=(large * 255).round().byte().numpy(), masks=np.array(masks))
        half.rename(folder / f'{nth:04}.npz')
        nth += 1
    print(nth * 8, 'samples')


class Small(nn.Module):
    """Plain layers of 3 by 3 without a rim of zeros: each takes one point away on every side, so the picture needs as many points around it as there are layers."""

    def __init__(self, channels: int, layers: int):
        super().__init__()
        self.shape = (channels, layers)
        ends = [3] + [channels] * (layers - 1) + [3 * BY * BY]
        self.kernels = nn.ParameterList(nn.Parameter(torch.empty(b, a, 3, 3)) for a, b in zip(ends, ends[1:]))
        self.points = nn.ParameterList(nn.Parameter(torch.zeros(b, a, 1, 1)) for a, b in zip(ends, ends[1:]))
        self.shifts = nn.ParameterList(nn.Parameter(torch.zeros(b)) for b in ends[1:])
        self.slopes = nn.ParameterList(nn.Parameter(torch.full((b,), 0.1)) for b in ends[1:-1])
        for kernel in self.kernels:
            nn.init.kaiming_normal_(kernel, a=0.1)
            kernel.data *= 0.5
        self.kernels[-1].data *= 0.1

    def joined(self, nth: int) -> torch.Tensor:
        """What is learned as three branches, a field, a point and the way past, is one field of 3 by 3 in the end."""
        kernel = self.kernels[nth] + F.pad(self.points[nth], (1,) * 4)
        if kernel.shape[0] == kernel.shape[1]:
            kernel = kernel + F.pad(torch.eye(kernel.shape[0])[..., None, None], (1,) * 4)
        return kernel

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        edge = len(self.kernels)
        plain = x[..., edge:-edge, edge:-edge]
        for nth in range(len(self.kernels)):
            x = F.conv2d(x, self.joined(nth), self.shifts[nth])
            if nth < len(self.slopes):
                x = F.prelu(x, self.slopes[nth])
        return F.pixel_shuffle(x, BY) + F.interpolate(plain, scale_factor=BY, mode='nearest')


def held(large: torch.Tensor, small: torch.Tensor) -> torch.Tensor:
    """As enlarge.py holds it, but for the edges."""
    for _ in range(2):
        large = (large + F.interpolate(small - F.avg_pool2d(large, BY), scale_factor=BY, mode='bicubic')).clamp(0, 1)
    around = F.pad(small, (1,) * 4, mode='replicate')
    most, least = F.max_pool2d(around, 3, 1), -F.max_pool2d(-around, 3, 1)
    room = (most - least) * 0.15 + 2 / 255
    grow = lambda x: F.interpolate(x, scale_factor=BY, mode='nearest')
    return torch.minimum(torch.maximum(large, grow(least - room)), grow(most + room))


def steps(x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
    return x[..., 1:] - x[..., :-1], x[..., 1:, :] - x[..., :-1, :]


def crisp(x: torch.Tensor) -> torch.Tensor:
    """How steep the edges are, in the middle of each 8 by 8 points. A small net that is unsure makes them all too soft."""
    across, down = steps(x)
    return (F.avg_pool2d(across[..., :-1, :] ** 2 + down[..., :-1] ** 2, 8) + 1e-5).sqrt()


def distance(made: torch.Tensor, wanted: torch.Tensor, small: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
    a, b = held(made, small), held(wanted, small)
    after = (a - b).abs().mean()
    edges = sum((p - q).abs().mean() for p, q in zip(steps(a), steps(b)))
    return after + 0.5 * edges + 0.5 * (crisp(a) - crisp(b)).abs().mean() + 0.25 * (made - wanted).abs().mean(), after


def learn(args) -> None:
    begin = time.time()
    path = args.work / f'{args.name}.pt'
    files = sorted((args.work / 'samples').glob('*.npz'))
    sets = [np.load(file) for file in files]
    small, large = (torch.from_numpy(np.concatenate([s[k] for s in sets])) for k in ('small', 'large'))
    small = small.permute(0, 3, 1, 2)
    kept = torch.load(path, weights_only=True) if path.exists() else None
    channels, layers = kept['shape'] if kept else (args.channels, args.layers)
    net = Small(channels, layers)
    mean = Small(channels, layers)
    best = torch.optim.Adam(net.parameters(), 1e-3, betas=(0.9, 0.99))
    step = 0
    if kept:
        net.load_state_dict(kept['net']); mean.load_state_dict(kept['mean']); best.load_state_dict(kept['best']); step = kept['step']
    else:
        mean.load_state_dict(net.state_dict())

    def part(chance: np.random.Generator) -> tuple:
        xs, ys = [], []
        for nth in chance.integers(TEST, len(small), 3):
            cut = 44 + 2 * layers
            at, to = (int(v) for v in chance.integers(0, SIZE - cut + 1, 2))
            x = small[nth, :, at:at + cut, to:to + cut]
            down, across = ((v + layers) * BY for v in (at, to))
            y = large[nth, :, down:down + 44 * BY, across:across + 44 * BY]
            if chance.random() < 0.5:
                x, y = x.flip(1), y.flip(1)
            if chance.random() < 0.5:
                x, y = x.flip(2), y.flip(2)
            if chance.random() < 0.5:
                x, y = x.transpose(1, 2), y.transpose(1, 2)
            mixed = torch.from_numpy(chance.permutation(3))
            xs.append(x[mixed]); ys.append(y[mixed])
        x, y = torch.stack(xs).float() / 255, torch.stack(ys).float() / 255
        with torch.autocast('cpu', torch.bfloat16):
            made = net(x)
        loss, after = distance(made.float(), y, x[..., layers:-layers, layers:-layers])
        return torch.autograd.grad(loss, list(net.parameters())), loss.item(), after.item()

    # Each processor has some samples to itself, in a process of its own: on a busy machine that is far quicker than all at one layer
    grads = [torch.zeros(args.threads, *p.shape).share_memory_() for p in net.parameters()]
    told = torch.zeros(args.threads, 2).share_memory_()
    net.share_memory()
    turn = mp.Barrier(args.threads + 1)

    def hand(nth: int) -> None:
        torch.set_num_threads(1)
        chance = np.random.default_rng((step, nth))
        while True:
            turn.wait()
            made, loss, after = part(chance)
            for to, grad in zip(grads, made):
                to[nth] = grad
            told[nth] = torch.tensor([loss, after])
            turn.wait()

    hands = [mp.Process(target=hand, args=(nth,), daemon=True) for nth in range(args.threads)]
    for one in hands:
        one.start()
    loss_sum = after_sum = count = 0
    while step < args.steps and time.time() - begin < args.seconds:
        for group in best.param_groups:
            group['lr'] = args.rate * min(1, step / 300) * (0.5 + 0.5 * math.cos(math.pi * step / args.steps)) + 1e-6
        turn.wait()
        turn.wait()
        for p, each in zip(net.parameters(), grads):
            p.grad = each.mean(0)
        nn.utils.clip_grad_norm_(net.parameters(), 1)
        best.step()
        step += 1
        with torch.no_grad():
            for a, b in zip(mean.parameters(), net.parameters()):
                a.lerp_(b, 1 / min(step + 1, 500))
        loss_sum += told[:, 0].mean().item(); after_sum += told[:, 1].mean().item(); count += 1
    for one in hands:
        one.terminate()
    half = path.with_suffix('.half')
    torch.save({'shape': (channels, layers), 'net': net.state_dict(), 'mean': mean.state_dict(), 'best': best.state_dict(), 'step': step}, half)
    half.rename(path)
    with torch.inference_mode():
        x, y = small[:TEST].float() / 255, large[:TEST].float() / 255
        edge, far = layers, layers * BY
        tried = distance(mean(x), y[..., far:-far, far:-far], x[..., edge:-edge, edge:-edge])[1].item()
        plain = distance(F.interpolate(x, scale_factor=BY, mode='bicubic')[..., far:-far, far:-far], y[..., far:-far, far:-far], x[..., edge:-edge, edge:-edge])[1].item()
    print(f'{args.name}: step {step} of {args.steps}, {count} now, loss {loss_sum / max(1, count):.5f}, held {255 * after_sum / max(1, count):.3f}; test {255 * tried:.3f} of 255, bicubic {255 * plain:.3f}{"  done" if step >= args.steps else ""}')


def write(args) -> None:
    """Channels and layers as 32-bit numbers, then for each layer its field (to, from, down, across), shifts and slopes as 16-bit floats."""
    kept = torch.load(args.work / f'{args.name}.pt', weights_only=True)
    channels, layers = kept['shape']
    net = Small(channels, layers)
    net.load_state_dict(kept['mean'])
    out = [np.array([channels, layers], '<u4').tobytes()]
    with torch.inference_mode():
        for nth in range(layers):
            for part in (net.joined(nth), net.shifts[nth], *([net.slopes[nth]] if nth < layers - 1 else [])):
                out.append(part.numpy().astype('<f2').tobytes())
    args.out.write_bytes(b''.join(out))
    print(args.out.stat().st_size, 'bytes')


def main() -> None:
    ask = argparse.ArgumentParser()
    does = ask.add_subparsers(dest='does', required=True)
    one = does.add_parser('samples')
    one.add_argument('nets', type=Path); one.add_argument('pictures', type=Path); one.add_argument('work', type=Path)
    two = does.add_parser('learn')
    two.add_argument('work', type=Path); two.add_argument('name')
    two.add_argument('--channels', type=int, default=32); two.add_argument('--layers', type=int, default=10)
    two.add_argument('--steps', type=int, default=20000); two.add_argument('--rate', type=float, default=1.5e-3)
    three = does.add_parser('write')
    three.add_argument('work', type=Path); three.add_argument('name'); three.add_argument('out', type=Path)
    for each in (one, two):
        each.add_argument('--seconds', type=float, default=55); each.add_argument('--threads', type=int, default=5)
    args = ask.parse_args()
    if 'threads' in args:
        mp.set_start_method('fork')
        torch.set_num_threads(args.threads if args.does == 'samples' else 1)
    {'samples': samples, 'learn': learn, 'write': write}[args.does](args)


if __name__ == '__main__':
    main()
