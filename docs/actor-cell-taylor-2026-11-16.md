# Correlated Actor Cell Residual

`actor-cell-triangle-taylor.mjs` owns/schema-validates packet bytes and extracts
the actor frame/cell internally. Whole-triangle AABB proves plateau/single-cell
domain; unsupported domains remain unknown. Private two-parameter interval
second derivatives evaluate altitude minus actor bilinear height in one graph.
The existing reference-interval-jet is only one-dimensional first order.

At each interior point, Taylor expansions towards the three vertices have
barycentric linear terms summing to zero. Parameter variances are at most 1/4;
Cauchy bounds the absolute mixed product by 1/4. Thus an outward error bound is
Muu/8 + Mvv/8 + Muv/4. Add it symmetrically to the outward vertex-field hull,
computed using the same exact-real graph and normalized camera radial vector.

One algebra-only evaluation of retained tile9 diagnostics (no field calls or
terrain/GPU preparation) gives bounded domains10/13, with fourteen unknown:

| Index | Residual range m | Final limit m | Outcome |
| --- | --- | --- | --- |
|10|[-.089703253,.089703263]|.099897407|Within final limit, NOT .8 training limit|
|13|[-.179354497,.179354507]|.103300712|Too wide|

This is not an admitted mesh: source authenticity/current generation,
Math.atan2 evaluation, WGSL rounding, continuous first roots, seams and physics
remain separate gates. No application import, ordinary/native activation,
performance measurement or deployment. Five new unit tests plus six coordinate
and five independent-range tests pass; retained-evidence test adds one. Scalar
sampling/finite differences are sanity controls, not the mathematical proof.
