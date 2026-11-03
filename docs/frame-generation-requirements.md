# Frame Generation Requirements

User requirement recorded2026-11-03: optional intermediate presentation frames
to reduce full-render frequency, compatible with camera optics and motion blur.
This is an acceptance contract, not an implemented feature claim.

The existing `webgpuFrameGen` path schedules real frames at `webgpuRenderFps`
and reprojects the previous image using estimated translation/radial motion.
That is not per-object motion-compensated interpolation. Preserve its current
stereo/comparison/path-tracing exclusions until separately validated.

## Required Replacement

- Keep simulation and input independent of full-render cadence. Generated frames
  do not reduce simulation cost or restore input responsiveness.
- Start with optional mono2x presentation. Store real timestamps, camera/object
  motion, depth, validity, exposure and unblurred linear HDR color.
- Explicitly distinguish interpolation (future real frame, added latency) from
  extrapolation (prediction holes). Do not advertise one as the other.
- Reject disocclusions and invalid correspondence, including skinned characters.
  Water, particles, glass and reflections require confidence handling rather
  than trusting an opaque surface's velocity for every signal.
- Reconstruct from unblurred real history; apply motion blur once for the output
  timestamp/shutter. Never feed synthetic frames back into real temporal history
  or blur already blurred input. Composite UI at presentation rate.
- Use shared renderer signal/shader contracts across hosts. Presentation,
  scheduling and queue fences belong to platform adapters. No VR generation
  until per-eye correctness and headset latency are independently accepted.
- Reset on cuts, resize, scene changes, rebasing, source discontinuity or invalid
  history. Produce a real frame before resuming reconstruction.

## Acceptance

Measure real rendered FPS, presented FPS, whole-frame GPU cost, memory and input
latency separately. Compare against real renders at matching timestamps under
camera rotation, moving character, disocclusion, exposure transitions and water,
with and without motion blur. Keep disabled by default until quality and net GPU
savings pass. Base Earth performance remains first priority; frame generation
cannot certify that the terrain regression is resolved.
