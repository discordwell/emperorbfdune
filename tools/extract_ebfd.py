#!/usr/bin/env python3
"""
Emperor: Battle for Dune asset extractor.
Extracts files from RFH/RFD archives and BAG audio archives.

Based on format specs from IceReaper/ebfd-re.

Usage:
    python3 extract_ebfd.py <game_data_dir> [output_dir]
"""

import struct
import zlib
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from collections.abc import Iterator
from pathlib import Path


# ── RFH/RFD Archive Extraction ──────────────────────────────────────────────

def extract_rfh(rfh_path: Path, output_dir: Path):
    """Extract all files from an RFH/RFD archive pair."""
    rfd_path = rfh_path.with_suffix('.RFD' if rfh_path.suffix == '.RFH' else '.rfd')
    if not rfd_path.exists():
        # Try case variations
        for ext in ['.RFD', '.rfd', '.Rfd']:
            candidate = rfh_path.with_suffix(ext)
            if candidate.exists():
                rfd_path = candidate
                break
        else:
            print(f"  WARNING: No matching RFD for {rfh_path}")
            return 0

    archive_name = rfh_path.stem
    archive_output = output_dir / archive_name

    with open(rfh_path, 'rb') as hf, open(rfd_path, 'rb') as df:
        header_data = hf.read()
        data_blob = df.read()

    pos = 0
    count = 0
    while pos < len(header_data):
        # Read entry header: nameLength(4) + date(4) + flags(4) + compSize(4) + uncompSize(4) + offset(4) = 24 bytes
        if pos + 24 > len(header_data):
            break

        name_length, date, flags, comp_size, uncomp_size, offset = struct.unpack_from('<6I', header_data, pos)
        pos += 24

        if pos + name_length > len(header_data):
            break

        name = header_data[pos:pos + name_length].split(b'\x00')[0].decode('ascii', errors='replace')
        pos += name_length

        # The archives store Windows paths ("Buildings\\AT_HANGER_H0.xbf").
        name = name.replace('\\', '/')
        # The game asks for 'rules.txt'; the archive spells it 'Rules.txt'.
        if name == 'Rules.txt':
            name = 'rules.txt'

        # Read data from RFD
        is_compressed = (flags & 2) != 0

        if is_compressed:
            # Compressed: skip 6-byte header (4 bytes uncompressed size + 2 bytes zlib magic)
            raw_data = data_blob[offset + 6:offset + 6 + comp_size]
            try:
                # Try raw deflate first
                file_data = zlib.decompress(raw_data, -15)
            except zlib.error:
                try:
                    # Try with zlib header (include the 2-byte magic)
                    raw_with_header = data_blob[offset + 4:offset + 4 + comp_size + 2]
                    file_data = zlib.decompress(raw_with_header)
                except zlib.error:
                    print(f"  WARNING: Failed to decompress {name}")
                    continue
        else:
            # Stored files have no header in front of them
            file_data = data_blob[offset:offset + comp_size]

        # Write file
        file_path = archive_output / name
        file_path.parent.mkdir(parents=True, exist_ok=True)
        write(file_path, file_data)
        count += 1

    return count


def write(path: Path, contents: bytes) -> None:
    """Only when it is new: what was made from a file is newer than the file as long as the file stays the same."""
    if not path.exists() or path.stat().st_size != len(contents) or path.read_bytes() != contents:
        path.write_bytes(contents)


# ── BAG Audio Extraction ────────────────────────────────────────────────────

def wav(raw: bytes, rate: int, channels: int, bits: int) -> bytes:
    """Plain samples as a WAV file."""
    frame = channels * bits // 8
    return riff(struct.pack('<HHIIHH', 1, channels, rate, rate * frame, frame, bits), raw)


def adpcm_wav(raw: bytes, rate: int, channels: int, block: int) -> bytes:
    """
    Compressed samples as a WAV file. A BAG holds them exactly as a WAV file does:
    in blocks (IMA ADPCM), each with the sample it starts from in front.
    """
    header = 4 * channels
    def samples(size: int) -> int:
        return 1 + (size - header) * 2 // channels if size > header else 0
    per_block = samples(block)
    total = len(raw) // block * per_block + samples(len(raw) % block)
    return riff(struct.pack('<HHIIHHHH', 17, channels, rate, rate * block // per_block, block, 4, 2, per_block),
                raw, b'fact' + struct.pack('<II', 4, total))


def riff(form: bytes, raw: bytes, extra: bytes = b'') -> bytes:
    body = b'WAVEfmt ' + struct.pack('<I', len(form)) + form + extra
    body += b'data' + struct.pack('<I', len(raw)) + raw + b'\0' * (len(raw) % 2)
    return b'RIFF' + struct.pack('<I', len(body)) + body


def read_bag(bag_path: Path) -> Iterator[tuple[str, bytes]]:
    """Every recording of a BAG archive: file name (.wav or .mp3) and contents."""
    data = bag_path.read_bytes()
    if data[:4] != b'GABA':
        print(f"  WARNING: {bag_path} is not a valid BAG file (magic: {data[:4]})")
        return
    # magic(4) + version(4) + numFiles(4) + stride(4)
    version, num_files, stride = struct.unpack_from('<III', data, 4)
    if version != 4:
        print(f"  WARNING: Unknown BAG version {version}")
        return

    for i in range(num_files):
        # Entry: name(32) + offset(4) + length(4) + sampleRate(4) + flags(4) + blockSize(4)
        entry = 16 + i * stride
        name = data[entry:entry + 32].split(b'\x00')[0].decode('ascii', errors='replace')
        offset, length, rate, flags, block = struct.unpack_from('<5I', data, entry + 32)
        raw = data[offset:offset + length]
        channels = 2 if flags & 1 else 1

        if flags & 32:
            yield name + '.mp3', raw
        elif flags & 8:
            yield name + '.wav', adpcm_wav(raw, rate, channels, block)
        elif flags & 2:
            yield name + '.wav', wav(raw, rate, channels, 16 if flags & 4 else 8)
        else:
            print(f"  WARNING: Unknown flags for {name}: {flags}")


def extract_bag(bag_path: Path, output_dir: Path) -> int:
    """Extract all audio files from a BAG archive."""
    archive_output = output_dir / bag_path.stem
    archive_output.mkdir(parents=True, exist_ok=True)
    count = 0
    for name, contents in read_bag(bag_path):
        write(archive_output / name, contents)
        count += 1
    return count


# ── Main ────────────────────────────────────────────────────────────────────

def find_archives(root: Path) -> tuple[list[Path], list[Path]]:
    """Find all RFH and BAG files recursively."""
    rfh_files = sorted(root.rglob('*.RFH')) + sorted(root.rglob('*.rfh'))
    bag_files = sorted(root.rglob('*.BAG')) + sorted(root.rglob('*.bag'))
    # Deduplicate (case-insensitive)
    seen_rfh = set()
    unique_rfh = []
    for f in rfh_files:
        key = str(f).lower()
        if key not in seen_rfh:
            seen_rfh.add(key)
            unique_rfh.append(f)
    seen_bag = set()
    unique_bag = []
    for f in bag_files:
        key = str(f).lower()
        if key not in seen_bag:
            seen_bag.add(key)
            unique_bag.append(f)
    return unique_rfh, unique_bag


def extract(archive: Path, output_dir: Path) -> int:
    return (extract_rfh if archive.suffix.lower() == '.rfh' else extract_bag)(archive, output_dir)


def main():
    if len(sys.argv) < 2:
        print("Usage: python3 extract_ebfd.py <game_data_dir> [output_dir]")
        print("  game_data_dir: Path to the Emperor game DATA directory")
        print("  output_dir:    Where to write extracted files (default: ./extracted)")
        sys.exit(1)

    game_dir = Path(sys.argv[1])
    output_dir = Path(sys.argv[2]) if len(sys.argv) > 2 else Path('extracted')

    if not game_dir.exists():
        print(f"ERROR: {game_dir} does not exist")
        sys.exit(1)

    output_dir.mkdir(parents=True, exist_ok=True)

    print(f"Scanning {game_dir} for archives...")
    rfh_files, bag_files = find_archives(game_dir)
    print(f"Found {len(rfh_files)} RFH archives and {len(bag_files)} BAG archives")

    total = 0
    archives = rfh_files + bag_files
    with ProcessPoolExecutor() as pool:
        for archive, count in zip(archives, pool.map(extract, archives, [output_dir] * len(archives))):
            print(f"  {archive.name}: {count} files")
            total += count

    print(f"\nDone! Extracted {total} files to {output_dir}")


if __name__ == '__main__':
    main()
