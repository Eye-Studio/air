# Complete Dry Optical HDR Chain

## Result And Scope

The actual full-mesh character, primary visibility, Direct5, Specular5 and
Glossy5 now execute as ONE sampled HDR chain followed by bounded F32 aperture
integration. The fixed fixture's completed images no longer show coherent
separated object copies; four/sixteen samples remain visibly noisy, and even
the64-sample finite reference is not accepted final game quality.

PERFORMANCE IS REJECTED. This is not an ordinary browser route or deployment.
Do not turn this into64full-scene renders per game frame, promote batch mode
as a speedup, or repeat unchanged count/batch timing trials. The full original
goal, actual scenes, all3bokeh methods and per-platform/frame budgets stay open.

## Implementation And Invariants

- `shaders/webgpu/aperture-primary-tile.mjs` adapts the existing sampled primary
  to16Bgroup3tile metadata. Overflow-safe origin/extent guards run first; lens
  hash, demand and rays use GLOBAL pixel coordinates. Full-view Gbuffers remain
  shared; dispatch work is bounded by the selected tile, not the whole view.
- `shaders/webgpu/aperture-transport-graph.mjs` assembles the shared dry Lab
  primary/Direct/Specular/Glossy modules. It explicitly rejects unsupported
  world/water/cloud/deferred/line profiles, rather than silently omitting them.
  Reflection/gloss toggles prune unused shaders. Reflection-Off uses a tiny
  canonical depth-alpha pack instead. A zero-lens primary provides original
  sharp HDR/alpha; sampled passes consume its actual stored zero lens.
- `rhi/webgpu-aperture-transport.mjs` owns ONLY bounded continuation records and
  prepared pipelines. Off-before-demand creates nothing. Defaults:64x64single
  tile,6,225,920record bytes. Optional4slot frontier uses24,903,680bytes under an
  explicit32MiBbudget; no full-view continuation allocation. Group layouts and
  lane ownership remain canonical, including Glossy5/6sample lanes.
- Caller owns immutable scene/sequence/tile buffers, targets and submission.
  The executor performs no encode-time buffer allocation or upload. Labels and
  numeric tile arguments do NOT attest packet payload/generation freshness;
  the parent must keep them immutable and enforce exclusive ray primary/no
  late raster. Feature policy must match the packed scene-uniform toggles.
- Batch mode uses aligned, disjoint per-tile record ranges and one pass per
  stage across tiles. No overlapping tiles. Four EXISTING integration owners
  retain independent F32 means, with ordered samples, seal-before-submit and
  real queue-fenced reuse. No new averaging formula or giant sample texture set.
- Sparse arrays, bounds, aliases, partial initialization and failures are
  fail-closed. Review found a memory-check retry bypass and sparse-array holes;
  both were repaired. Initialization/compiler failures now latch, cannot retry
  the same owner or publish readiness, and still permit fenced disposal.

## Character Material Boundary Repair

Inspection of the COMPLETE chain found that ordinary `loadPrimaryHit` assumes
isCharacter means late raster: it substitutes roughness1/emission0 because
Hit2.xy holds motion there. Ray primary instead stores actual roughness and
emission. This invalidated material interpretation despite correct geometry.

`shaders/webgpu/ray-primary-gbuffer.mjs` scopes exactly those TWO decoder
expressions for exclusive ray primary. All other bytes and rigid decoding stay
unchanged. The normal game/raster bank is untouched. Every retained Direct,
Specular and Glossy module uses the scoped loader; final GPU/native evidence
was regenerated after this repair. Earlier pre-material captures are NOT the
final receipts and must not be promoted.

Separate OPEN boundary: `proStoreFocus` still interprets character Hit2.xy as
motion. A future optical focus/history route must NOT feed roughness into
motion vectors. This milestone ends at linear HDR, before that output stage;
there is no motion/temporal correctness claim or diagnosed new public bug.

## Actual GPU And Cost Evidence

Final source/data archive:
`docs/evidence/aperture-transport-material-20261108/index.json` pins53GPU files,
19native artifacts,27source snapshots and11prior-quadrature artifacts. It
retains actual per-tile/per-lens HDR readbacks, full94800triangle character
packet/material PNGs, independent F64 means and raw timestamp counters.

Actual D3D12:96x64fixture, four48x32tiles, fixed camera/lights/pose, deliberate
1.5m stress aperture. No browser or actual game-room scene was exercised.

- All completed RGB means agree with independent F64 accumulation of actual
  radiance samples within0.001465max (F16output). Original sharp alpha remains
  exact. This tests real scene transport/integration, not retained impulse data.
- Four/sixteen samples versus the finite64reference: mean RGB error
  0.1020745/0.0435024. This is convergence evidence, not ground truth or a quality
  pass. Fixed-display preview was inspected: filled blur instead of coherent
  copies, but sparse-sample grain remains. No single-sample denoising claim.
- Same-owner serial/batch/serial images are BYTE-EXACT, including the separate
  earlier serial16image. All geometry, textures, packets and shader math match.
- Final warmed timestamp A/B/A:41.484288/42.270720/37.224448ms. Drift10.8243%,
  conservative gain-13.5563%: the >=10%gain/<=5%drift gate FAILS. Batch also
  uses4xrecord storage; no measured benefit is claimed. Cold exploratory
  numbers were105-153ms, not steady-state game FPS.
- Timing includes controlled producer/accumulation/copies, not presentation;
  this is not real-scene FPS. Timestamp support/receipt is explicit. Never
  infer100FPS, native speed, Mac/mobile results or a universal compile time.
- Validation/device errors0. Final hidden owned batch job8.45s total including
  import/compilation/CPU/I/O. Existing6GiB/120s/4GiBavailable/256MiBartifact guards
  unchanged.18shared modules pass Naga, NOT native GPU execution.

The material-encoding change justified ONE fresh full correctness/timing matrix.
It still rejected speed; do not rerun the same matrix looking for a lucky result.
The previous untracked pre-material archive is not staged or accepted evidence.

## Reproduce And Next Work

Run source/lifecycle and independently recomputed evidence tests:

```text
node --test tests/aperture-primary-tile.test.mjs tests/webgpu-aperture-transport.test.mjs tests/ray-primary-gbuffer.test.mjs tests/aperture-transport-frame-evidence.test.mjs
```

30focused tests pass. Manual GPU repro first runs the frame tool into
`.air-agents/aperture-transport-material-frame-20261108/gpu`, then the batch
tool, which deliberately requires that exact prior16reference. Use NEW output
directories and the existing guarded hidden launcher; don't run GPU jobs in
parallel. The native exporter validates the same17executed modules and disabled-effect
packing; the latter is source/Naga-qualified, not a separate GPU-Off scene.

The final complete Node suite exits zero (dot reporter). Source/lifecycle review
found and repaired the retry/sparse-array issues above; material boundary tests
qualify every consumer. All owned GPU/compiler/test handles are terminal. No
ordinary browser connection or final scene/FPS acceptance was available.

Next reduce actual radiance-production work through a budgeted sparse/temporal
reconstruction using existing correspondence/reactive history, not by lowering
physical aperture, raising whole-scene sample count or repeating batch variants.
Resolve ray-vs-raster focus/motion metadata FIRST. Require moving camera/actor,
hidden visibility, filled aperture, all3methods, actual scene and frame/memory
gates before ordinary browser/native/mobile/XR activation or a deployment.
