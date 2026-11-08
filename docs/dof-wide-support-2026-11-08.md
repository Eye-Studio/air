# Wide Optical Support Without Static History Resets

## Fixed Failure

The960x544fresh scene previously stayed at one effective sample in every pixel:
physical aperture support exceeded384pixels and caused unconditional FULL.
The new optional optical graph supports the whole view instead. Aperture remains
0.3m, focus4m, clearance bound0.5m, actual94800-triangle actor and transport
unchanged. No radius clamp or reduced aperture was used to make the test pass.

## Shared Implementation

- `engine/render/optical-dilation-plan.mjs`: exact horizontal-then-vertical
  three-tap OR steps at[-d,0,d]. Powers of two plus a final residual sum to the
  requested radius, never a rounded-up larger kernel. Support intervals remain
  gap-free. At most ceil(log2(width))+ceil(log2(height)) steps.
- `engine/render/optical-reactive-plan.mjs`: negotiated `maxDilationRadius` in
  0..16383. Original default384 remains byte-equivalent. The caller must use
  `graph.reactiveDilationLimit` for the new graph; missing history/unknown
  transport/invalid clearance STILL conservatively force FULL.
- `shaders/webgpu/optical-reactive-steps.mjs`: canonical seed unchanged, one
  small three-tap kernel and one final transport-tile OR kernel. No float-depth
  reduction, screen-space color blur or altered transport formula. Coarse tiles
  already include physical support and are ORed only after both axes.
- `rhi/webgpu-optical-reactive.mjs`: optional `dilation:'steps'`; original linear
  API/output unchanged. Three existing mask textures ping-pong, never in place.
  Preparation allocates no GPU payload. Caller uploads immutable32B step packets.
- `rhi/webgpu-optical-camera-graph.mjs` and pure live planner budget all maximum
  step packets before allocation. Each in-flight slot owns its distinct buffers;
  only fence+validation completion permits reuse. No full-view texture added.

Additional nominal storage:1248B at96x64 and1920B at960x544 for three in-flight
slots. The underlying180B/pixel view payload is unchanged. Disposal returns
owned payload to0. Bind-cache and pass policies are unchanged from the prior
milestone: cache opt-in, staged default; rejected view-pass candidate is not
promoted here.

## Actual GPU Evidence

`docs/evidence/optical-wide-support-20261108` contains105authenticated artifacts
in91deduplicated blobs:114,323,518raw bytes,31,595,426stored bytes. Inputs are
authenticated geometry/materials from the original fixture; retained HDR is
NEVER an input.

Fresh960x544twelve-frame convergence run:

- Every one of522240pixels reaches count11, versus count1 before the fix.
  Frame1 seeds FULL; frame2 rejects that prior reactive frame, so frames2..12
  form the eleven-sample mean. Final reactive mask empty and motion exactly0.
- Independent F64 reconstruction from all eleven saved fresh HDR samples
  reproduces the mean with maximum error0.000001408837058125556. Original
  display alpha remains the final physical sample alpha, not temporal count.
- Actual full-mesh Direct/Specular/Glossy stages, no late pinhole actor overlay.
  All validation/error scopes clean. Three new WGSL modules also pass the local
  Naga validator via stdin; NOT native GPU or Metal/XR runtime acceptance.
- Whole-region GPU median22.544384ms, unwrapped CPU encode20.5232ms in this
  controlled scene. This is NOT100FPS, a speedup comparison or game presentation.
  Initial per-stage diagnosis attributes about0.393216ms to all20dilation steps;
  quantized timestamps do not prove a universal hardware cost.

Nine actual960x544mask controls compare EVERY pixel to independent rectangle
unions, not another implementation of the step schedule:

| Case | Active Pixels |
| --- | ---: |
| Empty, radii959/543 |0|
| Corner, radii532/532 |284089|
| Middle, radii385/17 |26985|
| Last row, radius959 |960|
| First column, radius543 |544|
| Coarse tile only, radii532/532 |64|
| Zero radius, impulse plus coarse tile |65|
| Overlapping regions plus tile |82848|
| Cold FULL |522240|

`docs/evidence/optical-wide-motion-20261108` retains172GPUartifacts/51source
snapshots, sharing168unchanged artifacts with prior receipts. Actual74frames
including pose/sphere/camera/focus changes match all105previous raw readbacks
and all74fresh sample hashes exactly at96x64, where the old capacity sufficed.
Explicit source-evolution pins advance only reviewed modules; old receipts are
not rewritten. The new budget is7334912B at96x64, lazy-ready7334816B, disposal0.

## Reproduction And Limits

Run resource-capped serialized jobs with absolute Dawn-module and NEW output
paths: `tools/optical-wide-masks-gpu.mjs`; `tools/optical-live-budget-gpu.mjs`
with `staged convergence on`; and `tools/optical-live-graph-gpu.mjs` against the
original archive with cache `on`. `tools/pack-optical-wide-evidence.mjs` retains
the wide controls. Node tests independently reconstruct masks and fresh means.

The actual preview is visibly less grainy than the prior single-sample frame,
but residual stochastic grain remains. Static history is repaired inside the
new graph; this is NOT completion of the user's three ordinary bokeh modes.
Ordinary game wiring, moving full-size optical quality, World/Sun/line/water/
glass/cloud/indirect support, representative complete frame budgets and native
parity remain open. Public runtime89c527150 has not changed. Do not deploy this
unfinished whole-view ray graph as a final repair.

Next reduce the remaining whole-view tracing/recording work using the existing
near/far reconstruction and targeted hidden-visibility recovery, retaining
correct occlusion/physical camera transport. Do not replace it with shifted
pinhole copies, raise whole-scene sample counts or reheats of rejected batches.

Final checks: fullNode4935pass/38skip/0fail, exit0; production webbuild157.1s;
offline Cargo check and pass assembly succeed, existing native warnings only.
New focused17tests cover exact schedule, RHI ownership and authenticated wide
GPU evidence. These checks do not constitute ordinary game or native parity.
