# Geometry Demand And Colored Hybrid

## Implemented Boundary

`engine/render/optical-geometry-demand.mjs` separates the sampling region for
listed opaque geometry from history/reactivity support. It has no lighting,
shadow, previous-frame or scene-specific dependency. It returns owned coarse
upload words and immutable metadata; it is not a certificate of complete scene
radiance, secondary-ray visibility, native execution or rounded WGSL behavior.
Caller-supplied bounds must enclose the actual geometry in the camera's origin.

Camera axes normalize independently like canonical GPU getters. Projection uses
their dual basis, not silent orthogonalization; ySign supports either sensor-Y
convention. Nearly singular bases, camera-plane crossings and an aperture that
reaches the focus sphere produce explicit FULL rather than truncating support.
Malformed inputs and more than128 listed bounds reject admission. There is no
32/384px support clamp. This is the existing spherical-focus camera convention,
not a change to a conventional planar focus model.

## Source Support Bound

Let P be a source point relative to the nominal camera, L a lens offset,
F focus radius and T=L+s(P-L) the focus-sphere intersection. Set k=1/s.
Since |T|=F, |P+(k-1)L|=kF. For |L|<=rho<F, triangle inequalities yield
`abs(k-1)<=abs(length(P)-F)/(F-rho)` on either side of focus.
The dual forward coordinate of L is zero, so the image displacement is bounded
by `focal*r*abs(length(P)-F)/(dualZ(P)*(F-rho))`, where r is nominal lens radius.
Independently normalized skew lens axes require
`rho=r*sqrt(1+abs(dot(right,up)))`, with outward numerical slack.

For an AABB, use its positive minimum dual-Z, nearest Euclidean distance and
maximum corner distance. Perspective corner extrema plus this radius enclose
all listed source projections. Add two pixel padding/F64 outward slack, clip
to the view and OR the resulting8x8 tiles. Independent ray/sphere projection
tests cover near/far, side, rolled/pitched, skewed F32 and both-Y camera cases.
All8960 retained mixed-character pixels from the physical visibility reference
are included. This sampled evidence is not a portable floating-point proof.

## Transition Without Losing Core Visibility

`planOpticalGeometryTransition` computes tile-grid Chebyshev distances. The core
and one surrounding tile ring have weight1. Fade length rounds up to tile units;
default16px produces two fade steps outside that guard. The physical demand
includes every tile that can receive a positive bilinear weight. No full-view
CPU weight raster is generated: weights occupy64x40 entries for512x320.
Clamped manual bilinear reconstruction preserves weight1 at every core pixel.
The transition is artistic blending outside guaranteed geometry support, not
another physical sample or a history weight.

`shaders/webgpu/optical-hybrid-composite.mjs` blends already resolved physical
RGB and coherent fallback RGB. Endpoint branches preserve source values, and
the original fallback metadata alpha remains untouched. Weights never enter
the physical accumulator. The module is GPU-tested but not runtime-registered.

## Actual Colored Execution

`tools/optical-hybrid-geometry-gpu.mjs` reuses the real posed Lab host, full BVH,
all31 spheres and existing transport, split-DOF, aperture accumulation/resolve
factories. There are no cloned lighting kernels or sharp-HDR radiance-cache
substitutions. Listed support is the character root plus31 sphere AABBs;
walls/floor/lights are intentionally NOT declared completely covered.

Frozen authored frame16 and20-degree downward frame64,512x320,.3m aperture,
focus4m,64 real lens samples. Selected raw samples0/31/63 match authenticated
full-transport references byte-exactly:1003776/576000 components respectively.
Full64 means are checked live against F64 accumulation and retained dense means;
maximum absolute differences are3.43323e-5/4.76837e-6, within stated F32 bounds.
Selected counts are64, absent counts0. Outside zero blend weights the fallback
is exact; unit weights preserve physical resolve; intermediate blends and all
metadata alpha pass independent checks. No GPU errors; owners retire to zero.

Fixed32 dense preparatory samples precede dense/sparse/dense cohorts of16,
first4 excluded. Even12-sample medians of sampled primary+transport only:

| Snapshot | Core/Physical Tiles Of2560 | Dense Before ms | Sparse ms | Dense After ms | Reference Drift |
| --- | --- | ---: | ---: | ---: | ---: |
| Authored16 | 929/1307 | 7.340032 | 6.193152 | 7.372800 | 0.45% |
| Downward64 | 528/750 | 5.636096 | 2.949120 | 5.570560 | 1.16% |

This is about15.8%/47.4% transport-component reduction against the mean dense
baseline, NOT whole-frame FPS. Adapter identity was not serialized in these
particular receipts; the backend is Dawn/D3D12. Do not generalize to other GPUs.
Sharp preparation, coherent fallback, resolve/blend, uploads, CPU and presentation
are excluded. The separate64-sample interval includes accumulation/readback
copies but excludes final resolve/blend; it is not a game frame either.

The discarded full-pixel transition had cold CPU planning captures around13ms.
Tile planning captures are3.06/3.32ms, including both planners. These are single
cold measurements, not controlled CPU A/B/A, steady-state cost or frame-budget
admission. Transition upload storage is64times smaller; whole CPU budget remains
open. Early short cohorts had large drift and are not the accepted timing data.

## Unaccepted Image Gate

The colored character support agrees with the physical reference, but the full
image is NOT accepted: the floor lamp reflection changes apparent blur width
across physical/postprocess regions. Feathering removes a binary mask jump,
not this disagreement in optical behavior. Do not hide it by manually growing
the mask for one screenshot or promote the candidate based on transport savings.

The fallback carries already-combined diffuse/reflected HDR with one primary
surface depth. A floor texture and a reflected lamp can have different optical
depths; that representation cannot express both. This is a demonstrated
information limitation, not an isolated proof that it explains every residual
image error. The full floor was not listed, and rough reflection support is not
bounded by the character/sphere projection policy.

Next acceptance work must preserve component/path information for optics or
keep physical radiance wherever the postprocess representation is insufficient.
Do not revive rejected full-HDR reprojection, copy broad reactive masks blindly,
or claim64 frozen samples solve moving low-sample noise. Motion/history,
overlapping large spheres on actual Earth, all method policies, native/XR,
ordinary GPU/UI and full frame/CPU budgets remain open. No production activation.

Code seams for the next change: `ray-direct-transport-builder.js` publishes
completed Direct color in `DirectCompactPixel`, including BRDF glints/emission;
it is not diffuse-only. `ray-specular-transport-builder.js` retains the primary
hit, reflected origin/direction and secondary hit before
`specularCompactReflectionColor/specularCompactMix` replace part of the base.
`glossy-dry-compact.mjs` retains six weighted samples before blur/mix. Exposing
`colors.lit` and final-minus-lit would preserve the current output, but the
residual is signed replacement, not positive reflection radiance. Useful optics
metadata must retain weights and per-path information before those reductions.
`primaryT+secondaryT` alone is path length, not a universal optical-depth
certificate for rough, curved, refractive or multiple-bounce transport. Audit
and qualify the actual AOV contract before changing the compositor again.

## Evidence

`docs/evidence/optical-hybrid-geometry-20261108/{authored,downward}` authenticates
sources/WGSL, camera/bounds, core/demand/weights, selected samples, means, resolved
and blended HDR, timings and PNGs. Only3 of64 raw samples are retained; the live
full64 CPU-mean oracle is not independently reconstructible from this archive.
Run `node --test tests/optical-geometry-demand.test.mjs
tests/optical-hybrid-geometry-evidence.test.mjs` on one line.
All20 focused planner/receipt tests pass; active shader assembly passes.
Full Node suite:5197 passed,38 skipped,zero failures (110.85 seconds).
Web build passes(146.1s), local trusted HTTPS returns exact bundle SHA256
4fc8f828de9532a7eeaf10c1e0f217ea66d77d90117da677717dd434219b6b26.
Offline Cargo/Naga active banks pass(58 existing warnings); this does not
register/execute the new hybrid stage on native platforms. No ordinary browser
image/console/FPS acceptance was performed.
Run fresh GPU captures only through the existing serialized bounded Dawn guard;
the exported producer takes absolute Dawn/output paths and authored/downward.
