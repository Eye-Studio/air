#!/bin/bash
# Build physics WASM for web. Requires: rustup, wasm-pack
#   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
#   cargo install wasm-pack
set -e
cd "$(dirname "$0")"
wasm-pack build --target web --out-dir ../pkg
