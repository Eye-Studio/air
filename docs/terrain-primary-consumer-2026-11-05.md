# Primary Terrain Consumer Comparison

SUCCESSOR COST FAILED: terrain-primary-cost-2026-11-05.md. Analytic bbox
producer+Trace~6x slower at768x432/131072tri. Historical NEXT integration text
below superseded; do not install/repeat this method. Call reduction is not speed.

## Actual Method

`shaders/webgpu/terrain-primary-consumer.mjs` specializes the canonical Trace
stage through the existing WGSL function/dependency selector. It copies the
actual gravity-body/opaque-scene/water-scene function bodies, replacing ONLY
the local terrain query with an admitted primary texture hint. Invalid, disabled,
empty, nonfinite, nonunit-normal, near-floor or dimension-mismatched hints use
the original full local query. The canonical global query, root mask, strict
nearest comparisons, object loops, material reconstruction and raw bodyDistance
remain unchanged. Unused original functions are dependency-pruned, not executed
as a second full trace. No private invocation state or global-query elision.

This is an explicit candidate factory, not installed by the game's renderer.
Group2 contains unfilterable rgba32float input and a16-byte admission header.
The header is NOT a source/view generation proof; ordinary binding/publication
must establish that independently before this can be enabled in the game.

`rhi/terrain-primary-admission.mjs` separately checks coverage: one regular patch,
matching source identity, LOD0, producer position bound<=1e-4m, reverse-Z and
infinite far. Its conservative near bound lies below the canonical terrain
minimum distance for every pixel/coverage phase, including basis tolerance and
rounding margins.1512 view combinations are tested. Full source validation is
cached ONLY by frozen metadata with explicit safe revision; source geometry is
immutable within that revision. Projection/near checks still run per assessment.
Mutable/unrevisioned metadata is uncached. This avoids a per-frame O(grid) scan
with the real resident owner, but does NOT authenticate freshness or F32 ties.

## Actual GPU Comparison

`tests/terrain-primary-consumer-gpu.html` ran complete canonical and candidate
Trace shaders on NVIDIA/ampere in the existing Chrome QA tab. Inputs include
the actual9.33MB global DEM GPU packet, real geographic runtime patch, resident
analytic prepass, canonical camera and original material code. One-pixel colored
textures are deliberately simple test resources, not production imagery quality.
The objects case includes an actual ray sphere and oriented box; characters
and water are disabled in this fixture, so those runtime cases remain open.

Diagnostic-only group3 counters count local/global calls. gbufHit3 is separately
rgba32float here to retain raw bodyDistance even behind nearer objects; the
production G-buffer ABI is unchanged. Instrumented shaders must NOT be timed.

Final v4 results,32x24 pixels per case:

| Case | Local calls old/new | Global calls old/new | Comparison |
| --- | --- | --- | --- |
| Ground | 768/128 | 768/768 | Within fixed geometry gates |
| Sphere + box | 768/128 | 768/768 | 400 object pixels; flags/material retained |
| Admission disabled | 768/768 | 768/768 | All four banks word-exact |
| Empty hint texture | 768/768 | 768/768 | All four banks word-exact |
| Wrong dimensions | 768/768 | 768/768 | All four banks word-exact |
| Earlier global root | 768/322 | 768/768 | 446 earlier-global wins; word-exact |

Maximum hit/raw-body distance difference2.861023e-6m, normal4.023320e-7,
stored-color difference0; no comparison/validation errors. Fixed gates remain
1e-4m distance,2e-4normal,.002color. Raw banks and query counts are retained in
compressed v4 input/report with exact hashes;13 served-source LF hashes retained.
The global packet is reproduced from the tracked DEM and checked by SHA instead
of storing another9MiB duplicate. The Node analyzer recomputes all comparisons,
requires active local-call removal, unchanged global counts, nonvacuous objects
and earlier-global wins; poisoned raw words/counts/controls do not false-pass.

The earlier-root control initially failed as VACUOUS, not as a passed ordering
gate. Diagnostics exposed a fixture ABI error: uCameraHeight received1.75m local
ground clearance instead of343.648m height above the reference radius. Corrected
the fixture and added a regression for both camera poses. Earlier uninstrumented
captures and v2/v3 attempts do NOT establish the final world-ordering acceptance.
No production camera-height fix is claimed.

## Checks And Limits

Fourteen focused tests pass, including three full Naga shader validations.
Independent Codex worker implemented/reviewed coverage admission and cache tests;
its active-path concern led to real query counters, and earlier-global-root
concern led to the nonvacuous control above. Worker closed. Full Node suite:
3725 PASS,24 SKIP,zero failures,70.837s. All owned jobs terminal. No paid Cursor
retry/security change.
The existing QA tab returned to its prior menu; server/native window untouched.

No ordinary game/default/deployment, source/view lifetime binding, canonical F32
edge/grazing ownership, water/character adversarial comparison, native/Metal/VR
or performance acceptance. Fewer local calls is NOT a measured frame-time gain.
Before ordinary renderer wiring, measure COUNTER-FREE producer+consumer total
cost on representative resolution/source meshes, not just this tiny fixture;
retain the full scene quality gates and source-generation/frame bindings. This
is not the cost-closed local-query-first/global-prefix elision method.
