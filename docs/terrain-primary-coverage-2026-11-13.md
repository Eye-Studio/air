# Planetary Primary Coverage

New bounded tools/terrain-primary-coverage-gpu.mjs compares actual planetary
primary raster with two-sided CPU triangles from the same prepared F32 mesh.
Real base-relief patch at46.58N/10.4E;65x65top/edge/outside/below views. This is
not a composed-v4 field, a whole-world footprint certificate or a performance test.

First actual D3D12 run: top4225/4225,edge2275/2275,outside0/0,but below0/4225.
Planetary pass inherited generic backface culling while old terrain queries were
two-sided. CoverageAccepted=false; original depth2mm gate also failed.

Fix only planetary primary primitive cullMode to none. Static/late keep back.
Second actual run: all four coverage sets match exactly,zero missing/unexpected.
Top/edge/outside raw hit buffers remain byte-identical to first run. All ordinary
static-control raw binaries also remain byte-identical to original GPU receipt.
No shader normal flip or arbitrary coverage/depth epsilon was introduced.

Depth gate remains FAILED: top3.214mm,edge3.782mm,below3.949mm maximum residual
against the same CPU triangle oracle. It stays2mm, not widened. Both processes
therefore exit1 even though GPU execution succeeded without device/cleanup errors.
Do not promote coverage success into full authority/precision/default acceptance.

Archives terrain-primary-coverage-before-20261113/gpu.zip and
terrain-primary-coverage-20261113/gpu.zip retain source,DEM,geometry,frames,rays,
oracle and padded raw hits. Current evidence test replays every coverage pixel,
records the failed depth gate and checks unchanged non-below/static controls.
Horizon,near clipping,seams/residency generation and secondary consistency remain.
