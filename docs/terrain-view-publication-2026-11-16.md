# View-Local Terrain Publication Contract

Status: opt-in CPU/RHI ownership contract tested with mocks, NOT ordinary scene
activation, current GPU execution, continuous geometry or a frame-cost result.
Existing uniform-target paired terrain publication remains unchanged.

## View And Source Pin

`engine/render/terrain-view-preparation.mjs::captureTerrainViewPreparation`
accepts only reference-only `sampled-local-target-met` results whose exact
errorPolicyKey matches the canonical frustum/projected policy for the supplied
view. It retains the source object identity, source generation and immutable
policy key. Missing/different source or view refuses matching. It does NOT
hash or certify mutable packets: the host must supply the real publication
identity/generation covering packed data AND the preparation surface frame.

`rhi/terrain-surface-publication.mjs::stageViewQualified` reuses the existing
latest-generation queue and CPU tile snapshot before asynchronous GPU creation.
No qualification flag becomes runtimeAdmitted or interiorErrorCertified.
The existing `stage` method still rejects view-local results.

`beginFrame(context)` returnsfalse for a stale/missing source or view BEFORE
calling the surface. Host must keep canonical fallback. Context must truthfully
describe the actual submitted view; this contract does not inspect GPU matrices.
`encodeRaster` rechecks context mutation and invalidates that frame until discard.
`encodeQueries` always refuses view-local geometry: coarsened offscreen portions
must NOT replace canonical shadow/secondary/physics queries. Source/view changes
cannot swap owners in an open frame; original submit/discard/fenced retirement
rules remain. Metadata checking has unmeasured CPU cost, no new GPU requests.

Nine publication tests plus existing raw GPU receipt and three frustum-policy
tests pass. The old GPU receipt predates this new view-local API and does NOT
qualify its runtime path. Actual RHI generation binding, moving/stereo/resize
cases, lit-image/occlusion/cost and ordinary browser remain open.

## Larger Far-Field Preparation Probe

Codex worker implemented `tools/far-terrain-preparation-probe.mjs` and five tests.
ONE10km x10km authored target-centred angular rectangle used the SAME authenticated
v4 packet/frame and existing projected policy (.25pixel,min.05m,max1m). Original
32768triangle/250000sample/8round budgets and all probes remain unchanged.

Result: `budget-exhausted: triangles`,96,582calls. Last COMPLETED round had
21,589triangles/10,913vertices and18,656bad triangles; further refinement could
not fit the budget. Holdouts did not start, no final tile/coverage was produced.
Do not call the partial topology a qualified mesh or increase caps to hide this.
The deterministic CPU test reproduces counts and authenticates packet/frame and
immutable viewKey. No GPU/browser/build/sweep/retry or performance claim.

## Next Direction

The earlier full-RHI seeded test ALREADY ran and did not qualify performance:
`docs/seeded-terrain-full-rhi-2026-11-15.md`. Primary attribution showed98.6% of
remaining compute in fallback, not the covered-object pass; far positives and
unresolved negatives are BOTH expensive. See seeded-pass-attribution and
seeded-root-work reports. Do not repeat the small local-tile full-RHI trial.
Need bounded far-field spatial subdivision/streaming and safe traversal, not
one giant tile, relaxed accuracy, cleared negative rays or more covered-stage
micro-optimization. Existing continuous/first-root and full-frame gates stand.
