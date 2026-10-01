---
name: air-temporal-camera
description: "Change optical camera effects, bokeh/DOF, motion blur, temporal accumulation, frame generation, HDR ordering, or MetalFX input contracts in Eye-Studio/air."
---

# Air Temporal Camera

Repository entry points: `shaders/webgpu/ray-lens.js`, `ray-finish-tone.js`,
`ray-pro-gbuffer.js`, `post.js`; `rhi/webgpu-frame-targets.js`,
`rhi/webgpu.js`; `env/browser/app.js`; native counterparts in `native/src/gfx/`.
Shader filenames without a directory are under `shaders/webgpu/`.

## Establish The Signal Contract

Before editing an effect, trace the signal from primary ray to presentation.
Write down color space, exposure, tone/gamma state, depth encoding, render and
display resolution, jitter, velocity convention, and ownership of previous data.
Check the exact projection used by both ray and raster character passes.

Scene color is `rgba8unorm` after tone/gamma. Post output and both history
textures are `rgba16float` to avoid stalled low-alpha feedback updates, but
still blend display-encoded history at the same pixel. This is not linear
radiance accumulation or a full reprojection pipeline. Do not hide this
limitation behind more blur samples.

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
