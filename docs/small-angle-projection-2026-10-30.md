# Small-Angle Projection Cost Gate: Closed

Private tools-only candidate; NOT accepted/default/shared production geometry.
installSmallAnglePointProjection pins canonical pointHeightCoordinate9f3f7bda
and replaces only its two atan2calls plus a helper. Fast domain is x>0,x<1e20,
abs(y)<=x/4096; use q=y/x and fifth-order atan expansion, preserve zero q;
everything else calls canonical atan2. No root/normal/field/step budget changes.

CPU98316f32cases:6574different rounded angles, maximum2.9103830456733704e-11rad.
At6371000m Earth radius that is0.0001854205m arc error; conservative reported
bound0.002966728m. NOT a generic height/root/normal bound: slope/contrast can
amplify coordinate errors, and grazing roots lack a lower derivative bound.
Cell/support/blend/local-certificate/moat decisions need uncertainty guards;
the existing margins cannot simply be assumed to cover an approximation.

## Actual Original-Scalar GPU Comparison

Same untouched packets and canonical scalar solver, no cursor/queue baseline.
NVIDIAAmpere,1440rays x6scenarios per run. Both runs8640roots/query counts match
bitwise, repair0/errors[]. Negative control omits the query (q0), so is not the
same control as the older one-advance cursor; sensitivity5676wide/4980local.
Observed passing rays do NOT establish universal floating-point equivalence.

| Dataset | Original per-dispatch ms | Candidate ms |
| --- | ---: | ---: |
| SHA-verified513-square real DSM / synthetic100m parent | 1.855488 | 2.060288 |
| Compact257-square/512m half-extent real DSM resample | 0.880640 | 0.921600 |

Fixed4warmup+16samples,8dispatches/arm per timed pass, AB/BA, per-arm45groups.
Raw values are batch8milliseconds; medians divide8. No useful gain in either
domain; CLOSED/REJECTED, do not run unchanged full-game/steep-field follow-ups.
No clock lock, maximum-frequency or whole-frame FPS claim. No scene rebuild.

Local probe independently rechecks the existing DSM SHA, samples its interior
onto a4m257grid/blend16, preserves the shader eye and first five packets. It is
OVERSAMPLED30m-source data, not new4m source detail.288input rows repeated5times
retain1440dispatch cases. Source/ray/packet tests and full Naga checks pass.

Reports ROOT docs/evidence/planet-regression-isolation-2026-10-30/
small-angle-projection-v1-wide-report.json and small-angle-projection-v2-local-
report.json, withjpg/errors. The generic numeric runner now allows EXPLICIT
nonidentical cost studies while retaining strictFAIL for any bit difference;
invalid GPU output still prevents timing. No quality gate was relabelled.

No default/frontend/native/production deployment changed. Next architectural
contract: terrain-range-acceleration-contract-2026-10-30.md.
