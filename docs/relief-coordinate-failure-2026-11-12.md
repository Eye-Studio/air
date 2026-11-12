# Coordinate failure: latitude numerator crosses zero

## Unchanged-Graph Instrumentation

`tools/relief-coordinate-diagnostic-source.mjs` instruments the exact pinned
`airPointCoordinateBounds` body with private captures and three early-return
reason codes. Removing all marked writes restores the original body exactly.
All capture slots initialize invalid per invocation, so unexecuted values
cannot appear as valid zero intervals. The tagged240B diagnostic retains its
poisoned160B unused tail and is never a field/visibility result.

Default capture: h, correction, longitude, latitude, cx, cy and returned X/Y.
`latitudeInputs:true` duplicates the original numerator/denominator expressions
before the unchanged latitude call, replacing cx/cy capture slots only.
It does not factor or replace arithmetic in the original call.

## Actual GPU Results

RTX3060Ti/D3D12 first child11848 exited0/5.501s.273root inputs all return at
reason3(final projection): h/correction/longitude/cx valid, latitude/cy invalid.
Preparation4.079s/dispatch0.524288ms,9resources freed/no errors.
Archive59439B `docs/evidence/relief-coordinate-failure-20261112`, SHA256
`2bdca3b6bbe282cdf2febdc21ad1d0d43bb0abbf16f6b4d54fcaf9dfce172d35`.

Changed operand capture child6652 exited0/5.943s. All273latitude numerators
are valid but include zero; all273denominators are valid positive normal
intervals within atan2's X domain. Across this capture X ranges6293642.5 to
6451448.5; Y ranges-213510.0625 to3623.93896484375. These are extrema across
intervals, not one point or a claimed physical trajectory.

Thus `airIvPointAtan`'s normal fixed-sign Y admission fails in EVERY root
latitude interval. This is the localized reason, not failed tile loading,
projection-denominator overflow, or a camera/composition failure.
Preparation4.383s/dispatch1.769472ms,9resources freed/no errors. Timing is
diagnostic only, not a paired speed or game FPS claim.
Archive60305B `docs/evidence/relief-latitude-inputs-20261112`, SHA256
`529b13f54446884b6bfff82f279d91bb9a63b4ecb03c409ebaa7c324b9390a07`.

Twelve focused tests verify strip-to-original source identity, source drift,
default-mode equality, early-return reason controls, unavailable-slot poison,
actual inputs/outputs, operand domain and wrong-layout rejection.

## Consequence And Next Work

Simply removing the normal-Y guard is not justified. The primary
[WGSL2026-11-06 accuracy table](https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy)
states atan2's4096ULP bound for finite normal Y and bounded normal |X|.
An interval containing zero cannot use that bound for every possible value.
This does not claim the real GPU returns bad angles at zero, only that this
portable enclosure model cannot certify them under that contract.

Next evaluate an explicitly defined portable small-angle source policy, with
the original full parent/camera mix retained, or a separate cheap broad phase
that avoids angular projection. Any source-policy change needs independent
scalar/image and full consumer cost validation. No silent math change, relaxed
accuracy guard, higher query budget or unchanged diagnostic rerun is accepted.
No production activation, deployment or ordinary Rocket3FPS fix is claimed.
