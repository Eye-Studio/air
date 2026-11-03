# Optional Point Preparation Failure Policy

Successor to c2ee5bc6f, on `codex/point-seed-preparation-fallback-20261103`.
This is private candidate hardening, NOT a main/public feature, distant-geometry
LOD, an accepted first-crossing certificate, or a new performance result.

## Change

`rhi/primary-point-seed-resource.mjs` catches ONLY optional CPU `prepareView`
failures. It retires the former prepared plan and supplies null source/inputs/
plan to the existing real point writer. That writer overwrites the GPU plan
header with80zero bytes, making all pixels UNKNOWN for ordinary canonical Trace.
It does not leave a previously valid seed active. GPU/encoder/resource-contract
errors remain errors; this does not hide a device loss or programming violation.

Failed-view caching is bounded to one snapshot. It keys on source identity,
all32copied frame coefficients and the SAME canonical ray-signature indices
used by the successful planner. Indices now have one frozen exported definition,
`POINT_VIEW_RAY_SIGNATURE_WORDS`, not a second host copy. Camera/body/FOV/size/
rebase/source changes retry; advancing time or cycling the five legal AA phases
does not repeat failed preparation each animation frame. Invalid phase and
nonfinite-uniform state are distinguished, so correcting them also permits retry.
Disable/token invalidation and disposal clear the failed snapshot. Sources stay
borrowed and are never closed by the renderer.

Frozen submitted-view metrics add cumulative `preparationFailures` and current
`preparationFallback`. Attempt count and elapsed time include failures, while
qualified pixels/inspections are zero without a plan. A later successful plan
clears the current fallback flag without erasing historical failure counts.

## Verification

Full Node with explicit Naga:3883total/3851PASS/32skip/0fail,45.332s.
Browser ESM import closure also bundles with esbuild/write:false:47582bytes.
This is module linking, not a full asset build or ordinary browser acceptance.
Initial full run preceded the two review-requested tests; final run includes
both. Source/shader assembly, native build and GPU benchmarks were not repeated:
WGSL, geometry formulas, source data, bindings and dispatches are unchanged.

Independent Ptolemy review found no concrete implementation regression and
identified two test gaps, both addressed:

- Failure cache is exercised ACROSS actual frame boundaries, not seven views
  inside a mock frame exceeding the real writer's three-view budget.
- SourceA failure -> distinct sourceB at identical coordinates retries and
  clears current fallback state.

Tests also exercise a previously valid plan -> failed replacement -> rebase
recovery; all five AA phases/time changes; invalid phase/non-ray NaN repair.
A real `createPointSeedWriter` with a mock device checks actual plan writes:
the SAME slot buffer's nonzero valid header is overwritten with80zeros on both
the failed frame and the following cached-failure frame. Dispatch still occurs;
buffers and source-view lifetimes retire correctly. This is host integration
evidence, NOT a new GPU execution/image or ordinary-game acceptance claim.

## Qualification And Integration Limits

Beauvoir independently revalidated actual c2ee5bc6f and origin/main55b826437.
The approximately0.77m historical depth error belonged to the OLD raster seed.
The live source-height writer replaced it: sampled256GPU witnesses approximately
0.000972m continuous-model error; browser sampled ON/OFF depth difference up
to0.054443m. Neither is all-pixel canonical equality or a complete WGSL-f32
field/nearest-crossing certificate. Continuous interval bounds retain heuristic
transcendental widening. Do not call this a geometry LOD or promote by default.

Minimal later main integration is five CPU terrain modules, four shared WGSL
generators, two RHI owners and selective hunks in seven existing browser/RHI/
manifest files. Do NOT whole-merge this older research branch or import the
raster seed scheduler. Expose the sampled-layout descriptor directly; preserve
current main point fusion/elision, source policies, normal/material/local/object
competition, v4/stereo UNKNOWN fallback and atomic source/buffer/rebase lifetime.
Native CPU preparation, continuous motion/grazing/blend-boundary quality, final
HDR/history and broad net CPU/GPU cost/public delivery remain OPEN. The fixed
4km14.407% cost gate is already closed positive and was NOT rerun here.

Audited RESEARCH source inventory:

```text
engine/terrain/point-frame-segment.mjs
engine/terrain/point-source-bounds.mjs
engine/terrain/primary-ray-envelope.mjs
engine/terrain/point-view-qualification.mjs
engine/terrain/point-view-plan-packet.mjs
shaders/webgpu/bracketed-relief-refinement.mjs
shaders/webgpu/point-view-root.mjs
shaders/webgpu/point-seed-writer.mjs
shaders/webgpu/primary-planet-seed.mjs
rhi/point-seed-writer.mjs
rhi/primary-point-seed-resource.mjs
```

Selective host hunks: env/browser/modules.mjs and app.js; rhi/webgpu.js,
webgpu-scene-buffers.js, webgpu-pro-pipelines.js, webgpu-frame-targets.js;
shaders/webgpu/ray-pass-manifest.js. Point-height-field.mjs already exists on
main; recheck actual import closure before porting. Do not import the raster
resource scheduler or change the canonical terrain/physics field.
