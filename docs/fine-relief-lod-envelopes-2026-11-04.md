# Parent-Aware Cell Envelopes And Cover

Isolated codex/relief-lod-pyramid-20261104 candidate. CPU/F64 preparation and
cover model, NOT GPU geographic/root/normal rendering, native parity, FPS or
default/public admission. Extends the actual parent/fine adapter rather than
repeating the passed raw sampler/cover gates. Full original goal remains active.

## Implementation

engine/terrain/global-relief.mjs adds globalReliefHeightRange for OWNED decoded
fields. Closed geographic domains include every support texel with outward
index guards, seam wrap and actual pole means. A requested texel budget defaults
4096; exceeding it returns cached GLOBAL extrema, never an incomplete range.
Decoded source arrays stay private/shared, not copied into each range query.
This encloses the F64 parent model, not exact clipped extrema/formal intervals.

engine/terrain/fine-relief-render-lod.mjs adds fineReliefLodCellBounds for owned
views. Each CLOSED coarse cell has F64 height/error/weight envelopes. Its actual
unwrapped half-sample geographic extent determines min/max of both smoothstep
ramps, with outward coordinate padding. Parent range comes from the owned global
source; in full-weight cores no parent query is needed. Convex blend extrema
over parent/fine/weight intervals include BOTH original and coarse surfaces.
Error uses raw residual times maximum weight plus independent F64 blend guard;
L0 remains exact. Arrays are private; cached frozen certificates expose copies.
Repeated canonical+asset view creation now reuses the same owned view/certificate.

engine/terrain/relief-lod-cover.mjs adds createFineReliefLodRegion. Private common
constructor reuses the SAME bounded uniform-level planner and summaries. Public
raw API cannot inject arbitrary proof callbacks. Assets snapshot before await;
actual canonical window/radius derive geography, not a caller-supplied footprint.
Required L0/source/shape/unique-level checks remain. Canonical-only mode includes
the parent/raw union. Output geometryModel and immutable geometryContext bind
canonical packet SHA, window, radius and CRS; compare this context, not raw fine
generation alone. No point/dual-window composition or renderer packet is emitted.

## Evidence

```text
node --test tests/global-relief-range.test.mjs tests/fine-relief-lod-cell-bounds.test.mjs tests/fine-relief-lod-region.test.mjs
node tools/fine-relief-lod-envelope-fixture.mjs --out=<new absolute JSON file>
```

Coordinator148focused checks PASS1625.2ms/0skip/TODO across the retained LOD,
fine/global packet/kernel/seam suites. Avicenna independently wrote7range tests
and4cell-envelope tests: dense poles/seams/full360/large legal longitudes, local
range usefulness, cap fallback preserving peaks; dense closed-cell original/
coarse blend/weight/error checks over two halo-matched602windows/coarse5/10 with
parents outside raw fine extrema. Independent read-only region integration
review found no actionable issues. Coordinator3integration tests demonstrate a
visible high parent that raw-only culling would discard, distinct parent contexts,
snapshots/rejection/canonical-only fallback and unchanged canonical packets.

Actual pinned Alps report:
docs/evidence/fine-relief-lod-envelopes-alps-20261104.json.
Sourcee541..8419, levels1/2/5/10,113764cells,1023876closed-cell sample comparisons.
ALL actual original/coarse heights, differences and weights enclosed.40313sample-
cell incidences lie OUTSIDE the earlier RAW height range; they are not distinct
positions or a claimed production bug, but show why raw proofs cannot authorize
blended geometry.22889local parent queries,0global budget fallbacks on this data.
L1certificate preparation12.85ms observed, audit147.54ms; offline CPU wall clocks,
not per-frame costs. Eight view plans take1..65tree checks, retain canonical at
10/200km and selectL2 at2000km/L10 at20000km for core and seam viewpoints. Host
planning0.025..4.178ms is not controlled FPS/GPU timing. Certificates are explicit
preparation/cached data; do not construct them per frame.

Canonical GPU packet before/after remains7360b98eec7e427f386068ecc49e114c4cfc7cccb6a37557fa5f8e742c7bc3c9.
No app/native/GPU/browser build/run was needed or claimed; JSsyntax/diff checks
pass. Prior exact canonical baseline and standalone Vulkan sampler gates remain
separate. No UI/window/server/certificate/security changes or deployment.

## Remaining Gates

These envelopes cover the CPU SINGLE parent/fine field. Next implement/validate
the shared GPU geographic blend ABI and actual source-composition/normal/root
behavior, preserving point/dual-window features and canonical actor/Jolt data.
F64 engineering margins are NOT GPU-f32/geographic-error guarantees. Reflective/
Solar rays need their own demand; primary culling never evicts their geometry.
Owned RHI generation/context publication, temporal reset/morph, actual frame
image/HDR/startup/GPU-cost/native tests remain before default/public promotion.
