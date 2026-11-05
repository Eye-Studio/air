# Native Frame Cost Attribution

Current-main Earth/Lab successor: `docs/native-earth-profile-2026-11-06.md`.
Actual counter-free Vulkan execution, later readiness/label gates and owner
boundary clarifications supersede any assumption that this dated Orbit table
describes current Earth or browser cost. Atmosphere's interval also contains
rigid/plume work, CPU acquire includes rigid preparation. Do not label either
as an isolated shader/surface-wait cost when Rocket is present.

## Implementation

`native/src/gfx/frame_profile.rs` implements opt-in `AIR_FRAME_PROFILE=1`.
Only request the two timestamp features when both are supported. Ordinary runs
allocate no profiling GPU resources, issue no queries and do not poll for them.
Unsupported adapters retain their normal device requirements; startup logs the
profiler availability instead of making timestamps a new platform requirement.

Twelve encoder timestamps bound trace, Direct, glass, specular, glossy, indirect,
atmosphere, character composition, Output, post and UI. These are OWNER GROUPS,
not timings for every shader or tile dispatch. Character group includes scene/
focus preparation/copies and raster. Missing optional groups still have adjacent
boundary stamps, so their tiny measured values are timestamp overhead, not work.

Three bounded readback slots use callbacks and `Maintain::Poll`, never Wait.
If all slots are pending, skip that sample, not the frame. Integer timestamp
subtraction precedes f64 conversion. CPU and GPU120-sample median windows reset
on scene/resolution/base-warmup/reflection-toggle/graph-revision label changes;
this separates base frames from newly installed reflection passes. Camera and
all other video settings are NOT automatically isolated; keep them fixed for
paired measurements. CPU windows are not the same population as skipped GPU
samples, and summing group medians is not a median total-frame measurement.

CPU columns cover renderer preparation, character preparation/BVH upload,
surface acquisition, encoding (including diagnostic polling), submit and present.
They exclude App input/physics updates and snapshot construction. FPS is still
the HUD's frame-interval estimate, not inferred from CPU submission time.

## Actual Evidence

Ordinary Vulkan RTX3060Ti,1280x800 window/640x400 internal, default Orbit camera,
reflections installed (revision1), same authored actor and shell. Actual live
window PID26892/id52167518 and `.air-agents/native-orbit-stages-stderr.log`:

| Group | Typical median ms,120 samples |
| --- | --- |
| Trace | 0.074..0.075 |
| Direct | 0.282 |
| Glass | 34.77..44.22 |
| Specular | 0.926..0.938 |
| Atmosphere | 0.028..0.031 |
| Character composition | 0.094..0.103 |
| Output | 0.028..0.033 |
| Post | 0.083..0.092 |

CPU character preparation approximately6.2ms, surface acquisition approximately
34ms in early windows. Initial base-only GPU cost below1ms was NOT full-quality
acceptance; optional installation raised it. Image remains the same noisy rib
view. No ERROR/panic/profile-map-failure in this run; M returned to menu.
Final unit suite65pass/8ignored; timestamp high-counter/invalid-input and median
tests cover arithmetic, not GPU execution. Actual window above exercises GPU.

## Next Work / Limits

This is diagnostic progress, NOT an FPS optimization or resolved ring quality.
Next isolate Glass's tiled substage costs with unchanged dispatch ordering and
numeric transport controls before changing its math. Do not disable glass,
atmosphere or character to declare the required scene fast. DX12/M4 timings are
unmeasured. Full platform-parity goal remains active.

Codex Cicero read-only specialist reviewed distant-rib source and was closed.
Confirmed `orbitalTubeHoopGlow` widens Gaussian0.54->14m with unit peak (~25.9x
integral), lacks the grazing surface/arc Jacobian and caps footprint growth.
This is a separate image-quality defect, not measured FPS attribution. Proposed
periodic normalized filtering needs actual shared-WGSL GPU integration/energy/
motion tests; no unverified shader correction was shipped at this checkpoint.
