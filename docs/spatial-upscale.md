# Spatial Presentation Reconstruction

Selected candidate, 2026-10-15. Not yet published.

Follow-up: `presentation-aa-and-anisotropy.md`. Cubic-only reconstruction was
insufficient for the user's 2x2 stair-step report; spatial edge AA now follows
it when enabled. This document's initial fixture evidence predates that change.

## Implementation

- `shaders/webgpu/blit.js::createBlitWGSL({upscale:true})` produces a separate
  small presentation module. Separable Catmull-Rom reconstruction uses 16
  source texel loads per output pixel; its negative lobes are bounded to the
  central 2x2 HDR extrema, not display white. No extra full-screen allocation.
- `rhi/webgpu-pipelines.js::requestUpscalePipeline` creates it once on demand.
  Ordinary linear presentation remains available while compilation runs or
  on failure. `stopUpscaleCompilation` prevents late creation/publication;
  RHI disposal drains already-started compilation before destroying the device.
- `rhi/webgpu.js` selects it only when the canvas exceeds render dimensions.
  Existing upscaler checkbox controls those dimensions. Uniform float2 now
  stores the actual source horizontal view boundary; stereo/compare taps
  cannot cross it, including unequal odd-width viewports. ABI remains 32B.
- Reconstruction precedes the existing single display transfer and crosshair.
  No added temporal history, sharpening, geometry samples or ray passes.

## Evidence

`node --test tests/spatial-upscale.test.mjs tests/ground-rhi-disposal.test.mjs
tests/character-rhi-retirement.test.mjs`: 8 tests pass, including demanded
creation/caching and disposal while diagnostics are pending. Assembly and web
build pass. Final full suite: 1061 pass, 1 skip, zero failures.

Actual browser WebGPU production-module execution in
`tests/spatial-upscale-gpu.html`: HDR gradient, odd stereo split, impulse;
336 output pixels each, max errors 0.003418/0/0.002633 versus independent CPU
filter including float16 quantization. No validation or console errors.
Reproduce after `npm run build` by copying that page into `dist/` and
`shaders/webgpu/blit.js` to `dist/spatial-upscale-blit.js`, then open
`https://localhost:4196/spatial-upscale-gpu.html` on the existing HTTPS server.
These diagnostic files are not packaged into public builds.

Actual Lab app5f174fd501 loaded at local4196, scale2/upscaler checked,
frame generation off, no console errors. This is an integration smoke, not
a matched quality or foreground timing acceptance. Later app6a7c0e596d only
updates explanatory settings text. Native integration remains open: native's
presentation adapter still uses its own shader. This is not FSR, DLSS,
MetalFX, temporal superresolution, or a solution for unresolved geometry AA.
