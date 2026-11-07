# Expanded Meridian Expression Family

`tools/point-meridian-polynomial.mjs` expands the canonical x/h definitions into
UNMERGED signed monomials. X has9terms/12multiplications/8additions (20operations);
h has19terms/43multiplications/18additions (61operations). Zero or cancelling
terms are not removed. Coefficients and absolute-monomial affine sums use the
existing outward F64 primitives. Counting this expansion does not bound every
compiler transformation of the original factored source.

`tools/point-meridian-expanded-envelope.mjs` is conditional on a stated family:
evaluate each unmerged product, then the signed sum, in arbitrary product/sum
order/parenthesization, WITHOUT factoring. Small factors have magnitude<=1;
each monomial has at most one large factor, bounded by L0+t. Inputs and parameter
range are bounded, so product subtrees and finite sums remain far below overflow.

The normal-rounding budget uses gamma_N times the SUM OF ABSOLUTE MONOMIALS,
not the absolute final value; cancellation cannot erase the budget. Absolute
FTZ events are budgeted separately: <=3N input/output opportunities, each
amplified by at most L0+t through remaining product factors, and subsequent
relative errors. This propagation argument applies to the stated unmerged
tree family, not arbitrary partially factored expressions.

Directed lower/upper affine coefficient bounds retain T correlation. Corner
ratios are fractional-linear with strictly positive denominators; their extrema
occur at the interval endpoints. The complete numerator must be one-sign normal
and the denominator inside atan2's finite accuracy domain. The existing real
angle series,4096ULP widening and rounded grid operations are then reused.
Input validation does not call a host atan function.

For retained root559 the conditional coordinate upper bound is
-0.0497436486184597 over both the observed shell interval and the wider incoming
f32(1e12) range. Root236 is not excluded. Five tests cover selected32product/sum
orders, FTZ inputs, severe cancellation, horizons, unsupported factors, ownership,
host-atan independence and exact retained input provenance. Sampling32orders is
supplemental evidence, not an exhaustive family/compiler proof.

All portable/compiler/rejection/performance acceptance flags remain FALSE.
In particular, the CPU family's20/61 counts do not prove the separate shader
predicate's declared gamma512 allowance. That actual shader implementation
FAILED its compiler gate and remains unadmitted:
`docs/point-meridian-candidate-2026-11-07.md`. No field, root or runtime defaults
were changed by either CPU helper. Keep those limitations with future reuse.
