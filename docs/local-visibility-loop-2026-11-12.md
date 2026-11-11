# Local Visibility Callsite Loops

## Shared Candidate

`shaders/webgpu/local-visibility-loop-source.mjs` is an explicit OFF-by-default
ESM transform, applicable to shared WGSL before web/native compilation. It
requires two exact historical functions and an independently checked selector
range. Comments/duplicates, body drift, symbol collisions, overlapping/forged
ranges and repeated application reject. No application registration changed.

Only `characterLineLightVisibilityAnalytic` and `lineLightIrradiance` change.
Five explicit character queries become one callsite in a five-element loop;
three sampled queries and a separate closest-point call become one callsite in
a runtime one/three-element loop. Sample coordinates/counts and first-value
assignment preserve original left-associated accumulation without adding zero.
All primitive queries, stage layouts/resources, thresholds and exact2.5 branch
semantics remain unchanged. Headlamp and other methods are NOT rewritten.

Text size actually INCREASES by757bytes per module. Callsite structure, not
smaller source size, is the intended change. Compiler unrolling/inlining remains
implementation-dependent; these observations do not count compiler IR copies.

## Actual NVIDIA Evidence

Selected source checkoutc458166de. Both actual original stages reproduce their
pinned SHA before modification. Each run uses one Dawn/D3D12 device, SAME
explicit pipeline layout and scene resources for both compiled kernels.

| Run | Original Pipeline API | Loop Pipeline API | Ratio |
| --- | --- | --- | --- |
| Direct, child23964 | 95398.2062ms | 37689.0875ms | 0.395071 |
| Specular, child10740 | 102867.5378ms | 36857.1223ms | 0.358297 |

Both owned processes completed code0 without deadline expiry, in145.313s and
152.197s respectively. Both18case sets are byte-exact over COMPLETE scratch
records (64x16B Direct,64x384B Specular). Added line-only controls cover actual
F32 values at/either side of0.5/1.5/2.5. All ten prior cases remain unchanged.
Positive light and shadow witnesses exist; no-op output cannot pass the reader.
Direct baseline executes before candidate compilation. API observations are
serial/order/cache-sensitive, NOT isolated cold-start or portable guarantees.
Neither job measures steady full-frame GPU performance.

`tools/local-visibility-loop-evidence.mjs` reconstructs the source transform,
family/seed/G-buffer/scene sphere+line payloads, all496B uniforms, scratch
preservation, positive/shadow witnesses and recorded26/28resource cleanup
recipe counts. It derives compile ratios from the two original timing rows.
This is not GPU readback proof of every bound scene buffer or object destruction.

Archives (all run outputs, source snapshots and logs retained):

| Archive | Bytes | SHA256 |
| --- | --- | --- |
| local-visibility-loop-direct-20261112 | 101373 | a28eaa0c252fe5de0e479a6048ef5531294d5cd66fde27fb034c276c103e2491 |
| local-visibility-loop-specular-20261112 | 102122 | 84752fb48653ea702c793f30f99f878c4cb23453ee95c27d5e94a43ec443692d |

`tools/archive-local-visibility-loop.mjs` verifies each CAS replay before writing.
15focused tests PASS, including32character Boolean occlusion combinations in
scalar-component CPU mocks, method thresholds, drift/collision rejection,
archive corruption/no-op controls and retained slower-timing negative control.
WGSL assembly also passes. Assembly is not additional GPU or Naga qualification.

## Limits And Next Gate

The GPU fixture has disabled/fallback character storage, not a mixed five-ray
animated BVH blocker, and disabled real terrain data. CPU mocks are not an actual
WGSL/vector/F32/BVH oracle. Popper flagged these limits and initially missing
input/witness verification; the reader now authenticates those saved recipes
and distinguishes both families, but real-scene acceptance remains OPEN.

NEXT full-RHI pipeline swap with real astronaut/terrain, exact HDR/displayed
images across all existing shadow methods/poses, complete-frame median/P95 and
inclusive transition gates. Include startup/API walls without claiming a cold
cache. No activation, setting/cap/quality cut, deployment, browser-tab control or
security change follows these isolated successes. Full broad goal remains ACTIVE.
