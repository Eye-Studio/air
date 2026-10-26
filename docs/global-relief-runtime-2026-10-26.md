# Global Relief Runtime Checkpoint

Supersedes the no-global-geometry state in the earlier planetary imagery
checkpoint. The full request remains OPEN: this is a real global overview ray
surface, not detailed planetary LOD, collision parity or release acceptance.

## Data And Ownership

`assets/world/terrain/global/relief-10min.airdem` is the permanent 2160x1080
ETOPO-derived, north-first pixel-area grid. It includes both poles and ocean
bathymetry; file size9331232, SHA256
`28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b`.
Manifest/provenance retain NOAA citation, original60arcsecond source and
10x10-area-mean aggregation. This is about18.5km latitude spacing, NOT detailed
source accuracy. The465MB original TIFF is not required by the runtime/release.
The bounded release allowlist now verifies and distributes the overview.

`engine/terrain/global-relief.mjs` owns numerical decode, wrapping, pole collapse
and CPU sampling. Its `gpuPacket(radius)` copies the immutable grid into a
16-float-header ABI: version/enabled/width/height/min/max/L/northPole/southPole,
then reserved zeros and elevations. L bounds the field gradient using adjacent
row/column differences, polar-cap interpolation and minimum radial distance.
Actual Earth packet L=1.1153181791305542. Datum is EGM2008 orthometric heights
applied as authored radial offsets on the existing spherical world, NOT GPS
ellipsoidal altitude or WGS84 shape.

`env/browser/global-relief.mjs` loads one SHA-pinned9.3MB asset with exact byte
and chunk budgets, cancellation and30s deadline. No Internet provider, no menu
fetch, no first-frame blocking. RHI binding18 has64 disabled bytes normally;
explicit capability allocates9.3MB once and uploads once, not every frame.

## Shared Geometry

`shaders/webgpu/global-relief.js` emits shared WGSL for bilinear geographic
height sampling, translated-frame radial altitude, outer-shell bounds and
Lipschitz-guided sphere tracing. Max96iterations, distance tolerance
max(0.05m,t*1e-6); exhaustion is a MISS, not a hidden sphere fallback. Normals
use source-cell-scale finite differences. Header/index checks bound reads.
Ordinary nonpolar samples do not read unrelated polar rows.

`ray-intersections.js` integrates this into actual `intersectGravityBodyHit`
only when `globalRelief:true` AND `worldGeometry:true`. The existing precise
terrain atlas masks covered global hits and supplies local triangles. The
default-false shader source is unchanged; Lab excludes the global code.
The shared pass manifest forwards this capability into staged/plain builders.
Native assembly additionally emits `global-relief-trace.wgsl`; native build
parses/validates that active variant through Naga24 and checks binding18.
Native ordinary runtime upload/selection is NOT implemented by that validation.

Browser QA opt-in: `/ground/?scene=earth&globalRelief=1` or choose Orbit from
that menu. This is intentionally not enabled in production defaults until
surface/physics transitions and performance pass. HUD explicitly labels
overview resolution and pending collision parity; do not advertise it as done.

## Evidence

- Existing HTTPS QA tab1570324445 ran ordinary Earth and Orbit with the actual
  packet and shader capability. Both reached `GPU active`, errors `[]`.
  Inspected images: Earth camera inside dark house; Orbit looking along tube
  toward space. These are startup checks, NOT terrain appearance acceptance.
- `tests/global-relief-gpu.html` uses the actual WGSL factory and pinned loader,
  submits16 radial rays across multiple continents, oceans, both poles and
  date-line variants, reads back t/normals, then disables the same GPU packet
  and requires all misses. Actual browser WebGPU PASS, zero errors; all16
  distance errors<0.5m versus CPU sampling of the SAME overview grid.
  This numerical error is NOT DEM geographic/source accuracy.
- Evidence: `docs/evidence/global-relief-2026-10-26/gpu-readback.{txt,png}`.
  To reproduce locally, copy the HTML, both referenced shader factories,
  browser loader and engine decoder to the same paths under dist after a
  successful build; use the existing trusted HTTPS server, not another one.
- Full Node suite:1526PASS, 15explicit skips (1541total). Native
  all-target check with native-jolt and opt-in trace Naga validation PASS.
  Build PASS. `.air-agents/global-relief-{tests,build,native}.log`.
- Cursor worker `global-relief-kernel-20261026-v1-cbf4ab92` completed333.125s,
  exit0, two scoped files/no violations, token usage unknown. Coordinator
  reviewed and corrected reserved WGSL identifier, bounded header values,
  zero direction, a vacuous grazing assertion and unnecessary polar reads.
  Worker CPU tests alone were NOT GPU acceptance.

## Open Gates

96-step grazing/silhouette convergence and full-frame GPU cost are unaccepted.
Need detailed spherical residency/LOD, seam-free joins to local DEM, the same
height/triangle support in Jolt everywhere, native consumer parity, mountain
visibility/shadows, datum reconciliation and foreground GPU timing. Existing
local precise physics and default production behavior are intentionally kept.
Photo residency is still one active500m-source rectangle with a known tile-edge
gap; this elevation work does not solve photographic detail streaming.
Do not merge this opt-in checkpoint to main as the completed planetary feature.
