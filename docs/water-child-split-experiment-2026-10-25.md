# Child Query / Color Split: No Meaningful Gain

Status: QA candidates only, default original unchanged. Neither compact source
nor split application is accepted as a performance improvement or production
release. Full goal, water quality, native/M4/XR and 10ms frame gates remain open.

## Method And Invariants

`shaders/webgpu/water-child-variants.mjs` derives variants from the canonical
clearance source. Compact retains reachable functions (45 to 40) without changing
retained function bodies. Split keeps the original interval traversal and its
first-non-CLEAR early exit in a query pass; a second pass checks the same wrapper
and launch proof, authenticates the saved clearance, then applies original RGB,
Beer and terminal state. Both use the existing 128B children and eight storage
bindings; no normal-frame extra queue, allocation or CPU readback.

`rhi/water-wave-continuation.mjs` selects original/compact/split explicitly.
Optional comparison copies input children BEFORE either candidate pass and runs
the original renamed entry on that independent COPY. Material reads only actual
children. Same encoder and producer/endpoint leases remain held through fence
and validation. `engine/water/child-clearance-compare.mjs` checks identities,
finite float lanes and all 32 raw words, including signed zero. Manual readback
only, never normal-frame maps. Invalid modes and comparison+work instrumentation
are rejected. The queue's comparison helper is aliased to avoid flag shadowing.

Browser QA route: existing fixed cascades/wave/sky/staged-parent route, add
`lakeChildClearance=compact` or `lakeChildClearance=split`. Add
`lakeChildClearanceCompare=1` ONLY for correctness, not timing. Ordinary game
keeps original. Focused host additions are in `water-child-split-host.patch`,
applied after the previous child-work patch; not whole dirty host overlays.

## Evidence

Same reused Chrome/NVIDIA Ampere tab, canvas1689x1221/internal844x610,
pixelScale2, AA/reflectionsON/SSRoff, fixed12.5s/Hs3m. Baseline/compact build
appf3c8317a99/character575b2e65e2; split build app34409bfa0c/character61e6b4cc2d;
stylesfc33aee7e2. Dirty primaryfa4e4fa provenance, not a release build.

| Variant | GPU Median ms | GPU p95 ms | Child Query Median ms | Apply Median ms |
| --- | ---: | ---: | ---: | ---: |
| Original |24.444928|25.7589248|6.225920|n/a|
| Compact |24.608768|25.4967808|6.324224|n/a|
| Split |24.313856|26.0538368|6.094848|0.065536|
| Split repeat |24.313856|25.2379136|6.160384|0.065536|

Each row has120 accepted serial frames and complete timestamps: original/compact
56/56 scopes, split57/57. These are render-capacity GPU timings, NOT displayFPS.
Split's nominal0.54% median difference does not establish a useful gain, nor
does summing pass medians establish whole-frame savings. Reference is OFF in
all timed rows. First split window includes startup waiting in host elapsed
time; only accepted full GPU frames count. Repeat is fully warmed.

Compact and split each compare3310 child records/105920 raw words with zero
changes. All six complete linear HDR/GBuffer fingerprints match original across
builds. Reference comparison does not prove final post/display optics or broad
live water quality. Browser error log empty; image inspected. Query still costs
about6ms after splitting. Compact compile8.6s versus original renamed reference
8.8s is not evidence of a compilation improvement; unused-function pruning is
not the demonstrated bottleneck.

Primary component218PASS/0FAIL/0SKIP, including actual Naga for four folded/sky
combinations and default-source hash invariants. Assembly/build pass; two
pre-existing terrain CommonJS warnings remain. Reproduce component checks using
the test paths in `water-leaf-source-closure-2026-10-24.json`.
Clean selected-tree export:178PASS/40Naga-unavailableSKIP/0FAIL. All104 closure
blobs exactly match tested primary source. Primary index/HEAD are not staged or
rewritten; only explicit component paths and scoped knowledge additions belong
to the checkpoint. Clean-export skips are not additional compiler acceptance.

Raw GPU evidence: `water-child-split-evidence/`. Independent Cursor review
child-split-review-20261025-3b2771ca timed out181.913s without a report or edits;
NOT a reviewPASS, no automatic paid retry. Coordinator verified actual pipelines,
all-record comparisons and matched whole-frame measurements.

Next: inspect/coherently reduce actual traversal work, keeping early termination,
all interval guarantees, budgets and image equality. Do not infer register
pressure or blame color application from the much faster diagnostic twin alone.
No new public deployment or meaningful FPS improvement is claimed here.
