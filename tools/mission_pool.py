#!/usr/bin/env python3
"""
Which missions the campaign can deal out.

    python3 tools/mission_pool.py

Reads   extracted/MISSIONS0001/header.tok, extracted/CAMPAIGN0001/Forced Missions.txt, extracted/STRINGS0001/*
Writes  src/campaign/MissionPool.ts          what header.tok says about each mission script

header.tok is a count and then one record of 0xE8 bytes for each script. It
names its texts by their place in a section, counted over all string files, so
the key of a text cannot be guessed from the name of the script.
"""

import json
import re
import struct
from pathlib import Path

from tok_scripts import ROOT, SCRIPTS, section_entries

HOUSES = ['AT', 'OR', 'HK']
# The houses after the three great ones, in the order in which the game counts them
SIDE_HOUSES = ['IX', 'TL', 'FR', 'SA', 'GU']

# In the order in which the game reads them
STRING_FILES = ['Atreides Mission Text Strings.txt', 'E_Output_Extra_Text_Pickups.txt', 'E_Output_Pickup.txt',
                'E_Output_Text_Pickup.txt', 'Harkonnen mission text strings.txt', 'Ordos mission text strings.txt',
                'Text strings.txt', 'UISPOKEN.TXT']

# Phases of the story: the letter of their maps, and which map of that letter
STORY_MAPS = {
    0: lambda player, target: f'U{HOUSES.index(player) + 1}',
    10: lambda player, target: f'H{HOUSES.index(player) + 1}',
    11: lambda player, target: f'D{HOUSES.index(player) + 1}',
    12: lambda player, target: f'A{HOUSES.index(target) + 1}',
    13: lambda player, target: 'E1',
    14: lambda player, target: 'C1',
    15: lambda player, target: 'V1',
}

# The side houses a line on the map may speak of: the word for them, and what their objects begin with
PEOPLE = {'FR': ('Fremen', 'FR'), 'SA': ('Sardaukar', 'IM'), 'IX': ('Ix', 'IX'), 'TL': ('Tleilaxu', 'TL')}


def stances(name: str, line: str) -> dict[str, str]:
    """Friend or foe: how those whom the map speaks of stand to the player when the battle begins, by what the script does."""
    script = next(p for p in (ROOT / 'decompiled_missions').glob('*.txt') if p.stem.lower() == name.lower()).read_text()
    player = '(?:' + '|'.join(['GetPlayerSide\\(\\)', *re.findall(r'(v\d+) = GetPlayerSide\(\)', script)]) + ')'
    begin = script.find('ModelTick() == 0)')
    opening = script[begin:script.find('\nendif', begin)]
    made: dict[str, set[str]] = {}
    for side, kinds in re.findall(r'(?:NewObject\w*|\w*Delivery)\((v\d+),(.*)', script):
        made.setdefault(side, set()).update(kind[:2] for kind in re.findall(r'"(\w+)"', kinds))

    def turns(side: str, relation: str, text: str) -> bool:
        return bool(re.search(rf'Side{relation}To\((?:{player}, ?{side}|{side}, ?{player})\)', text))

    found = {}
    for house, (word, prefix) in PEOPLE.items():
        if word not in line:
            continue
        sides = [side for side, kinds in made.items() if prefix in kinds and not re.fullmatch(player, side)]
        enemies = any(turns(side, 'Enemy', opening) for side in sides)
        friends = any(turns(side, 'Friend', opening) and not turns(side, 'Enemy', script) for side in sides)
        if sides:
            found[house] = 'divided' if enemies and friends else 'enemy' if enemies else 'friend' if friends else 'neutral'
    return found


def entries(section: str) -> list[tuple[str, str]]:
    return [entry for file in STRING_FILES for entry in section_entries(file, section)]


def read_scripts() -> list[dict]:
    texts = {section: entries(section) for section in ('MiniBriefing', 'Briefing', 'Debriefing')}
    files = {path.stem.lower(): path.stem for path in SCRIPTS.glob('*.tok')}
    data = (SCRIPTS / 'header.tok').read_bytes()
    count, = struct.unpack_from('<i', data)
    records = [data[4 + i * 0xE8:4 + (i + 1) * 0xE8] for i in range(count)]
    names = [files[record[:0x34].split(b'\0')[0].decode('ascii').lower()] for record in records]

    def key(section: str, index: int):
        return texts[section][index][0] if index >= 0 else None

    scripts = []
    for name, record in zip(names, records):
        house, = struct.unpack_from('<i', record, 0x34)
        life, mini, briefing, met, missed, next_met, next_missed = struct.unpack_from('<7i', record, 0x64)
        friends = struct.unpack_from('<5b', record, 0xD8 + 3)
        # A text that was never written: the map shows nothing for it
        mini_key = key('MiniBriefing', mini)
        people = stances(name, texts['MiniBriefing'][mini][1]) if mini_key not in (None, 'LabelA') else {}
        scripts.append({
            'name': name,
            'phases': [phase for phase in range(16) if record[0x38 + phase]],
            'players': [HOUSES[i] for i in range(3) if record[0x4C + i]],
            'owners': [HOUSES[i] for i in range(3) if record[0x56 + i]],
            'life': life,
            'linkedOnly': bool(record[0x61]),
            'attacker': HOUSES[house] if 0 <= house < 3 else None,
            'mini': None if mini_key == 'LabelA' else mini_key,
            **({'people': people} if people else {}),
            'briefing': key('Briefing', briefing),
            'met': key('Debriefing', met),
            'missed': key('Debriefing', missed),
            'nextIfMet': names[next_met] if next_met >= 0 else None,
            'nextIfMissed': names[next_missed] if next_missed >= 0 else None,
            'friends': {side: change for side, change in zip(SIDE_HOUSES, friends) if change},
        })
    return scripts


def read_jump_points(scripts: list[dict]) -> dict[int, dict[str, str]]:
    """Forced Missions.txt: the capitals on Arrakis have a script of their own for each attacker."""
    text = (ROOT / 'extracted/CAMPAIGN0001/Forced Missions.txt').read_text('latin1')
    numbers = {name: int(value) for name, value in re.findall(r'#define\s+(\w+)\s+(\d+)', text)}
    spelled = {script['name'].lower(): script['name'] for script in scripts}
    forced: dict[int, dict[str, str]] = {}
    for line in text.splitlines():
        call = re.match(r'\s*ForceAttackMission\s*\(\s*(\w+)\s*,\s*(\w+)\s*,\s*"(\w+)"', line)
        if call:
            territory, house, name = call.groups()
            forced.setdefault(numbers[territory] + 1, {})[HOUSES[numbers[house]]] = spelled[name.lower()]
    return dict(sorted(forced.items()))


def story_missions(scripts: list[dict]) -> list[dict]:
    missions = []
    for phase, map_of in STORY_MAPS.items():
        for script in (s for s in scripts if phase in s['phases'] and not s['linkedOnly']):
            player, = script['players']
            target = script['owners'][0] if phase == 12 else None
            missions.append({'phase': phase, 'house': player, 'target': target, 'script': script['name'],
                             'map': map_of(player, target)})
    return sorted(missions, key=lambda m: (m['phase'], HOUSES.index(m['house'])))


def literal(value) -> str:
    """JSON as this project writes TypeScript."""
    if isinstance(value, dict):
        return '{ ' + ', '.join(f'{k}: {literal(v)}' for k, v in value.items()) + ' }' if value else '{}'
    if isinstance(value, list):
        return '[' + ', '.join(literal(v) for v in value) + ']'
    if isinstance(value, str):
        return "'" + value.replace("'", "\\'") + "'"
    return json.dumps(value)


def main():
    scripts = read_scripts()
    pool = ''.join(f'  {literal(script)},\n' for script in scripts)
    jumps = ''.join(f'  {territory}: {literal(by_house)},\n' for territory, by_house in read_jump_points(scripts).items())
    story = ''.join(f'  {literal(mission)},\n' for mission in story_missions(scripts))
    (ROOT / 'src/campaign/MissionPool.ts').write_text(
        '// Written by tools/mission_pool.py\n\n'
        "import type { House } from './Arrakis';\n"
        "import type { MissionScript, StoryMission } from './MissionDeck';\n\n"
        '/** Every mission script, in the order of header.tok */\n'
        f'export const MISSION_POOL: readonly MissionScript[] = [\n{pool}];\n\n'
        '/** The script of an attack on a capital, by territory and attacker */\n'
        f'export const JUMP_POINT_SCRIPTS: Readonly<Record<number, Partial<Record<House, string>>>> = {{\n{jumps}}};\n\n'
        '/** The missions of the story: `target` is the house whose homeworld is attacked */\n'
        f'export const STORY_MISSIONS: readonly StoryMission[] = [\n{story}];\n')

    print(f'{len(scripts)} scripts')


if __name__ == '__main__':
    main()
