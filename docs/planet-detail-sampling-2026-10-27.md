# Planet Detail Sampling Isolation

## Actual Data Path

`tests/planet-detail-sampling-gpu.html` executes the real browser imagery host,
streamed/prepared source roots, geographic compositor, WebGPU texture uploader,
eleven-level sRGB mip chain and production `sampleGroundTexture` WGSL. It uses
the ordinary Alps46.5/9.5/4500m view footprint (FOV55,1689x1277) and displays the
actual1024-square composed atlas before lighting/atmosphere/post effects.
No replacement scene shader or invented photographic detail is introduced.

Reproduce with the existing trusted HTTPS service and permanent sources:
`node tools/stage-planet-imagery-qa.mjs`, then
`/tests/planet-detail-sampling-gpu.html`. The stager follows relative ESM imports,
copies19exact source/metadata files into existing dist, creates no server/tab,
does not rebuild or replace application bundles, and rejects outside-root paths.
Missing data is a failure, not a synthetic passing substitute.

## Executed GPU Evidence

Actual Chrome WebGPU:64geographic samples/192linear-RGB components,
maximum absolute error0.0031720110528624668 against independently decoded
RGBA8atlas texels. The0.03gate accounts for f32 geographic address rounding at
fine source resolution. Forced final-mip uniform changes169components beyond
that tolerance; disabled-child bounds change136. Errors[]. The controls execute
the same pipeline, not merely source-string assertions. These are controls for
material sampling, not general ray-geometry or complete renderer mutations.

Atlas bounds46.4556884765625..46.5435791015625latitude,
9.4537353515625..9.5416259765625longitude, zoom12. Actual raw atlas inspected:
mountains/valleys and real source mosaic/nodata transitions are already present
before any atmosphere, exposure, lens effect or post reconstruction.

This excludes a large texture upload/mip-sampler error at the checked points.
It does NOT prove ordinary trace addresses, full-frame texture filtering,
lighting, optics, native parity or FPS. The full scene remains soft/blocky.

## Source Detail Versus Camera Clearance

Actual camera point field3032/696 at46.5/9.5 samples2434.15576171875m with
weight1. The camera's4500m radial altitude therefore gives2065.84423828125m
center clearance, not4500m above the terrain. Using the production half-NDC
nadir projection, center display footprint is approximately
`clearance * tan(55deg/2) / 1277 = 0.8421381691631865m/pixel`.
This1024atlas has9.54393710900334m north-south texels: approximately
11.332982470663849display pixels per texel in that center approximation.
Real source resolution is nominal10m, not submeter street imagery.

Reproduce the elevation with `createPointHeightField` from the permanent
`assets/world/terrain/copernicus-dem-30m/regions/16/3032/696.bin` and matching
JSON, then `.sample(46.5,9.5)`. This is not a full curved-terrain pixel-footprint
oracle or a claim that every observed blur artifact has one cause. Finer
original data is required for genuine finer geographic detail; sharpening or
upsampling cannot create it. Source mosaic/radiometry, ordinary ray/post path,
finer imagery coverage and fast/full-quality rendering remain open.

## Static Production Post Gate

The same real64sample colors now feed the unmodified production post factory
through `tests/helpers/static-photo-post-gpu.mjs`, preserving GPU half conversion
without a CPU half encoder. DOF0/zero center and tile velocities/shutter35%,
CoC32poison and magenta previous/history textures: all256half-float components
match input exactly. Forced DOF3changes192components; forced history alpha0
changes192. Errors[]. This executes actual controls rather than source matching.
It does not prove ordinary camera motion/history generation, full image, tone
mapping or presentation/upscale. It gives no basis to change the stationary
post filter just to hide missing source detail. An initial reserved WGSL `target`
in the test packer was caught on GPU and corrected to `photoTarget`; production
shader code was not implicated. Stager now copies21exact files; final GPU PASS.
