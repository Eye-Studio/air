# physics_wasm

WebAssembly physics for the gl demo: gravity, integration, ground/planet collision, sphere-sphere collision.

## Build

Requires [Rust](https://rustup.rs/) and [wasm-pack](https://rustwasm.github.io/wasm-pack/installer/):

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
cargo install wasm-pack
```

Then from this directory:

```bash
./build.sh
# or
wasm-pack build --target web --out-dir ../pkg
```

Output goes to `../pkg/` (i.e. `gl/pkg/`), so the app can load `./pkg/physics_wasm.js`. If the WASM module is not built, the app falls back to JS physics.

## Buffer layout

- `get_physics_buffer_ptr()`: byte offset into linear memory.
- `physics_buffer_len()`: number of `f32` elements (326).
- Layout: 32 spheres × 10 floats (px, py, pz, vx, vy, vz, radius, mass, restitution, friction), then 6 floats (impact, player_involved, cx, cy, cz, _pad).

## Exports

- `physics_step_planet_local(...)` — spherical Earth step in surface-relative local coords (JS keeps double world positions).
- `physics_step(...)` — flat ground demo step (legacy).
- `get_physics_buffer_ptr()`, `physics_buffer_len()`, `memory` (or `get_physics_memory()`) for JS to create a `Float32Array` view.
