# Parent Hierarchy Segment Admission

## Material Delta

This is a float64 diagnostic gate for hierarchical parent-height traversal,
not the closed point-node reduction cache, fixed local ERP derivative estimate,
or point-core range-loop jump. Parent ranges can span many cells. No production
shader, GPU binding, source selection, physics or renderer default changed.

Source lives in the private research checkpoint at the canonical paths below;
the development copies are in `.air-agents/release-validation/menu-route-96812632/`:

- `tools/candidates/parent-segment-domain.mjs`: curved segment radial and
  latitude extrema, continuous longitude unwrap, explicit positional uncertainty,
  strict fine602 weight-one ownership and half-open bilinear-cell rectangle.
  Optional sphere exclusion checks the whole segment, not just endpoints.
- `pointLongitudeOutsideSegment()` excludes actual stored point-frame longitude
  support by linear meridian half-planes. It includes `frame.anchor.w` in Z,
  matching `pointHeightCoordinate`; dropping this offset is incorrect.
- `tools/analyze-parent-segment-domain.mjs`: authentic captured reflected rays,
  original uniform/relief bytes and root rows, source hashes and generation hash.
  It uses the existing CPU parent min/max hierarchy, never substitutes heights.

The bounds are float64 diagnostics with an explicit 2m positional model and
arithmetic allowance. They are NOT portable WGSL/f32 certificates. Finite
sampling tests do not prove every continuous numerical boundary.

## Executed Evidence

Raw capture SHA256
`be166a56f1b46fa4d003b3f6104922f18708de519b42d69f59fc8885a7fbaf48`,
original b4413a60 tile5/frame22, not the newer Solar capture/current published
composed-bound source. The packet contains 5052 reflected rays; 88 original
MISS rays exceed 128 trace queries. All inputs are considered; missing or
uninitialized root rows reject the analysis.

Sphere-only suffix domain: 4360 intervals, 141390 logical hierarchy-node
visits, 401 enclosed suffixes, including 88/88 long misses. Sharper point
longitude exclusion: 4638 intervals, 167906 logical node visits, 669 enclosed
suffixes, including 88/88 long misses. Both have zero retained hits inside an
enclosed suffix. Those are CPU coverage results, NOT saved GPU queries,
root-bit equivalence, compiled pipelines or FPS.

The sharper result is `parent-segment-longitude-radius-domain-f64.json`.
The earlier `parent-segment-longitude-domain-f64.json` omitted anchor.w and is
INVALID; it is excluded from the checkpoint. Do not reuse it as evidence.

| Actual Ray | Last Recorded March T (m) | Sharper Suffix Start (m) | First Recorded Step Reaching Suffix | Logical Nodes |
| --- | --- | --- | --- | --- |
| 280 | 5394.670 | 7494.652 | Never before exhaustion | 1393 |
| 423 | 37363.184 | 14582.969 | 745 | 833 |
| 571 | 9055.661 | 22986.838 | Never before exhaustion | 518 |
| 580 | 25551.256 | 16467.730 | 873 | 1563 |

The four rows use original explicit 1024-step traces, not inferred branch tags.
Two cannot benefit before their old budget exhausts. A large empty suffix does
not establish useful admission at the current loop position. Hierarchy visits
also have a real cost; do not translate their count into GPU milliseconds.

13 focused Node tests PASS: dense curved/uncertainty witnesses, latitude
extrema, dateline, poles, blend boundaries, whole-segment sphere exclusion,
large-ball arithmetic scale, stored anchor radius, negative point-grid scale,
uncertain meridian/behind-plane crossings and malformed data. Independent Codex
review found the large-ball arithmetic scale gap; fixed before the final run.
No browser/GPU test was executed and no new foreground request was made.

## Decision And Next Gate

Do NOT integrate a whole-suffix parent-only miss shortcut as the Earth FPS fix.
Do NOT rerun this completed CPU coverage gate unchanged. The broader hierarchy
method is not rejected, but useful earlier intervals and point-blend ownership
remain necessary, as does preservation of the complete field/tolerance band.
Before any host/default work: actual-f32 support/radial enclosure, independent
underbound controls, all captured roots and budget-exhausted cases, then an
uninstrumented cost gate against the current composed-bound production source.
Foreground FPS, camera crossing, native parity and deployment remain open.
