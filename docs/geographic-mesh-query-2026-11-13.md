# Geographic triangle tile: actual base DEM fixture

tools/helpers/geographic-mesh-query-fixture.mjs uses existing decodeGlobalRelief
and EngineTerrainHeightGrid.createGeographicPatch, not a second sampler. Fixed
46.58N/10.4E,256x256metres,16m mesh sampling:289vertices/512triangles. Body radius
6371000m with center[1e12,-1e12,1e12]. Body-relative sampling avoids subtracting
huge world positions during DEM convergence. Existing east/up/south basis feeds
the rebased adapter; returned prepared meshes and query packet share initial
F32 geometry. Diagnostic tile-local UVs are NOT photographic imagery mapping.

Real permanent source: assets/world/terrain/global/relief-10min.airdem,
9331232B/SHA28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b.
This is the2160x1080 aggregated10arcminute ETOPO base grid. **16m mesh sampling
does not create16m elevation resolution.** Fine/camera/Copernicus data and the
composed GPUv4 field are not qualified by this base-only fixture.

## Surface checks and their limits

Height-grid sampleHeight already interpolates the SAME triangle y values as
sampleMeshHeight. Their sampled zero difference is consistency, not an independent
continuous-field approximation proof. An additional64point body-relative check
compares mesh positions' radial heights to the original CPU base DEM sampler:
max observed residual.0000134700681m. Final F32 component casting observation
max.0000075882103m. Neither number certifies whole-tile error, GPU arithmetic,
canonical-v4 composition, terrain source resolution or real elevation accuracy.

## Actual standalone GPU run

Optional `geographic` mode of tools/static-mesh-query-gpu.mjs dispatches only
this tile. Final owned child27368 exited0 in627.792ms, deadlineExpired=false,
killError=null, device errors=[]. Nearest and any-hit each return64hits/3misses/
1invalid; one-node-budget mode returns66explicitexhausted/1miss/1invalid.
Never reinterpret exhausted as clear. Authored20m downward distances, finite
segment cutoff, outside-footprint/upward misses, normals/material/UV/facing and
raw tail canaries pass. Max nearest difference against the independent brute-
force F32-input oracle is.00000333753812m. Pipeline+upload37.974ms is a small
fixture operation, NOT scene startup, frame time, cold-cache speed or FPS.

Archived prepared mesh arrays rebuild the exact query geometry. No raster image
or Jolt solver was executed. A local tile miss is not a planet-clear certificate;
replacement patches, off-tile terrain and other casters remain separate duties.
Ordinary renderer, scalar terrain, physics, streaming and production unchanged.

Archive docs/evidence/geographic-mesh-query-20261113/gpu.zip:110903B,
SHA256a15944828d5527a7318683a1a227f77cca6fa7a6a27e7cac5ae1644c2f533e76.
Every raw/source pin is verified, current helper/adapter sources are matched,
and raw result statuses are independently replayed by tests. Old data is not
repinned away: prepared-array adapter v2 has its own actual GPU qualification.
Final helper admits/decodes and hashes bytes before any await, avoiding a
redundant full DEM clone. Its final GPU replay retains identical bytes in all10
raw geometry/ray/result buffers versus the initial geographic smoke run.
Next needs source-owned tile error/coverage and publication across rendering,
queries and physics before any gameplay substitution or performance claim.
