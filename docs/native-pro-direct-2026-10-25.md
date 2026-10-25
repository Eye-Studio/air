# Native shared tiled Direct transport

## Implementation And Invariants

`native/src/gfx/pro_direct.rs` owns the five canonical shared Direct compute
pipelines. `native/tools/assemble-shaders.mjs` exports an embedded Rust source
index from the same ordered catalog as `ray-staged-manifest.json`; no native
lighting implementation or independent stage filename list exists.

Target layouts/formats come from `ray-resource-contract.json`. The pass consumes
the real `ProTraceTargets` G-buffer and the same immutable `ProTraceView` scene
binding/rectangle. `transport_tile_plan.rs` is a GPU-independent checked planner:
row-major partial tiles, 16-byte local-origin/extent records, aligned dynamic
offsets, zero padding, bounded tile count and device limits before allocation.
One scratch footprint is reused tile-major only after all five stages. Immutable
parameter buffers/bind groups are cached for at most eight view sizes; dropping
a cache entry does not explicitly destroy resources retained by encoded work.
Scene geometry upload order still belongs to the frame owner, not this cache.

Metadata is validated before GPU error scopes. Every pipeline gets its own
scope, checked before logging ready; a failed stage returns immediately with
its ID and cannot be advertised as ready. Ordinary native game presentation
still uses the legacy monolithic renderer: this is a reusable offscreen owner,
not full native feature parity.

## Cross-Compiler Correction

The shared `shaders/webgpu/ray-direct-transport-builder.js` previously stored a
whole water parent containing an array of structs. Naga24 HLSL `storage.rs`
array-store lowering calls `write_value_type`, which rejects a struct element.
Store three scalar parent fields and four constant-index leaf structs instead.
All consumed values, the 816-byte record, physical math and ordering remain.
`tests/direct-prepare-store.test.mjs` pins this ownership policy; the source-index
test verifies every embedded Rust path against the authoritative catalog.

Default DX12/FXC now gets past that translation but fails X3511 loop unrolling
in DirectPrepare. It is NOT accepted. An explicitly selected installed Windows
SDK DXC passes. The test accepts `AIR_DXC_DIRECTORY` and requires both libraries;
this does not package DXC or change the ordinary application backend policy.

## Reproducible Runtime Evidence

RTX3060Ti, actual production native packers/bindings/trace and Direct encode:

```powershell
$env:AIR_GPU_BACKEND='vulkan'
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native native_direct_gpu -- --ignored --nocapture
$env:AIR_GPU_BACKEND='dx12'
$env:AIR_DXC_DIRECTORY='C:/Program Files (x86)/Windows Kits/10/bin/10.0.26100.0/x64'
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native native_direct_gpu -- --ignored --nocapture
```

Both PASS: 1404 compared pixels, maximum HDR half-float error zero against the
existing canonical unsplit compute Direct oracle. Offset13x9 view in17x9 target,
tile extents4/8, finite output, untouched poisoned outside-view pixels, actual
sun/local/headlamp changes, above/below flat water with104/104 water-hit witnesses.
Each of five omitted stages was detected. Scratch is poisoned before variants;
reuse is within tiled chains and cached immutable parameters across frames,
not an unpoisoned multi-frame lifetime test. This is not lake appearance,
presented native image, FPS, orbital world or terrain acceptance.

Initial generic Vulkan run took180.30s and observed about7.8GB working set during
compilation; fast startup gate FAILS. Revised/warm run14.39s, Prepare12.917s and
remaining stages16..72ms. DXC run98.48s including unsplit test-only oracle;
five production stage host times11.502/6.160/1.080/6.337/0.162s. These are not
controlled cold-cache comparisons or frame timings. No one-second/all-GPU claim.

CPU gates: Rust13PASS/one explicit GPU test ignored in default suite; Node1342
tests1329PASS/13SKIP with default environment (optional validators unavailable);
assembly and web build PASS. Vulkan external validation layer unavailable;
wgpu validation scopes active. Browser local ordinary Lab started, image,
Right/W/Menu checked; Lake base-ready/image and fresh errors[] checked. Existing
FBX import warnings remain. These observations do not accept lake wave quality.

## Delegation And Remaining Work

Cursor tile planner job native-direct-tile-plan-20261025-v1-b78a61dd completed
once in the correct isolated candidate; reviewed/integrated and tightened before
CPU checks. Codex platform specialist diagnosed the exact Naga store failure.
Kepler's independent read-only owner/planner review found no actionable issue;
the frame owner must preserve matching primary/geometry state through submit.
No automatic paid retries. Full goal remains active. Next: scene-scoped compile
admission, remaining shared native transport owners and actual frontend graph
integration/presentation; keep all original parity/quality/performance gates.

## Publication

Runtime commit `0fbb040056546814cf16c7034062b19753c6a919` pushed to main and release
branch. Actions40189191006/build121156335139/deploy121156566715 SUCCESS.
HTTPS verifier confirmed exact runtime revision and declared bundles/assets;
built2026-10-25T11:31:32.847Z, app73c7d4d607 (1510128B), character8e2f5a5163,
stylesbe87a848e6. Ordinary public Lake reached base-ready; image, Right/W/Menu
and fresh error log[] checked. Core compilation still took tens of seconds,
so startup is not accepted as fast. HUD46..55FPS observations are not a matched
performance measurement or100FPS acceptance. Lake transparency/shoreline/foam
remain separate quality gates. Left same Chrome tab on public Ground menu.
Temporary QA4202 stopped and listener absence checked; stable HTTPS4173/PID27048
preserved. No native window or worker left running. Clean-source audit passed.
