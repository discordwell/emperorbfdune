#!/usr/bin/env bash
# Every sound of the game for the browser, from extracted/ and gamedata/ to
# assets/audio. Names become lower case: the originals mix cases and web
# servers care. What is newer than its source is kept; run it again after an interruption.
#   sfx/     effects and units' answers    Opus 64k
#   dialog/  announcer, mentats, missions  Opus 32k
#   music/   all pieces, as they are       MP3
#   tables/  the game's own lists: what is heard when, how loud, how often
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=assets/audio
mkdir -p "$OUT"/{sfx,dialog,music,tables}
lower() { tr '[:upper:]' '[:lower:]' <<< "$1"; }

one() {
  out="$2/$(basename "$1" | tr '[:upper:]' '[:lower:]')"; out="${out%.*}.ogg"
  [ -s "$out" ] && [ ! "$1" -nt "$out" ] && exit 0
  ffmpeg -nostdin -y -loglevel error -i "$1" -ac 1 -ar 48000 -c:a libopus -b:a "$3" -f ogg "$out.part" && mv "$out.part" "$out" || echo "FAILED $1"
}
export -f one
convert() { find -L "${@:3}" -maxdepth 1 \( -iname '*.wav' -o -iname '*.mp3' \) -print0 | xargs -0 -P "$(getconf _NPROCESSORS_ONLN)" -I{} bash -c 'one "$@"' _ {} "$1" "$2"; }

convert "$OUT/sfx" 64k extracted/AUDIO
convert "$OUT/dialog" 32k extracted/DIALOG extracted/AT/DIALOG extracted/HK/DIALOG extracted/OR/DIALOG

for f in extracted/music/*.mp3 extracted/{AT,HK,OR}/MUSIC/*.mp3; do
  out="$OUT/music/$(lower "$(basename "$f")")"
  [ -s "$out" ] && [ ! "$f" -nt "$out" ] || cp "$f" "$out"
done
for f in gamedata/data/{Sfx,Sounds,Dialog,Music}/*.[tT][xX][tT]; do cp "$f" "$OUT/tables/$(lower "$(basename "$f")")"; done

for part in sfx dialog music tables; do echo "$part: $(find -L "$OUT/$part" -type f | wc -l) files, $(du -shL "$OUT/$part" | cut -f1)"; done
