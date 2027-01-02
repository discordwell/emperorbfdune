#!/bin/sh
# Makes src/rendering/enlarge/kernels.wasm of kernels.c. Needs clang and a linker for WebAssembly: wasm-ld, or the one that comes with Rust.
set -e
cd "$(dirname "$0")/../../src/rendering/enlarge"
LINKER=$(command -v wasm-ld || find "$(rustc --print sysroot)" -path '*gcc-ld/wasm-ld' | head -1)
OBJECT=$(mktemp)
clang --target=wasm32 -std=c17 -O3 -ffast-math -msimd128 -ffreestanding -Wall -Wextra -c kernels.c -o "$OBJECT"
"$LINKER" --no-entry --import-memory --strip-all -z stack-size=65536 "$OBJECT" -o kernels.wasm
rm "$OBJECT"
ls -l kernels.wasm
