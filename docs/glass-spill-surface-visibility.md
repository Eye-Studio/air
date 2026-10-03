# Spill Surface Visibility Gate

2026-10-03: do not interpret successful GPU reconstruction as visible liquid.
Actual483particle480step floor-pour final field has623328nodes at8mm pitch.
The independent coverage diagnostic finds iso0.5, maximum scalar0.4538538158,
and zero nodes above iso. Every trilinear cell is a convex combination of its
corners: this field therefore has no iso surface anywhere, not merely missed
camera framing. General and close Vulkan images both show no spilled water.

The actual trilinear scalar integral is0.00024762998125m3; authored particle
volume sum is0.00024729599301m3 (about0.135% difference). This establishes kernel
scalar mass coverage for one snapshot, not physical visible-volume conservation,
fluid convergence or realistic pooling. The finite field/status/sampled-node
checks from the GPU-growth milestone were numerical checks, not this gate.

`native/tools/liquid-surface-coverage.mjs` independently integrates actual f32
node coordinates with endpoint trapezoidal weights and reports definite surface
absence. An iso-equal flat field is intentionally not classified definitely
empty. Do not fix this by blindly lowering iso, widening support/tolerances or
switching to visible particle spheres. Physical cohesion/free-surface behavior
and reconstruction must preserve the intended fluid volume together.

## Reader Work In Progress

The current dirty ray-liquid source raises the bound to1024axes/1048576nodes,
checks total capacity before any expensive grid walk, and adds the same finite
clamp rounding barrier as reconstruction. Three actual Vulkan wide-grid cases
pass: two exact analytic plane hits across257nodes, oversized total-node header
rejection, and collapsed lattice rejection. All14legacy ray cases pass with
unchanged tolerances (distance3.4273e-8, normal1.6862e-5 maximum errors).
Full adjacent-node validation is still per ray; no unmeasured fast-path claim.

The view-fixture exporter now accepts actual header dimensions/capacity rather
than requiring the initial31cube; optional --fit-domain-view frames that domain.
Actual coherent-pose large-field image is256x192. General framing costs median
11.787264ms/14 GPU samples; close framing1.448960ms. Both lack a water surface,
so neither constitutes water quality or gameplay-performance acceptance.
These measurements exclude fluid/reconstruction/copies/host.

Growth remains opt-in and is not enabled by default in the browser runtime.
Next: identify actual solver/reconstruction cause, add force/visible-volume
oracles and negative controls, then recheck evolving pour images and matched
frame times. Browser certificate trust and ordinary native glass scene remain
separate unmet gates.

## Independent Solver Review

Cursor glass-spill-visibility-review-20261003-v1-d4b3c6ee exited0/67.593s, no
changes/violations. It confirmed compression-only CPU/GPU density constraints
and missing free-surface cohesion. Its proposed artificial-pressure-only fix is
NOT accepted: the coordinator checked the original
[Position Based Fluids paper](https://mmacklin.com/pbf_sig_preprint.pdf), section4.
The correction is repulsive; its apparent surface-tension effect relies on
neighbors subsequently pulling inward. Our nonnegative constraint clamp removes
that underdense attraction, so adding the term alone cannot be assumed to fix
this spill. Its physical/dimensional mapping must be derived from our mass/V
weighted constraint gradients, not copied from the paper's omitted-mass units.
Candidate implementation needs independent pair/cluster direction, momentum,
step stability and evolving visible-volume tests before changing the solver.
