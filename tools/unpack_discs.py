#!/usr/bin/env python3
"""
Unpack the four disc images of Emperor: Battle for Dune without mounting them.

Usage:
    python3 tools/unpack_discs.py OUTPUT_DIR EMPEROR1.iso [EMPEROR2.iso ...]

Disc 1 becomes OUTPUT_DIR/, laid out like the installed game (GAME.EXE, data/...).
A house disc becomes OUTPUT_DIR/AT, HK or OR with its films, speech and music.
"""

import struct
import sys
import zlib
from pathlib import Path

SECTOR = 2048
HOUSES = {'EMPEROR2': 'AT', 'EMPEROR3': 'HK', 'EMPEROR4': 'OR'}


def disc_files(f):
    """Yield (path, offset, size) for every file, from the Joliet directory when there is one."""
    root, wide, label = None, False, ''
    for sector in range(16, 40):
        f.seek(sector * SECTOR)
        d = f.read(SECTOR)
        if d[1:6] != b'CD001' or d[0] == 255:
            break
        if d[0] == 1 and root is None:
            root, label = d[156:190], d[40:72].decode('ascii', 'replace').strip()
        if d[0] == 2 and d[88:91] in (b'%/@', b'%/C', b'%/E'):
            root, wide = d[156:190], True
    if root is None:
        raise SystemExit(f'{f.name} is not a disc image')

    def walk(record, prefix):
        start, = struct.unpack_from('<I', record, 2)
        size, = struct.unpack_from('<I', record, 10)
        f.seek(start * SECTOR)
        d = f.read(size)
        p = 0
        while p < size:
            n = d[p]
            if n == 0:  # records do not cross sectors
                p = (p // SECTOR + 1) * SECTOR
                continue
            r = d[p:p + n]
            p += n
            raw = r[33:33 + r[32]]
            if raw in (b'\0', b'\1'):
                continue
            name = prefix + raw.decode('utf-16-be' if wide else 'latin1').split(';')[0]
            if r[25] & 2:
                yield from walk(r, name + '/')
            else:
                yield name, struct.unpack_from('<I', r, 2)[0] * SECTOR, struct.unpack_from('<I', r, 10)[0]

    return label, list(walk(root, ''))


def cab_files(data: bytes):
    """Yield (path, content) from a Microsoft cabinet packed with MSZIP."""
    if data[:4] != b'MSCF':
        raise SystemExit('Game1.cab is not a cabinet')
    first_file, = struct.unpack_from('<I', data, 16)
    folder_count, file_count, flags = struct.unpack_from('<3H', data, 26)
    p, folder_extra, block_extra = 36, 0, 0
    if flags & 4:
        header_extra, folder_extra, block_extra = struct.unpack_from('<HBB', data, p)
        p += 4 + header_extra
    folders = []
    for _ in range(folder_count):
        start, blocks, packing = struct.unpack_from('<IHH', data, p)
        p += 8 + folder_extra
        if packing & 15 != 1:
            raise SystemExit('Unknown packing in Game1.cab')
        out = bytearray()
        for _ in range(blocks):
            _, packed, _ = struct.unpack_from('<IHH', data, start)
            start += 8 + block_extra
            block = zlib.decompressobj(-15, zdict=bytes(out[-32768:]))  # each block goes on from the one before
            out += block.decompress(data[start + 2:start + packed])
            start += packed
        folders.append(bytes(out))
    p = first_file
    for _ in range(file_count):
        size, offset, folder = struct.unpack_from('<IIH', data, p)
        end = data.index(b'\0', p + 16)
        yield data[p + 16:end].decode('latin1').replace('\\', '/'), folders[folder][offset:offset + size]
        p = end + 1


def main():
    if len(sys.argv) < 3:
        raise SystemExit(__doc__)
    out = Path(sys.argv[1]).resolve()

    def target(name: str) -> Path:
        """Path for a file; the disc writes DATA/DIALOG where the cabinet writes data/Dialog."""
        here = out
        parts = name.lstrip('/').split('/')
        if '..' in parts:
            raise SystemExit(f'Unsafe path {name}')
        for part in parts[:-1]:
            twins = [c for c in here.iterdir() if c.name.lower() == part.lower()] if here.exists() else []
            here = twins[0] if twins else here / part
        here.mkdir(parents=True, exist_ok=True)
        return here / parts[-1]

    for image in sys.argv[2:]:
        with open(image, 'rb') as f:
            label, files = disc_files(f)
            house = HOUSES.get(label.upper())
            wanted = [x for x in files if (x[0].upper().startswith('INSTALL/') if not house else x[0].upper().endswith(('.RFD', '.RFH', '.BAG')))]
            cabinet = next((x for x in wanted if x[0].upper() == 'INSTALL/GAME1.CAB'), None)
            count = 0
            if cabinet:
                f.seek(cabinet[1])
                for name, content in cab_files(f.read(cabinet[2])):
                    target(name).write_bytes(content)
                    count += 1
            for name, offset, size in wanted:
                if (name, offset, size) == cabinet:
                    continue
                f.seek(offset)
                target(f'{house}/{name}' if house else name[len('INSTALL/'):]).write_bytes(f.read(size))
                count += 1
        print(f'{Path(image).name}: {label}, {count} files')


if __name__ == '__main__':
    main()
