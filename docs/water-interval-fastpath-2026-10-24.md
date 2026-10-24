# Exact Interval Expansion Fast Path

## Cause And Change

Actual 120 accepted serial frames at 844x610, fixed lake time 12.5 s,
geometry/cascade/wave/background continuation enabled, projected primary direct:
whole parent GPU median 79.003648 ms / p95 83.64032 ms. All 51 observed passes
were timed, with no truncation. Wave admission median 47.054848 ms and child
interval clearance 20.545536 ms dominate. Endpoint ingress, preparation and
resolution each cost at most about 0.13 ms in this profile, so the independent
Cursor capacity review's proposed indirect-dispatch optimization is deferred:
it does not address the measured dominant cost.

`engine/water/occupied-ray-clip-source.mjs`: `occupiedClipExpand` now uses direct
integer bit offsets when both endpoints remain finite normal floats of the
same sign. For magnitude m, step s, normal minimum N and finite maximum F,
the guard requires N+s <= m <= F-s and s <= 0x007fffff. Every intermediate
encoding remains in that same normal range; induction on the original
one-neighbour step proves identical bits, including valid=1. Negative values
reverse bit-order direction. No origin bias, tolerance change, interval
narrowing, geometry simplification or sample reduction was introduced.

Zero, subnormal, overflow and large-step cases keep the original walk and final
admission checks. Shared consumers receive the optimization from the canonical
helper rather than a water-only numerical fork.

## Verification

- Independent Codex numerical review found no counterexample to the admitted
  fast branch; source mathematical proof only, not a performance assertion.
- `tests/occupied-expand.test.mjs`: 50,156 boundary/random bit-pattern cases
  compare against the original step walk. Existing intervals, nearest/launch,
  continuation, world endpoint and RHI tests: 110 selected tests pass, including
  Naga. Assembly and build pass; existing two terrain ESM warnings remain.
- Actual Chrome WebGPU `tests/occupied-expand-gpu.html`: 16,540 cases compare
  old GPU implementation, new GPU implementation and independent CPU bit oracle.
  All bit-identical, zero GPU errors. Raw evidence:
  `.air-agents/occupied-expand-gpu-20261024.json`.
- Pre-change full scene profile:
  `.air-agents/lake-wave-sky-cost-before-20261024.json`.

## Actual Scene Result

Built app `d19f4e721a`, character `0cbf121537`; identical query, camera, 844x610
internal size, fixed 12.5 s water and 120 accepted serial frames. Full parent GPU
median **67.731456 ms**, p95 **72.292762 ms** (before: 79.003648 / 83.64032).
Median reduction is 14.27%, not a claim of reaching the 10 ms target.
Wave admission is 39.682048 ms (before 47.054848); child interval clearance is
16.71168 ms (before 20.545536). All 51 passes timed, no omissions or truncation.
This is one matched A/B on this host, not an M4/native/VR or cold-start result.

The actual queue remains 1655 requests, no overflow, 664 complete materials;
child states remain 319 unknown/inactive, 2172 accepted, 817 wave-blocked and
2 unresolved misses. The background-bearing (670,346) request/material and all
nine sampled GBuffer/HDR pixel records are bit-identical to the preceding
`a7344a172d` baseline. No console errors. Full-frame equality was not captured.
Raw after-profile: `.air-agents/lake-wave-sky-cost-after-20261024.json`;
joint image/queue proof `.air-agents/occupied-expand-game-20261024.{json,png}`.

Next measured target remains interval arithmetic in the two expensive
traversals, not inactive endpoint ingress (under about 0.13 ms here). Preserve
all interval bounds and actual optical branches; do not flatten waves or turn
off reflection to manufacture a speedup.

The checkpoint contains the binding-free generator, extraction helper, dedicated
tests/QA and this note only. It does not publish the unfinished lake or represent
a complete copy of the dirty primary engine. Full water/native/M4/VR acceptance
remains open; no production release is implied by a checkpoint branch.
