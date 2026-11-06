# Shared Bounds In Height-Source Coordinates

## Result

A source-owned partition now supplies useful partial field bounds without
world-axis cells or per-ray prepared game data. This is CPU feasibility and
replay of retained GPU observations, **not a GPU skipping implementation or FPS
improvement**. No runtime/default shader, resource ABI or production deployment
changes in this milestone. The full original goal remains incomplete.

| Check | Result |
| --- | ---: |
| Shared source nodes / leaves / unresolved nodes | 1023 / 512 / 0 |
| Actual canonical events / supported point queries | 4204 / 3115 |
| Positive point queries / observed field escapes | 2980 / 0 |
| Whole ray intervals / supported intervals | 1136 / 1050 |
| Positive whole intervals | 21 |
| Actual events inside positive whole intervals | 1066 |
| Observed interval-field escapes / unsafe positive events | 0 / 0 |
| Positive intervals containing a known hit root | 0 |
| Prior GPU source records, normal and changed | 5334 each |
| Records inside prepared core, each group | 5137 |
| Height/field escapes and non-unit observed weights inside core | 0 each |
| CPU source partition preparation in retained run | 149.1626 ms |

Positive point queries do not establish positive traversal intervals. Only the
21 whole intervals support the 1066-event overlap claim. The intervals beyond a
known first hit are not a license to skip that hit. All four positive-root cases
retain nonpositive/uncertain root-containing intervals. No root was recomputed
with skipping enabled, no GPU work was saved, and no cost gate was measured.
The twelve selected heavy rays are not representative full-frame scheduling.

One-node control with identical sources/queries supports the same 3115 point
queries, but admits 1340 positive points and only three positive whole intervals
overlapping 398 events. Detailed bounds add 668 whole-interval event overlaps.
Both arms have zero supported field escapes/unsafe positives. Source preparation
for the root control took 4.275 ms of CPU wall time. Neither CPU timing includes
GPU execution, and traversal work is not free: detailed point lookups visit
59281 nodes versus 3115 for the control. This is a granularity control, not a
performance win or a parameter sweep.

## Method And Ownership

`tools/relief-core-source-bound.mjs` proves unit actor weight from the **rounded**
edge/blend ratio on both axes. A lower ratio bound at least one makes clamp
return literal one. The literal smoothstep polynomial and axis multiplication
then return exactly one. For a finite parent, inherited
`parent*(1-weight)+height*weight` removes the parent dependency. Arbitrary
algebraic reassociation is not supported. The edge at blend itself is not assumed
saturated: the division allowance can leave it unresolved. Bilinear height
rounding still comes from `boundReliefPointSampleF32`; raw sample maxima alone
are not used as a rounded height ceiling. Existing blend models are unchanged.

`tools/relief-core-source-cover.mjs` builds a fixed breadth-first binary partition
in the actor's own grid coordinates. The captured 513x513 source with blend=32
prepares `[33,479]^2`, independent of queries or expected roots. Each node stores
the complete rounded height interval for its rectangle. The caller-owned frozen
cover records the logical source SHA, descriptor and full frame; a source
generation change creates a separate object. Only owned v3/parent1 snapshots
are supported, not v4 camera additive composition. No persistent renderer cache,
GPU upload or invalidation owner is claimed.

`exportReliefCoreSourceGrid()` verifies the balanced partition is an exact
regular layout, then exports fresh row-major caller-owned cells. The detailed
case is 32x16 cells, eight F32 values per cell (coordinate lower/upper bounds,
height lower/upper bounds, two reserved zero lanes): 16384 bytes. Values cannot
alias the cover or a later export. Unbalanced or nonregular layouts reject.
The intended next consumer can index directly rather than scan hierarchy levels,
but must verify actual coordinate membership after indexing and fall back on any
uncertainty. This export is not an executed GPU consumer or immutable upload
owner. Table SHA-256:
`7400b0298f0de6936499bbd49066a84a246ed21d2a8fcfa814752fc632260cc5`.

Lookup unions every intersecting closed leaf, including shared split faces.
An outside rectangle or unresolved leaf yields no bound. Radial height is a
separate input to field subtraction, rather than being inferred from an AABB
diagonal. The API is conditional on finite parent values; the probe enforces
that obligation before evaluating each ray interval or event.

`tools/probe-relief-core-source-cover.mjs` prepares the source cover before
reading any rays or observations. For whole intervals it uses the existing
rounded world-position/point-coordinate enclosure and ray-correlated radial
model. Parent geography/source bounds establish finiteness. Positivity uses the
maximum canonical root tolerance over the interval. Uncertain mapping and
out-of-core cases remain unresolved. Inclusive overlap counts events once.

For retained 80-byte GPU records, the same shared source bounds consume actual
observed coordinates, radial altitude and finite parent values. They contain
actual point heights and fields, and all in-core observed weights equal one.
These checks validate conditional source-space consistency, **not an independent
world-mapping/radial bound or newly executed GPU cache consumer**. Prior GPU
execution and its negative controls are in
`docs/relief-geographic-observer-2026-11-07.md`.

## Next Gates

The next experiment must implement amortized GPU traversal over shared source
domains, with actual rounded ray-domain boundary containment and canonical
fallback. Do not upload the per-ray QA intervals as game data, infer a whole-ray
rejection, reduce iteration budgets or lower terrain detail. Point/interval
overlap alone does not admit an optimization. Require source-generation/frame
ownership, changed/omitted controls, exact root and image checks, then actual
whole-component A/B/A cost. Do not repeat the rejected all-level hierarchy on
every sample without a new amortization mechanism.
Do not rebuild the bounds each frame: future ownership must distinguish source
height-content/blend changes from camera/rebase-only coordinate-frame changes,
while keeping those publications coherent. This QA snapshot does not implement
that renderer lifecycle.

## Reproduction

```text
node tools/probe-relief-core-source-cover.mjs FRESH_OUTPUT.json
node tools/probe-relief-core-source-cover.mjs FRESH_CONTROL.json --root-control
node --test tests/relief-core-source-bound.test.mjs tests/relief-core-source-cover.test.mjs tests/relief-core-source-cover-readback.test.mjs
```

`docs/evidence/relief-core-source-cover-20261107/report.json.gz` contains all
interval/event and observed-source rows, actual input/source pins and parameters.
Decompressed size 4647489 bytes; SHA-256
`066059e89a398036c8f32a37102c0dc8bf18cde4fe367f9760c4d7ea79e20ec4`.
The adjacent `root-control.json.gz` retains the complete one-node arm (4639061
decompressed bytes), SHA-256
`dcf78d762b8b2ab5152ac414feebbb6a4681f71f11ca94208d6b00c29aa8c14b`.
The retained test rebuilds and compares all rows, excluding only wall time.
Independent Codex review found no correctness issue under the stated model and
confirmed the finite-parent condition and separate interval/point claims. Cursor
was not called while its paid-executor breaker remains closed. No browser/native
process or GPU-counter/security setting was changed.

34 focused/related tests pass, zero skipped, using test concurrency one. Actual
output is retained in `docs/evidence/relief-core-source-cover-20261107/tests.log.gz`.
The existing pass assembly check succeeds, which is not shader compilation or
pipeline execution. The full suite and native/browser/Metal runtime acceptance
were not rerun or claimed; historical unrelated audit-pin failures remain open.
