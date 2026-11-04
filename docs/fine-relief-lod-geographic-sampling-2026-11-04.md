# Geographic Fine LOD Sampling

## Implementation

`engine/terrain/fine-relief-render-lod.mjs:createFineReliefLodSamplingPacket`
exports only an owned, verified CPU render view. It preserves raw asset,
canonical parent packet SHA and geography identities. Each `words` access is
a defensive copy. The ordinary canonical field still has its unchanged packet.

This explicit sampling-only float packet has a 16-word header:
`[5,0,parentWidth,parentHeight,0,0,0,northPole,southPole,fineOffset,fineWidth,x,y,.5,10800,descriptor]`.
Parent heights follow at 16, then an eight-word descriptor
`[1,width,height,fineOffset,levelIndex,601,60,.5]`, then fine heights.
Version 5 and enabled=0 deliberately reject existing production header readers.
The zero extrema/Lipschitz fields do NOT authorize tracing the coarse surface.
This is not a live binding-18 upload or a replacement for versions 1-4.

`shaders/webgpu/fine-relief-lod-sampling.mjs` emits a binding-free helper using
the caller's existing float storage identifier and a selected function prefix.
The caller supplies the canonical GLOBAL parent height. Coordinates are latitude
[-90,90] and NORMALIZED longitude [-180,180]; world-layer normalization must
happen before f32 upload. This is intentionally narrower than CPU longitude
acceptance, not an implicit wrapped-longitude compatibility claim.

The helper checks finite header/descriptor words with exponent bits, exact
layout/dimensions/level and payload extent, geographic window, and loaded fine
texels. It preserves direct `coordinate*60+.5` L0 arithmetic. Coarser grids map
the same cell coordinate through `/601*(size-1)`. Canonical 10-degree support,
half-degree smoothstep and longitude wrap are retained. Invalid output is
`(0,0)`, requiring fallback; it never authorizes zero terrain.

## Verification

Independent worker authored `tests/fine-relief-lod-gpu-packet.test.mjs`: five
ownership/layout/defensive copy/parent distinction/canonical preservation tests.
Coordinator added generator contract tests. The explicit 21-file retained
LOD/fine/global suite passes 155 tests, no skips/TODOs (1719.5462ms observed).

`native/src/bin/relief-lod-sampler-probe.rs` now selects scalar ABI by explicit
fixture schema: existing normalized ABI remains u32/8MiB, geographic sampling
ABI uses f32/64MiB. Both retain exact three-binding validation, bounded reads,
contained input paths, poison output and real device readback. Offline rebuild
passed in 10.73s; a legacy normalized fixture still passes 150/150 after this
change. Compiler checks of unrelated native modules are not runtime evidence.

Reproduce the NEW geographic gate:

```text
node tools/fine-relief-lod-sampling-fixture.mjs <new-absolute-directory>
relief-lod-sampler-probe.exe <directory>/level-0.json
```

Run all ten `inputs.json` cases, then `omitted-store.json`, which MUST fail.
Actual source is verified ETOPO fine data e5415aca57a2fc04fe8e1a67d8b7d34f709317020bdec2f10d5067eeed008419;
the parent is explicitly a constant 100m supplied by the fixture caller. This
isolates the fine layer, NOT GPU sampling of the actual global parent.

RTX3060Ti/Vulkan/NVIDIA617.42: four levels 0/1/5/10, 149 queries each, zero
mismatches and uncaptured errors. Six corrupt-input cases (version, infinite
offset, NaN width, NaN descriptor, truncated packet, NaN height) also pass.
Queries include fine support/seam/corner positions and invalid geographic inputs.
Maximum error versus CPU F64 blend at uploaded f32 coordinates is
0.00339573432665929m; declared comparison tolerance is 0.1m, NOT a proven GPU
error envelope. Omitted-store control fails all 149 queries as required.
Authoritative receipt: `docs/evidence/fine-relief-lod-geographic-sampling-20261104.json`.
Final inputs/local readbacks: `.geo-lod-sampling-accepted-20261104/`.
Timings are host probe wall clocks, not GPU timestamps, whole-frame FPS or startup.

## Remaining Gates

No game import/default/browser/native RHI publication changed, no deployment.
The actual global parent GPU sampler must be shared and composed next, followed
by geographic f32 error, seam/normal/root competition and temporal transitions.
Point and dual windows remain canonical; actor/Jolt data is untouched. Do not
inherit old traversal Lipschitz or apply primary-view culling to reflection/Solar
demand. Native production layout still lacks binding-18 ownership; standalone
Vulkan acceptance is not native-game parity, Metal or browser acceptance.
