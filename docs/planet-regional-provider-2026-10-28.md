# Fine Photographs On The Planet: Provider Ingress

Current executed successor: `docs/planet-fine-photo-2026-10-28.md`. Real tile
acquisition and local trusted HTTPS now PASS after fresh preparation connections,
clamped RGB8 support and shared-provider queue scoping. The failures below are
historical evidence, NOT the current acquisition outcome. Browser integration
and whole-planet quality remain open.

## Scope

The preceding goal turn made progress: ordinary Earth acquired actual camera
GLO-30 and satellite imagery, with independent actor support. The current work
addresses the documented source-resolution limit, not another shader split.
`docs/planet-detail-sampling-2026-10-27.md` already established that the checked
10m atlas texels occupy roughly11 display pixels; do not repeat that diagnosis
or manufacture submeter detail by sharpening.

Global NASA/WorldCover coverage remains the parent. SWISSIMAGE is a regional
provider above that parent, never a replacement for whole-planet geography or
a separate floating mesh. No ordinary browser provider selection is wired in
this checkpoint; frontend composition, real image/native/public/FPS gates remain
OPEN. Existing game bundles and the running HTTPS server are not rebuilt here.

## Shared Source And Backend Contracts

- `engine/world/imagery-provider-policy.mjs`: immutable coordinate/footprint
  preference, global WorldCover or regional Swiss candidate, polar NASA fallback.
  A discovery bbox is not actual photographic coverage. Nominal acquisition,
  delivered source grid and final ERP grid are distinct quantities.
- `engine/world/swissimage-source.mjs` and `tools/swissimage-discovery.mjs`:
  unauthenticated official STAC, newest year per1km source cell, explicit asset
  identities, bounded pagination, strict host/CRS/redirect/metadata controls.
- `tools/cook-swissimage-tile.mjs`: bounded COG crop/real overview, static LV95
  transform, RGB8/PixelIsArea validation, linear-light resampling to the shared
  north-first ERP grid, transparent genuine nodata, immutable PNG/receipt.
  This imports the previously isolated Swiss candidate; no completed real tile
  is inferred from its existing synthetic/unit tests.
- `tools/world-detail-store.mjs`: explicit provider policy/recipe and isolated
  prepared root. Swiss metadata preserves attribution and coverage counts;
  WorldCover cannot be relabelled as Swiss. The default global address policy
  remains8..14, Swiss allows12..18 only in candidate geography.
- `tools/world-detail-http.mjs`: exact allowlisted provider roots, six-digit
  fine ERP addresses, same-origin/GET-only preparation, non-mutating HEAD and
  PNG GET, bounded polling/redacted errors. No arbitrary URL or filesystem port.
- Static/standalone hosts register Swiss under `_imagery/swissimage-v1` in the
  existing owned detail volume, sharing serial jobs and storage/rate admission.
  Docker includes the actual worker dependency closure and pinned proj4; the
  existing HTTPS proxy allowlists this provider. No extra listener/process or
  geographical disposable cache is introduced. Runtime service restart/public
  activation has NOT happened in this checkpoint.

## Source Terms And Limits

Official product: https://www.swisstopo.admin.ch/en/orthoimage-swissimage-10
Terms: https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices
Both were reread2026-10-28. Product acquisition is10cm in plains/main valleys,
25cm in Alps; delivery variants include0.1m and2m. Redistribution/processing
requires attribution. Large-lake Planet material has an additional notice.
Do not describe the product as CC0 or global submeter imagery. Static datum
transformation is not centimetre/epoch-correct positional accuracy. Photographs
are not calibrated PBR albedo; source-edge halos/radiometry still need review.

## Actual Transport Failures And Shared Reader Fix

Initial zoom15 cook timed out before publishing a tile. Exact TIFF directory
fields caused numerous tiny requests. An opt-in aligned64KiB reader reduced
request count, but its bodies still timed out. A controlled exact64KiB curl
request received only15662bytes in15.016s; an8KiB Node request completed in186ms.
One16KiB Node range completed126ms, but a later16KiB range still timed out.
The exact first8KiB of that failed range completed176ms. These are request
observations on this network, not a general provider throughput guarantee.

`tools/verified-cog-source.mjs` now supports opt-in power-of-two4..256KiB blocks,
default OFF. Swiss requests8KiB blocks. Existing ETag/206/exact Content-Range/
SHA checks, persistent verified pieces, byte/request budgets and cancellation
remain. Widened reads charge actual transferred bytes, not caller slice length.
Exact existing legacy ranges remain readable. No TLS or browser protection
was weakened; no unbounded full-TIFF fallback or timeout increase was added.

GeoTIFF can queue several reads. A failed source now rejects its remaining
queued work rather than draining more requests while `close` waits. Reopen is
explicit and reuses verified pieces. The caller's malformed ranges and closed
lifetime still fail explicitly. This applies to the shared preparation reader,
not the GPU renderer or browser frame loop.

The larger zoom13 discovery exposed the same body issue in a100-item STAC
response. A controlled4-item page returned8864bytes in625ms. Discovery now
requests4items/page but MUST finish inside the existing8page/16unique-cell/2MiB
budget; failure is explicit, never a partial catalog pretending completeness.
Dense historical catalogs can still exceed that budget. This remains an open
provider-admission limitation, not globally complete coverage.

## Executed Checks

Focused provider/COG/store/discovery/cook tests:40PASS. Actual loopback HTTP
listener tests also cover regional/global store isolation, six-digit addresses,
non-mutating HEAD/405 and disposal. Worker import-closure checks pass with the
actual Docker inputs/dependencies; npm dependency audit reports0 vulnerabilities.

Full Node/Naga before the final small-page constants:2162total/2161PASS/1skip/
0fail52.464s. Afterwards the affected discovery/reader tests20PASS. No native
window restart, shader change, game build, production deployment or Telegram
test message. New native/provider parity and performance are NOT established.

Final source full Node/Naga rerun:2162total/2161PASS/1skip/0fail52.120s.
The final source includes small STAC pages, progress events and the common
planet grid used by Swiss rather than a duplicated longitude implementation.
This passing suite does NOT supersede the failed real photographic cook.

Codex Euclid implemented only the pure provider policy/two owned files; its
7tests pass, coordinator reviewed it and closed the worker. No new Cursor paid
dispatch/retry while the documented provider circuit breaker remains active.

## Next Gates

The final8KiB/small-page cook also FAILED with TimeoutError; no real completed
PNG was published. The reader improvement is NOT a demonstrated end-to-end
provider fix. A paired8KiB control at425984 succeeds both with If-Match149ms
and without84ms, same pinned ETag; there is no evidence to remove preconditions.
Do not infer a universal transport remedy from one successful small request.

A new progress port/CLI reports discovery, projection, source metadata,
source raster/decode and immutable publication. Actual15s bounded phase probe:
discovery completes2.037s/two sources, metadata reaches source-raster at4.063s,
overview3/window[37,614,582,1250]; aborted15.013s without publishing a tile.
This localizes remaining work to raster transfer/decode, not a still-running
discovery or GPU shader. It does not alone distinguish transfer from decoder.
Raw failed-run/phase records: `docs/evidence/planet-regional-provider-2026-10-28/`.
All actual probe handles are terminal; do not restart identical full cooks.

Next: trace the specific raster slices/body completion/decoder boundary under
a short diagnostic deadline; change acquisition only from that evidence. Then
inspect a real PNG/provenance/geographic address/coverage and verify HTTPS
provider receipt/PNG. Browser integration must compose regional photos ABOVE genuine
global parents through the same material, retain nodata fallback/attribution,
bound source residency and avoid duplicate atlas owners or publication races.
Ordinary image/LOD transitions, global fine terrain near protected fallback
actors, native/public delivery and controlled FPS are still unmet goal gates.
