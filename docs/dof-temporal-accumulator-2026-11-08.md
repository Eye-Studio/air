# Bounded Optical Temporal Accumulator

## Method And Contracts

`shaders/webgpu/optical-temporal-resolve.mjs` provides two small shared WGSL
kernels, not another scene-transport shader. Resolve consumes one physical
aperture HDR sample, stable CENTRAL-ray guides and explicit motion. A second
pack kernel preserves current source alpha (transport distance), rather than
mistaking history sample count for display alpha. No ordinary routing changed.

Guide RGBA32F is `[currentForwardDepth, expectedPreviousForwardDepth, signedCoC,
surfaceKey]`; normal is world-space unit length. Sky has depth/key zero and
uses rotation-only motion supplied by the guide producer. Previous posed
geometry/cameras must share the current render origin. Do NOT substitute
stochastic-hit depth: its selection changes across lens samples on static
overlapping surfaces, biasing aperture means. Live center guide production and
correct per-object keys/previous depths are still required, not supplied here.

Each of four bilinear history taps independently checks bounds, reactive mask,
surface key, expected prior depth, normal and signed CoC before contributing.
Less than half total surviving filter weight resets the estimate. Weighted
counts retain only accepted history; count is capped at 64 with a rolling mean
thereafter. Do not clamp RGB to the current neighborhood: that erases genuine
bright aperture samples. Explicit global cuts are required for optics, lighting,
transport/scene changes and lost presented-frame continuity.

Current/prior reactive masks must include the ENTIRE optical support footprint,
including moving occluders, reflections, shadows and medium effects. The kernel
does NOT generate that footprint or establish transport correspondence. Surface
motion alone is insufficient. A nonfinite current sample/guide produces zero
count and reactive output; unsafe motion forbids accumulation but preserves the
current valid sample. Host settings in `engine/render/optical-temporal-settings.mjs`
are immutable 32B packets with strict extents/tolerances/count limits.

Four storage outputs fit the base WebGPU limit; nine sampled inputs require no
filterable-F32 feature or sampler. History uses two sets of mean16B +guide16B
+normal8B +reactive4B = 88B/pixel; display adds 8B/pixel, borrowed current inputs
are additional. No full-resolution allocation/default activation is justified
by this fixture. The missing owner must budget memory/bandwidth per eye and
provide immutable submitted-frame lifecycle, cuts, resize and fenced reuse.

## Evidence

Archive `docs/evidence/optical-temporal-20261108/index.json`: 43 actual GPU
artifacts, three native receipts, five source snapshots (2.83MB stored).
`tools/optical-temporal-gpu.mjs` replays 64 retained complete physical HDR
samples from the full-character Direct/Specular/Glossy fixture, one sample per
resolve. Fixed synthetic central guides isolate the accumulation math; they
are NOT a live geometry proof. Actual D3D12 F32 mean differs from independently
recomputed F64 mean by at most .00000166894. Sample counts reach exactly64.
Actual F16 display preserves final sample alpha word-for-word. Preview PNG is
derived from the captured HDR mean and remains noisy; not final bokeh acceptance.

Fifteen GPU controls cover cuts/depth/normal/key/CoC sign+radius/reactivity,
invalid/outside motion, nonfinite guides, fractional reprojection, local depth
disocclusion, low bilinear coverage and tiny opposite CoC signs. Each matches
an independent F64 CPU reference (maximum .00000023842). Local depth rejection
resets only alternating affected pixels; the others retain64 samples.

Review found F32 multiplication underflow in the initial CoC-sign gate:
`+1e-30 * -1e-30` is negative zero. Direct sign comparisons and an actual GPU
negative control fix it. Initial compiler rejected reserved identifier `unsafe`;
it was renamed before the successful run. Cleanup attempts all owned resources
and bounds device-loss wait to2s, retaining a primary failure. No automatic
paid Cursor retry, no ordinary application window or protection change.

```text
node --test tests/optical-temporal-resolve.test.mjs tests/optical-temporal-evidence.test.mjs
```

13 focused tests pass. Full Node suite: 4,791 pass, 38 skip, zero failures,
terminal exit0 (96.7s); focused receipt tests rerun after tightening exact
control-ID correspondence. Independent review found no remaining scoped
kernel blocker after the sign/cleanup corrections. Both kernels pass native Naga;
native dispatch is NOT tested.
No timestamp/FPS measurement exists; tool wall time is not GPU time.

## Next Required Integration

Produce central guides from actual full character geometry and previous pose;
implement owner with memory/frame budget, per-view epochs and submitted-history
commit. Generate/dilate local transport reactivity over the physical aperture
support. Replay moving overlapping spheres/actor/shadows, camera roll/translation,
cuts and disocclusions against independent references, then measure cost and
ordinary image before release. Water/glass/cloud transport and native/XR remain
required. The user's duplicate-contour screenshot is still OPEN. Public runtime
remains89c527150; no deployment or whole-goal acceptance from this component.
