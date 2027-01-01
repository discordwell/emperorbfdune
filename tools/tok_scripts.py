#!/usr/bin/env python3
"""
Everything the mission scripts (.tok) refer to by number, and the scripts as text.

    python3 tools/tok_scripts.py

Reads   extracted/MODEL0001/rules.txt, extracted/STRINGS0001/*, extracted/MISSIONS0001/*.tok
Writes  src/campaign/scripting/tok/TokNames.ts       names of units, buildings, effects and scripts
        decompiled_missions/*.txt                    every script as readable text, messages by name
        extracted/campaign/scripts/*.txt             the same with the words of the messages (not for git)

A script is ASCII with ids in between. `81 slot` is a variable; every other id
is `prefix low high`, seven bits in each byte:

    80  function (0-161) or keyword (162-180)
    82  type name: the declarations of rules.txt in file order
    83  message: the [MissionMessages] sections of all string files, one after
        the other, so one number means the same line in every script
    84  object tip: the [ObjectTips] sections likewise
"""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STRINGS = ROOT / 'extracted/STRINGS0001'
SCRIPTS = ROOT / 'extracted/MISSIONS0001'

# Sections of rules.txt that share the one table of type names
TYPE_SECTIONS = {'ExplosionTypes', 'SpiceMoundTypes', 'SplatTypes', 'CrateTypes', 'DebrisTypes',
                 'BulletTypes', 'BuildingTypes', 'UnitTypes'}

# In the order in which the game reads them
MESSAGE_FILES = ['Atreides Mission Text Strings.txt', 'E_Output_Pickup.txt', 'E_Output_Text_Pickup.txt',
                 'Harkonnen mission text strings.txt', 'Ordos mission text strings.txt']
TIP_FILES = ['E_Output_Text_Pickup.txt', 'Text strings.txt']

KEYWORDS = {162: 'int', 163: 'obj', 164: 'pos', 165: 'if', 166: 'else', 167: 'endif', 168: '==', 169: '!=',
            170: '>=', 171: '<=', 172: '>', 173: '<', 174: '&&', 175: '||', 176: 'FALSE', 177: 'TRUE',
            178: '+', 179: '-', 180: '='}


def type_names() -> list[str]:
    names, section = [], None
    for line in (ROOT / 'extracted/MODEL0001/rules.txt').read_text('latin1').splitlines():
        line = line.split('//')[0].strip()
        header = re.match(r'\[(.+)\]', line)
        if header:
            section = header.group(1)
        elif line and section in TYPE_SECTIONS and '=' not in line:
            names.append(line)
    return names


def section_entries(file: str, wanted: str) -> list[tuple[str, str]]:
    entries, section = [], None
    text = (STRINGS / file).read_bytes().decode('utf-16')
    # A text in braces may run over several lines
    text = re.sub(r'\{[^{}]*\}', lambda m: re.sub(r'\s+', ' ', m.group()), text)
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith(';'):
            continue
        if stripped.startswith('[END]'):
            section = None
        elif section is None:
            section = stripped.split('\t')[0]
        elif section == wanted:
            message = re.search(r'\{(.*)\}', line)
            if message:
                entries.append((line.split('\t')[0].strip(), message.group(1).strip()))
    return entries


def function_names() -> dict[int, str]:
    source = (ROOT / 'src/campaign/scripting/tok/TokTypes.ts').read_text()
    return {int(n): name for n, name in re.findall(r"(\d+): '(\w+)'", source)}


def decompile(data: bytes, types: list[str], messages: list[tuple[str, str]], tips: list[tuple[str, str]],
              functions: dict[int, str]) -> str:
    lines, depth = [], 0
    for segment in data[8:].split(b'\0'):
        words, comment, i = [], '', 0
        while i < len(segment):
            prefix = segment[i]
            if prefix < 0x80:
                words.append(chr(prefix))
                i += 1
                continue
            if prefix == 0x81:
                words.append(f' v{segment[i + 1] & 0x7f}')
                i += 2
                continue
            ident = (segment[i + 1] & 0x7f) | (segment[i + 2] & 0x7f) << 7
            i += 3
            if prefix == 0x80:
                words.append(' ' + (functions.get(ident) or KEYWORDS[ident]))
            elif prefix == 0x82:
                words.append(f' "{types[ident]}"')
            else:
                key, text = (messages if prefix == 0x83 else tips)[ident]
                words.append(f' {key}')
                comment = f'   // {text}'
        line = ''.join(words).strip()
        for spaced, tight in ((' (', '('), ('( ', '('), (' ,', ','), (' )', ')')):
            line = line.replace(spaced, tight)
        line = re.sub(r'(==|!=|>=|<=|(?<![<>=!])=(?!=)|[<>](?!=)|&&|\|\||\+)\s*', r'\1 ', line)
        if not line:
            continue
        if line.startswith(('endif', 'else')):
            depth = max(0, depth - 1)
        lines.append('  ' * depth + line + comment)
        if line.startswith(('if', 'else')):
            depth += 1
    return '\n'.join(lines) + '\n'


def main():
    types = type_names()
    messages = [entry for file in MESSAGE_FILES for entry in section_entries(file, 'MissionMessages')]
    tips = [entry for file in TIP_FILES for entry in section_entries(file, 'ObjectTips')]

    scripts = [path for path in sorted(SCRIPTS.glob('*.tok')) if path.stem != 'header']
    listed = ''.join(f"  '{name}',\n" for name in types)
    files = ''.join(f"  '{path.stem}',\n" for path in scripts)
    (ROOT / 'src/campaign/scripting/tok/TokNames.ts').write_text(
        '// Written by tools/tok_scripts.py\n\n'
        '// The declarations of rules.txt in file order: a mission script names a\n'
        '// unit, building or effect by its place in this list.\n'
        f'export const TOK_TYPE_NAMES: readonly string[] = [\n{listed}];\n\n'
        '// Every mission script, spelled as its file\n'
        f'export const TOK_SCRIPT_NAMES: readonly string[] = [\n{files}];\n')
    campaign = ROOT / 'extracted/campaign'
    (campaign / 'scripts').mkdir(parents=True, exist_ok=True)

    out = ROOT / 'decompiled_missions'
    out.mkdir(exist_ok=True)
    functions = function_names()
    for path in scripts:
        text = decompile(path.read_bytes(), types, messages, tips, functions)
        (campaign / 'scripts' / f'{path.stem}.txt').write_text(text)
        (out / f'{path.stem}.txt').write_text(re.sub(r'   // .*', '', text))
    print(f'{len(types)} type names, {len(messages)} messages, {len(tips)} tips, {len(scripts)} scripts')


if __name__ == '__main__':
    main()
