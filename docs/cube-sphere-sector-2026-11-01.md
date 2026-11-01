# Curved Sector Acceleration Foundation

## Material Delta

This is NOT another nearest-opaque solver cap, per-step GPU interval builder,
or a repaired name for the rejected planar cover. The nearest-opaque cap already
preserved canonical step order and full Result/bodyDistance APIs and established
no useful gain (docs/nearest-body-hit-2026-10-30.md in clean main/release). It was
reread, not reimplemented or retimed. Source-helper and old minmax/interval-loop
trials stay closed. Public renderer remains dc851dcf/844e8348 policy.

The new representation separates a curved spatial search volume from the terrain
surface authority. A cube cell is five inward halfspaces intersected with a
radial shell. It contains the curved body instead of replacing it with a chord.
Preparing these bounds once per immutable source/cell is the intended direction;
this does NOT construct composed interval proofs in every marching iteration.

## Shared CPU Implementation

`engine/geometry/cube-sphere-sector.mjs` has no browser/RHI/IO dependency:

- `createCubeSphereSector` owns frozen cell/planes/radial bounds and curved AABB.
  The caller MUST supply bounds on the complete canonical source across the
  angular cell. Vertex extrema alone are insufficient. Nothing currently derives
  or authenticates those bounds for a composed world generation.
- Four exact dyadic cube-coordinate side planes plus front hemisphere avoid
  a near-degenerate triangle cross product at high levels. Six face mappings
  come from the existing common cube-sphere module.
- AABB extrema include endpoints and zero of both cube parameters, not only four
  corners. This retains face-centre and edge bulges. A32-epsilon f64 reserve is
  explicitly reported; it is NOT an f32 packing/GPU portability certificate.
- `intersectCubeSphereSector` subtracts body centre before arithmetic; finite
  nonzero directions need not be normalized. Angular clipping plus outer sphere
  and open inner-sphere subtraction returns up to TWO sorted closed intervals.
  Returned intervals are candidate ranges, never authoritative terrain hits.
- Closest-approach/cross-product discriminant avoids distant b*b-a*c cancellation.
  Angular dot rounding expands candidates over the finite radial ray reach,
  not arbitrary maxT. This prevents losing shared edges to signed rounding.
  This CPU implementation is not a continuous or portable f32 numeric proof.
- Explicit budgets/invalid/overflow cases reject. The owned descriptor is not
  a wire/GPU ABI and cannot be silently reconstructed from untrusted metadata.

## Executed Evidence

Independent Codex Hypatia implemented12 geometry tests in a disjoint test file.
First run10PASS/2FAIL exposed tangent duplicate roots and a clipped point-range
miss. Coordinator repaired the root formulation rather than weakening tests.
Added curved AABB witnesses and deep-edge tests: first edge test FAILED atpx/8;
coordinator added dot rounding enclosure before angular clipping.

Final focused15PASS. Cases include prior nz chord-witness direction intersecting
the actual flat sphere, both shell segments, exact flat roots/tangent, nonunit
directions, minT=maxT, cone misses, all six faces/poles/seams, body translation
1e12, invalid/degenerate rejection,4500 sampled AABB interior/boundary points,
and1080 rays starting on deep-cell edges through level30. These sample counts
are not an all-input numerical proof or a GPU measurement. Hypatia closed.

Full research Node suite3397:3364PASS/33skip/0fail,92.61s, concurrency4. Generated
log under docs/evidence/cube-sphere-sector-2026-11-01/. No browser, compiler,
GPU workload, native game or production build was rerun for this unreferenced
CPU module. It is NOT selected by any ordinary renderer or worker source cook.
The old planar cover still fails its quality gate and remains unpromoted.

## Next Acceptance Gate

1. Shared WGSL curved-sector query and camera-relative packing with conservative
   f32 bounds, small CPU/GPU numerical/negative controls and bounded compilation.
   Do not blindly cast level30 angular endpoints or use the f64 reserve as f32.
2. Immutable-source CPU height enclosure and hierarchy/resource ownership. An
   unknown/unproved range cannot become an admitted terrain root or fake sphere.
3. Canonical root/mask/normal work only within correctly ordered candidate ranges;
   retain later uncovered roots after masks, not just the first sector segment.
4. Matched moving/HDR/current-ground character and whole-frame cost/startup gates,
   then native/default/public promotion. No FPS, shader startup or public fix is
   claimed from these CPU tests. Full original goal remains active.
