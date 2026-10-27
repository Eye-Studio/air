# First Real Fine Photograph: Acquisition And HTTPS

## Current Result

The earlier provider-ingress failure is resolved for the executed source tile.
Actual SWISSIMAGE sources now produce a complete512x512 geographic PNG and the
normal trusted local HTTPS data endpoint returns its verified bytes. This is
NOT yet ordinary game integration, global submeter coverage, native parity,
finished planetary imagery quality or an FPS result. The full goal is active.

## Diagnosis From Real Data

`tools/probe-cog-raster.mjs` separates logical TIFF reads, HTTP headers/body
completion and raster decode under a bounded deadline. It accepts a pinned
official source manifest and a bounded crop; no discovery, full-file download,
planet mesh or image publication. Guards have executable tests.

The actual failing crop reached HTTP completion for8192-byte ranges516096 and
524288; the next532480 request stalled BEFORE headers. It was not a decoder
waiting after all bytes had arrived. Direct immediate requests were misleading:
the same range could succeed when not part of the paced pooled sequence.

Controlled paced HEAD+three-range replay reproduces that distinction:
pooled mode reads the first two ranges then times out at532480 after7.008s;
fresh-connection mode completes all three in approximately2s each INCLUDING
the intentional pacing. Same URLs, ranges, If-Match, ETag and TLS validation.
This is a network/provider-path observation, not a universal HTTP diagnosis.

Actual already-verified compressed data separately decodes219x154 RGB pixels
in128ms total including metadata HEAD; raster decode finishes after all range
reads, with zero new raster requests. Its actual PNG was visually inspected.
No synthetic substitute was used to call the decoder working.

## Changes And Invariants

- `tools/swissimage-fetch.mjs` defaults to fresh HTTP/1 preparation connections
  using `Connection: close`. This is Node host IO, NOT a browser fetch policy.
  A diagnostic-only `freshConnections:false` allows controlled replay; there is
  no automatic retry. Header cloning preserves Range/If-Match/identity encoding,
  caller headers, redirect rejection and cancellation.30starts/min pacing stays.
- `tools/cook-swissimage-tile.mjs` accepts Uint8ClampedArray as well as Uint8Array
  for actual GeoTIFF JPEG RGB8. First successful full raster exposed the old
  overly narrow type check. Pixel count, unsigned8bit source checks and linear
  interpolation are unchanged. Progress records the actual array type.
- `tools/permanent-data-jobs.mjs` scopes queue keys by registered provider,
  independent of the public geographic key. Previously the registered Swiss
  store still sent `imagery/...` into the global WorldCover ports, causing real
  HTTPS HEAD400/metadata502 despite a valid prepared Swiss asset. Domains now
  receive the ORIGINAL key; public snapshots retain it. Warm/cold duplicate-key
  tests prove no cross-read/deduplication while keeping one global active cook,
  shared capacity/admission, failed refresh, disposal and existing terrain IO.
  Prefixes count against the existing160character internal-key budget.

## Actual Output And Delivery

Tile `imagery/15/34497/7918`:

- Bounds lat46.4996337890625..46.505126953125,
  lon9.4976806640625..9.503173828125; same global ERP grid as other providers.
- 512x512,612864PNG bytes,262144covered pixels,0nodata pixels. Actual source
  consists of two2025COGs, both actual Uint8ClampedArray RGB crops at overview3.
  First crop1039860B reused verified pieces; second224613B fetched81920B in
  10ranges. This is NOT a cold-whole-source throughput measurement.
- SHA25692b6b3e40c76198ded5d0a6393317f66345b55a8a1a1295da0fad725381f6340;
  decoded RGBA SHAd7c22ce4d7f0fbaacffa9a356806d537bb36034163688d0ace0a0f9143874000.
- Target minimum-axis ERP posting0.821166m (north-south approximately1.19m),
  not0.1m delivered imagery. Nominal acquisition metadata is NOT its final grid.

Permanent source/cook assets remain in `assets/world/imagery/swissimage/v1/`.
Verified PNG/receipt were imported immutably into the existing owned detail
volume at `assets/world/imagery/esa-worldcover-2021/on-demand-v2/_imagery/swissimage-v1/`.
They are assets, not disposable caches. Preserve both ignored trees on archival.
Official attribution: **Federal Office of Topography swisstopo**. Product and
terms are linked in the receipt/preceding provider reference; keep additional
large-lake source notices when applicable. The checked tile shows rock/terrain,
not a claim that all regional coverage or radiometric seams are accepted.

The existing HTTPS4173 listener was replaced20824->23268 to load the provider,
then23268->33588 after finding/fixing the shared-domain bug. Current hidden
launcher26408, listener33588, same0.0.0.0/trusted certificate. No parallel server,
new browser tab, native restart or active GPU compiler interruption. The ordinary
scene finished base compilation and exited cleanly to menu first.

Actual trusted `/world-data/imagery-detail/swissimage-v1/tiles/15/34497/7918`:
metadata HEAD200/GET200, PNG200, exact SHA/dimensions/all262144opaque pixels,
conditional PNG304. Existing pinned Copernicus endpoint also passes1052676B/
SHA/geometry checks; WorldCover HEAD still returns its correct prepared state.
No TLS bypass or manual Telegram card. Source/endpoint evidence is NOT a GPU
sampler test or an ordinary planet frame with these new photographs.

## Evidence And Next Gate

Final full Node/Naga:2168total/2167PASS/1skip/0fail54.920s. Focused32checks
cover connection headers/cancellation, clamped RGB8, shared queue routing and
diagnostic guards. Actual HTTPS and image evidence remain separate from these
unit/build checks. No renderer shader or GPU ABI changed.

`docs/evidence/planet-fine-photo-2026-10-28/` retains exact raster HTTP trace,
paced connection replay, real cached decoder control, inspected source crop,
successful cook phases, actual PNG/receipt and trusted HTTPS report.

Next: coordinate-driven regional demand above the genuine global parents,
through ONE bounded compositor/atlas/material. Preserve attribution, source
resolution, missing-data fallback, cancellation and the eight-layer residency
budget. Do not relabel a Swiss PNG as ESA, install a floating mesh, force one
authored location or create competing atlas owners. Browser source preference
is currently metadata-only; actual frontend/native/public integration is OPEN.
The current app.76d9c7e361.js still uses the existing global/10m photo path.
  No new game build or production deployment in this slice.
