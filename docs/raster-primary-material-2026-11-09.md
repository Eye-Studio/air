# Static Raster Primary Materials

## Why This Is Necessary

Current forest order traces/shades underlying world, then overlays shaded
trees/ground/grass. Existing late raster writes HDR plus hit0/hit2; it leaves
underlying hit1 material data behind. Moving it before Direct would shade the
wrong material, and the bit64 loader deliberately substitutes white albedo.
Skipping covered lighting without replacing reflection inputs is not accepted.

This implements the necessary UNLIT producer/explicit Hit decoder and validates
them on actual GPU. It is NOT yet a new game dispatch path or a full-frame fix.
Published/local runtime remains85d6e0cae with prepared fog optimization.

## Source And Contract

`shaders/webgpu/rigid-primary.mjs` shares the exact existing rigid vertex stage,
but omits BRDF/lighting/shadow code. Three outputs fit the32-byte MRT minimum:

- rgba16float hit1: sampled linear atlas RGB and reflectivity.
- rgba32float hit0: normalized normal and metric ray distance.
- rgba16float hit2: roughness, emission, flags128, sphereId-1.

Bit128 means STATIC unlit raster material: no bit16 late-atmosphere repair and
no bit64 legacy motion packing. `createRigidPrimaryHitDecodeWGSL` reconstructs
the canonical Hit fields explicitly, zero UV and no stale underlay material.
No changes to existing default shader outputs, Hit layout or G-buffer formats.

`engine/render/raster-primary-material.mjs` validates/copies the416B frame,
writing only roughness55/emission59/reflectivity63. Caller supplies existing
F64-origin-relative matrices. This is opaque/static only, no alpha-tested
vegetation, dynamic object motion or transparent/glass/water material support.

`rhi/rigid-primary-pass.mjs` wraps the existing rigid owner with an explicit
`albedoView` instead of HDR colorView. `rhi/rigid-pro-pass.mjs` shares geometry
packing, uploads, bounded per-draw UBO slots, viewport/scissor and resource
ownership. New optional primaryOpaque rejects lighting/shadow bindings, aliasing
MRTs and bad material data before uploads. Host still disposes after GPU fence.
Immutable ray-depth input preserves nearer ray objects before mesh depth tests.

## Reproducible Evidence

`node tools/rigid-primary-gpu.mjs <absolute-dawn-index> <new-output>` runs actual
material owner and actual WGSL Hit-decoder with current canonical Hit struct.
Five controls: far, nearest in both draw orders, nearer world occlusion and
unrelated illumination changes.97x65 target, odd offset81x57 viewport, asymmetric
2x2sRGB atlas, roughness/reflectivity/emission vary between meshes.

All three MRTs and decoder outputs are read.4617surface pixels per ordinary
control/4047with world occlusion. Atlas and every material word agree with CPU;
metric distance max error0.00000646514m. Nearest-order and light-independence
outputs bitexact; all occluded/outside-view MRT bytes retain their original
values. Five decoded images fully written, errors0. Observed preparation of
producer+decoder29.96ms, NOT whole-engine cold compile or FPS.

First fixture winding culled everything and was rejected. Corrected geometric
winding agrees with its normals. Exact nearest-sampling ties at central UV row/
column legitimately admit either adjacent texel; other texels remain exact.
Final raw archive docs/evidence/rigid-primary-mrt-20261109/gpu.zip has SHA256
c930ac74d4dee97e5b21fe2e12aa5729196aa9d43a4c6426e70fa93d18c82b26. Tests
authenticate every retained source/input/MRT/decoder byte and recompute every
pixel's depth/material/visibility invariants. No archive reauthentication of
the rejected first run, no old images promoted as new-path execution.

Root full6196tests/6158PASS/38skip/0fail plus2new archive checks; final focused
13PASS. Native Naga validates the actual new source. Shared browser module
esbuild succeeds into an isolated QA output, NOT npm run build or publication;
local HTTPS release/dist was not overwritten. Default assembly PASS.
Offline Cargo check PASS13.04s/59existing warnings; no native rendering claim.
Subsequent host-only alias guard rejects sampling either albedo/material target;
generated shader bytes and actual valid GPU dispatch are unchanged.

## Integration Gates Still Open

Before game admission: schedule AFTER primary trace and BEFORE Direct; feed
the explicit decoder rather than legacy bit64 material; keep nearest transparent
visibility and independent motion ownership. Add actual static mesh/material
queries to secondary reflection, per-light visibility and path transport.
Primary depth/Sun shadow map is NOT an off-screen geometry representation.
Retain real visible-scene SSR inputs and single atmospheric attenuation.

GPU tests here are producer/decoder, not executed production Direct/Specular/GI,
forest/full-game image/FPS, ordinary browser or native host integration. Native
Naga source validation is not runtime parity. Full original goal remains ACTIVE.
