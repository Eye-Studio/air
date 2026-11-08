# Production Point-Origin Atmosphere Gate

## What Changed

Added `tools/point-world-atmosphere-gpu.mjs`, not a new atmosphere model or a
runtime policy activation. Earlier point tests replaced the production world
height/shell queries with controlled spherical functions. This new gate uses
the actual shared `indirect` source and complete production body/shell/height
dependencies, with no replacement geometry or integrator functions.

The custom compute entry evaluates the canonical point-origin atmosphere and
the old camera-origin atmosphere side by side. Only unused G-buffer globals
are removed after dependency selection, with strict declaration/reference
checks. The five critical production function bodies remain byte-identical to
the canonical manifest module. All resources, uniform/input/output bytes and
executed source are retained in `docs/evidence/point-world-atmosphere-20261109/`.

Frame packets are512B, immutable per dispatch. A physical world point stays
fixed while the camera changes; host F64 body-centre/query-point subtraction
and altitude precede conversion to F32. Actual ABI-derived offsets confirm
camera height at word59 and planet radius at word89. Terrain/water are disabled
using real zero headers; this does not qualify production relief/imagery.

## Actual Result

Owned Dawn D3D12/RTX3060Ti child31332 exited0 in2.72s under6GiB/120s/4GiB-free/
256MiB-output caps. Eleven immutable cases cover three point heights
(64/2048/30000m), each with colocated, nearby and farther camera anchors, plus
two Atmosphere OFF controls. The farther anchor includes a12km vertical shift.

- All values are finite; shaders/validation/uncaptured errors are empty.
- Colocated point/camera outputs match exactly; six shifted-camera RGB controls
  differ nonvacuously from the old camera-origin evaluation.
- Maximum cross-view point RGBA difference is3.2782554626464844e-7, within the
  preset `2e-5 + .001*abs(reference)` per-channel tolerance. This is selected-case
  evidence, not a universal precision/error bound or bitwise invariance claim.
- All Atmosphere OFF components are zero. Native frontend/other backends, below-horizon and
  doorway/full-scene/FPS acceptance remain explicitly false/open.
- Actual module/pipeline preparation was1706.67ms in this run; it is not a
  portable shader-compile guarantee or a frame-time measurement.

Report SHA256:
`74275b423f4853e70d20f6dd5564b6ccb305377171b9403a8d26ef117f7d0c77`.
The exact executed module also passes standalone Naga. Four evidence tests
authenticate all artifacts, regenerate the actual canonical source, check
production function identity, independently derive F64 packet fields and
recompute readback comparisons/negative controls.

Full Node suite:5368 passed/38 skipped/0 failed in122.02s before the subsequent
forest-boundary trajectory regression. Shifted camera probes qualify the world
ABI only; they exceed the current80m primary indirect admission and do not by
themselves explain ordinary doorway darkness.

A separate suspected aerial-field incompatibility was tested and NOT reproduced:
ordinary atmosphere contains no scene-geometry chunk, so true/false orbital
declarations produce identical atmosphere modules and both pass the existing
strict aerial builder. No guard was weakened and no imaginary bug was patched.

## Next Work, Not Completed Here

The point-origin and one-bounce energy corrections are still research-only,
not part of the published Forest runtime96478624b. The old path scales visible
sky energy by.32 with a1.15 miss boost, and adds unoccluded sky at secondary
opaque hits. Existing corrections remove those biases, but actual authored
Earth-house aperture/image and total-frame cost gates remain required before
claiming the user's doorway issue fixed.

Visible-sky irradiance must combine directional sky radiance with actual
geometric visibility and cosine/PDF weighting. A sky-radiance LUT cannot replace
room/door/window/character occlusion. Do not normalize using only unoccluded
directions, add a fake door lamp or introduce a constant interior fill.

Current four-sample misses repeat12-step atmosphere integration with nested
solar optical-depth queries. The existing aerial field is a screen-space
primary-camera transfer approximation, not a world-point diffuse-sky cache.
The next cost investigation should separate these functions instead of
increasing ray/sample counts blindly or disabling the effect.

Professional reference: Epic documents separate Sky Atmosphere and Sky Light
contributions, LUT-based ground-view acceleration and higher-cost per-pixel
space/terminator paths. This supports investigating a separately budgeted sky
radiance field, not a claim that our implementation already matches Unreal:
https://dev.epicgames.com/documentation/en-us/unreal-engine/sky-atmosphere-component-in-unreal-engine .
The linked Hillaire2020 PDF could not be read by the web tool because it exceeds
its size limit; no code/formula port from that unread document is claimed.
