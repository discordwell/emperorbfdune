#!/usr/bin/env python3
"""
Convert all 82 Emperor: BFD map directories to web-optimized binary format.

Input:  extracted/MAPS0001/{map_dir}/
Output: assets/maps/{mapId}.bin, assets/maps/{mapId}.thumb.png, assets/maps/manifest.json

Binary format (.bin):
  Header (12 bytes):
    uint16 LE: width (tiles)
    uint16 LE: height (tiles)
    8 bytes unused (the light is in manifest.json)
  Body (3 × W×H bytes):
    [W*H bytes] heightMap  — no heights: bytes of test.CPT, which is a picture (docs/ORIGINAL_CAMPAIGN_FORMAT.md, 6).
                             The game takes the heights from the .terrain.heights files
    [W*H bytes] terrain    — type per tile, 0-7 as in rules.txt [TerrainTypes]:
                             0 Sand, 1 Rock, 2 Cliff, 3 NBRock, 4 InfRock,
                             5 DustBowl, 6 MapEdge, 7 Ramp; +128 where spice lies
    [W*H bytes] textureIdx — texture.dat index 0-255, center of 8×8 block

Scale relationships:
  CPT / texture.dat: 2048×2048, 8 cells per game tile
  test.xbf FXData sections 3 and 4: one byte per game tile
  map.inf W×H: game tile dimensions
"""

import json
import math
import os
import re
import struct
import sys
import numpy as np

from xanlib import load_xbf
from parse_xbf_map import parse_fxdata_sections, parse_map as parse_xbf_map

try:
    from PIL import Image
    HAS_PIL = True
except ImportError:
    HAS_PIL = False

MAPS_DIR = os.path.join(os.path.dirname(__file__), '..', 'extracted', 'MAPS0001')
OUTPUT_DIR = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', 'assets', 'maps')

SPICE_BIT = 128

# Map name prefix → type classification
MAP_TYPES = {
    'T': 'territory',
    'M': 'skirmish',
    'H': 'heighliner',
    'D': 'defense',
    'V': 'defense',
    'A': 'attack',
    'C': 'civilwar',
    'E': 'final',
    'U': 'tutorial',
    'X': 'tutorial',
}

# Player count extraction from directory name
PLAYER_RE = re.compile(r'(\d+)[\s-]*(?:\d+)?p', re.IGNORECASE)


def parse_map_id(dirname: str) -> tuple[str, str]:
    """Extract map ID and display name from directory name.

    '#T5 JF The Cauldron S LOD2' → ('T5', 'The Cauldron')
    '#M29 GM Fishes Plain S 8' → ('M29', 'Fishes Plain')
    '#D2 Ordos Homeworld Defense LOD2' → ('D2', 'Ordos Homeworld Defense')
    """
    # Strip leading # and trailing LOD markers
    name = dirname.lstrip('#').strip()

    # Extract the ID (letter + digits)
    match = re.match(r'^([A-Z]\d+)', name)
    if not match:
        return '', name

    map_id = match.group(1)
    rest = name[match.end():].strip()

    # Remove designer initials (2 uppercase letters at start)
    rest = re.sub(r'^[A-Z]{2}\s+', '', rest)

    # Remove trailing markers: S, LOD2, player counts
    rest = re.sub(r'\s+LOD\d*$', '', rest, flags=re.IGNORECASE)
    rest = re.sub(r'\s+S$', '', rest)
    rest = re.sub(r'\s+S\s+', ' ', rest)
    rest = re.sub(r'\s+\d+-?\d*p?$', '', rest, flags=re.IGNORECASE)
    rest = rest.strip()

    if not rest:
        rest = map_id

    return map_id, rest


def parse_player_count(dirname: str) -> int:
    """Extract max player count from directory name."""
    match = PLAYER_RE.search(dirname)
    if match:
        return int(match.group(1))
    # Special cases
    if dirname.startswith('#M'):
        # Skirmish maps without explicit player count — check for number at end
        m = re.search(r'\s(\d)$', dirname.rstrip())
        if m:
            return int(m.group(1))
        return 2  # Default skirmish
    return 2  # Default


def parse_map_inf(path: str) -> tuple[int, int]:
    """Parse map.inf for width and height."""
    with open(path, 'rb') as f:
        data = f.read()
    lines = data.split(b'\r\n')
    w = int(lines[0].split()[-1])
    h = int(lines[1].split()[-1])
    return w, h


def parse_lit_full(path: str) -> dict | None:
    """Parse test.lit for full lighting data.

    Format (text lines before binary data):
      Line 1: X Y Z — direction towards the sun
      Line 2: R G B (0-255) — ambient/shadow color
      Line 3: R G B (0-255) — sun/directional color
      Line 4: R G B (0-255) — ground color
      Line 5: R G B (0-255) — sky/hemisphere color (optional)

    Returns dict with sunDirection, ambientColor, sunColor, groundColor, skyColor.
    """
    try:
        with open(path, 'rb') as f:
            data = f.read()

        # Split into lines (CRLF), decode text portion only
        raw_lines = data.split(b'\r\n')
        lines: list[str] = []
        for raw in raw_lines:
            # Try full ASCII decode first
            try:
                text = raw.decode('ascii').strip()
            except UnicodeDecodeError:
                # Last text line may bleed into binary — extract ASCII prefix
                ascii_bytes = bytearray()
                for b in raw:
                    if b < 0x80 and (b == 0x20 or b == 0x2E or 0x30 <= b <= 0x39):
                        ascii_bytes.append(b)
                    elif len(ascii_bytes) > 0:
                        break
                text = ascii_bytes.decode('ascii').strip() if ascii_bytes else ''
                if not text:
                    break
            if not text:
                break
            # Validate all parts are numbers
            parts = text.split()
            try:
                [float(p) for p in parts]
            except ValueError:
                break
            lines.append(text)
            if len(lines) >= 5:
                break

        if len(lines) < 4:
            return None

        sun_direction = [float(v) for v in lines[0].split()]
        if len(sun_direction) != 3:
            return None

        def parse_rgb(line: str) -> list[int]:
            return [int(v) for v in line.split()[:3]]

        ambient_color = parse_rgb(lines[1])
        sun_color = parse_rgb(lines[2])
        ground_color = parse_rgb(lines[3])

        result: dict = {
            'sunDirection': sun_direction,
            'ambientColor': ambient_color,
            'sunColor': sun_color,
            'groundColor': ground_color,
        }

        if len(lines) >= 5:
            sky_parts = lines[4].split()
            if len(sky_parts) >= 3:
                result['skyColor'] = [int(v) for v in sky_parts[:3]]

        return result
    except Exception:
        return None


def read_cpt(path: str, w: int, h: int) -> np.ndarray:
    """Bytes of the painted picture, averaged in 8×8 blocks: once taken for heights, kept so that the .bin files stay the same."""
    with open(path, 'rb') as f:
        f.read(8)  # skip header
        raw = np.frombuffer(f.read(2048 * 2048), dtype=np.uint8)
    cpt = raw.reshape(2048, 2048)

    # Downsample: average each 8×8 block
    out = np.zeros((h, w), dtype=np.uint8)
    for r in range(h):
        for c in range(w):
            r0 = r * 8
            c0 = c * 8
            r1 = min(r0 + 8, 2048)
            c1 = min(c0 + 8, 2048)
            block = cpt[r0:r1, c0:c1]
            out[r, c] = int(block.mean())
    return out


def read_terrain(xbf_path: str, w: int, h: int) -> np.ndarray:
    """Terrain per tile from FXData of test.xbf: section 3 is the terrain type
    (rules.txt [TerrainTypes]), section 4 is 255 where spice lies."""
    sections = parse_fxdata_sections(load_xbf(xbf_path).FXData)
    terrain = np.frombuffer(sections[3], dtype=np.uint8).reshape(h, w)
    spice = np.frombuffer(sections[4], dtype=np.uint8).reshape(h, w)
    return terrain | np.where(spice > 0, SPICE_BIT, 0).astype(np.uint8)


def read_texture(path: str, w: int, h: int) -> np.ndarray:
    """Read texture.dat and downsample to W×H."""
    with open(path, 'rb') as f:
        raw = np.frombuffer(f.read(2048 * 2048), dtype=np.uint8)
    tex = raw.reshape(2048, 2048)

    # Downsample: center sample of 8×8 block
    out = np.zeros((h, w), dtype=np.uint8)
    for r in range(h):
        for c in range(w):
            sr = min(r * 8 + 4, 2047)
            sc = min(c * 8 + 4, 2047)
            out[r, c] = tex[sr, sc]
    return out


def convert_thumbnail(map_dir: str, output_path: str) -> bool:
    """Convert TGA thumbnail to PNG. Returns True if successful."""
    if not HAS_PIL:
        return False

    # Look for thumbnail file
    for f in os.listdir(map_dir):
        if f.lower().endswith('.tga') and 'thumb' in f.lower():
            try:
                img = Image.open(os.path.join(map_dir, f)).convert('RGB')
                img.save(output_path)
                return True
            except Exception:
                pass
    return False


def write_bin(output_path: str, w: int, h: int,
              height_map: np.ndarray, terrain: np.ndarray, texture_idx: np.ndarray):
    """Write web-optimized binary map file."""
    with open(output_path, 'wb') as f:
        # Header: 12 bytes
        f.write(struct.pack('<HH', w, h))
        f.write(bytes(8))  # unused; the light is in manifest.json
        # Body: 3 × W×H bytes
        f.write(height_map.tobytes())
        f.write(terrain.tobytes())
        f.write(texture_idx.tobytes())


GAME_UNITS_PER_TILE = 32  # Original game uses ~32 units per tile


def to_tile(coord: float) -> float:
    """Convert original game coordinate to tile coordinate."""
    return round(coord / GAME_UNITS_PER_TILE, 2)


def extract_metadata(map_dir: str) -> dict | None:
    """Extract spawn/script/entrance/spice/AI metadata from test.xbf FXData."""
    xbf_path = os.path.join(map_dir, 'test.xbf')
    if not os.path.exists(xbf_path):
        return None

    try:
        data = parse_xbf_map(xbf_path)
    except Exception as e:
        print(f'    metadata: xbf parse error: {e}')
        return None

    meta = {}

    # Spawn points: [[x, z], ...] in tile coords
    if 'spawn_points' in data and data['spawn_points']:
        meta['spawnPoints'] = [
            [to_tile(sp['x']), to_tile(sp['z'])]
            for sp in data['spawn_points']
        ]

    # Script points: array indexed 0-23, ScriptN → index N-1
    # null for unused slots
    if 'script_points' in data and data['script_points']:
        scripts = [None] * 24
        for name, pt in data['script_points'].items():
            # Extract number from "Script1", "Script12", etc.
            m = re.match(r'Script(\d+)', name)
            if m:
                idx = int(m.group(1)) - 1  # Script1 → index 0
                if 0 <= idx < 24:
                    scripts[idx] = [to_tile(pt['x']), to_tile(pt['z'])]
        # Trim trailing nulls
        while scripts and scripts[-1] is None:
            scripts.pop()
        if scripts:
            meta['scriptPoints'] = scripts

    # Entrances: [[marker, x, z], ...] in tile coords
    if 'entrances' in data and data['entrances']:
        meta['entrances'] = [
            [e['marker'], to_tile(e['x']), to_tile(e['z'])]
            for e in data['entrances']
        ]

    # Spice fields: [[x, z], ...] in tile coords
    if 'spice_fields' in data and data['spice_fields']:
        meta['spiceFields'] = [
            [to_tile(sf['x']), to_tile(sf['z'])]
            for sf in data['spice_fields']
        ]

    # AI waypoints: [[x, z], ...] in tile coords
    if 'ai_waypoints' in data and data['ai_waypoints']:
        meta['aiWaypoints'] = [
            [to_tile(wp['x']), to_tile(wp['z'])]
            for wp in data['ai_waypoints']
        ]

    return meta if meta else None


def convert_map(map_dir: str, dirname: str, output_dir: str) -> dict | None:
    """Convert a single map. Returns manifest entry or None."""
    inf_path = os.path.join(map_dir, 'map.inf')
    cpt_path = os.path.join(map_dir, 'test.CPT')
    tex_path = os.path.join(map_dir, 'texture.dat')
    lit_path = os.path.join(map_dir, 'test.lit')

    required = [inf_path, cpt_path, tex_path]
    if not all(os.path.exists(p) for p in required):
        print(f'  SKIP {dirname}: missing required files')
        return None

    map_id, name = parse_map_id(dirname)
    if not map_id:
        print(f'  SKIP {dirname}: cannot parse ID')
        return None

    w, h = parse_map_inf(inf_path)
    players = parse_player_count(dirname)

    # Determine map type
    type_char = map_id[0]
    map_type = MAP_TYPES.get(type_char, 'unknown')

    print(f'  {map_id:5s} {w:3d}×{h:<3d} {map_type:10s} {players}p  "{name}"')

    # Read and downsample data
    height_map = read_cpt(cpt_path, w, h)
    terrain = read_terrain(os.path.join(map_dir, 'test.xbf'), w, h)
    texture_idx = read_texture(tex_path, w, h)

    # Write binary
    bin_path = os.path.join(output_dir, f'{map_id}.bin')
    write_bin(bin_path, w, h, height_map, terrain, texture_idx)

    # Convert thumbnail
    thumb_path = os.path.join(output_dir, f'{map_id}.thumb.png')
    has_thumb = convert_thumbnail(map_dir, thumb_path)

    # Calculate file size
    bin_size = os.path.getsize(bin_path)

    # Extract metadata from test.xbf FXData
    metadata = extract_metadata(map_dir)

    entry = {
        'name': name,
        'w': w,
        'h': h,
        'players': players,
        'type': map_type,
        'binSize': bin_size,
        'hasThumb': has_thumb,
    }

    # Add full lighting data from test.lit
    if os.path.exists(lit_path):
        lighting = parse_lit_full(lit_path)
        if lighting:
            entry['lighting'] = lighting

    if metadata:
        entry.update(metadata)
        parts = []
        if 'spawnPoints' in metadata:
            parts.append(f'{len(metadata["spawnPoints"])}sp')
        if 'scriptPoints' in metadata:
            count = sum(1 for s in metadata['scriptPoints'] if s is not None)
            parts.append(f'{count}sc')
        if 'entrances' in metadata:
            parts.append(f'{len(metadata["entrances"])}en')
        if parts:
            print(f'    metadata: {", ".join(parts)}')

    return entry


def main():
    os.makedirs(OUTPUT_DIR, exist_ok=True)

    if not os.path.isdir(MAPS_DIR):
        print(f'ERROR: Maps directory not found: {MAPS_DIR}')
        sys.exit(1)

    # Collect all map directories
    dirs = sorted([
        d for d in os.listdir(MAPS_DIR)
        if os.path.isdir(os.path.join(MAPS_DIR, d)) and d.startswith('#')
    ])

    print(f'Found {len(dirs)} map directories')
    print()

    manifest = {}
    stats = {'total': 0, 'converted': 0, 'skipped': 0, 'total_bytes': 0}

    for dirname in dirs:
        map_dir = os.path.join(MAPS_DIR, dirname)
        entry = convert_map(map_dir, dirname, OUTPUT_DIR)

        stats['total'] += 1
        if entry:
            map_id, _ = parse_map_id(dirname)
            manifest[map_id] = entry
            stats['converted'] += 1
            stats['total_bytes'] += entry['binSize']
        else:
            stats['skipped'] += 1

    # Write manifest
    manifest_path = os.path.join(OUTPUT_DIR, 'manifest.json')
    with open(manifest_path, 'w') as f:
        json.dump(manifest, f, indent=2, sort_keys=True)

    print(f'\n=== Summary ===')
    print(f'Total maps: {stats["total"]}')
    print(f'Converted:  {stats["converted"]}')
    print(f'Skipped:    {stats["skipped"]}')
    print(f'Total size: {stats["total_bytes"] / 1024:.0f} KB ({stats["total_bytes"] / 1024 / 1024:.1f} MB)')
    print(f'Output dir: {OUTPUT_DIR}')
    print(f'Manifest:   {manifest_path}')

    # Print map type counts
    type_counts: dict[str, int] = {}
    for entry in manifest.values():
        t = entry['type']
        type_counts[t] = type_counts.get(t, 0) + 1
    print(f'\nBy type:')
    for t, c in sorted(type_counts.items()):
        print(f'  {t}: {c}')


if __name__ == '__main__':
    main()
