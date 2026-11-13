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

## Interval GPU predicate

shaders/webgpu/geographic-domain-query.mjs adds a binding-free WGSL predicate
using the existing F32 interval operation model. It receives intervals for the
WHOLE virtual ray volume and tangent-boundary slope intervals; no atan/asin or
normalize is evaluated. Strict interval slope comparisons fail closed on
boundary ambiguity, malformed values, nonpositive Z or arithmetic overflow.
The caller still must establish valid boundary and virtual-ray enclosures.

Owned D3D12 child11500 completed exit0 in1.028s:10synthetic cases matched,
positive inside accepted; outside, boundary, negative Z, inverted interval,
invalid boundary, NaN, overflow, negative latitude and zero crossing rejected.
Output tail intact, zero GPU errors,3buffers destroyed. Evidence:
evidence/geographic-domain-20261113/gpu.zip. Naga and archive replay tests pass.
This proves execution on those inputs, not rounded canonical source coverage,
full-frame performance or native parity. No renderer bindings/default changed.
