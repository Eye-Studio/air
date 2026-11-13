# Finite-primary RGB volume contract (OFF)

The original host prerequisite now has an OFF source factory and resource owner:
`shaders/webgpu/aerial-volume.mjs`, `rhi/webgpu-aerial-volume.mjs`. Neither is
registered in an application. It does not replace the rejected horizontal
candidate or qualify a performance fix.

## Implemented contract

Explicit caller-selected tile spacing/depth segments, far endpoint and depth
scale determine a camera-local node lattice. Both image edges and distance zero
are nodes. Each node reserves adjacent RGBA32F scatter/validity and RGB
transmission/metadata texels: 32 bytes, with no new storage buffer. Resource
dimension and byte budgets are mandatory; oversized configurations fail before
allocation. Host depth parameters are rounded once to f32, subnormal/overflow
domains rejected, view pixel dimensions restricted to exact f32 integers.

The depth distribution is scale*expm1(log(1+far/scale)*slice/segments). Host
forward/inverse mappings are references; generated WGSL uses stable small-value
log/exponential polynomials. Log depth locates a bracket only: interpolation
weights use actual metric near/far distances, not logarithmic fractions.
Out-of-range queries return null, not a clamped/extrapolated last sample.
Single-pixel and odd view sizes have defined local coordinates; eye offsets
belong to the eventual G-buffer owner, not the volume lattice.

Example test configuration512x320/tile16/32depth segments includes33x21x33
nodes,66x21x33 physical texels,731808bytes. This is NOT an accepted quality preset.

## Independent review and remaining gates

Popper reviewed both the architecture and actual helper. F32 subnormal admission,
parameter upload rounding and shader integer-domain gaps were found and corrected.
Layout/builder/owner tests:15PASS, including16 actual Naga full/pruned RGB modules
across relief/cloud variants. No ordinary application imports these new modules.

The canonical 12-step quadrature positions samples relative to the requested
endpoint (`shaders/webgpu/ray-atmosphere.js`). Fixed lattice prefixes are not an
exact cache of that numerical algorithm. Terrain Sun visibility is discontinuous;
trilinear interpolation can leak light across its boundaries. End-depth lookup
alone does not prevent interpolation incorporating samples behind a surface.
Do not claim smooth density or neighboring depth agreement bounds these errors.

Producer repeats unchanged 12-step canonical RGB quadrature at lattice depths.
An instrumented clone records the 12 sampled Sun-visibility bits; original
quadrature/DEM visibility/compositor function bodies remain unchanged. Reject
segments penetrating the nominal body using its closest point. This does NOT
certify absence of relief penetration. Zero-depth identity is explicit.

Resolve interpolates only finite valid corners, checks stored metric depth and
requires identical nonidentity sampled Sun masks. Out-of-domain/mismatching
corners invoke ONE canonical fallback. Masks compare sample indices at different
physical positions: agreement is NOT a shadow-boundary/error certificate.
Linear RGB S/T interpolation remains an approximation, including homogeneous
media. No scalar opacity or division by near-zero transmission is introduced.

Owner uses 3D rgba32float with paired X texels, one producer binding10 and the
existing primary resolve bindings plus10. Reuses allocations/groups for stable
views; dispatches producer then resolve per eye. Host must pin resources through
fences before resize/disposal and discard a failed encoder. No persistent cache.

Before integration: qualify endpoint reconstruction and shadow-boundary behavior.
Keep all six spectral channels, original solar energy/DEM visibility, exact
frame/eye/rebase/settings provenance and canonical fallback. Camera-origin
prefixes do not serve secondary rays or late-raster receivers automatically.
No temporal reuse initially. New source must pass fresh HDR/display and whole
frame GPU/CPU cost gates before production admission; no threshold waiver.

## Actual GPU qualification (narrow)

RTX3060Ti/D3D12 current producer and resolve compile successfully (13.383s and
15.470s API waits; not cold-start guarantees). A separate storage-only dispatch
executes the generated lookup with3D paired RGB texels:32 controls cover identity,
interpolation, view edges, far endpoint, outside-domain, invalid data, sampled
mask disagreement and runtime NaN poisoning. AllPASS, max absolute error
5.8851197914933095e-8, no uncaptured/validation errors. This dispatch uses synthetic
transport, NOT the real atmospheric producer or owner in a complete scene.

Two earlier failures retained: first Dawn rejected orphaned compute attributes
left by function-only replacement (Naga had accepted them); replacement now
authenticates/removes old attributes and tests forbid the orphan. Second run
compiled BOTH real modules but its synthetic seed used forbidden constant NaN.
Poison bits moved to a runtime uniform. Only changed seed/lookup dispatch was
rerun; successful real modules were not recompiled. Their archived WGSL SHA256
matches the final storage-only graphs exactly: producer a579dd0ed099a1629348e6bde24f635454d4ccb1e4954687f599d00c982ab4dd,
resolve ea146d51282aa0f005815d4c97cc00371f50998106ede21f18596a656dea39fa.

Archive `docs/evidence/aerial-volume-storage-20261113/capture.zip`,144361bytes,
SHA2562ac95deadd5f58a23e3d85ad45cc119947ab7c82255c862904fc934fa83d1d66,
retains all3attempts/reports/WGSL and final raw numeric values. Reproduce only
when source/evidence warrants it: `node tools/aerial-volume-gpu.mjs <dawn/index.js>
<fresh-output> [full|storage-only]`. All owners terminal. Full-scene dispatch,
HDR/final-image quality, whole-frame performance, browser/native/Metal remain
OPEN; no deployment or FPS improvement claim.

Follow-up full-RHI HDR gate now PASS: aerial-volume-rhi-result-2026-11-13.md.
12raw pairs/12real volume encodes, source/input/packet authentication and
independent replay. Supersedes the above open full-scene-dispatch/HDR status
only. Final display, reuse-rate attribution, whole-frame cost and ordinary
browser/native/mobile/Metal acceptance remain OPEN; source remains OFF.

Cursor documentation job aerial-volume-manual-review-20261113-43d73e3a completed
in70.049s/exit0, one allowed manual file/no violations. Its scoped source review
and6manual tests passed. Coordinator reviewed the diff, retained its explicit
primary/secondary/late-raster scope and simplified terminology in Russian.
No automatic retries or new paid recovery claim for other Cursor roles.
