# Shared Native/WASM Orbital Geometry

## Source And Ownership

`physics_wasm/src/orbital_shell.rs` is a dependency-free common Rust geometry
core, linked into native via existing air_physics and exported to JS via
wasm-bindgen OrbitalShellMesh. It retains the accepted welded mesh topology,
0.002m chord budget,0.25m wall, shared wrap vertices and caps only at terminal
patch ends. API build takes radii, CPU-double center-minus-anchor and inclusive
i64 cell range, returns owned f64 positions/u32 indices. Only the Jolt adapter
narrows positions. WASM constructor accepts checked host i32 cell inputs; getters
return copied typed arrays, so callers free the temporary mesh immediately.

Validate finite positive dimensions/offsets, exact cell endpoint domain, ordered
range, bounded vertex/index counts BEFORE allocation, and derived finite positions
before publication. Bounds match existing typed C++ mesh bridge. A reviewed worker
candidate's8-cell cap would reject legitimate small-radius coverage patches;
coordinator replaced it with4096-cell bound plus strict total allocation limits.
MAX_VERTEX263169/MAX_INDEX1572864 still cap actual memory. i64 endpoint overflow
and finite-input/derived-infinite cases explicitly fail rather than panic/succeed.

Primary local `native/src/physics/jolt.rs::add_ring_shell_mesh` uses this common
core and the existing air_jolt_mesh_shape_create bridge. Native ring_shell
constants/segment helpers delegate to the crate. Compound/convex factory helpers
that became unused were removed; old hull geometry is test-only reference.
Shape AddRef/release and actual body insertion semantics remain unchanged.

Browser host migration is implemented in candidate e87f57a9 and descendants,
not in public25ab. See docs/browser-shared-physics-host-2026-10-16.md.
Production Jolt receives the shared WASM mesh factory; the legacy JS generator
remains a reference, not a solver fallback. Async/disposal guards and cached
physics-view refresh handle memory.grow. Actual optimized web WASM plus the
production facade/Jolt travel probe passes; this is not browser image/FPS proof.

## Reproducible Evidence

```text
cargo test --offline --manifest-path physics_wasm/Cargo.toml --target-dir .air-agents/orbital-core-target
cargo build --offline --manifest-path physics_wasm/Cargo.toml --target-dir .air-agents/orbital-core-target --example orbital-mesh-dump
node native/tools/verify-orbital-core.mjs .air-agents/orbital-core-target/debug/examples/orbital-mesh-dump.exe .air-agents/releases/ground-ui-20261013
node native/tools/verify-orbital-core.mjs --wasm .air-agents/orbital-core-wasm/physics_wasm.js .air-agents/releases/ground-ui-20261013
node native/tools/probe-orbital-shared-jolt.mjs .air-agents/orbital-core-wasm/physics_wasm.js .air-agents/releases/ground-ui-20261013
./native/tools/run-jolt-probe.ps1 -NativeTestFilter welded_native_ring_travel_no_seam_launch
```

WASM package was actually built with existing
`.air-agents/toolchains/wasm-pack/bin/wasm-pack.exe build physics_wasm --target nodejs --dev --out-dir <absolute .air-agents/orbital-core-wasm>`;
CARGO_TARGET_DIR points to ignored orbital-core-target. wasm32 cargo check PASS.
No new toolchain download/install was needed for wasm-pack (wasm-bindgen CLI
provisioning is managed by the existing tool). Do not change source pkg in place.

Package11Rust tests PASS. Native and actual WASM each match accepted JS helper
for5cases:42222positions within5.684341886080802e-14m, all84444indices exact.
Node verifier copies/readbacks AFTER free(), checking returned buffer ownership.
Cases cover25m/125m tube, rotated/negative arc cells and smaller dimensions.

Injected common WASM geometry + production JS Jolt adapter: two centers, including
1.5e11m translation;2400mixed-dt steps/373m, all grounded, maxgap3.169mm/3.247mm,
4actual WASM mesh rebuilds each, unchanged5mm gate. Actual native Jolt filtered
test:372.51320m/372.51331m,2400/2400real ray supports each, maxgap2.89750mm/
2.87841mm, patch rebuilding and anchor rebasing required. One native test PASS,
172other tests filtered, NOT whole native suite. Log .air-agents/native-welded-ring-supported.log.

Native tested primary source blobs: jolt.rs70ed181b768a253c35cad0999332f191e2f27a54,
mod.rs7564f666e9379451e5a5ffe0412041f17dedb54e. Existing typed bridge
jolt-settings.cpp3fa8d6f2bb15dee30968ad89d5a4be1901cc9606 /
jolt-settings.h23e3d8014027a3057fcf60cb30f1d69f67cea976. These files contain
pre-existing native WIP; do not bulk-stage or claim the shared-core commit ships
all that native integration. Normal index/HEAD and unrelated work are preserved.

Cursor orbital-shared-rust-core-20261015-d4e2607f timed out210.738s with one
allowed file/no violations, no final report. Its partial source was independently
reviewed/repaired/tested by coordinator. No paid retry; do not count as completed
independent acceptance. Full scene image, M4/FPS, long-run heap and shipped
Windows/browser parity remain OPEN. Browser source migration is described above,
not an outstanding implementation step or a shipped/public acceptance claim.
