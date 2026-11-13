# Finite-primary RGB volume contract (OFF)

`engine/render/aerial-volume-layout.mjs` is a host-only prerequisite, not a
registered RHI feature, generated shader, GPU allocation or performance fix.
It deliberately does not replace the rejected horizontal candidate.

## Implemented contract

Explicit caller-selected tile spacing/depth segments, far endpoint and depth
scale determine a camera-local node lattice. Both image edges and distance zero
are nodes. Each node reserves adjacent RGBA32F scatter/validity and RGB
transmission/metadata texels: 32 bytes, with no new storage buffer. Resource
dimension and byte budgets are mandatory; oversized configurations fail before
allocation. Host depth parameters are rounded once to f32, subnormal/overflow
domains rejected, view pixel dimensions restricted to exact f32 integers.

The depth distribution is scale*expm1(log(1+far/scale)*slice/segments). Host
forward/inverse mappings are references only: no WGSL equivalence is claimed.
Out-of-range queries return null, not a clamped/extrapolated last sample.
Single-pixel and odd view sizes have defined local coordinates; eye offsets
belong to the eventual G-buffer owner, not the volume lattice.

Example test configuration512x320/tile16/32depth segments includes33x21x33
nodes,66x21x33 physical texels,731808bytes. This is NOT an accepted quality preset.

## Independent review and remaining gates

Popper reviewed both the architecture and actual helper. F32 subnormal admission,
parameter upload rounding and shader integer-domain gaps were found and corrected.
`node --test tests/aerial-volume-layout.test.mjs`:6PASS. No GPU/build/browser
acceptance follows from host tests. No active runtime imports this module.

The canonical 12-step quadrature positions samples relative to the requested
endpoint (`shaders/webgpu/ray-atmosphere.js`). Fixed lattice prefixes are not an
exact cache of that numerical algorithm. Terrain Sun visibility is discontinuous;
trilinear interpolation can leak light across its boundaries. End-depth lookup
alone does not prevent interpolation incorporating samples behind a surface.
Do not claim smooth density or neighboring depth agreement bounds these errors.

Before a producer/resolve implementation: define endpoint reconstruction,
underground nodes, shadow-boundary admission/fallback, and stable WGSL depth math.
Keep all six spectral channels, original solar energy/DEM visibility, exact
frame/eye/rebase/settings provenance and canonical fallback. Camera-origin
prefixes do not serve secondary rays or late-raster receivers automatically.
No temporal reuse initially. New source must pass fresh HDR/display and whole
frame GPU/CPU cost gates before production admission; no threshold waiver.
