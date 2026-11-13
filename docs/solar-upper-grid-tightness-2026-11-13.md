# Upper-grid tightness: adaptive CPU reference

Before any GPU port, actual retained v4 terrain was tested against150prescribed
geographic receivers (25each at350/375/400/450/600/1000m). These are NOT actual
GBuffer/ray samples. Domain22.5..23.5latitude/-0.5..0.5longitude, Sun from the
observed Rocket frame. Grid1024square/8m, hard4096terrain leaves/4Mcell visits.

Uniform64x64 world AABBs produce0/25clear at400and450m. Direct projection into
the solar basis is slightly tighter but still0/25. Do not port these useless
near-ground representations unchanged. `geographic-shell-box.mjs` now derives
axis extrema directly: longitude sinusoid range, then latitude extrema at its
endpoint amplitudes, using nonnegative cos(latitude). This retains the CPU
reference arithmetic limitation rather than claiming an outward GPU proof.

`adaptive-solar-relief-boxes.mjs` breadth-first refines cells overlapping the
receiver projected footprint whose upperdepth could matter. Budget-limited,
depth-limited and disjoint cells stay as coarse enclosures: NONE are deleted.
All leaves still partition the geographic root. Adaptive4096leaves gives
25/25clear at400/450/600/1000m and0/25at350/375m, relative to supplied reference
boxes only. Unknown remains canonical-fallback, never “blocked.”

Actual CPU observation after origin fix: hierarchy69.006ms, adaptive boxes
79.997ms, grid61.426ms/3719313cell visits. This is NOT cheap per-frame work or
GPU speed. Asynchronous caching/invalidation or a different producer is needed
before considering runtime use. Do not claim100FPS from these counts.

## Coordinate Contract And Verification

Projected boxes carry exact projectionAxes AND projectionOrigin. Grid
coordinateOrigin authenticates the engine coordinate frame; grid.origin is a
separate local shift applied once to boxes and receivers. Review caught the
missing origin tag; mismatched origins now reject. A rotated-origin domain
check was moved after projection. Regression tests cover both issues.

Archive `evidence/solar-upper-grid-tightness-20261113/cpu.zip` retains report and
source snapshots. It SHA-references the retained field in the observed-view
archive. Independent replay rebuilds all150queries for all3variants, excluding
only measured wall times. Unit tests cover direct-axis extrema, complete leaf
partition under budgets, origin mismatches, poles/dateline and source immutability.

Source coverage and GPU certification remain FALSE: JS trig/coordinate reserves
are not outward-certified, actual WGSL height rounding is not modeled, terrain
patches/objects/fallback sources are absent, and the root must cover the ENTIRE
possible caster domain. Do not use clearance to skip an engine shadow query yet.
No shader, renderer, scene, setting, native backend or deployment was changed.
