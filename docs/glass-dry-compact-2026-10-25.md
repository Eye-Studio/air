# Water-Free Glass Records

## Contract And Implementation

`ray-pass-manifest.js::buildGlassTransportWGSL` selects compaction only for the
explicit immutable capability `primaryWater === false`. Default/true retains
the original3024B record and identical shader sources. Never infer absence of
water from a video toggle, scene brightness or a material hit. Browser/native
hosts already pass this capability and allocate scratch from manifest stride.

`ray-glass-transport-builder.js::compactOpaqueGlassTransport` maps five stages
to `GlassCompactPixel`: unchanged528B base plus three288B opaque parents. Each
parent retains resolved Hit/pathDist/skipAtm and one176B leaf. Total1392B,54%
less scratch (128x128 tile47.25->21.75MiB). Water-only arrays and branch fields
are absent; reflection/transmission/film legs are NOT removed. Lighting remains
Z12, with unused leaf lanes returning. No dispatch merge, sample reduction or
new optical approximation. Indexed Compose from f22d9b08 is retained.

Resolve setup and leaf initialization are extracted from canonical expansion;
phase and Beer/atmosphere operations retain their order. Changed policy markers
fail closed. A source-mutation test proves the setup propagates, rather than
silently preserving an independent copied implementation. Full water scenes
continue using the original record and math.

## GPU And Build Evidence

`tools/glass-compact-fixture.mjs` emits actual full/compact five-stage entrypoints
with deterministic external geometry/light/atmosphere stubs. Vulkan ignored test
`gfx::glass_compact_gpu_tests::glass_compact_matches_full_gpu` runs7x3pixels over
two reused frames/material contexts, poisoned scratch and six omitted-stage
controls.168 output channels match bit-for-bit, finite; every omission differs.
This does not prove full real-world optical transport on every backend.

Coordinator repaired a struct `select` in the worker's fixture. The native test
uses an explicit complete fixture layout, checks pipeline validation before
dispatch, and poisons scratch for each negative control so stale valid parents
cannot hide an omitted Expand pass. Positive frames exercise scratch reuse.
No all-zero/invalid-command result is accepted as equivalence.

Actual full production modules compile through native Naga and execute in the
ordinary Vulkan WorldDry scene. Default/full byte identity, capability rejection,
ABI offsets, guard order, policy drift and Z12 ownership have separate JS tests.

## Native Performance

RTX3060Ti,1280x800 window/640x400 internal, same default Orbit camera and all
reflection passes ready.120-sample GPU median groups, not shader compile times:

| Variant | Glass | Expand | Local | Solar | Compose |
| --- | --- | --- | --- | --- | --- |
| Accepted full record | 19.58 | 8.83 | 2.51 | 2.86 | 1.87 |
| Compact | 12.62 | 4.90 | 1.25 | 1.77 | 1.40 |
| Full reverse control | 19.51 | 9.48 | 2.47 | 2.97 | 1.77 |

Logs: `.air-agents/native-glass-compact-stderr.log` and
`native-glass-compact-control-stderr.log`. Reverse control temporarily bypassed
only compaction, retaining the same water-free capability and other passes.
Route restored before final build. HUD approximately46->71FPS is a local
observation, not general100FPS acceptance. Live clock/GPU clocks are not frozen.
Ring/actor/atmospheric-limb image remains present; distant ribs still alias.
Final compact B2 repeated12.47ms Glass,4.94ms Expand, HUD67FPS; the earlier
compact view showed71FPS. PID5524/window62458030 left MENU, log
`native-glass-compact-final-stderr.log`, no ERROR/panic/map failure.

Final checks: JS1375tests/1360pass15skip; native66pass10ignored (compact GPU test
executed separately); all-target CheckOnly with and without Jolt passes.
Existing local QA tab1570324445 executed ordinary WebGPU Orbit with full Glass/
Specular/Atmosphere ready, actor/ribs/stars/limb image, errors[], menu exit.
Glass solar compile15.79s and HUD5..8FPS remain explicitly unacceptable/unpaired;
no browser speedup is inferred from Vulkan. No new tab/server; public Rocket
tab1570324372 unchanged. QA returned MENU before final native measurement.

## Limits And Provenance

Cold compilation, web/M4/DX12 cost, noisy ribs, complete native scene/settings/
water/rocket/XR parity and all other full-goal gates remain open. A water-free
record optimization is not a fix for lake/glass-liquid physical rendering.
Cursor job68e0a66b completed481.636s/exit0/four allowed files/no violations.
Coordinator reviewed/refined derivation, repaired fixture/harness, ran actual GPU
and native reverse controls. No paid retry or duplicate worker was started.
