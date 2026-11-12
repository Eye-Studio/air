# Canonical split field component (OFF)

`tools/relief-split-source.mjs` now accepts strict `canonicalGraph` QA mode.
Only `envelopeCover` can coexist; all other experiments reject. Two coordinate
angle bounds use guarded atan2. Actor stage always requests parent/camera;
composition admits only full polynomial policy2 or UNKNOWN, never opaque1.
Default/explicit-false generated shaders remain byte-exact to old archives.
Canonical scalar functions are unreachable in these bound-only stages.

`AIR_RELIEF_CANONICAL_GRAPH=1 node tools/relief-split-gpu.mjs <dawn> <fresh-dir>`
executes four pipelines/five ordered dispatches with canonical-cover monolith
as the reference. Adaptive wavefront opt-in is explicitly rejected in this
mode until consumer integration is qualified.

Actual RTX3060Ti/D3D12 child26476 exited0/18.015s. Five batches match every
80-byte bound prefix against2461canonical reference rows, with valid phase
states:1611full/850UNKNOWN/0opaque. Missing-camera control suppresses all1611
full results, keeps850UNKNOWN, and cannot claim the missing stage.11resources
destroyed, no shader/validation/device errors.

Pipeline API prepare times: radial2.240s, point6.242s, parent6.503s,
compose1.162s, sum16.147s. Prior monolith47.069s was a different sequential
sample including scalar reference work: NOT paired cold-cache improvement.
Whole five-pass GPU times6.356992ms first; steady4.521984,4.521984,4.521984,
10.485760ms. Last sample regresses substantially; not FPS/P95 acceptance.

Archive `docs/evidence/relief-canonical-split-20261112`:104444bytes, SHA256
`93ff1d7430e7e7cb4c9eabf3ee32b049d3063c8571323efcc01163de54e3c365`.
Verifier rebuilds inputs/source/reference hashes and checks raw timestamps,
work and negative-control states. Canonical capture cannot pass old admission.

Source/actual evidence checks do not prove continuous visibility, primitive
builtin contracts or canonical renderer integration. No production deployment,
browser Rocket3FPS improvement, native or mobile acceptance. Next work must
bound fallback/queue cost in the actual consumer without turning UNKNOWN into
clearance; do not rerun this unchanged fixed cohort as a substitute.
