# Far planet material raster with metric depth

The existing unlit primary owner now has an explicit `metersPerUnit` creation
option. Default1 retains EXACT prior WGSL and three-word material packing.
Scaled capability uses camera.w in the416byte frame for an exactly F32 unit
scale and writes length(position-camera)*scale. Occlusion comparisons therefore
remain in metres, including the3mm bias. Late-lit rigid owners reject nonunit
scales. No new binding or ordinary default pipeline was introduced. Shared WGSL
default/scaled variants both validate through native Naga; not native GPU parity.

tools/planet-overview-raster-gpu.mjs prepares the owned base overview and admits
its CPU geometric bound against the ACTUAL512x512/FOV8 matrix before upload.
At Moon centre distance384400km, actual projected bound0.362864px<1. Geometry
and projection use kilometre numeric coordinates, output hit depth is METRES.
Near/far350000/410000km fit the isolated planet and improve hardware depth
precision; this is not a general game-camera clip configuration. North-up/
east-right basis uses explicit frontFace=ccw, not the earlier proposed opposite
right-axis/cw convention. Model is minus eye, shader camera is zero.

Actual permanent earth_blue_marble_8192.jpg SHA
5ea6b68a4412421cae11711ae4fec1a7b1f2dbd7265c0c3004d487a03c43be9a
is decoded and reduced to1024x512 using linear-light8x8box filtering. Atlas is
then encoded to sRGB and uploaded as rgba8unorm-srgb. This is preparation IO/CPU,
not a proposed per-frame operation. The clouds visible in the photo are BAKED,
not dynamic cloud/atmospheric transport. Preview is unlit albedo, not a complete
game image, sunlight, atmosphere, post effects or presentation acceptance.

## Actual execution

Final admitted raster command terminal0/2264ms including JPEG/CPU preparation.
46217covered pixels; metric hit depth range378035168..384419744m. A1million-
metre immutable scene-depth blocker removes exactly400central pixels, leaving
all other hit bytes unchanged. If the output accidentally remained in kilometre
units, this control would NOT occlude the planet. Device errors empty. The clear
PNG was visually inspected, geographic orientation looks correct, and final
admission-wired PNG is byte-identical to the inspected initial capture.
F32 camera-relative translation at this range loses tens of metres; this is
separate from CPU geometric error and not a certified GPU projection bound.

Fresh default-owner GPU regression terminal0/748ms: all five original controls
pass; every retained raw bin is byte-identical to the original default capture.
15primary packing/pass/Naga/evidence tests pass before new raster replay.
Archive docs/evidence/planet-overview-raster-20261113/gpu.zip:2337579B,
SHA256d522a16f460762455e4f65f15cc4ff59781b16dfd5147097536ace396228ad51.
Evidence test authenticates current RHI/material sources, checks depth units,
the blocker, PNG and default raw equality. Clear preview is tracked alongside.
No full-frame FPS, game/native/physics integration, GPU-v4 authority or deployment.
