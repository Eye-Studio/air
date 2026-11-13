# Geographic reference-field upper boxes

`geographic-shell-box.mjs` encloses complete supplied spherical cells and radial
ranges in F64, including quarter-turn extrema, dateline and polar intervals.
Curvature is retained; body-center/origin subtraction stays F64. It is not a
flat sampled patch. Host arithmetic reserves are NOT a rigorous interval proof.

`relief-geographic-boxes.mjs` snapshots the supported v1/v3/v4 height packet via
existing immutable envelope hierarchies. Parent queries include all bilinear
neighbors/poles/wrap; intersecting10degree fine tiles use their actual60x+0.5
coordinates and all neighbors. Whole actor/camera ranges with unknown weights
retain the parent-subtracted v4 correction, not an invalid convex-only union.
At most4096cells are produced. No renderer or source capability was registered.

Actual retained Rocket v4 field, domain22.5..23.5latitude/-0.5..0.5longitude,
8x8cells: source hierarchy preparation89.8322ms, cells3.0216ms,11720nodes,
64boxes, reference heights290.593658..422.723328m versus global maximum6258.655273m.
These are single CPU observations, NOT per-frame budgets, GPU speed or proof
that projected AABBs are tight enough for useful receiver clearance.
Preparing source hierarchies every frame would be inappropriate.

Evidence `evidence/relief-geographic-boxes-20261113/cpu.zip` retains output and
source snapshots. Exact field bytes are referenced bySHA to
`evidence/solar-history-observed-view-20261113/gpu.zip`. Replay rebuilds all64boxes.
Ten related unit tests plus the actual-field replay cover dense spherical
samples, rebasing, poles/dateline, fine-neighbor peaks, mutations and budgets.
Independent review found no concrete missing neighbor/composition defect.

Limits: reference arithmetic only, not rounded WGSL. No explicit terrain/basin,
other objects, source fallback, full ray-domain coverage or GPU certificate.
Ordinary JS trig/coordinate arithmetic reserves are not outward-certified.
Both sourceCoverageCertified and gpuCertified stay false. Next requires those
contracts plus projection-tightness/coverage and actual GPU full-frame cost,
before using any result to skip a real shadow query.
