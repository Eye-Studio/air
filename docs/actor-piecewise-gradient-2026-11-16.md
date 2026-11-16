# Piecewise Actor Gradient: Bounded, Not Admitted

`actor-triangle-piecewise-gradient.mjs` shares the extracted
`actor-triangle-reference-kernel.mjs` with Taylor. Strict single-cell coordinate
behavior remains default; explicit relaxed mode derives all touched closed
cells including adjacent one-sided limits. Count is checked before enumeration,
with maximum16. Plateau and complete source neighbors remain mandatory.

Within each cell, coordinate values are restricted to the cell intersection;
coordinate derivatives keep their enclosing whole-triangle ranges. This is a
domain restriction, not differentiation of a clamp. The correlated field
gradient is hulled across cells. C0 piecewise bilinear height is locally
Lipschitz, so segment integration gives R0+hull(0,Gu,Gv) over the parameter
simplex. Subtracting an affine gradient midpoint also gives interpolation
deviation <=(widthGu+widthGv)/4; intersect both field enclosures. No Hessian
across derivative jumps is assumed.

Saved16 diagnostics: all bounded,1/2/4cells, ZERO final-target passes. Thus the
new domain support is not a successful terrain approximation. No preparation,
GPU, scalar field sampling, runtime activation or FPS test. Same-graph vertex
ranges are algebra evaluations, not free computational work.

Six new unit tests, retained piecewise evidence test, and existing17terrain
tests preserve source ownership/domains/limits. The old full Taylor output on
saved16 remains SHA256
7d5c430fcd8346612d7a3f0cf94cd2bfdc3b3189a56cf99746a6ecb71bfb032a,
captured before kernel extraction. Source generation/authenticity, Math/WGSL,
root, seam and physics qualifications remain false.

Next audit bounded subdomain certification of the SAME planar triangle, not
increased terrain budgets. Rounded midpoint coordinates must not silently
claim exact child coverage.
