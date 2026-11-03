# Frame Generation Requirements

User requirement recorded2026-11-03: optional intermediate presentation frames
to reduce full-render frequency, compatible with camera optics and motion blur.
This is an acceptance contract, not an implemented feature claim.

## Current State

`env/browser/app.js` schedules full ray frames at webgpuRenderFps when
webgpuFrameGen is enabled and supplies estimated screen translation/radial
motion to `rhi/webgpu.js`. This is previous-image reprojection, not per-object
motion-compensated interpolation. Existing stereo/comparison/path-tracing
exclusions remain until separately validated.

## Required Replacement

- Keep simulation and input sampling independent of full-render cadence.
- Start with optional mono2x presentation. Real frames own timestamps, camera/
  object motion, depth, validity, exposure and unblurred linear HDR history.
- Decide interpolation versus extrapolation explicitly. Interpolation needs
  future real data and adds latency; extrapolation risks prediction holes.
- Reject disocclusions and invalid correspondence; include skinned objects.
  Water, particles, glass and reflections need separate confidence handling.
- Apply motion blur once for the output timestamp/shutter interval. Never feed
  generated frames back into real accumulation/velocity history or blur blurred
  inputs again.
- Share signal contracts/shader sources; keep queue fences and presentation in
  the platform adapter. VR needs separate per-eye and latency acceptance.
- Reset on cuts, resize, scene/source changes, rebasing and invalid history.
  Produce a real frame before resuming reconstruction after reset.

## Acceptance

Report rendered FPS, presented FPS, whole-frame GPU cost, memory and input
latency separately. Compare deterministic camera rotation, moving astronaut,
disocclusion, exposure and water against real renders at matching timestamps,
with/without motion blur. Keep off by default until quality AND net savings
are demonstrated. Base Earth performance comes first; generated FPS cannot
prove the terrain regression solved or restore simulation responsiveness.
