#!/usr/bin/env bash
# Builds the engine for the browser into rust/rules.wasm, which lies in the repository: to play one needs no Rust.
set -euo pipefail
cd "$(dirname "$0")"
RUSTFLAGS='-C target-feature=+simd128,+bulk-memory' cargo build --release --quiet --lib --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/rules.wasm rules.wasm
ls -l rules.wasm | awk '{print "rules.wasm", $5, "bytes"}'
