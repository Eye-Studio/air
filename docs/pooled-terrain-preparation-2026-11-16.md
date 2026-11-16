# Remaining-Equal Terrain Preparation

The default historical fixed-share probe remains unchanged. Explicit
callAllocation=remaining-equal grants floor((250000-actualCalls)/(16-index))
source calls in the same row-major order. Calls debit immediately, including
failed attempts. Each tile runs once. Fixed2048 triangle reservations still
charge32768 in full; eight rounds per tile means128 total round allowance.
No triangle recycling, raised global budget or source/view/error policy change.

ONE changed CPU preparation succeeded16/16 (formerly15/16),64317sourcecalls,
4546outputtriangles,13638holdouts,50completedrounds. Tile9 used27499calls,
1861triangles/sevenrounds within its32547call grant. Its first four rounds match
the old failed attempt. Higher absolute residuals on coarsened portions must be
judged against per-triangle limits, not a universal .05m claim; maximum normalized
holdout residual remains below1. No seams or continuous certificate follows.

Implementation: tools/partitioned-terrain-preparation-probe.mjs shared scheduler,
thin opt-in tools/pooled-terrain-preparation-probe.mjs. Twelve original/adversarial
tests pass; receipt test independently sums accounting. Raw receipt:
docs/evidence/pooled-terrain-preparation-20261116.json. The one process returned
actual CPU meshes but they were not persisted; receipt retains metadata only.

No runtime admission, seam/coverage/root/physics/GPU/FPS acceptance. Next one
changed seam-validation and mesh-persistence harness must retain actual geometry
during the same run; do not repeat an unchanged success probe for better counts.
