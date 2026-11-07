# Geometric DOF Visibility Diagnostic

## Question And Method

The reported displaced copies are consistent with the ordinary legacy
`proScreenDofColor`: Multiply uses three offset samples, Noise one and Smooth
sixteen, each plus a sharp center. A shaded-image gather copies shadows too.
The ordinary route still uses that operator; split is opt-in QA only. This is
source diagnosis, not verification of the user's exact frame/settings.

`tools/dof-occlusion-reference.mjs` adds an independent geometric oracle:
three opaque spheres, floor, sky and hard directional shadows. It intersects
aperture rays with geometry instead of blurring the pinhole image. Its spherical
focus convention matches the documented current engine camera (not a claim of
planar physical focus or asymmetric XR). The floor and all three spheres are
visible in the pinhole input; an explicit assertion prevents a vacuous object.

`tools/dof-occlusion-gpu.mjs` executes the actual shared split owner at192x128,
alongside a zero-aperture control. No browser, network route, window, security
setting, default shader or production runtime was changed. GPU work ran in the
existing6GiB/120s/4GiB-free/256MiB-artifact guarded hidden job; final PID22336
exited0 in16.672s. This is TOTAL diagnostic wall time, not frame time or FPS.
The first draft hid the third sphere; it was corrected before retained evidence.

## Retained Evidence

`docs/evidence/dof-occlusion-20261107/` stores the exact six WGSL modules, owner,
oracle, pinhole color/depth/object IDs, GPU outputs, full F32 reference and its
F16 display copy. Report pins authenticate every saved input/output/source.
The panel order is sharp / actual GPU split / independent1024-ray reference.
Each PNG pixel is checked against the retained linear readbacks, not an authored
illustration. Region metrics use the retained F32 reference, not the F16 copy.

The oracle is finite quadrature, not exact visibility.256-to1024 aperture-ray
convergence: mean absolute RGB difference0.000685707, maximum0.009987205.
Bounds were declared before execution (.0025/.04). Sphere/floor intersections,
nearest-positive-root ordering, focus convergence and zero aperture have CPU
controls. No pixel supersampling, reflections, game geometry or temporal history
are included in this diagnostic.
These comparison thresholds do not prove a true quadrature-error bound.

Actual split output is finite, original alpha is exact, zero-aperture output
is byte-identical to pinhole input, GPU validation/device errors are empty.
Manual panel inspection finds continuous blur instead of separate point copies.
This is not a broad shape or game acceptance claim.

Remaining mean/max absolute RGB errors by PINHOLE region:

| Region | Mean | Maximum |
| --- | ---: | ---: |
| Sky | .005791693 | .137259245 |
| Nearest red sphere | .016336738 | .090938970 |
| Cyan sphere | .007296962 | .051900264 |
| Blue sphere | .011140018 | .101565540 |
| Floor | .008528926 | .077533454 |

These residuals exceed the reference convergence envelope in several places.
They cannot be relabeled as merely256-sample reference noise. Current near
gather has no depth ordering; hidden background is filled from visible mips;
coarse reconstruction adds variance. This experiment does not separate those
causes. `qualityAccepted:false` remains explicit.

## Next Acceptance

Use the geometric oracle to isolate overlap-boundary visibility from hidden
background filling, then implement a bounded depth-aware aperture reconstruction.
Do not enable split by default simply because these panels look better. Retain
existing source-energy/phase/filled-disc gates, add the visibility gate, then
check ordinary moving scenes and complete frame cost. Native split dispatch,
distinct methods, mobile/XR and the full project goal remain open.

Checks: `node --test tests/dof-occlusion-reference.test.mjs
tests/dof-occlusion-receipt.test.mjs` passes7/7. No production shader changed;
web/native builds or full-suite runs were not repeated for this tools-only step.
Reproduction CLI: `node tools/dof-occlusion-gpu.mjs <absolute-Dawn-index.js>
<absolute-NEW-output-directory>`, launched through the existing owned GPU guard
from `native/tools/profile-dawn-sky.ps1`, never as an unbounded GPU process.
Independent read-only review found no blockers after fixing F32 retention,
finite-reference convergence and cleanup exception preservation.
