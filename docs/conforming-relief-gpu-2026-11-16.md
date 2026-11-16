# Restored Conforming Terrain: GPU Depth Gate

Saved geometry is restored using recorded LOCAL projection values, without
height queries, solves, preparation or a repeated census. The solver and replay
share pure `engine/world/conforming-terrain-centroid-geometry.mjs`. Restored
field geometry hash matches both repair and validation; full stream hash also
covers normals, UV, geography, IDs and lineage. Synthetic solver/replay byte
comparisons and retained actual replay tests pass. Historical213599calls remain
historical, not work performed by restoration.

## One Actual GPU Run

The existing paired `createRebasedStaticSurface` uploaded the4666triangle/
2398vertex mesh and executed raster plus GPU BVH queries. Explicit ray-plane
depth reuses the previously qualified shared shader; default modes are unchanged.
The65x65 camera targets former seam4/8 at tile8parameter(.9375,0). Camera tangent
axes are separate from identity upload axes; render origin is applied once.

Dawn D3D12 driver32.0.16.2114, child26936 exit0, no deadline/kill error. Process
953.86ms is NOT GPU frame time, startup improvement or FPS:

- All4225rays/pixels hit; raster/brute maximum .000120496074m, unchanged2mm gate.
- GPU query/brute maximum .000061117476m; raster/query .000122070313m.
- Maximum57BVH visits, three query tail canaries and write witnesses retained.
- One-metre shifted raster control minimum .999984741211m; detected.
- Required final device-error/cleanup checks completed.

Archive `docs/evidence/conforming-relief-raster-20261116.zip`,812196bytes,
SHA256 `adef4fc0687b6bdd045723c6f340d6fe9e2076be5bdffd197d77f935fc3daca3`,
retains17files including owner/logs, packet/geometry/rays/uniforms, WGSL and raw
query/raster buffers. Four archive tests recompute brute distances and numerical
gates, with corrupted-raw negative controls; no GPU/height work is repeated.

## Limits And Next Gate

One top-down seam viewport with constant QA material is not real imagery,
lighting, grazing/stereo/resize, canonical scalar first roots, current-view
publication, physics, ordinary browser/native or full-frame performance proof.
No runtime registration or deployment. Finite source checks belong to the old
authored view; do not silently transfer their view policy to this QA camera.

Sources: `tools/restore-conforming-terrain-geometry.mjs`,
`tools/helpers/conforming-relief-query-fixture.mjs`, explicit lazy conforming
mode in `tools/geographic-raster-gpu.mjs`, bounded
`tools/conforming-relief-raster-gpu.mjs`. Do not repeat this unchanged GPU gate.
Next full-RHI coverage/fallback/image/cost comparison must preserve canonical
secondary queries and exact source/frame/view identity checks.
