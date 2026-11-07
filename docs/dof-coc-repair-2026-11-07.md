# Shared DOF Radius And Sky Depth Repair

Published ordinary staged CoC changes: `docs/dof-coc-release-2026-11-07.md`.
Runtime89c527150/Deploy42366917675 SUCCESS and trusted HTTPS bytes verified.
Research GI changes were not promoted. Visual all-mode/edge/FPS gates below
remain open despite successful delivery and scalar numeric GPU checks.

## Reproduced Source Faults

The three staged DOF modes shared `abs(depth-focus)/focus * aperture * 3200`,
clamped at 32 render pixels. This lacks perspective inverse-depth attenuation,
does not scale with render resolution/projection, and reaches the maximum even
close to focus. With aperture diameter0.06m, focus6m, depth7m, render height400
and FOV120, it returns32px instead of about0.164957px for the existing camera.

Sky center depth was normalized from miss to1e6m, but `proDepthAt` returned
raw -1 for neighboring sky samples. Depth rejection then treated adjacent sky
as an enormous discontinuity. These faults affect all three gather modes;
they are not proof of the exact visual symptom without the user's screenshot.

## Shared Implementation

`shaders/webgpu/ray-finish-fast-entry.js::createRayFocusMetadataWGSL` now owns
`thinLensCocRadius` and the pixel-aware `proCocPixels`. The radius is
`0.5 * apertureDiameter * focalPixels * abs(1/depth - 1/focus) / rayCosine`,
bounded by the existing32px work limit. `focalPixels=resY/tan(FOV/2)` follows
the actual current projection; do not add the conventional factor of two from
a different FOV convention. Depth and focus remain radial ray distances. The
off-axis cosine factor follows the spherical focus surface in `proCameraRay`;
the fix does not silently reinterpret depth as axial Z or change projection.

`ray-finish-entry.js` uses the shared helper for gather center, neighboring
samples and output focus radius. The separate focus-metadata entry uses exactly
that helper too, removing its independent3200 formula. `proDepthAt` now uses
the same sky sentinel as the center. Metric Hit0 and logarithmic focus.g ABI,
resource ownership, sample counts, optics order and stereo eye clamping remain.
Browser/native source is shared; running old native binaries are not updated
by checking or building browser assets.

The inverse-depth behavior follows the lens/CoC discussion in NVIDIA GPU Gems:
https://developer.nvidia.com/gpugems/gpugems3/part-iv-image-effects/chapter-28-practical-post-process-depth-field
The off-axis expression is additionally derived/tested against this engine's
existing ray construction, not claimed to be a new complete physical camera.

## Evidence

- Independent Codex specialist added `tests/dof-coc.test.mjs`: five PASS.
  Actual generated scalar body plus independent off-axis lens-ray projection,
  focus/aperture invalidity, far limit, resolution scaling, helper identity and
  sky normalization. Coordinator reviewed and reran these tests.
- `node native/tools/validate-pro-passes.mjs`: eleven assemblies PASS.
- `cargo check --offline --manifest-path native/Cargo.toml --bin gl-native -j 2`:
  PASS, including shared/generated WGSL Naga checks, not GPU scene execution.
- `tools/dof-coc-gpu.mjs`: exact shared scalar function executed in official
  Dawn0.6.2 on hardware D3D12, driver32.0.16.2114. Nine cases/36 floats agree
  within2e-6; old-formula control fails; omitted dispatch retains poison.
  Validation scope/uncaptured errors empty. Guarded hidden child17320/exit0,
  wall0.912s,6GiB/120s/4GiB-free/256MiB-output caps, terminal. Wall is not FPS.
  Source/readbacks/report: `docs/evidence/dof-coc-gpu-20261107/`.
- `tests/dof-coc-gpu.test.mjs` checks exact source and retained binary evidence;
  it does not run a GPU by default. Combined new/earlier numeric QA:12PASS.
- Full Node suite with concurrency2 completed with exit0. New numeric receipt
  tests were additionally run separately. Production web bundling passed in
  188.9s, reusing verified geographic assets, not recooking data.

## Open Acceptance

No real scene image, all-mode visual regression, foreground/background edge
quality or frame-time measurement has been checked for this change. No production
deployment is implied. Sparse Multiply/Noise gathers, Smooth's second post filter,
near-field occlusion, strong-blur sampling, HUD/AutoISO iris calibration and
legacy monolithic/character-fsMain3200 consumers remain separate issues. Do not
declare all bokeh quality fixed or remove the user's ability to disable it.
