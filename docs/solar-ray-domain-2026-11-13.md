# Whole-ray geographic domain reference

engine/world/geographic-box-containment.mjs checks a supplied body-relative
AABB against a restricted positive-Z, nonpolar geographic rectangle. It bounds
x/z and y/hypot(x,z), then monotone atan; arithmetic slack and strict angular
interior reject boundary uncertainty. Invalid, sparse, seam/pole or origin-crossing
inputs return unknown. This is an F64 reference, not outward WGSL certification.

Reuses planSolarCasterReach rather than a second sphere-reach implementation.
That existing planner encloses the complete outward ray capsule through the
supplied maximum caster shell, with horizon/night falling back to unknown.
Receiver-only admission is explicitly tested as insufficient: a receiver lies
inside, while its long segment leaves the prepared latitude rectangle.

Five new tests pass, plus five existing reach tests.100boxes/3300 sampled points
exercise reference containment; these samples do not prove rounded arithmetic.
The retained exact-frame GPU archive supplies100clear rays. Reconstructing the
canonical virtual origin, adding the optical2m bias and a1m capsule reserve,
all100 reference capsules fit the actual prepared rectangle. The1m reserve
is NOT a derived error bound on WGSL normalization/source evaluation. No GPU
query/renderer code was enabled by these tests, and no FPS claim follows.

Next derive rounded canonical virtual-frame/ray enclosures and authenticate
source support (point windows, parent and explicit terrain) before combining
this domain condition with numeric grid clearance in a full-frame candidate.
