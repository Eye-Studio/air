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
