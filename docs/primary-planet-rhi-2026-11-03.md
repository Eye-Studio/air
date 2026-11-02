# Primary Planet Seed RHI Integration

## Actual Host Path

`rhi/primary-planet-seed-resource.mjs` owns the selected primary cover's uploaded
meshes, sampled rgba32float seed and reverse-Z depth target. The existing seed
pass uses bodyHigh/bodyLow and distinct per-draw uniforms for up to three views.
The resource accepts only genuinely restored primary packets; failed partial
upload preserves the old complete cover. Source tokens invalidate immediately,
while queue fences retire old meshes/textures. Installs cannot mutate an active
encoder; pending installs recheck source identity and idle state after awaiting
retirement. Disposal is fenced and idempotent.

`rhi/webgpu.js` now exposes an explicit `primaryPlanetSeed` capability, source
token/install/status APIs and actual drawView integration. It allocates the
resource during guarded initialization, derives camera/basis/body/FOV from the
same f32 uniform packet used by Trace, encodes raster geometry before dispatch,
passes the sampled binding and resets optical history on admission/revision
changes. Source upload/commit/rollback invalidate old geometry. Submission,
shutdown and failed initialization finish the borrowed encoder owner and retire
its resources. There is no extra worker or independent render loop.

`rhi/webgpu-pro-pipelines.js` adds group2 only to opted-in Trace, including the
pipeline-cache descriptor. It forwards the seed source flag only for that pass.
`webgpu-frame-targets.js` requires/binds that resource before Trace; other passes
keep their existing layouts and dispatch. Browser modules register the shared
resource implementation, not duplicated shader formulas.

## Validity And Stereo

Admission requires exact accepted source-token identity, radius, body-relative
position, forward, viewport dimensions and the physical FOV converted from Air
projection. Roll remains inside the planner's enclosing cone; actual right/up
basis is validated and encoded. All five coverage jitter phases use the existing
sample offsets. Missing/stale/moved/unmatched cover clears UNKNOWN and the shader
executes the canonical body query. Exact-match policy does NOT yet accelerate
continuous camera motion or establish bounded moving-view reuse.

First view clears the shared seed/depth target. Disjoint eye rectangles retain
their pixels. An overlapping redraw clears UNKNOWN again and must be consumed
immediately by its Trace, as the RHI now does. Target dimensions cannot change
inside an encoder. The body-split seed shader previously reconstructed distance
as though every viewport started at0/0; frame packing now includes viewport X/Y
and the fragment shader subtracts that origin. Mono0/0 is unchanged.

The ordinary capability remains false. The game view loop still needs to request
worker geometry for the exact f32 render view and install it with its captured
source token. No public/default/native parity or performance acceptance follows
from this host implementation.

## Verification

Galileo independently added22 resource tests using genuine small restored covers,
a fake GPU/pass and manually controlled queue fences. It found the disjoint-eye
clear bug, now fixed. Tests cover atomic upload, source staleness, jitter, camera
admission, UNKNOWN fallback, mutation/encoder guards, allocation failures, races,
retirement and disposal. Coordinator tests exercise actual pipeline creation and
frame dispatch, including third-group isolation and missing binding rejection;
viewport-origin algebra and both seed WGSL modes are checked separately.

The first full run exposed extracted-function VM fixtures missing new optional
dependencies. Those fixtures are updated to capability-disabled defaults without
removing old assertions. This is test harness maintenance, not evidence of a GPU
runtime failure. Actual browser-module bundling:1954256bytes/0warnings, write:false.
Ordinary shader assembly checks pass. Naga validates shaders, not driver pipelines.

Final full suite with the existing Naga executable enabled:3727tests,
3695PASS/32skip/0fail in51.356seconds. The reviewer follow-up updated13 isolated
VM fixtures only with capability-disabled dependencies; coordinator inspected
the diff and reran the full suite. Existing assertions remain intact. Focused
pipeline/dispatch/seed tests42PASS/1optionalNaga skip without the environment
variable; separate Naga-enabled seed/resource run29PASS/0skip.

```text
node --test tests/primary-planet-seed-resource.test.mjs tests/planet-mesh-seed-pass.test.mjs tests/aerial-field-host.test.mjs
node native/tools/validate-pro-passes.mjs
npm test
```

No actual GPU execution, shaded image, full-frame time, native application build,
new server/tab, asset acquisition or deployment occurred for this RHI change.
Next: exact game-view scheduling/install, actual GPU fallback/mono/stereo controls,
shaded image/HDR and matched full-frame cost; only then consider default release.
Per-chunk raster pass overhead, moving-view reuse and Everest's512leaf failure
remain explicit open performance/coverage issues rather than relaxed budgets.
