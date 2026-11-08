# Walkable Forest Prototype

## Entry And Scope

The browser now registers `forest` in the scene host/menu, with a prototype
card and the ordinary astronaut/free-camera controller. Local entry:
`https://localhost:4173/ground/?scene=forest` (or trusted LAN hostname/IP).
This replaces the previous status that only the fog formula existed.

The procedural forest is deliberately low-poly, not a finished photorealistic
forest. Ordinary browser startup/image/FPS remains unverified because Browser
Use is unavailable. No public deployment or native forest entry is claimed.

## Shared Scene And Rendering

`engine/game/forest-scene.mjs` uses the shared scene/surface factories, injects
APIs rather than browser IO and preserves only the player sphere. There are
624 deterministic jitter-grid trees, roughly8m apart, with a clear spawn area.
Each tree has a tapered8-sided capped trunk and three irregular7-sided conifer
crowns. Total46,176 triangles/138,528 vertices, one material, under6MiB source
geometry. It is one static merged draw, NOT GPU instancing or a streaming/LOD
implementation. It has no house, water, lamps or orbital ring.

All trunk boxes are authored in the curved planet surface frame and retained
for physics/camera collision. `renderable:false` excludes their box approximations
from ordinary ray packet packing; the actual mesh supplies the visible trees.
No claim that trunk boxes are exact cylinder contacts. All trees share the same
F64 surface anchor and local east/up/south frame. Tiny offsets are converted to
F32 only after anchor subtraction/projection, not planet-scale F32 positions.

`engine/render/static-world-layer.mjs` owns per-view presented transform history,
including independent stereo origins and discard/commit behavior. The browser
adapter uploads through the existing generic rigid MRT path; it does not create
a second game renderer. `assets/forest/palette.svg` is a small bark/needle atlas;
`ground.svg` supplies a cheap level-specific ground color. NASA day/night maps,
global relief/detail and imagery streaming are not loaded for this scene.

The existing shared Jolt/manual physics and astronaut/free-camera controls are
used unchanged. World-position trunk descriptors are not limited by the GPU
ray-box capacity. Actual interactive contact/playthrough acceptance is still
open; geometry placement/clearing and common descriptor contracts have tests.

## Local Medium Integration

`shaders/webgpu/local-fog-compose.mjs` and `rhi/webgpu-local-fog.mjs` add the
previously verified smooth ellipsoid to the linear HDR chain AFTER raster trees/
character update metric depth, BEFORE final output/optics. The RHI is lazily
prepared only by a forest scene; other scenes allocate no fog scratch/pipelines.
`env/browser/presenter.js` invokes it per actual view before `finishView`.
The renderer uses one full-size RGBA16F scratch target while enabled, immutable
per-view128B packets and view-local dispatch/copy bounds. Adjacent eyes are not
sampled/written by another eye. Scene alpha, depth and material stay unchanged.
Old scratch retires through the existing queue-fenced helper; failed fences
retain resources and reject future use until disposal/recovery.

The fog remains an additional medium with250/40/250m radii and.7 dense core,
at20m above the surface anchor. It evaluates optical depth along each actual
central viewing ray to the metric surface or through the finite volume for sky.
Its default core transmission is1% per100m. Exiting the volume progressively
reduces path length/density; an outside camera looking back through it still
sees attenuation. The global Atmosphere toggle also disables this scene fog.
Inheriting a disabled toggle is not a missing shader; enable it to inspect fog.

Scattering currently uses a constant incident-radiance approximation driven by
the authored Sun/sky level. This is NOT shadowed volumetric lighting, multiple
scattering or physically complete overlapping-atmosphere integration. Secondary
reflections/shadows do not yet trace the raster forest mesh. The trees currently
do not cast correct tree silhouettes onto the planet. Do not call those features
implemented or claim final photorealism/performance from the prototype image.

## Actual Evidence

`tools/forest-scene-gpu.mjs` ran the actual shared forest mesh, generic rigid Pro
shader, static-world transforms and local fog owner on RTX3060Ti/D3D12 under the
existing6GiB/120s guard. The background is an explicitly synthetic local plane/
sky, NOT a whole browser/planet/character frame. Default CW raster front-face is
verified with the shared positive-forward ray-match projection; source geometry
retains outward CCW winding in its local coordinate frame.

Retained `docs/evidence/forest-prototype-20261108`: complete mesh arrays, atlas,
uniform packets, executed shader/host sources, before/after HDR/metric/material,
PNG and160 CPU fog witnesses.69,115 actual tree pixels,90,317 plane pixels,
4,408 sky pixels. Alpha is exact and metric/material buffers are byte-unchanged
by fog. Max reconstruction error.000121915 within explicit F16 bounds. No GPU
errors, terminal exit0, resources disposed. PNGs decode those exact raw buffers
with a documented display transfer, not generated concept imagery.

`tests/forest-gpu-evidence.test.mjs` authenticates every artifact, current fog/
rigid WGSL, independent CPU optical depths, metadata and PNG pixels.
`forest-scene.test.mjs` checks complete topology/normals/winding, deterministic
seed, spawn clearing and curved-world collider placement. `forest-runtime`
tests exercise F64 transforms, presented history, registration, per-eye fog
packets and rejected-fence disposal. Shader assembly passes. Full Node5315pass/
38skip/0fail,118.6s; the subsequent retained GPU receipt is included in focused
forest8/8. Initial full failures were extracted-method test contexts missing
the new optional fog owner/promise and an old rocket-only frame-gate source
selector; contexts were updated without removing retirement/order assertions.

## Build / Remaining Gates

Web build149.4s succeeds. Trusted localhost4173 HTML contains the forest card and
`app.d7fb119881.js` / `character.f2b0cfa9b8.js`; both and both forest SVGs match
disk exactly through trusted HTTPS200. App SHA256
`d7fb119881f4f961fd6f839d3e4c45016aeeeebd5af6e8d257da4d2381686ed0`,
module SHA256 `f2b0cfa9b87ad11ca93a4cee80bbd67fb39f4f699488f59f886050d80c7cfe25`.
Build revisionb999562c2+local forest changes. Server was reused, not duplicated.

Next verify ordinary browser boot/image/character collision/FPS, native scene
export/registration and shared platform texture handling; then add tree shadows,
better foliage/LOD and shadowed fog lighting. Existing bokeh defects and all
other full-goal gates remain open. No green unit/build/component result is
whole-game or native acceptance. No production promotion is claimed here.

Artifact directories are explicitly `-text` in `.gitattributes`. Staged Git
blobs were independently SHA-256 checked against every forest and local-fog
capture pin after renormalization; checkout must not rewrite hashed line endings.
