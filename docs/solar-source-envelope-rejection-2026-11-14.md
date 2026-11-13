# Spherical surrogate rejected; canonical field reuse trial

Independent Popper review found a concrete source mismatch: physical spherical
boxes do not enclose the canonical camera-relative altitude surface merely
because body-center/origin metadata agree. With body center0, camera atR+100,
uploaded cameraHeight0 and flat height0, canonical altitude is zero at the
camera,100m above the producer's physical sphere. Even a virtual translation
does not remove all differences when rounded up is nonunit. Regression witness:
tests/solar-geometric-counterexample.test.mjs. Upper-grid remains OFF.

The reusable canonical path is field bounds, not assumed physical blockers:
boundRadialAltitude versus composed source-height bounds. Measured existing
buildComposedReliefEnvelope on175 recorded GPU-origin/direction/shell segments.
Strict canonical policy:0positive/175unknown (70actor support crossings,
105parent positive-Z/fixed-sign coordinate uncertainty). Existing crossing-union
and polynomial bounding policies still0positive/175unknown (70camera atan2
near-zero uncertainty,105parent uncertainty). Neither changes shader source;
changed-angle/opaque-elision policies were deliberately NOT enabled.

Single CPU observations: preparation91.6/92.0ms,175queries19.1/17.7ms.
Not per-frame GPU estimates. Result has no useful admissions, so porting this
exact path to GPU is not justified. Retained raw policy reports and executed
tool: evidence/canonical-ray-field-reference-20261114/cpu.zip. Replay derives
both175 classifications again excluding wall-clock times. Original GPU ray
evidence remains unchanged. Shell endpoints here are observed values, not a
continuous rounded endpoint certificate; no visibility/FPS acceptance follows.

Next address canonical source coordinate uncertainty through a bounded, reviewed
source policy with original-image comparison, or a complete source-aware
alternative. Do not relabel spherical-box sampled matches as canonical proof,
repeat unchanged zero-admission trials or activate this surrogate in production.
