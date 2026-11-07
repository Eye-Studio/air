# Cooperative Secondary Sky

## Superseded GPU Status

The source-only gate below is historical, not the latest acceptance state.
As recorded in `docs/history/renderer-decisions-before-adaptive-2026-11-01.md`
(SECONDARY COOPERATIVE stale-receipt correction), four-ray combined/split
variants already failed D3D12 E_OUTOFMEMORY and Vulkan NVIDIA NVVM/device loss.
The one-ray16-lane segment variant also failed NVVM3/device loss; resolve was
not reached. No GPU numeric/cost acceptance followed. Do not reimplement or
retry these variants merely because the older section says no trial occurred.
The root-worktree dirty candidate is not a reviewed implementation in this tree.
Current coarse attribution is `docs/specular-coarse-profile-2026-11-07.md`;
it does not reopen cooperative compilation or establish a new safe algorithm.

## Current API And Invariants

`ray.createSpecularCooperativeSkyPassWGSL(baseSource, capabilities)` is a shared
WGSL factory in `shaders/webgpu/ray-specular-cooperative.js`. It requires explicit
worldGeometry=true, primaryWater=false, cloudTransport=false, bytesPerPixel384
and parses actual compact record layouts. It is NOT selected by ordinary hosts.

Input is the real compact Specular stage source containing scene/target/tile
bindings and sky dependencies. The factory reads existing tile-local leaves,
skips non-specular/disabled/opaque/out-of-viewport records, and writes ONLY
eligible leaf.color. Record strides/offsets/bindings unchanged. No new full-frame
temporary texture or12-layer sample array. Tile query count is bounded by
storage capacity and rejects product overflow. Tail lanes participate in both
barriers. Use the shared `getAtmosphereCooperativeDispatch(tileWidth,tileHeight)`
host mapping, NOT8x8 dispatch or four continuation Z layers.

Four rays share64threads;12lanes per ray perform canonical solar/scattering
queries, one clips the view ray, one obtains camera sun depth, and one reduces
the12samples in canonical order. Existing atmospheric quadrature is reused.
`createAtmosphereResolvedSkyWGSL(name)` lifts the canonical clear-sky compositor
for both primary/secondary use, preserving stars, sun, ring glow, disabled-air
body clipping, camera bias and optical depth. Secondary sky does not quantize
to half or apply water Beer; later transport composition retains that ownership.

## Gates

Initial source/layout/Naga + existing primary builder checks13PASS. No real GPU
numeric/cold-cost/scene acceptance yet. Shared resolved-sky extraction must not
change primary generated source. Wet multi-leaf, clouds, ordinary graph dispatch,
native scheduling, full image/startup/FPS and public delivery remain OPEN.
Previous simple six/seven-stage experiments are REJECTED and tools-only; do
not rerun them (`docs/specular-solar-splits-2026-10-28.md`).
