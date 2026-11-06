# Shared Spatial Bounds: World-Axis Variant Rejected

## Result

The fixed shared world-axis partition covers **zero** of the 4204 retained
canonical trace events with a positive field bound. It is rejected before GPU
integration. There is no runtime/default/shader change and no production deployment.
This experiment is CPU feasibility analysis of previously observed GPU events,
not a new GPU execution, timing measurement or an FPS improvement.

| Measurement | Result |
| --- | ---: |
| Prepared nodes / leaves | 1023 / 512 |
| Positive leaves / unresolved leaves | 58 / 287 |
| Actual events / events inside prepared domain | 4204 / 3430 |
| Events with complete field bounds | 209 |
| Events with positive field bounds | 0 |
| Observed field escapes / unsafe positive events | 0 / 0 |
| Lookup node visits across those events | 65170 |
| CPU preparation wall time in retained run | 2022.6605 ms |

The zero escapes apply only to the 209 supported events. Zero unsafe positives
is vacuous because no event is admitted. The 58 positive cells do not prove that
useful work can be skipped. Node visits are CPU traversal counts, not GPU cost.
The selected twelve-ray heavy cohort is not representative full-frame timing.

## Implementation And Invariants

- `tools/relief-radial-box-envelope.mjs` encloses the literal stabilized radial
  altitude operation tree for an arbitrary F32 world AABB. It does not apply a
  ray-diagonal formula to a spatial cell. Primitive operation errors, optional
  subnormal flushing and partial contraction follow the existing QA arithmetic;
  arbitrary algebraic reassociation remains unsupported.
- `tools/relief-spatial-cover.mjs` constructs a breadth-first, longest-axis binary
  partition under a fixed node/depth budget. Evaluator inputs and returned nodes
  are frozen. Closed split faces overlap deliberately. Queries that straddle
  leaves union all intersecting bounds; any unresolved leaf makes the query
  unresolved. Queries outside the root never obtain a positive result.
- `tools/probe-relief-spatial-cover.mjs` prepares the partition before reading
  any rays, expected roots, step records or observed fields. The fixed domain is
  `[-16384,16384]^3`, maxNodes=1023, maxDepth=18. Each node composes rounded point
  mapping/sample, geographic parent1 coarse/fine support and radial altitude
  using the owned captured v3 generation. There are no per-ray prepared tables.
- The positive threshold is 0.3 m, covering the canonical root tolerance for the
  explicitly checked event range `0 <= t <= 300000`. Each event queries an
  enclosure of the separate/contracted `ro + rd*t`, not a nearest-only position.
  All certificate, ray-rejection and performance acceptance flags remain false.
- All retained inputs are byte-pinned. The source-generation identity and actual
  body/camera uniform are recorded. This is not a persistent game/GPU cache owner
  or a portable resource ABI.

## Why Not Integrate

World-axis boxes lose the correlation between long tangential displacement and
radial height. Their broad field intervals and unresolved angular/branch domains
do not identify the useful positive intervals established in the ray-correlated
experiment. Repeated tests at a larger node budget would not establish a good
amortized design and are not the next action.

Next investigate source/tangent-oriented domains retaining radial correlation,
with source-generation/frame ownership and uncertainty fallback. Evaluate useful
overlap before GPU integration; then require actual root/image identity and
whole-component A/B/A cost gates. Do not convert retained per-ray intervals into
game data, reduce tracing budgets or lower terrain detail to pass those gates.

## Evidence And Reproduction

`docs/evidence/relief-spatial-cover-20261107/report.json.gz` retains all per-event
query results, input/source pins, parameters and counts. Decompressed size 930985
bytes; SHA-256 `09975da538076b48fbadcf2bbd7c87bbdb340bc17924acb53defa60357c1ab29`.
Actual GPU observations originate in `docs/relief-step-overlap-2026-11-07.md`;
this continuation did not launch another GPU/browser/native process or change
counter/security settings. The user will restore the counter restriction later.

```text
node tools/probe-relief-spatial-cover.mjs FRESH_OUTPUT.json
node --test tests/relief-radial-box-envelope.test.mjs tests/relief-spatial-cover.test.mjs tests/relief-spatial-cover-readback.test.mjs
```

The retained-readback test independently rebuilds the partition and compares all
event results, not just summary counts. Synthetic scalar replays are regression
tests, not an exhaustive WGSL soundness proof. No full-suite, browser, native,
Metal or full original goal completion is claimed.

23 focused/related tests pass, zero skipped; actual output is retained in
`docs/evidence/relief-spatial-cover-20261107/tests.log.gz`. The existing pass
assembly check succeeds; it is not shader compilation or pipeline execution.
Independent Codex review found no correctness issue in union/face handling,
source selection, tolerance and the limited feasibility claims. Cursor was not
called while its paid-executor circuit breaker remains closed.
