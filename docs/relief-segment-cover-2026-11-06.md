# Adjoining Ray Coverage: Numerical Gate

## Method

The whole-path source boxes in docs/relief-query-counters-2026-11-06.md could not
exclude any of the eight worst outward misses. This experiment subdivides the
entire remaining ray segment instead of reusing a local4x4 ceiling outside its
support. It still DOES NOT authorize GPU rejection.

tools/relief-segment-cover.mjs calls the existing composed-source querySegment
model with fixed maxWork8192 per source. A closed segment is numerically clear
only when its field lower bound exceeds the maximum canonical tolerance over
that segment, max(0.05,maxAbsT*1e-6). Unresolved segments split at their midpoint.
Both children share that endpoint; sorted leaves must cover the original range
exactly with no gaps or interior overlap. Negative intervals, depth/world-length
limits, F64 midpoint stagnation and query-budget exhaustion remain explicitly
unresolved, including every unqueried pending segment.

Frame/source identities are checked before and after each synchronous query;
input vectors/results are copied. Bounded options are diagnostic stopping rules,
not rendering quality settings. All canRejectRay/certificate/performance flags
remain false even when numericallyPositiveCover=true. The model still lacks
portable rounded WGSL/trigonometric and physical publication certificates.

## Actual Captured Cohort

tools/probe-relief-segment-cover.mjs reads strict original217, pinned11463query/
root/counter bytes and the actual field header maximum6258.6552734375m. It picks
the eight longest outward misses and four longest positive hits, with stable
query-index ties. The complete segment is [0,positive outer-shell exit], using
the captured render/body frame and a stable outward quadratic. Fixed limits:
511queries, depth24, minimum world length0.01m. No parameter sweep was run.

| Query | Canonical Steps | Numerical Queries | Clear Leaves | Complete Positive Cover |
| --- | ---: | ---: | ---: | --- |
| 10236 | 513 | 27 | 14 | yes |
| 9025 | 480 | 23 | 12 | yes |
| 7381 | 479 | 17 | 9 | yes |
| 3280 | 478 | 15 | 8 | yes |
| 2192 | 463 | 15 | 8 | yes |
| 7382 | 448 | 17 | 9 | yes |
| 863 | 447 | 15 | 8 | yes |
| 4782 | 433 | 17 | 9 | yes |

All eight previously unresolved whole-path boxes now have complete numerical
covers, depth7..11. The smallest positive field-minus-tolerance margins range
0.003209..0.390961m: the3.2mm case explicitly prevents assuming a generous
unmeasured GPU-rounding allowance.

Positive-hit controls9874/4988/3881/10296 retain roots6370.8583984375/
2160.33349609375/2279.9140625/1492.4368896484375m. All four remain unresolved at
511queries/depth24, with explicit budget/depth leaves. None is labelled clear.
Four selected controls do not establish general no-false-rejection behavior.

Actual CPU query wall282.827ms excludes hierarchy construction/capture loading.
Numerical interval queries perform substantially more work than one canonical
height sample. Comparing15..27queries with433..513steps is NOT a speedup,
GPU cost estimate, amortization proof or permission to run this CPU tool per
pixel in the game. No GPU shader, ordinary source, binding or setting changed.

## Evidence And Next Gate

docs/evidence/relief-segment-cover-20261106/cohort.json.gz retains all12rays,
leaves/field bounds/identity/flags and timing. Raw report480502B/SHA
be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d.
Input tuples reuse the preceding counter receipt rather than duplicate assets.
Source/frame fingerprints remain original217/71a97491/70b80009 respectively.

Next: a bounded WGSL observer must evaluate actual ro+rd*t F32 positions and
canonical field values across these intervals, including source/blend seams,
and compare against the numerical bounds plus a separately justified rounding
envelope. Selected sample containment is still not an all-points certificate.
Only then design a shared immutable GPU hierarchy/owner and measure ALL-pass
cost with unchanged root/image/precision gates. Source preparation must be
amortized per accepted terrain generation, never repeated on CPU per ray.

Do not reactivate the failed local4x4 ceiling, private/uniform context or queue
packing families. This numerical gate uses complete composed support over
adjoining domains, not endpoint signs or assumed radial monotonicity. The full
original game/platform/quality/FPS goal remains ACTIVE and unachieved.

Reproduce:

```powershell
node --max-old-space-size=1024 tools/probe-relief-segment-cover.mjs ORIGINAL.airspc FRESH_OUTPUT.json
node --test tests/relief-segment-cover.test.mjs tests/relief-segment-cover-readback.test.mjs
```

The CLI pins the actual capture/inputs and refuses an existing output. One
Codex worker authored the generic explorer/tests and independent retained-leaf
checks; coordinator implemented/executed the fixed cohort probe. No paid Cursor
retry, extra windows, browser/driver/security/counter settings or deployment.
16focused/407expanded CPU tests pass,0fail/0skip; tests.log.gz retains the final
run, including the actual source/frame model regressions. Ordinary pass assembly
succeeds, not GPU compilation, image or FPS acceptance. CPU probe process exited0.
