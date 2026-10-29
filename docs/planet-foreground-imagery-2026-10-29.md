# Foreground Imagery Admission

## Actual Defect
`engine/world.js` formerly rejected the entire IO footprint if the centre or
any of nine rays missed terrain. Ordinary skyline views therefore disabled
fine photographs despite valid visible ground. The browser also rejected a
near-ground footprint when the centre slant range exceeded20km; the detail
planner independently rejected that same distant centre range.

## Shared Fix
`surfaceViewDetailInterest` returns only real surface-query/reference-body
intersections:15 rays, <=20km, within4x the nearest accepted range. Three
non-collinear screen samples and a non-degenerate geographic area are required.
Dateline longitude is unwrapped around the nearest real hit. All-sky, distant,
line-only, zero-area and pole-spanning/global footprints return null. Invalid
projection/basis/query results still fail explicitly. This is a sampled
foreground IO hint, NOT a conservative full-frustum visibility algorithm.

The result contains `{bounds, interest}`; the legacy `surfaceViewFootprint`
delegates without extra queries. Browser imagery uses that same real nearest
hit for latitude/longitude/slant range/pixel posting and the sampled bounds.
When absent, its genuine coarse view interest remains; no fabricated fine
coverage is admitted. Camera-relief demand, collision and renderer geometry are
unchanged. Existing <=8 photo layers, source coverage and persistent cook/storage
limits remain unchanged. Exact repeated ray queries retain the existing cache.

## Verification
Build PASS97.7s, app.48173cac46.js from40d756be plus documented local WIP.
The selective release tree was independently checked: its canonical world helper,
imagery host block and detail planner equal the tested bytes. Exactly seven geo
source/test/knowledge paths changed from3328bbc7; no shader/RHI/private files.

Published main4543ef29f3ff306ad076fea013e416c8f97e573f: CI40802344385 build-push
and deploy SUCCESS. Public HTTPS build-info returned this exact revision with
builtAt2026-10-29T01:48:05.954Z. Both existing verify-web-release and
verify-world-data-release commands passed; data ready without preparation.
These delivery checks do not establish visible fine imagery or an FPS gain.

Full `npm test`:2314 PASS/21 skipped/0 failures,2335 total,53.422s. This includes
source/mocked contracts, not GPU image or driver compilation acceptance.

`node --test tests/planet-imagery-view-host.test.mjs tests/planet-view-interest.test.mjs tests/relief-view-query.test.mjs tests/detail-imagery-demand.test.mjs tests/progressive-photo-source.test.mjs tests/planet-detail-host.test.mjs`:67 PASS.

The new host test executes the ACTUAL app imagery block with canonical world
projection and detail planner: a >20km centre ray no longer suppresses real
foreground demand; all-sky remains coarse; demand remains <=8 tiles. World tests
check the15-query limit, real endpoints, translated coordinates, dateline/poles,
legacy equivalence and existing terrain sampler reuse. This is not public/GPU
photo acceptance. Build, ordinary image/public release evidence follows separately.

Codex specialist Rawls implemented the canonical world helper/tests; coordinator
reviewed and added browser integration/actual host-to-planner test. Both tasks
were bounded and disjoint; worker closed. No provider/token/asset substitution.

## Actual Published Browser Inspection
Revision4543ef29/app.fb927c6335.js was executed on RTX3060Ti in the existing
Chrome tab, no QA/LUT/provider diagnostic flags. Ordinary Moscow spawn55.75,
37.62 installed three prepared WorldCover layers atLOD14 and the shared
GLO30/Jolt512m patch (anchorEGM2008=139.5m), with no captured errors. Initial
indoors-first composition was poor; changing sun to85deg did not make it a useful
surface inspection. Terrain penetration is NOT established by the HUD heights.
Inspection evidence includes later free-camera movement, not an untouched spawn.

Existing explicit free-view URL adds geoLat55.75/geoLon37.62/geoHeight500/geoSun1
to the same ordinary Earth/spawn parameters. It changes the view/light only,
not actor terrain placement. The actual published image shows satellite city
streets/blocks and four prepared WorldCover layers, nominal source10m, atlas
posting2.39m/px, NASA under nodata. Atlas posting does not imply2.39m source
detail; the10m image is visibly soft at this view. Final atmosphere and demanded
reflections reached ready, error log empty. Both base/reflection-pending and
full-ready captures are under evidence/planet-foreground-imagery-2026-10-29.
No global submeter/polar coverage, terrain-shape quality, native parity or FPS
claim follows. RAF is~1Hz/variable clocks here, not a foreground benchmark.

The shared actor/house start correction is separately tracked in
earth-demo-start-2026-10-29.md; it was not yet present in this4543 capture.
