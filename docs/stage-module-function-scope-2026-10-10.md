# Staged Module Function Scope

## Current Candidate, Not Published

Codex Lagrange01a125c4-45c0-7a93-af93-3539200143ad audited clean84879de staged
sources via the shared manifest, maxSpheres32. Existing specular/glossy helper
scoping only removes local continuation helpers, not canonical module functions.
Actual generated source/reachable closure inventory:

| Stage | Source Bytes | Reachable / All Functions | Projected Bytes |
| --- | ---: | ---: | ---: |
| glassLighting | 179241 | 123 / 296 | 80228 |
| specularLighting | 174614 | 122 / 291 | 80121 |
| glossyExpand | 178693 | 115 / 293 | 76636 |
| directLighting | 179892 | 122 / 297 | 79418 |

Projected sizes only subtract unreachable function spans. These are NOT actual
driver IR sizes, measured compilation savings, frame-time gains or GPU acceptance.
Graph/compile promise caches already exist; no duplicate compilation finding.

## Invariants And Integration

Shared assembly owners: shaders/webgpu/ray-glass-transport-builder.js utilities
and shaders/webgpu/ray-pass-manifest.js build*TransportWGSL entrypoints.
Candidate must preserve retained function bodies, global declarations, bindings,
attributes, ABI, physical methods/sample counts, manifests and dispatch order.
Unknown dependencies/duplicates/malformed source must not disappear through
pruning; attributed functions must not leave dangling attributes. Global
initializers calling functions are roots. Keep an original-source diagnostic.
Monolithic buildRayPassWGSL and native production ray.wgsl remain unchanged.

## Acceptance Still Open

Worker implementation completed in the selected perf-web-release checkout:
shared selectStageModuleSource scans recognized top-level declarations and
balanced spans, includes parsed attributes in removal spans, keeps global-call
roots, validates function calls even in omitted bodies and preserves all other
source slices. finalizeStageGraph applies it to all15 tiled files; explicit
params.pruneStageFunctions=false returns original graph. Not a full WGSL type
or semantic checker. Unsupported call/attribute/declaration forms reject.
Actual source sizes glassLighting80220/specularLighting80113/glossyExpand76628.
Coordinator targeted37/full911 tests PASS, assembly11, all15 generated candidate
Naga parse/validation + SPIR-V PASS. Existing pinned helper hashes unchanged.
Initial build app36712eb0de/characterb438/stylesunchanged, dirty848 provenance,
not published. Zeno found P2: missing<array<f32, (2)>>() escaped the old call
regex in an omitted function. Coordinator replaced generic-call matching with
balanced template/parenthesis traversal, visiting inner identifiers too.
Exact unknown nested/shift-expression witnesses and inner-call control added:
23 targeted/full912 tests PASS. All15 generated post-fix stages are byte-identical
to the Naga-validated initial candidate. This is not post-fix host browser proof.
Independent follow-up completed: all three prior unknown-call witnesses reject,
inner constructor/shift calls remain reachable;23 focused PASS, no concrete new
live-call loss in the bounded scope. Reviewer CLOSED; source/host only.
Initial app367 all pipelines READY12:50:45.856Z/errors[], Joltactive/waits0.
Steady GPU10.94/p9511.34ms, CPU9.10/p9510.60, present11.95/p9512.70.
Independent RGB decode versus clean848 baseline physical x480:1100/y200:620:
all781200 channels EXACT. Files module-prune-candidate-initial-surface.png/txt
and -logs.json in the same evidence folder. GPU frame cost is unchanged, not a
measured speedup; cold-cache startup is not controlled or proven improved.
This initial app367 uses the pre-review host scanner even though generated WGSL
matches post-fix exactly. Final host-bundle and remaining scene gates stay OPEN.
Required remaining: fixed-seed actual GPU image equivalence and normal/glass/
water runtime gates. Separately
measure module and pipeline creation with explicit cache state; warm recompiles
cannot prove cold-start savings. Source byte reduction is not a speedup.

Baseline actual SAME IAB2/tab18 local4188 surfaceQA clean848/appfe35, all groups
READY12:37:44.620Z, errors[], Joltactive/waits0. GPU10.94/p9511.34ms, CPU9.00/
p959.82, present11.85/p9513.11. Captures module-prune-original-848-surface.png,
-surface-repeat-full.png/-surface.txt and -logs.json in primary cpu-refit-fused
evidence folder. Independent RGB decode comparison of physical region x480..1099,
y200..619:781200 channels EXACT across repeated baseline captures. Screenshot
API clip ignored requested origin in this provider, so do NOT use archived
-surface-region*.png as physical-region evidence. Compare slices of full PNGs.
