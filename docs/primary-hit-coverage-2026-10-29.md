# One-Shot Primary Hit Coverage

This is opt-in diagnostic instrumentation, not a rendering optimization or a
certificate that a future frame can omit glass. Runtime acceptance is pending.

## Ownership And Implementation

- `engine/render/primary-hit-stats.js` decodes existing GBuffer `hit0.w`
  (f32 metric distance) and `hit2.b` (f16 packed flags). Ring bit4 is the
  primary Glass eligibility test; water bit8 is counted separately. Categories
  can overlap. Raster character18/rigid80 include post-transport metadata bit16;
  accept that bit without treating it as geometry. Nonfinite/unknown data is
  reported, not silently classified. An initial live capture exposed this
  decoder omission; that partial report is not final coverage evidence.
- `rhi/webgpu-primary-readback.js` performs exactly two padded texture copies
  on a manual request, then asynchronous mapping. Both mappings settle before
  destruction. Scene close drains this owner before target/device retirement;
  late results cannot publish into a closed scene.
- `rhi/webgpu-frame-targets.js` adds COPY_SRC to hit2 only when opted in.
  Generation/extent checks reject a snapshot after resize. A snapshot is valid
  only after one full-target mono primary view was actually submitted.
- `env/browser/primary-hit-probe-ui.js` owns its UI/listener with the scene
  abort signal. There is no timer, per-frame copy, new WGSL or normal-frame
  diagnostic GPU allocation. CPU buffer staging is limited to64MiB combined.

## Reproduction

Use the existing loopback HTTPS tab with
`/ground/?scene=earth&framePerf=1&gpuPassPerf=1&primaryHitProbe=1`.
The app requires loopback plus explicit profiling/probe flags; LAN and public
hosts cannot enable this UI. Click `Capture primary hit coverage` after a real
scene frame. Preserve the JSON, pipeline/terrain readiness, screenshot and
console errors together. Sampling a partially loaded scene is not final demand
evidence. Never turn a negative snapshot into a permanent scene capability.

## Verification

Node tests cover producer channel/format agreement, all known flag combinations,
half values, misses/unknowns, padded rows and typed offsets, allocation cap,
resize generations, map failure/sibling drain, close/late publication, UI abort
and host opt-in. These checks are not GPU execution, image or FPS acceptance.
Native has no new readback host; shared render math is unchanged.
