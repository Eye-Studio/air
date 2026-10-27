# Coherent Planet Photo Parents And Footprint Residency

## Evidence-Driven Changes

The previous ordinary Alps image actually loaded ESA10m but FAILED quality:
one tiny tile was surrounded by different-color NASA and holes revealed coarse
green NASA. This checkpoint does not change exposure or fabricate terrain.

Real source inspection: the sampled primary crop has1491all-RGB-zero pixels,
all1491also have NIRzero. They are genuine missing samples, not a channel-order
guess. A public2020 WorldCover crop supplies647of those samples;844remain
missing in both years. Actual COG image levels are12000,6000,3000,1500,750.
Overview images lack their own affine transform; inherit the validated base
reference using GeoTIFF.js getResolution(base), not an invented transform.

`tools/cook-worldcover-tile.mjs` now has an explicit annual-v2 recipe:
primary2021 reflectance,2020 only under missing coverage; all mixing linear
and alpha weighted. Existing valid2021data remains unchanged. Source overview
never coarser than the requested geographic output texel is selected before
decoding, preserving the existing1.2Mp crop budget. Generic sampler uses actual
source dimensions. Legacy immutable v1 outputs are not overwritten.

Actual compressed overview blocks can exceed4MiB. The verified source adapter
now assembles at most10MiB logical slices from <=4MiB immutable HTTP ranges;
total32MiB/source/128requests still applies. It does not accept an unbounded
full-file response. Separate sources/years can each consume that budget.
All persisted blocks retain ETag/If-Match/exact range/size/SHA validation.

`tools/cook-worldcover-annual-pack.mjs` + tracked annual-v2/recipe.json prepare
four broad zoom9 parents around each interest and one finer tile at each
zoom10/11/12.14outputs/7930198B total, all pinned in annual-v2/preparation.json.
Actual fine output missing-coverage pixels: Alps1569->896, Andes49450->40735.
They are NOT all filled; no whole-world10m pack or new DEM is claimed.
The source supports geographic preparation, but only these two regions exist
at detailed resolution in this candidate. NASA remains the global fallback.

## Runtime Contract

`engine/world/detail-imagery-plan.mjs`: shared pure planner, view overlap rather
than center-tile membership, wrapped geographic footprint containment, bounded
2x2atlas windows, coarse-to-fine ordering and at most8layers. One finer source
level is allowed for correct2x2 reduction into the atlas; over-budget candidates
fall back to coarser windows, not missing parent data or unlimited residency.
Browser pack holds<=16bitmaps so current/next8layer windows can drain safely.

`EngineWorld.surfaceViewFootprint` uses nine reference-body pinhole rays with
the actual production half-NDC projection (not a conventional full-NDC FOV).
Browser passes final camera basis/FOV/aspect. Missed/sky-facing samples decline
detail and retain NASA rather than pretending a tiny center window covers the
frame. This is a near-ground IO hint, NOT exact terrain/horizon/DOF/stereo
visibility, collider or shading geometry. Full visible-planet LOD remains open.

The existing single1024atlas/material/pass stays in use. The linear compositor
now allows8detail layers but only4NASA parents. Edge neighbors and cross-edge
taps are restricted to the SAME geographic texel size; a coarse pyramid layer
must not be treated as an adjacent fine tile or suppress its feather.16row
composition/cancellation, opaque output and existing GPU mip contract remain.
NASA publishes first; bounded failure fallback/cancellation still applies.

Preparation/Docker/release filters now target annual-v2. Source ranges and old
v1 PNGs remain permanent ignored assets, excluded from the runtime package.
Do not delete them as temporary caches or archive the checkout without saving
needed permanent data. Cold container reproduction/public bytes are separate
gates; a source Dockerfile is not a successful deployment.

## Verification State

Cursor planner worker4592d558 timed out301.115s with two draft files/no report.
Coordinator reviewed/ran them: five tests passed; the budget test failed because
nine addresses were duplicates and could not be nine geometric layers. Replaced
with12distinct multilevel layers and exact fallback assertions, then integrated
the repaired draft. No paid retry; not attributed as a completed worker fix.

Actual14tile preparation and pinned PNG/decoded-RGBA verification pass.
Full Node1768PASS/15skip/1783total35.295s. Focused controls include source
overview dimensions, primary/alternate coverage, large-range splitting,
real distinct-layer budget, same-level edge semantics, date wrap and production
projection corners. Build and ordinary image/runtime acceptance follow below.

Open: all-region data acquisition/streaming, photographic source gaps,
cross-degree source halos, polar/source coverage, exact projected footprint,
finer DEM/mesh/Jolt agreement, native consumers, foreground FPS and ALL original
engine/game/water/XR requirements. Full objective remains ACTIVE.

## Actual Local Acceptance

Clean965f7993 build131.5s/app.9baaf0cae4.js, builtAt
2026-10-27T05:44:56.656Z. Strict trusted local HTTPS revision/HTML/bundles/UI
passes; all14prepared PNGs exactly match7930198B/pinned SHA. Source ranges
remain absent from dist. Source commit pushed to work branch, main unchanged.

Same ordinary Alps view as the previous capture, no detail flag: atmosphere/
reflections READY, actor Jolt2391.4m/no waits, ESA LOD10/four prepared layers,
current-build errors[]. Evidence docs/evidence/planet-annual-pyramid-2026-10-27/.
The former hard single-tile boundary on the left is no longer visible in this
view. Remaining nodata patches and overall softness are STILL QUALITY FAILS,
not accepted whole-planet detail. No publication/performance claim.

Exact production-reference footprint at4500m/FOV120/aspect1690/1275 spans
lat46.481020..46.551170, lon9.446560..9.581761. Current grid-aligned2x2window
falls to atlasLOD10, retaining9/538/123,9/539/123,10/1078/247,11/2156/494;
finest12is NOT resident in this capture. Grid placement over-coarsens some
otherwise-sized footprints; investigate quantized sub-tile atlas centering or
proper virtual pages, not a fake source-resolution label. Reference-sphere
footprints also overestimate range over elevated mountains. Both are IO/LOD
limits, not changes to terrain height or collider support.

Final114samples show automated RAF~1003.70ms and GPU81.95ms/p95132.28 with
uncontrolled clocks/scheduling. This is NOT a matched FPS regression/win.
Native window/server were not restarted. Full original goal remains active.
Global detailed streaming and finer DEM are still required beyond these two
prepared regions; do not redefine the user's planetary request around them.

## Sub-Tile Window Regression

The planner now centers its unchanged two-tile extent in quarter-source-tile
buckets, using the footprint midpoint when present. Longitude buckets wrap,
and polar windows clamp as a whole. Atlas1024 and maximum8layers are unchanged;
this changes residency selection, not terrain, geometry, shading or collision.
Executed comparison against965f7993 with the exact footprint above selects
LOD11 instead of10 and retains imagery/12/4312/989 (five layers instead of four).
Independent placement tests cover the real footprint, bucket reuse/crossing,
date wrap and poles. Full Node1775PASS/15skip/1790total35.091s.
No new image or FPS acceptance is implied by these tests.

Planetary scope is explicit: this is a prerequisite correction, NOT completion
of detailed imagery for Earth. The14tile catalog/two regions remain a bounded
fixture. Next production requirement is geographic addressing and bounded
on-demand availability beyond that catalog, followed by finer shared DEM and
real arbitrary-location traversal. No floating photo/terrain planes are allowed.

Clean ef80625d local build131.3s/app.311aa993da.js/builtAt
2026-10-27T06:00:49.154Z passes strict trusted HTTPS revision/bundle/UI checks
using Node's system CA store (no TLS bypass). Existing ordinary Alps tab now
reports LOD11/five layers, actor Jolt2391.4m/no waits, atmosphere ready and no
current-build console errors. Evidence alps-window-placement.png/.txt in the
same evidence directory. Reflections were still compiling at capture; this is
NOT full-pass acceptance. Image remains soft with residual source nodata:
quality NOT accepted, global coverage NOT complete. Automated RAF1003.75ms /
GPU76.84ms with50samples is uncontrolled and not a performance comparison.
Work branch only; no main/production deployment or native restart.
