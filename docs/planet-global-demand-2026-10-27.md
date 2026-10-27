# Geographic Detail On Demand

## Scope And Contracts

Previous goal turn made progress: reviewed footprint placement and actual local
LOD10->11 evidence were committed/pushed; it did not finish whole-planet data.
This change removes the finite region catalog as the only detail admission path.

`engine/world/detail-imagery-demand.mjs` derives canonical ERP addresses from
arbitrary latitude/longitude and an optional visible footprint. Height caps
zoom14/13/12/11, at most8tiles, date wrap, half-open bounds and source coverage
are explicit. No source availability is invented. Outside WorldCover[-60,83),
or when no bounded footprint fits, the real NASA parent remains.

`env/browser/streamed-detail-imagery.mjs` preserves existing prepared regions,
then plans on-demand addresses beyond them. The existing1024atlas, planetary
material, composition, cancellation and parent-first publication are unchanged.
Metadata responses are capped16KiB; preparation is polled every3s under a210s
job deadline. The existing PNG reader enforces512dimensions,2MiB and SHA256.
Absent service disables further dynamic requests for that scene lifetime;
other failures retain the parent's existing no-frame-retry policy.

`tools/world-detail-store.mjs` is the Node host port: one isolated worker cook,
16admitted jobs, deduplication,210s deadline, bounded settled-state residency,
permanent receipts/PNG verification, no overwrite of foreign assets. Failures
are retained until bounded state eviction; they are not automatically retried.
Successful disk data survives process restart. Source ranges/receipts/PNGs in
`assets/world/imagery/esa-worldcover-2021/on-demand-v2/` are PERMANENT ignored
assets, not a disposable cache. Preserve before worktree archival.

`tools/world-detail-http.mjs` serves versioned same-origin metadata/PNGs at
`/world-data/imagery-detail/worldcover-annual-v2/tiles/<z>/<x>/<y>.json|png`.
202+Retry-After means queued/preparing;429 means admission full; failures are
explicit. HEAD never prepares, PNG GET never starts work. Paths are canonical,
no arbitrary URL/proxy/CORS bypass, and provider/filesystem errors are redacted.
The static HTTPS server opts in only with `AIR_WORLD_DETAIL_ROOT`; normal local
`tools/start-web-https.ps1` supplies the permanent root, `-DisableWorldDetail`
disables it. Public production must NOT enable this unmetered cooker without
disk/network admission, persistent volume, deployment/proxy and monitoring.

## Evidence And Limits

Cursor global-detail-demand-20261027-v1-d156b764 timed out241.075s, no changes,
no report and no paid retry. Coordinator implemented/reviewed the source.
20focused tests cover demand addresses, seams/limits, real adapter protocol,
poll cancellation, unavailable-host fallback, queue deduplication/concurrency,
corrupt disk assets, deadline, HTTP routing and no-preparation HEAD/PNG.
Full Node1795PASS/15skip/1810total36.457s.

Actual isolated cooker demand35.68/139.76 z12, OUTSIDE the prepared catalog,
completed9.2s and produced imagery/12/7276/1236,483473B,
SHA25674db210d9311fe610924fb27bdc1a596fb4cd4c0d3586b8835ce287feddd74ad.
Source and receipt are retained at the permanent root. This is an executed
generic demand, not a newly hardcoded runtime region or whole-world download.
First CLI probe exposed inherited --input-type flags in worker_threads; worker
now has isolated execArgv and the real demand succeeded. No hidden paid retry.

Build, ordinary runtime imagery and actual HTTP acceptance follow separately.
Public host/proxy integration, globally absent source tiles/oceans/poles, source
nodata/halos, progressively refinable demand prioritization, finer DEM/shared
physics and native consumers remain OPEN. Current data is still ETOPO60s and
NASA500m fallback, with10m WorldCover where actually acquired. No whole-planet
quality, public deployment, native parity or foreground FPS completion claim.

## First Ordinary Runtime

Cleanfbef8cb9 build133.1s/app.635903f70c.js/builtAt
2026-10-27T06:20:28.352Z passes trusted HTTPS revision/bundle/UI verifier.
Existing HTTPS server15260 was replaced ONCE by33024, same4173/0.0.0.0/TLS,
with permanent on-demand root; no native restart or extra application tab.
Actual HTTPS metadata and PNG200 returned the exact Tokyo483473B/SHA above.

Ordinary Earth at35.68/139.76, camera4500m, automatically acquired four new
LOD11tiles and displayed the city/river photo on the planetary surface. Actor
Jolt EGM2008=15.3m/waits0, atmosphere ready, current errors[]. See
docs/evidence/planet-global-demand-2026-10-27/tokyo-first.png/.txt.
Reflections compiling at capture, automatedRAF~1004ms: not full-ready/FPS
acceptance. This demonstrates generic runtime acquisition beyond the fixture,
NOT whole-planet fine terrain, native parity or finished photographic quality.

Post-build review found two independent loader caches could double the old
bitmap budget. The prepared/streamed paths now share one16image LRU with root-
qualified keys. Added20location eviction/disposal test passes; final clean build
and runtime of that memory-budget correction follow separately.
Final source Node1796PASS/15skip/1811total38.811s (including new shared-LRU test).

## Final Local Check

Cleand5ebab5 build130.9s/app.b79a536a6d.js/character.848330df2d.js,
builtAt2026-10-27T06:27:34.178Z passes strict trusted HTTPS verifier. All five
on-demand PNGs (four newLOD11 plus the initialLOD12) total2766404B and pass
actual metadata200/PNG200/size/SHA checks through the same TLS endpoint.
The existing QA tab executes final source at Tokyo4500m: fourLOD11tiles,
Jolt15.3m/waits0/atmosphere ready and current console errors[]. Final city/river
image inspected and saved as tokyo-final.png/.txt. Reflections still compiling
at capture; no full-pass or foreground FPS acceptance. Work branch pushed;
main/public unchanged, native window preserved, sole HTTPS listener33024.

Next is public world-data hosting with bounded storage/network admission and
permanent volume, then finer shared DEM and runtime/native quality. Do not
replace this with manual additions to the finite region catalog. Full original
goal stays ACTIVE; neither whole-planet detail nor platform parity is complete.

## Prepared Coverage Must Not Disable Global Demand

2026-10-27 follow-up: `createStreamedDetailPack.plan` formerly returned any
non-null prepared plan before checking view demand. A single prepared fine tile
therefore suppressed all missing neighbors, even in an ordinary planetary view.
The adapter now compares the required geographic tile keys with prepared keys.
Complete prepared coverage remains offline; partial coverage requests only
missing keys. Mixed loads use their original immutable source roots, restore
coarse-to-fine geographic order and share the existing sixteen-image LRU.
Prepared finer children and nodata parents fill remaining slots within the
unchanged eight-layer/1024-square atlas budget. This changes planet material
residency, not the spherical height field, coordinates or collision ownership.

`tests/streamed-detail-imagery.test.mjs` exercises a real neighboring-tile
address pair with one prepared child: exactly one service metadata request,
both source roots, ordered two-image output and disposal. The real annual Alps
footprint requires five missing LOD11 keys, retaining prepared LOD10/11/12
within eight slots. Node2044total/2029pass/15skip/0fail42.235s after this change.
This is source/host verification, not ordinary GPU-image or public acceptance.

Ordinary pre-change Alps4500m image is visibly soft while DOF is OFF. Source
review by Codex Einstein found no missing uniform/binding or half-precision UV
route; altitude-only explicit mip selection remains an approximation, not a
proven cause of the whole defect. No Cursor retry: the preceding bounded
softness-audit job timed out136.093s without findings or changes. Do not claim
the new demand fix alone solves source nodata, photographic quality, native
parity or foreground FPS. Main/public remains7ed5a94c pending runtime gates.

Actual subsequent ordinary candidate startup requests missing neighbors but
the local service returns502; bounded direct cooker reproduction times out.
HEAD requests to both2021/2020 sources separately return200 in under600ms,
so total source unavailability is not established; range/cook diagnosis remains
open. The initial candidate then retained only NASA, exposing an additional
failure-path regression. The adapter now retains only actual prepared members
of the same requested window on provider failure, never on camera/lifetime
cancellation. Host status explicitly says partial X/Y rather than implying
complete detailed coverage. With no prepared members the error still propagates.
New cancellation/retention/status controls and full Node2046total/2031pass/
15skip/0fail40.163s pass. Updated ordinary build/image acceptance remains open.

Range diagnosis: actual2021 S3 HEAD200346ms; GET206 headers1436ms for
bytes110873482-114930141, then30s body deadline. Independent curl15s received
only801542/4056660bytes; a262144byte range from the same offset completed206
in6.627s. This is slow bulk transfer, not a missing source. Next transport gate
is smaller persisted exact ranges with unchanged ETag/SHA and total admission
budgets, then real cooking and ordinary image verification. A first diagnostic
used a separate streamed-annual-v2/source root and was stopped; its source
receipts/ranges are retained and ignored, not deleted or treated as production.

The smaller-range fix now completes the actual previously failing tile in
155443ms; PNG548643bytes verified through HTTPS. See
`cog-small-range-2026-10-27.md` for exact source/transfer/SHA/test evidence.
This does not prove the whole ordinary view, metadata failure-lifecycle reset,
photographic quality, native runtime or foreground performance.
