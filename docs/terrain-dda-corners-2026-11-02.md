# Local DDA Corner Reuse: Rejected

## Material Change

This is not the closed global-height texture, range hierarchy, masked-prefix,
deferred-normal, mesh or sky-cache method. The candidate changes only
`intersectTerrainPatchLocalAt`: retain the four already-computed cell corners
per invocation, reuse two after a cardinal DDA transition, load two entering
corners. Initial and diagonal cells retain four loads. The field, triangle
equations, traversal/exit/tie order, patch masks and global marcher are unchanged.

The source factory is tools-only and pins the entire original function. It is
NOT registered or enabled in browser/native/default shaders. The shared engine
implementation remains unchanged after this rejection.

## Actual Paired Cost And Numeric Gate

The fixture reuses the complete captured frame75 body-helper workload from
`docs/recorded-body-hit-2026-11-02.md`: original source, original 3418 body ray
ro/rd, full uniform/global/local-terrain bindings 0/18/16. It does not replace
local-terrain hits with the earlier global-height-only helper. Other objects,
textures/material selection, full traceScene and whole frame are NOT replayed.

Existing protected native gpu-buffer-fixture, RTX3060Ti/Vulkan/NVIDIA617.42:
both outputs completed3418 rows/errors[], invalid0. Same-backend comparison
finds21 differing output words, all root-t column0; normals/identities unchanged.
No numeric tolerance was introduced or widened. Browser-recorded root words
differ in2288 original and2289 candidate rows; those cross-execution differences
are retained, not used as an equivalence oracle for this paired comparison.

Fixed acceptance requires exact output words, median ratio <=0.90 and p95
ratio <=1.05. Four warmup batches,16 retained alternatingAB/BA batches of8
dispatches each,1ns timestamp period, verified raw arrays and recomputed medians:

| Arm | Median ms/dispatch | p95 ms/dispatch |
| --- | ---: | ---: |
| Original complete body helper |0.423964|0.485508|
| Reused local DDA corners |0.446998|0.508276|

Median ratio1.0543300846: **5.43% slower**, numericFAIL/costFAIL. Stop this
implementation; no branch-layout, packing, dimension or threshold retry.
Pipeline creation82.0509/3773.5587ms has uncontrolled cache/order; it does not
establish a cold compilation regression or startup/FPS result. GPU clocks were
not locked. Pre-run nvidia-smi showedP8/225MHz,util33%, and no native game or
other fixture process; not a per-frame clock or exclusive-system guarantee.

## Reproduction And Scope

`tools/terrain-dda-reuse-fixture.mjs` constructs exact files from the pinned
AIRATM01 capture, authenticates executor/input/report hashes, validates both
completion/error envelopes, finite roots/normals and word identity, then checks
the raw timing protocol. Generated binary inputs are ignored, reproducible from
the existing ROOT capture named in the predecessor receipt. No second GPU run
or negative-control cost run follows this already failed positive gate.

```text
node --test tests/terrain-dda-corner-reuse.test.mjs tests/terrain-dda-reuse-fixture.test.mjs tests/recorded-body-hit-fixture.test.mjs
node tools/terrain-dda-reuse-fixture.mjs verify <frame75.airatm.gz> docs/evidence/terrain-dda-corners-2026-11-02/paired docs/evidence/terrain-dda-corners-2026-11-02/paired/run-d7307028-fcdd-4b07-82eb-d2089aa4c957.json
```

Expected verify exit1, numericFAIL/costFAIL; that is not a native GPU failure.
Evidence retains actual fixture/reference/raw report/execution receipt/analysis.
21 focused tests pass:7 shared-source/cardinal/diagonal/drift tests,5 paired
report tests,9 predecessor qualification tests. No full suite/build/native
rebuild/browser scene or production deployment was performed. No FPS fix.

Lorentz implemented only factory/tests, coordinator reviewed and executed GPU
pair, then Lorentz independently recomputed raw differences/cost and reviewed
the verifier (no blocking finding, did not independently hash the executable).
Cause of the1..2ULP root changes is unproven, not attributed to compiler/cache.
No Cursor retry. Full original game/world/native/water/VR/performance goal
remains active. Next work must address the dominant actual transport rather
than repeating this small local-load rearrangement.
