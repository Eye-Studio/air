# Presentation AA And Material Footprints

Selected candidate, 2026-10-15. Supersedes the cubic-only quality claim in
`spatial-upscale.md`: cubic interpolation alone did not remove 2x2 stair steps.

## Actual Methods

- `shaders/webgpu/blit.js`: a bounded FXAA-style directional spatial filter
  follows reconstruction, before display transfer/crosshair. Contrast detection
  uses display-compressed luminance; filtering retains linear HDR radiance.
  Low-contrast pixels keep cubic reconstruction; detected edges use bilinear
  directional samples. This may soften texture detail. It cannot restore thin
  geometry absent from the input, and is not temporal superresolution.
- Uniform float3 is a per-view AA bitmask; float2 is the actual horizontal split.
  `rhi/webgpu.js` records each view's AA state before compare mutates the shared
  frame. Every AA/filter tap clamps to the current eye. No extra history or
  framebuffer. `enableAA` defaults checked, existing persisted choices remain.
- `rhi/webgpu-textures.js`: actual Lab floor/wall/ceiling mip chains, generated
  once at upload by a small render pipeline. One encoder, distinct source and
  destination mip views, odd extents supported. Placeholders remain single-level.
- `shaders/webgpu/ray-box-materials.js`: planar primary-camera ray differentials
  in world and box UV space feed `textureSampleGrad`, using the existing 8x
  anisotropic sampler. FOV is degrees. Normal incidence is isotropic; grazing
  views elongate only the projected direction. Secondary/refraction differential
  propagation is NOT solved: these positions still use a camera footprint.
- Ground/night/global imagery and character map mip chains remain separate open
  work. Native shader assembly accepts the shared gradients, but native texture
  mip generation and presentation AA/upscale integration remain open.

## Verification

Actual browser `tests/spatial-upscale-gpu.html`: 5 cases/1680 output pixels.
Independent CPU reconstruction+AA oracle; max error0.004909 with float16 output.
Diagonal AA changes309 channels; stereo-AA preserves the split, errors[].
`tests/lab-anisotropy-gpu.html` executes the actual texture factory and production
gradient function. Seven mips generated for64x64. Final mean0.498039. For an8:1
footprint the minor-axis green detail remains1.0 versus0.562493 isotropic, while
major-axis stripes average0.500008. Normal gradients0.25/0.25; grazing0.25/2.0.
No validation/console errors. These are actual numerical GPU tests, not FPS.

Reproduce after web build on the existing4196 HTTPS server: copy each HTML page
to dist; blit.js as spatial-upscale-blit.js; webgpu-textures.js as
filter-textures.js; ray-box-materials.js as filter-box-materials.js. Open the
matching /spatial-upscale-gpu.html and /lab-anisotropy-gpu.html paths. Diagnostic
pages are deliberately not included in the public build.

Actual integrated Lab app eaf3ecc92f: scale2, upscaleON, AAON, FGoff, errors[].
Image inspected: primary evidence/lake-20261015/lab-aa-on-eaf.png. Camera/display
extent changed during interaction; do not label this a strict before/after
pixel comparison. Background interval data is unsuitable for FPS claims.
Full suite1066pass/1skip/0fail, web build and assembly pass. Diagnostic native
Cargo/Naga --no-default-features passes (not production Jolt or GPU execution).

Cursor b4e0891a timed out210.7s after editing exactly the texture host+tests, with
no scope violations and no final report. Coordinator reviewed/integrated those
files, ran tests and the actual GPU fixture. No paid retry or claimed successful
worker completion. Earlier visor review af7b7113 timed out150.7s/zero changes.
