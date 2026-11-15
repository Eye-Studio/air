# Opaque Actor Bound: Rejected Runtime Candidate

Status: OFF, not shipped, no FPS improvement claimed.

`tools/candidates/opaque-actor-trace-bound.mjs` substitutes a local slope bound
inside guarded actor support. An independent source review identified radial
floor and floating-point domain risks. Restricted guards were added, but general
first-root and floating-point qualification remain open.

Actual guarded D3D12 work run: child28136, exit0, 37470ms. Sample calls fell
from 12,239,052 to 8,761,331; terminal exhaustions from1989 to1529. There were
460 additional positive results and no lost prior positives. Counts alone
establish neither correct first intersections nor better performance.

Uninstrumented timing child4796 exited0: fallback median7.143424ms.
`tools/candidates/cached-opaque-actor-bound.mjs` hoists invariant setup and keeps
the cheap broad phase. Cached child28120 exited0 in38175.53ms, no deadline.
Across24 alternating measured pairs: canonical primary median4.325376ms,
seeded fallback6.422528ms (range6.225920 to7.405568). Covered median rounded
to zero at timestamp resolution, not free. These are isolated passes, not FPS.

Both variants are rejected for runtime activation. Do not repeat unchanged runs
or promote reduced sample counts as a speedup. Raw local receipts are under
`.air-agents/opaque-actor-bound-guarded-20261115`,
`.air-agents/opaque-actor-bound-timing-20261115` and
`.air-agents/opaque-actor-cached-20261116`; no portable archive yet.
Source/Naga checks: `tests/opaque-actor-trace-bound.test.mjs`.
