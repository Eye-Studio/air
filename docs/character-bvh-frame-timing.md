# Character BVH Frame Timing

## Source And Contract

Runtime now measured in ordinary local Lab99e447e603: BVH4.70ms inside
packet5.00ms. Saved local-character-bvh-subset-20261010 PNG/text. This updates
the original pending note below; not an optimization/M4/full GPU budget.
See character-shadow-gpu-refit.md for candidate implementation and missing gates.
env/browser/app.js brackets only buildShadowBvh with performance.now when
framePerf exists; ordinary uninstrumented boot does not call that timer.
env/browser/presenter.js exposes CPU character BVH subset ms as its own rolling
120-sample median/p95. It is INCLUDED in CPU packet, not an additive category.
Missing character and missing/invalid samples are not invented zero timings.
Geometry, topology, materials, shadow upload and render order are unchanged.

tests/character-bvh-timing.test.mjs verifies subset statistics, missing/NaN
admission, formatting and guarded app wiring. Main14focused tests and release
1focused test PASS; release build PASS. Instrumentation remains uncommitted/
unpublished, but runtime WAS collected on local99:4.70ms initial/saved and4.60ms
fully warm. Current public c0b3934 still lacks this additional row. These samples
are BVH-only subset observations, not performance improvements or M4 evidence.

Next: execute and validate the full-mesh GPU refit candidate, then move posed
geometry preparation/refit to GPU with matching topology, normals, previous
pose, stable local precision and fenced buffer lifetime. No capsule silhouette
substitution, identity-only caching mutable arrays or hidden quality reduction.
