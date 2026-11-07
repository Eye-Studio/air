# Layered DOF Prefilter Foundation

## Actual Image Baseline

`tools/dof-gather-image-gpu.mjs` executes exact production gather, depth/CoC,
clamp and noise functions against real color/depth GPU textures. The controlled
128x80 view has HDR points, a checker surface, focused foreground, near foreground
and sky. Panels are Off / Multiply / Noise / Smooth. Its PNG is a 3x nearest
preview with simple Reinhard/gamma display mapping, NOT final game optics.

The inspected GPU image still has isolated point copies and persistent sharp
cores at strong defocus, including Smooth. This is failed quality evidence,
not a passing image-quality test. `acc=fx; wsum=1` always preserves a central
sample with roughly1/4,1/2,1/17 weight across the modes. Sparse rounded taps
also undersample HDR impulses. The depth rejection mixes metre differences
with a threshold derived from CoC pixels; a resolution-invariant occlusion
policy remains required. Do not solve these by increasing blur strength.

Image source, complete float readbacks, PNG and a compact receipt are retained
in `docs/evidence/dof-gather-image-20261107/`. A guarded D3D12 job11012 exited0
in0.724s, with empty validation errors, omitted-dispatch poison and a negative
execution control. Its input depth uses the actual storage-texture contract;
an earlier sampled-texture fixture failed compilation and was corrected before
any accepted image. The comparison only checks execution/finite pixels, NOT
beauty. The preview was inspected. No whole-scene FPS claim follows.

## Implemented Candidate

- `shaders/webgpu/ray-finish-fast-entry.js` exposes `createThinLensCocWGSL` so
  future optical stages reuse one formula. Independent prior/current factory
  evaluation confirms all three existing metadata/finish factories emit EXACT
  prior WGSL bytes. Ordinary rendering is unchanged by this extraction.
- `shaders/webgpu/ray-dof-prefilter.js` creates a standalone8x8 compute pass,
  four source taps per output, no scene tracing. Its half-resolution output
  separates premultiplied HDR near/far color and coverage; a third rgba16float
  target carries maximum near/far CoC in FULL-resolution pixels. In-focus
  content stays out for later original-image composition. No HDR value clamp.
- `engine/render/dof-prefilter-frame.mjs` packs immutable48B uniform snapshots:
  input rect at0, output rect at16, optics at32 (diameter m, focus radial m,
  tan-FOV scale, input view height). Explicit output rectangles use per-eye
  ceil-half sizes, not a shared global floor-half. Source taps clamp within
  that eye even for odd widths/one-pixel views. Host rejects invalid dimensions,
  bounds, half sizes, optics and non-f32-finite values before upload.
- The candidate has one read-only rgba32float depth, one sampled color texture,
  three write-only rgba16float targets and one uniform binding. Logical outputs
  cost approximately6bytes/full-resolution pixel before any future mip chain;
  no ordinary allocator or disabled-feature cost has been added yet.

## Executed Candidate Evidence

Five prefilter specification/source tests and three host-packet tests pass.
These CPU specification cases are not proof of executing the shader.

The exact prefilter then compiled as a real D3D12 pipeline and executed in a
separate guarded job11244/exit0/0.586s. Shared producer packet48B was consumed
with actual rgba32float depth, rgba16float input and three rgba16float outputs.
A mixed2x2 tile gives near and far `[4,2,1,0.5]`; radius output is
`[8.484375,1.767578125,0,0]`, consistent with binary16 quantization. Omitted
dispatch and all inactive output texels preserve NaN poison; validation errors
are empty. One case does not validate every view/depth/edge configuration.

Exact source/frame/three readbacks/report:
`docs/evidence/dof-prefilter-20261107/`; source SHA
`310cd70e1d67359792ba382d63fe0fc3cc90b0a101ae85da4459bd39f48e318a`.
`tools/dof-prefilter-gpu.mjs` supplies the standalone reproduction using an
absolute official Dawn module path and existing output folder. Run GPU tools
only inside the existing owned6GiB/120s/4GiB-free/256MiB-output guard, not as an
unbounded automatic test. No driver/security/clock/counter settings changed.
Retained evidence tests do not run GPU jobs by default.

Focused CoC/image/prefilter/frame tests:18PASS. Full Node suite with concurrency2
completed with exit0. Production bundling completed in191.6s using verified
existing geographic assets. The candidate prefilter is not a browser HTML input
or ordinary render pass; a successful bundle does not prove that integration.
Cargo check also passed for ACTIVE generated/native shaders; it does not export
or validate this new unregistered prefilter on native. Its actual pipeline and
dispatch acceptance above is D3D12 only.

## Required Next Integration

This is NOT a replacement DOF implementation yet. The browser HTML, ordinary
render graph/targets, native exporter/host and settings do not route this pass.
Do not deploy it as fixed bokeh or silently allocate its targets in every scene.

Next implement footprint-aware layer filtering/mips, normalized aperture gather
without a permanent sharp-center bias, and near/far coverage composition before
existing optics. Keep raw HDR and history eligibility separate from layer alpha.
Test HDR impulse shape/energy, constant fields, focused edges/near occluders,
resolution changes, eye boundaries and all methods against the SAME baseline.
Then integrate demand-only resources/compilation and fenced per-view ownership
on browser AND native, measuring total passes/memory/CPU/GPU cost. Sparse Noise
must be explicitly stochastic, not a permanently sharp/blurred mixture.

The prototype packet describes the current centered/radial camera. True
asymmetric OpenXR lens projection is NOT covered by the48B contract; it needs
explicit projection coefficients and acceptance before enabling this route in
XR. Target formats/usages and device limits also need ordinary RHI validation.
The broad game/platform/terrain/water/forest goals remain active and unchanged.
