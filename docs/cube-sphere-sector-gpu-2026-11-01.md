# Camera-Relative Curved Sector GPU Broadphase

Successor to1ed6d59e CPU sectors. This is a search-volume primitive, NOT a
terrain surface, production selection, native-game parity or an Earth FPS fix.
The rejected planar cover remains unpromoted. Public stays dc851dcf.

## Implementation And Invariants

`engine/geometry/cube-sphere-sector.mjs::packCubeSphereSectorView` subtracts
camera minus body in f64 BEFORE packing.192B per sector contains outward-rounded
curved AABB, five translated planes and explicit coefficient/offset error upper
bounds. A level30 cell can retain distinct intercepts even where its opposite
f32 normals become parallel. AABB reserve from the CPU alone is NOT reused as
the GPU error budget. Arrays are owned per call; no RHI resources are created.

`shaders/webgpu/cube-sphere-sector.mjs` exports one shared WGSL string usable by
WebGPU/wgpu. It clips the curved AABB and angular planes using outward allowances
for packed coefficients and arithmetic over finite ray reach. It deliberately
does NOT solve a large-radius f32 sphere quadratic. A broadphase interval may
include the inner shell gap and BOTH canonical shell segments. This avoids
losing later roots; only the later canonical surface query can decide a hit.

Statuses: MISS0, candidate INTERVAL1, UNKNOWN2. Unknown/malformed/nonfinite/
overflow inputs retain the full valid caller range, never become a missing
planet. All descriptor planes/errors are shape-checked before culling. This
does not authenticate source bounds/generation; immutable owner publication is
still required. Coefficient allowances and sampled execution are not an all-
input portable f32 proof. No normal, mask, shading or physics policy changed.

## Fixture And Actual GPU Execution

Independent Codex Descartes implemented tools/cube-sphere-sector-gpu-fixture.mjs
and its tests. Coordinator reviewed and required the exact old nz chord-witness
direction, off-axis level30 cells (not only exactly representable centre axes),
translated sub-mm ray offsets and non-vacuous INTERVAL/MISS/UNKNOWN obligations.
CPU reference uses f32-decoded ray bytes in BODY-relative f64 coordinates, not
tiny offsets added to1e12 world positions. Tolerance was frozen BEFORE GPU:
min(1e-5,64*Number.EPSILON*max(1,abs(endpoint))) parameter units.

The validator regenerates the current built-in corpus, exact packed binary
inputs, descriptor/source and reference before accepting a report. Tampered
references, dispatch, code or input bytes reject. This verifies supplied staged
artifacts, not a cryptographic attestation of a prior runner dispatch.

Actual bounded Vulkan execution used the existing headless native executor
ROOT/native/target/debug/gpu-buffer-fixture.exe, SHA256
4944ce59dc24777524b02197dab56d5d006c02df24571e562095b0770cba0e83.
No browser/native game/window/server was started. RTX3060Ti/NVIDIA617.42.

- First v1 FAILED before dispatch: reserved WGSL wrapper field `meta`. Raw failed
  descriptor/inputs/report retained, not accepted as GPU evidence. Coordinator
  requested wrapper `address`; worker added full-wrapper Naga regression checks.
- Corrected v2 PASS/errors[]/74completion records.66INTERVAL/2MISS/6UNKNOWN;
  all71 CPU true intervals contained, required simple/interior/translated rays
  return INTERVAL, clear outside witnesses MISS, malformed inputs UNKNOWN/full
  original range. Both shell intervals are retained by a single conservative hull.
- Actual marker-completing omitted-query control also has74completion records
  and native reportPASS, but the numerical verifier correctly FAILS omitted real
  hits and malformed-descriptor obligations. Synthetic allUNKNOWN also rejects.
  Marker completion or zero readback alone is never called query execution proof.

Observed v2 pipeline creation186.1622ms is for this SMALL kernel, cache uncontrolled.
It is NOT full Solar startup, GPU execution timing or FPS. The prior production
compile gates and whole-frame costs are not replaced by this number. No unchanged
warm-cache rerun or performance timing was performed.

Evidence under docs/evidence/cube-sphere-sector-gpu-2026-11-01/ preserves all three
fixtures/reports plus final full suite. Reproduction:

```text
node tools/cube-sphere-sector-gpu-fixture.mjs generate <same-directory-fixture>
gpu-buffer-fixture.exe <fixture>/fixture.json <fixture>/report.json
node tools/cube-sphere-sector-gpu-fixture.mjs verify <fixture> <fixture>/report.json
```

Use generate-omitted/verify-omitted explicitly for the expected-failing numeric
control. Never rewrite failed v1 evidence or change tolerance after a GPU result.

## Verification And Next Gate

33focusedPASS including real Naga positive/control wrapper validation. Final full
research3415tests/3382PASS/33skip/0fail96.30s, concurrency4. Descartes closed.
No production build, ordinary game image, browser GPU, native application,
DX12/Metal/Pico or measured speedup acceptance. This module is unreferenced by
the ordinary pipeline builder; no public/default change or extra runtime bank.

NEXT: source-certified per-cell height bounds and hierarchy cooked once per
immutable generation, camera-relative packing/binding16 cohort ownership, then
ordered candidate ranges feeding the original field/root/mask/normal authority.
Unknown source enclosure keeps canonical search. Do not merely use vertex
heights, substitute broadphase intervals for hits, restore the inaccurate planar
cover, or repeat per-march GPU mixed-interval proof construction. After numeric
and lifecycle gates: matched actual ground/character/moving/HDR/full-frame cost,
startup and native/public integration. Full original goal remains active.
