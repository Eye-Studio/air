# Detailed Photos On The Planetary Surface

## Implementation Contract

`env/browser/planet-detail-imagery.mjs` consumes the tracked bounded WorldCover
preparation catalog. Near a prepared location (view slant range<=20km), it
plans a1024square ERP window at the prepared source zoom. The SAME ordinary
Earth material and existing atlas receive the result; no new mesh/plane,
shader/pass/binding or extra GPU texture. Other locations retain NASA.
This is a two-prepared-tile candidate, not whole-world10m coverage.

`env/browser/planet-imagery.mjs` loads/verifies the four real NASA parents,
publishes them first, then verifies the bounded prepared PNG children. It uses
the existing serialized publication/cancellation owner. PNG failure falls
back to the NASA plan without a per-frame retry storm. Parent/detail bitmaps
remain alive during composition/upload and are closed by their owners.
Detailed PNG residency<=8; catalog<=64entries; downloads sequential,<=2MiB
each with20s deadline, exact decoded length/SHA and512square bitmap checks.
No direct source TIFF requests, private GIS API tokens or browser CORS bypass.

`engine/world/imagery-composite.mjs` is shared pure CPU code: geographic texel
centers, date wrap, adjacent-parent bilinear taps, sRGB decode/linear mixing,
coverage-weighted nodata and smoothstep detail-edge feather. Missing/transparent
parent support is an ERROR, not manufactured black ground. Result is opaque,
so the existing coverage-weighted GPU mip contract remains unchanged.
The browser wrapper composes16rows per batch and yields/cancels between batches,
not a million-pixel blocking loop in every simulation frame. No per-frame
composition after the selected geographic window has become resident.

Preparation/distribution: npm prebuild now verifies/prepares the pinned PNGs.
Docker has an independently source/recipe-keyed imagery-detail stage, copies
only its output PNGs to the frontend stage. `.dockerignore` excludes source
ranges/generated local tiles; `includeReleaseAsset` allowlists exact prepared
PNGs and catalog, excluding TIFF ranges, receipts, temporary and foreign files.
Initial global-data stage reuse after dependency changes requires actual CI
evidence; no cache-hit claim is made from Dockerfile text.

## Verification And Open Gates

Cursor worker planet-detail-composite-20261027-v1-9c406a82 completed281.350s/
exit0, exactly two owned files. Eight independent tests passed; coordinator
reviewed/integrated and fixed Uint8ClampedArray support (browser ImageData)
and removed per-sample corner/weight allocations. No paid retry.
Host and existing-imagery focused tests:27PASS. Real browser image/GPU errors,
full suite/build, distribution and foreground timing are separate gates below.
First full suite exposed three distribution-contract failures: the new Docker
stage was included in an old stage-slice test, prebuild expectation omitted
detail preparation, and the three new production tools did not trigger deploy.
Stage-local parsing/updated preparation contract and real workflow paths fix
those issues; full suite1754PASS/15skip/1769total35.758s. An additional core
case verifies browser ClampedArray input and no parent grid stripe between
adjacent prepared children. Host/core focused14PASS after that change.

Limitations: only two prepared detail tiles, fixed<=20km admission rather
than a whole-view projected-footprint budget, source-half-texel degree clamp,
possible cross-source radiometric/color transitions, no native detail consumer
or finer DEM. The original whole-planet/all-platform/performance/game goal is
ACTIVE. This source change is not proof of visible10m detail everywhere or a
new production deployment.
