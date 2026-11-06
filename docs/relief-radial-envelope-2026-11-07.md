# Correlated Rounded Radial And Field Model

## Construction

This follows the actual radial/geographic observations in
docs/relief-geographic-observer-2026-11-07.md. The previous continuation made
concrete GPU/evidence progress. This checkpoint derives an operation-tree
radial model and combines the prior source bounds; it does NOT enable culling.

tools/relief-rounding-budget.mjs derives scalar roundoff and dot3 budgets from
F32 spacing, directed rounding and input/output subnormal flushing. Input FTZ
matters even when a tiny operand times a large operand has a normal product.
Independent dyadic tests cover orders, parenthesizations and partial contractions.
Earlier blend/error modules and their historical pins are not silently rewritten.

tools/relief-radial-envelope.mjs retains the ray parameter rather than using
the width of a whole position box as an error. It models rounded camera up,
position/subtraction, vertical, tangent and camera-height errors. Independent
bounded per-point errors are admitted as free offsets in the coefficients.
For u in[0,1], height and tangent remain linear, giving the exact-core polynomial:

```text
N(u) = h(u)*(2R+h(u)) + dot(tangent(u),tangent(u))
     = A*u*u + B*u + C
radial0(N) = N/(sqrt(R*R+N)+R)
```

Coefficient intervals and endpoint/interior-vertex extrema bound the polynomial.
The altitude transform is monotone. This identity holds for the admitted up
values without assuming their F32 norm is exactly one. All host interval
arithmetic is outward enclosed, not a fitted JS epsilon. Tiny quadratic
coefficients use a bounded direct quotient; no overflowing reciprocal is
required for a finite vertex.

Rounded numerator and denominator receive separate source-derived error ranges.
With Ncore and Dcore, the quotient difference is bounded through:

```text
(Ncore+eN)/(Dcore+eD) - Ncore/Dcore
  = (eN - radial0*eD)/(Dcore+eD)
```

The sqrt-input shift uses the difference-of-square-roots identity. Its inherited
inverseSqrt/division error uses the dated WGSL allowances already linked in the
preceding receipt. With e=2^-23 and a conservative binade-boundary factor two,
the relative sqrt allowance is9e/(1-4e). The enforced sqrt domains keep both
inherited operations normal. Final division uses5e*abs(quotient)+2*minNormal;
the actual positive denominator is at least the F32 radius. Central, overflow
or unprovable positive-denominator domains remain unresolved.

This is a stated operation-tree/partial-contraction model, NOT arbitrary compiler
reassociation, a physical-frame certificate or a universal portable shader proof.
Every rejection/field/portable/performance flag stays false. Independent review
found no unsoundness under this scope;54supplemental synthetic nearest samples
had0escapes, not an exhaustive directed execution proof.

## Actual Retained Replay

tools/probe-relief-radial-envelope.mjs replays the SAME retained80B GPU records;
no new GPU process, browser or hardware capture was launched. It separately
combines the pinned parent and point source bounds with rounded radial bounds
for original points and the existing adjoining-segment cohort, using v3 mix/sub.
Changed-input FIELD bounds are not reused from original data or claimed checked.

| Observation | Result |
| --- | ---: |
| Original radial samples supported / escapes | 5334 / 0 |
| Changed-input radial samples supported / escapes | 5334 / 0 |
| Maximum scalar radial interval width, either input | 0.5517578125m |
| Original complete field samples supported / escapes | 5334 / 0 |
| Maximum original complete field interval width | 28.20458984375m |
| Whole leaf intervals retained | 1136 |
| Supported field intervals / unresolved | 1108 / 28 |
| Positive lower field bounds above trace tolerance IN THIS MODEL | 531 |
| Whole rays admitted as positive | 0 / 12 |

The28unresolved leaves are the union of source-domain limitations, not deleted
leaves. All four leaf intervals containing the captured positive roots remain
nonpositive/unresolved with respect to the trace-tolerance test. No hit control
is admitted for skipping. All eight captured misses still have unresolved or
nonpositive leaves; whole-ray rejection is NOT justified by this result.

531positive intervals are candidates for a partial-segment experiment, NOT531
measured skipped GPU steps or an FPS gain. Width includes uncertainty and
source variation; no empirical maximum is used as an error bound. This replaces
the earlier F64-only clearance labels with a materially more conservative test.

## Evidence And Next Gate

docs/evidence/relief-radial-envelope-20261107/report.json.gz retains all point
and leaf results, observed values, source pins and negative-control roots.
Raw3605814B/SHA
789fb8fbfbba75b435cb3aeaa294751cfaa920c7240c22b626b1029ca40b3e30.
Source pins normalize CRLF to LF. Earlier80B readbacks and source reports are
referenced by pinned hashes rather than duplicated or edited.

```text
node tools/probe-relief-radial-envelope.mjs FRESH_OUTPUT.json
node --test tests/relief-rounding-budget.test.mjs tests/relief-radial-envelope.test.mjs tests/relief-radial-envelope-readback.test.mjs
```

Next measure overlap with actual canonical step locations before assuming these
positive intervals cover expensive work, then assess an amortized GPU partial-
segment candidate with ordinary tracing retained for uncertain segments.
No whole-ray reject, reduced step budgets or
changed terrain detail follows from these counts. Any candidate still needs
source/model admission, exact roots, image and ALL-pass cost acceptance before
ordinary activation. The CPU per-ray replay is diagnostic, never a game loop.
No browser/native/Metal/FPS/production deployment or full-goal acceptance.

Verification:156focused/related tests plus6retained-byte tests pass,0fail/0skip;
both logs retained. Retained checks pin report/source bytes, decode actual radial
lanes, recompose original fields, account for every leaf and all4hit controls,
perform selected source replays and reject semantic mutants. Replaying the same
helper is consistency, not a new GPU execution or universal numerical proof.
Ordinary pass assembly succeeds; the previously documented34historical audit-pin
failures were not rerun or silently refreshed. A reused Codex specialist authored
rounding-budget tests, independently reviewed the radial derivation and checked
retained evidence; coordinator owns radial construction, field composition and
integration. Cursor's paid-executor breaker was not retried.
