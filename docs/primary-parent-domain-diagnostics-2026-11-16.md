# Parent Coordinate Domain Diagnostics

## Implementation

`engine/world/composed-relief-envelope.mjs` accepts explicit boolean
parentDiagnostics, default false. On an existing parent-coordinate UNKNOWN it
copies only validated finite ordered directionBounds[3] and unique failedAxes
(at most3) into deeply frozen parentDiagnostic. Missing/malformed diagnostics
are omitted. UNKNOWN status/reason, arithmetic, height queries, source policy
and classification are unchanged. No second coordinate evaluation is added.
No runtime renderer imports or default activation are added.

`tools/primary-parent-domain-diagnostics.mjs` replays the existing authenticated
19-ray GPU camera/shell archive through the SAME CPU classifier with8queries,
minSpan.25/maxDepth32/stopAtFirstUnresolved. It compares classification with
the existing diagnostics-off analyzer before reporting. It launches no GPU
or browser and makes no network requests. Example reproduction, fresh output:

```text
node tools/primary-parent-domain-diagnostics.mjs <fresh-report.json>
```

## Actual CPU Replay Result

All19 rays remain UNKNOWN after152queries, with no positive prefix. All152
coordinate failures are fixedX: the X enclosure straddles zero across normal
values. None is exact-zero, subnormal-only, fixedY or positiveZ failure.
This identifies an enclosure-domain problem, NOT actual physical sign changes
or the numerical source of its width (such as cancellation).

Across these queries, the positive X upper endpoint is
1.7264423149754293e-5..1.7603510059416294e-5. Y spans
.33188048005104065...39842313528060913; Z spans
.9026197195053101...9603793621063232. Full three-axis bounds are retained,
including supported axes, rather than reducing diagnostics back to a reason.

`f32-coordinate-interval.mjs::atan2PositiveX` currently declares its accuracy
model only for fixed normal-sign numerators. The parent model therefore MUST
keep rejecting zero-inclusive X. Input FTZ hulls alone do not establish a
native atan2 accuracy contract on zero/subnormal arguments. A future narrow
positive-denominator zero-inclusive model needs separate mathematical/spec
justification and real GPU validation; no guard was relaxed here.

## Evidence And Limits

Archive docs/evidence/primary-parent-domain-diagnostics-20261116.zip:
21299bytes, SHA-256
de25b33322b3f5bfd615351849a4e0abd1aca100f036c0b0b8f2e26340bb0d7e.
It retains the complete CPU report and source snapshots, referencing existing
authenticated GPU inputs, not a newly executed GPU field test.

13 focused tests pass: default result shape, optional immutable diagnostics,
malformed fields, single coordinate call, unchanged supported cases, complete
CPU replay/category counts and original19-ray evidence/Naga checks. The
original historical tool and GPU receipt are unchanged. No FPS, interval
clearance, first-root, field GPU accuracy or ordinary runtime acceptance follows.
Do not repeat the old GPU camera corpus to recover diagnostics already present
in this CPU report. Next evaluate a justified zero-inclusive angle domain,
not budget increases, arbitrary epsilon or UNKNOWN-to-clear conversion.
