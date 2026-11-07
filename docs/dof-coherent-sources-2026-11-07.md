# Source-Coherent DOF: Quality Pass, Cost Rejected

## Method

Prior prefilter averaged four source colors, then assigned their maximum CoC
to every contribution. `shaders/webgpu/ray-dof-coherent.js` instead retains
four signed radii, reads corrected full-resolution HDR without re-tracing and
integrates each source aperture at its own +/- .25 half-pixel position. Mip
maxima admit work only; they never select the color footprint. Recursive
stride/span bounds cover odd reductions/frozen axes. Empty tiles and impossible
cells reject work before per-lane integration.

Radii use RGBA32float: f16 can round .5002 to .5 and erase positive coverage.
RGB/blur stay RGBA16. Extra ownership is exactly 8*mipArea bytes, with no new
texture objects, full-resolution blur target or compiler stages. Explicit
unfilterable layouts need no float32-filtering feature; maximum storage outputs
remain four per pass. Final f16 output still has finite/subnormal limits.

`rhi/webgpu-dof-owner.mjs` shares ownership/fence/Off/compile admission. Its
`coherent` flag selects Frame48/full-source gather bindings, f32 radius textures
and accurate budget accounting. Browser `?layeredDof=coherent` combines this
with reactive history. Other queries/defaults are unchanged. Native exports
and Naga-validates the same factories; native runtime dispatch is not wired.

## Evidence

`tools/dof-coherent-gpu.mjs` runs actual prefilter/reduce/gather. Retained
`docs/evidence/dof-coherent-mixed-20261107/` has 64 near/far, four-phase,
equal/mixed-neighbor, normal/faint HDR controls. Example radius2/24: old red
radial moment72.1948/centroid(30,20); coherent .6832/(29.7296,19.7296), versus
geometric source(29.75,19.75). Mass1.99908 versus2 expected. Changing neighbor
radius leaves coherent red moments exactly equal in all eight near/far phases.
Positive .5002 HDR survives. These are discrete pixel-area measurements.

`docs/evidence/dof-coherent-history-20261107/` runs current owner/resolved finish
and production post for three moving/vacated source frames. Unsafe halos reject
history; safe background accumulates. Raw HDR/fractional alpha, zero validation
errors and zero disposed retained bytes pass. Default replay is separately
byte-exact, with odd-eye isolation, in
`docs/evidence/dof-owner-default-after-coherent-20261107/`.

## Cost Rejection

`docs/evidence/dof-coherent-cost-20261107/` retains actual960x544 correction ->
owner -> optics timestamps. Eight measured frames follow two warmups per mode.
Medians27.1974/9.79763/9.66656ms; p9530.2121/11.8620/9.89594ms. First batch has
large drift; modes share one operator, so differences are not algorithmic.
Intervals exclude reactive masks/motion prepass and are NOT game FPS. Even later
batches exceed earlier area component2.294ms; no paired speedup claim.

This candidate is deliberately NOT default/published. Next lower source-cost
or choose an explicit validated quality policy, not silent max-CoC color mixing.
Do not repeat unchanged timing sweeps. Ordinary images, occlusion/hidden
surfaces, borders, distinct UI methods, native runtime/mobile/XR remain open.
The complete Earth/terrain/water/platform goal remains active.

## Checks

Final web build passes (177.4s); Cargo/Naga passes (11.60s). DOF cohort131/131
passes. Full Node run:4541pass/39skip/1failure in an obsolete candidate-routing
source regex. That assertion was updated for the explicit coherent branch;
the complete affected DOF cohort then passes. The full five-minute suite was
not repeated after this assertion-only correction. Independent read-only
integration review found no additional blocker, not a runtime acceptance gate.
