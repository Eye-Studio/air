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
