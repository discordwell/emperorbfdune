#!/usr/bin/env bash
# Get and convert the original game's files, all in one go.
#
#   bash tools/setup-assets.sh [GAME_DIR] [DISC_DIR]
#
# GAME_DIR  where the files go (default ~/game, about 7 GB). Nothing there is deleted. Git never sees them:
#           this folder of the repository gets links to them. With "." they go into this folder itself,
#           and files that an older version converted here are renewed.
# DISC_DIR  a folder with EMPEROR1.iso to EMPEROR4.iso. Without it they are
#           downloaded from the Internet Archive and checked.
#
# Needs python3 (with venv), node, ffmpeg, git and curl. Run it again after an
# interruption: discs that are complete are kept.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
full() { python3 -c 'import os, sys; print(os.path.realpath(sys.argv[1]))' "$1"; }
FROM="https://archive.org/download/EmperorBattleForDune_201704"
SUMS="62464e57bcea5c7516ec4b5abfdef32f3bdebce3  EMPEROR1.iso
7aac73d85e08ed2589ac50b7daff9dade11f357d  EMPEROR2.iso
92689e42b2899aaf3a79f67dbac08b0d663ecea2  EMPEROR3.iso
8fc515884f6c7c6a9b5270a6b509f4acfdabeee9  EMPEROR4.iso"
XANLIB=54ea72d

for tool in python3 node ffmpeg git curl; do
  command -v "$tool" > /dev/null || { echo "Missing: $tool"; exit 1; }
done
GAME="$(full "${1:-$HOME/game}")"
DISCS="$(full "${2:-$GAME/isos}")"
# A Mac has shasum, and a sha1sum that reads no list from a pipe; Linux has sha1sum
sums() { if command -v shasum > /dev/null; then shasum -a 1 "$@"; else sha1sum "$@"; fi; }
say() { printf '\n== %s\n' "$*"; }

say "Discs"
mkdir -p "$DISCS" "$GAME"
if ! (cd "$DISCS" && sums -c - <<< "$SUMS") > /dev/null 2>&1; then
  for n in 1 2 3 4; do
    (cd "$DISCS" && for try in 1 2 3 4 5; do curl -sSfL -C - -o "EMPEROR$n.iso" "$FROM/EMPEROR$n.iso" && break; sleep 5; done) &
  done
  wait
fi
(cd "$DISCS" && sums -c - <<< "$SUMS")

say "Unpacking"
python3 "$REPO/tools/unpack_discs.py" "$GAME/gamedata" "$DISCS"/EMPEROR{1,2,3,4}.iso
python3 "$REPO/tools/extract_ebfd.py" "$GAME/gamedata/data" "$GAME/extracted"
for house in AT HK OR; do
  python3 "$REPO/tools/extract_ebfd.py" "$GAME/gamedata/$house" "$GAME/extracted/$house" &
done
wait

say "Links"
mkdir -p "$GAME"/assets/{textures,models,audio/music,maps/terrain} "$GAME/.tools"
link() {
  [ "$(full "$2")" = "$1" ] && return
  if [ -e "$2" ] && [ ! -L "$2" ]; then echo "$2 is a real folder; move it away first"; exit 1; fi
  ln -sfn "$1" "$2"
}
link "$GAME/extracted" "$REPO/extracted"
link "$GAME/gamedata" "$REPO/gamedata"
for part in textures models audio; do link "$GAME/assets/$part" "$REPO/assets/$part"; done
link "$GAME/assets/maps/terrain" "$REPO/assets/maps/terrain"

say "Python for the converters"
[ -x "$GAME/.tools/venv/bin/python" ] || python3 -m venv "$GAME/.tools/venv"
"$GAME/.tools/venv/bin/pip" install -q pillow numpy
[ -d "$GAME/.tools/xanlib/.git" ] || git clone -q https://github.com/Lunaji/xanlib "$GAME/.tools/xanlib"
git -C "$GAME/.tools/xanlib" checkout -q "$XANLIB"
export PYTHONPATH="$GAME/.tools/xanlib/src"
PY="$GAME/.tools/venv/bin/python"

say "Textures, ground"
cd "$REPO"
"$PY" tools/convert_textures.py | tail -1
"$PY" tools/convert_terrain_mesh.py --all | tail -1
node tools/generate-manifest.js

say "Sound"
bash tools/convert_sound.sh

say "Done: $(find -L "$GAME/assets" -type f | wc -l) files in $GAME/assets. Start the game with: npm ci && npm run dev"
