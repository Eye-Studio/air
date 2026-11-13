# Prepared geographic tile: bounded GPU query cost

tools/geographic-query-cost-gpu.mjs executes existing createStaticMeshQueryPass
with the OFF ray-aligned predicate and real512triangle geographic tile. It uses
the same4225camera rays as the raster/query fixture. Three input cohorts retain
all directions, reverse alternating directions, or reverse all directions;
each runs nearest and any-hit modes. This is coherent local geometry, not actual
atmospheric Sun requests, full-world BVH or a scalar-v4 cost comparison.

Sixteen sequential query passes overwrite the SAME result buffer:67600submitted
rays per timed sample, only the final result of each cohort/mode is retained.
Four warm iterations precede12samples. GPU timestamp marker passes enclose the
query passes including inter-pass scheduling/marker overhead. They exclude CPU
encoding, uploads, pipeline preparation and subsequent resolve/readback. Uniform
slots are warmed; JS bind groups are still constructed by the existing owner.
This is not an allocation-free CPU/frame measurement. No RHI/shader change was
needed to instrument the interval. Timestamp resolution observed is65536ns;
sub-quantum differences must not be interpreted as meaningful savings.

## Actual result

Command terminal0/708ms, D3D12 driver32.0.16.2114, device errors empty. Aggregate
median GPU intervals for sixteen4225ray batches:

| Cohort | Nearest | Any-hit |
| --- | ---: | ---: |
| 4225hits |0.851968ms|0.655360ms|
| 2113hits/2112misses |0.786432ms|0.655360ms|
| 4225misses |0.065536ms|0.131072ms|

The last result is root-level rejection, not a general clear-world cost. The
any-hit miss difference is one timing quantum, not evidence it is intrinsically
slower. Warmed repeated geometry/rays/output and caching make extrapolation to
actual atmospheric rays or a larger hierarchy invalid. Chrome and other user
applications were not closed or controlled. No scene FPS improvement is claimed.
This supports continuing a measured integration, not activating the prototype.

All final statuses, write witnesses and three tail canaries validate; no invalid
or exhausted results were reclassified as misses. Per-dispatch intermediate
results were overwritten, so they were not independently validated. All72raw
timestamp pairs are retained as decimal integers; the evidence test recomputes
durations/medians and checks current tool/pass/query/predicate source snapshots.

Archive docs/evidence/geographic-query-cost-20261113/gpu.zip:389554B,
SHA256acd9e08c1a8964fe2b55b0ce092849046ec2cefaffc4ab842b2a149547f6a01e.
Input fixture remains the pinned ETOPO base asset described in
geographic-mesh-query-2026-11-13.md, not16metre source detail. Native GPU and
ordinary scene/full-frame acceptance remain open. Do not repeat unchanged just
to obtain a nicer median or infer a linear per-ray/FPS estimate.
