---
name: air-temporal-camera
description: "Change optical camera effects, bokeh/DOF, motion blur, temporal accumulation, frame generation, HDR ordering, or MetalFX input contracts in Eye-Studio/air."
---

# Air Temporal Camera

Meter sample age: ../../docs/exposure-sample-age-2026-11-12.md.
Use sampledAt (host encode) for freshness, measuredAt for completion only;
legacy fallback via ?? preserves timestamp0. Delayed mapping must not renew
an old frame. Keep generation/disposal/invalid-readback guards and dark-empty
policy. This does not establish ordinary orbital star visibility.

Ordinary Orbit diagnostics: ../../docs/orbit-exposure-selected-2026-11-12.md.
Explicit scene export records actual latest CPU exposure source/decision and
selected meter snapshot without another readback. Not necessarily presented
frame; compare encoded uniforms separately. This is not a missing-stars fix.

Sharpen source rims: ../../docs/sharpen-local-range-2026-11-10.md. Separate
postMain unsharp defaults35% and could make finite bright-source neighbors
black BEFORE blit. LocalHDRbounds reuse4taps, no [0,1] cap;16actualGPU chain
cases lose rims. DoNOTconfuse with bokeh or prior infinite-input blit guard.
Runtime542ed8b45/Deploy42864736261 SUCCESS; public/LAN trusted delivery verified.
User deferred A/B; original-view acceptance remains pending. No repeat deploy.

Bright-source bounds: ../../docs/bright-source-presentation-2026-11-10.md.
Runtimef8e99a042/Deploy42857321414 SUCCESS; strictpublic/LANdelivery verified.
Do not repeat deployment/Telegram tests. Original userframe acceptance pending.
Shared blit bounds F16 inputs BEFORE AA/cubic arithmetic; infinity no longer
creates dotted dark contours. Twelve finite GPU frames byte-identical. Invalid
ring proof is not diagnosis of user Sun/DOF input or ordinary-image acceptance.

Manual exposure: ../../docs/manual-exposure-2026-11-10.md. Browser autoISO OFF
means ISO100 independent of aperture; never derive ISO from apertureArea and
then multiply exposure by apertureArea again. Actual app-branch CPU tests cover
inverse-square response and30/60/144Hz transitions, NOT native/user-image parity.

Black-tail metering: ../../docs/exposure-black-tail-2026-11-10.md. Production
browser opts into relative local black rejection in the existing32B/256sample
meter. Actual GPU preserves uniformly dim signals and stops black-background
gain; NOT reloaded-user-image, percentile-histogram, native or whole-frame FPS
acceptance. Do not darken object albedo to compensate for an exposure error.

Dark-empty candidate: ../../docs/exposure-dark-empty-2026-11-11.md. Opt-in
32B negative .x zero-count markers separate all256valid dark from invalid;
real samples ignore markers, partial-invalid dark remains absent. Actual25264
D3D12 owner24raw reductions pass; .3lit-quarter stays .3, invalid remains null,
3resources closed. Historical defaults unchanged; NOT orbital/browser/native
image/adaptation, full-suite or main-release acceptance.

DOF radius repair: `../../docs/dof-coc-release-2026-11-07.md`. Shared staged
gather/focus metadata use inverse-depth radius with actual projection scale and
radial-ray off-axis correction, not the3200 heuristic. Sky taps/center normalize
misses identically. Five lens/projection tests and actual nine-case D3D12 scalar
evidence do not prove all-mode scene image, near/far edge quality or FPS.

Appearance control cuts: docs/render-setting-history-2026-11-05.md. Explicit
render controls use listenRenderSetting, not generic input/physics listeners.
Set forceResetAccumulation BEFORE callback; existing motionCutRequested capture
forces a real render +post reset(word9), without changing alpha or shaders.
Clear lastRayCamState. Preserve scene abort/closed registration and DOMreceiver.
Host/scheduler/binding tests are not GPUimage/FPS or full framegen acceptance.

Recovery successor: docs/admission-history-recovery-2026-11-05.md corrects the
prior broad GPU-pose history claim. Existing GPU preparePost protects real-frame
RGB. Generated shifts must honor reset; accepted generated frames must NOT clear
the rejection latch before accepted real recovery. Private flag16B, canonical
post-word5 ->flag-word2 GPU copy, no readback/wait/new dispatch. Actual50frames/
mono/stereo/full motion references/negative controls pass; not FPS/full framegen.

Same-pixel motion history: docs/post-history-motion-2026-11-04.md. Candidate
rejects >0.01px surface displacement and static receivers of shutter radiance.
Actual bounded NVIDIA GPU oracle preserves single-frame RGB bitwise and removes
24/24 old receiving trails. ABI unchanged; not reprojection/framegen/whole-scene
quality or FPS. DOF/denoise neighbor contamination and reactive radiance remain
open. Frozen pre-fix shader and omitted-dispatch poison control retain contrast.

Frame-generation requirement: docs/frame-generation-requirements.md. Existing
global image shift is not object-aware interpolation. Use unblurred real HDR
history, apply output shutter once, never accumulate synthetic history; report
rendered/presented FPS and latency separately. Mono opt-in first; do not use
generated FPS to hide the base Earth performance regression. Not implemented.

Actual HDR metering: docs/hdr-exposure-meter-2026-10-26.md. Shared tiny WGSL
16x16/four reductions, bounded32B async readback at<=5Hz, no frame await;
browser AutoISO consumes unexposed fxColor geometric mean rather than weather.
Compile only on demand, map only after matching submit, drain on disposal.
Actual5texture GPU + ordinary Earth MeterHDR/image pass for wiring/exposure;
500m photo quality/native consumer/all-scene images/foreground costs OPEN.

Raster cull history: docs/character-raster-demand-2026-10-26.md. Queue per-eye
culled state and invalidate its presented-matrix slot only at accepted frame
commit. First visible frame after re-entry has invalid motion; other eyes retain
their history. Skipped/unsubmitted frames do not advance correspondence.

Native progressive frame: docs/native-progressive-frame-2026-10-25.md. Ordinary
host now uses RGBA16F scene/post/history and shared blit/spatial-upscale sources,
top-left compute Y and target-sRGB override. Reset targets/history on resize or
optional publication. HDR2.0 post execution passes Vulkan/defaultDX12; native
presentation color/upscale oracle and motion/DOF quality remain unaccepted.
The historical RGBA8/native-not-integrated statements below are superseded.

Native post host repair: docs/native-scene-profiles-2026-10-25.md, startup follow-up.
Shared post/tile modules need bindings6/7 and208B uniforms, not former192B.
Naga-derived post_abi controls offsets/size/TILE_SIZE; write view rect, ray Y and
previous FOV. Four low-res velocity textures/ordered max+neighbor, skip when off.
Vulkan/DX12 known-color/resize/undersize execution passes; native RGBA8 history
and object-motion/shutter quality are NOT browser temporal/HDR parity.

AA/filter follow-up: `docs/presentation-aa-and-anisotropy.md`. Cubic alone did
not remove source stair steps. Presentation now has optional spatial directional
AA, eye-local taps and per-view bitmask. Actual5-case GPU oracle passes; not TAAU
or recovery of absent thin geometry. Defaults checked, respect persisted choices.

Spatial upscale candidate: `docs/spatial-upscale.md`. Shared blit factory emits
a separate Catmull-Rom module; browser demand-compiles it at reduced resolution.
HDR extrema clamp, actual horizontal view split, display transfer once; no new
history or framebuffer. Drain compilation on disposal. Actual WebGPU synthetic
HDR/split/impulse checks pass; native integration and matched FPS/quality remain
open. Do not label this temporal superresolution or geometry antialiasing.

Repository entry points: `shaders/webgpu/ray-lens.js`, `ray-finish-tone.js`,
`ray-pro-gbuffer.js`, `post.js`; `rhi/webgpu-frame-targets.js`,
`rhi/webgpu.js`; `env/browser/app.js`; native counterparts in `native/src/gfx/`.
Shader filenames without a directory are under `shaders/webgpu/`.
Feature routing and acceptance boundaries: `skills/feature-map.md`.

## Establish The Signal Contract

Before editing an effect, trace the signal from primary ray to presentation.
Write down color space, exposure, tone/gamma state, depth encoding, render and
display resolution, jitter, velocity convention, and ownership of previous data.
Check the exact projection used by both ray and raster character passes.

Scene, post output and both history textures are now `rgba16float` linear,
with exposure applied before post. Display transfer runs in shared blit after
motion blur/history; native reduced-canvas composition must not transfer again.
History still blends at the same pixel with eligibility masks, not full
reprojection. Check `docs/motion-vector-contract.md` and current code before
assuming runtime acceptance: the HDR migration is not yet a proven visual or
performance milestone.

Motion vectors are current-minus-previous UV in render pixels, including posed
character and sphere motion. Strength 1 means a centered 180-degree shutter:
endpoints at +/- velocity * 0.25. Velocity tiles use log-depth, never raw meters
in half-float. Test silhouette coverage AND integrated excess radiance against
a temporal reference; a visible trail can still multiply energy or fail to
attenuate a moving foreground center.

## Temporal Changes

1. Define history validity for camera cuts, scene/material/light changes, resize,
   render scale, origin rebasing, and mode changes.
2. Include camera and moving/skinned object motion when correspondence matters.
   Preserve previous transforms/pose; camera motion alone is insufficient.
3. Reproject with consistent motion units and jitter handling. Reject occlusions
   and newly exposed surfaces using appropriate depth/normal/identity checks.
4. Accumulate radiance in linear space before display mapping when estimating
   transport. Choose precision and range intentionally, not by effect name.
5. Test stationary convergence and animated disocclusion separately. A stable
   still image can hide ghosting during motion.

## Optics And Reconstruction

- Keep focal length, aperture/f-number, sensor size, focus distance, and world
  units explicit. Compare near/far CoC sign and in-focus sharpness.
- DOF must respect foreground silhouettes and not smear background through them.
- Validate motion blur with camera-only movement and a moving character under
  a stationary camera. Tie blur length to a defined shutter interval.
- The baseline frame-generation branch reuses/shifts an earlier frame; it is
  not motion-compensated object interpolation. Report rendered and presented
  frame rates separately.
- For MetalFX, consult official documentation for the selected API/platform.
  Define color, depth, motion-vector direction/scale, jitter, exposure and reset
  inputs before native interop. Temporal and spatial upscaling have different
  input and pass-order requirements.

Validate optics/temporal effects with reconstruction disabled first, then test
their combination. Capture a short deterministic motion sequence, not only a
single screenshot, and check real GPU frame time where available.

## Coverage And Minification

World speed alone cannot determine blur: distant objects may barely move on
screen. Preserve projected displacement, object identity, previous posed vertices
and stereo/reduced-canvas view rectangles. Vector correctness is separate from
shutter-energy and temporal-reference acceptance.
AA needs subpixel geometry coverage AND texture footprint filtering. Mipmaps
cannot repair orbital ribs breaking into dots. Read
`docs/antialiasing-audit-2026-10-01.md` and `docs/aa-resolve-review-notes.md`.
Previous full-transport AA mega-entrypoints were expensive and unaccepted;
require compile/runtime cost gates before repeating those experiments.
