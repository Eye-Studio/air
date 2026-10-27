# Bounded COG Transfer Pieces

## Implementation

`tools/verified-cog-source.mjs` now fetches new COG data in exact pieces of at
most256KiB. Each completed piece is SHA-verified on reuse and persisted before
the next request. TIFF callers still receive their original contiguous slice.
ETag/If-Match, exact206/Content-Range, thirty-second request deadline and existing
total byte/request budgets remain unchanged. Exact legacy ranges up to4MiB and
legacy4MiB/remainder partitions remain reusable without rewrite/download.
Arbitrary overlapping legacy ranges are not indexed or combined.

## Evidence

Before: actual S3 response headers for4056660bytes arrive in1.4s, but the body
hits30s timeout; independent curl15s receives801542bytes. After: the same actual
Alps tile11/2155/494 completes in155443ms, including real2021/2020 fallback.
2021 transfers4056660bytes/16requests, reuses6312verified bytes;2020 transfers
3723693bytes/28requests. No budget increase or full-TIFF download.

Permanent output: `assets/world/imagery/esa-worldcover-2021/on-demand-v2/tiles/11/2155/494.png`,
548643bytes, SHA201291ed0fc348bae9785171380bbde5f8de70fc1213d220615563ed67428570,
nodataPixels0. Actual trusted HTTPS PNG HEAD returns200, same length and ETag.
Image inspected: real mountain/valley photograph, not a procedural substitute.
This is a single real data-preparation gate, NOT whole-planet or rendered-image
acceptance. A remembered failed server job can still report502 metadata until
its lifecycle is reset; PNG and metadata acceptance must remain distinct.

Eight focused tests cover exact persistence/integrity, resume after partial
failure, mixed legacy/new assembly with nonconstant bytes, cancellation, and
aggregate request/byte-budget exhaustion. Final full suite:
2050total/2035pass/15skip/0fail38.131s.
Codex Mencius reviewed source, no blocking finding; identified weak constant-
byte coverage and missing split cancellation/budget tests, then coordinator
added/executed those controls. No worker runtime/performance claim.

## Open Gates

Actual ordinary-view fine tiles12/4311/989,12/4311/990,12/4312/990; clean build,
ordinary planet quality and no-error check; service release, foreground FPS,
native consumers and all original platform/world/water/rocket/VR requirements.

## Clean Candidate And Fine Resume

2dfb91cd clean browser build126.9s/app.3e592d78ff.js/character.54044c39b5.js,
built2026-10-27T15:38:12.130Z; strict trusted HTTPS release verifier PASS.
Ordinary Alps4500m actually retains partial5/8detail on failed neighbor metadata,
Jolt341.3m/waits0/atmosphere ready, current console errors[]. Reflections still
compiling and image remains soft: NOT full quality or performance acceptance.

Actual fine12/4311/990 first cold service attempt exceeded the cook deadline.
Explicit resumed preparation completed66510ms: reuses4949629verified2021bytes,
zero2021transfer;2020reuses1317040/transfers2597099bytes11requests. Output434174B,
SHA16ab2f39dd22b3af15f9f905b1f5f77c60f32ec7c4b5d51f1c0470d87ff48ad0,
nodata0; actual HTTPS GET bytes/SHA/ETag PASS. Fine12/4311/989 then completed
2275ms with zero new transfer,461540B,
SHA7018d8490be63e110a9e6506868e4dbc816086a28bd6c1608bf2a9557d77009b,
nodata0. Fine12/4312/990 then hit180s deadline; completed verified source pieces
remain permanent. Session10483 terminal, do not mistake it for a live worker.

Remaining service issue: failed job records do not automatically retry or
rediscover an externally completed immutable tile. Do not equate PNG200 with
metadata200. Resumable background cooking/status lifecycle still needs a bounded
design; silently raising budgets or retrying whole source files is not accepted.

## Read-Only Failed Status Reconciliation

`tools/permanent-data-jobs.mjs` has an optional `refreshFailed` port. Only the
imagery domain opts in through `world-detail-store.mjs`; shared queues route
the port per domain. Concurrent reads coalesce. It may publish ready only after
the existing immutable receipt/byte/SHA verifier succeeds. It never requeues a
cook, claims admission, raises a deadline or alters terrain-domain failure rules.
Corruption remains failed; disposal prevents late publication. No automatic
download retry was introduced. Twenty-five targeted queue/store/HTTP controls
and full2054total/2039pass/15skip/0fail41.404s pass.

Actual last fine12/4312/990 resume completed34132ms,437476B,
SHA78a48911be0cc1b1331261f743dde8c914b5e682c28b1fbb74c02ee65e171eb5,
nodata142;2021reuses9972485bytes/zero transfer,2020reuses6568219/transfers1511629.
Thus all three initially missing fine tiles for this measured view are prepared.
This is coordinate-driven demand, not a new hardcoded catalog region.

The sole local HTTPS service was updated once to load the code (oldPID23480,
newNode20824/hiddenlauncher16468, same4173/0.0.0.0/certificate). Actual metadata
GET now ready200 and actual PNG GET length/SHA match for all three keys:
12/4311/989461540B,12/4311/990434174B,12/4312/990437476B. No new server port,
terminal window, security change or native restart. Live cold-failure-to-ready
reconciliation is fixture-verified; the updated live service's warm reads are
separate evidence, not proof of that specific transition in production.
Ordinary all-eight-layer image/full-pass acceptance remains open.

Following ordinary Earth re-entry in the same existing tab, the actual HUD
reports ESA LOD12/eight prepared layers, actor23/0/Jolt341.3m/waits0 and camera
Alps3032/696, atmosphere ready/current console errors[]. The image is still
soft/blocky; reflections compiling. This verifies full selected-view publication,
not image quality or full-pass FPS. Next isolate actual composed detail atlas
and GPU material sampling; do not repeat the now-passed three warm HTTP checks
as if they were the missing visual gate. Public/main remains unchanged.
