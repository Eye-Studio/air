# Frame-Local Optical HDR Integration

## Shared Kernels And Contract

`shaders/webgpu/ray-aperture-integration.js` adds two small shared factories:
`createRayApertureAccumulateWGSL` and `createRayApertureResolveWGSL`. The browser
module registry exposes them without requesting pipelines or activating a graph.
`native/tools/export-aperture-integration.mjs` exports EXACT shared sources with
ABI metadata; both pass actual bounded Naga validation. Native execution is
not implemented by that export. No scene tracing, shading, neighbor blur or
tone mapping is compiled into either kernel.

`engine/render/aperture-integration-frame.mjs` snapshots48B of u32 data:
input rectangle, output rectangle, sampleIndex/enabled/sampleCount/reserved0.
Rectangles have the same active extent but independent offsets. Counts1..4096
are a host/shader contract, not proof that4096 samples were executed in QA.

Group0: binding0 frame,1 sampled F16 HDR,2 unfilterable sampled F32 mean,
3 sampled R32Uint demand,4 write-only meanRGBA32F or resolvedRGBA16F. Accumulate
and resolve use the same layout shape with different output storage formats.
Input mean/output mean must be DISTINCT subresources; resolved HDR must not
alias its sampled original. No advanced float filtering or read-write storage
texture feature is required by these shaders.

Mean RGB is the frame-local running equal arithmetic mean; W is its PRIVATE
sample count, NEVER source history alpha. Index0 ignores prior contents,
including NaN poison. Subsequent indices require count==sampleIndex and finite
F16-range signed RGB. Invalid/inactive samples write zero mean/count. Resolve
uses a mean ONLY when selected and count==sampleCount, otherwise copies the
caller-provided original HDR RGB. It always carries original alpha, not sample
alpha/count. Exact alpha evidence covers normal representable.375/.625 values,
not arbitrary NaN payload or subnormal bit identity.

Mean/mask coordinates are local-zero relative to the INTEGRATION RECTANGLE.
Their capacities may exceed the active extent; inactive capacity is untouched.
A host can reuse a128x128 ping-pong F32 pool (512KiB for these two textures),
rather than allocating63.28MiB of full1080p means. That is a contract-derived
memory option, not an implemented RHI owner or total-renderer memory figure;
upstream sampled G-buffers/HDR still need their own ownership/budget.
For tiled integration the host must supply the corresponding CROPPED demand:
8-aligned logical view-tile origins permit direct mask copies; unaligned origins
need a correct GPU repack. A larger texture is capacity, not proof of view,
generation or mask correspondence. Counts are not generation/provenance tags.
Reset, immutable sequence/sample publication, submission/discard, resize and
fenced retirement remain mandatory responsibilities of the future RHI owner.

## Actual GPU Evidence

`tools/aperture-integration-gpu.mjs` consumes THREE retained actual aperture
Direct HDR results (left/right/central), plus explicit synthetic stress inputs.
Nine D3D12 controls cover full/partial/zero mask, poisoned reset, wrong old count,
incomplete-final fallback, Off and larger32x16 mean/4x2 mask capacity. Input view
is[3,0,13,9], output[1,2,13,9], proving independent placement/partial workgroups.

All intermediate F32 means/counts are checked against independently summed
arithmetic means, not a copied recurrence. Retained real HDR cases have maximum
mean error3.974e-8. Full/large-capacity resolve117 averaged pixels; partial69
averaged/48 fallback; zero/wrong-count/incomplete117 exact-original fallback;
Off retains poison. Outside-active means/output remain exact poison. All input
HDR textures and the original are read back unchanged after execution.

Constant65504 survives exactly. Mixed +/-65504 integrates without clipping
(maximum F32 mean error.00260417 at large HDR), and the faint2^-12 channel
remains exact. Synthetic SAMPLE alpha is NaN while original.375/.625 alpha
still survives exactly in resolved outputs. Count/RGB never reuse that alpha.
Final F16 RGB uses the declared one-ULP plus F32-mean tolerance.

Evidence `docs/evidence/aperture-integration-20261107/` has133 indexed files,
four current source snapshots, exact sources/inputs/packets, F32 intermediates,
F16 results, source readbacks and native Naga exports. Nine source/receipt tests
independently authenticate and recompute all controls. The final owned GPU
PID21332 exited0 in.633s TOTAL diagnostic wall time under existing6GiB/120s/
4GiB-free/256MiB-artifact guards. Validation/device/cleanup errors are empty.
This is NOT frame time, whole-game FPS or a portable cold compile guarantee.

## Limits And Next Work

Three left/right/central samples are an ARITHMETIC control, NOT uniform-disc
quadrature or a filled-bokeh image acceptance. No temporal history is integrated.
No ordinary RHI owner, conservative automatic demand, full optical sample
distribution, remaining sampled effects/late raster, final image/frame-budget,
native runtime, mobile or XR acceptance exists yet. Do not call this a complete
bokeh fix or replace existing features with a simplified Direct-only render.
Next implement bounded sequence/resource ownership and actual optical sample
distribution, then integrate all required transport and verify ordinary images
and cost. Preserve raw exposure input and history metadata. Full goal remains.

Host checks:9 focused source/raw tests pass; web build211.8s, nativecheck11.09s,
full Node4622pass/38skip/0fail in102.01s. Native generation completed before
generated-tree snapshot tests. Independent review found no blocker for packed,
owned inputs; generation ownership and broad image acceptance stay open.
All owned processes terminal. No production deployment or window restart.
Replay CLI: `node tools/aperture-integration-gpu.mjs <ABS_DAWN_INDEX>
<ABS_NEW_OUTPUT>`, through the existing owned GPU guard. Native export:
`node native/tools/export-aperture-integration.mjs <ABS_NEW_OUTPUT>
<ABS_NAGA_EXE>`. Source/raw checks are the two `aperture-integration*.test.mjs`
files; no browser or ordinary-frame acceptance is implied by these commands.
