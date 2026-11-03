# Point-view CPU Word Arithmetic

Successor to `point-primary-clean-2026-11-03.md`. The closed fixed-camera GPU
gate is not repeated. This change targets CPU work during changing views.

## Change

`engine/terrain/point-frame-segment.mjs` used a BigInt increment/decrement for
every adjacent-f64 interval endpoint, including repeated jet derivatives.
`engine/terrain/float64-neighbour.mjs` now steps the same IEEE754 representation
with two explicit big-endian Uint32 words and carry/borrow. It preserves signed
zero crossings, subnormal transitions, finite overflow rejection and the exact
number of outward ULP steps. No field formula, planner cap, source resolution,
shader, publication policy, camera signature or fallback rule changes.

The source-bounds index still uses its original one-time BigInt preparation.
That work is not per-view and was deliberately kept outside this patch.

## Independent Correctness

`tests/float64-neighbour.test.mjs` compares every finite exponent with boundary
mantissas, carry/borrow boundaries, signed zeros and20,000 seeded finite patterns
against an independent whole-word BigInt oracle. It also loads the actual
interval implementation with only the neighbour replaced by that oracle and
compares interval/segment/ray-bundle results and exceptions. No mutable Git HEAD
or deep history is required in CI. Six tests pass. Independent Codex review
found no concrete numerical defect; this is not a GPU quality certificate.

## CPU Evidence

`tools/profile-point-view-cpu.mjs <capture.gz> <report.json> [reference-worktree]`
validates archived AIRPRI01 checksums and alternates candidate/reference within
each pose for21rounds (five warmup,16 retained). It changes position each round,
uses the same16-leaf policy/all five coverage phases, hashes every plan, closes
all views and retains every timing sample. Reference is the unchanged research
worktree atc2ee5bc6f; input capture is its tracked
`docs/evidence/primary-source-capture-2026-11-03/source-34.airprimary.gz`.
Decoded capture SHA256:
`d03818780664970a5e88509e80342cd77670fa1e288ad89ef9ee0ffb0ed30845`.

All252 candidate/reference plans match exactly. One source index each,
zero active views after the sweep. Selected alternating median milliseconds:

| Position / Pitch | BigInt Reference | Uint32 Candidate |
| --- | ---: | ---: |
| x0 / nadir | 1.108 | .903 |
| x0 /30 degrees | 2.998 | 2.149 |
| x0 /60 degrees | 1.859 | 1.357 |
| x7500 /nadir | 3.037 | 2.312 |
| x7500 /30 degrees | 2.683 | 2.020 |

Raw before and alternating reports are in
`docs/evidence/point-primary-clean-2026-11-03/cpu-before.json` and
`cpu-word-pair.json`. These are Node preparation costs, not browser FPS,
whole-frame cost or a universal latency bound. The actual browser16ms changed
view observation must not be declared fixed from this component profile alone.

## Idle Camera Invalidation

The first word-pair production build41642c5142/cac365bc51 preserved440492body
hits/miss0/unknown0 after a51.21m east move. Submitted preparation4.8ms,
later1.4ms/max7.2ms; errors[]. Not an equivalent baseline FPS comparison.
Two saved submitted views show the actual idle cache invalidation cause:
uniform77 (camera right.y) drifted from-1.0164e-20 to-1.3553e-20 with unchanged
camera position. `engine/camera.js` orthonormalized on every zero-input rotation.

`rotateFreeCamera` now returns without mutating the basis when no angle exceeds
the EXISTING1e-8 effective-rotation threshold. Real rotations still normalize;
explicit `orthonormalizeFreeCamera` remains available. No approximate cache key,
ray rounding tolerance or stale plan reuse was introduced. Three regressions
cover1000idle cycles/value and reference identity, all turn axes/orthogonality,
and explicit repair. The first arithmetic build fullsuite2918pass/8skip/0fail;
the later camera change requires its own final build/runtime gate.

Final combined checks:2929tests/2921pass/8skip/0fail88.192s, production build
PASS151.8s, app00f5e783ae/charactercac365bc51. The existing private HTTPS entry
was restaged and the same Chrome tab reloaded; no new server/window was opened.

Final browser gate, same build and source: initial preparationCount1; after
51.21m east movement count2/last3.8ms/max6.7ms/index1. Actual submitted frames
82 and122 both retain exactly count2/time3.8ms and all440492body hits/miss0/
unknown0. Console errors empty. Saved `idle-fixed-*` reports and image prove
idle invalidation stopped across40submitted frames, not merely a UI snapshot.
This does not prove continuous-flight FPS, all-camera cost, native camera parity
or public/default acceptance. Next: ordinary Earth spawn/moving-character and
camera cost/quality before choosing default admission. Do not rerun this exact
idle proof or the closed fixed-pose GPU comparison unchanged.
