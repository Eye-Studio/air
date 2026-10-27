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

## Actual Local Acceptance

Clean6f39dc43 build128.8s/app.6ba8b4d829.js, builtAt
2026-10-27T05:18:58.488Z, dirty=false. Strict trusted local HTTPS revision/
HTML/bundles/UI verification passed. Both prepared PNGs came from local HTTPS
with exact pinned size/SHA. Raw COG source directory is absent from dist.
No extra server or native restart; existing Chrome tab reused.

Ordinary Earth (no detail enable flag) at actor46.5/9.5 and free view
46.51611328125/9.51416015625,4500m reached ESA10m/1of4prepared children,
Jolt2391.4m/no waits and atmosphere/reflections READY. Current-build errors[];
actual image+HUD: docs/evidence/planet-detail-runtime-2026-10-27/alps.*.
This proves actual same-surface consumption, NOT final image quality.
The image FAILS quality acceptance: source-color boundary is visible and
nodata reveals very coarse green NASA patches. Do not publish this as a
finished whole-planet detail solution. Need a coherent ESA parent pyramid
and wider prepared footprint, not an exposure tweak or wider fake geometry.
Current admission also considers prepared center-tile membership rather than
the full visible footprint; leaving that tile can drop still-visible detail.

Actual CPU numeric composite used real NASA parent JPEGs and ESA PNG at1024
square:1048576opaque pixels,64batches. Node batch median4.5763ms,p955.2321ms,
max10.263ms. This is NOT browser frame/GPU/FPS. Actual browser remains roughly
1Hz RAF and rolling GPU73.73ms/p95158.63 at final capture; clocks/scheduling
uncontrolled, no performance win claimed. Final full Node1755PASS/15skip/
1770total38.331s, including adjacent detail-edge regression. No new WGSL.
Native detail integration, actual container/public delivery and all broader
quality/performance/physics/game gates remain OPEN. Source6f39dc43 pushed
to work branch; main remains75e6bb67, no production deployment this checkpoint.
