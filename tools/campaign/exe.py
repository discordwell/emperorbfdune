#!/usr/bin/env python3
"""Read GAME.EXE (the 2,449,408 byte one).  First:  objdump -d -M intel --no-show-raw-insn GAME.EXE > g.asm
    python3 exe.py dis g.asm ADDRESS COUNT       print COUNT instructions (numbers are hexadecimal)
    python3 exe.py find GAME.EXE TEXT            address of a string; then: grep 0xADDRESS g.asm
"""
import re, sys
if sys.argv[1] == 'dis':
    start, left = int(sys.argv[3], 16), int(sys.argv[4])
    for line in open(sys.argv[2]):
        m = re.match(r'  ([0-9a-f]+):\t(.*)', line)
        if m and int(m[1], 16) >= start and m[2].strip() != 'nop':
            print(m[1], m[2]); left -= 1
            if left == 0: break
else:
    data = open(sys.argv[2], 'rb').read()
    for m in re.finditer(re.escape(sys.argv[3].encode()), data):
        s = data.rfind(b'\0', 0, m.start()) + 1
        print(hex(s + 0x400000), data[s:data.index(b'\0', s)][:100])
